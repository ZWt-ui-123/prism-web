import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const dir=join(root,'data','kb-docs');
mkdirSync(dir,{recursive:true});
const B='http://127.0.0.1:4318/api';
const BASE_ID='7709052939344792596';

// GitHub 高质量开源文档（raw 直链）
const SOURCES=[
  {url:'https://raw.githubusercontent.com/ossu/computer-science/main/README.md',file:'OSSU 计算机科学自学路径.md',max:60000},
  {url:'https://raw.githubusercontent.com/kamranahmedse/developer-roadmap/master/README.md',file:'开发者技术路线图.md',max:60000},
  {url:'https://raw.githubusercontent.com/sindresorhus/awesome/main/readme.md',file:'Awesome 开源项目总目录.md',max:40000},
  {url:'https://raw.githubusercontent.com/EbookFoundation/free-programming-books/main/books/free-programming-books-zh.md',file:'免费编程中文书籍索引.md',max:60000},
  {url:'https://raw.githubusercontent.com/PrimalZed/awesome-clean-code/main/README.md',file:'整洁代码资料索引.md',max:30000}
];

let okDl=0;
const downloaded=[];
for(const s of SOURCES){
  try{
    const r=await fetch(s.url,{redirect:'follow',signal:AbortSignal.timeout(30000)});
    if(!r.ok)throw new Error('HTTP '+r.status);
    let text=await r.text();
    if(text.length<2000)throw new Error('内容过短 '+(text.length/1024).toFixed(1)+'KB');
    text=text.slice(0,s.max);
    writeFileSync(join(dir,s.file),'# 来源：'+s.url+'\n\n'+text,'utf8');
    okDl++;downloaded.push(s.file);
    console.log('下载 OK:',s.file,(text.length/1024).toFixed(1)+'KB');
  }catch(e){
    console.log('下载失败:',s.file,'—',e.message);
  }
}
console.log(`下载完成：${okDl}/${SOURCES.length}`);

// 上传下载到的文档
let ok=0,fail=0;
for(const f of downloaded){
  try{
    const buf=readFileSync(join(dir,f));
    const fd=new FormData();
    fd.append('File',new Blob([buf],{type:'text/markdown'}),f);
    fd.append('KnowledgeBaseID',BASE_ID);
    const r=await fetch(B+'/knowledge/upload',{method:'POST',headers:{Origin:'http://127.0.0.1:4318'},body:fd});
    const d=await r.json().catch(()=>({}));
    if(r.ok){ok++;console.log('上传 OK:',f,(buf.length/1024).toFixed(1)+'KB');}
    else{fail++;console.log('上传失败:',f,r.status,d.error||'');}
  }catch(e){fail++;console.log('上传异常:',f,e.message);}
}
console.log(`上传完成：成功 ${ok} / 失败 ${fail}`);
