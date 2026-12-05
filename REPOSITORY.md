# 知衡 Prism · GitHub / Gitee 开源仓库提交说明

## 1. 提交信息

- 项目名称：知衡 Prism（prism-web）
- 在线演示：https://zhizheng-research.app.workbuddy.host/?sharecode=HX4C7QUSPC
- 本地可推送目录：`C:/Users/Admin/Desktop/workspace/prism-web-opensource`
- 建议仓库名：`prism-web`
- 建议仓库描述：`知衡 Prism：带条件、证据与出处校验的知乎研究工作台。`
- 开源许可证：建议在 GitHub/Gitee 创建仓库时选择 `MIT License`；如用于赛事商业转化评估，可选 `Apache-2.0`。

> 本项目是 Node.js HTTP 服务 + React 前端，不是纯静态站。GitHub Pages / Gitee Pages 只能放静态文件，不能运行后端、SQLite 和 `/api`，因此不要把 Pages 当作正式部署地址。正式体验使用上面的在线演示链接。

---

## 2. 提交前安全检查

可推送目录已经排除：`.env`、`data/`、`dist/`、`node_modules/`、`.cache/`、`previews/`、`.workbuddy/`、日志和临时文件。推送前再执行一次：

```bash
cd /c/Users/Admin/Desktop/workspace/prism-web-opensource
git check-ignore -v .env data dist node_modules
```

预期四条都输出忽略规则。若出现真实仓库地址以外的敏感信息，先删除后再提交。

**禁止提交**：`.env`、`Access Secret`、本地 SQLite 数据库、历史研究记录、Token、Cookie、评委账号、录屏原片。

---

## 3. 推送到 GitHub

先在 GitHub 新建空仓库：`New repository` → 名称填 `prism-web` → 选择 `Public` → 许可证选 `MIT License` → 不要勾选初始化 README，以便直接推送。

```bash
cd /c/Users/Admin/Desktop/workspace/prism-web-opensource

git init -b main
git remote add origin https://github.com/<你的用户名>/prism-web.git
git add .
git commit -m "feat: initial open-source release of prism web"
git push -u origin main
```

若已配置 SSH：

```bash
git remote add origin git@github.com:<你的用户名>/prism-web.git
```

仓库地址填写格式：

```text
https://github.com/<你的用户名>/prism-web
```

---

## 4. 推送到 Gitee

先在 Gitee 新建空仓库：`新建仓库` → 名称 `prism-web` → 开源 → 许可证选 `MIT License` → 不初始化 README。

```bash
cd /c/Users/Admin/Desktop/workspace/prism-web-opensource

git init -b main
git remote add origin https://gitee.com/<你的用户名>/prism-web.git
git add .
git commit -m "feat: initial open-source release of prism web"
git push -u origin main
```

SSH 形式：

```bash
git remote add origin git@gitee.com:<你的用户名>/prism-web.git
```

仓库地址填写格式：

```text
https://gitee.com/<你的用户名>/prism-web
```

---

## 5. 仓库结构

```text
prism-web/
├── index.html                  # Vite 浏览器入口
├── package.json                # 依赖与 npm scripts
├── package-lock.json           # 锁定依赖版本
├── tsconfig.json               # TypeScript 严格模式配置
├── vite.config.ts              # Vite 构建、开发代理与分享网关适配
├── start.ps1 / start.cmd       # Windows 一键启动
├── README.md                   # 产品说明、快速开始、技术架构
├── HANDOVER.md                 # API、数据结构、算法和已知限制
├── CHANGELOG.md                # 版本演进与开发过程佐证
│
├── src/                        # 前端：React 19 + TypeScript
│   ├── main.tsx                # 应用路由、导航、全局状态、双层错误边界
│   ├── api.ts                  # 类型化 API 封装、超时与错误归一化
│   ├── types.ts                # 全站类型定义
│   ├── utils.ts                # 导航定义、日期与通用工具
│   ├── pages/                  # 19 个页面模块
│   │   ├── HomePage.tsx        # 发现与探索
│   │   ├── LandingPage.tsx     # 产品介绍
│   │   ├── WorkspacePage.tsx   # 证据工作台
│   │   ├── ProjectsPage.tsx / ProjectPage.tsx
│   │   ├── CapsPage.tsx        # 知乎能力中心
│   │   ├── RecordsHubPage.tsx / ReplayPage.tsx
│   │   ├── ScreenshotPage.tsx  # 截图证据工作台
│   │   └── SettingsPage.tsx    # 连接与设置
│   ├── components/             # 输入、证据、摆件、命令面板等通用组件
│   ├── components/project/     # 问题树、决策实验室、成果工作室
│   ├── screenshot/             # OCR、流式分析、证据库、合规审计
│   └── *.css                   # 设计系统、页面与功能模块样式
│
├── server/                     # 后端：Node 原生 HTTP，无 Web 框架
│   ├── index.mjs               # HTTP 路由、静态资源、鉴权、限流、优雅关闭
│   ├── core.mjs                # SQLite Store、Host/Origin 守卫、引用校验、限流
│   ├── provider.mjs            # 知乎开放平台唯一出网点
│   ├── retrieval.mjs           # 检索计划、RRF 融合、去重、同源审计
│   ├── analysis.mjs            # 语义分析与引文归一化定位
│   ├── features.mjs            # 条件抽取、冲突判定、测验、复习
│   ├── workspace.mjs           # 项目、问题树、决策、成果、回放
│   ├── insights.mjs            # 证据体检、跨研究检索、学习路线
│   ├── screenshot.mjs          # 证据链、流式分析、可验证证据包
│   ├── budget.mjs              # 分模块预算守卫
│   ├── quota-store.mjs         # 本地/Redis共享额度后端
│   ├── egress.mjs              # HTTPS 白名单与 SSRF 防护
│   ├── identity.mjs            # 身份、权限与公网写入开关
│   ├── ledger.mjs              # 只追加哈希链台账
│   ├── notify.mjs              # 企业微信通知与死信
│   ├── publication.mjs         # 发布状态机与幂等回执
│   ├── queue.mjs               # 持久任务队列
│   └── runtime.mjs             # 存储与代理环境探测
│
├── tests/                      # node:test 单元测试（205 项）
│   ├── core.test.mjs
│   ├── retrieval.test.mjs
│   ├── analysis.test.mjs
│   ├── features.test.mjs
│   ├── workspace.test.mjs
│   ├── screenshot.test.mjs
│   ├── identity-public-write.test.mjs
│   └── dist-artifacts.test.mjs
│
├── scripts/                    # 构建、验收、运维与数据脚本
│   ├── dev.mjs                 # 同时启动后端与 Vite
│   ├── prune-dist.mjs          # 按完整依赖图清理旧构建产物
│   ├── ui-audit.mjs            # 5 断点 × 12 页面 UI 巡检
│   ├── full-qa*.mjs            # 全功能验收脚本
│   └── capture-screens.mjs
│
├── public/                     # 摆件素材、截图、OCR 内核与语言包
│   ├── mascot/
│   ├── screens/
│   └── ocr/
│
└── docs/                       # 产品与工程文档
    ├── 产品说明计划书.md
    ├── 部署手册.md
    ├── 命名与文案规范.md
    ├── 演示视频脚本.md
    └── 性能强化方案.md
```

---

## 6. 分层与工程规范

### 6.1 前端规范

- React 19 + TypeScript 严格模式，`any` 0 处。
- 页面按业务域拆分，`src/pages` 只承载页面编排，复杂交互下沉到 `components` 与 `screenshot`。
- 所有服务端调用统一经 `src/api.ts`：统一超时、错误归一化、分享凭证透传。
- 页面级 + 根级双层错误边界，禁止白屏。
- 样式按设计系统 → 功能域 → 页面修饰分层；响应式断点覆盖 1440 / 1180 / 820 / 682 / 390。
- 可访问性：跳过导航链接、模态焦点陷阱、按钮可读名称、触控目标尺寸。

### 6.2 后端规范

- Node 原生 HTTP + 内置 `node:sqlite`，运行时零 Web 框架依赖。
- `provider.mjs` 是唯一外部出网点，其余模块不直接访问知乎平台。
- `core.mjs` 的 `validateEvidence()` 是防幻觉不变量：`原文.slice(start,end) === quote` 必须逐字符相等。
- 失败即显示失败：没有真实数据时返回明确错误，绝不生成演示数据冒充真实结果。
- 公网模式保留 Host / Origin / `sec-fetch-site` 三条防线；普通写入需显式 `PRISM_PUBLIC_WRITE=true`，管理/审核/发布仍需管理员令牌。
- 出网统一经 `egress.mjs`：HTTPS 白名单、私网 DNS 拦截、禁止重定向、响应大小限制。
- 进程支持 `SIGTERM` 优雅关闭，先停止接新请求，再等待请求结束并关闭数据库。

### 6.3 数据规范

- 本地 SQLite：`data/prism.sqlite`，不进入仓库。
- 研究、进度、项目、决策、成果、台账分别建表；外键级联与索引齐备。
- 聚合接口最多纳入最近 200 条，超出时显式披露，不静默丢数据。
- 额度计数默认进程内存；多实例部署才配置共享 Redis。

### 6.4 命名与提交规范

- 分支：`main`、`feat/<能力>`、`fix/<问题>`、`docs/<文档>`。
- 提交：`feat: ...`、`fix: ...`、`docs: ...`、`test: ...`、`refactor: ...`。
- 后端文件使用 `.mjs`，前端组件使用 `.tsx`，纯逻辑使用 `.ts`/`.mjs`。
- 禁止提交生成物、本地数据库和任何凭证文件。

---

## 7. 本地启动与质量门禁

```bash
npm install
cp .env.example .env
# 在 .env 填入 ZHIHU_ACCESS_SECRET

npm run dev       # 前端 5178，后端 4318
npm test          # 205 项
npm run build     # tsc --noEmit + Vite 构建 + 依赖图清理
npm start         # 生产模式，127.0.0.1:4318
```

浏览器巡检：

```bash
npm start
PLAYWRIGHT_CHROMIUM="<浏览器路径>" node scripts/ui-audit.mjs http://127.0.0.1:4318
```

当前结果：

- 单元测试：205 / 205 通过。
- 类型检查：`tsc --noEmit` 通过。
- 构建：生产构建通过。
- UI 巡检：5 断点 × 12 页面，错误 / 警告 / 提示均为 0。
- 线上数据库：空列表，未包含本地研究记录。

---

## 8. 赛事/答辩提交文案

可直接复制：

```text
项目名称：知衡 Prism
GitHub 仓库：https://github.com/<你的用户名>/prism-web
Gitee 仓库：https://gitee.com/<你的用户名>/prism-web
在线演示：https://zhizheng-research.app.workbuddy.host/?sharecode=HX4C7QUSPC

项目简介：知衡 Prism 是一个不编造引用的研究工作台，将知乎真实回答整理为带适用条件、证据位置和可追溯来源的判断地图。系统以“原文切片严格等于引用”为架构不变量，失败时明确报错，不使用演示数据冒充真实结果。
```

提交时保留一个仓库即可；同时提交 GitHub 与 Gitee 时，两个仓库内容应保持一致。
