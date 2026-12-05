import type {Exploration,ArchiveItem,Health,Capabilities,IntentResult,DecompositionResult,ConditionDimension,RetrievalPlan,ValueDimension,HotTopic,HotTopicDetail,Interest,ReviewItem,ErrorLogEntry,ChangeLogSummary,ChangeLogEntry,Dispute,WeakClaim,ConsensusResult,SensitivityResult,ValueTradeoffResult,LearningDag,LearningPath,SourceWithResearch,ZhidaResult,RecommendedQuestion,KnowledgeBase,KnowledgeItemsPage,KnowledgeSearchResult,KnowledgeUploadResult,CreatorStats,CreatorContent,CreatorComments,OAuthStatus,OAuthUser,UploadedFile,TaskCreated,ToolTaskStatus,UserContentsPage,FolloweePage,CollectionPage,FavlistItem,FavlistContentsPage,ToolTask,CreatorSnapshot,CompareNote,Quiz,KnowledgeDraft,KnowledgeArchive,Project,ProjectQuestion,ProjectOverview,ProjectTemplate,Decision,DecisionCriterion,DecisionEvaluation,Artifact,ArtifactSection,ArtifactSummary,PendingArtifact,Replay,ExperienceSample,InsightsOverview,LocalSearchResult,WorksOverview,GlossaryOverview,ReviewQueue,BlockedDomain,StudyCompare,ExplainerCard,TermAlias,RelatedResearch,CrossPath} from './types';

/** 普通 API 请求的默认超时：长于服务端单次知乎调用上限（22s），短于反代上限。 */
const API_TIMEOUT_MS=150_000;

/** 分享网关要求每个请求携带 sharecode；本地访问没有该参数时保持原路径。 */
export function apiUrl(path:string):string{
  try{
    const code=new URLSearchParams(window.location.search).get('sharecode');
    if(!code)return path;
    return path+(path.includes('?')?'&':'?')+'sharecode='+encodeURIComponent(code);
  }catch{return path;}
}

/**
 * 把各类失败归一成「用户能看懂且如实」的错误。
 *
 * 此前直接 `await response.json()`：当服务未启动、反向代理返回 HTML 错误页、
 * 或连接中断时，会抛出 `Unexpected token '<'` 这类与真实原因无关的解析错误，
 * 用户看到的提示完全无法指向问题。这里按真实情形区分说明，不猜测、不掩盖。
 */
async function parseFailure(response:Response,fallback:string):Promise<never>{
  const raw=await response.text().catch(()=>'');
  let message='';
  try{ message=raw?(JSON.parse(raw).error||''):''; }catch{ /* 非 JSON 错误体 */ }
  if(!message){
    if(response.status===429)message='请求过于频繁或共享额度已达上限，请稍后再试。';
    else if(response.status===413)message='内容过大，请减少篇幅或换用更小的文件。';
    else if(response.status===503)message='服务端未配置所需凭证或能力暂不可用。';
    else if(response.status>=500)message=`服务端处理失败（HTTP ${response.status}）。`;
    else message=`${fallback}（HTTP ${response.status}）`;
  }
  throw new Error(message);
}

function networkError(e:unknown,fallback:string):Error{
  if(e instanceof Error){
    if(e.name==='AbortError'||e.name==='TimeoutError')
      return new Error('请求超时已中止，没有返回任何替代数据；可稍后重试或缩小检索范围。');
    if(e.name==='TypeError')
      return new Error('无法连接本地服务，请确认服务已启动（npm start）后重试。');
    return e;
  }
  return new Error(fallback);
}

export async function api<T>(path:string,options:RequestInit={}):Promise<T>{
  let response:Response;
  try{
    response=await fetch(apiUrl('/api'+path),{
      // 调用方可通过 options.signal 覆盖，否则用默认超时避免请求无限挂起
      signal:options.signal??AbortSignal.timeout(API_TIMEOUT_MS),
      ...options
    });
  }catch(e){ throw networkError(e,'请求失败'); }
  if(!response.ok)return parseFailure(response,'请求失败');
  try{ return await response.json() as T; }
  catch{ throw new Error('服务端返回的内容不是合法 JSON，请求未完成。'); }
}

// 文件上传：不设置 Content-Type，由浏览器生成 multipart boundary
async function upload<T>(path:string,form:FormData):Promise<T>{
  let response:Response;
  try{
    // 上传 100MB 文件在慢网络下耗时较长，单独放宽到 10 分钟
    response=await fetch(apiUrl('/api'+path),{method:'POST',body:form,signal:AbortSignal.timeout(600_000)});
  }catch(e){ throw networkError(e,'上传失败'); }
  if(!response.ok)return parseFailure(response,'上传失败');
  try{ return await response.json() as T; }
  catch{ throw new Error('上传已完成但服务端返回内容异常，请在列表中确认结果。'); }
}

export const json=(body:unknown,method='POST'):RequestInit=>({method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});

// 基础数据
export const fetchHealth=()=>api<Health>('/health');
export const fetchCapabilities=()=>api<Capabilities>('/capabilities');
export const fetchExplorations=()=>api<ArchiveItem[]>('/explorations');
export const fetchExploration=(id:string)=>api<Exploration>('/explorations/'+encodeURIComponent(id));
export const fetchAllSources=()=>api<SourceWithResearch[]>('/sources');
export const createExploration=(body:Record<string,unknown>)=>{
  const opts=json(body);opts.headers={...opts.headers,'Idempotency-Key':crypto.randomUUID()};
  return api<Exploration>('/explorations',opts);
};
export const deleteExploration=(id:string)=>api('/explorations/'+id,{method:'DELETE'});
export const fetchProgress=(id:string)=>api<{task_id:string;done:number}[]>('/explorations/'+id+'/progress');
export const updateProgress=(id:string,taskId:string,done:boolean)=>api<{task_id:string;done:number}[]>('/explorations/'+id+'/progress',json({taskId,done},'PUT'));
export const fetchQuota=()=>api('/quota',json({}));

// F01 意图澄清
export const classifyIntent=(query:string)=>api<IntentResult>('/intent',json({query}));
// F02 问题分解
export const decomposeQuestion=(query:string)=>api<DecompositionResult>('/decompose',json({query}));
// F03 条件维度
export const fetchConditionDimensions=()=>api<ConditionDimension[]>('/conditions');
// F04 检索计划预览
export const fetchRetrievalPlan=(query:string,intent?:string,depth?:string)=>api<RetrievalPlan>('/retrieval-plan',json({query,intent,depth}));
// F24 价值维度
export const fetchValueDimensions=()=>api<ValueDimension[]>('/value-dimensions');
// F28 热点拆解
export const fetchHotTopics=()=>api<HotTopic[]>('/hot-topics');
export const fetchHotTopicDetail=(rank:number)=>api<HotTopicDetail>('/hot-topics/'+rank);
// F29 用户兴趣（持久化到 SQLite；DELETE 走 query 参数）
export const fetchInterests=()=>api<Interest[]>('/interests');
export const addInterest=(topic:string,goal?:string)=>api<Interest>('/interests',json({topic,goal}));
export const removeInterest=(id:string)=>api('/interests?id='+encodeURIComponent(id),{method:'DELETE'});
// F36 间隔复习
export const fetchDueReviews=()=>api<ReviewItem[]>('/review/due');
export const fetchErrorLog=()=>api<ErrorLogEntry[]>('/review/errors');
export const addReviewItem=(concept:string,explorationId:string)=>api<ReviewItem>('/review/add',json({concept,explorationId}));
export const recordReview=(itemId:string,quality:number)=>api<ReviewItem>('/review/record',json({itemId,quality}));
// F37 认知变更日志
export const fetchChangeLog=()=>api<ChangeLogSummary>('/changelog');
export const fetchExplorationChangeLog=(id:string)=>api<ChangeLogEntry[]>('/changelog/'+encodeURIComponent(id));
export const recordChange=(id:string,changeType:string,details:Record<string,unknown>)=>api('/changelog/'+encodeURIComponent(id),json({changeType,details}));
// F42 来源争议
export const fetchDisputes=()=>api<Dispute[]>('/disputes');
export const reportDispute=(data:{sourceId:string;claimId:string;type:string;description:string})=>api<Dispute>('/disputes',json(data));
export const resolveDispute=(id:string,status:string,resolution:string)=>api<Dispute>('/disputes/resolve',json({id,status,resolution}));

/* ═══ 知乎开放平台扩展能力 ═══ */
// 直答
export const askZhida=(model:string,messages:{role:string;content:string}[],options?:{useKnowledge?:boolean;knowledgeBaseIds?:string[]})=>
  api<ZhidaResult&{knowledgeNote?:string|null}>('/zhida',json({model,messages,useKnowledge:options?.useKnowledge,knowledgeBaseIds:options?.knowledgeBaseIds}));
// 问题推荐：不传 query 走本人画像
export const fetchRecommendedQuestions=(query?:string,count=8)=>{
  const q=query&&query.trim()?`query=${encodeURIComponent(query.trim())}&`:'';
  return api<RecommendedQuestion[]>(`/recommend?${q}count=${count}`);
};
// 知识库
export const fetchKnowledgeBases=()=>api<KnowledgeBase[]>('/knowledge/bases');
export const fetchKnowledgeItems=(id:string,cursor?:string)=>
  api<KnowledgeItemsPage>(`/knowledge/bases/${encodeURIComponent(id)}/items${cursor?`?cursor=${encodeURIComponent(cursor)}`:''}`);
export const searchKnowledge=(body:{query:string;baseIds?:string[];scopes?:string[];limit?:number})=>
  api<KnowledgeSearchResult>('/knowledge/search',json(body));
export const uploadKnowledgeFile=(file:File,baseId?:string)=>{
  const form=new FormData();
  form.append('File',file,file.name);
  if(baseId)form.append('KnowledgeBaseID',baseId);
  return upload<KnowledgeUploadResult>('/knowledge/upload',form);
};

// 内容工具：PDF 解析
export const uploadPdf=(file:File)=>{
  const form=new FormData();
  form.append('file',file,file.name);
  return upload<UploadedFile>('/tools/pdf',form);
};
export const createPdfTask=(fileId:string)=>api<TaskCreated>('/tools/pdf/tasks',json({fileId}));
export const fetchPdfTask=(taskId:string)=>api<ToolTaskStatus>('/tools/pdf/tasks/'+encodeURIComponent(taskId));

// 内容工具：PPT 生成
export const createPptTask=(resourceUrl:string,numPages:number)=>
  api<TaskCreated>('/tools/ppt/tasks',json({resourceUrl,numPages}));
export const fetchPptTask=(taskId:string)=>api<ToolTaskStatus>('/tools/ppt/tasks/'+encodeURIComponent(taskId));

// 本人用户数据（无需 OAuth）
export const fetchUserContents=(type='all',offset=0,limit=20)=>
  api<UserContentsPage>(`/user/contents?type=${encodeURIComponent(type)}&offset=${offset}&limit=${limit}`);
export const fetchUserFollowees=(offset=0,limit=20)=>
  api<FolloweePage>(`/user/followees?offset=${offset}&limit=${limit}`);
export const fetchUserCollections=(limit=20)=>api<CollectionPage>(`/user/collections?limit=${limit}`);
export const fetchUserFavlists=(limit=20)=>api<FavlistItem[]>(`/user/favlists?limit=${limit}`);
export const fetchFavlistContents=(token:string,offset=0,limit=20)=>
  api<FavlistContentsPage>(`/user/favlist_contents?token=${encodeURIComponent(token)}&offset=${offset}&limit=${limit}`);
// 创作能力（仅本人账号）
export const fetchCreatorStats=(type='all')=>api<CreatorStats>('/creator/stats?type='+type);
export const fetchCreatorContent=(url:string)=>api<CreatorContent>('/creator/content?url='+encodeURIComponent(url));
export const fetchCreatorComments=(url:string,offset=0,limit=20,order='score')=>
  api<CreatorComments>(`/creator/comments?url=${encodeURIComponent(url)}&offset=${offset}&limit=${limit}&order=${order}`);
// OAuth
export const fetchOAuthStatus=()=>api<OAuthStatus>('/oauth/status');
export const fetchOAuthMe=()=>api<{user:OAuthUser;expiresAt:string}>('/oauth/me');
export const logoutOAuth=()=>api('/oauth/logout',{method:'POST'});

// 探索后分析
export const fetchWeakClaims=(id:string)=>api<WeakClaim[]>('/explorations/'+encodeURIComponent(id)+'/analysis/weak-claims');
export const fetchConsensus=(id:string)=>api<ConsensusResult>('/explorations/'+encodeURIComponent(id)+'/analysis/consensus');
export const fetchSensitivity=(id:string)=>api<SensitivityResult>('/explorations/'+encodeURIComponent(id)+'/analysis/sensitivity');
export const fetchValueTradeoff=(id:string,weights:Record<string,number>)=>api<ValueTradeoffResult>('/explorations/'+encodeURIComponent(id)+'/analysis/value-tradeoff',json({weights}));
export const fetchLearningDag=(id:string)=>api<LearningDag>('/explorations/'+encodeURIComponent(id)+'/analysis/learning-dag');
export const fetchLearningPath=(id:string,conditions:Record<string,string>)=>api<LearningPath>('/explorations/'+encodeURIComponent(id)+'/analysis/learning-path',json({conditions}));

// 任务持久化 / 创作趋势 / 冲突笔记 / 学习测验
export const fetchToolTasks=()=>api<ToolTask[]>('/tools/tasks');
export const saveCreatorSnapshot=(payload:unknown)=>api<{ok:boolean}>('/creator/snapshots',json({payload}));
export const fetchCreatorSnapshots=()=>api<CreatorSnapshot[]>('/creator/snapshots');
export const saveCompareNote=(leftId:string,rightId:string,question:string,answer:string)=>
  api<{ok:boolean}>('/compare-notes',json({leftId,rightId,question,answer}));
export const fetchCompareNotes=(leftId:string)=>api<CompareNote[]>('/compare-notes?leftId='+encodeURIComponent(leftId));
export const generateQuiz=(id:string)=>api<Quiz>('/explorations/'+encodeURIComponent(id)+'/quiz',json({}));

// 研究 → 知识库：先预览整理文档，用户确认后才上传归档
export const generateKnowledgeDoc=(id:string)=>api<KnowledgeDraft>('/explorations/'+encodeURIComponent(id)+'/knowledge-doc',json({}));
export const fetchKnowledgeArchives=(id:string)=>api<KnowledgeArchive[]>('/knowledge/archives?explorationId='+encodeURIComponent(id));
export const recordKnowledgeArchive=(explorationId:string,docName:string)=>
  api<{ok:boolean}>('/knowledge/archives',json({explorationId,docName}));

/* ═══ 旗舰版：项目 · 决策 · 成果 · 回放 · 体验 ═══ */
export const fetchTemplates=()=>api<ProjectTemplate[]>('/templates');
export const fetchProjects=()=>api<Project[]>('/projects');
export const createProject=(body:{title?:string;goal?:string;scope?:string;templateId?:string;questions?:string[]})=>
  api<Project>('/projects',json(body));
export const createProjectFromExploration=(explorationId:string)=>api<Project>('/projects/from-exploration',json({explorationId}));
export const fetchProject=(id:string)=>api<Project>('/projects/'+encodeURIComponent(id));
export const updateProject=(id:string,patch:Partial<Pick<Project,'title'|'goal'|'scope'|'stage'>>)=>
  api<Project>('/projects/'+encodeURIComponent(id),json(patch,'PATCH'));
export const deleteProject=(id:string)=>api('/projects/'+encodeURIComponent(id),{method:'DELETE'});
export const fetchProjectOverview=(id:string)=>api<ProjectOverview>('/projects/'+encodeURIComponent(id)+'/overview');
export const addQuestion=(id:string,label:string,parentId?:string|null)=>
  api<ProjectQuestion>('/projects/'+encodeURIComponent(id)+'/questions',json({label,parentId:parentId||null}));
export const updateQuestion=(id:string,qid:string,patch:{label?:string;status?:string;note?:string})=>
  api<ProjectQuestion>('/projects/'+encodeURIComponent(id)+'/questions/'+encodeURIComponent(qid),json(patch,'PATCH'));
export const deleteQuestion=(id:string,qid:string)=>
  api('/projects/'+encodeURIComponent(id)+'/questions/'+encodeURIComponent(qid),{method:'DELETE'});
export const attachRun=(id:string,explorationId:string,questionId?:string|null)=>
  api<Project>('/projects/'+encodeURIComponent(id)+'/runs',json({explorationId,questionId:questionId||null}));
export const detachRun=(id:string,explorationId:string)=>
  api<Project>('/projects/'+encodeURIComponent(id)+'/runs/'+encodeURIComponent(explorationId),{method:'DELETE'});
export const createDecision=(projectId:string,body:{title:string;options:{name:string;note?:string}[];criteria:Partial<DecisionCriterion>[]})=>
  api<Decision>('/projects/'+encodeURIComponent(projectId)+'/decisions',json(body));
export const updateDecision=(id:string,patch:Partial<Decision>)=>api<Decision>('/decisions/'+encodeURIComponent(id),json(patch,'PATCH'));
export const evaluateDecision=(id:string)=>api<DecisionEvaluation>('/decisions/'+encodeURIComponent(id)+'/evaluate',json({}));
export const deleteDecision=(id:string)=>api('/decisions/'+encodeURIComponent(id),{method:'DELETE'});
export const createArtifact=(projectId:string,kind:string)=>
  api<Artifact>('/projects/'+encodeURIComponent(projectId)+'/artifacts',json({kind}));
export const fetchArtifacts=()=>api<ArtifactSummary[]>('/artifacts');
export const fetchArtifact=(id:string)=>api<Artifact>('/artifacts/'+encodeURIComponent(id));
export const updateArtifact=(id:string,patch:{title?:string;sections?:ArtifactSection[]})=>
  api<Artifact>('/artifacts/'+encodeURIComponent(id),json(patch,'PATCH'));
export const deleteArtifact=(id:string)=>api('/artifacts/'+encodeURIComponent(id),{method:'DELETE'});
export const fetchPendingArtifacts=()=>api<PendingArtifact[]>('/artifacts/pending');
export const reviewArtifact=(id:string,body:{to:string;expectedVersion:number;reason?:string})=>
  api<Artifact>('/artifacts/'+encodeURIComponent(id)+'/review',json(body));
export const publishArtifact=(id:string,body:{idempotencyKey:string})=>
  api<{status:string;replayed?:boolean;artifact?:Artifact}>('/artifacts/'+encodeURIComponent(id)+'/publish',json(body));
export const fetchRadarHealth=()=>api<{radar:unknown}>('/radar/health');
export const fetchRadarHot=(limit=10)=>api<{items:unknown[];channel:string}>('/radar/hot?limit='+limit);
export const fetchQueue=()=>api<{stats:unknown;jobs:unknown[]}>('/queue');
export const fetchNotifications=()=>api<unknown[]>('/notifications');
export const fetchDeadNotifications=()=>api<unknown[]>('/notifications/dead');
export const resendNotification=(id:string)=>api<unknown>('/notifications/'+encodeURIComponent(id)+'/resend',json({}));
export const fetchReplay=(explorationId:string)=>api<Replay>('/explorations/'+encodeURIComponent(explorationId)+'/replay');
export const fetchExperienceSample=()=>api<ExperienceSample>('/experience/sample');
export const copyExperienceStructure=()=>api<{projectId:string;decisionId:string;note:string}>('/experience/copy',json({}));
export const fetchInsights=()=>api<InsightsOverview>('/insights/overview');
export const searchLocal=(q:string)=>api<LocalSearchResult>('/search/local?q='+encodeURIComponent(q));
export const quickCompare=(a:string,b:string,goal?:string)=>
  api<{project:Project;decisionId:string}>('/projects/quick-compare',json({a,b,goal}));
export const fetchWorks=()=>api<WorksOverview>('/works');
export const fetchGlossary=()=>api<GlossaryOverview>('/glossary');
export const compareStudies=(a:string,b:string)=>api<StudyCompare>('/studies/compare?a='+encodeURIComponent(a)+'&b='+encodeURIComponent(b));
export const fetchExplainer=(id:string)=>api<ExplainerCard>('/explorations/'+encodeURIComponent(id)+'/explainer');
export const fetchReviewQueue=()=>api<ReviewQueue>('/review/queue');
export const fetchBlockedDomains=()=>api<BlockedDomain[]>('/blocked-domains');
export const blockDomain=(domain:string)=>api<BlockedDomain[]>('/blocked-domains',json({domain}));
export const unblockDomain=(domain:string)=>api<{deleted:boolean}>('/blocked-domains/'+encodeURIComponent(domain),{method:'DELETE'});
export const fetchTermAliases=()=>api<TermAlias[]>('/term-aliases');
export const addTermAlias=(term:string,alias:string,lang?:string)=>api<TermAlias>('/term-aliases',json({term,alias,lang}));
export const removeTermAlias=(id:string)=>api<{deleted:boolean}>('/term-aliases/'+encodeURIComponent(id),{method:'DELETE'});
export const fetchRelatedResearch=()=>api<RelatedResearch>('/recommend/related');
export const fetchCrossPath=()=>api<CrossPath>('/learning/cross-path');
