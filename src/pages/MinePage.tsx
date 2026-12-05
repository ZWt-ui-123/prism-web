import React,{useState,useEffect} from 'react';
import {User,LogIn,LogOut,RefreshCw,FileText,MessageSquare,LoaderCircle,ShieldCheck,ExternalLink,ChevronRight,TrendingUp} from 'lucide-react';
import {PageHeading} from '../components/PageHeading';
import type {OAuthStatus,CreatorStats,CreatorContent,CreatorComments,FolloweeItem,CollectionItem,FavlistItem,FavlistContentsPage} from '../types';
import {fetchOAuthStatus,fetchCreatorStats,fetchCreatorContent,fetchCreatorComments,logoutOAuth,fetchUserFollowees,fetchUserCollections,fetchUserFavlists,fetchFavlistContents,saveCreatorSnapshot,fetchCreatorSnapshots,apiUrl} from '../api';
import type {CreatorSnapshot} from '../types';

type Props={setNotice:(v:string)=>void;setError:(v:string)=>void};

// 接口返回的是英文字段名，界面上统一显示中文
const FIELD_LABELS:Record<string,string>={
  // 区块标题
  Metrics:'内容指标',Audience:'受众画像',CreationCounts:'创作数量',
  Followers:'粉丝概览',FollowerDetails:'粉丝明细',FollowerProfile:'粉丝画像',
  ContentType:'内容类型',
  // 指标
  Updated:'更新时间',Date:'统计日期',
  ViewCount:'阅读量',PlayCount:'播放量',UpvoteCount:'赞同数',CommentCount:'评论数',
  LikeCount:'喜欢数',CollectCount:'收藏数',ShareCount:'分享数',RepinCount:'转发数',
  PublishCount:'发布数',ClickRate:'点击率',ReadFinishedRate:'阅读完成率',
  PlayFinishedRate:'播放完成率',
  IncreasedUpvoteCount:'新增赞同',DecreasedUpvoteCount:'减少赞同',
  IncreasedLikeCount:'新增喜欢',DecreasedLikeCount:'减少喜欢',
  PageShowUV:'曝光用户数',NewFollowerCount:'新增关注',
  FollowerConversionRate:'转粉率',PositiveInteractionRate:'正向互动率',
  FollowerGain:'带来转粉',UpvoteCount7Days:'7 日赞同',
  Yesterday:'昨日',Today:'今日',
  // 粉丝
  Total:'总数',NewYesterday:'昨日新增',CancelledYesterday:'昨日取消',
  ActiveCount:'活跃粉丝',ActiveRatio:'活跃占比',
  NetIncrease:'净增',NewCount:'新增',UnfollowCount:'取消关注',
  HomepageVisitorCount:'主页访客',HomepageFollowCount:'主页关注',
  HomepageConversionRate:'主页转粉率',
  NetIncrease7Days:'7 日净增',NetIncrease14Days:'14 日净增',NetIncrease30Days:'30 日净增',
  NewCount7Days:'7 日新增',NewCount14Days:'14 日新增',NewCount30Days:'30 日新增',
  UnfollowCount7Days:'7 日取消',UnfollowCount14Days:'14 日取消',UnfollowCount30Days:'30 日取消',
  HomepageVisitorCount7Days:'7 日主页访客',HomepageVisitorCount14Days:'14 日主页访客',HomepageVisitorCount30Days:'30 日主页访客',
  HomepageFollowCount7Days:'7 日主页关注',HomepageFollowCount14Days:'14 日主页关注',HomepageFollowCount30Days:'30 日主页关注',
  HomepageConversionRate7Days:'7 日主页转粉率',HomepageConversionRate14Days:'14 日主页转粉率',HomepageConversionRate30Days:'30 日主页转粉率',
  Daily:'每日',Period:'周期',
  // 画像
  Status:'状态',Reason:'原因',Source:'访问来源',Activeness:'活跃程度',
  ActiveTime:'活跃时间',Content:'关联内容',Gender:'性别',Age:'年龄',
  Interest:'兴趣',Location:'地域',OS:'操作系统',
  Name:'名称',Ratio:'占比',Count:'数量',Title:'标题',FollowCount:'关注数',
  // 创作数量
  Answer:'回答',Article:'文章',Video:'视频',Follower:'粉丝'
};
const VALUE_LABELS:Record<string,string>={
  updating:'更新中',ok:'正常',empty:'暂无数据',unavailable:'暂不可用',
  ready:'已就绪',pending:'等待生成'
};
const cn=(k:string)=>FIELD_LABELS[k]||k;
const cnValue=(v:unknown)=>typeof v==='string'?(VALUE_LABELS[v]||v):String(v);

function Metrics({value}:{value:unknown}){
  if(value===null||value===undefined)return <span className="muted">未提供</span>;
  if(typeof value!=='object')return <strong>{cnValue(value)}</strong>;
  const entries=Object.entries(value as Record<string,unknown>)
    .filter(([,v])=>v!==null&&v!==undefined&&typeof v!=='object');
  if(!entries.length)return <span className="muted">未提供明细</span>;
  return <div className="metric-grid">{entries.map(([k,v])=><div key={k}><span>{cn(k)}</span><strong>{cnValue(v)}</strong></div>)}</div>;
}

export function MinePage({setNotice,setError}:Props){
  const [status,setStatus]=useState<OAuthStatus|null>(null);
  const [statusLoading,setStatusLoading]=useState(false);

  const [statsType,setStatsType]=useState('all');
  const [stats,setStats]=useState<CreatorStats|null>(null);
  const [statsLoading,setStatsLoading]=useState(false);
  const [statsError,setStatsError]=useState('');
  const [snapshots,setSnapshots]=useState<CreatorSnapshot[]>([]);

  const [contentUrl,setContentUrl]=useState('');
  const [content,setContent]=useState<CreatorContent|null>(null);
  const [contentLoading,setContentLoading]=useState(false);
  const [contentError,setContentError]=useState('');

  const [comments,setComments]=useState<CreatorComments|null>(null);
  const [commentsLoading,setCommentsLoading]=useState(false);
  const [commentsError,setCommentsError]=useState('');
  const [commentOrder,setCommentOrder]=useState('score');

  // 关注与收藏（不传 OAuth 即本人）
  const [followees,setFollowees]=useState<FolloweeItem[]>([]);
  const [collections,setCollections]=useState<CollectionItem[]>([]);
  const [favlists,setFavlists]=useState<FavlistItem[]>([]);
  const [favlistContents,setFavlistContents]=useState<FavlistContentsPage|null>(null);
  const [socialLoading,setSocialLoading]=useState(false);
  const [socialError,setSocialError]=useState('');
  const [socialLoaded,setSocialLoaded]=useState(false);

  const loadStatus=async()=>{
    setStatusLoading(true);
    try{setStatus(await fetchOAuthStatus());}
    catch(e){setError('读取登录状态失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setStatusLoading(false);}
  };
  useEffect(()=>{void loadStatus();},[]);

  const loadStats=async(type=statsType)=>{
    setStatsLoading(true);setStatsError('');
    try{
      const data=await fetchCreatorStats(type);
      setStats(data);
      // 每次读取都存档，多次后可看趋势；失败不影响本次展示
      void saveCreatorSnapshot({type,data}).then(()=>void fetchCreatorSnapshots().then(setSnapshots)).catch(()=>{});
    }
    catch(e){setStats(null);setStatsError(e instanceof Error?e.message:String(e));}
    finally{setStatsLoading(false);}
  };
  useEffect(()=>{void fetchCreatorSnapshots().then(setSnapshots).catch(()=>{});},[]);

  const loadContent=async()=>{
    if(!contentUrl.trim()){setContentError('请粘贴知乎内容链接。');return;}
    setContentLoading(true);setContentError('');setContent(null);setComments(null);
    try{setContent(await fetchCreatorContent(contentUrl.trim()));}
    catch(e){setContentError(e instanceof Error?e.message:String(e));}
    finally{setContentLoading(false);}
  };

  const loadComments=async(order=commentOrder)=>{
    if(!contentUrl.trim()){setCommentsError('请先粘贴知乎内容链接。');return;}
    setCommentsLoading(true);setCommentsError('');
    try{setComments(await fetchCreatorComments(contentUrl.trim(),0,20,order));}
    catch(e){setCommentsError(e instanceof Error?e.message:String(e));}
    finally{setCommentsLoading(false);}
  };

  const loadSocial=async()=>{
    setSocialLoading(true);setSocialError('');
    try{
      const [f,c,fl]=await Promise.all([fetchUserFollowees(0,20),fetchUserCollections(20),fetchUserFavlists(20)]);
      setFollowees(f.items);setCollections(c.items);setFavlists(fl);setSocialLoaded(true);
    }catch(e){setSocialError(e instanceof Error?e.message:String(e));}
    finally{setSocialLoading(false);}
  };

  const openFavlist=async(token:string)=>{
    try{setFavlistContents(await fetchFavlistContents(token));}
    catch(e){setSocialError('读取收藏夹内容失败：'+(e instanceof Error?e.message:String(e)));}
  };

  const login=()=>{
    if(!status?.configured){
      setNotice('知乎账号登录需要开放平台的 OAuth 应用凭证（App ID / App Key），在赛事页面创建项目后即可获取。');
      return;
    }
    window.location.href=apiUrl('/api/oauth/authorize');
  };

  const doLogout=async()=>{
    try{await logoutOAuth();await loadStatus();setNotice('已退出知乎登录。');}
    catch(e){setError('退出登录失败：'+(e instanceof Error?e.message:String(e)));}
  };

  return <main className="page mine-page">
    <PageHeading kicker="MY ZHIHU" title="我的知乎" description="读取当前凭证所属账号的创作数据；如需代表登录用户读取关注与收藏，需要赛事 OAuth 授权。">
      <button className="button secondary" onClick={()=>void loadStatus()} disabled={statusLoading}><RefreshCw size={15}/>{statusLoading?'检查中…':'刷新状态'}</button>
    </PageHeading>

    {/* OAuth 登录 */}
    <section className="settings-card">
      <div className="section-heading">
        <div><h2><User size={19}/>知乎账号登录</h2><p>OAuth 授权后可在服务端读取授权用户的基础信息。令牌只保存在服务端内存，不进入浏览器。</p></div>
        <span className={'pill '+(status?.loggedIn?'mint':'neutral')}>
          {status?.loggedIn?'已登录':'未登录'}
        </span>
      </div>

      {status?.loggedIn&&status.user
        ?<div className="oauth-user">
          {status.user.avatar&&<img src={status.user.avatar} alt="" className="oauth-avatar"/>}
          <div className="oauth-user-copy">
            <strong>{status.user.fullname||'知乎用户'}</strong>
            <small>{status.user.headline||'暂无一句话介绍'}</small>
            <small className="muted">UID {status.user.uid||'—'} · 授权到期 {status.expiresAt?new Date(status.expiresAt).toLocaleString('zh-CN'):'未知'}</small>
          </div>
          <button className="button secondary" onClick={()=>void doLogout()}><LogOut size={14}/>退出登录</button>
        </div>
        :status?.configured
          ?<div className="oauth-login">
            <div className="oauth-login-art"><User size={26}/></div>
            <div className="oauth-login-copy">
              <strong>使用知乎账号登录</strong>
              <small>登录后可读取授权用户的基础信息与创作数据。</small>
            </div>
            <button className="primary" onClick={login}><LogIn size={16}/>登录</button>
          </div>
          :<p className="muted oauth-placeholder">知乎账号登录暂未开放。当前已可用凭证读取本人创作、关注与收藏数据。</p>}
    </section>

    {/* 创作统计 */}
    <section className="settings-card">
      <div className="section-heading">
        <div><h2><FileText size={19}/>创作数据</h2><p>只读取当前凭证所属账号。缺失指标如实显示，不补零也不推算增长。</p></div>
        <div className="mine-actions">
          <select value={statsType} onChange={e=>{setStatsType(e.target.value);void loadStats(e.target.value);}} aria-label="内容类型">
            <option value="all">全部类型</option>
            <option value="answer">回答</option>
            <option value="article">文章</option>
            <option value="pin">想法</option>
            <option value="zvideo">视频</option>
          </select>
          <button className="button secondary" onClick={()=>void loadStats()} disabled={statsLoading}>{statsLoading?<LoaderCircle className="spin" size={14}/>:<RefreshCw size={14}/>}读取</button>
        </div>
      </div>
      {statsError&&<p className="disclaimer">读取失败：{statsError}</p>}
      {!stats&&!statsError&&<p className="muted">点击「读取」查询真实创作统计。</p>}
      {stats&&<div className="mine-stats">
        {['Metrics','Audience','CreationCounts','Followers','FollowerDetails','FollowerProfile'].map(k=>{
          const v=(stats as Record<string,unknown>)[k];
          if(v===null||v===undefined)return null;
          return <div key={k} className="mine-stat-block"><h4>{cn(k)}</h4><Metrics value={v}/></div>;
        })}
        {Object.keys(stats).filter(k=>!['ContentType','Metrics','Audience','CreationCounts','Followers','FollowerDetails','FollowerProfile'].includes(k)).map(k=><div key={k} className="mine-stat-block"><h4>{cn(k)}</h4><Metrics value={(stats as Record<string,unknown>)[k]}/></div>)}
      </div>}
      <CreatorTrend snapshots={snapshots}/>
    </section>

    {/* 关注与收藏（本人） */}
    <section className="settings-card">
      <div className="section-heading">
        <div><h2><User size={19}/>我的关注与收藏</h2><p>不传 OAuth 令牌时读取当前凭证所属账号本人的公开范围数据。</p></div>
        <button className="button secondary" onClick={()=>void loadSocial()} disabled={socialLoading}>{socialLoading?<LoaderCircle className="spin" size={14}/>:<RefreshCw size={14}/>}读取</button>
      </div>
      {socialError&&<p className="disclaimer">读取失败：{socialError}</p>}
      {!socialLoaded&&!socialError&&<p className="muted">点击「读取」查看本人关注、收藏与收藏夹。</p>}

      {socialLoaded&&<div className="social-blocks">
        <div className="social-block">
          <h4>关注（{followees.length}）</h4>
          {followees.length===0?<p className="muted">没有返回关注用户。</p>
            :<div className="social-list">{followees.map(f=><div key={f.token||f.name} className="social-item">
                {f.avatar&&<img src={f.avatar} alt="" className="social-avatar"/>}
                <div className="social-copy">
                  <strong>{f.name||'未命名用户'}</strong>
                  <small>{f.headline||'暂无介绍'}{f.followerCount?` · ${f.followerCount} 关注者`:''}</small>
                </div>
                {f.url&&<a href={f.url} target="_blank" rel="noreferrer noopener" aria-label="打开主页"><ExternalLink size={13}/></a>}
              </div>)}</div>}
        </div>

        <div className="social-block">
          <h4>近期收藏（{collections.length}）</h4>
          {collections.length===0?<p className="muted">没有返回收藏内容。</p>
            :<div className="social-list">{collections.map((c,i)=><div key={i} className="social-item">
                <div className="social-copy">
                  <strong>{c.title||'（无标题）'}</strong>
                  <small>{c.author?.name||'作者未提供'} · 赞 {c.likeCount} · 评 {c.commentCount}{c.favlists.length?` · 收藏夹：${c.favlists.map(f=>f.title).join('、')}`:''}</small>
                  {c.summary&&<p className="social-summary">{c.summary.slice(0,120)}{c.summary.length>120?'…':''}</p>}
                </div>
                {c.url&&<a href={c.url} target="_blank" rel="noreferrer noopener" aria-label="打开原文"><ExternalLink size={13}/></a>}
              </div>)}</div>}
        </div>

        <div className="social-block">
          <h4>收藏夹（{favlists.length}）</h4>
          {favlists.length===0?<p className="muted">没有返回收藏夹。</p>
            :<div className="favlist-list">{favlists.map(fl=><button key={fl.token||fl.title} className="favlist-item" onClick={()=>void openFavlist(fl.token)}>
                <span>{fl.title||'未命名收藏夹'}{fl.isPublic?'':' · 私密'}</span>
                <small>{fl.description||'无描述'}</small>
                <ChevronRight size={13}/>
              </button>)}</div>}
          {favlistContents&&<div className="favlist-contents">
            <p className="kb-result-meta">收藏夹内容 {favlistContents.items.length} 条</p>
            {favlistContents.items.length===0&&<p className="muted">该收藏夹暂无内容。</p>}
            {favlistContents.items.map((it,i)=><div key={i} className="social-item">
              <div className="social-copy"><strong>{it.title||'（无标题）'}</strong>{it.summary&&<p className="social-summary">{it.summary.slice(0,100)}</p>}</div>
              {it.url&&<a href={it.url} target="_blank" rel="noreferrer noopener" aria-label="打开原文"><ExternalLink size={13}/></a>}
            </div>)}
          </div>}
        </div>
      </div>}
    </section>

    {/* 单篇内容与评论 */}
    <section className="settings-card">
      <div className="section-heading"><div><h2><MessageSquare size={19}/>单篇内容与评论</h2><p>粘贴本人在知乎的内容链接（回答/文章/想法/视频），读取正文与评论。</p></div></div>
      <div className="kb-search-row">
        <input value={contentUrl} onChange={e=>setContentUrl(e.target.value)} placeholder="https://www.zhihu.com/answer/…" maxLength={300} aria-label="内容链接"/>
        <button className="button secondary" onClick={()=>void loadContent()} disabled={contentLoading}>{contentLoading?<LoaderCircle className="spin" size={14}/>:<FileText size={14}/>}读正文</button>
        <select value={commentOrder} onChange={e=>{setCommentOrder(e.target.value);void loadComments(e.target.value);}} aria-label="评论排序" className="comment-order">
          <option value="score">按热度</option>
          <option value="reverse">最新在前</option>
          <option value="ascending">最早在前</option>
        </select>
        <button className="button secondary" onClick={()=>void loadComments()} disabled={commentsLoading}>{commentsLoading?<LoaderCircle className="spin" size={14}/>:<MessageSquare size={14}/>}读评论</button>
      </div>
      {contentError&&<p className="disclaimer">正文读取失败：{contentError}</p>}
      {commentsError&&<p className="disclaimer">评论读取失败：{commentsError}</p>}

      {content&&<div className="mine-content">
        <div className="mine-content-head"><strong>{content.title||'（无标题）'}</strong><span className="pill neutral">{content.type||'未知'}</span></div>
        {content.url&&<a href={content.url} target="_blank" rel="noreferrer noopener">打开原文 <ExternalLink size={12}/></a>}
        <pre className="mine-content-body">{content.body.slice(0,4000)}{content.body.length>4000?'\n\n…（已截断，仅显示前 4000 字）':''}</pre>
      </div>}

      {comments&&<div className="mine-comments">
        <p className="kb-result-meta">评论 {comments.items.length} 条（服务端分页，不自动翻页）</p>
        {comments.items.length===0&&<p className="muted">没有返回评论。</p>}
        {comments.items.map(c=><div key={c.id} className="mine-comment">
          <p>{c.content||'（空评论）'}</p>
          <small>{c.createdAt?new Date(c.createdAt).toLocaleString('zh-CN'):'时间未提供'} · 赞 {c.likeCount}{c.children?` · ${c.children} 条子评论` : ''}</small>
        </div>)}
      </div>}
    </section>

    <section className="privacy-card"><ShieldCheck size={24}/><div><h3>令牌与正文都不落盘。</h3><p>OAuth 令牌仅存在于服务端内存；正文与评论按你的操作临时读取，不写入研究数据库。</p></div></section>
  </main>;
}

function collectNumbers(value:unknown,prefix=''):Record<string,number>{
  const out:Record<string,number>={};
  if(!value||typeof value!=='object')return out;
  for(const [k,v] of Object.entries(value as Record<string,unknown>)){
    const key=prefix?prefix+'.'+k:k;
    if(typeof v==='number'&&Number.isFinite(v))out[key]=v;
    else if(v&&typeof v==='object')Object.assign(out,collectNumbers(v,key));
  }
  return out;
}

function CreatorTrend({snapshots}:{snapshots:CreatorSnapshot[]}){
  const rows=[...snapshots].reverse();
  if(rows.length<2)return <div className="creator-trend"><h4><TrendingUp size={15}/>创作趋势</h4><p className="muted">再读取 1 次统计即可看到变化趋势。当前已存档 {rows.length} 次。</p></div>;
  const series=new Map<string,number[]>();
  for(const s of rows){
    const nums=collectNumbers((s.payload as {data?:unknown})?.data||s.payload);
    for(const [k,v] of Object.entries(nums)){
      if(!series.has(k))series.set(k,[]);
      series.get(k)!.push(v);
    }
  }
  // 数值持平也展示（水平线），让用户看到存档正在积累；不虚构波动
  const keys=[...series.entries()]
    .filter(([,v])=>v.length===rows.length)
    .sort((a,b)=>a[0].length-b[0].length).slice(0,4);
  return <div className="creator-trend">
    <h4><TrendingUp size={15}/>创作趋势 <small>基于 {rows.length} 次真实读取的本地存档</small></h4>
    {keys.length===0?<p className="muted">暂未提取到可对比的数值字段。多读取几次后会自动显示。</p>:
      <div className="trend-grid">{keys.map(([key,vals])=>{
        const min=Math.min(...vals),max=Math.max(...vals),diff=vals[vals.length-1]-vals[0];
        const pts=vals.map((v,i)=>`${i*(100/(vals.length-1||1))},${28-((v-min)/((max-min)||1))*22}`).join(' ');
        return <div key={key} className="trend-cell">
          <span>{cn(key.split('.').pop()||key)}</span>
          <strong>{vals[vals.length-1]}</strong>
          <small className={diff>0?'up':diff<0?'down':''}>{diff>0?'+':''}{diff}</small>
          <svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5"/></svg>
        </div>;
      })}</div>}
    <p className="disclaimer">趋势来自每次「读取」时保存的真实统计快照；仅本机可见，不代表平台历史数据。</p>
  </div>;
}
