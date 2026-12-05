/**
 * 分模块额度预算 —— 在整体限流之上，按「能力类别」再分配一份日预算。
 *
 * 为什么现有双层限流还不够：
 *   实测知乎各接口额度差异极大（搜索 5000、直答 100、小工具 10）。
 *   一个全站统一配额无法表达这种差异：若按最紧的小工具（10 次）设限，
 *   搜索就被白白浪费；若按最松的搜索设限，直答和小工具会被瞬间打干。
 *
 *   真实后果是「一个模块把别的模块饿死」：某位访客连续用直答做语义分析，
 *   把 100 次额度用光，随后所有人点「生成 PPT」都收到额度不足——
 *   而小工具的 10 次其实一次都没用过。
 *
 * 本模块给出四类预算，各自独立计数、独立耗尽：
 *   - search    ：知乎搜索 / 全网搜索 / 问题回答（额度充裕）
 *   - zhida     ：直答 + 语义分析（额度紧张，最容易被刷干）
 *   - tools     ：PDF 解析 / PPT 生成（额度极紧）
 *   - knowledge ：知识库检索 / 上传 / 列表（中等）
 *
 * 设计取舍：
 *   - 预算用「滚动 24 小时」而非自然日，避免午夜边界处的雪崩式恢复。
 *   - 每类预算同时有「单 IP」与「全站」两层，与既有 RateLimiter 口径一致。
 *   - 耗尽时返回结构化结果，由调用方生成诚实文案，不静默失败。
 */

/** 各路 capability 归属于哪个预算桶 */
export const BUDGET_BUCKETS = {
  search: ['zhihu_search', 'global_search', 'question_discovery'],
  zhida: ['zhida_openai'],
  tools: ['tools'],
  knowledge: ['knowledge'],
  user: ['user_data', 'creator'],
};

/** 默认预算：按实测额度留出余量，避免把整日额度耗光后无法自检 */
const DEFAULT_BUDGET = {
  search:    {perIp: 60, global: 900,  windowMs: 24 * 3600 * 1000},
  zhida:     {perIp: 8,  global: 60,   windowMs: 24 * 3600 * 1000},
  tools:     {perIp: 2,  global: 6,    windowMs: 24 * 3600 * 1000},
  knowledge: {perIp: 20, global: 200,  windowMs: 24 * 3600 * 1000},
  user:      {perIp: 30, global: 300,  windowMs: 24 * 3600 * 1000},
};

/** 从环境变量覆盖某类预算（便于按部署规模调整） */
function budgetFromEnv(bucket, base) {
  const up = String(bucket).toUpperCase();
  const num = (key, fallback) => {
    const v = Number(process.env[`PRISM_BUDGET_${up}_${key}`]);
    return Number.isFinite(v) && v > 0 ? v : fallback;
  };
  return {
    perIp: num('PER_IP', base.perIp),
    global: num('GLOBAL', base.global),
    windowMs: num('WINDOW_MS', base.windowMs),
  };
}

import {quotaMember,quotaKeyPart} from './quota-store.mjs';

export class BudgetGuard {
  /**
   * @param {object} [opts] 覆盖默认预算，形如 {zhida:{perIp,global,windowMs}}；
   *   另可注入 backend / keyPrefix 以启用多实例共享计数。
   */
  constructor(opts = {}) {
    this.backend = opts.backend || null;
    this.keyPrefix = opts.keyPrefix || 'prism:quota:';
    this.buckets = new Map();
    for (const [name, base] of Object.entries(DEFAULT_BUDGET)) {
      const merged = budgetFromEnv(name, {...base, ...(opts[name] || {})});
      this.buckets.set(name, {
        ...merged,
        ipHits: new Map(),   // ip -> 时间戳数组
        globalHits: [],      // 全站时间戳数组
      });
    }
  }

  /** capability id → 预算桶名；未知能力归入 search（最宽松，避免误伤） */
  bucketOf(capability) {
    const cap = String(capability || '');
    for (const [name, caps] of Object.entries(BUDGET_BUCKETS)) {
      if (caps.includes(cap)) return name;
    }
    return 'search';
  }

  _specs(capability, ip) {
    const name = this.bucketOf(capability);
    const b = this.buckets.get(name);
    if (!b) return [];
    return [
      {key: this.keyPrefix + 'budget:' + name + ':global', limit: b.global, windowMs: b.windowMs},
      {key: this.keyPrefix + 'budget:' + name + ':ip:' + quotaKeyPart(ip), limit: b.perIp, windowMs: b.windowMs},
    ];
  }

  _sweep(list, windowMs, now) {
    let i = 0;
    while (i < list.length && now - list[i] > windowMs) i++;
    if (i) list.splice(0, i);
    return list;
  }

  /**
   * 尝试消费一次预算。
   * @returns {{allowed:boolean,bucket:string,scope?:'ip'|'global',retryAfter:number,used:number,limit:number,remaining:number}}
   */
  consume(capability, ip, now = Date.now()) {
    const bucketName = this.bucketOf(capability);
    const b = this.buckets.get(bucketName);
    if (!b) return {allowed: true, bucket: bucketName, retryAfter: 0, used: 0, limit: 0, remaining: 0};

    const g = this._sweep(b.globalHits, b.windowMs, now);
    if (g.length >= b.global) {
      return {
        allowed: false, bucket: bucketName, scope: 'global',
        retryAfter: Math.max(1, Math.ceil((b.windowMs - (now - g[0])) / 1000)),
        used: g.length, limit: b.global, remaining: 0,
      };
    }

    const key = String(ip || 'unknown');
    const list = this._sweep(b.ipHits.get(key) || [], b.windowMs, now);
    if (list.length >= b.perIp) {
      b.ipHits.set(key, list);
      return {
        allowed: false, bucket: bucketName, scope: 'ip',
        retryAfter: Math.max(1, Math.ceil((b.windowMs - (now - list[0])) / 1000)),
        used: list.length, limit: b.perIp, remaining: 0,
      };
    }

    list.push(now);
    b.ipHits.set(key, list);
    g.push(now);
    // 长期运行时清理空闲 IP，防内存膨胀
    if (b.ipHits.size > 3000) {
      for (const [k, v] of b.ipHits) if (!this._sweep(v, b.windowMs, now).length) b.ipHits.delete(k);
    }
    return {
      allowed: true, bucket: bucketName, retryAfter: 0,
      used: list.length, limit: b.perIp, remaining: Math.max(0, b.perIp - list.length),
    };
  }

  /**
   * 幂等重放归还预算。失败请求/重复请求都不应消耗共享额度。
   */
  refund(capability, ip, now = Date.now()) {
    const bucketName = this.bucketOf(capability);
    const b = this.buckets.get(bucketName);
    if (!b) return;
    const g = this._sweep(b.globalHits, b.windowMs, now);
    if (g.length) g.pop();
    const key = String(ip || 'unknown');
    const list = this._sweep(b.ipHits.get(key) || [], b.windowMs, now);
    if (list.length) list.pop();
    if (list.length) b.ipHits.set(key, list); else b.ipHits.delete(key);
  }

  /**
   * 共享后端版本：把「全局 + 单 IP」两层检查放在同一个 Lua 脚本里原子完成。
   * 返回的 member 必须透传给 refundAsync，否则幂等重放无法精确归还。
   */
  async consumeAsync(capability, ip, now = Date.now(), member = quotaMember()) {
    if (!this.backend) return {...this.consume(capability, ip, now), member};
    const specs = this._specs(capability, ip);
    const bucketName = this.bucketOf(capability);
    if (!specs.length) return {allowed: true, bucket: bucketName, retryAfter: 0, used: 0, limit: 0, remaining: 0, member};
    const result = await this.backend.take(specs, now, member);
    if (!result.allowed) {
      return {
        allowed: false, bucket: bucketName, scope: result.blockedIndex === 0 ? 'global' : 'ip',
        retryAfter: result.retryAfter,
        used: result.blockedIndex === 0 ? specs[0].limit : specs[1].limit,
        limit: result.blockedIndex === 0 ? specs[0].limit : specs[1].limit,
        remaining: 0, member,
      };
    }
    const used = result.counts[1] ?? 0;
    return {
      allowed: true, bucket: bucketName, retryAfter: 0, used,
      limit: specs[1].limit, remaining: Math.max(0, specs[1].limit - used), member,
    };
  }

  async refundAsync(capability, ip, now = Date.now(), member = null) {
    if (!this.backend) return this.refund(capability, ip, now);
    if (!member) return;
    await this.backend.refund(this._specs(capability, ip), now, member);
  }

  /** 共享计数快照：一次 EVAL 取回所有预算桶的全局用量 */
  async snapshotAsync(now = Date.now()) {
    if (!this.backend) return this.snapshot(now);
    const entries = [...this.buckets.entries()];
    const specs = entries.map(([name, b]) => ({
      key: this.keyPrefix + 'budget:' + name + ':global',
      limit: b.global, windowMs: b.windowMs,
    }));
    const counts = await this.backend.count(specs, now);
    const out = {};
    entries.forEach(([name, b], i) => {
      const used = counts[i] ?? 0;
      out[name] = {
        used, limit: b.global, remaining: Math.max(0, b.global - used),
        perIp: b.perIp, windowHours: Math.round(b.windowMs / 3600000 * 10) / 10,
      };
    });
    return out;
  }

  /** 只读快照：供 /api/health 与设置页展示，不消耗预算 */
  snapshot(now = Date.now()) {
    const out = {};
    for (const [name, b] of this.buckets) {
      const g = this._sweep(b.globalHits, b.windowMs, now);
      out[name] = {
        used: g.length,
        limit: b.global,
        remaining: Math.max(0, b.global - g.length),
        perIp: b.perIp,
        windowHours: Math.round(b.windowMs / 3600000 * 10) / 10,
      };
    }
    return out;
  }
}
