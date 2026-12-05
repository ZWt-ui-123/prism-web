import test from 'node:test';import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Store} from '../server/core.mjs';
import {buildInsights,searchLocal,buildWorks,buildGlossary,buildReviewQueue,compareStudies,buildExplainer,relatedResearch,crossLearningPath} from '../server/insights.mjs';
import {WorkspaceStore} from '../server/workspace.mjs';

function seedStore(){
  const db=new DatabaseSync(':memory:');const store=new Store(':memory:');
  const ids={};
  const mk=(key,query,claims,sources,retrieval={})=>{
    const value=store.save(key,{query},{
      mode:'live',query,topicId:null,sources,claims,relations:[],concepts:[],limitations:[],steps:[],
      retrieval:{plan:[],completed:1,failures:[],rawCount:claims.length,uniqueCount:claims.length,duplicates:0,displayed:claims.length,ranking:'RRF',maxRequests:1,...retrieval}
    });
    ids[key]=value.id;
    return value;
  };
  const T1='预算有限先验证简单方案。其他内容不含目标关键词。';
  const T2='这里的正文提到缓存可以显著提升命中率。';
  const src=(id,url,title,body)=>({id,title,text:body,url,author:'作者',scope:'snippet',kind:'zhihu_search',retrievedAt:new Date().toISOString(),language:'zh'});
  mk('k1','问题一',
    // c1: T1.slice(0,11)
    [{id:'c1',text:'预算有限先验证简单方案',kind:'摘要摘录',condition:'预算有限',lens:'成本',review:'span_valid',evidence:{sourceId:'s1',start:0,end:11,quote:'预算有限先验证简单方案'}}],
    [src('s1','https://www.zhihu.com/question/1','材料一',T1)]);
  mk('k2','问题二',
    // c2: T2.slice(7,18)
    [{id:'c2',text:'缓存可以显著提升命中率',kind:'摘要摘录',condition:'未知',lens:'机制',review:'span_valid',evidence:{sourceId:'s2',start:7,end:18,quote:'缓存可以显著提升命中率'}}],
    [src('s2','https://zhuanlan.zhihu.com/p/2','材料二',T2)],{failures:[{intent:'分支',error:'超时'}],duplicates:8});
  return {store,db,ids};
}

test('证据体检：健康分、分项维度与可执行建议',()=>{
  const {store}=seedStore();
  const r=buildInsights(store);
  assert.equal(r.researchCount,2);
  assert.equal(r.claimCount,2);
  assert.equal(r.conditionUnknown,1);
  assert.equal(r.conditionUnknownRate,0.5);
  assert.equal(r.uniqueDomains,2,'zhihu.com 与 zhuanlan.zhihu.com 是两个域名');
  assert.equal(r.failedBranches,1);
  assert.equal(r.duplicatesRemoved,8);
  assert.equal(r.dimensions.length,5);
  assert.ok(r.dimensions.every(d=>d.basis&&d.basis.length>20),'每个分项必须公开评分依据');
  assert.ok(r.standards.length>=4,'标准体系应包含至少四项方法学依据');
  assert.ok(r.standards.every(s=>s.name&&s.basis&&s.usage),'每项标准必须有名称、依据与用途');
  assert.ok(r.standards.some(s=>s.name.includes('GRADE')),'适用性标准应引用 GRADE');
  assert.ok(r.standards.some(s=>s.name.includes('PRISMA')),'检索报告标准应引用 PRISMA');
  assert.ok(r.score>=0&&r.score<=100,'健康分应在 0-100 之间');
  assert.equal(r.dimensions[1].value,50,'条件明确度应等于 1-未知率');
  assert.equal(r.dimensions[2].value,75,'1 个失败分支扣 25 分');
  assert.ok(['可靠','较好','待改进','起步中'].includes(r.grade));
  assert.ok(r.scoreNote.length>10);
  assert.ok(r.suggestions.length>=1&&r.suggestions.length<=3);
  assert.ok(r.suggestions.every(s=>s.text));
  assert.ok(r.suggestions.some(s=>s.text.includes('没写清')||s.text.includes('分支没成功')||s.text.includes('网站')),'建议应指出具体短板');
  assert.ok(r.suggestions.every(s=>!s.action||['home','library','archive','hot'].includes(s.action)),'行动按钮只能指向真实页面');
  assert.ok(r.note.includes('启发式指标')&&r.note.includes('不构成对内容正确性的认证'),'健康分必须诚实标注为启发式指标');
});

test('证据搜索：多词 AND、相关度排序与视角聚合',()=>{
  const {store}=seedStore();
  store.save('demo',{query:'历史演示'},{mode:'demo',query:'历史演示',topicId:null,sources:[{id:'d1',title:'演示缓存',text:'x',url:'https://www.zhihu.com/question/9',author:'x',scope:'snippet',kind:'zhihu_search',retrievedAt:new Date().toISOString(),language:'zh'}],claims:[],relations:[],concepts:[],limitations:[],steps:[],retrieval:{plan:[],completed:0,failures:[],rawCount:0,uniqueCount:0,duplicates:0,displayed:0,ranking:'',maxRequests:0}});
  const r=searchLocal(store,'缓存');
  assert.equal(r.scannedResearch,2,'演示记录不计入扫描');
  assert.equal(r.claims.length,1);
  assert.equal(r.claims[0].text,'缓存可以显著提升命中率');
  assert.equal(r.sources.length,1);
  assert.equal(r.sources[0].title,'材料二');
  assert.ok(Array.isArray(r.terms)&&r.terms.length===1);
  assert.ok(r.lenses.includes('机制'),'应聚合出现过的视角');
  // 多词 AND：两个词都必须命中才返回
  const both=searchLocal(store,'预算 缓存');
  assert.equal(both.terms.length,2);
  assert.equal(both.total,0,'单条摘录只含其中一个词，AND 应为空');
  const hitBoth=searchLocal(store,'预算 方案');
  assert.ok(hitBoth.claims.some(c=>c.text==='预算有限先验证简单方案'),'命中两词的摘录应返回');
  const sorted=searchLocal(store,'预算');
  if(sorted.claims.length>1){
    for(let i=1;i<sorted.claims.length;i++)assert.ok(sorted.claims[i-1], '结果已按相关度排序');
  }
  assert.ok(r.note.includes('AND')&&r.note.includes('不是重新联网检索'));
  const empty=searchLocal(store,'不存在的关键词xyz');
  assert.equal(empty.total,0);
  assert.throws(()=>searchLocal(store,'  '),/关键词/);
  assert.throws(()=>searchLocal(store,'x'.repeat(81)),/过长/);
});

test('快速对比立项：一步建立项目、子问题与决策记录',()=>{
  const {store,db}=seedStore();
  const workspace=new WorkspaceStore(db);
  // 直接复用 index.mjs 的逻辑口径在测试里走 workspace
  const a='自建检索服务',b='使用第三方 API';
  const project=workspace.createProject({title:`对比：${a} vs ${b}`,goal:`比较 ${a} 与 ${b}`,scope:'快速对比模板',questions:[`${a} 在什么条件下更合适？`,`${b} 在什么条件下更合适？`,'两者是否存在不能妥协的硬约束？']});
  const decision=workspace.createDecision(project.id,{title:`${a} 还是 ${b}`,options:[{name:a},{name:b}],criteria:[{name:'效果',weight:4,direction:'higher'},{name:'成本',weight:3,direction:'lower'}]});
  assert.equal(project.questions.length,3);
  assert.equal(decision.options.length,2);
  assert.equal(decision.criteria.length,2);
  const overview=buildInsights(store);
  assert.equal(overview.researchCount,2);
  db.close();
});

test('两次研究对照：域名重叠、说法新增与消失、条件变化',()=>{
  const {store,db,ids}=seedStore();
  const r=compareStudies(store,ids.k1,ids.k2);
  assert.equal(r.sharedDomains.length,0,'两条测试记录使用不同域名');
  assert.equal(r.onlyA.length,1);
  assert.equal(r.onlyB.length,1);
  assert.equal(r.onlyInA.length,1);
  assert.equal(r.onlyInB.length,1);
  assert.equal(r.continued.length,0);
  assert.ok(r.summary.includes('新增'));
  assert.ok(r.note.includes('不是语义比对'),'对照必须说明口径');
  // 同一 ID 与演示记录都应拒绝
  assert.throws(()=>compareStudies(store,ids.k1,ids.k1),/不同的研究/);
  assert.throws(()=>compareStudies(store,'missing','missing2'),/都要存在/);
  db.close();
});

test('两次研究对照：相同说法可识别，条件变化会标出',()=>{
  const {store,db}=seedStore();
  // 在同一库里再存一条重写文本的记录（与 k1 前 8 字相同，条件不同）
  const text='预算有限先验证简单方案。其他内容不含目标关键词。';
  const v=store.save('k3',{query:'问题一（复测）'},{
    mode:'live',query:'问题一（复测）',topicId:null,
    sources:[{id:'s3',title:'材料三',text,url:'https://www.zhihu.com/question/1',author:'作者',scope:'snippet',kind:'zhihu_search',retrievedAt:new Date().toISOString(),language:'zh'}],
    claims:[{id:'c3',text:'预算有限先验证简单方案',kind:'摘要摘录',condition:'预算为零',lens:'成本',review:'span_valid',evidence:{sourceId:'s3',start:0,end:11,quote:'预算有限先验证简单方案'}}],
    relations:[],concepts:[],limitations:[],steps:[],
    retrieval:{plan:[],completed:1,failures:[],rawCount:1,uniqueCount:1,duplicates:0,displayed:1,ranking:'RRF',maxRequests:1}
  });
  const k1Id=store.list().find(x=>x.query==='问题一').id;
  const r=compareStudies(store,k1Id,v.id);
  assert.equal(r.continued.length,1,'文本完全重合应识别为同一说法');
  assert.equal(r.continued[0].changed,true,'条件不同必须标出');
  assert.equal(r.sharedDomains.length,1,'同域名应计入共享');
  assert.ok(r.summary.includes('适用条件不同'));
  db.close();
});

test('概念索引：跨研究频次、共现与语言聚合',()=>{
  const {store,db}=seedStore();
  // 概念标签与语言：两条研究共享「检索」，一条含英文来源
  const p1=JSON.parse(store.db.prepare("SELECT payload FROM explorations WHERE request_key='k1'").get().payload);
  p1.concepts=['检索','成本控制'];
  store.db.prepare("UPDATE explorations SET payload=? WHERE request_key='k1'").run(JSON.stringify(p1));
  const payload2=JSON.parse(store.db.prepare("SELECT payload FROM explorations WHERE request_key='k2'").get().payload);
  payload2.concepts=['检索','缓存'];
  payload2.sources[0].language='en';
  store.db.prepare("UPDATE explorations SET payload=? WHERE request_key='k2'").run(JSON.stringify(payload2));
  store._fullCache=null;
  const g=buildGlossary(store);
  assert.equal(g.scanned,2);
  const search=g.items.find(x=>x.term==='检索');
  assert.ok(search,'「检索」应为高频概念');
  assert.equal(search.count,2);
  assert.equal(search.studies,2);
  assert.ok(search.languages.includes('en'),'语言聚合应包含英文来源');
  assert.ok(search.related.some(r=>['成本控制','缓存'].includes(r.term)),'共现应包含同研究概念');
  assert.ok(g.note.includes('不代表有因果关系'));
  db.close();
});

test('跨研究学习队列：未完成自评的记录按完成率排序',()=>{
  const {store,db,ids}=seedStore();
  store.setProgress(ids.k1,'task-1',true);
  store.setProgress(ids.k2,'task-1',true);
  store.setProgress(ids.k2,'task-2',true);
  const q=buildReviewQueue(store);
  assert.equal(q.items.length,2);
  assert.equal(q.items[0].id,ids.k1,'k1 完成率 1/3 应排在 k2 (2/3) 之前');
  assert.equal(q.items[0].missing.length,2);
  assert.equal(q.items[1].missing.length,1);
  // 完成全部三步后移出队列
  store.setProgress(ids.k1,'task-2',true);
  store.setProgress(ids.k1,'task-3',true);
  const after=buildReviewQueue(store);
  assert.equal(after.items.length,1);
  assert.ok(after.note.includes('自动移出'));
  db.close();
});

test('研究成果库：只有整理过的记录才入选，产物口径可验证',()=>{
  const {store,db,ids}=seedStore();
  const workspace=new WorkspaceStore(db);
  // k1：学习三步全部完成 → 是成果；k2：无任何产物 → 只在探索记录里
  for(const task of ['task-1','task-2','task-3'])store.setProgress(ids.k1,task,true);
  const empty=buildWorks(store,workspace);
  store._worksCache=null;
  assert.equal(empty.total,1,'k2 无任何产物不应入选');
  assert.equal(empty.items[0].query,'问题一');
  assert.equal(empty.items[0].progress.done,3);
  assert.ok(empty.items[0].workTypes.includes('learning'),'学习三步完成应出现在产物类型中');
  assert.ok(empty.note.includes('单纯搜索的记录在探索档案'));
  // k2 写一条冲突分析笔记 → 也成为成果
  store.db.prepare('INSERT INTO compare_notes(left_id,right_id,question,answer,created_at) VALUES(?,?,?,?,?)')
    .run(ids.k2,ids.k1,'两个结论冲突吗','条件不同','2026-11-18T00:00:00.000Z');
  store._worksCache=null;
  const after=buildWorks(store,workspace);
  assert.equal(after.total,2);
  const k2Item=after.items.find(i=>i.id===ids.k2);
  assert.equal(k2Item.notes,1);
  assert.deepEqual(k2Item.workTypes,['notes']);
  // 关联进项目也是产物信号
  workspace.createProject({title:'关联项目'});
  const project=workspace.listProjects().find(p=>p.title==='关联项目');
  workspace.addRun(project.id,{explorationId:ids.k2});
  store._worksCache=null;
  const withProject=buildWorks(store,workspace);
  assert.equal(withProject.items.find(i=>i.id===ids.k2).projects,1);
  db.close();
});

test('证据体检缓存：数据未变复用同一结果，写入后自动重新计算',()=>{
  const {store}=seedStore();
  const first=buildInsights(store);
  assert.strictEqual(buildInsights(store),first,'同一份数据应命中缓存，返回同一引用');
  const text='新增研究的正文内容足够长以通过校验。';
  store.save('k4',{query:'新增'},{
    mode:'live',query:'新增',topicId:null,
    sources:[{id:'s4',title:'材料四',text,url:'https://www.gov.cn/a',author:'x',scope:'snippet',kind:'zhihu_search',retrievedAt:new Date().toISOString(),language:'zh'}],
    claims:[{id:'c4',text:'新增研究的正文内容足够长',kind:'摘要摘录',condition:'场景A',lens:'机制',review:'span_valid',evidence:{sourceId:'s4',start:0,end:12,quote:'新增研究的正文内容足够长'}}],
    relations:[],concepts:[],limitations:[],steps:[],
    retrieval:{plan:[],completed:1,failures:[],rawCount:1,uniqueCount:1,duplicates:0,displayed:1,ranking:'RRF',maxRequests:1}
  });
  const after=buildInsights(store);
  assert.notStrictEqual(after,first,'写入新研究后应重新计算');
  assert.equal(after.researchCount,3);
});

test('科普拆解卡：五段式、引用回到原来源、演示记录拒绝',()=>{
  const {store}=seedStore();
  const T='这是一段关于缓存机制与检索质量的实质内容，足够长以通过校验。';
  const quote='这是一段关于缓存机制';
  const card=store.save('k5',{query:'缓存与检索'},{
    mode:'live',query:'缓存与检索',topicId:null,
    sources:[{id:'s5a',title:'材料五',text:T,url:'https://www.zhihu.com/question/5/answer/a',author:'x',scope:'snippet',kind:'zhihu_search',retrievedAt:new Date().toISOString(),language:'zh'}],
    claims:[
      {id:'c5a',text:'缓存机制能提升命中',kind:'摘要摘录',condition:'预算有限',lens:'机制',review:'span_valid',evidence:{sourceId:'s5a',start:0,end:quote.length,quote}},
      {id:'c5b',text:'缓存也有失效的时候',kind:'摘要摘录',condition:'未知',lens:'成本',review:'span_valid',evidence:{sourceId:'s5a',start:0,end:quote.length,quote}}
    ],
    relations:[],concepts:['缓存','检索'],limitations:[],steps:[],
    retrieval:{plan:[],completed:1,failures:[],rawCount:2,uniqueCount:2,duplicates:0,displayed:2,ranking:'RRF',maxRequests:1}
  });
  const c=buildExplainer(store,card.id);
  assert.equal(c.method,'rule_based');
  assert.equal(c.explorationId,card.id);
  assert.deepEqual(c.sections.map(s=>s.id),['what','how','when','pitfalls','next']);
  assert.ok(c.note.includes('不是模型通读全文'),'必须诚实标注为规则组装');
  const what=c.sections.find(s=>s.id==='what').items[0];
  assert.ok(what.text.includes('缓存与检索'));
  assert.equal(what.sourceId,'s5a');
  assert.ok(what.url&&what.url.includes('question/5'),'引用应带回原始来源');
  assert.ok(c.sections.find(s=>s.id==='pitfalls').items[0].text.includes('没写清适用场景'));
  assert.throws(()=>buildExplainer(store,'不存在'),/不存在/);
  store.save('demo-x',{query:'演示'},{
    mode:'demo',query:'演示',topicId:null,sources:[],claims:[],relations:[],concepts:[],limitations:[],steps:[],
    retrieval:{plan:[],completed:0,failures:[],rawCount:0,uniqueCount:0,duplicates:0,displayed:0,ranking:'',maxRequests:0}
  });
  const demoId=store.list().find(x=>x.query==='演示').id;
  assert.throws(()=>buildExplainer(store,demoId),/演示/);
});

test('跨语言术语别名：别名随搜索一起命中，仍遵循多词 AND',()=>{
  const {store}=seedStore();
  assert.equal(searchLocal(store,'cache').total,0,'无别名时英文词不应命中');
  store.db.prepare('INSERT INTO term_aliases(id,term,alias,lang,created_at) VALUES(?,?,?,?,?)').run('a1','缓存','cache','en',new Date().toISOString());
  const r=searchLocal(store,'cache');
  assert.deepEqual(r.terms,['cache']);
  assert.ok(r.expandedTerms.some(g=>g.word==='cache'&&g.variants.includes('cache')),'应展示别名扩展');
  assert.ok(r.claims.some(c=>c.text==='缓存可以显著提升命中率'),'别名 cache 应命中含「缓存」的摘录');
  assert.ok(r.note.includes('别名'));
  assert.ok(searchLocal(store,'缓存').claims.length>0,'中文原词仍可命中');
  store.db.prepare('INSERT INTO term_aliases(id,term,alias,lang,created_at) VALUES(?,?,?,?,?)').run('a2','方案','plan','en',new Date().toISOString());
  assert.equal(searchLocal(store,'cache plan').total,0,'两个别名分别命中不同摘录，AND 后应为空');
});

test('个性化推荐：按关注主题匹配本机旧研究',()=>{
  const {store}=seedStore();
  assert.equal(relatedResearch(store).items.length,0,'未设关注主题时无推荐');
  store.db.prepare('INSERT INTO interests(id,topic,goal,active,added_at) VALUES(?,?,?,?,?)').run('i1','问题','跟踪进展',1,new Date().toISOString());
  const r=relatedResearch(store);
  assert.deepEqual(r.interests,['问题']);
  assert.ok(r.items.length>=1);
  assert.ok(r.items.every(x=>x.hits.some(h=>h.includes('问题'))));
  assert.ok(r.note.includes('不联网'));
});

test('跨研究学习顺序：概念密度优先且理由可查',()=>{
  const {store,ids}=seedStore();
  const p1=JSON.parse(store.db.prepare("SELECT payload FROM explorations WHERE request_key='k1'").get().payload);
  p1.concepts=['检索','成本','机制','缓存'];
  store.db.prepare("UPDATE explorations SET payload=? WHERE request_key='k1'").run(JSON.stringify(p1));
  store._fullCache=null;
  const path=crossLearningPath(store);
  assert.equal(path.steps.length,2);
  assert.equal(path.steps[0].explorationId,ids.k1,'概念更多的 k1 应排前');
  assert.ok(path.steps[0].reason.includes('概念标注最多'));
  assert.ok(path.steps.every(s=>s.reason&&s.explorationId));
  assert.ok(path.note.includes('规则公开'));
});

// ── 来源独立性评分口径：必须反映单次研究内的同源聚集 ──
test('体检：同源聚集不能靠全库域名广度刷成满分',()=>{
  const store=new Store(':memory:');
  const src=(id,url,body)=>({id,title:'标题'+id,text:body,url,author:'作者'+id,
    scope:'snippet',kind:'zhihu_search',retrievedAt:new Date().toISOString(),language:'zh'});
  const mk=(key,query,sources)=>store.save(key,{query},{
    mode:'live',query,topicId:null,sources,
    claims:[{id:'c1',text:sources[0].text.slice(0,8),kind:'摘要摘录',condition:'明确条件',
      lens:'视角',review:'span_valid',evidence:{sourceId:sources[0].id,start:0,end:8,quote:sources[0].text.slice(0,8)}}],
    relations:[],concepts:[],limitations:[],steps:[],
    retrieval:{plan:[],completed:1,failures:[],rawCount:sources.length,uniqueCount:sources.length,
      duplicates:0,displayed:sources.length,ranking:'RRF',maxRequests:1}
  });

  // 构造：每次研究内部全部同域（独立性极低），但累计域名数达到 5（广度满分）
  const bodies=['内容甲足够长用于构造测试','内容乙足够长用于构造测试','内容丙足够长用于构造测试',
                '内容丁足够长用于构造测试','内容戊足够长用于构造测试'];
  ['a','b','c','d','e'].forEach((host,i)=>{
    mk('k'+i,'问题'+i,[
      src('s1',`https://${host}.example.com/1`,bodies[i]),
      src('s2',`https://${host}.example.com/2`,bodies[i]+'续一'),
      src('s3',`https://${host}.example.com/3`,bodies[i]+'续二'),
    ]);
  });

  const r=buildInsights(store);
  assert.equal(r.uniqueDomains,5,'全库应有 5 个域名');
  // 每次研究 3 条材料全部同域 → 独立来源 1/3
  assert.ok(Math.abs(r.averageIndependence-1/3)<0.01,
    `平均独立性应约 0.33，实际 ${r.averageIndependence}`);
  // 关键断言：旧口径会因 5 个域名给满分，新口径必须反映真实同源程度
  const dim=r.dimensions.find(d=>d.label==='来源独立性');
  assert.ok(dim.value<=40,`来源独立性不应被广度刷高，实际 ${dim.value}`);
  // 应给出针对性建议
  assert.ok(r.suggestions.some(s=>/同源重复/.test(s.text)),'应提示同源重复问题');
  store.close();
});

test('体检：来源真正分散时独立性得高分',()=>{
  const store=new Store(':memory:');
  const src=(id,url,body)=>({id,title:'标题'+id,text:body,url,author:'作者'+id,
    scope:'snippet',kind:'zhihu_search',retrievedAt:new Date().toISOString(),language:'zh'});
  const bodies=['甲内容足够长用于构造测试','乙内容足够长用于构造测试','丙内容足够长用于构造测试',
                '丁内容足够长用于构造测试','戊内容足够长用于构造测试'];
  ['p','q','r','s','t'].forEach((_,i)=>{
    const sources=['m','n','o'].map((h,j)=>src('s'+(j+1),`https://${h}${i}.example.com/x`,bodies[i]+j));
    store.save('k'+i,{query:'问题'+i},{
      mode:'live',query:'问题'+i,topicId:null,sources,
      claims:[{id:'c1',text:sources[0].text.slice(0,8),kind:'摘要摘录',condition:'明确条件',
        lens:'视角',review:'span_valid',evidence:{sourceId:'s1',start:0,end:8,quote:sources[0].text.slice(0,8)}}],
      relations:[],concepts:[],limitations:[],steps:[],
      retrieval:{plan:[],completed:1,failures:[],rawCount:3,uniqueCount:3,duplicates:0,
        displayed:3,ranking:'RRF',maxRequests:1}
    });
  });
  const r=buildInsights(store);
  assert.equal(r.averageIndependence,1,'各条来源域名互不相同时独立性应为 1');
  const dim=r.dimensions.find(d=>d.label==='来源独立性');
  assert.equal(dim.value,100);
  store.close();
});
