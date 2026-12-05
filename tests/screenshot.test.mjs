import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {
  sha256,diffTexts,detectFreshness,parseCommentTree,mediateDispute,devilsAdvocate,nextQuestion,
  redactPII,propagateUncertainty,estimateCost,buildVerifiablePack,verifyPack,exportEvidenceMarkdown,
  ScreenshotStore,ChunkAssembler,sanitizeParams,buildAnalysisTokens,StreamEngine
} from '../server/screenshot.mjs';

test('diffTexts 捕获新增、删除与相似度',()=>{
  const d=diffTexts('A\nB\nC','A\nX\nC');
  assert.deepEqual(d.added,['X']);assert.deepEqual(d.removed,['B']);assert.equal(d.commonCount,2);assert.ok(d.similarity>0&&d.similarity<1);
  assert.equal(diffTexts('same','same').changed,0);
});
test('detectFreshness 识别时间敏感证据并判过期',()=>{
  const old=new Date(Date.now()-400*86400000).toISOString();
  const r=detectFreshness('2024 年最新政策，价格 100 元',old);
  assert.equal(r.sensitive,true);assert.equal(r.status,'stale');assert.ok(r.markers.length>=1);
});
test('parseCommentTree 还原评论与回复层级',()=>{
  const r=parseCommentTree('李四：说得对\n回复 李四：不一定\n赞 12');
  assert.equal(r.total,2);assert.equal(r.nodes[1].parentId,r.nodes[0].id);
});
test('mediateDispute 将条件不同识别为条件差异',()=>{
  const r=mediateDispute('在预算有限时 A 更合适','在预算充足时 B 更合适');
  assert.equal(r.verdict,'conditional_difference');assert.equal(r.aligned,true);
});
test('devilsAdvocate 从证据缺口生成质询',()=>{
  const r=devilsAdvocate([{userConfirmed:false,ocrConfidence:60,condition:'',author:'a'},{author:'a'}]);
  assert.ok(r.questions.length>=4);
});
test('nextQuestion 优先补齐适用条件',()=>{
  const r=nextQuestion([{condition:''}],'方案');
  assert.match(r.suggestions[0].text,/什么条件/);
});
test('redactPII 打码电话与邮箱',()=>{
  const r=redactPII('电话 13800138000 邮箱 a@b.com');
  assert.equal(r.hits.length,2);assert.ok(!r.redacted.includes('13800138000'));assert.ok(r.redacted.includes('█'));
});
test('propagateUncertainty 端到端确定度不高于 OCR 置信度',()=>{
  const r=propagateUncertainty(82);assert.ok(r.endToEnd<=82);assert.equal(r.trail.length,4);
});
test('estimateCost 返回有限且为正的 token 估算',()=>{
  const r=estimateCost('这是一个用于测试的截图回答正文。');assert.ok(r.totalTokens>0);assert.equal(r.totalTokens,r.inputTokens+r.outputTokens);
});
test('可验证证据包通过校验，篡改后失败',()=>{
  const pack=buildVerifiablePack({id:'x',title:'t',text:'证据正文',author:'a',urlRef:'',sourceType:'user_screenshot_ocr'});
  assert.equal(verifyPack(pack).ok,true);
  assert.equal(verifyPack({...pack,text:'被篡改'}).ok,false);
});
test('Markdown 导出包含来源与诚实声明',()=>{
  const md=exportEvidenceMarkdown({title:'t',text:'正文',userConfirmed:true,ocrEngine:'tesseract',ocrConfidence:80,capturedAt:'2026-01-01'});
  assert.match(md,/用户截图/);assert.match(md,/OCR 可能有误/);
});

test('ScreenshotStore 创建、修订、版本、删除闭环',()=>{
  const db=new DatabaseSync(':memory:');const s=new ScreenshotStore(db);
  const ev=s.create({title:'版本一',text:'第一版内容',rawText:'第一版内容',ocrEngine:'tesseract',ocrConfidence:82,author:'张三',capturedAt:new Date().toISOString()});
  assert.equal(s.list().length,1);assert.equal(s.custody(ev.id).length,3);assert.equal(ev.userConfirmed,true);
  const up=s.update(ev.id,{text:'第二版内容'});
  assert.equal(up.text,'第二版内容');assert.equal(s.versions(ev.id).length,2);assert.equal(s.custody(ev.id).length,4);
  const v=s.addVersion(ev.id,'第三版新增内容','雷达对照');assert.equal(v.diff.added.length,1);
  assert.equal(s.delete(ev.id),true);assert.equal(s.list().length,0);
  db.close();
});
test('ScreenshotStore 拒绝图片数据',()=>{
  const db=new DatabaseSync(':memory:');const s=new ScreenshotStore(db);
  assert.throws(()=>s.create({text:'data:image/png;base64,AAA'}),/只接收文本/);
  db.close();
});
test('ChunkAssembler 按序重组，总数冲突拒绝',()=>{
  const a=new ChunkAssembler();
  assert.equal(a.push({uploadId:'u',seq:0,total:2,text:'你好'}).done,false);
  const r=a.push({uploadId:'u',seq:1,total:2,text:'世界',meta:{title:'T'}});
  assert.equal(r.done,true);assert.equal(r.text,'你好世界');assert.equal(r.meta.title,'T');
  assert.throws(()=>a.push({uploadId:'v',seq:0,total:2,text:'a'})&&a.push({uploadId:'v',seq:1,total:3,text:'b'}),/总数不一致/);
});
test('sanitizeParams 白名单钳制且 gatewayCut 为布尔',()=>{
  const p=sanitizeParams({heartbeatInterval:999999,tokenSpeed:-5,gatewayCut:1,unknown:true});
  assert.equal(p.heartbeatInterval,20000);assert.equal(p.tokenSpeed,5);assert.equal(p.gatewayCut,true);assert.equal('unknown'in p,false);
});
test('buildAnalysisTokens 明确标注本地演示且非空',()=>{
  const t=buildAnalysisTokens({text:'这是证据正文。第二个候选主张。',title:'测试',capturedAt:new Date().toISOString()});
  assert.ok(t.length>5);assert.match(t.join(''),/非真实模型/);
});
test('StreamEngine 幂等创建任务',()=>{
  const e=new StreamEngine();const a=e.createTask({evidenceId:'x',params:{},idempotencyKey:'same'});
  const b=e.createTask({evidenceId:'x',params:{},idempotencyKey:'same'});
  assert.equal(a.task.id,b.task.id);assert.equal(b.resumed,true);
});
test('StreamEngine 首字节延迟期间不发送任何 SSE 字节',async()=>{
  const e=new StreamEngine();const {task}=e.createTask({evidenceId:'x',params:{firstByteDelay:200,tokenSpeed:1,heartbeatInterval:1000,idleThreshold:10000,totalCap:10000}});
  task._text='首字节延迟测试。第二句用于产生多个 token。';task._title='测试';
  const req=new EventEmitter();const chunks=[];
  const done=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('SSE 未完成')),3000);const res={writeHead(){},write(s){chunks.push(s);},end(){clearTimeout(timer);resolve();}};e.stream(task,req,res,0);});
  await new Promise(r=>setTimeout(r,50));assert.equal(chunks.length,0);
  await done;assert.match(chunks.join(''),/event: token/);
});
test('StreamEngine 网关空闲超时发出 IDLE_TIMEOUT 并关闭',async()=>{
  const e=new StreamEngine();const {task}=e.createTask({evidenceId:'x',params:{tokenSpeed:2,heartbeatInterval:100,idleThreshold:300,totalCap:10000,stallMs:5000,gatewayCut:true}});
  task._text='网关空闲测试。这个任务会在中段卡顿，触发空闲看门狗。';task._title='测试';
  const req=new EventEmitter();const chunks=[];
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('SSE 未关闭')),4000);const res={writeHead(){},write(s){chunks.push(s);},end(){clearTimeout(timer);resolve();}};e.stream(task,req,res,0);});
  const text=chunks.join('');assert.match(text,/IDLE_TIMEOUT/);assert.doesNotMatch(text,/"complete":true/);
});
test('StreamEngine 总时长上限保留部分结果并标未完成',async()=>{
  const e=new StreamEngine();const {task}=e.createTask({evidenceId:'x',params:{tokenSpeed:1000,heartbeatInterval:100,idleThreshold:30000,totalCap:500}});
  task._text='总时长上限测试。第二句用于产生多个 token。';task._title='测试';
  const req=new EventEmitter();const chunks=[];
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('SSE 未关闭')),4000);const res={writeHead(){},write(s){chunks.push(s);},end(){clearTimeout(timer);resolve();}};e.stream(task,req,res,0);});
  const text=chunks.join('');assert.match(text,/total_cap/);assert.match(text,/"complete":false/);
});
test('StreamEngine 支持从检查点续传',async()=>{
  const e=new StreamEngine();const {task}=e.createTask({evidenceId:'x',params:{tokenSpeed:1,heartbeatInterval:1000,idleThreshold:30000,totalCap:10000}});
  task._text='检查点续传测试。第二句用于产生多个 token。';task._title='测试';
  const req=new EventEmitter();const chunks=[];
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('SSE 未完成')),3000);const res={writeHead(){},write(s){chunks.push(s);},end(){clearTimeout(timer);resolve();}};e.stream(task,req,res,10);});
  const text=chunks.join('');assert.match(text,/"from":10/);assert.match(text,/"i":10/);assert.match(text,/"complete":true/);
});