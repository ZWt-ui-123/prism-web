// 自编演示材料：不是知乎回答，不代表真实作者或研究结论。
export const topics = [
 {id:'rag',title:'企业知识助手，先做 RAG 还是微调？',tag:'技术选型',subtitle:'当大家给出不同答案，先看看他们的条件。',concepts:['检索增强生成','模型微调','检索质量评估'],sources:[
 ['知识持续更新时，先验证检索链路','如果企业资料每周都在更新，可以先验证检索能否找到相关片段。检索结果附带来源有助于人工复核，但引用存在不意味着回答正确。','知识更新','资料频繁更新'],
 ['稳定的表达需求，可能需要不同路线','如果主要目标是稳定输出格式和领域表达，可以评估训练或其他约束手段。它不应被当作更新全部业务事实的唯一方法。','输出行为','稳定格式需求'],
 ['先问失败在哪里，而不是先选框架','如果检索阶段找不到正确材料，增加生成模型复杂度并不能直接修复这个问题。应先建立真实任务集，分别检查召回与回答。','评测优先','检索未达标'],
 ['小规模原型的成本边界','对于预算有限的早期原型，可以先验证简单的检索与提示方案。如果验证发现持续的输出行为问题，再评估更复杂的方案。','渐进验证','预算有限'],
 ['两条路线不一定互斥','检索提供任务相关材料，训练可能改变模型行为。二者解决的问题不同，应在具体目标与评测条件下组合，而不是抽象地决出胜者。','组合使用','目标明确']
 ],relations:[['c1','c2','conditional_difference','讨论目标不同：一个关注知识更新，另一个关注输出行为，不能直接视为矛盾。'],['c3','c4','compatible','都主张先定位问题，再投入更复杂方案。'],['c1','c5','compatible','材料获取和模型行为可以分别评估。']]},
 {id:'learning',title:'学 AI，应该先补数学还是先做项目？',tag:'学习方法',subtitle:'不是谁更正确，而是哪条路更适合你的目标。',concepts:['先修知识','反馈循环','迁移能力'],sources:[
 ['面向研究的先修需求','如果目标是阅读和改进算法，线性代数与概率等先修知识会影响理解。具体学习顺序应围绕近期需要解释的问题。','理论先修','研究目标'],
 ['面向应用的反馈价值','如果目标是先完成一个应用，可以用小项目暴露知识缺口，再按需补齐概念。项目能运行不等于理解模型的限制。','项目反馈','应用目标'],
 ['不要把二选一变成固定身份','理论与实践可以交替推进。每个阶段保留解释题和新场景任务，检查自己是否真的理解，而不是只重复教程。','交替学习','持续学习'],
 ['时间预算决定路线粒度','当每周时间有限时，应缩小项目与概念范围，完成一个可检查的学习闭环。长而完整的清单不等于可以执行的计划。','时间约束','时间有限']
 ],relations:[['c1','c2','conditional_difference','研究与应用的近期目标不同，应先明确终点再比较顺序。'],['c2','c3','compatible','项目反馈可与概念补充组成循环。']]},
 {id:'remote',title:'远程协作，是效率提升还是沟通损耗？',tag:'工作方式',subtitle:'把笼统的评价放回任务、团队和协作情境。',concepts:['异步沟通','任务可分解性','协作成本'],sources:[
 ['可独立交付任务中的专注','当任务边界清楚且可独立交付时，异步协作可以减少部分即时打断。需要同时明确交付标准和反馈时间。','专注体验','独立任务'],
 ['高依赖任务中的沟通问题','当任务需要密集共同判断且信息变化快时，远程沟通可能增加协调负担。这一体验不宜直接推广到所有工作。','协调成本','高依赖任务'],
 ['衡量产出而不仅是在线时长','比较工作方式时，应先定义产出质量、协作等待与个人负担等指标。不同指标的变化不必然同向。','指标定义','团队评估'],
 ['团队实践比标签更具体','文档、明确责任和反馈约定可以帮助协作，但效果仍取决于团队条件。没有上下文，无法从单一经历判断最佳模式。','条件优先','团队约定']
 ],relations:[['c1','c2','conditional_difference','任务可分解性不同，专注体验与协调成本可以同时存在。'],['c3','c4','compatible','都要求先明确评估条件与具体实践。']]}
];
export function demoExploration(topicId, query) {
 const topic=topics.find(t=>t.id===topicId);
 if(!topic) throw Object.assign(new Error('演示只支持预设主题。自定义问题请切换真实检索。'),{status:400});
 const sources=topic.sources.map(([title,text,lens,condition],i)=>({id:`s${i+1}`,title,text,lens,condition,url:null,author:'Prism 自编演示材料',scope:'snippet',language:'zh',retrievedAt:new Date().toISOString(),kind:'fixture'}));
 const claims=sources.map((s,i)=>({id:`c${i+1}`,text:s.text.split('。')[0]+'。',kind:'示例观点',condition:s.condition,lens:s.lens,evidence:{sourceId:s.id,start:0,end:s.text.indexOf('。')+1,quote:s.text.slice(0,s.text.indexOf('。')+1)},review:'span_valid'}));
 return {mode:'demo',query:topic.title,topicId:topic.id,requestedQuery:query||topic.title,sources,claims,relations:topic.relations.map(([a,b,type,reason],i)=>({id:`r${i+1}`,a,b,type,reason})),concepts:topic.concepts,limitations:['全部材料为自编演示夹具，不是知乎检索结果。','演示关系为预设教学示例，不代表算法实测准确率。'],steps:[{name:'载入示例',detail:'自编文本，无真实作者身份'},{name:'构建主张',detail:'精确片段与条件'},{name:'校验引用',detail:'逐条检查片段位置'}]};
}
