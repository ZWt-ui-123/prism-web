# 架构说明

本文档说明知衡 Prism 的模块边界、请求链路和不可妥协的约束。面向需要修改代码、排查问题或部署到自有环境的人。

---

## 1. 系统边界

```mermaid
flowchart LR
  U[浏览器] --> F[React 前端]
  F -->|同源 /api| N[Node 原生 HTTP 服务]
  N --> G[身份 / Host / Origin / 限流守卫]
  G --> S[业务模块]
  S --> D[(本机 SQLite)]
  S --> P[provider.mjs]
  P -->|HTTPS 白名单| Z[知乎开放平台]
  S --> O[OCR / 通知 /  Redis 可选]
```

系统只有三个可信边界：

1. **浏览器**：只负责展示和交互，不持有任何平台凭证。
2. **Node 服务**：唯一能读取 `.env`、访问知乎开放平台、写入 SQLite 的进程。
3. **知乎开放平台**：所有真实内容的来源，`provider.mjs` 是唯一出网点。

---

## 2. 请求链路

一次研究请求会经过以下步骤：

```text
前端 Composer
  → src/api.ts（超时、错误归一化、sharecode 透传）
  → server/index.mjs（路由、鉴权、限流、幂等键）
  → server/retrieval.mjs（检索计划、RRF 融合、去重、同源审计）
  → server/provider.mjs（真实调用知乎接口）
  → server/analysis.mjs / features.mjs（可选模型分析、规则抽取）
  → server/core.mjs（validateEvidence + 落库）
  → 前端证据工作台
```

所有写请求都要求 `Idempotency-Key` 或明确的状态版本。相同键和相同内容会复用结果，相同键不同内容返回冲突，避免重试造成重复研究或重复发布。

---

## 3. 前端结构

```text
src/
├── main.tsx               路由、导航、全局状态、错误边界
├── api.ts                 类型化 API 封装、超时、错误归一化、sharecode 透传
├── types.ts               全站类型定义
├── utils.ts               导航、日期与通用工具
├── pages/                 19 个页面模块，按业务域拆分
├── components/            输入、证据、摆件、命令面板等通用组件
├── components/project/    问题树、决策实验室、成果工作室
├── screenshot/            OCR、流式分析、证据库、合规审计
└── *.css                  设计系统 → 功能域 → 页面修饰
```

约定：

- 页面只做编排，复杂逻辑下沉到 `components/` 或 `screenshot/`。
- 服务端调用统一走 `api.ts`，不在页面里散落 `fetch`。
- 页面级与根级各有一层错误边界，渲染异常不会变成白屏。
- 源码按页面拆分，开发模式使用懒加载并在悬停或聚焦导航时预取；生产构建按分享网关要求合并为单脚本，详见第 8 节。
- 响应式断点覆盖 1440 / 1180 / 820 / 682 / 390，重点检查窄视口横向溢出。

---

## 4. 后端模块

| 模块 | 职责 |
|---|---|
| `index.mjs` | HTTP 路由、静态资源、鉴权、限流、优雅关闭 |
| `core.mjs` | SQLite Store、Host / Origin 守卫、引用校验、Markdown 导出 |
| `provider.mjs` | 知乎开放平台适配；所有外部平台调用的唯一出口 |
| `retrieval.mjs` | 检索计划、RRF 融合、去重、条件抽取、同源审计 |
| `analysis.mjs` | 可选语义分析，引用坐标归一化定位 |
| `features.mjs` | 冲突判定、概念图、测验、复习、变更日志 |
| `workspace.mjs` | 项目、问题树、决策、成果、研究回放 |
| `insights.mjs` | 证据体检、跨研究检索、学习队列 |
| `screenshot.mjs` | 证据链、流式分析、可验证证据包 |
| `budget.mjs` | 按能力分桶的预算守卫 |
| `quota-store.mjs` / `redis-client.mjs` | 本地内存或 Redis 共享额度后端 |
| `egress.mjs` | HTTPS 白名单、私网 DNS 拦截、禁止重定向、响应体上限 |
| `identity.mjs` | 身份、权限、公网写入开关 |
| `ledger.mjs` | 只追加哈希链台账 |
| `notify.mjs` | 企业微信通知与死信处理 |
| `publication.mjs` | 发布状态机与幂等回执 |
| `queue.mjs` | 持久任务队列 |
| `runtime.mjs` | 存储与代理环境探测 |
| `single-flight.mjs` | 并发请求去重，只复用进行中的请求 |
| `fixtures.mjs` | 测试用固定样本，生产路径不读取 |

---

## 5. 防幻觉不变量

每条主张入库前必须通过：

```js
if (s.text.slice(e.start, e.end) !== e.quote) throw error('引用校验失败');
```

`sourceId` 指向真实材料，`start` / `end` 是原文中的 UTF-16 下标，`quote` 是对应切片。模型输出中的空白折叠、全半角标点和零宽字符可以先在归一化空间定位，但写回的引文始终取自原文真实切片。

配套约束：

- 平台接口失败、额度耗尽、结果为空时返回明确错误，不降级为占位内容。
- 模型语义分析结果标记 `model_proposed`，界面显示"模型候选 · 待人工复核"。
- 引文已核验只说明引文存在，不代表事实已证实；界面明确提示这一区别。
- 近重复去重不等于同源审计，两者分别计算和展示。

---

## 6. 安全边界

### 6.1 凭证

- `.env` 只由服务端进程读取，不通过 `VITE_*` 注入浏览器。
- 凭证不进 URL、不写日志、不回显；前端只能看到是否配置、是否可用、剩余额度。
- OAuth 令牌只保存在服务端内存，不写入浏览器存储。

### 6.2 公网模式

默认只接受回环访问。开启 `PRISM_PUBLIC_MODE=true` 后：

- 监听 `0.0.0.0`，并只放行 `PRISM_PUBLIC_HOST` 登记的域名。
- 保留跨站 Origin 校验、写操作 Origin 要求和 `sec-fetch-site` 拦截。
- 普通写入需要显式 `PRISM_PUBLIC_WRITE=true`；管理、审核、发布仍需要 `PRISM_ADMIN_TOKEN`。
- 双层滑动窗口限流保护共享额度：单 IP 与全站各一层，只对真实消耗额度的接口计数。
- 聚合接口超过 200 条时显式披露截断，不静默丢数据。

### 6.3 出站

`egress.mjs` 统一处理所有外部请求：HTTPS 白名单、URL 中禁止凭证、DNS 解析到私网即拒绝、固定解析结果防止重绑定、禁止跟随重定向、响应体大小上限。

---

## 7. 数据与状态

- 主数据：本机 SQLite，默认 `data/prism.sqlite`。
- 台账：只追加哈希链，任一字段被改动都能定位到具体条目。
- 存储等级：启动时实测目录，分为 `durable`、`unverified`、`readonly`；只读时禁用写操作，不假装保存成功。
- 额度：单实例用进程内存；多实例必须配置同一个 Redis 连接和键前缀。
- 发布状态：`draft → pending → approved → published`；已发布内容不再反向流转，编辑后退回草稿。

---

## 8. 构建与分享网关

`npm run build` 依次执行：

1. `tsc --noEmit` 类型检查；
2. Vite 生产构建，页面按需加载；
3. `scripts/prune-dist.mjs` 按完整依赖图清理旧产物。

清理脚本会递归扫描 HTML、JS、CSS 中的资源引用，保留懒加载页面 chunk、共享 chunk、CSS 和图片。依赖图不完整时构建失败，不删除任何现有产物。

在带 `sharecode` 的分享网关下，构建插件会把 CSS 内联进 HTML、把模块脚本改为经典 `defer` 脚本，避免首屏子资源因缺少凭证被拦截。前端所有 API、上传、导出、SSE 和 OAuth 跳转都通过 `apiUrl()` 自动透传 `sharecode`。

---

## 9. 扩展方式

| 想做的事 | 建议入口 |
|---|---|
| 新增页面 | `src/pages/` + `src/main.tsx` 路由与导航 |
| 新增平台能力 | `server/provider.mjs` 封装调用，`server/index.mjs` 增加路由，前端在 `api.ts` 增加类型化方法 |
| 修改检索排序 | `server/retrieval.mjs`，必须同步更新对应测试 |
| 修改引文规则 | `server/core.mjs` 的 `validateEvidence` 与 `server/analysis.mjs` 的 `locateQuote` |
| 新增证据链能力 | `server/screenshot.mjs` 与 `src/screenshot/` |
| 新增配置项 | `.env.example`、`docs/配置说明.md`、`server/runtime.mjs` 或服务启动处 |

任何改动都不能削弱第 5、6 节的约束。详见 [贡献指南](CONTRIBUTING.md)。
