import React,{useEffect,useRef,useState} from 'react';
import {Triangle,ArrowRight,ShieldCheck,Database,GitCompareArrows,Quote,FileText,History,Layers3,GraduationCap,Check,Minus,X,MessagesSquare,Users,Lock,ScanText} from 'lucide-react';
import {HalftoneCanvas} from '../components/HalftoneCanvas';
import type {Health} from '../types';

type Props={
  health:Health|null;
  onEnter:(target?:string)=>void;
};

/* ── 文案数据：所有数字与说法与本产品实际行为一致，不夸大 ── */
const platformChips=['知乎搜索','全网补充','热榜','问题推荐','回答摘要','知乎直答','知识库 RAG','PDF 解析','内容转 PPT','创作统计','收藏与关注','额度查询','本地截图 OCR','证据保管链','SSE 心跳治理'];

const demoSteps=[
  {label:'创建研究',title:'输入问题，执行计划内的真实检索',desc:'标准 2 个站内分支、深度 5 个，可选 1 次全网补充；预算先写清楚，不做隐蔽请求。',img:'/screens/home.jpg',alt:'创建研究：输入问题与检索选项'},
  {label:'认知工作台',title:'摘录、条件与分歧，都能回到上下文',desc:'每条主张带精确引用与适用条件，点击即定位到来源片段；同域多来源不算独立佐证。',img:'/screens/workspace.jpg',alt:'认知工作台：主张、证据与筛选'},
  {label:'决策实验室',title:'硬约束先行，未知保持未知',desc:'缺失值不按 0 分计算；评估给出覆盖度与权重翻转条件，结论由你填写。',img:'/screens/decision.jpg',alt:'决策实验室：方案与比较维度矩阵'},
  {label:'回放与成果',title:'六阶段回放，同一证据生成交付物',desc:'回放只读已保存记录，失败分支如实出现；简报与备忘录的引用编号指向真实摘录。',img:'/screens/replay.jpg',alt:'研究回放：阶段与事件'}
];

const capabilities=[
  {icon:Layers3,name:'项目工作空间',tag:'项目',desc:'目标、范围、阶段、可嵌套问题树与研究轮次。关掉页面再打开，还能接着上一次继续。'},
  {icon:GitCompareArrows,name:'决策实验室',tag:'判断',desc:'备选方案 × 比较维度；硬约束一票否决，未知保持未知，并告诉你权重变化时排序何时翻转。'},
  {icon:Quote,name:'证据链',tag:'材料',desc:'摘录级精确定位与片段校验，每条主张标注适用条件；条件不同的观点分开呈现，不和稀泥。'},
  {icon:ScanText,name:'截图证据',tag:'隐私',desc:'手机截图在浏览器本地 OCR，不上传服务器、不抓取页面；图文锚定校对、保管链、版本对照与不确定度传播。'},
  {icon:FileText,name:'成果工作室',tag:'成果',desc:'研究简报、决策备忘录、汇报大纲、知识卡片由同一套证据生成，引用编号可追溯到摘录。'},
  {icon:History,name:'过程回放',tag:'回溯',desc:'按已保存记录重看研究全过程；检索了几支、剔除了多少重复、哪支失败，全部如实出现。'},
  {icon:GraduationCap,name:'免配置体验',tag:'入门',desc:'不需要凭证，五步看懂完整链路；体验数据明确标记，可一键复制成空白项目结构。'}
];

const compareRows:{label:string;search:string;ai:string;prism:string}[]=[
  {label:'来源与精确引用',search:'只有链接列表',ai:'模型转述，可能记错',prism:'摘录级定位 + 片段已校验'},
  {label:'适用条件',search:'无',ai:'常被忽略',prism:'逐条标注，条件不同分开比'},
  {label:'观点分歧',search:'混在评论区',ai:'倾向给出单一答案',prism:'条件差异 / 价值取舍分别呈现'},
  {label:'决策支持',search:'拍脑袋',ai:'替你编一个结论',prism:'硬约束 + 权重 + 翻转条件，结论由你写'},
  {label:'数据位置',search:'平台侧',ai:'云端会话',prism:'本机 SQLite 单文件'},
  {label:'手机截图取证',search:'手动摘录',ai:'上传云端',prism:'浏览器本地 OCR · 截图不上传'},
  {label:'过程可复查',search:'不能',ai:'不能',prism:'六阶段回放 + 成果引用编号'}
];

const faqs=[
  {q:'需要知乎账号或凭证吗？',a:'真实检索调用知乎开放平台，需要你在服务端 .env 中配置自己的 Access Secret；凭证只保存在本机服务端，不进入前端包。没有配置时，真实检索会明确报错，而不是用假数据填充——你可以先在「体验空间」免配置看完整链路。'},
  {q:'我的数据存在哪里？',a:'本机 data/prism.sqlite 单个文件。没有账号体系，没有云端同步；删除项目不会删除原始研究，删除研究会同时清理其学习记录。'},
  {q:'会替我写结论吗？',a:'不会。决策记录里的结论与风险由你手动填写；成果生成是把已保存证据按规则整理成结构，引用编号指向真实摘录，编辑正文不会悄悄改动引用。'},
  {q:'体验空间的数据是真的吗？',a:'不是。体验空间与历史演示数据都明确标记为自编教学材料（kind=fixture / mode=demo），不消耗凭证、不写入正式项目，也不会伪装成知乎结果。'},
  {q:'检索失败会怎样？',a:'如实报错并在检索护照里记录失败分支；不自动重试，不用本地示例数据补齐。空结果会展示平台返回的 EmptyReason，不编造原因。'},
  {q:'截图会上传到服务器吗？',a:'不会。截图只在浏览器本地识别，服务端只接收人工确认后的纯文本，不接收图片、不抓取页面、不新增出站域名。识别失败可改用手动粘贴，核心流程始终可用。'},
  {q:'换电脑或备份怎么办？',a:'复制 prism.sqlite 文件即可迁移。注意引用偏移基于 JavaScript UTF-16 编码，若未来迁移到其他语言/服务，需要先转换编码口径，不能混用。'}
];

/* ── 交互组件 ── */

function useReveal(){
  const rootRef=useRef<HTMLDivElement|null>(null);
  useEffect(()=>{
    const root=rootRef.current;
    if(!root)return;
    const els=Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]'));
    if(typeof IntersectionObserver==='undefined'){
      els.forEach(el=>el.setAttribute('data-shown',''));
      return;
    }
    const io=new IntersectionObserver(entries=>{
      for(const entry of entries){
        if(entry.isIntersecting){
          (entry.target as HTMLElement).setAttribute('data-shown','');
          io.unobserve(entry.target);
        }
      }
    },{threshold:.15,rootMargin:'0px 0px -6% 0px'});
    els.forEach(el=>io.observe(el));
    return()=>io.disconnect();
  },[]);
  return rootRef;
}

const CTA_TEXT='开始使用';

function StartButton({onClick,small}:{onClick:()=>void;small?:boolean}){
  const [typed,setTyped]=useState('');
  useEffect(()=>{
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){setTyped(CTA_TEXT);return;}
    let i=0;
    const id=window.setInterval(()=>{
      i++;setTyped(CTA_TEXT.slice(0,i));
      if(i>=CTA_TEXT.length)window.clearInterval(id);
    },130);
    return()=>window.clearInterval(id);
  },[]);
  const typing=typed.length<CTA_TEXT.length;
  return <button className={'l-cta'+(small?' l-cta-small':'')} onClick={onClick} aria-label="开始使用知衡">
    <span className={'l-cta-text'+(typing?' typing':'')}>{typed||'\u200b'}</span>
  </button>;
}

function BrowserMock({img,alt,label,lazy}:{img:string;alt:string;label:string;lazy?:boolean}){
  return <figure className="l-mock">
    <div className="l-mock-bar" aria-hidden="true">
      <span className="tl tl-r"/><span className="tl tl-o"/><span className="tl tl-g"/>
      <span className="l-mock-url">127.0.0.1:4318 · {label}</span>
    </div>
    {/* 首屏截图立即加载；演示区四张按需加载，减少首屏流量 */}
    <img src={img} alt={alt} decoding="async" loading={lazy?'lazy':'eager'}/>
  </figure>;
}

export function LandingPage({health,onEnter}:Props){
  const rootRef=useReveal();
  const [step,setStep]=useState(0);
  const [paused,setPaused]=useState(false);
  const reduced=useRef(typeof window!=='undefined'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  useEffect(()=>{
    if(reduced.current||paused)return;
    const id=window.setInterval(()=>setStep(s=>(s+1)%demoSteps.length),2800);
    return()=>window.clearInterval(id);
  },[paused]);

  const current=demoSteps[step];
  const serviceOk=Boolean(health?.localService.running);

  return <div className="landing" ref={rootRef}>
    <header className="l-nav">
      <div className="l-nav-inner">
        <button className="l-brand" onClick={()=>onEnter('home')} aria-label="进入知衡">
          <span className="l-brand-mark"><Triangle size={20} strokeWidth={1.6}/></span>
          知衡 <small>PRISM</small>
        </button>
        <nav className="l-nav-links" aria-label="页面导航">
          <a href="#demo">产品演示</a>
          <a href="#capabilities">核心能力</a>
          <a href="#compare">为什么不同</a>
          <a href="#faq">常见问题</a>
        </nav>
        <div className="l-nav-side">
          <span className={'l-status '+(serviceOk?'on':'')}><i/>{serviceOk?'本地服务已就绪':'本地服务未连接'}</span>
          <button className="l-nav-cta" onClick={()=>onEnter('home')}>开始使用</button>
        </div>
      </div>
    </header>

    {/* L1 承诺层 */}
    <section className="l-hero" id="top">
      <HalftoneCanvas className="l-hero-canvas"/>
      <div className="l-hero-inner">
        <p className="l-eyebrow" data-hero style={{animationDelay:'.1s'}}>PRISM · 旗舰版 · 本机运行的研究工作台</p>
        <h1 className="l-h1">
          <span className="l-line" data-hero style={{animationDelay:'.35s'}}>搜索给你答案，</span>
          <span className="l-line" data-hero style={{animationDelay:'.55s'}}>知衡给你<span className="l-grad-text">证据链</span>。</span>
        </h1>
        <p className="l-lede" data-hero style={{animationDelay:'.8s'}}>
          真实检索知乎内容，保留精确引用与适用条件，比较分歧、组织判断，再把同一套证据变成可交付的成果。
          不做无法核实的承诺，不生成无法溯源的结论——它跑在你自己的电脑上。
        </p>
        <div className="l-cta-row" data-hero style={{animationDelay:'.95s'}}>
          <StartButton onClick={()=>onEnter('home')}/>
          <button className="l-ghost-btn" onClick={()=>onEnter('experience')}>先看一次完整体验 <ArrowRight size={16}/></button>
        </div>
        <div className="l-hero-stats" data-hero style={{animationDelay:'1.1s'}}>
          <div className="l-stat"><b>11</b><span>类知乎能力接入</span></div>
          <div className="l-stat"><b>51</b><span>项自动化检查通过</span></div>
          <div className="l-stat"><b>6</b><span>次·单次检索请求上限</span></div>
          <div className="l-stat"><b>0</b><span>条预生成结论</span></div>
        </div>
      </div>
      <div className="l-hero-mock" data-hero style={{animationDelay:'1.15s'}}>
        <BrowserMock img="/screens/workspace.jpg" alt="知衡认知工作台界面：主张、证据与检索护照" label="认知工作台"/>
        <div className="l-float l-float-a"><Quote size={15}/><div><strong>引用已定位</strong><small>片段存在于摘要原文</small></div></div>
        <div className="l-float l-float-b"><Database size={15}/><div><strong>本机 SQLite</strong><small>数据不离开你的电脑</small></div></div>
      </div>
    </section>

    {/* L2 信任层 */}
    <div className="l-marquee" aria-hidden="true">
      <div className="l-marquee-track">
        {[...platformChips,...platformChips].map((chip,i)=><span key={i} className="l-chip">{chip}</span>)}
      </div>
    </div>

    {/* L2.5 为什么是知乎 */}
    <section className="l-section l-zhihu" id="zhihu">
      <div className="l-wrap">
        <div className="l-sec-head" data-reveal>
          <div className="l-ghost-wrap"><div className="l-ghost" role="img" aria-label="WHY ZHIHU">WHY ZHIHU</div></div>
          <h2 className="l-h2">为什么构建在知乎之上？</h2>
          <p className="l-lede">知乎的问答生态天然适合证据研究：问题明确、回答围绕同一问题展开、答主署名可追溯。</p>
        </div>
        <div className="l-zhihu-grid">
          <article className="l-zhihu-card" data-reveal>
            <span className="l-zhihu-icon"><MessagesSquare size={20}/></span>
            <h3>结构化问答</h3>
            <p>问题-回答-讨论的结构让「同一问题下的不同条件」天然可比；Prism 把它们按条件与分歧整理，而不是混成一段摘要。</p>
          </article>
          <article className="l-zhihu-card" data-reveal>
            <span className="l-zhihu-icon"><Users size={20}/></span>
            <h3>署名与真实经验</h3>
            <p>知乎以真实经验与行业见解见长。答主署名与来源链接被完整保留，引用只证明片段存在，判断留给你。</p>
          </article>
          <article className="l-zhihu-card" data-reveal>
            <span className="l-zhihu-icon"><Lock size={20}/></span>
            <h3>官方接口 · 有界调用</h3>
            <p>全部检索走知乎开发者平台官方 API：预算先声明、失败如实记录、额度可在设置页查询，绝不伪装成演示数据。</p>
          </article>
        </div>
      </div>
    </section>

    {/* L2.7 截图证据层：把手机内容变成可验证的本地证据 */}
    <section className="l-section l-alt" id="screenshot">
      <div className="l-wrap">
        <div className="l-sec-head" data-reveal>
          <div className="l-ghost-wrap"><div className="l-ghost" role="img" aria-label="LOCAL OCR">LOCAL OCR</div></div>
          <h2 className="l-h2">手机复制不了的回答，也能进入证据链。</h2>
          <p className="l-lede">用户主动提供截图，浏览器本地识别；图片不上传，服务器不抓页面。校对、保管链、版本对照与不确定度都留在你的电脑里。</p>
        </div>
        <div className="l-zhihu-grid">
          <article className="l-zhihu-card" data-reveal>
            <span className="l-zhihu-icon"><ScanText size={20}/></span>
            <h3>浏览器本地 OCR</h3>
            <p>拖拽、选择或粘贴手机截图，Worker + WASM 在本机识别。模型资源全部自托管，识别失败可改用手动粘贴。</p>
          </article>
          <article className="l-zhihu-card" data-reveal>
            <span className="l-zhihu-icon"><ShieldCheck size={20}/></span>
            <h3>可验证的保管链</h3>
            <p>原图感知哈希、OCR 引擎、人工修正与确认文本逐环节留痕；导出不含图片的证据包，可跨实例校验。</p>
          </article>
          <article className="l-zhihu-card" data-reveal>
            <span className="l-zhihu-icon"><GitCompareArrows size={20}/></span>
            <h3>诚实的证据生命周期</h3>
            <p>版本雷达捕获静默修改，保鲜期标注时效，不确定度沿管线传播；流式分析用 10 秒心跳与检查点续传保持韧性。</p>
          </article>
        </div>
        <div className="ss-actions" style={{justifyContent:'center',marginTop:22}} data-reveal>
          <button className="l-cta l-cta-small" onClick={()=>onEnter('screenshot')}>进入截图证据工作台 <ArrowRight size={15}/></button>
        </div>
      </div>
    </section>

    {/* L3 演示层：状态同步演示 */}
    <section className="l-section" id="demo">
      <div className="l-wrap">
        <div className="l-sec-head" data-reveal>
          <div className="l-ghost-wrap"><div className="l-ghost" role="img" aria-label="SEE IT WORK">SEE IT WORK</div></div>
          <h2 className="l-h2">四步，从问题到可交付的成果</h2>
          <p className="l-lede">下面是本产品的真实界面截图。演示会自动推进；把鼠标移上去会暂停，点击任一步可直接查看。</p>
        </div>
        <div className="l-demo" data-reveal onMouseEnter={()=>setPaused(true)} onMouseLeave={()=>setPaused(false)}>
          <div className="l-demo-steps" role="tablist" aria-label="产品演示步骤">
            {demoSteps.map((s,i)=><button key={s.label} role="tab" aria-selected={step===i} className={'l-demo-step'+(step===i?' on':'')} onClick={()=>setStep(i)}>
              <span className="l-demo-n">{(i+1).toString().padStart(2,'0')}</span>
              <span><strong>{s.label}</strong><small>{s.title}</small></span>
            </button>)}
          </div>
          <div className="l-demo-stage">
            <BrowserMock img={current.img} alt={current.alt} label={current.label} lazy/>
            <div className="l-demo-caption" aria-live="polite">
              <strong>{current.label}</strong>
              <p>{current.desc}</p>
            </div>
          </div>
        </div>
      </div>
    </section>

    {/* L4 拆解层：能力矩阵 */}
    <section className="l-section l-alt" id="capabilities">
      <div className="l-wrap">
        <div className="l-sec-head" data-reveal>
          <div className="l-ghost-wrap"><div className="l-ghost" role="img" aria-label="CAPABILITIES">CAPABILITIES</div></div>
          <h2 className="l-h2">它到底帮你做什么？</h2>
          <p className="l-lede">七个模块围绕同一件事：让研究可以被追溯、被继续、被交付。</p>
        </div>
        <div className="l-cap-grid">
          {capabilities.map(c=><article key={c.name} className="l-cap" data-reveal>
            <div className="l-cap-head"><span className="l-cap-icon"><c.icon size={19}/></span><span className="l-cap-tag">{c.tag}</span></div>
            <h3>{c.name}</h3>
            <p>{c.desc}</p>
          </article>)}
        </div>
        <div className="l-principles" data-reveal>
          <div className="l-principle"><ShieldCheck size={17}/><div><strong>不伪造</strong><small>失败分支如实记录，演示数据明确标记，绝不混入真实研究。</small></div></div>
          <div className="l-principle"><Database size={17}/><div><strong>不外传</strong><small>项目、判断、成果都在本机 SQLite；没有账号体系，没有静默上传。</small></div></div>
          <div className="l-principle"><Check size={17}/><div><strong>不代写</strong><small>结论、风险与阶段推进由人确认；系统只整理证据与计算。</small></div></div>
        </div>
      </div>
    </section>

    {/* L5 对比层 */}
    <section className="l-section" id="compare">
      <div className="l-wrap">
        <div className="l-sec-head" data-reveal>
          <div className="l-ghost-wrap"><div className="l-ghost" role="img" aria-label="WHY DIFFERENT">WHY DIFFERENT</div></div>
          <h2 className="l-h2">和「直接搜一下」「问个 AI」比，差别在哪？</h2>
          <p className="l-lede">不是替代它们，而是补上它们都不负责的那段：从信息到可复查的判断。</p>
        </div>
        <div className="l-cmp-wrap" data-reveal>
          <table className="l-cmp">
            <thead><tr><th scope="col">关注点</th><th scope="col">直接搜索</th><th scope="col">通用 AI 问答</th><th scope="col" className="hi">知衡 Prism</th></tr></thead>
            <tbody>
              {compareRows.map(r=><tr key={r.label}>
                <th scope="row">{r.label}</th>
                <td><span className="l-no"><X size={13}/>{r.search}</span></td>
                <td><span className="l-mid"><Minus size={13}/>{r.ai}</span></td>
                <td className="hi"><span className="l-yes"><Check size={13}/>{r.prism}</span></td>
              </tr>)}
            </tbody>
          </table>
          <p className="l-cmp-note">对比描述的是工具定位，不代表对其他产品的评价；本产品不联网替你做事实裁定。</p>
        </div>
      </div>
    </section>

    {/* L6 疑虑层 */}
    <section className="l-section l-alt" id="faq">
      <div className="l-wrap l-wrap-narrow">
        <div className="l-sec-head" data-reveal>
          <div className="l-ghost-wrap"><div className="l-ghost" role="img" aria-label="FAQ">FAQ</div></div>
          <h2 className="l-h2">开始之前，先回答你的顾虑</h2>
        </div>
        <div className="l-faq" data-reveal>
          {faqs.map(f=><details key={f.q} className="l-faq-item">
            <summary>{f.q}<span className="l-pm" aria-hidden="true">+</span></summary>
            <div className="l-faq-body">{f.a}</div>
          </details>)}
        </div>
      </div>
    </section>

    {/* L7 行动层 */}
    <section className="l-final">
      <HalftoneCanvas className="l-final-canvas"/>
      <div className="l-wrap l-final-inner" data-reveal>
        <h2 className="l-h2">下一次研究，从一条证据链开始。</h2>
        <p className="l-lede">不需要注册，不需要上传。你的问题、材料、判断与成果，都会留在你自己的电脑上。</p>
        <div className="l-cta-row center">
          <StartButton onClick={()=>onEnter('home')}/>
          <button className="l-ghost-btn" onClick={()=>onEnter('screenshot')}>导入截图证据 <ScanText size={16}/></button>
        </div>
        <div className="l-final-meta">
          <span>本机单用户 · 不暴露公网</span>
          <span>v0.7 · 旗舰版</span>
          <span>检索预算透明 · 失败不掩盖</span>
        </div>
      </div>
      <footer className="l-footer">
        <span>知衡 Prism — 一个把「搜索结果」整理成「证据链」的本机研究工作台</span>
        <span>体验数据为明确标记的自编教学材料 · 真实检索需自行配置凭证</span>
      </footer>
    </section>
  </div>;
}
