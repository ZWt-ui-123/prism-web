/**
 * 轻量 Redis 客户端（RESP2，无第三方依赖）。
 *
 * 为什么不用 redis / ioredis：
 *   本项目部署形态经常是离线或受限环境，新增 npm 依赖会带来安装与供应链风险。
 *   这里只需要 EVAL/PING/AUTH/SELECT/QUIT 五条命令，自己实现协议比引入完整客户端更稳。
 *
 * 安全约定：
 *   - 地址与密码只存在于服务端进程内存；日志、健康接口、错误响应里一律脱敏。
 *   - 支持 rediss://（TLS）；密码优先取 URL，其次取 PRISM_REDIS_PASSWORD。
 *   - 连接与命令都有超时；失败时拒绝全部在途命令，绝不静默返回假结果。
 */
import net from 'node:net';
import tls from 'node:tls';

export class RedisUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RedisUnavailableError';
    this.status = 503;
  }
}

export function redactRedisMessage(value) {
  return String(value ?? '')
    .replace(/rediss?:\/\/[^/\s@]*@/gi, 'redis://***@')
    .replace(/(?:password|passwd|token)=[^\s&]+/gi, 'password=***')
    .slice(0, 300);
}

/** 解析 redis:// 或 rediss://，返回不含密码的安全描述 */
export function parseRedisUrl(raw) {
  let url;
  try { url = new URL(String(raw)); }
  catch { throw new Error('Redis 地址不合法，应为 redis:// 或 rediss://'); }
  if (!['redis:', 'rediss:'].includes(url.protocol)) {
    throw new Error('Redis 地址必须使用 redis:// 或 rediss://');
  }
  const host = String(url.hostname || '').replace(/^\[|\]$/g, '');
  if (!host) throw new Error('Redis 地址缺少主机');
  const port = url.port ? Number(url.port) : 6379;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Redis 端口不合法');
  const dbRaw = String(url.pathname || '').replace(/^\//, '');
  const db = dbRaw ? Number(dbRaw) : 0;
  if (!Number.isInteger(db) || db < 0 || db > 255) throw new Error('Redis DB 编号不合法');
  return {
    host, port, db, tls: url.protocol === 'rediss:',
    password: url.password ? decodeURIComponent(url.password) : '',
    safe: `${url.protocol}//${host}:${port}/${db}`,
  };
}

/** 把命令编码成 RESP 数组 */
export function encodeCommand(args) {
  const parts = [Buffer.from(`*${args.length}\r\n`)];
  for (const arg of args) {
    const value = Buffer.isBuffer(arg) ? arg : Buffer.from(String(arg));
    parts.push(Buffer.from(`$${value.length}\r\n`), value, Buffer.from('\r\n'));
  }
  return Buffer.concat(parts);
}

/**
 * 解析一个 RESP2 帧。数据不完整时返回 null，调用方保留缓冲等待下一包。
 * 返回 {value, next, error}：error 非空表示 Redis 返回的 -ERR。
 * 同时被客户端（响应）和测试用假 Redis（请求）复用。
 */
export function parseRespFrame(buf, offset = 0) {
  if (!Buffer.isBuffer(buf) || offset >= buf.length) return null;
  const type = buf[offset];
  const nl = buf.indexOf('\r\n', offset + 1);
  if (nl < 0) return null;
  const line = buf.toString('utf8', offset + 1, nl);

  if (type === 0x2b) return {value: line, next: nl + 2, error: null};                    // +OK
  if (type === 0x2d) return {value: null, next: nl + 2, error: line};                    // -ERR
  if (type === 0x3a) return {value: Number(line), next: nl + 2, error: null};            // :123
  if (type === 0x24) {                                                                   // $len
    const len = Number(line);
    if (!Number.isFinite(len)) return {value: null, next: nl + 2, error: 'RESP 长度非法'};
    if (len < 0) return {value: null, next: nl + 2, error: null};
    const start = nl + 2;
    if (buf.length < start + len + 2) return null;
    return {value: buf.toString('utf8', start, start + len), next: start + len + 2, error: null};
  }
  if (type === 0x2a) {                                                                   // *n
    const count = Number(line);
    if (!Number.isFinite(count)) return {value: null, next: nl + 2, error: 'RESP 数组长度非法'};
    if (count < 0) return {value: null, next: nl + 2, error: null};
    const values = [];
    let pos = nl + 2;
    for (let i = 0; i < count; i++) {
      const item = parseRespFrame(buf, pos);
      if (!item) return null;
      values.push(item.error ? {error: item.error} : item.value);
      pos = item.next;
    }
    return {value: values, next: pos, error: null};
  }
  return {value: null, next: nl + 2, error: 'RESP 类型非法'};
}

export class RedisClient {
  constructor({url, password, connectTimeoutMs = 3000, commandTimeoutMs = 5000, createSocket} = {}) {
    this.target = url ? parseRedisUrl(url) : null;
    this.password = password || this.target?.password || String(process.env.PRISM_REDIS_PASSWORD || '');
    this.connectTimeoutMs = connectTimeoutMs;
    this.commandTimeoutMs = commandTimeoutMs;
    this.createSocket = createSocket || ((t) => t.tls
      ? tls.connect({host: t.host, port: t.port, servername: t.host})
      : net.connect({host: t.host, port: t.port}));
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.pending = [];
    this.ready = false;
    this.connecting = null;
    this.closed = false;
    this.lastError = null;
  }

  status() {
    return {connected: this.ready, lastError: this.lastError, target: this.target?.safe || null};
  }

  _fail(cause) {
    this.lastError = redactRedisMessage(cause?.message || cause);
    this.ready = false;
    this.socket = null;
    const waiting = this.pending.splice(0);
    for (const item of waiting) {
      clearTimeout(item.timer);
      item.reject(new RedisUnavailableError(this.lastError || 'Redis 连接中断'));
    }
  }

  _onData(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    let pos = 0;
    while (pos < this.buffer.length) {
      const frame = parseRespFrame(this.buffer, pos);
      if (!frame) break;
      pos = frame.next;
      const item = this.pending.shift();
      if (!item) continue;
      clearTimeout(item.timer);
      if (frame.error) item.reject(new Error(`Redis 错误：${redactRedisMessage(frame.error)}`));
      else item.resolve(frame.value);
    }
    if (pos) this.buffer = this.buffer.subarray(pos);
  }

  /** 握手阶段直接写 socket，不能再走 command()，否则会等待自身连接 Promise */
  _handshake(...args) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        try { this.socket?.destroy(); } catch {}
      }, this.commandTimeoutMs);
      this.pending.push({resolve, reject, timer});
      try { this.socket.write(encodeCommand(args)); }
      catch (e) { clearTimeout(timer); reject(e); }
    });
  }

  async _connect() {
    if (this.ready) return;
    if (this.closed) throw new RedisUnavailableError('Redis 客户端已关闭');
    if (!this.target) throw new RedisUnavailableError('未配置 Redis 地址');
    if (this.connecting) return this.connecting;

    this.connecting = new Promise((resolve, reject) => {
      let settled = false;
      let timer;
      const finish = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) {
          this._fail(err);
          reject(new RedisUnavailableError(redactRedisMessage(err?.message || err)));
        } else resolve();
      };
      let socket;
      try { socket = this.createSocket(this.target); }
      catch (e) { return finish(e); }
      this.socket = socket;
      socket.setNoDelay?.(true);
      timer = setTimeout(() => {
        try { socket.destroy(); } catch {}
        finish(new Error('连接 Redis 超时'));
      }, this.connectTimeoutMs);
      socket.once(this.target.tls ? 'secureConnect' : 'connect', async () => {
        try {
          if (this.password) await this._handshake('AUTH', this.password);
          if (this.target.db) await this._handshake('SELECT', String(this.target.db));
          this.ready = true;
          finish(null);
        } catch (e) {
          try { socket.destroy(); } catch {}
          finish(e);
        }
      });
      socket.on('data', (chunk) => this._onData(chunk));
      socket.on('error', (e) => {
        this._fail(e);
        finish(e);
      });
      socket.on('close', () => {
        if (this.socket === socket) this._fail(new Error('Redis 连接已关闭'));
      });
    });
    try { await this.connecting; }
    finally { this.connecting = null; }
  }

  async command(...args) {
    if (this.closed) throw new RedisUnavailableError('Redis 客户端已关闭');
    await this._connect();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // 超时后必须断开并清空在途命令：否则迟到的响应会错位匹配到下一条命令。
        try { this.socket?.destroy(); } catch {}
        this._fail(new Error(`Redis 命令超时（${this.commandTimeoutMs}ms）`));
      }, this.commandTimeoutMs);
      this.pending.push({resolve, reject, timer});
      try { this.socket.write(encodeCommand(args)); }
      catch (e) {
        clearTimeout(timer);
        const idx = this.pending.findIndex((p) => p.timer === timer);
        if (idx >= 0) this.pending.splice(idx, 1);
        reject(new RedisUnavailableError(redactRedisMessage(e?.message || e)));
      }
    });
  }

  async ping() {
    const reply = await this.command('PING');
    return String(reply || '').toUpperCase() === 'PONG';
  }

  async quit() {
    if (this.closed) return;
    this.closed = true;
    if (this.ready) {
      try { this.socket.write(encodeCommand(['QUIT'])); } catch {}
    }
    try { this.socket?.destroy(); } catch {}
    this._fail(new Error('客户端已关闭'));
  }
}
