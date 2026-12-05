import test from 'node:test';
import assert from 'node:assert/strict';
import {locateQuote, parseAnalysis} from '../server/analysis.mjs';
import {validateEvidence} from '../server/core.mjs';

// ── locateQuote：允许无害归一化，但绝不允许凭空捏造 ──
test('引文定位：精确命中返回原文下标', () => {
  const text = '远程办公在任务边界清晰时效率更高。但沟通成本会上升。';
  const r = locateQuote(text, '任务边界清晰时效率更高');
  assert.ok(r);
  assert.equal(text.slice(r.start, r.end), r.quote);
  assert.equal(r.quote, '任务边界清晰时效率更高');
});

test('引文定位：容忍空白折叠与全半角标点差异，切片仍取自原文', () => {
  const text = '结论是：\n  远程协作（异步为主）  效率更高，但需要明确的文档规范。';
  // 模型把换行折叠成空格、全角括号写成半角、全角冒号写成半角
  const r = locateQuote(text, '远程协作(异步为主) 效率更高,但需要明确的文档规范');
  assert.ok(r, '归一化后应能定位');
  // 关键不变量：返回的 quote 必须是原文的真实切片，而不是模型给的字符串
  assert.equal(text.slice(r.start, r.end), r.quote);
  assert.ok(r.quote.includes('异步为主'));
});

test('引文定位：零宽字符不影响定位', () => {
  const text = '敏捷开发\u200b适合需求频繁变化的项目。';
  const r = locateQuote(text, '敏捷开发适合需求频繁变化的项目');
  assert.ok(r);
  assert.equal(text.slice(r.start, r.end), r.quote);
});

test('引文定位：原文不存在的内容一律拒绝（防幻觉底线）', () => {
  const text = '远程办公在任务边界清晰时效率更高。';
  assert.equal(locateQuote(text, '远程办公一定优于线下办公'), null);
  assert.equal(locateQuote(text, '研究证明效率提升 300%'), null);
  // 过短片段不作为有效引用
  assert.equal(locateQuote(text, '远程'), null);
  assert.equal(locateQuote('', '任何内容'), null);
});

test('引文定位：顺序被打乱的拼接不算命中', () => {
  const text = 'A 方案成本低。B 方案性能好。';
  assert.equal(locateQuote(text, 'A 方案性能好'), null);
});

// ── parseAnalysis：端到端保持 validateEvidence 不变量 ──
test('模型分析：归一化引文可通过，且结果满足引用校验不变量', () => {
  const sources = [{id: 's1', text: '在预算有限时，\n  自建方案（含运维）  成本更高。'}];
  const raw = JSON.stringify({
    claims: [{sourceId: 's1', quote: '自建方案(含运维) 成本更高', condition: '预算有限', lens: '成本'}],
    relations: [], concepts: ['成本']
  });
  const out = parseAnalysis(raw, sources);
  assert.equal(out.claims.length, 1);
  const c = out.claims[0];
  assert.equal(sources[0].text.slice(c.evidence.start, c.evidence.end), c.evidence.quote);
  assert.equal(c.text, c.evidence.quote);
  // 必须能通过全局引用校验
  assert.doesNotThrow(() => validateEvidence({sources, claims: out.claims}));
});

test('模型分析：伪造引文被拒绝，不写入任何主张', () => {
  const sources = [{id: 's1', text: '远程办公在任务边界清晰时效率更高。'}];
  const raw = JSON.stringify({
    claims: [{sourceId: 's1', quote: '远程办公效率提升百分之三十', condition: '未知', lens: '效率'}],
    relations: [], concepts: []
  });
  assert.throws(() => parseAnalysis(raw, sources), /引文不存在于实际摘要/);
});

test('模型分析：引用不存在的来源 ID 被拒绝', () => {
  const sources = [{id: 's1', text: '一段足够长的真实材料文本内容。'}];
  const raw = JSON.stringify({
    claims: [{sourceId: 's9', quote: '一段足够长的真实材料文本内容', condition: '未知', lens: 'x'}],
    relations: [], concepts: []
  });
  assert.throws(() => parseAnalysis(raw, sources), /来源或长度不合法/);
});

// ── 检索并发去重：保护共享额度，但不得缓存已完成结果 ──
test('检索 single-flight：相同参数并发只打一次上游，完成后不复用旧结果', async () => {
  const {liveExploration, resetLiveInFlight} = await import('../server/provider.mjs');
  resetLiveInFlight();

  let calls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    calls++;
    await new Promise(r => setTimeout(r, 60));
    return {
      ok: true,
      headers: {get: () => '0'},
      json: async () => ({
        Code: 0,
        Data: {Items: [{
          ContentText: '一段足够长度的真实材料文本，用于验证并发去重逻辑是否按预期工作。',
          Title: '测试材料', Url: 'https://www.zhihu.com/question/1', AuthorName: '作者'
        }]}
      })
    };
  };
  try {
    const opts = {depth: 'standard', displayLimit: 12};
    // 三个并发的相同请求：应只触发一轮上游调用
    const [a, b, c] = await Promise.all([
      liveExploration('并发去重测试', 'secret', opts),
      liveExploration('并发去重测试', 'secret', opts),
      liveExploration('并发去重测试', 'secret', opts),
    ]);
    const firstRound = calls;
    assert.ok(firstRound > 0, '应真实发起过请求');
    assert.equal(a, b);
    assert.equal(b, c, '并发相同请求应复用同一 Promise');

    // 完成后再次请求：必须重新检索，不能返回缓存的旧结果
    await liveExploration('并发去重测试', 'secret', opts);
    assert.ok(calls > firstRound, '已完成的检索不应被缓存复用');

    // 不同参数不共享
    const before = calls;
    await liveExploration('另一个问题', 'secret', opts);
    assert.ok(calls > before, '不同查询必须独立检索');
  } finally {
    globalThis.fetch = realFetch;
    resetLiveInFlight();
  }
});
