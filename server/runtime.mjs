/**
 * 运行时能力自检：真实写入/读回探针，跨进程启动标记，以及可注入环境的诊断快照。
 */
import {
  closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync,
  readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import {isIP} from 'node:net';
import {join} from 'node:path';

const PROBE_FILE = '.prism-runtime-probe.json';
const PROBE_VERSION = 1;

function validProbe(value) {
  return value?.version === PROBE_VERSION && Number.isSafeInteger(value.boots) && value.boots > 0
    && Number.isInteger(value.pid) && value.pid > 0 && typeof value.nonce === 'string' && value.nonce.length >= 16;
}

function writeProbe(path, value) {
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
  const fd = openSync(temp, 'wx', 0o600);
  try {
    writeFileSync(fd, JSON.stringify(value));
    fsyncSync(fd);
  } finally { closeSync(fd); }
  try { renameSync(temp, path); }
  catch (e) { try { rmSync(temp, {force: true}); } catch {} throw e; }
}

/**
 * 写入探针并读回比对；只有「另一个进程留下的有效标记」才证明跨启动保留。
 * 单独存在 prism.sqlite 等业务文件不能证明持久化，因此不再作为 durable 证据。
 */
export function probeStorage(dataDir) {
  const probePath = join(dataDir, PROBE_FILE);
  let writable = false;
  let persistent = false;
  let boots = 0;
  let evidence = 'none';
  try {
    if (!existsSync(dataDir)) mkdirSync(dataDir, {recursive: true});
    let previous = null;
    try {
      const parsed = JSON.parse(readFileSync(probePath, 'utf8'));
      if (validProbe(parsed)) previous = parsed;
    } catch { /* 损坏探针不是持久化证据，本次会重新写入 */ }
    if (previous && previous.pid !== process.pid) {
      persistent = true;
      evidence = 'probe';
      boots = previous.boots;
    }
    const marker = {
      version: PROBE_VERSION,
      boots: boots + 1,
      at: new Date().toISOString(),
      pid: process.pid,
      nonce: `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    };
    writeProbe(probePath, marker);
    const readBack = JSON.parse(readFileSync(probePath, 'utf8'));
    writable = validProbe(readBack) && readBack.nonce === marker.nonce && readBack.boots === marker.boots;
  } catch {
    writable = false;
  }

  const level = !writable ? 'readonly' : persistent ? 'durable' : 'unverified';
  const note = {
    readonly: '数据目录不可写或探针读回失败。研究记录无法可靠保存，请检查挂载权限或改用可写目录。',
    unverified: '数据目录可写且探针读回成功，但尚无其他进程启动留下的有效标记，不能证明重启后保留。若部署在容器临时文件系统上，重启可能丢失记录，建议重启确认或及时导出。',
    durable: `数据目录可写且读回成功，检测到上次进程启动的探针仍在，本机已启动 ${boots + 1} 次。`,
  }[level];
  return {level, writable, persistent, evidence, path: dataDir, boots: boots + (writable ? 1 : 0), note};
}

function ipToBytes(ip) {
  const version = isIP(ip);
  if (version === 4) return ip.split('.').map(Number);
  if (version !== 6) return null;
  let text = ip.toLowerCase();
  const zone = text.indexOf('%');
  if (zone >= 0) text = text.slice(0, zone);
  if (text.includes('.')) {
    const index = text.lastIndexOf(':');
    const v4 = text.slice(index + 1).split('.').map(Number);
    text = `${text.slice(0, index)}:${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const [left, right] = text.split('::');
  const l = left ? left.split(':') : [];
  const r = right !== undefined && right ? right.split(':') : [];
  const words = right !== undefined
    ? [...l, ...Array(8 - l.length - r.length).fill('0'), ...r]
    : l;
  return words.length === 8 ? words.flatMap(w => [parseInt(w.slice(0, 2) || '0', 16), parseInt(w.slice(2) || '0', 16)]) : null;
}

export function parseCIDR(value) {
  const [ip, prefixRaw, extra] = String(value || '').trim().split('/');
  if (extra !== undefined) return null;
  const bytes = ipToBytes(ip);
  if (!bytes) return null;
  const version = isIP(ip);
  const prefix = prefixRaw === undefined ? bytes.length * 8 : Number(prefixRaw);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > bytes.length * 8) return null;
  return {version, bytes, prefix};
}

function cidrContains(cidr, address) {
  const mapped = String(address).toLowerCase().match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  const bytes = cidr.version === 4 && mapped ? mapped[1].split('.').map(Number) : ipToBytes(address);
  if (!bytes || (cidr.version === 4 ? isIP(mapped ? mapped[1] : address) : isIP(address)) !== cidr.version) return false;
  const full = Math.floor(cidr.prefix / 8);
  for (let i = 0; i < full; i++) if (bytes[i] !== cidr.bytes[i]) return false;
  const remaining = cidr.prefix % 8;
  if (remaining && (bytes[full] >> (8 - remaining)) !== (cidr.bytes[full] >> (8 - remaining))) return false;
  return true;
}

/** 支持 CIDR/IP；PRISM_TRUST_PROXY=true 仅信任本机回环，绝不默认信任所有来源。 */
export function parseTrustedProxies(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return [];
  if (['true', '1', 'yes', 'on'].includes(raw.toLowerCase())) return ['127.0.0.1/8', '::1/128'];
  const invalid = [];
  const valid = [];
  for (const item of raw.split(',').map(s => s.trim()).filter(Boolean)) {
    const cidr = parseCIDR(item);
    if (cidr) valid.push(item);
    else invalid.push(item);
  }
  if (invalid.length) throw new Error('可信代理配置包含无效 IP 或 CIDR');
  return valid;
}

export function isTrustedProxy(address, trusted) {
  if (!address) return false;
  let candidate = String(address).trim().toLowerCase();
  if (candidate.startsWith('[')) {
    const end = candidate.indexOf(']');
    if (end < 0) return false;
    candidate = candidate.slice(1, end);
  } else if (/:\d{1,5}$/.test(candidate) && isIP(candidate.slice(0, candidate.lastIndexOf(':'))) > 0) {
    // socket.remoteAddress 通常不含端口，但测试/代理头可能携带；只在确实能解析时去掉。
    candidate = candidate.slice(0, candidate.lastIndexOf(':'));
  }
  if (isIP(candidate.replace(/%.*/, '')) === 0) return false;
  const rules = Array.isArray(trusted) ? trusted : parseTrustedProxies(trusted);
  return rules.some(rule => cidrContains(parseCIDR(rule), candidate));
}

export function validPort(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return null;
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

/** remoteAddr 可为 socket.remoteAddress；env 仅供诊断工具测试注入。 */
export function probeRuntime(remoteAddr, opts = {}) {
  if (remoteAddr && typeof remoteAddr === 'object') { opts = remoteAddr; remoteAddr = opts.remoteAddr; }
  const env = opts.env || process.env;
  const injectedPort = validPort(env.PORT);
  const prismPort = validPort(env.PRISM_PORT);
  let trustedProxies = [];
  let proxyConfigError = null;
  try { trustedProxies = parseTrustedProxies(env.PRISM_TRUST_PROXY); }
  catch { proxyConfigError = 'PRISM_TRUST_PROXY 包含无效 IP 或 CIDR，已忽略'; }
  return {
    node: process.version,
    platform: process.platform,
    portFrom: injectedPort ? 'PORT 环境变量（平台注入）' : prismPort ? 'PRISM_PORT 环境变量' : '本地默认',
    port: injectedPort || prismPort || 4318,
    behindProxy: isTrustedProxy(remoteAddr, trustedProxies),
    trustedProxies,
    proxyConfigError,
    remoteAddr: remoteAddr || null,
    pid: process.pid,
    uptimeSec: Math.round(process.uptime()),
    memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
  };
}

/** 只 stat 已知数据文件及台账归档段，不递归遍历知识库内容。 */
export function probeDataSize(dataDir) {
  const out = {'prism.sqlite': 0, 'evidence-ledger.jsonl': 0, 'queue.jsonl': 0};
  let archivedBytes = 0;
  let names;
  try { names = readdirSync(dataDir); } catch { names = []; }
  for (const name of ['prism.sqlite', 'evidence-ledger.jsonl', 'queue.jsonl']) {
    try { out[name] = existsSync(join(dataDir, name)) ? statSync(join(dataDir, name)).size : 0; }
    catch { out[name] = -1; }
  }
  for (const name of names) {
    if (!name.startsWith('evidence-ledger.jsonl.') || !/\.\d{13}(?:[.-].*)?$/.test(name)) continue;
    try { archivedBytes += statSync(join(dataDir, name)).size; } catch { /* 并发轮转时归档可能已移动 */ }
  }
  out['evidence-ledger.archivedBytes'] = archivedBytes;
  return out;
}

export function clearProbe(dataDir) {
  try { rmSync(join(dataDir, PROBE_FILE), {force: true}); } catch { /* 无文件即视为已清理 */ }
}
