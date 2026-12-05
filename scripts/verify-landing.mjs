// 介绍页隔离浏览器检查：临时数据库、空密钥、不联网。
// 重点验证：首访看到介绍页 → 开始使用进入应用 → 刷新不会卡回介绍页 → 随时可再看介绍页。
import {chromium} from '@playwright/test';
import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,writeFileSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';

mkdirSync('.cache',{recursive:true});mkdirSync('previews',{recursive:true});
const dir=mkdtempSync(resolve('.cache/landing-'));
const port=Number(process.env.PRISM_TEST_PORT||4332),base=`http://127.0.0.1:${port}`;
const child=spawn(process.execPath,['server/index.mjs'],{
  env:{...process.env,PRISM_PORT:String(port),PRISM_DB:join(dir,'test.sqlite'),ZHIHU_ACCESS_SECRET:'',PRISM_ANALYSIS_MODEL:''},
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
  const page=await browser.newPage({viewport:{width:1440,height:1000},deviceScaleFactor:1,reducedMotion:'reduce'});
  page.on('pageerror',e=>errors.push(e.message));

  // 1) 首次访问：介绍页
  await page.goto(base);
  await page.locator('.l-h1').waitFor();
  assert.ok((await page.locator('.l-h1').innerText()).includes('证据链'));
  assert.equal(await page.locator('.l-hero canvas').count(),1,'Hero 应有半调点阵画布');
  assert.equal(await page.locator('.landing').count(),1);
  record('首次访问显示介绍页');

  // 2) 静态截图资源可用且类型正确
  const shot=await page.request.get(base+'/screens/workspace.jpg');
  assert.equal(shot.status(),200);
  assert.ok((shot.headers()['content-type']||'').includes('image/jpeg'),'截图必须以 image/jpeg 返回');
  record('产品截图资源以正确 MIME 提供');

  // 3) 演示区四步可切换
  await page.locator('#demo').scrollIntoViewIfNeeded();
  await page.locator('.l-demo-step').nth(1).click();
  assert.ok((await page.locator('.l-demo-caption').innerText()).includes('每条主张带精确引用'),'点击第 2 步后说明应切换');
  record('演示步骤点击切换并同步说明');

  // 4) FAQ 可展开
  await page.locator('#faq').scrollIntoViewIfNeeded();
  await page.locator('.l-faq-item summary').first().click();
  assert.ok((await page.locator('.l-faq-item').first().innerText()).includes('Access Secret'));
  record('FAQ 手风琴展开可见答案');

  // 5) 开始使用 → 进入应用
  await page.locator('.l-nav-cta').click();
  await page.locator('.composer-input').waitFor();
  assert.equal(await page.locator('.landing').count(),0);
  const flag=await page.evaluate(()=>localStorage.getItem('prism.entered.v1'));
  assert.equal(flag,'1');
  record('开始使用进入应用并记住选择');

  // 6) 关键回归：刷新后仍在应用，不会卡回介绍页
  await page.reload();
  await page.locator('.composer-input').waitFor();
  assert.equal(await page.locator('.landing').count(),0);
  record('刷新后仍停留在应用内，不弹回介绍页');

  // 7) 侧栏可再次查看介绍页；再点开始使用回来
  await page.locator('.sidebar').getByRole('button',{name:'产品介绍'}).click();
  await page.locator('.l-h1').waitFor();
  await page.locator('.l-nav-cta').click();
  await page.locator('.composer-input').waitFor();
  record('可随时回到介绍页并再次进入');

  // 8) 介绍页视觉记录
  await page.locator('.sidebar').getByRole('button',{name:'产品介绍'}).click();
  await page.locator('.l-h1').waitFor();
  await page.screenshot({path:'previews/landing-hero.png',animations:'disabled'});
  await page.screenshot({path:'previews/landing-full.png',fullPage:true,animations:'disabled'});
  await noOverflow(page,'桌面介绍页');

  // 9) 移动端
  await page.setViewportSize({width:390,height:844});
  await page.waitForTimeout(400);
  await noOverflow(page,'手机介绍页');
  await page.screenshot({path:'previews/landing-mobile.png',fullPage:true,animations:'disabled'});

  assert.deepEqual(errors,[]);
  record('无浏览器运行时异常');
  writeFileSync('previews/landing-checks.json',JSON.stringify({checks,errors,browser:executablePath,isolatedDB:true,source:'local API only; screenshots are real product captures'},null,2));
  console.log(`All ${checks.length} landing browser checks passed.`);
}finally{
  if(browser)await browser.close();
  child.kill();
}
