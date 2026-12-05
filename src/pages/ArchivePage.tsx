import React,{useState,useEffect} from 'react';
import {Plus,Search,FileText,ChevronRight,Trash2,FolderOpen,ShieldCheck,Clock,History,CheckCircle2} from 'lucide-react';
import {PageHeading} from '../components/PageHeading';
import type {ArchiveItem,ChangeLogSummary,WorksOverview} from '../types';
import {date,dateTime,changeTypeLabels} from '../utils';
import {fetchChangeLog,fetchWorks} from '../api';

type Props={
  history:ArchiveItem[];term:string;setTerm:(v:string)=>void;
  load:(id:string)=>void;remove:(id:string)=>void;
  navigate:(p:string)=>void;
};

export function ArchivePage({history,term,setTerm,load,remove,navigate}:Props){
  const [changelog,setChangelog]=useState<ChangeLogSummary|null>(null);
  const [showChangelog,setShowChangelog]=useState(false);
  const [works,setWorks]=useState<WorksOverview|null>(null);

  useEffect(()=>{fetchChangeLog().then(setChangelog).catch(()=>{});fetchWorks().then(setWorks).catch(()=>{});},[]);
  const workedIds=new Set((works?.items||[]).map(w=>w.id));

  return <main className="page archive-page">
    <PageHeading kicker="ARCHIVE" title="搜索记录" description="按搜索次数组织：每搜一次就是一条，保留问题、材料与引用。整理过的研究会被收进「研究成果」，两边不会重复。"><button className="primary" onClick={()=>navigate('home')}><Plus size={16}/>新建检索</button></PageHeading>
    <div className="archive-toolbar"><span className="pill blue">全部探索 {history.length}</span><label className="search-field"><Search size={15}/><input aria-label="搜索档案" value={term} onChange={e=>setTerm(e.target.value)} placeholder="搜索你的问题…"/></label></div>
    <div className="archive-list">{history.filter(h=>h.query.includes(term)).map(h=><article key={h.id}><button className="archive-main" onClick={()=>load(h.id)}><span className="archive-icon"><FileText size={22}/></span><div><h3>{h.query}</h3><span>{date(h.createdAt)} <i/> {h.count} 条材料主张 <i/> 知乎搜索摘要</span></div><div className="archive-end">{workedIds.has(h.id)&&<span className="pill mint"><CheckCircle2 size={12}/>已有成果</span>}<ChevronRight size={18}/></div></button><button className="icon-btn" aria-label={'删除探索 '+h.query} onClick={()=>remove(h.id)}><Trash2 size={16}/></button></article>)}</div>
    {!history.length&&<div className="empty-state"><FolderOpen size={43}/><h2>给你的好奇，留一个位置</h2><p>开始探索后，真实结果与演示记录会分别标记保存在本机。</p></div>}
    
    {/* F37 认知变更日志 */}
    <section className="changelog-section">
      <div className="section-heading"><div><h2><History size={20}/>认知变更日志</h2><p>记录探索过程中的变化和修订，保持可追溯性。</p></div><button className="text-button" onClick={()=>setShowChangelog(!showChangelog)}>{showChangelog?'收起':'展开'}日志</button></div>
      {showChangelog&&<div className="changelog-detail">
        {changelog?<><div className="changelog-stats"><span>共 {changelog.total} 条记录</span>{Object.entries(changelog.byType).map(([type,count])=><span key={type} className="pill neutral">{changeTypeLabels[type]||type}: {count}</span>)}</div>
        {changelog.latest.length>0?<div className="changelog-list">{changelog.latest.map(entry=><div key={entry.id} className="changelog-item"><span className="pill blue">{changeTypeLabels[entry.changeType]||entry.changeType}</span><p>{entry.impact}</p><small>{dateTime(entry.timestamp)}</small></div>)}</div>:<p className="muted">暂无变更记录。</p>}</>:<p className="muted">正在加载变更日志…</p>}
      </div>}
    </section>

    <div className="archive-privacy"><ShieldCheck size={17}/><span>保存在新项目自己的 SQLite 数据库中，不读取或改写启航的任何记录。</span></div>
  </main>;
}
