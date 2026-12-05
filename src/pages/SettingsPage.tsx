import React,{useState,useEffect} from 'react';
import {Globe2,Layers3,ShieldCheck,RefreshCw,Flame,Star,AlertCircle,Plus,Trash2,ArrowRight,PawPrint} from 'lucide-react';
import {PageHeading} from '../components/PageHeading';
import type {Health,Capabilities,Interest,Dispute} from '../types';
import {fetchCapabilities,fetchInterests,addInterest,removeInterest,fetchDisputes,resolveDispute} from '../api';
import {disputeTypeLabels} from '../utils';

type Props={health:Health|null;refresh:()=>void;setError:(v:string)=>void;navigate:(p:string)=>void};

export function SettingsPage({health,refresh,setError,navigate}:Props){
  const [caps,setCaps]=useState<Capabilities|null>(null);
  const [capsLoading,setCapsLoading]=useState(false);
  const [interests,setInterests]=useState<Interest[]>([]);
  const [disputes,setDisputes]=useState<Dispute[]>([]);
  const [newInterest,setNewInterest]=useState('');
  const [showInterests,setShowInterests]=useState(false);
  const [showDisputes,setShowDisputes]=useState(false);
  const [mascotOn,setMascotOn]=useState(()=>localStorage.getItem('prism:mascot')!=='off');

  const toggleMascot=()=>{
    const next=!mascotOn;
    localStorage.setItem('prism:mascot',next?'on':'off');
    // 重新启用时同时解除「收起到角落」，避免开关与实际状态不一致
    localStorage.setItem('prism:mascot:min','0');
    setMascotOn(next);
    window.dispatchEvent(new Event('prism:mascot-change'));
  };

  useEffect(()=>{
    Promise.allSettled([fetchInterests(),fetchDisputes()]).then(([i,d])=>{
      if(i.status==='fulfilled')setInterests(i.value);
      if(d.status==='fulfilled')setDisputes(d.value);
    });
    // 打开页面即验证账号能力（额度查询不消耗业务额度）；10 分钟内复用上次结果
    try{
      const raw=localStorage.getItem('prism:caps');
      if(raw){
        const cached=JSON.parse(raw);
        if(cached?.checkedAt&&Date.now()-new Date(cached.checkedAt).getTime()<10*60*1000){
          setCaps(cached);
          return;
        }
      }
    }catch{/* 缓存不可用时直接重新验证 */}
    void verifyCapabilities(true);
  },[]);

  const verifyCapabilities=async(silent=false)=>{
    setCapsLoading(true);
    try{
      const next=await fetchCapabilities();
      setCaps(next);
      try{localStorage.setItem('prism:caps',JSON.stringify(next));}catch{/* 存储满时忽略 */}
    }catch(e){
      if(!silent)setError(e instanceof Error?e.message:String(e));
    }finally{setCapsLoading(false);}
  };

  const handleAddInterest=async()=>{
    if(!newInterest.trim())return;
    try{await addInterest(newInterest.trim(),'理解概念');setInterests(await fetchInterests());setNewInterest('');}catch(e){setError(String(e));}
  };

  const credentialConfigured=health?.credential.configured??false;
  const localRunning=health?.localService.running??false;
  const searchCap=caps?.search;
  const hotCap=caps?.hotList;
  const zdCap=caps?.zhida;

  return <main className="page settings-page">
    <PageHeading kicker="SETTINGS" title="数据连接与能力范围" description="查看真实服务状态、平台额度与数据边界。"/>

    {/* 四层连接状态 */}
    <section className="settings-card">
      <div className="section-heading"><div><h2><Globe2 size={20}/>知乎数据连接</h2><p>凭证仅由服务端读取，不进入前端代码、不记录日志。</p></div><span className={'pill '+(localRunning&&credentialConfigured?'mint':'neutral')}>{localRunning?(credentialConfigured?'已配置凭证':'凭证未配置'):'服务未连接'}</span></div>
      <div className="connection-grid">
        <div><span>本地服务</span><strong>{localRunning?'运行中 · 仅本机':'未连接'}</strong></div>
        <div><span>凭证</span><strong>{caps?.credential.verifiedAt?`已验证 · ${new Date(caps.credential.verifiedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}`:(credentialConfigured?'已配置':'未配置')}</strong></div>
        <div><span>搜索能力</span><strong>{searchCap?(searchCap.available?`可用 · 剩余 ${searchCap.remaining}`:'额度不足'):(capsLoading?'检查中…':'暂不可用')}</strong></div>
        <div><span>直答分析</span><strong>{zdCap?(zdCap.available?`可用 · 剩余 ${zdCap.remaining}`:'额度不足'):(capsLoading?'检查中…':'暂不可用')}</strong></div>
      </div>
      {caps&&<div className="code-note">
        <p>验证时间：{new Date(caps.checkedAt).toLocaleString('zh-CN')}{caps.credential.error?` · 验证失败：${caps.credential.error}`:' · 凭证验证通过'}</p>
        {caps.apis.length>0&&<p>搜索剩余 {caps.search?.remaining??0} 次 · 热榜剩余 {caps.hotList?.remaining??0} 次 · 直答剩余 {caps.zhida?.remaining??0} 次。完整清单见下方「能力范围」。</p>}
      </div>}
      <div className="settings-actions">
        <button className="button secondary" onClick={refresh}><RefreshCw size={15}/>刷新本地状态</button>
        <button className="button secondary" disabled={capsLoading||!credentialConfigured} onClick={()=>void verifyCapabilities()}><ShieldCheck size={15}/>{capsLoading?'验证中…':'验证账号能力'}</button>
      </div>
      {!credentialConfigured&&<p className="disclaimer">在项目根目录 <code>.env</code> 中配置 <code>ZHIHU_ACCESS_SECRET</code> 后重启服务。凭证不会显示在页面上。</p>}
    </section>

    {/* 热榜已独立为专门页面 */}
    <section className="settings-card">
      <div className="section-heading"><div><h2><Flame size={20}/>知乎热榜</h2><p>热榜已独立为专门页面：真实榜单、读取回答摘要、以此创建研究。</p></div><button className="text-button" onClick={()=>navigate('hot')}>前往热榜研究 <ArrowRight size={14}/></button></div>
    </section>

    {/* F29 用户兴趣工作台 */}
    <section className="settings-card">
      <div className="section-heading"><div><h2><Star size={20}/>我的兴趣</h2><p>手动管理你关注的主题，不自动推断偏好。</p></div><button className="text-button" onClick={()=>setShowInterests(!showInterests)}>{showInterests?'收起':'展开'}</button></div>
      {showInterests&&<div className="interests-section">
        <div className="interest-input"><input value={newInterest} onChange={e=>setNewInterest(e.target.value)} placeholder="输入你关注的主题…" maxLength={50}/><button className="button secondary" onClick={handleAddInterest}><Plus size={14}/>添加</button></div>
        <div className="interests-list">{interests.length>0?interests.map(i=><div key={i.id} className="interest-item"><span className="pill blue">{i.topic}</span><small>{i.goal}</small><button className="icon-btn" onClick={async()=>{await removeInterest(i.id);setInterests(await fetchInterests());}}><Trash2 size={14}/></button></div>):<p className="muted">还没有添加兴趣主题。</p>}</div>
      </div>}
    </section>

    {/* F42 来源争议管理 */}
    <section className="settings-card">
      <div className="section-heading"><div><h2><AlertCircle size={20}/>来源争议管理</h2><p>跟踪对来源的争议报告与处理状态。</p></div><button className="text-button" onClick={()=>setShowDisputes(!showDisputes)}>{showDisputes?'收起':'展开'}</button></div>
      {showDisputes&&<div className="disputes-section">
        {disputes.length>0?disputes.map(d=><div key={d.id} className="dispute-item">
          <div className="dispute-header"><span className="pill warm">{disputeTypeLabels[d.type]||d.type}</span><span className={'pill '+(d.status==='resolved'?'mint':d.status==='pending'?'warm':'neutral')}>{d.status==='pending'?'待处理':d.status==='resolved'?'已解决':'处理中'}</span></div>
          <p>{d.description}</p>
          <small>来源ID：{d.sourceId} · 报告时间：{new Date(d.reportedAt).toLocaleString('zh-CN')}</small>
          {d.status==='pending'&&<button className="text-button" onClick={async()=>{try{await resolveDispute(d.id,'resolved','已核实处理');setDisputes(await fetchDisputes());}catch(e){setError(String(e));}}}>标记已处理</button>}
        </div>):<p className="muted">暂无争议报告。</p>}
      </div>}
    </section>

    {/* 能力范围：真实接口状态 */}
    <section className="settings-card">
      <div className="section-heading"><div><h2><Layers3 size={20}/>能力范围</h2><p>来自账号额度查询的真实结果，点击上方「验证账号能力」刷新。</p></div></div>
      <div className="capability-status">
        {caps&&caps.apis.length>0
          ?caps.apis.map(a=><div key={a.id}><span className={'pill '+(a.available?'mint':'warm')}>{a.name||a.id}</span><p>API：{a.id} · 剩余 {a.remaining} / {a.total}</p></div>)
          :<p className="muted">{capsLoading?'正在确认账号能力…':(credentialConfigured?'账号能力暂不可用，可稍后点「验证账号能力」重试。':'需要先在服务端配置知乎凭证。')}</p>}
      </div>
    </section>

    {/* 页面摆件 */}
    <section className="settings-card">
      <div className="section-heading">
        <div><h2><PawPrint size={19}/>页面摆件</h2><p>右下角的小狗可以拖到任意位置；点一下打招呼，双击运个球，检索时会自动敲电脑。</p></div>
        <button className="button secondary" onClick={toggleMascot}><PawPrint size={14}/>{mascotOn?'收起摆件':'显示摆件'}</button>
      </div>
    </section>

    <section className="privacy-card"><ShieldCheck size={26}/><div><h3>研究记录默认保存在当前设备。</h3><p>启用在线检索或模型分析时，相关问题与必要材料会发送到相应服务。服务仅监听 127.0.0.1，凭证只在服务端使用。</p></div></section>
  </main>;
}
