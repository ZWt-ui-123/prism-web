import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {appendFileSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {SingleFlight} from '../server/single-flight.mjs';
import {resolveIdentity, requirePermission, secretEqual} from '../server/identity.mjs';
import {ZhihuRadar, spawnCli, versionAtLeast, normalizeRadarResults} from '../server/radar.mjs';
import {NotificationService} from '../server/notify.mjs';
import {PublicationService, contentHash} from '../server/publication.mjs';
import {JsonlQueue} from '../server/queue.mjs';

const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json'}});
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return {promise, resolve, reject}; };
function db() { return new DatabaseSync(':memory:'); }
const artifact = (extra = {}) => ({id: 'art-1', title: '测试成果', sections: [{heading: '现状', body: '已有材料'}],
  citations: [{id: 'c1', quote: '已有材料', title: '来源'}], review: {status: 'approved'}, ...extra});
const cliOk = (args) => args[0] === '--version' ? {code: 0, stdout: 'zhihu-cli 0.6.1', stderr: ''}
  : args[0] === 'capabilities' ? {code: 0, stdout: '{"search":true,"hot":true}', stderr: ''}
    : {code: 0, stdout: JSON.stringify({data: [{id: 'a', title: '实际结果', url: 'https://www.zhihu.com/question/a'}]}), stderr: ''};

// single-flight
test('single-flight：同 key 复用，成功和失败均清理，容量受限', async () => {
  const flight = new SingleFlight({maxConcurrency: 2, maxSize: 2});
  const gate = deferred(); let calls = 0;
  const a = flight.run('a', async () => { calls++; await gate.promise; return 1; });
  const b = flight.run('a', () => { calls++; return 2; });
  assert.equal(a, b); assert.equal(calls, 1);
  gate.resolve(); assert.deepEqual(await Promise.all([a, b]), [1, 1]);
  assert.equal(flight.size, 0);
  await assert.rejects(flight.run('bad', () => { throw new Error('boom'); }), /boom/);
  assert.equal(flight.size, 0);
  const g2 = deferred();
  const p1 = flight.run('x', () => g2.promise), p2 = flight.run('y', () => g2.promise);
  await assert.rejects(flight.run('z', () => 1), e => e.status === 429);
  g2.resolve(); await Promise.all([p1, p2]);
  const tiny = new SingleFlight({maxSize: 1});
  const g3 = deferred(); const p3 = tiny.run('one', () => g3.promise);
  await assert.rejects(tiny.run('two', () => 2), e => e.status === 503);
  g3.resolve(); await p3;
});

// identity
test('identity：忽略 body actor，恒定时间比较，公网无令牌禁止写入', () => {
  assert.equal(secretEqual('abc', 'abc'), true); assert.equal(secretEqual('abc', 'abd'), false);
  assert.equal(secretEqual('x'.repeat(1000), 'x'.repeat(1000)), true);
  const env = {PRISM_REVIEW_ACTOR: 'reviewer-a'};
  const local = resolveIdentity({headers: {}, body: {actor: 'admin'}}, {env});
  assert.equal(local.actor, 'reviewer-a'); assert.equal(local.role, 'reviewer');
  assert.equal(requirePermission(local, 'write'), local);
  const publicIdentity = resolveIdentity({headers: {}}, {env: {...env, PRISM_PUBLIC_MODE: 'true'}});
  assert.equal(publicIdentity.canRead, true); assert.equal(publicIdentity.canWrite, false);
  assert.throws(() => requirePermission(publicIdentity, 'write'), e => e.status === 401);
  const admin = resolveIdentity({headers: {'x-prism-admin-token': 'secret'}}, {env: {...env, PRISM_ADMIN_TOKEN: 'secret'}});
  assert.equal(admin.role, 'admin'); assert.equal(admin.authenticated, true);
  assert.equal(requirePermission(admin, 'publish'), admin);
  assert.throws(() => requirePermission(resolveIdentity({headers: {'x-prism-admin-token': 'wrong'}}, {env: {...env, PRISM_ADMIN_TOKEN: 'secret'}}), 'admin'), e => e.status === 403);
});

// radar / CLI
test('CLI 探测：版本比较、分离输出、退出码、超时强杀和输出上限', async () => {
  assert.equal(versionAtLeast('0.6.1'), true); assert.equal(versionAtLeast('0.6.0'), false);
  assert.equal(versionAtLeast('v0.7.0'), true);
  const bad = await spawnCli(process.execPath, ['-e', 'console.log("out");console.error("err");process.exit(3)'], {timeoutMs: 5000});
  assert.equal(bad.code, 3); assert.match(bad.stdout, /out/); assert.match(bad.stderr, /err/);
  const timeout = await spawnCli(process.execPath, ['-e', 'setTimeout(()=>{},10000)'], {timeoutMs: 50});
  assert.equal(timeout.timedOut, true); assert.equal(timeout.code, null);
  const missing = await spawnCli('definitely-not-a-real-prism-command', [], {timeoutMs: 100});
  assert.equal(missing.code, null);
});

test('radar：CLI 只探测一次，hot/search 共享 single-flight，状态写入 health', async () => {
  const calls = [];
  const radar = new ZhihuRadar({env: {ZHIHU_ACCESS_SECRET: 'secret'}, fetchImpl: () => { throw new Error('不应访问网络'); },
    runner: async (command, args, opts) => { calls.push({command, args, opts}); return cliOk(args); }});
  const [h1, h2] = await Promise.all([radar.hot({limit: 2}), radar.hot({limit: 2})]);
  assert.deepEqual(h1, h2); assert.equal(h1.items[0].title, '实际结果'); assert.equal(h1.channel, 'cli');
  await radar.search({query: '测试', count: 3});
  assert.equal(calls.filter(c => c.args[0] === '--version').length, 1);
  assert.equal(calls.filter(c => c.args[0] === 'capabilities').length, 1);
  const hotArgs = calls.find(c => c.args[0] === 'hot').args;
  assert.deepEqual(hotArgs, ['hot', '--limit', '2']);
  assert.ok(calls.every(c => !c.args.some(a => String(a).includes('secret'))));
  assert.equal(radar.health().radar.cli.version, '0.6.1');
  assert.equal(radar.health().radar.channel, 'cli');
});

test('radar：CLI 缺失、版本过低、退出码非零和运行失败均 HTTP 兜底', async () => {
  for (const runner of [
    async () => ({code: null, stdout: '', stderr: 'ENOENT'}),
    async () => ({code: 0, stdout: 'zhihu-cli 0.5.9', stderr: ''}),
    async (cmd, args) => args[0] === '--version' ? {code: 1, stdout: '', stderr: 'bad'} : cliOk(args),
    async (cmd, args) => args[0] === '--version' ? {code: 0, stdout: '0.6.1', stderr: ''} : {code: 2, stdout: '', stderr: 'bad'},
  ]) {
    let requests = 0;
    const radar = new ZhihuRadar({env: {ZHIHU_ACCESS_SECRET: 'secret'}, runner,
      fetchImpl: async (url, init) => { requests++; assert.match(url, /developer\.zhihu\.com/); assert.equal(init.headers.Authorization, 'Bearer secret'); return jsonResponse({data: [{title: 'HTTP 实际数据'}]}); }});
    const result = await radar.hot(); assert.equal(result.channel, 'http'); assert.equal(result.items[0].title, 'HTTP 实际数据');
    assert.equal(requests, 1);
    assert.ok(['probe_failed', 'probe_timeout', 'version_unsupported', 'runtime_failed'].includes(radar.health().radar.cli.reason));
  }
});

test('radar：unknown 是未探测的真实状态，探测后仍未知，首次请求才确定通道', async () => {
  const runnerCalls = [];
  const radar = new ZhihuRadar({
    env: {ZHIHU_ACCESS_SECRET: 'secret'},
    runner: async (command, args) => { runnerCalls.push(args[0]); return {code: null, stdout: '', stderr: 'ENOENT'}; },
    fetchImpl: async () => jsonResponse({data: [{title: 'HTTP 实际数据'}]}),
  });
  const initial = radar.health().radar;
  assert.equal(initial.channel, 'unknown');
  assert.equal(initial.cli.state, 'unknown');
  assert.equal(initial.http.configured, true);
  assert.equal(initial.lastSuccessAt, null);
  assert.match(initial.channelNote, /尚未执行雷达请求/);

  const probed = await radar.probe();
  assert.equal(probed.radar.channel, 'unknown', '探测只确定 CLI 能力，不代表已经发起过业务请求');
  assert.equal(probed.radar.cli.state, 'unavailable');
  assert.equal(probed.radar.cli.reason, 'probe_failed');

  const result = await radar.hot({limit: 3});
  assert.equal(result.channel, 'http');
  const after = radar.health().radar;
  assert.equal(after.channel, 'http');
  assert.equal(after.channelNote, null);
  assert.ok(after.lastSuccessAt);
  assert.deepEqual(runnerCalls.filter(a => a === '--version'), ['--version'], 'CLI 只探测一次');
});

test('radar：无凭证不伪造数据，规范化只映射真实字段', async () => {
  const radar = new ZhihuRadar({env: {}, runner: async () => ({code: null, stdout: '', stderr: ''}), fetchImpl: async () => { throw new Error('no network'); }});
  await assert.rejects(radar.search({query: 'x'}), e => e.status === 503);
  const normalized = normalizeRadarResults({data: [{title: '只有标题'}]}, 'http');
  assert.deepEqual(normalized.items[0], {id: null, title: '只有标题', url: null, excerpt: null, author: null, metrics: null});
});

// notify
test('notify：事件去重、errcode 检查、4xx 死信与人工重发', async () => {
  const database = db(); let sends = 0;
  const service = new NotificationService({db: database, env: {PRISM_WECOM_WEBHOOK: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=secret'},
    fetchImpl: async () => { sends++; return jsonResponse({errcode: 40013, errmsg: 'invalid'}); }});
  try {
    const first = service.enqueue({eventId: 'e1', content: '内容'});
    assert.equal(first.created, true); assert.equal(service.enqueue({eventId: 'e1', content: '内容'}).created, false);
    const dead = await service.send('e1'); assert.equal(dead.status, 'dead'); assert.equal(dead.attempts, 1);
    assert.equal(service.listDead().length, 1); assert.equal(sends, 1);
    assert.equal(JSON.stringify(dead).includes('webhook'), false);
    const resent = await service.resend('e1'); assert.equal(resent.status, 'dead'); assert.equal(resent.attempts, 2); assert.equal(sends, 2);
  } finally { database.close(); }
});

test('notify：5xx/429 指数退避，成功后清除错误，失败不抛出', async () => {
  const database = db(); let now = Date.parse('2026-01-01T00:00:00.000Z'); let mode = 500;
  const service = new NotificationService({db: database, env: {PRISM_WECOM_WEBHOOK: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=k'},
    now: () => new Date(now), random: () => 1, baseDelayMs: 1000, fetchImpl: async () => mode === 200 ? jsonResponse({errcode: 0}) : jsonResponse({}, mode)});
  try {
    service.enqueue({eventId: 'e2', content: '内容'});
    const first = await service.send('e2'); assert.equal(first.status, 'pending');
    assert.equal(Date.parse(first.next_attempt_at) - now, 1000);
    now += 1000; mode = 429; const second = await service.send('e2'); assert.equal(second.status, 'pending');
    assert.equal(Date.parse(second.next_attempt_at) - now, 2000);
    now += 2000; mode = 200; const third = await service.send('e2'); assert.equal(third.status, 'sent'); assert.equal(third.last_error, null);
    const broken = new NotificationService({db: database, env: {}, fetchImpl: () => { throw new Error('network'); }});
    broken.enqueue({eventId: 'e3', content: '内容'}); assert.equal((await broken.send('e3')).status, 'pending');
  } finally { database.close(); }
});

// publication
test('publication：拒绝非 approved，未配置只返回 pending_external/not_configured', async () => {
  const database = db();
  const service = new PublicationService({db: database, env: {}, fetchImpl: () => { throw new Error('不应请求网络'); }});
  try {
    await assert.rejects(service.create({idempotencyKey: 'k0', artifact: artifact({review: {status: 'draft'}})}), e => e.status === 409);
    const result = await service.create({idempotencyKey: 'k1', artifact: artifact()});
    assert.equal(result.status, 'pending_external'); assert.equal(result.delivery, 'not_configured'); assert.equal(result.externalId, null);
    assert.equal(service.get('k1').status, 'pending_external');
  } finally { database.close(); }
});

test('publication：同 key 同 hash 复用，不同 hash 409，并发只创建一次', async () => {
  const database = db(); const gate = deferred(); let calls = 0;
  const service = new PublicationService({db: database, env: {}, endpoint: 'https://publish.example.com/hook',
    fetchImpl: async () => { calls++; await gate.promise; return jsonResponse({externalId: 'ext-1'}); }});
  try {
    const a = artifact(), input = {idempotencyKey: 'same', artifact: a, payload: {b: 2, a: 1}};
    const p1 = service.create(input), p2 = service.create({...input, payload: {a: 1, b: 2}});
    await Promise.resolve(); gate.resolve();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(calls, 1); assert.equal(r1.status, 'external_acknowledged'); assert.equal(r1.externalId, 'ext-1');
    assert.equal(r2.replayed, true); assert.equal(r2.externalId, 'ext-1');
    await assert.rejects(service.create({...input, payload: {a: 2}}), e => e.status === 409);
    assert.equal(service.list().length, 1);
  } finally { database.close(); }
});

test('publication：网络未知不自动重试，显式同 key 重试仍返回 unknown', async () => {
  const database = db(); let calls = 0;
  const service = new PublicationService({db: database, env: {}, endpoint: 'https://publish.example.com/hook',
    fetchImpl: async () => { calls++; throw new Error('connection reset'); }});
  try {
    const input = {idempotencyKey: 'unknown', artifact: artifact()};
    const first = await service.create(input); assert.equal(first.status, 'unknown');
    const replay = await service.retry('unknown', input); assert.equal(replay.status, 'unknown'); assert.equal(replay.replayed, true);
    assert.equal(calls, 1); assert.equal(contentHash({a: 1, b: 2}), contentHash({b: 2, a: 1}));
  } finally { database.close(); }
});

// queue
test('queue：幂等入队、claim/ack/fail 状态机与 lease 防护', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'queue-')), 'nested', 'queue.jsonl');
  try {
    const queue = new JsonlQueue(file);
    assert.equal(queue.enqueue({payload: {x: 1}, dedupeKey: 'd1'}).created, true);
    assert.equal(queue.enqueue({payload: {x: 2}, dedupeKey: 'd1'}).created, false);
    const job = queue.claim({worker: 'w1', leaseMs: 1000});
    assert.equal(job.status, 'running'); assert.equal(job.attempts, 1);
    assert.throws(() => queue.ack(job.id, 'bad-token'), e => e.status === 409);
    assert.equal(queue.ack(job.id, job.leaseToken).status, 'done');
    const second = queue.enqueue({payload: {x: 3}, maxAttempts: 2});
    const claimed = queue.claim(); assert.equal(queue.fail(claimed.id, {leaseToken: claimed.leaseToken, error: 'boom'}).status, 'retry');
    const retried = queue.requeue(claimed.id); assert.equal(retried.status, 'pending');
    const again = queue.claim(); const dead = queue.fail(again.id, {leaseToken: again.leaseToken}); assert.equal(dead.status, 'dead');
    assert.equal(queue.stats().done, 1); assert.equal(queue.stats().dead, 1);
  } finally { rmSync(join(file, '..', '..'), {recursive: true, force: true}); }
});

test('queue：重启恢复半行、完整事件与 dedupe，过期 lease 可重新领取', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'queue-recover-')), file = join(dir, 'queue.jsonl');
  try {
    const queue = new JsonlQueue(file);
    const {job} = queue.enqueue({payload: {task: 1}, dedupeKey: 'persist'});
    const claimed = queue.claim({leaseMs: 1});
    await new Promise(resolve => setTimeout(resolve, 5));
    appendFileSync(file, '{"v":1,"seq":2,"job":', 'utf8');
    const recovered = new JsonlQueue(file);
    assert.equal(recovered.stats().recoveredPartialLine, true);
    assert.equal(recovered.enqueue({dedupeKey: 'persist'}).created, false);
    assert.equal(recovered.get(job.id).payload.task, 1);
    const next = recovered.claim({worker: 'w2'}); assert.ok(next); assert.equal(next.id, claimed.id);
    const restarted = new JsonlQueue(file); assert.equal(restarted.get(job.id).attempts, 2);
    assert.equal(restarted.stats().events, 4);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});
