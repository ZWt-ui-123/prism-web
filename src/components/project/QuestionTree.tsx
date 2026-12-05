import React,{useState} from 'react';
import {Plus,Trash2,ChevronRight,ChevronDown,Link2,ArrowRight,Info,LoaderCircle} from 'lucide-react';
import type {Project,ProjectOverview} from '../../types';
import {addQuestion,updateQuestion,deleteQuestion,attachRun,detachRun} from '../../api';

const statusLabels:Record<string,string>={open:'未开始',in_progress:'进行中',answered:'已回答',parked:'暂缓'};

type Props={
  project:Project;
  overview:ProjectOverview|null;
  onRefresh:()=>Promise<void>;
  setNotice:(v:string)=>void;
  openReplay:(id:string)=>void;
};

export function QuestionTree({project,overview,onRefresh,setNotice,openReplay}:Props){
  const [drafts,setDrafts]=useState<Record<string,string>>({});
  const [busy,setBusy]=useState(false);
  const [attachFor,setAttachFor]=useState<string|null>(null);
  const [expanded,setExpanded]=useState<Record<string,boolean>>({});
  const [noteFor,setNoteFor]=useState<string|null>(null);
  const [noteText,setNoteText]=useState('');

  const roots=project.questions.filter(q=>!q.parentId);
  const childrenOf=(id:string)=>project.questions.filter(q=>q.parentId===id);
  const runsOf=(id:string)=>project.runs.filter(r=>r.questionId===id);

  async function run(action:()=>Promise<unknown>,message?:string){
    if(busy)return;
    setBusy(true);
    try{await action();await onRefresh();if(message)setNotice(message);}
    catch(e){setNotice('操作失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setBusy(false);}
  }

  async function add(parentId:string|null){
    const key=parentId||'root';
    const value=(drafts[key]||'').trim();
    if(value.length<2){setNotice('子问题至少两个字。');return;}
    await run(()=>addQuestion(project.id,value,parentId),'子问题已加入；它不会自动发起检索。');
    setDrafts({...drafts,[key]:''});
  }

  function renderQuestion(q:Project['questions'][number],depth:number){
    const attached=runsOf(q.id);
    const kids=childrenOf(q.id);
    const open=expanded[q.id]??true;
    return <div key={q.id} className={'q-node depth-'+depth}>
      <div className="q-row">
        {kids.length>0?<button className="q-toggle" aria-label="展开子问题" onClick={()=>setExpanded({...expanded,[q.id]:!open})}>{open?<ChevronDown size={14}/>:<ChevronRight size={14}/>}</button>:<span className="q-toggle-placeholder"/>}
        <div className="q-body">
          <div className="q-title"><strong>{q.label}</strong><span className={'pill '+(q.status==='answered'?'mint':q.status==='in_progress'?'blue':'neutral')}>{statusLabels[q.status]||q.status}</span></div>
          <div className="q-meta">
            <span>{attached.length?`已关联 ${attached.length} 次研究`:'还没有关联研究'}</span>
            {attached.map(r=>{
              const run=overview?.project.runs.find(x=>x.explorationId===r.explorationId);
              return <button key={r.explorationId} className="text-button" onClick={()=>openReplay(r.explorationId)} title="打开这项研究的回放">{run?.query?run.query.slice(0,18):r.explorationId.slice(0,8)} <ArrowRight size={12}/></button>;
            })}
          </div>
          {q.note&&<p className="q-note">{q.note}</p>}
        </div>
        <div className="q-actions">
          <select aria-label={'问题状态 '+q.label} value={q.status} onChange={e=>void run(()=>updateQuestion(project.id,q.id,{status:e.target.value}))}>
            {Object.entries(statusLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}
          </select>
          <button className="icon-btn" title="关联已有研究" aria-label="关联已有研究" onClick={()=>setAttachFor(attachFor===q.id?null:q.id)}><Link2 size={15}/></button>
          <button className="icon-btn" title="添加备注" aria-label="添加备注" onClick={()=>{setNoteFor(noteFor===q.id?null:q.id);setNoteText(q.note);}}><Info size={15}/></button>
          <button className="icon-btn" title="删除子问题" aria-label={'删除子问题 '+q.label} onClick={()=>{if(confirm('删除这个子问题？其下级问题会上移，关联的研究本身不会删除。'))void run(()=>deleteQuestion(project.id,q.id));}}><Trash2 size={15}/></button>
        </div>
      </div>

      {noteFor===q.id&&<div className="q-note-editor">
        <textarea value={noteText} onChange={e=>setNoteText(e.target.value)} rows={3} maxLength={600} placeholder="记录这个问题目前的判断、疑点或下一步。"/>
        <div><button className="button secondary" onClick={()=>setNoteFor(null)}>取消</button><button className="primary" onClick={()=>void run(async()=>{await updateQuestion(project.id,q.id,{note:noteText});setNoteFor(null);})}>保存备注</button></div>
      </div>}

      {attachFor===q.id&&<div className="q-attach">
        {project.runs.length===0&&<p className="muted">项目里还没有研究。先在「资料与轮次」中补充一次真实检索。</p>}
        {project.runs.map(r=>{
          const meta=overview?.project.runs.find(x=>x.explorationId===r.explorationId);
          return <div key={r.explorationId} className="q-attach-row">
            <span>{meta?.query||r.explorationId.slice(0,8)}<small>{meta?.claimCount??0} 条摘录</small></span>
            {r.questionId===q.id
              ?<button className="text-button" onClick={()=>void run(()=>detachRun(project.id,r.explorationId),'已取消该问题与研究的关联。')}>取消关联</button>
              :<button className="text-button" onClick={()=>void run(()=>attachRun(project.id,r.explorationId,q.id),'已挂到这个子问题下。')}>挂到此问题</button>}
          </div>;
        })}
      </div>}

      {open&&kids.map(k=>renderQuestion(k,depth+1))}
      <div className="q-add-child">
        <input value={drafts[q.id]||''} onChange={e=>setDrafts({...drafts,[q.id]:e.target.value})} maxLength={160} placeholder={depth===0?'为这个子问题再拆一层…':'继续拆分…'} aria-label={'新增子问题到 '+q.label}/>
        <button className="text-button" disabled={busy} onClick={()=>void add(q.id)}><Plus size={13}/>添加</button>
      </div>
    </div>;
  }

  return <section className="question-tree">
    <div className="section-heading"><div><h2>问题树</h2><p>把大问题拆成可以检索、可以回答的子问题。拆分不会自动发起检索。</p></div><span className="pill neutral">{project.questions.length} 个问题</span></div>
    <div className="q-root">
      <div className="q-root-head"><span className="q-root-dot"/><strong>{project.title}</strong><small>{project.goal||'目标尚未填写'}</small></div>
      {roots.length===0&&<p className="muted q-empty">还没有子问题。先问自己：要回答主问题，必须先弄清哪几件事？</p>}
      {roots.map(q=>renderQuestion(q,0))}
      <div className="q-add-root">
        <input value={drafts.root||''} onChange={e=>setDrafts({...drafts,root:e.target.value})} maxLength={160} placeholder="新增一个子问题，例如：哪些约束是不能妥协的？" aria-label="新增顶层子问题"/>
        <button className="primary" disabled={busy} onClick={()=>void add(null)}>{busy?<LoaderCircle className="spin" size={15}/>:<Plus size={15}/>}添加子问题</button>
      </div>
    </div>
    <p className="disclaimer">状态由你手动更新，系统不会根据材料数量自动判断「已回答」。</p>
  </section>;
}
