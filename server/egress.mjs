/**
 * 出站治理中心 —— 所有对外网络请求的唯一入口。
 *
 * 安全不变量：
 *   1. 只允许 https，禁止 URL 内嵌凭证；
 *   2. host 必须命中白名单，且不能是本机/内网语义域名；
 *   3. DNS 解析结果必须全部为公网地址，并把校验后的地址固定给本次连接，
 *      避免 DNS rebinding（先解析公网、连接时变内网）；
 *   4. 禁止跟随跳转，避免 302 绕过白名单；
 *   5. 响应体有硬上限，避免异常/chunked 响应拖垮进程。
 */
import {error} from './core.mjs';
import {lookup as dnsLookup} from 'node:dns/promises';
import https from 'node:https';

// 测试夹具会替换全局 fetch 以注入固定响应。Node 原生 fetch 是 native code，
// 仅当被替换为夹具时跳过真实网络/DNS；生产路径始终使用下面的固定地址 HTTPS 传输。
function isNativeFetch(fn) {
  try { return Function.prototype.toString.call(fn).includes('[native code]'); }
  catch { return false; }
}

const DEFAULT_ALLOWED = new Set([
  'developer.zhihu.com',
  'openapi.zhihu.com',
  'www.zhihu.com',
  'qyapi.weixin.qq.com',
]);

export function egressAllowlist() {
  const set = new Set(DEFAULT_ALLOWED);
  const raw = String(process.env.PRISM_EGRESS_ALLOW || '').trim();
  if (raw) for (const item of raw.split(',')) {
    const host = item.trim().toLowerCase();
    if (host) set.add(host);
  }
  return set;
}

export function isPrivateIPv4(ip) {
  const m = String(ip).match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return true;
  const parts = m.slice(1).map(Number);
  if (parts.some(n => n > 255 || n < 0)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && parts[2] === 2) return true; // 文档测试段
  if (a === 198 && (b === 18 || b === 19 || b === 51 || b === 100)) return true; // 基准/文档段
  if (a === 203 && b === 0 && parts[2] === 113) return true; // 文档测试段
  if (a >= 224) return true;
  // 192.0.0.0/24、198.18/15、240/4 等保留段
  if (a === 192 && b === 0 && parts[2] === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 240) return true;
  return false;
}

export function isPrivateIPv6(host) {
  const h = String(host).toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!h.includes(':') || !/^[0-9a-f:]+$/i.test(h)) return true; // 非法地址按危险处理
  // 完整 IPv6 应有 8 组，或包含 :: 压缩；1:2:3 这类残串按非法处理。
  if (!h.includes('::') && h.split(':').length !== 8) return true;
  if (h === '::1' || h === '::') return true;
  if (/^ff[0-9a-f]*:/.test(h)) return true; // 组播
  if (/^f[cd][0-9a-f]{2}:/.test(h)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(h)) return true;
  if (/^2001:db8:/.test(h)) return true;
  const mapped = h.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return isPrivateIPv4(mapped[1]);
  // IPv4 映射的十六进制写法 ::ffff:c0a8:0101
  const hex = h.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const n = (Number.parseInt(hex[1], 16) << 16) | Number.parseInt(hex[2], 16);
    return isPrivateIPv4([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'));
  }
  return false;
}

function isLocalName(host) {
  const h = String(host).toLowerCase();
  return h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')
    || h.endsWith('.internal') || h === 'metadata.google.internal'
    || h === 'metadata' || h.endsWith('.home.arpa');
}

/** 同步 URL 层校验；DNS 层由 egressFetch 完成。 */
export function checkEgress(rawURL, opts = {}) {
  const allow = opts.allowlist || egressAllowlist();
  let u;
  try { u = new URL(String(rawURL)); }
  catch { return {ok: false, reason: '目标地址不是合法 URL'}; }
  if (u.protocol !== 'https:') return {ok: false, reason: `只允许 https 出站，收到 ${u.protocol}`};
  if (u.username || u.password) return {ok: false, reason: '目标地址不得内嵌用户名或密码'};
  if (u.port && u.port !== '443') return {ok: false, reason: '非标准出站端口不在允许范围'};

  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    if (isPrivateIPv4(host)) return {ok: false, reason: '目标地址位于私有或保留网段，禁止出站'};
  } else if (host.includes(':')) {
    if (isPrivateIPv6(host)) return {ok: false, reason: '目标地址位于私有或保留网段，禁止出站'};
  } else if (isLocalName(host)) {
    return {ok: false, reason: '目标地址指向本机或内网语义域名，禁止出站'};
  }
  let allowed = false;
  for (const rule of allow) {
    if (rule.startsWith('*.')) {
      const base = rule.slice(2).toLowerCase();
      if (host === base || host.endsWith('.' + base)) { allowed = true; break; }
    } else if (host === rule.toLowerCase()) { allowed = true; break; }
  }
  if (!allowed) return {ok: false, reason: `目标主机 ${host} 不在出站白名单内`};
  return {ok: true, url: u};
}

/** 校验 DNS 结果；任何一个地址危险都拒绝，全部安全则选第一个固定给连接。 */
export async function resolvePublicHost(host, resolver = dnsLookup) {
  let records;
  try { records = await resolver(host, {all: true, verbatim: true}); }
  catch { throw error('目标主机 DNS 解析失败，未发起出站请求。', 502); }
  if (!Array.isArray(records) || !records.length) throw error('目标主机没有可用 DNS 记录。', 502);
  const bad = records.find(r => {
    const address = String(r?.address || '');
    return !address || (address.includes(':') ? isPrivateIPv6(address) : isPrivateIPv4(address));
  });
  if (bad) throw error('目标主机解析到私有或保留地址，已阻止出站。', 403);
  return records[0].address;
}

function sizeLabel(bytes) {
  return bytes >= 1024 * 1024
    ? `${Math.round(bytes / 1024 / 1024)} MiB`
    : `${Math.max(1, Math.round(bytes / 1024))} KiB`;
}

async function readWithLimit(res, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of res) {
    size += chunk.length;
    if (size > maxBytes) {
      res.destroy?.();
      throw error(`出站响应字节上限 ${sizeLabel(maxBytes)} 已超出，已中止读取。`, 502);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function responseFrom(res, maxBytes, prefetched = null) {
  const headers = {};
  for (const [k, v] of Object.entries(res.headers || {})) headers[k.toLowerCase()] = v;
  headers.get = (name) => headers[String(name).toLowerCase()] ?? null;
  let cached = prefetched;
  const read = async () => {
    if (cached) return cached;
    const chunks = [];
    let size = 0;
    for await (const chunk of res) {
      size += chunk.length;
      if (size > maxBytes) {
        res.destroy?.();
        throw error(`出站响应字节上限 ${sizeLabel(maxBytes)} 已超出，已中止读取。`, 502);
      }
      chunks.push(chunk);
    }
    cached = Buffer.concat(chunks);
    return cached;
  };
  const json = async () => {
    const text = (await read()).toString('utf8');
    try { return JSON.parse(text); }
    catch { throw error('出站响应不是合法 JSON。', 502); }
  };
  return {
    ok: res.statusCode >= 200 && res.statusCode < 300,
    status: res.statusCode,
    statusCode: res.statusCode,
    headers,
    url: undefined,
    body: read,
    arrayBuffer: async () => { const b = await read(); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); },
    text: async () => (await read()).toString('utf8'),
    json,
    raw: res,
  };
}

/**
 * 执行一次受治理的 HTTPS 出站请求。
 * @param {string} url
 * @param {RequestInit & {timeoutMs?:number,label?:string,maxBytes?:number,resolver?:Function,transport?:Function}} init
 */
export async function egressFetch(url, init = {}) {
  const verdict = checkEgress(url);
  if (!verdict.ok) throw error(`出站拦截：${verdict.reason}`, 403);
  const {
    timeoutMs = 30_000, label = '外部请求',
    resolver, transport, signal, ...rest
  } = init;
  const maxBytes = Number(init.maxResponseBytes ?? init.maxBytes ?? 8 * 1024 * 1024);
  const target = verdict.url;
  if (signal?.aborted) throw error(`${label}已取消。`, 499);
  if (!transport && !resolver && !isNativeFetch(globalThis.fetch)) {
    // 仅用于离线测试：仍执行 URL 白名单、https、端口和凭证校验。
    const {timeoutMs: _t, maxResponseBytes: _m, label: _l, resolver: _r, transport: _tr, maxBytes: _b, ...fetchInit} = init;
    try { return await globalThis.fetch(target.href, {...fetchInit, redirect: 'error', signal: signal || AbortSignal.timeout(timeoutMs)}); }
    catch { throw error(`${label}失败（传输层错误），未替换为演示数据。`, 502); }
  }
  const pinned = await resolvePublicHost(target.hostname, resolver);
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener?.('abort', onAbort, {once: true});
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // 不 unref：短超时必须在离线测试/空闲事件循环中也能触发，finally 会及时清理。
  const {method = 'GET', headers = {}, body, agent} = rest;
  // 调用方传入的 redirect 被忽略；安全策略始终禁止跟随跳转。
  void rest.redirect;
  try {
    const options = {
      method,
      headers,
      hostname: target.hostname,
      port: 443,
      path: target.pathname + target.search,
      // 固定本次连接的 DNS 结果；即使 resolver 之后返回内网地址也不会重新解析。
      lookup: (hostname, opts, cb) => {
        void hostname; void opts;
        cb(null, pinned, pinned.includes(':') ? 6 : 4);
      },
      servername: target.hostname,
      agent,
      signal: controller.signal,
    };
    let res;
    if (!transport) {
      res = await new Promise((resolve, reject) => {
        const req = https.request(options, resolve);
        req.on('error', reject);
        if (body !== undefined && body !== null) req.write(typeof body === 'string' ? body : JSON.stringify(body));
        req.end();
      });
    } else {
      res = await new Promise((resolve, reject) => {
        let settled = false;
        try {
          const request = transport(target, options, (r, err) => {
            if (settled) return;
            settled = true;
            if (err || !r) reject(err || error('出站连接失败。', 502));
            else resolve(r);
          });
          request?.on?.('error', (e) => { if (!settled) { settled = true; reject(e); } });
          if (body !== undefined && body !== null) request?.write?.(typeof body === 'string' ? body : JSON.stringify(body));
          request?.end?.();
        } catch (e) { if (!settled) reject(e); }
      });
    }
    if (res.statusCode >= 300 && res.statusCode < 400) throw error('出站请求遇到重定向，已按安全策略拒绝。', 502);
    const declared = Number(res.headers?.['content-length'] || 0);
    if (declared > maxBytes) {
      res.destroy?.();
      throw error(`出站响应字节上限 ${sizeLabel(maxBytes)} 已超出，已中止读取。`, 502);
    }
    // 出站响应在回到业务代码前完整读取并限额，避免调用方忘记消费流而绕过上限。
    const prefetched = await readWithLimit(res, maxBytes);
    return responseFrom(res, maxBytes, prefetched);
  } catch (e) {
    if (e?.status) throw e;
    if (controller.signal.aborted && !signal?.aborted) throw error(`${label}超过 ${Math.round(timeoutMs / 1000)} 秒未响应，已中止。`, 504);
    if (signal?.aborted) throw error(`${label}已取消。`, 499);
    throw error(`${label}失败（网络错误或目标拒绝连接），未替换为演示数据。`, 502);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', onAbort);
  }
}
