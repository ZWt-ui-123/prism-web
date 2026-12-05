// 首页四动作 + 侧栏折叠的隔离浏览器检查。
import {chromium} from '@playwright/test';
import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,writeFileSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';
import {Store} from '../server/core.mjs';

mkdirSync('.cache',{recursive:true});mkdirSync('previews',{recursive:true});
const dir=mkdtempSync(resolve('.cache/home-'));
const dbPath=join(dir,'test.sqlite');
const seed=new Store(dbPath);
const seedText='预算有限时，先验证简单检索方案。';
seed.save('verify-home-key',{query:'先做 RAG 还是微调'},{
  mode:'live',query:'先做 RAG 还是微调',topicId:null,
  sources:[{id:'s1',title:'固定测试材料',text:seedText,url:'https://www.zhihu.com/question/1',author:'测试作者',scope:'snippet',kind:'zhihu_search',retrievedAt:new Date().toISOString(),language:'zh'}],
  claims:[{id:'c1',text:seedText,kind:'摘要摘录',condition:'预算有限',lens:'成本',review:'span_valid',evidence:{sourceId:'s1',start:0,end:seedText.length,quote:seedText}}],
  relations:[],concepts:['检索'],limitations:['摘要不是全文'],steps:[],
  retrieval:{plan:[{query:'先做 RAG 还是微调',intent:'核心问题',provider:'zhihu'}],completed:1,failures:[],rawCount:1,uniqueCount:1,duplicates:0,displayed:1,ranking:'RRF',maxRequests:1}
});
seed.close();
const port=Number(process.env.PRISM_TEST_PORT||4334),base=`http://127.0.0.1:${port}`;
const child=spawn(process.execPath,['server/index.mjs'],{
  env:{...process.env,PRISM_PORT:String(port),PRISM_DB:dbPath,ZHIHU_ACCESS_SECRET:'',PRISM_ANALYSIS_MODEL:''},
  stdio:['ignore','pipe','pipe']
});
let browser;const errors=[],checks=[];
function record(name){checks.push(name);console.log('PASS:',name);}
async function noOverflow(page,name){const over=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);assert.equal(over,false,name+' horizontal overflow');record(name+'无横向溢出');}

try{
  await new Promise((ok,fail)=>{const timer=setTimeout(()=>fail(Error('server launch timeout')),12000);child.once('exit',code=>{clearTimeout(timer);fail(Error('server exited '+code));});child.stdout.on('data',v=>{if(String(v).includes('Prism Web')){clearTimeout(timer);ok();}});});
  const choices=[process.env.PRISM_BROWSER,'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',join(process.env.LOCALAPPDATA||'','Google/Chrome/Application/chrome.exe')].filter(Boolean);
  const executablePath=choices.find(p=>existsSync(p));
  if(!executablePath)throw Error('No installed browser available. Set PRISM_BROWSER.');
  browser=await chromium.launch({executablePath,headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:1060},deviceScaleFactor:1,reducedMotion:'reduce'});
  page.on('pageerror',e=>errors.push(e.message));

  await page.goto(base);
  if(await page.locator('.landing').count())await page.locator('.l-nav-cta').click();
  await page.locator('.composer-input').waitFor();

  // 1) 首页四动作卡存在且互斥展开
  assert.equal(await page.locator('.tool-card').count(),4);
  await page.locator('.tool-card').nth(1).click();
  await page.locator('.tool-panel.open').waitFor();
  assert.equal(await page.locator('.tool-panel.open').count(),1,'同时只展开一个面板');
  record('首页四动作卡渲染且面板互斥展开');

  // 2) 证据体检：健康分 + 依据 + 可点统计 + 行动建议
  await page.locator('.insight-score-ring').waitFor();
  const score=Number(await page.locator('.insight-score-ring b').innerText());
  assert.ok(score>=0&&score<=100,'健康分应在 0-100');
  assert.equal(await page.locator('.insight-bar-row').count(),5);
  await page.locator('.insight-bar-toggle').first().click();
  assert.ok(await page.locator('.insight-basis').first().isVisible(),'分项应可展开查看评分依据');
  await page.locator('.insight-standards summary').click();
  assert.ok((await page.locator('.insight-standards-body').innerText()).includes('GRADE'),'标准区应引用方法学依据');
  assert.equal(await page.locator('.insight-mini button').count(),6,'统计徽章应为可点击按钮');
  await page.locator('.insight-mini button').first().click();
  await page.locator('.archive-page .archive-toolbar').waitFor();
  await page.locator('.sidebar').getByRole('button',{name:'开始',exact:true}).click();
  await page.locator('.tool-card').nth(1).click();
  await page.locator('.insight-action-row button').first().waitFor();
  assert.ok(await page.locator('.insight-action-row button').first().isVisible(),'建议应带可点击的行动按钮');
  record('证据体检：健康分、依据可查、统计可点、行动建议');

  // 3) 证据搜索：多词 AND + 高亮 + 过滤 + 直达出处
  await page.locator('.tool-card').nth(2).click();
  await page.getByLabel('证据搜索关键词').fill('预算');
  await page.getByRole('button',{name:/^搜索$/}).click();
  await page.locator('.result-row').first().waitFor();
  assert.ok(await page.locator('.result-row mark').first().isVisible(),'命中词应高亮');
  assert.ok(await page.locator('.search-history').isVisible(),'搜索历史应出现');
  await page.getByLabel('按视角过滤').selectOption({label:'成本'});
  assert.equal(await page.locator('.result-group').count(),1,'按视角过滤后仅保留主张组');
  await page.getByLabel('按视角过滤').selectOption('all');
  await page.locator('.result-row').first().click();
  await page.locator('.claim-card').first().waitFor();
  assert.ok((await page.locator('.workspace-heading h1').innerText()).includes('RAG'));
  record('证据搜索命中高亮、可过滤并一键打开出处');

  // 4) 接力研究：显示学习进度并一键恢复
  await page.locator('.sidebar').getByRole('button',{name:'开始',exact:true}).click();
  await page.locator('.tool-card').first().click();
  await page.locator('.resume-card').waitFor();
  await page.locator('.resume-progress').waitFor();
  await page.getByRole('button',{name:/继续研究/}).click();
  await page.locator('.claim-card').first().waitFor();
  record('接力研究显示学习进度并一键恢复工作状态');

  // 5) 快速对比立项：建立后直达决策页
  await page.locator('.sidebar').getByRole('button',{name:'开始',exact:true}).click();
  await page.locator('.tool-card').nth(3).click();
  await page.getByLabel('方案 A').fill('自建检索服务');
  await page.getByLabel('方案 B').fill('使用第三方 API');
  await page.getByLabel('对比目标（可选）').fill('为 5 人团队两周内上线');
  await page.getByRole('button',{name:/建立对比项目/}).click();
  await page.locator('.project-head h1').waitFor();
  assert.ok((await page.locator('.project-head h1').innerText()).includes('对比：'));
  await page.locator('.decision-matrix').waitFor();
  assert.ok((await page.locator('.decision-matrix thead').innerText()).includes('自建检索服务'));
  record('快速对比建立项目后直达决策页');

  // 6) 侧栏折叠：最近探索默认收起，组可折叠且记忆
  await page.locator('.sidebar').getByRole('button',{name:'开始',exact:true}).click();
  const recentBody=page.locator('#nav-group-recent');
  assert.equal(await recentBody.getAttribute('data-collapsed'),'true','最近探索默认收起');
  await page.locator('.sidebar-recent .nav-group-toggle').click();
  assert.equal(await recentBody.getAttribute('data-collapsed'),'false');
  const firstGroup=page.locator('.sidebar-scroll .nav-group').first();
  const wsBody=firstGroup.locator('.nav-group-body');
  await page.locator('.sidebar-scroll .nav-group-toggle').first().click();
  assert.equal(await wsBody.getAttribute('data-collapsed'),'true');
  await page.reload();
  if(await page.locator('.landing').count())await page.locator('.l-nav-cta').click();
  await page.locator('.sidebar').waitFor();
  assert.equal(await page.locator('.sidebar-scroll .nav-group').first().locator('.nav-group-body').getAttribute('data-collapsed'),'true','折叠状态刷新后保持');
  await page.locator('.sidebar-scroll .nav-group-toggle').first().click();
  assert.equal(await page.locator('.sidebar-scroll .nav-group').first().locator('.nav-group-body').getAttribute('data-collapsed'),'false');
  record('侧栏三组与最近探索可折叠且状态持久化');

  // 7) 命令面板：⌘/Ctrl+K 打开，搜索后回车跳转
  await page.keyboard.press('Control+KeyK');
  await page.locator('.cmdk-input input').waitFor();
  await page.locator('.cmdk-input input').fill('知乎');
  await page.keyboard.press('Enter');
  await page.locator('.caps-page').waitFor();
  record('命令面板可打开、搜索并跳转');
  await page.locator('.sidebar').getByRole('button',{name:'开始',exact:true}).click();

  await page.screenshot({path:'previews/home-tools.png',fullPage:true,animations:'disabled'});
  await noOverflow(page,'桌面首页（含面板）');
  await page.setViewportSize({width:390,height:844});
  await page.waitForTimeout(300);
  await noOverflow(page,'手机首页');

  assert.deepEqual(errors,[]);
  record('无浏览器运行时异常');
  writeFileSync('previews/home-checks.json',JSON.stringify({checks,errors,browser:executablePath,isolatedDB:true},null,2));
  console.log(`All ${checks.length} home browser checks passed.`);
}finally{
  if(browser)await browser.close();
  child.kill();
}
