import React from 'react';
import {History,Layers3} from 'lucide-react';
import {ArchivePage} from './ArchivePage';
import {LibraryPage} from './LibraryPage';

type Props={
  tab:string;setTab:(v:string)=>void;
  history:Parameters<typeof ArchivePage>[0]['history'];
  term:string;setTerm:(v:string)=>void;
  load:(id:string)=>void;remove:(id:string)=>void;
  navigate:(p:string)=>void;setNotice:(v:string)=>void;
};

const tabs=[
  {id:'archive',label:'搜索记录',icon:History,hint:'按搜索次数组织：每搜一次一条'},
  {id:'materials',label:'材料总览',icon:Layers3,hint:'按材料组织：所有来源放在一起'}
];

/** 检索与材料：两种组织方式并列，消除「探索档案 vs 材料库」的界限模糊。 */
export function RecordsHubPage({tab,setTab,history,term,setTerm,load,remove,navigate,setNotice}:Props){
  return <main className="page records-hub">
    <div className="caps-tabs" role="tablist" aria-label="检索与材料">
      {tabs.map(t=><button key={t.id} role="tab" aria-selected={tab===t.id} className={'caps-tab '+(tab===t.id?'active':'')} onClick={()=>setTab(t.id)}>
        <t.icon size={17}/><span><strong>{t.label}</strong><small>{t.hint}</small></span>
      </button>)}
    </div>
    {tab==='archive'&&<ArchivePage {...{history,term,setTerm,load,remove,navigate}}/>}
    {tab==='materials'&&<LibraryPage {...{navigate,load,setNotice}}/>}
  </main>;
}
