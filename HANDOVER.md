# 知衡 Prism · 完整交接文档

> 最后更新：2026-12-01
> 项目位置：`workspace/prism-web`
> 本文档覆盖：全部依赖、代码结构、知乎开放平台能力接入、API 全表、数据结构、算法说明与已知限制。

---

## 0. 一分钟速览

| 项目 | 值 |
|---|---|
| 名称 | 知衡 Prism（prism-web） |
| 形态 | Web 应用：Node 原生 HTTP 服务 + React 19 + TypeScript + Vite |
| 端口 | 后端 `4318`（`PRISM_PORT` 可改）；Vite 开发 `5178` |
| 核心主张 | **不生产假数据**：内容来自知乎开放平台真实接口；缺数据就显示缺数据，失败就说明失败 |
| 防幻觉机制 | **架构不变量**：`原文.slice(start,end) === quote` 严格相等，否则拒绝入库 |
| 数据 | SQLite（`data/prism.sqlite`）+ 知乎账号侧知识库（远端） |
| 凭证 | 仅在服务端 `.env`，不进前端、不进 Git、不回显、不写日志 |
| 规模 | 前端 19 页面 / 11 组件，后端 10 模块，约 1.14 万行 |
| 自测 | `npm test` → **106/106**；`npm run build` 无警告；UI 巡检 5 断点 × 12 页面 **全 0** |
| 部署 | 本地单机（默认）或公网（`PRISM_PUBLIC_MODE=true`，带双层限流护栏） |

**一句话**：输入研究问题 → 真实检索知乎（计划可编辑）→ 提取带条件与来源的主张 → 多观点对照与冲突分析 → 事实核对与独立性审计 → 自我检验与复习 → 导出笔记或归档进知识库。

### 0.1 文档与代码一致性声明

本文档的模块清单、测试数量、页面数**以实际代码为准**，每次结构性变更后同步更新。
历史文档 `知衡Prism_交接报告.md`、`知衡Prism_开发设计文档.md`（2026-11-16）**已过时，仅供追溯**。
逐次迭代记录见 [`CHANGELOG.md`](CHANGELOG.md)。

### 0.2 最近一轮升级（2026-12-01，参赛前质量冲刺）

| 方向 | 内容 |
|---|---|
| **语义分析修复** | 此前 `PRISM_ANALYSIS_MODEL` 为空 + 引文精确匹配必失配，导致分析 100% 失败、AI 能力形同虚设。新增 `locateQuote()` 容忍无害归一化（空白折叠/全半角/零宽字符）同时保持防幻觉不变量。实测产出 12 主张 + 12 关系 + 6 概念 |
| **公网部署能力** | `guardRequest` 环境感知（`PRISM_PUBLIC_HOST`），保留跨站/写操作/sec-fetch-site 三条防线；新增 `RateLimiter` 双层滑动窗口保护共享额度；OAuth 补 state 防 CSRF |
| **UI 全面修复** | 新增 `scripts/ui-audit.mjs` 自动巡检；修复 67 处 grid 轨道溢出、触控目标尺寸、侧栏空白断层。巡检结果 46错误/104警告 → **0/0/0** |
| **健壮性** | 双层错误边界（消除白屏）、进程异常兜底、连接超时保护、优雅关闭 |
| **可访问性** | 模态焦点陷阱（WCAG 2.4.3）、跳过导航链接（2.4.1）、触控目标尺寸（2.5.8） |
| **体积优化** | 静态资源 33MB → 17MB（OCR 内核去 Legacy 变体、摆件 GIF 抽帧缩放），透明通道与动画时长零回归 |
| **交付材料** | 产品说明计划书、面向评委的 README、公网部署手册、演示视频脚本 |

---

## 1. 环境要求

| 项 | 版本 / 说明 |
|---|---|
| Node.js | **≥ 22**（使用 `node:sqlite` 的 `DatabaseSync`，Node 22+ 内置；启动会打印 ExperimentalWarning，属正常） |
| npm | ≥ 10 |
| 操作系统 | Windows / macOS / Linux 均可（`scripts/*.ps1` 为 Windows 专用，等价逻辑已写进 `.mjs`） |
| 浏览器 | 现代 Chromium / Safari / Firefox |
| 网络 | 需能访问 `developer.zhihu.com`（知乎开放平台） |

---

## 2. 依赖包清单

`package.json`（`type: module`，ESM）：

### 运行时依赖（dependencies）
| 包 | 版本 | 用途 |
|---|---|---|
| `react` | ^19.0.0 | UI 框架 |
| `react-dom` | ^19.0.0 | DOM 渲染 |
| `lucide-react` | ^0.468.0 | 图标库（全站图标来源） |

### 开发依赖（devDependencies）
| 包 | 版本 | 用途 |
|---|---|---|
| `typescript` | ^5.7.3 | 类型检查（`tsc --noEmit` 作为构建门禁） |
| `vite` | ^6.1.0 | 前端构建 / 开发服务器 |
| `@vitejs/plugin-react` | ^4.3.4 | React 插件 |
| `@types/react` | ^19.0.0 | React 类型 |
| `@types/react-dom` | ^19.0.0 | ReactDOM 类型 |
| `@playwright/test` | ^1.51.0 | 浏览器端到端自测（可选） |

> **没有任何其他后端依赖**：HTTP 服务、SQLite、multipart 解析、OAuth 全部用 Node 内置模块实现（`node:http` / `node:sqlite` / `node:fs` / `node:crypto`）。迁移时无需额外安装系统包。

---

## 3. 目录结构与文件清单

```
prism-web/
├── .env                      # 凭证（已被 .gitignore 排除，见第 4 节）
├── .gitignore                # node_modules/ dist/ data/ .cache/ .env .env.* *.log
├── index.html                # Vite 入口（含内联 SVG favicon）
├── package.json / package-lock.json
├── tsconfig.json
├── vite.config.ts            # 端口 5178，proxy /api → 127.0.0.1:4318
├── start.ps1 / start.cmd     # Windows 一键启动
├── README.md                 # 简版使用说明（本文档是完整版）
│
├── server/                   # ── 后端（Node 原生，无框架）
│   ├── index.mjs    (26.8KB) # HTTP 服务、全部路由、错误处理、静态服务
│   ├── provider.mjs (37.4KB) # 全部知乎平台调用封装（唯一出网点）
│   ├── core.mjs     (6.6KB)  # Store(SQLite)、guardRequest 安全守卫、exportMarkdown
│   ├── features.mjs (30.5KB) # 规则算法层：条件提取/去重/冲突判定/概念图/测验/复习/变更日志
│   ├── retrieval.mjs (7.6KB) # queryPlan、RRF 融合、去重、条件抽取、同源审计、事实核对
│   ├── analysis.mjs  (3.9KB) # 模型语义分析（可选，需配置 PRISM_ANALYSIS_MODEL）
│   └── fixtures.mjs  (5.7KB) # 旧演示夹具（已从生产路径摘除，仅测试引用）
│
├── src/                      # ── 前端
│   ├── main.tsx      (11.8KB) # 路由、导航、历史栈、全局状态
│   ├── api.ts        (10.1KB) # 全部后端接口封装（类型化）
│   ├── types.ts      (10.2KB) # 全站 TS 类型
│   ├── utils.ts       (1.8KB) # 导航定义、日期格式化等
│   ├── style.css     (60.9KB) # 设计系统（变量、布局、组件）
│   ├── features.css  (40.1KB) # 功能模块样式
│   ├── polish.css     (9.4KB) # 细节打磨层（注意：曾导致侧栏定位被覆盖，已修）
│   ├── components/
│   │   ├── Composer.tsx      # 问题输入 + 检索选项 + 可编辑检索计划
│   │   ├── EvidencePanel.tsx # 证据护照（引文高亮、来源、事实核对位）
│   │   ├── InlineAsk.tsx     # 可复用的内嵌直答助手（RAG + 可保存结论）
│   │   ├── Mascot.tsx        # 页面摆件（拖动/缩放/收起/唤回）
│   │   └── PageHeading.tsx
│   └── pages/
│       ├── HomePage.tsx      # 发现与探索（首页）
│       ├── HotPage.tsx       # 热榜研究
│       ├── WorkspacePage.tsx # 认知工作台
│       ├── ComparePage.tsx   # 观点对照（多观点 + 冲突分析）
│       ├── LibraryPage.tsx   # 材料库
│       ├── LearningPage.tsx  # 学习空间（测验 + 复习）
│       ├── ArchivePage.tsx   # 探索档案
│       ├── AskPage.tsx       # 直答助手（RAG）
│       ├── KnowledgePage.tsx # 知识库（上传/检索/PDF/PPT/归档记录）
│       ├── MinePage.tsx      # 我的知乎（创作数据/关注收藏/趋势）
│       └── SettingsPage.tsx  # 连接与设置（四层真实状态）
│
├── tests/                    # ── 测试（node:test）
│   ├── core.test.mjs       # 安全守卫、存储、导出
│   ├── features.test.mjs   # 规则算法
│   ├── retrieval.test.mjs  # 检索计划、融合、去重
│   ├── export.test.mjs
│   └── export-probe.test.mjs
│
├── scripts/                  # ── 运维/工具脚本
│   ├── dev.mjs                # 一键起前后端
│   ├── preview.mjs            # 预览
│   ├── verify-ui.mjs          # UI 自测
│   ├── restart-server.cjs     # 重启后端（端口 4318）
│   ├── kb-seed.mjs            # 知识库种子：生成并上传基础文档
│   ├── gh-download.mjs/.ps1   # 下载 GitHub 权威文档（PowerShell 走系统代理）
│   ├── gh-expand.ps1/.mjs     # 批量扩展知识库
│
├── public/mascot/            # 摆件素材（6 个 GIF 各约 950KB + 2 张 JPG）
│   ├── idle.gif wave.gif sway.gif sleep.gif dribble.gif computer.gif
│   └── pose.jpg views.jpg
│
└── data/                     # ── 运行时数据（.gitignore 排除）
    ├── prism.sqlite(+wal/shm) # 主数据库
    ├── kb-docs/               # 知识库种子文档原件
    └── research-export-sample.md  # 一次真实研究的导出样例
```

---

## 4. 配置与凭证（重点）

### 4.1 `.env` 键名（**只写键名，不要把值抄进文档或聊天**）

```ini
# 必填：知乎开放平台 Access Secret（服务端唯一凭证）
ZHIHU_ACCESS_SECRET=

# 可选：OAuth（黑客松赛事应用）
ZHIHU_OAUTH_APP_ID=
ZHIHU_OAUTH_APP_KEY=
ZHIHU_OAUTH_REDIRECT_URI=http://127.0.0.1:4318/api/oauth/callback

# 可选：模型语义分析（不填则所有分析走规则算法，界面显示"未请求"）
PRISM_ANALYSIS_MODEL=zhida-fast-1p5
```

| 变量 | 必需 | 说明 |
|---|---|---|
| `ZHIHU_ACCESS_SECRET` | **是** | 所有平台能力的 Bearer Token。缺失时检索/热榜/知识库/创作数据全部明确报错，不降级为假数据 |
| `ZHIHU_OAUTH_APP_ID` / `APP_KEY` | 否 | OAuth 登录。缺失时「我的知乎」显示「暂未开放」占位，不显示失效按钮 |
| `ZHIHU_OAUTH_REDIRECT_URI` | 否 | 回调地址，需与赛事平台登记值完全一致 |
| `PRISM_ANALYSIS_MODEL` | 否 | 语义分析模型。缺失时：主张为摘要摘录、条件由规则抽取、概念由规则提取，界面如实标注 |
| `PRISM_PORT` | 否 | 后端端口，默认 `4318` |
| `PRISM_DB` | 否 | 数据库路径，默认 `data/prism.sqlite` |

### 4.2 凭证处理规则（必须遵守）
- `.env` 由 `server/index.mjs` 启动时读取，**只进服务端进程内存**
- 绝不使用 `VITE_*` 暴露给浏览器；不写进 URL；不进 Git；不回显密钥片段；不写日志
- 曾经暴露在对话中的 `Access Secret` **务必先在知乎开放平台撤销并重新生成**
- 前端只能看到：是否配置 / 是否验证成功 / 各能力剩余额度 / 最后验证时间 / 脱敏错误

### 4.3 OAuth 获取路径
在黑客松赛事页面创建项目后领取 App ID / Key；回调地址填 `http://127.0.0.1:4318/api/oauth/callback`。回调不带 `state`（平台限制），本地会话存于服务端内存。

---

## 5. 命令速查

```bash
npm install          # 安装依赖
npm run dev          # 一键启动（后端 4318 + Vite 5178，proxy 已配好）
npm run build        # tsc --noEmit && vite build  → dist/
npm start            # 只启动后端（生产模式，直接伺服 dist/）
npm test             # node --test tests/*.test.mjs  → 106 项
node scripts/restart-server.cjs 4318   # 重启后端（改后端代码后用）
```

Windows 另可双击 `start.cmd` 或执行 `start.ps1`。

访问：**http://127.0.0.1:4318**（生产模式）或 **http://localhost:5178**（开发模式）。

---

## 6. 知乎开放平台接入清单（11 类能力，全部已接）

统一约定：
```
请求头：Authorization: Bearer <Access Secret>
        X-Request-Timestamp: <unix 秒>
响应：  { Code, Message, Data }
```

| # | 能力 | 平台端点 | 项目封装 | 消耗额度 |
|---|---|---|---|---|
| 1 | 知乎搜索 | `GET /api/v1/search` | `liveExploration` | search |
| 2 | 全网搜索 | `GET /api/v1/global_search` | 同上（`provider:'global'`） | global_search |
| 3 | 知乎热榜 | `GET /api/v1/content/hot_list` | `hotList`（**5 分钟内存缓存**） | hot_list |
| 4 | 问题回答摘要 | `GET /api/v1/question/answers` | `answerBatches` | question_discovery |
| 5 | 问题推荐 | `GET /api/v1/recommend/question` | `recommendQuestions` | question_discovery |
| 6 | 知乎直答 | `POST /v1/chat/completions`（OpenAI 兼容） | `zhida` | zhida_openai |
| 7 | 知识库 | 列表 / 内容 / 上传 / RAG 检索 | `knowledgeBases` / `knowledgeItems` / `knowledgeUpload` / `knowledgeSearch` / `knowledgeContext` | knowledge |
| 8 | 创作数据 | 统计 / 单篇全文 / 评论 | `creatorStats` / `creatorContent` / `creatorComments` | creator |
| 9 | 本人用户数据 | 内容 / 关注 / 收藏 / 收藏夹 / 收藏夹内容 | `userContents` / `userFollowees` / `userCollections` / `userFavlists` / `userFavlistContents` | user |
| 10 | PDF 解析 | 上传 + 任务 | `pdfUpload` / `pdfCreateTask` / `pdfTaskStatus` | tools |
| 11 | PPT 生成 | 任务创建 + 状态 | `pptCreateTask` / `pptTaskStatus` | tools |
| 12 | 额度查询 | `GET /api/v1/quota` | `quota` / `capabilities` | 不计 |
| 13 | OAuth | `openapi.zhihu.com/authorize` → `/access_token` → `/user` | `oauthAuthorizeURL` / `oauthExchange` / `oauthUser` | — |

### 6.1 已修正过的平台字段坑（迁移后别再踩）
| 现象 | 真实字段 | 位置 |
|---|---|---|
| 知识库检索恒空 | `Data.Items[].Content`（不是 `Data.Content`） | `provider.mjs: knowledgeSearch` |
| 知识库条目摘要空 | `Abstract`（不是 `Summary`） | `provider.mjs: knowledgeItems` |
| 头像裂图 | CSP 需允许 `https://*.zhimg.com https://*.zhihu.com` | `server/index.mjs` |
| 上传 415 | 守卫需允许 `multipart/form-data`，且不能用 FormData 时手设 Content-Type | `server/core.mjs: guardRequest` |
| 合法 PPT 链接被拒 | 先 `canonicalURL` 去掉 utm 参数再校验 | `provider.mjs: pptCreateTask` |
| 知乎图片直链 | 需 `safeURL` 校验 https 且去 utm | `retrieval.mjs` |

---

## 7. zhihu-cli skill（Agent 侧，非产品运行时依赖）

| 项 | 值 |
|---|---|
| 名称 | `zhihu-cli-skill` v0.7.5（skill 名 `zhihu`） |
| 官方下载地址 | `https://developer-cdn.zhihu.com/zhihu-cli/releases/stable/skill/zhihu-cli-skill.zip` |
| 本机安装位置 | `workspace/.codebuddy/skills/zhihu/`（**在 workspace 根，不在 prism-web 内**） |
| 更新清单 | `https://developer-cdn.zhihu.com/zhihu-cli/releases/stable/manifest.json` |
| CLI 最低版本 | 0.6.1；支持 windows-amd64 / darwin / linux |

目录结构：
```
.codebuddy/skills/zhihu/
├── SKILL.md
├── manifest.json
├── scripts/   run.ps1 run.sh setup.ps1 setup.sh zhihu-research-render.py
├── assets/    zhihu-research.css / zhihu-research.js
└── references/ （共 14 份）
    ├── http-api.md                    ← 平台端点与字段的权威说明（最重要）
    ├── open-platform.md               ← 开放平台总览
    ├── oauth.md  hackathon-oauth.md   ← OAuth 流程与赛事回调规范
    ├── hackathon.md                   ← 黑客松赛题与能力映射
    ├── hackathon-user-profile-api.md  ← 用户资料接口
    ├── user-api.md  creator.md        ← 本人数据 / 创作数据
    ├── cli.md  mcp.md                 ← CLI 与 MCP 使用方式
    ├── zhihu-research-common.md       ← 研究工作流：通用
    ├── zhihu-research-deep.md         ← 研究工作流：深度
    ├── zhihu-research-recent.md       ← 研究工作流：近期话题
    └── zhihu-research-observer.md     ← 研究工作流：观察
```

**迁移注意**：`references/http-api.md` 是本次所有平台接入的**权威字段说明来源**，换机器时务必一并复制。

---

## 8. 功能全景（10 个页面）

### 8.1 发现与探索（首页）
- Hero：静态装饰（紫色行星 + 两张装饰卡片，**不可点击**，纯视觉）
- 「创建研究」→ 聚焦输入框
- 4 个快捷入口各自通向**不同页面**：热点研究→热榜研究 / 资料梳理→材料库 / 观点对照→观点对照 / 学习规划→学习空间
- 浮动标签「证据可追溯」→ 工作台证据面板
- **问题输入框**：意图识别预览 + **可编辑检索计划**
  - 计划分支可改查询式、改目的、切换知乎/全网、删除、添加、恢复自动
  - 提交后**实际执行与看到的一致**（后端校验 1–6 条并覆盖自动生成）
- 检索选项：深度（标准 2 分支 / 深度 5 分支）、排序（综合/高赞同/最新）、外部资料、模型候选分析

### 8.2 热榜研究
- 真实热榜 10 条（**平台原样字段，无编造热度分/参与人数/分类**），5 分钟缓存
- 点「查看真实材料」→ 该问题下真实回答摘要（默认 8 条）
- 点「以此创建研究」→ 回填输入框
- 热榜材料整卡可点 → 打开原文

### 8.3 认知工作台
4 个视图：
- **主张与证据**：每条主张带 lens / 条件 / 引文高亮 / 核验标记；整卡可点开证据护照
- **分歧对照**：关系卡、条件矩阵
- **认知连接**：概念图（无模型分析时**规则提取概念**，不再是 0 概念）
- **下一步探索**：薄弱主张、共识与未决清单、材料依赖检查（来源簇 Leave-One-Out）、价值权衡面板、**先修学习图谱**、敏感性分析
- 顶部动作：导出笔记 / **整理进知识库** / 证据面板开关
- 检索护照：分支成功数、原始条数、剔除重复数、去重后唯一条数、排序口径、**语义状态**、空结果原因

### 8.4 观点对照（多观点）
- **2–6 个研究并列表**（可动态增减、按 N 列自适应）
- 结论对比：跨研究两两配对 → `方向相反 / 表述接近 / 条件不同` + 相似度
- 事实核对与独立性：`引文已核验 / 条件明确 / 独立域名 / 作者数量` + 同源分组明细
- 主张卡整卡可点 → 详情抽屉（引文高亮、来源、原文链接、核验状态）
- **内嵌「冲突分析助手」**：RAG + 分析冲突与共识，结论可**一键保存到研究**，保存后进入导出笔记
- 条件统计：条件全为「未知」时如实说明，不硬凑

### 8.5 材料库
- 聚合全部真实研究的来源（`/api/sources`），按研究分组
- 关键词搜索、「只看有原文链接」筛选
- 整卡可点 → 打开所属研究；「打开原文」直达

### 8.6 学习空间
- 通用学习清单 3 步（自评完成，非系统认证）
- 表达练习 + 自检提示（只检查表达长度，**不做事实或掌握评分**）
- **自我检验**：基于真实主张与局限生成 7 道题（条件题 / 填空题 / 反思题）→ 作答 → 对照答案 → 自评；选「没答对」自动进复习队列
- 自适应学习路线、间隔复习、错误日志、认知变更日志

### 8.7 直答助手
- 3 个模型（快速回答 / 深度思考 / 智能思考）
- **多轮上下文**：自动带最近 3 轮
- **知识库引用开关**（RAG）：提问时先检索知识库，命中片段注入 prompt，回答附引用说明
- **发散追问**：每轮回答自动生成 3–4 个可点的追问方向
- 每轮可单独删除，顶部可「清空全部」

### 8.8 知识库
- 知识库列表 + 条目列表（真实条目数，非 0 占位）
- 文件上传（16 种格式，100MB 上限）→ 真实上传到账号知识库
- RAG 检索：按文档返回命中片段
- **参考数据源指引**：4 个入口（开放平台文档 / 直答知识库广场 / GitHub 数据集 / 百科标准）
- PDF 解析、PPT 生成（任务式：创建 → 轮询 → 下载）
- **历史任务**：任务落盘 SQLite，服务重启后仍可查；点击展开详情（状态 / 进度 / 错误码 / 失败原因与建议），新任务可「用相同链接重新生成」
- **归档记录**：显示本研究已归档到知识库的文档

### 8.9 我的知乎
- OAuth 状态（未配置时显示「暂未开放」占位，**不显示失效按钮**）
- 创作数据：统计 / 单篇全文 / 评论（字段全部中文化）
- **创作趋势**：每次读取自动存快照，多快照后画迷你折线 + 变化值
- 关注的人 / 收藏 / 收藏夹 / 收藏夹内容
- 隐私说明：令牌只在服务端内存，正文不落盘

### 8.10 探索档案
- 全部真实研究列表，搜索、打开、删除
- 历史 `mode=demo` 记录已从列表排除，直接访问会提示「历史演示数据」

### 8.11 连接与设置
- **四层真实状态**：本地服务 / 凭证 / 搜索能力 / 直答分析
- 「验证账号能力」→ 一次额度查询，展示各接口真实剩余额度（打开页面自动验证，10 分钟缓存）
- 能力范围（9 个 API）、兴趣管理、摆件开关

### 8.12 页面摆件（Mascot）
- 挂载到 `document.body`，`z-index:9999`，**永不被任何卡片遮挡**
- 常驻工具条：`缩小 · 百分比 · 放大 · 复位 · 收起`
- **滚轮直接缩放**（0.55–2.0 倍，无需按 Ctrl），缩放后自动修正位置
- 拖动移动；单击打招呼；双击运球；检索时切「敲电脑」动画
- 收起后**右下角留 52px 紫色爪印按钮**（呼吸动画 + 悬停提示），点即恢复；不会「消失后找不到」
- 位置 / 缩放 / 收起状态存 localStorage：`prism:mascot:pos` / `prism:mascot:scale` / `prism:mascot:min`

---

## 9. 后端 API 全表（前缀 `/api`，均需同源/本地来源）

### 状态与额度
| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | 四层真实状态（本地服务 / 凭证 / 分析模型 / 数据源） |
| GET | `/capabilities` | 主动执行一次额度查询，返回各接口剩余额度与可用性 |
| POST | `/quota` | 原始额度查询 |

### 研究
| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/explorations` | 真实研究列表（排除 demo） |
| POST | `/explorations` | 创建研究。参数：`query`(2–300)、`depth`、`external`、`analyze`、`sort`、`externalFilter`、`displayLimit`(12–64 整数，默认 32)、`plan`(1–6 分支，可选，覆盖自动生成)。需 `Idempotency-Key` 头 |
| GET | `/explorations/:id` | 研究详情 |
| GET | `/explorations/:id/export` | 导出 Markdown（含关联的冲突分析笔记） |
| GET/PUT | `/explorations/:id/progress` | 学习任务进度 |
| POST | `/explorations/:id/quiz` | 生成自我检验题（条件题/填空题/反思题） |
| POST | `/explorations/:id/knowledge-doc` | 生成可归档的知识文档（Markdown + 建议文件名） |
| GET | `/sources` | 跨研究聚合来源（材料库用） |
| GET | `/insights/overview` | 证据体检（健康分 + 五维分项 + 可跳转行动建议） |
| GET | `/search/local?q=` | 跨研究检索（多词 AND，术语别名双向扩展） |
| GET | `/explorations/:id/explainer` | 科普拆解卡（五段式规则组装，引用回原摘录） |
| GET | `/studies/compare?a=&b=` | 两次研究对照（网站重叠 / 说法新增与消失 / 条件变化） |
| GET | `/term-aliases` | 术语别名列表（跨语言词典） |
| POST | `/term-aliases` | 添加术语别名（`term` / `alias` / 可选 `lang`） |
| DELETE | `/term-aliases/:id` | 删除术语别名 |
| GET | `/recommend/related` | 按关注主题推荐本机旧研究 |
| GET | `/learning/cross-path` | 跨研究推荐学习顺序（按概念密度 / 条件清晰度 / 项目关联） |

### 分析（`/explorations/:id/analysis/...`）
`weak-claims`、`consensus`、`sensitivity`、`value-tradeoff`(POST)、`learning-dag`、`learning-path`(POST)、`changelog`(GET/POST)

### 平台能力
| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/hot-topics` | 真实热榜（5 分钟缓存） |
| GET | `/hot-topics/:rank` | 热点详情（真实回答摘要） |
| GET | `/recommend?query=&count=` | 问题推荐 |
| POST | `/zhida` | 直答。参数 `model`、`messages`、`useKnowledge`、`knowledgeBaseIds` → 返回 `knowledgeNote` |
| GET | `/creator/stats?type=` | 创作统计 |
| GET | `/creator/content?url=` | 单篇全文 |
| GET | `/creator/comments?url=&order=` | 评论 |
| GET | `/user/contents` `/user/followees` `/user/collections` `/user/favlists` `/user/favlist_contents` | 本人用户数据 |

### 知识库
| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/knowledge/bases` | 知识库列表 |
| GET | `/knowledge/bases/:id/items` | 知识库条目（含分页 cursor） |
| POST | `/knowledge/search` | RAG 检索 |
| POST | `/knowledge/upload` | 文件上传（multipart，字段名 **`File`** + `KnowledgeBaseID`） |
| GET/POST | `/knowledge/archives` | 归档记录（`explorationId`） |

### 内容工具
| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/tools/pdf` | 上传 PDF（multipart，字段名 `file`） |
| POST/GET | `/tools/pdf/tasks[/:id]` | PDF 解析任务 |
| POST/GET | `/tools/ppt/tasks[/:id]` | PPT 生成任务 |
| GET | `/tools/tasks` | 历史任务列表（含生成参数，供重试） |

### OAuth
`/oauth/status`、`/oauth/authorize`、`/oauth/callback`、`/oauth/me`、`/oauth/logout`(POST)

### 其他
`/intent`、`/decompose`、`/conditions`、`/retrieval-plan`、`/value-dimensions`、
`/interests`(GET/POST/DELETE)、`/review/due`、`/review/errors`、`/review/add`、`/review/record`、
`/changelog[/:id]`、`/disputes`(GET/POST)、`/disputes/resolve`(POST)、
`/creator/snapshots`(GET/POST)、`/compare-notes`(GET/POST)

### 错误响应格式
```json
{ "error": "人类可读说明", "code": 403, "traceId": "8位十六进制", "retryable": false }
```
所有 5xx 与未捕获异常都会带 `traceId`，服务端日志同 ID。

---

## 10. 数据库结构（SQLite `data/prism.sqlite`）

| 表 | 字段 | 用途 |
|---|---|---|
| `explorations` | id, request_key(唯一), request_hash, payload(JSON), created_at | 研究记录（幂等键去重） |
| `progress` | exploration_id, task_id, done | 学习任务进度（外键级联） |
| `tool_tasks` | id(任务ID), kind, created_at, last_status, payload | PPT/PDF 任务持久化（重启后仍可查） |
| `creator_snapshots` | id, created_at, payload | 创作数据快照（趋势用） |
| `compare_notes` | id, left_id, right_id, question, answer, created_at | 冲突分析结论 |
| `knowledge_archives` | id, exploration_id, doc_name, created_at | 知识库归档记录 |
| `interests` | id, topic, goal, active, added_at | 关注主题（个性化推荐 / 相关旧研究） |
| `term_aliases` | id, term, alias, lang, created_at | 跨语言术语别名词典（检索时双向扩展） |

> `tool_tasks.payload` 是后期新增列，构造函数里用 `ALTER TABLE ... ADD COLUMN` 做了幂等迁移，老库自动兼容。

---

## 11. 关键实现说明（规则算法，非模型）

这些是**确定性算法**，界面上都会说明它们做了什么、局限在哪。

| 能力 | 实现 | 局限（界面已标注） |
|---|---|---|
| 条件提取 | 6 类条件引导词正则（当/如果/若/只要/一旦、对/针对、适用/适合/符合、基于/依靠/凭借、在…情况下、以…为核心）+ 完整性过滤（不以标点/虚词开头结尾、不含疑问词与表格符号） | 规则提取，可能漏条件；抽取到时**条件明确率可达 60–70%** |
| 引用核验 | 引文必须**存在于**来源摘要原文中才标记 `引文已核验` | 只证明引文存在，**不等于事实被证实** |
| 独立性审计 | 按 URL 域名 + 作者分组，同域多条标为同源，不算独立佐证 | 未做内容相似度审计 |
| 检索融合 | RRF：`score += 1/(60+rank)`，跨分支统一排序 | 不感知语义相关度 |
| 去重 | URL 归一化 → SHA256 文本哈希 → 3-gram Jaccard > 0.92 判近重复（<50 字不判） | 阈值经验值 |
| 冲突判定 | 先查对象/指标/时间/条件是否可比，再判极性方向；不可比时输出「条件不同」而非判对错 | 词表极性判断，粗糙但保守 |
| 概念图 | 无模型分析时从主张文本抽 2–4 字高频词（停用词 + 子串去重），同主张共现连「共现」边 | 概念质量一般（会出现「重点」类非术语），界面已注明 |
| 测验出题 | 条件题（问条件）+ 填空题（挖关键词）+ 反思题（基于局限） | 答案不唯一，以能否复述为准 |
| 同源审计 | 见上 | — |

---

## 12. 安全模型

`server/core.mjs: guardRequest`：
- Host 必须是回环地址（`127.0.0.1` / `localhost` / `[::1]`），端口不限（dev 常用 5173–5180）
- Origin 必须同源；`sec-fetch-site: cross-site` 直接拒
- 写操作必须有可信 Origin，且 `Content-Type` 为 JSON 或 multipart/form-data
- 外部域名一律 403（测试用例覆盖）

其他：
- CSP `img-src` 允许 `self data: https://*.zhimg.com https://*.zhihu.com`
- 导出 Markdown / HTML 响应带 `X-Content-Type-Options: nosniff`
- 路径参数做 URL 解码与白名单校验（baseId 必须纯数字）
- 错误不回显密钥片段

---

## 13. 已知限制与未完成项（诚实清单）

### 13.1 平台侧限制
| 现象 | 说明 |
|---|---|
| PPT 生成偶发失败 | 平台返回 `ppt_generation_failed`（本次实测进度 90% 失败）。已做：详情展示、错误码、失败原因建议、同链接一键重试。**根因在平台**，无法在本地绕过 |
| 知识库检索需等待索引 | 新上传文档的平台侧索引有延迟，部分关键词暂未召回 |
| 知识库**无删除接口** | 平台未提供删除能力，我方无法程序化删除知识库文档（需用户在知乎知识库页面手动删） |
| 额度有限 | 各接口按日计费；热榜已加 5 分钟缓存；直答与 RAG 每次提问各消耗 1 次 |

### 13.2 我方未完成 / 可继续做的
- **持久任务队列**：PPT/PDF 任务只落盘引用，未做服务端主动轮询与断点续跑
- **可编辑检索计划的前端预览与后端完全一致**：已实现，但尚未做「计划 → 实际执行」逐条对账视图
- ~~模型语义分析未启用~~ **已于 2026-12-01 修复并启用**（`PRISM_ANALYSIS_MODEL=zhida-fast-1p5`）。未配置时仍优雅降级为规则算法，界面如实标注
- **多用户/协作**：无，当前是本机单人；公网部署已支持但仍共用单一服务端凭证，OAuth 转为鉴权主干是下一步
- **检索计划的「关闭分支」交互**：实现为「删除分支」，与原始规格里「开关式关闭」略有差异
- **独立验收**：本项目所有结论均来自本地自测（106/106 单测 + UI 巡检 5 断点 × 12 页面全 0 + 真实 API 冒烟），**没有第三方独立验收记录**，不应对外宣称已验收

### 13.3 需要人工处理
| 事项 | 说明 |
|---|---|
| **测试归档文档** | 知识库中有一条 `归档验证文档.md`（本轮功能验证产生）。平台无删除接口，请手动在知乎知识库页面删除 |
| 旧 PPT 任务 | 创建于参数落盘之前，无原文链接，无法一键重试（界面已说明） |
| 旧演示数据 | 历史 `mode=demo` 记录仍在库中但已从列表排除；如需彻底清理需手动执行一次清理确认 |
| OAuth 凭证 | 未配置时 OAuth 区块显示占位；配置后需确认回调地址与赛事平台登记值一致 |

---

## 14. 迁移到新工作站

### 14.1 需要复制的
```
workspace/prism-web/                    # 全部代码
workspace/.codebuddy/skills/zhihu/     # 官方 skill（含 references 字段说明，重要）
```
迁移压缩包：`prism-handover-2026-11-18.zip`（**38.7 MB**），解压即用。包内包含：
- `prism-web/` 全部源码 + **已安装的 `node_modules/`（新机器无需再 npm install）**
- `prism-web/.env`（**含已配置的 Access Secret**，按交接人授权随包携带）
- `prism-web/.env.example`（键位模板，便于日后恢复干净配置）
- `prism-web/data/`（知识库种子文档 25 篇 + 本地研究历史 SQLite，含 WAL）
- `prism-web/docs/迁移包说明.md` → 包根 `README-先看这里.md`
- `.codebuddy/skills/zhihu/` 官方 skill（含 14 份 references）
- `知衡Prism_交接报告.md`、`知衡Prism_开发设计文档.md`（**2026-11-16 早期版本，已过时，仅供追溯**）

> ⚠️ 该压缩包等同于一份**明文凭据**（`.env` 内含真实 Access Secret）。请只在自己的机器之间传输，不要上传公开网盘或代码托管平台。长期维护建议仍保留一份干净的 `.env.example`，避免误提交。
>
> 包内已确认**不含**：`chat.log`（会话日志）、`.git/`、`.cache/`、`.playwright-cli/`。
### 14.2 需要重建的（不含在代码里）
| 项 | 操作 |
|---|---|
| `node_modules` | 新机器执行 `npm install`（或复制 `node_modules/`） |
| `.env` | **手动重建**，填入新生成的 `ZHIHU_ACCESS_SECRET`（建议重新生成而非复用已暴露的） |
| `data/prism.sqlite` | 想保留历史研究就复制 `data/`；想从零开始则不复制 |
| `dist/` | 不需复制，`npm run build` 重新生成 |

### 14.3 落地步骤
```bash
# 1. 拷贝代码与 skill
cd <新工作区> && cp -r <旧路径>/prism-web . && cp -r <旧路径>/.codebuddy .

# 2. 装依赖
cd prism-web && npm install

# 3. 建 .env（只填键名对应的值）
#    ZHIHU_ACCESS_SECRET=<新生成的>
#    ZHIHU_OAUTH_APP_ID / APP_KEY / REDIRECT_URI（可选）
#    PRISM_ANALYSIS_MODEL（可选）

# 4. 验证
npm test          # 期望 106/106
npm run build     # 期望 tsc 无错 + 构建成功

# 5. 启动
npm start         # → http://127.0.0.1:4318
# 或 npm run dev   # → http://localhost:5178
```

### 14.4 迁移后自测清单（照着点一遍）
1. 首页输入问题 → 意图预览 → 展开检索计划 → 改一条分支 → 创建研究 → 工作台出现主张
2. 工作台 → 证据面板开/关 → 点主张卡 → 证据护照显示引文高亮 → 点 × 能关 → 再点标题栏「证据面板」能开
3. 观点对照 → 选 2 个研究 → 加第 3 列 → 点主张卡看详情 → 用冲突分析助手提问 → 保存结论
4. 学习空间 → 生成测验 → 作答 → 对照答案 → 自评 → 「没答对」后复习列表出现该概念
5. 知识库 → 检索一个已上传文档关键词 → 应命中
6. 直答助手 → 打开「知识库引用」→ 提问 → 回答下方出现知识库引用说明
7. 我的知乎 → 点「读取」→ 出现中文指标块 + 趋势区；再读一次后快照增加
8. 知识库 → 生成 PPT → 历史任务展开 → 看得到状态与失败原因
9. 工作台 → 「整理进知识库」→ 预览可编辑 → 确认归档 → 知识库条目 +1、按钮显示（1）
10. 顶部「返回」按钮可回到上一页

---

## 15. 交付物清单（逐项核对）

| 交付物 | 位置 | 状态 |
|---|---|---|
| 全部源代码 | `prism-web/src`、`prism-web/server` | ✅ |
| 依赖清单 | `package.json` + `package-lock.json` | ✅ |
| 测试套件（106 项） | `prism-web/tests` | ✅ 全通过 |
| 环境变量模板 | 本文档第 4.1 节（**不含真实值**） | ✅ |
| 知乎 CLI skill | `.codebuddy/skills/zhihu/`（v0.7.5） | ✅ 含全部 references |
| 平台字段说明 | `.codebuddy/skills/zhihu/references/http-api.md` | ✅ |
| API 路由表 | 本文档第 9 节 | ✅ |
| 数据库结构 | 本文档第 10 节 | ✅ |
| 规则算法说明 | 本文档第 11 节 | ✅ |
| 已知限制清单 | 本文档第 13 节 | ✅ |
| 摆件素材 | `prism-web/public/mascot`（6 GIF + 2 JPG） | ✅ |
| 知识库种子文档原件 | `prism-web/data/kb-docs`（25 篇） | ✅ |
| 一次真实研究导出样例 | `prism-web/data/research-export-sample.md` | ✅ |
| 迁移压缩包 | `workspace/prism-handover-2026-11-18.zip`（38.7MB，含依赖与凭证） | ✅ |
| 打包脚本（可重新生成包） | `prism-web/scripts/package-handover.cjs` | ✅ |
| 独立第三方验收记录 | — | ❌ **不存在**，不得宣称已验收 |

---

## 16. 一句话给接手的人

> 知衡的全部价值在于**它不造假**：每一个数字、每一条引用、每一个"可用"状态都来自知乎开放平台的真实返回或本地确定性算法，界面上也如实标注了「未验证 / 未知 / 仅供参考」的部分。接手后请先跑 `npm test` 与第 14.4 节的十条自测，再动手改代码；**任何新增能力都必须遵守同一条底线——没有真实数据就显示没有，不要用看起来合理的内容补位。**
