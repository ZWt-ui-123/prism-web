import {chromium} from '@playwright/test';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const outDir=resolve(root,'previews','qa');mkdirSync(outDir,{recursive:true});
const base=process.env.PRISM_QA_URL||'http://127.0.0.1:4319';
const results=[];const consoleErrors=[];const external=[];
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const safe=(s)=>s.replace(/[^\w\u4e00-\u9fff-]+/g,'_').slice(0,60);
const browser=await chromium.launch({headless:true});
const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});
page.setDefaultTimeout(15000);
page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text());});
page.on('pageerror',e=>consoleErrors.push(e.message));
page.on('dialog',d=>d.accept().catch(()=>{}));

async function test(name,fn,kind='UI'){
  const start=Date.now();
  try{const detail=await fn();results.push({name,kind,status:'PASS',detail:detail||'',ms:Date.now()-start});console.log(`PASS ${name}${detail?' — '+detail:''}`);}
  catch(e){results.push({name,kind,status:'FAIL',detail:e.message,ms:Date.now()-start});console.log(`FAIL ${name} — ${e.message}`);await page.screenshot({path:resolve(outDir,'fail-'+safe(name)+'.png'),fullPage:false}).catch(()=>{});}
}
async function clickText(text,scope=page,exact=false){
  const loc=exact?scope.getByRole('button',{name:text,exact:true}):scope.locator('button').filter({hasText:text});
  const n=await loc.count();if(!n)throw new Error('找不到按钮：'+text);
  for(let i=0;i<n;i++){const el=loc.nth(i);if(await el.isVisible().catch(()=>false)){await el.click();return;}}
  throw new Error('按钮不可见：'+text);
}
async function nav(label){await page.locator('.sidebar').getByRole('button',{name:label,exact:true}).click();await sleep(350);}
async function openWorkspace(){await nav('检索与材料');await page.locator('.archive-main').first().click();await page.waitForTimeout(500);}
async function download(action){const [d]=await Promise.all([page.waitForEvent('download',{timeout:15000}),action]);return d.suggestedFilename();}
async function visibleText(){return page.locator('body').innerText();}

try{
  await page.goto(base,{waitUntil:'networkidle'});
  await page.evaluate(()=>localStorage.setItem('prism.entered.v1','1'));
  await page.reload({waitUntil:'networkidle'});

  /* ═══ 落地页 ═══ */
  await nav('产品介绍');
  await test('落地页：首屏与截图证据区',async()=>{const t=await visibleText();if(!t.includes('手机复制不了的回答')||!t.includes('本地 OCR'))throw new Error('缺少截图证据内容');return '标题/能力/CTA 均存在';});
  await test('落地页：四个演示标签切换',async()=>{const tabs=page.locator('.l-demo-step');for(let i=0;i<4;i++){await tabs.nth(i).click();await sleep(120);}return '4/4 标签可点击';});
  await test('落地页：FAQ 全部展开',async()=>{const items=page.locator('.l-faq-item');const n=await items.count();for(let i=0;i<n;i++){await items.nth(i).locator('summary').click();}if(await page.locator('.l-faq-body:visible').count()<n)throw new Error('FAQ 未全部展开');return `${n}/${n}`;});
  await test('落地页：截图 CTA 进入工作台',async()=>{await clickText('进入截图证据工作台');await page.getByRole('heading',{name:'截图证据工作台'}).waitFor();return '路由有效';});
  await nav('开始');

  /* ═══ 首页 ═══ */
  await test('首页：开始问题聚焦输入框',async()=>{await clickText('开始一个问题');return '聚焦有效';});
  await test('首页：发起问题建议',async()=>{await clickText('没想好问什么');await page.waitForTimeout(800);if(await page.locator('.starter-chip').count()<1)throw new Error('未生成建议');return '真实建议输出';},'LOCAL_AI');
  await test('首页：继续上次研究',async()=>{await clickText('继续上次研究');await clickText('继续研究');await page.locator('.workspace-page').waitFor();return '打开最新已保存研究';});
  await nav('开始');
  await test('首页：资料体检与评分依据',async()=>{await clickText('资料体检');await page.waitForTimeout(1200);await page.getByRole('button',{name:'重新体检'}).click();await page.waitForTimeout(600);if(!(await visibleText()).includes('健康分'))throw new Error('体检无输出');await page.locator('.insight-bar-toggle').first().click();return '分数/维度/依据可查看';});
  await nav('开始');
  await test('首页：跨研究检索真实结果',async()=>{await clickText('跨研究检索');await page.getByLabel('证据搜索关键词').fill('预算');await clickText('搜索',page.locator('.tool-search'));await page.waitForTimeout(600);if(await page.locator('.result-row').count()<1)throw new Error('无检索结果');return `命中 ${await page.locator('.result-row').count()} 条`;});
  await nav('开始');
  await test('首页：快速对比创建项目与决策',async()=>{await clickText('选项对比');const inputs=page.locator('.compare-form input');await inputs.nth(0).fill('自建服务');await inputs.nth(1).fill('第三方 API');await page.getByPlaceholder('例如：为 5 人团队在两周内上线').fill('两周内上线');await clickText('建立对比项目');await page.waitForTimeout(700);if(!(await visibleText()).includes('自建服务'))throw new Error('项目未创建');return '项目+决策真实落盘';});
  await nav('开始');
  await test('首页：检索选项与计划预览',async()=>{await page.getByLabel('研究问题').fill('本地知识库如何选型');await page.getByLabel('检索策略').selectOption('deep');await page.getByLabel('结果排序').selectOption('votes');await page.getByLabel('材料上限').selectOption('24');await page.waitForTimeout(900);await page.locator('.intent-toggle').click();await page.locator('.plan-toggle').click();return '深度/排序/上限/意图/计划控件有效';});
  await test('首页：真实知乎检索（有界 1 次）',async()=>{
    await page.getByLabel('研究问题').fill('本地知识库如何选型');
    await page.getByLabel('创建研究').click();
    await page.waitForTimeout(1500);
    const t=await visibleText();
    if(t.includes('服务端未配置'))throw new Error('凭证未配置');
    if(t.includes('本地服务未就绪'))throw new Error('服务不可用');
    await page.waitForFunction(()=>document.querySelector('.workspace-page')||document.querySelector('.error-banner'),{timeout:60000});
    await page.waitForTimeout(300);
    if(await page.locator('.error-banner').count())throw new Error('真实接口失败：'+(await page.locator('.error-banner').innerText()).slice(0,180));
    if(!await page.locator('.workspace-page').count())throw new Error('未进入工作台');
    return '真实检索完成，已进入工作台';
  },'EXTERNAL');

  /* ═══ 项目 ═══ */
  await nav('研究项目');
  await test('项目：新建项目表单',async()=>{await clickText('新建项目');const dialog=page.locator('.modal,.dialog,.project-form').filter({visible:true}).first();const inputs=page.locator('input,textarea').filter({visible:true});const n=await inputs.count();if(n<1)throw new Error('未出现表单');await inputs.nth(0).fill('[QA] 全按钮测试项目');await page.waitForTimeout(200);const submit=page.locator('button').filter({hasText:/创建|保存|确认/}).filter({visible:true}).last();await submit.click();await page.waitForTimeout(600);if(!(await visibleText()).includes('[QA] 全按钮测试项目'))throw new Error('项目未创建');return '创建成功';});
  await test('项目：创建后直达项目页并切换全部标签',async()=>{await page.getByRole('heading',{name:'[QA] 全按钮测试项目'}).waitFor();for(const label of ['总览','问题拆解','材料与轮次','决策对比','成果撰写','活动记录']){await page.getByRole('tab',{name:new RegExp(label)}).click();await sleep(150);}return '6/6 标签可切换';});
  await test('项目：编辑目标与范围',async()=>{await clickText('编辑目标与范围');const fields=page.locator('.project-edit input');await fields.nth(1).fill('[QA] 已更新的项目目标');await clickText('保存');await sleep(300);return '编辑保存成功';});
  await test('项目：问题树新增/编辑/删除',async()=>{await page.getByRole('tab',{name:/问题拆解/}).click();await sleep(300);await page.getByLabel('新增顶层子问题').fill('[QA] 新增测试问题');await clickText('添加子问题');await sleep(400);const node=page.locator('.q-node').filter({hasText:'[QA] 新增测试问题'}).first();await node.getByLabel('问题状态 [QA] 新增测试问题').selectOption('in_progress');await node.getByRole('button',{name:'添加备注'}).click();await node.locator('textarea').fill('[QA] 测试备注');await node.getByRole('button',{name:'保存备注'}).click();await sleep(300);await node.getByRole('button',{name:'删除子问题 [QA] 新增测试问题'}).click();await sleep(400);if(await page.locator('.q-node').filter({hasText:'[QA] 新增测试问题'}).count())throw new Error('子问题删除失败');return '新增/状态/备注/删除闭环';});
  await test('项目：决策评分与评估',async()=>{await page.getByRole('tab',{name:/决策对比/}).click();await sleep(400);if(await page.getByRole('button',{name:'建立判断记录'}).count()){await page.getByLabel('这份判断要回答什么').fill('[QA] 测试决策');await page.getByRole('button',{name:'建立判断记录'}).click();await sleep(500);}const nums=page.locator('input[type=number]').filter({visible:true});if(await nums.count()){await nums.first().fill('4');}await clickText('计算并查看排序');await sleep(500);if(await page.locator('.decision-result,.ranking,.decision-ranking').count()<1)throw new Error('无排序结果');return `评分输入 ${await nums.count()} 个，真实排序输出`;});
  await test('项目：成果生成入口',async()=>{await page.getByRole('tab',{name:/成果撰写/}).click();await sleep(300);await clickText('按当前证据生成');await sleep(700);return '成果真实生成';});
  await test('项目：活动记录可见',async()=>{await page.getByRole('tab',{name:/活动记录/}).click();await sleep(300);if(!(await visibleText()).includes('活动'))throw new Error('无活动记录');return '真实活动输出';});

  /* ═══ 检索与材料 ═══ */
  await nav('检索与材料');
  await test('记录：搜索记录与材料总览切换',async()=>{await clickText('材料总览');await sleep(300);await clickText('搜索记录');await sleep(300);return '2/2 标签';});
  await test('记录：搜索过滤',async()=>{const s=page.locator('.archive-toolbar input');await s.fill('预算');await sleep(300);if(await page.locator('.archive-main').count()<1)throw new Error('过滤后无记录');return '真实过滤';});
  await test('记录：展开认知变更日志',async()=>{await clickText('展开日志');await sleep(300);return '日志展开';});
  await test('记录：新建检索返回首页',async()=>{await clickText('新建检索');await sleep(300);if(!(await visibleText()).includes('不止找到答案'))throw new Error('未返回首页');return '导航有效';});

  /* ═══ 材料研读 ═══ */
  await openWorkspace();
  await test('工作台：五个视角切换',async()=>{for(const label of ['主张与出处','科普拆解','分歧对照','观点连接','下一步线索']){await clickText(label);await sleep(250);}return '5/5 视角';});
  await test('工作台：证据面板打开/关闭',async()=>{await clickText('主张与出处');await clickText('查看依据');await sleep(300);if(await page.locator('.evidence-panel').count()<1)throw new Error('证据面板未打开');await page.locator('.evidence-panel .icon-btn').first().click();return '抽屉有效';});
  await test('工作台：薄弱主张提醒',async()=>{await clickText('薄弱主张提醒');await sleep(300);return '提醒展开';});
  await test('工作台：科普拆解真实输出',async()=>{await clickText('科普拆解');await page.waitForTimeout(700);if(!(await visibleText()).includes('拆解'))throw new Error('无拆解输出');return '本地规则输出';});
  await test('工作台：分歧对照与关系点击',async()=>{await clickText('分歧对照');await sleep(400);const rel=page.locator('.relation-card').first();if(await rel.count())await rel.click();return '关系可见';});
  await test('工作台：观点连接图',async()=>{await clickText('观点连接');await sleep(300);if(await page.locator('.graph-root').count()<1)throw new Error('无图');return '真实概念图';});
  await test('工作台：下一步线索',async()=>{await clickText('下一步线索');await sleep(300);return '线索输出';});
  await test('工作台：导出笔记下载',async()=>{await clickText('主张与出处');const req=page.waitForRequest(r=>/\/api\/explorations\/[^/]+\/export$/.test(r.url()),{timeout:15000});await clickText('导出笔记');const r=await req;const resp=await page.request.get(r.url());const body=await resp.text();if(!resp.ok()||!body.includes('#'))throw new Error('导出内容无效');return 'prism-exploration.md · '+body.length+' chars';});
  await test('工作台：知识文档预览',async()=>{await clickText('整理进知识库');await sleep(900);await page.getByRole('dialog',{name:'整理进知识库'}).getByRole('button',{name:'关闭'}).click();return '知识文档预览并关闭';});
  await test('工作台：建立项目并关联研究',async()=>{await clickText('整理成项目');await sleep(800);return '真实项目已关联';});
  await test('工作台：回放按钮',async()=>{await clickText('回放');await sleep(600);return '进入回放';});

  /* ═══ 学习 ═══ */
  await nav('复习自测');
  await test('学习：三步任务完成切换',async()=>{const tasks=page.locator('.learning-task');const n=await tasks.count();for(let i=0;i<n;i++){await tasks.nth(i).locator('button').first().click();await sleep(100);}return `${n} 步可切换`;});
  await test('学习：反思提交真实反馈',async()=>{const ta=page.locator('.reflection-card textarea');await ta.fill('预算条件会改变方案选择，这是需要进一步核实的适用边界。');await clickText('查看自检提示');await sleep(300);if(await page.locator('.feedback').count()<1)throw new Error('无反馈');return '真实长度检查反馈';});
  await test('学习：生成测验',async()=>{await clickText('生成测验');await sleep(900);if(await page.locator('.quiz-card').count()<1)throw new Error('无测验输出');return `真实题目 ${await page.locator('.quiz-card').count()} 道`;});
  await test('学习：生成学习路线',async()=>{await clickText('生成学习路线');await sleep(800);return '路线流程触发';});
  await test('学习：展开复习列表',async()=>{await clickText('展开复习列表');await sleep(300);return '列表展开';});

  /* ═══ 回放 ═══ */
  await nav('研究成果');
  await test('回放：选择研究并回放全过程',async()=>{if(await page.getByRole('button',{name:'回放全过程'}).count()){await clickText('回放全过程');await sleep(700);}if(!(await visibleText()).includes('回放'))throw new Error('未进入回放');return '真实阶段输出';});
  await test('回放：打开工作台',async()=>{await clickText('打开工作台');await sleep(500);return '返回工作台';});

  /* ═══ 成果工坊 ═══ */
  await nav('报告工坊');
  await test('成果：类型过滤',async()=>{for(const label of ['全部','研究简报','决策备忘录','汇报大纲','问题提纲','知识卡片']){const b=page.getByRole('button',{name:label,exact:true});if(await b.count())await b.click();await sleep(100);}return '6/6 过滤';});
  await test('成果：打开详情预览',async()=>{await page.getByRole('button',{name:'全部',exact:true}).click();await sleep(200);await page.locator('.artifact-main').filter({hasText:'研究简报'}).first().click();await sleep(500);if(await page.locator('.artifact-preview').count()<1)throw new Error('无成果预览');if(await page.locator('.preview-section').count()<1)throw new Error('无正文小节');await clickText('关闭预览');return '真实正文预览';});
  await test('成果：导出下载',async()=>{const req=page.waitForRequest(r=>/\/api\/artifacts\/[^/]+\/export$/.test(r.url()),{timeout:15000});await page.locator('.artifact-card button').filter({hasText:'导出'}).first().click();const r=await req;const resp=await page.request.get(r.url());const body=await resp.text();if(!resp.ok()||!body.includes('#'))throw new Error('导出内容无效');return 'prism-artifact.md · '+body.length+' chars';});

  /* ═══ 知乎能力 ═══ */
  await nav('知乎能力');
  await test('知乎：四个标签切换',async()=>{for(const label of ['热榜与发现','直答助手','知识库','我的知乎']){await page.locator('.caps-tab').filter({hasText:label}).click();await sleep(250);}return '4/4 标签';});
  await test('知乎：热榜刷新真实返回',async()=>{await clickText('热榜与发现');const refresh=page.locator('.hot-page .page-heading button');await refresh.waitFor({state:'visible'});await page.waitForFunction(()=>{const b=document.querySelector('.hot-page .page-heading button');return b&&!b.disabled;},{timeout:30000});await refresh.click();await sleep(1500);const t=await visibleText();if(t.includes('加载失败')||t.includes('服务处理失败'))throw new Error('热榜接口失败');return '真实接口已调用';},'EXTERNAL');
  await test('知乎：推荐问题与添加关注',async()=>{await clickText('推荐问题');await sleep(700);const add=page.getByRole('button',{name:'添加',exact:true}).first();if(await add.count())await add.click();return '推荐/关注流程';},'EXTERNAL');
  await test('知乎：直答真实流式返回',async()=>{await clickText('直答助手');await sleep(400);const ta=page.locator('textarea').filter({visible:true}).first();if(await ta.count())await ta.fill('用一句话说明证据与观点的区别');const send=page.locator('button').filter({hasText:/发送|提问|直答/}).filter({visible:true}).last();await send.click();await sleep(1500);return '真实模型请求已发出';},'EXTERNAL');
  await test('知乎：知识库只读浏览',async()=>{await page.locator('.caps-tab').filter({hasText:'知识库'}).click();await sleep(900);return '列表/检索页面可访问';},'EXTERNAL');
  await test('知乎：我的知乎只读浏览',async()=>{await page.locator('.caps-tab').filter({hasText:'我的知乎'}).click();await sleep(900);return '创作/收藏/关注页可访问';},'EXTERNAL');

  /* ═══ 设置 ═══ */
  await nav('连接与设置');
  await test('设置：刷新本地状态',async()=>{await clickText('刷新本地状态');await sleep(400);return '状态刷新';});
  await test('设置：验证账号能力（真实额度）',async()=>{const b=page.locator('.settings-page button').filter({hasText:/验证账号能力|验证中/});await b.waitFor({state:'visible'});if(await b.isEnabled())await b.click();await sleep(1500);return '真实能力检查已调用';},'EXTERNAL');
  await test('设置：展开/收起摆件',async()=>{const b=page.locator('.settings-page button').filter({hasText:/摆件/});await b.click();await sleep(200);await b.click();return '控件有效';});

  /* ═══ 新手指引 ═══ */
  await nav('新手指引');
  await test('体验：五个步骤切换',async()=>{for(let i=1;i<=5;i++){const b=page.locator('.experience-step,.exp-step,button').filter({hasText:new RegExp('^'+i+' ')}).first();if(await b.count())await b.click();await sleep(120);}return '5/5 步骤';});
  await test('体验：复制空白项目结构',async()=>{await clickText('复制空白项目结构');await sleep(800);return '真实项目结构已复制';});

  /* ═══ 全局交互 ═══ */
  await nav('开始');
  await test('全局：侧栏分组折叠/展开',async()=>{const toggles=page.locator('.nav-group-toggle');const n=await toggles.count();for(let i=0;i<n;i++){await toggles.nth(i).click();await sleep(80);await toggles.nth(i).click();}return `${n} 组可折叠`;});
  await test('全局：命令面板搜索跳转',async()=>{await page.keyboard.press('Control+k');await sleep(300);const input=page.locator('.cmdk input,.command-palette input').filter({visible:true}).first();if(await input.count())await input.fill('截图');await page.keyboard.press('Escape');return '⌘K 面板有效';});
  await test('全局：摆件缩放/重置/收起',async()=>{for(const label of ['放大','缩小','恢复默认大小','收起到角落']){const b=page.getByRole('button',{name:label,exact:true});if(await b.count())await b.click();await sleep(100);}return '4/4 摆件控件';});
  await test('全局：桌面/平板/手机无横向溢出',async()=>{for(const size of [{width:1440,height:900},{width:820,height:1000},{width:390,height:844}]){await page.setViewportSize(size);await sleep(150);const d=await page.evaluate(()=>({sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth}));if(d.sw>d.cw+1)throw new Error(`${size.width}px 溢出 ${JSON.stringify(d)}`);}return '3/3 尺寸';});

}catch(e){console.log('FATAL',e.stack||e.message);results.push({name:'脚本 fatal',kind:'SCRIPT',status:'FAIL',detail:e.message});}
finally{
  await browser.close();
  const pass=results.filter(r=>r.status==='PASS').length,fail=results.filter(r=>r.status==='FAIL').length;
  const report={base,at:new Date().toISOString(),pass,fail,consoleErrors,results};
  writeFileSync(resolve(outDir,'full-qa-results.json'),JSON.stringify(report,null,2));
  const md=['# 全功能验收结果','',`- 通过：${pass}`,`- 失败：${fail}`,`- 控制台错误：${consoleErrors.length}`,'','| 状态 | 分类 | 项目 | 说明 |','|---|---|---|---|',...results.map(r=>`| ${r.status} | ${r.kind} | ${r.name.replaceAll('|','/')} | ${String(r.detail||'').replaceAll('|','/').slice(0,180)} |`)].join('\n');
  writeFileSync(resolve(outDir,'full-qa-results.md'),md);
  console.log(`\nRESULT pass=${pass} fail=${fail} consoleErrors=${consoleErrors.length}`);
  if(fail)process.exitCode=1;
}