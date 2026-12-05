import React,{useState,useEffect,useMemo} from 'react';
import {ArrowRight,Network,Layers3,GitCompareArrows,Waypoints,Search,ChevronRight,ChevronDown,Check,Target,SlidersHorizontal,Clock,Info,Download,PanelRightClose,Quote,AlertTriangle,Lightbulb,BookOpen,ShieldCheck,LoaderCircle,Database,X,Play,ListChecks} from 'lucide-react';
import {InlineAsk} from '../components/InlineAsk';
import type {KnowledgeDraft,KnowledgeArchive} from '../types';
import {generateKnowledgeDoc,fetchKnowledgeArchives,recordKnowledgeArchive,uploadKnowledgeFile,createProjectFromExploration,apiUrl} from '../api';
import {PageHeading} from '../components/PageHeading';
import {EvidencePanel} from '../components/EvidencePanel';
import {relationNames,date} from '../utils';
import {fetchWeakClaims,fetchConsensus,fetchSensitivity,fetchValueTradeoff,fetchLearningDag,fetchLearningPath,fetchExplainer} from '../api';
import type {Exploration,Claim,WeakClaim,ConsensusResult,SensitivityResult,ValueTradeoffResult,LearningDag,LearningPath,ValueDimension,ExplainerCard,ExplainerItem} from '../types';

type Props={
  result:Exploration|null;selected:Claim|null;setSelected:(c:Claim|null)=>void;
  drawer:boolean;setDrawer:(v:boolean)=>void;
  filter:string;setFilter:(v:string)=>void;
  condition:string;setCondition:(v:string)=>void;
  view:string;setView:(v:string)=>void;
  navigate:(p:string)=>void;
  setQuery:(v:string)=>void;
  setNotice:(v:string)=>void;setSensitivity:(v:boolean)=>void;
  sensitivity:boolean;excluded:string;setExcluded:(v:string)=>void;
  openProject:(id:string)=>void;openReplay:(id:string)=>void;
};

export function WorkspacePage({result,selected,setSelected,drawer,setDrawer,filter,setFilter,condition,setCondition,view,setView,navigate,setQuery,setNotice,sensitivity,setSensitivity,excluded,setExcluded,openProject,openReplay}:Props){
  const [weakClaims,setWeakClaims]=useState<WeakClaim[]>([]);
  const [consensus,setConsensus]=useState<ConsensusResult|null>(null);
  const [sensitivityData,setSensitivityData]=useState<SensitivityResult|null>(null);
  // 用户自愿归档：先预览整理文档，确认后才上传知识库
  const [kbDraft,setKbDraft]=useState<KnowledgeDraft|null>(null);
  const [kbOpen,setKbOpen]=useState(false);
  const [kbName,setKbName]=useState('');
  const [kbText,setKbText]=useState('');
  const [kbBusy,setKbBusy]=useState(false);
  const [archives,setArchives]=useState<KnowledgeArchive[]>([]);
  const [valueTradeoff,setValueTradeoff]=useState<ValueTradeoffResult|null>(null);
  const [learningDag,setLearningDag]=useState<LearningDag|null>(null);
  const [learningPathData,setLearningPathData]=useState<LearningPath|null>(null);
  const [analysisLoading,setAnalysisLoading]=useState(false);
  const [valueWeights,setValueWeights]=useState<Record<string,number>>({});
  const [showWeakClaims,setShowWeakClaims]=useState(false);
  const [showConsensus,setShowConsensus]=useState(false);
  const [showDag,setShowDag]=useState(false);
  const [showPath,setShowPath]=useState(false);
  const [projectBusy,setProjectBusy]=useState(false);
  // 科普拆解卡：进入页签时按需加载，同一条研究只取一次
  const [explainer,setExplainer]=useState<ExplainerCard|null>(null);
  const [explainBusy,setExplainBusy]=useState(false);
  useEffect(()=>{
    if(view!=='explain'||!result)return;
    if(explainer&&explainer.explorationId===result.id)return;
    setExplainBusy(true);
    fetchExplainer(result.id).then(setExplainer)
      .catch(e=>setNotice('拆解卡生成失败：'+(e instanceof Error?e.message:String(e))))
      .finally(()=>setExplainBusy(false));
  },[view,result?.id]);

  // 一句话说清这次研究：规则拼接，不套模板腔
  const plainSummary=useMemo(()=>{
    if(!result)return '';
    const claims=result.claims;
    if(!claims.length)return '';
    const lensCount=new Map<string,number>();
    for(const c of claims){
      const lens=c.lens?.trim()||'其他角度';
      lensCount.set(lens,(lensCount.get(lens)||0)+1);
    }
    const topLens=[...lensCount.entries()].sort((a,b)=>b[1]-a[1])[0];
    const unknown=claims.filter(c=>{const cond=c.condition?.trim()||'';return !cond||cond.startsWith('未知');}).length;
    const knownConditions=new Set(claims.map(c=>c.condition?.trim()).filter(c=>c&&!c.startsWith('未知'))).size;
    const failures=result.retrieval?.failures?.length||0;
    const parts=[
      `这次从 ${result.sources.length} 个来源找到 ${claims.length} 条说法。`,
      topLens?`讲得最多的是「${topLens[0]}」（${topLens[1]} 条）。`:'',
      unknown?`其中 ${unknown} 条没写清在什么情况下成立，用之前最好回原文确认。`:(knownConditions?`大部分都标了适用场景，一共 ${knownConditions} 种。`:''),
      failures?`另外检索有 ${failures} 个分支没成功，结论可能会偏。`:''
    ];
    return parts.filter(Boolean).join('');
  },[result]);

  // 证据光谱：按视角聚合主张数 / 条件明确率 / 独立来源数（口径在界面公开）
  const spectrum=useMemo(()=>{
    if(!result)return [];
    const map=new Map<string,{count:number;known:number;sources:Set<string>}>();
    for(const claim of result.claims){
      const lens=claim.lens?.trim()||'未标注视角';
      const entry=map.get(lens)||{count:0,known:0,sources:new Set<string>()};
      entry.count++;
      const cond=claim.condition?.trim()||'';
      if(cond&&!cond.startsWith('未知'))entry.known++;
      entry.sources.add(claim.evidence.sourceId);
      map.set(lens,entry);
    }
    return [...map.entries()].map(([lens,e])=>({
      lens,
      count:e.count,
      clarity:Math.round(e.known/e.count*100),
      sources:e.sources.size
    })).sort((a,b)=>b.count-a.count);
  },[result]);

  async function toProject(){
    if(!result||projectBusy)return;
    setProjectBusy(true);
    try{
      const p=await createProjectFromExploration(result.id);
      setNotice('已建立项目并关联本次研究；材料不复制，仍指向这条记录。');
      openProject(p.id);
    }catch(e){setNotice('建立项目失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setProjectBusy(false);}
  }

  useEffect(()=>{
    if(!result)return;
    void fetchKnowledgeArchives(result.id).then(setArchives).catch(()=>setArchives([]));
  },[result?.id]);

  const openKb=async()=>{
    if(!result)return;
    setKbBusy(true);
    try{
      const draft=await generateKnowledgeDoc(result.id);
      setKbDraft(draft);setKbName(draft.suggestedName);setKbText(draft.markdown);setKbOpen(true);
    }catch(e){setNotice('整理知识文档失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setKbBusy(false);}
  };

  const archiveKb=async()=>{
    if(!result||!kbText.trim()||!kbName.trim()){setNotice('请填写文档名与内容。');return;}
    setKbBusy(true);
    try{
      const name=kbName.trim().slice(0,40).replace(/[\\/:*?"<>|]/g,'')+'.md';
      const file=new File([kbText],name,{type:'text/markdown'});
      await uploadKnowledgeFile(file,undefined);
      await recordKnowledgeArchive(result.id,name);
      setArchives(await fetchKnowledgeArchives(result.id));
      setKbOpen(false);
      setNotice('已归档到知识库：'+name+'。下次直答与内嵌助手检索时可引用。');
    }catch(e){setNotice('归档失败：'+(e instanceof Error?e.message:String(e))+'。已整理的内容仍保留在文本框中，可复制后手动上传。');}
    finally{setKbBusy(false);}
  };

  useEffect(()=>{
    if(!result)return;
    setWeakClaims([]);setConsensus(null);setSensitivityData(null);setValueTradeoff(null);setLearningDag(null);setLearningPathData(null);
    setAnalysisLoading(true);
    Promise.allSettled([
      fetchWeakClaims(result.id),fetchConsensus(result.id),fetchSensitivity(result.id),fetchLearningDag(result.id)
    ]).then(([w,c,s,d])=>{
      if(w.status==='fulfilled')setWeakClaims(w.value);
      if(c.status==='fulfilled')setConsensus(c.value);
      if(s.status==='fulfilled')setSensitivityData(s.value);
      if(d.status==='fulfilled')setLearningDag(d.value);
    }).finally(()=>setAnalysisLoading(false));
  },[result?.id]);

  if(!result)return <main className="workspace-page page">
    <PageHeading kicker="WORKSPACE" title="认知工作台" description="选择一个主题开始探索，或在首页输入你的问题。"/>
    <div className="empty-state"><Network size={44}/><h2>还没有探索内容</h2><p>从真实热榜选一个问题，或直接输入你的问题发起检索。</p><div className="empty-actions"><button className="primary" onClick={()=>navigate('hot')}>从热榜开始 <ArrowRight size={16}/></button><button className="button secondary" onClick={()=>navigate('home')}>输入问题</button></div></div>
  </main>;

  const activeSource=result.sources.find(s=>s.id===selected?.evidence.sourceId);
  const visible=result.claims.filter(c=>(filter==='全部条件'||c.condition===filter))||[];
  const exportResult=()=>{window.location.assign(apiUrl('/api/explorations/'+result.id+'/export'));};

  // 拆解卡引用编号（页面与导出一致）
  const explainCitations=useMemo(()=>{
    if(!explainer)return [];
    const cited:ExplainerItem[]=[];
    for(const s of explainer.sections)for(const item of s.items)if(item.sourceId)cited.push(item);
    return cited;
  },[explainer]);
  const refIndexOf=(item:ExplainerItem)=>explainCitations.findIndex(c=>c===item)+1;

  const exportExplainer=()=>{
    if(!explainer||!result)return;
    const lines=[`# 拆解卡：${explainer.query}`,'',`生成时间：${explainer.generatedAt} · 规则组装，非模型理解，引用编号指回原始来源。`,''];
    for(const s of explainer.sections){
      lines.push(`## ${s.title}`,'');
      for(const item of s.items)lines.push(`- ${item.text}${item.sourceId?` [${refIndexOf(item)}]`:''}`);
      lines.push('');
    }
    if(explainCitations.length){
      lines.push('## 引用来源','');
      explainCitations.forEach((c,i)=>{
        const src=result.sources.find(x=>x.id===c.sourceId);
        lines.push(`${i+1}. ${src?.title||'（来源记录缺失）'}${src?.url?`（${src.url}）`:''} — 引用只证明片段存在，不等于事实已核实。`);
      });
    }
    const blob=new Blob([lines.join('\n')],{type:'text/markdown;charset=utf-8'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;a.download='prism-explainer.md';a.click();
    URL.revokeObjectURL(url);
  };

  return <main className={'workspace-page page '+(drawer?'with-drawer':'')}>
    <div className="workspace-heading"><div><div className="eyebrow">EXPLORATION / 知乎站内检索</div><h1>{result.query}</h1><div className="exploration-meta"><span><Clock size={13}/>{date(result.createdAt)}</span><span>{result.sources.length} 份材料</span><span>{result.claims.length} 条摘要摘录</span><span className="pill mint">真实摘要 · 未语义核验</span></div></div><div className="heading-actions"><button className="button secondary" onClick={()=>openReplay(result.id)}><Play size={15}/>回放</button><button className="button secondary" onClick={()=>void toProject()} disabled={projectBusy} title="建立项目并关联本次研究；不复制材料正文"><ListChecks size={15}/>{projectBusy?'建立中…':'整理成项目'}</button><button className="button secondary" onClick={exportResult}><Download size={15}/>导出笔记</button><button className="button secondary" onClick={()=>void openKb()} disabled={kbBusy} title="把本研究整理成文档，你确认后才归入知识库"><Database size={15}/>整理进知识库{archives.length>0?`（${archives.length}）`:''}</button><button className="button secondary" onClick={()=>setDrawer(!drawer)} aria-label="切换证据面板"><PanelRightClose size={15}/>{drawer?'收起证据':'证据面板'}</button></div></div>
    <div className="context-banner"><ShieldCheck size={17}/><p>材料来自知乎公开内容。引用已做位置校验，请结合原文判断。</p></div>
    <div className="workflow-strip">{result.steps.map((s,i)=><div key={s.name}><span>0{i+1}</span><div><strong>{s.name}</strong><small>{s.detail}</small></div>{i<result.steps.length-1&&<ChevronRight size={14}/>}</div>)}</div>
    {result.retrieval&&<details className="retrieval-audit"><summary><Search size={15}/>检索护照 <span>{result.retrieval.completed}/{result.retrieval.plan.length} 分支成功 · 原始 {result.retrieval.rawCount} 条 · 剔除重复 {result.retrieval.duplicates} 条{result.retrieval.qualityFiltered?.total?` · 过滤低质量 ${result.retrieval.qualityFiltered.total} 条`:''}{result.retrieval.authorityCount?` · 权威来源 ${result.retrieval.authorityCount} 条`:''}{result.retrieval.independence?` · 独立来源 ${result.retrieval.independence.independent}/${result.sources.length} 条`:''}</span><ChevronDown size={15}/></summary><div className="audit-plans">{result.retrieval.plan.map((p,i)=><div key={i}><span className="pill blue">{p.intent}</span><p>{p.query}</p><small>{p.provider==='global'?'全网搜索':'知乎站内'}</small></div>)}{result.retrieval.stopReason&&<p>分页停止原因：{result.retrieval.stopReason}</p>}{result.retrieval.qualityFiltered&&result.retrieval.qualityFiltered.total>0&&<p>质量过滤（规则公开，被过滤内容不参与摘要与引用）：过短 {result.retrieval.qualityFiltered.too_short} 条 · 推广 {result.retrieval.qualityFiltered.promotional} 条 · 无实质引战 {result.retrieval.qualityFiltered.flamebait} 条。</p>}{result.retrieval.authorityCount?<p>权威来源 {result.retrieval.authorityCount} 条：按域名白名单识别（官方媒体、报纸、机构、学术网站），在排序中小幅加权；「高互动」使用平台真实返回的互动数，平台未提供时不做任何猜测。</p>:null}{result.retrieval.independence&&result.retrieval.independence.groups.length>0&&<div className="audit-independence"><p><strong>来源独立性</strong>：{result.sources.length} 条材料来自 {result.retrieval.independence.groups.length} 个域名、{result.retrieval.independence.authorCount} 位作者，独立来源约 {result.retrieval.independence.independent} 条。{result.retrieval.independence.note}</p><ul className="audit-domains">{result.retrieval.independence.groups.slice(0,6).map(g=><li key={g.domain}><code>{g.domain}</code><span>{g.count} 条</span>{g.count>1&&<em>同源，不计为独立佐证</em>}</li>)}</ul><p className="muted">同一域名下材料重复出现，不等于该观点被更多人独立支持。</p></div>}<p>去重后唯一材料 {result.retrieval.uniqueCount} 条，本次展示 {result.retrieval.displayed} 条{result.retrieval.displayLimit?`（上限 ${result.retrieval.displayLimit}，可在输入框下方调整）`:''}；{result.retrieval.ranking}。排序：{result.retrieval.sort==='votes'?'高赞同优先':result.retrieval.sort==='latest'?'最新发布优先':'综合相关度'}。</p>{result.retrieval.emptyReasons?.length?<p>空结果原因：{result.retrieval.emptyReasons.join('；')}</p>:null}{result.analysis&&<p>语义状态：{result.analysis.status==='model_proposed'?'模型候选 · 未人工复核':result.analysis.status==='failed'?'分析失败，保留检索结果':'未请求（因此主张为摘要摘录，条件显示为未知）'} {result.analysis.error||''}</p>}</div></details>}
    {/* F03 个人条件面板 */}
    <div className="lens-bar"><span><SlidersHorizontal size={16}/>我的情境</span><select aria-label="个人情境" value={condition} onChange={e=>setCondition(e.target.value)}><option>尚未指定</option><option>预算有限</option><option>先理解概念</option><option>已有实践经验</option></select><span className="lens-explainer">{condition==='尚未指定'?'条件未知，不代表普遍适用':'已记录阅读情境；不据此自动判定适用性'}</span></div>
    {plainSummary&&<div className="plain-summary"><Info size={15}/><p>{plainSummary}</p></div>}

    <div className="workspace-tabs" role="tablist">{[{id:'claims',label:'主张与出处',icon:Layers3},{id:'explain',label:'科普拆解',icon:BookOpen},{id:'compare',label:'分歧对照',icon:GitCompareArrows},{id:'graph',label:'观点连接',icon:Network},{id:'gaps',label:'下一步线索',icon:Waypoints}].map(t=><button key={t.id} role="tab" aria-selected={view===t.id} className={view===t.id?'active':''} onClick={()=>setView(t.id)}><t.icon size={16}/>{t.label}</button>)}</div>

    {/* 主张与证据 */}
    {view==='claims'&&<><div className="claim-toolbar"><span>先理解主张，再回到上下文 <small>{visible.length} 条</small></span><select aria-label="按条件筛选" value={filter} onChange={e=>setFilter(e.target.value)}><option>全部条件</option>{[...new Set(result.claims.map(c=>c.condition))].map(c=><option key={c}>{c}</option>)}</select></div>
    {/* F17 薄弱主张提醒 */}
    {weakClaims.length>0&&<div className="weak-claims-section">
      <button type="button" className="weak-toggle" onClick={()=>setShowWeakClaims(!showWeakClaims)}>
        <AlertTriangle size={15}/>薄弱主张提醒：{weakClaims.filter(c=>c.warnings.length>0).length}条有注意事项
        {showWeakClaims?<ChevronDown size={14}/>:<ChevronRight size={14}/>}
      </button>
      {showWeakClaims&&<div className="weak-list">{weakClaims.filter(c=>c.warnings.length>0).map(c=><div key={c.id} className="weak-item">
        <span className="weak-score">{'⚠'.repeat(Math.min(c.weakScore,3))}</span>
        <div><strong>{c.lens}</strong><p>{c.text.slice(0,60)}…</p><small>注意：{c.warnings.join('；')}</small></div>
      </div>)}</div>}
    </div>}
    {visible.length===0&&<div className="empty-state small"><Search size={28}/><p>{filter==='全部条件'?'本轮检索没有返回可用材料。':'当前筛选没有材料。'}</p>{filter==='全部条件'&&(result.retrieval?.emptyReasons?.length?<p className="muted">平台说明：{result.retrieval.emptyReasons.join('；')}</p>:<p className="muted">可以调整关键词或排序方式后重新创建研究；已有记录不会被替换。</p>)}</div>}
    <div className="claim-list">{visible.map((c,i)=>{
      const weak=weakClaims.find(w=>w.id===c.id);
      return <article key={c.id}
        role="button" tabIndex={0}
        aria-label="查看该主张的依据"
        onClick={()=>{setSelected(c);setDrawer(true);}}
        onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSelected(c);setDrawer(true);}}}
        className={'claim-card '+(selected?.id===c.id?'selected':'')+(weak&&weak.warnings.length>0?' has-warning':'')}>
        <div className="claim-top"><span className="claim-number">{(i+1).toString().padStart(2,'0')}</span><span className="pill blue">{c.lens}</span><span className="kind">{c.kind}</span>
        {weak&&weak.warnings.length>0&&<span className="warning-badge"><AlertTriangle size={12}/>{weak.warnings.length}项注意</span>}
        </div>
        <h3>{c.text}</h3>
        <div className="condition-text"><Target size={14}/><span>适用条件：{c.condition}</span></div>
        {weak&&weak.warnings.length>0&&<div className="claim-warnings">{weak.warnings.map((w,j)=><span key={j} className="warning-tag">{w}</span>)}</div>}
        <div className="claim-footer"><span><Check size={14}/>片段位置已校验 <span className="muted">· 非事实认证</span></span><button onClick={e=>{e.stopPropagation();setSelected(c);setDrawer(true);}}><Quote size={14}/>查看依据 <ChevronRight size={13}/></button></div>
      </article>;})}
    </div></>}

    {/* 科普拆解：把这次研究讲明白（规则组装，非模型理解） */}
    {view==='explain'&&<section className="explain-view">
      <div className="section-heading">
        <div><h2>把这次研究讲明白</h2><p>五段式拆解，每一条都来自这次保存下来的真实摘录；这是规则组装，不是模型通读全文后的理解。</p></div>
        <button className="button secondary" onClick={exportExplainer} disabled={!explainer}><Download size={15}/>导出拆解卡</button>
      </div>
      {explainBusy&&!explainer&&<div className="empty-state small"><LoaderCircle className="spin" size={22}/><p>正在从已保存摘录组装拆解卡…</p></div>}
      {explainer&&<>
        <div className="explain-card">
          {explainer.sections.map(s=><div key={s.id} className="explain-section">
            <h3>{s.title}</h3>
            {s.items.map((item,i)=><div key={s.id+'-'+i} className="explain-item">
              <p>{item.text}{item.sourceId&&<button className="explain-ref" onClick={()=>{const c=result.claims.find(x=>x.id===item.claimId);if(c){setSelected(c);setDrawer(true);}else setNotice('这条对应的是来源材料，可在「主张与出处」查看全部摘录。');}} title="查看引用出处">[{refIndexOf(item)}]</button>}</p>
            </div>)}
          </div>)}
          <p className="explain-note"><Info size={13}/>{explainer.note}</p>
        </div>
        {/* 想听更通俗的？用直答追问——模型生成，明确标注，需凭证 */}
        <InlineAsk
          title="想听更通俗的解释？用直答追问"
          hint="模型生成 · 未核验 · 消耗直答额度"
          placeholder="例如：用大白话讲讲 RAG 到底解决了什么问题？"
          systemHint="用没有技术背景的读者能听懂的话解释；只依据给出的材料，不要编造来源中没有的事实。"
          context={result.claims.slice(0,6).map(c=>`- ${c.text}`).join('\n')}
          accent="workspace"
        />
      </>}
    </section>}

    {/* 分歧对照 */}
    {view==='compare'&&<section className="compare-view">
      <div className="section-heading"><div><h2>分歧，不一定是对立</h2><p>先看条件与目标，再看观点之间的关系。</p></div><span className="pill warm">{result.analysis?.status==='model_proposed'?'模型候选 · 未复核':'尚未自动分析'}</span></div>
      {result.relations.map(r=>{const a=result.claims.find(c=>c.id===r.a)!,b=result.claims.find(c=>c.id===r.b)!;return <article className="relation-card" key={r.id}><span className="pill lavender">{relationNames[r.type]||r.type}</span><h3>{r.reason}</h3><div className="relation-pair">{[a,b].map(c=><button key={c.id} onClick={()=>{setSelected(c);setDrawer(true);}}><small>{c.condition}</small><p>{c.text}</p><span>查看材料 <ArrowRight size={13}/></span></button>)}</div></article>;})}
      {!result.relations.length&&<div className="empty-state small"><GitCompareArrows size={32}/><h3>没有已验证的关系</h3><p>真实检索目前保留材料，不用简单关键词制造"正反方"。</p></div>}
      {/* F18 共识与未决清单 */}
      {consensus&&<div className="consensus-section">
        <button type="button" className="consensus-toggle" onClick={()=>setShowConsensus(!showConsensus)}>
          <Layers3 size={15}/>共识与未决清单（{consensus.summary.consensusCount}共识 / {consensus.summary.unresolvedCount}未决）
          {showConsensus?<ChevronDown size={14}/>:<ChevronRight size={14}/>}
        </button>
        {showConsensus&&<div className="consensus-detail">
          <div className="consensus-col"><h4>本次材料中的共识点</h4>{consensus.consensus.length>0?consensus.consensus.map((c,i)=><div key={i} className="consensus-item"><span className="pill mint">{c.type==='shared_condition'?'共同条件':'观点兼容'}</span><p>{c.text}</p></div>):<p className="muted">暂未发现明确共识点。</p>}</div>
          <div className="consensus-col"><h4>尚未解决的问题</h4>{consensus.unresolved.length>0?consensus.unresolved.map((u,i)=><div key={i} className="unresolved-item"><span className="pill warm">{u.type==='insufficient_context'?'上下文不足':u.type==='conditional'?'条件差异':'单一来源'}</span><p>{u.text}</p></div>):<p className="muted">暂无未决问题。</p>}</div>
        </div>}
      </div>}
      <div className="matrix-wrap"><h3>条件矩阵</h3><table><thead><tr><th>主张 / 摘录</th><th>范围与条件</th><th>验证范围</th></tr></thead><tbody>{result.claims.map(c=><tr key={c.id}><td>{c.lens}</td><td>{c.condition}</td><td>引文存在于摘要</td></tr>)}</tbody></table></div>
    </section>}

    {/* 认知连接 */}
    {view==='graph'&&<section className="graph-view">
      <div className="section-heading"><div><h2>看见观点之间的连接</h2><p>列表关系视图；不是未经验证的全局知识图谱。</p></div></div>
      <div className="graph-root"><span className="graph-icon"><Network size={23}/></span><strong>{result.query}</strong></div>
      <div className="graph-branches">{result.claims.map((c,i)=><button key={c.id} onClick={()=>{setSelected(c);setDrawer(true);}}><span className={'graph-dot dot-'+i}/><strong>{c.text.length>40?c.text.slice(0,40)+'…':c.text}</strong><small>{c.condition&&!c.condition.startsWith('未知')?c.condition:'条件待读原文确认'}</small><ChevronRight size={14}/></button>)}</div>
      <div className="graph-key"><span><i/>问题 → 本次材料主张</span><span>连线表示归属，不表示因果</span></div>
      {/* 观点证据分布：按视角聚合证据强度，指出薄弱处（口径公开，不做立场推断） */}
      {spectrum.length>0&&<div className="spectrum-panel">
        <h3>观点证据分布</h3>
        <p className="muted">按观点角度统计：多少条说法、多少条写清了条件、来自几个独立来源。它只指出证据薄的位置，不判断谁对谁错。</p>
        {spectrum.map(row=><div key={row.lens} className="spectrum-row">
          <span className="spectrum-lens">{row.lens}</span>
          <div className="spectrum-bars">
            <div className="spectrum-bar-line"><small>{row.count} 条主张</small><div className="spectrum-bar"><i style={{width:`${Math.min(100,row.count*20)}%`}}/></div></div>
            <div className="spectrum-bar-line"><small>条件明确 {row.clarity}%</small><div className="spectrum-bar"><i className={row.clarity<50?'warn':''} style={{width:`${row.clarity}%`}}/></div></div>
            <div className="spectrum-bar-line"><small>{row.sources} 个独立来源</small><div className="spectrum-bar"><i style={{width:`${Math.min(100,row.sources*25)}%`}}/></div></div>
          </div>
          {row.count<=1&&<span className="pill warm">证据单薄</span>}
          {row.clarity<50&&row.count>1&&<span className="pill warm">条件缺失多</span>}
        </div>)}
      </div>}
    </section>}

    {/* 下一步探索 */}
    {view==='gaps'&&<section className="gaps-view">
      <div className="section-heading"><div><h2>下一个好问题，比更多答案重要</h2><p>从明确的未知出发，不替你补齐不存在的证据。</p></div></div>
      <div className="gap-card"><span className="quick-icon tone-0"><Target size={21}/></span><div><h3>先明确，你希望优化什么？</h3><p>写下目标、现有条件与比较标准。系统不会将未知条件视为"所有情况"。</p><select aria-label="选择探索目标" value={condition} onChange={e=>setCondition(e.target.value)}><option>尚未指定</option><option>预算有限</option><option>先理解概念</option><option>已有实践经验</option></select></div></div>
      <div className="gap-card"><span className="quick-icon tone-1"><Search size={21}/></span><div><h3>主动找一个例外</h3><p>生成反例检索式后，由你确认再发起真实检索；不编造反对材料。</p><button className="text-button" onClick={()=>{setQuery(result.query+' 失败 案例 适用条件');navigate('home');setNotice('已生成反例检索式；尚未执行，需回到首页确认后创建研究。');}}>生成反例查询 <ArrowRight size={14}/></button></div></div>
      <div className="gap-card"><span className="quick-icon tone-2"><BookOpen size={21}/></span><div><h3>把不理解，变成一个学习任务</h3><p>解释核心概念、列出适用条件，再尝试迁移到一个新场景。</p><button className="text-button" onClick={()=>navigate('learning')}>进入学习空间 <ArrowRight size={14}/></button></div></div>

      {/* F22 材料依赖检查 */}
      <button className="button secondary" onClick={()=>setSensitivity(!sensitivity)}><Layers3 size={15}/>材料依赖检查</button>
      {sensitivity&&<div className="sensitivity">
        <h3>材料依赖分析（来源簇级 Leave-One-Out）</h3>
        <p>分析移除每个来源后对关系覆盖的影响。这是假设分析，不是因果证明。</p>
        {analysisLoading?<LoaderCircle className="spin" size={20}/>:sensitivityData?(sensitivityData.clusters.length===0
          ?<p className="muted">当前没有可分析的关系，无法计算材料依赖。创建研究时勾选「模型候选分析」生成关系后再试。</p>
          :<div className="sensitivity-clusters">
          {sensitivityData.clusters.map(c=><div key={c.sourceId} className={'sensitivity-cluster severity-'+c.severity}>
            <div className="cluster-header"><strong>{c.sourceTitle}</strong><span className={'pill '+(c.severity==='high'?'warm':c.severity==='medium'?'blue':'neutral')}>{c.severity==='high'?'关键':c.severity==='medium'?'重要':'一般'}</span></div>
            <p>{c.detail}</p>
            <small>关联主张 {c.claimCount} 条 · 影响关系 {c.affectedRelationCount} 条 · 跨来源桥接 {c.bridgingRelations} 条</small>
          </div>)}
          <p className="disclaimer">{sensitivityData.disclaimer}</p>
        </div>):null}
      </div>}

      {/* F24 价值权衡面板 */}
      <div className="value-tradeoff-section">
        <h3><Target size={16}/>价值权衡面板</h3>
        <p>设置你重视的价值维度权重，系统会评估当前材料对各维度的关注程度。</p>
        <div className="value-weights">{[{id:'cost',label:'成本'},{id:'effectiveness',label:'效果'},{id:'controllability',label:'可控性'},{id:'learning',label:'学习难度'},{id:'speed',label:'速度'},{id:'sustainability',label:'可持续性'}].map(d=>
          <label key={d.id}>{d.label}<input type="range" min="0" max="5" value={valueWeights[d.id]||0} onChange={e=>setValueWeights({...valueWeights,[d.id]:Number(e.target.value)})}/><span>{valueWeights[d.id]||0}</span></label>
        )}</div>
        <button className="button secondary" onClick={async()=>{try{setValueTradeoff(await fetchValueTradeoff(result.id,valueWeights));}catch(e){setNotice('价值匹配评估失败：'+(e instanceof Error?e.message:String(e))+'。已保留现有材料，可稍后重试。');}}}>评估价值匹配</button>
        {valueTradeoff&&<div className="tradeoff-result">
          <p>{valueTradeoff.message}</p>
          {Object.entries(valueTradeoff.scores).map(([k,v])=><div key={k} className="tradeoff-bar"><span>{k}</span><div className="bar"><span style={{width:`${v.relevance*100}%`}}/></div><small>权重{v.weight} · 覆盖{v.coverage}条</small></div>)}
          <p className="disclaimer">{valueTradeoff.disclaimer}</p>
        </div>}
      </div>

      {/* F32 学习图谱预览 */}
      {learningDag&&<div className="dag-preview">
        <button type="button" className="dag-toggle" onClick={()=>setShowDag(!showDag)}>
          <Network size={15}/>先修学习图谱（{learningDag.nodes.length}个概念）
          {showDag?<ChevronDown size={14}/>:<ChevronRight size={14}/>}
        </button>
        {showDag&&<div className="dag-detail">
          <div className="dag-nodes">{learningDag.learningOrder.map((nodeId,i)=>{const node=learningDag.nodes.find(n=>n.id===nodeId);return <div key={nodeId} className="dag-node"><span className="dag-order">{i+1}</span><strong>{node?.label||nodeId}</strong></div>;})}</div>
          <p className="disclaimer">{learningDag.disclaimer}</p>
        </div>}
      </div>}
    </section>}

    <div className="limitations"><Info size={15}/><div><strong>注意事项</strong>{result.limitations.map(s=><p key={s}>{s}</p>)}</div></div>

    {/* 工作台内嵌分析助手：聚焦当前研究内容的提炼与追问，不影响主直答助手 */}
    <InlineAsk
      title="研究分析助手"
      hint="聚焦当前研究内容：提炼关键信息、回答你的问题"
      placeholder="请提炼这份研究的关键结论与局限"
      systemHint="你是研究分析助手。请基于以下当前研究的材料与主张，回答用户问题或提炼关键信息。结论要给出可核对的依据，不要超出材料范围推断。"
      context={result.claims.slice(0,8).map(c=>`- ${c.text}（条件：${c.condition}）`).join('\n')+'\n\n研究局限：\n'+result.limitations.slice(0,3).join('\n')}
      accent="workspace"
    />

    <EvidencePanel {...{result,selected,activeSource,drawer,setDrawer}}/>

    {/* 用户自愿归档：预览可编辑，确认后才上传 */}
    {kbOpen&&<div className="kb-modal-backdrop">
      <div className="kb-modal" role="dialog" aria-label="整理进知识库">
        <div className="kb-modal-head">
          <h3><Database size={16}/>整理进知识库</h3>
          <button className="icon-btn" onClick={()=>setKbOpen(false)} aria-label="关闭"><X size={16}/></button>
        </div>
        <p className="disclaimer">这是从本研究整理出的文档预览。内容来自知乎公开摘要，<strong>不是权威原文</strong>；可自由修改。只有点「确认归档」才会真正上传到知识库，供下次引用与学习。</p>
        <label className="kb-modal-name">文档名<input value={kbName} onChange={e=>setKbName(e.target.value)} maxLength={40} aria-label="归档文档名"/></label>
        <textarea className="kb-modal-text" value={kbText} onChange={e=>setKbText(e.target.value)} rows={15} aria-label="归档内容预览"/>
        {archives.length>0&&<p className="muted">本研究已归档：{archives.map(a=>a.doc_name).join('、')}</p>}
        <div className="kb-modal-actions">
          <button className="button secondary" onClick={()=>setKbOpen(false)}>取消</button>
          <button className="primary" onClick={()=>void archiveKb()} disabled={kbBusy}>{kbBusy?'归档中…':'确认归档到知识库'}</button>
        </div>
      </div>
    </div>}
  </main>;
}
