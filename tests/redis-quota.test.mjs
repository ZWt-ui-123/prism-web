/**
 * Redis 共享额度回归测试。
 *
 * 这里用本地假 Redis（真实 TCP + RESP 帧 + 按脚本语义操作 ZSET）代替外部服务：
 * 测试仍能覆盖客户端协议、AUTH/SELECT 握手、Lua 参数顺序与多实例共享语义，
 * 同时不需要在 CI 环境安装 Redis。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {once} from 'node:events';
import {
  RedisClient, encodeCommand, parseRespFrame, parseRedisUrl, redactRedisMessage,
} from '../server/redis-client.mjs';
import {
  RedisQuotaBackend, SharedQuotaBackend, createQuotaBackend,
} from '../server/quota-store.mjs';
import {RateLimiter} from '../server/core.mjs';
import {BudgetGuard} from '../server/budget.mjs';

function encodeReply(value) {
  if (value === null) return Buffer.from('$-1\r\n');
  if (Array.isArray(value)) {
    return Buffer.concat([Buffer.from(`*${value.length}\r\n`), ...value.map(encodeReply)]);
  }
  if (typeof value === 'number') return Buffer.from(`:${value}\r\n`);
  const buf = Buffer.from(String(value));
  return Buffer.concat([Buffer.from(`$${buf.length}\r\n`), buf, Buffer.from('\r\n')]);
}

/** 按脚本里的关键命令识别三种操作，语义与 Lua 对齐 */
function fakeEval(script, keys, argv, data) {
  if (script.includes('ZADD')) {
    const now = Number(argv[0]);
    const member = argv[1];
    for (let i = 0; i < keys.length; i++) {
      const limit = Number(argv[2 + i * 2]);
      const window = Number(argv[3 + i * 2]);
      const list = (data.get(keys[i]) || []).filter((x) => now - x.ts <= window);
      data.set(keys[i], list);
      if (list.length >= limit) {
        const retry = Math.max(1, Math.ceil((window - (now - list[0].ts)) / 1000));
        return [0, i + 1, retry];
      }
    }
    const counts = [];
    for (const key of keys) {
      const list = data.get(key) || [];
      list.push({ts: now, member});
      data.set(key, list);
      counts.push(list.length);
    }
    return [1, 0, 0, ...counts];
  }
  if (script.includes("ZREM', KEYS")) {
    if (!keys.every((key) => (data.get(key) || []).some((x) => x.member === argv[0]))) return 0;
    for (const key of keys) {
      const list = (data.get(key) || []).filter((x) => x.member !== argv[0]);
      if (list.length) data.set(key, list);
      else data.delete(key);
    }
    return 1;
  }
  const now = Number(argv[0]);
  return keys.map((key, i) => {
    const window = Number(argv[1 + i]);
    const list = (data.get(key) || []).filter((x) => now - x.ts <= window);
    data.set(key, list);
    return list.length;
  });
}

async function startFakeRedis() {
  const data = new Map();
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
      let pos = 0;
      while (pos < buffer.length) {
        const frame = parseRespFrame(buffer, pos);
        if (!frame) break;
        pos = frame.next;
        const args = (frame.value || []).map((v) => (v && typeof v === 'object' && v.error ? null : v));
        const command = String(args[0] || '').toUpperCase();
        let reply = 'OK';
        if (command === 'PING') reply = 'PONG';
        else if (command === 'INCRBY') {
          const next = (data.get(args[1]) || 0) + Number(args[2]);
          data.set(args[1], next);
          reply = next;
        } else if (command === 'EVAL') {
          const count = Number(args[2]);
          reply = fakeEval(args[1], args.slice(3, 3 + count), args.slice(3 + count), data);
        }
        socket.write(encodeReply(reply));
      }
      buffer = buffer.subarray(pos);
    });
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    data,
    port: server.address().port,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function clientFor(port) {
  return new RedisClient({url: `redis://127.0.0.1:${port}`, connectTimeoutMs: 500, commandTimeoutMs: 500});
}

function shared(client) {
  return new SharedQuotaBackend({redis: new RedisQuotaBackend({client})});
}

test('Redis 地址解析：TLS / DB / 密码脱敏与非法协议拒绝', () => {
  const parsed = parseRedisUrl('rediss://user:topsecret@redis.example.com:6380/3');
  assert.equal(parsed.tls, true);
  assert.equal(parsed.port, 6380);
  assert.equal(parsed.db, 3);
  assert.equal(parsed.password, 'topsecret');
  assert.ok(!parsed.safe.includes('topsecret'));
  assert.throws(() => parseRedisUrl('http://redis.example.com'), /redis:\/\//);
  assert.equal(redactRedisMessage('connect redis://u:hunter2@host:6379 failed'), 'connect redis://***@host:6379 failed');
});

test('RESP 客户端：握手、PING、自增命令与断线错误', async () => {
  const fake = await startFakeRedis();
  const client = clientFor(fake.port);
  try {
    assert.equal(await client.ping(), true);
    assert.equal(client.status().connected, true);
    assert.equal(client.status().target, `redis://127.0.0.1:${fake.port}/0`);
    assert.equal(await client.command('INCRBY', 'counter', '2'), 2);
  } finally {
    await client.quit();
    await fake.close();
  }
  await assert.rejects(() => client.command('PING'), /关闭/);
});

test('多实例共享：全站限流由不同进程的请求共同消耗', async () => {
  const fake = await startFakeRedis();
  const clients = [clientFor(fake.port), clientFor(fake.port)];
  const a = new RateLimiter({perIp: 10, global: 3, backend: shared(clients[0])});
  const b = new RateLimiter({perIp: 10, global: 3, backend: shared(clients[1])});
  const t = 1_700_000_000_000;
  try {
    assert.equal((await a.checkAsync('1.1.1.1', t)).allowed, true);
    assert.equal((await b.checkAsync('2.2.2.2', t + 1)).allowed, true);
    assert.equal((await a.checkAsync('3.3.3.3', t + 2)).allowed, true);
    const fourth = await b.checkAsync('4.4.4.4', t + 3);
    assert.equal(fourth.allowed, false);
    assert.equal(fourth.scope, 'global');
    assert.ok(fourth.retryAfter >= 1);
    const snapshot = await a.snapshotAsync(t + 4);
    assert.equal(snapshot.globalUsed, 3, '快照必须来自共享计数，而不是各自实例的内存');
  } finally {
    await Promise.all(clients.map((c) => c.quit()));
    await fake.close();
  }
});

test('多实例共享：单 IP 额度跨实例生效，不同 IP 不受牵连', async () => {
  const fake = await startFakeRedis();
  const clients = [clientFor(fake.port), clientFor(fake.port)];
  const a = new RateLimiter({perIp: 1, global: 100, backend: shared(clients[0])});
  const b = new RateLimiter({perIp: 1, global: 100, backend: shared(clients[1])});
  const t = 1_700_000_100_000;
  try {
    assert.equal((await a.checkAsync('9.9.9.9', t)).allowed, true);
    const blocked = await b.checkAsync('9.9.9.9', t + 1);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.scope, 'ip');
    assert.equal((await b.checkAsync('8.8.8.8', t + 2)).allowed, true);
  } finally {
    await Promise.all(clients.map((c) => c.quit()));
    await fake.close();
  }
});

test('幂等归还：按唯一成员精确退还，错误成员不会误删他人计数', async () => {
  const fake = await startFakeRedis();
  const clients = [clientFor(fake.port), clientFor(fake.port)];
  const a = new RateLimiter({perIp: 1, global: 10, backend: shared(clients[0])});
  const b = new RateLimiter({perIp: 1, global: 10, backend: shared(clients[1])});
  const t = 1_700_000_200_000;
  try {
    const first = await a.checkAsync('7.7.7.7', t);
    assert.equal(first.allowed, true);
    await b.refundAsync('7.7.7.7', t, 'wrong-member');
    assert.equal((await b.checkAsync('7.7.7.7', t + 1)).allowed, false, '错误成员不能释放额度');
    await b.refundAsync('8.8.8.8', t, first.member);
    assert.equal((await b.checkAsync('7.7.7.7', t + 1)).allowed, false, '传错 IP 时不能从全站窗口删除该成员');
    await b.refundAsync('7.7.7.7', t, first.member);
    assert.equal((await b.checkAsync('7.7.7.7', t + 2)).allowed, true, '正确成员可从另一实例归还');
  } finally {
    await Promise.all(clients.map((c) => c.quit()));
    await fake.close();
  }
});

test('分模块预算：两个实例共享同类预算，快照一致且其他桶不受影响', async () => {
  const fake = await startFakeRedis();
  const clients = [clientFor(fake.port), clientFor(fake.port)];
  const a = new BudgetGuard({backend: shared(clients[0]), tools: {perIp: 1, global: 2, windowMs: 60_000}});
  const b = new BudgetGuard({backend: shared(clients[1]), tools: {perIp: 1, global: 2, windowMs: 60_000}});
  const t = 1_700_000_300_000;
  try {
    assert.equal((await a.consumeAsync('tools', '1.1.1.1', t)).allowed, true);
    assert.equal((await b.consumeAsync('tools', '2.2.2.2', t)).allowed, true);
    const third = await a.consumeAsync('tools', '3.3.3.3', t);
    assert.equal(third.allowed, false);
    assert.equal(third.scope, 'global');
    assert.equal((await a.consumeAsync('zhihu_search', '3.3.3.3', t)).allowed, true, '其他预算桶独立');
    const snapshot = await b.snapshotAsync(t);
    assert.equal(snapshot.tools.used, 2);
    assert.equal(snapshot.tools.remaining, 0);
  } finally {
    await Promise.all(clients.map((c) => c.quit()));
    await fake.close();
  }
});

test('键前缀隔离与故障策略：fail_closed 拒绝、local 显式降级', async () => {
  const fake = await startFakeRedis();
  const first = new RedisQuotaBackend({client: clientFor(fake.port), keyPrefix: 'tenant:a:'});
  const second = new RedisQuotaBackend({client: clientFor(fake.port), keyPrefix: 'tenant:b:'});
  const specs = [{key: 'rate:global', limit: 1, windowMs: 60_000}];
  const t = 1_700_000_400_000;
  try {
    assert.equal((await first.take(specs, t, 'm1')).allowed, true);
    assert.equal((await second.take(specs, t, 'm2')).allowed, true, '不同前缀互不影响');
    assert.equal((await first.take(specs, t + 1, 'm3')).allowed, false);
    assert.ok([...fake.data.keys()].every((key) => key.includes('{quota}')), '所有 key 必须带同一 hash tag 以兼容 Redis Cluster');
  } finally {
    await Promise.all([first.client.quit(), second.client.quit()]);
    await fake.close();
  }

  const closed = new SharedQuotaBackend({
    redis: new RedisQuotaBackend({client: clientFor(fake.port)}),
    failMode: 'fail_closed',
  });
  await assert.rejects(() => closed.take(specs, t, 'm4'), (e) => e.status === 503 && /未使用本地计数放行/.test(e.message));

  const local = new SharedQuotaBackend({
    redis: new RedisQuotaBackend({client: clientFor(fake.port)}),
    failMode: 'local',
  });
  assert.equal((await local.take(specs, t, 'm5')).allowed, true);
  assert.equal(local.status().fallbackActive, true);
  assert.match(local.status().note, /跨实例共享上限无法保证/);
});

test('工厂函数：未配置走内存，配置 Redis 后共享且地址脱敏', () => {
  const local = createQuotaBackend({env: {}});
  assert.equal(local.status().mode, 'memory');
  assert.equal(local.status().shared, false);

  const remote = createQuotaBackend({env: {
    PRISM_REDIS_URL: 'redis://127.0.0.1:6379/0',
    PRISM_REDIS_FAIL_MODE: 'local',
  }});
  assert.equal(remote.status().mode, 'redis');
  assert.equal(remote.status().failMode, 'local');
  assert.ok(!JSON.stringify(remote.status()).includes('password'));
  assert.throws(() => createQuotaBackend({env: {PRISM_REDIS_URL: 'http://bad'}}), /配置无效/);
});
