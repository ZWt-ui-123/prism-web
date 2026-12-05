// 为 API 冒烟测试准备一个临时数据库：写入一条固定测试研究（不来自在线接口）。
import {Store} from '../server/core.mjs';
import {existsSync,unlinkSync,mkdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';

const target=process.argv[2];
if(!target){console.error('usage: node scripts/seed-smoke-db.mjs <db-path>');process.exit(1);}
const dbPath=resolve(target);
mkdirSync(dirname(dbPath),{recursive:true});
for(const suffix of ['','-wal','-shm']){const file=dbPath+suffix;if(existsSync(file))unlinkSync(file);}

const store=new Store(dbPath);
const text='预算有限时，先验证简单检索方案。';
const saved=store.save('smoke-key',{query:'先做 RAG 还是微调'},{
  mode:'live',query:'先做 RAG 还是微调',topicId:null,
  sources:[{id:'s1',title:'固定测试材料',text,url:'https://www.zhihu.com/question/1',author:'测试作者',scope:'snippet',kind:'zhihu_search',retrievedAt:new Date().toISOString(),language:'zh'}],
  claims:[{id:'c1',text,kind:'摘要摘录',condition:'预算有限',lens:'成本',review:'span_valid',evidence:{sourceId:'s1',start:0,end:text.length,quote:text}}],
  relations:[],concepts:['检索'],limitations:['摘要不是全文'],steps:[],
  retrieval:{plan:[{query:'先做 RAG 还是微调',intent:'核心问题',provider:'zhihu'}],completed:1,failures:[],rawCount:1,uniqueCount:1,duplicates:0,displayed:1,ranking:'RRF',maxRequests:1}
});
// 学习三步自检全部完成 → 这条记录在「研究成果」库里可见
for(const task of ['task-1','task-2','task-3'])store.setProgress(saved.id,task,true);
store.close();
console.log(dbPath);
