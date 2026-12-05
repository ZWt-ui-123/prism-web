import {spawn} from 'node:child_process';
import {egressFetch} from './egress.mjs';
import {error} from './core.mjs';
import {SingleFlight} from './single-flight.mjs';

const BASE = 'https://developer.zhihu.com';
const MIN_VERSION = '0.6.1';

function versionAtLeast(actual, minimum = MIN_VERSION) {
  const parse = value => String(value).match(/(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number);
  const a = parse(actual), b = parse(minimum);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

/**
 * 无 shell 执行 CLI，分离 stdout/stderr，并限制输出与运行时间。
 * 可注入 runner 进行离线测试；runner 返回 {code,stdout,stderr,timedOut}。
 */
export async function spawnCli(command, args, {timeoutMs = 5000, maxOutputBytes = 1024 * 1024, env = process.env} = {}) {
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(command, args, {shell: false, stdio: ['ignore', 'pipe', 'pipe'], env});
    } catch (e) {
      resolve({code: null, stdout: '', stderr: String(e.message || e), timedOut: false}); return;
    }
    let stdout = '', stderr = '', settled = false, exceeded = false;
    const finish = result => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      resolve({stdout, stderr, ...result});
    };
    const capture = (current, chunk, isError) => {
      const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      if (isError) stderr = (stderr + text).slice(0, maxOutputBytes);
      else stdout = (stdout + text).slice(0, maxOutputBytes);
      if (stderr.length >= maxOutputBytes || stdout.length >= maxOutputBytes) {
        if (!exceeded) { exceeded = true; child.kill('SIGKILL'); }
      }
    };
    child.stdout.on('data', chunk => capture(stdout, chunk, false));
    child.stderr.on('data', chunk => capture(stderr, chunk, true));
    child.on('error', e => finish({code: null, timedOut: false, error: String(e.message || e)}));
    child.on('close', (code, signal) => finish({
      code, signal, timedOut: false,
      ...(exceeded ? {outputExceeded: true} : {}),
    }));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({code: null, timedOut: true});
    }, timeoutMs);
    timer.unref?.();
  });
}

function boundedInteger(value, fallback, min, max, name) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) throw error(`${name} 必须是 ${min}-${max} 的整数`);
  return value;
}

/** 保守规范化：只映射上游实际返回的字段，不补造标题、链接或互动数据。 */
export function normalizeRadarResults(raw, channel) {
  const root = raw && typeof raw === 'object' ? raw : {};
  const data = root.data && typeof root.data === 'object' ? root.data : root;
  const candidates = Array.isArray(raw) ? raw
    : [raw.data, data, data.data, data.items, data.results, data.list, data.hot_list, data.hotList, root.items, root.results, root.hot_list]
      .find(Array.isArray) || [];
  const items = candidates.filter(item => item && typeof item === 'object' && !Array.isArray(item)).map(item => {
    const target = item.target && typeof item.target === 'object' ? item.target : item;
    const out = {id: target.id ?? target.url ?? null, title: target.title ?? target.question?.title ?? target.name ?? null,
      url: target.url ?? target.link ?? null, excerpt: target.excerpt ?? target.description ?? target.summary ?? null,
      author: target.author ?? null, metrics: target.metrics ?? null};
    if (target.rank !== undefined) out.rank = target.rank;
    return out;
  });
  return {items, total: items.length, channel, fetchedAt: new Date().toISOString()};
}

/** 知乎雷达：CLI 优先、HTTP 兜底，启动时只探测一次 CLI。 */
export class ZhihuRadar {
  constructor({env = process.env, fetchImpl = egressFetch, runner = spawnCli, now = () => new Date(), probeTimeoutMs = 5000,
    maxOutputBytes = 1024 * 1024, timeoutMs = 30000, cliCommand = 'zhihu-cli'} = {}) {
    this.env = env; this.fetchImpl = fetchImpl; this.runner = runner; this.now = now;
    this.probeTimeoutMs = probeTimeoutMs; this.maxOutputBytes = maxOutputBytes; this.timeoutMs = timeoutMs;
    this.cliCommand = cliCommand;
    this.flight = new SingleFlight({maxConcurrency: 16, maxSize: 128});
    this.probePromise = null; this.timer = null; this.running = false;
    this.state = {cli: {state: 'unknown', version: null, supported: false, reason: null},
      http: {configured: Boolean(env.ZHIHU_ACCESS_SECRET)}, channel: 'unknown', lastError: null, lastSuccessAt: null};
  }
  /** 探测一次 --version；capabilities 仅作诊断，版本不合格即整体降级。 */
  probe() {
    if (this.probePromise) return this.probePromise;
    this.probePromise = (async () => {
      const result = await this.runner(this.cliCommand, ['--version'], {
        timeoutMs: this.probeTimeoutMs, maxOutputBytes: this.maxOutputBytes, env: this.env,
      });
      const output = String(result?.stdout || '').trim();
      const match = output.match(/\d+\.\d+\.\d+(?:[-+][\w.-]+)?/);
      if (result?.timedOut) this.state.cli = {state: 'unavailable', version: null, supported: false, reason: 'probe_timeout'};
      else if (result?.outputExceeded) this.state.cli = {state: 'unavailable', version: null, supported: false, reason: 'output_limit'};
      else if (result?.code !== 0 || result?.error) this.state.cli = {state: 'unavailable', version: match?.[0] || null, supported: false, reason: 'probe_failed'};
      else if (!match || !versionAtLeast(match[0])) this.state.cli = {state: 'unavailable', version: match?.[0] || null, supported: false, reason: 'version_unsupported'};
      else {
        this.state.cli = {state: 'available', version: match[0], supported: true, reason: null};
        try {
          const caps = await this.runner(this.cliCommand, ['capabilities'], {timeoutMs: this.probeTimeoutMs,
            maxOutputBytes: this.maxOutputBytes, env: this.env});
          this.state.cli.capabilities = caps?.code === 0 ? JSON.parse(caps.stdout) : null;
        } catch { this.state.cli.capabilities = null; }
      }
      return this.health();
    })().catch(e => {
      this.state.cli = {state: 'unavailable', version: null, supported: false, reason: 'probe_error'};
      this.state.lastError = String(e?.message || e).slice(0, 200);
      return this.health();
    });
    return this.probePromise;
  }
  /**
   * 健康快照，供主服务 /api/health 合并。
   * `channel: 'unknown'` 不是失败，而是「尚未执行过雷达请求」的真实状态：
   * CLI 探测可能还没跑，不能提前宣称走 CLI 或 HTTP。这里给出明确说明，
   * 避免把 unknown 误读成通道缺失或接口异常。
   */
  health() {
    return {radar: {
      ...structuredClone(this.state),
      channelNote: this.state.channel === 'unknown'
        ? '尚未执行雷达请求，通道未确定；首次请求时会探测一次 CLI，不可用则走 HTTP。'
        : null,
    }};
  }
  async _cli(args) {
    const result = await this.runner(this.cliCommand, args, {timeoutMs: this.timeoutMs,
      maxOutputBytes: this.maxOutputBytes, env: this.env});
    if (result?.timedOut) throw error('知乎 CLI 超时', 504);
    if (result?.outputExceeded) throw error('知乎 CLI 输出超过上限', 502);
    if (result?.code !== 0 || result?.error) throw error('知乎 CLI 执行失败', 502);
    try { return JSON.parse(result.stdout); } catch { throw error('知乎 CLI 未返回有效 JSON', 502); }
  }
  async _http(path, params) {
    const secret = this.env.ZHIHU_ACCESS_SECRET;
    if (!secret) throw error('未配置 ZHIHU_ACCESS_SECRET，无法使用 HTTP 兜底', 503);
    const response = await this.fetchImpl(`${BASE}${path}?${new URLSearchParams(params)}`, {
      method: 'GET', headers: {Authorization: `Bearer ${secret}`, Accept: 'application/json'},
      timeoutMs: this.timeoutMs, label: '知乎雷达',
    });
    if (!response.ok) throw error(`知乎 HTTP 返回 ${response.status}`, response.status === 429 ? 429 : 502);
    try { return await response.json(); } catch { throw error('知乎 HTTP 未返回有效 JSON', 502); }
  }
  async _execute(kind, input) {
    await this.probe();
    const useCli = this.state.cli.supported;
    const args = kind === 'hot' ? ['hot', '--limit', String(input.limit)]
      : ['search', 'zhihu', '--query', input.query, '--count', String(input.count)];
    try {
      const raw = useCli ? await this._cli(args) : await this._http(
        kind === 'hot' ? '/api/v1/content/hot_list' : '/api/v1/content/zhihu_search',
        kind === 'hot' ? {Limit: String(input.limit)} : {Query: input.query, Count: String(input.count)});
      this.state.channel = useCli ? 'cli' : 'http'; this.state.lastError = null;
      this.state.lastSuccessAt = this.now().toISOString();
      return normalizeRadarResults(raw, this.state.channel);
    } catch (e) {
      this.state.lastError = String(e?.message || e).slice(0, 200);
      if (!useCli) throw e;
      this.state.cli.reason = 'runtime_failed';
      try {
        const raw = await this._http(kind === 'hot' ? '/api/v1/content/hot_list' : '/api/v1/content/zhihu_search',
          kind === 'hot' ? {Limit: String(input.limit)} : {Query: input.query, Count: String(input.count)});
        this.state.channel = 'http'; this.state.lastError = null; this.state.lastSuccessAt = this.now().toISOString();
        return normalizeRadarResults(raw, 'http');
      } catch (httpError) { throw httpError; }
    }
  }
  /** @param {{limit?:number}} [input] */
  hot({limit = 10} = {}) {
    limit = boundedInteger(limit, 10, 1, 50, 'limit');
    return this.flight.run(`hot:${limit}`, () => this._execute('hot', {limit}));
  }
  /** @param {{query:string,count?:number}} input */
  search({query, count = 10} = {}) {
    if (typeof query !== 'string' || !query.trim() || query.length > 500) throw error('query 不能为空且不得超过 500 字符');
    query = query.trim(); count = boundedInteger(count, 10, 1, 50, 'count');
    return this.flight.run(`search:${query}:${count}`, () => this._execute('search', {query, count}));
  }
  /** 搜索与热榜合并去重；热榜保留来源标签，不冒充搜索结果。 */
  async discover({query, count = 10, limit = 10} = {}) {
    return this.flight.run(`discover:${query}:${count}:${limit}`, async () => {
      const [search, hot] = await Promise.all([this.search({query, count}), this.hot({limit})]);
      const seen = new Set(), items = [];
      for (const [source, result] of [['search', search], ['hot', hot]]) {
        for (const item of result.items) {
          const key = item.url || item.id;
          if (key && seen.has(key)) continue;
          if (key) seen.add(key);
          items.push({...item, source});
        }
      }
      return {query, search, hot, items, total: items.length, channels: [search.channel, hot.channel], fetchedAt: this.now().toISOString()};
    });
  }
  /** 启动不重叠的 interval 调度；每次 tick 捕获错误，不产生未处理拒绝。 */
  startSchedule({intervalMs = 15 * 60_000, query = '', limit = 10} = {}) {
    if (!Number.isInteger(intervalMs) || intervalMs < 1000) throw error('intervalMs 必须是 >= 1000 的整数');
    if (this.timer) return this;
    this.running = true;
    const tick = async () => {
      if (!this.running || this.scheduleActive) return;
      this.scheduleActive = true;
      try { await this.hot({limit}); if (query) await this.search({query}); }
      catch (e) { this.state.lastError = String(e?.message || e).slice(0, 200); }
      finally { this.scheduleActive = false; }
    };
    this.timer = setInterval(tick, intervalMs); this.timer.unref?.();
    return this;
  }
  /** 停止调度；已开始的请求会自然完成。 */
  stopSchedule() { this.running = false; if (this.timer) clearInterval(this.timer); this.timer = null; }
}

export {versionAtLeast};
export default ZhihuRadar;
