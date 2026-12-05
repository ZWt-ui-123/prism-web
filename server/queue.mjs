import {randomUUID} from 'node:crypto';
import {appendFileSync, existsSync, mkdirSync, readFileSync, truncateSync, writeFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {error} from './core.mjs';
import {SimpleLock} from './single-flight.mjs';

const STATES = new Set(['pending', 'running', 'retry', 'dead', 'done']);
const ISO = () => new Date().toISOString();

/**
 * append-only JSONL 持久队列。每条事件包含一个 job 的完整快照，重放最后快照恢复状态。
 * 所有写操作同步原子执行，因此同进程不会交错；部署仍应保证单写入者进程。
 */
export class JsonlQueue {
  /** @param {string} [file] 默认 queue.jsonl @param {{now?:()=>Date,filename?:string}} [options] */
  constructor(file = 'queue.jsonl', {now = () => new Date(), filename} = {}) {
    this.path = file || filename || 'queue.jsonl';
    this.now = now; this.jobs = new Map(); this.dedupe = new Map(); this.seq = 0;
    this.recoveredPartialLine = false; this.brokenLines = 0; this.writing = false;
    this.lock = new SimpleLock();
    mkdirSync(dirname(this.path), {recursive: true});
    if (!existsSync(this.path)) writeFileSync(this.path, '', 'utf8');
    this._recover();
  }
  _recover() {
    const raw = readFileSync(this.path, 'utf8');
    let validText = '', lastNewline = -1;
    const lines = raw.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i], isLast = i === lines.length - 1;
      if (!line.trim()) { if (!isLast) { validText += line + '\n'; lastNewline = validText.length - 1; } continue; }
      try {
        const event = JSON.parse(line);
        if (event.v !== 1 || typeof event.seq !== 'number' || !event.job || !STATES.has(event.job.status)) throw new Error('无效事件');
        this.seq = Math.max(this.seq, event.seq);
        this.jobs.set(String(event.job.id), event.job);
        validText += line + '\n'; lastNewline = validText.length - 1;
      } catch {
        this.brokenLines++;
        // 仅恢复文件末尾的半行；中间损坏行保留并如实计数。
        if (isLast && !raw.endsWith('\n')) {
          this.recoveredPartialLine = true;
          if (lastNewline >= 0) truncateSync(this.path, lastNewline + 1);
          else truncateSync(this.path, 0);
        } else validText += line + '\n';
      }
    }
    if (raw && !raw.endsWith('\n') && !this.recoveredPartialLine) appendFileSync(this.path, '\n', 'utf8');
    for (const job of this.jobs.values()) {
      if (job.dedupeKey && !this.dedupe.has(job.dedupeKey)) this.dedupe.set(job.dedupeKey, job.id);
      if (job.status === 'running' && (!job.leaseUntil || Date.parse(job.leaseUntil) <= Date.parse(this.now().toISOString()))) {
        this._expire(job, false);
      }
    }
  }
  _append(job) {
    if (this.writing) throw error('队列正在写入', 409);
    this.writing = true;
    try {
      const event = {v: 1, seq: ++this.seq, at: this.now().toISOString(), type: 'job.snapshot', job};
      appendFileSync(this.path, JSON.stringify(event) + '\n', 'utf8');
      this.jobs.set(job.id, job);
      if (job.dedupeKey) this.dedupe.set(job.dedupeKey, job.id);
    } finally { this.writing = false; }
  }
  /** 供维护任务使用的异步单写入者锁。 */
  exclusive(fn) { return this.lock.run(fn); }
  /**
   * 入队；dedupeKey 在持久恢复后仍保持幂等。
   * @param {{payload?:object,dedupeKey?:string,maxAttempts?:number,id?:string}} input
   * @returns {{job:object,created:boolean}}
   */
  enqueue({payload = {}, dedupeKey = null, maxAttempts = 5, id} = {}) {
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 100) throw error('maxAttempts 必须是 1-100 的整数');
    if (dedupeKey !== null && (typeof dedupeKey !== 'string' || !dedupeKey.trim() || dedupeKey.length > 200)) throw error('dedupeKey 不合法');
    if (dedupeKey) {
      const existing = this.jobs.get(this.dedupe.get(dedupeKey));
      if (existing) return {job: structuredClone(existing), created: false};
    }
    const at = this.now().toISOString();
    const job = {id: id || randomUUID(), dedupeKey, payload: structuredClone(payload), status: 'pending', attempts: 0,
      maxAttempts, worker: null, leaseToken: null, leaseUntil: null, nextAttemptAt: at, lastError: null, createdAt: at, updatedAt: at};
    this._append(job);
    return {job: structuredClone(job), created: true};
  }
  _expire(job, countAttempt = true) {
    const attempts = job.attempts + (countAttempt ? 1 : 0), at = this.now().toISOString();
    const next = {...job, status: attempts >= job.maxAttempts ? 'dead' : 'pending', attempts,
      worker: null, leaseToken: null, leaseUntil: null, nextAttemptAt: at,
      lastError: 'lease_expired', updatedAt: at};
    this._append(next); return next;
  }
  /**
   * 领取一个到期任务；running 且 lease 过期的任务也可被回收。
   * @param {{worker?:string,leaseMs?:number}} [options]
   */
  claim({worker = 'worker', leaseMs = 30000} = {}) {
    if (!Number.isInteger(leaseMs) || leaseMs < 1) throw error('leaseMs 必须是正整数');
    const at = this.now().toISOString(), now = Date.parse(at);
    for (const job of this.jobs.values()) {
      if (job.status === 'running') {
        if (!job.leaseUntil || Date.parse(job.leaseUntil) <= now) this._expire(job);
        continue;
      }
      if (!['pending', 'retry'].includes(job.status)) continue;
      if (job.nextAttemptAt && Date.parse(job.nextAttemptAt) > now) continue;
      const next = {...job, status: 'running', attempts: job.attempts + 1, worker: String(worker).slice(0, 100),
        leaseToken: randomUUID(), leaseUntil: new Date(now + leaseMs).toISOString(), lastError: null, updatedAt: at};
      this._append(next); return structuredClone(next);
    }
    return null;
  }
  /** 确认成功；leaseToken 防止旧 worker 覆盖新 worker。 */
  ack(id, leaseToken) {
    const job = this.jobs.get(id);
    if (!job) throw error('队列任务不存在', 404);
    if (job.status !== 'running') throw error('任务不是 running 状态', 409);
    if (job.leaseToken !== leaseToken) throw error('leaseToken 不匹配', 409);
    const next = {...job, status: 'done', worker: null, leaseToken: null, leaseUntil: null, nextAttemptAt: null, updatedAt: this.now().toISOString()};
    this._append(next); return structuredClone(next);
  }
  /**
   * 标记失败；默认指数退避，retry=false 或次数耗尽进入 dead。
   * @param {{leaseToken?:string,retry?:boolean,retryAt?:string|Date,error?:string}} [options]
   */
  fail(id, {leaseToken, retry = true, retryAt, error: reason = 'failed'} = {}) {
    const job = this.jobs.get(id);
    if (!job) throw error('队列任务不存在', 404);
    if (job.status !== 'running') throw error('任务不是 running 状态', 409);
    if (job.leaseToken !== leaseToken) throw error('leaseToken 不匹配', 409);
    const dead = !retry || job.attempts >= job.maxAttempts, at = this.now().toISOString();
    const delay = Math.min(3600000, 1000 * 2 ** Math.max(0, job.attempts - 1));
    const nextAt = retryAt ? new Date(retryAt) : new Date(Date.parse(at) + delay);
    if (Number.isNaN(nextAt.getTime())) throw error('retryAt 时间不合法');
    const next = {...job, status: dead ? 'dead' : 'retry', worker: null, leaseToken: null, leaseUntil: null,
      nextAttemptAt: dead ? null : nextAt.toISOString(), lastError: String(reason).slice(0, 500), updatedAt: at};
    this._append(next); return structuredClone(next);
  }
  /** 人工将 dead 任务重新入队，历史 attempts 保留。 */
  requeue(id) {
    const job = this.jobs.get(id);
    if (!job) throw error('队列任务不存在', 404);
    if (!['dead', 'retry'].includes(job.status)) throw error('只有 dead/retry 任务可重新入队', 409);
    const at = this.now().toISOString();
    const next = {...job, status: 'pending', nextAttemptAt: at, lastError: null, updatedAt: at};
    this._append(next); return structuredClone(next);
  }
  /** 读取任务。 */
  get(id) { const job = this.jobs.get(id); return job ? structuredClone(job) : null; }
  /** 列出任务，可按状态筛选。 */
  list({status = null, limit = 100} = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw error('limit 必须是 1-1000 的整数');
    if (status && !STATES.has(status)) throw error('未知队列状态');
    return [...this.jobs.values()].filter(job => !status || job.status === status)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map(job => structuredClone(job));
  }
  /** 统计与恢复诊断。 */
  stats() {
    const counts = Object.fromEntries([...STATES].map(status => [status, 0]));
    for (const job of this.jobs.values()) counts[job.status]++;
    return {...counts, total: this.jobs.size, brokenLines: this.brokenLines,
      recoveredPartialLine: this.recoveredPartialLine, events: this.seq, path: this.path};
  }
}

export default JsonlQueue;
