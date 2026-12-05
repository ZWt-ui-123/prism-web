import {randomUUID} from 'node:crypto';
import {egressFetch} from './egress.mjs';
import {error} from './core.mjs';

const SCHEMA = `CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL UNIQUE,
  payload TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','sent','dead')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sent_at TEXT
)`;
const RETRYABLE = new Set([408, 425, 429]);

/** 企业微信通知：持久化、事件去重、指数退避，发送失败不向上抛业务异常。 */
export class NotificationService {
  constructor({db, env = process.env, fetchImpl = egressFetch, ledger = null, now = () => new Date(),
    random = Math.random, baseDelayMs = 1000, maxDelayMs = 6 * 60 * 60 * 1000, maxAttempts = 6} = {}) {
    if (!db) throw error('NotificationService 需要 db');
    this.db = db; this.env = env; this.fetchImpl = fetchImpl; this.ledger = ledger; this.now = now;
    this.random = random; this.baseDelayMs = baseDelayMs; this.maxDelayMs = maxDelayMs; this.maxAttempts = maxAttempts;
    this.sending = new Set();
    db.exec(SCHEMA);
  }
  _row(idOrEventId) {
    return this.db.prepare('SELECT * FROM notifications WHERE id=? OR event_id=? ORDER BY (id=?) DESC LIMIT 1')
      .get(idOrEventId, idOrEventId, idOrEventId);
  }
  _public(row) {
    if (!row) return null;
    return {...row, payload: JSON.parse(row.payload)};
  }
  _audit(kind, row) {
    try { this.ledger?.append(kind, {notificationId: row.id, eventId: row.event_id, status: row.status, attempts: row.attempts},
      {subject: row.event_id}); } catch { /* 通知附属能力不回滚主流程 */ }
  }
  /**
   * 登记通知事件；相同 eventId 只登记一次，返回 {notification,created}。
   * @param {{eventId:string,content:string,topic?:string}} input
   */
  enqueue({eventId, content, topic = ''} = {}) {
    if (typeof eventId !== 'string' || !eventId.trim() || eventId.length > 200) throw error('eventId 不能为空且不得超过 200 字符');
    if (typeof content !== 'string' || !content.trim()) throw error('通知内容不能为空');
    eventId = eventId.trim();
    const existing = this._row(eventId);
    if (existing) return {notification: this._public(existing), created: false};
    const id = randomUUID(), at = this.now().toISOString();
    this.db.prepare(`INSERT INTO notifications(id,event_id,payload,status,attempts,next_attempt_at,created_at,updated_at)
      VALUES(?,?,?,'pending',0,?,?,?)`).run(id, eventId, JSON.stringify({content, topic}), at, at, at);
    const row = this._row(id); this._audit('notification.enqueued', row);
    return {notification: this._public(row), created: true};
  }
  /** 列出通知，默认不返回 webhook（本服务任何结果均不包含 URL）。 */
  list({status = null, limit = 100} = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw error('limit 必须是 1-1000 的整数');
    const rows = status
      ? this.db.prepare('SELECT * FROM notifications WHERE status=? ORDER BY created_at DESC LIMIT ?').all(status, limit)
      : this.db.prepare('SELECT * FROM notifications ORDER BY created_at DESC LIMIT ?').all(limit);
    return rows.map(row => this._public(row));
  }
  /** 死信列表。 */
  listDead({limit = 100} = {}) { return this.list({status: 'dead', limit}); }
  /** 精确计数，避免健康接口为了统计死信而拉取整张列表。 */
  stats() {
    const rows = this.db.prepare('SELECT status,COUNT(*) AS n FROM notifications GROUP BY status').all();
    const out = {pending: 0, sent: 0, dead: 0};
    for (const row of rows) out[row.status] = Number(row.n) || 0;
    return out;
  }
  /** 读取单个通知。 */
  get(idOrEventId) { return this._public(this._row(idOrEventId)); }
  _webhook() {
    const raw = String(this.env.PRISM_WECOM_WEBHOOK || this.env.PRISM_WECOM_WEBHOOK_URL || '').trim();
    if (!raw) return null;
    let url;
    try { url = new URL(raw); } catch { throw error('企业微信 webhook 配置不合法', 503); }
    if (url.protocol !== 'https:' || url.hostname !== 'qyapi.weixin.qq.com' || url.pathname !== '/cgi-bin/webhook/send' || !url.searchParams.get('key')) {
      throw error('企业微信 webhook 配置不合法', 503);
    }
    return url.toString();
  }
  _delay(attempts) {
    const exp = Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** Math.max(0, attempts - 1));
    return Math.round(exp * (0.5 + this.random() * 0.5));
  }
  /** 根据状态码判断；只有明确可重试错误才延迟，其余未知错误保守重试。 */
  _retryDelay(attempts, status) {
    return status >= 400 && status < 500 && !RETRYABLE.has(status) ? null : this._delay(attempts);
  }
  /**
   * 发送或重试一条通知。force=true 用于人工重发，可绕过 nextAttemptAt。
   * 投递失败返回 dead/retry 记录而不抛出，避免阻断主流程。
   */
  async send(idOrEventId, {force = false} = {}) {
    const row = this._row(idOrEventId);
    if (!row) throw error('通知不存在', 404);
    if (this.sending.has(row.id)) return this.get(row.id);
    if (row.status === 'sent' && !force) return this._public(row);
    if (!force && row.next_attempt_at && Date.parse(row.next_attempt_at) > Date.parse(this.now().toISOString())) return this._public(row);
    this.sending.add(row.id);
    try {
      const attempts = row.attempts + 1, now = this.now().toISOString();
      this.db.prepare("UPDATE notifications SET attempts=?,updated_at=? WHERE id=?").run(attempts, now, row.id);
      let failureStatus = null, failureMessage = null, success = false, dead = false;
      try {
        const webhook = this._webhook();
        if (!webhook) { failureStatus = 503; failureMessage = '企业微信 webhook 未配置'; }
        else {
          const payload = JSON.parse(row.payload);
          const response = await this.fetchImpl(webhook, {method: 'POST', timeoutMs: 10000, label: '企业微信通知',
            headers: {'Content-Type': 'application/json'}, body: JSON.stringify({msgtype: 'text', text: {content: payload.content}})});
          failureStatus = response.status;
          const text = await response.text();
          if (text.length > 64 * 1024) { failureStatus = 502; failureMessage = '企业微信响应超过上限'; }
          else {
            let body; try { body = JSON.parse(text); } catch { failureStatus = 502; failureMessage = '企业微信响应不是 JSON'; }
            if (body) {
              if (response.ok && body.errcode === 0) success = true;
              else {
                // 微信业务码 400xx 属于参数/凭证类不可重试错误，其余按 5xx 处理。
                const code = Number(body.errcode);
                failureStatus = Number.isInteger(code) && code >= 40000 && code < 50000 ? 400 : 502;
                failureMessage = `企业微信 errcode=${code}`;
              }
            }
          }
        }
      } catch (e) {
        failureStatus = e?.status || 502;
        failureMessage = String(e?.message || e).replace(/https?:\/\/\S+/g, '[redacted-url]').slice(0, 240);
      }
      if (success) {
        const at = this.now().toISOString();
        this.db.prepare("UPDATE notifications SET status='sent',next_attempt_at=NULL,last_error=NULL,updated_at=?,sent_at=? WHERE id=?")
          .run(at, at, row.id);
      } else {
        const delay = this._retryDelay(attempts, failureStatus);
        dead = delay === null || attempts >= this.maxAttempts;
        const at = this.now().toISOString();
        this.db.prepare('UPDATE notifications SET status=?,next_attempt_at=?,last_error=?,updated_at=? WHERE id=?')
          .run(dead ? 'dead' : 'pending', dead ? null : new Date(Date.parse(at) + delay).toISOString(), failureMessage, at, row.id);
      }
      const updated = this._row(row.id); this._audit(success ? 'notification.sent' : dead ? 'notification.dead' : 'notification.retry', updated);
      return this._public(updated);
    } finally { this.sending.delete(row.id); }
  }
  /** 批量发送到期通知；单条异常被隔离，批次继续。 */
  async sendPending({limit = 50} = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw error('limit 必须是 1-500 的整数');
    const now = this.now().toISOString(), results = [];
    const rows = this.db.prepare("SELECT id FROM notifications WHERE status='pending' AND (next_attempt_at IS NULL OR next_attempt_at<=?) ORDER BY next_attempt_at LIMIT ?")
      .all(now, limit);
    for (const {id} of rows) {
      try { results.push(await this.send(id)); } catch (e) { results.push({id, status: 'dead', lastError: String(e?.message || e).slice(0, 200)}); }
    }
    return results;
  }
  /** 人工重发死信/失败通知；保留 attempts 历史并立即尝试一次。 */
  async resend(idOrEventId) {
    const row = this._row(idOrEventId);
    if (!row) throw error('通知不存在', 404);
    return this.send(row.id, {force: true});
  }
}

export default NotificationService;
