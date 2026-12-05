import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {quotaMember,quotaKeyPart} from './quota-store.mjs';
export function error(message,status=400){return Object.assign(new Error(message),{status});}
export function validateEvidence(result){
 if(!Array.isArray(result.sources)||!Array.isArray(result.claims))throw error('结果结构不完整');
 const sources=new Map(result.sources.map(s=>[s.id,s]));
 if(sources.size!==result.sources.length)throw error('来源ID重复');
 for(const c of result.claims){const e=c.evidence,s=sources.get(e?.sourceId);if(!s||!Number.isInteger(e.start)||!Number.isInteger(e.end)||e.start<0||e.end<=e.start||e.end>s.text.length||s.text.slice(e.start,e.end)!==e.quote)throw error('引用校验失败');}
 return result;
}
export class Store {
 constructor(path){
  if(path!==':memory:')mkdirSync(dirname(path),{recursive:true});
  this.db=new DatabaseSync(path);
  // WAL + NORMAL 同步级别：本机单用户场景下兼顾崩溃安全与读写性能
  this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA cache_size=-8000; PRAGMA temp_store=MEMORY; CREATE TABLE IF NOT EXISTS explorations(id TEXT PRIMARY KEY, request_key TEXT UNIQUE NOT NULL, request_hash TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS progress(exploration_id TEXT NOT NULL, task_id TEXT NOT NULL, done INTEGER NOT NULL, PRIMARY KEY(exploration_id,task_id), FOREIGN KEY(exploration_id) REFERENCES explorations(id) ON DELETE CASCADE); CREATE TABLE IF NOT EXISTS tool_tasks(id TEXT PRIMARY KEY, kind TEXT NOT NULL, created_at TEXT NOT NULL, last_status TEXT); CREATE TABLE IF NOT EXISTS creator_snapshots(id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS compare_notes(id INTEGER PRIMARY KEY AUTOINCREMENT, left_id TEXT NOT NULL, right_id TEXT NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL, created_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS knowledge_archives(id INTEGER PRIMARY KEY AUTOINCREMENT, exploration_id TEXT NOT NULL, doc_name TEXT NOT NULL, created_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS blocked_domains(domain TEXT PRIMARY KEY, created_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS interests(id TEXT PRIMARY KEY, topic TEXT NOT NULL, goal TEXT, active INTEGER NOT NULL DEFAULT 1, added_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS term_aliases(id TEXT PRIMARY KEY, term TEXT NOT NULL, alias TEXT NOT NULL, lang TEXT, created_at TEXT NOT NULL); PRAGMA foreign_keys=ON; CREATE INDEX IF NOT EXISTS idx_explorations_created ON explorations(created_at DESC); CREATE INDEX IF NOT EXISTS idx_progress_exploration ON progress(exploration_id); CREATE INDEX IF NOT EXISTS idx_compare_notes_left ON compare_notes(left_id); CREATE INDEX IF NOT EXISTS idx_compare_notes_right ON compare_notes(right_id); CREATE INDEX IF NOT EXISTS idx_archives_exploration ON knowledge_archives(exploration_id);');
  try{this.db.exec('ALTER TABLE tool_tasks ADD COLUMN payload TEXT');}catch{/* 兼容旧表 */}
  this.statements=new Map();
 }
 // 预编译语句复用：避免每次查询都重新 parse SQL
 stmt(sql){let s=this.statements.get(sql);if(!s){s=this.db.prepare(sql);this.statements.set(sql,s);}return s;}
 // 统一缓存失效：任何研究/进度写操作后调用，保证体检、成果库、聚合接口不读旧值
 _invalidateCaches(){this._fullCache=null;this._worksCache=null;this._glossaryCache=null;this._insightsCache=null;this._reviewQueueCache=null;this._relatedCache=null;this._crossPathCache=null;}
 save(key,input,result){
  if(typeof key!=='string'||!key.trim()||key.length>160)throw error('请求标识不合法');
  const hash=createHash('sha256').update(JSON.stringify(input)).digest('hex');
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const existing=this.stmt('SELECT request_hash,payload FROM explorations WHERE request_key=?').get(key);
   if(existing){if(existing.request_hash!==hash)throw error('同一请求标识对应不同内容',409);this.db.exec('COMMIT');return JSON.parse(existing.payload);}
   validateEvidence(result);
   const value={...result,id:randomUUID(),createdAt:new Date().toISOString(),schemaVersion:1};
   this.stmt('INSERT INTO explorations VALUES(?,?,?,?,?)').run(value.id,key,hash,JSON.stringify(value),value.createdAt);
   this._invalidateCaches();
   this.db.exec('COMMIT');return value;
  }catch(e){try{this.db.exec('ROLLBACK');}catch{}throw e;}
 }
 get(id){const r=this.stmt('SELECT payload FROM explorations WHERE id=?').get(id);return r?JSON.parse(r.payload):null;}
 list(){return this.stmt('SELECT payload FROM explorations ORDER BY created_at DESC LIMIT 100').all().map(r=>{const v=JSON.parse(r.payload);return {id:v.id,query:v.query,mode:v.mode,createdAt:v.createdAt,count:v.claims.length};});}
 // 体检与跨研究检索需要完整记录；历史演示数据一律排除。
 // 解析结果缓存：写操作失效，避免每次搜索/体检都重复 JSON.parse 全部记录
 // 聚合上限 200 条：超出时不静默丢弃，由 aggregateScope() 如实告知被截断。
 allFull(){
  if(!this._fullCache){
   this._fullCache=this.stmt('SELECT payload FROM explorations ORDER BY created_at DESC LIMIT 200').all().map(r=>JSON.parse(r.payload)).filter(v=>v.mode!=='demo');
  }
  return this._fullCache;
 }
 // 聚合口径说明：真实总量 vs 实际参与聚合的条数，供界面如实标注
 aggregateScope(){
  const total=this.stmt('SELECT COUNT(*) AS n FROM explorations').get()?.n??0;
  const used=this.allFull().length;
  return {total,used,limit:200,truncated:total>200,
   note:total>200?`本机共有 ${total} 条研究记录，聚合分析只纳入最近 200 条，较早记录未参与统计。`:''};
 }
 progress(id){return this.stmt('SELECT task_id,done FROM progress WHERE exploration_id=?').all(id);}
 setProgress(id,taskId,done){
  if(!/^task-[123]$/.test(taskId)||typeof done!=='boolean')throw error('学习任务参数错误');
  // 原用 this.get(id) 做存在性检查，会把整条 payload 反序列化；这里只取主键列。
  if(!this.stmt('SELECT 1 FROM explorations WHERE id=?').get(id))throw error('探索不存在',404);
  this.stmt('INSERT INTO progress VALUES(?,?,?) ON CONFLICT(exploration_id,task_id) DO UPDATE SET done=excluded.done').run(id,taskId,Number(done));
  this._invalidateCaches();
  return this.progress(id);
 }
 delete(id){const ok=this.stmt('DELETE FROM explorations WHERE id=?').run(id).changes>0;if(ok)this._invalidateCaches();return ok;}
 close(){this.statements.clear();this.db.close();}
}
// 服务默认只监听 127.0.0.1，因此按「回环地址」而非固定端口校验：
// 开发端口经常变化（5173/5178/5181…），固定白名单会让正常页面收到 403。
// 仍完整拒绝外部域名、浏览器跨站发起与非常规协议。
//
// 公网部署（PRISM_PUBLIC_MODE=true + PRISM_PUBLIC_HOST=<域名>）时，额外放行该域名，
// 但「同源 Origin 校验」「写操作必须带可信 Origin」「sec-fetch-site: cross-site 拒绝」
// 三条防线一律保留，语义与本地模式完全一致。
const LOOPBACK_HOST=/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;
const LOOPBACK_NAMES=new Set(['127.0.0.1','localhost','[::1]']);

// 允许的公网主机名集合（不含端口），由环境变量注入；为空表示纯本地模式
export function publicHosts(){
 const raw=String(process.env.PRISM_PUBLIC_HOST||'').trim();
 if(!raw)return new Set();
 return new Set(raw.split(',').map(s=>s.trim().toLowerCase()).filter(Boolean));
}
function hostAllowed(host,allowed){
 if(LOOPBACK_HOST.test(host))return true;
 if(!allowed.size)return false;
 // 去掉端口后比对，避免把 :443/:8080 当成不同主机
 const name=host.replace(/:\d{1,5}$/,'').toLowerCase();
 return allowed.has(name);
}
function originAllowed(parsed,allowed){
 if(LOOPBACK_NAMES.has(parsed.hostname))return true;
 return allowed.has(parsed.hostname.toLowerCase());
}

export function guardRequest(req,ports){
 const allowed=publicHosts();
 const host=String(req.headers.host||'').trim();
 if(!hostAllowed(host,allowed))throw error('Host 不在允许范围',403);
 const origin=req.headers.origin;
 if(origin!==undefined&&origin!==''){
  let parsed=null;
  try{parsed=new URL(origin);}catch{throw error('拒绝跨站请求',403);}
  if(!['http:','https:'].includes(parsed.protocol)||!originAllowed(parsed,allowed)||parsed.username||parsed.password){
   throw error('拒绝跨站请求',403);
  }
 }
 if(['POST','PATCH','PUT','DELETE'].includes(req.method)){
  if(!origin)throw error('写入请求需要受信任的 Origin',403);
  if(req.method!=='DELETE'){
   const ct=String(req.headers['content-type']||'');
   // 文件上传是 multipart/form-data；跨站表单会被上面的 Origin 校验拦住
   if(!ct.startsWith('application/json')&&!ct.startsWith('multipart/form-data')){
    throw error('需要 JSON 或 multipart 请求',415);
   }
  }
 }
 if(req.headers['sec-fetch-site']==='cross-site')throw error('拒绝跨站访问',403);
}

/**
 * 额度护栏：公网部署后，所有访客共用同一份知乎 Access Secret 的真实额度
 * （实测热榜/直答 100 次/天、小工具 10 次/天）。没有限流，几位访客就能把
 * 当天额度刷干，后续所有人只能看到报错。
 *
 * 双层滑动窗口：单 IP 配额防单人刷量，全站配额保护每日总额度。
 * 计费接口（检索/直答/热榜/工具）才计数，本地读库接口不受影响。
 */
export class RateLimiter{
 constructor({perIp=30,perIpWindowMs=60_000,global=240,globalWindowMs=3_600_000,backend=null,keyPrefix='prism:quota:'}={}){
  this.perIp=perIp;this.perIpWindowMs=perIpWindowMs;
  this.globalLimit=global;this.globalWindowMs=globalWindowMs;
  this.ipHits=new Map();this.globalHits=[];
  // 多实例部署时注入共享后端；未注入则保持原有进程内计数，本地使用零感知。
  this.backend=backend;this.keyPrefix=keyPrefix;
 }
 _specs(ip){
  return [
   {key:this.keyPrefix+'rate:global',limit:this.globalLimit,windowMs:this.globalWindowMs},
   {key:this.keyPrefix+'rate:ip:'+quotaKeyPart(ip),limit:this.perIp,windowMs:this.perIpWindowMs},
  ];
 }
 _sweep(list,windowMs,now){
  // 原地裁剪过期时间戳，避免数组无限增长
  let i=0;while(i<list.length&&now-list[i]>windowMs)i++;
  if(i)list.splice(0,i);
  return list;
 }
 /** @returns {{allowed:boolean,scope?:string,retryAfter:number,remaining:number}} */
 check(ip,now=Date.now()){
  const g=this._sweep(this.globalHits,this.globalWindowMs,now);
  if(g.length>=this.globalLimit){
   const retryAfter=Math.max(1,Math.ceil((this.globalWindowMs-(now-g[0]))/1000));
   return {allowed:false,scope:'global',retryAfter,remaining:0};
  }
  const key=String(ip||'unknown');
  const list=this._sweep(this.ipHits.get(key)||[],this.perIpWindowMs,now);
  if(list.length>=this.perIp){
   const retryAfter=Math.max(1,Math.ceil((this.perIpWindowMs-(now-list[0]))/1000));
   this.ipHits.set(key,list);
   return {allowed:false,scope:'ip',retryAfter,remaining:0};
  }
  list.push(now);this.ipHits.set(key,list);g.push(now);
  // 定期清理空闲 IP 条目，防止长期运行内存膨胀
  if(this.ipHits.size>5000){
   for(const [k,v] of this.ipHits)if(!this._sweep(v,this.perIpWindowMs,now).length)this.ipHits.delete(k);
  }
  return {allowed:true,retryAfter:0,remaining:Math.max(0,this.perIp-list.length)};
 }
 /**
  * 幂等重放时归还本次计数：同一业务动作重试不应再次消耗共享额度。
  * 只移除最近一次命中，避免误删其他并发请求的计数。
  */
 refund(ip,now=Date.now()){
  const g=this._sweep(this.globalHits,this.globalWindowMs,now);
  const gi=g.lastIndexOf(now);
  if(gi>=0)g.splice(gi,1);else if(g.length)g.pop();
  const key=String(ip||'unknown');
  const list=this._sweep(this.ipHits.get(key)||[],this.perIpWindowMs,now);
  const ii=list.lastIndexOf(now);
  if(ii>=0)list.splice(ii,1);else if(list.length)list.pop();
  if(list.length)this.ipHits.set(key,list);else this.ipHits.delete(key);
 }
 /** 共享后端版本：所有实例通过同一份计数判定，返回结构与 check() 一致。 */
 async checkAsync(ip,now=Date.now(),member=quotaMember()){
  if(!this.backend)return {...this.check(ip,now),member};
  const result=await this.backend.take(this._specs(ip),now,member);
  if(!result.allowed)return {allowed:false,scope:result.blockedIndex===0?'global':'ip',retryAfter:result.retryAfter,remaining:0,member};
  return {allowed:true,retryAfter:0,remaining:Math.max(0,this.perIp-(result.counts[1]??0)),member};
 }
 async refundAsync(ip,now=Date.now(),member=null){
  if(!this.backend)return this.refund(ip,now);
  // 没有命中成员就无法精确归还；宁可少还也不能误删别人的计数。
  if(!member)return;
  await this.backend.refund(this._specs(ip),now,member);
 }
 async snapshotAsync(now=Date.now()){
  if(!this.backend)return {perIp:this.perIp,perIpWindowMs:this.perIpWindowMs,global:this.globalLimit,globalWindowMs:this.globalWindowMs};
  const counts=await this.backend.count(this._specs('snapshot'),now);
  return {perIp:this.perIp,perIpWindowMs:this.perIpWindowMs,global:this.globalLimit,
   globalWindowMs:this.globalWindowMs,globalUsed:counts[0]??0};
 }
}
function mdText(value){
 // Single pass avoids escape sequences being escaped twice; all Markdown/HTML
 // control characters become literal text in exported notes.
 return String(value??'').replace(/[&<>\\`*_\[\]#|]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[ch] ?? '\\'+ch));
}
export function exportMarkdown(v, notes=[]){
 const base=`# ${mdText(v.query)}\n\n模式：${v.mode==='demo'?'演示（自编材料，非知乎结果）':'真实检索（摘要，不等于全文）'}\n创建时间：${v.createdAt}\n\n## 主张与引用\n\n`+v.claims.map(c=>{const s=v.sources.find(s=>s.id===c.evidence.sourceId);return `### ${mdText(c.lens||'材料主张')}\n${mdText(c.text)}\n\n条件（可能为模型候选，需复核）：${mdText(c.condition)}\n\n> ${mdText(c.evidence.quote).replaceAll('\n','\n> ')}\n\n来源：${mdText(s.title)}\n作者：${mdText(s.author||'未知')}\n${s.url?`原文：${s.url}`:v.mode==='demo'?'来源：自编演示夹具，无原文链接':'来源：实际返回摘要未提供可用安全链接'}\n`;}).join('\n')+`\n## 局限\n${v.limitations.map(s=>'- '+mdText(s)).join('\n')}\n`;
 if(!Array.isArray(notes)||!notes.length)return base;
 return base+`\n## 冲突分析笔记\n\n`+notes.map(n=>`### ${mdText(n.question)}\n\n${mdText(n.answer)}\n\n记录时间：${n.created_at}\n`).join('\n');
}
