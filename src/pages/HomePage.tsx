import React,{useState,useEffect} from 'react';
import {ArrowUpRight,Layers3,GitCompareArrows,CheckCircle2,ChevronRight,ChevronDown,ShieldCheck,Network,History,Activity,Search,ArrowRight,LoaderCircle,Quote,ExternalLink,Target,Plus,RefreshCw,Info,Play,Filter,CornerDownLeft,Sparkles,AlertTriangle,X} from 'lucide-react';
import {Composer} from '../components/Composer';
import type {Health,RetrievalBranch,ArchiveItem,InsightsOverview,LocalSearchResult,RelatedResearch} from '../types';
import {fetchInsights,searchLocal,quickCompare,api,fetchInterests,fetchGlossary,fetchRelatedResearch} from '../api';
import {date,relativeTime,truncate} from '../utils';

type ToolId='resume'|'insights'|'search'|'compare';

type Props={
  busy:boolean;
  query:string;setQuery:(v:string)=>void;
  depth:string;setDepth:(v:string)=>void;
  external:boolean;setExternal:(v:boolean)=>void;
  externalFilter:string;setExternalFilter:(v:string)=>void;
  analyze:boolean;setAnalyze:(v:boolean)=>void;
  sort:string;setSort:(v:string)=>void;
  displayLimit:number;setDisplayLimit:(v:number)=>void;
  questionMode:boolean;onSubmit:()=>void;
  navigate:(p:string)=>void;setNotice:(v:string)=>void;setError:(v:string)=>void;
  health:Health|null;
  history:ArchiveItem[];
  load:(id:string)=>void;
  openProject:(id:string,tab?:string)=>void;
  openWorkspace:(view?:string,withDrawer?:boolean)=>void;
  onPlanChange:(branches:RetrievalBranch[]|null)=>void;
};

const HISTORY_KEY='prism.search.history.v1';
function loadHistory():string[]{
  try{const raw=JSON.parse(localStorage.getItem(HISTORY_KEY)||'[]');return Array.isArray(raw)?raw.slice(0,5):[];}catch{return [];}
}
function saveHistory(q:string){
  try{
    const next=[q,...loadHistory().filter(x=>x!==q)].slice(0,5);
    localStorage.setItem(HISTORY_KEY,JSON.stringify(next));
    return next;
  }catch{return loadHistory();}
}

/** 关键词高亮：把命中词包上 <mark>，纯文本安全拆分 */
// 正则缓存：同一个关键词只编译一次（原来每个 fragment 都 new RegExp，逐键开销大）
const highlightCache=new Map<string,{split:RegExp;exact:Set<string>}>();
function highlightPattern(terms:string[]){
  const key=terms.join('\u0000');
  let hit=highlightCache.get(key);
  if(hit)return hit;
  const words=[...new Set(terms.filter(Boolean))];
  const escaped=words.map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
  hit={split:escaped.length?new RegExp(`(${escaped.join('|')})`,'gi'):null as unknown as RegExp,exact:new Set(words.map(w=>w.toLowerCase()))};
  if(highlightCache.size>100)highlightCache.clear();
  highlightCache.set(key,hit);
  return hit;
}
function Highlight({text,terms}:{text:string;terms:string[]}){
  if(!terms.length)return <>{text}</>;
  const {split,exact}=highlightPattern(terms);
  if(!split)return <>{text}</>;
  const parts=text.split(split);
  return <>{parts.map((p,i)=>exact.has(p.toLowerCase())?<mark key={i}>{p}</mark>:<React.Fragment key={i}>{p}</React.Fragment>)}</>;
}

export function HomePage({busy,query,setQuery,depth,setDepth,external,setExternal,externalFilter,setExternalFilter,analyze,setAnalyze,sort,setSort,displayLimit,setDisplayLimit,questionMode,onSubmit,navigate,setNotice,setError,health,history,load,openProject,openWorkspace,onPlanChange}:Props){
  const [active,setActive]=useState<ToolId|null>(null);
  const [insights,setInsights]=useState<InsightsOverview|null>(null);
  const [insightsBusy,setInsightsBusy]=useState(false);
  const [searchTerm,setSearchTerm]=useState('');
  const [searchResult,setSearchResult]=useState<LocalSearchResult|null>(null);
  const [searchBusy,setSearchBusy]=useState(false);
  const [lensFilter,setLensFilter]=useState('all');
  const [knownOnly,setKnownOnly]=useState(false);
  const [recentSearches,setRecentSearches]=useState(loadHistory);
  const [compareA,setCompareA]=useState('');
  const [compareB,setCompareB]=useState('');
  const [compareGoal,setCompareGoal]=useState('');
  const [compareBusy,setCompareBusy]=useState(false);
  const [resumeProgress,setResumeProgress]=useState<Record<string,boolean>|null>(null);
  const [basisOpen,setBasisOpen]=useState<number|null>(null);
  const [starters,setStarters]=useState<string[]>([]);
  const [starterBusy,setStarterBusy]=useState(false);
  const [related,setRelated]=useState<RelatedResearch|null>(null);
  useEffect(()=>{void fetchRelatedResearch().then(setRelated).catch(()=>{});},[]);

  // 不知道问什么时，用你已有的关注、关键词和搜索记录拼几个可以开口的问题
  async function startMe(){
    setStarterBusy(true);
    try{
      const [ints,glos]=await Promise.all([fetchInterests().catch(()=>[]),fetchGlossary().catch(()=>null)]);
      const topic=ints.find(i=>i.active)?.topic;
      const words=(glos?.items||[]).slice(0,3).map(g=>g.term);
      const list:string[]=[];
      if(latest)list.push(`上次查过「${truncate(latest.query,18)}」，过了一阵，说法有变化吗？`);
      if(topic)list.push(`你一直在关注「${topic}」，最近有什么新动静值得看看？`);
      if(words.length>=2)list.push(`「${words[0]}」和「${words[1]}」到底什么关系？`);
      if(!list.length)list.push('最近有什么你一直拿不准的事？先写下来，哪怕只有一句话。');
      setStarters([...new Set(list)].slice(0,3));
    }finally{setStarterBusy(false);}
  }

  const focusComposer=()=>{
    const el=document.getElementById('prism-query') as HTMLInputElement|null;
    if(el){el.scrollIntoView({behavior:'smooth',block:'center'});el.focus();}
    else setNotice('在下方输入你的问题，然后点击创建研究。');
  };

  async function toggleTool(id:ToolId){
    const next=active===id?null:id;
    setActive(next);
    if(next==='insights'&&!insights&&!insightsBusy)void loadInsights();
    if(next==='resume')void loadResumeProgress();
    if(next!==null)setTimeout(()=>{document.getElementById('tool-panel-anchor')?.scrollIntoView({behavior:'smooth',block:'nearest'});},80);
  }

  async function loadResumeProgress(){
    if(!history[0])return;
    try{
      const rows=await api<{task_id:string;done:number}[]>('/explorations/'+encodeURIComponent(history[0].id)+'/progress');
      setResumeProgress(Object.fromEntries(rows.map(r=>[r.task_id,Boolean(r.done)])));
    }catch{setResumeProgress(null);}
  }

  async function loadInsights(){
    setInsightsBusy(true);
    try{setInsights(await fetchInsights());}
    catch(e){setError('证据体检失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setInsightsBusy(false);}
  }

  async function runSearch(term?:string){
    const q=(term??searchTerm).trim();
    if(!q){setNotice('先输入一个关键词，多个词用空格分隔。');return;}
    setSearchTerm(q);setRecentSearches(saveHistory(q));
    setSearchBusy(true);
    try{setSearchResult(await searchLocal(q));}
    catch(e){setNotice('检索失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setSearchBusy(false);}
  }

  async function runCompare(){
    const a=compareA.trim(),b=compareB.trim();
    if(!a||!b){setNotice('请填写两个要比较的方案。');return;}
    if(a===b){setNotice('两个方案不能相同。');return;}
    setCompareBusy(true);
    try{
      const r=await quickCompare(a,b,compareGoal.trim()||undefined);
      setNotice('对比项目已建立。下一步：补充两侧材料，再回决策页填写取值与硬约束。');
      setCompareA('');setCompareB('');setCompareGoal('');setActive(null);
      openProject(r.project.id,'decisions');
    }catch(e){setNotice('创建失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setCompareBusy(false);}
  }

  const latest=history[0];
  const searchTerms=searchTerm.trim().split(/\s+/).filter(Boolean);
  const filteredClaims=(searchResult?.claims||[]).filter(c=>lensFilter==='all'||c.lens===lensFilter).filter(c=>!knownOnly||(c.condition&&!c.condition.startsWith('未知')));
  const filteredSources=(searchResult?.sources||[]).filter(()=>lensFilter==='all');
  const gradeColors:Record<string,string>={'可靠':'mint','较好':'blue','待改进':'warm','起步中':'neutral'};

  const tools:{id:ToolId;icon:typeof History;title:string;sub:string;detail:string}[]=[
    {id:'resume',icon:History,title:'继续上次研究',sub:'从上次停下的地方接着做',detail:latest?`${relativeTime(latest.createdAt)} · ${latest.count} 条说法`:'还没有搜索记录'},
    {id:'insights',icon:Activity,title:'资料体检',sub:'一眼看出弱在哪、缺什么',detail:insights?`健康分 ${insights.score} · ${insights.grade}`:'来源 · 条件 · 检索 · 轮次'},
    {id:'search',icon:Search,title:'跨研究检索',sub:'一句话搜遍所有已保存的研究',detail:'多词同搜 · 角度筛选 · 高亮命中'},
    {id:'compare',icon:GitCompareArrows,title:'选项对比',sub:'把两个选项摆在一起想清楚',detail:'建项目 + 拆问题 + 四维对比'}
  ];

  return <main className="home-page page">
    <div className="greeting"><span>欢迎回来</span><span><span className="tiny-dot"/> ZHIHU KNOWLEDGE EXPLORER</span></div>

    <section className="hero">
      <div className="hero-copy">
        <div className="hero-kicker"><span/>{health?.credential.configured?'知乎真实数据 · 凭证已配置':'知乎数据 · 待配置凭证'}</div>
        <h1>不止找到答案，<br/>更要看懂<span>为什么。</span></h1>
        <p>从真实材料出发，整理观点、检查依据，<br/>形成可以继续推进的研究。</p>
        <div className="hero-cta-row">
          <button className="primary" disabled={busy} onClick={focusComposer}>开始一个问题 <ArrowUpRight size={17}/></button>
          <button className="hero-ghost" onClick={()=>navigate('experience')}>先体验一个完整研究 <ChevronRight size={15}/></button>
        </div>
        <small>真实检索 · 精确引用 · 条件与分歧 · 本地保存</small>
      </div>
      <div className="hero-art">
        <span className="hero-orb" aria-hidden="true"/>
        <span className="hero-orb-sheen" aria-hidden="true"/>
        <span className="hero-sat-orbit" aria-hidden="true"/>
        <span className="hero-sat-orbit sat-orbit-a" aria-hidden="true"/>
        <div className="art-card art-back" aria-hidden="true">
          <span className="art-back-head"><Layers3 size={15}/> 另一种视角</span>
          <i/><i/>
          <span className="art-back-note">条件不同，结论往往就不同。</span>
        </div>
        <div className="art-card art-front" aria-hidden="true">
          <span className="art-top"><span className="art-symbol"><Network size={22}/></span><span className="art-dots">•••</span></span>
          <strong>连接，才看得清。</strong><i/>
          <span className="art-lines"><span/><span/></span>
          <span className="art-footer"><CheckCircle2 size={14}/> 有据可循</span>
        </div>
        <button type="button" className="floating-tag tag-b" onClick={()=>openWorkspace('claims',true)}><ShieldCheck size={17}/> 证据可追溯</button>
        <span className="art-star" aria-hidden="true">✧</span>
      </div>
    </section>

    {/* 四个重点动作：不是导航入口，而是首页内直接完成的事 */}
    <section className="home-tools" aria-label="重点功能">
      <div className="home-tools-head">
        <h2>现在就能做的事</h2>
        <button className="starter-btn" onClick={()=>void startMe()} disabled={starterBusy}>
          {starterBusy?<LoaderCircle className="spin" size={14}/>:<Sparkles size={14}/>}没想好问什么？帮你起个头
        </button>
      </div>
      {starters.length>0&&<div className="starter-list">
        {starters.map(s=><button key={s} className="starter-chip" onClick={()=>{setQuery(s);focusComposer();}}>{s}</button>)}
        <button className="text-button" onClick={()=>setStarters([])}>收起</button>
      </div>}
      <div className="tool-grid">
        {tools.map(t=><button key={t.id} className={'tool-card '+(active===t.id?'active':'')} onClick={()=>toggleTool(t.id)} aria-expanded={active===t.id}>
          <span className="tool-icon"><t.icon size={20}/></span>
          <span className="tool-text"><strong>{t.title}</strong><small>{t.sub}</small><em>{t.detail}</em></span>
          <ChevronRight size={16} className="tool-chevron"/>
        </button>)}
      </div>

      <div id="tool-panel-anchor"/>
      <div className={'tool-panel '+(active?'open':'')} data-open={active?true:undefined}>
        <div className="tool-panel-inner">
          {active==='resume'&&latest&&<div className="tool-resume">
            <div className="tool-panel-title"><History size={18}/><h3>继续上次研究</h3></div>
            <div className="resume-card">
              <div className="resume-main">
                <strong>{latest.query}</strong>
                <div className="resume-meta"><span>{date(latest.createdAt)} · {relativeTime(latest.createdAt)}</span><span>{latest.count} 条摘录</span><span className="pill mint">真实检索</span></div>
              </div>
              <button className="primary" onClick={()=>load(latest.id)}><Play size={15}/>继续研究</button>
            </div>
            {resumeProgress&&<div className="resume-progress">
              <span>学习进度 {Object.values(resumeProgress).filter(Boolean).length}/3</span>
              <div className="resume-progress-bar">{['task-1','task-2','task-3'].map(k=><i key={k} className={resumeProgress[k]?'done':''}/>)}</div>
              <small>{Object.values(resumeProgress).filter(Boolean).length===3?'三步自检已完成':'完成剩余自检，让这次研究真正留下东西。'}</small>
            </div>}
            <p className="tool-note"><Info size={13}/>恢复后可从任意视角继续：主张、分歧对照、材料依赖或学习自检。</p>
            {history.length>1&&<div className="resume-others"><span>更早的研究：</span>{history.slice(1,4).map(h=><button key={h.id} className="text-button" onClick={()=>load(h.id)}>{truncate(h.query,16)} <ArrowRight size={12}/></button>)}</div>}
          </div>}
          {active==='resume'&&!latest&&<div className="tool-resume">
            <div className="tool-panel-title"><History size={18}/><h3>继续上次研究</h3></div>
            <div className="tool-empty"><p>还没有可续接的研究。</p><button className="primary" onClick={focusComposer}><Plus size={15}/>发起第一次检索</button></div>
          </div>}

          {active==='insights'&&<div className="tool-insights">
            <div className="tool-panel-title"><Activity size={18}/><h3>资料体检</h3><button className="icon-btn" onClick={()=>void loadInsights()} aria-label="重新体检" title="重新体检"><RefreshCw size={15}/></button></div>
            {insightsBusy&&!insights&&<div className="tool-loading"><LoaderCircle className="spin" size={22}/><span>正在扫描本机已保存研究…</span></div>}
            {insights&&<>
              <div className="insight-score">
                <div className={'insight-score-ring grade-'+gradeColors[insights.grade]}><b>{insights.score}</b><span>健康分</span></div>
                <div className="insight-score-side">
                  <span className={'pill '+(gradeColors[insights.grade]||'neutral')}>{insights.grade}</span>
                  <p>{insights.scoreNote}</p>
                </div>
              </div>
              <div className="insight-bars">
                {insights.dimensions.map((d,i)=><div key={d.label} className={'insight-bar-row '+(basisOpen===i?'open':'')}>
                  <button type="button" className="insight-bar-toggle" onClick={()=>setBasisOpen(basisOpen===i?null:i)} aria-expanded={basisOpen===i} title={'查看评分依据：'+d.label}>
                    <span className="insight-bar-label">{d.label}<ChevronDown size={11} className="insight-bar-chevron"/></span>
                    <span className="insight-bar"><i style={{width:`${d.value}%`}}/></span>
                    <span className="insight-bar-value">{d.value}</span>
                  </button>
                  {basisOpen===i&&<p className="insight-basis"><ShieldCheck size={12}/>{d.basis}</p>}
                </div>)}
              </div>
              <div className="insight-mini">
                <button type="button" onClick={()=>navigate('archive')} title="按检索记录组织 · 点击查看全部研究"><CheckCircle2 size={12}/>{insights.researchCount} 次研究</button>
                <button type="button" onClick={()=>navigate('library')} title="跨研究聚合的材料快照 · 点击打开材料库"><Layers3 size={12}/>{insights.sourceCount} 材料</button>
                <button type="button" onClick={()=>navigate('home')} title="独立域名越多，交叉验证越可靠 · 点击发起新研究"><Network size={12}/>{insights.uniqueDomains} 独立域名</button>
                <button type="button" className={insights.conditionUnknown?'warn':''} onClick={()=>navigate('library')} title="未标注适用条件的摘录 · 点击去材料库核对"><AlertTriangle size={12}/>{insights.conditionUnknown} 条件未知</button>
                <button type="button" onClick={()=>navigate('archive')} title="检索失败的分支如实记录 · 点击查看探索记录"><X size={12}/>{insights.failedBranches} 失败分支</button>
                <button type="button" onClick={()=>navigate('library')} title="近重复与重复材料已折叠 · 点击查看材料库"><RefreshCw size={12}/>{insights.duplicatesRemoved} 已去重</button>
              </div>
              <div className="insight-suggestions"><h4><Target size={14}/>现在最值得做的</h4>
                {insights.suggestions.map((s,i)=><div key={i} className="insight-action-row"><p>{s.text}</p>{s.action&&s.label&&<button className="text-button" onClick={()=>navigate(s.action!)}>{s.label} <ArrowRight size={12}/></button>}</div>)}
              </div>
              <details className="insight-standards">
                <summary>评分标准与方法学依据<span className="l-pm" aria-hidden="true">+</span></summary>
                <div className="insight-standards-body">
                  {insights.standards.map(s=><div key={s.name} className="insight-standard"><strong>{s.name}</strong><p>{s.basis}</p><small>用于：{s.usage}</small></div>)}
                  <p className="muted">权重设定：条件明确度 30% · 来源独立度 25% · 检索稳定性 20% · 材料充分度 15% · 研究规模 10%。阈值为本产品设定，界面与文档同步公开。</p>
                </div>
              </details>
              <p className="tool-note"><Info size={13}/>{insights.note}</p>
            </>}
          </div>}

          {active==='search'&&<div className="tool-search">
            <div className="tool-panel-title"><Search size={18}/><h3>跨研究检索</h3></div>
            <p className="tool-desc">多个词用空格分隔，需同时命中。点开结果，直接回到那段原文和它所在的研究。</p>
            <div className="search-bar">
              <input value={searchTerm} onChange={e=>setSearchTerm(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')void runSearch();}} placeholder="例如：缓存 离线　预算 部署" aria-label="证据搜索关键词" maxLength={80}/>
              <button className="primary" onClick={()=>void runSearch()} disabled={searchBusy}>{searchBusy?<LoaderCircle className="spin" size={15}/>:<Search size={15}/>}搜索</button>
            </div>
            {recentSearches.length>0&&<div className="search-history"><span><Sparkles size={12}/>最近：</span>{recentSearches.map(h=><button key={h} className="search-history-chip" onClick={()=>void runSearch(h)}>{h}</button>)}</div>}
            {searchResult&&<div className="search-results">
              <div className="search-result-meta">
                <span>在 {searchResult.scannedResearch} 次研究中找到 <b>{searchResult.total}</b> 条</span>
                <label className="search-filter"><Filter size={12}/>
                  <select aria-label="按视角过滤" value={lensFilter} onChange={e=>setLensFilter(e.target.value)}>
                    <option value="all">全部视角</option>
                    {searchResult.lenses.map(l=><option key={l} value={l}>{l}</option>)}
                  </select>
                </label>
                <label className="search-filter check"><input type="checkbox" checked={knownOnly} onChange={e=>setKnownOnly(e.target.checked)}/>仅看条件明确</label>
              </div>
              {filteredClaims.length===0&&filteredSources.length===0&&<p className="muted">没有匹配。试试更短的关键词，或减少空格分词。</p>}
              {filteredClaims.length>0&&<div className="result-group"><h4><Quote size={13}/>主张（{filteredClaims.length}）</h4>{filteredClaims.map(c=><button key={c.explorationId+c.claimId} className="result-row" onClick={()=>load(c.explorationId)}>
                <div><p><Highlight text={c.text} terms={searchTerms}/></p><small>{truncate(c.query,24)} · 条件：<Highlight text={c.condition} terms={searchTerms}/> · 视角：{c.lens||'未标注'}</small></div>
                <ArrowRight size={14}/>
              </button>)}</div>}
              {filteredSources.length>0&&lensFilter==='all'&&<div className="result-group"><h4><Layers3 size={13}/>来源（{filteredSources.length}）</h4>{filteredSources.map(s=><button key={s.explorationId+s.sourceId} className="result-row" onClick={()=>load(s.explorationId)}><div><p><Highlight text={s.title} terms={searchTerms}/></p><small>{truncate(s.query,24)} · {s.author}</small></div>{s.url?<ExternalLink size={14}/>:<ArrowRight size={14}/>}</button>)}</div>}
              {searchResult.truncated&&<p className="muted">结果较多，仅展示相关度最高的部分；可增加关键词缩小范围。</p>}
            </div>}
          </div>}

          {active==='compare'&&<div className="tool-compare">
            <div className="tool-panel-title"><GitCompareArrows size={18}/><h3>选项对比</h3></div>
            <p className="tool-desc">建一个对比项目，自动拆成三个子问题，并生成四项对比表。之后只需两件事：补材料、填判断。</p>
            <div className="compare-form">
              <label>方案 A<input value={compareA} onChange={e=>setCompareA(e.target.value)} maxLength={60} placeholder="例如：自建检索服务"/></label>
              <span className="compare-vs">VS</span>
              <label>方案 B<input value={compareB} onChange={e=>setCompareB(e.target.value)} maxLength={60} placeholder="例如：使用第三方 API"/></label>
            </div>
            <label className="compare-goal">对比目标（可选）<input value={compareGoal} onChange={e=>setCompareGoal(e.target.value)} maxLength={120} placeholder="例如：为 5 人团队在两周内上线"/></label>
            <div className="compare-presets"><span>预置维度：</span>{['效果','成本','可维护性','风险'].map(x=><span key={x} className="pill neutral">{x}</span>)}</div>
            <div className="compare-actions"><button className="primary" onClick={()=>void runCompare()} disabled={compareBusy}>{compareBusy?<LoaderCircle className="spin" size={15}/>:<GitCompareArrows size={15}/>}建立对比项目</button><span className="muted"><CornerDownLeft size={12}/> 建立后直达决策页，不会自动消耗检索额度</span></div>
          </div>}
        </div>
      </div>
    </section>

    {/* 和你关注相关的旧研究：本机匹配，一键续读 */}
    {related&&related.items.length>0&&<section className="related-strip" aria-label="与你关注相关的旧研究">
      <span className="eyebrow">和你关注相关</span>
      {related.items.map(r=><button key={r.id} onClick={()=>load(r.id)} title={related.note}>
        {truncate(r.query,20)}
        <small>命中关注：{r.hits.join('、')}</small>
      </button>)}
    </section>}

    <Composer {...{query,setQuery,busy,onSubmit,depth,setDepth,external,setExternal,externalFilter,setExternalFilter,analyze,setAnalyze,sort,setSort,displayLimit,setDisplayLimit,questionMode,onPlanChange}}/>

    <div className="bottom-caption">用证据理解世界。<span>材料来自知乎公开内容 · 摘要不等于全文</span></div>
  </main>;
}
