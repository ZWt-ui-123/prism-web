import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pruneDist} from '../scripts/prune-dist.mjs';

function fixture(t){
  const dist=mkdtempSync(join(tmpdir(),'prism-dist-test-'));
  t.after(()=>rmSync(dist,{recursive:true,force:true}));
  mkdirSync(join(dist,'assets'),{recursive:true});
  const put=(name,content)=>writeFileSync(join(dist,'assets',name),content);
  return {dist,put};
}

test('增量构建保留首页、懒加载页面、共享 chunk、CSS 与图片的完整依赖图',t=>{
  const {dist,put}=fixture(t);
  writeFileSync(join(dist,'index.html'),'<script type="module" src="/assets/index-new.js"></script><link rel="stylesheet" href="/assets/index-new.css">');
  put('index-new.js','import "./shared-new.js";const page=()=>import("./HomePage-new.js");const preload=["assets/PageHeading-new.js","assets/index-new.css"];');
  put('HomePage-new.js','import {x} from "./shared-new.js";import "./home-new.css";');
  put('PageHeading-new.js','export default 1;');
  put('shared-new.js','export const x=1;');
  put('home-new.css','.home{background:url("./home-new.png")}');
  put('home-new.png','image');
  put('index-new.css','body{color:red}');
  put('HomePage-old.js','stale');
  put('shared-old.js','stale');
  put('old.png','stale');

  pruneDist(dist);

  for(const name of ['index-new.js','HomePage-new.js','PageHeading-new.js','shared-new.js','home-new.css','home-new.png','index-new.css']){
    assert.equal(existsSync(join(dist,'assets',name)),true,`${name} 不应被删除`);
  }
  for(const name of ['HomePage-old.js','shared-old.js','old.png']){
    assert.equal(existsSync(join(dist,'assets',name)),false,`${name} 应被清理`);
  }
});

test('依赖图不完整时构建失败，并且不删除任何现有产物',t=>{
  const {dist,put}=fixture(t);
  writeFileSync(join(dist,'index.html'),'<script type="module" src="/assets/index-new.js"></script>');
  put('index-new.js','import "./shared-new.js";import("./HomePage-new.js")');
  put('HomePage-new.js','export default 1;');
  put('stale.js','stale');

  assert.throws(()=>pruneDist(dist),/构建依赖缺失：assets\/shared-new\.js/);
  assert.equal(existsSync(join(dist,'assets','stale.js')),true);
  assert.equal(existsSync(join(dist,'assets','HomePage-new.js')),true);
});
