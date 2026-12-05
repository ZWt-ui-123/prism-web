import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateQuiz,conceptFrequency,classifyIntent,decomposeQuestion,detectWeakClaims,computeConsensus,sensitivityAnalysis,evaluateValueTradeoff,buildLearningDag,generateLearningPath,ReviewScheduler,ChangeLog,handleDispute,intentToRetrievalPlan,CONDITION_DIMENSIONS,VALUE_DIMENSIONS} from '../server/features.mjs';
import {hotList,hotTopicDetail,capabilities} from '../server/provider.mjs';

// ========== F01 意图澄清 ==========
test('F01 意图识别：比较类问题',()=>{
  const result=classifyIntent('RAG 和微调哪个更好？');
  assert.ok(result.primary.type==='comparison','应识别为比较选型');
  assert.ok(result.clarifyingQuestions.length>0,'应有澄清问题');
  assert.ok(result.candidates.length>0,'应有候选意图');
});

test('F01 意图识别：学习类问题',()=>{
  const result=classifyIntent('怎么学机器学习？入门路线是什么？');
  assert.ok(result.primary.type==='learning','应识别为学习理解');
});

test('F01 意图识别：默认为开放探索',()=>{
  const result=classifyIntent('关于宇宙的一些思考');
  assert.ok(result.primary.type==='exploration','应识别为开放探索');
});

// ========== F02 问题分解 ==========
test('F02 问题分解：RAG相关问题',()=>{
  const result=decomposeQuestion('企业知识助手应该用RAG还是微调？');
  assert.ok(result.nodes.length===1,'应有根节点');
  assert.ok(result.nodes[0].children.length>=3,'应有至少3个子问题');
  assert.ok(result.totalQuestions>=4,'总问题数应>=4');
});

test('F02 问题分解：学习相关问题',()=>{
  const result=decomposeQuestion('学AI应该先补数学还是先做项目？');
  assert.ok(result.nodes[0].children.length>=3,'应有至少3个子问题');
});

test('F02 问题分解：通用问题有默认分解',()=>{
  const result=decomposeQuestion('如何看待远程办公？');
  assert.ok(result.nodes[0].children.length>=3,'应有至少3个子问题');
});

// ========== F17 薄弱主张提醒 ==========
test('F17 薄弱主张检测：孤立来源',()=>{
  const sources=[
    {id:'s1',title:'来源1',text:'这是一段比较长的材料内容，用来测试孤立来源检测。'},
    {id:'s2',title:'来源2',text:'另一段材料内容。'},
    {id:'s3',title:'来源3',text:'第三段材料内容。'},
    {id:'s4',title:'来源4',text:'第四段材料内容。'}
  ];
  const claims=[
    {id:'c1',text:'主张1',kind:'test',condition:'条件1',lens:'视角1',review:'ok',evidence:{sourceId:'s1',start:0,end:4,quote:'这是'}},
    {id:'c2',text:'主张2',kind:'test',condition:'条件2',lens:'视角2',review:'ok',evidence:{sourceId:'s2',start:0,end:3,quote:'另一'}},
    {id:'c3',text:'主张3',kind:'test',condition:'条件3',lens:'视角3',review:'ok',evidence:{sourceId:'s3',start:0,end:3,quote:'第三'}},
    {id:'c4',text:'据说很多人觉得',kind:'test',condition:'条件4',lens:'视角4',review:'ok',evidence:{sourceId:'s4',start:0,end:3,quote:'第四'}}
  ];
  const result=detectWeakClaims(claims,sources);
  assert.equal(result.length,4,'应返回4条');
  // c4 有转述
  assert.ok(result[3].warnings.some(w=>w.includes('转述')),'c4应有转述警告');
});

test('F17 薄弱主张检测：引文过短',()=>{
  const sources=[{id:'s1',title:'来源',text:'很长的内容。'}];
  const claims=[{id:'c1',text:'短引文',kind:'test',condition:'条件',lens:'视角',review:'ok',evidence:{sourceId:'s1',start:0,end:2,quote:'很长'}}];
  const result=detectWeakClaims(claims,sources);
  assert.ok(result[0].warnings.length>0,'应有警告');
});

// ========== F18 共识与未决 ==========
test('F18 共识计算：兼容关系产生共识',()=>{
  const claims=[
    {id:'c1',text:'A',kind:'t',condition:'条件X',lens:'视角1',review:'ok',evidence:{sourceId:'s1',start:0,end:1,quote:'A'}},
    {id:'c2',text:'B',kind:'t',condition:'条件X',lens:'视角2',review:'ok',evidence:{sourceId:'s2',start:0,end:1,quote:'B'}}
  ];
  const relations=[{id:'r1',a:'c1',b:'c2',type:'compatible',reason:'观点兼容'}];
  const result=computeConsensus(claims,relations);
  assert.ok(result.consensus.length>=1,'应有共识点');
  assert.ok(result.unresolved.length>=0,'未决列表不应报错');
});

test('F18 共识计算：上下文不足产生未决',()=>{
  const claims=[
    {id:'c1',text:'A',kind:'t',condition:'条件X',lens:'视角1',review:'ok',evidence:{sourceId:'s1',start:0,end:1,quote:'A'}},
    {id:'c2',text:'B',kind:'t',condition:'条件Y',lens:'视角2',review:'ok',evidence:{sourceId:'s2',start:0,end:1,quote:'B'}}
  ];
  const relations=[{id:'r1',a:'c1',b:'c2',type:'insufficient_context',reason:'条件不明确'}];
  const result=computeConsensus(claims,relations);
  assert.ok(result.unresolved.length>=1,'应有未决项');
});

// ========== F22 敏感性分析 ==========
test('F22 敏感性分析：识别关键来源',()=>{
  const sources=[
    {id:'s1',title:'关键来源',text:'内容'},
    {id:'s2',title:'另一来源',text:'内容'}
  ];
  const claims=[
    {id:'c1',text:'A',kind:'t',condition:'c',lens:'l',review:'r',evidence:{sourceId:'s1',start:0,end:1,quote:'内'}},
    {id:'c2',text:'B',kind:'t',condition:'c',lens:'l',review:'r',evidence:{sourceId:'s2',start:0,end:1,quote:'内'}}
  ];
  const relations=[{id:'r1',a:'c1',b:'c2',type:'compatible',reason:'兼容'}];
  const result=sensitivityAnalysis(claims,relations,sources);
  assert.ok(result.clusters.length===2,'应有2个来源簇');
  assert.ok(result.disclaimer.includes('假设分析'),'应有免责声明');
});

// ========== F24 价值权衡 ==========
test('F24 价值权衡：未设置权重',()=>{
  const result=evaluateValueTradeoff([],{});
  assert.equal(result.applicable,false,'未设置权重时应不适用');
});

test('F24 价值权衡：有权重时返回评分',()=>{
  const claims=[{id:'c1',text:'成本低效果好',kind:'t',condition:'预算有限',lens:'l',review:'r',evidence:{sourceId:'s1',start:0,end:2,quote:'成本'}}];
  const result=evaluateValueTradeoff(claims,{cost:5,effectiveness:3});
  assert.equal(result.applicable,true,'应返回适用结果');
  assert.ok(result.scores.cost,'应有成本评分');
});

// ========== F32 学习图谱 ==========
test('F32 学习图谱：构建DAG',()=>{
  const dag=buildLearningDag(['概念A','概念B','概念C'],[]);
  assert.ok(dag.nodes.length===3,'应有3个节点');
  assert.ok(dag.learningOrder.length===3,'学习顺序应有3项');
});

// ========== F33 学习路线 ==========
test('F33 学习路线：生成路径',()=>{
  const dag=buildLearningDag(['概念A','概念B'],[]);
  const path=generateLearningPath(dag,{time:'适中',experience:'有一些了解',goal:'理解概念'});
  assert.ok(path.steps.length===2,'应有2个步骤');
  assert.ok(path.totalEstimatedMinutes>0,'总时长应>0');
  assert.ok(path.steps[0].checkQuestion,'应有检查问题');
});

// ========== F36 间隔复习 ==========
test('F36 间隔复习：添加和记录',()=>{
  const scheduler=new ReviewScheduler();
  const item=scheduler.addReviewItem('测试概念','exp1');
  assert.ok(item.id,'应有ID');
  assert.equal(item.status,'pending','初始状态应为pending');
  
  const reviewed=scheduler.recordReview(item.id,3);
  assert.equal(reviewed.reviewCount,1,'复习次数应为1');
  assert.equal(reviewed.status,'scheduled','状态应更新为scheduled');
});

test('F36 间隔复习：低分记录错因',()=>{
  const scheduler=new ReviewScheduler();
  const item=scheduler.addReviewItem('困难概念','exp1');
  scheduler.recordReview(item.id,1);
  const errors=scheduler.getErrorLog();
  assert.equal(errors.length,1,'应记录1条错因');
  assert.equal(errors[0].concept,'困难概念');
});

// ========== F37 认知变更日志 ==========
test('F37 变更日志：记录变更',()=>{
  const log=new ChangeLog();
  const entry=log.recordChange('exp1','new_evidence',{detail:'新材料加入'});
  assert.ok(entry.id,'应有ID');
  assert.ok(entry.impact.length>0,'应有影响说明');
  
  const changes=log.getChanges('exp1');
  assert.equal(changes.length,1,'应有1条变更');
});

test('性能护栏：变更日志与错因簿有上限且 ID 不重复',()=>{
  const log=new ChangeLog();
  const ids=new Set();
  for(let i=0;i<600;i++)ids.add(log.recordChange('exp1','new_evidence',{detail:'批量'+i}).id);
  assert.equal(log.entries.length,500,'变更日志应裁剪到 500 条上限');
  assert.equal(ids.size,600,'裁剪后 ID 仍应全部唯一');
  const s=new ReviewScheduler();
  const item=s.addReviewItem('缓存','exp1');
  for(let i=0;i<250;i++)s.recordReview(item.id,1);
  assert.equal(s.getErrorLog().length,200,'错因簿应裁剪到 200 条上限');
});

// ========== F42 来源争议 ==========
test('F42 来源争议：提交和解决',()=>{
  const dispute=handleDispute('report',{sourceId:'s1',claimId:'c1',type:'misattribution',description:'来源归属可能有误'});
  assert.ok(dispute.id,'应有ID');
  assert.equal(dispute.status,'pending','初始状态应为pending');
  
  const resolved=handleDispute('resolve',{id:dispute.id,status:'resolved',resolution:'已核实'});
  assert.equal(resolved.status,'resolved','状态应更新为resolved');
});

// ========== F28 热点：真实接口失败状态（不编造数据） ==========
test('F28 热榜：未配置凭证时明确失败，不返回预设热点',async()=>{
  await assert.rejects(()=>hotList(''),/未配置知乎凭证/);
  await assert.rejects(()=>hotTopicDetail('',1),/未配置知乎凭证/);
});

test('F28 热榜：序号不合法时拒绝请求',async()=>{
  await assert.rejects(()=>hotTopicDetail('dummy-secret',0),/序号不合法/);
  await assert.rejects(()=>hotTopicDetail('dummy-secret','abc'),/序号不合法/);
});

test('能力状态：未配置凭证时如实标注',async()=>{
  const cap=await capabilities('');
  assert.equal(cap.credential.configured,false,'凭证应标记为未配置');
  assert.deepEqual(cap.apis,[],'无凭证时不应返回编造的能力列表');
});

// ========== 检索计划映射 ==========
test('意图到检索计划：深度模式有更多分支',()=>{
  const standard=intentToRetrievalPlan('测试问题','exploration','standard');
  const deep=intentToRetrievalPlan('测试问题','exploration','deep');
  assert.ok(deep.length>standard.length,'深度模式应有更多分支');
});

test('意图到检索计划：比较意图增加对比分支',()=>{
  const plan=intentToRetrievalPlan('A和B哪个好','comparison','deep');
  assert.ok(plan.some(p=>p.intent.includes('对比')),'应包含对比分支');
});

// ========== F03 条件维度 ==========
test('F03 条件维度定义完整',()=>{
  assert.ok(CONDITION_DIMENSIONS.length>=5,'应有至少5个维度');
  for(const dim of CONDITION_DIMENSIONS){
    assert.ok(dim.id&&dim.label&&dim.options.length>0,'每个维度应有完整定义');
  }
});

// ========== F24 价值维度 ==========
test('F24 价值维度定义完整',()=>{
  assert.ok(VALUE_DIMENSIONS.length>=5,'应有至少5个维度');
  for(const dim of VALUE_DIMENSIONS){
    assert.ok(dim.id&&dim.label,'每个维度应有ID和标签');
  }
});

// ── 填空题选词质量：原实现按字数硬切，产出「是朗读方面都」这类跨词残片 ──
test('填空题：只挖跨主张反复出现的词，不产出虚词残片', () => {
  const claims = [
    {id:'c1', text:'检索增强生成在知识更新频繁的场景中表现更好，无需重新训练模型。', condition:'知识更新频繁'},
    {id:'c2', text:'模型微调适合固定领域，但每次知识更新都要重新训练，成本较高。', condition:'固定领域'},
    {id:'c3', text:'知识更新速度决定了两种方案的长期维护成本差异。', condition:'未知'},
  ];
  const {items} = generateQuiz(claims, ['样本有限']);
  const blanks = items.filter(i => i.kind === 'blank');
  assert.ok(blanks.length > 0, '应能出填空题');
  const FUNC_EDGE = /^(?:的|了|着|和|与|是|在|都|而|就)|(?:的|了|着|和|与|在|都|而|就)$/;
  for (const b of blanks) {
    // 不以虚词开头或结尾（排除切割残片）
    assert.ok(!FUNC_EDGE.test(b.answer), `答案「${b.answer}」是虚词边界残片`);
    // 答案长度合理
    assert.ok(b.answer.length >= 2, `答案「${b.answer}」过短`);
    // 不泄题：挖空后题干里不应再出现答案
    assert.ok(!b.prompt.replace('____', '').includes(b.answer),
      `答案「${b.answer}」仍暴露在题干中`);
  }
  // 同一套题不重复考同一个词
  const answers = blanks.map(b => b.answer);
  assert.equal(new Set(answers).size, answers.length, '填空题答案不应重复');
});

test('填空题：选不出合格词时宁可不出题，不用劣质题凑数', () => {
  // 单条主张、无跨主张重复词 → 不应强行出填空题
  const {items} = generateQuiz([{id:'c1', text:'这是一段没有任何重复词汇的独立表述内容。', condition:'未知'}], []);
  const blanks = items.filter(i => i.kind === 'blank');
  assert.equal(blanks.length, 0, '无合格候选词时不应出填空题');
});

test('概念提取与填空选词共用同一词频口径', () => {
  const claims = [
    {id:'c1', text:'向量检索依赖文本嵌入的质量，嵌入模型决定召回效果。'},
    {id:'c2', text:'文本嵌入的维度影响向量检索的速度与精度。'},
    {id:'c3', text:'向量检索在大规模语料上需要索引结构支持。'},
  ];
  const freq = conceptFrequency(claims);
  // 跨主张出现的词应被统计到
  assert.ok((freq.get('向量') || 0) >= 2 || (freq.get('检索') || 0) >= 2, '跨主张核心词应被统计');
  // 停用词与虚词边界词不应进入候选
  assert.equal(freq.get('这个'), undefined);
  assert.equal(freq.get('的质'), undefined, '虚词开头的片段不应入选');
  // 同一条主张内重复不应刷高词频
  const single = conceptFrequency([{id:'x', text:'测试测试测试测试'}]);
  assert.ok((single.get('测试') || 0) <= 1, '单条内重复只计一次');
});
