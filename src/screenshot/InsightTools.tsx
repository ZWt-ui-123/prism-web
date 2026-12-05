import React,{useEffect,useState} from 'react';
import {Clock,MessagesSquare,GitCompareArrows,Flame,Compass,Eraser,TrendingDown,Coins,LoaderCircle,Play} from 'lucide-react';
import {toolFreshness,toolComments,toolMediate,toolAdvocate,toolNext,toolRedact,toolUncertainty,toolCost} from './api';
import type {ScreenshotEvidence,Freshness,CommentNode,Mediation,Redaction,Uncertainty,CostEstimate,DiffResult} from './types';

type Props={items:ScreenshotEvidence[];setNotice:(v:string)=>void;setError:(v:string)=>void};
const advocateItems=(items:ScreenshotEvidence[])=>items.map(it=>({userConfirmed:it.userConfirmed,ocrConfidence:it.ocrConfidence,condition:it.condition,author:it.author,freshnessStatus:''}));

export function InsightTools({items,setError}:Props){
  const [evId,setEvId]=useState(items[0]?.id||'');
  const [bId,setBId]=useState(items[1]?.id||items[0]?.id||'');
  const [topic,setTopic]=useState('');
  const [busy,setBusy]=useState<Record<string,boolean>>({});
  const [fresh,setFresh]=useState<Freshness|null>(null);
  const [comments,setComments]=useState<CommentNode[]|null>(null);
  const [mediate,setMediate]=useState<Mediation|null>(null);
  const [advocate,setAdvocate]=useState<string[]|null>(null);
  const [next,setNext]=useState<{text:string;gain:string}[]|null>(null);
  const [redact,setRedact]=useState<Redaction|null>(null);
  const [uncert,setUncert]=useState<Uncertainty|null>(null);
  const [cost,setCost]=useState<CostEstimate|null>(null);

  const ev=items.find(i=>i.id===evId)||null;
  const evB=items.find(i=>i.id===bId)||null;
  useEffect(()=>{if(!evId&&items[0])setEvId(items[0].id);},[items,evId]);

  async function run(key:string,fn:()=>Promise<void>){
    setBusy(b=>({...b,[key]:true}));
    try{await fn();}catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(b=>({...b,[key]:false}));}
  }
  const Btn=({k,onClick}:{k:string;onClick:()=>void})=><button className="ss-mini-btn" disabled={busy[k]||!ev} onClick={onClick}>{busy[k]?<LoaderCircle className="spin" size={12}/>:<Play size={12}/>}运行</button>;

  if(!items.length)return <div className="ss-empty"><Compass size={34}/><strong>先导入证据</strong><p>洞察工具基于你的截图证据运行。到「导入工作台」添加材料后再回来。</p></div>;

  return <div>
    <div className="ss-lib-toolbar">
      <div className="ss-field" style={{flex:1,marginBottom:0}}><label>主证据</label>
        <select value={evId} onChange={e=>setEvId(e.target.value)}>{items.map(it=><option key={it.id} value={it.id}>{it.title}</option>)}</select>
      </div>
      <div className="ss-field" style={{flex:1,marginBottom:0}}><label>主题（用于下一问）</label><input value={topic} onChange={e=>setTopic(e.target.value)} placeholder="例如：方案选型"/></div>
    </div>
    <div className="ss-tools">
      <section className="ss-panel">
        <h3><Clock size={16}/>证据保鲜期</h3>
        <p className="ss-hint">识别时间敏感标记，按证据年龄判断是否过期。</p>
        <Btn k="fresh" onClick={()=>void run('fresh',async()=>setFresh(await toolFreshness(ev!.text,ev!.capturedAt)))}/>
        {fresh&&<div className="ss-tool-out">
          <span className={'ss-tag '+fresh.status}>{({fresh:'新鲜',aging:'留意',stale:'过期',unknown:'未知'} as Record<string,string>)[fresh.status]}</span>
          {fresh.ageDays!=null&&<span className="ss-tag unknown">{fresh.ageDays} 天</span>}
          <p style={{marginTop:8}}>{fresh.note}</p>
          {fresh.markers.length>0&&<p style={{marginTop:6,color:'var(--text-3)'}}>标记：{fresh.markers.join('、')}</p>}
        </div>}
      </section>

      <section className="ss-panel">
        <h3><MessagesSquare size={16}/>评论区证据树</h3>
        <p className="ss-hint">从文本还原评论层级，把反驳挂到主张上。</p>
        <Btn k="comments" onClick={()=>void run('comments',async()=>setComments((await toolComments(ev!.text)).nodes))}/>
        {comments&&<div className="ss-tool-out">
          {comments.length===0?<p>未识别到评论结构。</p>:comments.slice(0,12).map(c=><div key={c.id} className={'ss-comment'+(c.kind==='reply'?' reply':'')}><strong>{c.author}</strong>：{c.text}{c.likes>0&&<small>赞 {c.likes}</small>}</div>)}
        </div>}
      </section>

      <section className="ss-panel">
        <h3><GitCompareArrows size={16}/>分歧调解器</h3>
        <p className="ss-hint">先对齐条件，再判断是否真的对立。</p>
        <div className="ss-field"><label>对照证据 B</label><select value={bId} onChange={e=>setBId(e.target.value)}>{items.map(it=><option key={it.id} value={it.id}>{it.title}</option>)}</select></div>
        <Btn k="mediate" onClick={()=>void run('mediate',async()=>setMediate(await toolMediate(ev!.text,evB!.text)))}/>
        {mediate&&<div className="ss-tool-out">
          <span className="ss-tag unknown">{({conditional_difference:'条件差异',compatible:'观点兼容',value_preference_difference:'价值取舍',insufficient_context:'上下文不足'} as Record<string,string>)[mediate.verdict]}</span>
          <p style={{marginTop:8}}>{mediate.explanation}</p>
          <p style={{marginTop:6,color:'var(--text-3)'}}>A 条件：{mediate.conditionA} · B 条件：{mediate.conditionB}</p>
        </div>}
      </section>

      <section className="ss-panel">
        <h3><Flame size={16}/>魔鬼质询</h3>
        <p className="ss-hint">从证据缺口反向生成最尖锐的反问，对抗确认偏误。</p>
        <Btn k="advocate" onClick={()=>void run('advocate',async()=>setAdvocate((await toolAdvocate(advocateItems(items))).questions))}/>
        {advocate&&<div className="ss-tool-out">{advocate.map((q,i)=><div key={i} className="ss-question"><span className="ss-q-n">{i+1}</span><span>{q}</span></div>)}</div>}
      </section>

      <section className="ss-panel">
        <h3><Compass size={16}/>下一问推荐</h3>
        <p className="ss-hint">按信息增益给出最能降低不确定度的子问题。</p>
        <Btn k="next" onClick={()=>void run('next',async()=>setNext((await toolNext(advocateItems(items),topic||ev!.title)).suggestions))}/>
        {next&&<div className="ss-tool-out">{next.map((s,i)=><div key={i} className="ss-question"><span className="ss-q-n">{i+1}</span><span>{s.text}<small style={{display:'block',color:'var(--text-3)'}}>增益：{s.gain}</small></span></div>)}</div>}
      </section>

      <section className="ss-panel">
        <h3><Eraser size={16}/>本地脱敏</h3>
        <p className="ss-hint">识别手机号、邮箱、证件号并打码；原图不上传。</p>
        <Btn k="redact" onClick={()=>void run('redact',async()=>setRedact(await toolRedact(ev!.text)))}/>
        {redact&&<div className="ss-tool-out">
          <span className="ss-tag unknown">命中 {redact.hits.length} 处</span>
          <div className="ss-redacted" style={{marginTop:8}}>{redact.redacted}</div>
        </div>}
      </section>

      <section className="ss-panel">
        <h3><TrendingDown size={16}/>不确定度传播</h3>
        <p className="ss-hint">OCR 置信度沿管线衰减为端到端确定度。</p>
        <Btn k="uncert" onClick={()=>void run('uncert',async()=>setUncert(await toolUncertainty(ev!.ocrConfidence??80)))}/>
        {uncert&&<div className="ss-tool-out">
          <span className="ss-tag fresh">端到端 {uncert.endToEnd}%</span>
          <div className="ss-trail">{uncert.trail.map((t,i)=><React.Fragment key={i}>{i>0&&<span className="ss-trail-arrow">→</span>}<span className="ss-trail-node">{t.stage} {t.value}</span></React.Fragment>)}</div>
          <p style={{marginTop:8,color:'var(--text-3)'}}>{uncert.note}</p>
        </div>}
      </section>

      <section className="ss-panel">
        <h3><Coins size={16}/>成本透镜</h3>
        <p className="ss-hint">估算 token 与额度消耗，避免一次长分析烧光额度。</p>
        <Btn k="cost" onClick={()=>void run('cost',async()=>setCost(await toolCost(ev!.text)))}/>
        {cost&&<div className="ss-tool-out">
          <div className="ss-kv"><dt>字符数</dt><dd>{cost.chars}</dd></div>
          <div className="ss-kv"><dt>输入 / 输出 token</dt><dd>{cost.inputTokens} / {cost.outputTokens}</dd></div>
          <div className="ss-kv"><dt>合计</dt><dd>{cost.totalTokens}</dd></div>
          <div className="ss-kv"><dt>预计耗时</dt><dd>约 {cost.estSeconds}s</dd></div>
          <p style={{marginTop:8,color:'var(--text-3)'}}>{cost.note}</p>
        </div>}
      </section>
    </div>
  </div>;
}