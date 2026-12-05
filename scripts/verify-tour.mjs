// 全页面巡航：每个入口、页签与主要按钮都点一遍，收集运行时错误与布局溢出。
// 隔离临时库（两条固定 seed，其中一条已完成学习自检），空密钥，不联网。
import {chromium} from '@playwright/test';
import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,writeFileSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';
import {Store} from '../server/core.mjs';

mkdirSync('.cache',{recursive:true});mkdirSync('previews',{recursive:true});
const dir=mkdtempSync(resolve('.cache/tour-'));
const dbPath=join(dir,'tour.sqlite');
const seed=new Store(dbPath);
// 先存复测、再存主记录：列表按时间倒序，保证「第一条」始终是主记录（含徽章与护照数据）
const t2='预算为零时，先做一次小规模验证。';
seed.save('tour-2',{query:'先做 RAG 还是微调（复测）'},{
  mode:'live',query:'先做 RAG 还是微调（复测）',topicId:null,
  sources:[{id:'s2',title:'固定测试材料二',text:t2,url:'https://www.zhihu.com/question/1',author:'测试作者',scope:'snippet',kind:'zhihu_search',retrievedAt:new Date().toISOString(),language:'zh'}],
  claims:[{id:'c2',text:t2,kind:'摘要摘录',condition:'预算为零',lens:'成本',review:'span_valid',evidence:{sourceId:'s2',start:0,end:t2.length,quote:t2}}],
  relations:[],concepts:['检索'],limitations:['摘要不是全文'],steps:[],
  retrieval:{plan:[{query:'复测',intent:'核心问题',provider:'zhihu'}],completed:1,failures:[],rawCount:1,uniqueCount:1,duplicates:0,displayed:1,ranking:'RRF',maxRequests:1}
});
const t1='预算有限时，先验证简单检索方案。';
seed.save('tour-1',{query:'先做 RAG 还是微调'},{
  mode:'live',query:'先做 RAG 还是微调',topicId:null,
  sources:[
    {id:'s1',title:'固定测试材料一',text:t1,url:'https://www.zhihu.com/question/1',author:'测试作者',scope:'snippet',kind:'zhihu_search',retrievedAt:new Date().toISOString(),language:'zh',authority:true,votes:350},
    {id:'s3',title:'日本語の資料',text:'これは検索品質とキャッシュに関する日本語の長い文章です。',url:'https://www.zhihu.com/question/2',author:'テスト作者',scope:'snippet',kind:'zhihu_search',retrievedAt:new Date().toISOString(),language:'ja'}
  ],
  claims:[{id:'c1',text:t1,kind:'摘要摘录',condition:'预算有限',lens:'成本',review:'span_valid',evidence:{sourceId:'s1',start:0,end:t1.length,quote:t1}}],
  relations:[],concepts:['检索'],limitations:['摘要不是全文'],steps:[],
  retrieval:{plan:[{query:'先做 RAG 还是微调',intent:'核心问题',provider:'zhihu'}],completed:1,failures:[],rawCount:1,uniqueCount:1,duplicates:0,displayed:1,ranking:'RRF',maxRequests:1,qualityFiltered:{total:2,too_short:1,promotional:1,flamebait:0},authorityCount:1,votedCount:1}
});
const savedId=seed.list().find(x=>x.query==='先做 RAG 还是微调').id;
for(const task of ['task-1','task-2','task-3'])seed.setProgress(savedId,task,true);
// 关注主题：让首页「和你关注相关」条与个性化推荐在巡航中可见
seed.db.prepare('INSERT INTO interests(id,topic,goal,active,added_at) VALUES(?,?,?,?,?)').run('tour-interest','检索','关注检索质量',1,new Date().toISOString());
seed.close();
const port=Number(process.env.PRISM_TEST_PORT||4335),base=`http://127.0.0.1:${port}`;
const child=spawn(process.execPath,['server/index.mjs'],{
  env:{...process.env,PRISM_PORT:String(port),PRISM_DB:dbPath,ZHIHU_ACCESS_SECRET:'',PRISM_ANALYSIS_MODEL:''},
  stdio:['ignore','pipe','pipe']
});
let browser;const errors=[],checks=[];
const record=name=>{checks.push(name);console.log('PASS:',name);};
const nav=page=>page.locator('.sidebar');

async function noOverflow(page,name){
  const over=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);
  assert.equal(over,false,name+' 横向溢出');
}

try{
  await new Promise((ok,fail)=>{const timer=setTimeout(()=>fail(Error('server launch timeout')),12000);child.once('exit',code=>{clearTimeout(timer);fail(Error('server exited '+code));});child.stdout.on('data',v=>{if(String(v).includes('Prism Web')){clearTimeout(timer);ok();}});});
  const choices=[process.env.PRISM_BROWSER,'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',join(process.env.LOCALAPPDATA||'','Google/Chrome/Application/chrome.exe')].filter(Boolean);
  const executablePath=choices.find(p=>existsSync(p));
  if(!executablePath)throw Error('No installed browser available. Set PRISM_BROWSER.');
  browser=await chromium.launch({executablePath,headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:1000},deviceScaleFactor:1,reducedMotion:'reduce'});
  page.on('pageerror',e=>errors.push(e.message));

  await page.goto(base);
  if(await page.locator('.landing').count())await page.locator('.l-nav-cta').click();
  await page.locator('.composer-input').waitFor();

  // 1) 首页：四张动作卡逐个展开/收起 + 起个头 + 命令面板
  for(let i=0;i<4;i++){
    await page.locator('.tool-card').nth(i).click();
    await page.locator('.tool-panel.open').waitFor();
    await page.locator('.tool-card').nth(i).click();
  }
  record('首页四张动作卡可展开可收起');
  await page.getByRole('button',{name:/帮你起个头/}).click();
  await page.locator('.starter-chip').first().waitFor();
  await page.locator('.starter-chip').first().click();
  assert.ok((await page.locator('#prism-query').inputValue()).length>0,'起个头的问题应填入输入框');
  record('帮你起个头能生成问题并填入输入框');
  await page.keyboard.press('Control+KeyK');
  await page.locator('.cmdk').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.cmdk').waitFor({state:'detached'});
  record('命令面板快捷键与 Esc 关闭');
  // 材料上限：由用户自行选择，选项固定为 12/24/32/48/64
  const limitSel=page.locator('select[aria-label="材料上限"]');
  assert.equal(await limitSel.count(),1,'首页应提供材料上限选择器');
  assert.deepEqual(await limitSel.locator('option').evaluateAll(os=>os.map(o=>o.value)),['12','24','32','48','64']);
  await limitSel.selectOption('48');
  assert.equal(await limitSel.inputValue(),'48');
  await limitSel.selectOption('32');
  record('材料上限可由用户选择（12/24/32/48/64）');
  // 与你关注相关的旧研究：本机匹配，一键续读
  await page.locator('.related-strip').waitFor({timeout:5000});
  assert.ok((await page.locator('.related-strip').innerText()).includes('和你关注相关'));
  assert.ok(await page.locator('.related-strip button').count()>0);
  record('首页展示与你关注相关的旧研究');

  // 2) 研究项目：新建面板三种模式切换
  await nav(page).getByRole('button',{name:'研究项目',exact:true}).click();
  await page.getByRole('button',{name:/新建|创建|开始一个项目/}).first().click().catch(()=>{});
  const startModes=page.locator('.start-modes');
  if(await startModes.count()){
    await startModes.getByRole('tab',{name:/从模板开始/}).click();
    await page.locator('.template-card, .start-modes button').first().waitFor();
    await startModes.getByRole('tab',{name:/从一句话开始|从一个问题/}).click().catch(()=>{});
    record('项目新建面板模式可切换');
  }else record('项目页空态可见');

  // 3) 材料研读：打开主 seed 记录（排除复测），四个页签与抽屉、护照、徽章
  await nav(page).getByRole('button',{name:'检索与材料',exact:true}).click();
  await page.locator('article').filter({hasNotText:'复测'}).locator('.archive-main').first().click();
  await page.locator('.workspace-page').waitFor();
  for(const tab of ['分歧对照','观点连接','下一步线索','科普拆解','主张与出处']){
    await page.locator('.workspace-tabs').getByRole('tab',{name:tab}).click();
    await page.waitForTimeout(120);
  }
  record('材料研读五个页签可切换');
  // 科普拆解卡：规则组装的五段式，引用回到原摘录，可导出
  await page.locator('.workspace-tabs').getByRole('tab',{name:'科普拆解'}).click();
  await page.locator('.explain-card').waitFor({timeout:5000});
  assert.ok((await page.locator('.explain-card').innerText()).includes('一句话'),'拆解卡应含五段式内容');
  const exportBtn=page.getByRole('button',{name:/导出拆解卡/});
  assert.ok(await exportBtn.isEnabled(),'导出拆解卡按钮应可用');
  await exportBtn.click();
  await page.waitForTimeout(150);
  record('科普拆解卡可加载并导出');
  await page.locator('.workspace-tabs').getByRole('tab',{name:'主张与出处'}).click();
  // 工作台的「回放」按钮 → 详情 → 打开工作台：完整往返，不停留在详情页
  await page.getByRole('button',{name:/^回放$/}).first().click();
  await page.locator('.replay-stage').waitFor();
  await page.getByRole('button',{name:/打开工作台/}).click();
  await page.locator('.workspace-page').waitFor();
  await nav(page).getByRole('button',{name:'检索与材料',exact:true}).click();
  await page.locator('article').filter({hasNotText:'复测'}).locator('.archive-main').first().click();
  await page.locator('.workspace-page').waitFor();
  await page.locator('.retrieval-audit summary').click();
  await page.locator('.retrieval-audit[open]').waitFor({timeout:5000}).catch(()=>{});
  const audit=await page.locator('.retrieval-audit').innerText();
  assert.ok(audit.includes('质量过滤')&&audit.includes('权威来源'),'检索护照应包含质量过滤与权威来源说明');
  await page.locator('.claim-card').first().click();
  await page.locator('.evidence-panel.mobile-open, .evidence-panel').first().waitFor();
  const evidence=await page.locator('.evidence-panel').innerText();
  assert.ok(evidence.includes('官方媒体/机构域名'),'权威来源徽章应在证据面板显示');
  assert.ok(evidence.includes('平台互动'),'互动数徽章应在证据面板显示');
  await page.getByRole('button',{name:'收起证据'}).click();
  record('证据面板显示权威与互动徽章，检索护照含过滤口径');
  await noOverflow(page,'材料研读');

  // 4) 新手指引：五步
  await nav(page).getByRole('button',{name:'新手指引',exact:true}).click();
  for(let i=0;i<5;i++)await page.locator('.experience-steps button').nth(i).click();
  record('新手指引五步可切换');

  // 5) 检索与材料：两个 tab 与内部控件
  await nav(page).getByRole('button',{name:'检索与材料',exact:true}).click();
  await page.locator('.records-hub .caps-tabs').getByRole('tab',{name:/材料总览/}).click();
  await page.getByRole('button',{name:/屏蔽域名/}).click();
  await page.locator('.blocked-panel').waitFor();
  await page.locator('.blocked-add input').fill('bad-example');
  await page.locator('.blocked-panel .blocked-add button').click();
  await page.waitForTimeout(300);
  await page.getByRole('button',{name:/概念索引/}).click();
  await page.locator('.glossary-panel').waitFor();
  await page.locator('.glossary-item').first().waitFor({timeout:5000});
  const aliasInput=page.locator('.glossary-item').first().locator('.alias-add input');
  await aliasInput.fill('cache');
  await aliasInput.press('Enter');
  await page.waitForTimeout(350);
  const delAlias=page.getByRole('button',{name:'删除别名 cache'});
  await delAlias.waitFor({timeout:5000});
  await delAlias.click();
  await page.waitForTimeout(350);
  assert.equal(await delAlias.count(),0,'别名应可删除');
  // 语言识别收尾：detectLanguage 产出 ja，界面应显示「日文」而非原始代码，且筛选可用
  const langChips=page.locator('.lang-distribution .lang-chip');
  const langTexts=await langChips.allInnerTexts();
  assert.ok(langTexts.some(t=>t.includes('日文')),'语言分布应把 ja 显示为「日文」');
  await langChips.filter({hasText:'日文'}).click();
  await page.waitForTimeout(200);
  assert.ok(await page.locator('.library-item').count()>0,'日文筛选应有结果');
  await page.locator('.lang-distribution').getByRole('button',{name:/全部/}).click();
  record('材料总览屏蔽域名、概念索引、术语别名与语言筛选均可用');

  // 6) 研究成果：详情与对照（若此前停留在详情视图，先回列表）
  await nav(page).getByRole('button',{name:'研究成果',exact:true}).click();
  await page.waitForTimeout(400);
  if(await page.locator('.replay-stage').count()){
    await page.getByRole('button',{name:/返回成果列表/}).first().click();
    await page.waitForTimeout(600);
  }
  await page.locator('.works-list .work-card').first().waitFor();
  await page.locator('.works-list .work-card').first().locator('.work-main').click();
  await page.locator('.replay-stage').waitFor();
  await page.getByRole('button',{name:/返回成果列表/}).first().click();
  await page.locator('.works-list .work-card').first().waitFor();
  await page.getByRole('button',{name:/对照两次研究/}).click();
  await page.locator('.study-compare').waitFor();
  await page.getByRole('button',{name:/开始对照/}).click();
  await page.locator('.sc-summary').waitFor();
  record('研究成果详情与两次对照可用');

  // 7) 报告工坊 / 复习自测 / 设置
  await nav(page).getByRole('button',{name:'报告工坊',exact:true}).click();
  await page.locator('.page').waitFor();
  await nav(page).getByRole('button',{name:'复习自测',exact:true}).click();
  await page.locator('.page').waitFor();
  await page.locator('.cross-path').waitFor({timeout:5000});
  assert.ok((await page.locator('.cross-path').innerText()).includes('推荐学习顺序'));
  await nav(page).getByRole('button',{name:'连接与设置',exact:true}).click();
  await page.locator('.page').waitFor();
  record('报告工坊 / 复习自测（含跨研究学习路径）/ 设置均可打开');

  // 8) 知乎工具：四个 tab（无密钥时热榜给出诚实错误，不崩溃）
  await nav(page).getByRole('button',{name:'知乎能力',exact:true}).click();
  for(const tab of ['直答助手','知识库','我的知乎','热榜与发现']){
    await page.locator('.caps-tabs').getByRole('tab',{name:tab}).click();
    await page.waitForTimeout(150);
  }
  record('知乎能力四个页签可切换（无密钥时热榜报错不崩溃）');

  // 9) 手机抽测：先开导航抽屉再跳转
  await page.setViewportSize({width:390,height:844});
  await page.locator('.mobile-menu').click();
  await nav(page).getByRole('button',{name:'开始',exact:true}).click();
  await page.waitForTimeout(300);
  await noOverflow(page,'手机首页');
  await page.locator('.mobile-menu').click();
  await nav(page).getByRole('button',{name:'研究成果',exact:true}).click();
  await page.waitForTimeout(300);
  await noOverflow(page,'手机研究成果');
  await page.setViewportSize({width:1440,height:1000});

  assert.deepEqual(errors,[]);
  record('全程无浏览器运行时异常');
  writeFileSync('previews/tour-checks.json',JSON.stringify({checks,errors,isolatedDB:true},null,2));
  console.log(`All ${checks.length} tour checks passed.`);
}finally{
  if(browser)await browser.close();
  child.kill();
}
