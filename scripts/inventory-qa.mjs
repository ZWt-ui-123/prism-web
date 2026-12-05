import {chromium} from '@playwright/test';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const outDir=resolve(root,'previews','qa');mkdirSync(outDir,{recursive:true});
const base='http://127.0.0.1:4319';
const browser=await chromium.launch({headless:true});
const page=await browser.newPage({viewport:{width:1440,height:900}});
const inventory={};
async function collect(name){
  await page.waitForTimeout(500);
  const data=await page.evaluate(()=>{
    const txt=(el)=>String(el.getAttribute('aria-label')||el.getAttribute('title')||el.innerText||el.value||'').trim().replace(/\s+/g,' ').slice(0,140);
    const visible=(el)=>!!(el.offsetWidth||el.offsetHeight||el.getClientRects().length);
    const buttons=[...document.querySelectorAll('button')].filter(visible).map(el=>({text:txt(el),disabled:!!el.disabled,cls:el.className}));
    const links=[...document.querySelectorAll('a')].filter(visible).map(el=>({text:txt(el),href:el.getAttribute('href')}));
    const fields=[...document.querySelectorAll('input,textarea,select')].filter(visible).map(el=>({tag:el.tagName,type:el.type||'',text:txt(el),placeholder:el.getAttribute('placeholder')||'',value:el.type==='password'?'***':String(el.value||'').slice(0,60)}));
    const headings=[...document.querySelectorAll('h1,h2,h3,h4')].filter(visible).map(el=>txt(el));
    return {url:location.href,buttons,links,fields,headings};
  });
  inventory[name]=data;
  console.log(`${name}: buttons=${data.buttons.length} links=${data.links.length} fields=${data.fields.length} headings=${data.headings.length}`);
}
async function nav(text){await page.locator('.sidebar').getByRole('button',{name:text,exact:true}).click();await page.waitForTimeout(400);}
try{
  await page.goto(base,{waitUntil:'networkidle'});
  await page.evaluate(()=>localStorage.setItem('prism.entered.v1','1'));
  await page.reload({waitUntil:'networkidle'});
  await collect('home');
  await nav('研究项目');await collect('projects');
  const proj=page.locator('.project-card').first();if(await proj.count()){await proj.click();await page.waitForTimeout(600);await collect('project');}
  await nav('检索与材料');await collect('records');
  const archive=page.locator('.archive-main').first();if(await archive.count()){await archive.click();await page.waitForTimeout(700);await collect('workspace');}
  await nav('复习自测');await collect('learning');
  await nav('研究成果');await collect('replay');
  await nav('报告工坊');await collect('artifacts');
  await nav('知乎能力');await collect('caps');
  await nav('连接与设置');await collect('settings');
  await nav('截图证据');await collect('screenshot');
  await nav('新手指引');await collect('experience');
  await nav('产品介绍');await collect('landing');
  writeFileSync(resolve(outDir,'inventory.json'),JSON.stringify(inventory,null,2));
  console.log('INVENTORY SAVED');
}catch(e){console.log('ERROR',e.stack||e.message);await page.screenshot({path:resolve(outDir,'inventory-error.png')});}
finally{await browser.close();}