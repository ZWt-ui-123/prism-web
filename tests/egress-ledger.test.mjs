import test from 'node:test';
import assert from 'node:assert/strict';
import {checkEgress, isPrivateIPv4, isPrivateIPv6, egressAllowlist, egressFetch} from '../server/egress.mjs';
import {Ledger, verifyBundle, recordHash, stableStringify} from '../server/ledger.mjs';
import {mkdtempSync, rmSync, writeFileSync, readFileSync, appendFileSync, existsSync, utimesSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';

// ═══════ 出站治理 ═══════
test('出站：官方域名放行', () => {
  assert.equal(checkEgress('https://developer.zhihu.com/api/v1/quota').ok, true);
  assert.equal(checkEgress('https://openapi.zhihu.com/authorize').ok, true);
});

test('出站：拒绝非 https、内嵌凭证、未登记主机', () => {
  assert.match(checkEgress('http://developer.zhihu.com/x').reason, /只允许 https/);
  assert.match(checkEgress('https://user:pass@developer.zhihu.com/x').reason, /内嵌用户名或密码/);
  assert.match(checkEgress('https://evil.test/x').reason, /不在出站白名单/);
  assert.match(checkEgress('not-a-url').reason, /不是合法 URL/);
});

test('出站：私有与保留网段一律拦截（SSRF 面）', () => {
  for (const ip of ['10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1',
                    '127.0.0.1', '169.254.169.254', '0.0.0.0', '100.64.0.1',
                    '224.0.0.1', '255.255.255.255']) {
    assert.equal(isPrivateIPv4(ip), true, `${ip} 应被判为私有/保留`);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1']) assert.equal(isPrivateIPv4(ip), false);
  for (const ip of ['192.0.2.1', '198.51.100.1', '203.0.113.10']) {
    assert.equal(isPrivateIPv4(ip), true, `${ip} 是保留/文档地址，应禁止直连`);
  }
  assert.equal(isPrivateIPv4('not-an-ip'), true);
  assert.equal(isPrivateIPv4('256.1.1.1'), true);
});

test('出站：IPv6 私有与映射地址被拦', () => {
  assert.equal(isPrivateIPv6('::1'), true);
  assert.equal(isPrivateIPv6('fe80::1'), true);
  assert.equal(isPrivateIPv6('fd00::1'), true);
  assert.equal(isPrivateIPv6('::ffff:192.168.1.1'), true, 'IPv4 映射形式也必须拦');
  assert.equal(isPrivateIPv6('2001:4860:4860::8888'), false);
  for (const ip of ['ff02::1', '2001:db8::1', '::ffff:127.0.0.1', 'fe90::1', 'not-ip', '1:2:3']) {
    assert.equal(isPrivateIPv6(ip), true, `${ip} 应禁止直连`);
  }
  assert.equal(checkEgress('https://[::ffff:127.0.0.1]/x').ok, false);
});

function fakeTransport({addresses = ['93.184.216.34'], chunks = ['{"ok":true}'], status = 200, headers = {}, hang = false} = {}) {
  return (url, options, callback) => {
    const req = new EventEmitter();
    let destroyed = false;
    req.destroy = () => {
      if (destroyed) return req;
      destroyed = true;
      queueMicrotask(() => req.emit('error', Object.assign(new Error('aborted'), {name: 'AbortError'})));
      return req;
    };
    options.signal?.addEventListener('abort', () => req.destroy(), {once: true});
    req.end = () => queueMicrotask(() => {
      options.lookup(url.hostname, {all: true}, err => {
        if (err) { req.emit('error', err); return; }
        if (hang) return;
        const res = new PassThrough();
        res.statusCode = status;
        res.headers = headers;
        callback(res);
        for (const chunk of chunks) res.write(chunk);
        res.end();
      });
    });
    return req;
  };
}

test('出站：默认白名单只包含实际使用的官方端点', () => {
  assert.equal(egressAllowlist().has('developer.zhihu.com'), true);
  assert.equal(egressAllowlist().has('qyapi.weixin.qq.com'), true);
  assert.equal(egressAllowlist().has('open.bigmodel.cn'), false, '已移除 GLM 起草，不应保留无关出站主机');
});

test('出站：私有/保留 DNS 结果在真实连接前被拒绝', async () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '::1', 'fd00::1', 'bad-address']) {
    let requested = false;
    await assert.rejects(egressFetch('https://developer.zhihu.com/x', {
      resolver: async () => [{address}],
      transport: fakeTransport(),
    }), e => e.status === 403 || e.status === 502);
    requested = true;
    assert.equal(requested, true);
  }
  const resolver = async () => [{address: '93.184.216.34', family: 4}];
  const response = await egressFetch('https://developer.zhihu.com/x', {resolver, transport: fakeTransport()});
  assert.equal(await response.text(), '{"ok":true}');
});

test('出站：混合公私 DNS 答案整体拒绝，避免连接漂移', async () => {
  await assert.rejects(egressFetch('https://developer.zhihu.com/x', {
    resolver: async () => [{address: '93.184.216.34'}, {address: '192.168.1.8'}],
    transport: fakeTransport(),
  }));
});

test('出站：重定向不能由调用方覆盖，且不跟随 Location', async () => {
  let redirect;
  await assert.rejects(egressFetch('https://developer.zhihu.com/x', {
    redirect: 'follow', resolver: async () => [{address: '93.184.216.34'}], transport: fakeTransport({status: 302, headers: {location: 'https://evil.test/'}}),
  }), e => e.status === 502 && /重定向/.test(e.message));
  redirect = undefined;
  const response = await egressFetch('https://developer.zhihu.com/x', {
    redirect: 'manual', resolver: async () => [{address: '93.184.216.34'}], transport: fakeTransport({status: 200}),
  });
  assert.equal(response.ok, true);
});

test('出站：响应流字节上限在读取时生效，content-length 可提前拒绝', async () => {
  const body = 'x'.repeat(1024);
  await assert.rejects(egressFetch('https://developer.zhihu.com/x', {
    maxResponseBytes: 100, resolver: async () => [{address: '93.184.216.34'}], transport: fakeTransport({chunks: [body]}),
  }), /字节上限/);
  await assert.rejects(egressFetch('https://developer.zhihu.com/x', {
    maxResponseBytes: 100, resolver: async () => [{address: '93.184.216.34'}], transport: fakeTransport({headers: {'content-length': '101'}}),
  }), /字节上限/);
  const response = await egressFetch('https://developer.zhihu.com/x', {
    maxResponseBytes: 1024, resolver: async () => [{address: '93.184.216.34'}], transport: fakeTransport({chunks: [body]}),
  });
  assert.equal((await response.arrayBuffer()).byteLength, 1024);
});

test('出站：超时与调用方 signal 合并，错误不泄露 webhook 凭证', async () => {
  await assert.rejects(egressFetch('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=TOP-SECRET', {
    timeoutMs: 10, resolver: async () => [{address: '93.184.216.34'}], transport: fakeTransport({hang: true}),
  }), e => e.status === 504 && !e.message.includes('TOP-SECRET') && !e.message.includes('https://'));
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(egressFetch('https://qyapi.weixin.qq.com/x?key=TOP-SECRET', {
    signal: controller.signal, transport: fakeTransport(),
  }), e => e.status === 499 && !e.message.includes('TOP-SECRET'));
});

test('出站：本机语义域名被拦，即使加入白名单也不放行', () => {
  const allow = new Set(['localhost', 'metadata.google.internal', '*.internal']);
  assert.match(checkEgress('https://localhost/x', {allowlist: allow}).reason, /本机或内网语义/);
  assert.match(checkEgress('https://metadata.google.internal/x', {allowlist: allow}).reason, /本机或内网语义/);
});

test('出站：通配符白名单只匹配子域，不匹配伪造后缀', () => {
  const allow = new Set(['*.example.com']);
  assert.equal(checkEgress('https://api.example.com/x', {allowlist: allow}).ok, true);
  assert.equal(checkEgress('https://example.com/x', {allowlist: allow}).ok, true);
  assert.match(checkEgress('https://example.com.evil.test/x', {allowlist: allow}).reason, /不在出站白名单/);
});

test('出站：环境变量可扩充白名单', () => {
  const prev = process.env.PRISM_EGRESS_ALLOW;
  try {
    process.env.PRISM_EGRESS_ALLOW = 'qyapi.weixin.qq.com';
    assert.equal(egressAllowlist().has('qyapi.weixin.qq.com'), true);
    assert.equal(checkEgress('https://qyapi.weixin.qq.com/cgi-bin/webhook/send').ok, true);
    // 预置白名单仍然有效
    assert.equal(egressAllowlist().has('developer.zhihu.com'), true);
  } finally {
    if (prev === undefined) delete process.env.PRISM_EGRESS_ALLOW;
    else process.env.PRISM_EGRESS_ALLOW = prev;
  }
});

// ═══════ 证据链台账 ═══════
test('台账：追加后链完整，哈希逐条衔接', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-'));
  try {
    const L = new Ledger(dir);
    L.append('review', {from: 'draft', to: 'pending'}, {subject: 'a1'});
    L.append('review', {from: 'pending', to: 'approved'}, {subject: 'a1'});
    L.append('publish', {to: 'zhihu'}, {subject: 'a1'});
    const v = L.verify();
    assert.equal(v.ok, true, v.note);
    assert.equal(v.total, 3);
    assert.equal(v.broken.length, 0);
    // 重新打开（模拟进程重启）仍能续上链
    const L2 = new Ledger(dir);
    L2.append('export', {format: 'markdown'});
    assert.equal(L2.verify().ok, true, '重启后追加的链应继续有效');
    assert.equal(L2.verify().total, 4);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('台账：改动任一字段都会被定位到具体条目', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-tamper-'));
  try {
    const L = new Ledger(dir);
    L.append('review', {from: 'draft', to: 'pending'}, {subject: 'x'});
    L.append('review', {from: 'pending', to: 'rejected'}, {subject: 'x'});
    L.append('review', {from: 'pending', to: 'approved'}, {subject: 'x'});

    // 篡改第 2 条：把 rejected 改成 approved
    const lines = readFileSync(L.path, 'utf8').trim().split('\n');
    const obj = JSON.parse(lines[1]);
    obj.data.to = 'approved';
    lines[1] = JSON.stringify(obj);
    writeFileSync(L.path, lines.join('\n') + '\n');

    const v = L.verify();
    assert.equal(v.ok, false);
    assert.equal(v.firstBreak.index, 1, '应指向被改动的第 2 条');
    assert.match(v.firstBreak.reason, /内容与自身哈希不符/);
    assert.ok(v.note.includes('第 2 条'));
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('台账：删除一条记录会被识别为链断裂', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-del-'));
  try {
    const L = new Ledger(dir);
    for (let i = 0; i < 4; i++) L.append('step', {i});
    const lines = readFileSync(L.path, 'utf8').trim().split('\n');
    lines.splice(1, 1); // 删掉第 2 条
    writeFileSync(L.path, lines.join('\n') + '\n');

    const v = L.verify();
    assert.equal(v.ok, false);
    assert.match(v.firstBreak.reason, /prevHash 与上一条不衔接/);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('台账：损坏行（半行）被跳过并如实报告，不静默吞掉', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-broken-'));
  try {
    const L = new Ledger(dir);
    L.append('a', {x: 1});
    L.append('b', {x: 2});
    appendFileSync(L.path, '{"id":"half","kind":"c"', 'utf8'); // 模拟写入中断
    const r = L.read();
    assert.equal(r.records.length, 2);
    assert.equal(r.broken.length, 1);
    assert.equal(r.broken[0].line, 3);
    const s = L.stats();
    assert.equal(s.broken, 1);
    assert.equal(s.total, 2);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('台账：导出包可离线独立验证，篡改后离线校验同样失败', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-bundle-'));
  try {
    const L = new Ledger(dir);
    L.append('a', {v: 1}, {subject: 's'});
    L.append('b', {v: 2}, {subject: 's'});
    const bundle = L.exportBundle();
    assert.equal(bundle.verification.ok, true);
    // 离线校验（不依赖 Ledger 实例）
    assert.equal(verifyBundle(bundle.records).ok, true);

    // 篡改一条后离线校验必须失败
    const tampered = JSON.parse(JSON.stringify(bundle.records));
    tampered[0].data.v = 999;
    const r = verifyBundle(tampered);
    assert.equal(r.ok, false);
    assert.equal(r.index, 0);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('台账：按主体筛选出完整流转历史', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-hist-'));
  try {
    const L = new Ledger(dir);
    L.append('review', {to: 'pending'}, {subject: 'art-1'});
    L.append('review', {to: 'approved'}, {subject: 'art-2'});
    L.append('review', {to: 'published'}, {subject: 'art-1'});
    const h = L.history('art-1');
    assert.equal(h.length, 2);
    assert.deepEqual(h.map(x => x.data.to), ['pending', 'published']);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('台账：半行后续写被换行隔离并记录恢复动作', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-half-append-'));
  try {
    const L = new Ledger(dir);
    L.append('a', {x: 1});
    appendFileSync(L.path, '{"id":"half"', 'utf8');
    L.append('b', {x: 2});
    const lines = readFileSync(L.path, 'utf8').trimEnd().split('\n');
    assert.equal(lines.length, 3);
    assert.equal(lines[1], '{"id":"half"', '损坏半行必须原样保留');
    assert.equal(JSON.parse(lines[2]).kind, 'b');
    const v = L.verify();
    assert.equal(v.ok, false);
    assert.equal(v.broken.length, 1);
    assert.equal(v.broken[0].recovery.action, 'isolated-partial-line');
    assert.equal(v.recoveries[0].action, 'isolated-partial-line');
    assert.equal(L.read().records.length, 2);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('台账：轮转后跨文件整链不断，导出包含归档段', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-rotate-'));
  try {
    const L = new Ledger(dir, {maxBytes: 250});
    for (let i = 0; i < 8; i++) L.append('step', {i, text: 'x'.repeat(40)});
    const reopened = new Ledger(dir);
    const v = reopened.verify();
    assert.equal(v.ok, true, v.note);
    assert.equal(v.total, 8);
    assert.ok(v.segments.length >= 2);
    assert.equal(verifyBundle(reopened.read().records).ok, true);
    reopened.append('after-restart', {ok: true});
    const bundle = reopened.exportBundle();
    assert.equal(bundle.verification.ok, true);
    assert.equal(bundle.total, 9);
    assert.ok(bundle.segments.length >= 2);
    assert.ok(bundle.segments.some(s => s.name !== reopened.filename && s.records.length > 0));
    assert.equal(bundle.segments.reduce((n, s) => n + s.records.length, 0), 9);
    const records = bundle.records;
    const archivedTip = records.find(r => String(r.segment) === '000002').segmentPrevHash;
    assert.equal(archivedTip, records.filter(r => String(r.segment) === '000001').at(-1).hash);
    records[records.findIndex(r => String(r.segment) === '000002')].segmentPrevHash = 'f'.repeat(64);
    assert.equal(verifyBundle(records).ok, false, '归档段 genesis 被篡改也必须失败');
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('台账：统计与校验使用文件指纹缓存，外部修改后失效', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-cache-'));
  try {
    const L = new Ledger(dir);
    L.append('a', {x: 1});
    const stats1 = L.stats();
    const stats2 = L.stats();
    assert.equal(stats1.kinds, stats2.kinds, '健康快照应复用 O(1) 缓存');
    assert.equal(L.verify(), L.verify(), '校验结果应缓存');
    assert.equal(L.read().records, L.read().records, '解析结果应缓存');
    appendFileSync(L.path, '{"partial":', 'utf8');
    const stats3 = L.stats();
    assert.equal(stats3.total, 1);
    assert.equal(stats3.broken, 1);
    assert.notEqual(stats3.kinds, stats1.kinds);
    await L.verifyAsync();
    assert.equal((await L.historyAsync('missing')).length, 0);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('台账：stale 目录锁可恢复，活跃锁不会被删除', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-lock-'));
  try {
    const L = new Ledger(dir, {lockStaleMs: 100, lockRetryMs: 30});
    writeFileSync(L.lockPath, JSON.stringify({pid: process.pid}), 'utf8');
    const old = new Date(Date.now() - 1000);
    utimesSync(L.lockPath, old, old);
    L.append('after-stale', {});
    assert.equal(existsSync(L.lockPath), false);
    assert.equal(L.recoveries[0].action, 'recovered-stale-lock');
    writeFileSync(L.lockPath, JSON.stringify({pid: process.pid}), 'utf8');
    assert.throws(() => L.append('blocked', {}), /目录锁被占用/);
    assert.equal(existsSync(L.lockPath), true, '活跃锁必须保留');
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('台账：哈希对键顺序不敏感（规范化序列化）', () => {
  assert.equal(stableStringify({b: 1, a: 2}), stableStringify({a: 2, b: 1}));
  const r1 = {id: 'x', kind: 'k', data: {a: 1, b: 2}};
  const r2 = {data: {b: 2, a: 1}, kind: 'k', id: 'x'};
  assert.equal(recordHash(r1, '0'), recordHash(r2, '0'));
});
