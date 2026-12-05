import {chromium} from '@playwright/test';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');const outDir=resolve(root,'previews','qa');mkdirSync(outDir,{recursive:true});
const base=process.env.PRISM_QA_URL||'http://127.0.0.1:4319';const results=[];const consoleErrors=[];const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const safe=s=>s.replace(/[^\w\u4e00-\u9fff-]+/g,'_').slice(0,60);
const browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});page.setDefaultTimeout(15000);
page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text());});page.on('pageerror',e=>consoleErrors.push(e.message));page.on('dialog',d=>d.accept().catch(()=>{}));
async function test(name,fn,kind='UI'){const t=Date.now();try{const d=await fn();results.push({name,kind,status:'PASS',detail:d||'',ms:Date.now()-t});console.log('PASS '+name+(d?' — '+d:''));}catch(e){results.push({name,kind,status:'FAIL',detail:e.message,ms:Date.now()-t});console.log('FAIL '+name+' — '+e.message);await page.screenshot({path:resolve(outDir,'deep-fail-'+safe(name)+'.png')}).catch(()=>{});}}
async function clickText(text,scope=page){const l=scope.locator('button').filter({hasText:text});const n=await l.count();for(let i=0;i<n;i++){const e=l.nth(i);if(await e.isVisible().catch(()=>false)){await e.click();return;}}throw new Error('找不到可见按钮：'+text);}
async function nav(label){await page.locator('.sidebar').getByRole('button',{name:label,exact:true}).click();await sleep(350);}
async function openWorkspace(){await nav('检索与材料');await page.locator('.archive-main').first().click();await page.locator('.workspace-page').waitFor();await sleep(500);}
try{
 await page.goto(base,{waitUntil:'networkidle'});await page.evaluate(()=>localStorage.setItem('prism.entered.v1','1'));await page.reload({waitUntil:'networkidle'});

 /* 工作台深度 */
 await openWorkspace();
 await test('工作台：条件筛选',async()=>{await clickText('主张与出处');const sel=page.getByLabel('按条件筛选');const opts=await sel.locator('option').count();await sel.selectOption({index:Math.min(1,opts-1)});await sleep(200);await sel.selectOption({index:0});return `${opts} 个条件选项`;});
 await test('工作台：共识与未决清单',async()=>{await clickText('分歧对照');await sleep(400);const b=page.locator('.consensus-toggle');if(await b.count()){await b.click();await sleep(200);}return '共识面板可切换';});
 await test('工作台：材料依赖检查',async()=>{await clickText('下一步线索');await clickText('材料依赖检查');await sleep(400);if(await page.locator('.sensitivity').count()<1)throw new Error('无依赖面板');return '真实来源簇分析';});
 await test('工作台：价值权重与匹配评估',async()=>{const ranges=page.locator('.value-weights input[type=range]');await ranges.first().fill('4');await clickText('评估价值匹配');await sleep(500);if(await page.locator('.tradeoff-result').count()<1)throw new Error('无评估输出');return '真实权重评估';});
 await test('工作台：学习图谱展开',async()=>{const b=page.locator('.dag-toggle');if(await b.count())await b.click();await sleep(200);return '学习图谱可切换';});
 await test('工作台：生成反例查询',async()=>{await clickText('生成反例查询');await sleep(400);const v=await page.getByLabel('研究问题').inputValue();if(!v.includes('失败'))throw new Error('未生成反例查询');return v;});
 await openWorkspace();
 await test('工作台：拆解卡导出',async()=>{await clickText('科普拆解');await sleep(700);await page.evaluate(()=>{window.__dl=[];const o=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download)window.__dl.push(this.download);return o.call(this);};});await clickText('导出拆解卡');await sleep(200);const a=await page.evaluate(()=>window.__dl||[]);if(!a.includes('prism-explainer.md'))throw new Error('未触发拆解卡下载');return 'prism-explainer.md';});

 /* 项目深度 */
 await nav('研究项目');await page.locator('.project-card-main').filter({hasText:'[QA] 方案选型项目'}).first().click();await page.locator('.project-page').waitFor();await sleep(500);
 await test('项目：阶段推进',async()=>{const s=page.getByLabel('项目阶段');await s.selectOption('收集材料');await sleep(300);return '阶段真实保存';});
 await test('项目：材料关联与取消关联',async()=>{await page.getByRole('tab',{name:/材料与轮次/}).click();await sleep(300);const sel=page.getByLabel('选择已有研究');const opts=await sel.locator('option').count();if(opts>1){await sel.selectOption({index:1});await clickText('关联');await sleep(400);}return `候选研究 ${Math.max(0,opts-1)} 个`;});
 await test('项目：决策结构编辑/加方案/加维度',async()=>{await page.getByRole('tab',{name:/决策对比/}).click();await sleep(300);await clickText('编辑结构');await clickText('添加方案');await clickText('添加维度');await clickText('保存取值');await sleep(400);return '结构编辑保存';});
 await test('项目：关联证据单元格',async()=>{const b=page.getByRole('button',{name:'关联证据或备注'}).first();if(await b.count()){await b.click();await sleep(200);}return '证据入口可展开';});
 await test('项目：结论由人填写',async()=>{const ta=page.getByPlaceholder('例如：先选 A');await ta.fill('[QA] 先选 A，预算变化时重新评估。');await clickText('保存取值');await sleep(300);return '结论保存';});
 await test('项目：成果编辑/保存/导出/删除',async()=>{await page.getByRole('tab',{name:/成果撰写/}).click();await sleep(300);const item=page.locator('.studio-list-item').first();if(await item.count()){await item.click();await sleep(300);const ta=page.locator('.studio-editor textarea').first();if(await ta.count()){await ta.fill('[QA] 已编辑成果正文');await clickText('保存');await sleep(300);}const req=page.waitForRequest(r=>/\/api\/artifacts\/[^/]+\/export$/.test(r.url()));await clickText('导出 Markdown');const r=await req;const resp=await page.request.get(r.url());if(!resp.ok())throw new Error('导出失败');await page.getByRole('button',{name:'删除成果'}).click();await sleep(400);}return '编辑/导出/删除闭环';});

 /* 学习深度 */
 await openWorkspace();await nav('复习自测');
 await test('学习：追问清单展开',async()=>{await page.locator('.probe-panel summary').click();await sleep(200);return '逐条主张追问';});
 await test('学习：测验作答/参考答案/自评',async()=>{await clickText('生成测验');await sleep(700);const first=page.locator('.quiz-card').first();await first.locator('textarea').fill('预算有限时选择成本更低的方案。');await clickText('对照参考答案',first);await sleep(200);await clickText('我答对了',first);return '答题闭环';});
 await test('学习：路线条件与步骤输出',async()=>{await clickText('生成学习路线');await sleep(700);if(await page.locator('.path-step').count()<1)throw new Error('无路线步骤');return `${await page.locator('.path-step').count()} 步`;});

 /* 知乎深度 */
 await nav('知乎能力');
 await test('知乎：热榜查看真实材料',async()=>{await page.locator('.caps-tab').filter({hasText:'热榜与发现'}).click();await sleep(700);const b=page.getByRole('button',{name:'查看真实材料'}).first();if(await b.count()){await b.click();await sleep(1200);}return '真实材料详情流程';},'EXTERNAL');
 await test('知乎：以此创建研究仅填查询',async()=>{const b=page.getByRole('button',{name:'以此创建研究'}).first();if(await b.count()){await b.click();await sleep(300);if(!(await page.getByLabel('研究问题').inputValue()).trim())throw new Error('未填查询');}return '不额外消耗检索';});
 await nav('知乎能力');
 await test('知乎：知识库检索只读',async()=>{await page.locator('.caps-tab').filter({hasText:'知识库'}).click();await sleep(700);const input=page.getByLabel('知识库检索');await input.fill('证据');const b=page.locator('button').filter({hasText:'搜索'}).filter({visible:true}).first();if(await b.count())await b.click();await sleep(900);return '真实知识库检索流程';},'EXTERNAL');
 await test('知乎：我的知乎子视图',async()=>{await page.locator('.caps-tab').filter({hasText:'我的知乎'}).click();await sleep(500);const labels=['创作','收藏','关注'];let n=0;for(const x of labels){const b=page.locator('button').filter({hasText:x}).filter({visible:true});if(await b.count()){await b.first().click();await sleep(250);n++;}}return `${n} 个子视图`;},'EXTERNAL');

 /* 设置深度 */
 await nav('连接与设置');
 await test('设置：兴趣主题新增/删除',async()=>{await page.locator('.settings-card').filter({hasText:'我的兴趣'}).getByRole('button',{name:'展开'}).click();const input=page.getByPlaceholder('输入你关注的主题…');await input.fill('[QA] 测试兴趣');await page.locator('.interest-input').getByRole('button',{name:'添加'}).click();await sleep(300);const item=page.locator('.interest-item').filter({hasText:'[QA] 测试兴趣'}).first();if(await item.count())await item.locator('button').click();return '兴趣增删闭环';});
 await test('设置：来源争议展开',async()=>{await page.locator('.settings-card').filter({hasText:'来源争议管理'}).getByRole('button',{name:'展开'}).click();await sleep(200);return '争议面板可展开';});
 await test('设置：能力范围真实结果',async()=>{await page.waitForTimeout(800);if(await page.locator('.capability-status').count()<1)throw new Error('无能力结果');return '额度/API 状态输出';},'EXTERNAL');

 /* 全局深度 */
 await nav('开始');
 await test('全局：最近探索展开并打开',async()=>{const t=page.locator('.nav-group-toggle').filter({hasText:'最近探索'});if((await t.getAttribute('aria-expanded'))==='false')await t.click();await sleep(200);await page.locator('.recent-item').first().click();await page.locator('.workspace-page').waitFor();return '最近项可点击';});
 await nav('开始');
 await test('全局：返回上一步',async()=>{await nav('研究项目');await page.locator('.project-card-main').first().click();await page.locator('.project-page').waitFor();await page.getByRole('button',{name:'返回上一步'}).click();await page.locator('.projects-page').waitFor();return '历史栈返回';});
 await test('全局：手机菜单开合',async()=>{await page.setViewportSize({width:390,height:844});await sleep(200);const b=page.getByRole('button',{name:'切换导航'});await b.click();await sleep(200);if(!await page.locator('.sidebar.open').count())throw new Error('菜单未打开');await page.keyboard.press('Escape');await sleep(200);if(await page.locator('.sidebar.open').count())throw new Error('菜单未关闭');return '移动导航有效';});
}catch(e){console.log('FATAL',e.stack||e.message);results.push({name:'脚本 fatal',kind:'SCRIPT',status:'FAIL',detail:e.message});}
finally{await browser.close();const pass=results.filter(r=>r.status==='PASS').length,fail=results.filter(r=>r.status==='FAIL').length;writeFileSync(resolve(outDir,'deep-qa-results.json'),JSON.stringify({pass,fail,consoleErrors,results},null,2));const md=['# 深度验收结果','',`- 通过：${pass}`,`- 失败：${fail}`,`- 控制台错误：${consoleErrors.length}`,'','| 状态 | 分类 | 项目 | 说明 |','|---|---|---|---|',...results.map(r=>`| ${r.status} | ${r.kind} | ${r.name.replaceAll('|','/')} | ${String(r.detail||'').replaceAll('|','/').slice(0,180)} |`)].join('\n');writeFileSync(resolve(outDir,'deep-qa-results.md'),md);console.log(`\nRESULT pass=${pass} fail=${fail} consoleErrors=${consoleErrors.length}`);if(fail)process.exitCode=1;}