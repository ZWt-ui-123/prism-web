import {api,json,apiUrl} from '../api';
import type {ScreenshotEvidence,DiffResult,Freshness,CommentNode,Mediation,Redaction,Uncertainty,CostEstimate,VerifiablePack,StreamParams} from './types';

export const fetchEvidenceList=()=>api<ScreenshotEvidence[]>('/screenshot/evidence');
export const fetchEvidence=(id:string)=>api<ScreenshotEvidence>('/screenshot/evidence/'+encodeURIComponent(id));
export const updateEvidence=(id:string,patch:Record<string,unknown>)=>api<ScreenshotEvidence>('/screenshot/evidence/'+encodeURIComponent(id),json(patch,'PATCH'));
export const deleteEvidence=(id:string)=>api<{deleted:boolean}>('/screenshot/evidence/'+encodeURIComponent(id),{method:'DELETE'});
export const addVersion=(id:string,text:string,label:string)=>api<{diff:DiffResult}>('/screenshot/evidence/'+encodeURIComponent(id)+'/version',json({text,label}));
export const exportUrl=(id:string)=>apiUrl('/api/screenshot/evidence/'+encodeURIComponent(id)+'/export');
export const fetchPack=(id:string)=>api<VerifiablePack>('/screenshot/evidence/'+encodeURIComponent(id)+'/pack');
export const verifyPack=(pack:unknown)=>api<{ok:boolean;reason:string}>('/screenshot/verify-pack',json({pack}));
export const fetchAudit=()=>api<{imageUploads:number;pageFetches:number;ocrLocation:string;outboundDomains:string[];note:string}>('/screenshot/audit');

// 分块上传：单请求 ≤12KB，长文按 3500 字分块，齐套后服务端组装入库
export async function createEvidenceChunked(input:{text:string;rawText?:string;title?:string;author?:string;urlRef?:string;capturedAt?:string;ocrEngine?:string;ocrConfidence?:number|null;phash?:string;condition?:string;userConfirmed?:boolean;meta?:Record<string,unknown>}):Promise<ScreenshotEvidence>{
  const text=input.text;const SIZE=3500;
  const chunks:string[]=[];
  for(let i=0;i<text.length;i+=SIZE)chunks.push(text.slice(i,i+SIZE));
  if(!chunks.length)chunks.push('');
  const uploadId='up-'+Math.random().toString(36).slice(2,12);
  let last:unknown=null;
  for(let i=0;i<chunks.length;i++){
    const isLast=i===chunks.length-1;
    const payload:Record<string,unknown>={uploadId,seq:i,total:chunks.length,text:chunks[i]};
    if(isLast)payload.meta={...input,text:undefined,rawText:input.rawText};
    last=await api<unknown>('/screenshot/evidence/chunk',json(payload));
  }
  return last as ScreenshotEvidence;
}

// 洞察工具
export const toolDiff=(a:string,b:string)=>api<DiffResult>('/screenshot/tools/diff',json({a,b}));
export const toolFreshness=(text:string,capturedAt:string)=>api<Freshness>('/screenshot/tools/freshness',json({text,capturedAt}));
export const toolComments=(text:string)=>api<{nodes:CommentNode[];total:number;note:string}>('/screenshot/tools/comments',json({text}));
export const toolMediate=(a:string,b:string)=>api<Mediation>('/screenshot/tools/mediate',json({a,b}));
export const toolAdvocate=(items:unknown[])=>api<{questions:string[];note:string}>('/screenshot/tools/advocate',json({items}));
export const toolNext=(items:unknown[],topic:string)=>api<{suggestions:{text:string;gain:string;priority:number}[];note:string}>('/screenshot/tools/next',json({items,topic}));
export const toolRedact=(text:string)=>api<Redaction>('/screenshot/tools/redact',json({text}));
export const toolUncertainty=(ocrConfidence:number)=>api<Uncertainty>('/screenshot/tools/uncertainty',json({ocrConfidence}));
export const toolCost=(text:string,params?:Partial<StreamParams>)=>api<CostEstimate>('/screenshot/tools/cost',json({text,params}));

// SSE 任务
export const createAnalysisTask=(evidenceId:string,params:StreamParams,idempotencyKey:string)=>{
  const opts=json({evidenceId,params});opts.headers={...opts.headers,'Idempotency-Key':idempotencyKey};
  return api<{taskId:string;resumed:boolean;status:string;checkpoint:number}>('/screenshot/analysis/tasks',opts);
};
export const fetchTaskState=(taskId:string)=>api<{taskId:string;status:string;checkpoint:number;complete:boolean;reason:string|null;produced:number;total:number}>('/screenshot/analysis/tasks/'+encodeURIComponent(taskId));
export const fetchAnalysisResult=(evidenceId:string)=>api<{text:string;complete:boolean;channel:'json';note:string}>('/screenshot/analysis/result',json({evidenceId}));