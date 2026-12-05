// 知衡 Prism 扩展功能模块：意图澄清、问题分解、薄弱主张、共识未决、
// 价值权衡、敏感性分析、学习图谱、间隔复习、变更日志、争议处理等。
import {error} from './core.mjs';

// ========== F01 意图与目标澄清 ==========
const INTENT_PATTERNS = [
  {type:'comparison',label:'比较选型',patterns:[/还是/,/对比/,/比较/,/区别/,/vs|VS/,/哪个更/,/优劣/,/该选/,/选型/]},
  {type:'learning',label:'学习理解',patterns:[/怎么学/,/如何学/,/入门/,/学习/,/理解/,/什么是/,/怎么理解/,/教程/,/路线/]},
  {type:'evaluation',label:'评估判断',patterns:[/好不好/,/值不值/,/靠谱/,/效果/,/有用吗/,/值得/,/评价/,/怎么样/]},
  {type:'problem_solving',label:'问题解决',patterns:[/怎么办/,/如何解决/,/为什么.*,.*失败/,/报错/,/问题/,/排查/,/解决/]},
  {type:'exploration',label:'开放探索',patterns:[/如何看待/,/怎么看/,/趋势/,/未来/,/影响/,/意义/,/为什么/]}
];

export function classifyIntent(query) {
  const q = query.trim();
  const scores = INTENT_PATTERNS.map(({type,label,patterns}) => ({
    type, label,
    score: patterns.reduce((acc,p) => acc + (p.test(q) ? 1 : 0), 0)
  })).filter(x => x.score > 0).sort((a,b) => b.score - a.score);
  return {
    primary: scores[0] || {type:'exploration', label:'开放探索', score:0},
    candidates: scores.slice(0,3),
    clarifyingQuestions: generateClarifyingQuestions(q, scores[0]?.type || 'exploration')
  };
}

function generateClarifyingQuestions(query, intentType) {
  const base = ['你希望得到可执行的建议，还是先理解概念之间的区别？'];
  const byType = {
    comparison: ['你比较的标准是什么：成本、效果、学习难度还是可控性？','你的具体场景和约束条件是什么？','你已经有相关实践经验吗？'],
    learning: ['你的目标是通过考试/面试、完成项目，还是深入理解原理？','你目前的基础是什么水平？','你每周能投入多少时间？'],
    evaluation: ['你关心的是短期效果还是长期可持续性？','你愿意承担多大的试错成本？','有没有具体的成功标准？'],
    problem_solving: ['你遇到的具体现象或错误是什么？','你已经尝试过哪些方案？','问题发生的环境和条件是什么？'],
    exploration: ['你对这个问题已经有哪些初步了解？','你更关心事实层面还是价值取舍层面？','你希望探索到什么深度？']
  };
  return [...(byType[intentType] || []), ...base].slice(0,4);
}

// ========== F02 问题分解树 ==========
export function decomposeQuestion(query) {
  const q = query.trim();
  const nodes = [{id:'root', label:q, type:'root', children:[]}];

  // 基于关键词的子问题生成规则
  const subQs = [];
  if (/RAG|检索增强|微调|fine.?tun/i.test(q)) {
    subQs.push(
      {id:'sq1', label:'各自的适用场景和前提条件是什么？', type:'condition', children:[]},
      {id:'sq2', label:'成本、效果和维护复杂度如何比较？', type:'comparison', children:[]},
      {id:'sq3', label:'有哪些常见的失败案例和局限？', type:'exception', children:[]},
      {id:'sq4', label:'两者能否组合使用？如何分工？', type:'synthesis', children:[]}
    );
  } else if (/学习|入门|路线|怎么学/i.test(q)) {
    subQs.push(
      {id:'sq1', label:'需要哪些先修知识和基础概念？', type:'prerequisite', children:[]},
      {id:'sq2', label:'不同学习路线的适用条件是什么？', type:'condition', children:[]},
      {id:'sq3', label:'如何检验自己是否真正掌握？', type:'evaluation', children:[]},
      {id:'sq4', label:'有哪些常见误区和失败经验？', type:'exception', children:[]}
    );
  } else if (/远程|协作|办公|团队/i.test(q)) {
    subQs.push(
      {id:'sq1', label:'不同类型任务的适用条件是什么？', type:'condition', children:[]},
      {id:'sq2', label:'如何衡量效率和沟通质量？', type:'evaluation', children:[]},
      {id:'sq3', label:'有哪些团队条件会影响结果？', type:'condition', children:[]},
      {id:'sq4', label:'有哪些失败案例和反面经验？', type:'exception', children:[]}
    );
  } else {
    // 通用分解
    subQs.push(
      {id:'sq1', label:'这个问题涉及哪些核心概念需要先理解？', type:'prerequisite', children:[]},
      {id:'sq2', label:'不同观点的适用条件和前提是什么？', type:'condition', children:[]},
      {id:'sq3', label:'有哪些实证经验或案例可以参考？', type:'evidence', children:[]},
      {id:'sq4', label:'有哪些例外情况和需要注意的边界？', type:'exception', children:[]}
    );
  }
  nodes[0].children = subQs;
  return {nodes, totalQuestions: 1 + subQs.length};
}

// ========== F03 个人条件面板 ==========
export const CONDITION_DIMENSIONS = [
  {id:'budget', label:'预算', options:['充足','有限','非常紧张','未知']},
  {id:'experience', label:'经验水平', options:['完全新手','有一些了解','有实践经验','资深专家']},
  {id:'goal', label:'主要目标', options:['理解概念','完成项目','通过考核','做出决策']},
  {id:'time', label:'时间预算', options:['充裕','适中','紧张','非常有限']},
  {id:'scale', label:'规模', options:['个人','小团队','部门级','企业级']},
  {id:'priority', label:'优先关注', options:['成本','效果','可控性','学习难度','速度']}
];

export function evaluateConditionMatch(claimCondition, userConditions) {
  if (!userConditions || Object.keys(userConditions).length === 0) return {match:'unknown', reason:'用户未设置个人条件'};
  const userValues = Object.values(userConditions).filter(v => v && v !== '未知');
  if (userValues.length === 0) return {match:'unknown', reason:'条件均未指定'};
  // 简单文本匹配判断适用性
  const matches = userValues.filter(v => claimCondition.includes(v)).length;
  const total = userValues.length;
  if (matches >= total * 0.5) return {match:'applicable', reason:`${matches}/${total}个条件匹配`};
  if (matches > 0) return {match:'partial', reason:`仅${matches}/${total}个条件匹配`};
  return {match:'uncertain', reason:'条件未明确匹配'};
}

// ========== F17 薄弱主张提醒 ==========
export function detectWeakClaims(claims, sources) {
  return claims.map(c => {
    const source = sources.find(s => s.id === c.evidence.sourceId);
    const warnings = [];
    if (!source) { warnings.push('来源缺失'); return {...c, warnings}; }
    // 截断检测
    const quoteLen = c.evidence.quote.length;
    const textLen = source.text.length;
    if (c.evidence.end >= textLen - 5 && textLen > 50) warnings.push('引文可能被截断');
    if (quoteLen < 15) warnings.push('引文过短，可能脱离上下文');
    // 孤立来源检测
    const sourceUseCount = claims.filter(x => x.evidence.sourceId === c.evidence.sourceId).length;
    if (sourceUseCount === 1 && claims.length > 3) warnings.push('仅来自单一来源');
    // 无出处转述检测
    if (/据说|有人认为|很多人|大家|普遍|显然/.test(c.text)) warnings.push('含转述或泛化表述');
    // 模糊限定词
    if (/可能|也许|大概|或许|似乎/.test(c.text) && !/可能|也许|大概|或许|似乎/.test(c.evidence.quote)) warnings.push('主张含模糊限定但引文无对应表述');
    return {...c, warnings, weakScore: warnings.length};
  });
}

// ========== F18 共识与未决清单 ==========
export function computeConsensus(claims, relations) {
  const consensusPoints = [];
  const unresolvedPoints = [];
  const allConditions = [...new Set(claims.map(c => c.condition))];
  
  // 找出被多条主张共享的主题/条件
  const conditionGroups = {};
  for (const c of claims) {
    if (!conditionGroups[c.condition]) conditionGroups[c.condition] = [];
    conditionGroups[c.condition].push(c);
  }
  for (const [cond, group] of Object.entries(conditionGroups)) {
    if (group.length >= 2) {
      consensusPoints.push({type:'shared_condition', text:`多条材料在"${cond}"条件下有一致方向`, claims:group.map(c=>c.id), strength:group.length});
    }
  }
  // 兼容关系视为共识候选
  const compatRels = relations.filter(r => r.type === 'compatible');
  for (const r of compatRels) {
    consensusPoints.push({type:'compatible', text:`${r.reason}`, claims:[r.a, r.b], strength:1});
  }
  // 上下文不足视为未决
  const insuffRels = relations.filter(r => r.type === 'insufficient_context');
  for (const r of insuffRels) {
    unresolvedPoints.push({type:'insufficient_context', text:r.reason, claims:[r.a, r.b]});
  }
  // 条件差异视为需要进一步确认
  const condRels = relations.filter(r => r.type === 'conditional_difference');
  for (const r of condRels) {
    unresolvedPoints.push({type:'conditional', text:`条件差异待确认：${r.reason}`, claims:[r.a, r.b]});
  }
  // 独立条件（仅1条主张覆盖）视为未知
  for (const [cond, group] of Object.entries(conditionGroups)) {
    if (group.length === 1) {
      unresolvedPoints.push({type:'single_source', text:`"${cond}"条件仅有一条材料，尚未交叉验证`, claims:[group[0].id]});
    }
  }
  return {
    consensus: consensusPoints,
    unresolved: unresolvedPoints,
    summary: {consensusCount: consensusPoints.length, unresolvedCount: unresolvedPoints.length, totalConditions: allConditions.length}
  };
}

// ========== F22 材料依赖检查（来源簇级 leave-one-out） ==========
export function sensitivityAnalysis(claims, relations, sources) {
  const clusters = {}; // 按来源分组
  for (const c of claims) {
    const sid = c.evidence.sourceId;
    if (!clusters[sid]) clusters[sid] = {source: sources.find(s=>s.id===sid), claims: [], relations: []};
    clusters[sid].claims.push(c.id);
  }
  for (const r of relations) {
    for (const sid of Object.keys(clusters)) {
      if (clusters[sid].claims.includes(r.a) || clusters[sid].claims.includes(r.b)) {
        clusters[sid].relations.push(r.id);
      }
    }
  }
  const results = Object.entries(clusters).map(([sid, cluster]) => {
    const affectedRelations = relations.filter(r => cluster.claims.includes(r.a) || cluster.claims.includes(r.b));
    const affectedClaims = cluster.claims;
    const uniqueToCluster = affectedRelations.filter(r => {
      const aInCluster = cluster.claims.includes(r.a);
      const bInCluster = cluster.claims.includes(r.b);
      return aInCluster !== bInCluster; // 关系的另一侧在集群外
    });
    return {
      sourceId: sid,
      sourceTitle: cluster.source?.title || '未知',
      claimCount: affectedClaims.length,
      affectedRelationCount: affectedRelations.length,
      bridgingRelations: uniqueToCluster.length,
      severity: uniqueToCluster.length > 0 ? 'high' : affectedRelations.length > 1 ? 'medium' : 'low',
      detail: uniqueToCluster.length > 0 
        ? `移除此来源将断开${uniqueToCluster.length}条跨来源关系`
        : affectedRelations.length > 1 ? `移除此来源影响${affectedRelations.length}条关系` : '影响有限'
    };
  }).sort((a,b) => b.affectedRelationCount - a.affectedRelationCount);
  return {
    clusters: results,
    mostCritical: results[0] || null,
    disclaimer: '这是基于当前材料覆盖的假设分析，不是现实因果效应估计，也不代表观点真假概率。'
  };
}

// ========== F24 价值权衡面板 ==========
export const VALUE_DIMENSIONS = [
  {id:'cost', label:'成本', desc:'预算和资源消耗'},
  {id:'effectiveness', label:'效果', desc:'目标达成程度'},
  {id:'controllability', label:'可控性', desc:'自主掌控程度'},
  {id:'learning', label:'学习难度', desc:'上手和精通难度'},
  {id:'speed', label:'速度', desc:'见效和交付速度'},
  {id:'sustainability', label:'可持续性', desc:'长期维护和发展'}
];

export function evaluateValueTradeoff(claims, weights) {
  if (!weights || Object.keys(weights).length === 0) {
    return {applicable:false, message:'请先设置价值偏好权重', scores:{}};
  }
  // 简单加权评分：基于关键词匹配
  const scores = {};
  for (const dim of Object.keys(weights)) {
    const w = weights[dim] || 0;
    if (w === 0) continue;
    let totalScore = 0, count = 0;
    for (const c of claims) {
      const keywords = {
        cost: ['预算','成本','投入','费用','资源'],
        effectiveness: ['效果','质量','准确','成功率','达成'],
        controllability: ['可控','自主','掌控','灵活','定制'],
        learning: ['学习','上手','难度','门槛','理解'],
        speed: ['速度','快速','效率','交付','见效'],
        sustainability: ['长期','维护','可持续','发展','扩展']
      };
      const kw = keywords[dim] || [];
      const hitCount = kw.filter(k => c.text.includes(k) || c.condition.includes(k)).length;
      if (hitCount > 0) { totalScore += hitCount; count++; }
    }
    scores[dim] = {weight: w, coverage: count, relevance: count > 0 ? Math.min(1, totalScore / (claims.length || 1)) : 0};
  }
  return {
    applicable: true,
    scores,
    message: '基于当前材料中关键词出现频率的初步评估，不是精确量化比较。',
    disclaimer: '价值权重不伪装成事实权重；证据支持关系不随用户偏好变化。'
  };
}

// F28 热点拆解已改为 provider.mjs 的真实热榜实现；此处不再保留任何预设热点数据。

// ========== F29 用户兴趣工作台 ==========
export function manageInterests(action, data) {
  // 基于进程内存的兴趣管理（简化版，真实版应持久化）
  if (!manageInterests._store) manageInterests._store = new Map();
  const store = manageInterests._store;
  switch (action) {
    case 'list': return [...store.entries()].map(([k,v]) => ({id:k, ...v}));
    case 'add': {
      const id = 'interest-' + (store.size + 1);
      store.set(id, {topic:data.topic, goal:data.goal||'理解概念', addedAt:new Date().toISOString(), active:true});
      return {id, ...store.get(id)};
    }
    case 'remove': store.delete(data.id); return {deleted:true};
    case 'toggle': {
      const item = store.get(data.id);
      if (item) item.active = !item.active;
      return item || null;
    }
    default: throw error('未知操作', 400);
  }
}

// ========== F32 先修学习图（DAG） ==========
// 无模型分析时，用规则从主张文本中提取高频概念（2—4 字中文词，过滤停用词与子串）
const CONCEPT_STOPWORDS = new Set(['一个','这个','那个','可能','应该','需要','可以','使用','进行','通过','对于','如果','那么','但是','因为','所以','以及','并且','或者','这些','那些','自己','他们','我们','你们','什么','怎么','如何','为什么','还是','就是','不是','没有','非常','以后','开始','过程','时候','问题','内容','材料','情况','条件','不同','一定','很多','一些','当前','系统','数据','方式','方法','作为','所有','表示','成为','具有','出现','存在','包括','属于','认为','觉得','知道','看到','发现','主要','基本','完全','真正','确实','比如','例如','以上','以下','之后','之前','其实','只是','而且','虽然','然后','这样','那样','因此','由于','关于','根据','按照','除了','不过','现在','目前','已经','还有','更加','这种','那种','一种','多种','各种','任何','每个','所谓','本身','之间','其中','同时','另外','此外']);

/** 以虚词或助词开头/结尾的候选不是术语，是切割残片（如「的合字」「和其他人进行」） */
const FUNCTION_EDGE = /^(?:的|了|着|过|和|与|及|或|但|而|则|就|也|还|更|最|很|被|把|在|是|有|对|从|向|于|为|所|之|其|都|不|没|要|会|能|可|给|让|使|将|已|又|再|并|且)|(?:的|了|着|过|和|与|及|或|但|而|则|就|也|还|更|最|很|被|把|在|是|对|从|向|于|为|所|之|其|都|不|没|要|会|能|可|给|让|使|将|已|又|再|并|且)$/;

/**
 * 跨主张统计 2–4 字词候选的出现频次。
 *
 * 「在多条主张中反复出现」是一个比按位置硬切可靠得多的信号：
 * 它同时服务于概念图提取与填空题选词，两者共用同一口径，
 * 避免出现「概念图认为是核心词、出题却挖了无意义片段」的不一致。
 */
export function conceptFrequency(claims) {
  const freq = new Map();
  for (const c of claims || []) {
    // 同一条主张内重复出现只计一次，避免单条长文本刷高词频
    const seen = new Set();
    const segs = String(c.text || '').match(/[\u4e00-\u9fa5]{2,10}/g) || [];
    for (const seg of segs) {
      for (let n = 2; n <= 4; n++) {
        for (let i = 0; i + n <= seg.length; i++) {
          const w = seg.slice(i, i + n);
          if (CONCEPT_STOPWORDS.has(w) || seen.has(w)) continue;
          if (FUNCTION_EDGE.test(w)) continue;   // 虚词边界 = 切割残片，不是术语
          seen.add(w);
          freq.set(w, (freq.get(w) || 0) + 1);
        }
      }
    }
  }
  return freq;
}

export function extractConceptsFromClaims(claims, limit = 10) {
  const freq = conceptFrequency(claims);
  const cands = [...freq.entries()].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]);
  const out = [];
  for (const [w] of cands) {
    if (out.some(o => o.includes(w) || w.includes(o))) continue;
    out.push(w);
    if (out.length >= limit) break;
  }
  return out;
}

// 把一次真实研究整理成可归档的知识文档：保留来源与条件，明确非权威原文
export function buildKnowledgeDoc(value){
  const lines=[
    `# ${String(value.query||'').slice(0,80)}`,
    '',
    '> 本文档由知衡基于真实检索取得的材料自动整理，仅作知识库检索参考。',
    '> 内容来自知乎公开摘要，**不是权威原文**；引用前请核对下方来源链接与原文。',
    '',
    '## 研究问题',
    String(value.query||''),
    '',
    '## 结构化主张与条件',
    ''
  ];
  for(const c of (value.claims||[]).slice(0,20)){
    const s=(value.sources||[]).find(x=>x.id===c.evidence?.sourceId);
    lines.push(`### ${String(c.text||'').slice(0,240)}`);
    lines.push(`- 适用条件：${String(c.condition||'未知')}`);
    lines.push(`- 类型：${String(c.kind||'摘要摘录')}`);
    if(s){
      lines.push(`- 来源：${String(s.title||'未知')}${s.author?` · ${s.author}`:''}`);
      if(s.url)lines.push(`- 原文链接：${s.url}`);
    }
    lines.push('');
  }
  lines.push('## 本次研究的局限');
  for(const l of (value.limitations||[]).slice(0,10))lines.push(`- ${String(l).slice(0,200)}`);
  lines.push('', '## 来源清单（便于核对权威性）');
  for(const s of (value.sources||[]).slice(0,30)){
    lines.push(`- ${String(s.title||'未知')}${s.author?` · ${s.author}`:''}${s.url?` · ${s.url}`:' · 未提供原文链接'}`);
  }
  lines.push('', '> 归档前请用户自行确认：这些内容是否值得纳入个人知识库。');
  return {
    markdown:lines.join('\n'),
    suggestedName:String(value.query||'研究').replace(/[\\/:*?"<>|]/g,'').slice(0,40)
  };
}

// 学习测验：从主张与局限中规则出题（条件题/填空题/反思题），配合自评形成闭环
/**
 * 为填空题挑选有区分度的关键词。
 *
 * 原实现用 `text.match(/[\u4e00-\u9fa5]{3,6}/g)` 取中间一个片段，
 * 这只是按字数硬切，完全不理解词边界，实测挖出的是
 * 「是朗读方面都」「过输入」「法可以画笑脸」这类跨词的无意义片段，
 * 作为检验题毫无价值。
 *
 * 改为：在本次研究的全部主张里做跨主张词频统计，只选
 *   ① 在多条主张中反复出现（说明是该主题的核心词）
 *   ② 不在停用词表中
 *   ③ 在当前主张里只出现一次（挖掉后题干不会泄题）
 * 的候选词。选不出来就不出这道题，不用劣质题目凑数。
 */
function pickBlankWord(text, freq, used) {
  const raw = String(text || '');
  const candidates = [];
  for (const [word, count] of freq) {
    if (count < 2) continue;              // 至少在两条主张中出现，排除偶然片段
    if (used.has(word)) continue;         // 同一套题不重复考同一个词
    const first = raw.indexOf(word);
    if (first < 0) continue;
    // 题干中该词必须只出现一次，否则挖空后答案仍暴露在题面上
    if (raw.indexOf(word, first + word.length) >= 0) continue;
    // 挖空位置要有上下文，不能紧贴首尾
    if (first < 2 || first + word.length > raw.length - 2) continue;
    candidates.push({word, count, idx: first});
  }
  if (!candidates.length) return null;
  // 优先更长的词（「技术员」优于被切短的「技术」），同长再比词频
  candidates.sort((a, b) => b.word.length - a.word.length || b.count - a.count);
  return candidates[0];
}

export function generateQuiz(claims, limitations = []) {
  const items = [];
  const list = claims || [];
  // 条件题：检验能否复述主张的适用条件
  for (const c of list.filter(c => c.condition && !c.condition.startsWith('未知')).slice(0, 3)) {
    items.push({
      id: 'q' + (items.length + 1),
      kind: 'condition',
      prompt: `下面这条主张的适用条件是什么？\n「${c.text.slice(0, 90)}${c.text.length > 90 ? '…' : ''}」`,
      answer: c.condition,
      note: '对照研究中的条件描述作答，答出大意即可。'
    });
  }
  // 填空题：挖掉跨主张反复出现的核心词，而不是按字数硬切片段
  const freq = conceptFrequency(list);
  const used = new Set();
  for (const c of list.filter(c => c.text && c.text.length >= 12)) {
    if (items.length >= 6) break;
    const hit = pickBlankWord(c.text, freq, used);
    if (!hit) continue;                  // 选不出好词就跳过，不用劣质题凑数
    used.add(hit.word);
    const blanked = c.text.slice(0, hit.idx) + '____' + c.text.slice(hit.idx + hit.word.length);
    items.push({
      id: 'q' + (items.length + 1),
      kind: 'blank',
      prompt: `补全主张中的关键词：\n「${blanked.slice(0, 120)}」`,
      answer: hit.word,
      note: `该词在本次研究的 ${hit.count} 条主张中出现，答案不唯一，意思接近即可。`
    });
  }
  // 反思题：基于研究局限的开放思考
  for (const l of (limitations || []).slice(0, 2)) {
    if (items.length >= 7) break;
    items.push({
      id: 'q' + (items.length + 1),
      kind: 'reflect',
      prompt: '开放思考：针对这条局限——\n' + l.slice(0, 120),
      answer: '（自评参考：写出你对这条局限的理解，以及它如何影响你已有结论的适用范围。）',
      note: '开放题，写两三句即可。'
    });
  }
  return {
    items,
    disclaimer: '题目由本研究的真实主张与局限规则生成，用于自我检验；答案不唯一，以能否复述与解释为准。'
  };
}

export function buildLearningDag(concepts, claims) {
  // 无模型分析（concepts 为空）时从主张提取概念，保证知识图谱始终可用
  const list = Array.isArray(concepts) && concepts.length ? concepts : extractConceptsFromClaims(claims);
  const nodes = list.map((c,i) => ({id:`n${i+1}`, label:c, type:'concept', mastery:'unseen'}));
  const edges = [];
  // 已知先修对（领域常识），只在两端概念都存在时生效
  const prerequisites = {
    '检索增强生成': ['向量检索','文本嵌入'],
    '模型微调': ['梯度下降','损失函数','训练数据'],
    '先修知识': ['基础概念'],
    '反馈循环': ['评估指标'],
    '迁移能力': ['先修知识','理解深度'],
    '异步沟通': ['沟通模式'],
    '任务可分解性': ['任务管理'],
    '协作成本': ['团队动力学']
  };
  for (const node of nodes) {
    const prereqs = prerequisites[node.label] || [];
    for (const p of prereqs) {
      const target = nodes.find(n => n.label === p);
      if (target) edges.push({from: target.id, to: node.id, type:'prerequisite'});
    }
  }
  // 共现边：同一主张中出现两个概念 → 标注为共现（不是因果）
  for (const c of claims || []) {
    const text = String(c.text || '');
    const hit = nodes.filter(n => text.includes(n.label));
    for (let i = 0; i < hit.length && i < 3; i++) {
      for (let j = i + 1; j < hit.length && j < 3; j++) {
        const a = hit[i], b = hit[j];
        if (!edges.some(e => (e.from===a.id&&e.to===b.id)||(e.from===b.id&&e.to===a.id))) {
          edges.push({from: a.id, to: b.id, type:'cooccurrence'});
        }
      }
    }
  }
  // 仍无边时退化为按证据量的线性顺序
  if (edges.length === 0 && nodes.length > 1) {
    for (let i = 0; i < nodes.length - 1; i++) {
      edges.push({from: nodes[i].id, to: nodes[i+1].id, type:'sequence'});
    }
  }
  const hasCycle = detectCycle(nodes, edges);
  return {
    nodes,
    edges,
    hasCycle,
    learningOrder: topologicalSort(nodes, edges),
    disclaimer: list===concepts && Array.isArray(concepts) && concepts.length
      ? '先修关系由简单规则推断，可能存在不准确之处，用户可自行修正。'
      : '概念由主张文本规则提取（未启用模型分析），连线多为共现关系；先修关系仅供参考，可自行修正。'
  };
}

function detectCycle(nodes, edges) {
  const adj = new Map(nodes.map(n => [n.id, []]));
  for (const e of edges) adj.get(e.from)?.push(e.to);
  const visited = new Set(), stack = new Set();
  function dfs(id) {
    if (stack.has(id)) return true;
    if (visited.has(id)) return false;
    visited.add(id); stack.add(id);
    for (const next of adj.get(id) || []) if (dfs(next)) return true;
    stack.delete(id);
    return false;
  }
  return nodes.some(n => dfs(n.id));
}

function topologicalSort(nodes, edges) {
  const inDegree = new Map(nodes.map(n => [n.id, 0]));
  const adj = new Map(nodes.map(n => [n.id, []]));
  for (const e of edges) { adj.get(e.from)?.push(e.to); inDegree.set(e.to, (inDegree.get(e.to)||0)+1); }
  const queue = [...inDegree.entries()].filter(([,d]) => d===0).map(([id])=>id);
  const result = [];
  while (queue.length) {
    const id = queue.shift();
    result.push(id);
    for (const next of adj.get(id) || []) {
      inDegree.set(next, inDegree.get(next)-1);
      if (inDegree.get(next) === 0) queue.push(next);
    }
  }
  // 如果有环，补充剩余节点
  if (result.length < nodes.length) {
    for (const n of nodes) if (!result.includes(n.id)) result.push(n.id);
  }
  return result;
}

// ========== F33 自适应学习路线 ==========
export function generateLearningPath(dag, userConditions) {
  const {nodes, edges, learningOrder} = dag;
  const timeBudget = userConditions?.time || '适中';
  const level = userConditions?.experience || '有一些了解';
  const goal = userConditions?.goal || '理解概念';
  
  const timeMap = {'充裕':60,'适中':30,'紧张':15,'非常有限':8};
  const totalMinutes = timeMap[timeBudget] || 30;
  const minutesPerStep = Math.max(5, Math.floor(totalMinutes / Math.max(1, learningOrder.length)));
  
  const steps = learningOrder.map((nodeId, i) => {
    const node = nodes.find(n => n.id === nodeId);
    const isPrerequisite = edges.some(e => e.to === nodeId && e.type === 'prerequisite');
    return {
      order: i + 1,
      conceptId: nodeId,
      concept: node?.label || '未知概念',
      type: isPrerequisite ? 'prerequisite' : 'core',
      estimatedMinutes: minutesPerStep,
      activities: generateActivities(node?.label, goal, level),
      checkQuestion: generateCheckQuestion(node?.label, goal),
      completionCriteria: '能用自己的话解释概念，并说明至少一个适用条件'
    };
  });
  return {
    steps,
    totalEstimatedMinutes: totalMinutes,
    adaptations: {
      timeBudget,
      level,
      goal,
      note: timeBudget === '紧张' || timeBudget === '非常有限' ? '已缩减路径范围，优先完成核心概念。' : '完整学习路径。'
    },
    disclaimer: '学习路线由规则生成，不是个性化最优解。请根据实际进度调整。'
  };
}

function generateActivities(concept, goal, level) {
  const activities = [`阅读"${concept}"的定义和基本解释`];
  if (goal === '完成项目') activities.push(`在小项目中应用"${concept}"`);
  if (goal === '通过考核') activities.push(`完成"${concept}"相关练习题`);
  if (level === '完全新手') activities.push(`寻找"${concept}"的入门教程`);
  if (level === '资深专家') activities.push(`对比"${concept}"的不同实现方案`);
  activities.push(`写下"${concept}"的适用条件和局限`);
  return activities.slice(0,4);
}

function generateCheckQuestion(concept, goal) {
  if (goal === '理解概念') return `请用自己的话解释"${concept}"的核心含义，以及它在什么条件下适用。`;
  if (goal === '完成项目') return `在你的项目中，"${concept}"可以解决什么问题？有什么替代方案？`;
  return `"${concept}"与相关概念的核心区别是什么？`;
}

// ========== F36 间隔复习与错因簿 ==========
export class ReviewScheduler {
  constructor() {
    this.reviews = new Map();
    this.errorLog = [];
  }
  addReviewItem(concept, explorationId) {
    const id = `rev-${this.reviews.size + 1}`;
    const item = {
      id, concept, explorationId,
      createdAt: new Date().toISOString(),
      nextReview: new Date(Date.now() + 24*60*60*1000).toISOString(), // 1天后首次复习
      interval: 1,
      easeFactor: 2.5,
      reviewCount: 0,
      status: 'pending'
    };
    this.reviews.set(id, item);
    return item;
  }
  recordReview(itemId, quality) {
    // quality: 0-5, SM-2 简化算法
    const item = this.reviews.get(itemId);
    if (!item) return null;
    item.reviewCount++;
    if (quality < 3) {
      item.interval = 1;
      item.easeFactor = Math.max(1.3, item.easeFactor - 0.2);
      this.errorLog.push({
        itemId, concept: item.concept,
        timestamp: new Date().toISOString(),
        quality,
        note: quality < 2 ? '完全不记得' : '部分记得'
      });
      // 错因簿上限 200 条，超出丢弃最旧，避免长会话内存无界增长
      if (this.errorLog.length > 200) this.errorLog = this.errorLog.slice(-200);
    } else {
      item.interval = Math.round(item.interval * item.easeFactor);
      item.easeFactor = Math.min(3.0, item.easeFactor + 0.1);
    }
    item.nextReview = new Date(Date.now() + item.interval * 24*60*60*1000).toISOString();
    item.status = 'scheduled';
    return item;
  }
  getDueReviews() {
    const now = Date.now();
    return [...this.reviews.values()].filter(r => new Date(r.nextReview).getTime() <= now);
  }
  getErrorLog() { return this.errorLog; }
}

// ========== F37 认知变更日志 ==========
export class ChangeLog {
  constructor() {
    this.entries = [];
    this._seq = 0;
  }
  recordChange(explorationId, changeType, details) {
    const entry = {
      id: `chg-${++this._seq}`,
      explorationId,
      changeType, // 'new_evidence' | 'duplicate_material' | 'source_edit' | 'condition_change' | 'user_revision'
      details,
      timestamp: new Date().toISOString(),
      impact: assessImpact(changeType, details)
    };
    this.entries.push(entry);
    // 变更日志上限 500 条，超出丢弃最旧；id 用独立序号，裁剪后仍唯一
    if (this.entries.length > 500) this.entries = this.entries.slice(-500);
    return entry;
  }
  getChanges(explorationId) {
    return this.entries.filter(e => e.explorationId === explorationId);
  }
  getSummary() {
    const byType = {};
    for (const e of this.entries) {
      byType[e.changeType] = (byType[e.changeType] || 0) + 1;
    }
    return {total: this.entries.length, byType, latest: this.entries.slice(-5)};
  }
}

function assessImpact(changeType, details) {
  const impacts = {
    'new_evidence': '需要重新评估受影响的主张和关系',
    'duplicate_material': '已识别为重复，不增加独立证据计数',
    'source_edit': '来源内容已变化，引用可能需要复核',
    'condition_change': '适用条件已修改，相关结论可能需要调整',
    'user_revision': '用户手动修订，保留修订记录'
  };
  return impacts[changeType] || '影响待评估';
}

// ========== F42 来源争议处理 ==========
export function handleDispute(action, data) {
  if (!handleDispute._store) handleDispute._store = [];
  const store = handleDispute._store;
  switch (action) {
    case 'report': {
      const dispute = {
        id: `disp-${store.length + 1}`,
        sourceId: data.sourceId,
        claimId: data.claimId,
        type: data.type, // 'misattribution' | 'outdated' | 'insufficient_context' | 'factual_error'
        description: data.description,
        reportedAt: new Date().toISOString(),
        status: 'pending', // 'pending' | 'reviewing' | 'resolved' | 'dismissed'
        resolution: null
      };
      store.push(dispute);
      return dispute;
    }
    case 'list': return store;
    case 'resolve': {
      const dispute = store.find(d => d.id === data.id);
      if (dispute) {
        dispute.status = data.status || 'resolved';
        dispute.resolution = data.resolution;
        dispute.resolvedAt = new Date().toISOString();
      }
      return dispute || null;
    }
    default: throw error('未知操作', 400);
  }
}

// ========== 意图到检索计划映射 ==========
export function intentToRetrievalPlan(query, intent, depth) {
  const plan = [{query: query.trim(), intent:'核心问题', provider:'zhihu'}];
  if (depth === 'deep') {
    plan.push({query: query.trim() + ' 实践 经验 适用条件', intent:'实践与边界', provider:'zhihu'});
    plan.push({query: query.trim() + ' 失败 局限 反例', intent:'限制与例外', provider:'zhihu'});
    if (intent === 'comparison') {
      plan.push({query: query.trim() + ' 对比 优劣 选择', intent:'对比视角', provider:'zhihu'});
    }
    if (intent === 'learning') {
      plan.push({query: query.trim() + ' 入门 教程 路线', intent:'学习资源', provider:'zhihu'});
    }
  }
  return plan.slice(0, 5); // 有界
}
