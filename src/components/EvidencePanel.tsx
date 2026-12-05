import React from 'react';
import {Quote,X,CheckCheck,ExternalLink,Info,ShieldCheck,AlertTriangle} from 'lucide-react';
import type {Exploration,Claim,Source} from '../types';
import {date} from '../utils';
import {apiUrl} from '../api';

type Props={result:Exploration;selected:Claim|null;activeSource:Source|undefined;drawer:boolean;setDrawer:(v:boolean)=>void};

export function EvidencePanel({result,selected,activeSource,drawer,setDrawer}:Props){
  return <aside className={'evidence-panel '+(drawer?'mobile-open':'')}>
    <div className="evidence-heading"><span><Quote size={16}/>证据护照</span><button className="icon-btn" onClick={()=>setDrawer(false)} aria-label="收起证据"><X size={16}/></button></div>
    {selected&&activeSource?<><div className="evidence-title"><span className="eyebrow">SOURCE / {activeSource.id.toUpperCase()}</span><h3>{activeSource.title}</h3><span className="pill blue">平台返回摘要</span>{activeSource.authority&&<span className="pill mint">官方媒体/机构域名</span>}{activeSource.votes?<span className="pill warm">平台互动 {activeSource.votes}</span>:null}</div>
    <blockquote><Quote size={22}/><p>{activeSource.text.slice(0,selected.evidence.start)}<mark>{selected.evidence.quote}</mark>{activeSource.text.slice(selected.evidence.end)}</p></blockquote>
    <dl className="passport">
      <div><dt>来源身份</dt><dd>{activeSource.author}</dd></div>
      <div><dt>阅读范围</dt><dd>摘要 / 非全文</dd></div>
      <div><dt>片段校验</dt><dd className="green"><CheckCheck size={14}/>精确位置一致</dd></div>
      <div><dt>事实核对</dt><dd>尚未完成</dd></div>
      <div><dt>独立性</dt><dd>未知，未做同源审计</dd></div>
      <div><dt>获取日期</dt><dd>{date(activeSource.retrievedAt)}</dd></div>
    </dl>
    {activeSource.url?<a className="source-link" href={activeSource.url} target="_blank" rel="noreferrer">打开来源原文 <ExternalLink size={14}/></a>:<div className="source-unavailable"><Info size={14}/>平台未提供可用的安全来源链接</div>}
    <div className="evidence-actions">
      <button className="text-button" onClick={()=>{
        const desc=prompt('请描述这个来源的问题（归属错误/内容过期/上下文不足/事实错误）：');
        if(desc)fetch(apiUrl('/api/disputes'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sourceId:activeSource.id,claimId:selected.id,type:'misattribution',description:desc})}).then(()=>alert('争议报告已提交，感谢反馈。')).catch(()=>alert('提交失败，请重试。'));
      }}><AlertTriangle size={13}/>报告来源问题</button>
    </div>
    <div className="evidence-tip"><ShieldCheck size={17}/><p>"引文存在"不等于"事实正确"。<br/>请结合上下文与独立材料判断。</p></div></>:<p className="muted">没有可用证据。选择一条主张后查看。</p>}
  </aside>;
}
