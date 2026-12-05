const fs=require('node:fs');
const path=require('node:path');
const {execSync}=require('node:child_process');

const WS='C:/Users/Admin/Desktop/workspace';
const STAGE=path.join(WS,'_handover_stage');
const EXCLUDE_DIRS=new Set(['.git','.cache','.playwright-cli','dist','.vite','coverage']);
const EXCLUDE_FILES=new Set(['.DS_Store']);

// 1. 清理暂存
fs.rmSync(STAGE,{recursive:true,force:true});
fs.mkdirSync(STAGE,{recursive:true});

// 2. 复制代码 + 依赖 + 凭证（robocopy 会漏文件，用 fs.cpSync）
console.log('复制 prism-web …');
fs.cpSync(path.join(WS,'prism-web'),path.join(STAGE,'prism-web'),{
  recursive:true,
  filter:(src)=>{
    const rel=path.relative(path.join(WS,'prism-web'),src);
    if(!rel)return true;
    const parts=rel.split(path.sep);
    if(parts.some(p=>EXCLUDE_DIRS.has(p)))return false;
    if(parts.some(p=>EXCLUDE_FILES.has(p)))return false;
    return true;
  }
});

// 3. 复制官方 skill
console.log('复制 .codebuddy/skills/zhihu …');
fs.cpSync(path.join(WS,'.codebuddy'),path.join(STAGE,'.codebuddy'),{recursive:true});

// 4. 复制包根说明（从项目内 docs/ 取，避免被上一步清理）
fs.copyFileSync(path.join(WS,'prism-web','docs','迁移包说明.md'),path.join(STAGE,'README-先看这里.md'));

// 5. 统计
const count=(dir)=>{let n=0;const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p);else n++;}};if(fs.existsSync(dir))walk(dir);return n;};
const size=(dir)=>{let s=0;const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p);else s+=fs.statSync(p).size;}};if(fs.existsSync(dir))walk(dir);return s;};
const nm=path.join(STAGE,'prism-web','node_modules');
console.log('node_modules 文件数:',count(nm),'体积:',(size(nm)/1048576).toFixed(1)+'MB');
console.log('.env 存在:',fs.existsSync(path.join(STAGE,'prism-web','.env')));
console.log('kb-docs:',fs.existsSync(path.join(STAGE,'prism-web','data','kb-docs'))?fs.readdirSync(path.join(STAGE,'prism-web','data','kb-docs')).length:0,'篇');
console.log('skill references:',fs.existsSync(path.join(STAGE,'.codebuddy','skills','zhihu','references'))?fs.readdirSync(path.join(STAGE,'.codebuddy','skills','zhihu','references')).length:0,'份');
console.log('总文件数:',count(STAGE));
