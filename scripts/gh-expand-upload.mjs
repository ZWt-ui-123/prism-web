import {readFileSync,readdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=dirname(dirname(fileURLToPath(import.meta.url)));
const dir=join(root,'data','kb-docs');
const B='http://127.0.0.1:4318/api';
const BASE_ID='7709052939344792596';
const files=readdirSync(dir).filter(f=>f.startsWith('gh2-')&&f.endsWith('.md'));
let ok=0,fail=0;
for(const f of files){
  try{
    const buf=readFileSync(join(dir,f));
    const fd=new FormData();
    fd.append('File',new Blob([buf],{type:'text/markdown'}),f);
    fd.append('KnowledgeBaseID',BASE_ID);
    const r=await fetch(B+'/knowledge/upload',{method:'POST',headers:{Origin:'http://127.0.0.1:4318'},body:fd});
    const d=await r.json().catch(()=>({}));
    if(r.ok){ok++;console.log('OK',f,(buf.length/1024).toFixed(1)+'KB');}
    else{fail++;console.log('FAIL',f,r.status,d.error||'');}
  }catch(e){fail++;console.log('ERR',f,e.message);}
}
const items=await (await fetch(B+'/knowledge/bases/'+BASE_ID+'/items',{headers:{Origin:'http://127.0.0.1:4318'}})).json();
console.log('uploaded',ok,'failed',fail,'| total items',items.total??items.items?.length);
