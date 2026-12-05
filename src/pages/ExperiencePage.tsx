import React,{useEffect,useState} from 'react';
import {LoaderCircle,Info,AlertTriangle,Quote,Target,FileText,Sparkles,Copy,ShieldCheck} from 'lucide-react';
import type {ExperienceSample} from '../types';
import {fetchExperienceSample,copyExperienceStructure} from '../api';
import {PageHeading} from '../components/PageHeading';

type Props={
  navigate:(p:string)=>void;
  openProject:(id:string)=>void;
  setNotice:(v:string)=>void;
  setError:(v:string)=>void;
};

export function ExperiencePage({navigate,openProject,setNotice,setError}:Props){
  const [sample,setSample]=useState<ExperienceSample|null>(null);
  const [step,setStep]=useState(1);
  const [selected,setSelected]=useState(0);
  const [busy,setBusy]=useState(false);

  useEffect(()=>{fetchExperienceSample().then(setSample).catch(e=>setError('体验数据加载失败：'+(e instanceof Error?e.message:String(e))));},[setError]);

  async function copy(){
    setBusy(true);
    try{
      const r=await copyExperienceStructure();
      setNotice(r.note);
      openProject(r.projectId);
    }catch(e){setNotice('复制失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setBusy(false);}
  }

  if(!sample)return <main className="page experience-page"><div className="empty-state small"><LoaderCircle className="spin" size={28}/><p>正在载入体验示例…</p></div></main>;

  const claim=sample.exploration.claims[selected];

  return <main className="page experience-page">
    <PageHeading kicker="GUIDED EXPERIENCE" title="先看懂，再决定要不要用" description="不需要凭证、不上传资料。这里的材料、分值与结论都是自编教学示例，用于展示链路，不会写入你的正式项目。">
      <button className="button secondary" onClick={()=>void copy()} disabled={busy}>{busy?<LoaderCircle className="spin" size={15}/>:<Copy size={15}/>}复制空白项目结构</button>
    </PageHeading>

    <div className="experience-badge"><Sparkles size={15}/><strong>{sample.badge}</strong><span>{sample.note}</span></div>

    <div className="experience-steps">{sample.steps.map(s=><button key={s.id} className={step===s.id?'active':''} onClick={()=>setStep(s.id)}><span className="exp-num">{s.id}</span><span><strong>{s.title}</strong><small>{s.detail}</small></span></button>)}</div>

    <div className="experience-stage">
      {step===1&&<section className="exp-panel">
        <h2>{sample.project.title}</h2>
        <p className="exp-goal">目标：{sample.project.goal}</p>
        <p className="muted">范围：{sample.project.scope}</p>
        <div className="exp-tree">{sample.project.questions.map(q=><div key={q.id} className="exp-q"><span className="q-root-dot"/><div><strong>{q.label}</strong><small>{q.status==='answered'?'已回答':q.status==='in_progress'?'进行中':'未开始'}{q.id==='q1'?' · 已关联 1 次研究':''}</small></div></div>)}</div>
        <p className="disclaimer"><Info size={13}/>问题树先拆问题，再找材料。系统不会替你判定「已回答」。</p>
      </section>}

      {step===2&&<section className="exp-panel">
        <h2>每条结论都能打开依据</h2>
        <div className="exp-claims">{sample.exploration.claims.map((c,i)=><button key={c.id} className={'exp-claim '+(selected===i?'active':'')} onClick={()=>setSelected(i)}><span className="claim-number">{(i+1).toString().padStart(2,'0')}</span><div><p>{c.text}</p><small>条件：{c.condition}</small></div></button>)}</div>
        {claim&&<div className="exp-evidence">
          <h4><Quote size={15}/>证据原文</h4>
          <mark>{claim.evidence.quote}</mark>
          <div className="exp-evidence-meta">
            <span>片段位置已校验</span>
            <span>来源：{sample.exploration.sources.find(s=>s.id===claim.evidence.sourceId)?.title}</span>
            <span className="pill neutral">仅证明片段存在</span>
          </div>
        </div>}
        <p className="disclaimer"><Info size={13}/>「引文已核验」不等于事实正确，也不等于来源独立。</p>
      </section>}

      {step===3&&<section className="exp-panel">
        <h2>先看条件，再看观点</h2>
        <div className="exp-relations">{sample.exploration.relations.map(r=>{const label={conditional_difference:'条件差异',compatible:'观点兼容',value_preference_difference:'价值取舍',insufficient_context:'上下文不足'}[r.type]||r.type;return <div key={r.id} className="exp-relation"><span className="pill lavender">{label}</span><p>{r.reason}</p></div>;})}</div>
        <table className="condition-table"><thead><tr><th>摘录</th><th>适用条件</th></tr></thead><tbody>{sample.exploration.claims.map(c=><tr key={c.id}><td>{c.text.length>44?c.text.slice(0,44)+'…':c.text}</td><td>{c.condition}</td></tr>)}</tbody></table>
        <p className="disclaimer"><Info size={13}/>条件不同不等于谁对谁错。示例关系是预设教学值，不是算法准确率证明。</p>
      </section>}

      {step===4&&<section className="exp-panel">
        <h2>决策：硬约束先行，未知保持未知</h2>
        <table className="decision-matrix exp-matrix"><thead><tr><th>维度</th>{sample.decision.options.map(o=><th key={o.id}>{o.name}</th>)}</tr></thead><tbody>{sample.decision.criteria.map(c=><tr key={c.id}><th>{c.name}<small>{c.kind==='hard'?'硬约束':`权重 ${c.weight}`} · {c.direction==='higher'?'越高越好':'越低越好'}</small></th>{sample.decision.options.map(o=>{const cell=o.scores[c.id];return <td key={o.id} className={cell&&typeof cell.value==='number'?'filled':'unknown'}>{cell&&typeof cell.value==='number'?cell.value:'未知'}</td>;})}</tr>)}</tbody></table>
        <div className="exp-result">
          {sample.decisionResult.ranking.map(r=><div key={r.optionId} className="result-row"><span className="result-rank">{r.rank}</span><div><strong>{r.name}</strong><small>可比分 {r.score} · 覆盖 {Math.round(r.coverage*100)}% 偏好权重</small><div className="result-bar"><span style={{width:`${r.score||0}%`}}/></div></div></div>)}
          {sample.decisionResult.unverified.map(r=><p key={r.optionId} className="exp-unverified"><AlertTriangle size={14}/>{r.name}：{r.blocked?.detail}</p>)}
          {sample.decisionResult.flips.map(f=><p key={f.criterionId} className="exp-flip"><Target size={14}/>{f.detail}</p>)}
        </div>
        <p className="disclaimer">{sample.decisionResult.disclaimer}</p>
      </section>}

      {step===5&&<section className="exp-panel">
        <h2>同一证据，生成一份可交付的成果</h2>
        <div className="exp-artifact">
          <div className="artifact-title"><FileText size={16}/>{sample.artifact.title}</div>
          {sample.artifact.sections.map(s=><div key={s.id} className="exp-artifact-section"><h4>{s.heading}</h4><pre>{s.body}</pre></div>)}
        </div>
        <div className="exp-citations">{sample.artifact.citations.map(c=><div key={c.n} className="citation-row"><span className="citation-n">{c.n}</span><div><strong>{c.source?.title||'来源缺失'}</strong><p>“{c.quote.slice(0,90)}…”</p></div></div>)}</div>
        <p className="disclaimer"><Info size={13}/>成果由已保存证据按规则整理，引用编号可追溯；编辑正文不会自动改变引用。</p>
      </section>}
    </div>

    <div className="experience-foot">
      <div><ShieldCheck size={17}/><span>体验数据不消耗凭证、不写入正式项目、不向外部平台发布。</span></div>
      <div>
        <button className="button secondary" onClick={()=>navigate('home')}>退出体验</button>
        <button className="primary" onClick={()=>void copy()} disabled={busy}>{busy?<LoaderCircle className="spin" size={15}/>:<Copy size={15}/>}复制结构，开始自己的项目</button>
      </div>
    </div>
  </main>;
}
