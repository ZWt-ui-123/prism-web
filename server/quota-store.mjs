/**
 * 共享配额后端：把「单 IP + 全站」两层滑动窗口放进 Redis，使多个服务实例
 * 共用同一份额度计数。Lua 脚本保证「检查 + 写入」原子，避免并发下超卖。
 *
 * 之前计数在进程内存里：N 个实例 = N 份独立额度，实际额度被放大 N 倍。
 * 本模块提供三种实现：
 *   - MemoryQuotaBackend：本地模式与单元测试使用；
 *   - RedisQuotaBackend：生产共享模式；
 *   - SharedQuotaBackend：包装层，配置 Redis 时的故障策略与状态上报。
 */
import {randomUUID, createHash} from 'node:crypto';
import {RedisClient, RedisUnavailableError, redactRedisMessage} from './redis-client.mjs';

/** 每次命中生成唯一成员，保证同一毫秒的并发请求不会在 ZSET 里互相覆盖 */
export function quotaMember() {
  return `${Date.now()}-${randomUUID()}`;
}

/** IP 可能很长（IPv6 + 端口），过长时哈希，避免 Redis key 无限膨胀 */
export function quotaKeyPart(value) {
  const raw = String(value || 'unknown');
  if (raw.length <= 80 && /^[0-9a-fA-F.:%_-]+$/.test(raw)) return raw;
  return createHash('sha256').update(raw).digest('hex').slice(0, 40);
}

// KEYS: 全站窗口、单 IP 窗口（按此顺序）。ARGV: now, member, limit1, window1, limit2, window2...
// 先逐窗检查，全部通过后才统一写入；任一窗口超限直接返回被拦的窗口与重试秒数。
const TAKE_LUA = `
local now = tonumber(ARGV[1])
local member = ARGV[2]
local n = #KEYS
for i = 1, n do
  local limit = tonumber(ARGV[2 + i * 2 - 1])
  local window = tonumber(ARGV[2 + i * 2])
  redis.call('ZREMRANGEBYSCORE', KEYS[i], '-inf', now - window)
  local used = redis.call('ZCARD', KEYS[i])
  if used >= limit then
    local oldest = redis.call('ZRANGE', KEYS[i], 0, 0, 'WITHSCORES')
    local retry = 1
    if oldest[2] then
      retry = math.max(1, math.ceil((window - (now - tonumber(oldest[2]))) / 1000))
    end
    return {0, i, retry}
  end
end
for i = 1, n do
  local window = tonumber(ARGV[2 + i * 2])
  redis.call('ZADD', KEYS[i], now, member)
  redis.call('PEXPIRE', KEYS[i], window + 1000)
end
local counts = {}
for i = 1, n do counts[#counts + 1] = redis.call('ZCARD', KEYS[i]) end
return {1, 0, 0, unpack(counts)}
`;

// 幂等重放归还：成员必须同时存在于全站与本次 IP 的窗口，才允许整组删除。
// 先校验再删除，避免传错 IP 时仍从全站窗口误扣计数。
const REFUND_LUA = `
local member = ARGV[1]
for i = 1, #KEYS do
  if not redis.call('ZSCORE', KEYS[i], member) then return 0 end
end
for i = 1, #KEYS do redis.call('ZREM', KEYS[i], member) end
return 1
`;

// 只读快照：清理过期项后计数，供健康接口展示各模块剩余额度。
const COUNT_LUA = `
local now = tonumber(ARGV[1])
local out = {}
for i = 1, #KEYS do
  redis.call('ZREMRANGEBYSCORE', KEYS[i], '-inf', now - tonumber(ARGV[1 + i]))
  out[#out + 1] = redis.call('ZCARD', KEYS[i])
end
return out
`;

function deny(index, retryAfter) {
  return {allowed: false, blockedIndex: index, retryAfter: Math.max(1, retryAfter || 1), counts: []};
}

function allow(counts) {
  return {allowed: true, blockedIndex: 0, retryAfter: 0, counts};
}

/** 进程内实现：本地默认与降级使用；map 可共享以模拟多实例 */
export class MemoryQuotaBackend {
  constructor({map = new Map()} = {}) {
    this.map = map;
  }

  _live(key, windowMs, now) {
    const list = (this.map.get(key) || []).filter((item) => now - item.ts <= windowMs);
    this.map.set(key, list);
    return list;
  }

  take(specs, now, member) {
    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i];
      const list = this._live(spec.key, spec.windowMs, now);
      if (list.length >= spec.limit) {
        const age = now - list[0].ts;
        return deny(i, Math.ceil((spec.windowMs - age) / 1000));
      }
    }
    const counts = specs.map((spec) => {
      const list = this._live(spec.key, spec.windowMs, now);
      list.push({ts: now, member});
      this.map.set(spec.key, list);
      return list.length;
    });
    return allow(counts);
  }

  refund(specs, _now, member) {
    // 与 Redis 脚本保持一致：只有每个窗口都找到同一成员时才整组归还。
    const present = specs.every((spec) =>
      (this.map.get(spec.key) || []).some((item) => item.member === member));
    if (!present) return;
    for (const spec of specs) {
      const list = this.map.get(spec.key) || [];
      const index = list.map((item) => item.member).lastIndexOf(member);
      if (index >= 0) list.splice(index, 1);
      if (list.length) this.map.set(spec.key, list);
      else this.map.delete(spec.key);
    }
  }

  count(specs, now) {
    return specs.map((spec) => this._live(spec.key, spec.windowMs, now).length);
  }
}

/** Redis 共享实现：所有窗口操作在服务端脚本内完成，跨实例原子 */
export class RedisQuotaBackend {
  constructor({client, keyPrefix = 'prism:quota:', hashTag = 'quota'} = {}) {
    if (!client) throw new Error('RedisQuotaBackend 需要客户端实例');
    this.client = client;
    this.keyPrefix = keyPrefix;
    // EVAL 要求所有 key 位于同一哈希槽；用统一 hash tag 兼容 Redis Cluster。
    this.hashTag = String(hashTag || '');
  }

  _keys(specs) {
    const tag = this.hashTag ? `{${this.hashTag}}` : '';
    return specs.map((spec) => this.keyPrefix + tag + spec.key);
  }

  async take(specs, now, member) {
    const args = [String(now), member];
    for (const spec of specs) args.push(String(spec.limit), String(spec.windowMs));
    const reply = await this.client.command(
      'EVAL', TAKE_LUA, String(specs.length), ...this._keys(specs), ...args);
    if (!Array.isArray(reply) || reply.length < 3) throw new Error('Redis 配额脚本返回格式异常');
    const [ok, index, retry, ...counts] = reply.map(Number);
    return ok === 0 ? deny(Math.max(0, index - 1), retry) : allow(counts);
  }

  async refund(specs, _now, member) {
    await this.client.command(
      'EVAL', REFUND_LUA, String(specs.length), ...this._keys(specs), member);
  }

  async count(specs, now) {
    const args = [String(now), ...specs.map((spec) => String(spec.windowMs))];
    const reply = await this.client.command(
      'EVAL', COUNT_LUA, String(specs.length), ...this._keys(specs), ...args);
    if (!Array.isArray(reply)) throw new Error('Redis 计数脚本返回格式异常');
    return reply.map(Number);
  }
}

/**
 * 故障策略包装层：
 *   fail_closed（默认）：Redis 不可用时拒绝计费请求，明确告知，绝不退回本地计数
 *     ——否则每个实例各发一份额度，共享上限会被悄悄放大。
 *   local：显式允许降级为进程内计数，健康接口标记 fallbackActive，供可用性优先场景使用。
 */
export class SharedQuotaBackend {
  constructor({redis = null, failMode = 'fail_closed', onFallback} = {}) {
    this.redis = redis;
    this.failMode = failMode === 'local' ? 'local' : 'fail_closed';
    this.fallback = new MemoryQuotaBackend();
    this.lastError = null;
    this.fallbackActive = false;
    this.onFallback = typeof onFallback === 'function' ? onFallback : null;
  }

  _record(cause) {
    const previous = this.lastError;
    this.lastError = redactRedisMessage(cause?.message || cause || '未知 Redis 错误');
    if (!previous && this.onFallback) {
      try { this.onFallback(this.lastError); } catch {}
    }
  }

  _closed() {
    const err = new Error('共享额度存储（Redis）不可用，本次计费请求已拒绝；未使用本地计数放行，也未返回任何替代数据。');
    err.status = 503;
    return err;
  }

  async verify() {
    if (!this.redis) return {mode: 'memory', ok: true};
    try {
      const ok = await this.redis.client.ping();
      this.lastError = null;
      return {mode: 'redis', ok};
    } catch (e) {
      this._record(e);
      return {mode: 'redis', ok: false, error: this.lastError};
    }
  }

  async take(specs, now, member) {
    if (!this.redis) return this.fallback.take(specs, now, member);
    try {
      const result = await this.redis.take(specs, now, member);
      this.lastError = null;
      this.fallbackActive = false;
      return result;
    } catch (e) {
      this._record(e);
      if (this.failMode === 'local') {
        this.fallbackActive = true;
        return this.fallback.take(specs, now, member);
      }
      throw this._closed();
    }
  }

  async refund(specs, now, member) {
    if (!this.redis) return this.fallback.refund(specs, now, member);
    try {
      await this.redis.refund(specs, now, member);
      this.lastError = null;
    } catch (e) {
      this._record(e);
      // 归还发生在请求已成功之后：不能因为归还失败而把成功请求变成失败。
      if (this.failMode === 'local') {
        this.fallbackActive = true;
        this.fallback.refund(specs, now, member);
      }
    }
  }

  async count(specs, now) {
    if (!this.redis) return this.fallback.count(specs, now);
    try {
      const result = await this.redis.count(specs, now);
      this.lastError = null;
      return result;
    } catch (e) {
      this._record(e);
      if (this.failMode === 'local') {
        this.fallbackActive = true;
        return this.fallback.count(specs, now);
      }
      throw this._closed();
    }
  }

  status() {
    const client = this.redis?.client;
    const connection = typeof client?.status === 'function' ? client.status() : null;
    return {
      mode: this.redis ? 'redis' : 'memory',
      shared: Boolean(this.redis),
      connected: connection?.connected ?? null,
      target: connection?.target || null,
      failMode: this.failMode,
      fallbackActive: this.fallbackActive,
      lastError: this.lastError,
      note: !this.redis
        ? '单实例模式：额度计数在本进程内存，多实例部署必须配置 Redis。'
        : this.fallbackActive
          ? 'Redis 不可用，已按配置降级为单实例计数，跨实例共享上限无法保证。'
          : this.lastError
            ? 'Redis 最近一次操作失败，当前按 fail_closed 拒绝计费请求。'
            : '多个实例共享同一份额度计数。',
    };
  }

  async close() {
    if (!this.redis?.client) return;
    try { await this.redis.client.quit(); } catch {}
  }
}

/** 从环境变量创建后端；未配置地址时为单实例内存模式 */
export function createQuotaBackend({env = process.env} = {}) {
  const failMode = env.PRISM_REDIS_FAIL_MODE === 'local' ? 'local' : 'fail_closed';
  const url = String(env.PRISM_REDIS_URL || env.REDIS_URL || '').trim();
  if (!url) {
    return new SharedQuotaBackend({failMode, onFallback: (msg) => console.warn(`[配额] ${msg}`)});
  }
  let client;
  try {
    client = new RedisClient({
      url,
      password: env.PRISM_REDIS_PASSWORD || '',
      connectTimeoutMs: Number(env.PRISM_REDIS_CONNECT_TIMEOUT_MS || 3000),
      commandTimeoutMs: Number(env.PRISM_REDIS_COMMAND_TIMEOUT_MS || 5000),
    });
  } catch (e) {
    throw new Error(`PRISM_REDIS_URL 配置无效：${redactRedisMessage(e.message)}`);
  }
  const redis = new RedisQuotaBackend({
    client,
    keyPrefix: env.PRISM_REDIS_KEY_PREFIX || 'prism:quota:',
    hashTag: env.PRISM_REDIS_HASH_TAG === '' ? '' : (env.PRISM_REDIS_HASH_TAG || 'quota'),
  });
  return new SharedQuotaBackend({
    redis, failMode,
    onFallback: (msg) => console.warn(`[配额] ${msg}`),
  });
}

export {RedisUnavailableError};
