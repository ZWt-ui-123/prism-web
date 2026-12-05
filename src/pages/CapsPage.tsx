import React from 'react';
import {Flame,Sparkles,Database,User} from 'lucide-react';
import {HotPage} from './HotPage';
import {AskPage} from './AskPage';
import {KnowledgePage} from './KnowledgePage';
import {MinePage} from './MinePage';

type Props={
  tab:string;setTab:(v:string)=>void;
  // 热榜
  setNotice:(v:string)=>void;setQuery:(v:string)=>void;navigate:(p:string)=>void;setError:(v:string)=>void;
  // 直答
  askNavigate:(p:string)=>void;
  // 知识库 / 我的知乎
  setAskNotice:(v:string)=>void;
};

const tabs=[
  {id:'hot',label:'热榜与发现',icon:Flame,hint:'真实榜单，可按你的关注排序'},
  {id:'ask',label:'直答助手',icon:Sparkles,hint:'带着出处回答，不凭空生成'},
  {id:'knowledge',label:'知识库',icon:Database,hint:'已存资料，可检索原文'},
  {id:'mine',label:'我的知乎',icon:User,hint:'创作数据、收藏与关注'}
];

/** 知乎能力中心：把四个低频但重要的平台能力收进一个入口，减少一级导航。 */
export function CapsPage({tab,setTab,setNotice,setQuery,navigate,setError,askNavigate,setAskNotice}:Props){
  return <main className="page caps-page">
    <div className="caps-tabs" role="tablist" aria-label="知乎能力">
      {tabs.map(t=><button key={t.id} role="tab" aria-selected={tab===t.id} className={'caps-tab '+(tab===t.id?'active':'')} onClick={()=>setTab(t.id)}>
        <t.icon size={17}/><span><strong>{t.label}</strong><small>{t.hint}</small></span>
      </button>)}
    </div>
    {tab==='hot'&&<HotPage {...{setNotice,setQuery,navigate,setError}}/>}
    {tab==='ask'&&<AskPage {...{navigate:askNavigate,setNotice:setAskNotice}}/>}
    {tab==='knowledge'&&<KnowledgePage {...{navigate,setNotice,setError}}/>}
    {tab==='mine'&&<MinePage {...{setNotice,setError}}/>}
  </main>;
}
