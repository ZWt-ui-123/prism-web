const {execSync,spawn}=require('node:child_process');
const path=require('node:path');
const port=process.argv[2]||'4318';
try{
  const out=execSync(`powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort ${port} -State Listen | Select-Object -ExpandProperty OwningProcess -Unique"`).toString().trim();
  for(const pid of out.split(/\s+/).filter(Boolean)){
    try{execSync(`powershell -NoProfile -Command "Stop-Process -Id ${pid} -Force -ErrorAction SilentlyContinue"`);console.log('stopped',pid);}catch{}
  }
}catch{console.log('no listener');}
setTimeout(()=>{
  const c=spawn(process.execPath,['server/index.mjs'],{cwd:path.resolve(__dirname,'..'),detached:true,stdio:'ignore',windowsHide:true});
  c.unref();console.log('restarted');
},1200);
