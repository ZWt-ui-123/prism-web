/**
 * 通用 single-flight：相同业务键的并发请求复用同一次上游调用。
 * 只去重进行中的任务，不缓存已完成结果，避免用户看到过期事实。
 */
import {error} from './core.mjs';

export class SingleFlight {
  constructor({maxSize = 512, maxEntries = maxSize, maxConcurrency = 0} = {}) {
    this.inFlight = new Map();
    this.maxEntries = maxEntries;
    this.maxConcurrency = maxConcurrency;
    this.active = 0;
  }

  run(key, task) {
    const id = String(key ?? '');
    if (!id) throw error('并发去重键不得为空');
    const existing = this.inFlight.get(id);
    if (existing) return existing;
    if (this.maxConcurrency > 0 && this.active >= this.maxConcurrency) {
      return Promise.reject(error('并发任务过多，请稍后重试。', 429));
    }
    if (this.inFlight.size >= this.maxEntries) {
      return Promise.reject(error('并发去重表已满，请稍后重试。', 503));
    }
    this.active++;
    const cleanup = () => {
      this.active--;
      if (this.inFlight.get(id) === promise) this.inFlight.delete(id);
    };
    let promise;
    try { promise = Promise.resolve(task()); }
    catch (e) { promise = Promise.reject(e); }
    // 不在原 Promise 上包 finally：保证同一 key 的调用拿到完全相同的 Promise 引用。
    promise.then(
      () => cleanup(),
      () => cleanup(),
    );
    this.inFlight.set(id, promise);
    return promise;
  }

  get size() { return this.inFlight.size; }
  clear() { this.inFlight.clear(); this.active = 0; }
}

/** 异步单写入者锁：用于 JSONL 台账/队列的串行写入。 */
export class SimpleLock {
  constructor() { this.tail = Promise.resolve(); }

  run(fn) {
    const result = this.tail.then(() => fn());
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }
}
