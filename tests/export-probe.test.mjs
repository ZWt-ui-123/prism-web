// 导出边界独立探针：重写版
// 旧探针第 33 行要求 !/[<>]/u.test(md) 同时要求引文以 '> ' 前缀呈现，两条断言互斥。
// 本探针先剥离结构性块引用前缀 '> '，再断言用户字段无裸 <>，两条断言可同时成立。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exportMarkdown} from '../server/core.mjs';

function mdText(value){
  return String(value??'').replace(/[&<>\\`*_\[\]#|]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[ch] ?? '\\'+ch));
}

test('导出边界：用户字段注入被转义，块引用结构合法',()=>{
  const attack='<script>alert(1)</script> "quoted" `code` *bold* _em_ [link](javascript:x) # heading | table |';
  const field=(name)=>`${name}:${attack}`;
  const v={
    id:'probe',mode:'live',query:field('问题'),topicId:null,createdAt:'2026-01-01T00:00:00Z',
    sources:[{id:'source-边界',title:field('标题'),author:field('作者'),text:field('引文'),url:null,scope:'snippet',kind:'zhihu_search',retrievedAt:'2026-01-01T00:00:00Z',language:'zh'}],
    claims:[{id:'c1',lens:field('视角'),text:field('主张'),condition:field('条件'),kind:'test',review:'span_valid',
      evidence:{sourceId:'source-边界',start:0,end:field('引文').length,quote:field('引文')}}],
    limitations:[field('局限')]
  };
  const md=exportMarkdown(v);
  assert.equal(typeof md,'string');
  
  // 问题和模式标注
  assert.ok(md.startsWith('# '+mdText(v.query)+'\n\n模式：真实检索（摘要，不等于全文）\n'),'question and live mode');
  assert.ok(md.includes('创建时间：'+v.createdAt+'\n'),'timestamp retained');
  
  // 用户字段的精确字面序列化（8个字段）
  for (const [label, expected] of [
    ['lens', '### '+mdText(v.claims[0].lens)+'\n'],
    ['claim', '\n'+mdText(v.claims[0].text)+'\n'],
    ['condition', '条件（可能为模型候选，需复核）：'+mdText(v.claims[0].condition)+'\n'],
    ['quote', '> '+mdText(v.claims[0].evidence.quote).replaceAll('\n','\n> ')+'\n'],
    ['title', '来源：'+mdText(v.sources[0].title)+'\n'],
    ['author', '作者：'+mdText(v.sources[0].author)+'\n'],
    ['limitation', '## 局限\n- '+mdText(v.limitations[0])+'\n']
  ]) assert.ok(md.includes(expected), `${label}: exact literal serialization`);
  
  // 关键修复：先剥离结构性 '> ' 块引用前缀，再检查无裸尖括号
  const stripped=md.replace(/(^|\n)> /g,'$1');
  assert.ok(!/[<>]/u.test(stripped),'no raw HTML tag or angle-autolink delimiters outside blockquote markers');
  
  // 方括号转义检查
  for (let i=0;i<md.length;i++) if(md[i]==='['){
    let n=0;for(let j=i-1;j>=0&&md[j]==='\\';j--) n++;
    assert.equal(n%2,1,'link/image/reference opener is Markdown-escaped');
  }
  
  // 真实模式缺链接标注
  assert.ok(md.includes('来源：实际返回摘要未提供可用安全链接'));
  assert.ok(!md.includes('自编演示夹具')&&!md.includes('演示（自编材料'),'live URL absence is not demo');
  
  // 演示模式标注区分
  const demo=exportMarkdown({...v,mode:'demo'});
  assert.ok(demo.includes('模式：演示（自编材料，非知乎结果）'),'demo mode is labeled');
});

test('导出边界：所有危险字符被正确转义',()=>{
  const dangerous='<img src=x onerror=alert(1)> <iframe src="evil"></iframe> [click](javascript:alert(1))';
  const v={
    id:'probe2',mode:'demo',query:'测试'+dangerous,topicId:'rag',createdAt:'2026-01-01T00:00:00Z',
    sources:[{id:'s1',title:'标题'+dangerous,text:'安全内容',url:null,author:'作者',scope:'snippet',kind:'fixture',retrievedAt:'2026-01-01T00:00:00Z',language:'zh'}],
    claims:[{id:'c1',lens:'视角',text:'主张'+dangerous,condition:'条件',kind:'test',review:'ok',
      evidence:{sourceId:'s1',start:0,end:4,quote:'安全内容'}}],
    limitations:['局限'+dangerous]
  };
  const md=exportMarkdown(v);
  const stripped=md.replace(/(^|\n)> /g,'$1');
  assert.ok(!/[<>]/u.test(stripped),'dangerous HTML is escaped');
  assert.ok(!md.includes('[click](javascript:'),'dangerous markdown links are escaped');
  assert.ok(md.includes('&lt;img'),'HTML tags are entity-escaped');
});
