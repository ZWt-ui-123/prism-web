import React,{useState,useEffect} from 'react';
import {Sparkles,ArrowUp,ShieldCheck,Target,Search,ChevronDown,ChevronRight} from 'lucide-react';
import {classifyIntent,fetchRetrievalPlan} from '../api';
import type {IntentResult,RetrievalPlan,RetrievalBranch} from '../types';

type ComposerProps={
  query:string;setQuery:(v:string)=>void;
  busy:boolean;onSubmit:()=>void;
  depth:string;setDepth:(v:string)=>void;
  external:boolean;setExternal:(v:boolean)=>void;
  externalFilter?:string;setExternalFilter?:(v:string)=>void;
  analyze:boolean;setAnalyze:(v:boolean)=>void;
  sort:string;setSort:(v:string)=>void;
  displayLimit?:number;setDisplayLimit?:(v:number)=>void;
  questionMode:boolean;
  onPlanChange:(branches:RetrievalBranch[]|null)=>void;
};

export function Composer({query,setQuery,busy,onSubmit,depth,setDepth,external,setExternal,externalFilter='',setExternalFilter,analyze,setAnalyze,sort,setSort,displayLimit=32,setDisplayLimit,questionMode,onPlanChange}:ComposerProps){
  const [intent,setIntent]=useState<IntentResult|null>(null);
  const [plan,setPlan]=useState<RetrievalPlan|null>(null);
  const [showPlan,setShowPlan]=useState(false);
  const [showIntent,setShowIntent]=useState(false);
  const [editing,setEditing]=useState<RetrievalBranch[]|null>(null);

  useEffect(()=>{
    if(query.trim().length>=4){
      const timer=setTimeout(async()=>{
        try{
          const[intentResult,planResult]=await Promise.all([
            classifyIntent(query.trim()),
            fetchRetrievalPlan(query.trim(),'exploration',depth)
          ]);
          setIntent(intentResult);setPlan(planResult);
        }catch{setIntent(null);setPlan(null);}
      },600);
      return()=>clearTimeout(timer);
    }
    setIntent(null);setPlan(null);
  },[query,depth]);

  return <form className="composer" onSubmit={e=>{e.preventDefault();onSubmit();}}>
    <div className="composer-input">
      <Sparkles size={19}/>
      <input id="prism-query" aria-label="研究问题" placeholder="像聊天一样写下来，比如：小团队做知识库，自建和买现成的到底差在哪？" value={query} onChange={e=>setQuery(e.target.value)} maxLength={300}/>
      <button className="send" disabled={busy} aria-label="创建研究"><ArrowUp size={20}/></button>
    </div>
    <div className="composer-footer">
      <span><ShieldCheck size={13}/>真实检索 · 数据来自知乎开放平台公开内容</span>
    </div>
    <div className="retrieval-options">
      <label>检索策略<select aria-label="检索策略" value={depth} onChange={e=>setDepth(e.target.value)}><option value="standard">{questionMode?'问题链接 · 最多1页摘要':'标准 · 1次站内查询'}</option><option value="deep">{questionMode?'问题链接 · 最多3页摘要':'深度 · 3个视角分支'}</option></select></label>
      <label>排序<select aria-label="结果排序" value={sort} onChange={e=>setSort(e.target.value)} disabled={questionMode} title={questionMode?'问题回答按平台游标顺序，不支持自定义排序':'使用知乎搜索官方 SortBy'}><option value="relevance">综合相关度</option><option value="votes">高赞同优先</option><option value="latest">最新发布优先</option></select></label>
      {setDisplayLimit&&<label>材料上限<select aria-label="材料上限" value={displayLimit} onChange={e=>setDisplayLimit(Number(e.target.value))} title="去重后最多展示多少份材料；不影响检索次数与费用"><option value={12}>12 份</option><option value={24}>24 份</option><option value={32}>32 份（默认）</option><option value={48}>48 份</option><option value={64}>64 份</option></select></label>}
      <label><input type="checkbox" checked={external&&!questionMode} disabled={questionMode} onChange={e=>setExternal(e.target.checked)}/>补充外部资料（+1次）</label>
      {external&&!questionMode&&setExternalFilter&&<label className="site-filter">站点过滤<input value={externalFilter} onChange={e=>setExternalFilter(e.target.value)} maxLength={300} aria-label="外部检索站点过滤" placeholder="如 site:zhuanlan.zhihu.com" title="透传给平台 Filter 参数，例如限定站点或时间范围"/></label>}
      <label><input type="checkbox" checked={analyze} onChange={e=>setAnalyze(e.target.checked)}/>模型候选分析（+1次直答）</label>
      <span>最多 {(depth==='deep'?3:1)+Number(external&&!questionMode)+Number(analyze)} 次外部调用 · 不自动重试</span>
    </div>
    {/* F01 意图识别预览 */}
    {intent&&<div className="intent-preview">
      <button type="button" className="intent-toggle" onClick={()=>setShowIntent(!showIntent)}>
        <Target size={14}/>识别到意图：<strong>{intent.primary.label}</strong>
        <span className="intent-questions">{intent.clarifyingQuestions.length}个澄清问题</span>
        {showIntent?<ChevronDown size={14}/>:<ChevronRight size={14}/>}
      </button>
      {showIntent&&<div className="intent-detail">
        <div className="intent-candidates">{intent.candidates.map(c=><span key={c.type} className={'pill '+(c.type===intent.primary.type?'blue':'neutral')}>{c.label}</span>)}</div>
        <p className="intent-hint">回答这些问题可以帮助系统更好理解你的需求：</p>
        <ul>{intent.clarifyingQuestions.map((q,i)=><li key={i}>{q}</li>)}</ul>
      </div>}
    </div>}
    {/* F04 检索计划：可编辑，实际执行与此处一致 */}
    {plan&&<div className="plan-preview">
      <button type="button" className="plan-toggle" onClick={()=>setShowPlan(!showPlan)}>
        <Search size={14}/>检索计划：{(editing||plan.plan).length}个分支{editing?' · 已编辑':''}
        {showPlan?<ChevronDown size={14}/>:<ChevronRight size={14}/>}
      </button>
      {showPlan&&<div className="plan-detail">
        {(editing||plan.plan.map(p=>({query:p.query,intent:p.intent,provider:p.provider==='global'?'global' as const:'zhihu' as const}))).map((b,i)=><div key={i} className="plan-branch editable">
          <input value={b.intent} aria-label="分支目的" maxLength={20} onChange={e=>{
            const next=[...(editing||plan.plan.map(p=>({query:p.query,intent:p.intent,provider:p.provider==='global'?'global' as const:'zhihu' as const})))];
            next[i]={...next[i],intent:e.target.value};setEditing(next);onPlanChange(next);
          }}/>
          <input value={b.query} aria-label="查询式" maxLength={120} onChange={e=>{
            const next=[...(editing||plan.plan.map(p=>({query:p.query,intent:p.intent,provider:p.provider==='global'?'global' as const:'zhihu' as const})))];
            next[i]={...next[i],query:e.target.value};setEditing(next);onPlanChange(next);
          }}/>
          <select aria-label="数据来源" value={b.provider} onChange={e=>{
            const next=[...(editing||plan.plan.map(p=>({query:p.query,intent:p.intent,provider:p.provider==='global'?'global' as const:'zhihu' as const})))];
            next[i]={...next[i],provider:e.target.value as 'zhihu'|'global'};setEditing(next);onPlanChange(next);
          }}><option value="zhihu">知乎</option><option value="global">全网</option></select>
          <button type="button" className="icon-btn" aria-label="移除分支" onClick={()=>{
            const next=[...(editing||plan.plan.map(p=>({query:p.query,intent:p.intent,provider:p.provider==='global'?'global' as const:'zhihu' as const})))];
            next.splice(i,1);setEditing(next);onPlanChange(next);
          }}>×</button>
        </div>)}
        <div className="plan-actions">
          <button type="button" className="text-button" onClick={()=>{
            const next=[...(editing||plan.plan.map(p=>({query:p.query,intent:p.intent,provider:p.provider==='global'?'global' as const:'zhihu' as const}))),{query:query.trim()+' 实践 经验',intent:'自定义分支',provider:'zhihu' as const}];
            setEditing(next);onPlanChange(next);
          }}>＋ 添加分支</button>
          {editing&&<button type="button" className="text-button" onClick={()=>{setEditing(null);onPlanChange(null);}}>恢复自动计划</button>}
        </div>
        <p className="plan-note">实际执行与这里完全一致：删除的分支不会执行。最多 6 个分支，每个分支消耗 1 次检索。</p>
      </div>}
    </div>}
  </form>;
}
