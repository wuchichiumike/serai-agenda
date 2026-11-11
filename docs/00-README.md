# SerAI Agenda · 技术规格（v1）

这是 SerAI Agenda 的技术规格，写给负责实现的编程 agent 看。内容细到函数级。实现时请按 `10-phases-and-tests.md` 分阶段做，每个阶段写完后跑一遍该阶段的验收清单，全部通过再进入下一阶段。

前端视觉和交互**以 `prototype/` 为准**（`index.html` / `styles.css` / `app.js`）。prototype 已经由用户确认。移植时不要改布局、配色和文案，除非本规格明确要求改。

## 文档索引

| 文件 | 内容 |
| --- | --- |
| `00-README.md` | 本文：产品范围、锁定决策、术语、待用户确认项 |
| `01-architecture.md` | 架构图、进程、仓库布局、配置项、安全模型 |
| `02-data-model.md` | SQLite DDL、字段约束、不变量 |
| `03-ops.md` | 写操作（Op）协议、变更日志、撤销、并发 |
| `04-http-api.md` | 全部 HTTP 端点、鉴权、错误格式、SSE |
| `05-server-modules.md` | 服务端逐模块、逐函数说明 |
| `06-web-frontend.md` | 前端模块拆分、prototype 移植映射 |
| `07-agent.md` | 网站内置 agent：LLM、工具、提案流程、规则后备 |
| `08-dsh-plugin.md` | dsh 插件：工具、凭证、内嵌面板 |
| `09-deploy-ops.md` | launchd、Cloudflare Tunnel、Tailscale、备份、诊断 |
| `10-phases-and-tests.md` | 分阶段任务、验收清单、测试计划 |

## 产品范围

SerAI Agenda 是一个单用户的电子手账和日程网站，版式来自纸本计划本（`~/Downloads/计划笔记模板-照片转录.md`）。

1. **网站**：跑在这台 Mac 上。默认经 Cloudflare Tunnel 发布到 `https://agenda.serainetwork.com`，同时可以经 Tailscale 访问（`https://caelum.taila9ec07.ts.net`），给没有域名的部署者用。
2. **登录**：只有一个账号，用户名和密码就是项目根目录 `.env` 里的 `USERNAME` / `PASSWORD`（已由用户填好）。没有注册、找回密码和多用户功能。
3. **AI 写入**：AI 读取同一个 `.env` 里的 `USERNAME` / `PASSWORD`，调用 `/api/auth/token` 换取 Bearer token，再调用写入 API。
4. **网站内置 agent**：右侧对话面板。用自然语言修改日程，先生成「变更提案」，用户确认后才写入，写入后可以撤销。
5. **dsh 插件**：`dsh-serai-agenda`，给 dsh 会话提供 `agenda_*` 工具。还有一个可选的 dsh 侧栏面板，用来内嵌网站。

不在 v1 范围内：注册、多用户、提醒和推送、日历订阅（ICS）、移动端原生 App、端到端加密、离线编辑。

## 锁定决策

除非用户重新确认，实现时不得偏离下表。

| # | 决策 | 理由 |
| --- | --- | --- |
| D1 | 后端用 **Node 25 + TypeScript + Fastify 5**，monorepo 用 pnpm workspace | 本机已有 node v25.8.1 和 pnpm；dsh 插件生态也是 TS |
| D2 | 存储用 **SQLite 单文件**，通过 Node 内置的 `node:sqlite`（`DatabaseSync`）访问，开启 WAL | 单用户、单机，零运维；不需要编译原生模块；已验证本机 SQLite 是 3.54.1 |
| D3 | 数据库放在 `~/Library/Application Support/SerAI Agenda/agenda.db`，不放进仓库，也不放 Downloads | 避免被 iCloud 或 Downloads 清理误伤；和代码分离 |
| D4 | 结构化表 + 统一写入协议 `Op`。**业务数据**的所有写入（网页编辑、网站 agent、dsh 插件）都走 `applyOps()`。[SolAudit-C 2026-11-10：16a2d32 起 `agent_persona`（agent 名字/偏好备忘）由 `setPersona` 直接写库，属 agent 自身设置而非业务数据，不在 Op 协议与撤销快照范围内——边界按代码现势补记] | 只有一条写入路径，校验、日志、撤销和推送只需实现一次 |
| D5 | 每次写入记一条 **change**，保存受影响行的「写前快照」。撤销就是把快照还原回去 | 比给每种 Op 手写逆操作简单可靠；所有来源都能撤销 |
| D4b | **月计划物化例外（[MonthUx-fixR3] / R7，captain 批准边界；[MonthUx-fixR12] 措辞修正）**：两条种入路径审计语义不同——①`GET /api/months/:m` 读取时物化（未标记月同事务直写：补 3 条空 TO DO 真实行、无习惯卡时补 1 张 idx0 默认卡、写 `seeded_months` 标记）与版本迁移（009/011/012）：**零 changes、零 SSE、不进用户撤销历史**；②`month.patch` 首次新建月份行时的同事务种入（[MonthUx-fixR11] 先查 `seeded_months`，已标记月零种子）：走 applyOps 正常路径，**种子键经 mergeExtra 进该 change 的写前快照，可随 month.patch 一起撤销、正常审计与 SSE**。两条路径都只创建缺失的空种子与标记，不覆盖任何既有值；标记独立于 months 业务行，撤销 month.patch 删 months 行不回收标记。此后该月的一切业务写仍严格走 applyOps / change / SSE | 纸本月计划每页天然有 3 个 TO DO 空行与习惯栏，虚行改实条后需服务端补齐；GET 路径的种子是幂等的结构初始化（等同建表/迁移），非用户编辑，记 change 会污染审计与撤销栈；month.patch 本身是用户编辑，其附随种子并入同一 change 快照保证撤销后状态自洽 |
| D6 | 服务**只监听 `127.0.0.1:8080`**。公网经 cloudflared，tailnet 经 `tailscale serve`。两条入口都反代到同一个端口 | 端口不对外暴露；8080 已在现有 tunnel 的 ingress 里配好 |
| D7 | **一个账号，两种会话**：人用浏览器 cookie 会话，AI 用 Bearer token（带 `client` 标签，如 `dsh`）。changes 按会话的 source 区分来源。可选的独立 agent 账号（`AGENT_USERNAME` / `AGENT_PASSWORD`）保留为扩展，默认不配 | 用户已决定 AI 和人共用 `.env` 里的同一组凭据；审计靠 source 区分 |
| D8 | 凭据唯一来源是**项目根目录 `.env`**（权限 600，已被 gitignore），里面是明文 `USERNAME` / `PASSWORD`。服务端启动时读取明文，用 scrypt 哈希后存入 `users` 表；内存和日志里都不保留明文。之后的登录校验只比对哈希 | 用户选择明文 env，方便 AI 直接读取；数据库被拷走也不会泄露密码 |
| D9 | 网站内置 agent 对**业务数据**只能提案，写入需要用户点「应用」。[SolAudit-C 2026-11-10：`update_persona`（名字/偏好备忘）直接生效不走提案，为经代码注释声明、现势已上线的例外；见 07 §2] | 和 prototype 一致 |
| D10 | dsh 插件**直接写入**（对话本身就是确认），返回 `changeId`，可以在网站「最近修改」里或用 `agenda_undo` 撤销 | dsh 是通用 agent 环境，再加一层提案确认会打断对话 |
| D11 | 前端用 **Vite + 原生 TypeScript**，不引入 UI 框架。把 prototype 的 `views.*` 模板函数原样迁过来 | prototype 已定稿，原生实现移植成本最低 |
| D12 | 前端用 hash 路由（`#/day/2026-11-09`），所有资源和 API 用相对路径 | 同一份构建可以挂在根路径，也可以挂在 dsh 的代理子路径下 |
| D13 | 时间粒度是 **整点槽位 5–24**（每天 20 格），和纸本模板一致 | v1 不做分钟级日程 |
| D14 | 周起始日：UI 一律从**周日**开始；自然语言解析「这周 / 下周 X」时按中文习惯**从周一**算 | 用户已确认；避免「这周日」被理解成已过去的那天 |
| D15 | This Year 的三个计数**只读**，由服务端从清单实时统计 | 用户要求 |
| D16 | 时区由 env `TZ_NAME` 指定，默认 `Asia/Shanghai`。所有日期都存成本地日期字符串 `YYYY-MM-DD` | 手账按「本地日」组织，不需要 UTC 换算 |

## 术语

| 术语 | 含义 |
| --- | --- |
| 槽位 slot | 某天某个整点的一格文字，主键是 `(date, hour)`，hour 取 5..24 |
| Op | 一个原子写操作，结构见 `03-ops.md` |
| change | 一次 `applyOps()` 调用产生的一条变更记录，可以包含多个 Op，作为整体撤销 |
| 提案 proposal | 网站 agent 生成、还没应用的一组 Op |
| scope | 数据范围标识，用于缓存失效和 SSE 推送：`day:2026-11-09`、`month:2026-11`、`year:2026`、`project:<id>`、`projects` |
| source | 写入来源：`web`（网页手动编辑）、`web-agent`（网站 agent 提案被应用）、`dsh`（dsh 插件）、`api`（其它 token 客户端）、`undo` |

## 待用户确认的问题

下面每一项都给了默认做法。用户没回复时，按默认做法实现。

1. ~~AI 用独立账号还是 owner 账号？~~ **已确认**：共用 `.env` 里的 `USERNAME` / `PASSWORD`（D7）。
2. ~~网站内置 agent 用哪个 LLM？~~ **已确认**：Tencent Cloud 的 `deepseek/deepseek-flash`（DeepSeek-V4.1-Flash-1017），`LLM_BASE_URL=https://tokenhub-intl.tencentcloudmaas.com/plan/v3`，配置来自 dsh profile `desktop` 的 `tencent` provider。这个接口不支持 `developer` 角色，系统提示必须用 `system` 角色。`LLM_API_KEY` 由用户填入 `.env`。
3. ~~dsh 写入前要不要加提案确认？~~ **已按默认验收**：不加，直接写入（D10）。插件 config 里留了 `confirmWrites` 开关（默认 false）。真机五轮全过（`80dc043`、DELIVERY §4.6），dsh 直写路径经用户验收成立。[SolAudit-C 2026-11-10 更新状态]
4. ~~owner 用户名和密码~~ **已提供**，在 `.env` 里。实现时不得打印、记录或回显这两个值。

## 交付后状态注记（[SolAudit-C] 2026-11-10，HEAD 054486d）

- 上节 4 项确认问题全部落定（1/2/4 已确认，3 已按默认验收）。
- 「重复日计划」功能已取消，未进主项目（在测试工程试验后由用户决定取消）。
- 沙箱（design-lab）功能**未整体合并**：主项目仅外科式移植「外观主题」机制（4896b31 霜蓝瓷/夜墨双主题 + 054486d 状态栏修复），夜班功能与全部动效明确排除在外。
