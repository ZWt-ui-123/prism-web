import test from 'node:test';import assert from 'node:assert/strict';
import {queryPlan,fuseResults,extractiveClaims,safeURL,detectLanguage,qualityGate,isAuthoritative} from '../server/retrieval.mjs';
import {parseAnalysis} from '../server/analysis.mjs';import {liveExploration,questionURL,answerBatches} from '../server/provider.mjs';
test('有界检索计划：标准2次，深度5次，外部+1次（与当前产品一致）',()=>{assert.equal(queryPlan('问题').length,2);const p=queryPlan('问题',{depth:'deep',external:true});assert.equal(p.length,6);assert.equal(p.filter(x=>x.provider==='zhihu').length,5);assert.equal(p.filter(x=>x.provider==='global').length,1);});
test('排名融合、URL溯源保留与去重对账',()=>{const items=[{ContentID:'90071992547409931234',Title:'标题',ContentText:'没有句号的中文摘要用于检验完整摘录',Url:'https://www.zhihu.com/question/1?utm_source=demo'}];const b=[{plan:{intent:'核心',provider:'zhihu'},items},{plan:{intent:'边界',provider:'zhihu'},items:[{...items[0],Url:'https://www.zhihu.com/question/1?utm_source=another'}]}];const f=fuseResults(b,'中文');assert.equal(f.rawCount,2);assert.equal(f.duplicates,1);assert.equal(f.uniqueCount,1);assert.equal(f.sources[0].providerId,'90071992547409931234');assert.equal(f.sources[0].url,items[0].Url);assert.equal(extractiveClaims(f.sources)[0].text,items[0].ContentText);assert.equal(safeURL('javascript:alert(1)'),null);assert.equal(safeURL('https://evil.test',true),null);});
test('模型引文须原样存在且不输出确定矛盾',()=>{const sources=[{id:'s1',text:'预算有限时，先验证简单方案。'}];const good={claims:[{sourceId:'s1',quote:'预算有限时，先验证简单方案。',condition:'预算有限',lens:'成本'}],relations:[{a:'c1',b:'c2',type:'contradiction',reason:'不应通过'}],concepts:['方案验证']};const p=parseAnalysis(JSON.stringify(good),sources);assert.equal(p.claims[0].evidence.start,0);assert.equal(p.relations.length,0);good.claims[0].quote='不存在的引用片段';assert.throws(()=>parseAnalysis(JSON.stringify(good),sources),/不存在/);});
test('真实模式缺密钥不回退为演示',async()=>{await assert.rejects(liveExploration('测试问题',''),/未配置/);});
test('问题链接识别拒绝伪域名、用户凭证和非HTTPS',()=>{assert.equal(questionURL('https://www.zhihu.com/question/123?utm_source=x'),'https://www.zhihu.com/question/123');for(const q of ['https://zhihu.com.evil.test/question/123','http://zhihu.com/question/123','https://a:b@zhihu.com/question/123','https://zhihu.com/question/123/answer/456'])assert.equal(questionURL(q),null);});
test('回答空页仍用服务游标翻页，提前结束不继续调用（固定响应）',async()=>{const original=global.fetch,calls=[];global.fetch=async(url)=>{const u=new URL(url);calls.push(Number(u.searchParams.get('Offset')));const data=calls.length===1?{Items:[],Paging:{IsEnd:false,NextOffset:37}}:{Items:[{ContentToken:'a1',Summary:'第二页返回了真实回答摘要，包含可定位的原文片段，供断言使用。',Url:'https://www.zhihu.com/question/123/answer/456'}],Paging:{IsEnd:true}};return Response.json({Code:0,Data:data});};try{const r=await liveExploration('https://www.zhihu.com/question/123','fixture-secret',{depth:'deep',external:true});assert.deepEqual(calls,[0,37]);assert.equal(r.sources.length,1);assert.equal(r.retrieval.questionMode,true);assert.equal(r.retrieval.completed,2);assert.equal(r.retrieval.stopReason,'服务标记已到最后一页');assert.equal(r.sources[0].kind,'question_answers');}finally{global.fetch=original;}});
test('缺失分页游标停下，不按返回条数猜测（固定响应）',async()=>{const original=global.fetch;let count=0;global.fetch=async()=>{count++;return Response.json({Code:0,Data:{Items:[],Paging:{IsEnd:false}}});};try{const r=await answerBatches('https://www.zhihu.com/question/123','fixture-secret',3);assert.equal(count,1);assert.equal(r.failures.length,1);assert.ok(r.stopReason.includes('缺失'));}finally{global.fetch=original;}});
test('质量门与加权：过滤过短/推广/引战，权威与真实互动排前',()=>{
  const batches=[{plan:{query:'政策 背景',intent:'核心',provider:'global'},items:[
    {ContentID:'a',ContentText:'太短',Url:'https://example.com/a'},
    {ContentID:'b',ContentText:'限时特价 全场优惠 点击进入 立即购买 更多好物等你挑选，这段文字足够长以免触发过短规则。',Url:'https://example.com/b'},
    {ContentID:'c',ContentText:'不喜勿喷',Url:'https://example.com/c'},
    {ContentID:'d',ContentText:'这是一段来自人民日报网站的正式报道内容，讨论了政策的背景、执行情况与各方反馈，长度足以通过质量门。',Url:'https://www.people.com.cn/news/1'},
    {ContentID:'e',ContentText:'这是一段站内回答的摘要内容，讨论了该问题的实践方法与注意事项，长度足以通过质量门。',Url:'https://www.zhihu.com/question/9/answer/1',VoteUpCount:1200},
    {ContentID:'f',ContentText:'这是另一段站内回答的摘要内容，同样讨论了该问题的实践方法与注意事项，长度也足以通过质量门。',Url:'https://www.zhihu.com/question/9/answer/2'}
  ]}];
  const fused=fuseResults(batches,'政策 背景');
  assert.equal(fused.qualityFiltered.total,3);
  assert.equal(fused.qualityFiltered.too_short,1);
  assert.equal(fused.qualityFiltered.promotional,1);
  assert.equal(fused.qualityFiltered.flamebait,1);
  const people=fused.sources.find(s=>s.url&&s.url.includes('people.com.cn'));
  assert.ok(people&&people.authority===true,'人民日报域名应标记为权威来源');
  const voted=fused.sources.find(s=>s.url&&s.url.includes('answer/1'));
  assert.equal(voted.votes,1200,'平台真实互动数应透传');
  const idxPeople=fused.sources.findIndex(s=>s.authority);
  const idxNormal=fused.sources.findIndex(s=>!s.authority&&!s.votes);
  assert.ok(idxPeople>-1&&idxPeople<idxNormal,'权威来源应排在普通来源之前');
  assert.equal(fused.authorityCount,1);
  assert.equal(fused.votedCount,1);
});
test('拒绝空或null模型主张，保留显式错误',()=>{for(const claims of [[],[null]])assert.throws(()=>parseAnalysis(JSON.stringify({claims}),[{id:'s',text:'测试来源文本。'}]),/模型主张/);});
test('多分支部分失败返回真实成功材料与失败记录（固定响应）',async()=>{const original=global.fetch;const calls=[];global.fetch=async(url)=>{calls.push(String(url));const q=new URL(url).searchParams.get('Query');if(q.includes('失败'))return new Response(JSON.stringify({Code:30001}),{status:200});return new Response(JSON.stringify({Code:0,Data:{Items:[{Title:'测试材料',ContentID:'x',ContentText:'这是固定响应，不是在线知乎数据。',Url:'https://www.zhihu.com/question/1'}]}}),{status:200});};try{const r=await liveExploration('测试问题','fixture-secret',{depth:'deep'});assert.equal(calls.length,5,'深度模式当前为 5 个站内分支，不自动重试');assert.equal(r.mode,'live');assert.equal(r.retrieval.failures.length,1);assert.equal(r.retrieval.completed,4);assert.equal(r.retrieval.rawCount,4);assert.equal(r.retrieval.duplicates,3,'相同 ContentID 与 URL 应折叠为一条');assert.equal(r.sources.length,1);assert.equal(r.claims[0].text,'这是固定响应，不是在线知乎数据。');}finally{global.fetch=original;}});
test('展示上限由用户决定：12/64 边界夹紧、非法回退与计数对账',()=>{
  const items=Array.from({length:10},(_,i)=>({ContentID:`id-${i}`,Title:`关于检索质量与缓存机制的讨论 ${i}`,ContentText:`这是第 ${i} 段关于检索质量与缓存机制的实质性讨论内容，包含足够长的文字以通过质量门，并讨论不同条件下的实现差异与注意事项。`,Url:`https://www.zhihu.com/question/9/answer/${i}`}));
  const batches=[{plan:{intent:'核心',provider:'zhihu'},items}];
  const small=fuseResults(batches,'检索 质量',12);
  assert.equal(small.displayLimit,12);
  assert.equal(small.uniqueCount,10);
  assert.equal(small.displayed,10,'材料不足上限时按实际数量展示');
  assert.equal(small.sources.length,10);
  assert.equal(fuseResults(batches,'检索',64).displayLimit,64);
  assert.equal(fuseResults(batches,'检索',0).displayLimit,12,'低于下限夹紧到 12');
  assert.equal(fuseResults(batches,'检索',999).displayLimit,64,'高于上限夹紧到 64');
  assert.equal(fuseResults(batches,'检索',NaN).displayLimit,32,'非法值回退默认 32');
  assert.equal(fuseResults(batches,'检索',undefined).displayLimit,32);
  // 上限确实会裁切：12 条材料、上限 12 全展示，上限 64 也只展示实际条数
  const many=Array.from({length:12},(_,i)=>({ContentID:`m-${i}`,Title:`独立标题 ${i}`,ContentText:`这是第 ${i} 段彼此不同的正文内容，主题各不相同且长度足够，确保不会互相判定为近似重复以验证裁切。`,Url:`https://www.zhihu.com/question/8/answer/${i}`}));
  assert.equal(fuseResults([{plan:{intent:'核心',provider:'zhihu'},items:many}],'主题',12).displayed,12);
});
test('综合排序相关性优先：标题命中与正文覆盖可反超原始排名',()=>{
  const plain={ContentID:'p',Title:'随缘标题',ContentText:'这是一段不提及任何关键词的普通讨论内容，长度足够通过质量门，用于观察排序权重的效果表现。',Url:'https://www.zhihu.com/question/1/answer/p'};
  const rich={ContentID:'r',Title:'检索质量深入讨论',ContentText:'围绕检索质量展开的正文，反复讨论检索与质量的含义，长度足够通过质量门，用于验证关键词覆盖带来的排序提升。',Url:'https://www.zhihu.com/question/1/answer/r'};
  const f=fuseResults([{plan:{intent:'核心',provider:'zhihu'},items:[plain,rich]}],'检索 质量',32);
  const iRich=f.sources.findIndex(s=>s.providerId==='r');
  const iPlain=f.sources.findIndex(s=>s.providerId==='p');
  assert.ok(iRich>-1&&iPlain>-1&&iRich<iPlain,'关键词命中多的材料应排在原始排名靠前者之前');
});
test('多语言识别：按字符集判定 zh/en/ja/ko/ru',()=>{
  assert.equal(detectLanguage('这是一个关于缓存机制的中文段落例子'),'zh');
  assert.equal(detectLanguage('This is an english paragraph about caching mechanisms and retrieval quality'),'en');
  assert.equal(detectLanguage('これはキャッシュと検索品質に関する日本語の長い文章です'),'ja');
  assert.equal(detectLanguage('이것은 캐시와 검색 품질에 관한 한국어 문장입니다'),'ko');
  assert.equal(detectLanguage('Это текст на русском языке о кэшировании и качестве поиска'),'ru');
  assert.ok(['zh','en','ja','ko','ru','unknown'].includes(detectLanguage('')));
});
test('质量门与权威域名：推广/引战/过短分流，权威域名白名单可复用',()=>{
  assert.equal(qualityGate('点击进入领取优惠券').reason,'promotional');
  assert.equal(qualityGate('不喜勿喷').reason,'flamebait');
  assert.equal(qualityGate('太短').reason,'too_short');
  assert.equal(qualityGate('这是一段足够长的正常讨论内容，用来确认质量门会放行它。').pass,true);
  assert.equal(isAuthoritative('https://www.people.com.cn/news/1'),true);
  assert.equal(isAuthoritative('https://news.cn/a'),true);
  assert.equal(isAuthoritative('https://people.com.cn.evil.test/a'),false,'伪造的权威域名后缀不应放行');
  assert.equal(isAuthoritative('https://www.zhihu.com/question/1'),false);
});
test('检索融合性能护栏：300 条材料在时限内完成且不泄露内部字段',()=>{
  const topics=['检索质量','缓存机制','语言识别','排序权重','质量过滤','去重策略','热度信号','来源权威','条件抽取','学习路径'];
  const items=Array.from({length:300},(_,i)=>({ContentID:`perf-${i}`,Title:`独立标题 ${i}`,ContentText:`第 ${i} 条材料聚焦于${topics[i%topics.length]}这个主题，并结合第${(i*7)%97}号案例展开论述：它的背景、适用条件、执行步骤与常见误区都各不相同，第${(i*13)%89}组数据还给出了独立观察。把这些要素组合起来后，每条正文的三元组重叠都足够低，不会被近重复检测误判。`,Url:`https://www.zhihu.com/question/7/answer/${i}`}));
  const start=performance.now();
  const fused=fuseResults([{plan:{intent:'核心',provider:'zhihu'},items}],'检索 质量',64);
  const elapsed=performance.now()-start;
  assert.equal(fused.uniqueCount,300,'互不相同的材料不应被误合并');
  assert.equal(fused.sources.length,64);
  assert.ok(elapsed<3000,`300 条融合耗时 ${elapsed.toFixed(0)}ms，超过 3s 护栏`);
  assert.ok(fused.sources.every(s=>!('_grams' in s)&&!('_bucket' in s)),'内部计算字段不得泄露到输出');
});
