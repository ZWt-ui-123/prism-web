import React,{useState,useEffect,useMemo,useDeferredValue} from 'react';
import {Library,Search,ExternalLink,RefreshCw,Network,ArrowRight,ChevronRight,Globe,Ban,BookA,ChevronDown,Languages,X} from 'lucide-react';
import {PageHeading} from '../components/PageHeading';
import type {SourceWithResearch} from '../types';
import {fetchAllSources,fetchGlossary,fetchBlockedDomains,blockDomain,unblockDomain,fetchTermAliases,addTermAlias,removeTermAlias} from '../api';
import type {TermAlias} from '../types';
import {date} from '../utils';
import type {GlossaryOverview} from '../types';

type Props={
  navigate:(p:string)=>void;
  load:(id:string)=>void;
  setNotice:(v:string)=>void;
};

const LANG_LABELS:Record<string,string>={zh:'中文',en:'英文',ja:'日文',ko:'韩文',ru:'俄文',unknown:'未知'};
// detectLanguage 会产出 ja/ko/ru，语言分布与筛选必须显示中文标签而不是原始代码
const langLabel=(lang?:string)=>!lang?'未知':LANG_LABELS[lang]||(lang.startsWith('zh')?'中文':lang.startsWith('en')?'英文':lang);

export function LibraryPage({navigate,load,setNotice}:Props){
  const [sources,setSources]=useState<SourceWithResearch[]>([]);
  const [term,setTerm]=useState('');
  // 输入即时更新，过滤计算延后到空闲，长材料列表逐键筛选更跟手
  const deferredTerm=useDeferredValue(term);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const [showLinksOnly,setShowLinksOnly]=useState(false);
  const [langFilter,setLangFilter]=useState('all');
  const [glossary,setGlossary]=useState<GlossaryOverview|null>(null);
  const [showGlossary,setShowGlossary]=useState(false);
  const [blocked,setBlocked]=useState<string[]>([]);
  const [domainInput,setDomainInput]=useState('');
  const [showBlocked,setShowBlocked]=useState(false);
  const [aliases,setAliases]=useState<TermAlias[]>([]);
  const [aliasDraft,setAliasDraft]=useState<Record<string,string>>({});

  const refresh=async()=>{
    setLoading(true);setError('');
    try{
      const [list,blockedList]=await Promise.all([fetchAllSources(),fetchBlockedDomains()]);
      setSources(list);setBlocked(blockedList.map(b=>b.domain));
    }
    catch(e){setSources([]);setError(e instanceof Error?e.message:String(e));}
    finally{setLoading(false);}
  };
  useEffect(()=>{void refresh();void fetchGlossary().then(setGlossary).catch(()=>{});void fetchTermAliases().then(setAliases).catch(()=>{});},[]);

  async function addAlias(term:string){
    const value=(aliasDraft[term]||'').trim();
    if(!value){setNotice('先写这个术语的别名（英文或其他说法）。');return;}
    try{
      const created=await addTermAlias(term,value);
      setAliases(prev=>[created,...prev]);setAliasDraft({...aliasDraft,[term]:''});
      setNotice(`已给「${term}」添加别名「${value}」；跨研究检索这个词时会一起匹配。`);
    }catch(e){setNotice('添加失败：'+(e instanceof Error?e.message:String(e)));}
  }

  const langStats=useMemo(()=>{
    const map=new Map<string,number>();
    for(const s of sources){
      const label=langLabel(s.language);
      map.set(label,(map.get(label)||0)+1);
    }
    return [...map.entries()].sort((a,b)=>b[1]-a[1]);
  },[sources]);

  async function addBlocked(){
    const domain=domainInput.trim().toLowerCase();
    if(!domain){setNotice('输入要屏蔽的域名，例如 example.com');return;}
    try{
      const list=await blockDomain(domain);
      setBlocked(list.map(b=>b.domain));setDomainInput('');
      setNotice(`已屏蔽 ${domain}；材料中心与聚合检索将不再展示它的内容。`);
      await refresh();
    }catch(e){setNotice('屏蔽失败：'+(e instanceof Error?e.message:String(e)));}
  }

  async function removeBlocked(domain:string){
    try{
      await unblockDomain(domain);
      setBlocked(prev=>prev.filter(d=>d!==domain));
      setNotice(`已取消屏蔽 ${domain}。`);
      await refresh();
    }catch(e){setNotice('取消失败：'+(e instanceof Error?e.message:String(e)));}
  }

  const filtered=useMemo(()=>{
    const k=deferredTerm.trim().toLowerCase();
    return sources.filter(s=>{
      if(showLinksOnly&&!s.url)return false;
      if(langFilter!=='all'&&langLabel(s.language)!==langFilter)return false;
      if(!k)return true;
      return (s.title+' '+s.text+' '+s.author+' '+s.explorationQuery).toLowerCase().includes(k);
    });
  },[sources,deferredTerm,showLinksOnly,langFilter]);

  const grouped=useMemo(()=>{
    const map=new Map<string,{query:string;items:SourceWithResearch[]}>();
    for(const s of filtered){
      const key=s.explorationId;
      if(!map.has(key))map.set(key,{query:s.explorationQuery,items:[]});
      map.get(key)!.items.push(s);
    }
    return [...map.entries()];
  },[filtered]);

  return <main className="page library-page">
    <PageHeading kicker="MATERIALS" title="材料总览" description="按材料组织：不管来自哪次搜索，所有来源都放在一起，方便统一检索、按语言筛选、屏蔽不想看的网站。想按搜索次数看，切到「搜索记录」。">
      <button className="button secondary" onClick={()=>void refresh()} disabled={loading}><RefreshCw size={15}/>{loading?'刷新中…':'刷新材料'}</button>
    </PageHeading>

    {langStats.length>0&&<div className="lang-distribution" aria-label="语言分布">
      <Languages size={14}/>
      {langStats.map(([lang,count])=><button key={lang} className={'lang-chip '+(langFilter===lang?'active':'')} onClick={()=>setLangFilter(langFilter===lang?'all':lang)} title={'筛选'+lang+'材料'}>
        {lang} <b>{count}</b>
      </button>)}
      {langFilter!=='all'&&<button className="text-button" onClick={()=>setLangFilter('all')}>全部 <ChevronRight size={12}/></button>}
    </div>}

    <div className="archive-toolbar">
      <div className="search-field"><Search size={16}/><input value={term} onChange={e=>setTerm(e.target.value)} placeholder="搜索材料标题、正文、作者或研究问题…" aria-label="搜索材料"/></div>
      <label className="library-filter"><input type="checkbox" checked={showLinksOnly} onChange={e=>setShowLinksOnly(e.target.checked)}/>只看有原文链接</label>
      <button className="button secondary" onClick={()=>setShowBlocked(!showBlocked)}><Ban size={14}/>屏蔽域名 {blocked.length?`(${blocked.length})`:''}</button>
      <button className="button secondary" onClick={()=>setShowGlossary(!showGlossary)}><BookA size={14}/>概念索引</button>
    </div>

    {showBlocked&&<div className="blocked-panel">
      <h4><Ban size={14}/>屏蔽的域名</h4>
      <p>被屏蔽域名的内容不再出现在材料中心与聚合结果中。屏蔽只影响展示，不删除已保存数据。</p>
      <div className="blocked-add">
        <input value={domainInput} onChange={e=>setDomainInput(e.target.value)} placeholder="example.com" aria-label="要屏蔽的域名" maxLength={100}/>
        <button className="button secondary" onClick={()=>void addBlocked()}>屏蔽</button>
      </div>
      {blocked.length===0&&<p className="muted">还没有屏蔽任何域名。</p>}
      {blocked.map(d=><div key={d} className="blocked-row"><Globe size={13}/><span>{d}</span><button className="text-button" onClick={()=>void removeBlocked(d)}>取消屏蔽</button></div>)}
    </div>}

    {showGlossary&&<div className="glossary-panel">
      <h4><BookA size={14}/>跨研究概念索引</h4>
      <p>{glossary?.note||'正在加载…'}</p>
      <p className="muted">给术语添加英文或别名后，「跨研究检索」这个词时会连同别名一起匹配——这是你自己的跨语言词典。</p>
      {glossary&&glossary.items.length===0&&<p className="muted">还没有概念标签。每次研究会自动抽取概念，多轮研究后这里会形成你的概念网络。</p>}
      <div className="glossary-grid">{glossary?.items.map(entry=>{
        const mine=aliases.filter(a=>a.term===entry.term);
        return <div key={entry.term} className="glossary-item">
        <div className="glossary-head"><strong>{entry.term}</strong><span className="pill neutral">{entry.count} 次 · {entry.studies} 个研究</span></div>
        <div className="glossary-meta"><span><Languages size={11}/>{entry.languages.map(langLabel).join(' / ')}</span>
          {entry.related.length>0&&<span className="glossary-related">常一起出现：{entry.related.map(r=>r.term).join('、')}</span>}
        </div>
        <div className="alias-box">
          <div className="alias-list">{mine.map(a=><span key={a.id} className="alias-chip">{a.alias}<button aria-label={'删除别名 '+a.alias} onClick={()=>void removeTermAlias(a.id).then(()=>setAliases(prev=>prev.filter(x=>x.id!==a.id)))}><X size={10}/></button></span>)}</div>
          <div className="alias-add">
            <input value={aliasDraft[entry.term]||''} onChange={e=>setAliasDraft({...aliasDraft,[entry.term]:e.target.value})}
              placeholder="添加别名 / 英文说法" aria-label={'为 '+entry.term+' 添加别名'} maxLength={60}
              onKeyDown={e=>{if(e.key==='Enter')void addAlias(entry.term);}}/>
            <button className="text-button" onClick={()=>void addAlias(entry.term)}>＋ 别名</button>
          </div>
        </div>
      </div>;})}</div>
    </div>}

    {error&&<div className="empty-state small"><Library size={30}/><h2>材料加载失败</h2><p>{error}</p><button className="button secondary" onClick={()=>void refresh()}>重试</button></div>}

    {!error&&!loading&&sources.length===0&&<div className="empty-state small"><Library size={34}/><h2>材料库还是空的</h2><p>完成一次真实检索后，取得的来源快照会汇总到这里。</p><button className="primary" onClick={()=>navigate('caps')}>从热榜开始 <ArrowRight size={15}/></button></div>}

    {!error&&!loading&&sources.length>0&&filtered.length===0&&<div className="empty-state small"><Search size={30}/><h2>没有匹配的材料</h2><p>调整关键词、语言筛选或取消「只看有原文链接」。</p>
      {glossary&&glossary.items.length>0&&<div className="search-suggest"><span>换个说法试试：</span>{glossary.items.slice(0,5).map(g=><button key={g.term} onClick={()=>{setTerm(g.term);setLangFilter('all');}}>{g.term}</button>)}</div>}
    </div>}

    {grouped.length>0&&<div className="library-groups">
      <p className="library-summary">共 {filtered.length} 条材料，来自 {grouped.length} 个研究</p>
      {grouped.map(([id,group])=><section key={id} className="library-group">
        <div className="library-group-head">
          <h3>{group.query}</h3>
          <button className="text-button" onClick={()=>load(id)}>打开研究 <Network size={13}/></button>
        </div>
        <div className="library-list">
          {group.items.map(s=><article key={s.explorationId+'-'+s.id} className="library-item"
            role="button" tabIndex={0}
            aria-label="打开这份材料所在的研究"
            onClick={()=>load(s.explorationId)}
            onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();load(s.explorationId);}}}>
            <div className="library-item-head">
              <strong>{s.title}</strong>
              <span className="pill neutral">{s.kind==='question_answers'?'问题摘要':s.kind==='global_search'?'全网检索':'站内检索'}{s.language&&!s.language.startsWith('zh')?` · ${langLabel(s.language)}`:''}</span>
            </div>
            <p>{s.text.length>200?s.text.slice(0,200)+'…':s.text}</p>
            <div className="library-item-meta">
              <span>作者：{s.author||'未提供'}</span>
              <span>获取：{date(s.retrievedAt)}</span>
              <button className="text-button" onClick={e=>{e.stopPropagation();load(s.explorationId);}}>打开研究 <ChevronRight size={12}/></button>
              {s.url
                ?<a href={s.url} target="_blank" rel="noreferrer noopener" onClick={e=>e.stopPropagation()}>打开原文 <ExternalLink size={12}/></a>
                :<span className="muted">平台未提供安全链接</span>}
            </div>
          </article>)}
        </div>
      </section>)}
    </div>}
  </main>;
}
