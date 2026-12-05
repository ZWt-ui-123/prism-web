import React,{useEffect,useMemo,useRef,useState} from 'react';
import {Search,CornerDownLeft,FileText,History,ArrowRight,LoaderCircle} from 'lucide-react';
import type {ArchiveItem,WorkItem} from '../types';
import {fetchWorks} from '../api';
import {navs} from '../utils';
import {date,truncate} from '../utils';

type Entry={kind:'page'|'study'|'work';label:string;sub:string;run:()=>void};

type Props={
  open:boolean;
  onClose:()=>void;
  navigate:(p:string)=>void;
  load:(id:string)=>void;
  openReplay:(id:string)=>void;
  history:ArchiveItem[];
};

/** 命令面板：Ctrl/⌘+K 打开，直接跳到页面、研究记录或成果。 */
export function CommandPalette({open,onClose,navigate,load,openReplay,history}:Props){
  const [q,setQ]=useState('');
  const [works,setWorks]=useState<WorkItem[]>([]);
  const [loading,setLoading]=useState(false);
  const [sel,setSel]=useState(0);
  const inputRef=useRef<HTMLInputElement|null>(null);
  const panelRef=useRef<HTMLDivElement|null>(null);
  // 打开前的焦点位置：关闭后要还原，避免键盘用户「丢失位置」
  const restoreRef=useRef<HTMLElement|null>(null);

  useEffect(()=>{
    if(!open)return;
    setQ('');setSel(0);
    restoreRef.current=document.activeElement as HTMLElement|null;
    inputRef.current?.focus();
    setLoading(true);
    fetchWorks().then(w=>setWorks(w.items.slice(0,20))).catch(()=>{}).finally(()=>setLoading(false));
    // 关闭时把焦点还给触发它的元素
    return()=>{restoreRef.current?.focus?.();};
  },[open]);

  // 焦点陷阱：模态打开时 Tab / Shift+Tab 必须在面板内循环。
  // 此前 Tab 会逃逸到背景（实测跳到摆件按钮），键盘用户会操作到被遮挡的界面，
  // 不符合 WCAG 2.4.3 焦点顺序要求。
  useEffect(()=>{
    if(!open)return;
    const onKeyDown=(e:KeyboardEvent)=>{
      if(e.key!=='Tab')return;
      const panel=panelRef.current;
      if(!panel)return;
      const items=[...panel.querySelectorAll<HTMLElement>(
        'button,input,select,textarea,a[href],[tabindex]:not([tabindex="-1"])'
      )].filter(el=>!el.hasAttribute('disabled')&&el.offsetParent!==null);
      if(!items.length)return;
      const first=items[0];
      const last=items[items.length-1];
      const active=document.activeElement as HTMLElement|null;
      // 焦点已在面板外（例如被背景抢走）时，强制拉回面板
      if(!active||!panel.contains(active)){e.preventDefault();first.focus();return;}
      if(e.shiftKey&&active===first){e.preventDefault();last.focus();}
      else if(!e.shiftKey&&active===last){e.preventDefault();first.focus();}
    };
    document.addEventListener('keydown',onKeyDown,true);
    return()=>document.removeEventListener('keydown',onKeyDown,true);
  },[open]);

  const entries=useMemo<Entry[]>(()=>{
    const pages=navs.map(n=>({kind:'page' as const,label:n.label,sub:'页面',run:()=>navigate(n.id)}));
    const studies=history.slice(0,12).map(h=>({kind:'study' as const,label:h.query,sub:'搜索记录 · '+date(h.createdAt),run:()=>load(h.id)}));
    const worksEntries=works.map(w=>({kind:'work' as const,label:w.query,sub:'成果 · '+date(w.researchedAt),run:()=>openReplay(w.id)}));
    return [...pages,...worksEntries,...studies];
  },[navs,navigate,history,works,load,openReplay]);

  const filtered=useMemo(()=>{
    const key=q.trim().toLowerCase();
    if(!key)return entries;
    return entries.filter(e=>e.label.toLowerCase().includes(key)||e.sub.toLowerCase().includes(key));
  },[entries,q]);

  useEffect(()=>{setSel(0);},[q]);

  function run(entry?:Entry){
    if(!entry)return;
    onClose();
    entry.run();
  }

  if(!open)return null;

  return <div className="cmdk-backdrop" role="dialog" aria-modal="true" aria-label="快速跳转" onClick={onClose}>
    <div className="cmdk" ref={panelRef} onClick={e=>e.stopPropagation()}>
      <div className="cmdk-input">
        <Search size={17}/>
        <input ref={inputRef} value={q} onChange={e=>setQ(e.target.value)} placeholder="跳到页面、搜索记录或成果…"
          onKeyDown={e=>{
            if(e.key==='Escape')onClose();
            if(e.key==='ArrowDown'){e.preventDefault();setSel(s=>Math.min(filtered.length-1,s+1));}
            if(e.key==='ArrowUp'){e.preventDefault();setSel(s=>Math.max(0,s-1));}
            if(e.key==='Enter')run(filtered[sel]);
          }}/>
        <kbd>ESC</kbd>
      </div>
      {loading&&<div className="cmdk-loading"><LoaderCircle className="spin" size={14}/>正在读取本机记录…</div>}
      {!loading&&filtered.length===0&&<p className="cmdk-empty">没有匹配。换个词，或者先完成一次检索。</p>}
      {!loading&&filtered.length>0&&<div className="cmdk-list" role="listbox">
        {filtered.slice(0,14).map((e,i)=><button key={e.kind+e.label+i} className={'cmdk-row '+(i===sel?'active':'')} role="option" aria-selected={i===sel}
          onMouseEnter={()=>setSel(i)} onClick={()=>run(e)}>
          <span className="cmdk-icon">{e.kind==='page'?<ArrowRight size={14}/>:e.kind==='work'?<FileText size={14}/>:<History size={14}/>}</span>
          <span className="cmdk-text"><strong>{truncate(e.label,42)}</strong><small>{e.sub}</small></span>
          {i===sel&&<CornerDownLeft size={13} className="cmdk-enter"/>}
        </button>)}
      </div>}
      <div className="cmdk-foot"><span>↑↓ 选择</span><span>↵ 打开</span><span>⌘K 开/关</span></div>
    </div>
  </div>;
}
