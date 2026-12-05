import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {WorkspaceStore, STAGE_LABELS} from '../server/workspace.mjs';
import {Ledger} from '../server/ledger.mjs';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

function fresh() {
  const db = new DatabaseSync(':memory:');
  return {db, ws: new WorkspaceStore(db)};
}
function makeArtifact(ws) {
  const p = ws.createProject({title: '审核测试项目'});
  return {project: p, art: ws.saveArtifact(p.id, {title: '研究简报', kind: 'brief', sections: [{heading: '一', body: '内容'}]})};
}

test('审核：新建成果默认草稿，版本 0，出处分层为 rule/未审', () => {
  const {db, ws} = fresh();
  const {art} = makeArtifact(ws);
  assert.equal(art.review.status, 'draft');
  assert.equal(art.review.version, 0);
  assert.equal(art.provenance.draftedBy, 'rule');
  assert.equal(art.provenance.reviewedBy, null);
  db.close();
});

test('审核：合法流转并记录完整历史', () => {
  const {db, ws} = fresh();
  const {art} = makeArtifact(ws);
  const a1 = ws.transitionArtifact(art.id, {to: 'pending', expectedVersion: 0, actor: '审核甲'});
  assert.equal(a1.review.status, 'pending');
  assert.equal(a1.review.version, 1);
  const a2 = ws.transitionArtifact(art.id, {to: 'approved', expectedVersion: 1, actor: '审核甲', reason: '证据充分'});
  assert.equal(a2.review.status, 'approved');
  assert.equal(a2.review.version, 2);
  assert.equal(a2.review.history.length, 2);
  assert.equal(a2.provenance.reviewedBy, '审核甲');
  const a3 = ws.transitionArtifact(art.id, {to: 'published', expectedVersion: 2, actor: '发布员'});
  assert.equal(a3.review.status, 'published');
  assert.throws(() => ws.transitionArtifact(art.id, {to: 'approved', expectedVersion: 3}), /允许的下一步/);
  db.close();
});

test('审核：非法跳转被拒绝，并说明允许的下一步', () => {
  const {db, ws} = fresh();
  const {art} = makeArtifact(ws);
  assert.throws(() => ws.transitionArtifact(art.id, {to: 'approved', expectedVersion: 0}),
    /不能从「草稿」直接转到「已通过」/);
  try { ws.transitionArtifact(art.id, {to: 'approved', expectedVersion: 0}); }
  catch (e) { assert.match(e.message, /待审/); }
  db.close();
});

test('审核：乐观锁阻止并发覆盖（后提交者被拒绝）', () => {
  const {db, ws} = fresh();
  const {art} = makeArtifact(ws);
  ws.transitionArtifact(art.id, {to: 'pending', expectedVersion: 0, actor: '甲'});
  const ok = ws.transitionArtifact(art.id, {to: 'approved', expectedVersion: 1, actor: '甲'});
  assert.equal(ok.review.version, 2);
  assert.throws(
    () => ws.transitionArtifact(art.id, {to: 'rejected', expectedVersion: 1, actor: '乙'}),
    (e) => {
      assert.equal(e.status, 409);
      assert.match(e.message, /已被他人更新/);
      assert.match(e.message, /刷新后重试/);
      return true;
    }
  );
  assert.equal(ws.getArtifact(art.id).review.status, 'approved');
  db.close();
});

test('审核：缺少 expectedVersion 时拒绝写入，防止最后写入者获胜', () => {
  const {db, ws} = fresh();
  const {art} = makeArtifact(ws);
  assert.throws(() => ws.transitionArtifact(art.id, {to: 'pending'}), /expectedVersion/);
  db.close();
});

test('审核：每次流转写入台账，可按主体查回完整历史', () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-ledger-'));
  try {
    const {db, ws} = fresh();
    const ledger = new Ledger(dir);
    const {art} = makeArtifact(ws);
    ws.transitionArtifact(art.id, {to: 'pending', expectedVersion: 0, actor: '甲'}, ledger);
    ws.transitionArtifact(art.id, {to: 'approved', expectedVersion: 1, actor: '甲', reason: '材料充分'}, ledger);
    const h = ledger.history(art.id);
    assert.equal(h.length, 2);
    assert.deepEqual(h.map(x => x.data.to), ['pending', 'approved']);
    assert.equal(h[1].data.reason, '材料充分');
    assert.equal(ledger.verify().ok, true);
    db.close();
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('审核：台账写入失败不阻断状态流转（审计是附加能力）', () => {
  const {db, ws} = fresh();
  const {art} = makeArtifact(ws);
  const brokenLedger = {append() { throw new Error('磁盘满'); }, history() { return []; }};
  const r = ws.transitionArtifact(art.id, {to: 'pending', expectedVersion: 0}, brokenLedger);
  assert.equal(r.review.status, 'pending');
  db.close();
});

test('审核：编辑已通过成果会使原审核结论失效，必须重新送审', () => {
  const {db, ws} = fresh();
  const {project, art} = makeArtifact(ws);
  ws.transitionArtifact(art.id, {to: 'pending', expectedVersion: 0});
  ws.transitionArtifact(art.id, {to: 'approved', expectedVersion: 1});
  const current = ws.getArtifact(art.id);
  const merged = {...current, title: '改过的标题', sections: [{heading: '新', body: '新内容'}]};
  const saved = ws.saveArtifact(project.id, merged);
  assert.equal(saved.review.status, 'draft');
  assert.equal(saved.provenance.reviewedBy, null);
  assert.equal(saved.review.history.at(-1).reason, '内容变更后原审核结论失效，需重新送审');
  db.close();
});

test('审核：待审队列只返回 pending 状态的成果', () => {
  const {db, ws} = fresh();
  const {art: a1} = makeArtifact(ws);
  const {art: a2} = makeArtifact(ws);
  makeArtifact(ws);
  ws.transitionArtifact(a1.id, {to: 'pending', expectedVersion: 0});
  ws.transitionArtifact(a2.id, {to: 'pending', expectedVersion: 0});
  ws.transitionArtifact(a2.id, {to: 'approved', expectedVersion: 1});
  const pending = ws.listPendingArtifacts();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].id, a1.id);
  assert.equal(pending[0].version, 1);
  db.close();
});

test('审核：历史成果缺 review 字段时读取侧补默认值，不报错', () => {
  const {db, ws} = fresh();
  const {project} = makeArtifact(ws);
  db.prepare('INSERT INTO artifacts VALUES(?,?,?,?,?)').run(
    'legacy-1', project.id,
    JSON.stringify({id: 'legacy-1', projectId: project.id, title: '旧成果', kind: 'brief', sections: []}),
    '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'
  );
  const a = ws.getArtifact('legacy-1');
  assert.equal(a.review.status, 'draft');
  assert.equal(a.review.version, 0);
  assert.equal(a.provenance.reviewedBy, null);
  db.close();
});

test('审核：状态标签齐备，便于界面直接展示', () => {
  for (const s of ['draft', 'pending', 'approved', 'rejected', 'published']) {
    assert.ok(STAGE_LABELS[s], `${s} 应有中文标签`);
  }
});
