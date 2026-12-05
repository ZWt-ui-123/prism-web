import React,{useEffect,useMemo,useState} from 'react';
import {FileText,Search,Download,ArrowRight,LoaderCircle,Info,ExternalLink,ChevronRight} from 'lucide-react';
import {PageHeading} from '../components/PageHeading';
import type {Artifact,ArtifactSummary} from '../types';
import {fetchArtifacts,fetchArtifact,apiUrl} from '../api';
import {dateTime} from '../utils';

const kindNames:Record<string,string>={brief:'研究简报',memo:'决策备忘录',outline:'汇报大纲',faq:'问题提纲',cards:'知识卡片'};

type Props={
  navigate:(p:string)=>void;
  openProject:(id:string)=>void;
  setError:(v:string)=>void;
};

export function ArtifactsPage({navigate,openProject,setError}:Props){
  const [items,setItems]=useState<ArtifactSummary[]>([]);
  const [loading,setLoading]=useState(true);
  const [term,setTerm]=useState('');
  const [kind,setKind]=useState('all');
  const [preview,setPreview]=useState<Artifact|null>(null);
  const [busy,setBusy]=useState(false);

  useEffect(()=>{
    fetchArtifacts().then(setItems).catch(e=>setError('成果加载失败：'+(e instanceof Error?e.message:String(e)))).finally(()=>setLoading(false));
  },[setError]);

  const filtered=useMemo(()=>items.filter(a=>(kind==='all'||a.kind===kind)&&(!term.trim()||(a.title+a.projectTitle).includes(term.trim()))),[items,kind,term]);

  async function open(id:string){
    setBusy(true);
    try{setPreview(await fetchArtifact(id));}
    catch(e){setError('打开成果失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setBusy(false);}
  }

  return <main className="page artifacts-page">
    <PageHeading kicker="ARTIFACTS" title="报告工坊" description="把项目里的材料整理成可以交出去的东西：简报、备忘录、大纲。每句话都带着出处，可编辑、可导出。原始分析在「材料研读」，整理过的研究在「研究成果」。">
      <button className="button secondary" onClick={()=>navigate('projects')}>从项目生成 <ArrowRight size={15}/></button>
    </PageHeading>

    <div className="artifact-filter">
      <div className="search-field"><Search size={16}/><input value={term} onChange={e=>setTerm(e.target.value)} placeholder="搜索成果或项目…" aria-label="搜索成果"/></div>
      <div className="kind-chips">{['all','brief','memo','outline','faq','cards'].map(k=><button key={k} className={kind===k?'active':''} onClick={()=>setKind(k)}>{k==='all'?'全部':kindNames[k]}</button>)}</div>
    </div>

    {loading&&<div className="empty-state small"><LoaderCircle className="spin" size={26}/><p>正在读取成果…</p></div>}
    {!loading&&items.length===0&&<div className="empty-state"><FileText size={42}/><h2>还没有成果</h2><p>成果来自项目里已保存的材料。先建立项目、关联真实研究，再生成第一份。</p><div className="empty-actions"><button className="primary" onClick={()=>navigate('projects')}>打开项目</button><button className="button secondary" onClick={()=>navigate('experience')}>先看一个体验示例</button></div></div>}
    {!loading&&items.length>0&&filtered.length===0&&<div className="empty-state small"><Search size={26}/><p>没有匹配的成果。</p></div>}

    <div className="artifact-grid">{filtered.map(a=><article key={a.id} className="artifact-card">
      <button className="artifact-main" onClick={()=>void open(a.id)}>
        <div className="artifact-top"><span className="pill blue">{kindNames[a.kind]||a.kind}</span><span className="muted">{dateTime(a.updatedAt)}</span></div>
        <h3>{a.title}</h3>
        <p>{a.projectTitle}</p>
        <div className="artifact-meta"><span>{a.sections} 个小节</span><span>{a.citations} 条引用</span></div>
      </button>
      <div className="artifact-foot">
        <button className="text-button" onClick={()=>openProject(a.projectId)}>所属项目 <ArrowRight size={12}/></button>
        <button className="text-button" onClick={()=>window.location.assign(apiUrl('/api/artifacts/'+a.id+'/export'))}><Download size={12}/>导出</button>
      </div>
    </article>)}</div>

    {busy&&<div className="empty-state small"><LoaderCircle className="spin" size={24}/></div>}

    {preview&&<div className="artifact-preview">
      <div className="section-heading"><div><h2>{preview.title}</h2><p>{preview.note}</p></div><button className="button secondary" onClick={()=>setPreview(null)}>关闭预览</button></div>
      <div className="preview-sections">{preview.sections.map(s=><div key={s.id} className="preview-section"><h3>{s.heading}</h3><pre>{s.body}</pre></div>)}</div>
      {preview.citations.length>0&&<div className="preview-citations"><h4><Info size={15}/>引用</h4>{preview.citations.map(c=><div key={c.n} className="citation-row"><span className="citation-n">{c.n}</span><div><strong>{c.source?.title||'来源缺失'}</strong><p>“{c.quote.slice(0,100)}…”</p></div>{c.source?.url&&<a href={c.source.url} target="_blank" rel="noreferrer noopener">原文 <ExternalLink size={12}/></a>}</div>)}</div>}
      <button className="text-button" onClick={()=>openProject(preview.projectId)}>打开所属项目继续编辑 <ChevronRight size={13}/></button>
    </div>}
  </main>;
}
