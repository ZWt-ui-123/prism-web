import React,{useEffect,useMemo,useRef,useState} from 'react';
import {Play,Pause,SkipBack,SkipForward,LoaderCircle,Info,ArrowRight,History,Network,AlertTriangle,Check,BookMarked,NotebookPen,FolderKanban,FileText,GraduationCap,ExternalLink,Search,GitCompareArrows,Globe,Sparkles} from 'lucide-react';
import type {Replay,ArchiveItem,ReplayEvent,WorksOverview,StudyCompare} from '../types';
import {fetchReplay,fetchWorks,compareStudies} from '../api';
import {PageHeading} from '../components/PageHeading';
import {date,truncate} from '../utils';

type Props={
  explorationId:string|null;
  history:ArchiveItem[];
  setNotice:(v:string)=>void;
  setError:(v:string)=>void;
  load:(id:string)=>void;
  navigate:(p:string)=>void;
  openReplay:(id:string)=>void;
  openProject:(id:string)=>void;
};

type Flat={phase:number;phaseName:string;event:ReplayEvent};

const workTypeMeta:Record<string,{label:string;className:string}>={
  learning:{label:'学习自检 3/3',className:'mint'},
  archived:{label:'知识库归档',className:'blue'},
  notes:{label:'冲突分析笔记',className:'lavender'},
  project:{label:'关联项目',className:'neutral'},
  artifacts:{label:'成果引用',className:'warm'}
};

/** 研究成果库：整理过的才算成果；详情内含过程回放。 */
export function ReplayPage({explorationId,history,setNotice,setError,load,navigate,openReplay,openProject}:Props){
  const [works,setWorks]=useState<WorksOverview|null>(null);
  const [replay,setReplay]=useState<Replay|null>(null);
  const [work, setWork] = useState<WorksOverview['items'][number]|null>(null);
  const [loading,setLoading]=useState(false);
  const [index,setIndex]=useState(0);
  const [playing,setPlaying]=useState(false);
  const timer=useRef<number|null>(null);
  const [compareOpen,setCompareOpen]=useState(false);
  const [aId,setAId]=useState('');
  const [bId,setBId]=useState('');
  const [compare,setCompare]=useState<StudyCompare|null>(null);
  const [compareBusy,setCompareBusy]=useState(false);

  useEffect(()=>{fetchWorks().then(setWorks).catch(e=>setError('研究成果加载失败：'+(e instanceof Error?e.message:String(e))));},[setError]);

  useEffect(()=>{
    if(!explorationId){setReplay(null);setWork(null);return;}
    setLoading(true);setReplay(null);setIndex(0);setPlaying(false);
    if(works)setWork(works.items.find(w=>w.id===explorationId)||null);
    fetchReplay(explorationId)
      .then(setReplay)
      .catch(e=>setError('回放读取失败：'+(e instanceof Error?e.message:String(e))+'。回放只读取已保存记录，请确认这条研究仍在档案中。'))
      .finally(()=>setLoading(false));
  },[explorationId,setError,works]);

  async function runCompare(){
    if(!aId||!bId||aId===bId){setNotice('请选择两次不同的研究。');return;}
    setCompareBusy(true);
    try{setCompare(await compareStudies(aId,bId));}
    catch(e){setError('对照失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setCompareBusy(false);}
  }

  const flat=useMemo<Flat[]>(()=>{
    if(!replay)return [];
    return replay.phases.flatMap((p,pi)=>p.events.map(e=>({phase:pi,phaseName:p.name,event:e})));
  },[replay]);

  useEffect(()=>{
    if(!playing)return;
    timer.current=window.setInterval(()=>{
      setIndex(i=>{
        if(i>=flat.length-1){setPlaying(false);return i;}
        return i+1;
      });
    },1600);
    return ()=>{if(timer.current)window.clearInterval(timer.current);};
  },[playing,flat.length]);

  useEffect(()=>()=>{if(timer.current)window.clearInterval(timer.current);},[]);

  /* ── 成果库列表 ── */
  if(!explorationId)return <main className="page replay-page">
    <PageHeading kicker="WORKS" title="研究成果" description="只有真正整理过的才算成果：做过学习自检、存进知识库、写过对比笔记，或关联进了项目。只搜未整理的在「搜索记录」里。">
      <button className="button secondary" disabled={history.length<2} title={history.length<2?'至少需要两次研究记录':'对照同一问题的两轮研究，看说法变了没'} onClick={()=>{if(!compareOpen&&history.length>=2){setAId(history[0].id);setBId(history[1].id);}setCompareOpen(!compareOpen);}}><GitCompareArrows size={15}/>对照两次研究</button>
      <button className="button secondary" onClick={()=>navigate('archive')}>查看搜索记录 <History size={15}/></button>
    </PageHeading>
    <div className="works-note"><Info size={15}/><span>{works?.note||'判断标准全部来自本机可验证的记录，不自动推断。'}</span></div>

    {compareOpen&&<section className="study-compare">
      <div className="sc-controls">
        <label>A<select value={aId} onChange={e=>{setAId(e.target.value);setCompare(null);}} aria-label="选择研究 A">{history.map(h=><option key={h.id} value={h.id}>{date(h.createdAt)} · {truncate(h.query,22)}</option>)}</select></label>
        <span className="sc-vs">对比</span>
        <label>B<select value={bId} onChange={e=>{setBId(e.target.value);setCompare(null);}} aria-label="选择研究 B">{history.map(h=><option key={h.id} value={h.id}>{date(h.createdAt)} · {truncate(h.query,22)}</option>)}</select></label>
        <button className="primary" onClick={()=>void runCompare()} disabled={compareBusy||!aId||!bId||aId===bId}>{compareBusy?<LoaderCircle className="spin" size={15}/>:<GitCompareArrows size={15}/>}开始对照</button>
      </div>
      {aId===bId&&<p className="muted">A 和 B 选了同一条记录，换一条吧。</p>}
      {compare&&<>
        <p className="sc-summary"><Sparkles size={14}/>{compare.summary}</p>
        <div className="sc-columns">
          <div className="sc-side"><span className="eyebrow">A · {date(compare.a.createdAt)}</span><h4>{truncate(compare.a.query,40)}</h4><p>{compare.a.claimCount} 条说法 · {compare.a.sourceCount} 份材料</p></div>
          <div className="sc-arrow"><ArrowRight size={16}/></div>
          <div className="sc-side"><span className="eyebrow">B · {date(compare.b.createdAt)}</span><h4>{truncate(compare.b.query,40)}</h4><p>{compare.b.claimCount} 条说法 · {compare.b.sourceCount} 份材料</p></div>
        </div>
        <div className="sc-domains">
          <div><h4><Globe size={13}/>两轮都用的网站（{compare.sharedDomains.length}）</h4><div className="sc-pills">{compare.sharedDomains.length?compare.sharedDomains.map(d=><span key={d} className="pill mint">{d}</span>):<span className="muted">没有重叠</span>}</div></div>
          <div><h4>只在 A 出现（{compare.onlyA.length}）</h4><div className="sc-pills">{compare.onlyA.length?compare.onlyA.map(d=><span key={d} className="pill neutral">{d}</span>):<span className="muted">无</span>}</div></div>
          <div><h4>只在 B 出现（{compare.onlyB.length}）</h4><div className="sc-pills">{compare.onlyB.length?compare.onlyB.map(d=><span key={d} className="pill warm">{d}</span>):<span className="muted">无</span>}</div></div>
        </div>
        <div className="sc-claims">
          <div><h4>两轮都在的说法（{compare.continued.length}）</h4>
            {compare.continued.length?compare.continued.map((c,i)=><div key={i} className="sc-claim"><p>{truncate(c.text,80)}</p><small>A 条件：{c.conditionA} · B 条件：{c.conditionB}{c.changed?<span className="pill warm">条件有变</span>:null}</small></div>):<p className="muted">没有文本重合的说法。</p>}
          </div>
          <div><h4>B 新增（{compare.onlyInB.length}）</h4>
            {compare.onlyInB.length?compare.onlyInB.map((t,i)=><div key={i} className="sc-claim"><p>{truncate(t,80)}</p></div>):<p className="muted">B 没有 A 之外的新说法。</p>}
          </div>
          <div><h4>只在 A 出现（{compare.onlyInA.length}）</h4>
            {compare.onlyInA.length?compare.onlyInA.map((t,i)=><div key={i} className="sc-claim"><p>{truncate(t,80)}</p></div>):<p className="muted">无。</p>}
          </div>
        </div>
        <p className="sc-note"><Info size={13}/>{compare.note}</p>
      </>}
    </section>}
    {works&&works.items.length===0&&<div className="empty-state">
      <BookMarked size={42}/>
      <h2>还没有完成的研究</h2>
      <p>单纯搜索的记录保存在「探索记录」；当你在工作台完成学习自检、归档知识库或把研究关联进项目后，它会作为成果出现在这里。</p>
      <div className="empty-actions">
        <button className="primary" onClick={()=>navigate('archive')}>打开探索记录 <ArrowRight size={15}/></button>
        <button className="button secondary" onClick={()=>navigate('home')}>开始一次研究</button>
      </div>
    </div>}
    {works&&works.items.length>0&&<div className="works-list">
      {works.items.map(w=><article key={w.id} className="work-card">
        <button className="work-main" onClick={()=>openReplay(w.id)}>
          <div className="work-badges">{w.workTypes.map(t=><span key={t} className={'pill '+(workTypeMeta[t]?.className||'neutral')}>{workTypeMeta[t]?.label||t}</span>)}</div>
          <h3>{w.query}</h3>
          <div className="work-meta">
            <span>研究于 {date(w.researchedAt)}</span><span>{w.claimCount} 条摘录</span><span>{w.sourceCount} 材料</span>
            <span>学习 {w.progress.done}/{w.progress.total}</span>
          </div>
        </button>
        <div className="work-foot">
          <button className="text-button" onClick={()=>load(w.id)}>打开工作台 <ArrowRight size={12}/></button>
          <button className="text-button" onClick={()=>openReplay(w.id)}>回放全过程 <Play size={12}/></button>
        </div>
      </article>)}
    </div>}
    {works&&<p className="disclaimer">已扫描 {works.scanned} 条本机记录，其中 {works.total} 条有整理产物。回放不重新检索、不调用模型。</p>}
  </main>;

  if(loading)return <main className="page replay-page"><div className="empty-state small"><LoaderCircle className="spin" size={28}/><p>正在读取已保存记录…</p></div></main>;
  if(!replay)return <main className="page replay-page"><PageHeading kicker="WORKS" title="无法回放" description="这条研究可能已被删除，或从未保存成功。"/><button className="primary" onClick={()=>navigate('archive')}>返回探索记录</button></main>;

  const current=flat[index];
  const pct=flat.length?Math.round(((index+1)/flat.length)*100):0;

  return <main className="page replay-page">
    <div className="replay-head">
      <div>
        <span className="eyebrow">WORKS / 研究成果</span>
        <h1>{replay.query}</h1>
        <div className="replay-meta">
          <span className="pill warm">历史回放 · 不再调用模型</span>
          <span>{replay.mode==='live'?'真实检索记录':'演示记录'}</span>
          <span>研究于 {date(replay.recordedAt)}</span>
          <span>{replay.totals.claims} 条摘录 · {replay.totals.sources} 条材料</span>
        </div>
      </div>
      <div className="replay-head-actions">
        <button className="button secondary" onClick={()=>load(replay.explorationId)}>打开工作台 <ArrowRight size={14}/></button>
        <button className="button secondary" onClick={()=>openReplay('')}>返回成果列表</button>
      </div>
    </div>

    {work&&<div className="work-detail">
      <h3><Check size={15}/>这项研究的产物</h3>
      <div className="work-detail-grid">
        <div className={'work-detail-item '+(work.progress.done===3?'on':'')}><GraduationCap size={16}/><div><strong>学习自检</strong><small>{work.progress.done}/{work.progress.total} 步完成</small></div></div>
        <div className={'work-detail-item '+(work.archives?'on':'')}><BookMarked size={16}/><div><strong>知识库归档</strong><small>{work.archives} 份文档</small></div></div>
        <div className={'work-detail-item '+(work.notes?'on':'')}><NotebookPen size={16}/><div><strong>冲突分析笔记</strong><small>{work.notes} 条</small></div></div>
        <div className={'work-detail-item '+(work.projects?'on':'')}><FolderKanban size={16}/><div><strong>关联项目</strong><small>{work.projects} 个</small></div></div>
        <div className={'work-detail-item '+(work.artifacts?'on':'')}><FileText size={16}/><div><strong>成果引用</strong><small>{work.artifacts} 处</small></div></div>
      </div>
    </div>}

    <p className="replay-note"><Info size={14}/>{replay.note}</p>

    <div className="replay-stage">
      <aside className="replay-phases">
        <h3>阶段</h3>
        {replay.phases.map((p,pi)=>{
          const first=flat.findIndex(f=>f.phase===pi);
          const count=p.events.length;
          const active=current?.phase===pi;
          return <div key={p.name} className={'replay-phase '+(active?'active':'')+(pi<current?.phase?' done':'')}>
            <button onClick={()=>{setIndex(first);setPlaying(false);}}><span className="phase-dot"/><strong>{p.name}</strong><small>{count} 个事件</small></button>
            {active&&<div className="phase-events">{p.events.map((e,ei)=>{const global=first+ei;return <button key={ei} className={'phase-event '+(global===index?'current':'')} onClick={()=>{setIndex(global);setPlaying(false);}}>{e.status==='failed'?<AlertTriangle size={12}/>:e.status==='unknown'?<Info size={12}/>:<Check size={12}/>}<span>{e.title}</span></button>;})}</div>}
          </div>;
        })}
      </aside>

      <section className="replay-current">
        <div className="current-label">{current?.phaseName} · 第 {index+1}/{flat.length} 个事件</div>
        <h2>{current?.event.title}</h2>
        <p className={'current-detail '+(current?.event.status==='failed'?'is-failed':'')}>{current?.event.detail}</p>
        <div className="replay-progress"><div className="replay-bar"><span style={{width:`${pct}%`}}/></div><small>{pct}%</small></div>
        <div className="replay-controls">
          <button className="icon-btn" aria-label="上一个事件" onClick={()=>{setIndex(Math.max(0,index-1));setPlaying(false);}}><SkipBack size={18}/></button>
          <button className="primary replay-play" onClick={()=>{if(index>=flat.length-1)setIndex(0);setPlaying(!playing);}}>{playing?<><Pause size={16}/>暂停</>:<><Play size={16}/>播放</>}</button>
          <button className="icon-btn" aria-label="下一个事件" onClick={()=>{setIndex(Math.min(flat.length-1,index+1));setPlaying(false);}}><SkipForward size={18}/></button>
          <span className="muted">回放不是实时执行；暂停不会中断任何后台任务。</span>
        </div>
        <div className="replay-key">
          <span><i className="key-ok"/>已记录</span><span><i className="key-fail"/>失败/未执行</span><span><i className="key-unknown"/>未记录</span>
        </div>
      </section>

      <aside className="replay-side">
        <h3><Network size={15}/>记录范围</h3>
        <div className="replay-totals">
          <div><strong>{replay.totals.phases}</strong><span>阶段</span></div>
          <div><strong>{replay.totals.events}</strong><span>事件</span></div>
          <div><strong>{replay.totals.failures}</strong><span>失败分支</span></div>
        </div>
        <h3><Info size={15}/>怎么读这份回放</h3>
        <ul className="replay-hints">
          <li>事件按已保存顺序展开；记录没有逐事件时间戳，因此不展示精确耗时。</li>
          <li>失败分支会明确出现，不会被自动补齐或换成本地示例。</li>
          <li>「引用已校验」只表示片段存在于摘要，不代表事实正确。</li>
          <li>回放不产生费用，也不会重新写入研究记录。</li>
        </ul>
        {history.length>0&&<button className="button secondary" onClick={()=>openReplay('')}><Search size={14}/>返回成果列表</button>}
      </aside>
    </div>
  </main>;
}
