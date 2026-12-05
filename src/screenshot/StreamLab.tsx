import React,{useEffect,useRef,useState} from 'react';
import {Play,Square,RotateCcw,Shuffle,Download,Activity,LoaderCircle,Radio,TriangleAlert} from 'lucide-react';
import {createAnalysisTask,toolCost,fetchAnalysisResult} from './api';
import {runWithRetry} from './stream';
import type {ScreenshotEvidence,StreamParams,CostEstimate} from './types';

const DEFAULTS:StreamParams={heartbeatInterval:10000,firstByteDelay:0,idleThreshold:30000,totalCap:180000,tokenSpeed:40,stallMs:0,gatewayCut:false,maxRetries:2,adaptiveHeartbeat:false};
type Props={items:ScreenshotEvidence[];initialId:string|null;setNotice:(v:string)=>void;setError:(v:string)=>void};

function Slider({label,value,min,max,step,unit,onChange}:{label:string;value:number;min:number;max:number;step:number;unit:string;onChange:(v:number)=>void}){
  return <div className="ss-control">
    <div className="ss-control-head"><label>{label}</label><output>{value}{unit}</output></div>
    <input type="range" min={min} max={max} step={step} value={value} onChange={e=>onChange(Number(e.target.value))} aria-label={label}/>
  </div>;
}

export function StreamLab({items,initialId,setNotice,setError}:Props){
  const [params,setParams]=useState<StreamParams>(DEFAULTS);
  const [evId,setEvId]=useState<string>(initialId||items[0]?.id||'');
  const [running,setRunning]=useState(false);
  const [output,setOutput]=useState('');
  const [phase,setPhase]=useState('idle');
  const [detail,setDetail]=useState('');
  const [beats,setBeats]=useState(0);
  const [beatKey,setBeatKey]=useState(0);
  const [attempt,setAttempt]=useState(0);
  const [produced,setProduced]=useState(0);
  const [banner,setBanner]=useState<{kind:'ok'|'err'|'warn';msg:string}|null>(null);
  const [cost,setCost]=useState<CostEstimate|null>(null);
  const abortRef=useRef<AbortController|null>(null);
  const bodyRef=useRef<HTMLDivElement>(null);
  const idemRef=useRef('');

  useEffect(()=>{if(initialId)setEvId(initialId);},[initialId]);
  useEffect(()=>()=>{abortRef.current?.abort();},[]);
  useEffect(()=>{if(bodyRef.current)bodyRef.current.scrollTop=bodyRef.current.scrollHeight;},[output]);
  useEffect(()=>{
    const ev=items.find(i=>i.id===evId);
    if(ev)toolCost(ev.text,params).then(setCost).catch(()=>{});
  },[evId,params.tokenSpeed,items]);

  const set=(k:keyof StreamParams,v:number|boolean)=>setParams(p=>({...p,[k]:v}));

  async function start(){
    if(!evId){setError('先选择一条证据。');return;}
    abortRef.current?.abort();
    const ctrl=new AbortController();abortRef.current=ctrl;
    setRunning(true);setOutput('');setBeats(0);setProduced(0);setAttempt(0);setBanner(null);setPhase('connecting');setDetail('');
    idemRef.current='ss-'+Math.random().toString(36).slice(2,12);
    try{
      const {taskId}=await createAnalysisTask(evId,params,idemRef.current);
      const r=await runWithRetry(taskId,params,{
        onToken:(_i,text)=>{setOutput(prev=>prev+text);setProduced(p=>p+1);},
        onState:(p,d)=>{setPhase(p);setDetail(d||'');},
        onHeartbeat:()=>{setBeats(b=>b+1);setBeatKey(k=>k+1);},
        onCheckpoint:()=>{}
      },ctrl.signal,(n)=>setAttempt(n));
      if(ctrl.signal.aborted){setBanner({kind:'warn',msg:'已手动停止，部分结果保留并标记未完成。'});setPhase('stopped');}
      else if(r.complete){setBanner({kind:'ok',msg:'分析完成（本地规则演示，非真实模型）。'});setPhase('done');}
      else{
        try{
          const fallback=await fetchAnalysisResult(evId);
          setOutput(fallback.text);setPhase('fallback');
          setBanner({kind:'warn',msg:`SSE 重试耗尽（${r.errorCode}），已切换非流式降级并返回完整结果。`});
        }catch{
          setBanner({kind:'err',msg:`流中断：${r.errorCode}。已重试 ${params.maxRetries} 次，部分结果保留。`});setPhase('failed');
        }
      }
    }catch(e){
      setError(e instanceof Error?e.message:String(e));setBanner({kind:'err',msg:'任务创建失败。'});setPhase('failed');
    }finally{setRunning(false);}
  }
  function stop(){abortRef.current?.abort();}
  function reset(){setParams(DEFAULTS);setNotice('参数已重置为推荐值（心跳 10s）。');}
  function randomize(){
    const r=(a:number,b:number)=>Math.round(a+Math.random()*(b-a));
    setParams({heartbeatInterval:r(5,15)*1000,firstByteDelay:r(0,8)*1000,idleThreshold:r(15,45)*1000,totalCap:r(60,240)*1000,tokenSpeed:r(10,120),stallMs:Math.random()>0.6?r(3,12)*1000:0,gatewayCut:Math.random()>0.7,maxRetries:r(1,4),adaptiveHeartbeat:Math.random()>0.5});
  }
  function exportResult(){
    const blob=new Blob([output||'（无输出）'],{type:'text/plain;charset=utf-8'});
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='prism-analysis.txt';a.click();URL.revokeObjectURL(a.href);
  }

  const stateLabel:Record<string,string>={idle:'待命',connecting:'建立连接',connected:'流式输出',resumed:'断点续传',retry:'重试中','idle-timeout':'空闲超时','total-cap':'总时长上限',done:'已完成',fallback:'非流式降级',partial:'部分完成',failed:'失败',stopped:'已停止',error:'错误'};

  return <div className="ss-stream-layout">
    <aside className="ss-panel ss-controls">
      <h3><Activity size={16}/>治理控制台</h3>
      <p className="ss-hint">30s 是空闲时长而非总时长。改动即时生效于下一次拉流。</p>
      <div className="ss-field"><label>分析对象</label>
        <select value={evId} onChange={e=>setEvId(e.target.value)} disabled={running}>
          {items.length===0&&<option value="">暂无证据</option>}
          {items.map(it=><option key={it.id} value={it.id}>{it.title}</option>)}
        </select>
      </div>
      <Slider label="心跳间隔" value={params.heartbeatInterval} min={3000} max={20000} step={1000} unit="ms" onChange={v=>set('heartbeatInterval',v)}/>
      <Slider label="空闲阈值" value={params.idleThreshold} min={5000} max={60000} step={1000} unit="ms" onChange={v=>set('idleThreshold',v)}/>
      <Slider label="首字节延迟" value={params.firstByteDelay} min={0} max={40000} step={1000} unit="ms" onChange={v=>set('firstByteDelay',v)}/>
      <Slider label="总时长上限" value={params.totalCap} min={10000} max={300000} step={5000} unit="ms" onChange={v=>set('totalCap',v)}/>
      <Slider label="Token 速度" value={params.tokenSpeed} min={5} max={500} step={5} unit="ms" onChange={v=>set('tokenSpeed',v)}/>
      <Slider label="上游卡顿" value={params.stallMs} min={0} max={60000} step={1000} unit="ms" onChange={v=>set('stallMs',v)}/>
      <div className="ss-control">
        <div className="ss-control-head"><label>最大重试</label><output>{params.maxRetries}</output></div>
        <div className="ss-control-actions">
          <button className="ss-mini-btn" onClick={()=>set('maxRetries',Math.max(0,params.maxRetries-1))}>−</button>
          <button className="ss-mini-btn" onClick={()=>set('maxRetries',Math.min(5,params.maxRetries+1))}>＋</button>
        </div>
      </div>
      <div className="ss-toggle">自适应心跳（≤空闲/3）
        <button className={'ss-switch'+(params.adaptiveHeartbeat?' on':'')} onClick={()=>set('adaptiveHeartbeat',!params.adaptiveHeartbeat)} aria-pressed={params.adaptiveHeartbeat} aria-label="自适应心跳"><span/></button>
      </div>
      <div className="ss-toggle">模拟网关空闲断开
        <button className={'ss-switch'+(params.gatewayCut?' on':'')} onClick={()=>set('gatewayCut',!params.gatewayCut)} aria-pressed={params.gatewayCut} aria-label="模拟网关空闲断开"><span/></button>
      </div>
      <div className="ss-control-actions">
        <button className="ss-mini-btn" onClick={reset}><RotateCcw size={12}/>重置</button>
        <button className="ss-mini-btn" onClick={randomize}><Shuffle size={12}/>随机</button>
        <button className="ss-mini-btn" onClick={exportResult}><Download size={12}/>导出</button>
      </div>
      {cost&&<p className="ss-hint" style={{marginTop:4}}>估算 {cost.totalTokens} tokens · 约 {cost.estSeconds}s · {cost.chars} 字</p>}
    </aside>

    <section>
      {banner&&<div className={'ss-stream-banner '+banner.kind}>{banner.kind==='ok'?<Activity size={14}/>:<TriangleAlert size={14}/>}<span>{banner.msg}</span></div>}
      <div className="ss-console">
        <div className="ss-console-head">
          <span className="ss-live"><span key={beatKey} className={'ss-heart'+(beats?' beat':'')}/>SSE 流</span>
          <span style={{display:'flex',alignItems:'center',gap:5,color:'#9e9484'}}><Radio size={12}/>心跳 {beats}</span>
          <span className="ss-console-state">{stateLabel[phase]||phase}{detail?` · ${detail}`:''}{running&&attempt>0?` · 重试 ${attempt}`:''}</span>
        </div>
        <div className="ss-console-body" ref={bodyRef}>
          {output?<>{output}{running&&<span className="ss-caret"/>}</>:<span className="ss-console-empty">选择证据并点击「开始分析」。这里实时显示流式 token、心跳与断点续传；所有输出为本地规则演示，明确标注非真实模型。</span>}
        </div>
        <div className="ss-console-foot">
          <span>产出 <b>{produced}</b></span>
          <span>心跳 <b>{beats}</b></span>
          <span>心跳间隔 <b>{(params.adaptiveHeartbeat?Math.max(3,Math.floor(params.idleThreshold/3000)):params.heartbeatInterval/1000)}s</b></span>
          <span>空闲阈值 <b>{params.idleThreshold/1000}s</b></span>
          <span>状态 <b>{stateLabel[phase]||phase}</b></span>
        </div>
      </div>
      <div className="ss-actions" style={{marginTop:14}}>
        {!running?<button className="primary" style={{padding:'11px 26px',fontSize:14}} disabled={!evId} onClick={()=>void start()}><Play size={16}/>开始分析</button>
        :<button className="primary" style={{padding:'11px 26px',fontSize:14,background:'var(--red)'}} onClick={stop}><Square size={15}/>停止</button>}
        {running&&<span style={{fontSize:12,color:'var(--text-3)',display:'flex',alignItems:'center',gap:6}}><LoaderCircle className="spin" size={14}/>连接活跃，心跳保持中</span>}
      </div>
    </section>
  </div>;
}