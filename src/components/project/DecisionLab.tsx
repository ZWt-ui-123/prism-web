import React,{useMemo,useState} from 'react';
import {Plus,Trash2,Check,AlertTriangle,Info,LoaderCircle,Link2,Save,Target} from 'lucide-react';
import type {Decision,DecisionCriterion,DecisionCell,DecisionEvaluation} from '../../types';
import {createDecision,updateDecision,evaluateDecision,deleteDecision} from '../../api';

type ClaimRef={claimId:string;explorationId:string;text:string;condition:string};

type Props={
  projectId:string;
  decisions:Decision[];
  claims:ClaimRef[];
  onRefresh:()=>Promise<void>;
  setNotice:(v:string)=>void;
};

const emptyCell=():DecisionCell=>({value:null,note:'',evidence:null});
const clone=(d:Decision):Decision=>JSON.parse(JSON.stringify(d));

export function DecisionLab({projectId,decisions,claims,onRefresh,setNotice}:Props){
  const [activeId,setActiveId]=useState<string>(decisions[0]?.id||'');
  const [draft,setDraft]=useState<Decision|null>(decisions[0]?clone(decisions[0]):null);
  const [evaluation,setEvaluation]=useState<DecisionEvaluation|null>(null);
  const [busy,setBusy]=useState(false);
  const [editStructure,setEditStructure]=useState(false);
  const [openCell,setOpenCell]=useState('');
  const [creating,setCreating]=useState(decisions.length===0);
  const [newTitle,setNewTitle]=useState('');
  const [newOptions,setNewOptions]=useState(['方案 A','方案 B']);
  const [newCriteria,setNewCriteria]=useState([{name:'效果',weight:4,direction:'higher' as 'higher'|'lower',kind:'preference' as 'hard'|'preference'},{name:'成本',weight:3,direction:'lower' as 'higher'|'lower',kind:'preference' as 'hard'|'preference'}]);

  const active=decisions.find(d=>d.id===activeId)||decisions[0]||null;

  function pick(id:string){
    const d=decisions.find(x=>x.id===id);
    setActiveId(id);setDraft(d?clone(d):null);setEvaluation(null);setCreating(false);
  }

  const setCell=(optionId:string,criterionId:string,patch:Partial<DecisionCell>)=>{
    if(!draft)return;
    const next=clone(draft);
    const option=next.options.find(o=>o.id===optionId);if(!option)return;
    option.scores[criterionId]={...(option.scores[criterionId]||emptyCell()),...patch};
    setDraft(next);
  };

  async function save(notice='判断记录已保存。'){
    if(!draft)return null;
    setBusy(true);
    try{
      const saved=await updateDecision(draft.id,{title:draft.title,options:draft.options,criteria:draft.criteria,decision:draft.decision||'',note:draft.note||''});
      setDraft(clone(saved));await onRefresh();setNotice(notice);
      return saved;
    }catch(e){setNotice('保存失败：'+(e instanceof Error?e.message:String(e)));return null;}
    finally{setBusy(false);}
  }

  async function evaluate(){
    const saved=await save('已保存当前取值，并按这些取值计算。');
    if(!saved)return;
    setBusy(true);
    try{setEvaluation(await evaluateDecision(saved.id));}
    catch(e){setNotice('计算失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setBusy(false);}
  }

  async function create(){
    if(!newTitle.trim()){setNotice('先给这份判断起个名字。');return;}
    const options=newOptions.map(x=>x.trim()).filter(Boolean);
    const criteria=newCriteria.filter(c=>c.name.trim());
    if(options.length<2){setNotice('至少需要两个备选方案。');return;}
    if(!criteria.length){setNotice('至少需要一个比较维度。');return;}
    setBusy(true);
    try{
      const d=await createDecision(projectId,{title:newTitle.trim(),options:options.map(name=>({name})),criteria});
      await onRefresh();setCreating(false);setNewTitle('');
      setActiveId(d.id);setDraft(clone(d));setEvaluation(await evaluateDecision(d.id));
      setNotice('判断记录已建立。接下来为每个方案填写取值；不知道就留未知。');
    }catch(e){setNotice('创建失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setBusy(false);}
  }

  const hardCount=draft?.criteria.filter(c=>c.kind==='hard').length||0;
  const filled=useMemo(()=>{
    if(!draft)return 0;
    let n=0;
    for(const o of draft.options)for(const c of draft.criteria)if(typeof o.scores[c.id]?.value==='number')n++;
    return n;
  },[draft]);

  return <section className="decision-lab">
    <div className="section-heading"><div><h2>决策实验室</h2><p>先分清硬约束与偏好，再比较。缺失值保持未知，不按 0 分处理。</p></div>
      {!!decisions.length&&<button className="button secondary" onClick={()=>setCreating(!creating)}><Plus size={15}/>新的判断</button>}
    </div>

    {!!decisions.length&&<div className="decision-tabs">{decisions.map(d=><button key={d.id} className={d.id===activeId?'active':''} onClick={()=>pick(d.id)}>{d.title}<small>{d.options.length} 方案 · {d.criteria.length} 维度</small></button>)}</div>}

    {creating&&<div className="decision-create">
      <label>这份判断要回答什么<input value={newTitle} onChange={e=>setNewTitle(e.target.value)} maxLength={120} placeholder="例如：为小团队选择知识检索方案"/></label>
      <div className="decision-create-grid">
        <div><h4>备选方案</h4>{newOptions.map((o,i)=><div key={i} className="inline-field"><input value={o} onChange={e=>setNewOptions(newOptions.map((x,j)=>j===i?e.target.value:x))} aria-label={'方案 '+(i+1)} maxLength={60}/>{newOptions.length>2&&<button className="icon-btn" aria-label="删除方案" onClick={()=>setNewOptions(newOptions.filter((_,j)=>j!==i))}><Trash2 size={14}/></button>}</div>)}<button className="text-button" onClick={()=>setNewOptions([...newOptions,''])}><Plus size={13}/>添加方案</button></div>
        <div><h4>比较维度</h4>{newCriteria.map((c,i)=><div key={i} className="inline-field multi">
          <input value={c.name} onChange={e=>setNewCriteria(newCriteria.map((x,j)=>j===i?{...x,name:e.target.value}:x))} aria-label={'维度 '+(i+1)} maxLength={40} placeholder="维度名"/>
          <select value={c.direction} aria-label="方向" onChange={e=>setNewCriteria(newCriteria.map((x,j)=>j===i?{...x,direction:e.target.value as 'higher'|'lower'}:x))}><option value="higher">越高越好</option><option value="lower">越低越好</option></select>
          <select value={c.kind} aria-label="类型" onChange={e=>setNewCriteria(newCriteria.map((x,j)=>j===i?{...x,kind:e.target.value as 'hard'|'preference'}:x))}><option value="preference">偏好</option><option value="hard">硬约束</option></select>
          {newCriteria.length>1&&<button className="icon-btn" aria-label="删除维度" onClick={()=>setNewCriteria(newCriteria.filter((_,j)=>j!==i))}><Trash2 size={14}/></button>}
        </div>)}<button className="text-button" onClick={()=>setNewCriteria([...newCriteria,{name:'',weight:3,direction:'higher',kind:'preference'}])}><Plus size={13}/>添加维度</button></div>
      </div>
      <p className="disclaimer">硬约束用于一票否决：不达标的方案会被单独列出，而不是被平均分稀释。</p>
      <div className="decision-create-actions"><button className="button secondary" onClick={()=>{setCreating(false);if(!decisions.length)setNotice('项目里还没有判断记录，可随时再建。');}}>取消</button><button className="primary" onClick={()=>void create()} disabled={busy}>{busy?<LoaderCircle className="spin" size={15}/>:<Check size={15}/>}建立判断记录</button></div>
    </div>}

    {draft&&!creating&&<>
      <div className="decision-toolbar">
        <label className="decision-title">判断名称<input value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})} maxLength={120}/></label>
        <div className="decision-actions">
          <button className="button secondary" onClick={()=>setEditStructure(!editStructure)}>编辑结构</button>
          <button className="button secondary" onClick={()=>void save()} disabled={busy}><Save size={15}/>保存取值</button>
          <button className="primary" onClick={()=>void evaluate()} disabled={busy}>{busy?<LoaderCircle className="spin" size={15}/>:<Target size={15}/>}计算并查看排序</button>
        </div>
      </div>
      <div className="decision-status">
        <span>{draft.options.length} 个方案</span><span>{draft.criteria.length} 个维度（{hardCount} 个硬约束）</span>
        <span>已填 {filled}/{draft.options.length*draft.criteria.length} 个取值</span>
        <span className="muted">空值 = 未知，不参与计算</span>
      </div>

      {editStructure&&<div className="decision-structure">
        <div>
          <h4>备选方案</h4>
          {draft.options.map((o,i)=><div key={o.id} className="inline-field">
            <input value={o.name} onChange={e=>{const n=clone(draft);n.options[i].name=e.target.value;setDraft(n);}} maxLength={60} aria-label={'方案名 '+(i+1)}/>
            <input value={o.note} onChange={e=>{const n=clone(draft);n.options[i].note=e.target.value;setDraft(n);}} maxLength={300} placeholder="说明（可选）" aria-label={'方案说明 '+(i+1)}/>
            {draft.options.length>2&&<button className="icon-btn" aria-label="删除方案" onClick={()=>{const n=clone(draft);n.options.splice(i,1);setDraft(n);}}><Trash2 size={14}/></button>}
          </div>)}
          <button className="text-button" onClick={()=>{const n=clone(draft);n.options.push({id:crypto.randomUUID(),name:'新方案',note:'',scores:{}});setDraft(n);}}><Plus size={13}/>添加方案</button>
        </div>
        <div>
          <h4>比较维度</h4>
          {draft.criteria.map((c,i)=><div key={c.id} className="criteria-edit">
            <div className="inline-field multi">
              <input value={c.name} onChange={e=>{const n=clone(draft);n.criteria[i].name=e.target.value;setDraft(n);}} maxLength={40} aria-label={'维度名 '+(i+1)}/>
              <select value={c.direction} aria-label="方向" onChange={e=>{const n=clone(draft);n.criteria[i].direction=e.target.value as 'higher'|'lower';setDraft(n);}}><option value="higher">越高越好</option><option value="lower">越低越好</option></select>
              <select value={c.kind} aria-label="类型" onChange={e=>{const n=clone(draft);n.criteria[i].kind=e.target.value as 'hard'|'preference';setDraft(n);}}><option value="preference">偏好</option><option value="hard">硬约束</option></select>
              {draft.criteria.length>1&&<button className="icon-btn" aria-label="删除维度" onClick={()=>{const n=clone(draft);n.criteria.splice(i,1);setDraft(n);}}><Trash2 size={14}/></button>}
            </div>
            <div className="inline-field multi">
              <label className="mini">权重<input type="number" min={0} max={5} step={1} value={c.weight} onChange={e=>{const n=clone(draft);n.criteria[i].weight=Math.max(0,Math.min(5,Number(e.target.value)||0));setDraft(n);}}/></label>
              <label className="mini">单位<input value={c.unit} onChange={e=>{const n=clone(draft);n.criteria[i].unit=e.target.value.slice(0,12);setDraft(n);}} placeholder="可选"/></label>
              <label className="mini">门槛<input type="number" value={c.threshold??''} onChange={e=>{const n=clone(draft);n.criteria[i].threshold=e.target.value===''?null:Number(e.target.value);setDraft(n);}} placeholder="硬约束必填"/></label>
            </div>
          </div>)}
          <button className="text-button" onClick={()=>{const n=clone(draft);n.criteria.push({id:crypto.randomUUID(),name:'新维度',kind:'preference',direction:'higher',weight:3,unit:'',threshold:null,min:null,max:null});setDraft(n);}}><Plus size={13}/>添加维度</button>
        </div>
      </div>}

      <div className="decision-matrix-wrap">
        <table className="decision-matrix">
          <thead><tr><th>比较维度</th>{draft.options.map(o=><th key={o.id}>{o.name}{o.note&&<small>{o.note}</small>}</th>)}</tr></thead>
          <tbody>{draft.criteria.map(c=><tr key={c.id}>
            <th><span>{c.name}</span><small>{c.kind==='hard'?'硬约束':`权重 ${c.weight}`} · {c.direction==='higher'?'越高越好':'越低越好'}{c.unit?` · ${c.unit}`:''}{c.kind==='hard'&&c.threshold!==null?` · 门槛 ${c.threshold}`:''}</small></th>
            {draft.options.map(o=>{
              const cell=o.scores[c.id]||emptyCell();
              const key=o.id+':'+c.id;
              return <td key={key} className={typeof cell.value==='number'?'filled':'unknown'}>
                <div className="cell-line">
                  <input type="number" step="any" value={cell.value===null?'':cell.value} aria-label={`${o.name} 的 ${c.name} 取值`} placeholder="未知"
                    onChange={e=>setCell(o.id,c.id,{value:e.target.value===''?null:Number(e.target.value)})}/>
                  <button className={'icon-btn cell-link '+(cell.evidence?'linked':'')} title={cell.evidence?'已关联证据':'关联证据或备注'} aria-label="关联证据或备注" onClick={()=>setOpenCell(openCell===key?'':key)}><Link2 size={13}/></button>
                </div>
                {openCell===key&&<div className="cell-pop">
                  <label>备注<input value={cell.note} onChange={e=>setCell(o.id,c.id,{note:e.target.value})} maxLength={200} placeholder="这个数值从哪来？"/></label>
                  <label>关联摘录<select value={cell.evidence?cell.evidence.claimId:''} onChange={e=>{
                    const claim=claims.find(x=>x.claimId===e.target.value);
                    setCell(o.id,c.id,{evidence:claim?{explorationId:claim.explorationId,claimId:claim.claimId,quote:claim.text.slice(0,400)}:null});
                  }}>
                    <option value="">不关联</option>
                    {claims.filter(x=>x.text).slice(0,30).map(x=><option key={x.explorationId+x.claimId} value={x.claimId}>{x.text.slice(0,28)}</option>)}
                  </select></label>
                  {cell.evidence&&<p className="cell-quote">“{cell.evidence.quote.slice(0,80)}…”</p>}
                  <button className="text-button" onClick={()=>setOpenCell('')}>收起</button>
                </div>}
              </td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>

      <div className="decision-conclusion">
        <label>你的结论（由人填写，不由系统代写）<textarea value={draft.decision||''} onChange={e=>setDraft({...draft,decision:e.target.value})} rows={3} maxLength={600} placeholder="例如：先选 A，因为硬约束达标且成本在预算内；若调用量翻倍则重新评估。"/></label>
        <label>仍未解决的风险<textarea value={draft.note||''} onChange={e=>setDraft({...draft,note:e.target.value})} rows={2} maxLength={1200} placeholder="写清哪些结论还缺证据。"/></label>
      </div>

      {evaluation&&<div className="decision-result">
        <div className="result-head"><h3>计算结果</h3><span className="pill neutral">仅在本记录条件与权重下成立</span></div>
        {evaluation.ranking.length===0&&<p className="muted">没有可排序的方案：要么取值全为未知，要么都被硬约束拦下。</p>}
        {evaluation.ranking.map(r=><div key={r.optionId} className={'result-row rank-'+r.rank}>
          <span className="result-rank">{r.rank}</span>
          <div><strong>{r.name}</strong><small>可比分 {r.score} · 覆盖 {Math.round(r.coverage*100)}% 偏好权重{r.unknownCriteria?` · ${r.unknownCriteria} 项未知`:''}</small>
            <div className="result-bar"><span style={{width:`${r.score||0}%`}}/></div>
          </div>
        </div>)}
        {evaluation.gap!==null&&<p className="result-gap">前两名相差 {evaluation.gap} 分。{evaluation.gap<10?'差距很小，权重或单个取值变化就可能改变排序。':'差距较大，但仍需确认取值来源。'}</p>}
        {evaluation.excluded.length>0&&<div className="result-block warning"><h4><AlertTriangle size={15}/>硬约束未通过</h4>{evaluation.excluded.map(e=><p key={e.optionId}>{e.name}：{e.blocked?.detail}</p>)}</div>}
        {evaluation.unverified.length>0&&<div className="result-block"><h4><Info size={15}/>无法判定</h4>{evaluation.unverified.map(e=><p key={e.optionId}>{e.name}：{e.blocked?.detail}</p>)}</div>}
        {evaluation.flips.length>0&&<div className="result-block"><h4>会发生翻转的条件</h4>{evaluation.flips.map(f=><p key={f.criterionId+f.factor}>{f.detail}</p>)}</div>}
        <p className="disclaimer">{evaluation.disclaimer}</p>
      </div>}
      <div className="decision-foot">
        <button className="text-button danger" onClick={async()=>{if(!confirm('删除这份判断记录？已填写的取值会一起删除。'))return;try{await deleteDecision(draft.id);setDraft(null);setEvaluation(null);setActiveId('');setCreating(true);await onRefresh();setNotice('判断记录已删除。');}catch(e){setNotice('删除失败：'+(e instanceof Error?e.message:String(e)));}}}><Trash2 size={14}/>删除这份判断</button>
        <span className="muted">计算不调用模型，结果可复现。</span>
      </div>
    </>}

    {!!active&&!draft&&!creating&&<p className="muted">选择一份判断记录开始编辑。</p>}
  </section>;
}
