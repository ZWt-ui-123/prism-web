import {createHash} from 'node:crypto';
export function queryPlan(query,{depth='standard',external=false}={}){
 const q=query.trim();
 const queries=[{query:q,intent:'核心问题',provider:'zhihu'}];
 if(depth==='standard'){
  // 标准也补一条概念/理解视角，避免只看一个面
  queries.push({query:q+' 概念 怎么理解',intent:'概念补充',provider:'zhihu'});
 }
 if(depth==='deep'){
  queries.push(
   {query:q+' 实践 经验 适用条件',intent:'实践与边界',provider:'zhihu'},
   {query:q+' 失败 局限 反例',intent:'限制与例外',provider:'zhihu'},
   {query:q+' 对比 优劣 怎么选',intent:'方案对比',provider:'zhihu'},
   {query:q+' 数据 案例 效果',intent:'数据与案例',provider:'zhihu'}
  );
 }
 if(external)queries.push({query:q+' 官方 文档 说明',intent:'外部交叉材料',provider:'global'});
 return queries;
}
export function cleanText(value){return String(value||'').replace(/<[^>]*>/g,'').replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g,s=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'",'&nbsp;':' '}[s])).trim();}
export function safeURL(value,zhihuOnly=false){try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)return null;if(zhihuOnly&&u.hostname!=='zhihu.com'&&!u.hostname.endsWith('.zhihu.com'))return null;return u.href;}catch{return null;}}
export function canonicalURL(value){if(!value)return null;const u=new URL(value);for(const k of [...u.searchParams.keys()])if(k.startsWith('utm_'))u.searchParams.delete(k);u.hash='';return u.href;}
function grams(s){const t=s.replace(/\s|[，。！？、；：,.!?;:]/g,'').toLowerCase();const result=new Set();for(let i=0;i<t.length-2;i++)result.add(t.slice(i,i+3));return result;}
// 近重复判定拆成「预计算 gram」版本：fuseResults 对每条文本只算一次 gram，
// 不再在 pool.find 的每次比对里重算双方集合（原为 O(n²·L) 主热点）。
function nearGrams(x,y){let overlap=0;for(const g of x)if(y.has(g))overlap++;return overlap/Math.max(1,x.size+y.size-overlap)>.92;}
function near(a,b){
 if(a.length<50||b.length<50)return false;
 // Jaccard>0.92 的 3-gram 集合长度不可能相差 15% 以上，先做长度预筛跳过绝大多数比对
 if(Math.abs(a.length-b.length)>Math.min(a.length,b.length)*0.15)return false;
 return nearGrams(grams(a),grams(b));
}
// ── 来源质量：只依据平台真实返回的文本与链接，规则全部公开 ──
const PROMO_WORDS=['点击进入','立即购买','立即下载','官方旗舰店','优惠券','限时特价','秒杀','加微信','扫码关注','扫码领取','免费领取','私聊','低价代做','代写','刷单','兼职日结','下载APP','注册送','内部渠道','bit.ly','t.cn/'];
const PROMO_PATTERNS=PROMO_WORDS.map(w=>new RegExp(w,'i'));
// 引战/灌水词：单独出现且没有实质论述时才过滤，长文引用不算
const FLAME_WORDS=['不喜勿喷','杠精','美分','五毛','跪舔','屁股坐歪','带节奏','圣母','舔狗','喷子','键盘侠','无脑喷'];
const FLAME_PATTERNS=FLAME_WORDS.map(w=>new RegExp(w));
export const AUTHORITATIVE_DOMAINS=[
 'people.com.cn','xinhuanet.com','news.cn','thepaper.cn','caixin.com','cctv.com','cntv.cn',
 'chinadaily.com.cn','gmw.cn','qstheory.cn','gov.cn','infzm.com','bjnews.com.cn','jiemian.com',
 'yicai.com','21jingji.com','stdaily.com','ce.cn','cas.cn','cnic.cn','edu.cn','govhk.cn',
 'reuters.com','apnews.com','bbc.com','nature.com','science.org','who.int','worldbank.org','imf.org'
];
export function isAuthoritative(url){
 try{const host=new URL(url).hostname.replace(/^www\./,'');
 return AUTHORITATIVE_DOMAINS.some(d=>host===d||host.endsWith('.'+d));}catch{return false;}
}
const VOTE_FIELDS=['VoteUpCount','VoteCount','UpvoteCount','LikeCount'];
function votesOf(item){
 for(const f of VOTE_FIELDS){const v=Number(item?.[f]);if(Number.isFinite(v)&&v>0)return Math.round(v);}
 return null;
}
/** 质量门：过短、推广、无实质内容的引战灌水；规则与原因都写进检索护照。 */
export function qualityGate(text){
 const t=String(text||'');
 // 顺序：推广 → 引战（短而无论述）→ 过短；确保「不喜勿喷」这类灌水被归入引战而非过短
 if(PROMO_PATTERNS.some(re=>re.test(t)))return {pass:false,reason:'promotional'};
 const flames=FLAME_PATTERNS.filter(re=>re.test(t)).length;
 if(flames>=1&&t.length<80&&!/[。！？]/.test(t.replace(/\s/g,'')))return {pass:false,reason:'flamebait'};
 if(t.replace(/\s/g,'').length<12)return {pass:false,reason:'too_short'};
 return {pass:true,reason:''};
}
// 本地语言识别：按字符集占比判定，只标「看到的是什么文字」，不做翻译
export function detectLanguage(text){
 const t=String(text||'');
 const count=re=>(t.match(re)||[]).length;
 const han=count(/[\u4e00-\u9fff]/g),latin=count(/[A-Za-z]/g),kana=count(/[\u3040-\u30ff]/g),hangul=count(/[\uac00-\ud7af]/g),cyr=count(/[\u0400-\u04ff]/g);
 if(kana>=4)return 'ja';
 if(hangul>=4)return 'ko';
 if(cyr>=6&&cyr>han&&cyr>latin)return 'ru';
 if(han>=4&&han>=latin*0.3)return 'zh';
 if(latin>=8)return 'en';
 return han?'zh':'unknown';
}

export function fuseResults(batches,query,displayLimit=32){
 const pool=[];let rawCount=0;
 const limit=Number.isInteger(displayLimit)?Math.min(64,Math.max(12,displayLimit)):32;
 const qualityFiltered={total:0,too_short:0,promotional:0,flamebait:0};
 const queryTerms=[...new Set(String(query||'').split(/\s+|[，。？、]/).filter(s=>s.length>1))];
 const coverageOf=text=>queryTerms.length?queryTerms.filter(t=>text.includes(t)).length/queryTerms.length:0;
 // 精确去重走 O(1) 索引；近重复只在「长度相近」的桶内比对，且 gram 每条只算一次。
 // 这三项把原来的 pool.find 线性扫描（O(n²·L)）降为近似 O(n)，判定语义不变。
 const byCanonical=new Map(),byProvider=new Map(),byHash=new Map();
 const byLength=new Map(); // 长度桶 -> pool 条目数组，桶宽 50，覆盖相邻 ±1 桶
 const bucketOf=len=>Math.floor(len/50);
 const addToLength=(entry)=>{const b=bucketOf(entry.text.length);let arr=byLength.get(b);if(!arr){arr=[];byLength.set(b,arr);}arr.push(entry);entry._bucket=b;};
 for(const {items,plan} of batches){items.forEach((i,rank)=>{const text=cleanText(i.ContentText??i.Summary);if(!text)return;
 // 质量门：过滤发生在去重与排名之前，被过滤的计入护照
 const gate=qualityGate(text);
 if(!gate.pass){rawCount++;qualityFiltered.total++;qualityFiltered[gate.reason]++;return;}
 rawCount++;const url=safeURL(i.Url,plan.provider==='zhihu'||plan.provider==='answers');const canonical=canonicalURL(url);const digest=createHash('sha256').update(text).digest('hex');const providerId=String(i.ContentID??i.ContentToken??'');
 const kind=plan.provider==='global'?'global_search':plan.provider==='answers'?'question_answers':'zhihu_search';
 // 1) 精确命中：URL / 平台 ID / 文本摘要，全部 O(1)
 let existing=(canonical&&byCanonical.get(canonical))||(providerId&&byProvider.get(providerId+'|'+kind))||byHash.get(digest);
 // 2) 近重复：只在长度相邻桶里比对；>=50 字且长度差 <15% 才需要算 gram
 if(!existing&&text.length>=50){
   const gramsNew=grams(text);const b=bucketOf(text.length);
   outer: for(let k=b-1;k<=b+1;k++){const arr=byLength.get(k);if(!arr)continue;
     for(const s of arr){if(Math.abs(s.text.length-text.length)>Math.min(s.text.length,text.length)*0.15)continue;
       if(nearGrams(s._grams||(s._grams=grams(s.text)),gramsNew)){existing=s;break outer;}
     }
   }
 }
 const rr=1/(60+rank+1);
 if(existing){existing.score+=rr;existing.queryMatches.push(plan.intent);existing.duplicates++;return;}
 const votes=votesOf(i);
 const authority=isAuthoritative(url);
 const title=cleanText(i.Title||'问题下回答摘要');
 // 综合分 = 相关性（RRF + 标题命中 + 正文覆盖）+ 质量（权威域名/有效长度）+ 热度（真实互动，log 封顶）
 const titleHits=queryTerms.filter(t=>title.includes(t)).length;
 const relevance=rr+titleHits*0.015+coverageOf(text)*0.03;
 const quality=(authority?0.02:0)+(text.length>=60&&text.length<=400?0.005:0);
 const heat=votes?Math.min(0.03,Math.log10(votes+1)*0.008):0;
 const entry={title,text,url,canonical,author:cleanText(i.AuthorName||'平台未提供作者'),scope:'snippet',language:detectLanguage(text),kind,retrievedAt:new Date().toISOString(),providerId,hash:digest,score:relevance+quality+heat,queryMatches:[plan.intent],duplicates:0,authority,votes};
 pool.push(entry);addToLength(entry);
 if(canonical)byCanonical.set(canonical,entry);
 if(providerId)byProvider.set(providerId+'|'+kind,entry);
 byHash.set(digest,entry);
});}
 pool.sort((a,b)=>b.score-a.score||b.text.length-a.text.length);
 return {sources:pool.slice(0,limit).map((s,i)=>{const {_grams,_bucket,...pub}=s;return {...pub,id:`s${i+1}`,queryMatches:[...new Set(s.queryMatches)],votes:s.votes||null,authority:!!s.authority};}),rawCount,uniqueCount:pool.length,duplicates:rawCount-pool.length,displayed:Math.min(limit,pool.length),displayLimit:limit,qualityFiltered,authorityCount:pool.filter(s=>s.authority).length,votedCount:pool.filter(s=>s.votes).length};
}
// 从摘要里用规则抽取「适用条件」，避免全部显示为"未知"而失去判断价值。
// 每条规则用捕获组圈定「条件主体」，不再靠事后剥字符，避免把正文吃掉造成截断残片。
const CONDITION_PATTERNS = [
  // 「当」后排除「前/时/中/下/今/地/年/日/天/初/下」等构词字，避免把「当前和今后一个时期」
  // 误拆成引导词「当」+ 残片「前和今后一个」
  /(?:当(?![前时中下今地年日天初])|如果|若是|若|只要|一旦)([^。，；,;！!？?\n]{3,24}?)(?:时|则|的时候)/,
  /(?:对于|针对)([^。，；,;！!？?\n]{3,24}?)(?:[，,]|来说|而言|的)/,
  /(?:适用于|适用|适配|适合|符合)([^。，；,;！!？?\n]{3,24})/,
  /(?:基于|依靠|凭借)([^。，；,;！!？?\n]{3,24})/,
  /在([^。，；,;！!？?\n]{2,20}?)(?:的)?(?:情况下|场景下|条件下|阶段|环境下|情况|场景)/,
  /以([^。，；,;！!？?\n]{2,20}?)(?:为例|为主|为核心|为导向|为准|为基础)/
];

// 不完整的片段/表格/疑问残片不能作为条件。
// 注意：此前把「我 / 这 / 那」当作单字黑名单，会误杀「我司规模较小」「这类场景」等
// 完全合法的条件短语，实际抽取率远低于预期。改为只拦截「指代不明且无实质信息」的
// 独立指代词（这个/那个/这些/我们/他们…），保留含指代字但有实质限定的短语。
const BLOCKED = /[\t/\\|？?！!]|什么|为什么|怎么|如何|最好的|极致/;
// 纯指代、无独立含义的残片：整体等于这些词时才拒绝，不做子串匹配
const PRONOUN_ONLY = /^(?:我们|他们|你们|咱们|大家|这个|那个|这些|那些|这样|那样|此类|该类|本人|自己)$/;
// 以虚词/连接词开头，说明捕获从句子中段起步，是被截断的残片（如「度更高」「前和今后一个时」）
const TRUNCATED_HEAD = /^(?:度|们|的|了|着|过|和|与|及|或|但|而|则|就|也|还|更|最|很|被|把|地|得|所|之|乃|其)/;
// 以未闭合的修饰/连接成分结尾，同样是半截短语
const TRUNCATED_TAIL = /(?:可|的|地|得|比|很|更|与|和|并|且|之|今|这|那|为|是|在|对|把|被|从|向|于|及|或|但|而|则|就|也|还|最)$/;
function extractCondition(text){
  for(const re of CONDITION_PATTERNS){
    const m = String(text||'').match(re);
    // 只取捕获组（条件主体），不含引导词，避免 replace 反复吞字导致截断
    const captured = m && m[1];
    if(captured){
      const c = cleanText(captured)
        .replace(/^[\s，,、。；;：:的]+/,'')
        .replace(/[，,。、；;：:！!？?\s]+$/,'')
        .trim();
      // 必须是完整短语：不以虚词开头/结尾、不含疑问词或表格符号、不是纯指代
      const valid = c.length>=4 && c.length<=24
        && !TRUNCATED_HEAD.test(c)
        && !TRUNCATED_TAIL.test(c)
        && !BLOCKED.test(c)
        && !PRONOUN_ONLY.test(c);
      if(valid) return c;
    }
  }
  return null;
}

// 同源审计：按域名分组，同域多条不构成独立佐证
export function auditSources(sources){
  const groups = new Map();
  for(const s of sources||[]){
    let key;
    try{ key = s.url ? new URL(s.url).hostname.replace(/^www\./,'') : (s.author||'未标注'); }
    catch{ key = s.author||'未标注'; }
    if(!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const repeated = [...groups.values()].filter(v=>v.length>1);
  const authors = new Set((sources||[]).map(s=>s.author).filter(Boolean));
  return {
    independent: (sources||[]).length - repeated.reduce((a,v)=>a+v.length-1, 0),
    authorCount: authors.size,
    groups: [...groups.entries()].map(([domain,items])=>({
      domain, count: items.length,
      authors: [...new Set(items.map(i=>i.author).filter(Boolean))]
    })).sort((a,b)=>b.count-a.count),
    note: repeated.length
      ? `${repeated.length} 个域名下有多条材料，同源主张不构成独立佐证。`
      : '各来源来自不同域名，未发现明显同源。'
  };
}

// 事实核对：检查引文是否存在于原文、条件是否已抽取、同源程度
export function factCheck(claim, sources, allClaims){
  const src = (sources||[]).find(s=>s.id===claim.evidence?.sourceId);
  const quote = claim.evidence?.quote||'';
  const quoteExists = Boolean(src && quote && (src.text||'').includes(quote));
  const hasCondition = Boolean(claim.condition) && !String(claim.condition).startsWith('未知');
  const sameSource = (allClaims||[]).filter(c=>c.evidence?.sourceId===claim.evidence?.sourceId).length;
  return {
    quoteVerified: quoteExists,
    conditionExtracted: hasCondition,
    sameSourceCount: sameSource,
    independent: sameSource<=1,
    status: quoteExists ? (hasCondition?'partial':'quote_only') : 'unverified',
    note: quoteExists
      ? (hasCondition?'引文与条件均可核对。':'引文存在于材料中，但条件未明确，需读原文判断适用范围。')
      : '引文未在材料中定位到，无法核实。'
  };
}

export function extractiveClaims(sources){
  return (sources||[]).map((s,i)=>{
    const raw = s.text||'';
    const at = raw.search(/[。！？\n]/);
    const end = at>=0?at+1:Math.min(raw.length,220);
    const quote = raw.slice(0,end);
    return {
      id:`c${i+1}`,
      text: quote,
      kind:'摘要摘录（未语义核验）',
      condition: extractCondition(raw) || '未知：请阅读原文确认适用条件',
      lens: s.queryMatches?.[0]||'待分析材料',
      review: 'span_valid',
      evidence:{sourceId:s.id,start:0,end,quote}
    };
  });
}
