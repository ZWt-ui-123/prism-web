import type {StreamParams} from './types';
import {apiUrl} from '../api';

export type StreamCallbacks={
  onToken:(i:number,text:string)=>void;
  onState:(phase:string,detail?:string)=>void;
  onHeartbeat:()=>void;
  onCheckpoint:(index:number)=>void;
};
export type StreamResult={produced:number;complete:boolean;reason:string|null;failed:boolean;errorCode:string|null};

// 单次 SSE 拉流：首字节 / 流空闲 / 总时长三计时器分离；任何字节（含心跳）重置空闲计时。
export async function runStream(taskId:string,from:number,params:StreamParams,cb:StreamCallbacks,signal:AbortSignal):Promise<StreamResult>{
  let produced=from;let gotByte=false;let complete=false;let reason:string|null=null;let errorCode:string|null=null;
  let idleTimer:number|undefined;let totalTimer:number|undefined;
  const ctrl=new AbortController();
  const onAbort=()=>ctrl.abort();
  signal.addEventListener('abort',onAbort);
  const clearTimers=()=>{if(idleTimer)clearTimeout(idleTimer);if(totalTimer)clearTimeout(totalTimer);};
  const armIdle=()=>{
    if(idleTimer)clearTimeout(idleTimer);
    idleTimer=window.setTimeout(()=>{
      errorCode=gotByte?'IDLE_TIMEOUT':'FIRST_BYTE_TIMEOUT';
      cb.onState('idle-timeout',gotByte?'流空闲超时':'首字节超时');
      ctrl.abort();
    },params.idleThreshold);
  };
  totalTimer=window.setTimeout(()=>{errorCode='TOTAL_CAP';cb.onState('total-cap');ctrl.abort();},params.totalCap);
  armIdle();
  try{
    const resp=await fetch(apiUrl(`/api/screenshot/analysis/stream?taskId=${encodeURIComponent(taskId)}&from=${from}`),{signal:ctrl.signal,headers:{Accept:'text/event-stream'}});
    if(!resp.ok||!resp.body){errorCode='HTTP_'+resp.status;return {produced,complete:false,reason:null,failed:true,errorCode};}
    cb.onState('connected');
    const reader=resp.body.getReader();const dec=new TextDecoder();let buf='';
    const handleFrame=(frame:string)=>{
      const lines=frame.split('\n');let event='message';let data='';
      for(const ln of lines){
        if(ln.startsWith(':')){cb.onHeartbeat();return;}
        if(ln.startsWith('event:'))event=ln.slice(6).trim();
        else if(ln.startsWith('data:'))data+=ln.slice(5).trim();
      }
      if(!data)return;
      let payload:any={};try{payload=JSON.parse(data);}catch{return;}
      if(event==='token'){produced=payload.i+1;cb.onToken(payload.i,payload.text);}
      else if(event==='checkpoint'){cb.onCheckpoint(payload.index);}
      else if(event==='resume'){cb.onState('resumed',`从 ${payload.from} 续传`);}
      else if(event==='done'){complete=payload.complete;reason=payload.reason;cb.onState(complete?'done':'partial',reason||undefined);}
      else if(event==='error'){errorCode=payload.code;cb.onState('error',payload.message);}
    };
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      gotByte=true;armIdle();
      buf+=dec.decode(value,{stream:true});
      let idx:number;
      while((idx=buf.indexOf('\n\n'))>=0){const frame=buf.slice(0,idx);buf=buf.slice(idx+2);handleFrame(frame);}
    }
    if(!complete&&!errorCode)errorCode='CONNECTION_CLOSED';
    return {produced,complete,reason,failed:!complete,errorCode};
  }catch(e){
    if(signal.aborted){errorCode='ABORTED';return {produced,complete:false,reason:'aborted',failed:true,errorCode};}
    if(!errorCode)errorCode=ctrl.signal.aborted?(gotByte?'IDLE_TIMEOUT':'FIRST_BYTE_TIMEOUT'):'NETWORK';
    return {produced,complete:false,reason:null,failed:true,errorCode};
  }finally{
    clearTimers();signal.removeEventListener('abort',onAbort);
    try{ctrl.abort();}catch{}
  }
}

// 幂等重试 + 检查点续传：失败后从已产出位置续传，不从头重跑。
export async function runWithRetry(taskId:string,params:StreamParams,cb:StreamCallbacks,signal:AbortSignal,onAttempt?:(n:number,total:number)=>void):Promise<StreamResult>{
  let produced=0;let attempt=0;
  while(attempt<=params.maxRetries){
    onAttempt?.(attempt,params.maxRetries);
    const r=await runStream(taskId,produced,params,cb,signal);
    produced=r.produced;
    if(r.complete||signal.aborted||r.errorCode==='ABORTED')return r;
    attempt++;
    if(attempt>params.maxRetries)return {...r,produced};
    cb.onState('retry',`第 ${attempt}/${params.maxRetries} 次重试（${r.errorCode}）`);
    await new Promise(res=>setTimeout(res,600*attempt));
  }
  return {produced,complete:false,reason:null,failed:true,errorCode:'RETRIES_EXHAUSTED'};
}