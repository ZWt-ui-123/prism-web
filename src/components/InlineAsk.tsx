import React,{useState} from 'react';
import {Sparkles,ArrowUp,LoaderCircle,Info,ChevronDown,ChevronRight,BookmarkCheck,Bookmark} from 'lucide-react';
import {askZhida} from '../api';

type Props={
  title:string;
  hint:string;
  placeholder:string;
  systemHint:string;
  context?:string;
  accent?:'compare'|'workspace'|'plain';
  useKnowledge?:boolean;
  onSave?:(question:string,answer:string)=>void;
  saved?:boolean;
};

// 轻量内嵌直答：用于在特定场景下分析，不影响主「直答助手」页面
export function InlineAsk({title,hint,placeholder,systemHint,context,accent='plain',useKnowledge=true,onSave,saved=false}:Props){
  const [q,setQ]=useState('');
  const [busy,setBusy]=useState(false);
  const [answer,setAnswer]=useState('');
  const [savedAnswer,setSavedAnswer]=useState(false);
  const [reasoning,setReasoning]=useState<string|null>(null);
  const [showReasoning,setShowReasoning]=useState(false);
  const [error,setError]=useState('');

  const ask=async(question?:string)=>{
    const text=(question||q).trim();
    if(text.length<2){setError('写下一个至少两个字的问题。');return;}
    setBusy(true);setError('');setAnswer('');
    try{
      const messages:{role:string;content:string}[]=[];
      if(context){
        messages.push({role:'user',content:'以下是需要分析的材料：\n'+context.slice(0,3500)});
        messages.push({role:'assistant',content:'明白，我会基于这些材料分析，不引入材料之外的论断。'});
      }
      messages.push({role:'user',content:`${systemHint}\n\n问题：${text}`});
      const r=await askZhida('zhida-fast-1p5',messages,{useKnowledge});
      setAnswer(r.answer);
      setReasoning(r.reasoning);
      setSavedAnswer(false);
    }catch(e){
      setError(e instanceof Error?e.message:String(e));
    }finally{setBusy(false);}
  };

  return <section className={'inline-ask '+(accent!=='plain'?`inline-ask-${accent}`:'')}>
    <div className="inline-ask-head">
      <h3><Sparkles size={15}/>{title}</h3>
      <small>{hint}</small>
    </div>
    <div className="inline-ask-input">
      <input
        value={q}
        onChange={e=>setQ(e.target.value)}
        placeholder={placeholder}
        maxLength={240}
        aria-label={title}
        onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();void ask();}}}
      />
      <button className="inline-ask-send" onClick={()=>void ask()} disabled={busy} aria-label="分析">
        {busy?<LoaderCircle className="spin" size={15}/>:<ArrowUp size={15}/>}
      </button>
    </div>

    {busy&&<p className="inline-ask-busy"><LoaderCircle className="spin" size={13}/>正在基于材料分析…</p>}
    {error&&<p className="inline-ask-error"><Info size={12}/>{error}</p>}

    {answer&&<div className="inline-ask-answer">
      <div className="inline-ask-answer-text">{answer}</div>
      {reasoning&&<button className="text-button" onClick={()=>setShowReasoning(!showReasoning)}>
        {showReasoning?<ChevronDown size={12}/>:<ChevronRight size={12}/>}推理过程
      </button>}
      {showReasoning&&reasoning&&<pre className="inline-ask-reasoning">{reasoning}</pre>}
      <div className="inline-ask-actions">
        {onSave&&<button className="text-button" disabled={savedAnswer||saved} onClick={()=>{onSave(q||title,answer);setSavedAnswer(true);}}>
          {savedAnswer||saved?<BookmarkCheck size={12}/>:<Bookmark size={12}/>}
          {savedAnswer||saved?'已保存到研究':'保存结论到研究'}
        </button>}
      </div>
      <p className="inline-ask-note">分析基于上方材料与模型推理，不等于事实认定。</p>
    </div>}
  </section>;
}
