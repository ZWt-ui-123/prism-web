import React,{useEffect,useState} from 'react';
import {FileText,Send,Save,Trash2,Download,LoaderCircle,Info,ExternalLink,ChevronRight} from 'lucide-react';
import type {Artifact,PendingArtifact} from '../../types';
import {createArtifact,fetchArtifact,updateArtifact,deleteArtifact,fetchPendingArtifacts,reviewArtifact,publishArtifact,apiUrl} from '../../api';

type Props={
  projectId:string;
  artifacts:{id:string;kind:string;title:string;updatedAt:string}[];
  setNotice:(v:string)=>void;
  onRefresh:()=>Promise<void>;
};

const kinds=[
  {id:'brief',name:'研究简报',hint:'问题、材料、发现、缺口与下一步'},
  {id:'memo',name:'决策备忘录',hint:'备选方案、硬约束、评估与翻转条件'},
  {id:'outline',name:'汇报大纲',hint:'按讲述顺序组织，保留引用'},
  {id:'faq',name:'问题提纲',hint:'准备答疑与追问'},
  {id:'cards',name:'知识卡片',hint:'按条件整理的可复习卡片'}
];

export function Studio({projectId,artifacts,setNotice,onRefresh}:Props){
  const [kind,setKind]=useState('brief');
  const [artifact,setArtifact]=useState<Artifact|null>(null);
  const [pending,setPending]=useState<PendingArtifact[]>([]);
  const [busy,setBusy]=useState(false);
  const labels:Record<string,string>={draft:'草稿',pending:'待审',approved:'已通过',rejected:'已驳回',published:'已发布'};

  useEffect(()=>{
    void fetchPendingArtifacts().then(setPending).catch(()=>setPending([]));
  },[]);

  async function transition(to:string,reason=''){
    if(!artifact)return;
    setBusy(true);
    try{
      const next=await reviewArtifact(artifact.id,{to,expectedVersion:artifact.review?.version??0,reason});
      setArtifact(next);await onRefresh();await fetchPendingArtifacts().then(setPending);
      setNotice(`审核状态已更新为「${labels[to]||to}」。AI 草稿与人工结论已分开记录。`);
    }catch(e){
      const message=e instanceof Error?e.message:String(e);
      setNotice('审核失败：'+message);
      if(/版本|刷新|已被他人更新/.test(message)&&artifact){
        try{setArtifact(await fetchArtifact(artifact.id));}catch{/* 保留原提示 */}
      }
    }finally{setBusy(false);}
  }

  async function publish(){
    if(!artifact)return;
    setBusy(true);
    try{
      const result=await publishArtifact(artifact.id,{idempotencyKey:crypto.randomUUID()});
      if(result.artifact)setArtifact(result.artifact);
      setNotice(result.status==='pending_external'
        ?'已生成本地发布回执，但尚未配置外部发布适配器；不会冒充已发布。'
        :result.status==='unknown'
          ?'外部发布结果未知，已安全登记；请用同一幂等键显式核对，不自动重试。'
          :'发布回执已确认。');
      await onRefresh();
    }catch(e){setNotice('发布失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setBusy(false);}
  }

  async function generate(){
    setBusy(true);
    try{
      const a=await createArtifact(projectId,kind);
      setArtifact(a);await onRefresh();
      setNotice('成果已按当前证据生成。引用编号指向本项目数据；发布前请逐条核对。');
    }catch(e){setNotice('生成失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setBusy(false);}
  }

  async function open(id:string){
    setBusy(true);
    try{setArtifact(await fetchArtifact(id));}
    catch(e){setNotice('打开失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setBusy(false);}
  }

  async function save(){
    if(!artifact)return;
    setBusy(true);
    try{
      const saved=await updateArtifact(artifact.id,{title:artifact.title,sections:artifact.sections});
      setArtifact(saved);await onRefresh();setNotice('成果已保存。引用列表不会因正文修改而自动变化，请自行核对。');
    }catch(e){setNotice('保存失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setBusy(false);}
  }

  return <section className="studio">
    <div className="section-heading"><div><h2>成果工作室</h2><p>同一套证据生成不同交付物，引用编号始终指向同一批材料。</p></div><span className="pill neutral">{artifacts.length} 份成果</span></div>

    <div className="studio-generate">
      <div className="studio-kinds">{kinds.map(k=><button key={k.id} className={kind===k.id?'active':''} onClick={()=>setKind(k.id)}><strong>{k.name}</strong><small>{k.hint}</small></button>)}</div>
      <button className="primary" onClick={()=>void generate()} disabled={busy}>{busy?<LoaderCircle className="spin" size={15}/>:<FileText size={15}/>}按当前证据生成</button>
    </div>
    <p className="disclaimer"><Info size={13}/>生成是规则整理，不是模型代写。没有材料时只会得到结构，不会补造结论。生成前请确认项目已关联真实研究。</p>

    {pending.length>0&&<div className="review-queue">
      <strong>待审队列（{pending.length}）</strong>
      {pending.map(p=><button key={p.id} className="review-queue-item" onClick={()=>void open(p.id)}>
        <span>{p.title}<small>{p.projectId} · 版本 {p.version}</small></span><ChevronRight size={14}/>
      </button>)}
    </div>}

    {artifacts.length>0&&<div className="studio-list">{artifacts.map(a=><button key={a.id} className={'studio-list-item '+(artifact?.id===a.id?'active':'')} onClick={()=>void open(a.id)}>
      <span><strong>{a.title}</strong><small>{kinds.find(k=>k.id===a.kind)?.name||a.kind} · {new Date(a.updatedAt).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</small></span>
      <ChevronRight size={14}/>
    </button>)}</div>}

    {artifact&&<div className="studio-editor">
      <div className="studio-editor-head">
        <label>标题<input value={artifact.title} onChange={e=>setArtifact({...artifact,title:e.target.value})} maxLength={160}/></label>
        <div>
          <button className="button secondary" onClick={()=>void save()} disabled={busy}><Save size={15}/>保存</button>
          <button className="button secondary" onClick={()=>window.location.assign(apiUrl('/api/artifacts/'+artifact.id+'/export'))}><Download size={15}/>导出 Markdown</button>
          <button className="icon-btn" aria-label="删除成果" onClick={async()=>{if(!confirm('删除这份成果？已保存的正文会一起删除，素材研究不受影响。'))return;try{await deleteArtifact(artifact.id);setArtifact(null);await onRefresh();setNotice('成果已删除。');}catch(e){setNotice('删除失败：'+(e instanceof Error?e.message:String(e)));}}}><Trash2 size={15}/></button>
        </div>
      </div>
      <div className="review-status">
        <span className="pill neutral">状态：{labels[artifact.review?.status||'draft']||'草稿'} · v{artifact.review?.version??0}</span>
        <span>{artifact.provenance?.reviewedBy?`已人工确认：${artifact.provenance.reviewedBy}`:'模型/规则生成 · 未人工核验'}</span>
        <span className="review-actions">
          {(artifact.review?.status||'draft')==='draft'&&<button className="button secondary" disabled={busy} onClick={()=>void transition('pending')}>送审</button>}
          {artifact.review?.status==='pending'&&<>
            <button className="primary" disabled={busy} onClick={()=>void transition('approved','人工核对引用与结论')}>通过</button>
            <button className="button secondary" disabled={busy} onClick={()=>void transition('rejected',window.prompt('驳回理由')||'需补充依据')}>驳回</button>
          </>}
          {artifact.review?.status==='approved'&&<button className="primary" disabled={busy} onClick={()=>void publish()}>登记发布回执</button>}
        </span>
      </div>
      <p className="studio-note">{artifact.note}</p>

      <div className="studio-sections">{artifact.sections.map((s,i)=><div key={s.id} className="studio-section">
        <input className="studio-heading" value={s.heading} aria-label={'小节标题 '+(i+1)} onChange={e=>setArtifact({...artifact,sections:artifact.sections.map((x,j)=>j===i?{...x,heading:e.target.value}:x)})} maxLength={120}/>
        <textarea rows={Math.min(14,Math.max(4,s.body.split('\n').length+1))} value={s.body} aria-label={'小节正文 '+(i+1)} onChange={e=>setArtifact({...artifact,sections:artifact.sections.map((x,j)=>j===i?{...x,body:e.target.value}:x)})}/>
      </div>)}</div>

      {artifact.citations.length>0&&<div className="studio-citations">
        <h4><Send size={15}/>引用来源（{artifact.citations.length}）</h4>
        {artifact.citations.map(c=><div key={c.n} className="citation-row">
          <span className="citation-n">{c.n}</span>
          <div><strong>{c.source?.title||'来源记录缺失'}</strong><p>“{c.quote.slice(0,120)}{c.quote.length>120?'…':''}”</p><small>适用条件：{c.condition||'未明确'} · 引用只证明片段存在</small></div>
          {c.source?.url&&<a href={c.source.url} target="_blank" rel="noreferrer noopener">原文 <ExternalLink size={12}/></a>}
        </div>)}
      </div>}
    </div>}
  </section>;
}
