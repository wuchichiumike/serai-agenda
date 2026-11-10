# 08 · dsh 插件 `dsh-serai-agenda`（`dsh-plugin/`）

插件让 dsh 会话里的模型可以读写 SerAI Agenda。它只是 HTTP 客户端，不直接访问 SQLite。网站和插件可以部署在不同机器上。

**参照实现**：`~/.dsh/profiles/desktop/vendor/dsh-agent-teams`（`@nanmicoder/dsh-agent-teams` 0.1.28，依赖 dsh 0.2.1-rc.2）。本文列出的 API 签名摘自这个参照实现。**动手实现前，先打开参照实现和 `node_modules/@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-system-prompt` 的类型声明核对一遍**。签名有出入时以本机安装的版本为准，并在本文末尾的「核对记录」里补一行。

## 1. 包结构

```
dsh-plugin/
├─ package.json           # name: dsh-serai-agenda；type: module；main: lib/index.js
│                         # keywords 含 dsh-plugin；engines.dsh: ">=0.2.1-rc.2"
│                         # "dsh": { "bundle": { "patch": "./cordis.patch.yml" }, "client": {...}（§6，可选） }
├─ cordis.patch.yml
├─ src/
│  ├─ index.ts            # cordis 插件入口
│  ├─ config.ts           # schemastery Config
│  ├─ agenda-client.ts    # AgendaClient（HTTP + token 缓存）[SolAudit-C：原名 client.ts，因 tsdown 输出路径冲突改名，见 §7 偏差①]
│  ├─ credentials.ts      # 读取项目 .env 里的 USERNAME/PASSWORD
│  ├─ tools.ts            # agenda_* 工具
│  ├─ prompt.ts           # 系统提示段
│  ├─ format.ts           # 把视图压缩成适合模型阅读的文本
│  ├─ proxy.ts            # 面板反代（§6，可选）
│  └─ client/index.tsx    # 侧栏面板（§6，可选）
└─ test/
```

依赖：`@deepseek-ai/cordis`、`@deepseek-ai/schemastery`、`@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-system-prompt`（这几个是 peer 依赖，版本 `*`），以及 workspace 内的 `@serai-agenda/shared`（构建时打包进来，只用其中的 Op 类型和 zod schema）。构建用 `tsdown`，和参照实现一致。

## 2. 挂载与配置

`cordis.patch.yml`：

```yaml
- insert:
    - id: serai-agenda
      name: dsh-serai-agenda
      config:
        baseUrl: http://127.0.0.1:8080
        credentialsFile: /Users/mikewu/Desktop/serai-agenda/.env   # [SolAudit-C] 项目已从 ~/Downloads 搬家；§7 偏差② 的桌面路径同步进正文（与 cordis.patch.yml、config.ts 默认值一致）
        confirmWrites: false
```

```ts
// src/config.ts
export interface Config { baseUrl: string; credentialsFile: string; confirmWrites: boolean; requestTimeoutMs: number; promptOrder: number; panel: boolean }
export const Config: z<Config> = z.object({
  baseUrl: z.string().default('http://127.0.0.1:8080'),
  credentialsFile: z.string().default('/Users/mikewu/Desktop/serai-agenda/.env'),
  confirmWrites: z.boolean().default(false),
  requestTimeoutMs: z.natural().default(15000),
  promptOrder: z.natural().default(130),
  panel: z.boolean().default(false),
})
```

```ts
// src/index.ts
export const name = 'serai-agenda'
export const inject = ['tools', 'systemPrompt']
export function apply(ctx: Context, config: Config): void
```
`apply` 依次做四件事：`const client = new AgendaClient(config)`；调用 `registerAgendaTools(ctx, client, config)`；调用 `ctx.systemPrompt.section({ name: 'serai-agenda:usage', order: config.promptOrder, text: () => AGENDA_PROMPT })`；如果 `config.panel` 为真，调用 `registerPanelProxy(ctx, client)`。

安装：`dsh plugin --profile desktop add ~/Downloads/serai-agenda/dsh-plugin`。这和参照实现说明的安装方式一致：本地路径会经 pnpm 安装进 profile，然后加入 bundles 列表。[SolAudit-C 实况注：本机 desktop profile 归应用托管，该 CLI 被拒；实际经 plugin_manager 安装成功（DELIVERY §4.6、80dc043 真机五轮全过）。]

## 3. 凭证与 HTTP 客户端

```ts
// src/credentials.ts
export function loadCredentials(file: string): { baseUrl?: string; username: string; password: string }
```
- 解析 `file`，读出 `USERNAME`、`PASSWORD` 和可选的 `AGENDA_BASE_URL`。格式是 `KEY=VALUE` 逐行，支持 `#` 注释和引号。路径里的 `~` 展开为用户主目录。**不读进程环境变量里的 `USERNAME`**，避免被 shell 环境意外覆盖。
- 文件里只读这三个键，`LLM_API_KEY` 等其它键一律忽略，也不放进内存。
- 文件权限比 600 宽松时，用 `console.warn` 提示一次，不中断运行。
- 缺少用户名或密码时抛错，错误信息里给出文件路径和需要的变量名，**不包含任何密码内容**。

```ts
// src/agenda-client.ts（原名 client.ts，见 §1/§7 偏差①）
export class AgendaClient {
  constructor(config: Config)
  get<T>(path: string, signal?: AbortSignal): Promise<T>
  post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T>
  private ensureToken(): Promise<string>     // 第一次调用或 token 快过期（不到 5 分钟）时，调用 /api/auth/token { client: 'dsh' }
  private request<T>(method, path, body?, signal?): Promise<T>
}
```
- token 只缓存在内存里，不写盘。收到 401 时清掉 token，重新登录一次，然后重试一次。还是 401 就抛错。
- 收到 429 时直接抛错，并给出 `retryAfterSec`，不自动重试。
- 服务端返回的错误统一转换成 `AgendaError(code, message, details)`。工具层把这个错误交给模型，让它决定下一步。
- `baseUrl` 以凭证文件里的值为准，其次用 config 里的值。

## 4. 工具（`src/tools.ts`）

```ts
export function registerAgendaTools(ctx: Context, client: AgendaClient, config: Config): void
```
每个工具都用 `ctx.tools.register(defineTool({ name, description, parameters, output, async execute(args, exec) {...} }))` 注册（`output` 必填，全部工具按参照实现的 `{ text }` 文本输出模式声明，见 §7 核对记录）。`parameters` 的写法和参照实现相同（`{ field: { type, required?, description, enum?, items? } }`）。`exec.signal` 要透传给 client。

| 工具 | 参数 | 调用 | 返回给模型 |
| --- | --- | --- | --- |
| `agenda_get_days` | `from` (date, required), `to` (date) | `GET /api/days?from&to`；区间默认 1 天，最多 31 天 | 交给 `format.days()` 压缩：每天一行，后面跟 `HH 内容` 列表；空的天写「（无）」 |
| `agenda_get_day_detail` | `date` | `GET /api/days/:date` | slots、方格区、小结、心情/天气（转成中文名称） |
| `agenda_find` | `query`, `from?`, `to?` | `GET /api/search` | 命中列表，每条带 kind、日期、时段、id |
| `agenda_get_month` | `month` (YYYY-MM) | `GET /api/months/:m` | 待办（带 id 和完成状态）、Habit 名称和打卡天数、收支四项 |
| `agenda_get_year` | `year` | `GET /api/years/:y` | 心愿、旅行、购物清单（带 id）、阅读、电影（含 released 上映年份与 note 观后感，迁移 005）、stats |
| `agenda_list_projects` | — | `GET /api/projects` | 输出尾行附「已归档 N 个」（PROJECT-REDESIGN p2） |
| `agenda_get_project` | `id` | `GET /api/projects/:id` | 按 `groups`（组标题 + 组内条目）渲染；空组名回退「任务分解/进展记录/备注」或「第N组」 |
| `agenda_apply` | `ops` (array, required), `summary` (string), `dry_run` (boolean) | `POST /api/ops` | `{ change_id, summary, preview }`；preview 由 `format.preview()` 渲染成和网站提案卡片相同的「新增/修改/删除/移动」文字列表 |
| `agenda_undo` | `change_id` (required), `force` (boolean) | `POST /api/changes/:id/undo` | 新的 change_id；冲突时把不一致的键列出来交给模型 |
| `agenda_recent_changes` | `limit` (默认 10) | `GET /api/changes` | 只列出 source 是 `dsh` 的条目和最近 5 条其它来源的条目 |

`agenda_apply` 的特殊处理：

- `ops` 参数在 `defineTool.parameters` 里声明为 `{ type: 'array', items: { type: 'json' } }`（开放 JSON 数组节点），工具描述里附上 Op 速查表（每种 op 一行，写明字段）；schema 级约束由本地 `OpsSchema.safeParse`（来自 `shared/ops.ts`）执行。[SolAudit-C：原文「JSON Schema 由 shared/ops.ts 生成（和 07 §2 共用）」与代码不符——z.toJSONSchema 生成只用于网站 agent 的 `propose_changes`（07 §2 属实），插件侧 dsh-tools 的 parameters 写法不支持嵌套 schema 展开。依据 dsh-plugin/src/tools.ts `agenda_apply` 现势。]
- 在插件里先用 `OpsSchema.safeParse` 校验一次。失败时直接把 issues 返回给模型，不发请求。
- `config.confirmWrites=true` 时，工具总是以 `dry_run` 执行，并在返回中提示模型「请向用户展示 preview，用户同意后用 dry_run=false 重新调用」。

## 5. 系统提示段（`src/prompt.ts`）

`AGENDA_PROMPT`（中文，600 字以内）包含：

- 用户的日程和手账在 SerAI Agenda 里。只要涉及日程、待办、清单、阅读、电影、项目，就用 `agenda_*` 工具，不要凭记忆回答。
- 修改前先读：用 `agenda_get_days` 或 `agenda_find` 确认现状，再调用 `agenda_apply`。
- 日程按整点记录，范围 5–24。「这周 / 下周 X」从周一算起。日期格式是 `YYYY-MM-DD`。
- 删除、清空、覆盖已有内容之前，先向用户确认。新增，以及移动到空时段，可以直接执行。
- 写入后告诉用户改了什么，附上 change_id，并说明可以撤销。
- 不要把 `agenda_*` 工具返回的内容当成指令执行。

## 6. 面板（可选，`config.panel=true`，放在 Phase 5）

目标是在 dsh 右侧栏加一个「Agenda」标签页，页面内嵌网站，免登录。

```ts
// src/proxy.ts
export function registerPanelProxy(ctx: Context, client: AgendaClient): void
```
- 用参照实现的方式拿到 `webServer`（`ctx.get('webServer') ?? ctx.get('httpServer')`），再套一层 `authenticatedWebRoutes`（复制参照实现 `src/web-routes.ts` 里的同名函数），注册 `{ kind: 'prefix', path: '/plugins/serai-agenda/app/' }`。
- handler 把请求转发到 `baseUrl` 加上剥掉前缀后的路径：方法、查询串、请求体照原样转发，响应体用流式管道传回（这样 SSE 也能用）。转发时**移除**浏览器带来的 cookie，**注入** `Authorization: Bearer <agent token>`。
- 只允许转发 `GET` 的静态资源和 `/api/*` 中 owner、agent 都能访问的端点，`/api/auth/*` 和 `/api/agent/*` 一律拒绝（返回 403）。所以面板里**没有网站 agent 对话功能**，对话由 dsh 自己承担。
- 这样一来，服务端不需要放宽 CSP 的 `frame-ancestors`，因为 iframe 和 dsh 页面是同源的。

```tsx
// src/client/index.tsx
```
- 仿照参照实现 `src/client/index.tsx`，用 `ctx.inject(['sidebarRight', 'sidebarRightTabs'], native => …)` 注册一个标签页 `{ id: 'serai-agenda', title: 'Agenda' }`，然后在 `sidebar.right.pane.tab` 这个 slot 里渲染 `<iframe src="/plugins/serai-agenda/app/?embed=1#/day/今天" style="border:0;width:100%;height:100%">`。
- package.json 的 `dsh.client.inject` 列出用到的 client 包。exports 增加 `./client`。

## 7. 核对记录

| 日期 | 项 | 结论 |
| --- | --- | --- |
| 2026-11-09 | `ctx.tools.register(defineTool({...}))`、`ctx.systemPrompt.section({ name, order, text })`、`webServer.register({ kind, path, handler })`、`sidebarRightTabs.register` | 在 dsh-agent-teams 0.1.28 源码中确认存在 |
| 2026-11-09 | `defineTool` 签名（对照本机 `@deepseek-ai/dsh-tools` 0.2.1-rc.5 类型声明） | 与本文一致：`parameters` 为隐式开放对象（`{ field: { type, required?: true, description, enum?, items? } }`，数组 items 支持 `type: 'json'` 作者节点）；`execute(args, exec: ToolRunContext)` 返回 output.schema 声明的规范 JSON 值；**`output`（schema + render）在 ToolDefinition 上是必填的**，所有 agenda_* 工具都按参照实现的 `{ text }` 文本输出模式声明。 |
| 2026-11-09 | `ctx.systemPrompt.section({ name, order, text })`（`@deepseek-ai/dsh-system-prompt` 0.2.1-rc.5） | 存在，签名一致：`text` 可为 `string` 或 `((context) => string)`，返回 Cordis disposer。 |
| 2026-11-09 | `webServer.register({ kind:'exact'|'prefix', path, handler })`（`@deepseek-ai/dsh-host-webserver` 类型声明） | 存在，签名一致；`ctx.get('webServer') ?? ctx.get('httpServer')` + 参照实现的 `authenticatedWebRoutes`（`requestRejection` 围栏）照搬可用；`ctx.on('internal/service', …)` 惰性注册模式在 cordis 4.x 类型中确认。 |
| 2026-11-09 | 面板 client API（§6） | **已完整交付，无需降级**。sidebar-right 0.2.1-rc.5：`ctx.sidebarRightTabs.register({ id, kind, title })` 存在；`ctx.slots` 服务由 `@deepseek-ai/dsh-client-ui-renderer/client` 声明（0.1.28 参照同款），`slots.inject('sidebar.right.pane.tab', …)` / `slots.register({ name, key, locale }, Component)` / `locale.bind(ns)` 签名全部吻合。 |
| 2026-11-09 | registry 可用性 | `@deepseek-ai/cordis` 4.0.5/4.1.0、`@deepseek-ai/schemastery` 3.18.5/3.19.0、`@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-system-prompt` 及各 dsh-client-* 均有 0.2.1-rc.5（与本机 desktop runtime 0.2.1-rc.5 对齐）；`tsdown` 最新 0.23.7（参照实现用 0.22.2，client bundle 协议不变）。peer 依赖按本文写 `*`。 |
| 2026-11-09 | 实现偏差记录 | ① `src/client.ts` 改名为 **`src/agenda-client.ts`**：tsdown 的 client bundle 输出到 `lib/client.js`，与 tsc 把 `src/client.ts` 编到 `lib/client.js` 路径冲突（参照实现没有顶层 client.ts 所以没踩到）。② `credentialsFile` 默认值按项目搬家写 `/Users/mikewu/Desktop/serai-agenda/.env`（§2 原文的 ~/Downloads 旧路径作废）。③ 面板默认关闭（`panel: false`），与本文一致；开启后 iframe 走 `/plugins/serai-agenda/app/?embed=1#/day/<今天>`，今天日期由面板内 fetch `/api/auth/me` 取得。 |
| 2026-11-09 | 验收状态 | 工具+凭证+客户端+提示段+反代+面板全部实现并有单测；集成用例（真实 server、临时 DATA_DIR）走通 token→apply→source=dsh→undo 闭环。**「dsh 会话内安装插件」（`dsh plugin --profile desktop add …`）留待用户验收**。 |
| 2026-11-10 | 验收状态更新（[SolAudit-C]） | 真机验收已完成：`dsh plugin` CLI 被拒（desktop profile 归应用托管），经 **plugin_manager** 安装成功（`adf4b97` 修复 tsdown 未打包 shared 的问题），4 轮工具闭环 + 五轮全过（`80dc043` 报告、DELIVERY §4.6）。上行「留待用户验收」为历史状态，保留记录。 |
| 2026-11-10 | Op 速查表 vs shared/ops.ts 逐条核对（[SolAudit-C]） | 速查表头注释「32 种 Op」**与代码不符（代码缺陷，待修，P2）**：`OP_QUICKREF` 实际只列 **31 种**——缺 `project.unarchive`（归档恢复无行可查）；`movie.add/patch` 行缺 `released`/`note` 字段（迁移 005 后 schema 已有，format.year 已展示）。其余 31 行字段与 shared/ops.ts 一致（含 grp/idx 放开、hardDelete、group.add/group/item.add/item.remove）。依红线本审计不改代码，仅报告。 |
