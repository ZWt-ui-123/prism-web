import http from 'node:http';
import zlib from 'node:zlib';
import {randomUUID} from 'node:crypto';
import {readFileSync,existsSync,statSync} from 'node:fs';
import {resolve,extname,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Store,error,guardRequest,exportMarkdown,RateLimiter,publicHosts} from './core.mjs';
import {BudgetGuard} from './budget.mjs';
import {createQuotaBackend} from './quota-store.mjs';
import {Ledger} from './ledger.mjs';
import {probeStorage,probeRuntime,probeDataSize,parseTrustedProxies,isTrustedProxy} from './runtime.mjs';
import {ZhihuRadar} from './radar.mjs';
import {NotificationService} from './notify.mjs';
import {PublicationService} from './publication.mjs';
import {JsonlQueue} from './queue.mjs';
import {resolveIdentity,requirePermission} from './identity.mjs';
import {liveExploration,quota,hotList,hotTopicDetail,capabilities,zhida,recommendQuestions,knowledgeBases,knowledgeItems,knowledgeSearch,knowledgeUpload,knowledgeContext,creatorStats,creatorContent,creatorComments,oauthConfig,oauthAuthorizeURL,oauthExchange,oauthUser,pdfUpload,pdfCreateTask,pdfTaskStatus,pptCreateTask,pptTaskStatus,userContents,userFollowees,userCollections,userFavlists,userFavlistContents} from './provider.mjs';
import {analysisModel} from './analysis.mjs';
import {classifyIntent,decomposeQuestion,CONDITION_DIMENSIONS,detectWeakClaims,computeConsensus,sensitivityAnalysis,VALUE_DIMENSIONS,evaluateValueTradeoff,buildLearningDag,generateLearningPath,generateQuiz,buildKnowledgeDoc,ReviewScheduler,ChangeLog,handleDispute,intentToRetrievalPlan} from './features.mjs';
import {WorkspaceStore,PROJECT_TEMPLATES,STAGES,STAGE_LABELS,artifactKinds,evaluateDecision,buildArtifact,artifactMarkdown,buildReplay,experienceSample,projectOverview} from './workspace.mjs';
import {buildInsights,searchLocal,buildWorks,buildGlossary,buildReviewQueue,compareStudies,buildExplainer,relatedResearch,crossLearningPath} from './insights.mjs';
import {ScreenshotStore,StreamEngine,ChunkAssembler,sanitizeParams,diffTexts,detectFreshness,parseCommentTree,mediateDispute,devilsAdvocate,nextQuestion,redactPII,propagateUncertainty,estimateCost,buildVerifiablePack,verifyPack,exportEvidenceMarkdown,buildAnalysisTokens} from './screenshot.mjs';

const reviewScheduler=new ReviewScheduler();
const changeLog=new ChangeLog();
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
// 静态资源缓存：避免每次请求都同步读盘；按 mtime 自动失效，开发改文件后仍能立即生效
const staticCache=new Map();
function readStatic(file){
 const mtime=statSync(file).mtimeMs;
 const hit=staticCache.get(file);
 if(hit&&hit.mtime===mtime)return hit.buffer;
 const buffer=readFileSync(file);
 if(staticCache.size>200)staticCache.clear();
 staticCache.set(file,{mtime,buffer});
 return buffer;
}
// 仅从服务端本地 .env 读取凭证；不写入前端包、不回显、不记录日志
function loadEnvFile(){
 const file=join(root,'.env');
 if(!existsSync(file))return;
 try{
  for(const line of readFileSync(file,'utf8').split(/\r?\n/)){
   const m=line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
   if(!m)continue;
   let v=m[2].trim();
   if((v.startsWith('"')&&v.endsWith('"'))||(v.startsWith("'")&&v.endsWith("'")))v=v.slice(1,-1);
   if(process.env[m[1]]===undefined)process.env[m[1]]=v;
  }
 }catch{console.warn('本地环境配置文件不可读，沿用系统环境变量。');}
}
loadEnvFile();
// 端口优先级：平台注入的 PORT（大多数 PaaS 的约定）> PRISM_PORT > 4318。
// 只读 PRISM_PORT 会导致在托管环境上起在错误端口、健康检查直接失败。
const injectedPort=Number(process.env.PORT);
const port=Number.isFinite(injectedPort)&&injectedPort>0&&injectedPort<=65535
 ?injectedPort
 :Number(process.env.PRISM_PORT||4318);
const dataDir=process.env.PRISM_DATA_DIR||join(root,'data');
// 先实测存储能力，再决定是否/如何打开数据库。只读环境下不把启动失败伪装成健康。
const storage=probeStorage(dataDir);
if(storage.level!=='durable'){
 console.warn(`[运行时] 存储等级=${storage.level}：${storage.note}`);
}
if(storage.level==='readonly'){
 console.error('[运行时] 数据目录不可写，所有写操作将被拒绝；请在启动前挂载可写目录或设置 PRISM_DATA_DIR。');
}
// 只读降级：使用内存库保证读接口仍可用，但所有写路由统一拒绝，绝不假装数据已落盘。
const store=new Store(storage.level==='readonly'?':memory:':(process.env.PRISM_DB||join(dataDir,'prism.sqlite')));
const workspace=new WorkspaceStore(store.db);
const screenshots=new ScreenshotStore(store.db);
const streamEngine=new StreamEngine();
const chunkAssembler=new ChunkAssembler();
const pending=new Map();let liveActive=0;
// OAuth 会话仅保存在服务端内存；浏览器只拿到当前用户信息，拿不到令牌
let oauthSession=null;
// OAuth state：防 CSRF，授权发起时下发、回调时一次性核销（平台不回传时降级为宽松校验）
const oauthStates=new Map();
const OAUTH_STATE_TTL=10*60*1000;
function issueOAuthState(){
 const now=Date.now();
 for(const [k,t] of oauthStates)if(now-t>OAUTH_STATE_TTL)oauthStates.delete(k);
 const s=randomUUID();oauthStates.set(s,now);return s;
}
function consumeOAuthState(s){
 if(!s)return false;
 const t=oauthStates.get(s);
 if(t===undefined)return false;
 oauthStates.delete(s);
 return Date.now()-t<=OAUTH_STATE_TTL;
}

// ── 公网部署形态 ──
// PRISM_PUBLIC_MODE=true 时监听 0.0.0.0 并放行 PRISM_PUBLIC_HOST；
// 未开启时维持原有「仅 127.0.0.1」语义，本地使用零感知。
const publicMode=String(process.env.PRISM_PUBLIC_MODE||'').toLowerCase()==='true';
const bindHost=publicMode?(process.env.PRISM_BIND||'0.0.0.0'):'127.0.0.1';
// ── 共享额度后端 ──
// 配置 PRISM_REDIS_URL 后，多个服务实例共用同一份限流/预算计数；未配置时维持单实例内存模式。
// 启动时主动探测一次，连接失败不静默降级，而是由健康接口与后续计费请求如实反映。
const quotaBackend=createQuotaBackend({env:process.env});
const quotaProbe=await quotaBackend.verify();
if(quotaProbe.mode==='redis'&&!quotaProbe.ok){
 console.warn(`[配额] Redis 启动探测失败：${quotaProbe.error}。当前策略=${quotaBackend.failMode}。`);
}

// 计费接口限流：保护共享的知乎额度。阈值可按部署规模用环境变量调整。
const limiter=new RateLimiter({ perIp:Number(process.env.PRISM_RATE_PER_IP||20),
 perIpWindowMs:Number(process.env.PRISM_RATE_IP_WINDOW_MS||60_000),
 global:Number(process.env.PRISM_RATE_GLOBAL||200),
 globalWindowMs:Number(process.env.PRISM_RATE_GLOBAL_WINDOW_MS||3_600_000),
 backend:quotaBackend
});

// ── 分模块额度预算 ──
// 各接口实测额度差异极大（搜索 5000、直答 100、小工具 10），全站统一配额
// 会让一个模块把别的模块饿死。预算按能力分类独立计数，耗尽互不牵连。
const budget=new BudgetGuard({backend:quotaBackend});

// ── 证据链台账：仅追加、带前序哈希，可离线独立验证 ──
const ledger=new Ledger(dataDir);
const radar=new ZhihuRadar({env:process.env});
const notifications=new NotificationService({db:store.db,ledger});
const publications=new PublicationService({db:store.db,ledger});
const queue=new JsonlQueue(join(dataDir,'queue.jsonl'));
if(String(process.env.PRISM_RADAR_ENABLED||'').toLowerCase()==='true'){
 radar.startSchedule({
  intervalMs:Math.max(60_000,Number(process.env.PRISM_RADAR_INTERVAL_MS||900_000)),
  query:String(process.env.PRISM_RADAR_QUERY||''),
  limit:Math.min(20,Math.max(1,Number(process.env.PRISM_RADAR_LIMIT||10))),
 });
}

/** 路径前缀 → 预算用能力名，用于把请求映射到正确的预算桶 */
const CAP_OF_PATH=[
 [/^\/api\/zhida/, 'zhida_openai'],
 [/^\/api\/explorations$/, 'zhihu_search'],
 [/^\/api\/hot-topics/, 'question_discovery'],
 [/^\/api\/radar\/hot$/, 'question_discovery'],
 [/^\/api\/radar\/discover$/, 'question_discovery'],
 [/^\/api\/radar\/search$/, 'zhihu_search'],
 [/^\/api\/recommend/, 'question_discovery'],
 [/^\/api\/knowledge\//, 'knowledge'],
 [/^\/api\/tools\//, 'tools'],
 [/^\/api\/creator\//, 'creator'],
 [/^\/api\/user\//, 'user_data'],
 [/^\/api\/capabilities/, 'user_data'],
 [/^\/api\/quota/, 'user_data'],
];
function capabilityOfPath(path){
 for(const [re,cap] of CAP_OF_PATH) if(re.test(path)) return cap;
 return null;
}
// 会真实消耗知乎额度的路径前缀；本地读库接口不计数
const METERED=[ '/api/explorations','/api/hot-topics','/api/radar/','/api/zhida','/api/recommend',
 '/api/knowledge/search','/api/knowledge/upload','/api/knowledge/bases',
 '/api/tools/','/api/creator/','/api/user/','/api/capabilities','/api/quota'
];
function isMetered(path,method){
 if(path==='/api/explorations'&&method!=='POST')return false;
 return METERED.some(p=>path===p||path.startsWith(p));
}
// 幂等重放没有产生新的上游调用，必须把入口处预扣的限流/预算归还。
// 用入口保存的 member 精确归还：并发请求即使时间戳相同也不会互相误删。
async function refundMetered(req){
 const q=req._quota;
 if(!q||q.refunded)return;
 q.refunded=true;
 await limiter.refundAsync(q.ip,q.at,q.rateMember);
 if(q.cap)await budget.refundAsync(q.cap,q.ip,q.at,q.budgetMember);
}
let trustedProxies=[];
try{trustedProxies=parseTrustedProxies(process.env.PRISM_TRUST_PROXY||'');}
catch{console.warn('[运行时] PRISM_TRUST_PROXY 配置无效，已忽略所有 X-Forwarded-For。');}
function clientIP(req){
 const remote=req.socket?.remoteAddress||'unknown';
 // 只在直接连接来自已登记可信代理时才读取 XFF；从右往左跳过代理自身。
 if(isTrustedProxy(remote,trustedProxies)){
  const chain=String(req.headers['x-forwarded-for']||'').split(',').map(s=>s.trim()).filter(Boolean);
  for(let i=chain.length-1;i>=0;i--)if(!isTrustedProxy(chain[i],trustedProxies))return chain[i];
 }
 return remote;
}
// 传输压缩：文本/JSON 且 ≥1KB 时按 Accept-Encoding 用 gzip，二进制图片不压。
// Vary 告知缓存按编码分别存储，避免把压缩结果发给不支持的客户端。
function writeBody(req,res,status,headers,body){
 const buf=Buffer.isBuffer(body)?body:Buffer.from(String(body));
 const type=String(headers['Content-Type']||'');
 const compressible=/json|javascript|text\/|markdown|svg/.test(type)&&buf.length>=1024;
 const accept=String(req?.headers['accept-encoding']||'');
 if(compressible&&/\bgzip\b/.test(accept)){
   headers={...headers,'Content-Encoding':'gzip','Vary':'Accept-Encoding'};
   res.writeHead(status,headers);
   // 异步压缩：大导出响应不阻塞事件循环和其他请求。
   zlib.gzip(buf,{level:6},(err,out)=>{if(!res.destroyed)res.end(err?buf:out);});
 }else{
   res.writeHead(status,headers);
   res.end(buf);
 }
}
function send(res,status,data){writeBody(res.req,res,status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},JSON.stringify(data));}
async function body(req){let bytes=0;const chunks=[];for await(const c of req){bytes+=c.length;if(bytes>65536)throw error('请求过大',413);chunks.push(c);}try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw error('JSON不合法');}}
// 文件上传（multipart）：上限与平台一致 100MB，交给标准 FormData 解析
async function multipart(req){
 const limit=100*1024*1024;
 const chunks=[];let bytes=0;
 for await(const c of req){bytes+=c.length;if(bytes>limit+2*1024*1024)throw error('文件超过 100MB 限制',413);chunks.push(c);}
 const buf=Buffer.concat(chunks);
 if(!buf.length)throw error('请求体为空',400);
 const type=String(req.headers['content-type']||'');
 if(!type.startsWith('multipart/form-data'))throw error('需要 multipart/form-data 上传',415);
 let form;
 try{
  form=await new Request('http://127.0.0.1/upload',{method:'POST',headers:{'content-type':type},body:buf}).formData();
 }catch{throw error('上传内容解析失败',400);}
 return form;
}
let activeRequests=0;
const server=http.createServer(async(req,res)=>{
 activeRequests++;
 let counted=false;
 const done=()=>{if(counted)return;counted=true;activeRequests=Math.max(0,activeRequests-1);};
 res.once('finish',done);
 res.once('close',done);
 try{
 guardRequest(req,[port,5178]);
 if(storage.level==='readonly'&&!['GET','HEAD','OPTIONS'].includes(req.method)){
  throw error('当前存储为只读：写操作已禁用，避免把研究数据误报为已保存。请挂载可写目录后重启。',503);
 }
 const url=new URL(req.url,'http://127.0.0.1');const path=url.pathname;
 // 额度护栏：仅对真实消耗知乎额度的接口计数。超限返回 429 并如实说明原因，
 // 不返回任何占位或演示数据——没有真实数据就显示没有。
 if(isMetered(path,req.method)){
  const ip=clientIP(req),at=Date.now();
  const verdict=await limiter.checkAsync(ip,at);
  req._quota={ip,at,rateMember:verdict.member,cap:null,budgetMember:null,refunded:false};
  if(!verdict.allowed){
   res.setHeader('Retry-After',String(verdict.retryAfter));
   throw error(verdict.scope==='global'
    ?`本站共享同一份知乎开放平台额度，当前整体调用已达上限，请约 ${verdict.retryAfter} 秒后重试。本次没有返回任何替代或演示数据。`
    :`请求过于频繁，请约 ${verdict.retryAfter} 秒后重试。本次没有返回任何替代或演示数据。`,429);
  }
  // 分模块预算：把请求映射到具体能力，各模块独立计数。
  // 这样「直答用光」不会连带「小工具不可用」，反之亦然。
  const cap=capabilityOfPath(path);
  if(cap){
   const quota=await budget.consumeAsync(cap,ip,at);
   req._quota.cap=cap;req._quota.budgetMember=quota.member;
   if(!quota.allowed){
    // 预算被拒说明本次没有发起上游调用；入口预扣的限流应当归还，避免重复惩罚。
    await refundMetered(req);
    res.setHeader('Retry-After',String(quota.retryAfter));
    const label={zhida:'直答与语义分析',tools:'PDF/PPT 工具',knowledge:'知识库',user:'账号数据',search:'检索'}[quota.bucket]||quota.bucket;
    throw error(quota.scope==='global'
     ?`「${label}」这类能力今天的站内总预算已用尽（上限 ${quota.limit} 次），其他能力不受影响，可继续使用。约 ${Math.ceil(quota.retryAfter/3600)} 小时后恢复。本次没有返回任何替代或演示数据。`
     :`你在这类能力（${label}）上的调用已达上限（每 IP ${quota.limit} 次），请约 ${Math.ceil(quota.retryAfter/60)} 分钟后重试，其他功能不受影响。`,429);
   }
  }
 }
 // 本地服务与凭证配置状态；不调用外网，不消耗额度
 if(path==='/api/health'){
  const quota=quotaBackend.status();
  const quotaUnhealthy=quota.mode==='redis'&&Boolean(quota.lastError)&&quota.failMode==='fail_closed';
  let budgetSnapshot;
  try{budgetSnapshot=await budget.snapshotAsync();}
  catch{budgetSnapshot={unavailable:true,note:'共享额度存储不可用，无法读取预算快照。'};}
  return send(res,200,{
  ok:storage.level!=='readonly'&&!quotaUnhealthy,
  status:storage.level==='readonly'||quotaUnhealthy?'unhealthy':(storage.level==='durable'&&!quota.lastError?'ok':'degraded'),
  localService:{running:true,host:publicMode?'public':'127.0.0.1',port},
  deployment:{mode:publicMode?'public':'local',hosts:[...publicHosts()],
   rateLimit:{perIp:limiter.perIp,perIpWindowSec:Math.round(limiter.perIpWindowMs/1000),
    global:limiter.globalLimit,globalWindowSec:Math.round(limiter.globalWindowMs/1000)}},
  credential:{configured:Boolean(process.env.ZHIHU_ACCESS_SECRET)},
  analysis:{model:analysisModel()||null,ready:Boolean(analysisModel())},
  // 运行时能力：如实上报，不做假设。存储等级决定界面是否警示「重启会丢数据」。
  runtime:publicMode
    ? {storage:{level:storage.level,writable:storage.writable,persistent:storage.persistent,note:storage.note},
       behindProxy:probeRuntime(clientIP(req)).behindProxy}
    : {...probeRuntime(clientIP(req)),storage},
  radar:radar.health(),
  queue:queue.stats(),
  notifications:notifications.stats(),
  // 共享额度后端状态：如实说明是单实例内存还是 Redis，以及是否降级
  quota,
  // 分模块预算快照：让用户知道「哪类能力还剩多少」，而不是笼统一个数字
  budget:budgetSnapshot,
  ledger:{...ledger.stats(),tip:ledger.tip().slice(0,16)+'…'},
  dataSize:probeDataSize(dataDir),
  dataSource:'zhihu_open_platform',
  checkedAt:new Date().toISOString()
  });
 }
 // 雷达：CLI 不可用时自动走 HTTP，健康接口如实展示当前通道
 if(path==='/api/radar/health'&&req.method==='GET')return send(res,200,radar.health());
 if(path==='/api/radar/hot'&&req.method==='GET')return send(res,200,await radar.hot({limit:Number(url.searchParams.get('limit')||10)}));
 if(path==='/api/radar/search'&&req.method==='POST'){
  const b=await body(req);
  if(typeof b.query!=='string'||b.query.trim().length<2)throw error('检索关键词至少两个字');
  return send(res,200,await radar.search({query:b.query.trim(),count:Math.min(20,Math.max(1,Number(b.count)||10))}));
 }
 if(path==='/api/radar/discover'&&req.method==='POST'){
  const b=await body(req);
  if(typeof b.query!=='string'||b.query.trim().length<2)throw error('发现主题至少两个字');
  return send(res,200,await radar.discover({query:b.query.trim(),count:Math.min(20,Math.max(1,Number(b.count)||10))}));
 }
 if(path==='/api/queue'&&req.method==='GET')return send(res,200,{...queue.stats(),jobs:queue.list({limit:100})});
 if(path==='/api/notifications'&&req.method==='GET')return send(res,200,notifications.list({limit:100}));
 if(path==='/api/notifications/dead'&&req.method==='GET')return send(res,200,notifications.listDead({limit:100}));
 if(/^\/api\/notifications\/[^/]+\/resend$/.test(path)&&req.method==='POST'){
  requirePermission(resolveIdentity(req),'write');
  const id=decodeURIComponent(path.split('/')[3]);
  return send(res,200,await notifications.resend(id));
 }
 if(path==='/api/publications'&&req.method==='GET')return send(res,200,publications.list({limit:100}));
 // 账号能力：主动查询一次额度，返回各接口真实可用状态
 if(path==='/api/capabilities')return send(res,200,await capabilities(process.env.ZHIHU_ACCESS_SECRET));
 if(path==='/api/quota'&&req.method==='POST'){return send(res,200,await quota(process.env.ZHIHU_ACCESS_SECRET));}
 // F01 意图澄清
 if(path==='/api/intent'&&req.method==='POST'){const b=await body(req);if(typeof b.query!=='string'||b.query.trim().length<2)throw error('请提供问题');return send(res,200,classifyIntent(b.query));}
 // F02 问题分解
 if(path==='/api/decompose'&&req.method==='POST'){const b=await body(req);if(typeof b.query!=='string'||b.query.trim().length<2)throw error('请提供问题');return send(res,200,decomposeQuestion(b.query));}
 // F03 条件维度
 if(path==='/api/conditions')return send(res,200,CONDITION_DIMENSIONS);
 // F04 检索计划预览
 if(path==='/api/retrieval-plan'&&req.method==='POST'){const b=await body(req);if(typeof b.query!=='string'||b.query.trim().length<2)throw error('请提供问题');return send(res,200,{plan:intentToRetrievalPlan(b.query,b.intent||'exploration',b.depth||'standard')});}
 // F24 价值维度
 if(path==='/api/value-dimensions')return send(res,200,VALUE_DIMENSIONS);
 // F28 热点拆解：平台真实热榜，无预设话题、无编造热度
 if(path==='/api/hot-topics')return send(res,200,await hotList(process.env.ZHIHU_ACCESS_SECRET,10));
 if(path.startsWith('/api/hot-topics/')&&req.method==='GET'){
  const rank=Number(path.split('/').pop());
  return send(res,200,await hotTopicDetail(process.env.ZHIHU_ACCESS_SECRET,rank));
 }
 // ── 知乎直答（快速综合回答，不替代原始材料研究）──
 if(path==='/api/zhida'&&req.method==='POST'){
  const b=await body(req);
  // RAG 增强：可选先检索知识库，把命中片段注入对话作为参考材料
  let knowledgeNote=null;
  let messages=b.messages;
  if(b.useKnowledge&&Array.isArray(messages)&&messages.length){
    const lastUser=[...messages].reverse().find(m=>m.role==='user');
    const seed=lastUser?String(lastUser.content||'').slice(0,120):'';
    if(seed){
      const ctx=await knowledgeContext(process.env.ZHIHU_ACCESS_SECRET,{query:seed,baseIds:Array.isArray(b.knowledgeBaseIds)?b.knowledgeBaseIds:undefined});
      knowledgeNote=ctx.note;
      if(ctx.context){
        const snippet='以下是知识库中检索到的参考材料，回答时优先依据它们，材料之外的判断请明确标注：\n'+ctx.context;
        messages=[...messages.slice(0,-1),{role:'user',content:snippet+'\n\n用户问题：'+String(lastUser.content).slice(0,800)}];
      }
    }
  }
  const out=await zhida(process.env.ZHIHU_ACCESS_SECRET,{model:b.model,messages});
  return send(res,200,{...out,knowledgeNote});
 }
 // ── 问题推荐：不传 query 走本人画像，传 query 走主题 ──
 if(path==='/api/recommend'&&req.method==='GET'){
  return send(res,200,await recommendQuestions(process.env.ZHIHU_ACCESS_SECRET,{
   query:url.searchParams.get('query')||undefined,
   count:url.searchParams.get('count')||8
  }));
 }
 // ── 知识库：列表 / 内容 / RAG 检索 ──
 if(/^\/api\/knowledge\/bases\/\d+\/items$/.test(path)&&req.method==='GET'){
  const baseId=path.split('/')[4];
  const cursor=url.searchParams.get('cursor')||undefined;
  return send(res,200,await knowledgeItems(process.env.ZHIHU_ACCESS_SECRET,baseId,cursor));
 }
 if(path==='/api/knowledge/bases'&&req.method==='GET'){
  return send(res,200,await knowledgeBases(process.env.ZHIHU_ACCESS_SECRET));
 }
 if(path==='/api/knowledge/search'&&req.method==='POST'){
  const b=await body(req);
  return send(res,200,await knowledgeSearch(process.env.ZHIHU_ACCESS_SECRET,{
   query:b.query,baseIds:b.baseIds,scopes:b.scopes,limit:b.limit
  }));
 }
 // ── 创作能力：仅当前凭证所属账号 ──
 if(path==='/api/creator/stats'&&req.method==='GET'){
  return send(res,200,await creatorStats(process.env.ZHIHU_ACCESS_SECRET,url.searchParams.get('type')||'all'));
 }
 if(path==='/api/creator/content'&&req.method==='GET'){
  return send(res,200,await creatorContent(process.env.ZHIHU_ACCESS_SECRET,url.searchParams.get('url')));
 }
 if(path==='/api/creator/comments'&&req.method==='GET'){
  return send(res,200,await creatorComments(process.env.ZHIHU_ACCESS_SECRET,url.searchParams.get('url'),url.searchParams.get('offset'),url.searchParams.get('limit'),url.searchParams.get('order')||'score'));
 }
 // ── 知识库文件上传 ──
 if(path==='/api/knowledge/upload'&&req.method==='POST'){
  const form=await multipart(req);
  const file=form.get('File');
  if(!file||typeof file==='string')throw error('缺少文件字段 File',400);
  const buffer=Buffer.from(await file.arrayBuffer());
  const baseId=form.get('KnowledgeBaseID');
  return send(res,200,await knowledgeUpload(process.env.ZHIHU_ACCESS_SECRET,{buffer,filename:file.name,baseId:baseId?String(baseId):undefined}));
 }
 // ── 内容工具：PDF 解析 ──
 if(path==='/api/tools/pdf'&&req.method==='POST'){
  const form=await multipart(req);
  const file=form.get('file');
  if(!file||typeof file==='string')throw error('缺少文件字段 file',400);
  const buffer=Buffer.from(await file.arrayBuffer());
  return send(res,200,await pdfUpload(process.env.ZHIHU_ACCESS_SECRET,{buffer,filename:file.name}));
 }
 if(path==='/api/tools/pdf/tasks'&&req.method==='POST'){
  const b=await body(req);
  const out=await pdfCreateTask(process.env.ZHIHU_ACCESS_SECRET,b.fileId);
  if(out?.taskId)store.db.prepare('INSERT OR REPLACE INTO tool_tasks(id,kind,created_at,last_status,payload) VALUES(?,?,?,?,?)').run(String(out.taskId),'pdf',new Date().toISOString(),String(out.status||'pending'),JSON.stringify({fileId:b.fileId}));
  return send(res,200,out);
 }
 if(path.startsWith('/api/tools/pdf/tasks/')&&req.method==='GET'){
  const id=decodeURIComponent(path.slice('/api/tools/pdf/tasks/'.length));
  const out=await pdfTaskStatus(process.env.ZHIHU_ACCESS_SECRET,id);
  try{store.db.prepare('UPDATE tool_tasks SET last_status=? WHERE id=?').run(String(out.status||''),id);}catch{}
  return send(res,200,out);
 }
 // ── 内容工具：PPT 生成 ──
 if(path==='/api/tools/ppt/tasks'&&req.method==='POST'){
  const b=await body(req);
  const out=await pptCreateTask(process.env.ZHIHU_ACCESS_SECRET,{resourceUrl:b.resourceUrl,numPages:b.numPages});
  if(out?.taskId)store.db.prepare('INSERT OR REPLACE INTO tool_tasks(id,kind,created_at,last_status,payload) VALUES(?,?,?,?,?)').run(String(out.taskId),'ppt',new Date().toISOString(),String(out.status||'pending'),JSON.stringify({resourceUrl:b.resourceUrl,numPages:b.numPages}));
  return send(res,200,out);
 }
 if(path.startsWith('/api/tools/ppt/tasks/')&&req.method==='GET'){
  const id=decodeURIComponent(path.slice('/api/tools/ppt/tasks/'.length));
  const out=await pptTaskStatus(process.env.ZHIHU_ACCESS_SECRET,id);
  try{store.db.prepare('UPDATE tool_tasks SET last_status=? WHERE id=?').run(String(out.status||''),id);}catch{}
  return send(res,200,out);
 }
 // 任务历史：服务重启后仍可查询已创建任务的最新状态
 if(path==='/api/tools/tasks'&&req.method==='GET'){
  const rows=store.db.prepare('SELECT id,kind,created_at,last_status,payload FROM tool_tasks ORDER BY created_at DESC LIMIT 12').all()
    .map(r=>({...r,payload:(()=>{try{return JSON.parse(r.payload||'{}');}catch{return {};}})()}));
  return send(res,200,rows);
 }
 // ── 本人用户数据（不传 OAuth 即本人） ──
 if(path==='/api/user/contents'&&req.method==='GET'){
  return send(res,200,await userContents(process.env.ZHIHU_ACCESS_SECRET,{
   type:url.searchParams.get('type')||'all',
   offset:url.searchParams.get('offset'),limit:url.searchParams.get('limit')
  }));
 }
 if(path==='/api/user/followees'&&req.method==='GET'){
  return send(res,200,await userFollowees(process.env.ZHIHU_ACCESS_SECRET,{
   offset:url.searchParams.get('offset'),limit:url.searchParams.get('limit')
  }));
 }
 if(path==='/api/user/collections'&&req.method==='GET'){
  return send(res,200,await userCollections(process.env.ZHIHU_ACCESS_SECRET,{limit:url.searchParams.get('limit')}));
 }
 if(path==='/api/user/favlists'&&req.method==='GET'){
  return send(res,200,await userFavlists(process.env.ZHIHU_ACCESS_SECRET,{limit:url.searchParams.get('limit')}));
 }
 if(path==='/api/user/favlist_contents'&&req.method==='GET'){
  return send(res,200,await userFavlistContents(process.env.ZHIHU_ACCESS_SECRET,{
   favlistToken:url.searchParams.get('token'),
   offset:url.searchParams.get('offset'),limit:url.searchParams.get('limit')
  }));
 }
 // ── 创作数据快照：每次读取后可存档，多次后形成趋势 ──
 if(path==='/api/creator/snapshots'&&req.method==='POST'){
  const b=await body(req);
  if(!b||typeof b.payload!=='object'||Array.isArray(b.payload))throw error('快照数据不合法',400);
  store.db.prepare('INSERT INTO creator_snapshots(created_at,payload) VALUES(?,?)').run(new Date().toISOString(),JSON.stringify(b.payload));
  return send(res,200,{ok:true});
 }
 if(path==='/api/creator/snapshots'&&req.method==='GET'){
  const rows=store.db.prepare('SELECT id,created_at,payload FROM creator_snapshots ORDER BY created_at DESC LIMIT 30').all();
  return send(res,200,rows.map(r=>({id:r.id,createdAt:r.created_at,payload:JSON.parse(r.payload)})));
 }
 // ── 观点对照笔记：冲突分析的结论落盘 ──
 if(path==='/api/compare-notes'&&req.method==='POST'){
  const b=await body(req);
  const leftId=typeof b.leftId==='string'?b.leftId.slice(0,80):'';
  const rightId=typeof b.rightId==='string'?b.rightId.slice(0,80):'';
  const question=typeof b.question==='string'?b.question.trim().slice(0,400):'';
  const answer=typeof b.answer==='string'?b.answer.trim().slice(0,6000):'';
  if(!leftId||!rightId||!question||!answer)throw error('笔记需要关联两个研究与问答内容',400);
  const info=store.db.prepare('INSERT INTO compare_notes(left_id,right_id,question,answer,created_at) VALUES(?,?,?,?,?)')
    .run(leftId,rightId,question,answer,new Date().toISOString());
  return send(res,200,{ok:true,id:info.lastInsertRowid});
 }
 if(path==='/api/compare-notes'&&req.method==='GET'){
  const left=url.searchParams.get('leftId');
  if(!left)return send(res,200,[]);
  const rows=store.db.prepare('SELECT id,left_id,right_id,question,answer,created_at FROM compare_notes WHERE left_id=? OR right_id=? ORDER BY created_at DESC LIMIT 20').all(left,left);
  return send(res,200,rows);
 }
 // ── OAuth 登录（知乎开放平台应用）──
 if(path==='/api/oauth/status'&&req.method==='GET'){
  const cfg=oauthConfig();
  const active=Boolean(oauthSession&&oauthSession.expiresAt>Date.now());
  return send(res,200,{
   configured:cfg.configured,
   appId:cfg.appId,
   redirect:cfg.redirect,
   loggedIn:active,
   user:active?oauthSession.user:null,
   expiresAt:active?new Date(oauthSession.expiresAt).toISOString():null,
   note:'授权回调不返回 state，当前无法完成标准 CSRF 校验；仅适用于本机单用户使用场景。'
  });
 }
 if(path==='/api/oauth/authorize'&&req.method==='GET'){
  // 下发一次性 state，防止第三方伪造回调（CSRF）
  const target=oauthAuthorizeURL(issueOAuthState());
  res.writeHead(302,{Location:target,'Cache-Control':'no-store'});
  return res.end();
 }
 if(path==='/api/oauth/callback'&&req.method==='GET'){
  const code=url.searchParams.get('authorization_code')||url.searchParams.get('code');
  const state=url.searchParams.get('state');
  const page=(ok,msg)=>`<!doctype html><meta charset="utf-8"><title>${ok?'授权成功':'授权失败'}</title><div style="font-family:system-ui,sans-serif;padding:40px;max-width:520px;line-height:1.7"><h2>${ok?'知乎授权成功':'知乎授权未完成'}</h2><p>${msg}</p><p><a href="/">返回知衡</a></p></div><script>setTimeout(()=>location.replace('/?oauth=${ok?'ok':'fail'}'),1200)</script>`;
  // 平台回传了 state 就必须匹配；未回传时记录为降级路径，不阻断登录
  if(state&&!consumeOAuthState(state)){
   res.writeHead(403,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
   return res.end(page(false,'回调的 state 校验未通过，已拒绝本次授权。请重新从本站发起登录。'));
  }
  if(!code){
   res.writeHead(400,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
   return res.end(page(false,'回调缺少授权码。若你在授权页取消，属于正常情况，可重新发起登录。'));
  }
  try{
   const token=await oauthExchange(code);
   const user=await oauthUser(token.accessToken);
   oauthSession={accessToken:token.accessToken,expiresAt:Date.now()+Math.max(token.expiresIn,60)*1000,user};
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
   return res.end(page(true,`已登录为 ${user.fullname||user.hashId||'知乎用户'}，正在返回。`));
  }catch(e){
   res.writeHead(400,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
   return res.end(page(false,String(e.message||e)));
  }
 }
 if(path==='/api/oauth/me'&&req.method==='GET'){
  if(!oauthSession||oauthSession.expiresAt<=Date.now())throw error('尚未登录知乎或授权已过期',401);
  try{
   const user=await oauthUser(oauthSession.accessToken);
   return send(res,200,{user,expiresAt:new Date(oauthSession.expiresAt).toISOString()});
  }catch(e){
   oauthSession=null;
   throw error('授权已失效，请重新登录：'+e.message,401);
  }
 }
 if(path==='/api/oauth/logout'&&req.method==='POST'){
  oauthSession=null;
  return send(res,200,{loggedIn:false});
 }
 // F29 用户兴趣
 // 关注主题持久化到 SQLite（原内存版重启即失）
 if(path==='/api/interests'&&req.method==='GET')return send(res,200,store.db.prepare('SELECT id,topic,goal,active,added_at AS addedAt FROM interests ORDER BY added_at DESC').all().map(r=>({...r,active:!!r.active})));
 if(path==='/api/interests'&&req.method==='POST'){
  const b=await body(req);
  const topic=String(b?.topic||'').trim();
  if(topic.length<2||topic.length>40)throw error('关注主题需 2-40 字');
  const id='in-'+randomUUID().slice(0,8);
  store.db.prepare('INSERT INTO interests(id,topic,goal,active,added_at) VALUES(?,?,?,?,?)').run(id,topic,String(b?.goal||'').trim()||'理解概念',1,new Date().toISOString());
  store._relatedCache=null;
  return send(res,200,{id,topic,goal:String(b?.goal||'').trim()||'理解概念',active:true,addedAt:new Date().toISOString()});
 }
 if(path==='/api/interests/toggle'&&req.method==='POST'){const b=await body(req);const row=store.db.prepare('SELECT active FROM interests WHERE id=?').get(String(b?.id||''));if(!row)throw error('关注不存在',404);store.db.prepare('UPDATE interests SET active=? WHERE id=?').run(row.active?0:1,String(b.id));store._relatedCache=null;return send(res,200,{id:String(b.id),active:!row.active});}
 if(path==='/api/interests'&&req.method==='DELETE'){const id=String(url.searchParams.get('id')||'');store.db.prepare('DELETE FROM interests WHERE id=?').run(id);store._relatedCache=null;return send(res,200,{deleted:true});}
 // F36 间隔复习
 if(path==='/api/review/due')return send(res,200,reviewScheduler.getDueReviews());
 if(path==='/api/review/errors')return send(res,200,reviewScheduler.getErrorLog());
 if(path==='/api/review/add'&&req.method==='POST'){const b=await body(req);return send(res,200,reviewScheduler.addReviewItem(b.concept,b.explorationId));}
 if(path==='/api/review/record'&&req.method==='POST'){const b=await body(req);return send(res,200,reviewScheduler.recordReview(b.itemId,b.quality));}
 // F37 认知变更日志
 if(path==='/api/changelog')return send(res,200,changeLog.getSummary());
 if(path.startsWith('/api/changelog/')&&req.method==='GET'){const id=path.split('/').pop();return send(res,200,changeLog.getChanges(id));}
 // F42 来源争议
 if(path==='/api/disputes'&&req.method==='GET')return send(res,200,handleDispute('list'));
 if(path==='/api/disputes'&&req.method==='POST'){const b=await body(req);return send(res,200,handleDispute('report',b));}
 if(path==='/api/disputes/resolve'&&req.method==='POST'){const b=await body(req);return send(res,200,handleDispute('resolve',b));}
 // F17/F18/F22/F24/F32/F33 探索后分析
 if(path.match(/^\/api\/explorations\/[^/]+\/analysis/)){
  const id=decodeURIComponent(path.split('/')[3]);const value=store.get(id);if(!value)throw error('探索不存在',404);
  const kind=path.split('/')[5]||'';
  if(kind==='weak-claims')return send(res,200,detectWeakClaims(value.claims,value.sources));
  if(kind==='consensus')return send(res,200,computeConsensus(value.claims,value.relations));
  if(kind==='sensitivity')return send(res,200,sensitivityAnalysis(value.claims,value.relations,value.sources));
  if(kind==='value-tradeoff'&&req.method==='POST'){const b=await body(req);return send(res,200,evaluateValueTradeoff(value.claims,b.weights||{}));}
  if(kind==='learning-dag')return send(res,200,buildLearningDag(value.concepts||[],value.claims));
  if(kind==='learning-path'&&req.method==='POST'){const b=await body(req);const dag=buildLearningDag(value.concepts||[],value.claims);return send(res,200,generateLearningPath(dag,b.conditions||{}));}
  if(kind==='changelog'&&req.method==='POST'){const b=await body(req);return send(res,200,changeLog.recordChange(id,b.changeType||'user_revision',b.details||{}));}
  if(kind==='changelog')return send(res,200,changeLog.getChanges(id));
 }
 /* ═══ 全局证据体检 / 跨研究检索 ═══ */
 if(path==='/api/insights/overview'&&req.method==='GET')return send(res,200,buildInsights(store));
 if(path==='/api/search/local'&&req.method==='GET')return send(res,200,searchLocal(store,url.searchParams.get('q')));
 if(path==='/api/works'&&req.method==='GET')return send(res,200,buildWorks(store,workspace));
if(path==='/api/recommend/related'&&req.method==='GET')return send(res,200,relatedResearch(store));
if(path==='/api/learning/cross-path'&&req.method==='GET')return send(res,200,crossLearningPath(store));
 if(path==='/api/glossary'&&req.method==='GET')return send(res,200,buildGlossary(store));
if(/^\/api\/explorations\/[^/]+\/explainer$/.test(path)&&req.method==='GET'){
 const id=decodeURIComponent(path.split('/')[3]);
 return send(res,200,buildExplainer(store,id));
}
if(path==='/api/studies/compare'&&req.method==='GET')return send(res,200,compareStudies(store,url.searchParams.get('a'),url.searchParams.get('b')));
 if(path==='/api/review/queue'&&req.method==='GET')return send(res,200,buildReviewQueue(store));
 // 屏蔽域名：用户级信息过滤，材料聚合时直接排除
 if(path==='/api/blocked-domains'&&req.method==='GET')return send(res,200,store.db.prepare('SELECT domain,created_at FROM blocked_domains ORDER BY created_at DESC').all());
// 术语别名：用户维护的跨语言词典；检索与聚合搜索时做同义扩展
if(path==='/api/term-aliases'&&req.method==='GET')return send(res,200,store.db.prepare('SELECT id,term,alias,lang,created_at FROM term_aliases ORDER BY created_at DESC').all());
if(path==='/api/term-aliases'&&req.method==='POST'){
 const b=await body(req);
 const term=String(b?.term||'').trim(),alias=String(b?.alias||'').trim(),lang=String(b?.lang||'').trim().slice(0,8);
 if(term.length<1||term.length>40||alias.length<1||alias.length>60)throw error('术语需 1-40 字，别名需 1-60 字');
 const id='ta-'+randomUUID().slice(0,8);
 store.db.prepare('INSERT INTO term_aliases(id,term,alias,lang,created_at) VALUES(?,?,?,?,?)').run(id,term,alias,lang||null,new Date().toISOString());
 return send(res,200,{id,term,alias,lang,created_at:new Date().toISOString()});
}
if(path.startsWith('/api/term-aliases/')&&req.method==='DELETE'){
 const id=decodeURIComponent(path.split('/').pop()||'');
 store.db.prepare('DELETE FROM term_aliases WHERE id=?').run(id);
 return send(res,200,{deleted:true});
}
 if(path==='/api/blocked-domains'&&req.method==='POST'){
  const b=await body(req);
  const domain=String(b?.domain||'').trim().toLowerCase();
  if(!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain))throw error('域名格式不合法，例如 example.com');
  store.db.prepare('INSERT OR IGNORE INTO blocked_domains(domain,created_at) VALUES(?,?)').run(domain,new Date().toISOString());
  return send(res,200,store.db.prepare('SELECT domain,created_at FROM blocked_domains ORDER BY created_at DESC').all());
 }
 if(path.startsWith('/api/blocked-domains/')&&req.method==='DELETE'){
  const domain=decodeURIComponent(path.split('/').pop()||'');
  store.db.prepare('DELETE FROM blocked_domains WHERE domain=?').run(domain);
  return send(res,200,{deleted:true,domain});
 }
 /* ═══ 项目工作空间 / 决策实验室 / 成果工作室 / 回放 / 体验空间 ═══ */
 if(path==='/api/templates'&&req.method==='GET')return send(res,200,PROJECT_TEMPLATES);
 if(path==='/api/project-stages'&&req.method==='GET')return send(res,200,STAGES);
 if(path==='/api/artifact-kinds'&&req.method==='GET')return send(res,200,artifactKinds());
 if(path==='/api/projects'&&req.method==='GET')return send(res,200,workspace.listProjects());
 if(path==='/api/projects'&&req.method==='POST'){
  const b=await body(req);
  return send(res,200,workspace.createProject(b||{}));
 }
 // 快速对比立项：两个方案 → 项目 + 预置决策记录，一步进入决策实验室
 if(path==='/api/projects/quick-compare'&&req.method==='POST'){
  const b=await body(req);
  const a=String(b?.a||'').trim(),c=String(b?.b||'').trim();
  if(a.length<1||a.length>60||c.length<1||c.length>60)throw error('两个方案各需 1-60 字');
  if(a===c)throw error('两个方案不能相同');
  const project=workspace.createProject({
   title:`对比：${a} vs ${c}`,
   goal:String(b?.goal||'').trim()||`比较 ${a} 与 ${c} 的适用条件、成本与风险，形成可复查的取舍。`,
   scope:'快速对比模板：先明确约束，再补材料，最后写结论。',
   questions:[`${a} 在什么条件下更合适？`,`${c} 在什么条件下更合适？`,`两者是否存在不能妥协的硬约束？`]
  });
  const decision=workspace.createDecision(project.id,{
   title:`${a} 还是 ${c}`,
   options:[{name:a},{name:c}],
   criteria:[
    {name:'效果',weight:4,direction:'higher'},
    {name:'成本',weight:3,direction:'lower'},
    {name:'可维护性',weight:3,direction:'higher'},
    {name:'风险',weight:2,direction:'lower'}
   ]
  });
  workspace.event(project.id,'decision','通过快速对比建立判断记录');
  return send(res,200,{project:workspace.getProject(project.id),decisionId:decision.id});
 }
 // 从一次已完成研究一键建项目：只关联，不复制材料正文
 if(path==='/api/projects/from-exploration'&&req.method==='POST'){
  const b=await body(req);
  const eid=String(b?.explorationId||'');
  const value=store.get(eid);
  if(!value)throw error('研究记录不存在',404);
  if(value.mode==='demo')throw error('历史演示记录不能建项目',400);
  const project=workspace.createProject({title:b?.title||value.query.slice(0,80),goal:`把「${value.query.slice(0,60)}」这次检索整理成可复用的判断与成果。`,scope:'从一次真实检索开始；后续可补充轮次并建立判断记录。'});
  workspace.addRun(project.id,{explorationId:eid});
  return send(res,200,workspace.getProject(project.id));
 }
 if(/^\/api\/projects\/[^/]+$/.test(path)){
  const id=decodeURIComponent(path.split('/')[3]);
  if(req.method==='GET')return send(res,200,workspace.getProject(id));
  if(req.method==='PATCH'){const b=await body(req);return send(res,200,workspace.updateProject(id,b||{}));}
  if(req.method==='DELETE')return send(res,200,workspace.deleteProject(id));
 }
 if(/^\/api\/projects\/[^/]+\/overview$/.test(path)&&req.method==='GET'){
  const id=decodeURIComponent(path.split('/')[3]);
  return send(res,200,projectOverview(workspace,store,id));
 }
 if(/^\/api\/projects\/[^/]+\/questions$/.test(path)&&req.method==='POST'){
  const id=decodeURIComponent(path.split('/')[3]);
  const b=await body(req);
  return send(res,200,workspace.addQuestion(id,b||{}));
 }
 if(/^\/api\/projects\/[^/]+\/questions\/[^/]+$/.test(path)){
  const parts=path.split('/');const id=decodeURIComponent(parts[3]);const qid=decodeURIComponent(parts[5]);
  if(req.method==='PATCH'){const b=await body(req);return send(res,200,workspace.updateQuestion(id,qid,b||{}));}
  if(req.method==='DELETE')return send(res,200,workspace.deleteQuestion(id,qid));
 }
 if(/^\/api\/projects\/[^/]+\/runs$/.test(path)&&req.method==='POST'){
  const id=decodeURIComponent(path.split('/')[3]);
  const b=await body(req);
  const target=store.get(String(b?.explorationId||''));
  if(!target)throw error('研究记录不存在',404);
  if(target.mode==='demo')throw error('历史演示记录不能关联进项目',400);
  return send(res,200,workspace.addRun(id,b||{}));
 }
 if(/^\/api\/projects\/[^/]+\/runs\/[^/]+$/.test(path)&&req.method==='DELETE'){
  const parts=path.split('/');const id=decodeURIComponent(parts[3]);const eid=decodeURIComponent(parts[5]);
  return send(res,200,workspace.removeRun(id,eid));
 }
 if(/^\/api\/projects\/[^/]+\/decisions$/.test(path)&&req.method==='POST'){
  const id=decodeURIComponent(path.split('/')[3]);
  const b=await body(req);
  return send(res,200,workspace.createDecision(id,b||{}));
 }
 if(/^\/api\/decisions\/[^/]+\/evaluate$/.test(path)&&req.method==='POST'){
  const id=decodeURIComponent(path.split('/')[3]);
  return send(res,200,evaluateDecision(workspace.getDecision(id)));
 }
 if(/^\/api\/decisions\/[^/]+$/.test(path)){
  const id=decodeURIComponent(path.split('/')[3]);
  if(req.method==='PATCH'){const b=await body(req);return send(res,200,workspace.updateDecision(id,b||{}));}
  if(req.method==='DELETE')return send(res,200,workspace.deleteDecision(id));
  if(req.method==='GET')return send(res,200,workspace.getDecision(id));
 }
 if(/^\/api\/projects\/[^/]+\/artifacts$/.test(path)&&req.method==='POST'){
  const id=decodeURIComponent(path.split('/')[3]);
  const b=await body(req);
  const project=workspace.getProject(id);
  const runs=project.runs.map(r=>({...r,value:store.get(r.explorationId)})).filter(r=>r.value);
  const artifact=buildArtifact({project,runs,kind:b?.kind||'brief'});
  const saved=workspace.saveArtifact(id,artifact);
  workspace.event(id,'artifact',`生成成果：${saved.title}`);
  return send(res,200,saved);
 }
 if(path==='/api/artifacts'&&req.method==='GET')return send(res,200,workspace.listArtifacts());
 // 待审队列：人审面板的数据源
 if(path==='/api/artifacts/pending'&&req.method==='GET'){
  requirePermission(resolveIdentity(req),'read');
  return send(res,200,workspace.listPendingArtifacts());
 }
 // 证据链：查看 / 校验 / 导出可独立验证的台账包
 if(path==='/api/ledger'&&req.method==='GET')return send(res,200,{...ledger.stats(),tip:ledger.tip()});
 if(path==='/api/ledger/verify'&&req.method==='GET')return send(res,200,ledger.verify());
 if(path==='/api/ledger/export'&&req.method==='GET'){
  const bundle=ledger.exportBundle();
  res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="prism-evidence-ledger.json"','X-Content-Type-Options':'nosniff'});
  return res.end(JSON.stringify(bundle,null,2));
 }
 if(/^\/api\/artifacts\/[^/]+\/review$/.test(path)&&req.method==='POST'){
  const identity=requirePermission(resolveIdentity(req),'write');
  const id=decodeURIComponent(path.split('/')[3]);
  const b=await body(req);
  const next=workspace.transitionArtifact(id,{
   to:b.to,expectedVersion:b.expectedVersion,actor:identity.actor,reason:b.reason
  },ledger);
  // 通过/驳回后通知待审人；通知失败只记录，不影响审核结果。
  if(['approved','rejected'].includes(next.review.status)){
   try{
    const event=notifications.enqueue({eventId:`review:${id}:${next.review.version}`,topic:'成果审核结果',
     content:`成果《${next.title}》审核结果：${STAGE_LABELS[next.review.status]}`});
    void notifications.send(event.id).catch(()=>{});
   }catch{/* webhook 未配置或队列不可用时，面板仍显示真实状态 */}
  }
  workspace.event(next.projectId,'review',`成果审核：${STAGE_LABELS[next.review.status]||next.review.status}`);
  return send(res,200,next);
 }
 if(/^\/api\/artifacts\/[^/]+\/publish$/.test(path)&&req.method==='POST'){
  const identity=requirePermission(resolveIdentity(req),'publish');
  const id=decodeURIComponent(path.split('/')[3]);
  const b=await body(req);
  const key=String(b.idempotencyKey||req.headers['idempotency-key']||'').trim();
  if(!key)throw error('发布必须提供 Idempotency-Key');
  const artifact=workspace.getArtifact(id);
  const result=await publications.create({idempotencyKey:key,artifact,actor:identity.actor});
  if(result.replayed)return send(res,200,result);
  if(result.status!=='pending_external'&&result.status!=='unknown'){
   const transitioned=workspace.transitionArtifact(id,{to:'published',expectedVersion:artifact.review?.version??0,actor:identity.actor},ledger);
   workspace.event(id,'publish',`发布回执：${result.status}`);
   return send(res,200,{...result,artifact:transitioned});
  }
  return send(res,200,result);
 }
 if(/^\/api\/artifacts\/[^/]+\/history$/.test(path)&&req.method==='GET'){
  const id=decodeURIComponent(path.split('/')[3]);
  return send(res,200,{artifact:workspace.getArtifact(id),ledger:ledger.history(id)});
 }
 if(/^\/api\/artifacts\/[^/]+\/export$/.test(path)&&req.method==='GET'){
  const id=decodeURIComponent(path.split('/')[3]);
  const artifact=workspace.getArtifact(id);
  const project=workspace.listProjects().find(p=>p.id===artifact.projectId)||null;
  res.writeHead(200,{'Content-Type':'text/markdown; charset=utf-8','Content-Disposition':'attachment; filename="prism-artifact.md"','X-Content-Type-Options':'nosniff'});
  return res.end(artifactMarkdown(artifact,project));
 }
 if(/^\/api\/artifacts\/[^/]+$/.test(path)){
  const id=decodeURIComponent(path.split('/')[3]);
  if(req.method==='GET')return send(res,200,workspace.getArtifact(id));
  if(req.method==='PATCH'){
   const b=await body(req);const current=workspace.getArtifact(id);
   // 只允许改标题与小节正文。审核状态、版本、出处分层必须走 /review 流转，
   // 否则编辑操作可以绕过状态机直接把成果标成「已通过」。
   const merged={...current,title:typeof b.title==='string'?b.title.slice(0,160):current.title,sections:Array.isArray(b.sections)?b.sections.slice(0,20).map((s,i)=>({id:s.id||current.sections[i]?.id||randomUUID(),heading:String(s.heading||'').slice(0,120),body:String(s.body||'').slice(0,12000)})):current.sections};
   return send(res,200,workspace.saveArtifact(current.projectId,merged));
  }
  if(req.method==='DELETE')return send(res,200,workspace.deleteArtifact(id));
 }
 // 研究回放：只读已保存记录，不触发检索或模型调用
 if(/^\/api\/explorations\/[^/]+\/replay$/.test(path)&&req.method==='GET'){
  const id=decodeURIComponent(path.split('/')[3]);
  return send(res,200,buildReplay(store.get(id)));
 }
 if(path==='/api/experience/sample'&&req.method==='GET')return send(res,200,experienceSample());
 if(path==='/api/experience/copy'&&req.method==='POST'){
  const sample=experienceSample();
  const project=workspace.createProject({
   title:'从体验复制：'+sample.project.title.replace(/^体验：/,''),
   goal:sample.project.goal,scope:sample.project.scope,
   questions:sample.project.questions.map(q=>q.label)
  });
  const decision=workspace.createDecision(project.id,{
   title:'先验证哪条路线',
   options:sample.decision.options.map(o=>({name:o.name,note:o.note})),
   criteria:sample.decision.criteria.map(c=>({name:c.name,kind:c.kind,direction:c.direction,weight:c.weight,unit:c.unit,threshold:c.threshold}))
  });
  workspace.event(project.id,'experience','从体验空间复制项目结构；未复制示例材料、分值与结论');
  return send(res,200,{projectId:project.id,decisionId:decision.id,note:'已复制空白结构。示例材料与分值不会进入你的正式项目。'});
 }
 // 材料库：聚合所有真实研究的来源，供独立材料页检索
 if(path==='/api/sources'&&req.method==='GET'){
  const limit=Math.min(Number(url.searchParams.get('limit'))||200,500);
  // 用户屏蔽的域名直接排除；解析结果走 allFull 缓存，避免重复 JSON.parse
  const blocked=new Set(store.db.prepare('SELECT domain FROM blocked_domains').all().map(r=>r.domain));
  const out=[];
  for(const v of store.allFull()){
   for(const s of v.sources||[]){
    let domain='';
    try{domain=new URL(s.url).hostname.toLowerCase();}catch{}
    if(domain&&blocked.has(domain))continue;
    out.push({...s,explorationId:v.id,explorationQuery:v.query,domain:domain||undefined});
    if(out.length>=limit)break;
   }
   if(out.length>=limit)break;
  }
  return send(res,200,out);
 }
 // 日常列表排除历史演示记录（mode=demo），只展示真实检索结果
 if(path==='/api/explorations'&&req.method==='GET')return send(res,200,store.list().filter(x=>x.mode!=='demo'));
 if(path==='/api/explorations'&&req.method==='POST'){
 const input=await body(req);if(!input||Array.isArray(input)||typeof input!=='object')throw error('请求应为JSON对象');if(input.depth!==undefined&&!['standard','deep'].includes(input.depth))throw error('检索深度不合法');if(input.external!==undefined&&typeof input.external!=='boolean')throw error('外部搜索参数不合法');if(input.analyze!==undefined&&typeof input.analyze!=='boolean')throw error('语义分析参数不合法');if(input.sort!==undefined&&!['relevance','votes','latest'].includes(input.sort))throw error('排序方式不合法');if(input.externalFilter!==undefined&&(typeof input.externalFilter!=='string'||input.externalFilter.length>300))throw error('全网筛选条件不合法');
 // 展示上限由用户决定：12-64，默认 32；不影响请求预算
 const displayLimit=input.displayLimit===undefined?32:Number(input.displayLimit);
 if(!Number.isInteger(displayLimit)||displayLimit<12||displayLimit>64)throw error('材料上限需为 12-64 的整数');
 input.displayLimit=displayLimit;if(input.plan!==undefined){if(!Array.isArray(input.plan)||input.plan.length<1||input.plan.length>6)throw error('检索计划需为1—6个分支');for(const p of input.plan){if(!p||typeof p!=='object'||typeof p.query!=='string'||p.query.trim().length<2||p.query.trim().length>120)throw error('计划分支的问题需为2—120字');if(p.provider!==undefined&&!['zhihu','global'].includes(p.provider))throw error('计划分支的数据来源不合法');}}if((input.mode!==undefined&&input.mode!=='live')||typeof input.query!=='string'||input.query.length<2||input.query.length>300)throw error('问题需为2—300字；当前仅支持真实检索模式');
 const key=req.headers['idempotency-key'];if(typeof key!=='string'||!key.trim()||key.length>160)throw error('缺少合法的请求标识');
 const identity=JSON.stringify(input);let work=pending.get(key);
 if(work&&work.identity!==identity)throw error('请求标识冲突',409);
 if(work)await refundMetered(req); // 复用并发中的同一次真实检索，不重复计费
 else{
 const existing=store.db.prepare('SELECT payload FROM explorations WHERE request_key=?').get(key);
 if(existing){await refundMetered(req);return send(res,200,store.save(key,input,JSON.parse(existing.payload)));}
 if(liveActive>=2)throw error('实时检索并发已达上限，请稍后重试',429);
 const promise=(async()=>{liveActive++;try{const result=await liveExploration(input.query,process.env.ZHIHU_ACCESS_SECRET,{depth:input.depth,external:input.external,analyze:input.analyze,sort:input.sort,externalFilter:input.externalFilter,plan:input.plan,displayLimit:input.displayLimit});return store.save(key,input,result);}finally{liveActive--;}})();
 work={identity,promise};pending.set(key,work);promise.finally(()=>pending.delete(key)).catch(()=>{});
 }
 return send(res,200,await work.promise);
 }
 // 学习测验：基于主张的规则出题（条件题/填空题/判断题），自评闭环
 if(/^\/api\/explorations\/[^/]+\/quiz$/.test(path)&&req.method==='POST'){
  const id=decodeURIComponent(path.slice('/api/explorations/'.length).split('/')[0]);
  const value=store.get(id);
  if(!value)throw error('研究不存在',404);
  return send(res,200,generateQuiz(value.claims,value.limitations));
 }
 // 研究整理成知识文档：仅生成预览，是否归档由用户确认后主动上传
 if(/^\/api\/explorations\/[^/]+\/knowledge-doc$/.test(path)&&req.method==='POST'){
  const id=decodeURIComponent(path.slice('/api/explorations/'.length).split('/')[0]);
  const value=store.get(id);
  if(!value)throw error('研究不存在',404);
  return send(res,200,buildKnowledgeDoc(value));
 }
 if(path==='/api/knowledge/archives'&&req.method==='GET'){
  const id=url.searchParams.get('explorationId');
  if(!id)return send(res,200,[]);
  return send(res,200,store.db.prepare('SELECT id,exploration_id,doc_name,created_at FROM knowledge_archives WHERE exploration_id=? ORDER BY created_at DESC LIMIT 20').all(id));
 }
 if(path==='/api/knowledge/archives'&&req.method==='POST'){
  const b=await body(req);
  const eid=typeof b.explorationId==='string'?b.explorationId.slice(0,80):'';
  const name=typeof b.docName==='string'?b.docName.trim().slice(0,120):'';
  if(!eid||!name)throw error('缺少研究标识或文档名',400);
  store.db.prepare('INSERT INTO knowledge_archives(exploration_id,doc_name,created_at) VALUES(?,?,?)').run(eid,name,new Date().toISOString());
  return send(res,200,{ok:true});
 }
 const match=path.match(/^\/api\/explorations\/([^/]+)(?:\/(export|progress))?$/);
 if(match){const id=decodeURIComponent(match[1]),kind=match[2];const value=store.get(id);if(!value)throw error('探索不存在',404);
 if(kind==='export'&&req.method==='GET'){
  // 附加与本研究所关联的冲突分析笔记
  let notes=[];
  try{notes=store.db.prepare('SELECT question,answer,created_at FROM compare_notes WHERE left_id=? OR right_id=? ORDER BY created_at DESC LIMIT 10').all(value.id,value.id);}catch{}
  res.writeHead(200,{'Content-Type':'text/markdown; charset=utf-8','Content-Disposition':'attachment; filename="prism-exploration.md"','X-Content-Type-Options':'nosniff'});
  return res.end(exportMarkdown(value,notes));
 }
 if(kind==='progress'&&req.method==='GET')return send(res,200,store.progress(id));
 if(kind==='progress'&&req.method==='PUT'){const b=await body(req);return send(res,200,store.setProgress(id,b.taskId,b.done));}
 if(!kind&&req.method==='GET')return send(res,200,value);
 if(!kind&&req.method==='DELETE'){store.delete(id);return send(res,200,{deleted:true});}
 }
 /* ═══ 截图证据：本地 OCR 文本入库 · 保管链 · 洞察工具 · 任务制 SSE 治理 ═══ */
 // 合规：仅接收文本与元数据，拒绝图片；不抓取页面；不新增出站域名。
 if(path==='/api/screenshot/evidence'&&req.method==='GET')return send(res,200,screenshots.list());
 if(path==='/api/screenshot/evidence/chunk'&&req.method==='POST'){
  const b=await body(req);
  const out=chunkAssembler.push(b||{});
  if(!out.done)return send(res,200,out);
  const m=out.meta||{};
  return send(res,200,screenshots.create({...m,text:out.text,rawText:m.rawText||out.text}));
 }
 if(path==='/api/screenshot/verify-pack'&&req.method==='POST'){const b=await body(req);return send(res,200,verifyPack(b?.pack));}
 if(path==='/api/screenshot/audit'&&req.method==='GET')return send(res,200,{
  imageUploads:0,pageFetches:0,ocrLocation:'browser-local',
  outboundDomains:['developer.zhihu.com（仅真实检索，截图链路不调用）'],
  note:'截图证据链路零图片上传、零页面抓取；OCR 在浏览器本地完成。'
 });
 // 洞察工具（纯函数，本地计算）
 if(path==='/api/screenshot/tools/diff'&&req.method==='POST'){const b=await body(req);return send(res,200,diffTexts(b?.a,b?.b));}
 if(path==='/api/screenshot/tools/freshness'&&req.method==='POST'){const b=await body(req);return send(res,200,detectFreshness(b?.text,b?.capturedAt));}
 if(path==='/api/screenshot/tools/comments'&&req.method==='POST'){const b=await body(req);return send(res,200,parseCommentTree(b?.text));}
 if(path==='/api/screenshot/tools/mediate'&&req.method==='POST'){const b=await body(req);return send(res,200,mediateDispute(b?.a,b?.b));}
 if(path==='/api/screenshot/tools/advocate'&&req.method==='POST'){const b=await body(req);return send(res,200,devilsAdvocate(b?.items));}
 if(path==='/api/screenshot/tools/next'&&req.method==='POST'){const b=await body(req);return send(res,200,nextQuestion(b?.items,b?.topic));}
 if(path==='/api/screenshot/tools/redact'&&req.method==='POST'){const b=await body(req);return send(res,200,redactPII(b?.text));}
 if(path==='/api/screenshot/tools/uncertainty'&&req.method==='POST'){const b=await body(req);return send(res,200,propagateUncertainty(b?.ocrConfidence,b?.stages));}
 if(path==='/api/screenshot/tools/cost'&&req.method==='POST'){const b=await body(req);return send(res,200,estimateCost(b?.text,b?.params));}
 // 任务制 SSE：先创建任务，再拉流；支持检查点续传与幂等
 if(path==='/api/screenshot/analysis/result'&&req.method==='POST'){
  const b=await body(req);const ev=screenshots.get(String(b?.evidenceId||''));if(!ev)throw error('证据不存在',404);
  return send(res,200,{text:buildAnalysisTokens(ev).join(''),complete:true,channel:'json',note:'SSE 不可用时的非流式降级结果；本地规则演示，非真实模型。'});
 }
 if(path==='/api/screenshot/analysis/tasks'&&req.method==='POST'){
  const b=await body(req);
  const ev=screenshots.get(String(b?.evidenceId||''));
  if(!ev)throw error('证据不存在',404);
  const key=req.headers['idempotency-key']||b?.idempotencyKey;
  const {task,resumed}=streamEngine.createTask({evidenceId:ev.id,params:sanitizeParams(b?.params),idempotencyKey:typeof key==='string'?key.slice(0,160):''});
  task._text=ev.text;task._title=ev.title;task._capturedAt=ev.capturedAt;
  return send(res,200,{taskId:task.id,resumed,status:task.status,checkpoint:task.checkpoint,total:task.tokens.length||null});
 }
 if(path==='/api/screenshot/analysis/stream'&&req.method==='GET'){
  const task=streamEngine.get(String(url.searchParams.get('taskId')||''));
  if(!task)throw error('分析任务不存在或已过期',404);
  const from=Number(url.searchParams.get('from'))||0;
  return streamEngine.stream(task,req,res,from);
 }
 if(/^\/api\/screenshot\/analysis\/tasks\/[^/]+$/.test(path)&&req.method==='GET'){
  const task=streamEngine.get(decodeURIComponent(path.split('/')[4]));
  if(!task)throw error('分析任务不存在',404);
  return send(res,200,{taskId:task.id,status:task.status,checkpoint:task.checkpoint,complete:task.complete,reason:task.reason,produced:task.buffer.length,total:task.tokens.length});
 }
 // 单条证据：详情 / 修订 / 删除 / 版本对照 / 导出 / 可验证包
 if(/^\/api\/screenshot\/evidence\/[^/]+\/version$/.test(path)&&req.method==='POST'){
  const id=decodeURIComponent(path.split('/')[4]);const b=await body(req);
  return send(res,200,screenshots.addVersion(id,b?.text,b?.label));
 }
 if(/^\/api\/screenshot\/evidence\/[^/]+\/export$/.test(path)&&req.method==='GET'){
  const id=decodeURIComponent(path.split('/')[4]);const ev=screenshots.get(id);if(!ev)throw error('证据不存在',404);
  res.writeHead(200,{'Content-Type':'text/markdown; charset=utf-8','Content-Disposition':'attachment; filename="prism-evidence.md"','X-Content-Type-Options':'nosniff'});
  return res.end(exportEvidenceMarkdown(ev,screenshots.custody(id),screenshots.versions(id)));
 }
 if(/^\/api\/screenshot\/evidence\/[^/]+\/pack$/.test(path)&&req.method==='GET'){
  const id=decodeURIComponent(path.split('/')[4]);const ev=screenshots.get(id);if(!ev)throw error('证据不存在',404);
  return send(res,200,buildVerifiablePack(ev,screenshots.custody(id)));
 }
 if(/^\/api\/screenshot\/evidence\/[^/]+$/.test(path)){
  const id=decodeURIComponent(path.split('/')[4]);
  if(req.method==='GET'){const ev=screenshots.get(id);if(!ev)throw error('证据不存在',404);return send(res,200,{...ev,custody:screenshots.custody(id),versions:screenshots.versions(id)});}
  if(req.method==='PATCH'){const b=await body(req);return send(res,200,screenshots.update(id,b||{}));}
  if(req.method==='DELETE'){const ok=screenshots.delete(id);if(!ok)throw error('证据不存在',404);return send(res,200,{deleted:true});}
 }
 if(path.startsWith('/api/'))throw error('接口不存在',404);
 if(req.method!=='GET')throw error('方法不允许',405);
 const dist=join(root,'dist');let file=resolve(dist,'.'+decodeURIComponent(path));if(!file.startsWith(dist+'\\')&&!file.startsWith(dist+'/')&&file!==dist)throw error('路径不允许',403);
 if(!existsSync(file)||statSync(file).isDirectory())file=join(dist,'index.html');
 if(!existsSync(file))throw error('请先运行 npm run build，或用 npm run dev 启动开发预览',404);
 // MIME 必须完整：截图、头像等图片资源此前会被当作二进制流返回
 const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.ico':'image/x-icon','.json':'application/json; charset=utf-8','.txt':'text/plain; charset=utf-8','.woff':'font/woff','.woff2':'font/woff2'}[extname(file)]||'application/octet-stream';
 // 构建产物文件名带 hash，可长期缓存；截图与素材 1 天；入口 HTML 不缓存
 const cacheControl=path.startsWith('/assets/')
   ?'public, max-age=31536000, immutable'
   :path.startsWith('/screens/')||path.startsWith('/mascot/')
     ?'public, max-age=86400'
     :'no-cache';
 const buffer=readStatic(file);
 // 弱 ETag：mtime+size 足以判定本机文件内容变化；命中则 304 空体回传
 const etag='"'+statSync(file).mtimeMs.toString(36)+'-'+buffer.length.toString(36)+'"';
 const baseHeaders={'Content-Type':mime,'Cache-Control':cacheControl,'ETag':etag,'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.zhimg.com https://*.zhihu.com; connect-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"};
 if(req.headers['if-none-match']===etag){res.writeHead(304,{'Cache-Control':cacheControl,'ETag':etag});return res.end();}
 writeBody(req,res,200,baseHeaders,buffer);
 }catch(e){
 const traceId=randomUUID().slice(0,8);
 send(res,e.status||500,{error:e.status?e.message:'服务处理失败，请稍后重试。',code:e.status||500,traceId,retryable:!e.status});
 if(!e.status)console.error('['+traceId+']',e);
}
});
// ── 进程级健壮性 ──
// 公网部署后，单个未捕获异常会让整个服务进程退出，所有用户同时失去访问。
// 这里记录真实错误并保持服务存活；只有在确实无法继续时才退出。
process.on('unhandledRejection',(reason)=>{
 const traceId=randomUUID().slice(0,8);
 console.error(`[${traceId}] 未处理的 Promise 拒绝（服务继续运行）:`,reason);
});
process.on('uncaughtException',(err)=>{
 const traceId=randomUUID().slice(0,8);
 console.error(`[${traceId}] 未捕获异常（服务继续运行）:`,err);
});

// 连接超时保护：慢速或半开连接会长期占用文件描述符，公网下可被用于资源耗尽。
// 取值高于单次知乎请求上限（22s），避免误伤正常的长检索。
server.headersTimeout=30_000;   // 读取完请求头的最长时间
server.requestTimeout=120_000;  // 单个请求从开始到结束的上限（含大文件上传）
server.keepAliveTimeout=65_000; // 略高于常见反向代理的 60s，避免竞态导致 502

server.listen(port,bindHost,()=>console.log(
 publicMode
  ? `Prism Web 公网模式 http://${bindHost}:${port} | 允许 Host: ${[...publicHosts()].join(', ')||'(未配置 PRISM_PUBLIC_HOST，将拒绝非回环访问)'} | 限流 ${limiter.perIp}次/IP/${Math.round(limiter.perIpWindowMs/1000)}s，全站 ${limiter.globalLimit}次/${Math.round(limiter.globalWindowMs/3600000)}h | 额度后端=${quotaBackend.status().mode}`
  : `Prism Web http://127.0.0.1:${port} (local only) | 额度后端=${quotaBackend.status().mode}`
));
// 优雅关闭：停止接收新连接，给进行中的请求留出完成时间，再关闭数据库。
// 直接 process.exit 会截断正在写入的 SQLite 事务与用户请求。
let closing=false;
async function close(){
 if(closing)return;
 closing=true;
 console.log('正在关闭：停止接收新请求，等待进行中的请求完成…');
 radar.stopSchedule();
 const force=setTimeout(()=>{
  console.warn(`等待超时，仍有 ${activeRequests} 个请求未完成；先中断连接再关闭存储。`);
  server.closeAllConnections?.();
  try{store.close();}catch{}
  quotaBackend.close().catch(()=>{});
  process.exit(1);
 },30_000);
 server.close(async()=>{
  clearTimeout(force);
  try{store.close();}catch{}
  await quotaBackend.close();
  console.log('关闭完成：请求已结束，数据已停止写入。');
  process.exit(0);
 });
}
process.on('SIGINT',close);process.on('SIGTERM',close);
