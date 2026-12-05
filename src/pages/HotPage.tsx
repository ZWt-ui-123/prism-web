import React,{useState,useEffect} from 'react';
import {Flame,RefreshCw,ExternalLink,ArrowRight,ChevronRight,Lightbulb,Search,LoaderCircle,Plus,X} from 'lucide-react';
import {PageHeading} from '../components/PageHeading';
import type {HotTopic,HotTopicDetail,RecommendedQuestion,Interest} from '../types';
import {fetchHotTopics,fetchHotTopicDetail,fetchRecommendedQuestions,fetchInterests,addInterest,removeInterest,api,json} from '../api';

type Props={
  setNotice:(v:string)=>void;
  setQuery:(v:string)=>void;
  navigate:(p:string)=>void;
  setError:(v:string)=>void;
};

export function HotPage({setNotice,setQuery,navigate,setError}:Props){
  const [tab,setTab]=useState<'hot'|'recommend'>('hot');

  // 热榜
  const [topics,setTopics]=useState<HotTopic[]>([]);
  const [loading,setLoading]=useState(false);
  const [error,setLocalError]=useState('');
  const [fetchedAt,setFetchedAt]=useState('');
  const [detail,setDetail]=useState<HotTopicDetail|null>(null);
  const [detailLoading,setDetailLoading]=useState(false);
  const [activeRank,setActiveRank]=useState<number|null>(null);

  // 个性化发现：关注主题 + 相关度排序（本地匹配，不额外调用平台）
  const [interests,setInterests]=useState<Interest[]>([]);
  const [newTopic,setNewTopic]=useState('');
  const [personalSort,setPersonalSort]=useState(false);

  // 问题推荐
  const [recQuery,setRecQuery]=useState('');
  const [recs,setRecs]=useState<RecommendedQuestion[]>([]);
  const [recLoading,setRecLoading]=useState(false);
  const [recError,setRecError]=useState('');

  const load=async()=>{
    setLoading(true);setLocalError('');
    try{
      const list=await fetchHotTopics();
      setTopics(list);
      setFetchedAt(new Date().toLocaleString('zh-CN'));
    }catch(e){
      setTopics([]);
      setLocalError(e instanceof Error?e.message:String(e));
    }finally{setLoading(false);}
  };

  useEffect(()=>{void load();void fetchInterests().then(setInterests).catch(()=>{});},[]);

  const activeTopics=interests.filter(i=>i.active).map(i=>i.topic);

  async function toggleInterest(item:Interest){
    try{
      const r=await api<{id:string;active:boolean}>('/interests/toggle',json({id:item.id}));
      setInterests(prev=>prev.map(x=>x.id===item.id?{...x,active:r.active}:x));
    }catch(e){setNotice('切换失败：'+(e instanceof Error?e.message:String(e)));}
  }

  const matchScore=(title:string)=>activeTopics.reduce((sum,t)=>sum+(title.toLowerCase().includes(t.toLowerCase())?1:0),0);
  const displayTopics=personalSort&&activeTopics.length
    ?[...topics].sort((a,b)=>matchScore(b.title)-matchScore(a.title))
    :topics;

  const openDetail=async(rank:number)=>{
    if(activeRank===rank&&detail){setDetail(null);setActiveRank(null);return;}
    setActiveRank(rank);setDetailLoading(true);setDetail(null);
    try{setDetail(await fetchHotTopicDetail(rank));}
    catch(e){setError('读取热点材料失败：'+(e instanceof Error?e.message:String(e)));setActiveRank(null);}
    finally{setDetailLoading(false);}
  };

  const recommend=async(topic?:string)=>{
    setRecLoading(true);setRecError('');
    try{setRecs(await fetchRecommendedQuestions(topic,10));}
    catch(e){setRecs([]);setRecError(e instanceof Error?e.message:String(e));}
    finally{setRecLoading(false);}
  };

  const research=(title:string)=>{
    setQuery(title);
    navigate('home');
    setNotice('已把该问题填入研究输入框，确认检索策略后点击创建研究。');
  };

  return <main className="page hot-page">
    <PageHeading kicker="DISCOVER" title="发现真实问题" description="热榜来自平台实时返回；推荐问题来自账号画像或你给的主题。两者都不补造热度分或预设视角。">
      <button className="button secondary" onClick={()=>void (tab==='hot'?load():recommend(recQuery||undefined))} disabled={loading||recLoading}>
        <RefreshCw size={15}/>{loading||recLoading?'读取中…':tab==='hot'?'刷新榜单':'重新推荐'}
      </button>
    </PageHeading>

    <div className="discover-tabs">
      <button className={tab==='hot'?'active':''} onClick={()=>setTab('hot')}><Flame size={15}/>知乎热榜</button>
      <button className={tab==='recommend'?'active':''} onClick={()=>{setTab('recommend');if(!recs.length)void recommend();}}><Lightbulb size={15}/>推荐问题</button>
    </div>

    {tab==='hot'&&<>
      <div className="interests-panel">
        <div className="interests-head">
          <h4><Lightbulb size={14}/>我的关注</h4>
          <label className="personal-sort"><input type="checkbox" checked={personalSort} onChange={e=>setPersonalSort(e.target.checked)} disabled={!activeTopics.length}/>按关注相关度排序</label>
        </div>
        <p className="muted">添加关注后，热榜中与关注主题匹配的问题会标记并可优先排列。匹配在你的本机完成，不影响平台请求。</p>
        <div className="interests-add">
          <input value={newTopic} onChange={e=>setNewTopic(e.target.value)} placeholder="添加关注主题，例如：本地模型部署" aria-label="添加关注主题" maxLength={40}
            onKeyDown={e=>{if(e.key==='Enter'&&newTopic.trim()){void addInterest(newTopic.trim()).then(i=>{setInterests(prev=>[i,...prev]);setNewTopic('');}).catch(e2=>setNotice('添加失败：'+(e2 instanceof Error?e2.message:String(e2))));}}}/>
          <button className="button secondary" onClick={()=>{
            if(!newTopic.trim()){setNotice('先输入关注主题。');return;}
            void addInterest(newTopic.trim()).then(i=>{setInterests(prev=>[i,...prev]);setNewTopic('');}).catch(e2=>setNotice('添加失败：'+(e2 instanceof Error?e2.message:String(e2))));
          }}><Plus size={13}/>添加</button>
        </div>
        <div className="interests-list">{interests.map(i=><span key={i.id} className={'interest-chip '+(i.active?'':'off')}><button className="interest-toggle" onClick={()=>void toggleInterest(i)} title={i.active?'点击暂停匹配':'点击恢复匹配'}>{i.topic}</button><button className="interest-remove" aria-label={'删除关注 '+i.topic} onClick={()=>void removeInterest(i.id).then(()=>setInterests(prev=>prev.filter(x=>x.id!==i.id)))}><X size={11}/></button></span>)}</div>
      </div>
      {error&&<div className="empty-state small"><Flame size={30}/><h2>热榜暂时不可用</h2><p>{error}</p><button className="button secondary" onClick={()=>void load()}>重试</button></div>}
      {!error&&!loading&&topics.length===0&&<div className="empty-state small"><Flame size={30}/><h2>当前没有返回榜单条目</h2><p>平台可能暂时无数据或额度不足。可以稍后刷新。</p></div>}
      {!error&&(loading||topics.length>0)&&<div className="hot-list">
        {loading&&!topics.length&&<p className="muted">正在读取知乎热榜…</p>}
        {displayTopics.map(t=>{const matches=matchScore(t.title);return <article key={t.id} className="hot-row">
          <span className="hot-rank">{String(t.rank).padStart(2,'0')}</span>
          <div className="hot-body">
            <h3>{t.title}{personalSort&&matches>0&&<span className="pill warm personal-match">匹配 {matches} 个关注</span>}</h3>
            {t.summary&&<p>{t.summary}</p>}
            <div className="hot-meta">
              <span>{t.retrievedAt?`获取于 ${new Date(t.retrievedAt).toLocaleString('zh-CN')}`:''}</span>
              {t.url&&<a href={t.url} target="_blank" rel="noreferrer noopener">原问题 <ExternalLink size={12}/></a>}
            </div>
            <div className="hot-actions">
              <button className="text-button" onClick={()=>void openDetail(t.rank)}>{activeRank===t.rank?'收起材料':'查看真实材料'} <ChevronRight size={13}/></button>
              <button className="text-button" onClick={()=>research(t.title)}>以此创建研究 <ArrowRight size={13}/></button>
            </div>
            {activeRank===t.rank&&<div className="hot-material">
              {detailLoading&&<p className="muted">正在读取该问题下的回答摘要…</p>}
              {detail&&<>
                <p className="disclaimer">{detail.note}</p>
                {detail.materials&&detail.materials.length>0
                  ?<div className="hot-material-list">{detail.materials.map(m=><div key={m.id}
                      className="hot-material-item"
                      role="button" tabIndex={0}
                      aria-label="查看这条材料的原文"
                      onClick={()=>{if(m.url)window.open(m.url,'_blank','noreferrer noopener');else setNotice('这条材料没有可用的原文链接。');}}
                      onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();if(m.url)window.open(m.url,'_blank','noreferrer noopener');else setNotice('这条材料没有可用的原文链接。');}}}
                    >
                      <strong>{m.author}</strong>
                      <p>{m.text.length>220?m.text.slice(0,220)+'…':m.text}</p>
                      {m.url&&<a href={m.url} target="_blank" rel="noreferrer noopener" onClick={e=>e.stopPropagation()}>查看原文 <ExternalLink size={11}/></a>}
                    </div>)}</div>
                  :<p className="muted">本次没有读取到可用回答摘要，仅保留平台返回的标题与摘要。</p>}
                {detail.coverage&&<small className="muted">原始 {detail.coverage.rawCount??0} 条 · 去重后 {detail.coverage.uniqueCount??0} 条 · {detail.coverage.stopReason||''}{detail.coverage.failures?.length?` · ${detail.coverage.failures.length} 个分支失败`:''}</small>}
              </>}
            </div>}
          </div>
        </article>;})}
        <p className="disclaimer">榜单获取时间：{fetchedAt||'尚未获取'}。摘要不等于全文，不构成对事件事实的确认。</p>
      </div>}
    </>}

    {tab==='recommend'&&<>
      <div className="rec-controls">
        <div className="search-field"><Search size={16}/><input value={recQuery} onChange={e=>setRecQuery(e.target.value)} placeholder="可选：输入主题按关键词推荐，留空则按你的账号画像推荐…" maxLength={60} aria-label="推荐主题"/></div>
        <button className="button secondary" onClick={()=>void recommend(recQuery||undefined)} disabled={recLoading}>{recLoading?<LoaderCircle className="spin" size={14}/>:<Lightbulb size={14}/>}获取推荐</button>
      </div>

      {recError&&<div className="empty-state small"><Lightbulb size={30}/><h2>推荐暂不可用</h2><p>{recError}</p><button className="button secondary" onClick={()=>void recommend(recQuery||undefined)}>重试</button></div>}

      {!recError&&!recLoading&&recs.length===0&&<div className="empty-state small">
        <Lightbulb size={34}/>
        <h2>还没有推荐结果</h2>
        <p>不填主题时，平台会依据当前凭证所属账号的画像推荐待回答问题；填写主题则按关键词推荐。</p>
        <button className="primary" onClick={()=>void recommend()}>按我的画像推荐 <ArrowRight size={15}/></button>
      </div>}

      {recs.length>0&&<div className="rec-list">
        <p className="library-summary">共 {recs.length} 个问题 · {recs[0].mode==='topic'?'按主题推荐':'按账号画像推荐'}</p>
        {recs.map(r=><article key={r.id} className="rec-item">
          <div className="rec-item-copy">
            <h3>{r.title}</h3>
            {r.url&&<a href={r.url} target="_blank" rel="noreferrer noopener">打开问题 <ExternalLink size={12}/></a>}
          </div>
          <button className="text-button" onClick={()=>research(r.title)}>以此创建研究 <ArrowRight size={13}/></button>
        </article>)}
        <p className="disclaimer">推荐结果来自平台真实接口，不代表这些问题一定适合你，也不包含预设观点。</p>
      </div>}
    </>}
  </main>;
}
