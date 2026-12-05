import React,{useEffect,useMemo,useState} from 'react';
import {Plus,Trash2,ArrowRight,Clock,Target,Layers3,FileText,ChevronRight,ChevronDown,Check,LoaderCircle,Search,ListChecks,X} from 'lucide-react';
import {PageHeading} from '../components/PageHeading';
import type {Project,ProjectTemplate,ArchiveItem} from '../types';
import {fetchProjects,createProject,deleteProject,fetchTemplates,attachRun} from '../api';
import {date} from '../utils';

type Props={
  navigate:(p:string)=>void;
  openProject:(id:string)=>void;
  history:ArchiveItem[];
  setNotice:(v:string)=>void;
  setError:(v:string)=>void;
};

type StartMode='question'|'material'|'template';

export function ProjectsPage({navigate,openProject,history,setNotice,setError}:Props){
  const [projects,setProjects]=useState<Project[]>([]);
  const [templates,setTemplates]=useState<ProjectTemplate[]>([]);
  const [loading,setLoading]=useState(true);
  const [open,setOpen]=useState(false);
  const [mode,setMode]=useState<StartMode>('question');
  const [title,setTitle]=useState('');
  const [goal,setGoal]=useState('');
  const [scope,setScope]=useState('');
  const [seed,setSeed]=useState('');
  const [templateId,setTemplateId]=useState('');
  const [pickedRuns,setPickedRuns]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [expanded,setExpanded]=useState('');
  const [term,setTerm]=useState('');

  async function refresh(){
    setLoading(true);
    try{
      const [p,t]=await Promise.all([fetchProjects(),fetchTemplates()]);
      setProjects(p);setTemplates(t);
    }catch(e){setError('项目加载失败：'+(e instanceof Error?e.message:String(e))+'。请确认后端已重启。');}
    finally{setLoading(false);}
  }
  useEffect(()=>{void refresh();},[]);

  const filtered=useMemo(()=>projects.filter(p=>!term.trim()||(p.title+p.goal+p.scope).includes(term.trim())),[projects,term]);

  function reset(){
    setTitle('');setGoal('');setScope('');setSeed('');setTemplateId('');setPickedRuns([]);setMode('question');
  }

  async function submit(){
    if(busy)return;
    const tpl=templates.find(t=>t.id===templateId);
    const finalTitle=(title.trim()||seed.trim()||tpl?.name||'').slice(0,80);
    if(finalTitle.length<2){setNotice('先写一个至少两个字的目标或问题。');return;}
    setBusy(true);
    try{
      // 主问题就是项目标题，不再额外塞一个重复子问题；子问题由用户自己拆
      const project=await createProject({
        title:finalTitle,
        goal:goal.trim()||(mode==='question'?seed.trim():''),
        scope:scope.trim(),
        templateId:mode==='template'&&templateId?templateId:undefined
      });
      if(mode==='material'&&pickedRuns.length){
        for(const id of pickedRuns){await attachRun(project.id,id,null);}
      }
      setOpen(false);reset();
      await refresh();
      setNotice('项目已创建。接下来先写清目标，再补充材料。');
      openProject(project.id);
    }catch(e){setNotice('创建失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setBusy(false);}
  }

  async function remove(id:string,title:string){
    if(!confirm(`删除项目「${title}」？项目内的子问题、判断记录与成果会一并删除；已保存的研究本身不会删除。`))return;
    try{await deleteProject(id);await refresh();setNotice('项目已删除；原始研究仍在探索档案中。');}
    catch(e){setNotice('删除失败：'+(e instanceof Error?e.message:String(e)));}
  }

  const selectedTemplate=templates.find(t=>t.id===templateId)||null;

  return <main className="page projects-page">
    <PageHeading kicker="PROJECTS" title="研究项目" description="一个项目就是一件待弄清的事：拆问题、攒材料、做比较、写结论。关掉页面再打开，还能接着上次继续。">
      <button className="primary" onClick={()=>{setOpen(!open);if(!open)reset();}}>{open?<X size={16}/>:<Plus size={16}/>}{open?'收起创建面板':'新建项目'}</button>
    </PageHeading>

    <div className="project-note"><Layers3 size={16}/><span>项目只保存结构与关联，不复制材料正文。已保存的研究来自真实检索，演示数据不会进入项目。</span></div>

    {open&&<section className="project-create">
      <div className="start-modes" role="tablist">
        {([{id:'question',label:'从问题开始',hint:'写下一个要弄清的问题'},{id:'material',label:'从资料开始',hint:'关联已有研究'},{id:'template',label:'从模板开始',hint:'按现成方法走'}] as {id:StartMode;label:string;hint:string}[]).map(m=>
          <button key={m.id} role="tab" aria-selected={mode===m.id} className={mode===m.id?'active':''} onClick={()=>setMode(m.id)}><strong>{m.label}</strong><small>{m.hint}</small></button>)}
      </div>

      {mode==='question'&&<div className="create-fields">
        <label>要研究的问题<input value={seed} onChange={e=>setSeed(e.target.value)} maxLength={160} placeholder="例如：为一个小团队选择知识检索方案，应该先比较什么？"/></label>
      </div>}

      {mode==='material'&&<div className="create-fields">
        <label>项目名称<input value={title} onChange={e=>setTitle(e.target.value)} maxLength={80} placeholder="例如：检索方案选型"/></label>
        <div className="pick-runs">
          <span>选择要关联的已有研究（可多选）</span>
          {history.length===0&&<p className="muted">还没有已保存的真实研究。可以先 <button className="text-button" onClick={()=>navigate('home')}>发起一次检索 <ArrowRight size={13}/></button>。</p>}
          {history.slice(0,12).map(h=><label key={h.id} className={pickedRuns.includes(h.id)?'picked':''}>
            <input type="checkbox" checked={pickedRuns.includes(h.id)} onChange={e=>setPickedRuns(e.target.checked?[...pickedRuns,h.id]:pickedRuns.filter(x=>x!==h.id))}/>
            <span>{h.query}<small>{date(h.createdAt)} · {h.count} 条摘录</small></span>
          </label>)}
        </div>
      </div>}

      {mode==='template'&&<div className="create-fields">
        <div className="template-list">{templates.map(t=><article key={t.id} className={templateId===t.id?'selected':''}>
          <button className="template-main" onClick={()=>setTemplateId(templateId===t.id?'':t.id)}>
            <span className="template-head"><strong>{t.name}</strong><span className="pill neutral">{t.artifactKind==='memo'?'决策备忘录':t.artifactKind==='outline'?'汇报大纲':t.artifactKind==='cards'?'知识卡片':'研究简报'}</span></span>
            <p>{t.task}</p>
            <small>适合：{t.audience}</small>
          </button>
          <button className="text-button" onClick={()=>setExpanded(expanded===t.id?'':t.id)}>{expanded===t.id?'收起方法':'查看方法'} {expanded===t.id?<ChevronDown size={13}/>:<ChevronRight size={13}/>}</button>
          {expanded===t.id&&<div className="template-detail">
            <div><h4>需要准备</h4><ul>{t.inputs.map(x=><li key={x}>{x}</li>)}</ul></div>
            <div><h4>流程</h4><ol>{t.steps.map(x=><li key={x}>{x}</li>)}</ol></div>
            <div><h4>验收规则</h4><ul>{t.acceptance.map(x=><li key={x}>{x}</li>)}</ul></div>
            <p className="disclaimer">模板只提供结构与验收规则，不携带其他用户的事实内容，也不会扩大权限。</p>
          </div>}
        </article>)}</div>
        {selectedTemplate&&<div className="template-selected"><Check size={15}/>已选择「{selectedTemplate.name}」：将预置 {selectedTemplate.questions.length} 个子问题与 {selectedTemplate.criteria.length} 个比较维度。</div>}
        <label>项目名称（可选）<input value={title} onChange={e=>setTitle(e.target.value)} maxLength={80} placeholder={selectedTemplate?.name||'例如：检索方案选型'}/></label>
      </div>}

      <div className="create-fields two">
        <label>目标（可选）<input value={goal} onChange={e=>setGoal(e.target.value)} maxLength={300} placeholder="这次想得到一个什么可用的结论？"/></label>
        <label>范围与不做什么（可选）<input value={scope} onChange={e=>setScope(e.target.value)} maxLength={300} placeholder="例如：只看公开材料，不做真实压测"/></label>
      </div>

      <div className="create-actions">
        <span className="muted">项目不会自动检索，也不会自动生成结论。</span>
        <button className="primary" onClick={()=>void submit()} disabled={busy}>{busy?<><LoaderCircle className="spin" size={15}/>创建中…</>:<>创建项目 <ArrowRight size={15}/></>}</button>
      </div>
    </section>}

    <div className="archive-toolbar">
      <span className="pill blue">全部项目 {projects.length}</span>
      <div className="search-field"><Search size={16}/><input value={term} onChange={e=>setTerm(e.target.value)} placeholder="搜索项目名称、目标或范围…" aria-label="搜索项目"/></div>
    </div>

    {loading&&<div className="empty-state small"><LoaderCircle className="spin" size={26}/><p>正在读取项目…</p></div>}
    {!loading&&projects.length===0&&<div className="empty-state"><ListChecks size={42}/><h2>还没有项目</h2><p>项目让一次研究可以持续下去：问题、材料、判断、成果都在同一个地方。</p><button className="primary" onClick={()=>{setOpen(true);reset();}}><Plus size={16}/>创建第一个项目</button></div>}
    {!loading&&projects.length>0&&filtered.length===0&&<div className="empty-state small"><Search size={26}/><p>没有匹配的项目。</p></div>}

    <div className="project-grid">{filtered.map(p=><article key={p.id} className="project-card">
      <button className="project-card-main" onClick={()=>openProject(p.id)}>
        <div className="project-card-top">
          <span className="project-icon"><Target size={19}/></span>
          <span className="pill neutral">{p.stage}</span>
          {p.templateId&&<span className="pill blue">模板</span>}
        </div>
        <h3>{p.title}</h3>
        <p>{p.goal||'尚未写下目标。'}</p>
        <div className="project-meta">
          <span><FileText size={13}/>{p.counts?.runs??0} 次研究</span>
          <span><Layers3 size={13}/>{p.counts?.questions??0} 个子问题</span>
          <span>{p.counts?.decisions??0} 份判断 · {p.counts?.artifacts??0} 份成果</span>
        </div>
        <div className="project-card-foot"><span><Clock size={13}/>{date(p.updatedAt)}</span><span>打开 <ArrowRight size={14}/></span></div>
      </button>
      <button className="icon-btn project-delete" aria-label={'删除项目 '+p.title} onClick={()=>void remove(p.id,p.title)}><Trash2 size={15}/></button>
    </article>)}</div>
  </main>;
}
