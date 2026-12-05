import {createHash, randomUUID} from 'node:crypto';
import {egressFetch} from './egress.mjs';
import {error} from './core.mjs';

/** 规范化 JSON 后计算内容哈希，避免键顺序差异造成假冲突。 */
export function contentHash(value) {
  const normalize = v => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(normalize);
    return Object.fromEntries(Object.keys(v).sort().map(k => [k, normalize(v[k])]));
  };
  return createHash('sha256').update(JSON.stringify(normalize(value))).digest('hex');
}

const SCHEMA = `CREATE TABLE IF NOT EXISTS publications (
  idempotency_key TEXT PRIMARY KEY,
  artifact_id TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL,
  external_id TEXT,
  endpoint TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`;

/**
 * 显式本地登记 + 管理员配置端点适配器。
 * 状态语义：pending_external=未配置；publishing=进行中；unknown=结果未知（禁止自动重试）；
 * external_acknowledged=外部端点确认，不等于知乎站内发布成功。
 */
export class PublicationService {
  constructor({db, env = process.env, fetchImpl = egressFetch, ledger = null, now = () => new Date(),
    endpoint = env.PRISM_PUBLISH_ENDPOINT || env.PRISM_PUBLICATION_ENDPOINT || '', timeoutMs = 30000} = {}) {
    if (!db) throw error('PublicationService 需要 db');
    this.db = db; this.env = env; this.fetchImpl = fetchImpl; this.ledger = ledger; this.now = now;
    this.endpoint = endpoint; this.timeoutMs = timeoutMs; this.inflight = new Map();
    db.exec(SCHEMA);
  }
  _public(row) {
    if (!row) return null;
    return {idempotencyKey: row.idempotency_key, artifactId: row.artifact_id, contentHash: row.content_hash,
      payload: JSON.parse(row.payload), status: row.status, externalId: row.external_id,
      delivery: row.status === 'pending_external' ? 'not_configured' : row.status === 'external_acknowledged' ? 'external_adapter' : row.status,
      // unknown 与「失败」不是一回事：网络超时后不能判断外部是否已发布，必须禁止自动重试。
      note: row.status === 'unknown'
        ? '外部发布结果未知，可能已发出也可能未发出；禁止自动重试，请用同一幂等键显式核对。'
        : row.status === 'pending_external'
          ? '仅生成本地发布回执，未配置外部发布适配器；不表示内容已发布。'
          : null,
      lastError: row.last_error, createdAt: row.created_at, updatedAt: row.updated_at};
  }
  _audit(row) {
    try { this.ledger?.append('publication', {idempotencyKey: row.idempotency_key, status: row.status, externalId: row.external_id},
      {subject: row.artifact_id}); } catch { /* 台账失败不改变发布登记 */ }
  }
  _validateEndpoint() {
    if (!this.endpoint) return null;
    let url;
    try { url = new URL(this.endpoint); } catch { throw error('发布端点配置不合法', 503); }
    if (url.protocol !== 'https:' || url.username || url.password) throw error('发布端点必须是内嵌无凭证的 HTTPS URL', 503);
    return url.toString();
  }
  /**
   * 幂等登记并尝试一次外部适配器。相同 key/hash 永不重复请求；不同 hash 返回 409。
   * @param {{idempotencyKey:string,artifact:object,payload?:object,approved?:boolean,actor?:string}} input
   */
  async create({idempotencyKey, artifact, payload = artifact, approved, actor = 'local'} = {}) {
    if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim() || idempotencyKey.length > 200) throw error('idempotencyKey 不能为空且不得超过 200 字符');
    idempotencyKey = idempotencyKey.trim();
    if (!artifact || typeof artifact !== 'object') throw error('artifact 不能为空');
    const isApproved = approved === true || artifact.review?.status === 'approved';
    if (!isApproved) throw error('只允许登记已审核通过的成果', 409);
    const artifactId = String(artifact.id || '');
    if (!artifactId) throw error('artifact.id 不能为空');
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw error('payload 必须是 JSON 对象');
    const hash = contentHash(payload), at = this.now().toISOString();
    // 先同步落库再进入任何 await：同进程并发与跨进程唯一约束均安全。
    let row;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      row = this.db.prepare('SELECT * FROM publications WHERE idempotency_key=?').get(idempotencyKey);
      if (row) {
        if (row.content_hash !== hash) throw error('同一幂等键对应不同内容', 409);
        this.db.exec('COMMIT');
        if (row.status === 'publishing' && this.inflight.has(idempotencyKey)) {
          // 让并发复用者等待首次外部确认，避免返回中间态 publishing。
          await this.inflight.get(idempotencyKey);
          row = this.db.prepare('SELECT * FROM publications WHERE idempotency_key=?').get(idempotencyKey);
        }
        return {...this._public(row), replayed: true};
      }
      const endpoint = this._validateEndpoint();
      row = {idempotency_key: idempotencyKey, artifact_id: artifactId, content_hash: hash,
        payload: JSON.stringify(payload), status: endpoint ? 'publishing' : 'pending_external', external_id: null,
        last_error: null, created_at: at, updated_at: at};
      this.db.prepare(`INSERT INTO publications(idempotency_key,artifact_id,content_hash,payload,status,external_id,last_error,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(row.idempotency_key, row.artifact_id, row.content_hash, row.payload, row.status,
        row.external_id, row.last_error, row.created_at, row.updated_at);
      this.db.exec('COMMIT');
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch {}
      throw e;
    }
    let result = this._public(row); this._audit(row);
    if (!this.endpoint) return {...result, replayed: false};
    let settle;
    this.inflight.set(idempotencyKey, new Promise(resolve => { settle = resolve; }));
    try {
      const response = await this.fetchImpl(this.endpoint, {method: 'POST', timeoutMs: this.timeoutMs, label: '显式发布适配器',
        headers: {'Content-Type': 'application/json', Accept: 'application/json'},
        body: JSON.stringify({idempotencyKey, artifactId, contentHash: hash, payload, actor})});
      const text = await response.text();
      let body = null; try { body = JSON.parse(text); } catch { /* 无 JSON 按未知处理 */ }
      const externalId = body?.externalId ?? body?.external_id ?? body?.id ?? null;
      const status = response.ok && externalId ? 'external_acknowledged' : 'unknown';
      const lastError = status === 'unknown' ? (response.ok ? '外部端点未返回 externalId' : `外部端点 HTTP ${response.status}`) : null;
      const updatedAt = this.now().toISOString();
      this.db.prepare('UPDATE publications SET status=?,external_id=?,last_error=?,updated_at=? WHERE idempotency_key=?')
        .run(status, externalId === null ? null : String(externalId).slice(0, 500), lastError, updatedAt, idempotencyKey);
      row = this.db.prepare('SELECT * FROM publications WHERE idempotency_key=?').get(idempotencyKey);
      result = this._public(row); this._audit(row);
    } catch (e) {
      const updatedAt = this.now().toISOString();
      this.db.prepare("UPDATE publications SET status='unknown',last_error=?,updated_at=? WHERE idempotency_key=?")
        .run(String(e?.message || e).replace(/https?:\/\/\S+/g, '[redacted-url]').slice(0, 240), updatedAt, idempotencyKey);
      row = this.db.prepare('SELECT * FROM publications WHERE idempotency_key=?').get(idempotencyKey);
      result = this._public(row); this._audit(row);
    } finally {
      this.inflight.delete(idempotencyKey); settle();
    }
    return {...result, replayed: false};
  }
  /** 显式重试只会读取既有记录，不会再次调用网络；unknown 保持 unknown。 */
  retry(idempotencyKey, input = {}) { return this.create({...input, idempotencyKey}); }
  /** 按幂等键读取。 */
  get(idempotencyKey) { return this._public(this.db.prepare('SELECT * FROM publications WHERE idempotency_key=?').get(idempotencyKey)); }
  /** 列出本地登记，默认最多 100 条。 */
  list({limit = 100, status = null} = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw error('limit 必须是 1-1000 的整数');
    const rows = status ? this.db.prepare('SELECT * FROM publications WHERE status=? ORDER BY created_at DESC LIMIT ?').all(status, limit)
      : this.db.prepare('SELECT * FROM publications ORDER BY created_at DESC LIMIT ?').all(limit);
    return rows.map(row => this._public(row));
  }
}

export default PublicationService;
