export type Source={id:string;title:string;text:string;url:string|null;author:string;scope:string;kind:string;retrievedAt:string;language:string;authority?:boolean;votes?:number|null};
export type SourceWithResearch=Source&{explorationId:string;explorationQuery:string;domain?:string};

// 任务持久化 / 创作趋势 / 冲突笔记 / 学习测验
export type ToolTask={id:string;kind:'pdf'|'ppt';created_at:string;last_status:string|null;payload?:{resourceUrl?:string;numPages?:number;fileId?:string}};
export type CreatorSnapshot={id:number;createdAt:string;payload:Record<string,unknown>};
export type CompareNote={id:number;left_id:string;right_id:string;question:string;answer:string;created_at:string};
export type QuizItem={id:string;kind:'condition'|'blank'|'reflect';prompt:string;answer:string;note:string};
export type Quiz={items:QuizItem[];disclaimer:string};
export type RetrievalBranch={query:string;intent:string;provider:'zhihu'|'global'};
export type KnowledgeDraft={markdown:string;suggestedName:string};
export type KnowledgeArchive={id:number;exploration_id:string;doc_name:string;created_at:string};
export type Claim={id:string;text:string;kind:string;condition:string;lens:string;review:string;evidence:{sourceId:string;start:number;end:number;quote:string}};
export type Exploration={id:string;mode:'demo'|'live';query:string;topicId:string|null;createdAt:string;sources:Source[];claims:Claim[];relations:{id:string;a:string;b:string;type:string;reason:string}[];concepts:string[];limitations:string[];steps:{name:string;detail:string}[];retrieval?:{plan:{query:string;intent:string;provider:string}[];completed:number;failures:{intent:string;error:string}[];rawCount:number;uniqueCount:number;duplicates:number;displayed:number;displayLimit?:number;ranking:string;maxRequests:number;stopReason?:string|null;questionMode?:boolean;sort?:string;emptyReasons?:string[];qualityFiltered?:{total:number;too_short:number;promotional:number;flamebait:number};authorityCount?:number;votedCount?:number;independence?:{independent:number;authorCount:number;groups:{domain:string;count:number;authors:string[]}[];note:string}};analysis?:{requested:boolean;status:string;model:string|null;error:string|null}};
export type ArchiveItem={id:string;query:string;mode:'demo'|'live';createdAt:string;count:number};
// 四层真实状态：本地服务 / 凭证 / 检索能力 / 分析能力
export type QuotaHealth={
  mode:'memory'|'redis';shared:boolean;connected:boolean|null;
  failMode:'fail_closed'|'local';fallbackActive:boolean;
  lastError:string|null;note:string;target?:string|null;
};

export type Health={
  ok:boolean;status?:'ok'|'degraded'|'unhealthy';
  quota?:QuotaHealth;
  radar?:unknown;queue?:unknown;notifications?:{dead:number};
  localService:{running:boolean;host:string;port:number};
  credential:{configured:boolean};
  analysis:{model:string|null;ready:boolean};
  dataSource:string;
  checkedAt:string;
};

export type Capability={id:string;name:string;remaining:number;total:number;available:boolean};

export type Capabilities={
  localService:{ok:boolean;service:string};
  credential:{configured:boolean;verifiedAt:string|null;error?:string;latencyMs?:number};
  apis:Capability[];
  search?:Capability|null;
  globalSearch?:Capability|null;
  hotList?:Capability|null;
  zhida?:Capability|null;
  answered?:Capability|null;
  checkedAt:string;
};

// F01 意图澄清
export type IntentResult={
  primary:{type:string;label:string;score:number};
  candidates:{type:string;label:string;score:number}[];
  clarifyingQuestions:string[];
};

// F02 问题分解
export type DecompositionNode={id:string;label:string;type:string;children:DecompositionNode[]};
export type DecompositionResult={nodes:DecompositionNode[];totalQuestions:number};

// F03 条件维度
export type ConditionDimension={id:string;label:string;options:string[]};

// F04 检索计划
export type RetrievalPlan={plan:{query:string;intent:string;provider:string}[]};

// F17 薄弱主张
export type WeakClaim=Claim&{warnings:string[];weakScore:number};

// F18 共识与未决
export type ConsensusPoint={type:string;text:string;claims:string[];strength?:number};
export type UnresolvedPoint={type:string;text:string;claims:string[]};
export type ConsensusResult={
  consensus:ConsensusPoint[];
  unresolved:UnresolvedPoint[];
  summary:{consensusCount:number;unresolvedCount:number;totalConditions:number};
};

// F22 敏感性分析
export type SensitivityCluster={
  sourceId:string;sourceTitle:string;claimCount:number;
  affectedRelationCount:number;bridgingRelations:number;
  severity:'high'|'medium'|'low';detail:string;
};
export type SensitivityResult={
  clusters:SensitivityCluster[];mostCritical:SensitivityCluster|null;disclaimer:string;
};

// F24 价值权衡
export type ValueDimension={id:string;label:string;desc:string};
export type ValueScore={weight:number;coverage:number;relevance:number};
export type ValueTradeoffResult={
  applicable:boolean;scores:Record<string,ValueScore>;message:string;disclaimer:string;
};

// F28 热点拆解
// 热榜：仅平台真实返回字段，无编造热度分与预设视角
export type HotTopic={
  id:string;rank:number;title:string;summary:string;
  url:string|null;thumbnail:string|null;retrievedAt:string;source:string;
};

export type HotTopicDetail=HotTopic&{
  question?:string;
  materials?:{id:string;title:string;text:string;author:string;url:string|null;retrievedAt:string}[];
  claims?:Claim[];
  coverage?:{
    answered:boolean;rawCount?:number;uniqueCount?:number;displayed?:number;
    stopReason?:string;failures?:{intent:string;error:string}[];
  };
  note:string;
};

/* ═══ 知乎开放平台扩展能力 ═══ */

// 直答：快速综合回答，不等于原始材料
export type ZhidaResult={
  id:string|null;model:string;answer:string;reasoning:string|null;
  finishReason:string|null;retrievedAt:string;note:string;
};

// 问题推荐：mode=profile 走本人画像，mode=topic 走主题
export type RecommendedQuestion={id:string;title:string;url:string|null;mode:'profile'|'topic'};

// 知识库
export type KnowledgeBase={
  id:string;name:string;relation:string;isDefault:boolean;
  visibility:string;contentCount:number;updatedAt:string|null;description:string;
};
export type KnowledgeItem={
  id:string;type:string;title:string;summary:string;
  originUrl:string|null;createdAt?:number|null;updatedAt:string|number|null;
};
export type KnowledgeItemsPage={
  items:KnowledgeItem[];total:number;hasMore:boolean;nextCursor:string|null;
};
// 检索按文档返回：Content 是同一文档命中的有序原文片段
export type KnowledgeSearchItem={
  docName:string;baseId:string;contentId:string|null;
  originUrl:string|null;segments:string[];
};
export type KnowledgeSearchResult={
  query:string;items:KnowledgeSearchItem[];count:number;note:string;
};
export type KnowledgeUploadResult={
  baseId:string;contentId:string;fileName:string;fileSize:number;
  title:string;abstract:string;originUrl:string|null;note:string;
};

/* ── 内容工具：PDF 解析 / PPT 生成 ── */
export type UploadedFile={fileId:string;note:string};
export type TaskCreated={taskId:string;status:string};
export type TaskResultInfo={url:string|null;summary?:string;expiresAt:number|null};
export type TaskErrorInfo={code:string;message:string};
export type ToolTaskStatus={
  taskId:string;status:'pending'|'running'|'succeeded'|'failed'|'unknown'|string;
  progress:number;result:TaskResultInfo|null;error:TaskErrorInfo|null;note:string;
};

/* ── 本人用户数据（不传 OAuth 即本人） ── */
export type PageInfo={IsEnd?:boolean;Totals?:number;NextOffset?:string}|null;
export type UserContentItem={
  type:string;url:string|null;createdAt:number|null;likeCount:number;
  commentCount:number;favoriteCount:number;title:string;summary:string;
};
export type UserContentsPage={items:UserContentItem[];paging:PageInfo};
export type FolloweeItem={
  name:string;token:string;url:string|null;avatar:string|null;
  headline:string;gender:number;followerCount:number;
};
export type FolloweePage={items:FolloweeItem[];paging:PageInfo};
export type CollectionItem={
  type:string;url:string|null;createdAt:number|null;favTime:number|null;
  likeCount:number;commentCount:number;favoriteCount:number;
  title:string;summary:string;
  favlists:{title:string;url:string|null}[];
  author:{name:string;url:string|null;headline:string}|null;
};
export type CollectionPage={items:CollectionItem[]};
export type FavlistItem={token:string;url:string|null;title:string;description:string;isPublic:boolean};
export type FavlistContentsPage={
  items:{type:string;url:string|null;favTime:number|null;title:string;summary:string}[];
  paging:PageInfo;
};

// 创作能力（仅当前凭证所属账号）
export type CreatorStats=Record<string,unknown>&{ContentType?:string};
export type CreatorContent={type:string;token:string;url:string|null;title:string;body:string};
export type CreatorComment={id:string;content:string;createdAt:string|null;likeCount:number;children:number};
export type CreatorComments={items:CreatorComment[];paging:unknown};

// OAuth
export type OAuthUser={
  uid:string|null;hashId:string|null;fullname:string;gender:string;
  headline:string;description:string;avatar:string|null;url:string|null;
  email:string;phone:string;
};
export type OAuthStatus={
  configured:boolean;appId:string|null;redirect:string|null;
  loggedIn:boolean;user:OAuthUser|null;expiresAt:string|null;note:string;
};

// F29 用户兴趣
export type Interest={id:string;topic:string;goal:string;addedAt:string;active:boolean};

// F32 学习图谱
export type DagNode={id:string;label:string;type:string;mastery:string};
export type DagEdge={from:string;to:string;type:string};
export type LearningDag={nodes:DagNode[];edges:DagEdge[];hasCycle:boolean;learningOrder:string[];disclaimer:string};

// F33 学习路线
export type LearningStep={
  order:number;conceptId:string;concept:string;type:string;
  estimatedMinutes:number;activities:string[];checkQuestion:string;completionCriteria:string;
};
export type LearningPath={
  steps:LearningStep[];totalEstimatedMinutes:number;
  adaptations:{timeBudget:string;level:string;goal:string;note:string};disclaimer:string;
};

// F36 间隔复习
export type ReviewItem={
  id:string;concept:string;explorationId:string;createdAt:string;
  nextReview:string;interval:number;easeFactor:number;reviewCount:number;status:string;
};
export type ErrorLogEntry={itemId:string;concept:string;timestamp:string;quality:number;note:string};

// F37 认知变更日志
export type ChangeLogEntry={
  id:string;explorationId:string;changeType:string;
  details:Record<string,unknown>;timestamp:string;impact:string;
};
export type ChangeLogSummary={total:number;byType:Record<string,number>;latest:ChangeLogEntry[]};

// F42 来源争议
export type Dispute={
  id:string;sourceId:string;claimId:string;type:string;
  description:string;reportedAt:string;status:string;resolution:string|null;resolvedAt?:string;
};

/* ═══ 旗舰版：项目工作空间 · 决策实验室 · 成果工作室 · 回放 · 体验空间 ═══ */

export type ProjectQuestionStatus='open'|'in_progress'|'answered'|'parked';
export type ProjectQuestion={id:string;parentId:string|null;label:string;status:ProjectQuestionStatus;note:string;createdAt:string};
export type ProjectRun={explorationId:string;questionId:string|null;addedAt:string;query?:string;mode?:string|null;claimCount?:number;sourceCount?:number};
export type DecisionCell={value:number|null;note:string;evidence:{explorationId:string;claimId:string;quote:string}|null};
export type DecisionOption={id:string;name:string;note:string;scores:Record<string,DecisionCell>};
export type DecisionCriterion={
  id:string;name:string;kind:'hard'|'preference';direction:'higher'|'lower';
  weight:number;unit:string;threshold:number|null;min:number|null;max:number|null;
};
export type Decision={
  id:string;projectId:string;title:string;options:DecisionOption[];criteria:DecisionCriterion[];
  createdAt:string;updatedAt:string;note?:string;decision?:string;
};
export type DecisionRow={
  optionId:string;name:string;score:number|null;coverage:number;knownWeight:number;totalWeight:number;
  unknownCriteria:number;blocked:{type:'unknown'|'failed';criterion:string;detail:string}|null;
  cells:{criterionId:string;value:number|null;normalized:number|null;contribution:number|null}[];
  rank?:number;
};
export type DecisionEvaluation={
  rows:DecisionRow[];ranking:DecisionRow[];winner:DecisionRow|null;gap:number|null;
  unverified:DecisionRow[];excluded:DecisionRow[];
  flips:{criterionId:string;criterion:string;factor:number;detail:string}[];
  weights:{id:string;name:string;weight:number;direction:string;unit:string}[];
  disclaimer:string;
};
export type ArtifactSection={id:string;heading:string;body:string;note?:string};
export type ArtifactCitation={
  n:number;claimId:string;explorationId:string;text:string;condition:string;quote:string;
  source:{title?:string;url?:string|null;author?:string}|null;
};
export type ArtifactReviewEvent={from:string;to:string;at:string;actor:string;reason?:string};
export type ArtifactReview={
  status:'draft'|'pending'|'approved'|'rejected'|'published';
  version:number;updatedAt:string;actor:string|null;reason:string;history:ArtifactReviewEvent[];
};
export type ArtifactProvenance={draftedBy:string;reviewedBy:string|null;verification?:string};
export type Artifact={
  id:string;projectId:string;kind:string;title:string;
  sections:ArtifactSection[];citations:ArtifactCitation[];
  note:string;generatedAt?:string;createdAt?:string;updatedAt?:string;
  review?:ArtifactReview;provenance?:ArtifactProvenance;
};
export type PendingArtifact={id:string;projectId:string;title:string;kind:string;status:string;version:number;reviewedBy:string|null;updatedAt:string};
export type ArtifactSummary={
  id:string;projectId:string;kind:string;title:string;projectTitle:string;
  sections:number;citations:number;updatedAt:string;
};
export type ProjectActivity={kind:string;detail:string;at:string};
export type Project={
  id:string;title:string;goal:string;scope:string;stage:string;templateId:string|null;sample:boolean;
  createdAt:string;updatedAt:string;
  questions:ProjectQuestion[];runs:ProjectRun[];decisions:Decision[];
  artifacts:{id:string;kind:string;title:string;updatedAt:string}[];
  activity:ProjectActivity[];
  counts?:{questions:number;openQuestions:number;runs:number;decisions:number;artifacts:number};
};
export type ProjectOverview={
  project:Project;
  evidence:{
    runCount:number;sourceCount:number;claimCount:number;conditionKnown:number;conditionUnknown:number;
    relationCount:number;independentDomains:number;linksMissing:number;failedBranches:number;
  };
  known:{claimId:string;explorationId:string;text:string;condition:string}[];
  unknown:{claimId:string;explorationId:string;text:string}[];
  next:{kind:string;text:string}[];
  stageHint:string;
};
export type ProjectTemplate={
  id:string;name:string;task:string;audience:string;artifactKind:string;
  inputs:string[];steps:string[];deliverables:string[];methods:string[];acceptance:string[];
  questions:string[];
  criteria:{name:string;unit?:string;direction:'higher'|'lower';kind:'hard'|'preference';weight:number}[];
};
export type ReplayEvent={title:string;detail:string;status?:string;seq?:number};
export type ReplayPhase={name:string;events:ReplayEvent[]};
export type Replay={
  explorationId:string;query:string;mode:string;recordedAt:string;derivedFrom:string;note:string;
  phases:ReplayPhase[];
  totals:{phases:number;events:number;claims:number;sources:number;failures:number};
};
export type ExperienceSample={
  sample:boolean;kind:string;badge:string;note:string;
  steps:{id:number;title:string;detail:string}[];
  project:Project;exploration:Exploration;decision:Decision;
  decisionResult:DecisionEvaluation;artifact:Artifact;
};

/* ═══ 首页增强：体检 / 证据搜索 / 快速对比 ═══ */
export type InsightSuggestion={text:string;label?:string;action?:string};
export type InsightDimension={label:string;value:number;basis:string};
export type InsightStandard={name:string;basis:string;usage:string};
export type InsightsOverview={
  researchCount:number;sourceCount:number;claimCount:number;
  uniqueDomains:number;conditionUnknown:number;conditionUnknownRate:number;
  duplicatesRemoved:number;failedBranches:number;
  averageSourcesPerResearch:number;
  score:number;grade:string;scoreNote:string;
  dimensions:InsightDimension[];standards:InsightStandard[];
  suggestions:InsightSuggestion[];note:string;
};
export type LocalSearchClaim={explorationId:string;query:string;claimId:string;text:string;condition:string;lens:string};
export type LocalSearchSource={explorationId:string;query:string;sourceId:string;title:string;author:string;url:string|null};
export type LocalSearchResult={
  query:string;terms:string[];expandedTerms:{word:string;variants:string[]}[];scannedResearch:number;total:number;
  claims:LocalSearchClaim[];sources:LocalSearchSource[];lenses:string[];truncated:boolean;note:string;
};
/* ═══ 研究成果库：整理过的研究才算成果 ═══ */
export type WorkItem={
  id:string;query:string;researchedAt:string;
  progress:{done:number;total:number};
  archives:number;notes:number;projects:number;artifacts:number;
  claimCount:number;sourceCount:number;workTypes:string[];
};
export type WorksOverview={items:WorkItem[];total:number;scanned:number;note:string};
/* ═══ 三方向拓展：概念索引 / 关注主题 / 信息过滤 / 学习队列 ═══ */
export type GlossaryEntry={term:string;count:number;studies:number;languages:string[];related:{term:string;count:number}[]};
export type GlossaryOverview={items:GlossaryEntry[];total:number;scanned:number;note:string};
export type ReviewQueueItem={id:string;query:string;done:number;total:number;missing:string[];claimCount:number};
export type ReviewQueue={items:ReviewQueueItem[];note:string};
/* ═══ 两次研究对照 ═══ */
export type StudyCompareSide={id:string;query:string;createdAt:string;claimCount:number;sourceCount:number};
export type StudyCompare={
  a:StudyCompareSide;b:StudyCompareSide;
  sharedDomains:string[];onlyA:string[];onlyB:string[];
  continued:{text:string;conditionA:string;conditionB:string;changed:boolean}[];
  onlyInA:string[];onlyInB:string[];
  conditionShared:number;summary:string;note:string;
};
export type BlockedDomain={domain:string;created_at:string};
/* ═══ 科普拆解卡 ═══ */
export type ExplainerItem={text:string;claimId?:string;sourceId?:string|null;title?:string;url?:string|null};
export type ExplainerSection={id:string;title:string;items:ExplainerItem[]};
export type ExplainerCard={explorationId:string;query:string;generatedAt:string;method:string;sections:ExplainerSection[];note:string};
/* ═══ 术语别名（跨语言检索扩展） ═══ */
export type TermAlias={id:string;term:string;alias:string;lang:string;created_at:string};
/* ═══ 个性化推荐 / 跨研究学习顺序 ═══ */
export type RelatedResearch={items:{id:string;query:string;createdAt:string;hits:string[];claimCount:number}[];interests:string[];note:string};
export type CrossPathStep={explorationId:string;query:string;selfDone:number;reason:string};
export type CrossPath={steps:CrossPathStep[];note:string};
