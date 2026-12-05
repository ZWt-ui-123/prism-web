import {createWorker} from 'tesseract.js';
import type {OcrWord} from './types';

// 本地 OCR：worker / core / 语言包全部自托管在 /ocr，运行时不出本机。
// 识别失败时由调用方降级到手动粘贴，核心流程不依赖 OCR 可用性。
let workerPromise:Promise<any>|null=null;
let progressHandler:((m:{status:string;progress:number})=>void)|null=null;

export function setOcrProgress(fn:((m:{status:string;progress:number})=>void)|null){progressHandler=fn;}

export async function getOcrWorker(){
  if(!workerPromise){
    // createWorker 第二参数 1 = OEM.LSTM_ONLY，配合 legacyCore 默认 false，
    // tesseract.js 会自动加载 tesseract-core(-simd)-lstm.wasm.js，不需要 Legacy 核心。
    // 因此 /ocr/core 下只保留 lstm 变体即可（已移除 Legacy 变体，省 16MB）。
    workerPromise=createWorker('chi_sim',1,{
      workerPath:'/ocr/worker.min.js',
      corePath:'/ocr/core',
      langPath:'/ocr/lang',
      logger:(m:{status:string;progress:number})=>{progressHandler?.(m);}
    }).catch((e:unknown)=>{workerPromise=null;throw e;});
  }
  return workerPromise;
}

export async function recognizeImage(source:HTMLImageElement|HTMLCanvasElement|string,onProgress?:(m:{status:string;progress:number})=>void):Promise<{text:string;confidence:number;words:OcrWord[]}>{
  setOcrProgress(onProgress||null);
  try{
    const worker=await getOcrWorker();
    const {data}=await worker.recognize(source);
    const words:OcrWord[]=(data.words||[]).map((w:any)=>({text:w.text,confidence:w.confidence,bbox:w.bbox})).filter((w:OcrWord)=>w.text.trim());
    const text=String(data.text||'').replace(/([\u3400-\u9fff\u3000-\u303f\uff00-\uffef])[ \t]+(?=[\u3400-\u9fff\u3000-\u303f\uff00-\uffef])/g,'$1');
    return {text,confidence:data.confidence||0,words};
  }finally{setOcrProgress(null);}
}

export function loadImageFromFile(file:File):Promise<{img:HTMLImageElement;url:string}>{
  return new Promise((resolve,reject)=>{
    const url=URL.createObjectURL(file);
    const img=new Image();
    img.onload=()=>resolve({img,url});
    img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('图片解码失败，请改用 PNG/JPEG'));};
    img.src=url;
  });
}

export function rotateImage(img:HTMLImageElement,deg:number):string{
  const rad=deg*Math.PI/180;
  const swap=deg%180!==0;
  const w=swap?img.naturalHeight:img.naturalWidth;
  const h=swap?img.naturalWidth:img.naturalHeight;
  const c=document.createElement('canvas');c.width=w;c.height=h;
  const ctx=c.getContext('2d')!;
  ctx.translate(w/2,h/2);ctx.rotate(rad);ctx.drawImage(img,-img.naturalWidth/2,-img.naturalHeight/2);
  return c.toDataURL('image/png');
}

// 感知哈希（均值哈希）：仅本地计算，作为去重与保管链元数据，原图不上传
export function computePHash(img:HTMLImageElement):string{
  const c=document.createElement('canvas');c.width=8;c.height=8;
  const ctx=c.getContext('2d')!;ctx.drawImage(img,0,0,8,8);
  const d=ctx.getImageData(0,0,8,8).data;
  const gray:number[]=[];
  for(let i=0;i<64;i++){const r=d[i*4],g=d[i*4+1],b=d[i*4+2];gray.push(0.299*r+0.587*g+0.114*b);}
  const mean=gray.reduce((a,b)=>a+b,0)/64;
  let bits='';for(const g of gray)bits+=g>mean?'1':'0';
  let hex='';for(let i=0;i<64;i+=4)hex+=parseInt(bits.slice(i,i+4),2).toString(16);
  return hex;
}

// 质量门左移：OCR 前检查分辨率、模糊度、暗色模式与空白，给用户重拍指引。
export function inspectImageQuality(img:HTMLImageElement){
  const warnings:string[]=[];let score=100;
  const w=img.naturalWidth,h=img.naturalHeight;
  if(w<360||h<360){warnings.push('分辨率偏低');score-=45;}
  const c=document.createElement('canvas');c.width=160;c.height=160;
  const ctx=c.getContext('2d')!;ctx.drawImage(img,0,0,160,160);
  const d=ctx.getImageData(0,0,160,160).data;
  const gray=new Array<number>(160*160);
  for(let i=0;i<gray.length;i++)gray[i]=0.299*d[i*4]+0.587*d[i*4+1]+0.114*d[i*4+2];
  const mean=gray.reduce((a,b)=>a+b,0)/gray.length;
  let variance=0;for(const g of gray)variance+=(g-mean)*(g-mean);variance/=gray.length;
  if(variance<40){warnings.push('画面接近空白');score-=40;}
  let lap=0,n=0;
  for(let y=1;y<159;y++)for(let x=1;x<159;x++){const i=y*160+x;lap+=Math.abs(4*gray[i]-gray[i-1]-gray[i+1]-gray[i-160]-gray[i+160]);n++;}
  const sharpness=lap/Math.max(n,1);
  if(sharpness<1.2){warnings.push('画面模糊');score-=30;}
  if(mean<65){warnings.push('暗色截图');score-=10;}
  return {score:Math.max(0,Math.round(score)),warnings,width:w,height:h,sharpness:Number(sharpness.toFixed(2)),ok:score>=35};
}

export async function terminateOcr(){if(workerPromise){try{const w=await workerPromise;await w.terminate();}catch{}workerPromise=null;}}