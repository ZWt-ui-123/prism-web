import React,{useMemo,useState} from 'react';
import {Search,ScanText,Trash2,X,Download,ShieldCheck,GitCompareArrows,Play,FileCheck2,LoaderCircle,Inbox,Pencil} from 'lucide-react';
import {fetchEvidence,updateEvidence,deleteEvidence,addVersion,exportUrl,fetchPack,verifyPack,createEvidenceChunked} from './api';
import type {ScreenshotEvidence,DiffResult} from './types';
import {relativeTime} from '../utils';

type Props={items:ScreenshotEvidence[];refresh:()=>void;setNotice:(v:string)=>void;setError:(v:string)=>void;onAnalyze:(id:string)=>void};
const confClass=(c:number|null)=>c==null?'none':c>=85?'high':c>=70?'mid':'low';

export function EvidenceLibrary({items,refresh,setNotice,setError,onAnalyze}:Props){
  const [q,setQ]=useState('');
  const [filter,setFilter]=useState('all');
  const [sort,setSort]=useState('new');
  const [openId,setOpenId]=useState<string|null>(null);
  const [detail,setDetail]=useState<ScreenshotEvidence|null>(null);
  const [loadingDetail,setLoadingDetail]=useState(false);
  const [bulk,setBulk]=useState<Set<string>>(new Set());
  const [undo,setUndo]=useState<ScreenshotEvidence[]|null>(null);
  const [editText,setEditText]=useState('');
  const [editing,setEditing]=useState(false);
  const [verText,setVerText]=useState('');
  const [verDiff,setVerDiff]=useState<DiffResult|null>(null);
  const [packMsg,setPackMsg]=useState('');

  const filtered=useMemo(()=>{
    let list=items.filter(it=>{
      if(q){const s=(it.title+it.text+it.author).toLowerCase();if(!s.includes(q.toLowerCase()))return false;}
      if(filter==='confirmed'&&!it.userConfirmed)return false;
      if(filter==='ocr'&&it.ocrEngine==='手动粘贴')return false;
      if(filter==='paste'&&it.ocrEngine!=='手动粘贴')return false;
      if(filter==='low'&&!(it.ocrConfidence!=null&&it.ocrConfidence<75))return false;
      return true;
    });
    list=[...list].sort((a,b)=>sort==='new'?b.createdAt.localeCompare(a.createdAt):sort==='old'?a.createdAt.localeCompare(b.createdAt):sort==='conf'?(b.ocrConfidence??-1)-(a.ocrConfidence??-1):a.title.localeCompare(b.title));
    return list;
  },[items,q,filter,sort]);

  async function open(id:string){
    setOpenId(id);setLoadingDetail(true);setEditing(false);setVerDiff(null);setPackMsg('');setVerText('');
    try{const d=await fetchEvidence(id);setDetail(d);setEditText(d.text);}
    catch(e){setError(e instanceof Error?e.message:String(e));setOpenId(null);}
    finally{setLoadingDetail(false);}
  }
  function close(){setOpenId(null);setDetail(null);}

  async function saveEdit(){
    if(!detail)return;
    try{const d=await updateEvidence(detail.id,{text:editText});setDetail({...detail,...d});refresh();setEditing(false);setNotice('已修订，新版本与保管链已记录。');}
    catch(e){setError(e instanceof Error?e.message:String(e));}
  }
  async function doDelete(ids:string[]){
    const removed=items.filter(it=>ids.includes(it.id));
    try{
      for(const id of ids)await deleteEvidence(id);
      setUndo(removed);setBulk(new Set());if(openId&&ids.includes(openId))close();
      refresh();setNotice(`已删除 ${ids.length} 条，可撤销。`);
    }catch(e){setError(e instanceof Error?e.message:String(e));}
  }
  async function doUndo(){
    if(!undo)return;
    try{
      for(const ev of undo)await createEvidenceChunked({text:ev.text,rawText:ev.rawText,title:ev.title,author:ev.author,urlRef:ev.urlRef,condition:ev.condition,capturedAt:ev.capturedAt,ocrEngine:ev.ocrEngine,ocrConfidence:ev.ocrConfidence,phash:ev.phash,userConfirmed:ev.userConfirmed,meta:ev.meta});
      setUndo(null);refresh();setNotice('已撤销删除，内容已恢复。');
    }catch(e){setError(e instanceof Error?e.message:String(e));}
  }
  async function runVersion(){
    if(!detail||!verText.trim())return;
    try{const r=await addVersion(detail.id,verText.trim(),'对照版本');setVerDiff(r.diff);const d=await fetchEvidence(detail.id);setDetail(d);refresh();setNotice('版本对照完成。');}
    catch(e){setError(e instanceof Error?e.message:String(e));}
  }
  async function checkPack(){
    if(!detail)return;
    try{const pack=await fetchPack(detail.id);const r=await verifyPack(pack);setPackMsg(r.reason);}
    catch(e){setError(e instanceof Error?e.message:String(e));}
  }
  function toggleBulk(id:string){setBulk(prev=>{const n=new Set(prev);n.has(id)?n.delete(id):n.add(id);return n;});}

  return <div>
    <div className="ss-lib-toolbar">
      <div className="search-field"><Search size={15}/><input value={q} onChange={e=>setQ(e.target.value)} placeholder="搜索标题、正文或作者…" aria-label="搜索证据"/></div>
      <select value={filter} onChange={e=>setFilter(e.target.value)} aria-label="过滤">
        <option value="all">全部来源</option><option value="ocr">本地 OCR</option><option value="paste">手动粘贴</option><option value="confirmed">已确认</option><option value="low">低置信度</option>
      </select>
      <select value={sort} onChange={e=>setSort(e.target.value)} aria-label="排序">
        <option value="new">最新优先</option><option value="old">最早优先</option><option value="conf">置信度优先</option><option value="title">标题排序</option>
      </select>
      <span className="ss-count">{filtered.length} / {items.length} 条</span>
    </div>

    {undo&&<div className="ss-bulkbar"><FileCheck2 size={15}/>已删除 {undo.length} 条证据<button className="ss-mini-btn" onClick={()=>void doUndo()}>撤销删除</button><button className="ss-mini-btn" onClick={()=>setUndo(null)}><X size={12}/>关闭</button></div>}
    {bulk.size>0&&<div className="ss-bulkbar"><ShieldCheck size={15}/>已选 {bulk.size} 条<button className="ss-mini-btn danger" onClick={()=>void doDelete([...bulk])}><Trash2 size={12}/>批量删除</button><button className="ss-mini-btn" onClick={()=>setBulk(new Set())}>取消选择</button></div>}

    {filtered.length===0?<div className="ss-empty"><Inbox size={34}/><strong>{items.length?'没有匹配的证据':'还没有截图证据'}</strong><p>{items.length?'试试调整搜索或过滤条件。':'到「导入工作台」上传截图或粘贴文本，确认后即可在此管理。'}</p></div>
    :<div className="ss-lib-list">
      {filtered.map(it=><article key={it.id} className={'ss-ev-card'+(openId===it.id?' sel':'')} onClick={()=>void open(it.id)}>
        <input type="checkbox" className="ss-ev-check" checked={bulk.has(it.id)} onClick={e=>e.stopPropagation()} onChange={()=>toggleBulk(it.id)} aria-label="选择"/>
        <span className="ss-ev-icon"><ScanText size={19}/></span>
        <div className="ss-ev-body">
          <h4>{it.title}</h4>
          <p>{it.text}</p>
          <div className="ss-ev-meta">
            <span className="pill blue">{it.ocrEngine==='手动粘贴'?'手动粘贴':'本地 OCR'}</span>
            {it.userConfirmed?<span className="pill mint">已确认</span>:<span className="pill warm">待确认</span>}
            {it.author&&<span className="pill neutral">{it.author}</span>}
            <span className="pill neutral">{relativeTime(it.createdAt)}</span>
          </div>
        </div>
        <div className="ss-ev-side">
          <span className={'ss-conf-dot '+confClass(it.ocrConfidence)} title={`置信度 ${it.ocrConfidence??'—'}`}/>
          <button className="ss-mini-btn" onClick={e=>{e.stopPropagation();onAnalyze(it.id);}}><Play size={12}/>分析</button>
        </div>
      </article>)}
    </div>}

    {openId&&<button className="ss-drawer-backdrop" aria-label="关闭详情" onClick={close}/>}
    {openId&&<aside className="ss-drawer" aria-label="证据详情">
      {loadingDetail||!detail?<div className="ss-empty"><LoaderCircle className="spin" size={26}/><p>加载中…</p></div>:<>
        <div className="ss-drawer-head">
          <h3>{detail.title}</h3>
          <button className="icon-btn" onClick={close} aria-label="关闭"><X size={18}/></button>
        </div>
        <div className="ss-drawer-section">
          <div className="ss-actions" style={{marginBottom:12}}>
            <button className="ss-mini-btn" onClick={()=>onAnalyze(detail.id)}><Play size={12}/>流式分析</button>
            <a className="ss-mini-btn" href={exportUrl(detail.id)} download><Download size={12}/>导出 Markdown</a>
            <button className="ss-mini-btn" onClick={()=>void checkPack()}><FileCheck2 size={12}/>校验证据包</button>
            <button className="ss-mini-btn danger" onClick={()=>void doDelete([detail.id])}><Trash2 size={12}/>删除</button>
          </div>
          {packMsg&&<div className="ss-stream-banner ok"><ShieldCheck size={14}/>{packMsg}</div>}
        </div>
        <div className="ss-drawer-section">
          <h4>正文</h4>
          {editing?<><textarea className="ss-drawer-text" style={{width:'100%',border:'1px solid var(--border)',whiteSpace:'pre-wrap'}} value={editText} onChange={e=>setEditText(e.target.value)}/><div className="ss-actions"><button className="ss-mini-btn" onClick={()=>void saveEdit()}>保存修订</button><button className="ss-mini-btn" onClick={()=>{setEditing(false);setEditText(detail.text);}}>取消</button></div></>
          :<><div className="ss-drawer-text">{detail.text}</div><button className="ss-mini-btn" style={{marginTop:8}} onClick={()=>setEditing(true)}><Pencil size={12}/>编辑</button></>}
        </div>
        <div className="ss-drawer-section">
          <h4>来源护照</h4>
          <dl>
            <div className="ss-kv"><dt>来源类型</dt><dd>用户截图 · 本地 OCR</dd></div>
            <div className="ss-kv"><dt>OCR 引擎</dt><dd>{detail.ocrEngine}</dd></div>
            <div className="ss-kv"><dt>置信度</dt><dd>{detail.ocrConfidence??'—'}</dd></div>
            <div className="ss-kv"><dt>作者（自述）</dt><dd>{detail.author||'未知'}</dd></div>
            <div className="ss-kv"><dt>原文引用</dt><dd>{detail.urlRef||'无（仅文本）'}</dd></div>
            <div className="ss-kv"><dt>感知哈希</dt><dd>{detail.phash||'—'}</dd></div>
            <div className="ss-kv"><dt>文本哈希</dt><dd>{detail.textHash.slice(0,16)}</dd></div>
          </dl>
        </div>
        <div className="ss-drawer-section">
          <h4>保管链</h4>
          <div className="ss-custody">
            {(detail.custody||[]).map((c,i)=><div key={i} className="ss-custody-step"><span className="ss-cs-dot"/><div><strong>{c.step}</strong><small>{c.hash.slice(0,16)} · {relativeTime(c.createdAt)}</small></div></div>)}
          </div>
        </div>
        <div className="ss-drawer-section">
          <h4><GitCompareArrows size={13}/> 版本对照雷达</h4>
          <p className="ss-hint" style={{marginBottom:8}}>粘贴同一回答的新截图文本，捕获「沉默的修改」。</p>
          <textarea className="ss-drawer-text" style={{width:'100%',minHeight:80,border:'1px solid var(--border)'}} value={verText} onChange={e=>setVerText(e.target.value)} placeholder="新版本的文字…"/>
          <div className="ss-actions"><button className="ss-mini-btn" disabled={!verText.trim()} onClick={()=>void runVersion()}>对照</button></div>
          {verDiff&&<div style={{marginTop:10}}>
            <div className="ss-conf"><span className="pill blue">相似度 {(verDiff.similarity*100).toFixed(0)}%</span><span className="pill mint">新增 {verDiff.added.length}</span><span className="pill warm">删除 {verDiff.removed.length}</span></div>
            <div className="ss-diff">
              {verDiff.removed.slice(0,8).map((l,i)=><div key={'d'+i} className="ss-diff-line del">- {l}</div>)}
              {verDiff.added.slice(0,8).map((l,i)=><div key={'a'+i} className="ss-diff-line add">+ {l}</div>)}
              {verDiff.changed===0&&<div className="ss-diff-line ctx">无变化</div>}
            </div>
          </div>}
          {(detail.versions||[]).length>1&&<p className="ss-hint" style={{marginTop:8}}>已有 {detail.versions!.length} 个版本。</p>}
        </div>
      </>}
    </aside>}
  </div>;
}