import React,{useState,useEffect,useRef} from 'react';
import {Library,Search,RefreshCw,ExternalLink,ChevronDown,ChevronRight,Database,Info,ArrowRight,LoaderCircle,Upload,FileText,Presentation,Link2} from 'lucide-react';
import {PageHeading} from '../components/PageHeading';
import type {KnowledgeBase,KnowledgeItem,KnowledgeSearchResult,ToolTaskStatus} from '../types';
import {fetchKnowledgeBases,fetchKnowledgeItems,searchKnowledge,uploadKnowledgeFile,uploadPdf,createPdfTask,fetchPdfTask,createPptTask,fetchPptTask,fetchToolTasks} from '../api';
import type {ToolTask} from '../types';

type Props={navigate:(p:string)=>void;setNotice:(v:string)=>void;setError:(v:string)=>void};

export function KnowledgePage({navigate,setNotice,setError}:Props){
  const [bases,setBases]=useState<KnowledgeBase[]>([]);
  const [loading,setLoading]=useState(false);
  const [error,setLocalError]=useState('');
  const [activeId,setActiveId]=useState<string|null>(null);
  const [items,setItems]=useState<KnowledgeItem[]>([]);
  const [itemsLoading,setItemsLoading]=useState(false);
  const [cursor,setCursor]=useState<string|null>(null);
  const [hasMore,setHasMore]=useState(false);
  const [total,setTotal]=useState(0);

  const [query,setQuery]=useState('');
  const [scopeAll,setScopeAll]=useState(true);
  const [searching,setSearching]=useState(false);
  const [result,setResult]=useState<KnowledgeSearchResult|null>(null);
  const [searchError,setSearchError]=useState('');

  const [uploading,setUploading]=useState(false);
  const [uploadInfo,setUploadInfo]=useState('');
  const fileRef=useRef<HTMLInputElement|null>(null);

  // 内容工具
  const [pdfTask,setPdfTask]=useState<ToolTaskStatus|null>(null);
  const [pdfBusy,setPdfBusy]=useState(false);
  const [pdfError,setPdfError]=useState('');
  const pdfRef=useRef<HTMLInputElement|null>(null);
  const [pptUrl,setPptUrl]=useState('');
  const [pptPages,setPptPages]=useState(12);
  const [pptTask,setPptTask]=useState<ToolTaskStatus|null>(null);
  const [pptBusy,setPptBusy]=useState(false);
  const [pptError,setPptError]=useState('');
  const [taskHistory,setTaskHistory]=useState<ToolTask[]>([]);
  const [openTask,setOpenTask]=useState<string|null>(null);
  const [taskDetail,setTaskDetail]=useState<ToolTaskStatus|null>(null);
  const [taskDetailLoading,setTaskDetailLoading]=useState(false);
  const alive=useRef(true);
  useEffect(()=>()=>{alive.current=false;},[]);
  useEffect(()=>{void fetchToolTasks().then(setTaskHistory).catch(()=>setTaskHistory([]));},[]);
  const refreshTasks=()=>{void fetchToolTasks().then(setTaskHistory).catch(()=>{});};

  const loadBases=async()=>{
    setLoading(true);setLocalError('');
    try{setBases(await fetchKnowledgeBases());}
    catch(e){setBases([]);setLocalError(e instanceof Error?e.message:String(e));}
    finally{setLoading(false);}
  };
  useEffect(()=>{void loadBases();},[]);

  const openBase=async(base:KnowledgeBase,nextCursor?:string)=>{
    if(activeId===base.id&&!nextCursor){setActiveId(null);setItems([]);return;}
    setActiveId(base.id);setItemsLoading(true);
    try{
      const data=await fetchKnowledgeItems(base.id,nextCursor);
      setItems(prev=>nextCursor?[...prev,...data.items]:data.items);
      setCursor(data.nextCursor);setHasMore(data.hasMore);setTotal(data.total);
    }catch(e){setError('读取知识库内容失败：'+(e instanceof Error?e.message:String(e)));}
    finally{setItemsLoading(false);}
  };

  const runSearch=async()=>{
    const q=query.trim();
    if(q.length<1){setSearchError('请输入要检索的内容。');return;}
    setSearching(true);setSearchError('');setResult(null);
    try{
      const body:Parameters<typeof searchKnowledge>[0]={query:q,limit:10};
      if(!scopeAll&&activeId)body.baseIds=[activeId];
      if(scopeAll)body.scopes=['personal','subscription','public'];
      setResult(await searchKnowledge(body));
    }catch(e){
      setSearchError(e instanceof Error?e.message:String(e));
    }finally{setSearching(false);}
  };

  const doUpload=async(file:File)=>{
    setUploading(true);setUploadInfo('');setError('');
    try{
      const r=await uploadKnowledgeFile(file,activeId||undefined);
      setUploadInfo(`已上传《${r.fileName}》到知识库，${(r.fileSize/1024).toFixed(1)}KB。${r.note}`);
      await loadBases();
      if(activeId)await openBase({id:activeId}as KnowledgeBase);
    }catch(e){
      setError('上传失败：'+(e instanceof Error?e.message:String(e)));
    }finally{setUploading(false);if(fileRef.current)fileRef.current.value='';}
  };

  const pollPdf=async(taskId:string)=>{
    for(let i=0;i<40;i++){
      await new Promise(r=>setTimeout(r,3000));
      if(!alive.current)return;
      try{
        const s=await fetchPdfTask(taskId);
        if(!alive.current)return;
        setPdfTask(s);
        if(s.status==='succeeded'||s.status==='failed')return;
      }catch(e){
        if(alive.current)setPdfError('查询解析状态失败：'+(e instanceof Error?e.message:String(e)));
        return;
      }
    }
  };

  const startPdf=async(file:File)=>{
    setPdfBusy(true);setPdfError('');setPdfTask(null);
    try{
      const up=await uploadPdf(file);
      if(!alive.current)return;
      const task=await createPdfTask(up.fileId);
      if(!alive.current)return;
      setPdfTask({taskId:task.taskId,status:task.status,progress:0,result:null,error:null,note:'任务已创建，正在解析。'});
      refreshTasks();
      void pollPdf(task.taskId);
    }catch(e){
      setPdfError(e instanceof Error?e.message:String(e));
    }finally{setPdfBusy(false);if(pdfRef.current)pdfRef.current.value='';}
  };

  const pollPpt=async(taskId:string)=>{
    for(let i=0;i<40;i++){
      await new Promise(r=>setTimeout(r,3000));
      if(!alive.current)return;
      try{
        const s=await fetchPptTask(taskId);
        if(!alive.current)return;
        setPptTask(s);
        if(s.status==='succeeded'||s.status==='failed')return;
      }catch(e){
        if(alive.current)setPptError('查询生成状态失败：'+(e instanceof Error?e.message:String(e)));
        return;
      }
    }
  };

  const startPpt=async()=>{
    if(!pptUrl.trim()){setPptError('请粘贴知乎回答或文章链接。');return;}
    setPptBusy(true);setPptError('');setPptTask(null);
    try{
      const task=await createPptTask(pptUrl.trim(),pptPages);
      if(!alive.current)return;
      setPptTask({taskId:task.taskId,status:task.status,progress:0,result:null,error:null,note:'任务已创建，正在生成。'});
      refreshTasks();
      void pollPpt(task.taskId);
    }catch(e){
      setPptError(e instanceof Error?e.message:String(e));
    }finally{setPptBusy(false);}
  };

  const taskLabel=(s:ToolTaskStatus)=>s.status==='succeeded'?'已完成':s.status==='failed'?'失败':s.status==='running'?`处理中 ${Math.round(s.progress*100)}%`:'等待处理';

  return <main className="page knowledge-page">
    <PageHeading kicker="KNOWLEDGE BASE" title="知识库" description="读取你账号下的知乎知识库，用 RAG 检索原文片段；也可上传资料、把知乎内容转成 PPT。">
      <button className="button secondary" onClick={()=>void loadBases()} disabled={loading}><RefreshCw size={15}/>{loading?'读取中…':'刷新知识库'}</button>
    </PageHeading>

    {!error&&!loading&&bases.length===0&&<div className="kb-init-banner">
      <Info size={15}/>
      <p>账号下还没有知识库。首次使用需先在知乎直答知识库完成初始化，之后在这里上传文件并检索。
        <a href="https://zhida.zhihu.com/repositories/square" target="_blank" rel="noreferrer noopener">前往初始化 <ExternalLink size={11}/></a>
      </p>
    </div>}

    {/* RAG 检索 */}
    <section className="kb-search-card">
      <div className="kb-search-head">
        <h2><Search size={18}/>知识库检索</h2>
        <label className="kb-scope"><input type="checkbox" checked={scopeAll} onChange={e=>setScopeAll(e.target.checked)}/>检索全部可见范围</label>
      </div>
      <div className="kb-search-row">
        <input value={query} onChange={e=>setQuery(e.target.value)} placeholder="输入要检索的内容，例如：退款规则、部署成本…" maxLength={200} aria-label="知识库检索"
          onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void runSearch();}}}/>
        <button className="button secondary" onClick={()=>void runSearch()} disabled={searching}>{searching?<><LoaderCircle className="spin" size={14}/>检索中…</>:<><Search size={14}/>检索</>}</button>
      </div>
      {searchError&&<p className="disclaimer">检索失败：{searchError}</p>}
      {result&&<div className="kb-result">
        <p className="kb-result-meta">“{result.query}” 命中 {result.count} 个文档{!scopeAll&&activeId?'（限当前知识库）':'（全部可见范围）'}</p>
        {result.items.length===0
          ?<p className="muted">没有检索到内容。可以换关键词，或确认知识库中已有文件。</p>
          :<div className="kb-docs">{result.items.map((doc,i)=><article key={i} className="kb-doc">
              <div className="kb-doc-head">
                <strong>{doc.docName||'（未命名文档）'}</strong>
                {doc.originUrl&&<a href={doc.originUrl} target="_blank" rel="noreferrer noopener">原始文档 <ExternalLink size={11}/></a>}
              </div>
              {doc.segments.map((seg,j)=><p key={j} className="kb-segment">{seg}</p>)}
            </article>)}</div>}
        <p className="disclaimer">{result.note}</p>
      </div>}
    </section>

    {/* 知识库列表 + 上传 */}
    <section className="kb-list-section">
      <div className="section-heading">
        <div><h2><Database size={18}/>我的知识库</h2><p>来自账号真实数据，未做任何补全。</p></div>
        <div className="kb-head-actions">
          <span className="pill neutral">{bases.length} 个</span>
          <button className="button secondary" onClick={()=>fileRef.current?.click()} disabled={uploading}>
            {uploading?<LoaderCircle className="spin" size={14}/>:<Upload size={14}/>}上传文件
          </button>
          <input ref={fileRef} type="file" hidden accept=".pdf,.md,.txt,.ppt,.pptx,.xlsx,.xls,.docx,.doc,.webp,.png,.jpg,.mobi,.epub,.csv,.azw3"
            onChange={e=>{const f=e.target.files?.[0];if(f)void doUpload(f);}}/>
        </div>
      </div>
      {uploadInfo&&<p className="disclaimer">{uploadInfo}</p>}

      {error&&<div className="empty-state small"><Library size={30}/><h2>知识库加载失败</h2><p>{error}</p><button className="button secondary" onClick={()=>void loadBases()}>重试</button></div>}

      {!error&&!loading&&bases.length===0&&<div className="empty-state small">
        <Library size={34}/>
        <h2>还没有知识库</h2>
        <p>先在知乎直答知识库初始化，或直接上传文件（会进入默认知识库）。</p>
        <div className="empty-actions">
          <a className="button secondary" href="https://zhida.zhihu.com/repositories/square" target="_blank" rel="noreferrer noopener">前往初始化 <ExternalLink size={13}/></a>
          <button className="primary" onClick={()=>fileRef.current?.click()}>上传文件 <Upload size={14}/></button>
        </div>
      </div>}

      {bases.map(b=><article key={b.id} className="kb-item">
        <button className="kb-item-head" onClick={()=>void openBase(b)}>
          <span className="kb-item-icon"><Database size={18}/></span>
          <div className="kb-item-copy">
            <h3>{b.name}{b.isDefault&&<span className="pill mint">默认</span>}</h3>
            <p>{b.description||'暂无描述'} · {b.contentCount} 项内容 · {b.visibility}</p>
          </div>
          {activeId===b.id?<ChevronDown size={16}/>:<ChevronRight size={16}/>}
        </button>
        {activeId===b.id&&<div className="kb-items">
          {itemsLoading&&<p className="muted">正在读取内容…</p>}
          {!itemsLoading&&items.length===0&&<p className="muted">该知识库暂无内容。</p>}
          {items.map(it=><div key={it.id} className="kb-content">
            <strong>{it.title||'（无标题）'}</strong>
            {it.summary&&<p>{it.summary.slice(0,180)}{it.summary.length>180?'…':''}</p>}
            <div className="kb-content-meta">
              <span>{it.type||'未知类型'}</span>
              {it.originUrl&&<a href={it.originUrl} target="_blank" rel="noreferrer noopener">原始链接 <ExternalLink size={11}/></a>}
            </div>
          </div>)}
          {items.length>0&&<small className="muted">共 {total} 项，已显示 {items.length} 项</small>}
          {hasMore&&<button className="text-button" onClick={()=>void openBase(b,cursor||undefined)}>加载更多 <ArrowRight size={13}/></button>}
        </div>}
      </article>)}

      <p className="disclaimer"><Info size={12}/>知识库能力与开放平台额度共享；未创建知识库或额度不足时会明确提示，不用示例内容替代。</p>
    </section>

    {/* 内容工具 */}
    <section className="tools-card">
      <div className="section-heading"><div><h2><Presentation size={18}/>内容工具</h2><p>PDF 解析与 PPT 生成共用「小工具」额度，任务成功才计入。</p></div></div>

      <div className="tool-block">
        <h3><FileText size={16}/>PDF 解析</h3>
        <p className="muted">上传 PDF，异步解析为结构化内容。仅支持 PDF，最大 100MB。</p>
        <div className="tool-row">
          <button className="button secondary" onClick={()=>pdfRef.current?.click()} disabled={pdfBusy}>
            {pdfBusy?<LoaderCircle className="spin" size={14}/>:<Upload size={14}/>}选择 PDF 并解析
          </button>
          <input ref={pdfRef} type="file" accept=".pdf,application/pdf" hidden
            onChange={e=>{const f=e.target.files?.[0];if(f)void startPdf(f);}}/>
        </div>
        {pdfError&&<p className="disclaimer">解析失败：{pdfError}</p>}
        {pdfTask&&<div className="tool-task">
          <div className="tool-task-head"><span className={'pill '+(pdfTask.status==='succeeded'?'mint':pdfTask.status==='failed'?'warm':'blue')}>{taskLabel(pdfTask)}</span><small>{pdfTask.taskId}</small></div>
          {pdfTask.error&&<p className="disclaimer">错误：{pdfTask.error.code} {pdfTask.error.message}</p>}
          {pdfTask.result?.summary&&<p>摘要：{pdfTask.result.summary}</p>}
          {pdfTask.result?.url&&<a href={pdfTask.result.url} target="_blank" rel="noreferrer noopener">下载解析结果 <ExternalLink size={12}/></a>}
          <p className="disclaimer">{pdfTask.note}</p>
        </div>}
      </div>

      <div className="tool-block">
        <h3><Presentation size={16}/>知乎内容转 PPT</h3>
        <p className="muted">粘贴知乎回答或专栏文章链接，生成 PPTX。页数 6—21。</p>
        <div className="tool-row">
          <div className="search-field"><Link2 size={15}/><input value={pptUrl} onChange={e=>setPptUrl(e.target.value)} placeholder="https://www.zhihu.com/answer/… 或 zhuanlan.zhihu.com/p/…" maxLength={300} aria-label="PPT 来源链接"/></div>
          <select value={pptPages} onChange={e=>setPptPages(Number(e.target.value))} aria-label="PPT 页数">
            {[6,8,10,12,15,18,21].map(n=><option key={n} value={n}>{n} 页</option>)}
          </select>
          <button className="button secondary" onClick={()=>void startPpt()} disabled={pptBusy}>{pptBusy?<LoaderCircle className="spin" size={14}/>:<Presentation size={14}/>}生成 PPT</button>
        </div>
        {pptError&&<p className="disclaimer">生成失败：{pptError}</p>}
        {pptTask&&<div className="tool-task">
          <div className="tool-task-head"><span className={'pill '+(pptTask.status==='succeeded'?'mint':pptTask.status==='failed'?'warm':'blue')}>{taskLabel(pptTask)}</span><small>{pptTask.taskId}</small></div>
          {pptTask.error&&<p className="disclaimer">错误：{pptTask.error.code} {pptTask.error.message}</p>}
          {pptTask.result?.url&&<a href={pptTask.result.url} target="_blank" rel="noreferrer noopener">下载 PPTX <ExternalLink size={12}/></a>}
          <p className="disclaimer">{pptTask.note}</p>
        </div>}
      </div>

      {taskHistory.length>0&&<div className="task-history">
        <h4>历史任务 · 服务重启后仍可查询（点击展开详情）</h4>
        {taskHistory.map(t=><div key={t.id} className="task-history-item">
          <button className="task-history-row" onClick={async()=>{
            if(openTask===t.id){setOpenTask(null);return;}
            setOpenTask(t.id);setTaskDetail(null);setTaskDetailLoading(true);
            try{setTaskDetail(t.kind==='ppt'?await fetchPptTask(t.id):await fetchPdfTask(t.id));}
            catch(e){setError('查询历史任务失败：'+(e instanceof Error?e.message:String(e)));}
            finally{setTaskDetailLoading(false);}
          }}>
            <span className={'pill '+(t.kind==='ppt'?'blue':'neutral')}>{t.kind==='ppt'?'PPT':'PDF'}</span>
            <span>{t.id.slice(0,22)}…</span>
            <small>{t.last_status||'待查询'} · {new Date(t.created_at).toLocaleString('zh-CN')}</small>
          </button>
          {openTask===t.id&&<div className="task-history-detail">
            {taskDetailLoading&&<p className="muted">正在查询平台最新状态…</p>}
            {taskDetail&&<>
              <p>状态：{taskLabel(taskDetail)} · 进度 {Math.round(taskDetail.progress*100)}%</p>
              {taskDetail.error&&<p className="disclaimer">错误：{taskDetail.error.code} {taskDetail.error.message}</p>}
              {taskDetail.status==='failed'&&<p className="disclaimer">平台生成失败通常与该文章的内容结构有关。可换一篇文章、减少页数，或稍后用下方按钮重试。</p>}
              {taskDetail.result?.url&&<a href={taskDetail.result.url} target="_blank" rel="noreferrer noopener">下载 PPTX <ExternalLink size={12}/></a>}
              {t.kind==='ppt'&&(t.payload?.resourceUrl
                ?<button className="text-button" onClick={async()=>{
                  setPptBusy(true);setPptError('');
                  try{
                    const out=await createPptTask(t.payload!.resourceUrl!,t.payload?.numPages||12);
                    setPptTask({taskId:out.taskId,status:out.status,progress:0,result:null,error:null,note:'已用相同链接重新提交，正在生成。'});
                    setPptUrl(t.payload!.resourceUrl!);setPptPages(t.payload?.numPages||12);
                    refreshTasks();void pollPpt(out.taskId);setNotice('已用相同链接重新提交生成任务。');
                  }catch(e){setPptError(e instanceof Error?e.message:String(e));}
                  finally{setPptBusy(false);}
                }}>用相同链接重新生成</button>
                :<p className="disclaimer">该任务创建时未记录原文链接（旧版任务），无法自动重试。请回到上方重新粘贴文章链接生成。</p>)}
            </>}
          </div>}
        </div>)}
      </div>}
    </section>

    {/* 参考数据源：帮助用户充实知识库 */}
    <section className="kb-guides">
      <div className="section-heading"><div><h2><Info size={17}/>参考数据源</h2><p>知识库是空的？上传公开资料后，检索与直答都有更多可引用的内容。</p></div></div>
      <div className="kb-guide-grid">
        <a className="kb-guide-card" href="https://developer.zhihu.com/docs" target="_blank" rel="noreferrer noopener">
          <strong>知乎开放平台文档</strong>
          <small>能力接口、字段说明与最佳实践</small>
        </a>
        <a className="kb-guide-card" href="https://zhida.zhihu.com/repositories/square" target="_blank" rel="noreferrer noopener">
          <strong>直答知识库广场</strong>
          <small>先在这里初始化账号下的知识库</small>
        </a>
        <a className="kb-guide-card" href="https://github.com/topics/data" target="_blank" rel="noreferrer noopener">
          <strong>GitHub 开源数据集</strong>
          <small>下载公开的 Markdown / PDF 文档</small>
        </a>
        <a className="kb-guide-card" href="https://en.wikipedia.org/wiki/Main_Page" target="_blank" rel="noreferrer noopener">
          <strong>公开百科与标准文档</strong>
          <small>导出 PDF / MD 后上传到知识库</small>
        </a>
      </div>
      <p className="disclaimer">
        上传支持 <code>pdf · md · txt · docx · xlsx · pptx · csv</code> 等 16 种格式，单文件最大 100MB。
        上传后内容会进入默认知识库，参与 RAG 检索，也可被知识库检索能力召回。
        平台对知识库调用有日额度限制，实际以「验证账号能力」中的剩余额度为准。
      </p>
    </section>

    <div className="kb-foot"><button className="text-button" onClick={()=>navigate('hot')}>去热榜找内容 <ArrowRight size={13}/></button></div>
  </main>;
}
