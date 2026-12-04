# ScholarLoom

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22.13%2B-339933?logo=node.js&logoColor=white)](package.json)

ScholarLoom 是一个本地优先的论文阅读工作台。导入一篇论文后，你可以把精读中的结论与原文并排核对，围绕固定版本的论文和代码继续讨论，再把确认过的认识存入自己的 Markdown 知识库。

![研究首页，含知识问答、最近阅读和后台任务](docs/assets/screenshots/research-home.png)

## 从导入到复用

1. **导入论文。** 从侧栏提交 arXiv 链接或公开 HTTPS PDF 直链。直链在后台下载，关闭弹窗后仍可查看进度或重试。
2. **核对原文。** 打开论文工作区，在精读中点击证据定位到 PDF 对应页。关联 GitHub 仓库后，可将固定 commit 的代码纳入讨论。
3. **保存认识。** 论文讨论保留创建时的证据快照。你可以审核 Takeaway 候选，把确认的结论写入 Markdown。
4. **整理和检索。** 在论文库按研究方向浏览，在审核收件箱处理别名、方向和版本建议。整理建议积累足够的人工审核记录后可按类别自动确认，支持暂停和撤销。按 ⌘K 或 Ctrl+K 查找论文、方向和命令，或进入知识问答检索已整理的材料。

## 界面预览

### 论文库与研究方向

论文库集中展示 Alias、原始标题、年份、研究方向和处理状态，并支持搜索、筛选、星标与按 Domain 浏览。

![ScholarLoom 论文库：论文目录、研究方向和状态筛选](docs/assets/screenshots/paper-library.png)

### Summary 与原文对照

Paper Workspace 把结构化 Summary、Evidence Anchor 和固定版本 PDF 放在同一阅读界面中，便于从技术结论直接回到原文核验。

![ScholarLoom Paper Workspace：Summary 与 PDF 原文对照阅读](docs/assets/screenshots/paper-reading.png)

### 冻结上下文与证据化讨论

每个 Conversation 冻结创建时的论文、Summary 与代码快照。回答展示经过校验的证据引用。讨论面板与精读并排显示，可以直接对照提问。

![ScholarLoom Discussion：精读与论文讨论面板](docs/assets/screenshots/paper-discussion.png)

以上截图取自运行中的 ScholarLoom 实例。

## 工作方式

```text
arXiv / public PDF / GitHub repository
                  │
                  ▼
       immutable source artifacts
                  │
                  ▼
 Summary → Discussion → confirmed Takeaway
                  │
                  ▼
     Markdown vault + rebuildable indexes
```

ScholarLoom 按职责划分本地数据：

| 位置 | 职责 |
| --- | --- |
| `vault/` | Markdown/YAML 长期知识事实源 |
| `originals/` | 不可变、按内容寻址的论文原文件与历史 Artifact |
| `state/scholarloom.sqlite3` | 任务、关系、队列与检索等运行状态 |
| `derived/`、`cache/` | 可从权威数据重建的派生产物 |

生产数据位于代码仓库之外。默认数据根是 `$HOME/ScholarLoomData`，ScholarLoom 运行时不会把真实论文、个人知识、对话或运行状态写入代码仓库。

## 快速开始

### 环境要求

- Node.js 22.x（至少 22.13）或 24.x
- Git
- 已安装并登录的 [Codex CLI](https://github.com/openai/codex)，最低版本为 0.144.6，账号需要能使用项目配置的模型（见 [Agent 配置](src/agent/agent-configuration.ts)）

PDF 图像证据渲染支持 macOS Seatbelt 和 Linux Codex native sandbox。
Linux 还需要 Bash、`ps` 和允许 Codex 创建隔离 user namespace 的系统配置；
部署时应运行应用的 capability 检查，不能通过关闭沙箱绕过失败。

### 安装与启动

```bash
git clone https://github.com/FreemanHsu/ScholarLoom.git
cd ScholarLoom
npm ci
npm run build
npm run data:init
npm run migrate
npm start
```

打开 [http://127.0.0.1:3000](http://127.0.0.1:3000)，提交 arXiv 链接或公开 HTTPS PDF 直链即可开始。

`npm run data:init` 默认创建 `$HOME/ScholarLoomData`。该命令拒绝复用已有路径；正常启动也不会静默创建、替换或回退到仓库内的数据目录。

使用其他数据根时，先显式初始化，再使用相同环境变量启动：

```bash
npm run data:init -- /path/to/new-data-root
SCHOLARLOOM_DATA_ROOT=/path/to/new-data-root npm run migrate
SCHOLARLOOM_DATA_ROOT=/path/to/new-data-root npm start
```

### 从旧版本升级

先停止服务，在原版本执行下方的备份与校验。更新代码后，在同一个数据根运行以下命令。已有数据根跳过初始化；自定义路径的用户须先设置原来的 `SCHOLARLOOM_DATA_ROOT`。

```bash
npm ci
npm run build
npm run migrate
npm run diagnostics
npm start
```

## 当前范围

Takeaway 自动提炼受质量发布开关控制。默认配置可以阅读和检索已确认的知识，自动生成新候选需要启用提炼功能。

以下内容不在当前支持范围内：登录态或付费墙论文、本地文件上传、执行论文代码、完整学术搜索引擎，以及把未经确认的模型输出直接视为长期知识。

ScholarLoom 是本地优先应用，但不是完全离线应用。论文、代码、对话和知识片段可能作为任务上下文发送给 Codex 使用的云端模型，请只导入你有权处理并允许发送的材料。

## 配置与访问

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `SCHOLARLOOM_DATA_ROOT` | `$HOME/ScholarLoomData` | 选择已初始化的数据根 |
| `SCHOLARLOOM_HOST` | `127.0.0.1` | 监听地址，仅接受 `127.0.0.1` 或 `::1` |
| `SCHOLARLOOM_PORT` | `3000` | 本地服务端口 |
| `SCHOLARLOOM_PDF_PROXY` | 未设置 | arXiv 元数据与 PDF 获取使用的无凭据 loopback HTTP CONNECT proxy |
| `SCHOLARLOOM_PDF_OPTIMIZATION` | 未设置 | 设为 `lossless-linearization` 启用可选 PDF 优化 |
| `SCHOLARLOOM_FIXTURE` | `0` | 设为 `1` 运行不访问 arXiv 或 Codex 的开发 fixture |

arXiv 元数据与 PDF 获取默认 direct-first。`SCHOLARLOOM_PDF_PROXY` 只接受无凭据的 loopback HTTP proxy；未显式设置时，应用也可以继承满足相同安全约束的 `ALL_PROXY` 或 `all_proxy`。只有可重试的连接失败会触发 proxy fallback；HTTP 错误和 TLS 证书错误不会绕过 direct response。

公开 PDF 直链在后台下载，总下载时限为 10 分钟，单文件上限为 100 MiB。提交后可以关闭弹窗，页面顶部会继续显示下载进度和处理阶段。下载失败后，可在导入弹窗查看原因并重试。

当 arXiv 元数据 API 在重试后仍出现连接失败、超时或暂时性 HTTP 错误时，应用会额外尝试一次对应的 `arxiv.org/abs/` 摘要页。备用路径使用 citation 元数据和明确的版本链接，校验论文编号、标题、作者、年份和版本；字段不完整时导入失败，不猜测版本。摘要页请求同样受超时、大小限制及现有代理安全约束保护。API 的 404、TLS 证书错误和安全校验失败不会触发该备用路径。

可选 PDF 优化需要预先安装 `qpdf`。原始文件始终保留在 `originals/`，优化失败时继续交付原文件，派生产物可以随时重建。

### Tailnet 内访问

应用只监听 loopback。需要从其他授权设备访问时，可在运行 ScholarLoom 的主机上使用 Tailscale Serve：

```bash
tailscale serve --bg http://127.0.0.1:3000
tailscale serve status
```

不要使用 Tailscale Funnel，也不要把应用绑定到 `0.0.0.0`、普通 LAN 或 Tailscale interface 地址。

### 局域网共享入口

操作员明确选择局域网共享时，可由 Nginx 等反向代理监听指定 LAN 地址，并只允许可信私有网段访问；
应用自身仍监听 loopback。代理应保留 PDF Range 请求，关闭 SSE response buffering，并将读取超时
设为大于 20 秒的心跳间隔。此入口由服务器托管，不依赖访问设备上的临时 SSH 转发。

当前是单用户共享实例，未提供每人独立的权限或数据空间。选择不设登录时，允许网段内的访问者
可以查看和操作同一知识库、讨论与任务，并共用后台 Codex 额度。只有操作员明确接受这一共享范围时
才启用该模式；Codex 凭据仍保存在专用 Linux 用户的私有目录中。
访问决策见 [ADR 0017](docs/adr/0017-explicit-lan-sharing.md)。

## 数据备份与恢复

创建快照前先停止 ScholarLoom：

```bash
npm run backup -- /path/to/new-snapshot
npm run backup:verify -- /path/to/new-snapshot
npm run restore -- /path/to/new-snapshot /path/to/new-empty-data-root
```

默认快照包含 `vault/`、`originals/`、SQLite Online Backup 和 SHA-256 manifest，不包含可重建的 `derived/`、`cache/`、`logs/` 与 `tmp/`。恢复操作永不覆盖现有数据根。

ScholarLoom 当前不负责自动调度或远端传输。请将已验证的快照交给你选择的备份系统保存。

### 修正 direct-PDF 论文的书目元数据

公开 PDF 直链没有 arXiv 那样的权威元数据，标题和作者来自 PDF 内嵌字段与首页版式推断。
早期推断可能把项目链接、目录标题或副标题当成作者。改进后的推断只影响新导入；已有论文用下面的命令
从不可变的原始 PDF 重新推断并修正：

```bash
npm run data:paper-metadata                      # 只读预览：列出会变化的标题、作者和年份
npm run data:paper-metadata -- --apply           # 停止服务后执行全部修正
npm run data:paper-metadata -- --apply <paperId> # 只修正指定论文
```

预览可以在服务运行时执行；`--apply` 需要先停止服务，否则会拒绝运行。修正通过可恢复的 `paper-metadata`
写入请求同时更新 `paper.md` 与 SQLite 中的运行副本；`paper.md` 被外部编辑过的论文会跳过并报告，
arXiv 论文不受影响。执行前请先创建并校验快照。

### 论文升版后的审核误报

旧版本在确认论文升版时，可能将研究方向字段写为 `topicId`，导致审核中心对同一个
`paper.md` 同时报告 `paper-direction-invalid` 和外部 Markdown 变化。
更新代码并重新启动后，应用会兼容读取旧字段，并核对已完成的内部写入记录、文件 hash、
旧投影 hash、Paper 身份及当前版本；完整目录校验通过后，对应误报会自动标为 `superseded`。
这一恢复过程保留 Markdown 原文和历史审核记录，无需手工采用或拒绝这两条误报。

确有外部编辑、写入未完成或 hash／版本不匹配时，记录仍留在审核中心等待处理。
恢复边界见 [ADR 0015](docs/adr/0015-arxiv-version-review-and-frozen-conversations.md)。

## 开发与验证

开发模式需要分别启动 Fastify 和 Vite：

```bash
npm run dev:server
npm run dev
```

`dev:server` 使用隔离的 fixture 数据，不访问 arXiv 或 Codex。提交变更前运行：

```bash
npm test
npm run typecheck
npm run build
git diff --check
```

浏览器回归使用 Google Chrome（Playwright 的 `chrome` channel），每次启动独立的 fixture。按顺序运行，避免占用同一端口。

```bash
npm run test:browser:pdf
npm run test:browser:shell
npm run test:browser:workspace
npm run test:browser:organization
npx playwright test --config playwright.math.config.mjs
```

调整界面时，可以让本地 Vite 通过 `SCHOLARLOOM_API_PROXY=http://<host>:<port> npm run dev` 读取另一个实例的 API。
这会对目标实例发出真实请求，只用于浏览，不要在其中执行写操作。

停止服务后，可运行诊断或按需重建派生索引。

```bash
npm run diagnostics
npm run rebuild-index
```

如果诊断报告数据目录不可写，请先停止服务，再运行 `npm run data:repair-permissions`。该命令不会删除或重写知识内容。

## 项目结构

```text
src/        TypeScript 应用、服务端和浏览器 UI
test/       Vitest 集成测试
docs/       产品、架构、数据模型、ADR 和支持性证据
templates/  Markdown 知识产物模板
skills/     应用自带、版本化的 Agent skills
```

文档入口：

- [产品需求](docs/PRD.md)
- [系统架构](docs/architecture.md)
- [数据模型](docs/data-model.md)
- [前端信息架构](docs/frontend-information-architecture.md)
- [架构决策记录](docs/adr/)
- [完整文档索引](docs/README.md)
- [领域术语](CONTEXT.md)

## 贡献与反馈

欢迎通过 [GitHub Issues](https://github.com/FreemanHsu/ScholarLoom/issues) 报告可复现的问题、提出功能建议或讨论设计。提交代码前请先阅读[开发工作流](docs/development-workflow.md)，并确保测试、类型检查和构建全部通过。

提交问题时请勿附带真实论文全文、个人 vault、对话内容、凭据或其他敏感数据。

## License

ScholarLoom 基于 [MIT License](LICENSE) 开源。
