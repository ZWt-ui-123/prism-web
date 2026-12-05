import React,{useCallback,useEffect,useState} from 'react';
import {ImagePlus,Library,Activity,Wrench,ShieldCheck} from 'lucide-react';
import {PageHeading} from '../components/PageHeading';
import {ImportBench} from '../screenshot/ImportBench';
import {EvidenceLibrary} from '../screenshot/EvidenceLibrary';
import {StreamLab} from '../screenshot/StreamLab';
import {InsightTools} from '../screenshot/InsightTools';
import {ComplianceAudit} from '../screenshot/ComplianceAudit';
import {fetchEvidenceList} from '../screenshot/api';
import type {ScreenshotEvidence} from '../screenshot/types';

type Props={navigate:(p:string)=>void;setNotice:(v:string)=>void;setError:(v:string)=>void};
const tabs=[
  {id:'import',label:'导入工作台',icon:ImagePlus,hint:'截图本地 OCR'},
  {id:'library',label:'证据库',icon:Library,hint:'管理 · 保管链'},
  {id:'stream',label:'流式分析',icon:Activity,hint:'SSE 治理'},
  {id:'tools',label:'洞察工具',icon:Wrench,hint:'保鲜 · 质询 · 脱敏'},
  {id:'audit',label:'合规审计',icon:ShieldCheck,hint:'零上传零抓取'}
];

export function ScreenshotPage({setNotice,setError}:Props){
  const [tab,setTab]=useState('import');
  const [items,setItems]=useState<ScreenshotEvidence[]>([]);
  const [analyzeId,setAnalyzeId]=useState<string|null>(null);
  const refresh=useCallback(()=>{fetchEvidenceList().then(setItems).catch(e=>setError(e instanceof Error?e.message:String(e)));},[setError]);
  useEffect(()=>{refresh();},[refresh]);
  function onCreated(ev:ScreenshotEvidence){setItems(prev=>[ev,...prev]);setTab('library');}
  function onAnalyze(id:string){setAnalyzeId(id);setTab('stream');}
  return <main className="page ss-page">
    <PageHeading kicker="SCREENSHOT EVIDENCE" title="截图证据工作台" description="把手机里复制不了的知乎回答，变成可验证、可追溯、带不确定度的证据。截图在浏览器本地识别，永不上传；服务器不抓取任何页面。"/>
    <div className="ss-tabs" role="tablist" aria-label="截图证据工作台">
      {tabs.map(t=><button key={t.id} role="tab" aria-selected={tab===t.id} className={'ss-tab'+(tab===t.id?' active':'')} onClick={()=>setTab(t.id)}>
        <t.icon size={17}/><span><strong>{t.label}</strong><small>{t.hint}</small></span>
      </button>)}
    </div>
    {tab==='import'&&<ImportBench onCreated={onCreated} setNotice={setNotice} setError={setError}/>}
    {tab==='library'&&<EvidenceLibrary items={items} refresh={refresh} setNotice={setNotice} setError={setError} onAnalyze={onAnalyze}/>}
    {tab==='stream'&&<StreamLab items={items} initialId={analyzeId} setNotice={setNotice} setError={setError}/>}
    {tab==='tools'&&<InsightTools items={items} setNotice={setNotice} setError={setError}/>}
    {tab==='audit'&&<ComplianceAudit/>}
  </main>;
}