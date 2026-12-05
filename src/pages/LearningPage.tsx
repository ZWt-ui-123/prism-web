import React,{useState,useEffect} from 'react';
import {ArrowRight,BookOpen,GraduationCap,Lightbulb,Target,Waypoints,Check,CheckCircle2,Clock,AlertCircle,Network,HelpCircle,ListChecks} from 'lucide-react';
import {PageHeading} from '../components/PageHeading';
import type {Exploration,LearningDag,LearningPath,ReviewItem,ErrorLogEntry,Quiz,ReviewQueue,CrossPath} from '../types';
import {fetchLearningDag,fetchLearningPath,fetchDueReviews,fetchErrorLog,addReviewItem,recordReview,generateQuiz,fetchReviewQueue,fetchCrossPath} from '../api';
import {truncate} from '../utils';

type Props={
  result:Exploration|null;progress:Record<string,boolean>;
  toggleTask:(id:string)=>void;navigate:(p:string)=>void;
  answer:string;setAnswer:(v:string)=>void;
  feedback:string;setFeedback:(v:string)=>void;
  setError:(v:string)=>void;load:(id:string)=>void;
};

// 模板化追问：帮助自检，不伪装成模型生成
const PROBE_TEMPLATES=[
  '这条结论在什么条件下会不成立？',
  '有没有与它相反的案例、数据或经验？',
  '信息来源是谁、为什么值得（或不值得）信任？',
  '如果把它应用到你的具体场景，还需要先确认什么？'
];

export function LearningPage({result,progress,toggleTask,navigate,answer,setAnswer,feedback,setFeedback,setError,load}:Props){
  const [learningDag,setLearningDag]=useState<LearningDag|null>(null);
  const [learningPath,setLearningPath]=useState<LearningPath|null>(null);
  const [dueReviews,setDueReviews]=useState<ReviewItem[]>([]);
  const [errorLog,setErrorLog]=useState<ErrorLogEntry[]>([]);
  const [showPath,setShowPath]=useState(false);
  const [showReviews,setShowReviews]=useState(false);
  const [loading,setLoading]=useState(false);
  const [quiz,setQuiz]=useState<Quiz|null>(null);
  const [quizLoading,setQuizLoading]=useState(false);
  const [quizAnswers,setQuizAnswers]=useState<Record<string,{user:string;shown:boolean;self:string}>>({});
  const [queue,setQueue]=useState<ReviewQueue|null>(null);
  const [crossPath,setCrossPath]=useState<CrossPath|null>(null);
  const [showProbes,setShowProbes]=useState(false);

  useEffect(()=>{fetchReviewQueue().then(setQueue).catch(()=>{});fetchCrossPath().then(setCrossPath).catch(()=>{});},[]);

  useEffect(()=>{
    if(!result)return;
    setLoading(true);
    Promise.allSettled([
      fetchLearningDag(result.id),
      fetchDueReviews(),
      fetchErrorLog()
    ]).then(([d,dr,el])=>{
      if(d.status==='fulfilled')setLearningDag(d.value);
      if(dr.status==='fulfilled')setDueReviews(dr.value);
      if(el.status==='fulfilled')setErrorLog(el.value);
    }).finally(()=>setLoading(false));
  },[result?.id]);

  const countDone=Object.values(progress).filter(Boolean).length;

  const handleGenerateQuiz=async()=>{
    if(!result)return;
    setQuizLoading(true);
    try{
      const q=await generateQuiz(result.id);
      setQuiz(q);setQuizAnswers({});
    }catch(e){setError('生成测验失败：'+(e instanceof Error?e.message:String(e))+'。已有学习记录保留。');}
    finally{setQuizLoading(false);}
  };

  const handleGeneratePath=async()=>{
    if(!result)return;
    setLoading(true);
    try{setLearningPath(await fetchLearningPath(result.id,{time:'适中',experience:'有一些了解',goal:'理解概念'}));setShowPath(true);}
    catch(e){setError('学习路线生成失败：'+(e instanceof Error?e.message:String(e))+'。已保留现有研究记录，可稍后重试。');}
    finally{setLoading(false);}
  };

  // 跨研究学习顺序：概念密度 → 条件清晰度 → 是否关联过项目（规则公开）
  const crossPathPanel=crossPath&&crossPath.steps.length>0&&<div className="cross-path">
    <h3><Waypoints size={15}/>推荐学习顺序（跨研究）</h3>
    <p className="muted">{crossPath.note}</p>
    {crossPath.steps.map((s,i)=><div key={s.explorationId} className="cross-step">
      <b>0{i+1}</b>
      <div><strong>{truncate(s.query,32)}</strong><small>{s.reason}</small></div>
      {s.selfDone<3&&<button className="text-button" onClick={()=>load(s.explorationId)}>去自检 <ArrowRight size={12}/></button>}
      {s.selfDone===3&&<span className="pill mint">已完成</span>}
    </div>)}
  </div>;

  if(!result)return <main className="page learning-page">
    <PageHeading kicker="LEARNING SPACE" title="理解与自测" description="读完不等于学会。三个小问题帮你确认：能否用自己的话讲清楚、说清它在什么条件下成立、换个场景是否仍然适用。"><span className="pill mint"><GraduationCap size={14}/>自评 · 不是考试</span></PageHeading>
    {crossPathPanel}
    {queue&&queue.items.length>0&&<div className="review-queue">
      <h3><ListChecks size={15}/>跨研究复习队列（{queue.items.length}）</h3>
      <p className="muted">{queue.note}</p>
      {queue.items.map(item=><div key={item.id} className="queue-row">
        <div><strong>{truncate(item.query,36)}</strong><small>自检 {item.done}/{item.total} · 还差 {item.missing.length} 步</small></div>
        <button className="text-button" onClick={()=>load(item.id)}>继续自检 <ArrowRight size={12}/></button>
      </div>)}
    </div>}
    <div className="empty-state"><BookOpen size={42}/><h2>先选一次要消化的检索</h2><p>学习自检基于一次真实检索的内容。请先在「探索记录」中打开一条检索记录，再回到这里做三步自检。</p><div className="empty-actions"><button className="primary" onClick={()=>navigate('archive')}>打开探索记录 <ArrowRight size={16}/></button><button className="button secondary" onClick={()=>navigate('hot')}>从热榜开始</button></div></div>
  </main>;

  return <main className="page learning-page">
    <PageHeading kicker="LEARNING SPACE" title="理解与自测" description="读完不等于学会。三个小问题帮你确认：能否用自己的话讲清楚、说清它在什么条件下成立、换个场景是否仍然适用。"><span className="pill mint"><GraduationCap size={14}/>自评 · 不是考试</span></PageHeading>
    {crossPathPanel}
    <section className="learning-hero"><div><span className="eyebrow">当前学习主题</span><h2>{result.query}</h2><p>通用学习检查清单 · 完成标记为自评，不代表系统认证掌握</p><div className="progress-track"><span style={{width:`${countDone/3*100}%`}}/></div><small>{countDone} / 3 项已完成</small></div><div className="learning-emblem"><GraduationCap size={53}/><span>持续理解，不止读过</span></div></section>

    {/* 思维辅助：模板化追问（逐条主张），帮助自检而非代替思考 */}
    {result.claims.length>0&&<details className="probe-panel">
      <summary><HelpCircle size={15}/>追问清单 · 逐条主张的深度提问（模板）<span className="l-pm" aria-hidden="true">+</span></summary>
      <p className="muted">这是固定模板追问，不是模型生成；按主张轮换，用于检查你是否真的理解了每条结论的边界。</p>
      {result.claims.slice(0,8).map((c,i)=><div key={c.id} className="probe-row">
        <span className="probe-n">{(i+1).toString().padStart(2,'0')}</span>
        <div><p className="probe-claim">{truncate(c.text,60)}</p><p className="probe-q"><HelpCircle size={12}/>{PROBE_TEMPLATES[i%PROBE_TEMPLATES.length]}</p></div>
      </div>)}
    </details>}

    <div className="learning-columns">
      <section className="learning-tasks">
        {[{id:'task-1',title:'用自己的话，解释一个概念',desc:result.concepts.length?'概念线索：'+result.concepts.join(' / '):'从当前摘要中选择一个术语，确认定义与适用范围。',icon:Lightbulb},{id:'task-2',title:'说出结论成立的条件',desc:'至少指出一个目标、一个限制和一个仍然未知的条件。',icon:Target},{id:'task-3',title:'把理解迁移到一个新情境',desc:'改变预算、任务或人群，说明原来的判断是否还适用。',icon:Waypoints}].map((t,i)=><article className={'learning-task '+(progress[t.id]?'done':'')} key={t.id}><span className="task-step">0{i+1}</span><div><span className="task-type"><t.icon size={13}/>{i===0?'建立概念':i===1?'理解边界':'尝试应用'}</span><h3>{t.title}</h3><p>{t.desc}</p><button onClick={()=>toggleTask(t.id)} className="text-button">{progress[t.id]?<CheckCircle2 size={15}/>:<Check size={15}/>} {progress[t.id]?'已自评完成 · 点击撤销':'我已完成这一步'}</button></div></article>)}
      </section>

      <aside className="reflection-card">
        <span className="eyebrow">THINK IT THROUGH</span>
        <h2>试着解释给自己听</h2>
        <p>"我当前的理解是……它在……条件下可能成立。我仍不确定……"</p>
        <textarea aria-label="学习解释" value={answer} onChange={e=>setAnswer(e.target.value)} placeholder="不必完美，先把思路写下来。"/>
        <button className="button secondary" onClick={()=>setFeedback(answer.trim().length<20?'再展开一点：试着具体写出适用条件与未知，而不只给结论。':'已完成一次表达练习。请自行检查：概念是否清楚、条件是否明确、是否指出未知。这里只检查表达长度，不做事实或掌握评分。')}>查看自检提示 <ArrowRight size={14}/></button>
        {feedback&&<p className="feedback">{feedback}</p>}
        <small>文本仅在当前页面内存中，不上传评分，也不会自动保存。</small>
      </aside>
    </div>

    {/* 自我检验：基于真实主张出题，自评闭环 */}
    {result&&<section className="quiz-section">
      <div className="section-heading"><div><h2><Target size={19}/>自我检验</h2><p>根据这份研究的真实主张与局限出题。先作答，再对照，最后自己判断。</p></div>
        <button className="button secondary" onClick={()=>void handleGenerateQuiz()} disabled={quizLoading}>{quizLoading?'出题中…':'生成测验'}</button>
      </div>
      {quiz&&<div className="quiz-list">
        {quiz.items.map((q,i)=>{
          const a=quizAnswers[q.id]||{user:'',shown:false,self:''};
          return <article key={q.id} className="quiz-card">
            <div className="quiz-card-head"><span className="pill blue">{q.kind==='condition'?'条件题':q.kind==='blank'?'填空题':'反思题'}</span><small>第 {i+1} 题</small></div>
            <p className="quiz-prompt">{q.prompt}</p>
            <textarea value={a.user} aria-label={'第'+(i+1)+'题作答'} placeholder="先写下你的答案…" onChange={e=>setQuizAnswers({...quizAnswers,[q.id]:{...a,user:e.target.value}})}/>
            {!a.shown
              ?<button className="text-button" onClick={()=>setQuizAnswers({...quizAnswers,[q.id]:{...a,shown:true}})}>对照参考答案</button>
              :<div className="quiz-answer">
                <strong>参考答案：</strong><p>{q.answer}</p><small>{q.note}</small>
                <div className="quiz-self">
                  <button className={a.self==='right'?'sel':''} onClick={()=>setQuizAnswers({...quizAnswers,[q.id]:{...a,self:'right'}})}>我答对了</button>
                  <button className={a.self==='wrong'?'sel':''} onClick={async()=>{
                    setQuizAnswers({...quizAnswers,[q.id]:{...a,self:'wrong'}});
                    try{await addReviewItem(q.prompt.slice(0,40),result.id);setDueReviews(await fetchDueReviews());}
                    catch(e){setError('加入复习失败：'+(e instanceof Error?e.message:String(e)));}
                  }}>没答对 · 加入复习</button>
                </div>
              </div>}
          </article>;
        })}
        <p className="disclaimer">{quiz.disclaimer}</p>
      </div>}
    </section>}

    {/* F33 自适应学习路线 */}
    <section className="learning-path-section">
      <div className="section-heading"><div><h2><Network size={20}/>自适应学习路线</h2><p>基于你的概念和条件生成个性化学习路径。</p></div><button className="button secondary" onClick={handleGeneratePath}>{loading?'生成中…':'生成学习路线'}</button></div>
      {learningPath&&showPath&&<div className="learning-path-detail">
        <div className="path-summary"><span>总时长约 {learningPath.totalEstimatedMinutes} 分钟</span><span>适应：{learningPath.adaptations.timeBudget}时间 / {learningPath.adaptations.level} / {learningPath.adaptations.goal}</span><span>{learningPath.adaptations.note}</span></div>
        <div className="path-steps">{learningPath.steps.map(s=><div key={s.order} className="path-step"><span className="step-order">{s.order}</span><div><strong>{s.concept}</strong><span className={'pill '+(s.type==='prerequisite'?'blue':'neutral')}>{s.type==='prerequisite'?'先修':'核心'}</span><small><Clock size={11}/>约{s.estimatedMinutes}分钟</small><ul>{s.activities.map((a,i)=><li key={i}>{a}</li>)}</ul><p className="check-q">检查问题：{s.checkQuestion}</p></div></div>)}</div>
        <p className="disclaimer">{learningPath.disclaimer}</p>
      </div>}
    </section>

    {/* F36 间隔复习 */}
    <section className="review-section">
      <div className="section-heading"><div><h2><Clock size={20}/>间隔复习</h2><p>基于遗忘曲线的复习计划，帮助巩固理解。</p></div><button className="text-button" onClick={()=>setShowReviews(!showReviews)}>{showReviews?'收起':'展开'}复习列表</button></div>
      {showReviews&&<div className="review-detail">
        <div className="due-reviews"><h4>待复习（{dueReviews.length}项）</h4>{dueReviews.length>0?dueReviews.map(r=><div key={r.id} className="review-item"><strong>{r.concept}</strong><small>下次复习：{new Date(r.nextReview).toLocaleDateString('zh-CN')} · 已复习{r.reviewCount}次</small><div className="review-actions">{[0,1,2,3,4,5].map(q=><button key={q} className="quality-btn" onClick={async()=>{try{await recordReview(r.id,q);const updated=await fetchDueReviews();setDueReviews(updated);}catch(e){setError('复习记录保存失败：'+(e instanceof Error?e.message:String(e))+'。');}}}>{q}</button>)}</div></div>):<p className="muted">当前没有到期的复习项目。</p>}</div>
        <p className="review-hint">评分标准：0=完全不记得 1=几乎不记得 2=部分记得 3=勉强记得 4=比较清楚 5=非常清楚</p>
        <div className="error-log"><h4>错因记录（{errorLog.length}条）</h4>{errorLog.length>0?errorLog.slice(-5).map((e,i)=><div key={i} className="error-item"><strong>{e.concept}</strong><span className="pill warm">{e.note}</span><small>{new Date(e.timestamp).toLocaleString('zh-CN')}</small></div>):<p className="muted">暂无错因记录。</p>}</div>
        <button className="button secondary" onClick={async()=>{const concept=prompt('输入要复习的概念：');if(concept){try{await addReviewItem(concept,result.id);setDueReviews(await fetchDueReviews());}catch(e){setError('添加复习概念失败：'+(e instanceof Error?e.message:String(e))+'。');}}}}>添加复习概念</button>
      </div>}
    </section>
  </main>;
}
