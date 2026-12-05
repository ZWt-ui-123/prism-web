# 贡献指南

欢迎修复问题、补充测试和改善文档。项目以"真实数据、可追溯、可解释"为底线，任何改动都不能绕过这条原则。

---

## 1. 开发环境

- Node.js 22 或更高
- npm 10 或更高
- 现代浏览器
- 知乎开放平台 Access Secret（仅在本地 `.env` 中使用）

```bash
npm install
cp .env.example .env       # 填入 ZHIHU_ACCESS_SECRET
npm run dev                # Vite 5178 + 后端 4318
npm test
npm run build
```

不要提交 `.env`、`data/`、`dist/`、`node_modules/`、Cookie、Token 或任何真实研究记录。

---

## 2. 改动范围

| 改动 | 入口 |
|---|---|
| 页面与交互 | `src/pages/`、`src/components/` |
| 接口封装 | `src/api.ts` |
| 路由与鉴权 | `server/index.mjs`、`server/identity.mjs` |
| 平台调用 | `server/provider.mjs` |
| 检索算法 | `server/retrieval.mjs` |
| 引文校验 | `server/core.mjs`、`server/analysis.mjs` |
| 规则算法 | `server/features.mjs` |
| 数据与台账 | `server/core.mjs`、`server/ledger.mjs` |
| 构建脚本 | `scripts/` |

新增后端路由时，同时补上：

1. `src/api.ts` 中的类型化调用；
2. `server/index.mjs` 中的权限与参数校验；
3. `tests/` 中的回归测试；
4. `docs/配置说明.md` 中新增的环境变量（如有）。

---

## 3. 不可削弱的约束

- 引文必须满足 `原文.slice(start, end) === quote`，否则拒绝入库。
- 接口失败、额度耗尽、结果为空时明确报错，不返回假数据。
- 模型产物标记为待人工复核，不冒充已核验事实。
- 凭证只在服务端读取，不进入浏览器、URL、日志或错误信息。
- 所有外部请求走 `egress.mjs` 的 HTTPS 白名单。
- 公网模式下 Host / Origin / `sec-fetch-site` 防线必须保留。
- 写操作有幂等键或状态版本，重试不能重复写入。

---

## 4. 命名与文案

界面文字按"第一次使用也能看懂"的标准写。

- 名字即功能："资料体检"说明检查质量，"报告工坊"说明产出文档。
- 一级入口用通用词，具体方法放在页面说明里。
- 动作用动宾结构，资源用名词。
- 不用"赋能""闭环""抓手""飞轮""智能洞察"这类无法验证的词。
- 专业术语第一次出现时给一句解释。
- 不说"革命性""一键生成专业报告"；不用感叹号和 emoji。
- 空状态说清这里会出现什么、下一步做什么。
- 出错时说清发生了什么、不会怎样、可以怎么做。

示例：

```text
好：知乎请求超过 22 秒没响应，已中止，没有用示例数据顶替。可以稍后重试。
不好：分析失败，请稍后重试。
```

---

## 5. 提交规范

```text
feat:    新增能力
fix:     修复问题
docs:    文档改动
test:    测试改动
refactor: 不改变行为的重构
chore:   构建、依赖或杂项
```

提交前确认：

```bash
npm test
npm run build
git status --short
```

如果改动影响界面，再运行：

```bash
npm start
PLAYWRIGHT_CHROMIUM="<浏览器路径>" node scripts/ui-audit.mjs http://127.0.0.1:4318
```

---

## 6. 分支与评审

- `main` 保持稳定可运行。
- 功能分支用 `feat/<能力>`，修复分支用 `fix/<问题>`，文档分支用 `docs/<主题>`。
- 一个分支只做一件事；改动越大，测试越要具体。
- 评审重点：是否削弱第 3 节约束、是否有回归测试、文案是否能让新用户看懂。

项目代码使用 MIT License。提交即表示你同意自己的贡献按同一许可证发布。
