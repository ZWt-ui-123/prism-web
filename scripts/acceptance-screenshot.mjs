import {chromium} from '@playwright/test';
import {mkdirSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const shotDir=resolve(root,'previews','screenshot-acceptance');
mkdirSync(shotDir,{recursive:true});
const base=process.env.PRISM_QA_URL||'http://127.0.0.1:4318';
const failures=[];
const errors=[];
const ok=(name,cond,extra='')=>{console.log(`${cond?'PASS':'FAIL'} ${name}${extra?' — '+extra:''}`);if(!cond)failures.push(name);};
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));

const browser=await chromium.launch({headless:true});
const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});
page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
page.on('pageerror',e=>errors.push(e.message));
try{
  await page.goto(base,{waitUntil:'networkidle'});
  ok('落地页同步截图证据','手机复制不了的回答，也能进入证据链。'===await page.locator('h2').filter({hasText:'手机复制不了的回答'}).textContent());
  await page.screenshot({path:resolve(shotDir,'01-landing.png'),fullPage:false});
  await page.getByRole('button',{name:'进入截图证据工作台'}).click();
  await page.getByRole('heading',{name:'截图证据工作台'}).waitFor({timeout:15000});
  ok('截图证据导航可用',true);
  await page.screenshot({path:resolve(shotDir,'02-import-empty.png'),fullPage:false});

  // 手动粘贴黄金路径（不依赖 OCR 模型）
  await page.locator('.ss-tab').filter({hasText:'手动粘贴'}).click();
  const sample='在预算有限时，方案 A 更合适；预算充足时，方案 B 更合适。判断一个观点时，要同时核对来源、时间与适用条件。2026 年最新政策已经发生变化，旧结论需要重新复核。';
  await page.getByPlaceholder('把知乎回答文字粘贴到这里…').fill(sample);
  await page.getByPlaceholder('可选，默认取正文开头').fill('验收证据：预算与方案');
  await page.getByPlaceholder('可选，例如').fill('预算有限或充足');
  const author=page.getByPlaceholder('可选',{exact:true});if(await author.count())await author.fill('林墨');
  await page.getByRole('button',{name:'确认入库'}).click();
  await page.getByRole('tab',{name:/证据库/}).waitFor({state:'visible'});
  await page.waitForTimeout(500);
  ok('确认后自动进入证据库',await page.locator('.ss-ev-card').count()>=1);
  await page.screenshot({path:resolve(shotDir,'03-library.png'),fullPage:false});

  await page.locator('.ss-ev-card').first().click();
  await page.locator('.ss-drawer').waitFor({timeout:10000});
  await page.locator('.ss-custody-step').first().waitFor({timeout:10000});
  ok('证据详情含保管链',(await page.locator('.ss-custody-step').count())>=3);
  await page.screenshot({path:resolve(shotDir,'04-custody.png'),fullPage:false});

  // 版本对照雷达
  const newVer='在预算有限时，方案 A 更合适；预算充足时，方案 C 更合适。判断一个观点时，要同时核对来源、时间与适用条件。2026 年最新政策已经发生变化，旧结论需要重新复核。';
  await page.getByPlaceholder('新版本的文字…').fill(newVer);
  await page.locator('.ss-drawer').getByRole('button',{name:'对照',exact:true}).click();
  await page.waitForTimeout(600);
  ok('版本对照生成新增删除',await page.locator('.ss-diff-line.add').count()>0&&await page.locator('.ss-diff-line.del').count()>0);
  await page.screenshot({path:resolve(shotDir,'05-version-diff.png'),fullPage:false});
  await page.locator('.ss-drawer .icon-btn').click();

  // SSE 黄金路径：低心跳间隔保证测试中观察到心跳
  await page.getByRole('tab',{name:/流式分析/}).click();
  await page.locator('.ss-console').waitFor({timeout:10000});
  const setRange=async(label,val)=>{const el=page.getByLabel(label);await el.evaluate((node,v)=>{const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(node,String(v));node.dispatchEvent(new Event('input',{bubbles:true}));node.dispatchEvent(new Event('change',{bubbles:true}));},val);};
  await setRange('心跳间隔',3000);
  await setRange('Token 速度',200);
  await setRange('总时长上限',60000);
  await page.getByRole('button',{name:'开始分析'}).click();
  await page.getByText('分析完成（本地规则演示，非真实模型）。').waitFor({timeout:40000});
  ok('SSE 分析完成',true);
  const foot=await page.locator('.ss-console-foot').textContent();
  const beatMatch=foot.match(/心跳\s*(\d+)/);
  ok('SSE 心跳保活',!!beatMatch&&Number(beatMatch[1])>0,foot.replace(/\s+/g,' '));
  ok('流式输出包含诚实标注',(await page.locator('.ss-console-body').textContent()).includes('非真实模型'));
  await page.screenshot({path:resolve(shotDir,'06-stream.png'),fullPage:false});

  // 网关空闲断开：看门狗关闭后按检查点幂等重试
  await setRange('空闲阈值',5000);
  await setRange('上游卡顿',8000);
  await setRange('Token 速度',10);
  await page.getByRole('button',{name:'模拟网关空闲断开'}).click();
  await page.getByRole('button',{name:'自适应心跳'}).click();
  await page.getByRole('button',{name:'开始分析'}).click();
  await page.getByText('分析完成（本地规则演示，非真实模型）。').waitFor({timeout:40000});
  ok('网关空闲断开后可幂等重试完成',true);
  await page.screenshot({path:resolve(shotDir,'06b-retry.png'),fullPage:false});

  // 首字节超时且不重试：切换非流式降级
  await setRange('首字节延迟',40000);
  await page.getByRole('button',{name:'模拟网关空闲断开'}).click();
  await page.getByRole('button',{name:'自适应心跳'}).click();
  const minus=page.locator('.ss-control').filter({hasText:'最大重试'}).getByRole('button',{name:'−'});
  await minus.click();await minus.click();
  await page.getByRole('button',{name:'开始分析'}).click();
  await page.getByText(/已切换非流式降级/).waitFor({timeout:20000});
  ok('SSE 不可用时非流式降级返回完整结果',(await page.locator('.ss-console-body').textContent()).includes('非真实模型'));

  // 洞察工具
  await page.getByRole('tab',{name:/洞察工具/}).click();
  const tools=['证据保鲜期','评论区证据树','魔鬼质询','本地脱敏','不确定度传播','成本透镜'];
  for(const name of tools){
    const card=page.locator('.ss-panel').filter({has:page.getByRole('heading',{name,exact:true})});
    await card.getByRole('button',{name:'运行',exact:true}).click();
    await page.waitForTimeout(400);
  }
  const toolOuts=await page.locator('.ss-tool-out').count();
  ok('洞察工具全部可运行',toolOuts>=tools.length,`${toolOuts} 个输出`);
  await page.screenshot({path:resolve(shotDir,'07-tools.png'),fullPage:false});

  // 合规审计
  await page.getByRole('tab',{name:/合规审计/}).click();
  await page.getByText('图片上传次数').waitFor({timeout:10000});
  const stats=await page.locator('.ss-audit-stat').allTextContents();
  ok('合规审计零上传零抓取',stats[0]?.includes('0')&&stats[1]?.includes('0'),stats.join(' | '));
  await page.screenshot({path:resolve(shotDir,'08-audit.png'),fullPage:false});

  // 删除 + 撤销
  await page.getByRole('tab',{name:/证据库/}).click();
  await page.waitForTimeout(400);
  const before=await page.locator('.ss-ev-card').count();
  await page.locator('.ss-ev-card').first().click();
  await page.locator('.ss-drawer').waitFor();
  await page.locator('.ss-drawer').getByRole('button',{name:'删除',exact:true}).click();
  await page.waitForTimeout(600);
  const after=await page.locator('.ss-ev-card').count();
  ok('删除生效',after===before-1,`${before}->${after}`);
  await page.getByRole('button',{name:'撤销删除'}).click();
  await page.waitForTimeout(900);
  ok('撤销删除恢复内容',await page.locator('.ss-ev-card').count()===before);

  // 响应式验收
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>localStorage.removeItem('prism.entered.v1'));
  await page.reload({waitUntil:'networkidle'});
  await page.getByRole('button',{name:'进入截图证据工作台'}).click();
  await page.getByRole('heading',{name:'截图证据工作台'}).waitFor();
  const dims=await page.evaluate(()=>({sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth}));
  ok('移动端无横向溢出',dims.sw<=dims.cw+1,JSON.stringify(dims));
  await page.screenshot({path:resolve(shotDir,'09-mobile.png'),fullPage:false});

  // OCR 模型就绪后执行；否则验证优雅降级
  if(process.env.OCR_REQUIRED==='1'){
    const input=page.locator('input[type=file]');
    await input.setInputFiles(resolve(root,'scripts','assets','ocr-sample.png'));
    await page.locator('.ss-thumb').waitFor({timeout:10000});
    await page.getByRole('button',{name:'本地识别',exact:true}).click();
    await page.getByText('本地识别完成，请校对低置信度词后确认入库。').waitFor({timeout:120000});
    const ocrText=await page.locator('.ss-panel textarea').last().inputValue();
    const norm=ocrText.replace(/\s+/g,'');
    ok('真实中文 OCR 可用',/方案A/.test(norm)&&/预算有限/.test(norm),ocrText.slice(0,60).replace(/\s+/g,' '));
    await page.screenshot({path:resolve(shotDir,'10-ocr.png'),fullPage:false});
  }else{
    console.log('SKIP OCR（设置 OCR_REQUIRED=1 在模型就绪后复测）');
  }
}catch(e){
  failures.push('脚本异常：'+e.message);console.log('ERROR',e.stack||e.message);
  await page.screenshot({path:resolve(shotDir,'99-failure.png'),fullPage:false}).catch(()=>{});
}finally{
  await browser.close();
  try{
    const list=await fetch(base+'/api/screenshot/evidence').then(r=>r.json());
    const testRows=Array.isArray(list)?list.filter(e=>String(e.title||'').startsWith('验收证据')):[];
    for(const ev of testRows)await fetch(base+'/api/screenshot/evidence/'+encodeURIComponent(ev.id),{method:'DELETE',headers:{Origin:base}});
    console.log(`CLEANUP removed ${testRows.length} acceptance records`);
  }catch{}
}
ok('运行时无控制台错误',errors.length===0,errors.slice(0,5).join(' | '));
console.log(`\nRESULT ${failures.length===0?'PASS':'FAIL'} · failures=${failures.length} · screenshots=${shotDir}`);
if(failures.length)process.exit(1);