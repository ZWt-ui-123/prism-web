import React,{useCallback,useEffect,useMemo,useState} from 'react';
import {ArrowRight,Network,Layers3,FileText,Target,GitCompareArrows,ListChecks,History,Clock,ChevronRight,LoaderCircle,Info,Search,Play,Link2,Check,AlertTriangle,X} from 'lucide-react';
import type {Project,ProjectOverview,ArchiveItem,Exploration} from '../types';
import {fetchProject,fetchProjectOverview,updateProject,attachRun,detachRun,createExploration} from '../api';
import {QuestionTree} from '../components/project/QuestionTree';
import {DecisionLab} from '../components/project/DecisionLab';
import {Studio} from '../components/project/Studio';
import {PageHeading} from '../components/PageHeading';
import {date,dateTime} from '../utils';

type Props={
  id:string|null;
  initialTab?:string;
  history:ArchiveItem[];
  load:(explorationId:string)=>void;
  openReplay:(explorationId:string)=>void;
  navigate:(p:string)=>void;
  setNotice:(v:string)=>void;
  setError:(v:string)=>void;
};

const stages=['定义问题','收集材料','研究与对照','形成判断','交付与跟踪'];
const tabs=[
  {id:'overview',label:'总览',icon:Target},
  {id:'questions',label:'问题拆解',icon:ListChecks},
  {id:'materials',label:'材料与轮次',icon:Layers3},
  {id:'decisions',label:'决策对比',icon:GitCompareArrows},
  {id:'studio',label:'成果撰写',icon:FileText},
  {id:'activity',label:'活动记录',icon:History}
];

export function ProjectPage({id,initialTab,history,load,openReplay,navigate,setNotice,setError}:Props){
  const [project,setProject]=useState<Project|null>(null);
  const [overview,setOverview]=useState<ProjectOverview|null>(null);
  const [tab,setTab]=useState(initialTab&&tabs.some(t=>t.id===initialTab)?initialTab:'overview');
  const [loading,setLoading]=useState(true);
  const [editing,setEditing]=useState(false);
  const [form,setForm]=useState({title:'',goal:'',scope:''});
  const [attachId,setAttachId]=useState('');
  const [newQuery,setNewQuery]=useState('');
  const [newDepth,setNewDepth]=useState('standard');
  const [busy,setBusy]=useState(false);

  const refresh=useCallback(async()=>{
    if(!id){setLoading(false);return;}
    try{
      const [p,o]=await Promise.all([fetchProject(id),fetchProjectOverview(id)]);
      setProject(p);setOverview(o);setForm({title:p.title,goal:p.goal,scope:p.scope});
    }catch(e){setError('项目读取失败：'+(e instanceof Error?e.message:String(e)));setProject(null);}
    finally{setLoading(false);}
  },[id,setError]);

  useEffect(()=>{setLoading(true);setTab(initialTab&&tabs.some(t=>t.id===initialTab)?initialTab:'overview');void refresh();},[refresh]);

  const claims=useMemo(()=>{
    if(!overview)return [];
    return [...overview.known,...overview.unknown.map(u=>({...u,condition:'未知'}))];
  },[overview]);

  async function patch(patch:{title?:string;goal?:string;scope?:string;stage?:string}){
    if(!project)return;
    try{const p=await updateProject(project.id,patch);setProject(p);await refresh();}
    catch(e){setNotice('更新失败：'+(e instanceof Error?e.message:String(e)));}
  }

  async function addExisting(){
    if(!project||!attachId)return;
    try{await attachRun(project.id,attachId,null);setAttachId('');await refresh();setNotice('已关联这次研究；它的材料与摘录现在属于本项目。');}
    catch(e){setNotice('关联失败：'+(e instanceof Error?e.message:String(e)));}
  }

  async function runResearch(){
    if(!project)return;
    const q=newQuery.trim();
    if(q.length<2){setNotice('先写下要检索的问题，至少两个字。');return;}
    if(!confirm('这会发起一次真实知乎检索，可能消耗账号额度。执行后结果会保存并关联到本项目。继续吗？'))return;
    setBusy(true);
    try{
      const r:Exploration=await createExploration({query:q,depth:newDepth,external:false,analyze:false});
      await attachRun(project.id,r.id,null);
      setNewQuery('');await refresh();
      setNotice(`检索完成：${r.sources.length} 条材料、${r.claims.length} 条摘录，已关联到项目。`);
    }catch(e){setNotice('检索失败：'+(e instanceof Error?e.message:String(e))+'。失败不会被补成示例数据。');}
    finally{setBusy(false);}
  }

  if(loading)return <main className="page project-page"><div className="empty-state small"><LoaderCircle className="spin" size={28}/><p>正在读取项目…</p></div></main>;
  if(!project)return <main className="page project-page"><PageHeading kicker="PROJECT" title="项目不存在" description="它可能已被删除，或链接已失效。"><button className="primary" onClick={()=>navigate('projects')}>返回项目列表</button></PageHeading></main>;

  const linkedIds=new Set(project.runs.map(r=>r.explorationId));
  const candidates=history.filter(h=>!linkedIds.has(h.id));

  return <main className="page project-page">
    <div className="project-head">
      <div className="project-head-top">
        <span className="eyebrow">PROJECT WORKSPACE</span>
        <div className="project-head-actions">
          <select aria-label="项目阶段" value={project.stage} onChange={e=>void patch({stage:e.target.value})}>{stages.map(s=><option key={s}>{s}</option>)}</select>
          <button className="button secondary" onClick={()=>setEditing(!editing)}>{editing?'收起编辑':'编辑目标与范围'}</button>
        </div>
      </div>
      <h1>{project.title}</h1>
      <p className="project-goal">{project.goal||'还没有写下目标。目标决定哪些材料算相关，也决定什么算完成。'}</p>
      <div className="project-meta-row">
        <span className="pill blue">{project.stage}</span>
        <span><Clock size={13}/>更新于 {date(project.updatedAt)}</span>
        <span>{overview?.evidence.runCount??0} 次研究 · {overview?.evidence.sourceCount??0} 条材料 · {overview?.evidence.claimCount??0} 条摘录</span>
        {overview?.evidence.conditionUnknown?<span className="pill warm">{overview.evidence.conditionUnknown} 条条件未知</span>:null}
      </div>
      {project.scope&&!editing&&<p className="project-scope">范围：{project.scope}</p>}
      {overview?.stageHint&&<p className="stage-hint"><Info size={14}/>{overview.stageHint}</p>}
    </div>

    {editing&&<div className="project-edit">
      <label>项目名称<input value={form.title} onChange={e=>setForm({...form,title:e.target.value})} maxLength={80}/></label>
      <label>目标<input value={form.goal} onChange={e=>setForm({...form,goal:e.target.value})} maxLength={300}/></label>
      <label>范围与不做什么<input value={form.scope} onChange={e=>setForm({...form,scope:e.target.value})} maxLength={300}/></label>
      <div><button className="button secondary" onClick={()=>{setEditing(false);setForm({title:project.title,goal:project.goal,scope:project.scope});}}>取消</button><button className="primary" onClick={async()=>{await patch(form);setEditing(false);setNotice('项目信息已保存。');}}>保存</button></div>
    </div>}

    <div className="project-tabs" role="tablist">{tabs.map(t=><button key={t.id} role="tab" aria-selected={tab===t.id} className={tab===t.id?'active':''} onClick={()=>setTab(t.id)}><t.icon size={15}/>{t.label}{t.id==='decisions'&&project.decisions.length?`（${project.decisions.length}）`:''}{t.id==='studio'&&project.artifacts.length?`（${project.artifacts.length}）`:''}</button>)}</div>

    {tab==='overview'&&<section className="project-overview">
      <div className="evidence-stats">
        {[
          {label:'真实研究',value:overview?.evidence.runCount??0,hint:'已关联并保存'},
          {label:'材料快照',value:overview?.evidence.sourceCount??0,hint:'摘要，不是全文'},
          {label:'摘录',value:overview?.evidence.claimCount??0,hint:'片段已定位'},
          {label:'条件明确',value:overview?.evidence.conditionKnown??0,hint:'其余需读原文'},
          {label:'关系记录',value:overview?.evidence.relationCount??0,hint:'条件差异/兼容'},
          {label:'独立域名',value:overview?.evidence.independentDomains??0,hint:'同域不算独立佐证'}
        ].map(s=><div key={s.label} className="stat"><strong>{s.value}</strong><span>{s.label}</span><small>{s.hint}</small></div>)}
      </div>

      <div className="overview-cols">
        <div className="overview-col">
          <h3><Check size={16}/>现在知道什么</h3>
          {overview?.known.length?overview.known.slice(0,6).map(k=><div key={k.explorationId+k.claimId} className="know-row"><p>{k.text}</p><small>{k.condition&&!k.condition.startsWith('未知')?`条件：${k.condition}`:'条件未明确'}</small></div>):<p className="muted">还没有可用摘录。关联一次真实研究后会出现在这里。</p>}
          {overview&&overview.known.length>6&&<p className="muted">另有 {overview.known.length-6} 条摘录，可在「资料与轮次」打开完整工作台查看。</p>}
        </div>
        <div className="overview-col">
          <h3><AlertTriangle size={16}/>仍不知道什么</h3>
          {overview?.unknown.length?overview.unknown.slice(0,6).map(k=><div key={k.explorationId+k.claimId} className="unknown-row"><p>{k.text}</p><small>适用条件未抽取到，不能视为普遍成立。</small></div>):<p className="muted">没有条件未知的摘录，或还没有材料。</p>}
          {overview&&overview.unknown.length>6&&<p className="muted">另有 {overview.unknown.length-6} 条条件未知的摘录。</p>}
        </div>
      </div>

      <div className="next-actions">
        <h3><ArrowRight size={16}/>接下来可以做什么</h3>
        {overview?.next.length?overview.next.map((n,i)=><div key={i} className="next-row"><span className="next-n">{(i+1).toString().padStart(2,'0')}</span><p>{n.text}</p>{n.kind==='question'&&<button className="text-button" onClick={()=>setTab('questions')}>去问题树 <ChevronRight size={12}/></button>}{n.kind==='decision'&&<button className="text-button" onClick={()=>setTab('decisions')}>建立判断 <ChevronRight size={12}/></button>}{n.kind==='artifact'&&<button className="text-button" onClick={()=>setTab('studio')}>生成成果 <ChevronRight size={12}/></button>}{n.kind==='research'&&<button className="text-button" onClick={()=>setTab('materials')}>补充材料 <ChevronRight size={12}/></button>}</div>):<p className="muted">当前没有待办建议。</p>}
      </div>

      {project.runs.length>0&&<div className="recent-runs">
        <h3><Play size={16}/>研究轮次（可回放）</h3>
        {project.runs.slice(-3).reverse().map(r=>{
          const meta=overview?.project.runs.find(x=>x.explorationId===r.explorationId);
          return <div key={r.explorationId} className="recent-run-row">
            <div><strong>{meta?.query||r.explorationId.slice(0,8)}</strong><small>{date(r.addedAt)} · {meta?.claimCount??0} 条摘录 · {meta?.sourceCount??0} 条材料{meta?.mode==='live'?' · 真实检索':' · 模式未知'}</small></div>
            <div><button className="text-button" onClick={()=>load(r.explorationId)}>打开工作台 <ArrowRight size={12}/></button><button className="text-button" onClick={()=>openReplay(r.explorationId)}>回放 <Play size={12}/></button></div>
          </div>;
        })}
      </div>}
    </section>}

    {tab==='questions'&&<QuestionTree project={project} overview={overview} onRefresh={refresh} setNotice={setNotice} openReplay={openReplay}/>}

    {tab==='materials'&&<section className="project-materials">
      <div className="section-heading"><div><h2>资料与轮次</h2><p>每次研究是一个可追溯的轮次。补充材料不会覆盖上一轮。</p></div><span className="pill neutral">{project.runs.length} 轮</span></div>

      <div className="material-add">
        <div className="add-block">
          <h4><Link2 size={15}/>关联已有研究</h4>
          <p className="muted">只列出尚未关联的真实研究。演示数据不会出现在这里。</p>
          <div className="inline-field"><select value={attachId} onChange={e=>setAttachId(e.target.value)} aria-label="选择已有研究"><option value="">选择一次研究…</option>{candidates.map(h=><option key={h.id} value={h.id}>{h.query.slice(0,40)}（{h.count} 条）</option>)}</select><button className="button secondary" onClick={()=>void addExisting()} disabled={!attachId}>关联</button></div>
          {!candidates.length&&<small className="muted">没有可关联的研究。{history.length?'本次项目已包含全部已保存研究。':'先去发起一次真实检索。'}</small>}
        </div>
        <div className="add-block">
          <h4><Network size={15}/>在项目内补充一次真实检索</h4>
          <p className="muted">会直接调用知乎开放平台，可能消耗额度；失败会明确报错，不会补成示例材料。</p>
          <div className="inline-field"><input value={newQuery} onChange={e=>setNewQuery(e.target.value)} maxLength={300} placeholder="要检索的问题…" aria-label="项目内检索问题"/><select value={newDepth} onChange={e=>setNewDepth(e.target.value)} aria-label="检索深度"><option value="standard">标准（2 分支）</option><option value="deep">深度（5 分支）</option></select><button className="primary" onClick={()=>void runResearch()} disabled={busy}>{busy?<LoaderCircle className="spin" size={15}/>:<Search size={15}/>}检索</button></div>
        </div>
      </div>

      <div className="run-list">{project.runs.length===0&&<div className="empty-state small"><Layers3 size={28}/><p>还没有关联任何研究。</p></div>}
        {project.runs.map((r,index)=>{
          const meta=overview?.project.runs.find(x=>x.explorationId===r.explorationId);
          return <article key={r.explorationId} className="run-card">
            <div className="run-index">{(index+1).toString().padStart(2,'0')}</div>
            <div className="run-body">
              <h3>{meta?.query||'（研究记录不存在）'}</h3>
              <div className="run-meta"><span>{date(r.addedAt)}</span><span>{meta?.sourceCount??0} 条材料</span><span>{meta?.claimCount??0} 条摘录</span><span className={'pill '+(meta?.mode==='live'?'mint':'neutral')}>{meta?.mode==='live'?'真实检索':'记录缺失'}</span>{r.questionId?<span className="pill blue">已挂到子问题</span>:null}</div>
            </div>
            <div className="run-actions">
              <button className="text-button" onClick={()=>load(r.explorationId)}>打开工作台 <ArrowRight size={12}/></button>
              <button className="text-button" onClick={()=>openReplay(r.explorationId)}>回放 <Play size={12}/></button>
              <button className="icon-btn" aria-label="从项目移除这次研究" title="仅解除关联，不删除研究" onClick={async()=>{if(!confirm('仅从本项目移除这次研究？原始研究仍保留在探索档案中。'))return;try{await detachRun(project.id,r.explorationId);await refresh();setNotice('已解除关联；研究本身仍在档案里。');}catch(e){setNotice('移除失败：'+(e instanceof Error?e.message:String(e)));}}}><X size={14}/></button>
            </div>
          </article>;
        })}
      </div>
    </section>}

    {tab==='decisions'&&<DecisionLab projectId={project.id} decisions={project.decisions} claims={claims} onRefresh={refresh} setNotice={setNotice}/>}
    {tab==='studio'&&<Studio projectId={project.id} artifacts={project.artifacts} setNotice={setNotice} onRefresh={refresh}/>}

    {tab==='activity'&&<section className="project-activity">
      <div className="section-heading"><div><h2>活动记录</h2><p>记录项目内的操作，不记录外部平台行为。这里没有逐事件时间戳之外的过程动画。</p></div></div>
      {project.activity.length===0&&<p className="muted">还没有活动记录。</p>}
      <div className="activity-list">{project.activity.map((a,i)=><div key={i} className="activity-row"><span className="activity-dot"/><div><strong>{a.detail}</strong><small>{dateTime(a.at)} · {({create:'创建',question:'问题',run:'研究',decision:'判断',artifact:'成果',stage:'阶段',experience:'体验'})[a.kind]||a.kind}</small></div></div>)}</div>
      <p className="disclaimer">删除项目会删除此处记录与项目内的判断、成果；已保存的研究本身不会被删除。</p>
    </section>}

    <div className="project-foot"><button className="text-button" onClick={()=>navigate('projects')}>← 返回项目列表</button><span className="muted">项目数据保存在本机 SQLite；分享与多人协作尚未实现。</span></div>
  </main>;
}
