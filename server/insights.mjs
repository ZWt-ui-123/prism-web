// 全局证据体检与证据搜索：只读取本机已保存的真实研究，不联网、不生成新结论。
import {error} from './core.mjs';

const clean = (value) => String(value ?? '').trim();

// 体检缓存：buildInsights 只依赖 allFull()。allFull 的引用在 save/delete 写操作
// 时由 Store 主动失效（_fullCache=null），因此按「数组引用是否同一」判定命中，
// 比固定 TTL 更精确、没有陈旧窗口，也无需在每个写入分支重复失效缓存。
export function buildInsights(store) {
  const items = store.allFull();
  if (store._insightsCache && store._insightsSource === items) return store._insightsCache;
  let sourceCount = 0, claimCount = 0, unknown = 0, duplicates = 0, failures = 0;
  const domains = new Set();
  // 单次研究内的独立性：累计「每次研究的独立来源数 / 该次来源总数」。
  // 此前只统计全库域名总数（≥5 即满分），会把「每次研究都只搜到 1–2 个域名、
  // 但累计起来有十几个域名」评成满分，完全掩盖单次研究内的同源聚集。
  // 实测真实数据：全库 14 个域名 → 旧口径 100 分，而每次研究实际独立来源仅约 17.7%。
  // 指标必须反映真实证据强度，不能自我安慰。
  let perStudyIndependenceSum = 0, perStudyCounted = 0;
  for (const item of items) {
    sourceCount += item.sources.length;
    claimCount += item.claims.length;
    const studyDomains = new Map();
    for (const source of item.sources) {
      try {
        const host = new URL(source.url).hostname.replace(/^www\./, '');
        domains.add(host);
        studyDomains.set(host, (studyDomains.get(host) || 0) + 1);
      } catch {}
    }
    if (item.sources.length) {
      // 独立来源数 = 总数 - 每个重复域名的多余条数（与 auditSources 口径一致）
      let redundant = 0;
      for (const n of studyDomains.values()) if (n > 1) redundant += n - 1;
      perStudyIndependenceSum += (item.sources.length - redundant) / item.sources.length;
      perStudyCounted++;
    }
    for (const claim of item.claims) {
      const condition = clean(claim.condition);
      if (!condition || condition.startsWith('未知')) unknown++;
    }
    duplicates += item.retrieval?.duplicates || 0;
    failures += item.retrieval?.failures?.length || 0;
  }
  const rate = claimCount ? unknown / claimCount : 0;
  // 平均单次研究独立性（0–1），没有可统计的研究时记为 0
  const avgIndependence = perStudyCounted ? perStudyIndependenceSum / perStudyCounted : 0;

  // 健康分：五个维度加权，全部来自可验证的本机统计，不是模型评分。
  // 每项标准的方法学依据与阈值见 standards（界面公开展示，可追溯）。
  // 来源独立性取「单次研究内独立比例」与「全库域名广度」的较小值：
  // 两者都达标才算真正有多源佐证，避免任一侧虚高拉满分数。
  const breadthScore = Math.min(1, domains.size / 5);
  const domainScore = Math.round(Math.min(breadthScore, avgIndependence) * 100);
  const clarityScore = Math.round((1 - rate) * 100);
  const failureScore = failures === 0 ? 100 : Math.max(0, 100 - failures * 25);
  const volumeScore = Math.round(Math.min(1, (items.length ? sourceCount / items.length : 0) / 8) * 100);
  const scaleScore = Math.round(Math.min(1, items.length / 5) * 100);
  const score = Math.round(domainScore * 0.25 + clarityScore * 0.30 + failureScore * 0.20 + volumeScore * 0.15 + scaleScore * 0.10);
  const grade = !items.length ? '起步中' : score >= 85 ? '可靠' : score >= 70 ? '较好' : score >= 50 ? '待改进' : '起步中';
  const scoreNote = {
    '可靠': '挺扎实：来源够散、条件写得清、检索也顺。可以放心进入判断阶段。',
    '较好': '整体站得住，但还有明显的短板。把下面第一条处理掉，分数就会上去。',
    '待改进': '现在有明显缺口，先别急着下结论。处理完第一条建议再继续。',
    '起步中': '样本还少，这个分数说明不了什么。多完成几轮真实检索，它才有参考价值。'
  }[grade];

  const suggestions = [];
  if (!items.length) {
    suggestions.push({text: '还没有真实搜索记录。等你搜过几次，这里才看得出东西。', label: '先搜一次', action: 'home'});
  } else {
    if (rate > 0.4) suggestions.push({text: `有 ${unknown} 条说法没写清「在什么情况下成立」。这类结论直接拿去用容易出错，建议回原文确认一下场景。`, label: '去材料里核对', action: 'library'});
    if (failures > 0) suggestions.push({text: `检索时有 ${failures} 个分支没成功，说明有些关键词没有拿到结果。`, label: '查看当时的检索', action: 'archive'});
    if (domains.size < 3) suggestions.push({text: `只用到 ${domains.size} 个网站。同一个网站说十遍，也只能算一家之言。`, label: '换个问法再搜一轮', action: 'home'});
    if (avgIndependence < 0.5 && perStudyCounted > 0) suggestions.push({text: `平均每次研究里只有 ${Math.round(avgIndependence * 100)}% 的材料来自不同网站，其余是同源重复。同源材料反复出现，不等于这个观点被更多人独立支持。`, label: '开启外部资料再搜一轮', action: 'home'});
    if (duplicates > Math.max(5, sourceCount * 0.3)) suggestions.push({text: `去重时合并了 ${duplicates} 条重复材料，可能是关键词太窄，搜来搜去都是同一批。`, label: '打开材料总览查看', action: 'library'});
    if (scaleScore < 60 && suggestions.length < 3) suggestions.push({text: `目前只有 ${items.length} 轮研究。同一个问题隔一阵再搜一次，能看出说法有没有变化。`, label: '再搜一轮', action: 'home'});
    if (!suggestions.length) suggestions.push({text: '这次的数据挺完整：网站够散、场景写得清、搜索也没出岔子。可以补材料，或者直接开始做判断。'});
  }

  const result = {
    researchCount: items.length,
    sourceCount, claimCount,
    uniqueDomains: domains.size,
    averageIndependence: Number(avgIndependence.toFixed(3)),
    conditionUnknown: unknown,
    conditionUnknownRate: Number(rate.toFixed(3)),
    duplicatesRemoved: duplicates,
    failedBranches: failures,
    averageSourcesPerResearch: items.length ? Number((sourceCount / items.length).toFixed(1)) : 0,
    score,
    grade,
    scoreNote,
    dimensions: [
      {label: '来源独立性', value: domainScore, basis: `跨独立来源确认（independent corroboration）是事实核查与百科可靠性指引的通行要求。本产品同时看两件事：单次研究内的独立来源占比（当前平均 ${Math.round(avgIndependence * 100)}%，同域多条只算一条）与全库域名广度（当前 ${domains.size} 个，≥5 为满分），取较低者。两者都达标才算真正有多源佐证。`},
      {label: '条件明确度', value: clarityScore, basis: 'GRADE 证据分级要求说明证据的适用性（applicability）——结论在什么条件下成立；本产品统计未标注适用条件的摘录占比，0% 为满分。'},
      {label: '检索稳定性', value: failureScore, basis: 'PRISMA 系统综述报告规范要求如实记录检索失败与排除原因；本产品按失败分支数计，0 失败满分，每 1 个失败扣 25 分。'},
      {label: '材料充分度', value: volumeScore, basis: '单次研究需要足量唯一材料才能支撑对照；搜索接口单分支上限 10 条，去重后 ≥8 份视为充分。'},
      {label: '研究轮次', value: scaleScore, basis: '同一问题多轮重复研究可观察观点随时间变化；≥5 轮为满分。'}
    ],
    standards: [
      {name: '多源确认（independent corroboration）', basis: '事实核查与百科可靠性指引的通行标准：重要结论应得到多个相互独立来源的支持。', usage: '「来源独立度」以独立域名数近似衡量'},
      {name: 'GRADE 证据分级 · 适用性', basis: 'GRADE（证据质量与推荐强度）在评价证据时要求同时考虑适用性——结论只在特定条件下成立。', usage: '「条件明确度」统计未标注适用条件的摘录占比'},
      {name: 'PRISMA 报告规范', basis: '系统综述方法学规范：检索过程、失败与排除原因必须完整报告，不得掩盖。', usage: '「检索稳定性」按失败分支数计分'},
      {name: '本产品诚实性原则', basis: '失败不掩盖、未知不补齐、演示数据明确标记；统计只来自本机可验证记录。', usage: '所有分项的取数口径'}
    ],
    suggestions: suggestions.slice(0, 3),
    note: '健康分是本产品基于公开方法学惯例（多源确认、GRADE 适用性、PRISMA 报告规范）设计的启发式指标：统计口径全部来自本机可验证记录，阈值与权重为本产品设定，不构成对内容正确性的认证。'
  };
  store._insightsCache = result;
  store._insightsSource = items;
  return result;
}

/**
 * 研究成果库：一次检索只有被「整理过」才算研究成果。
 * 产物信号全部来自可验证的本机记录：学习三步自检、知识库归档、冲突分析笔记、关联项目、成果引用。
 */
/** 跨研究概念索引：概念标签的频次、共现与语言分布，是知识地图与学习路径的数据底座。 */
export function buildGlossary(store) {
  const items = store.allFull();
  // 结果缓存：数据未变时直接复用（allFull 引用随写操作失效）
  if (store._glossaryCache && store._glossarySource === items) return store._glossaryCache;
  const map = new Map();
  for (const item of items) {
    const terms = (item.concepts || []).map(clean).filter(t => t && t.length <= 20);
    const langs = new Set((item.sources || []).map(s => clean(s.language) || '未知'));
    for (const term of terms) {
      const entry = map.get(term) || {term, count: 0, studies: new Set(), langs: new Set(), co: new Map()};
      entry.count++;
      entry.studies.add(item.id);
      for (const lang of langs) entry.langs.add(lang);
      for (const other of terms) {
        if (other !== term) entry.co.set(other, (entry.co.get(other) || 0) + 1);
      }
      map.set(term, entry);
    }
  }
  const entries = [...map.values()].map(e => ({
    term: e.term,
    count: e.count,
    studies: e.studies.size,
    languages: [...e.langs],
    related: [...e.co.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([term, count]) => ({term, count}))
  })).sort((a, b) => b.count - a.count);
  const result = {
    items: entries.slice(0, 60),
    total: entries.length,
    scanned: items.length,
    note: '这些关键词来自每次研究自动记下的标签（规则抽取或模型候选）；「常一起出现」只说明它们在同一次研究里出现过，不代表有因果关系。'
  };
  store._glossaryCache = result;
  store._glossarySource = items;
  return result;
}

/** 跨研究学习队列：学习三步自评未完成的检索记录，按完成率升序。 */
// 短 TTL 缓存：进度/研究变更时 Store 会清空 _reviewQueueCache，正常只读场景避免重复查 progress 表
export function buildReviewQueue(store) {
  const cached = store._reviewQueueCache;
  if (cached && Date.now() - cached.at < 2000) return cached.value;
  const ALL_TASKS = ['task-1', 'task-2', 'task-3'];
  const rows = store.db.prepare('SELECT exploration_id,task_id,done FROM progress').all();
  // 以三步全集衡量：出现过的 exploration 才入队，missing = 三步 − 已完成步
  const doneTasks = new Map();
  const seen = new Set();
  for (const row of rows) {
    seen.add(row.exploration_id);
    if (row.done) {
      const set = doneTasks.get(row.exploration_id) || new Set();
      set.add(row.task_id);
      doneTasks.set(row.exploration_id, set);
    }
  }
  const items = [];
  for (const id of seen) {
    const doneSet = doneTasks.get(id) || new Set();
    const missing = ALL_TASKS.filter(t => !doneSet.has(t));
    if (!missing.length) continue;
    const value = store.get(id);
    if (!value || value.mode === 'demo') continue;
    items.push({
      id, query: value.query,
      done: ALL_TASKS.length - missing.length,
      total: ALL_TASKS.length,
      missing,
      claimCount: value.claims.length
    });
  }
  items.sort((a, b) => a.done / a.total - b.done / b.total);
  const result = {items, note: '队列基于学习三步自评进度；完成任一记录的三步后自动移出队列。'};
  store._reviewQueueCache = {at: Date.now(), value: result};
  return result;
}

/**
 * 研究成果库：一次检索只有被「整理过」才算研究成果。
 * 产物信号全部来自可验证的本机记录：学习三步自检、知识库归档、冲突分析笔记、关联项目、成果引用。
 */
// 2 秒时间桶缓存：成果库要连查多张表，频繁刷新时不必每次重算；
// 学习进度写入时 Store 会主动失效，项目关联最多等 2 秒
const WORKS_CACHE_MS = 2000;

export function buildWorks(store, workspace) {
  const now = Date.now();
  if (store._worksCache && now - store._worksCache.at < WORKS_CACHE_MS) return store._worksCache.value;
  const progressRows = store.db.prepare('SELECT exploration_id,task_id,done FROM progress').all();
  const progressMap = new Map();
  for (const row of progressRows) {
    const map = progressMap.get(row.exploration_id) || {};
    map[row.task_id] = Boolean(row.done);
    progressMap.set(row.exploration_id, map);
  }
  const archiveCounts = new Map();
  for (const row of store.db.prepare('SELECT exploration_id,COUNT(*) AS n FROM knowledge_archives GROUP BY exploration_id').all()) {
    archiveCounts.set(row.exploration_id, row.n);
  }
  const noteCounts = new Map();
  for (const row of store.db.prepare('SELECT left_id AS id,COUNT(*) AS n FROM compare_notes GROUP BY left_id').all()) {
    noteCounts.set(row.id, (noteCounts.get(row.id) || 0) + row.n);
  }
  for (const row of store.db.prepare('SELECT right_id AS id,COUNT(*) AS n FROM compare_notes GROUP BY right_id').all()) {
    noteCounts.set(row.id, (noteCounts.get(row.id) || 0) + row.n);
  }
  const projectCounts = new Map();
  for (const row of workspace.db.prepare('SELECT exploration_id,COUNT(*) AS n FROM project_runs GROUP BY exploration_id').all()) {
    projectCounts.set(row.exploration_id, row.n);
  }
  const artifactCounts = new Map();
  for (const artifact of workspace.listArtifacts()) {
    for (const citation of (artifact.citations || [])) {
      artifactCounts.set(citation.explorationId, (artifactCounts.get(citation.explorationId) || 0) + 1);
    }
  }

  const items = [];
  for (const item of store.allFull()) {
    const progress = progressMap.get(item.id) || {};
    const done = ['task-1', 'task-2', 'task-3'].filter(k => progress[k]).length;
    const archives = archiveCounts.get(item.id) || 0;
    const notes = noteCounts.get(item.id) || 0;
    const projects = projectCounts.get(item.id) || 0;
    const artifacts = artifactCounts.get(item.id) || 0;
    const saved = done === 3 || archives > 0 || notes > 0 || projects > 0;
    if (!saved) continue;
    items.push({
      id: item.id,
      query: item.query,
      researchedAt: item.createdAt,
      progress: {done, total: 3},
      archives, notes, projects, artifacts,
      claimCount: item.claims.length,
      sourceCount: item.sources.length,
      workTypes: [
        ...(done === 3 ? ['learning'] : []),
        ...(archives > 0 ? ['archived'] : []),
        ...(notes > 0 ? ['notes'] : []),
        ...(projects > 0 ? ['project'] : []),
        ...(artifacts > 0 ? ['artifacts'] : [])
      ]
    });
  }
  items.sort((a, b) => Date.parse(b.researchedAt) - Date.parse(a.researchedAt));
  const result = {
    items,
    total: items.length,
    scanned: store.allFull().length,
    note: '只列整理过的研究：完成学习自检、归档知识库、写冲突笔记或关联项目任一即可入选；单纯搜索的记录在探索档案。'
  };
  store._worksCache = {at: now, value: result};
  return result;
}

/**
 * 科普拆解卡：把一次研究整理成「能讲给别人听」的五段式。
 * 默认全部由已保存的真实摘录规则组装，不伪装成模型理解；模型补充解释由前端单独调用直答并标注。
 */
export function buildExplainer(store, id) {
  const value = store.get(String(id || ''));
  if (!value) throw error('研究记录不存在', 404);
  if (value.mode === 'demo') throw error('历史演示记录不能生成拆解卡', 400);
  const claims = value.claims || [];
  const sources = value.sources || [];
  const srcById = new Map(sources.map(s => [s.id, s]));
  const ref = (claim) => {
    const source = srcById.get(claim.evidence?.sourceId);
    return {claimId: claim.id, sourceId: source?.id || null, title: source?.title || '', url: source?.url || null};
  };
  const known = claims.filter(c => c.condition && !String(c.condition).startsWith('未知'));
  const unknown = claims.filter(c => !c.condition || String(c.condition).startsWith('未知'));
  const lensCount = new Map();
  for (const c of claims) {
    const lens = String(c.lens || '其他').trim() || '其他';
    lensCount.set(lens, (lensCount.get(lens) || 0) + 1);
  }
  const topLens = [...lensCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '核心主张';
  const concepts = (value.concepts || []).slice(0, 5);
  const first = claims[0];

  const sections = [
    {
      id: 'what', title: '一句话，它是什么',
      items: [{
        text: `${value.query}${concepts.length ? `——核心概念：${concepts.join('、')}` : ''}。${first ? `最常被提到的一点是：${first.text}` : '这次检索还没有可用摘录。'}`,
        ...(first ? ref(first) : {})
      }]
    },
    {
      id: 'how', title: '它是怎么运作的',
      items: (claims.filter(c => /机制|原理|工作|流程|实现|架构/.test(String(c.lens || ''))).length
        ? claims.filter(c => /机制|原理|工作|流程|实现|架构/.test(String(c.lens || '')))
        : claims.filter(c => String(c.lens || '') === topLens)
      ).slice(0, 4).map(c => ({text: c.text, ...ref(c)}))
    },
    {
      id: 'when', title: '什么时候成立，什么时候不成立',
      items: known.slice(0, 6).map(c => ({text: `${c.condition}：${c.text}`, ...ref(c)}))
    },
    {
      id: 'pitfalls', title: '容易搞错的地方',
      items: [
        ...unknown.slice(0, 3).map(c => ({text: `这条没写清适用场景：${c.text}`, ...ref(c)})),
        ...(value.relations || []).filter(r => r.type === 'conditional_difference').slice(0, 2).map(r => ({text: `两种条件不能混着用：${r.reason}`, sourceId: null}))
      ]
    },
    {
      id: 'next', title: '接着学什么',
      items: (concepts.length ? concepts : [value.query]).slice(0, 3).map(c => ({
        text: `把「${c}」单独再查一轮，补上它和其他概念的关系；也可以去「复习自测」完成这次研究的三步自检。`,
        sourceId: null
      }))
    }
  ].filter(s => s.items.length);

  return {
    explorationId: value.id,
    query: value.query,
    generatedAt: new Date().toISOString(),
    method: 'rule_based',
    sections,
    note: '拆解卡由本机已保存的摘录按规则组装，不是模型通读全文后的理解；引用编号指向原始来源。需要更通俗的解释，可在下方用直答追问（模型生成，需自行核对）。'
  };
}

/** 个性化推荐：关注主题在本机已保存研究里的命中，可一键续读。 */
export function relatedResearch(store) {
  const interests = store.db.prepare('SELECT topic FROM interests WHERE active=1').all().map(r => clean(r.topic)).filter(Boolean);
  // 缓存键 = 关注主题签名 + allFull 引用；直接改库改了主题也会因签名变化失效，不靠 TTL
  const sig = interests.join('\u0000');
  const allRef = store.allFull();
  const cached = store._relatedCache;
  if (cached && cached.sig === sig && cached.source === allRef) return cached.value;
  const items = [];
  if (interests.length) {
    for (const item of allRef) {
      const hay = `${item.query} ${(item.concepts || []).join(' ')}`.toLowerCase();
      const hits = interests.filter(t => hay.includes(t.toLowerCase()));
      if (hits.length) items.push({
        id: item.id, query: item.query, createdAt: item.createdAt,
        hits: hits.slice(0, 3), claimCount: item.claims.length
      });
    }
    items.sort((a, b) => b.hits.length - a.hits.length);
  }
  const result = {
    items: items.slice(0, 3),
    interests,
    note: '按你的关注主题在本机研究里做文本匹配，不联网、不调用模型。'
  };
  store._relatedCache = {sig, source: allRef, value: result};
  return result;
}

/** 跨研究学习顺序：概念密度 → 条件清晰度 → 是否关联过项目，规则可查。 */
// 不缓存：依赖 progress 与 project_runs 两张可被绕开 Store 直接修改的表，
// 数据量小、调用频率低，缓存反而引入一致性风险，得不偿失。
export function crossLearningPath(store) {
  const doneMap = new Map();
  for (const row of store.db.prepare('SELECT exploration_id,task_id,done FROM progress').all()) {
    if (row.done) {
      const set = doneMap.get(row.exploration_id) || new Set();
      set.add(row.task_id);
      doneMap.set(row.exploration_id, set);
    }
  }
  // 项目关联表由 WorkspaceStore 创建；正常服务与 Store 共库，测试或拆库场景可能缺表。
  // hasProject 只是排序的次要因素，缺表时降级为空集，不应让整个接口报错。
  let projectSet = new Set();
  try {
    projectSet = new Set(store.db.prepare('SELECT exploration_id FROM project_runs').all().map(r => r.exploration_id));
  } catch {}
  const items = [];
  for (const item of store.allFull()) {
    const known = item.claims.filter(c => c.condition && !String(c.condition).startsWith('未知')).length;
    const total = item.claims.length || 1;
    items.push({
      id: item.id, query: item.query, createdAt: item.createdAt,
      conceptDepth: (item.concepts || []).length,
      conditionKnown: Math.round(known / total * 100),
      selfDone: (doneMap.get(item.id) || new Set()).size,
      hasProject: projectSet.has(item.id)
    });
  }
  items.sort((a, b) =>
    (b.conceptDepth - a.conceptDepth) ||
    (b.conditionKnown - a.conditionKnown) ||
    (Number(b.hasProject) - Number(a.hasProject))
  );
  const steps = items.slice(0, 6).map(x => ({
    explorationId: x.id, query: x.query, selfDone: x.selfDone,
    reason: x.hasProject ? '已经关联过项目，适合放在实践阶段收尾。'
      : x.conceptDepth >= 3 ? '概念标注最多，适合先读，建立整体印象。'
      : x.conditionKnown >= 60 ? '条件写得比较清楚，读完基础后接着看它的边界。'
      : '还有不少条件没写清，正好用来练「什么时候成立」的判断。'
  }));
  return {steps, note: '顺序按概念密度、条件清晰度与是否关联过项目排列，规则公开；完成情况以你的自评为准，不是系统打分。'};
}

// 文本归一化：去掉标点与空白，仅用于「是否同一说法」的粗略判断
function normalizeText(value) {
  return String(value ?? '').toLowerCase().replace(/[\s，。；：、！？,.!?;:"'“”‘’（）()【】\[\]《》<>]/g, '');
}

function domainOf(source) {
  try { return new URL(source.url).hostname; } catch { return ''; }
}

/**
 * 两次研究对照：同一问题在不同时间或不同关键词下的变化。
 * 只比较已保存文本的重合度，不做语义相似判断，也不推断谁更新。
 */
export function compareStudies(store, idA, idB) {
  const a = store.get(String(idA || ''));
  const b = store.get(String(idB || ''));
  if (!a || !b) throw error('两次研究都要存在', 404);
  if (a.mode === 'demo' || b.mode === 'demo') throw error('历史演示记录不能参与对照', 400);
  if (a.id === b.id) throw error('请选择两次不同的研究', 400);

  const domainsA = new Set(a.sources.map(domainOf).filter(Boolean));
  const domainsB = new Set(b.sources.map(domainOf).filter(Boolean));
  const sharedDomains = [...domainsA].filter(d => domainsB.has(d));
  const onlyA = [...domainsA].filter(d => !domainsB.has(d));
  const onlyB = [...domainsB].filter(d => !domainsA.has(d));

  const claimsA = a.claims.map(c => ({...c, norm: normalizeText(c.text)}));
  const claimsB = b.claims.map(c => ({...c, norm: normalizeText(c.text)}));
  const refsB = claimsB.map(c => c.norm);

  const same = (na, nb) => na === nb || (Math.min(na.length, nb.length) >= 8 && (na.includes(nb) || nb.includes(na)));
  const continued = [];
  const onlyInA = [];
  for (const ca of claimsA) {
    const match = claimsB.find(cb => same(ca.norm, cb.norm));
    if (match) {
      continued.push({
        text: ca.text,
        conditionA: ca.condition || '未知',
        conditionB: match.condition || '未知',
        changed: normalizeText(ca.condition) !== normalizeText(match.condition)
      });
    } else {
      onlyInA.push(ca.text);
    }
  }
  const onlyInB = claimsB.filter(cb => !claimsA.some(ca => same(ca.norm, cb.norm))).map(cb => cb.text);

  const condA = new Set(a.claims.map(c => normalizeText(c.condition)).filter(Boolean));
  const condB = new Set(b.claims.map(c => normalizeText(c.condition)).filter(Boolean));
  const conditionShared = [...condA].filter(x => condB.has(x)).length;

  const summary = [
    `A 有 ${a.claims.length} 条说法、${a.sources.length} 份材料；B 有 ${b.claims.length} 条说法、${b.sources.length} 份材料。`,
    `两轮共用到 ${sharedDomains.length} 个网站；A 独有 ${onlyA.length} 个，B 独有 ${onlyB.length} 个。`,
    onlyInB.length
      ? `B 新增了 ${onlyInB.length} 条 A 没有的说法，最值得先看。`
      : 'B 没有出现 A 之外的新说法。',
    onlyInA.length ? `${onlyInA.length} 条说法只在 A 中出现，可能是渠道变了或这次没搜到。` : '',
    continued.some(c => c.changed) ? `有 ${continued.filter(c => c.changed).length} 条说法两次的适用条件不同，值得回原文确认。` : ''
  ].filter(Boolean).join('');

  return {
    a: {id: a.id, query: a.query, createdAt: a.createdAt, claimCount: a.claims.length, sourceCount: a.sources.length},
    b: {id: b.id, query: b.query, createdAt: b.createdAt, claimCount: b.claims.length, sourceCount: b.sources.length},
    sharedDomains, onlyA, onlyB,
    continued: continued.slice(0, 16),
    onlyInA: onlyInA.slice(0, 16),
    onlyInB: onlyInB.slice(0, 16),
    conditionShared,
    summary,
    note: '对照基于两次保存下来的文本是否重合，不是语义比对；文本不同但意思相近的说法不会自动合并，需人工判断。'
  };
}

export function searchLocal(store, rawQuery) {
  const q = clean(rawQuery);
  if (q.length < 1) throw error('先输入一个关键词');
  if (q.length > 80) throw error('关键词过长');
  // 空格分词，全部命中才算（AND）；最多 6 个词；术语别名做同义扩展
  const rawTerms = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  if (!rawTerms.length) throw error('先输入一个关键词');
  const aliasRows = store.db.prepare('SELECT term,alias FROM term_aliases').all();
  const aliasMap = new Map();
  // 双向建图：搜术语能匹配别名，搜别名也能匹配术语。跨语言检索里用户输入英文词
  // （cache）同样要能命中中文材料（缓存），只做单向会被迫记住词典的「正向」是哪个。
  const link = (key, value) => {
    const k = clean(key).toLowerCase(), v = clean(value);
    if (!k || !v) return;
    aliasMap.set(k, [...(aliasMap.get(k) || []), v]);
  };
  for (const row of aliasRows) {
    link(row.term, row.alias);
    link(row.alias, row.term);
  }
  const groups = rawTerms.map(t => ({word: t, variants: [...new Set([t, ...(aliasMap.get(t) || [])])].filter(Boolean)}));
  const expanded = groups.filter(g => g.variants.length > 1);

  const lensCounts = new Map();
  const now = Date.now();
  const recency = (iso) => {
    const ageDays = (now - Date.parse(iso)) / 86400000;
    return Math.max(0, 3 - ageDays / 30 * 3);
  };
  const all = store.allFull();
  for (const item of all) {
    for (const claim of item.claims) {
      const lens = clean(claim.lens);
      if (lens) lensCounts.set(lens, (lensCounts.get(lens) || 0) + 1);
    }
  }

  const hit = (hay) => groups.every(g => g.variants.some(v => hay.includes(v)));
  const scoreText = (text, weight) => groups.reduce((sum, g) => sum + (g.variants.some(v => text.toLowerCase().includes(v)) ? weight : 0), 0);

  const claims = [], sources = [];
  for (const item of all) {
    const fresh = recency(item.createdAt);
    for (const claim of item.claims) {
      const hay = `${claim.text} ${claim.condition || ''} ${claim.lens || ''}`.toLowerCase();
      if (!hit(hay)) continue;
      const s = scoreText(claim.text, 3) + scoreText(claim.condition || '', 2) + scoreText(claim.lens || '', 2) + fresh;
      claims.push({score: s, explorationId: item.id, query: item.query, claimId: claim.id, text: claim.text, condition: clean(claim.condition) || '未知', lens: clean(claim.lens)});
    }
    for (const source of item.sources) {
      const hay = `${source.title} ${source.author || ''} ${source.text}`.toLowerCase();
      if (!hit(hay)) continue;
      const s = scoreText(source.title, 3) + scoreText(source.author || '', 1) + scoreText(source.text, 1) + fresh;
      sources.push({score: s, explorationId: item.id, query: item.query, sourceId: source.id, title: source.title, author: source.author || '未知', url: source.url});
    }
  }
  const byScore = (a, b) => b.score - a.score;
  claims.sort(byScore);sources.sort(byScore);
  return {
    query: q,
    terms: rawTerms,
    expandedTerms: expanded.map(g => ({word: g.word, variants: g.variants})),
    scannedResearch: all.length,
    total: claims.length + sources.length,
    claims: claims.slice(0, 24).map(({score, ...rest}) => rest),
    sources: sources.slice(0, 24).map(({score, ...rest}) => rest),
    lenses: Array.from(lensCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([l]) => l),
    truncated: claims.length > 24 || sources.length > 24,
    note: '多词为 AND 匹配，按相关度与新近度排序；命中术语的别名（你维护的跨语言词典）会一起匹配。结果来自本机已保存研究，不是重新联网检索。'
  };
}
