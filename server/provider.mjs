import {error, validateEvidence} from './core.mjs';
import {egressFetch} from './egress.mjs';
import {queryPlan, fuseResults, extractiveClaims, cleanText, safeURL, canonicalURL, auditSources} from './retrieval.mjs';
import {analysisModel, analyzeSources} from './analysis.mjs';
const BASE = 'https://developer.zhihu.com';
const REQUEST_TIMEOUT_MS = 22000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024; // 防御性上限：异常大响应直接中止，不拖垮本机服务

async function request(path, params, secret) {
  const url = new URL(path, BASE);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  let response;
  try {
    response = await egressFetch(url, {
      headers: {
        Authorization: `Bearer ${secret}`,
        Accept: 'application/json',
        'User-Agent': 'Prism/0.6 (+local research workstation)',
        'X-Request-Timestamp': String(Math.floor(Date.now() / 1000))
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), redirect: 'error'
    });
  } catch (e) {
    // 区分超时与其他网络失败，错误信息保持诚实，不伪装为演示数据
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw error('知乎请求超过 22 秒未响应，已中止；未替换为演示数据。', 504);
    throw error('知乎网络请求失败，未替换为演示数据。', 502);
  }
  if (!response.ok) throw error(`知乎服务返回 HTTP ${response.status}，未替换为演示数据。`, 502);
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > MAX_RESPONSE_BYTES) throw error('知乎响应体异常过大，已中止读取。', 502);
  let data;
  try { data = await response.json(); } catch { throw error('知乎服务没有返回合法 JSON，未替换为演示数据。', 502); }
  if (data.Code !== 0) {
    // 公网部署时不把平台内部错误码透给浏览器，避免暴露上游实现细节；
    // 本地调试仍保留完整信息便于排查。
    const detail = String(process.env.PRISM_PUBLIC_MODE || '').toLowerCase() === 'true'
      ? '知乎请求失败，请检查权限、额度或参数。'
      : `知乎请求失败（Code=${data.Code}），请检查权限、额度或参数。`;
    throw error(detail, 502);
  }
  return data.Data;
}

// 只识别问题链接；不直接请求用户提供的 URL。所有网络请求均发送到固定官方 API。
export function questionURL(query) {
  try {
    const u = new URL(query.trim());
    if (u.protocol !== 'https:' || u.username || u.password || !['www.zhihu.com', 'zhihu.com'].includes(u.hostname) || u.port) return null;
    const match = u.pathname.match(/^\/question\/(\d+)\/?$/);
    return match ? `https://www.zhihu.com/question/${match[1]}` : null;
  } catch { return null; }
}

export async function answerBatches(question, secret, maxPages = 1) {
  const batches = [], failures = [], seen = new Set();
  let offset = 0, stopReason = '达到本次页数上限';
  for (let page = 0; page < maxPages; page++) {
    if (seen.has(offset)) { stopReason = '服务返回重复游标，已停止'; break; }
    seen.add(offset);
    const plan = {query: question, intent: `问题回答 · 第${page + 1}页`, provider: 'answers', offset};
    let data;
    try { data = await request('/api/v1/content/question_answers', {QuestionUrl: question, Offset: offset, Limit: 20}, secret); }
    catch (e) { failures.push({intent: plan.intent, error: e.message}); stopReason = '分页请求失败'; break; }
    batches.push({plan, items: Array.isArray(data?.Items) ? data.Items : []});
    if (data?.Paging?.IsEnd === true) { stopReason = '服务标记已到最后一页'; break; }
    const next = data?.Paging?.NextOffset;
    if (data?.Paging?.IsEnd !== false || !Number.isSafeInteger(next) || next < 0 || seen.has(next)) {
      stopReason = '分页字段缺失或游标重复，已停止';
      failures.push({intent: plan.intent, error: stopReason}); break;
    }
    // 空 Items 仍依服务游标继续；不使用返回条数自行计算 offset。
    offset = next;
  }
  return {batches, failures, stopReason};
}

export async function liveExploration(query, secret, options = {}) {
  if (!secret) throw error('未配置服务端 ZHIHU_ACCESS_SECRET，真实检索未执行。请在服务端 .env 配置凭证后重启。', 503);
  // 并发去重：相同参数的检索正在进行时直接复用，避免重复消耗检索额度
  const key = liveKey(query, options);
  const running = liveInFlight.get(key);
  if (running) return running;
  const task = liveExplorationUncached(query, secret, options)
    .finally(() => { liveInFlight.delete(key); });
  liveInFlight.set(key, task);
  return task;
}

async function liveExplorationUncached(query, secret, options = {}) {
  const question = questionURL(query);
  const batches = [], failures = [], emptyReasons = [];
  let plan, stopReason = null;
  if (question) {
    const maxPages = options.depth === 'deep' ? 3 : 1;
    const pages = await answerBatches(question, secret, maxPages);
    batches.push(...pages.batches); failures.push(...pages.failures); stopReason = pages.stopReason;
    plan = Array.from({length: maxPages}, (_, i) => ({query: question, intent: `问题回答 · 第${i + 1}页`, provider: 'answers'}));
  } else {
    // 用户可编辑的检索计划优先；否则按深度自动生成
    const userPlan = Array.isArray(options.plan) ? options.plan.filter(p =>
      p && typeof p.query === 'string' && p.query.trim().length >= 2 && p.query.trim().length <= 120
      && ['zhihu', 'global'].includes(p.provider)
    ).slice(0, 6).map(p => ({ query: p.query.trim(), intent: typeof p.intent === 'string' && p.intent.trim() ? p.intent.trim().slice(0, 20) : '自定义分支', provider: p.provider })) : [];
    plan = userPlan.length ? userPlan : queryPlan(query, options);
    // 站内搜索支持官方 SortBy；全网搜索支持站点/时间 Filter
    const SORT_MAP = { relevance: null, votes: 'VoteUpCount:desc', latest: 'CreateTime:desc' };
    const sortBy = SORT_MAP[options.sort] || null;
    const globalFilter = typeof options.externalFilter === 'string' && options.externalFilter.trim()
      ? options.externalFilter.trim().slice(0, 300) : null;
    // 有界并行；不自动重试计费请求。
    const settled = await Promise.allSettled(plan.map(async p => {
      // 每分支 20 条：在同样请求次数下扩大来源覆盖面
      const params = { Query: p.query, Count: 20 };
      if (p.provider === 'zhihu' && sortBy) params.SortBy = sortBy;
      if (p.provider === 'global' && globalFilter) params.Filter = globalFilter;
      return {plan: p, data: await request(
        p.provider === 'global' ? '/api/v1/content/global_search' : '/api/v1/content/zhihu_search',
        params, secret
      )};
    }));
    settled.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        const items = Array.isArray(r.value.data?.Items) ? r.value.data.Items : [];
        batches.push({plan: plan[i], items});
        // 记录平台真实返回的空结果原因，不自行编造
        const reason = r.value.data?.EmptyReason;
        if (!items.length && reason) emptyReasons.push(`${plan[i].intent}：${String(reason).slice(0, 120)}`);
      } else failures.push({intent: plan[i].intent, error: r.reason.message});
    });
  }
  if (!batches.length) throw error(failures[0]?.error || '没有成功的检索分支', 502);
  const displayLimit=Number.isInteger(options.displayLimit)?Math.min(64,Math.max(12,options.displayLimit)):32;
  const fused = fuseResults(batches, query, displayLimit), sources = fused.sources;
  // 同源审计：同一域名下的多条材料不构成独立佐证，结果直接进检索护照
  const sourceAudit = auditSources(sources);
  let semantic = null, analysisError = null;
  if (options.analyze && sources.length) {
    const model = analysisModel();
    if (!model) analysisError = '未配置 PRISM_ANALYSIS_MODEL，未执行语义调用。';
    else try { semantic = await analyzeSources(sources, query, secret, model); } catch (e) { analysisError = e.message; }
  }
  return validateEvidence({
    mode: 'live', query, topicId: null, sources,
    claims: semantic?.claims || extractiveClaims(sources), relations: semantic?.relations || [], concepts: semantic?.concepts || [],
    analysis: {requested: Boolean(options.analyze), status: semantic ? 'model_proposed' : analysisError ? 'failed' : 'not_requested', model: semantic?.model || null, error: analysisError},
    retrieval: {plan, completed: batches.length, failures, rawCount: fused.rawCount, uniqueCount: fused.uniqueCount, duplicates: fused.duplicates,
      displayed: fused.displayed, displayLimit: fused.displayLimit, ranking: '综合分 = 相关性（RRF+标题命中+正文覆盖）+ 质量（权威域名/有效长度）+ 热度（平台真实互动，log 封顶）；再经精确/近重复去重', maxRequests: plan.length, stopReason, questionMode: Boolean(question),
      sort: options.sort || 'relevance', emptyReasons,
      qualityFiltered: fused.qualityFiltered, authorityCount: fused.authorityCount, votedCount: fused.votedCount,
      // 来源独立性：此前 auditSources 只在项目概览里被间接使用，
      // 而工作台才是用户读主张的主场景。实测真实检索中约 94% 来源同属知乎站内，
      // 「看起来很多人这么说」其实常常是同源材料，必须在检索护照里直说。
      independence: sourceAudit},
    limitations: [
      '真实模式支持有界检索、RRF排名融合、质量过滤（过短/推广/无实质引战）、链接/文本/近重复去重及精确片段定位。',
      fused.qualityFiltered.total>0?`已按公开规则过滤 ${fused.qualityFiltered.total} 条疑似低质量内容（过短 ${fused.qualityFiltered.too_short}、推广 ${fused.qualityFiltered.promotional}、无实质引战 ${fused.qualityFiltered.flamebait}）；被过滤内容不参与摘要与引用。`:null,
      fused.votedCount>0?`其中 ${fused.votedCount} 条带平台真实互动数，已作为排序参考。`:'平台未返回互动数时不做任何猜测；「权威来源」仅按域名白名单（官方媒体/机构/学术）标记。',
      !sources.length
        ? `本次查询没有返回可用材料。${emptyReasons.length ? '平台说明：' + emptyReasons.join('；') : '可以调整关键词、扩大检索范围，或检查数据源额度与权限。'}`
        : null,
      fused.duplicates > 0
        ? `检索分支间剔除 ${fused.duplicates} 条重复，唯一材料 ${fused.uniqueCount} 条；重复比例较高时说明查询扩展没有带来足够新素材，结论覆盖度有限。`
        : null,
      question ? `问题回答只读取摘要，按官方游标翻页；${stopReason}。链接模式不执行额外全网搜索。` : '查询扩展为显式规则，不是全网穷举；未做Embedding或学习式重排。',
      semantic ? '语义关系与条件是模型候选，尚未经人工审核；精确引用不代表归纳或关系正确。' : '未执行成功的语义分析，不自动推断分歧、作者完整立场或事实真实性。',
      ...(analysisError ? [analysisError] : []),
      '来源语言按字符集自动识别（中/英/日/韩/俄），仅标注「看到的是什么文字」，不做翻译或质量判断。',
      sources.length
        ? `来源独立性：${sources.length} 条材料来自 ${sourceAudit.groups.length} 个不同域名，其中独立来源约 ${sourceAudit.independent} 条。${sourceAudit.note}同源材料重复出现不等于观点被更多人独立支持。`
        : null,
      '摘要不是全文，搜索样本不代表知乎全体观点。',
      ...failures.map(f => `${f.intent}分支失败：${f.error}`)
    ].filter(Boolean),
    steps: [
      {name: question ? '读取问题摘要' : '查询规划', detail: `${batches.length}/${plan.length}个分支或页面返回，零自动计费重试`},
      {name: '检索与融合', detail: `${fused.rawCount}条非空结果，去重${fused.duplicates}条${fused.authorityCount?`，权威来源 ${fused.authorityCount} 条`:''}${fused.votedCount?`，带互动数 ${fused.votedCount} 条`:''}`},
      ...(fused.qualityFiltered.total>0?[{name:'质量过滤', detail:`过滤 ${fused.qualityFiltered.total} 条疑似低质量：过短 ${fused.qualityFiltered.too_short} · 推广 ${fused.qualityFiltered.promotional} · 引战 ${fused.qualityFiltered.flamebait}`}]:[]),
      {name: '引用校验', detail: '引文必须存在于实际返回摘要'}
    ]
  });
}
export async function quota(secret) {
  if (!secret) throw error('未配置知乎凭证，无法查询额度', 503);
  return request('/api/v1/quota', {}, secret);
}

/**
 * 检索 single-flight：公网部署后多人可能同时提交同一问题（例如评委按介绍页示例
 * 依次点击），每次都会按分支数真实消耗 zhihu_search / global_search 额度。
 * 这里对「完全相同的检索参数」做并发去重：进行中的请求被复用，不额外计费。
 *
 * 只去重「同时进行中」的请求，不缓存已完成结果——检索结果具有时效性，
 * 缓存会让用户看到陈旧材料，违背「所见即真实检索」的原则。
 */
const liveInFlight = new Map();
export function resetLiveInFlight(){ liveInFlight.clear(); }
function liveKey(query, options){
  return JSON.stringify([
    String(query || '').trim(),
    options.depth || 'standard', Boolean(options.external), Boolean(options.analyze),
    options.sort || 'relevance', options.externalFilter || '', options.displayLimit || 32,
    Array.isArray(options.plan) ? options.plan.map(p => [p.query, p.provider, p.intent]) : null
  ]);
}

// 真实热榜：返回平台实际字段，不编造热度分、参与人数或分类
// 5 分钟内存缓存：热榜更新频率低，避免每次进页面都消耗 hot_list 额度
let hotCache = { data: null, at: 0 };
let hotInFlight = null; // single-flight：并发 miss 共享同一请求，避免重复消耗 hot_list 额度
export function resetHotCache(){ hotCache = { data: null, at: 0 }; hotInFlight = null; }
export async function hotList(secret, limit = 10) {
  if (!secret) throw error('未配置知乎凭证，热榜未获取。', 503);
  const size = Math.min(Math.max(Number(limit) || 10, 1), 20);
  const now = Date.now();
  if (hotCache.data && now - hotCache.at < 5 * 60 * 1000) {
    return hotCache.data.slice(0, size);
  }
  // 并发请求复用同一个进行中的抓取；失败时清空指针，允许下次重试
  if (!hotInFlight) {
    hotInFlight = (async () => {
      const data = await request('/api/v1/content/hot_list', { Limit: 20 }, secret);
      const items = Array.isArray(data?.Items) ? data.Items : [];
      const retrievedAt = new Date().toISOString();
      return items.map((it, i) => ({
        id: `hot-${i + 1}`, rank: i + 1,
        title: cleanText(it.Title), summary: cleanText(it.Summary || ''),
        url: safeURL(it.Url, true), thumbnail: safeURL(it.ThumbnailUrl, false),
        retrievedAt, source: 'zhihu_hot_list'
      }));
    })().finally(() => { hotInFlight = null; });
  }
  const mapped = await hotInFlight;
  if (mapped.length) { hotCache = { data: mapped, at: Date.now() }; }
  return mapped.slice(0, size);
}

// 热榜条目详情：读取该问题下真实回答摘要作为材料，不做预设视角补全
export async function hotTopicDetail(secret, rank) {
  if (!secret) throw error('未配置知乎凭证，热点详情未获取。', 503);
  const n = Number(rank);
  if (!Number.isInteger(n) || n < 1) throw error('热点序号不合法', 400);
  const list = await hotList(secret, Math.max(n, 10));
  const item = list[n - 1];
  if (!item) throw error('该热点条目不存在或已下榜', 404);
  const question = questionURL(item.url || '');
  if (!question) {
    return {
      ...item,
      materials: [],
      note: '该热榜条目未提供可解析的知乎问题链接，无法读取回答摘要。仅展示平台返回的标题与摘要。',
      coverage: {answered: false, summaryAvailable: Boolean(item.summary)}
    };
  }
  let batches = [], failures = [];
  try {
    const pages = await answerBatches(question, secret, 1);
    batches = pages.batches; failures = pages.failures;
  } catch (e) {
    failures.push({ intent: '热点回答摘要', error: e.message });
  }
  const fused = fuseResults(batches, item.title);
  const sources = fused.sources.slice(0, 8);
  return {
    ...item,
    question,
    materials: sources.map(s => ({ id: s.id, title: s.title, text: s.text, author: s.author, url: s.url, retrievedAt: s.retrievedAt })),
    claims: extractiveClaims(sources).slice(0, 8),
    coverage: {
      answered: batches.length > 0,
      rawCount: fused.rawCount,
      uniqueCount: fused.uniqueCount,
      displayed: sources.length,
      stopReason: '单页读取，避免消耗额外额度',
      failures
    },
    note: sources.length
      ? '以下为该问题下平台返回的回答摘要，摘要不等于全文；不构成对事件事实的确认。'
      : '本次未读取到可用回答摘要。热榜标题与摘要来自平台原样返回，未补充推测内容。'
  };
}

// 账号真实能力：一次额度查询，返回各接口剩余额度与可用状态
export async function capabilities(secret) {
  const localOnly = { ok: true, service: 'running' };
  if (!secret) {
    return {
      localService: localOnly,
      credential: { configured: false, verifiedAt: null },
      apis: [],
      checkedAt: new Date().toISOString()
    };
  }
  const started = Date.now();
  try {
    const data = await request('/api/v1/quota', {}, secret);
    const apis = (Array.isArray(data) ? data : []).map(x => ({
      id: String(x.APIID || ''),
      name: String(x.APIName || ''),
      remaining: Number(x.RemainingQuota) || 0,
      total: Number(x.TotalQuota) || 0,
      available: (Number(x.RemainingQuota) || 0) > 0
    }));
    return {
      localService: localOnly,
      credential: { configured: true, verifiedAt: new Date().toISOString(), latencyMs: Date.now() - started },
      apis,
      search: apis.find(a => a.id === 'zhihu_search') || null,
      globalSearch: apis.find(a => a.id === 'global_search') || null,
      hotList: apis.find(a => a.id === 'hot_list') || null,
      zhida: apis.find(a => a.id === 'zhida_openai') || null,
      answered: apis.find(a => a.id === 'question_discovery') || null,
      checkedAt: new Date().toISOString()
    };
  } catch (e) {
    return {
      localService: localOnly,
      credential: { configured: true, verifiedAt: null, error: e.message },
      apis: [],
      checkedAt: new Date().toISOString()
    };
  }
}

/* ═══════════════════════════════════════════════════════════
   以下为知乎开放平台其余能力接入
   与上层链路隔离：任一能力失败只影响自身，不改变检索研究结果
   ═══════════════════════════════════════════════════════════ */

const authHeaders = secret => ({
  Authorization: `Bearer ${secret}`,
  'X-Request-Timestamp': String(Math.floor(Date.now() / 1000))
});

// POST JSON，返回 {Code,Message,Data} 结构中的 Data
async function requestPost(path, payload, secret) {
  let response;
  try {
    response = await egressFetch(new URL(path, BASE), {
      method: 'POST',
      headers: { ...authHeaders(secret), 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000),
      redirect: 'error'
    });
  } catch { throw error('知乎请求超时或网络失败', 502); }
  if (!response.ok) throw error(`知乎服务返回 HTTP ${response.status}`, 502);
  let data;
  try { data = await response.json(); } catch { throw error('知乎服务没有返回合法 JSON', 502); }
  if (data.Code !== 0) throw error(`知乎请求失败（Code=${data.Code}）${data.Message ? '：' + data.Message : ''}`, 502);
  return data.Data;
}

// 知乎直答：OpenAI 兼容结构，非 Code/Data
export async function zhida(secret, { model = 'zhida-fast-1p5', messages } = {}) {
  if (!secret) throw error('未配置知乎凭证，直答不可用。', 503);
  const allowed = ['zhida-fast-1p5', 'zhida-thinking-1p5', 'zhida-agent'];
  if (!allowed.includes(model)) throw error('直答模型档位不合法', 400);
  if (!Array.isArray(messages) || !messages.length) throw error('缺少对话内容', 400);
  // 上限约束：直答按次计费（实测 100 次/天），但单次请求体过大会显著拉长耗时、
  // 增加超时失败概率，公网下还可被用来放大资源消耗。这里限制条数与总长度，
  // 只保留最近若干轮，截断而不静默丢弃全部内容。
  const MAX_TURNS = 24;
  const MAX_CHARS_PER_MSG = 8000;
  const MAX_TOTAL_CHARS = 24000;
  let clean = messages
    .filter(m => m && typeof m.content === 'string' && m.content.trim())
    .map(m => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content.trim().slice(0, MAX_CHARS_PER_MSG)
    }))
    .slice(-MAX_TURNS);
  // 总长度超限时从最早的消息开始丢弃，保住最近上下文
  let total = clean.reduce((n, m) => n + m.content.length, 0);
  while (clean.length > 1 && total > MAX_TOTAL_CHARS) {
    total -= clean[0].content.length;
    clean = clean.slice(1);
  }
  if (!clean.length) throw error('缺少有效对话内容', 400);
  if (clean.length === 1 && clean[0].content.length > MAX_TOTAL_CHARS) {
    clean[0].content = clean[0].content.slice(0, MAX_TOTAL_CHARS);
  }
  let response;
  try {
    response = await egressFetch(new URL('/v1/chat/completions', BASE), {
      method: 'POST',
      headers: { ...authHeaders(secret), 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: clean, stream: false }),
      signal: AbortSignal.timeout(90000),
      redirect: 'error'
    });
  } catch { throw error('直答请求超时或网络失败', 502); }
  if (!response.ok) {
    let detail = '';
    try { const d = await response.json(); detail = d?.error?.message || d?.error?.code || ''; } catch { /* 无 JSON 错误体 */ }
    // 公网部署时只给出可操作的提示，不透传上游错误详情
    const isPublic = String(process.env.PRISM_PUBLIC_MODE || '').toLowerCase() === 'true';
    throw error(isPublic
      ? `直答服务暂时不可用（HTTP ${response.status}），可能是额度已用尽或服务繁忙，请稍后再试。`
      : `直答服务返回 HTTP ${response.status}${detail ? '：' + detail : ''}`, 502);
  }
  const data = await response.json();
  const choice = data?.choices?.[0];
  if (!choice) throw error('直答未返回有效结果', 502);
  return {
    id: data.id || null,
    model: data.model || model,
    answer: choice.message?.content || '',
    reasoning: choice.message?.reasoning_content || null,
    finishReason: choice.finish_reason || null,
    retrievedAt: new Date().toISOString(),
    note: '直答基于检索生成，不等于原始材料，也不替代已保存的来源快照。'
  };
}

// 问题推荐：不传 query 走本人画像，传 query 走主题
export async function recommendQuestions(secret, { query, count = 8 } = {}) {
  if (!secret) throw error('未配置知乎凭证，问题推荐不可用。', 503);
  const params = { Count: Math.min(Math.max(Number(count) || 8, 1), 20) };
  const mode = query && String(query).trim() ? 'topic' : 'profile';
  if (mode === 'topic') params.Query = String(query).trim();
  const data = await request('/api/v1/user/question_recommendations', params, secret);
  const items = Array.isArray(data?.Items) ? data.Items : [];
  return items.map((it, i) => ({
    id: `rec-${i + 1}`,
    title: cleanText(it.Title),
    url: safeURL(it.Url, true),
    mode
  }));
}

// 知识库
export async function knowledgeBases(secret) {
  if (!secret) throw error('未配置知乎凭证，知识库不可用。', 503);
  const data = await request('/api/v1/knowledge/bases', { Scope: 'all' }, secret);
  return (Array.isArray(data?.Items) ? data.Items : []).map(x => ({
    id: String(x.KnowledgeBaseID || ''),
    name: String(x.Name || ''),
    relation: String(x.Relation || ''),
    isDefault: Boolean(x.IsDefault),
    visibility: String(x.Visibility || ''),
    contentCount: Number(x.ContentCount) || 0,
    updatedAt: x.UpdatedAt || null,
    description: String(x.Description || '')
  }));
}

export async function knowledgeItems(secret, baseId, cursor) {
  if (!secret) throw error('未配置知乎凭证，知识库不可用。', 503);
  if (!baseId || !/^\d+$/.test(String(baseId))) throw error('知识库 ID 不合法', 400);
  const params = { Limit: 20 };
  if (cursor) params.Cursor = String(cursor);
  const data = await request(`/api/v1/knowledge/bases/${baseId}/items`, params, secret);
  return {
    items: (Array.isArray(data?.Items) ? data.Items : []).map(x => ({
      id: String(x.RecallContentID || ''),
      type: String(x.ContentType || ''),
      title: String(x.Title || ''),
      // 官方字段为 Abstract，此前误用 Summary 会导致摘要永远为空
      summary: cleanText(x.Abstract || ''),
      originUrl: safeURL(x.OriginUrl, false),
      createdAt: x.CreatedAt || null,
      updatedAt: x.UpdatedAt || null
    })),
    total: Number(data?.Total) || 0,
    hasMore: Boolean(data?.HasMore),
    nextCursor: data?.NextCursor || null
  };
}

export async function knowledgeSearch(secret, { query, baseIds, scopes, limit = 10 } = {}) {
  if (!secret) throw error('未配置知乎凭证，知识库检索不可用。', 503);
  if (!query || !String(query).trim()) throw error('请输入检索内容', 400);
  const payload = { Query: String(query).trim(), Limit: Math.min(Math.max(Number(limit) || 10, 1), 10) };
  if (Array.isArray(baseIds) && baseIds.length) payload.KnowledgeBaseIDs = baseIds.map(String);
  const allowedScopes = ['personal', 'subscription', 'public'];
  if (Array.isArray(scopes) && scopes.length) payload.RecallScopes = scopes.filter(s => allowedScopes.includes(s));
  if (!payload.KnowledgeBaseIDs && !payload.RecallScopes) payload.RecallScopes = ['personal'];
  const data = await requestPost('/api/v1/knowledge/search', payload, secret);
  // 官方结构是 Data.Items[]（每个文档一项，Content 为该文档命中的有序片段）
  const items = Array.isArray(data?.Items) ? data.Items : [];
  return {
    query: payload.Query,
    items: items.map(it => ({
      docName: String(it.DocName || ''),
      baseId: String(it.KnowledgeBaseID || ''),
      contentId: it.RecallContentID ? String(it.RecallContentID) : null,
      originUrl: safeURL(it.OriginUrl, false),
      segments: Array.isArray(it.Content) ? it.Content.map(c => String(c)) : []
    })),
    count: items.length,
    note: '检索按文档返回，Content 是同一文档命中的有序原文片段；未做跨片段拼接或改写。'
  };
}

// 知识库 RAG：检索并拼接片段，供直答与内嵌助手作为参考材料
export async function knowledgeContext(secret, { query, baseIds, limit = 3 } = {}) {
  if (!secret) throw error('未配置知乎凭证，知识库检索不可用。', 503);
  const q = String(query || '').trim();
  if (!q) throw error('缺少检索关键词', 400);
  let result;
  try {
    result = await knowledgeSearch(secret, { query: q, baseIds: Array.isArray(baseIds) && baseIds.length ? baseIds : undefined, limit: 10 });
  } catch (e) {
    return { used: 0, context: null, note: '知识库检索失败：' + (e.message || String(e)) + '。回答仅基于站内检索与模型。' };
  }
  const docs = (result?.items || []).filter(d => (d.segments || []).length).slice(0, limit);
  const parts = docs.map(doc =>
    `【${doc.docName || '未命名文档'}】\n${(doc.segments || []).join('\n').slice(0, 900)}`
  );
  return {
    used: parts.length,
    context: parts.length ? parts.join('\n\n') : null,
    note: parts.length
      ? `已引用知识库中 ${parts.length} 篇文档的片段作为参考。`
      : '知识库中未命中相关内容，回答仅基于站内检索与模型。'
  };
}

/* ─────────── 内容工具：PDF 解析 / PPT 生成（共用 tools 额度） ─────────── */

/**
 * 净化上传文件名。
 *
 * 文件名来自浏览器上传，属于不可信输入。虽然本地不落盘（直接转发给平台），
 * 但仍应剥离路径分隔符、上跳序列与控制字符，避免被上游或日志按路径解释。
 * 同时限制长度，防止超长名称触发上游异常。
 */
export function sanitizeFilename(raw, fallback = 'upload') {
  let name = String(raw || '').trim();
  // 只保留最后一段，剥离任何目录结构（含 Windows 反斜杠）
  name = name.split(/[\\/]/).pop() || '';
  // 去掉上跳序列、控制字符与前导点
  name = name.replace(/\.{2,}/g, '.').replace(/[\u0000-\u001f\u007f]/g, '').replace(/^\.+/, '');
  // 去掉在多数文件系统中非法的字符
  name = name.replace(/[<>:"|?*]/g, '');
  name = name.trim();
  if (!name || name === '.') return fallback;
  // 限长但保留扩展名
  if (name.length > 180) {
    const dot = name.lastIndexOf('.');
    const ext = dot > 0 ? name.slice(dot, dot + 12) : '';
    name = name.slice(0, 180 - ext.length) + ext;
  }
  return name;
}

async function uploadMultipart(path, field, file, filename, mimeType, secret, extraFields) {
  const form = new FormData();
  form.append(field, new Blob([file], { type: mimeType }), sanitizeFilename(filename));
  for (const [k, v] of Object.entries(extraFields || {})) form.append(k, String(v));
  let response;
  try {
    response = await egressFetch(new URL(path, BASE), {
      method: 'POST',
      headers: authHeaders(secret), // 不手工设置 Content-Type，交给 fetch 生成 boundary
      body: form,
      signal: AbortSignal.timeout(120000),
      redirect: 'error'
    });
  } catch { throw error('文件上传超时或网络失败，结果未知，请不要自动重试。', 502); }
  if (!response.ok) throw error(`文件上传返回 HTTP ${response.status}`, 502);
  let data;
  try { data = await response.json(); } catch { throw error('文件上传未返回合法 JSON', 502); }
  if (data.Code !== 0) {
    // 公网部署时不把平台内部错误码与原始消息透给浏览器
    const isPublic = String(process.env.PRISM_PUBLIC_MODE || '').toLowerCase() === 'true';
    throw error(isPublic
      ? '文件上传失败，请检查文件格式、大小与账号额度。'
      : `文件上传失败（Code=${data.Code}）${data.Message ? '：' + data.Message : ''}`, 502);
  }
  return data.Data;
}

// 知识库文件上传（单文件，最多 100MB）
const KB_EXT = ['pdf','md','txt','ppt','pptx','xlsx','xls','docx','doc','webp','png','jpg','mobi','epub','csv','azw3'];
export async function knowledgeUpload(secret, { buffer, filename, baseId } = {}) {
  if (!secret) throw error('未配置知乎凭证，知识库上传不可用。', 503);
  if (!buffer || !buffer.length) throw error('请选择要上传的文件', 400);
  if (buffer.length > 100 * 1024 * 1024) throw error('文件超过 100MB 限制', 400);
  const name = String(filename || '').trim();
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  if (!name || !KB_EXT.includes(ext)) throw error(`仅支持 ${KB_EXT.join('、')} 格式`, 400);
  const fields = {};
  if (baseId) {
    if (!/^\d+$/.test(String(baseId))) throw error('知识库 ID 不合法', 400);
    fields.KnowledgeBaseID = String(baseId);
  }
  const data = await uploadMultipart('/api/v1/knowledge/files', 'File', buffer, name,
    'application/octet-stream', secret, fields);
  return {
    baseId: String(data?.KnowledgeBaseID || ''),
    contentId: String(data?.RecallContentID || ''),
    fileName: String(data?.FileName || name),
    fileSize: Number(data?.FileSize) || buffer.length,
    title: data?.Title || '',
    abstract: data?.Abstract || '',
    originUrl: safeURL(data?.OriginUrl, false),
    note: '上传为同步操作，已进入知识库并可参与检索。'
  };
}

// PDF 解析：上传 → 创建任务 → 轮询
export async function pdfUpload(secret, { buffer, filename } = {}) {
  if (!secret) throw error('未配置知乎凭证，PDF 解析不可用。', 503);
  if (!buffer || !buffer.length) throw error('请选择 PDF 文件', 400);
  if (buffer.length > 100 * 1024 * 1024) throw error('文件超过 100MB 限制', 400);
  const name = String(filename || 'document.pdf').trim() || 'document.pdf';
  if (!name.toLowerCase().endsWith('.pdf')) throw error('当前仅支持 PDF 文件', 400);
  const data = await uploadMultipart('/resources/v1/files', 'file', buffer, name, 'application/pdf', secret);
  if (!data?.file_id) throw error('上传未返回 file_id', 502);
  return { fileId: String(data.file_id), note: '文件已上传，需在 24 小时内创建解析任务。' };
}

export async function pdfCreateTask(secret, fileId) {
  if (!secret) throw error('未配置知乎凭证，PDF 解析不可用。', 503);
  if (!fileId || !String(fileId).trim()) throw error('缺少 file_id', 400);
  const data = await requestPost('/api/v1/pdf-parse/tasks', { file_id: String(fileId).trim() }, secret);
  if (!data?.task_id) throw error('未返回任务 ID', 502);
  return { taskId: String(data.task_id), status: String(data.task_status || 'pending') };
}

export async function pdfTaskStatus(secret, taskId) {
  if (!secret) throw error('未配置知乎凭证，PDF 解析不可用。', 503);
  if (!taskId || !String(taskId).trim()) throw error('缺少任务 ID', 400);
  const data = await request(`/api/v1/pdf-parse/tasks/${encodeURIComponent(String(taskId).trim())}`, {}, secret);
  return {
    taskId: String(data?.task_id || taskId),
    status: String(data?.task_status || 'unknown'),
    progress: Number(data?.progress) || 0,
    result: data?.result ? {
      url: safeURL(data.result.url, false),
      summary: data.result.summary || '',
      expiresAt: Number(data.result.expires_at_ms) || null
    } : null,
    error: data?.error ? { code: String(data.error.code || ''), message: String(data.error.message || '') } : null,
    note: '结果下载链接有效期较短；过期可重新查询任务获取新链接。'
  };
}

// PPT 生成：创建任务 → 轮询
export async function pptCreateTask(secret, { resourceUrl, numPages = 12 } = {}) {
  if (!secret) throw error('未配置知乎凭证，PPT 生成不可用。', 503);
  // 先去掉 utm 等跟踪参数，避免合法链接被误拒
  const url = canonicalURL(safeURL(resourceUrl, false));
  if (!url) throw error('需要知乎回答或文章链接', 400);
  const allowed = /^https:\/\/(?:www\.)?zhihu\.com\/(?:question\/\d+\/answer\/\d+|answer\/\d+)\/?$/.test(url)
    || /^https:\/\/zhuanlan\.zhihu\.com\/p\/\d+\/?$/.test(url);
  if (!allowed) throw error('仅支持知乎回答或专栏文章链接', 400);
  const pages = Number(numPages);
  if (!Number.isInteger(pages) || pages < 6 || pages > 21) throw error('页数需为 6—21', 400);
  const data = await requestPost('/api/v1/ppt-generation/tasks', { resource_url: url, num_pages: pages }, secret);
  if (!data?.task_id) throw error('未返回任务 ID', 502);
  return { taskId: String(data.task_id), status: String(data.task_status || 'pending') };
}

export async function pptTaskStatus(secret, taskId) {
  if (!secret) throw error('未配置知乎凭证，PPT 生成不可用。', 503);
  if (!taskId || !String(taskId).trim()) throw error('缺少任务 ID', 400);
  const data = await request(`/api/v1/ppt-generation/tasks/${encodeURIComponent(String(taskId).trim())}`, {}, secret);
  return {
    taskId: String(data?.task_id || taskId),
    status: String(data?.task_status || 'unknown'),
    progress: Number(data?.progress) || 0,
    result: data?.result ? {
      url: safeURL(data.result.url, false),
      expiresAt: Number(data.result.expires_at_ms) || null
    } : null,
    error: data?.error ? { code: String(data.error.code || ''), message: String(data.error.message || '') } : null,
    note: 'PPTX 下载链接有效期较短；过期可重新查询任务。'
  };
}

/* ─────────── 用户数据：不传 OAuth 时查询本人 ─────────── */

export async function userContents(secret, { type = 'all', offset = 0, limit = 20, sortField = 'ts', sortOrder = 'desc' } = {}) {
  if (!secret) throw error('未配置知乎凭证，用户内容不可用。', 503);
  const types = ['all', 'answer', 'article', 'zvideo', 'pin', 'question'];
  const data = await request('/api/v1/user/contents', {
    ContentType: types.includes(type) ? type : 'all',
    Offset: Math.max(Number(offset) || 0, 0),
    Limit: Math.min(Math.max(Number(limit) || 20, 1), 50),
    SortField: sortField === 'like_count' ? 'like_count' : 'ts',
    SortOrder: sortOrder === 'asc' ? 'asc' : 'desc'
  }, secret);
  return {
    items: (Array.isArray(data?.Items) ? data.Items : []).map(x => ({
      type: String(x.ContentType || ''),
      url: safeURL(x.Url, false),
      createdAt: x.CreatedAt || null,
      likeCount: Number(x.LikeCount) || 0,
      commentCount: Number(x.CommentCount) || 0,
      favoriteCount: Number(x.FavoriteCount) || 0,
      title: String(x.Title || ''),
      summary: cleanText(x.Summary || '')
    })),
    paging: data?.Paging || null
  };
}

export async function userFollowees(secret, { offset = 0, limit = 20 } = {}) {
  if (!secret) throw error('未配置知乎凭证，关注列表不可用。', 503);
  const data = await request('/api/v1/user/followees', {
    Offset: Math.max(Number(offset) || 0, 0),
    Limit: Math.min(Math.max(Number(limit) || 20, 1), 50)
  }, secret);
  return {
    items: (Array.isArray(data?.Items) ? data.Items : []).map(x => ({
      name: String(x.Fullname || ''),
      token: String(x.UrlToken || ''),
      url: safeURL(x.Url, false),
      avatar: safeURL(x.AvatarUrl, false),
      headline: String(x.Headline || ''),
      gender: Number(x.Gender) || 0,
      followerCount: Number(x.FollowerCount) || 0
    })),
    paging: data?.Paging || null
  };
}

export async function userCollections(secret, { limit = 20 } = {}) {
  if (!secret) throw error('未配置知乎凭证，收藏内容不可用。', 503);
  const data = await request('/api/v1/user/collections', { Limit: Math.max(Number(limit) || 20, 1) }, secret);
  return {
    items: (Array.isArray(data?.Items) ? data.Items : []).map(x => ({
      type: String(x.ContentType || ''),
      url: safeURL(x.Url, false),
      createdAt: x.CreatedAt || null,
      favTime: x.FavTime || null,
      likeCount: Number(x.LikeCount) || 0,
      commentCount: Number(x.CommentCount) || 0,
      favoriteCount: Number(x.FavoriteCount) || 0,
      title: String(x.Title || ''),
      summary: cleanText(x.Summary || ''),
      favlists: (Array.isArray(x.Favlists) ? x.Favlists : []).map(f => ({
        title: String(f.Title || ''), url: safeURL(f.Url, false)
      })),
      author: x.Author ? {
        name: String(x.Author.Name || ''),
        url: safeURL(x.Author.Url, false),
        headline: String(x.Author.Headline || '')
      } : null
    }))
  };
}

export async function userFavlists(secret, { limit = 20 } = {}) {
  if (!secret) throw error('未配置知乎凭证，收藏夹不可用。', 503);
  const data = await request('/api/v1/user/favlists', { Limit: Math.max(Number(limit) || 20, 1) }, secret);
  return (Array.isArray(data?.Items) ? data.Items : []).map(x => ({
    token: String(x.UrlToken ?? ''),
    url: safeURL(x.Url, false),
    title: String(x.Title || ''),
    description: String(x.Description || ''),
    isPublic: Boolean(x.IsPublic)
  }));
}

export async function userFavlistContents(secret, { favlistToken, offset = 0, limit = 20 } = {}) {
  if (!secret) throw error('未配置知乎凭证，收藏夹内容不可用。', 503);
  if (!favlistToken) throw error('缺少收藏夹标识', 400);
  const data = await request('/api/v1/user/favlist_contents', {
    FavlistUrlToken: String(favlistToken),
    Offset: Math.max(Number(offset) || 0, 0),
    Limit: Math.max(Number(limit) || 20, 1)
  }, secret);
  return {
    items: (Array.isArray(data?.Items) ? data.Items : []).map(x => ({
      type: String(x.ContentType || ''),
      url: safeURL(x.Url, false),
      favTime: x.FavTime || null,
      title: String(x.Title || ''),
      summary: cleanText(x.Summary || '')
    })),
    paging: data?.Paging || null
  };
}

// 创作能力：仅当前 Access Secret 所属账号
export async function creatorStats(secret, type = 'all') {
  if (!secret) throw error('未配置知乎凭证，创作数据不可用。', 503);
  if (!['all', 'answer', 'article', 'pin', 'zvideo'].includes(type)) throw error('内容类型不合法', 400);
  return request('/api/v1/user/creator_account_stats', { ContentType: type }, secret);
}

export async function creatorContent(secret, url) {
  if (!secret) throw error('未配置知乎凭证，创作数据不可用。', 503);
  const safe = safeURL(url, false);
  if (!safe) throw error('需要有效的知乎内容链接', 400);
  const data = await request('/api/v1/user/content_detail', { ContentUrl: safe }, secret);
  return {
    type: String(data?.ContentType || ''),
    token: String(data?.ContentToken || ''),
    url: safeURL(data?.Url, false),
    title: String(data?.Title || ''),
    body: String(data?.Body || '')
  };
}

export async function creatorComments(secret, url, offset = 0, limit = 20, order = 'score') {
  if (!secret) throw error('未配置知乎凭证，评论数据不可用。', 503);
  const safe = safeURL(url, false);
  if (!safe) throw error('需要有效的知乎内容链接', 400);
  const orders = ['score', 'reverse', 'ascending'];
  const data = await request('/api/v1/user/content_comments', {
    ContentUrl: safe,
    Offset: Math.max(Number(offset) || 0, 0),
    Limit: Math.min(Math.max(Number(limit) || 20, 1), 50),
    Order: orders.includes(order) ? order : 'score'
  }, secret);
  return {
    items: (Array.isArray(data?.Items) ? data.Items : []).map(c => ({
      id: String(c.ID || ''),
      content: cleanText(c.Content || ''),
      createdAt: c.CreatedAt || null,
      likeCount: Number(c.LikeCount) || 0,
      children: Array.isArray(c.Children) ? c.Children.length : 0
    })),
    paging: data?.Paging || null
  };
}

/* ─────────── OAuth（黑客松赛事应用） ─────────── */
const OAUTH_BASE = 'https://openapi.zhihu.com';

export function oauthConfig() {
  const appId = process.env.ZHIHU_OAUTH_APP_ID || '';
  const appKey = process.env.ZHIHU_OAUTH_APP_KEY || '';
  const redirect = process.env.ZHIHU_OAUTH_REDIRECT_URI || '';
  return {
    configured: Boolean(appId && appKey && redirect),
    appId: appId || null,          // App ID 可公开
    redirect: redirect || null,
    hasKey: Boolean(appKey)
  };
}

export function oauthAuthorizeURL(state) {
  const cfg = oauthConfig();
  if (!cfg.configured) throw error('未配置赛事 OAuth 凭证（ZHIHU_OAUTH_APP_ID / ZHIHU_OAUTH_APP_KEY / ZHIHU_OAUTH_REDIRECT_URI），登录不可用。', 503);
  const u = new URL('/authorize', OAUTH_BASE);
  u.searchParams.set('redirect_uri', cfg.redirect);
  u.searchParams.set('app_id', cfg.appId);
  u.searchParams.set('response_type', 'code');
  // 平台当前可能不回传 state；仍按标准下发，回调端做「回传则必须匹配」的校验。
  if (state) u.searchParams.set('state', state);
  return u.href;
}

export async function oauthExchange(code) {
  const cfg = oauthConfig();
  if (!cfg.configured) throw error('未配置赛事 OAuth 凭证，无法换取令牌。', 503);
  if (!code) throw error('缺少授权码', 400);
  const body = new URLSearchParams({
    app_id: cfg.appId,
    app_key: process.env.ZHIHU_OAUTH_APP_KEY,
    grant_type: 'authorization_code',
    redirect_uri: cfg.redirect,
    code: String(code)
  });
  let response;
  try {
    response = await egressFetch(new URL('/access_token', OAUTH_BASE), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(20000),
      redirect: 'error'
    });
  } catch { throw error('OAuth 令牌交换超时或网络失败', 502); }
  if (!response.ok) throw error(`OAuth 令牌交换返回 HTTP ${response.status}`, 502);
  const data = await response.json();
  if (!data?.access_token) throw error('OAuth 未返回访问令牌', 502);
  return {
    accessToken: data.access_token,
    tokenType: data.token_type || 'Bearer',
    expiresIn: Number(data.expires_in) || 0
  };
}

export async function oauthUser(accessToken) {
  if (!accessToken) throw error('缺少 OAuth 访问令牌', 401);
  let response;
  try {
    response = await egressFetch(new URL('/user', OAUTH_BASE), {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(20000),
      redirect: 'error'
    });
  } catch { throw error('获取授权用户信息超时或网络失败', 502); }
  if (!response.ok) throw error(`授权用户信息返回 HTTP ${response.status}`, 502);
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch { throw error('授权用户信息不是合法 JSON', 502); }
  const user = data?.data && typeof data.data === 'object' ? data.data : data;
  if (!user || (!user.uid && !user.hash_id)) throw error('授权用户信息缺少有效标识', 502);
  return {
    uid: user.uid != null ? String(user.uid) : null,
    hashId: user.hash_id || null,
    fullname: user.fullname || '',
    gender: user.gender || 'unknown',
    headline: user.headline || '',
    description: user.description || '',
    avatar: safeURL(user.avatar_path, false),
    url: safeURL(user.url, false),
    email: user.email || '',
    phone: user.phone_no || user.phone || ''
  };
}
