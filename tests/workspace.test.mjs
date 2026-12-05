import test from 'node:test';import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {WorkspaceStore,evaluateDecision,buildArtifact,artifactMarkdown,PROJECT_TEMPLATES,buildReplay,experienceSample,projectOverview} from '../server/workspace.mjs';

function fresh(){const db=new DatabaseSync(':memory:');return {db,store:new WorkspaceStore(db)};}
function sampleExploration(overrides={}){
  const sources=[{id:'s1',title:'材料一',text:'预算有限时，先验证简单检索方案。',url:'https://www.zhihu.com/question/1',author:'作者甲',scope:'snippet',kind:'zhihu_search',retrievedAt:'2026-11-18T00:00:00.000Z',language:'zh'}];
  const claims=[{id:'c1',text:'预算有限时，先验证简单检索方案。',kind:'摘要摘录',condition:'预算有限',lens:'成本',review:'span_valid',evidence:{sourceId:'s1',start:0,end:17,quote:'预算有限时，先验证简单检索方案。'}}];
  return {id:'e1',mode:'live',query:'先做 RAG 还是微调',createdAt:'2026-11-18T00:00:00.000Z',sources,claims,relations:[],concepts:['检索'],limitations:['摘要不是全文'],steps:[],retrieval:{plan:[{query:'q',intent:'核心问题',provider:'zhihu'}],completed:1,failures:[],rawCount:1,uniqueCount:1,duplicates:0,displayed:1,ranking:'RRF',maxRequests:1},...overrides};
}

test('决策：未知值不按 0 计算，硬约束单独拦下方案',()=>{
  const decision={options:[
    {id:'o1',name:'A',scores:{k1:{value:10},k2:{value:5},h1:{value:1}}},
    {id:'o2',name:'B',scores:{k1:{value:20},k2:{value:null},h1:{value:1}}},
    {id:'o3',name:'C',scores:{k1:{value:5},k2:{value:3},h1:{value:0}}}
  ],criteria:[
    {id:'k1',name:'成本',kind:'preference',direction:'lower',weight:3,unit:'元',threshold:null,min:0,max:20},
    {id:'k2',name:'效果',kind:'preference',direction:'higher',weight:3,unit:'分',threshold:null,min:0,max:5},
    {id:'h1',name:'合规',kind:'hard',direction:'higher',weight:0,unit:'',threshold:1,min:null,max:null}
  ]};
  const r=evaluateDecision(decision);
  const b=r.rows.find(x=>x.name==='B');
  assert.equal(b.unknownCriteria,1,'未知维度应被计数');
  assert.ok(b.coverage<1,'覆盖度应小于 1');
  assert.ok(r.ranking.every(x=>x.name!=='C'),'硬约束不通过的方案不能进入排序');
  assert.equal(r.excluded.length,1);
  assert.equal(r.excluded[0].name,'C');
  assert.ok(!Number.isNaN(r.rows[0].score));
});

test('决策：硬约束取值未知时不判定通过，也不静默排序',()=>{
  const r=evaluateDecision({options:[{id:'o1',name:'A',scores:{h:{value:null}}},{id:'o2',name:'B',scores:{h:{value:1}}}],criteria:[{id:'h',name:'必须离线',kind:'hard',direction:'higher',weight:0,threshold:1}]});
  assert.equal(r.unverified.length,1);
  assert.equal(r.unverified[0].name,'A');
  assert.equal(r.ranking.length,0,'只有硬约束、没有偏好维度时不应产生可比分');
  assert.equal(r.rows.find(x=>x.name==='B').blocked,null);
});

test('决策：权重变化导致的排序翻转可复现并可解释',()=>{
  const r=evaluateDecision({
    options:[{id:'o1',name:'便宜',scores:{k1:{value:1},k2:{value:1}}},{id:'o2',name:'好用',scores:{k1:{value:10},k2:{value:10}}}],
    criteria:[{id:'k1',name:'成本',kind:'preference',direction:'lower',weight:5,min:1,max:10},{id:'k2',name:'效果',kind:'preference',direction:'higher',weight:1,min:1,max:10}]
  });
  assert.ok(r.winner);
  assert.ok(r.flips.length>0,'应给出至少一个翻转条件');
  assert.ok(r.flips[0].detail.includes('权重'));
});

test('项目：模板预置问题与判断记录，关联研究后可汇总证据',()=>{
  const {db,store}=fresh();
  const project=store.createProject({title:'选型项目',goal:'选一个检索方案',templateId:'tech-selection'});
  assert.equal(project.questions.length,3);
  assert.equal(project.decisions.length,1);
  assert.ok(project.decisions[0].criteria.length>=3);
  store.addRun(project.id,{explorationId:'e1'});
  const fakeTop={get:(id)=>id==='e1'?sampleExploration():null,list:()=>[],getProject:(id)=>store.getProject(id)};
  const overview=projectOverview(store,fakeTop,project.id);
  assert.equal(overview.evidence.claimCount,1);
  assert.equal(overview.evidence.conditionKnown,1);
  assert.ok(overview.next.length>0);
  db.close();
});

test('问题树：删除父问题不删除子问题，而是上移',()=>{
  const {db,store}=fresh();
  const p=store.createProject({title:'问题树项目'});
  const parent=store.addQuestion(p.id,{label:'父问题'});
  const child=store.addQuestion(p.id,{label:'子问题',parentId:parent.id});
  store.deleteQuestion(p.id,parent.id);
  const after=store.getProject(p.id);
  assert.equal(after.questions.length,1);
  assert.equal(after.questions[0].id,child.id);
  assert.equal(after.questions[0].parentId,null);
  db.close();
});

test('成果：引用编号指向真实摘录，没有材料时不生成结论',()=>{
  const exploration=sampleExploration();
  const project={id:'p1',title:'项目',goal:'',scope:'',stage:'研究与对照',questions:[],decisions:[],artifacts:[]};
  const artifact=buildArtifact({project,runs:[{explorationId:'e1',value:exploration}],kind:'brief'});
  assert.ok(artifact.citations.length>=1);
  assert.equal(artifact.citations[0].claimId,'c1');
  assert.ok(artifact.citations[0].source.title==='材料一');
  assert.ok(artifact.sections.some(s=>s.body.includes('[1]')));
  const empty=buildArtifact({project,runs:[],kind:'brief'});
  assert.ok(empty.sections.some(s=>s.body.includes('没有材料')||s.body.includes('暂无')));
  assert.equal(empty.citations.length,0);
  const badKind=()=>buildArtifact({project,runs:[],kind:'video'});
  assert.throws(badKind,/不支持/);
});

test('回放：失败分支如实出现，声明只读已保存记录',()=>{
  const value=sampleExploration({retrieval:{plan:[{query:'q1',intent:'核心问题',provider:'zhihu'},{query:'q2',intent:'限制与例外',provider:'zhihu'}],completed:1,failures:[{intent:'限制与例外',error:'额度不足'}],rawCount:1,uniqueCount:1,duplicates:0,displayed:1,ranking:'RRF',maxRequests:2}});
  const replay=buildReplay(value);
  assert.equal(replay.derivedFrom,'stored_record');
  const events=replay.phases.flatMap(p=>p.events);
  assert.ok(events.some(e=>e.status==='failed'&&e.detail.includes('额度不足')));
  assert.ok(replay.note.includes('不重新检索'));
  assert.ok(replay.phases.some(p=>p.name==='人工复核'));
});

test('体验空间：明确标记为自编材料，复制结构不携带示例分值',()=>{
  const sample=experienceSample();
  assert.equal(sample.sample,true);
  assert.equal(sample.kind,'fixture');
  assert.ok(sample.badge.includes('体验数据'));
  assert.ok(sample.exploration.sources.every(s=>s.kind==='fixture'));
  assert.ok(sample.artifact.sections.length>0);
  assert.ok(sample.decisionResult.rows.length>=2);
});

// ── 成果导出的 Markdown 结构不能被用户输入破坏 ──
test('成果导出：标题与正文中的 Markdown 控制字符被转义',()=>{
  const {db,store:ws}=fresh();
  const p=ws.createProject({
    title:'# 伪造一级标题',
    goal:'[钓鱼链接](https://evil.test) 与 `代码块`',
    templateId:PROJECT_TEMPLATES[0].id
  });
  ws.addQuestion(p.id,{label:'## 伪造小节 **加粗** | 表格列'});
  const proj=ws.getProject(p.id);
  const md=artifactMarkdown(buildArtifact({project:proj,runs:[],explorations:[],kind:'brief'}),proj);

  // 文档里只应存在程序生成的那一个一级标题
  assert.equal((md.match(/^# /gm)||[]).length,1,'用户输入不得伪造一级标题');
  // 用户输入的 # 必须以字面量出现
  assert.ok(md.includes('\\#'),'# 应被转义为字面量');
  // 链接、反引号、粗体均不得保持可解析形态
  const unescaped=(pattern)=>new RegExp('(^|[^\\\\])'+pattern).test(md);
  assert.ok(!unescaped('\\[[^\\]]+\\]\\(http'),'链接应被转义');
  assert.ok(!unescaped('`'),'反引号应被转义');
  assert.ok(!unescaped('\\*\\*'),'粗体标记应被转义');
  // 多行正文的换行必须保留，不能被压成一行
  assert.ok(md.split('\n').length>8,'正文换行应保留');
  db.close();
});
