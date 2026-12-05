import React,{useEffect,useRef,useState} from 'react';
import {ImagePlus,ClipboardPaste,RotateCw,Trash2,ArrowUp,ArrowDown,ScanText,CheckCircle2,LoaderCircle,ShieldCheck,AlertTriangle,X} from 'lucide-react';
import {loadImageFromFile,rotateImage,computePHash,recognizeImage,terminateOcr,inspectImageQuality} from './ocr';
import {createEvidenceChunked} from './api';
import type {OcrWord,ScreenshotEvidence} from './types';

type Img={id:string;file:File;url:string;img:HTMLImageElement;rotation:number;phash:string;text:string;confidence:number|null;words:OcrWord[];status:'idle'|'busy'|'ok'|'err';err?:string;quality:{score:number;warnings:string[];ok:boolean}};
type Props={onCreated:(ev:ScreenshotEvidence)=>void;setNotice:(v:string)=>void;setError:(v:string)=>void};
let seq=0;

export function ImportBench({onCreated,setNotice,setError}:Props){
  const [mode,setMode]=useState<'ocr'|'paste'>('ocr');
  const [images,setImages]=useState<Img[]>([]);
  const [drag,setDrag]=useState(false);
  const [pasteText,setPasteText]=useState('');
  const [text,setText]=useState('');
  const [title,setTitle]=useState('');
  const [author,setAuthor]=useState('');
  const [urlRef,setUrlRef]=useState('');
  const [condition,setCondition]=useState('');
  const [capturedAt,setCapturedAt]=useState(()=>new Date().toISOString().slice(0,10));
  const [ocrConf,setOcrConf]=useState<number|null>(null);
  const [engine,setEngine]=useState('手动粘贴');
  const [busy,setBusy]=useState(false);
  const [progress,setProgress]=useState(0);
  const [progressLabel,setProgressLabel]=useState('');
  const [activeImg,setActiveImg]=useState<string|null>(null);
  const [selWord,setSelWord]=useState<number|null>(null);
  const [saving,setSaving]=useState(false);
  const cancelRef=useRef(false);
  const urlsRef=useRef<string[]>([]);
  const fileRef=useRef<HTMLInputElement>(null);

  useEffect(()=>()=>{urlsRef.current.forEach(u=>URL.revokeObjectURL(u));},[]);

  async function addFiles(files:FileList|File[]){
    const arr=Array.from(files).filter(f=>f.type.startsWith('image/'));
    if(!arr.length){setError('请选择图片文件（PNG/JPEG）。');return;}
    const next:Img[]=[];
    for(const f of arr){
      try{
        const {img,url}=await loadImageFromFile(f);
        urlsRef.current.push(url);
        next.push({id:'img-'+(++seq),file:f,url,img,rotation:0,phash:computePHash(img),text:'',confidence:null,words:[],status:'idle',quality:inspectImageQuality(img)});
      }catch(e){setError(e instanceof Error?e.message:String(e));}
    }
    setImages(prev=>[...prev,...next]);
    if(next.length)setActiveImg(next[0].id);
  }

  // 粘贴截图：Ctrl+V 直接进导入区
  useEffect(()=>{
    const onPaste=(e:ClipboardEvent)=>{
      if(mode!=='ocr')return;
      const items=e.clipboardData?.items;if(!items)return;
      const files:File[]=[];
      for(const it of items){if(it.type.startsWith('image/')){const f=it.getAsFile();if(f)files.push(f);}}
      if(files.length){e.preventDefault();void addFiles(files);}
    };
    window.addEventListener('paste',onPaste);
    return()=>window.removeEventListener('paste',onPaste);
  },[mode]);

  function rotate(id:string){
    setImages(prev=>prev.map(it=>{
      if(it.id!==id)return it;
      const rotation=(it.rotation+90)%360;
      const dataUrl=rotateImage(it.img,rotation);
      const img=new Image();img.src=dataUrl;
      return {...it,rotation,url:dataUrl,img};
    }));
  }
  function remove(id:string){setImages(prev=>prev.filter(it=>it.id!==id));}
  function move(id:string,dir:-1|1){
    setImages(prev=>{
      const i=prev.findIndex(it=>it.id===id);const j=i+dir;
      if(i<0||j<0||j>=prev.length)return prev;
      const next=[...prev];[next[i],next[j]]=[next[j],next[i]];return next;
    });
  }

  async function runOcr(){
    if(!images.length){setError('先添加至少一张截图。');return;}
    setBusy(true);cancelRef.current=false;setError('');setProgress(0);
    const results:Img[]=[];let confSum=0;let confN=0;
    try{
      for(let i=0;i<images.length;i++){
        if(cancelRef.current)break;
        const it=images[i];
        if(!it.quality.ok){
          const msg='画质检查未通过：'+it.quality.warnings.join('、')+'。请重拍清晰、完整的截图。';
          results.push({...it,status:'err',err:msg});
          setImages(prev=>prev.map(x=>x.id===it.id?{...x,status:'err',err:msg}:x));
          continue;
        }
        setImages(prev=>prev.map(x=>x.id===it.id?{...x,status:'busy'}:x));
        setProgressLabel(`识别第 ${i+1}/${images.length} 张…`);
        try{
          const r=await recognizeImage(it.url,(m)=>{
            const base=i/images.length;const span=1/images.length;
            setProgress(Math.round((base+span*(m.progress||0))*100));
          });
          confSum+=r.confidence;confN++;
          const upd={...it,text:r.text,confidence:r.confidence,words:r.words,status:'ok' as const};
          results.push(upd);
          setImages(prev=>prev.map(x=>x.id===it.id?upd:x));
        }catch(e){
          const msg=e instanceof Error?e.message:String(e);
          results.push({...it,status:'err',err:msg});
          setImages(prev=>prev.map(x=>x.id===it.id?{...x,status:'err',err:msg}:x));
        }
        setProgress(Math.round(((i+1)/images.length)*100));
      }
      const combined=results.filter(r=>r.status==='ok').map(r=>r.text.trim()).filter(Boolean).join('\n\n');
      if(combined){
        setText(combined);
        const avg=confN?Math.round(confSum/confN):null;
        setOcrConf(avg);setEngine('Tesseract 本地 OCR');
        setNotice('本地识别完成，请校对低置信度词后确认入库。');
      }else if(!cancelRef.current){
        setError('本地 OCR 未能识别出文字（可能模型未就绪）。可切换到「手动粘贴」继续，核心流程不受影响。');
      }
    }finally{setBusy(false);setProgressLabel('');}
  }
  function cancelOcr(){cancelRef.current=true;void terminateOcr();setBusy(false);setProgressLabel('已取消');}

  const active=images.find(it=>it.id===activeImg)||null;
  const lowWords=(active?.words||[]).map((w,i)=>({w,i})).filter(x=>x.w.confidence<75);
  const confClass=ocrConf==null?'none':ocrConf>=85?'high':ocrConf>=70?'mid':'low';

  async function confirm(){
    const body=mode==='paste'?pasteText.trim():text.trim();
    if(body.length<1){setError('正文为空，无法入库。');return;}
    setSaving(true);setError('');
    try{
      const ev=await createEvidenceChunked({
        text:body,rawText:mode==='ocr'?text:body,title:title.trim()||body.slice(0,24),
        author:author.trim(),urlRef:urlRef.trim(),condition:condition.trim(),
        capturedAt:new Date(capturedAt).toISOString(),ocrEngine:mode==='paste'?'手动粘贴':engine,
        ocrConfidence:mode==='paste'?null:ocrConf,phash:images[0]?.phash||'',userConfirmed:true,
        meta:{imageCount:images.length,mode}
      });
      onCreated(ev);
      setNotice('已确认入库，保管链已生成。');
      setText('');setPasteText('');setTitle('');setAuthor('');setUrlRef('');setCondition('');setOcrConf(null);
      setImages(prev=>{prev.forEach(it=>URL.revokeObjectURL(it.url));return [];});
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setSaving(false);}
  }

  return <div className="ss-grid">
    <section className="ss-panel">
      <h3><ImagePlus size={17}/>导入截图</h3>
      <p className="ss-hint">截图仅在你的浏览器本地识别，<b>永不上传服务器</b>，服务器也不抓取任何页面。支持拖拽、选择或 Ctrl+V 粘贴。</p>
      <div className="ss-tabs" style={{marginBottom:16}}>
        <button className={'ss-tab'+(mode==='ocr'?' active':'')} onClick={()=>setMode('ocr')}><ScanText size={16}/><span><strong>本地 OCR</strong><small>浏览器识别</small></span></button>
        <button className={'ss-tab'+(mode==='paste'?' active':'')} onClick={()=>setMode('paste')}><ClipboardPaste size={16}/><span><strong>手动粘贴</strong><small>始终可用</small></span></button>
      </div>
      {mode==='ocr'?<>
        <div className={'ss-drop'+(drag?' drag':'')} onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);void addFiles(e.dataTransfer.files);}}>
          <ImagePlus size={28}/>
          <strong>拖拽截图到此处，或点击选择</strong>
          <small>长回答可添加多张，按顺序拼接 · 支持 PNG / JPEG</small>
          <input ref={fileRef} type="file" accept="image/*" multiple onChange={e=>{if(e.target.files)void addFiles(e.target.files);e.target.value='';}} aria-label="选择截图"/>
        </div>
        {images.length>0&&<div className="ss-thumbs">
          {images.map((it,i)=><div key={it.id} className="ss-thumb" onClick={()=>setActiveImg(it.id)} style={{cursor:'pointer'}}>
            <span className={'ss-thumb-state '+it.status}>{it.status==='ok'?'已识别':it.status==='busy'?'识别中':it.status==='err'?'失败':it.quality.score<70?'画质偏弱':'待识别'}</span>
            <img src={it.url} alt={`截图 ${i+1}`}/>
            <div className="ss-thumb-bar">
              <button title="旋转" onClick={e=>{e.stopPropagation();rotate(it.id);}}><RotateCw size={13}/></button>
              <button title="上移" onClick={e=>{e.stopPropagation();move(it.id,-1);}}><ArrowUp size={13}/></button>
              <button title="下移" onClick={e=>{e.stopPropagation();move(it.id,1);}}><ArrowDown size={13}/></button>
              <button title="移除" onClick={e=>{e.stopPropagation();remove(it.id);}}><Trash2 size={13}/></button>
              <span className="ss-thumb-n">{i+1}</span>
            </div>
          </div>)}
        </div>}
        {busy&&<div className="ss-progress">
          <div className="ss-progress-track"><span style={{width:progress+'%'}}/></div>
          <div className="ss-progress-label"><span>{progressLabel||'准备模型…'}</span><span>{progress}%</span></div>
        </div>}
        <div className="ss-actions">
          <button className="primary" style={{padding:'10px 22px',fontSize:13}} disabled={busy||!images.length} onClick={()=>void runOcr()}>{busy?<LoaderCircle className="spin" size={15}/>:<ScanText size={15}/>}本地识别</button>
          {busy&&<button className="button secondary" onClick={cancelOcr}><X size={14}/>取消</button>}
        </div>
      </>:<div className="ss-field">
        <label>粘贴回答全文</label>
        <textarea value={pasteText} onChange={e=>setPasteText(e.target.value)} placeholder="把知乎回答文字粘贴到这里…此路径不依赖 OCR，始终可用。"/>
        <small>手动粘贴同样进入保管链与证据库，来源标注为「手动粘贴」。</small>
      </div>}
    </section>

    <section className="ss-panel">
      <h3><ShieldCheck size={17}/>校对与确认</h3>
      <p className="ss-hint">OCR 可能有误。低置信度词已标出，点击可在原图定位（图文锚定）。确认后才入库。</p>
      {mode==='ocr'&&active&&active.words.length>0&&<>
        <div className="ss-conf">
          <span className={'ss-conf-badge '+confClass}>整图置信度 {ocrConf??'—'}</span>
          {lowWords.length>0&&<span style={{fontSize:11,color:'var(--gold)'}}>{lowWords.length} 个低置信度词</span>}
        </div>
        <div className="ss-anchor">
          <img src={active.url} alt="校对原图"/>
          {active.words.map((w,i)=>{
            const nw=active.img.naturalWidth||1,nh=active.img.naturalHeight||1;
            return <div key={i} className={'ss-anchor-box'+(selWord===i?' sel':'')} title={`${w.text} · ${Math.round(w.confidence)}`}
              style={{left:(w.bbox.x0/nw*100)+'%',top:(w.bbox.y0/nh*100)+'%',width:((w.bbox.x1-w.bbox.x0)/nw*100)+'%',height:((w.bbox.y1-w.bbox.y0)/nh*100)+'%',opacity:w.confidence<75?1:0}}
              onClick={()=>setSelWord(i)}/>;
          })}
        </div>
        {lowWords.length>0&&<div className="ss-word-chips" style={{marginTop:10}}>
          {lowWords.slice(0,40).map(({w,i})=><button key={i} className={'ss-word'+(selWord===i?' sel':'')} onClick={()=>setSelWord(i)}>{w.text} {Math.round(w.confidence)}</button>)}
        </div>}
      </>}
      <div className="ss-field" style={{marginTop:14}}>
        <label>证据正文（可编辑）</label>
        <textarea value={mode==='paste'?pasteText:text} onChange={e=>mode==='paste'?setPasteText(e.target.value):setText(e.target.value)} placeholder="识别或粘贴后的正文，确认前可修改…"/>
      </div>
      <div className="ss-row">
        <div className="ss-field"><label>标题</label><input value={title} onChange={e=>setTitle(e.target.value)} placeholder="可选，默认取正文开头"/></div>
        <div className="ss-field"><label>作者（自述）</label><input value={author} onChange={e=>setAuthor(e.target.value)} placeholder="可选"/></div>
      </div>
      <div className="ss-row">
        <div className="ss-field"><label>原文链接（仅存文本）</label><input value={urlRef} onChange={e=>setUrlRef(e.target.value)} placeholder="不抓取、不预览"/></div>
        <div className="ss-field"><label>截图日期</label><input type="date" value={capturedAt} onChange={e=>setCapturedAt(e.target.value)}/></div>
      </div>
      <div className="ss-field"><label>适用条件</label><input value={condition} onChange={e=>setCondition(e.target.value)} placeholder="可选，例如「预算有限时」"/></div>
      <div className="ss-actions">
        <button className="primary" style={{padding:'11px 26px',fontSize:14}} disabled={saving} onClick={()=>void confirm()}>{saving?<LoaderCircle className="spin" size={16}/>:<CheckCircle2 size={16}/>}确认入库</button>
        <span style={{fontSize:11,color:'var(--text-3)',display:'flex',alignItems:'center',gap:5}}><AlertTriangle size={13}/>入库即生成不可抵赖的保管链</span>
      </div>
    </section>
  </div>;
}