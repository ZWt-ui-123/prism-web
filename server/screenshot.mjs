// 截图证据模块：浏览器本地 OCR 后的纯文本入库、保管链、版本对照、洞察工具与任务制 SSE 治理。
// 合规边界：服务端只接收文本与元数据，绝不接收图片，不抓取任何页面，不新增出站域名。
import {createHash,randomUUID} from 'node:crypto';
import {error} from './core.mjs';

export const sha256=(s)=>createHash('sha256').update(String(s)).digest('hex');

/* ═══════════ 纯函数：可单测 ═══════════ */

// 行级 LCS 差异：版本对照雷达的核心，捕获「沉默的修改」
export function diffTexts(a,b){
  const A=String(a||'').split(/\r?\n/),B=String(b||'').split(/\r?\n/);
  const n=A.length,m=B.length;
  const dp=Array.from({length:n+1},()=>new Array(m+1).fill(0));
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)dp[i][j]=A[i]===B[j]?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1]);
  const added=[],removed=[],common=[];let i=0,j=0;
  while(i<n&&j<m){
    if(A[i]===B[j]){common.push(A[i]);i++;j++;}
    else if(dp[i+1][j]>=dp[i][j+1]){removed.push(A[i]);i++;}
    else{added.push(B[j]);j++;}
  }
  while(i<n){removed.push(A[i]);i++;}
  while(j<m){added.push(B[j]);j++;}
  const total=n+m;
  const similarity=total===0?1:(2*common.length)/total;
  return {added,removed,commonCount:common.length,similarity:Number(similarity.toFixed(3)),changed:added.length+removed.length};
}

// 证据保鲜期：识别时间敏感标记并依据证据年龄给出状态
const TIME_SENSITIVE=/(20\d{2}\s*年|最新|目前|当前|截至|今年|去年|版本\s*v?\d|价格|售价|政策|规定|利率|汇率|今天|近日|近期)/g;
export function detectFreshness(text,capturedAt,now=Date.now()){
  const markers=[...new Set(String(text||'').match(TIME_SENSITIVE)||[])].slice(0,12);
  const sensitive=markers.length>0;
  const ts=Date.parse(capturedAt||'');
  const ageDays=Number.isFinite(ts)?Math.max(0,Math.floor((now-ts)/86400000)):null;
  let status='unknown';
  if(ageDays!==null){status=ageDays<=30?'fresh':ageDays<=180?'aging':'stale';}
  const note=!sensitive?'未检测到明显时间敏感标记，仍建议人工判断时效。':
    status==='stale'?`证据已 ${ageDays} 天，且含时间敏感信息，结论可能过期，建议复核。`:
    status==='aging'?`证据已 ${ageDays} 天，含时间敏感信息，留意时效。`:
    '证据较新，含时间敏感信息，引用时注明时间。';
  return {sensitive,markers,ageDays,status,note};
}

// 评论区证据树：从截图文本还原评论层级（启发式）
export function parseCommentTree(text){
  const lines=String(text||'').split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const nodes=[];let lastTop=null;let id=0;
  const re=/^(?:回复\s*)?([^\s：:]{1,20})[：:]\s*(.+)$/;
  for(const line of lines){
    const likeMatch=line.match(/(?:赞|点赞|👍)\s*(\d+)/);
    const likes=likeMatch?Number(likeMatch[1]):0;
    const m=line.match(re);
    if(m){
      const isReply=/^回复/.test(line);
      const node={id:'c'+(++id),author:m[1],text:m[2].replace(/(?:赞|点赞|👍)\s*\d+/,'').trim(),likes,parentId:isReply&&lastTop?lastTop:null,kind:isReply?'reply':'comment'};
      nodes.push(node);if(!isReply)lastTop=node.id;
    }
  }
  return {nodes,total:nodes.length,note:'评论层级为启发式还原，需人工核对。'};
}

// 分歧调解器：先对齐条件，再判断是否真的对立
export function mediateDispute(a,b){
  const condOf=(t)=>{const m=String(t||'').match(/(?:在|当|如果|若|对于|针对)([^，。；,;]{2,30})(?:时|下|情况下|而言)?/);return m?m[1].trim():'未明确条件';};
  const ca=condOf(a),cb=condOf(b);
  const aligned=ca!=='未明确条件'&&cb!=='未明确条件'&&ca!==cb;
  let verdict,explanation;
  if(ca==='未明确条件'||cb==='未明确条件'){verdict='insufficient_context';explanation='至少一方缺少明确条件，先补齐条件再判断是否对立。';}
  else if(aligned){verdict='conditional_difference';explanation=`两者条件不同（「${ca}」vs「${cb}」），可能是条件差异而非真正矛盾。`;}
  else{verdict='value_preference_difference';explanation='条件相近但结论不同，更可能是价值取舍或事实分歧，需进一步取证。';}
  return {conditionA:ca,conditionB:cb,aligned,verdict,explanation};
}

// 魔鬼质询：从证据缺口反向生成最尖锐的反问
export function devilsAdvocate(items){
  const list=Array.isArray(items)?items:[];
  const questions=[];
  const unconfirmed=list.filter(x=>!x.userConfirmed);
  if(unconfirmed.length)questions.push(`有 ${unconfirmed.length} 条证据尚未人工确认，你凭什么相信它们的 OCR 文本没有错？`);
  const lowConf=list.filter(x=>typeof x.ocrConfidence==='number'&&x.ocrConfidence<75);
  if(lowConf.length)questions.push(`有 ${lowConf.length} 条证据 OCR 置信度低于 75，关键数字会不会被识别错了？`);
  const noCond=list.filter(x=>!x.condition||x.condition==='未明确条件');
  if(noCond.length)questions.push(`有 ${noCond.length} 条主张没有明确适用条件，换个场景结论还成立吗？`);
  const authors=new Set(list.map(x=>x.author).filter(Boolean));
  if(list.length>=2&&authors.size<=1)questions.push('这些证据是否都来自同一作者或同一来源簇？独立性够吗？');
  const stale=list.filter(x=>x.freshnessStatus==='stale');
  if(stale.length)questions.push(`有 ${stale.length} 条证据已过期，你的结论是否建立在过时信息上？`);
  if(!questions.length)questions.push('现有证据看起来较完整——但是否存在你根本没去搜的反面证据？');
  return {questions,note:'质询由证据缺口规则生成，用于对抗确认偏误，不代表事实判断。'};
}

// 下一问推荐：按信息增益启发式给出最能降低不确定度的子问题
export function nextQuestion(items,topic){
  const list=Array.isArray(items)?items:[];
  const suggestions=[];
  const t=String(topic||'该主题').slice(0,40);
  if(list.some(x=>!x.condition||x.condition==='未明确条件'))suggestions.push({text:`${t} 在什么条件下成立、什么条件下不成立？`,gain:'补齐适用条件',priority:1});
  if(list.some(x=>typeof x.ocrConfidence==='number'&&x.ocrConfidence<75))suggestions.push({text:`${t} 的关键数据有没有第二来源可以交叉验证？`,gain:'交叉验证低置信度数据',priority:2});
  const authors=new Set(list.map(x=>x.author).filter(Boolean));
  if(authors.size<=1)suggestions.push({text:`除了当前来源，还有哪些独立立场讨论过 ${t}？`,gain:'提升来源独立性',priority:3});
  suggestions.push({text:`${t} 最常见的反对意见是什么，依据是否充分？`,gain:'主动寻找反证',priority:4});
  suggestions.sort((a,b)=>a.priority-b.priority);
  return {suggestions:suggestions.slice(0,4),note:'推荐基于证据缺口的启发式排序，供参考。'};
}

// 本地脱敏：识别并打码常见 PII
const PII_RULES=[
  {kind:'phone',re:/1[3-9]\d{9}/g},
  {kind:'email',re:/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g},
  {kind:'idcard',re:/\d{17}[\dXx]/g},
  {kind:'bankcard',re:/\d{16,19}/g}
];
export function redactPII(text){
  let out=String(text||'');const hits=[];
  for(const {kind,re} of PII_RULES){
    out=out.replace(re,(m)=>{hits.push({kind,length:m.length});return '█'.repeat(Math.min(m.length,8));});
  }
  return {redacted:out,hits,note:'脱敏在本地完成，打码不可逆；原图始终不上传。'};
}

// 不确定度传播：OCR 置信度沿管线衰减为端到端确定度
export function propagateUncertainty(ocrConfidence,stages=['主张提取','引文校验','体检评分']){
  const base=Math.max(0,Math.min(100,Number(ocrConfidence)||0))/100;
  const factors=[0.92,0.9,0.88];
  let v=base;const trail=[{stage:'OCR',value:Math.round(base*100)}];
  stages.forEach((s,i)=>{v*=factors[i%factors.length];trail.push({stage:s,value:Math.round(v*100)});});
  return {endToEnd:Math.round(v*100),trail,note:'确定度逐级衰减，仅为启发式估计，不是真实性认证。'};
}

// 成本透镜：估算 token 与额度消耗
export function estimateCost(text,params={}){
  const chars=String(text||'').length;
  const inputTokens=Math.ceil(chars/1.5);
  const outputTokens=Math.ceil(inputTokens*0.6);
  const speed=Number(params.tokenSpeed)||40;
  const estSeconds=Math.ceil(outputTokens*(speed/1000));
  return {chars,inputTokens,outputTokens,totalTokens:inputTokens+outputTokens,estSeconds,note:'按中文约 1.5 字/token 估算，实际以平台计费为准。'};
}

// 可验证证据包：不含图片，跨实例可校验完整性
export function buildVerifiablePack(ev,custody=[]){
  const textHash=sha256(ev.text||'');
  return {
    format:'prism-evidence-pack',version:1,id:ev.id,title:ev.title,
    text:ev.text,textHash,author:ev.author||'',urlRef:ev.urlRef||'',
    sourceType:ev.sourceType||'user_screenshot_ocr',ocrEngine:ev.ocrEngine||'',
    ocrConfidence:ev.ocrConfidence??null,phash:ev.phash||'',capturedAt:ev.capturedAt||'',
    custody:custody.map(c=>({step:c.step,hash:c.hash,createdAt:c.createdAt})),
    exportedAt:new Date().toISOString(),note:'本包不含图片；校验文本哈希与保管链即可复核来源一致性。'
  };
}
export function verifyPack(pack){
  if(!pack||pack.format!=='prism-evidence-pack')return {ok:false,reason:'不是有效的证据包'};
  const ok=sha256(pack.text||'')===pack.textHash;
  return {ok,reason:ok?'文本哈希一致，来源完整性通过。':'文本哈希不一致，内容可能被篡改。'};
}

export function exportEvidenceMarkdown(ev,custody=[],versions=[]){
  const esc=(s)=>String(s??'').replace(/[&<>\\`*_\[\]#|]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]??'\\'+c));
  let md=`# ${esc(ev.title||'截图证据')}\n\n来源类型：用户截图 · 本地 OCR · ${ev.userConfirmed?'已人工确认':'待确认'}\n`;
  md+=`作者（用户自述）：${esc(ev.author||'未知')}\n原文引用（仅文本，不抓取）：${esc(ev.urlRef||'无')}\n`;
  md+=`OCR 引擎：${esc(ev.ocrEngine||'手动粘贴')} · 置信度：${ev.ocrConfidence??'—'}\n截图时间：${esc(ev.capturedAt||'未知')}\n\n## 正文\n\n${esc(ev.text||'')}\n`;
  if(custody.length){md+=`\n## 保管链\n\n`+custody.map(c=>`- ${esc(c.step)} · ${esc(c.hash).slice(0,12)} · ${esc(c.createdAt)}`).join('\n')+'\n';}
  if(versions.length){md+=`\n## 版本\n\n`+versions.map(v=>`- ${esc(v.label||v.created_at)} · 哈希 ${esc(v.text_hash).slice(0,12)}`).join('\n')+'\n';}
  md+=`\n> 诚实声明：OCR 可能有误，摘要不等于全文，引文存在不等于观点为真。\n`;
  return md;
}

/* ═══════════ 存储 ═══════════ */
export class ScreenshotStore{
  constructor(db){
    this.db=db;
    db.exec(`CREATE TABLE IF NOT EXISTS screenshot_evidence(
      id TEXT PRIMARY KEY, title TEXT NOT NULL, text TEXT NOT NULL, raw_text TEXT,
      status TEXT NOT NULL DEFAULT 'confirmed', source_type TEXT NOT NULL DEFAULT 'user_screenshot_ocr',
      author TEXT, url_ref TEXT, captured_at TEXT, ocr_engine TEXT, ocr_confidence REAL,
      user_confirmed INTEGER NOT NULL DEFAULT 1, phash TEXT, text_hash TEXT, condition TEXT,
      meta TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS screenshot_versions(
      id INTEGER PRIMARY KEY AUTOINCREMENT, evidence_id TEXT NOT NULL, text TEXT NOT NULL,
      text_hash TEXT NOT NULL, label TEXT, diff TEXT, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS screenshot_custody(
      id INTEGER PRIMARY KEY AUTOINCREMENT, evidence_id TEXT NOT NULL, step TEXT NOT NULL,
      detail TEXT, hash TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_ss_ev_created ON screenshot_evidence(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ss_ver_ev ON screenshot_versions(evidence_id);
    CREATE INDEX IF NOT EXISTS idx_ss_cus_ev ON screenshot_custody(evidence_id);`);
  }
  _row(r){
    if(!r)return null;
    let meta={};try{meta=JSON.parse(r.meta||'{}');}catch{}
    return {id:r.id,title:r.title,text:r.text,rawText:r.raw_text||r.text,status:r.status,
      sourceType:r.source_type,author:r.author||'',urlRef:r.url_ref||'',capturedAt:r.captured_at||'',
      ocrEngine:r.ocr_engine||'',ocrConfidence:r.ocr_confidence,userConfirmed:!!r.user_confirmed,
      phash:r.phash||'',textHash:r.text_hash||'',condition:r.condition||'',meta,
      createdAt:r.created_at,updatedAt:r.updated_at};
  }
  list(){return this.db.prepare('SELECT * FROM screenshot_evidence ORDER BY created_at DESC LIMIT 300').all().map(r=>this._row(r));}
  get(id){return this._row(this.db.prepare('SELECT * FROM screenshot_evidence WHERE id=?').get(id));}
  custody(id){return this.db.prepare('SELECT step,detail,hash,created_at AS createdAt FROM screenshot_custody WHERE evidence_id=? ORDER BY id ASC').all(id);}
  versions(id){return this.db.prepare('SELECT id,text,text_hash,label,diff,created_at FROM screenshot_versions WHERE evidence_id=? ORDER BY id ASC').all(id).map(v=>({...v,diff:(()=>{try{return JSON.parse(v.diff||'null');}catch{return null;}})()}));}
  _custody(id,step,detail,hash){this.db.prepare('INSERT INTO screenshot_custody(evidence_id,step,detail,hash,created_at) VALUES(?,?,?,?,?)').run(id,step,detail||'',hash,new Date().toISOString());}
  create(input){
    const text=String(input.text||'').trim();
    if(text.length<1)throw error('证据正文不能为空');
    if(text.length>20000)throw error('单条证据正文不超过 20000 字');
    if(/^(data:image|image\/|base64,)/i.test(text))throw error('服务端只接收文本，拒绝图片数据',415);
    const id='ss-'+randomUUID().slice(0,12);
    const now=new Date().toISOString();
    const title=String(input.title||'').trim().slice(0,120)||text.slice(0,24);
    const rawText=String(input.rawText||text);
    const textHash=sha256(text);
    const meta=input.meta&&typeof input.meta==='object'?input.meta:{};
    this.db.prepare(`INSERT INTO screenshot_evidence(id,title,text,raw_text,status,source_type,author,url_ref,captured_at,ocr_engine,ocr_confidence,user_confirmed,phash,text_hash,condition,meta,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id,title,text,rawText,'confirmed','user_screenshot_ocr',
      String(input.author||'').slice(0,60),String(input.urlRef||'').slice(0,300),
      String(input.capturedAt||'').slice(0,40),String(input.ocrEngine||'手动粘贴').slice(0,40),
      input.ocrConfidence==null?null:Number(input.ocrConfidence),
      input.userConfirmed===false?0:1,String(input.phash||'').slice(0,64),textHash,
      String(input.condition||'').slice(0,120),JSON.stringify(meta),now,now);
    this._custody(id,'capture','用户主动提供截图/文本',sha256(rawText));
    this._custody(id,'ocr',String(input.ocrEngine||'手动粘贴'),sha256(rawText));
    if(rawText!==text)this._custody(id,'human_edit','人工校对修正',textHash);
    this._custody(id,'confirm','用户确认入库',textHash);
    this.db.prepare('INSERT INTO screenshot_versions(evidence_id,text,text_hash,label,diff,created_at) VALUES(?,?,?,?,?,?)').run(id,text,textHash,'初始版本',null,now);
    return this.get(id);
  }
  update(id,patch){
    const cur=this.get(id);if(!cur)throw error('证据不存在',404);
    const text=patch.text!==undefined?String(patch.text).trim():cur.text;
    if(text.length<1)throw error('证据正文不能为空');
    if(text.length>20000)throw error('单条证据正文不超过 20000 字');
    const now=new Date().toISOString();const textHash=sha256(text);
    const title=patch.title!==undefined?String(patch.title).trim().slice(0,120)||cur.title:cur.title;
    const author=patch.author!==undefined?String(patch.author).slice(0,60):cur.author;
    const condition=patch.condition!==undefined?String(patch.condition).slice(0,120):cur.condition;
    const confirmed=patch.userConfirmed!==undefined?(patch.userConfirmed?1:0):(cur.userConfirmed?1:0);
    this.db.prepare('UPDATE screenshot_evidence SET title=?,text=?,author=?,condition=?,user_confirmed=?,text_hash=?,updated_at=? WHERE id=?')
      .run(title,text,author,condition,confirmed,textHash,now,id);
    if(text!==cur.text){
      const diff=diffTexts(cur.text,text);
      this._custody(id,'human_edit','人工修订',textHash);
      this.db.prepare('INSERT INTO screenshot_versions(evidence_id,text,text_hash,label,diff,created_at) VALUES(?,?,?,?,?,?)').run(id,text,textHash,'修订 '+now.slice(0,10),JSON.stringify(diff),now);
    }
    return this.get(id);
  }
  // 版本对照雷达：用户再提供同一回答的新截图文本，与现有证据 diff
  addVersion(id,text,label){
    const cur=this.get(id);if(!cur)throw error('证据不存在',404);
    const t=String(text||'').trim();if(t.length<1)throw error('新版本文本不能为空');
    const now=new Date().toISOString();const textHash=sha256(t);
    const diff=diffTexts(cur.text,t);
    this.db.prepare('INSERT INTO screenshot_versions(evidence_id,text,text_hash,label,diff,created_at) VALUES(?,?,?,?,?,?)').run(id,t,textHash,String(label||'对照版本').slice(0,60),JSON.stringify(diff),now);
    this._custody(id,'version_diff',`新增 ${diff.added.length} / 删除 ${diff.removed.length}`,textHash);
    return {diff,version:{textHash,label,created_at:now}};
  }
  delete(id){
    const ok=this.db.prepare('DELETE FROM screenshot_evidence WHERE id=?').run(id).changes>0;
    if(ok){this.db.prepare('DELETE FROM screenshot_versions WHERE evidence_id=?').run(id);this.db.prepare('DELETE FROM screenshot_custody WHERE evidence_id=?').run(id);}
    return ok;
  }
}

/* ═══════════ 任务制 SSE 治理引擎 ═══════════ */
// 语义：30s 是空闲时长而非总时长。本系统产出的 SSE 每 10s 发心跳；
// 首字节 / 流空闲 / 总时长三计时器分离；检查点续传 + 幂等。
export const SSE_DEFAULTS={heartbeatInterval:10000,firstByteDelay:0,idleThreshold:30000,totalCap:180000,tokenSpeed:40,stallMs:0,gatewayCut:false,maxRetries:2,adaptiveHeartbeat:false};

// 由证据文本生成结构化「本地规则分析」，明确标注为演示候选，非真实模型。
export function buildAnalysisTokens(ev){
  const text=String(ev?.text||'');
  const sentences=text.split(/(?<=[。！？!?；;])|\n/).map(s=>s.trim()).filter(s=>s.length>=6).slice(0,8);
  const lines=[];
  lines.push('【本地规则分析 · 演示候选，非真实模型输出】');
  lines.push(`材料：${ev?.title||'未命名'}（来源：用户截图 · 本地 OCR）`);
  lines.push('');
  lines.push('一、候选主张');
  if(sentences.length)sentences.forEach((s,i)=>lines.push(`${i+1}. ${s}`));
  else lines.push('（文本过短，未能提取有效主张）');
  lines.push('');
  lines.push('二、条件与边界');
  const fresh=detectFreshness(text,ev?.capturedAt);
  lines.push(fresh.sensitive?`检测到时间敏感标记：${fresh.markers.slice(0,5).join('、')}。`:'未检测到明显时间敏感标记。');
  lines.push('OCR 文本可能有误，关键数字与引用需人工复核；摘要不等于全文。');
  lines.push('');
  lines.push('三、独立性与局限');
  lines.push('截图来源无法验证域名权威性，按用户提供材料处理，不冒充官方来源。');
  lines.push('引文存在不等于观点为真；没有真实数据就显示没有。');
  const full=lines.join('\n');
  // 按 2-4 字切块作为 token，模拟流式输出
  const tokens=[];let buf='';
  for(const ch of full){buf+=ch;if(buf.length>=3){tokens.push(buf);buf='';}}
  if(buf)tokens.push(buf);
  return tokens;
}

export class StreamEngine{
  constructor(){this.tasks=new Map();this.idem=new Map();}
  createTask({evidenceId,params,idempotencyKey}){
    const key=String(idempotencyKey||'').trim();
    if(key&&this.idem.has(key)){const t=this.tasks.get(this.idem.get(key));if(t)return {task:t,resumed:true};}
    const id='at-'+randomUUID().slice(0,12);
    const p={...SSE_DEFAULTS,...(params||{})};
    const task={id,evidenceId:String(evidenceId||''),params:p,tokens:[],buffer:[],checkpoint:0,status:'pending',createdAt:Date.now(),complete:false,reason:null};
    this.tasks.set(id,task);if(key)this.idem.set(key,id);
    return {task,resumed:false};
  }
  get(id){return this.tasks.get(id)||null;}
  // 以 SSE 推送任务；from 为续传起点。所有定时器在结束时清理，避免泄漏。
  stream(task,req,res,from=0){
    const p=task.params;
    if(!task.tokens.length)task.tokens=buildAnalysisTokens({text:task._text||'',title:task._title||'',capturedAt:task._capturedAt||''});
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no','X-Content-Type-Options':'nosniff'});
    let i=Math.max(0,Math.min(from,task.tokens.length));
    let lastData=Date.now();let started=false;let closed=false;
    const timers=[];
    const write=(s)=>{if(closed)return;try{res.write(s);lastData=Date.now();}catch{cleanup();}};
    const sendToken=()=>{
      if(closed)return;
      if(i>=task.tokens.length){finish(true,'complete');return;}
      const text=task.tokens[i];
      write(`event: token\ndata: ${JSON.stringify({i,text})}\n\n`);
      task.buffer[i]=text;i++;
      if(i%20===0){task.checkpoint=i;write(`event: checkpoint\ndata: ${JSON.stringify({index:i})}\n\n`);}
      if(p.stallMs>0&&i===Math.floor(task.tokens.length/2)&&!task._stalled){task._stalled=true;
        if(!p.gatewayCut)timers.push(setTimeout(()=>{task._stalled=false;schedule();},p.stallMs));
        return;
      }
      schedule();
    };
    const schedule=()=>{if(!closed)timers.push(setTimeout(sendToken,p.tokenSpeed));};
    const finish=(complete,reason)=>{
      if(closed)return;task.complete=complete;task.reason=reason;task.status=complete?'succeeded':'partial';
      write(`event: done\ndata: ${JSON.stringify({complete,reason,checkpoint:task.checkpoint,total:task.tokens.length})}\n\n`);
      cleanup();try{res.end();}catch{}
    };
    const cleanup=()=>{if(closed)return;closed=true;timers.forEach(clearTimeout);timers.length=0;clearInterval(hb);clearInterval(watch);clearTimeout(firstTimer);};
    // 心跳与看门狗在首字节之后启动：首字节延迟期间必须零字节，才能真实触发首字节超时。
    const hbMs=p.adaptiveHeartbeat?Math.max(3000,Math.min(20000,Math.floor(p.idleThreshold/3))):p.heartbeatInterval;
    let hb=null,watch=null,firstTimer=null;
    req.on('close',()=>cleanup());
    const begin=()=>{started=true;lastData=Date.now();write('retry: 3000\n\n');
      hb=setInterval(()=>{if(!p.gatewayCut)write(': hb\n\n');},hbMs);
      watch=setInterval(()=>{
        if(p.gatewayCut&&Date.now()-lastData>=p.idleThreshold){
          write(`event: error\ndata: ${JSON.stringify({code:'IDLE_TIMEOUT',message:'网关空闲超时，连接已关闭'})}\n\n`);
          cleanup();try{res.end();}catch{}
        }
        if(Date.now()-task.createdAt>=p.totalCap&&i<task.tokens.length){finish(false,'total_cap');}
      },1000);
      if(i>0)write(`event: resume\ndata: ${JSON.stringify({from:i})}\n\n`);
      sendToken();};
    if(p.firstByteDelay>0){firstTimer=setTimeout(begin,p.firstByteDelay);}else begin();
    return {cleanup};
  }
}

// 分块组装：单请求仍受 12KB JSON 上限约束，长文按序分块上传，齐套后才入库。
export class ChunkAssembler{
  constructor(ttlMs=120000){this.uploads=new Map();this.ttl=ttlMs;}
  _gc(){const now=Date.now();for(const [k,v] of this.uploads)if(now-v.createdAt>this.ttl)this.uploads.delete(k);}
  push({uploadId,seq,total,text,meta}){
    this._gc();
    const id=String(uploadId||'').trim();
    if(!id||id.length>80)throw error('缺少合法的分块标识');
    const t=Number(total),s=Number(seq);
    if(!Number.isInteger(t)||t<1||t>40)throw error('分块总数需为 1-40');
    if(!Number.isInteger(s)||s<0||s>=t)throw error('分块序号不合法');
    const chunk=String(text||'');
    if(chunk.length>4000)throw error('单个分块不超过 4000 字');
    let up=this.uploads.get(id);
    if(!up){up={chunks:new Map(),total:t,meta:null,createdAt:Date.now()};this.uploads.set(id,up);}
    if(up.total!==t)throw error('同一上传的分块总数不一致',409);
    up.chunks.set(s,chunk);
    if(meta&&typeof meta==='object')up.meta=meta;
    if(up.chunks.size<up.total)return {done:false,received:up.chunks.size,total:up.total};
    let full='';for(let i=0;i<up.total;i++){if(!up.chunks.has(i))throw error('分块缺失，请重传');full+=up.chunks.get(i);}
    this.uploads.delete(id);
    return {done:true,text:full,meta:up.meta||{}};
  }
}

// 从请求体安全提取分析参数（白名单 + 范围钳制）
export function sanitizeParams(raw={}){
  const clamp=(v,min,max,def)=>{const n=Number(v);return Number.isFinite(n)?Math.max(min,Math.min(max,n)):def;};
  return {
    heartbeatInterval:clamp(raw.heartbeatInterval,3000,20000,10000),
    firstByteDelay:clamp(raw.firstByteDelay,0,40000,0),
    idleThreshold:clamp(raw.idleThreshold,5000,60000,30000),
    totalCap:clamp(raw.totalCap,10000,300000,180000),
    tokenSpeed:clamp(raw.tokenSpeed,5,500,40),
    stallMs:clamp(raw.stallMs,0,60000,0),
    gatewayCut:Boolean(raw.gatewayCut),
    maxRetries:clamp(raw.maxRetries,0,5,2),
    adaptiveHeartbeat:Boolean(raw.adaptiveHeartbeat)
  };
}