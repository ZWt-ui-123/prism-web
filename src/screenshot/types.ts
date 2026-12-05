export type OcrWord={text:string;confidence:number;bbox:{x0:number;y0:number;x1:number;y1:number}};
export type CustodyStep={step:string;detail:string;hash:string;createdAt:string};
export type EvidenceVersion={id:number;text:string;text_hash:string;label:string;diff:DiffResult|null;created_at:string};
export type ScreenshotEvidence={
  id:string;title:string;text:string;rawText:string;status:string;sourceType:string;
  author:string;urlRef:string;capturedAt:string;ocrEngine:string;ocrConfidence:number|null;
  userConfirmed:boolean;phash:string;textHash:string;condition:string;
  meta:Record<string,unknown>;createdAt:string;updatedAt:string;
  custody?:CustodyStep[];versions?:EvidenceVersion[];
};
export type DiffResult={added:string[];removed:string[];commonCount:number;similarity:number;changed:number};
export type Freshness={sensitive:boolean;markers:string[];ageDays:number|null;status:string;note:string};
export type CommentNode={id:string;author:string;text:string;likes:number;parentId:string|null;kind:string};
export type Mediation={conditionA:string;conditionB:string;aligned:boolean;verdict:string;explanation:string};
export type Redaction={redacted:string;hits:{kind:string;length:number}[];note:string};
export type Uncertainty={endToEnd:number;trail:{stage:string;value:number}[];note:string};
export type CostEstimate={chars:number;inputTokens:number;outputTokens:number;totalTokens:number;estSeconds:number;note:string};
export type StreamParams={heartbeatInterval:number;firstByteDelay:number;idleThreshold:number;totalCap:number;tokenSpeed:number;stallMs:number;gatewayCut:boolean;maxRetries:number;adaptiveHeartbeat:boolean};
export type VerifiablePack={format:string;version:number;id:string;title:string;text:string;textHash:string;[k:string]:unknown};