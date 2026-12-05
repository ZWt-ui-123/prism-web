import React,{useState} from 'react';
import {Sparkles,ArrowUp,LoaderCircle,ShieldCheck,Info,ArrowRight,ChevronDown,ChevronRight,MessageSquare,Send,Trash2} from 'lucide-react';
import {PageHeading} from '../components/PageHeading';
import type {ZhidaResult} from '../types';
import {askZhida} from '../api';

type Props={navigate:(p:string)=>void;setNotice:(v:string)=>void};

const MODELS=[
  {id:'zhida-fast-1p5',name:'快速回答',desc:'响应快，适合概念解释'},
  {id:'zhida-thinking-1p5',name:'深度思考',desc:'先推理再回答，较慢'},
  {id:'zhida-agent',name:'智能思考',desc:'按平台当前能力调度'}
];

type Round={question:string;result:ZhidaResult;knowledgeNote?:string|null};

// 从问题里提取主题词（去掉疑问词），用于生成自然的追问
function topicOf(q:string):string{
  return q.replace(/^(什么是|什么|如何|怎么|为什么|为何|哪些|请问|我想知道|帮我|帮我看看)\s*/,'')
    .replace(/[？?。！!，,、]+$/,'')
    .trim() || q.replace(/[？?]+$/,'');
}
// 从回答中生成可继续追问的方向
function generateFollowups(answer:string,question:string):string[]{
  const out:string[]=[];
  const topic=topicOf(question);
  const sents=answer.split(/[。！？\n]/).map(s=>s.trim()).filter(s=>s.length>8&&s.length<=60);
  for(const s of sents){
    if(/但|不过|然而|除非|只是|仍|还|仍需/.test(s)){
      out.push(`为什么${s.slice(0,20)}？`);
      break;
    }
  }
  out.push(`${topic} 有哪些常见的误解？`);
  out.push(`什么情况下${topic}不适用？`);
  out.push(`${topic} 有没有具体的案例或对比数据？`);
  return [...new Set(out)].slice(0,4);
}

export function AskPage({navigate,setNotice}:Props){
  const [model,setModel]=useState(MODELS[0].id);
  const [query,setQuery]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [rounds,setRounds]=useState<Round[]>([]);
  const [openReasoning,setOpenReasoning]=useState<number|null>(null);
  const [useKnowledge,setUseKnowledge]=useState(true);

  const removeRound=(index:number)=>setRounds(prev=>prev.filter((_,i)=>i!==index));
  const clearAll=()=>{
    if(rounds.length===0)return;
    if(window.confirm('清空全部问答记录？这不会影响已保存的研究。')){
      setRounds([]);
      setNotice('已清空问答记录。');
    }
  };

  const ask=async(question?:string)=>{
    const q=(question||query).trim();
    if(q.length<2){setError('先写下一个至少两个字的问题。');return;}
    setBusy(true);setError('');
    try{
      // 多轮上下文：带上最近 3 轮，便于追问时延续语境
      const messages:{role:string;content:string}[]=[];
      for(const r of rounds.slice(0,3).reverse()){
        messages.push({role:'user',content:r.question});
        messages.push({role:'assistant',content:r.result.answer||'（未取到正文）'});
      }
      messages.push({role:'user',content:q});
      const result=await askZhida(model,messages,{useKnowledge});
      setRounds(prev=>[{question:q,result,knowledgeNote:result.knowledgeNote},...prev]);
      setQuery('');
      setNotice('直答已返回。可以继续追问，或回到研究页核对原文。');
    }catch(e){
      setError(e instanceof Error?e.message:String(e));
    }finally{setBusy(false);}
  };

  return <main className="page ask-page">
    <PageHeading kicker="QUICK ANSWER" title="直答助手" description="先检索再生成，适合快速理解概念与连续追问。它不产生可检查的来源快照，需要引用与条件对照时请创建研究。">
      <button className="button secondary" onClick={()=>navigate('home')}>去创建研究 <ArrowRight size={15}/></button>
    </PageHeading>

    <div className="ask-notice">
      <Info size={15}/>
      <p>直答结果是模型基于检索生成的综合回答，<strong>不等于原始材料</strong>。可以在此基础上继续追问、发散，关键判断仍请回到研究页核对原文。</p>
    </div>

    {rounds.length>0&&<div className="ask-toolbar">
      <span className="muted">共 {rounds.length} 轮问答</span>
      <button className="text-button danger" onClick={clearAll}><Trash2 size={13}/>清空全部</button>
    </div>}

    <section className="ask-composer">
      <div className="ask-models">
        {MODELS.map(m=><button key={m.id} type="button" className={'ask-model '+(model===m.id?'active':'')} onClick={()=>setModel(m.id)}>
          <strong>{m.name}</strong><small>{m.desc}</small>
        </button>)}
        <button type="button" className={'ask-model '+(useKnowledge?'active':'')} onClick={()=>setUseKnowledge(!useKnowledge)}
          title="提问时先检索已导入的知识库，把命中片段作为参考材料">
          <strong>知识库引用</strong><small>{useKnowledge?'已开启 · 回答有据可依':'已关闭'}</small>
        </button>
      </div>
      <div className="ask-input">
        <Sparkles size={19}/>
        <input value={query} onChange={e=>setQuery(e.target.value)} placeholder={rounds.length?'接着上次继续问…':'问一个可以直接回答的问题，例如：RAG 的召回和重排分别解决什么…'} maxLength={300} aria-label="直答问题"
          onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();void ask();}}}/>
        <button className="send" onClick={()=>void ask()} disabled={busy} aria-label="提问">{busy?<LoaderCircle className="spin" size={19}/>:<ArrowUp size={19}/>}</button>
      </div>
      <div className="ask-footer"><ShieldCheck size={13}/>每次提问消耗 1 次直答额度 · 自动带上最近 3 轮上下文</div>
    </section>

    {error&&<div className="context-banner"><Info size={16}/><p>{error}</p></div>}

    {busy&&<div className="ask-loading"><LoaderCircle className="spin" size={18}/>正在检索并生成回答…</div>}

    {!busy&&rounds.length===0&&!error&&<div className="empty-state small">
      <MessageSquare size={34}/>
      <h2>还没有提问</h2>
      <p>直答适合快速弄懂一个概念或结论。要留下可引用的证据，请使用「创建研究」。</p>
      <div className="empty-actions">
        <button className="primary" onClick={()=>navigate('home')}>创建研究 <ArrowRight size={15}/></button>
        <button className="button secondary" onClick={()=>navigate('hot')}>从热榜选题</button>
      </div>
    </div>}

    {rounds.map((r,i)=>{
      const followups=generateFollowups(r.result.answer,r.question);
      return <article key={i} className="ask-round">
        <div className="ask-round-q">
          <span className="pill blue">问</span>
          <p>{r.question}</p>
          <button className="ask-round-remove" onClick={()=>removeRound(i)} aria-label="删除这一轮" title="删除这一轮"><Trash2 size={13}/></button>
        </div>
        <div className="ask-round-a">
          <div className="ask-round-meta">
            <span className="pill neutral">{MODELS.find(m=>m.id===r.result.model)?.name||r.result.model}</span>
            <small>{new Date(r.result.retrievedAt).toLocaleString('zh-CN')}</small>
          </div>
          <div className="ask-answer">{r.result.answer||'（本次没有返回正文）'}</div>
          {r.result.reasoning&&<div className="ask-reasoning">
            <button className="text-button" onClick={()=>setOpenReasoning(openReasoning===i?null:i)}>
              {openReasoning===i?<ChevronDown size={13}/>:<ChevronRight size={13}/>}查看推理过程
            </button>
            {openReasoning===i&&<pre>{r.result.reasoning}</pre>}
          </div>}
          {r.knowledgeNote&&<p className="ask-kb-note"><Info size={12}/>{r.knowledgeNote}</p>}
          <p className="disclaimer">{r.result.note}</p>

          {followups.length>0&&<div className="ask-followups">
            <span className="ask-followup-label"><Send size={12}/>继续追问</span>
            <div className="ask-followup-list">
              {followups.map(fq=><button key={fq} type="button" className="ask-followup" disabled={busy} onClick={()=>void ask(fq)}>
                {fq}<ChevronRight size={12}/>
              </button>)}
            </div>
          </div>}
        </div>
      </article>;
    })}

    <div className="bottom-caption">直答是入口，不是终点。<span>需要可追溯的结论时，请用真实材料建立研究</span></div>
  </main>;
}
