import test from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {Store,validateEvidence,guardRequest,exportMarkdown,RateLimiter} from '../server/core.mjs';import {demoExploration} from '../server/fixtures.mjs';
test('三个演示主题有精确引用、关系仅指向已有主张',()=>{for(const topic of ['rag','learning','remote']){const result=validateEvidence(demoExploration(topic));assert.equal(result.mode,'demo');assert.ok(result.claims.length>=4);const ids=new Set(result.claims.map(c=>c.id));for(const r of result.relations)assert.ok(ids.has(r.a)&&ids.has(r.b));for(const c of result.claims){const s=result.sources.find(s=>s.id===c.evidence.sourceId);assert.equal(s.text.slice(c.evidence.start,c.evidence.end),c.evidence.quote);}}});
test('Unicode UTF-16片段含 emoji 并拒绝伪引文',()=>{const result={sources:[{id:'s',text:'A😀中文。'}],claims:[{evidence:{sourceId:'s',start:1,end:5,quote:'😀中文'}}]};assert.doesNotThrow(()=>validateEvidence(result));result.claims[0].evidence.quote='另一段';assert.throws(()=>validateEvidence(result),/引用校验失败/);});
test('持久保存、相同键重试、冲突和重开',()=>{const dir=mkdtempSync(join(tmpdir(),'prism-test-'));try{const path=join(dir,'state.sqlite'),input={mode:'demo',query:'test',topicId:'rag'};let db=new Store(path);const first=db.save('same',input,demoExploration('rag'));assert.equal(db.save('same',input,demoExploration('learning')).id,first.id);assert.throws(()=>db.save('same',{...input,query:'other'},demoExploration('rag')),/同一请求标识/);db.setProgress(first.id,'task-1',true);db.close();db=new Store(path);assert.equal(db.get(first.id).id,first.id);assert.deepEqual(db.progress(first.id).map(x=>[x.task_id,x.done]),[['task-1',1]]);assert.ok(exportMarkdown(db.get(first.id)).includes('演示（自编材料，非知乎结果）'));assert.equal(db.delete(first.id),true);assert.equal(db.get(first.id),null);db.close();}finally{rmSync(dir,{recursive:true,force:true});}});
test('失败事务回滚，重试可提交并重开恢复',()=>{const dir=mkdtempSync(join(tmpdir(),'prism-fault-'));try{const path=join(dir,'state.sqlite'),input={mode:'demo',query:'retry',topicId:'rag'};let db=new Store(path);let fail=true;const original=db.db.prepare.bind(db.db);db.db.prepare=(sql)=>{if(sql.startsWith('INSERT INTO explorations')&&fail){fail=false;throw Error('injected commit failure');}return original(sql)};assert.throws(()=>db.save('retry',input,demoExploration('rag')),/injected/);assert.equal(db.list().length,0);db.db.prepare=original;const valid=db.save('retry',input,demoExploration('rag'));db.close();db=new Store(path);assert.equal(db.get(valid.id).id,valid.id);assert.equal(db.save('retry',input,demoExploration('rag')).id,valid.id);db.close();}finally{rmSync(dir,{recursive:true,force:true});}});
test('Host、Origin边界',()=>{
 const good={headers:{host:'127.0.0.1:4318',origin:'http://127.0.0.1:5178','content-type':'application/json'},method:'POST'};
 const at=(host,origin,extra)=>({...good,headers:{...good.headers,host,origin,...extra}});
 // 任意本机回环端口都应放行：开发端口经常变化
 assert.doesNotThrow(()=>guardRequest(good,[4318,5178]));
 assert.doesNotThrow(()=>guardRequest(at('localhost:5173','http://localhost:5173'),[4318,5178]));
 assert.doesNotThrow(()=>guardRequest(at('127.0.0.1:5173','http://127.0.0.1:5173'),[4318,5178]));
 assert.doesNotThrow(()=>guardRequest(at('localhost:5178','http://localhost:5178'),[4318,5178]));
 assert.doesNotThrow(()=>guardRequest(at('localhost:5199','http://localhost:5199'),[4318,5178]));
 assert.doesNotThrow(()=>guardRequest(at('127.0.0.1:8080','http://127.0.0.1:8080'),[4318,5178]));
 assert.doesNotThrow(()=>guardRequest(at('localhost:4318','http://localhost:4318'),[4318,5178]));
 // 外部来源仍然拒绝
 assert.throws(()=>guardRequest(at('127.0.0.1:4318','http://evil.test'),[4318,5178]),/拒绝跨站/);
 assert.throws(()=>guardRequest(at('127.0.0.1:4318','http://127.0.0.1.evil.test'),[4318,5178]),/拒绝跨站/);
 assert.throws(()=>guardRequest(at('127.0.0.1:4318','null'),[4318,5178]),/拒绝跨站/);
 assert.throws(()=>guardRequest(at('evil.test',undefined),[4318,5178]),/Host/);
 assert.throws(()=>guardRequest(at('127.0.0.1.evil.test',undefined),[4318,5178]),/Host/);
 assert.throws(()=>guardRequest(at('192.168.1.5:4318',undefined),[4318,5178]),/Host/);
 // 文件上传允许 multipart，其他类型拒绝
 assert.doesNotThrow(()=>guardRequest(at('127.0.0.1:4318','http://127.0.0.1:4318',{'content-type':'multipart/form-data; boundary=x'}),[4318,5178]));
 assert.throws(()=>guardRequest(at('127.0.0.1:4318','http://127.0.0.1:4318',{'content-type':'text/plain'}),[4318,5178]),/JSON 或 multipart/);
 // 写入必须带 Origin；跨站发起一律拒绝
 assert.throws(()=>guardRequest(at('127.0.0.1:4318',undefined),[4318,5178]),/Origin/);
 assert.throws(()=>guardRequest(at('127.0.0.1:4318','http://127.0.0.1:4318',{'sec-fetch-site':'cross-site'}),[4318,5178]),/拒绝跨站访问/);
});

// ── 公网部署守卫：放行配置域名，但三条防线语义不变 ──
test('公网模式：放行配置的 Host，仍拒绝未登记域名与跨站 Origin',()=>{
 const prev=process.env.PRISM_PUBLIC_HOST;
 process.env.PRISM_PUBLIC_HOST='prism.example.com, www.prism.example.com';
 try{
  const mk=(host,origin,extra={},method='GET')=>({method,headers:{host,origin,...extra}});
  // 登记域名放行，端口不影响判定
  assert.doesNotThrow(()=>guardRequest(mk('prism.example.com','https://prism.example.com')));
  assert.doesNotThrow(()=>guardRequest(mk('prism.example.com:443','https://prism.example.com')));
  assert.doesNotThrow(()=>guardRequest(mk('www.prism.example.com',undefined)));
  // 本地回环在公网模式下依然可用
  assert.doesNotThrow(()=>guardRequest(mk('127.0.0.1:4318','http://127.0.0.1:4318')));
  // 未登记域名仍拒绝，子域名伪造不得绕过
  assert.throws(()=>guardRequest(mk('evil.test',undefined)),/Host/);
  assert.throws(()=>guardRequest(mk('prism.example.com.evil.test',undefined)),/Host/);
  // 跨站 Origin 与 sec-fetch-site 防线保持不变
  assert.throws(()=>guardRequest(mk('prism.example.com','https://evil.test')),/拒绝跨站/);
  assert.throws(()=>guardRequest(mk('prism.example.com','https://prism.example.com',{'sec-fetch-site':'cross-site'})),/拒绝跨站访问/);
  // 写操作仍必须带可信 Origin 与合法 Content-Type
  assert.throws(()=>guardRequest(mk('prism.example.com',undefined,{},'POST')),/Origin/);
  assert.throws(()=>guardRequest(mk('prism.example.com','https://prism.example.com',{'content-type':'text/plain'},'POST')),/JSON 或 multipart/);
 }finally{
  if(prev===undefined)delete process.env.PRISM_PUBLIC_HOST;else process.env.PRISM_PUBLIC_HOST=prev;
 }
});

test('未配置公网域名时，维持仅回环的原有语义',()=>{
 const prev=process.env.PRISM_PUBLIC_HOST;
 delete process.env.PRISM_PUBLIC_HOST;
 try{
  assert.throws(()=>guardRequest({method:'GET',headers:{host:'prism.example.com'}}),/Host/);
  assert.doesNotThrow(()=>guardRequest({method:'GET',headers:{host:'127.0.0.1:4318'}}));
 }finally{ if(prev!==undefined)process.env.PRISM_PUBLIC_HOST=prev; }
});

// ── 额度护栏：共享同一份知乎额度，必须能挡住单人刷量与整体超限 ──
test('限流：单 IP 超额返回 429 语义，窗口滑动后恢复',()=>{
 const rl=new RateLimiter({perIp:3,perIpWindowMs:1000,global:100,globalWindowMs:60_000});
 const t0=1_000_000;
 for(let i=0;i<3;i++)assert.equal(rl.check('1.1.1.1',t0+i).allowed,true);
 const blocked=rl.check('1.1.1.1',t0+10);
 assert.equal(blocked.allowed,false);
 assert.equal(blocked.scope,'ip');
 assert.ok(blocked.retryAfter>=1);
 // 其他 IP 不受影响
 assert.equal(rl.check('2.2.2.2',t0+10).allowed,true);
 // 窗口过期后恢复
 assert.equal(rl.check('1.1.1.1',t0+1500).allowed,true);
});

test('限流：全站配额优先于单 IP，保护每日共享额度',()=>{
 const rl=new RateLimiter({perIp:100,perIpWindowMs:60_000,global:2,globalWindowMs:1000});
 const t0=2_000_000;
 assert.equal(rl.check('1.1.1.1',t0).allowed,true);
 assert.equal(rl.check('2.2.2.2',t0+1).allowed,true);
 const third=rl.check('3.3.3.3',t0+2);
 assert.equal(third.allowed,false);
 assert.equal(third.scope,'global');
 // 全站窗口过期后恢复
 assert.equal(rl.check('3.3.3.3',t0+1500).allowed,true);
});

// ── 聚合口径：超过 200 条时必须如实告知被截断，不静默丢数据 ──
test('聚合口径：未超限不提示，超限时明确说明只纳入最近 200 条',()=>{
 const dir=mkdtempSync(join(tmpdir(),'prism-scope-'));
 try{
  const db=new Store(join(dir,'scope.sqlite'));
  db.save('k1',{mode:'demo',query:'a',topicId:'rag'},demoExploration('rag'));
  const small=db.aggregateScope();
  assert.equal(small.truncated,false);
  assert.equal(small.note,'');
  assert.equal(small.limit,200);
  // 伪造总量超过上限，验证提示文案如实出现
  const original=db.stmt.bind(db);
  db.stmt=(sql)=>sql.startsWith('SELECT COUNT(*)')?{get:()=>({n:275})}:original(sql);
  const big=db.aggregateScope();
  assert.equal(big.truncated,true);
  assert.match(big.note,/275/);
  assert.match(big.note,/最近 200 条/);
  db.stmt=original;
  db.close();
 }finally{ rmSync(dir,{recursive:true,force:true}); }
});
