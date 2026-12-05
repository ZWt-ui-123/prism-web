import React,{useEffect,useState,lazy,Suspense} from 'react';
import {createRoot} from 'react-dom/client';
import {Compass,Network,BookOpen,FolderOpen,Settings,Plus,Triangle,Sparkles,ShieldCheck,ChevronRight,ChevronDown,Menu,Info,X,AlertCircle,LoaderCircle,CheckCircle2,Flame,GitCompareArrows,Library,Database,User,ArrowLeft,ListChecks,FileText,Play,GraduationCap,History,Layers3,Search,ImagePlus} from 'lucide-react';
import type {Exploration,Claim,ArchiveItem,Health,RetrievalBranch} from './types';
import {api,json,apiUrl} from './api';
import {date,navs,navGroups,NAV_ALIAS,CAPS_TABS,RECORDS_TABS} from './utils';
import {Mascot} from './components/Mascot';
import {ErrorBoundary} from './components/ErrorBoundary';
import {CommandPalette} from './components/CommandPalette';
import {LandingPage} from './pages/LandingPage';
import './style.css';
import './polish.css';
import './features.css';
import './projects.css';
import './home-tools.css';
import './landing.css';
import './motion.css';
import './features-v2.css';
import './screenshot.css';

// 页面级代码分割：首屏只加载介绍页/首页，其余页面按需加载
const HomePage=lazy(()=>import('./pages/HomePage').then(m=>({default:m.HomePage})));
const WorkspacePage=lazy(()=>import('./pages/WorkspacePage').then(m=>({default:m.WorkspacePage})));
const LearningPage=lazy(()=>import('./pages/LearningPage').then(m=>({default:m.LearningPage})));
const SettingsPage=lazy(()=>import('./pages/SettingsPage').then(m=>({default:m.SettingsPage})));
const ProjectsPage=lazy(()=>import('./pages/ProjectsPage').then(m=>({default:m.ProjectsPage})));
const ProjectPage=lazy(()=>import('./pages/ProjectPage').then(m=>({default:m.ProjectPage})));
const ArtifactsPage=lazy(()=>import('./pages/ArtifactsPage').then(m=>({default:m.ArtifactsPage})));
const ReplayPage=lazy(()=>import('./pages/ReplayPage').then(m=>({default:m.ReplayPage})));
const ExperiencePage=lazy(()=>import('./pages/ExperiencePage').then(m=>({default:m.ExperiencePage})));
// 这两个页面此前是静态导入，导致预取用的动态 import 无法拆出独立 chunk；
// 改为与其余页面一致的懒加载后，悬停预取才真正生效。
const CapsPage=lazy(()=>import('./pages/CapsPage').then(m=>({default:m.CapsPage})));
const RecordsHubPage=lazy(()=>import('./pages/RecordsHubPage').then(m=>({default:m.RecordsHubPage})));
const ScreenshotPage=lazy(()=>import('./pages/ScreenshotPage').then(m=>({default:m.ScreenshotPage})));

// 悬停/聚焦侧栏时预取对应 chunk；与 lazy 指向同一模块，浏览器缓存后点击即时打开
const prefetchLoaders:Record<string,()=>Promise<unknown>>={
 home:()=>import('./pages/HomePage'),
 projects:()=>import('./pages/ProjectsPage'),
 workspace:()=>import('./pages/WorkspacePage'),
 experience:()=>import('./pages/ExperiencePage'),
 replay:()=>import('./pages/ReplayPage'),
 artifacts:()=>import('./pages/ArtifactsPage'),
 learning:()=>import('./pages/LearningPage'),
 settings:()=>import('./pages/SettingsPage'),
 project:()=>import('./pages/ProjectPage'),
 caps:()=>import('./pages/CapsPage'),
 records:()=>import('./pages/RecordsHubPage'),
 screenshot:()=>import('./pages/ScreenshotPage')
};
function prefetchPage(id:string){
  const loader=prefetchLoaders[NAV_ALIAS[id]||id];
  if(loader)void loader().catch(()=>{});
}

const navIcons:Record<string,React.ComponentType<{size?:number;strokeWidth?:number}>>={home:Compass,projects:ListChecks,workspace:Network,experience:GraduationCap,records:History,replay:Play,artifacts:FileText,learning:BookOpen,caps:Database,screenshot:ImagePlus};
const pageTitles:Record<string,string>={settings:'设置',projects:'研究项目',project:'研究项目',artifacts:'报告工坊',replay:'研究成果',experience:'新手指引',caps:'知乎能力',records:'检索与材料',workspace:'材料研读',learning:'复习自测',screenshot:'截图证据'};

const ENTERED_KEY='prism.entered.v1';
// 首次访问先看到介绍页；点「开始使用」后记住选择，刷新/重开都直接进入应用，不会卡回介绍页
function initialPage(){
  try{return localStorage.getItem(ENTERED_KEY)==='1'?'home':'landing';}catch{return 'landing';}
}
function markEntered(){
  try{localStorage.setItem(ENTERED_KEY,'1');}catch{/* 无痕模式下忽略，仅本次会话生效 */}
}

function App(){
  const [page,setPage]=useState(initialPage),[history,setHistory]=useState<ArchiveItem[]>([]),[health,setHealth]=useState<Health|null>(null);
  const [query,setQuery]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [customPlan,setCustomPlan]=useState<RetrievalBranch[]|null>(null);
  const [result,setResult]=useState<Exploration|null>(null),[view,setView]=useState('claims'),[selected,setSelected]=useState<Claim|null>(null),[filter,setFilter]=useState('全部条件'),[term,setTerm]=useState(''),[drawer,setDrawer]=useState(false),[mobile,setMobile]=useState(false);
  const [depth,setDepth]=useState('standard'),[external,setExternal]=useState(false),[analyze,setAnalyze]=useState(false),[sort,setSort]=useState('relevance'),[externalFilter,setExternalFilter]=useState(''),[displayLimit,setDisplayLimit]=useState(32);
  const [progress,setProgress]=useState<Record<string,boolean>>({}),[condition,setCondition]=useState('尚未指定'),[sensitivity,setSensitivity]=useState(false),[excluded,setExcluded]=useState(''),[answer,setAnswer]=useState(''),[feedback,setFeedback]=useState('');
  const [projectId,setProjectId]=useState<string|null>(null),[replayId,setReplayId]=useState<string|null>(null),[projectTab,setProjectTab]=useState('overview');
  const [capsTab,setCapsTab]=useState('hot'),[recordsTab,setRecordsTab]=useState('archive');
  const [cmdkOpen,setCmdkOpen]=useState(false);
  // 侧栏折叠状态：三组导航 + 最近探索，记忆到本机
  const [navCollapsed,setNavCollapsed]=useState<Record<string,boolean>>(()=>{
    try{return JSON.parse(localStorage.getItem('prism.nav.collapsed.v1')||'{}');}catch{return {};}
  });
  const isNavCollapsed=(key:string)=>navCollapsed[key]??(key==='recent');
  function toggleNav(key:string){
    setNavCollapsed(prev=>{
      const next={...prev,[key]:!isNavCollapsed(key)};
      try{localStorage.setItem('prism.nav.collapsed.v1',JSON.stringify(next));}catch{/* 无痕模式忽略 */}
      return next;
    });
  }

  // 命令面板：⌘/Ctrl + K 随时跳转页面、搜索记录或成果
  useEffect(()=>{
    const onKey=(e:KeyboardEvent)=>{
      if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setCmdkOpen(v=>!v);}
      if(e.key==='Escape')setCmdkOpen(false);
    };
    window.addEventListener('keydown',onKey);
    return()=>window.removeEventListener('keydown',onKey);
  },[]);

  async function refresh(){
    try{
      const[h,a]=await Promise.all([api<Health>('/health'),api<ArchiveItem[]>('/explorations')]);
      setHealth(h);setHistory(a);
    }catch(e:unknown){
      setHealth(null);
      setError('本地服务未就绪：'+(e instanceof Error?e.message:String(e))+'。请确认后端已启动。');
    }
  }
  useEffect(()=>{void refresh();},[]);
  // OAuth 回调返回后提示结果，并清理地址栏参数
  useEffect(()=>{
    const result=new URLSearchParams(window.location.search).get('oauth');
    if(!result)return;
    if(result==='ok'){setPage('mine');setNotice('知乎账号授权成功。');}
    else setError('知乎授权未完成。若在授权页取消，属于正常情况，可重新发起登录。');
    window.history.replaceState(null,'',window.location.pathname);
  },[]);
  useEffect(()=>{window.scrollTo({top:0,left:0,behavior:'instant'});},[page,result?.id]);
  useEffect(()=>{const close=(e:KeyboardEvent)=>{if(e.key==='Escape'){setDrawer(false);setMobile(false);}};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close);},[]);
  useEffect(()=>{if(!notice)return;const id=setTimeout(()=>setNotice(''),4500);return()=>clearTimeout(id);},[notice]);

  // 操作历史栈：用于返回上一步；项目页与研究回放各自的标识一并保存
  const [historyStack,setHistoryStack]=useState<Array<{page:string;result:Exploration|null;projectId:string|null;replayId:string|null;projectTab:string}>>([]);
  function pushHistory(){
    setHistoryStack(prev=>[...prev.slice(-9),{page,result,projectId,replayId,projectTab}]);
  }
  function goBack(){
    setHistoryStack(prev=>{
      if(prev.length===0)return prev;
      const last=prev[prev.length-1];
      setPage(last.page);
      setResult(last.result);
      setProjectId(last.projectId);
      setReplayId(last.replayId);
      setProjectTab(last.projectTab);
      return prev.slice(0,-1);
    });
    setMobile(false);setError('');
  }
  function openProject(id:string,tab?:string){
    pushHistory();setProjectId(id);setProjectTab(tab||'overview');setPage('project');setMobile(false);setError('');
  }
  function openReplay(id:string){
    pushHistory();setReplayId(id);setPage('replay');setMobile(false);setError('');
  }
  function navigate(p:string){
    // 介绍页不进入返回栈：避免「返回」把用户带出工作流、退回介绍页
    if(p==='landing'){setPage(p);setMobile(false);return;}
    // 旧路由别名：hot/ask/knowledge/mine → 知乎能力中心；archive/library → 检索与材料
    if(NAV_ALIAS[p]){
      const alias=NAV_ALIAS[p];
      if(alias==='caps')setCapsTab(CAPS_TABS[p]||'hot');
      if(alias==='records')setRecordsTab(RECORDS_TABS[p]||'archive');
      p=alias;
    }
    if(p!==page&&page!=='landing')pushHistory();
    setPage(p);setMobile(false);setError('');
  }
  function enterApp(target?:string){
    markEntered();
    setPage(target||'home');setMobile(false);setError('');
  }

  // 在研究内部打开指定视角；没有研究时按视角类型分别引导到不同入口
  function openWorkspace(view?:string,withDrawer?:boolean){
    if(!result){
      const compare=view==='compare';
      setNotice(compare?'先完成一次真实研究，才能在研究中查看分歧对照。':'已有材料都汇总在材料库；完成研究后可打开证据面板。');
      navigate(compare?'hot':'library');
      return;
    }
    setView(view||'claims');setDrawer(Boolean(withDrawer));navigate('workspace');
  }

  async function load(id:string){setError('');try{const r=await api<Exploration>('/explorations/'+encodeURIComponent(id));if(r.mode==='demo'){setError('该记录是历史演示数据，已从产品中排除。');return;}pushHistory();setResult(r);setSelected(r.claims[0]||null);setFilter('全部条件');setCondition('尚未指定');setExcluded('');setView('claims');setDrawer(false);setSensitivity(false);setAnswer('');setFeedback('');setPage('workspace');const p=await api<{task_id:string;done:number}[]>('/explorations/'+id+'/progress');setProgress(Object.fromEntries(p.map((x:{task_id:string;done:number})=>[x.task_id,Boolean(x.done)])));}catch(e:unknown){setError(String(e));}}

  async function explore(){
    const q=query.trim();
    if(q.length<2){setError('先写下一个至少两个字的问题。');return;}
    if(!health?.credential.configured){setError('服务端未配置知乎凭证，真实检索无法执行。请在项目根目录的 .env 中配置后重启服务。');return;}
    setBusy(true);setError('');
    try{
      const opts=json({query:q,depth,external,analyze,sort,plan:customPlan||undefined,displayLimit,externalFilter:(external&&!questionMode&&externalFilter.trim())?externalFilter.trim().slice(0,300):undefined});
      opts.headers={...opts.headers,'Idempotency-Key':crypto.randomUUID()};
      const r=await api<Exploration>('/explorations',opts);
      setResult(r);setSelected(r.claims[0]||null);setPage('workspace');setView('claims');setFilter('全部条件');setProgress({});setCondition('尚未指定');setExcluded('');setQuery('');setCustomPlan(null);setDrawer(false);setSensitivity(false);setAnswer('');setFeedback('');
      await refresh();
    }catch(e){
      setError(e instanceof Error?e.message:String(e));
    }finally{setBusy(false);}
  }

  async function toggleTask(id:string){if(!result)return;try{const p=await api<{task_id:string;done:number}[]>('/explorations/'+result.id+'/progress',json({taskId:id,done:!progress[id]},'PUT'));setProgress(Object.fromEntries(p.map((x:{task_id:string;done:number})=>[x.task_id,Boolean(x.done)])));}catch(e:unknown){setError(String(e));}}

  async function remove(id:string){if(!confirm('删除这次探索及其学习完成记录？删除不可撤销。'))return;try{await api('/explorations/'+id,{method:'DELETE'});if(result?.id===id){setResult(null);setSelected(null);}await refresh();setNotice('探索及对应学习记录已删除。');}catch(e:unknown){setError(String(e));}}

  const questionMode=/^https:\/\/(?:www\.)?zhihu\.com\/question\/\d+\/?(?:\?.*)?$/.test(query.trim());

  // 介绍页独立渲染：不带侧栏与顶栏，不参与返回栈
  if(page==='landing')return <LandingPage health={health} onEnter={enterApp}/>;

  // 运行时警示必须区分「存储」与「共享额度」两类故障，不能一律说成存储只读。
  const quotaIssue=Boolean(health?.quota?.mode==='redis'&&health.quota.lastError);
  const runtimeBanner=health&&health.status!=='ok'
    ? [quotaIssue?'共享额度存储不可用，计费请求会被拒绝；请检查 Redis 连接。':null,
       health.status==='unhealthy'?'存储为只读：写操作已禁用，请挂载可写目录后重启。':null,
       health.status==='degraded'&&!quotaIssue?'存储持久性尚未验证：重启可能丢失评审数据，请及时导出台账。':null]
      .filter(Boolean).join(' ')
    : '';
  return <div className="app-shell">
    {runtimeBanner&&<div className="runtime-banner" role="status">{runtimeBanner}</div>}
    {/* 跳过导航：键盘用户每页都要 Tab 过十余个导航项才能到正文，
        这是 WCAG 2.4.1 Bypass Blocks 的标准解法。平时隐藏，聚焦时显形。 */}
    <a className="skip-link" href="#prism-main-content" onClick={e=>{
      e.preventDefault();
      const el=document.getElementById('prism-main-content');
      if(el){el.focus();el.scrollIntoView({block:'start'});}
    }}>跳到主要内容</a>
    {mobile&&<button className="navigation-backdrop" aria-label="收起导航" onClick={()=>setMobile(false)}/>}
    {drawer&&page==='workspace'&&<button className="evidence-backdrop" aria-label="关闭证据遮罩" onClick={()=>setDrawer(false)}/>}
    <aside className={'sidebar '+(mobile?'open':'')}>
      <button className="brand" onClick={()=>navigate('home')} aria-label="知衡首页"><span className="brand-mark"><Triangle size={23} strokeWidth={1.5}/><span/></span><span>知衡 <small>PRISM</small></span></button>
      <button className="new-exploration" onClick={()=>{navigate('home');setQuery('');}}><Plus size={17}/>新建探索 <span>↗</span></button>
      <div className="sidebar-scroll">
        {navGroups.map(g=>{
          const collapsed=isNavCollapsed(g.label);
          return <div key={g.label} className={'nav-group '+(collapsed?'is-collapsed':'')}>
            <button className="nav-group-toggle" onClick={()=>toggleNav(g.label)} aria-expanded={!collapsed} aria-controls={'nav-group-'+g.label}>
              <span className="nav-group-name">{g.label}</span>
              <span className="nav-group-count">{g.items.length}</span>
              {collapsed?<ChevronRight size={12}/>:<ChevronDown size={12}/>}
            </button>
            <div className="nav-group-body" id={'nav-group-'+g.label} data-collapsed={collapsed}>
              <div className="nav-group-clip">
                <nav>{g.items.map(n=>{const Icon=navIcons[n.id]||Compass;return <button key={n.id} className={page===n.id?'active':''} onClick={()=>navigate(n.id)} onMouseEnter={()=>prefetchPage(n.id)} onFocus={()=>prefetchPage(n.id)}><Icon size={16}/>{n.label}{page===n.id&&<span className="nav-dot"/>}</button>;})}</nav>
              </div>
            </div>
          </div>;
        })}
      </div>
      <div className={'sidebar-recent nav-group '+(isNavCollapsed('recent')?'is-collapsed':'')}>
        <button className="nav-group-toggle" onClick={()=>toggleNav('recent')} aria-expanded={!isNavCollapsed('recent')} aria-controls="nav-group-recent">
          <span className="nav-group-name">最近探索</span>
          <span className="nav-group-count">{history.length.toString().padStart(2,'0')}</span>
          {isNavCollapsed('recent')?<ChevronRight size={12}/>:<ChevronDown size={12}/>}
        </button>
        <div className="nav-group-body" id="nav-group-recent" data-collapsed={isNavCollapsed('recent')}>
          <div className="nav-group-clip">
            {history.slice(0,5).map(h=><button key={h.id} className="recent-item" onClick={()=>void load(h.id)}><span className="recent-dot"/>{h.query}</button>)}
            {!history.length&&<p className="recent-empty">完成一次真实检索后，<br/>会出现在这里。</p>}
            {history.length>5&&<button className="recent-more" onClick={()=>navigate('archive')}>查看全部 {history.length} 条 <ChevronRight size={12}/></button>}
          </div>
        </div>
      </div>
      <div className="sidebar-bottom"><button className="settings" onClick={()=>setCmdkOpen(true)}><Search size={17}/>快速跳转 <kbd className="cmdk-hint">⌘K</kbd></button><button className={page==='settings'?'settings active':'settings'} onClick={()=>navigate('settings')}><Settings size={17}/>连接与设置</button><button className={page==='landing'?'settings active':'settings'} onClick={()=>navigate('landing')}><Info size={17}/>产品介绍</button><div className="local-profile"><span>P</span><div>个人探索空间<small>本机数据 · 仅你可见</small></div><ShieldCheck size={15}/></div></div>
    </aside>
    <div className="main-shell"><header className="topbar"><div>
      {historyStack.length>0&&<button className="icon-btn back-btn" onClick={goBack} aria-label="返回上一步" title="返回上一步"><ArrowLeft size={18}/></button>}
      <button className="mobile-menu icon-btn" onClick={()=>setMobile(!mobile)} aria-label="切换导航"><Menu size={20}/></button>
      <span className="breadcrumb">知衡 <ChevronRight size={12}/> <strong>{pageTitles[page]||navs.find(n=>n.id===page)?.label}</strong></span>
    </div><div className="topbar-actions"><button className="connection" onClick={()=>navigate('settings')} title="点击查看服务与凭证状态详情"><i className={health?.localService.running?'online':''}/>{health?(health.credential.configured?'本地服务 · 凭证已配置':'本地服务 · 凭证未配置'):'服务未连接'}</button><span className="version">v0.7</span><button className="icon-btn" onClick={()=>{navigate('settings');setNotice('查看当前能力与数据说明。');}} aria-label="查看说明"><Info size={17}/></button></div></header>
    {error&&<div className="error-banner" role="alert"><AlertCircle size={17}/><span>{error.replace(/^Error: /,'')}</span><button aria-label="关闭错误" onClick={()=>setError('')}><X size={16}/></button></div>}
    {busy&&<div className="busy-banner" role="status"><LoaderCircle className="spin" size={17}/>正在检索知乎真实内容…<span>仅执行计划内的有界查询，不自动重试</span></div>}
    
    <ErrorBoundary pageKey={pageTitles[page]||page} onGoHome={()=>navigate('home')}>
    <Suspense fallback={<div className="page-suspense"><LoaderCircle className="spin" size={22}/><span>正在加载页面…</span></div>}>
    <div id="prism-main-content" tabIndex={-1}>
    {page==='home'&&<HomePage {...{busy,query,setQuery,depth,setDepth,external,setExternal,externalFilter,setExternalFilter,analyze,setAnalyze,sort,setSort,displayLimit,setDisplayLimit,questionMode,onSubmit:()=>void explore(),navigate,setNotice,setError,health,history,load,openProject,openWorkspace,onPlanChange:setCustomPlan}}/>}
    {page==='projects'&&<ProjectsPage {...{navigate,openProject,history,setNotice,setError}}/>}
    {page==='project'&&<ProjectPage {...{id:projectId,initialTab:projectTab,history,load,openReplay,navigate,setNotice,setError}}/>}
    {page==='artifacts'&&<ArtifactsPage {...{navigate,openProject,setError}}/>}
    {page==='replay'&&<ReplayPage {...{explorationId:replayId,history,setNotice,setError,load,navigate,openReplay,openProject}}/>}
    {page==='experience'&&<ExperiencePage {...{navigate,openProject,setNotice,setError}}/>}
    {page==='caps'&&<CapsPage {...{tab:capsTab,setTab:setCapsTab,setNotice,setQuery,navigate,setError,askNavigate:navigate,setAskNotice:setNotice}}/>}
    {page==='records'&&<RecordsHubPage {...{tab:recordsTab,setTab:setRecordsTab,history,term,setTerm,load,remove,navigate,setNotice}}/>}
    {page==='workspace'&&<WorkspacePage {...{result,selected,setSelected,drawer,setDrawer,filter,setFilter,condition,setCondition,view,setView,navigate,setQuery,setNotice,sensitivity,setSensitivity,excluded,setExcluded,openProject,openReplay}}/>}
    {page==='screenshot'&&<ScreenshotPage {...{navigate,setNotice,setError}}/>}
    {page==='learning'&&<LearningPage {...{result,progress,toggleTask,navigate,answer,setAnswer,feedback,setFeedback,setError,load}}/>}
    {page==='settings'&&<SettingsPage {...{health,refresh,setError,navigate}}/>}
    </div>
    </Suspense>
    </ErrorBoundary>

    <footer className="global-footer"><span className="mini-logo">△</span> 知衡 <span>在多元回答中找到脉络。</span><span className="footer-right">本地运行 · 数据不离开你的电脑</span></footer>
    </div>
    <Mascot busy={busy}/>
    <CommandPalette open={cmdkOpen} onClose={()=>setCmdkOpen(false)} navigate={navigate} load={id=>void load(id)} openReplay={openReplay} history={history}/>
    {notice&&<div className="toast" role="status"><CheckCircle2 size={17}/>{notice}</div>}
  </div>;
}

// 根级错误边界：页面级边界只能保护被它包裹的页面组件，
// 而 App 自身（侧栏、顶栏、最近探索列表等）渲染抛错仍会整树卸载导致白屏。
// 这里在最外层再兜一次，保证任何情况下用户都能看到可读的错误与恢复入口。
createRoot(document.getElementById('root')!).render(
  <ErrorBoundary pageKey="应用主界面" onGoHome={()=>{location.href=apiUrl('/');}}>
    <App/>
  </ErrorBoundary>
);
