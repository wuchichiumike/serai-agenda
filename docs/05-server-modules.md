# 05 · 服务端模块（`server/src`）

依赖：`fastify@5`、`@fastify/static`、`@fastify/cookie`、`zod@4`、`pino`（Fastify 内置）。数据库用内置的 `node:sqlite`，不再引入别的 ORM 或驱动。测试用 `vitest`。

```
server/src/
├─ main.ts
├─ ctx.ts
├─ config.ts  <!-- [SolAudit-A 2026-11-10] -->（树为 054486d 实况：补 ctx.ts 与下方 labels/persona/doctor）
├─ errors.ts
├─ db/{open.ts, migrate.ts, tx.ts}
├─ auth/{password.ts, users.ts, sessions.ts, ratelimit.ts}
├─ http/{app.ts, guards.ts, client-ip.ts, security-headers.ts, sse.ts}
├─ routes/{auth.ts, read.ts, ops.ts, changes.ts, agent.ts, events.ts, export.ts, static.ts}
├─ domain/{rows.ts, apply.ts, ops/{index,types,common,day,month,year,project}.ts, position.ts, labels.ts, summarize.ts, preview.ts, undo.ts, coalesce.ts}
├─ query/{day.ts, month.ts, year.ts, project.ts, calendar.ts, search.ts, stats.ts}
├─ agent/{llm.ts, tools.ts, prompt.ts, runner.ts, proposals.ts, rules.ts, persona.ts}   # persona.ts：16a2d32 新增（[SolAudit-C]）
├─ events/bus.ts
├─ maintenance/{backup.ts, purge.ts, scheduler.ts, doctor.ts}  <!-- [SolAudit-A 2026-11-10] -->
└─ cli.ts
```

通用约定：

- DB 函数的第一个参数是 `db: DatabaseSync`（domain 入口如 applyOps/undoChange/previewOps 是 `ctx: AppCtx`，内部取 ctx.db），不使用全局单例。这样测试时可以注入内存库。  <!-- [SolAudit-A 2026-11-10] -->
- 时间统一由 `clock.now(): number` 提供，测试可以注入假时钟。`AppCtx = { db, config, clock, bus, log }`。
- 业务错误一律抛 `AppError(code, message, details?)`（`errors.ts`），由 Fastify 的 `setErrorHandler` 统一转换成 04 §1 的格式。

## main.ts

```ts
async function main(): Promise<void>
```
1. `const config = loadConfig(process.env)`；校验失败就打印缺失的变量名，然后 `process.exit(1)`。
2. `mkdirSync(config.dataDir, { recursive: true, mode: 0o700 })`。
3. `const db = openDb(join(config.dataDir, 'agenda.db'))`；`runMigrations(db, migrationsDir)`。迁移之前，如果库文件已存在并且有待执行的迁移，先调用 `backupNow(db, config.dataDir, 'pre-migrate')`。  <!-- [SolAudit-A 2026-11-10] -->
4. `await syncUsersFromConfig(db, config, clock)`；完成后执行 `config.owner.password = ''`，agent 存在时同样 `config.agent.password = ''`，清空 config 里的明文（process.env 不清）。  <!-- [SolAudit-A 2026-11-10] --> 依据：main.ts:69-70
5. `const app = await buildApp(ctx)`；`await app.listen({ host: config.host, port: config.port })`。
6. `startScheduler(ctx)`。
7. 收到 SIGTERM 或 SIGINT 时：先停 scheduler，再 `app.close()`；close 完成（成功或失败）后 `db.close()`，然后 `exit(0)`；重复信号不重复执行。  <!-- [SolAudit-A 2026-11-10] --> 依据：main.ts shutdown()

## config.ts

```ts
export interface Config { host; port; dataDir; tzName; accessMode: 'cloudflare'|'tailscale'|'both';
  publicOrigins: URL[]; owner: { username; password }; agent: { username; password } | null;
  sessionTtlMs; tokenTtlMs; cookieSecure: boolean; llm: { baseUrl; apiKey; model; timeoutMs } | null;
  backupKeepDays; logLevel; version }
export function loadConfig(env: NodeJS.ProcessEnv): Config
export function allowedHosts(c: Config): Set<string>      // publicOrigins 的 host（含非默认端口），加上 127.0.0.1:port、localhost:port、[::1]:port、无端口的 127.0.0.1 与 localhost  <!-- [SolAudit-A 2026-11-10] -->
export function allowedOrigins(c: Config): Set<string>    // publicOrigins 的 origin，加上 http://127.0.0.1:port、http://localhost:port
```
- 用 zod 解析 env。`DATA_DIR` 里的 `~` 展开成 `os.homedir()`。
- `HOST` 不是 loopback 并且 `ALLOW_PUBLIC_BIND!=='1'` 时抛错。
- `USERNAME`、`PASSWORD` 必填。`USERNAME` 先 trim 再转小写，必须匹配 `^[a-z0-9._-]{2,32}$`。`PASSWORD` 长度不少于 8。不满足时抛错，**错误信息里只写变量名，不写值**。
- `AGENT_USERNAME` 和 `AGENT_PASSWORD` 要么都填，要么都不填，并且 `AGENT_USERNAME` 不能和 `USERNAME` 相同。
- 注意：macOS shell 默认没有 `USERNAME` 变量，但 `USER` 是有的。`loadConfig` 只读 `USERNAME`，不要回退到 `USER`。
- `llm` 只在三个 LLM 变量都非空时才设置。
- `version` 读取 `server/package.json` 的 version。

## errors.ts

```ts
export type ErrorCode = 'ValidationError'|'Unauthorized'|'Forbidden'|'NotFound'|'Conflict'|'UndoConflict'
  |'ProposalStale'|'TooManyAttempts'|'MisdirectedRequest'|'LlmUnavailable'|'Internal'
export class AppError extends Error { constructor(code: ErrorCode, message: string, details?: unknown) }
export const httpStatus: Record<ErrorCode, number>
export function toErrorBody(e: unknown): { status: number; body: { error: {...} } }
```
- 遇到 `ZodError` 时转换成 `ValidationError`，`details.issues` 只保留 path、message、code。
- 其它未知错误一律返回 `Internal`，详细信息记到日志（级别 error），不放进响应。

## db/open.ts · migrate.ts · tx.ts

```ts
export function openDb(file: string): DatabaseSync
```
执行 `PRAGMA journal_mode=WAL; synchronous=NORMAL; foreign_keys=ON; busy_timeout=5000;`，然后对 db 文件 `chmod 600`。

```ts
export function runMigrations(db: DatabaseSync, dir: string): { from: number; to: number }
```
读取 `meta.schema_version`。meta 表不存在时视为 0。按文件名序号依次执行版本号更大的 `.sql` 文件，每个文件包在一个事务里，执行完更新版本号。

```ts
export function tx<T>(db: DatabaseSync, fn: () => T, mode: 'IMMEDIATE'|'DEFERRED' = 'IMMEDIATE'): T
export function readOnlySimulation<T>(db: DatabaseSync, fn: () => T): T   // BEGIN; fn(); ROLLBACK
```
`tx` 不支持嵌套。如果检测到 `db.isTransaction` 为真，直接执行 `fn`。

## auth/password.ts

```ts
export function hashPassword(plain: string): Promise<string>          // 格式见 01 §5
export function verifyPassword(plain: string, stored: string): Promise<boolean>
```
- 底层用 `crypto.scrypt`（异步版本），参数 `{ N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }`。
- 当 `verifyPassword` 的 stored 无效或用户不存在时，**仍然对一个固定的假哈希做一次完整计算**，保证所有失败路径耗时一致。

## auth/users.ts

```ts
export async function syncUsersFromConfig(db, config, clock): Promise<void>
export function findUserByUsername(db, username: string): UserRow | null
```
- 以 `.env` 为准。owner 行不存在：`hashPassword(PASSWORD)` 后插入。行已存在：先用 `verifyPassword(PASSWORD, row.pw_hash)` 判断密码有没有变，**不要每次启动都重新哈希**（盐每次不同，重新哈希会让 hash 一直变化）。密码变了或 username 变了，就更新这一行，并**删除这个用户的所有 sessions**（改密码会让已登录的设备全部下线）。
- agent 账号同理。`config.agent` 为空时，如果库里有 agent 行，就把它设为 `disabled=1`，并删除它的 sessions。
- 「同一角色」的判断依据是 role 加上「库里唯一的那一行」，所以改用户名不会导致重复插入。

## auth/sessions.ts

```ts
export function createSession(db, clock, input: { userId; kind: 'cookie'|'bearer'; ttlMs; client?; ip?; userAgent? }): { token: string; session: SessionRow }
export function resolveSession(db, clock, token: string, kind: 'cookie'|'bearer'): { session; user } | null
export function touchSession(db, clock, sessionId: string, ttlMs: number): void   // 只用于 cookie 会话，滑动续期
export function deleteSession(db, sessionId: string): void
export function listSessions(db, clock): SessionBrief[]
export function purgeExpiredSessions(db, clock): number
```
- token 的格式：cookie 会话是 `base64url(randomBytes(32))`，bearer 是 `'sat_' + base64url(randomBytes(32))`。数据库存 `sha256(token)` 的十六进制。
- `resolveSession` 在会话过期或用户被禁用时返回 null。
- 为减少写库，`touchSession` 只在 `last_seen` 距今超过 5 分钟时才更新。

## auth/ratelimit.ts

```ts
export function checkLoginAllowed(db, clock, username: string, ip: string): { ok: true } | { ok: false; retryAfterSec: number }
export function recordLoginFailure(db, clock, username: string, ip: string): void
export function clearLoginFailures(db, username: string, ip: string): void
```
- 阈值见 01 §5。`retryAfterSec` 的计算方式：从触发锁定的那次失败开始算 15 分钟，减去已经过去的时间。
- 每次检查前顺手删掉 24 小时前的失败记录。
- 用户名统一转成小写再比较。用户名不存在时也记失败，不区分「用户不存在」和「密码错」。

## http/app.ts

```ts
export async function buildApp(ctx: AppCtx): Promise<FastifyInstance>
```
- `Fastify({ logger: { level, redact: ['req.headers.authorization','req.headers.cookie','res.headers["set-cookie"]'] }, trustProxy: false, bodyLimit: 1_000_000 })`。
- 注册顺序：`@fastify/cookie`，然后挂 hook `onRequest: hostGuard`，再挂 `onSend: securityHeaders`，最后依次注册 routes/*（`static` 放最后）。
- `setErrorHandler((e, req, reply) => { const {status, body} = toErrorBody(e); reply.code(status).send(body) })`。
- `decorateRequest('auth', null)`。

## http/guards.ts

```ts
export function hostGuard(ctx): onRequestHook          // Host 不在 allowedHosts → 421 MisdirectedRequest
export function requireAuth(ctx, opts?: { roles?: Role[] }): preHandlerHook
export function checkCsrf(ctx, req): void              // 不通过时抛 Forbidden
```
- `requireAuth` 的流程见 04 §2。cookie 会话通过后调用 `touchSession`，并且每次都重新 Set-Cookie（刷新 Max-Age）。
- `checkCsrf`：只对 `req.method` 不是 GET/HEAD/OPTIONS、并且鉴权方式是 cookie 的请求生效。要求 `Origin` ∈ allowedOrigins，并且请求头 `x-agenda-csrf === '1'`。
- `/api/auth/login` 不经过 `requireAuth`，但单独调用 Origin 校验：Origin 存在时必须在允许列表中。

## http/client-ip.ts

```ts
export function clientIp(req: FastifyRequest): string
```
socket 地址是 `127.0.0.1` 或 `::1` 时，依次取 `cf-connecting-ip`、`x-forwarded-for` 的第一段；否则直接用 socket 地址。返回前做基本的格式校验，不合法时退回 socket 地址。

## http/security-headers.ts

```ts
export function securityHeaders(ctx): onSendHook
```
设置 01 §5 列出的响应头。`/api/*` 额外加 `Cache-Control: no-store`。Host 是公网域名时加 HSTS。

## http/sse.ts

```ts
export function openSse(reply: FastifyReply): SseStream
interface SseStream { send(event: string, data: unknown): void; comment(text: string): void; close(): void; onClose(fn): void }
```
- 响应头：`Content-Type: text/event-stream`、`Cache-Control: no-cache, no-transform`、`X-Accel-Buffering: no`，然后调用 `reply.hijack()` 直接写 `reply.raw`。
- 每 25 秒发一次 `comment('ping')`。响应流关闭（`reply.raw.on('close')`）时清理定时器并执行断连回调——断连检测必须挂响应流：Node ≥16 的 IncomingMessage 在请求体读完就发 close，挂 req.raw 会把长回合（LLM）提前杀死（修复记录 DELIVERY §5 / ae0ab7e）。  <!-- [SolAudit-A 2026-11-10] -->
- 注意：Cloudflare 会缓冲没有流量的连接，所以保活必须保留。

## routes/*.ts

每个文件导出一个 `registerXxxRoutes(app, ctx)`（registerAuthRoutes / registerReadRoutes / registerOpsRoutes / registerChangesRoutes / registerAgentRoutes / registerEventsRoutes / registerExportRoutes / registerStaticRoutes）。路由只负责解析参数  <!-- [SolAudit-A 2026-11-10] -->、调用 domain 或 query 函数、序列化结果，**不写业务逻辑**。

| 文件 | 处理函数 → 调用 |
| --- | --- |
| `auth.ts` | `postLogin` → checkLoginAllowed / findUserByUsername / verifyPassword / createSession(cookie)；`postToken` → 同上，createSession(bearer)；`postLogout`；`getMe`；`getSessions`；`deleteSessionById`；`getHealth` |
| `read.ts` | `getDay` → query.day.getDayView；`getDays` → getDayBriefs；`getMonth` → getMonthView；`getYear` → getYearView；`getProjects`；`getProject`；`getCalendarMarks`；`getSearch` |
| `ops.ts` | `postOps` → 根据 `req.auth` 算出 source；`dryRun` 时调用 `previewOps`，否则调用 `applyOps` |
| `changes.ts` | `getChanges` → listChanges；`getChange`；`postUndo` → undoChange |
| `agent.ts` | `getStatus`（响应含 persona `name`，16a2d32）；`getConversations`（排除归档，d213d94）；`postConversation`；`getConversation`（带 `archived`）；`postArchive`（幂等 204，迁移 004）；`postMessage` → openSse + runner.runTurn；`postApply` → proposals.applyProposal；`postDiscard` [SolAudit-C] |
| `events.ts` | `getEvents` → openSse + bus.subscribe |
| `export.ts` | `getExport` → exportAll(db, ctx.clock.now())  <!-- [SolAudit-A 2026-11-10] --> |
| `static.ts` | `@fastify/static`，root 为 `web/dist`，按 04 §4 设置缓存头 |

登录处理（`postLogin` 和 `postToken` 共用 `authenticate()`）：

```ts
async function authenticate(ctx, req, body: { username; password }): Promise<UserRow>
  ip = clientIp(req); u = body.username.trim().toLowerCase()
  gate = checkLoginAllowed(...) ; if (!gate.ok) throw AppError('TooManyAttempts', '尝试次数过多', { retryAfterSec })
  user = findUserByUsername(db, u)
  ok = await verifyPassword(body.password, user?.pw_hash ?? DUMMY_HASH) && user && !user.disabled
  if (!ok) { recordLoginFailure(...); throw AppError('Unauthorized', '用户名或密码错误') }
  clearLoginFailures(...); return user
```

## domain/rows.ts

用一张表元数据驱动快照和还原：

```ts
const TABLES = {
  days:          { pk: ['date'], cols: [...] },
  slots:         { pk: ['date','hour'], cols: [...] },
  months:        { pk: ['month'] }, todos: { pk: ['id'] }, habits: { pk: ['month','idx'] },
  years:         { pk: ['year'] }, list_items: { pk: ['id'] }, readings: { pk: ['id'] }, movies: { pk: ['id'] },
  projects:      { pk: ['id'] }, project_items: { pk: ['project_id','grp','idx'] },
} as const
export function keyOf(table, pkValues: unknown[]): EntityKey
export function parseKey(key: EntityKey): { table; pk: unknown[] }     // 数字列转回 number
export function readRow(db, key): Row | null
export function restoreRow(db, key, row: Row | null, now: number): void  // null → DELETE；否则 INSERT OR REPLACE 全列
export function fingerprint(row: Row | null): string                   // 02 §5
export function scopesOfKey(key: EntityKey, row: Row | null = null): string[]   // 03 §3；todos/list_items/readings/movies 从行数据推月份/年份  <!-- [SolAudit-A 2026-11-10] -->
```
- SQL 语句按表缓存成 prepared statement。列名只来自上面的常量表，不拼接任何外部输入。
- 对 `projects` 行做 `restoreRow` 时，如果目标 `deleted_at` 为 null 但当前不为 null，就把它清空（这就是「撤销删除」）。

## domain/apply.ts

```ts
export function applyOps(ctx: AppCtx, ops: unknown, meta: ApplyMeta): ApplyResult
export function previewOps(ctx: AppCtx, ops: unknown): OpPreview[]   // 实现位于 domain/preview.ts  <!-- [SolAudit-A 2026-11-10] -->
type ApplyMeta = { userId; sessionId?; source: Source; summary?; proposalId?; coalesceKey? }
type ApplyResult = { changeId: string | null; noop: boolean; scopes: string[]; summary: string; created: Record<string,string>; preview: OpPreview[] }
```
流程见 03 §3。每种 Op 的实现放在 `domain/ops/<group>.ts`，统一通过注册表分派：

```ts
interface OpHandler<T extends Op> {
  touches(op: T, db): EntityKey[]
  apply(op: T, db, now: number, created: Record<string,string>): void
  preview(op: T, db): OpPreview      // 在 apply 之前调用，读的是旧值
}
export const handlers: { [K in Op['op']]: OpHandler<Extract<Op, { op: K }>> }
```
文件拆分：`ops/day.ts`（slot.*、day.patch）、`ops/month.ts`（month/todo/habit）、`ops/year.ts`（year/list/reading/movie）、`ops/project.ts`。

`applyOps` 里 preview 的顺序：先对每个 Op 依次执行「preview → apply」，再进行下一个 Op。这样后一个 Op 的 preview 能看到前一个 Op 写入后的状态。

## domain/position.ts · labels.ts · summarize.ts · preview.ts · coalesce.ts · undo.ts  <!-- [SolAudit-A 2026-11-10] -->（formatDateLabel/hourLabel/monthLabel 在 labels.ts）

```ts
export function positionAfter(db, table: 'todos'|'list_items'|'readings'|'movies'|'projects', scope: Record<string, unknown>, after?: string | null): { position: number; renumbered: EntityKey[]; renumberedBefore: Record<EntityKey, Row | null> }   // renumberedBefore = 重排行写前快照（D1 同族扩展）  <!-- [SolAudit-A 2026-11-10] -->
export function summarize(ops: Op[], previews: OpPreview[]): string        // 03 §6
export function formatDateLabel(date: string, today: string): string       // '11/10 周二（明天）'，和 prototype 的 fmtDate 一致
export function findCoalesceTarget(db, clock, meta: ApplyMeta, ops: Op[]): ChangeRow | null   // 03 §4；服务端从 ops 与目标 change 双向推导 fieldKey 并校验等于 coalesceKey  <!-- [SolAudit-A 2026-11-10] -->
export function undoChange(ctx, changeId: string, meta: { userId; role; sessionId?; force?: boolean }):  <!-- [SolAudit-A 2026-11-10] --> { changeId: string; scopes: string[] }  // 03 §8
export function listChanges(db, clock, opts: { limit; before? }): ChangeBrief[]  <!-- [SolAudit-A 2026-11-10] -->
```
- `undoable` 的判定条件：`undone_by` 为空、`before` 不是 `'{}'`，并且 `at` 距今不超过 30 天。undo 产生的 change 同样适用这条规则，所以撤销本身也可以再撤销。
- 撤销记录的 `before` 快照只保留 30 天，到期后由 purge 任务把 `before` 置为 `'{}'`，同时 undoable 变成 false。

## query/*.ts

所有函数都是纯读取，返回 `shared/src/views.ts` 中定义的类型。不存在的行用默认值补齐（02 §3 第 2 条）。

```ts
// day.ts
export function getDayView(db, date: string): DayView
export function getDayBriefs(db, from: string, to: string): DayBrief[]         // 区间内每天都返回一项，没有数据的天也返回
// month.ts
export function getMonthView(db, month: string): MonthView
export function monthGridRange(month: string): { from: string; to: string }    // 42 格、周日起始，用 shared/dates.ts
// year.ts
export function getYearView(db, year: number): YearView
// stats.ts
export function yearStats(db, year: number): { books: number; movies: number; cities: number; cityList: string[]; wishDone: number; wishFilled: number }
// project.ts
export function listProjects(db): ProjectBrief[]
export function getProject(db, id: string): Project                            // 不存在或已删除 → NotFound
// calendar.ts
export function getCalendarMarks(db, from: string, to: string): string[]       // 一条 UNION 查询：slots 的 date ∪ days 中 grid/summary 非空的 date
// search.ts
export function search(db, q: string, opts: { from?; to?; limit }): SearchHit[]
```

`search` 的实现：
1. `q` 先 trim。长度为 0 时返回空数组；最长 100 字。
2. 用 `LIKE '%' || ? || '%' ESCAPE '\'` 查询 slots.text、todos.text、list_items.text/city、projects.title、readings.title、movies.title。转义 `%`、`_`、`\`。
3. 如果没有命中，并且 `q` 不少于 2 个字，退一步做「最长公共子串 ≥ 2」的模糊匹配，扫描范围是 slots 在 `[today-30, today+60]` 区间内的行（和 prototype 的 `similarity()` 一致，逻辑放在 `shared/rule-agent/similarity.ts`，两边共用）。
4. 得分：完全相等 3，包含 2，模糊匹配取公共子串长度除以 q 的长度。按得分降序、日期距今升序排序。

## events/bus.ts

```ts
export class EventBus {
  publish(e: { type: 'change'; changeId: string; scopes: string[]; source: Source; originSession?: string }): void
  subscribe(fn: (e) => void): () => void
}
```
进程内用 `EventEmitter` 实现，`setMaxListeners(100)`。`routes/events.ts` 为每个 SSE 连接订阅一次，断开时取消订阅。

## maintenance/*.ts

```ts
export function backupNow(db, dataDir: string, tag: 'daily'|'pre-migrate'|'manual', now: number = Date.now()): string   // 返回备份文件路径  <!-- [SolAudit-A 2026-11-10] -->
export function pruneBackups(dataDir: string, keepDays: number, now: number = Date.now()): number  <!-- [SolAudit-A 2026-11-10] -->
export function purgeOld(db, clock): { sessions: number; failures: number; projects: number; snapshots: number; conversations: number }  <!-- [SolAudit-A 2026-11-10] -->
export function startScheduler(ctx): () => void
```
- `backupNow`：执行 `VACUUM INTO '<dataDir>/backups/agenda-YYYYMMDD-HHmmss-<tag>.db'`，完成后 `chmod 600`。路径由代码生成，不接受外部输入。
- `purgeOld`：删除过期 sessions；删除 24 小时前的 login_failures；物理删除 `deleted_at` 超过 30 天的项目；把 30 天前 changes 的 `before` 置为 `'{}'`；物理删除归档超过 7 天的 agent 会话（依次删 proposals、agent_messages、会话行；活跃会话不清）。  <!-- [SolAudit-A 2026-11-10] --> 依据：maintenance/purge.ts
- `startScheduler`：启动时检查今天是否已有 daily 备份，没有就立刻备份一次。之后每小时检查一次：本地时间 03:00 以后，如果当天还没有 daily 备份就备份，然后执行 `pruneBackups` 和 `purgeOld`。用 `setInterval`，返回一个 stop 函数。

## cli.ts（`pnpm agenda <cmd>`，bin 名为 `agenda`）

| 命令 | 行为 |
| --- | --- |
| `check-env` | 校验 `.env` 格式、配置合法性与文件权限；逐项输出 `KEY=<set>` / `KEY=<missing>`（必填缺失）/ `KEY=<default>`（可选未填），**不打印任何值** |  <!-- [SolAudit-A 2026-11-10] --> 依据：cli.ts cmdCheckEnv
| `backup` | 加载 config，执行 `backupNow(..., 'manual')`，打印备份路径 |
| `doctor` | 九项自检，见 09 §5；异步命令，程序化调用走 `runAsync(['doctor'])`（同步 `run` 的 doctor 分支打印用法）；有失败项退出码 1（D9） |  <!-- [SolAudit-A 2026-11-10] -->
| `sessions [--revoke <id>\|--revoke-all]` | 列出或吊销会话 |
| `export <file>` | 和 `/api/export` 输出同样的 JSON |

## agent/*

见 `07-agent.md`。
