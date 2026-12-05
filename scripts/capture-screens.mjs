// 为介绍页（Landing）截取产品界面图：隔离临时数据库、空密钥、不联网。
// 输出到 public/screens/，随构建进入 dist，由本机服务直接提供。
import {chromium} from '@playwright/test';
import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';

mkdirSync('.cache',{recursive:true});mkdirSync('public/screens',{recursive:true});
const dir=mkdtempSync(resolve('.cache/screens-'));
const dbPath=join(dir,'screens.sqlite');
const port=Number(process.env.PRISM_TEST_PORT||4333),base=`http://127.0.0.1:${port}`;
// 预置一条固定测试研究，保证工作台/回放有真实记录可展示
import {Store} from '../server/core.mjs';
const seed=new Store(dbPath);
const seedText='预算有限时，先验证简单检索方案。';
seed.save('capture-key',{query:'先做 RAG 还是微调'},{
  mode:'live',query:'先做 RAG 还是微调',topicId:null,
  sources:[{id:'s1',title:'固定测试材料',text:seedText,url:'https://www.zhihu.com/question/1',author:'测试作者',scope:'snippet',kind:'zhihu_search',retrievedAt:new Date().toISOString(),language:'zh'}],
  claims:[{id:'c1',text:seedText,kind:'摘要摘录',condition:'预算有限',lens:'成本',review:'span_valid',evidence:{sourceId:'s1',start:0,end:seedText.length,quote:seedText}}],
  relations:[],concepts:['检索'],limitations:['摘要不是全文'],steps:[],
  retrieval:{plan:[{query:'先做 RAG 还是微调',intent:'核心问题',provider:'zhihu'}],completed:1,failures:[],rawCount:1,uniqueCount:1,duplicates:0,displayed:1,ranking:'RRF',maxRequests:1}
});
seed.close();
const child=spawn(process.execPath,['server/index.mjs'],{
  env:{...process.env,PRISM_PORT:String(port),PRISM_DB:dbPath,ZHIHU_ACCESS_SECRET:'',PRISM_ANALYSIS_MODEL:''},
  stdio:['ignore','pipe','pipe']
});
let browser;
try{
  await new Promise((ok,fail)=>{const timer=setTimeout(()=>fail(Error('server launch timeout')),12000);child.once('exit',code=>{clearTimeout(timer);fail(Error('server exited '+code));});child.stdout.on('data',v=>{if(String(v).includes('Prism Web')){clearTimeout(timer);ok();}});});
  const choices=[process.env.PRISM_BROWSER,'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',join(process.env.LOCALAPPDATA||'','Google/Chrome/Application/chrome.exe')].filter(Boolean);
  const executablePath=choices.find(p=>existsSync(p));
  if(!executablePath)throw Error('No installed browser available. Set PRISM_BROWSER.');
  browser=await chromium.launch({executablePath,headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1,reducedMotion:'reduce'});
  await page.goto(base);
  if(await page.locator('.landing').count())await page.locator('.l-nav-cta').click();
  await page.locator('.composer-input').waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({path:'public/screens/home.jpg',type:'jpeg',quality:85,animations:'disabled'});
  console.log('shot home');

  await page.locator('.sidebar').getByRole('button',{name:'研究项目',exact:true}).click();
  await page.getByRole('button',{name:'新建项目'}).click();
  await page.locator('.start-modes').getByRole('tab',{name:/从模板开始/}).click();
  await page.locator('.template-main').filter({hasText:'技术选型包'}).click();
  await page.getByRole('button',{name:/创建项目/}).click();
  await page.locator('.project-head h1').waitFor();
  await page.locator('.project-tabs').getByRole('tab',{name:/决策/}).click();
  await page.locator('.decision-matrix').waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({path:'public/screens/decision.jpg',type:'jpeg',quality:85,animations:'disabled'});
  console.log('shot decision');

  await page.locator('.sidebar').getByRole('button',{name:'检索与材料',exact:true}).click();
  await page.locator('.archive-main').first().click();
  await page.locator('.claim-card').first().waitFor();
  // 等提示条自动消失，避免截图中出现残留 toast
  await page.waitForTimeout(4800);
  await page.screenshot({path:'public/screens/workspace.jpg',type:'jpeg',quality:85,animations:'disabled'});
  console.log('shot workspace');

  await page.locator('.sidebar').getByRole('button',{name:'检索与材料',exact:true}).click();
  await page.locator('.archive-main').first().click();
  await page.locator('.claim-card').first().waitFor();
  await page.getByRole('button',{name:/^回放$/}).click();
  await page.locator('.replay-stage').waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({path:'public/screens/replay.jpg',type:'jpeg',quality:85,animations:'disabled'});
  console.log('shot replay');

  await page.locator('.sidebar').getByRole('button',{name:'新手指引',exact:true}).click();
  await page.locator('.experience-steps').waitFor();
  await page.locator('.experience-steps button').nth(3).click();
  await page.locator('.exp-matrix').waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({path:'public/screens/experience.jpg',type:'jpeg',quality:85,animations:'disabled'});
  console.log('shot experience');

  assert.ok(existsSync('public/screens/home.jpg'));
  console.log('All landing screenshots captured.');
}finally{
  if(browser)await browser.close();
  child.kill();
}
