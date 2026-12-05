import {Store} from '../server/core.mjs';
import {WorkspaceStore,buildArtifact} from '../server/workspace.mjs';
import {ScreenshotStore} from '../server/screenshot.mjs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const dbPath=resolve(root,'data','qa','prism.sqlite');
const store=new Store(dbPath);
const workspace=new WorkspaceStore(store.db);
const screenshots=new ScreenshotStore(store.db);
const now=new Date().toISOString();

const sources=[
  {id:'s1',title:'预算有限时的方案选择',text:'在预算有限时，方案 A 更合适。它实施成本低，但维护成本较高。若预算充足，方案 B 更合适。',url:'https://www.zhihu.com/question/1/answer/1',author:'测试作者甲',scope:'预算与实施',kind:'answer',retrievedAt:now,language:'zh',authority:true,votes:120},
  {id:'s2',title:'从维护成本看长期选择',text:'从长期维护成本看，方案 B 更稳定。它前期投入更高，但扩展性更好。',url:'https://www.zhihu.com/question/1/answer/2',author:'测试作者乙',scope:'维护与扩展',kind:'answer',retrievedAt:now,language:'zh',authority:false,votes:64},
  {id:'s3',title:'评论区的补充条件',text:'如果团队规模较小且没有专职运维，方案 A 更现实。评论：这个判断在预算有限时成立。',url:null,author:'测试作者丙',scope:'团队规模',kind:'answer',retrievedAt:now,language:'zh',authority:false,votes:18}
];
const claims=[
  {id:'c1',text:'预算有限时方案 A 更合适',kind:'fact',condition:'预算有限',lens:'成本',review:'已核对',evidence:{sourceId:'s1',start:0,end:12,quote:'在预算有限时，方案 A 更合适。'}},
  {id:'c2',text:'预算充足时方案 B 更合适',kind:'fact',condition:'预算充足',lens:'成本',review:'已核对',evidence:{sourceId:'s1',start:27,end:39,quote:'若预算充足，方案 B 更合适。'}},
  {id:'c3',text:'长期维护成本看方案 B 更稳定',kind:'opinion',condition:'长期维护',lens:'维护',review:'已核对',evidence:{sourceId:'s2',start:0,end:16,quote:'从长期维护成本看，方案 B 更稳定。'}},
  {id:'c4',text:'小团队无专职运维时方案 A 更现实',kind:'fact',condition:'小团队且无专职运维',lens:'团队',review:'已核对',evidence:{sourceId:'s3',start:0,end:20,quote:'如果团队规模较小且没有专职运维，方案 A 更现实。'}}
];
// 精确重算引用偏移，避免种子数据触发校验失败
for(const c of claims){const s=sources.find(x=>x.id===c.evidence.sourceId);const start=s.text.indexOf(c.evidence.quote);c.evidence.start=start;c.evidence.end=start+c.evidence.quote.length;}
const exploration=store.save('qa-exploration-key',{query:'[QA] 预算有限时该选方案 A 还是 B？',mode:'live'},{
  mode:'live',query:'[QA] 预算有限时该选方案 A 还是 B？',topicId:null,sources,claims,
  relations:[
    {id:'r1',a:'c1',b:'c2',type:'conditional_difference',reason:'预算条件不同'},
    {id:'r2',a:'c1',b:'c3',type:'value_preference_difference',reason:'短期成本与长期维护的价值取舍'},
    {id:'r3',a:'c1',b:'c4',type:'compatible',reason:'团队规模条件进一步支持方案 A'}
  ],
  concepts:['预算','实施成本','维护成本','团队规模','扩展性'],
  limitations:['QA 测试材料，不是真实知乎检索结果','摘要不等于全文','引用存在不等于观点为真'],
  steps:[{name:'意图澄清',detail:'比较选型'},{name:'检索',detail:'3 条 QA 种子材料'},{name:'证据整理',detail:'4 条主张与精确引用'},{name:'分歧分析',detail:'条件差异与价值取舍'},{name:'结论',detail:'条件不同，结论不同'}],
  retrieval:{plan:[{query:'预算有限 方案 A',intent:'comparison',provider:'zhihu'}],completed:1,failures:[],rawCount:3,uniqueCount:3,duplicates:0,displayed:3,displayLimit:32,ranking:'relevance',maxRequests:2,stopReason:'QA 种子'},
  analysis:{requested:false,status:'not_requested',model:null,error:null}
});

const project=workspace.createProject({title:'[QA] 方案选型项目',goal:'比较方案 A 与 B 的适用条件、成本与风险。',scope:'仅用于 QA 验收',questions:['预算与成本如何影响选择？','长期维护与扩展性如何权衡？']});
const child=workspace.addQuestion(project.id,{label:'小团队是否需要专职运维？',parentId:project.questions[0].id});
workspace.addRun(project.id,{explorationId:exploration.id,questionId:child.id});
const decision=workspace.createDecision(project.id,{
  title:'[QA] A 还是 B',
  options:[{name:'方案 A',note:'低前期成本',scores:{}},{name:'方案 B',note:'高扩展性',scores:{}}],
  criteria:[{name:'实施成本',kind:'preference',direction:'lower',weight:4},{name:'长期维护',kind:'preference',direction:'higher',weight:3},{name:'扩展性',kind:'preference',direction:'higher',weight:3}]
});
const criteria=decision.criteria;
const options=decision.options.map((o,i)=>({...o,scores:Object.fromEntries(criteria.map((c,j)=>[c.id,{value:i===0?[3,2,2][j]:[5,4,5][j],note:'QA 评分',evidence:null}]))}));
workspace.updateDecision(decision.id,{options});
const runs=project.runs.map(r=>({...r,value:store.get(r.explorationId)})).filter(r=>r.value);
const artifact=buildArtifact({project:workspace.getProject(project.id),runs,kind:'brief'});
workspace.saveArtifact(project.id,artifact);

const ss1=screenshots.create({title:'[QA] 截图证据：预算条件',text:'在预算有限时，方案 A 更合适；预算充足时，方案 B 更合适。',author:'林墨',ocrEngine:'Tesseract 本地 OCR',ocrConfidence:92,phash:'qa-phash-1',capturedAt:now,condition:'预算有限或充足',meta:{imageCount:1}});
const ss2=screenshots.create({title:'[QA] 截图证据：时间与政策',text:'2026 年最新政策已经发生变化，旧结论需要重新复核。联系电话：13800138000。',author:'陈然',ocrEngine:'手动粘贴',ocrConfidence:null,phash:'',capturedAt:new Date(Date.now()-400*86400000).toISOString(),condition:'政策变化'});
screenshots.addVersion(ss1.id,'在预算有限时，方案 A 更合适；预算充足时，方案 C 更合适。','版本对照');

console.log(JSON.stringify({dbPath,explorationId:exploration.id,projectId:project.id,decisionId:decision.id,artifactId:artifact.id,screenshotIds:[ss1.id,ss2.id]},null,2));
store.close();