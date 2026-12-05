import React,{useEffect,useState} from 'react';
import {ShieldCheck,Smartphone,ScanText,Server,Database,ArrowRight,Lock,RefreshCw,CheckCircle2} from 'lucide-react';
import {fetchAudit} from './api';

type Audit={imageUploads:number;pageFetches:number;ocrLocation:string;outboundDomains:string[];note:string};
export function ComplianceAudit(){
  const [audit,setAudit]=useState<Audit|null>(null);
  const [err,setErr]=useState('');
  async function load(){try{setAudit(await fetchAudit());setErr('');}catch(e){setErr(e instanceof Error?e.message:String(e));}}
  useEffect(()=>{void load();},[]);
  return <div>
    <section className="ss-panel ss-full" style={{marginBottom:20}}>
      <h3><ShieldCheck size={17}/>数据流边界</h3>
      <p className="ss-hint">截图证据链路把合规边界做成可见的保证：图片不出浏览器，服务器不抓取任何页面。</p>
      <div className="ss-flow">
        <div className="ss-flow-node"><Smartphone size={22}/><strong>手机截图</strong><small>用户自行传输到电脑</small></div>
        <div className="ss-flow-arrow"><ArrowRight size={18}/></div>
        <div className="ss-flow-node"><ScanText size={22}/><strong>浏览器本地 OCR</strong><small>Worker + WASM，离线可用</small></div>
        <div className="ss-flow-arrow"><ArrowRight size={18}/></div>
        <div className="ss-flow-node"><Server size={22}/><strong>本地服务</strong><small>仅接收纯文本</small></div>
        <div className="ss-flow-arrow"><ArrowRight size={18}/></div>
        <div className="ss-flow-node"><Database size={22}/><strong>本机证据库</strong><small>SQLite · 保管链</small></div>
      </div>
      <div className="ss-audit-stats">
        <div className="ss-audit-stat"><b>{audit?.imageUploads??0}</b><span>图片上传次数</span></div>
        <div className="ss-audit-stat"><b>{audit?.pageFetches??0}</b><span>页面抓取次数</span></div>
        <div className="ss-audit-stat"><b style={{color:'var(--primary)'}}>本地</b><span>OCR 运行位置</span></div>
      </div>
      <button className="ss-mini-btn" onClick={()=>void load()}><RefreshCw size={12}/>重新自检</button>
      {err&&<p className="ss-hint" style={{color:'var(--red)',marginTop:8}}>{err}</p>}
    </section>
    <div className="ss-grid">
      <section className="ss-panel">
        <h3><Lock size={16}/>硬约束</h3>
        <div className="ss-tool-out">
          <ul>
            <li>服务端 schema 白名单只接收文本，拒绝图片 / base64 字段。</li>
            <li>原文链接仅存为纯文本引用，不抓取、不预览、不取 favicon。</li>
            <li>不新增任何出站域名；OCR 资源全部自托管在本机。</li>
            <li>原图不留存服务端；保管链只存哈希与转化记录。</li>
            <li>服务仅监听 127.0.0.1，写入请求需受信任 Origin。</li>
          </ul>
        </div>
      </section>
      <section className="ss-panel">
        <h3><CheckCircle2 size={16}/>出站白名单</h3>
        <div className="ss-audit-log">
          {(audit?.outboundDomains||['developer.zhihu.com（仅真实检索）']).map((d,i)=><div key={i} className="ok">✓ {d}</div>)}
          <div className="ok">✓ 截图链路：无出站</div>
          <div style={{marginTop:8,color:'#9e9484'}}>{audit?.note||'加载中…'}</div>
        </div>
        <p className="ss-hint" style={{marginTop:10}}>合规依据：数据提供是用户主动行为，不构成程序自动化抓取。任何「自动取原文」的改动都触发合规复审。</p>
      </section>
    </div>
  </div>;
}