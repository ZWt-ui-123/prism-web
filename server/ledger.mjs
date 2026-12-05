/**
 * 证据链台账：同步 API 保持兼容，读取结果与校验结果按文件指纹缓存。
 * 轮转段的 prevHash 从 GENESIS 开始，段首用 segmentPrevHash 连接上一段链尾。
 * 目录锁用于跨进程单写入者；半行只补换行隔离，绝不静默删除或修补内容。
 */
import {createHash, randomUUID} from 'node:crypto';
import {
  appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync,
  readdirSync, readSync, renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import {dirname, join} from 'node:path';

const GENESIS = '0'.repeat(64);
const sha256 = s => createHash('sha256').update(s).digest('hex');

export function stableStringify(value) {
  const norm = v => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(norm);
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = norm(v[k]);
    return out;
  };
  return JSON.stringify(norm(value));
}

export function recordHash(record, prevHash) {
  const {hash, ...rest} = record;
  return sha256(stableStringify(rest) + '|' + prevHash);
}

function fileSignature(path) {
  try {
    const s = statSync(path);
    return `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`;
  } catch { return null; }
}

function archiveName(name) {
  const m = String(name).match(/\.(\d{13})(?:[.-].*)?$/);
  return m ? m[1] : '9999999999999';
}

function validateRecordSequence(records, segments) {
  let prev = GENESIS;
  let segmentId = null;
  let firstBreak = null;
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (!r || typeof r !== 'object') {
      return {firstBreak: {index: i, reason: `第 ${i + 1} 条不是对象`}, tip: prev};
    }
    const nextSegment = r.segment === undefined ? '1' : String(r.segment);
    if (segmentId === null) segmentId = nextSegment;
    if (nextSegment !== segmentId) {
      if (r.prevHash !== GENESIS || r.segmentPrevHash !== prev) {
        return {firstBreak: {
          index: i, id: r.id, kind: r.kind, at: r.at,
          reason: `第 ${i + 1} 条新段 genesis 与上一段链尾不衔接`,
        }, tip: prev};
      }
      segmentId = nextSegment;
      prev = GENESIS;
    }
    if (r.prevHash !== prev) {
      return {firstBreak: {
        index: i, id: r.id, kind: r.kind, at: r.at,
        reason: `第 ${i + 1} 条的 prevHash 与上一条不衔接（可能被删除或插入了记录）`,
      }, tip: prev};
    }
    if (recordHash(r, prev) !== r.hash) {
      return {firstBreak: {
        index: i, id: r.id, kind: r.kind, at: r.at,
        reason: `第 ${i + 1} 条内容与自身哈希不符（该条被改动过）`,
      }, tip: prev};
    }
    prev = r.hash;
  }
  return {firstBreak: null, tip: prev, segments};
}

export class Ledger {
  constructor(dir, opts = {}) {
    this.dir = dir;
    this.filename = opts.filename || 'evidence-ledger.jsonl';
    this.path = join(dir, this.filename);
    this.maxBytes = opts.maxBytes || 16 * 1024 * 1024;
    this.lockStaleMs = opts.lockStaleMs || 30_000;
    this.lockRetryMs = opts.lockRetryMs || 2_000;
    this.lockPath = `${this.path}.lock`;
    this.lastHash = null;
    this._lock = false;
    this._pending = [];
    this._cache = null;
    this._verifyCache = null;
    this.recoveries = [];
    try { mkdirSync(dir, {recursive: true}); } catch { /* 写入时如实失败 */ }
  }

  _segments() {
    let names = [];
    try {
      names = readdirSync(this.dir).filter(name =>
        name.startsWith(this.filename + '.') && /\.\d{13}(?:[.-].*)?$/.test(name));
    } catch { /* 目录不可读，当前段仍可尝试 */ }
    names.sort((a, b) => archiveName(a).localeCompare(archiveName(b)) || a.localeCompare(b));
    return {archives: names.map(name => join(this.dir, name)), current: this.path};
  }

  _signature(segments = this._segments()) {
    return JSON.stringify([...segments.archives, segments.current].map(fileSignature));
  }

  _load() {
    const segments = this._segments();
    const signature = this._signature(segments);
    if (this._cache?.signature === signature) return this._cache;
    const records = [];
    const broken = [];
    const segmentInfo = [];
    for (const [segmentIndex, path] of [...segments.archives, segments.current].entries()) {
      if (!existsSync(path)) continue;
      const raw = readFileSync(path, 'utf8');
      const lines = raw.split(/\r?\n/);
      let segmentTip = GENESIS;
      let count = 0;
      lines.forEach((line, i) => {
        if (!line.trim()) return;
        try {
          const obj = JSON.parse(line);
          if (!obj || typeof obj.hash !== 'string') throw new Error('缺少 hash');
          records.push(obj);
          segmentTip = obj.hash;
          count++;
        } catch (e) {
          broken.push({
            segment: segmentIndex + 1, line: i + 1, path,
            reason: String(e.message || e).slice(0, 80),
          });
        }
      });
      segmentInfo.push({name: path.slice(this.dir.length + 1), records: count, tip: segmentTip});
    }
    const kinds = {};
    for (const r of records) kinds[r.kind] = (kinds[r.kind] || 0) + 1;
    this._cache = {
      signature, records, broken, lines: records.length + broken.length, kinds, segments: segmentInfo,
      total: records.length, brokenCount: broken.length,
    };
    this._verifyCache = null;
    return this._cache;
  }

  read() {
    const cache = this._load();
    return {records: cache.records, broken: cache.broken, lines: cache.lines, segments: cache.segments};
  }

  tip() {
    const cache = this._load();
    this.lastHash = cache.records.length ? cache.records[cache.records.length - 1].hash : GENESIS;
    return this.lastHash;
  }

  _acquireLock() {
    const deadline = Date.now() + this.lockRetryMs;
    for (;;) {
      try {
        const fd = openSync(this.lockPath, 'wx', 0o600);
        try {
          writeFileSync(fd, JSON.stringify({pid: process.pid, at: new Date().toISOString(), nonce: randomUUID()}));
          fsyncSync(fd);
        } finally { closeSync(fd); }
        return;
      } catch (e) {
        if (e?.code !== 'EEXIST') throw e;
        try {
          const lock = JSON.parse(readFileSync(this.lockPath, 'utf8'));
          const age = Date.now() - statSync(this.lockPath).mtimeMs;
          if (age < this.lockStaleMs && Number.isInteger(lock.pid) && lock.pid > 0) {
            // 活跃进程持有的锁不回收，即使超过阈值也不贸然删除。
            try { process.kill(lock.pid, 0); }
            catch (pe) {
              if (pe?.code === 'EPERM') throw e;
            }
          }
          if (age >= this.lockStaleMs) {
            unlinkSync(this.lockPath);
            this.recoveries.push({at: new Date().toISOString(), action: 'recovered-stale-lock', ageMs: Math.round(age)});
            continue;
          }
        } catch (pe) {
          if (pe?.code === 'ENOENT') continue;
          if (pe !== e) throw pe;
        }
        if (Date.now() >= deadline) throw new Error('台账目录锁被占用，请稍后重试', {cause: e});
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      }
    }
  }

  _withLock(fn) {
    if (this._lock) return fn();
    this._acquireLock();
    this._lock = true;
    try { return fn(); }
    finally {
      this._lock = false;
      try { unlinkSync(this.lockPath); } catch { /* 锁已不存在 */ }
    }
  }

  append(kind, payload, meta = {}) {
    if (this._lock) {
      // 正常同步调用不会重入；保留延迟语义，记录在实际持锁时生成哈希。
      let resolve;
      const result = new Promise(r => { resolve = r; });
      this._pending.push(() => resolve(this.append(kind, payload, meta)));
      return result;
    }
    return this._withLock(() => {
      const record = {
        id: meta.id || randomUUID(),
        kind: String(kind || 'event').slice(0, 40),
        at: meta.at || new Date().toISOString(),
        subject: meta.subject ? String(meta.subject).slice(0, 120) : null,
        actor: meta.actor ? String(meta.actor).slice(0, 80) : 'local',
        data: payload ?? null,
      };
      const cache = this._load();
      const segments = this._segments();
      let previousTip = cache.records.length ? cache.records[cache.records.length - 1].hash : GENESIS;
      const size = existsSync(this.path) ? statSync(this.path).size : 0;
      if (size > 0 && (size >= this.maxBytes || size + Buffer.byteLength(JSON.stringify(record)) + 1 > this.maxBytes)) {
        const stamp = `${Date.now()}`.padStart(13, '0');
        let archived = `${this.path}.${stamp}.${String(segments.archives.length + 1).padStart(6, '0')}`;
        while (existsSync(archived)) archived += `-${randomUUID().slice(0, 8)}`;
        renameSync(this.path, archived);
        previousTip = cache.records.length ? cache.records[cache.records.length - 1].hash : GENESIS;
      }
      const segmentNumber = this._segments().archives.length + 1;
      record.segment = String(segmentNumber).padStart(6, '0');
      record.segmentPrevHash = previousTip;
      record.prevHash = segments.archives.length && segments.current === this.path && !existsSync(this.path)
        ? GENESIS
        : this._isFreshSegment() ? GENESIS : previousTip;
      // 新段从 GENESIS 起链；同段续写使用当前链尾。
      if (existsSync(this.path) && statSync(this.path).size > 0) record.prevHash = previousTip;
      record.hash = recordHash(record, record.prevHash);

      if (existsSync(this.path) && statSync(this.path).size > 0) {
        const fd = openSync(this.path, 'r');
        try {
          const buffer = Buffer.alloc(1);
          readSync(fd, buffer, 0, 1, statSync(this.path).size - 1);
          if (buffer[0] !== 0x0a) {
            appendFileSync(this.path, '\n', 'utf8');
            const action = {at: new Date().toISOString(), action: 'isolated-partial-line', path: this.path};
            this.recoveries.push(action);
            if (cache.broken.length) cache.broken[cache.broken.length - 1].recovery = action;
          }
        } finally { closeSync(fd); }
      }
      appendFileSync(this.path, JSON.stringify(record) + '\n', 'utf8');
      this._cache = null;
      this._verifyCache = null;
      this.lastHash = record.hash;
      return record;
    });
  }

  _isFreshSegment() {
    return !existsSync(this.path) || statSync(this.path).size === 0;
  }

  verify() {
    const cache = this._load();
    if (this._verifyCache?.signature === cache.signature) return this._verifyCache.value;
    const checked = validateRecordSequence(cache.records, cache.segments);
    const firstBreak = checked.firstBreak;
    // 追加时的半行隔离会令缓存失效；把恢复动作重新关联到最后一条损坏行，
    // 使离线校验结果仍能说明「这一行曾被安全隔离」。
    const broken = cache.broken.map(item => ({...item}));
    if (broken.length && this.recoveries.some(r => r.action === 'isolated-partial-line')) {
      broken[broken.length - 1].recovery = this.recoveries.filter(r => r.action === 'isolated-partial-line').at(-1);
    }
    const value = {
      ok: !firstBreak && cache.broken.length === 0,
      total: cache.total,
      broken,
      firstBreak,
      tip: cache.records.length ? cache.records[cache.records.length - 1].hash : GENESIS,
      segments: cache.segments,
      recoveries: [...this.recoveries],
      note: firstBreak
        ? `链在第 ${firstBreak.index + 1} 条处断开：${firstBreak.reason}`
        : cache.broken.length
          ? `有 ${cache.broken.length} 行无法解析（可能是写入时进程中断），其余记录链完整。`
          : '整条证据链自写入以来未被改动。',
    };
    this._verifyCache = {signature: cache.signature, value};
    return value;
  }

  async verifyAsync() { return this.verify(); }

  history(subject) {
    return this._load().records.filter(r => r.subject === subject);
  }

  async historyAsync(subject) { return this.history(subject); }

  exportBundle() {
    const cache = this._load();
    const v = this.verify();
    return {
      exportedAt: new Date().toISOString(),
      algorithm: 'sha256(stableJSON(record − hash) + "|" + prevHash)',
      genesis: GENESIS,
      total: cache.total,
      tip: v.tip,
      verification: v,
      records: cache.records,
      segments: cache.segments.map(info => ({
        ...info,
        records: cache.records.filter(r => String(r.segment || '1') === String(cache.segments.indexOf(info) + 1).padStart(6, '0')),
      })),
    };
  }

  stats() {
    const cache = this._load();
    return {total: cache.total, broken: cache.brokenCount, kinds: cache.kinds, path: this.filename};
  }
}

export function verifyBundle(records) {
  if (!Array.isArray(records)) return {ok: false, reason: '记录不是数组'};
  const checked = validateRecordSequence(records, []);
  return checked.firstBreak
    ? {ok: false, ...checked.firstBreak}
    : {ok: true, total: records.length, tip: checked.tip};
}
