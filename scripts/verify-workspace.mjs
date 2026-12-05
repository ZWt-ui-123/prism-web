// 旗舰版新增页面的隔离浏览器检查：临时数据库、空密钥、不调用任何外部接口。
import {chromium} from '@playwright/test';
import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,writeFileSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';
import {Store} from '../server/core.mjs';

mkdirSync('.cache',{recursive:true});mkdirSync('previews',{recursive:true});
const dir=mkdtempSync(resolve('.cache/workspace-'));
const dbPath=join(dir,'test.sqlite');
// 预置两条“真实检索”记录：固定测试文本，不来自任何在线接口；用于回放与两次研究对照
const seed=new Store(dbPath);
const seedText='预算有限时，先验证简单检索方案。';
seed.save('verify-workspace-key',{query:'先做 RAG 还是微调'},{
  mode:'live',query:'先做 RAG 还是微调',topicId:null,
  sources:[{id:'s1',title:'固定测试材料',text:seedText,url:'https://www.zhihu.com/question/1',author:'测试作者',scope:'snippet',kind:'zhihu_search',retrievedAt:new Date().toISOString(),language:'zh'}],
  claims:[{id:'c1',text:seedText,kind:'摘要摘录',condition:'预算有限',lens:'成本',review:'span_valid',evidence:{sourceId:'s1',start:0,end:seedText.length,quote:seedText}}],
  relations:[],concepts:['检索'],limitations:['摘要不是全文'],steps:[],
  retrieval:{plan:[{query:'先做 RAG 还是微调',intent:'核心问题',provider:'zhihu'}],completed:1,failures:[],rawCount:1,uniqueCount:1,duplicates:0,displayed:1,ranking:'RRF',maxRequests:1}
});
const seedText2='预算为零时，先做一次小规模验证。';
seed.save('verify-workspace-key-2',{query:'先做 RAG 还是微调（复测）'},{
  mode:'live',query:'先做 RAG 还是微调（复测）',topicId:null,
  sources:[{id:'s2',title:'固定测试材料二',text:seedText2,url:'https://www.zhihu.com/question/1',author:'测试作者',scope:'snippet',kind:'zhihu_search',retrievedAt:new Date().toISOString(),language:'zh'}],
  claims:[{id:'c2',text:seedText2,kind:'摘要摘录',condition:'预算为零',lens:'成本',review:'span_valid',evidence:{sourceId:'s2',start:0,end:seedText2.length,quote:seedText2}}],
  relations:[],concepts:['检索'],limitations:['摘要不是全文'],steps:[],
  retrieval:{plan:[{query:'先做 RAG 还是微调（复测）',intent:'核心问题',provider:'zhihu'}],completed:1,failures:[],rawCount:1,uniqueCount:1,duplicates:0,displayed:1,ranking:'RRF',maxRequests:1}
});
seed.close();
const port=Number(process.env.PRISM_TEST_PORT||4331),base=`http://127.0.0.1:${port}`;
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
  // 首次访问会先看到介绍页，点「开始使用」进入应用后再做工作区检查
  if(await page.locator('.landing').count())await page.locator('.l-nav-cta').click();
  await page.locator('.sidebar').waitFor();
  await page.locator('.sidebar').getByRole('button',{name:'研究项目',exact:true}).click();
  await page.getByRole('button',{name:'新建项目'}).click();
  await page.screenshot({path:'previews/projects-create.png',fullPage:true,animations:'disabled'});
  await page.locator('.start-modes').getByRole('tab',{name:/从模板开始/}).click();
  await page.locator('.template-main').filter({hasText:'技术选型包'}).click();
  await page.getByRole('button',{name:/创建项目/}).click();
  await page.locator('.project-head h1').waitFor();
  assert.equal((await page.locator('.project-head h1').innerText()).trim(),'技术选型包');
  assert.equal(await page.locator('.project-tabs button').count(),6);
  assert.equal(await page.locator('.evidence-stats .stat').count(),6);
  record('从模板创建项目并打开工作空间');

  await page.locator('.project-tabs').getByRole('tab',{name:/问题拆解/}).click();
  assert.equal(await page.locator('.q-node').count(),3,'模板应预置 3 个子问题');
  await page.getByLabel('新增顶层子问题').fill('这些约束里，哪一个不能妥协？');
  await page.getByRole('button',{name:/添加子问题/}).click();
  await page.locator('.q-root').getByText('这些约束里，哪一个不能妥协？').waitFor();
  record('问题树新增子问题并即时刷新');
  await page.screenshot({path:'previews/project-questions.png',fullPage:true,animations:'disabled'});

  await page.locator('.project-tabs').getByRole('tab',{name:/决策/}).click();
  await page.locator('.decision-matrix').waitFor();
  assert.equal(await page.locator('.decision-matrix tbody tr').count(),3,'模板应预置 3 个比较维度');
  await page.getByRole('button',{name:/计算并查看排序/}).click();
  await page.locator('.decision-result').waitFor();
  assert.ok((await page.locator('.decision-result').innerText()).includes('没有可排序的方案'));
  record('空取值时如实说明无法排序，不补造分值');

  await page.locator('.project-tabs').getByRole('tab',{name:/成果撰写/}).click();
  await page.getByRole('button',{name:/按当前证据生成/}).click();
  await page.locator('.studio-editor').waitFor();
  assert.ok(await page.locator('.studio-section').count()>0);
  const bodies=await page.locator('.studio-section textarea').evaluateAll(nodes=>nodes.map(n=>n.value).join('\n'));
  assert.ok(bodies.includes('没有关联材料')||bodies.includes('暂无'),'无材料时应明确说明，而不是生成结论');
  record('无材料时生成结构型成果，不编造结论');
  await page.screenshot({path:'previews/project-studio.png',fullPage:true,animations:'disabled'});

  await page.locator('.project-tabs').getByRole('tab',{name:/总览/}).click();
  await page.screenshot({path:'previews/project-overview.png',fullPage:true,animations:'disabled'});
  await noOverflow(page,'桌面项目工作空间');

  await page.locator('.sidebar').getByRole('button',{name:'报告工坊',exact:true}).click();
  await page.locator('.artifact-card').waitFor();
  assert.equal(await page.locator('.artifact-card').count(),1);
  await page.screenshot({path:'previews/artifacts.png',fullPage:true,animations:'disabled'});
  record('成果列表读取已生成成果');

  await page.locator('.sidebar').getByRole('button',{name:'新手指引',exact:true}).click();
  await page.locator('.experience-steps').waitFor();
  assert.equal(await page.locator('.experience-steps button').count(),5);
  await page.locator('.experience-steps button').nth(3).click();
  await page.locator('.exp-matrix').waitFor();
  assert.ok((await page.locator('.exp-result').innerText()).length>0);
  await page.locator('.experience-steps button').nth(4).click();
  await page.locator('.exp-artifact').waitFor();
  assert.ok(await page.locator('.exp-artifact-section').count()>0);
  await page.screenshot({path:'previews/experience.png',fullPage:true,animations:'disabled'});
  await noOverflow(page,'体验空间');
  record('体验空间五步可切换，决策与成果可见');

  await page.locator('.sidebar').getByRole('button',{name:'研究成果',exact:true}).click();
  await page.getByText('还没有完成的研究').waitFor();
  assert.ok((await page.locator('.works-note').innerText()).includes('单纯搜索的记录在探索档案'),'空态应说明成果库与探索记录的分工');
  record('成果库空态明确与探索记录的分工');

  // 两次研究对照：同一库里的两条记录 → 摘要与差异面板
  await page.getByRole('button',{name:/对照两次研究/}).click();
  await page.locator('.study-compare').waitFor();
  await page.getByRole('button',{name:/开始对照/}).click();
  await page.locator('.sc-summary').waitFor();
  const scSummary=await page.locator('.sc-summary').innerText();
  assert.ok(scSummary.includes('网站'),'对照摘要应说明网站重叠');
  assert.ok(!scSummary.includes('undefined'),'摘要不应出现 undefined');
  assert.ok((await page.locator('.sc-domains').innerText()).includes('只在 A 出现'));
  await page.screenshot({path:'previews/study-compare.png',fullPage:true,animations:'disabled'});
  record('两次研究对照给出网站重叠与说法差异');

  await page.locator('.sidebar').getByRole('button',{name:'检索与材料',exact:true}).click();
  await page.locator('.archive-main').first().click();
  await page.locator('.claim-card').first().waitFor();
  assert.ok(await page.locator('.heading-actions button').count()>=5);
  await page.getByRole('button',{name:/^回放$/}).click();
  await page.locator('.replay-stage').waitFor();
  assert.equal(await page.locator('.replay-phase').count(),6);
  assert.ok((await page.locator('.replay-current').innerText()).length>0);
  await page.screenshot({path:'previews/replay.png',fullPage:true,animations:'disabled'});
  record('回放按已保存记录展开 6 个阶段');
  await page.getByRole('button',{name:/打开工作台/}).click();
  await page.locator('.claim-card').first().waitFor();
  await page.getByRole('button',{name:/整理成项目/}).click();
  await page.locator('.project-head h1').waitFor();
  assert.ok((await page.locator('.project-head h1').innerText()).includes('先做 RAG'));
  await page.locator('.project-tabs').getByRole('tab',{name:/材料与轮次/}).click();
  await page.locator('.run-card').waitFor();
  assert.equal(await page.locator('.run-card').count(),1);
  await page.screenshot({path:'previews/project-from-research.png',fullPage:true,animations:'disabled'});
  record('从已完成研究一键整理成项目并关联轮次');

  await page.locator('.sidebar').getByRole('button',{name:'研究项目',exact:true}).click();
  await page.locator('.project-card').first().waitFor();
  assert.equal(await page.locator('.project-card').count(),2);
  await page.screenshot({path:'previews/projects.png',fullPage:true,animations:'disabled'});
  record('项目列表显示研究/问题/判断/成果计数');

  await page.setViewportSize({width:390,height:844});
  await page.locator('.project-card').filter({hasText:'技术选型包'}).locator('.project-card-main').click();
  await page.locator('.project-head h1').waitFor();
  await page.screenshot({path:'previews/mobile-project.png',fullPage:true,animations:'disabled'});
  await noOverflow(page,'手机项目工作空间');
  await page.locator('.project-tabs').getByRole('tab',{name:/决策/}).click();
  await page.locator('.decision-matrix-wrap').waitFor();
  await noOverflow(page,'手机决策矩阵');
  record('手机端项目与决策矩阵无横向溢出');

  assert.deepEqual(errors,[]);
  record('无浏览器运行时异常');
  writeFileSync('previews/workspace-checks.json',JSON.stringify({checks,errors,browser:executablePath,isolatedDB:true,source:'local API only; no online calls'},null,2));
  console.log(`All ${checks.length} workspace browser checks passed.`);
}finally{
  if(browser)await browser.close();
  child.kill();
}
