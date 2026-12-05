import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ZhihuRadar} from '../server/radar.mjs';
import {NotificationService} from '../server/notify.mjs';
import {PublicationService} from '../server/publication.mjs';
import {probeStorage, clearProbe} from '../server/runtime.mjs';

const approved = {id: 'art-unknown', title: '未知通道测试', review: {status: 'approved'}, sections: []};
const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), {status});

test('通道未知：雷达未配置 HTTP 凭证时不伪造数据，健康说明未知含义', async () => {
  const radar = new ZhihuRadar({
    env: {},
    runner: async () => ({code: null, stdout: '', stderr: 'ENOENT'}),
    fetchImpl: async () => { throw new Error('不应发起请求'); },
  });
  const health = radar.health().radar;
  assert.equal(health.channel, 'unknown');
  assert.equal(health.http.configured, false);
  assert.match(health.channelNote, /尚未执行雷达请求/);
  await assert.rejects(radar.hot(), e => e.status === 503 && /未配置/.test(e.message));
  assert.equal(radar.health().radar.channel, 'unknown', '失败后不能伪装成已选择某条通道');
});

test('通道未知：通知 webhook 未配置时不报成功，也不泄露 webhook 地址', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    const secretUrl = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=TOP-SECRET';
    const notifications = new NotificationService({
      db,
      env: {},
      fetchImpl: async () => { throw new Error(`不应请求 ${secretUrl}`); },
    });
    const {notification, created} = notifications.enqueue({eventId: 'review:unknown:1', content: '有成果待复核'});
    assert.equal(created, true);
    const result = await notifications.send(notification.id);
    assert.equal(result.status, 'pending', '未配置 webhook 时保留待重试，不能标成已送达');
    assert.match(result.last_error, /未配置/);
    assert.equal(JSON.stringify(result).includes('TOP-SECRET'), false);
    assert.equal(notifications.stats().sent, 0);
  } finally { db.close(); }
});

test('通道未知：发布结果 unknown 明确禁止自动重试，且同键重放不变', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    let calls = 0;
    const service = new PublicationService({
      db,
      env: {PRISM_PUBLISH_ENDPOINT: 'https://example.com/publish'},
      fetchImpl: async () => { calls++; return jsonResponse({ok: false}, 502); },
    });
    const first = await service.create({idempotencyKey: 'unknown-1', artifact: approved, actor: 'tester'});
    assert.equal(first.status, 'unknown');
    assert.equal(first.delivery, 'unknown');
    assert.match(first.note, /禁止自动重试/);
    assert.equal(calls, 1);
    const replay = await service.retry('unknown-1', {artifact: approved});
    assert.equal(replay.status, 'unknown');
    assert.equal(replay.replayed, true);
    assert.equal(calls, 1, '显式重试不得再次调用网络');
  } finally { db.close(); }
});

test('通道未知：存储首次启动为 unverified，明确说明无法证明跨重启保留', () => {
  const dir = mkdtempSync(join(tmpdir(), 'channels-unknown-storage-'));
  try {
    clearProbe(dir);
    const state = probeStorage(dir);
    assert.equal(state.level, 'unverified');
    assert.equal(state.writable, true);
    assert.equal(state.persistent, false);
    assert.match(state.note, /不能证明重启后保留/);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});
