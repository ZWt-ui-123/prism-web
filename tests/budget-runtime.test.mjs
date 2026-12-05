import test from 'node:test';
import assert from 'node:assert/strict';
import {BudgetGuard, BUDGET_BUCKETS} from '../server/budget.mjs';
import {RateLimiter} from '../server/core.mjs';
import {probeStorage, probeRuntime, probeDataSize, clearProbe, parseCIDR, parseTrustedProxies, isTrustedProxy} from '../server/runtime.mjs';
import {mkdtempSync, rmSync, writeFileSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

// ═══════ 分模块额度预算 ═══════
test('预算：能力正确归入各自桶', () => {
  const g = new BudgetGuard();
  assert.equal(g.bucketOf('zhihu_search'), 'search');
  assert.equal(g.bucketOf('global_search'), 'search');
  assert.equal(g.bucketOf('zhida_openai'), 'zhida');
  assert.equal(g.bucketOf('tools'), 'tools');
  assert.equal(g.bucketOf('knowledge'), 'knowledge');
  assert.equal(g.bucketOf('user_data'), 'user');
  // 未知能力归入最宽松的 search，避免误伤不确定的调用
  assert.equal(g.bucketOf('some_unknown_cap'), 'search');
});

test('预算：一个模块耗尽不影响其他模块', () => {
  const g = new BudgetGuard({
    zhida: {perIp: 2, global: 2, windowMs: 60_000},
    tools: {perIp: 2, global: 2, windowMs: 60_000},
    search: {perIp: 100, global: 100, windowMs: 60_000},
  });
  const ip = '1.1.1.1';
  const t0 = 1_000_000;

  // 直答耗尽
  assert.equal(g.consume('zhida_openai', ip, t0).allowed, true);
  assert.equal(g.consume('zhida_openai', ip, t0 + 1).allowed, true);
  const blocked = g.consume('zhida_openai', ip, t0 + 2);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.bucket, 'zhida');

  // 关键断言：搜索与小工具完全不受影响
  assert.equal(g.consume('zhihu_search', ip, t0 + 3).allowed, true);
  assert.equal(g.consume('tools', ip, t0 + 4).allowed, true);
});

test('预算：全站预算优先于单 IP，防止整体耗尽', () => {
  const g = new BudgetGuard({
    tools: {perIp: 10, global: 2, windowMs: 60_000},
  });
  const t0 = 2_000_000;
  assert.equal(g.consume('tools', '1.1.1.1', t0).allowed, true);
  assert.equal(g.consume('tools', '2.2.2.2', t0 + 1).allowed, true);
  const third = g.consume('tools', '3.3.3.3', t0 + 2);
  assert.equal(third.allowed, false);
  assert.equal(third.scope, 'global');
});

test('预算：窗口过期后恢复', () => {
  const g = new BudgetGuard({tools: {perIp: 1, global: 1, windowMs: 1000}});
  const t0 = 3_000_000;
  assert.equal(g.consume('tools', 'ip', t0).allowed, true);
  assert.equal(g.consume('tools', 'ip', t0 + 10).allowed, false);
  assert.equal(g.consume('tools', 'ip', t0 + 1500).allowed, true, '窗口过期应恢复');
});

test('预算：快照不消耗预算，且反映真实余量', () => {
  const g = new BudgetGuard({tools: {perIp: 5, global: 5, windowMs: 60_000}});
  const t0 = 4_000_000;
  g.consume('tools', 'ip', t0);
  g.consume('tools', 'ip', t0 + 1);
  const s1 = g.snapshot(t0 + 2);
  const s2 = g.snapshot(t0 + 3);
  assert.equal(s1.tools.used, 2);
  assert.equal(s1.tools.remaining, 3);
  assert.equal(s2.tools.used, 2, '快照不应计入消耗');
});

test('预算：环境变量可以覆盖某类预算', () => {
  const prev = process.env.PRISM_BUDGET_ZHIDA_PER_IP;
  try {
    process.env.PRISM_BUDGET_ZHIDA_PER_IP = '1';
    const g = new BudgetGuard();
    const s = g.snapshot();
    assert.equal(s.zhida.perIp, 1);
    // 其他类不受影响
    assert.notEqual(s.search.perIp, 1);
  } finally {
    if (prev === undefined) delete process.env.PRISM_BUDGET_ZHIDA_PER_IP;
    else process.env.PRISM_BUDGET_ZHIDA_PER_IP = prev;
  }
});

test('预算：桶定义覆盖全部已知能力类别', () => {
  const all = Object.values(BUDGET_BUCKETS).flat();
  for (const cap of ['zhihu_search','global_search','question_discovery','zhida_openai','tools','knowledge','user_data','creator']) {
    assert.ok(all.includes(cap), `${cap} 应被归入某个预算桶`);
  }
});

// ═══════ 运行时能力自检 ═══════
test('运行时：首次启动且目录为空时判定为 unverified，不妄断会丢数据', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rt-first-'));
  try {
    const r = probeStorage(dir);
    assert.equal(r.writable, true);
    assert.equal(r.persistent, false, '空目录首次启动无法证明持久性');
    assert.equal(r.level, 'unverified');
    assert.equal(r.evidence, 'none');
    assert.match(r.note, /不能证明重启后保留/);
    assert.equal(JSON.parse(readFileSync(join(dir, '.prism-runtime-probe.json'), 'utf8')).nonce.length >= 16, true);
    assert.equal(r.boots, 1);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('运行时：单独存在 prism.sqlite 不能证明持久化', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rt-existing-'));
  try {
    writeFileSync(join(dir, 'prism.sqlite'), 'x');
    const r = probeStorage(dir);
    assert.equal(r.level, 'unverified');
    assert.equal(r.evidence, 'none');
    assert.equal(r.writable, true, '真实写入与读回应成功');
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('运行时：同进程重复调用不算跨启动，另一进程读到标记才判定 durable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rt-second-'));
  try {
    probeStorage(dir);
    const sameProcess = probeStorage(dir);
    assert.equal(sameProcess.level, 'unverified');
    const runtimeURL = new URL('../server/runtime.mjs', import.meta.url).href;
    const script = `import {probeStorage} from ${JSON.stringify(runtimeURL)}; console.log(JSON.stringify(probeStorage(${JSON.stringify(dir)})));`;
    const r2 = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {encoding: 'utf8'}).trim());
    assert.equal(r2.persistent, true);
    assert.equal(r2.level, 'durable');
    assert.equal(r2.evidence, 'probe');
    assert.equal(r2.boots, 2);
    assert.match(r2.note, /检测到上次进程启动的探针仍在/);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('运行时：目录不可创建时判定为 readonly 并给出可操作说明', () => {
  // 用一个「已存在同名文件」的路径制造无法建目录的情况
  const base = mkdtempSync(join(tmpdir(), 'rt-ro-'));
  try {
    const blocker = join(base, 'blocked');
    writeFileSync(blocker, 'x');
    const r = probeStorage(blocker);
    assert.equal(r.writable, false);
    assert.equal(r.level, 'readonly');
    assert.match(r.note, /不可写/);
  } finally { rmSync(base, {recursive: true, force: true}); }
});

test('运行时：probeRuntime 如实报告端口来源', () => {
  const prev = process.env.PORT;
  try {
    process.env.PORT = '8899';
    const r = probeRuntime();
    assert.equal(r.port, 8899);
    assert.match(r.portFrom, /PORT 环境变量/);

    delete process.env.PORT;
    const r2 = probeRuntime();
    assert.notEqual(r2.port, 8899);
    assert.equal(r2.portFrom, '本地默认');
  } finally {
    if (prev === undefined) delete process.env.PORT;
    else process.env.PORT = prev;
  }
});

test('运行时：数据体量探测对缺失文件返回 0 而非报错', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rt-size-'));
  try {
    const s = probeDataSize(dir);
    assert.equal(s['prism.sqlite'], 0);
    assert.equal(s['evidence-ledger.jsonl'], 0);
    assert.equal(s['queue.jsonl'], 0);
    assert.equal(s['evidence-ledger.archivedBytes'], 0);
    writeFileSync(join(dir, 'queue.jsonl'), '{"queued":true}\n');
    writeFileSync(join(dir, 'evidence-ledger.jsonl.1700000000000.000001'), 'x'.repeat(20));
    const s2 = probeDataSize(dir);
    assert.equal(s2['queue.jsonl'], Buffer.byteLength('{"queued":true}\n'));
    assert.equal(s2['evidence-ledger.archivedBytes'], 20);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('运行时：可信代理 CIDR 工具支持 IPv4/IPv6 且拒绝非法配置', () => {
  assert.equal(parseCIDR('10.0.0.0/8').prefix, 8);
  assert.equal(parseCIDR('2001:db8::/32').version, 6);
  assert.equal(parseCIDR('10.0.0.0/99'), null);
  assert.equal(parseCIDR('not-ip'), null);
  assert.deepEqual(parseTrustedProxies('true'), ['127.0.0.1/8', '::1/128']);
  assert.throws(() => parseTrustedProxies('10.0.0.0/99'));
  assert.equal(isTrustedProxy('10.2.3.4', '10.0.0.0/8'), true);
  assert.equal(isTrustedProxy('11.2.3.4', '10.0.0.0/8'), false);
  assert.equal(isTrustedProxy('::ffff:127.0.0.1', '127.0.0.0/8'), true);
  assert.equal(isTrustedProxy('[2001:db8::1]', '2001:db8::/32'), true);
  assert.equal(isTrustedProxy('10.2.3.4:1234', ['10.0.0.0/8']), true);
  assert.equal(isTrustedProxy('not-ip', ['0.0.0.0/0']), false);
});

test('运行时：端口来源和可信代理诊断不信任任意远程地址', () => {
  const env = {PORT: '65536', PRISM_PORT: '9000', PRISM_TRUST_PROXY: '127.0.0.1/32,10.0.0.0/8'};
  const trusted = probeRuntime('10.1.2.3', {env});
  assert.equal(trusted.port, 9000);
  assert.equal(trusted.portFrom, 'PRISM_PORT 环境变量');
  assert.equal(trusted.behindProxy, true);
  assert.equal(probeRuntime('203.0.113.5', {env}).behindProxy, false);
  assert.equal(probeRuntime(undefined, {env}).behindProxy, false);
  const invalid = probeRuntime('127.0.0.1', {env: {PRISM_TRUST_PROXY: '0.0.0.0/-1'}});
  assert.equal(invalid.behindProxy, false);
  assert.match(invalid.proxyConfigError, /无效/);
});

test('幂等重放归还限流和预算，不重复消耗共享额度', () => {
  const limiter = new RateLimiter({perIp: 1, global: 2, perIpWindowMs: 60_000, globalWindowMs: 60_000});
  const budget = new BudgetGuard({search: {perIp: 1, global: 2, windowMs: 60_000}});
  const now = Date.now();
  assert.equal(limiter.check('1.2.3.4', now).allowed, true);
  assert.equal(budget.consume('zhihu_search', '1.2.3.4', now).allowed, true);
  assert.equal(limiter.check('1.2.3.4', now).allowed, false);
  assert.equal(budget.consume('zhihu_search', '1.2.3.4', now).allowed, false);
  limiter.refund('1.2.3.4', now);
  budget.refund('zhihu_search', '1.2.3.4', now);
  assert.equal(limiter.check('1.2.3.4', now).allowed, true);
  assert.equal(budget.consume('zhihu_search', '1.2.3.4', now).allowed, true);
});
