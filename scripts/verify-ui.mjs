import {chromium} from '@playwright/test';
import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';
mkdirSync('.cache',{recursive:true});mkdirSync('previews',{recursive:true});
const dir=mkdtempSync(resolve('.cache/ui-'));
const port=Number(process.env.PRISM_TEST_PORT||4329),base=`http://127.0.0.1:${port}`;
const child=spawn(process.execPath,['server/index.mjs'],{env:{...process.env,PRISM_PORT:String(port),PRISM_DB:join(dir,'test.sqlite'),ZHIHU_ACCESS_SECRET:'',PRISM_ANALYSIS_MODEL:''},stdio:['ignore','pipe','pipe']});
let browser;const errors=[],checks=[];
function record(name){checks.push(name);console.log('PASS:',name);}
async function noOverflow(page,name){const over=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);assert.equal(over,false,name+' horizontal overflow');record(name+'无横向溢出');}
try{
 await new Promise((ok,fail)=>{const timer=setTimeout(()=>fail(Error('server launch timeout')),12000);child.once('exit',code=>{clearTimeout(timer);fail(Error('server exited '+code));});child.stdout.on('data',v=>{if(String(v).includes('Prism Web')){clearTimeout(timer);ok();}});});
 const choices=[process.env.PRISM_BROWSER,'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',join(process.env.LOCALAPPDATA||'','Google/Chrome/Application/chrome.exe')].filter(Boolean);
 const executablePath=choices.find(p=>existsSync(p));if(!executablePath)throw Error('No installed browser available. Set PRISM_BROWSER.');
 browser=await chromium.launch({executablePath,headless:true});
 const page=await browser.newPage({viewport:{width:1440,height:1060},deviceScaleFactor:1,reducedMotion:'reduce'});
 page.on('pageerror',e=>errors.push(e.message));
 // 该脚本只覆盖应用内部工作流：预先标记“已进入”，跳过介绍页
 await page.addInitScript(()=>localStorage.setItem('prism.entered.v1','1'));
 await page.goto(base);await page.getByText('本地服务已连接').waitFor();
 await page.screenshot({path:'previews/home.png',fullPage:true,animations:'disabled'});await noOverflow(page,'桌面首页');
 const input=page.getByRole('textbox',{name:'探索问题'});await input.pressSequentially('这是连续输入测试');assert.equal(await input.inputValue(),'这是连续输入测试');record('问题输入连续输入不失焦');
 await page.getByRole('button',{name:'开始探索',exact:true}).click();await page.getByRole('alert').waitFor();assert.ok((await page.getByRole('alert').innerText()).includes('演示模式只使用'));record('演示模式拒绝自定义问题冒充检索');
 await page.getByRole('button',{name:'关闭错误'}).click();
 await page.getByRole('button',{name:'知乎检索',exact:true}).click();await page.getByLabel('检索策略').selectOption('deep');await page.getByLabel('补充外部资料').check();
 assert.ok((await page.locator('.retrieval-options').innerText()).includes('最多 4 次'));record('检索预算与勾选项同步');
 await page.getByRole('button',{name:'开始探索',exact:true}).click();await page.getByRole('alert').waitFor();assert.ok((await page.getByRole('alert').innerText()).includes('未配置服务端'));assert.equal((await (await page.request.get(base+'/api/explorations')).json()).length,0);record('无密钥真实请求明确失败、不生成演示档案');
 await page.getByRole('button',{name:'关闭错误'}).click();await page.getByRole('button',{name:'演示体验',exact:true}).click();
 await page.getByRole('button',{name:'开启一次认知探索'}).click();await page.getByRole('tab',{name:'主张与证据'}).waitFor();assert.equal(await page.locator('.claim-card').count(),5);
 await page.screenshot({path:'previews/workspace.png',fullPage:true,animations:'disabled'});await noOverflow(page,'桌面工作台');
 await page.getByRole('button',{name:'查看依据',exact:true}).nth(1).click();assert.ok((await page.locator('.evidence-panel mark').innerText()).includes('稳定输出格式'));record('点击第二条主张定位到对应来源片段');
 await page.getByLabel('按条件筛选').selectOption('预算有限');assert.equal(await page.locator('.claim-card').count(),1);await page.getByLabel('按条件筛选').selectOption('全部条件');record('条件筛选准确且可恢复');
 await page.getByRole('tab',{name:'分歧对照'}).click();assert.equal(await page.locator('.relation-card').count(),3);await page.screenshot({path:'previews/compare.png',fullPage:true,animations:'disabled'});record('关系矩阵和预设示例标识');
 await page.getByRole('tab',{name:'认知连接'}).click();assert.equal(await page.locator('.graph-branches button').count(),5);await page.screenshot({path:'previews/connections.png',fullPage:true,animations:'disabled'});
 await page.getByRole('tab',{name:'下一步探索'}).click();await page.getByRole('button',{name:'材料依赖检查'}).click();await page.getByLabel('移除一份材料').selectOption('c1');assert.ok((await page.locator('.sensitivity').innerText()).includes('2 条关系'));record('材料依赖检查显示受影响关系、不伪装模型重算');
 await page.getByRole('button',{name:'学习空间',exact:true}).click();await page.getByRole('button',{name:'我已完成这一步',exact:true}).first().click();await page.getByText('1 / 3 项已完成').waitFor();await page.getByLabel('学习解释').fill('我当前的理解适用于预算有限的原型。仍需确认检索质量与目标。');await page.getByRole('button',{name:'查看自检提示'}).click();assert.ok((await page.locator('.feedback').innerText()).includes('不做事实或掌握评分'));await page.screenshot({path:'previews/learning.png',fullPage:true,animations:'disabled'});record('学习自评与明确的非自动评分提示');
 await page.reload();await page.getByRole('button',{name:'探索档案',exact:true}).click();await page.locator('.archive-main').first().click();await page.getByRole('button',{name:'学习空间',exact:true}).click();await page.getByText('1 / 3 项已完成').waitFor();record('刷新后档案与学习完成记录恢复');
 await page.getByRole('button',{name:'认知工作台',exact:true}).click();const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'导出笔记'}).click();const download=await downloadPromise;await download.saveAs(join(dir,'export.md'));const md=readFileSync(join(dir,'export.md'),'utf8');assert.ok(md.includes('演示（自编材料，非知乎结果）'));assert.ok(md.includes('## 主张与引用'));record('Markdown实际下载且标注数据模式');
 await page.getByRole('button',{name:'连接与设置',exact:true}).click();await page.screenshot({path:'previews/settings.png',fullPage:true,animations:'disabled'});
 await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'切换导航'}).click();await page.getByRole('button',{name:'发现与探索',exact:true}).click();await page.screenshot({path:'previews/mobile.png',fullPage:true,animations:'disabled'});await noOverflow(page,'手机首页');
 await page.getByRole('button',{name:'开启一次认知探索'}).click();await page.getByRole('button',{name:'查看依据',exact:true}).first().click();assert.equal(await page.locator('.evidence-panel').isVisible(),true);await page.screenshot({path:'previews/mobile-evidence.png',fullPage:true,animations:'disabled'});await page.getByRole('button',{name:'收起证据'}).click();assert.equal(await page.locator('.evidence-panel').isVisible(),false);await noOverflow(page,'手机工作台');record('移动证据抽屉打开与关闭');
 assert.deepEqual(errors,[]);record('无浏览器运行时异常');
 writeFileSync('previews/ui-checks.json',JSON.stringify({checks,errors,browser:executablePath,isolatedDB:true,source:'demo fixtures only; no online API calls',screenshots:['home','workspace','compare','connections','learning','settings','mobile','mobile-evidence']},null,2));
 console.log(`All ${checks.length} browser checks passed; screenshots saved.`);
}finally{if(browser)await browser.close();child.kill();}
