# 04 · HTTP API

前缀统一为 `/api`。请求体和响应体都是 JSON（SSE 端点除外）。普通 `/api/*` 响应带 `Cache-Control: no-store`；SSE 响应（`/api/events`、agent 消息流，hijack 后直写）带 `Cache-Control: no-cache, no-transform`。  <!-- [SolAudit-A 2026-11-10] --> 依据：http/sse.ts

## 1. 错误格式

```json
{ "error": { "code": "Conflict", "message": "目标时段已有安排", "details": { } } }
```

| code | HTTP | 场景 |
| --- | --- | --- |
| `ValidationError` | 400（Fastify 自身 4xx——body 解析失败、413 等——也转为本码并保留原状态码） | zod 校验失败；`details.issues` 为仅含 path/message/code 的数组；其它 ValidationError 可无 details |  <!-- [SolAudit-A 2026-11-10] --> 依据：http/app.ts setErrorHandler、errors.ts
| `Unauthorized` | 401 | 没有会话、会话过期，或用户名密码错误 |
| `Forbidden` | 403 | 角色不允许，或 CSRF/Origin 校验失败 |
| `NotFound` | 404 | |
| `Conflict` | 409 | `slot.move` 目标被占用、id 重复、重复撤销 |
| `UndoConflict` | 409 | 撤销时数据已被后续修改；`details.keys` 列出不一致的键 |
| `ProposalStale` | 409 | 提案生成后，相关数据又被改过 |
| `TooManyAttempts` | 429 | 登录被限流；`details.retryAfterSec` 是剩余锁定秒数 |
| `MisdirectedRequest` | 421 | Host 不在允许列表 |
| `LlmUnavailable` | 503 | 配置了 LLM 但调用失败（超时或返回 5xx） |
| `Internal` | 500 | 其它错误；不返回堆栈 |

## 2. 鉴权与权限

`requireAuth(req)` 依次尝试两种凭据：

1. 请求头 `Authorization: Bearer sat_…`：查 `sessions.kind='bearer'`。
2. cookie `sa_session`：查 `sessions.kind='cookie'`；GET/HEAD/OPTIONS 以外的请求还要过 CSRF 校验（01 §5）。  <!-- [SolAudit-A 2026-11-10] -->

两种都失败就返回 401。鉴权成功后 `req.auth = { userId, role, sessionId, kind, client, username, expiresAt }`。cookie 鉴权成功后每次重新 Set-Cookie，并在 last_seen 距今超过 5 分钟时更新库内 last_seen/expires_at（滑动续期）。  <!-- [SolAudit-A 2026-11-10] --> 依据：http/guards.ts、auth/sessions.ts touchSession

| 能力 | owner | agent |
| --- | --- | --- |
| 读取所有视图 | ✓ | ✓ |
| `POST /api/ops` | ✓ | ✓ |
| 撤销 | 任意 change | 只能撤销自己的 change |
| 网站 agent 对话（`/api/agent/*`） | ✓ | ✗ |
| 导出（`/api/export`） | ✓ | ✗ |
| 管理会话（`/api/auth/sessions`） | ✓ | ✗ |

## 3. 端点

### 认证

| 方法 路径 | 鉴权 | 请求 | 响应 |
| --- | --- | --- | --- |
| `POST /api/auth/login` | 无会话鉴权；Origin 存在时必须在允许列表 | `{ username: string(1..64), password: string(1..256) }` |  <!-- [SolAudit-A 2026-11-10] --> 依据：routes/auth.ts LoginBody/checkOriginIfPresent | 200 `{ user: { username, role } }`，并 Set-Cookie。只允许 role=owner 登录；agent 账号走这里返回 403 |
| `POST /api/auth/token` | 无会话鉴权；Origin 存在时必须在允许列表 | `{ username: string(1..64), password: string(1..256), client?: string(≤32) }` |  <!-- [SolAudit-A 2026-11-10] --> | 200 `{ token, expiresAt, user }`。owner 和 agent 都可以；`client` 写入 `sessions.client`，并决定 change 的 source（`client==='dsh'` → `dsh`，其它值 → `api`） |
| `POST /api/auth/logout` | 任意 | — | 204；删除当前 session 行，cookie 会话同时清除 cookie |
| `GET /api/auth/me` | 任意 | — | `{ user: { username, role }, session: { kind, expiresAt }, tz, today }`；`today` 是按 `TZ_NAME` 计算的 `YYYY-MM-DD`，前端用它判断「今天」和当前小时 |
| `GET /api/auth/sessions` | owner | — | 列出未过期的会话（不含 token） |
| `DELETE /api/auth/sessions/:id` | owner | — | 204；吊销指定会话 |
| `GET /api/health` | 无 | — | `{ ok: true, version, db: 'ok' }`；不暴露其它信息 |

### 读取

| 方法 路径 | 响应类型（定义在 `shared/src/views.ts`） |
| --- | --- |
| `GET /api/days/:date` | `DayView`：`{ date, grid, summary, mood, weather, slots: Record<hour, string> }` |
| `GET /api/days?from=&to=` | `DayBrief[]`：`{ date, slots: [hour, text][] , hasContent }`；区间最长 62 天；用于周条和月格 |
| `GET /api/months/:month` | `MonthView`：`{ month, rate, money: {income,expense,balance,saving}, todos: Todo[], habits: Habit[], days: DayBrief[] }`；`days` 覆盖 42 格网格（周日起始）的完整区间；[MonthUx] 读取时幂等物化 ≥3 条真实 todo（02 §5 注），`habits` 返回真实行数组（按 idx 升序、允许空洞）；[MonthUx-fixR1] 预设的 1 张默认卡 = 物化时种入的 idx0 真实行，读取层零合成（全删后视图 0 张） |
| `GET /api/years/:year` | `YearView`：`{ year, planRate, notes, sentence, moments, momentsRate, wish: ListItem[], travel: ListItem[], shopping: ListItem[], readings: Reading[], movies: Movie[], stats: YearStats }` |
| `GET /api/projects` | `ProjectBrief[]`：`{ id, title, priority, date, doneCount, filledCount }`，按 position 排序，不含已删除项目。`?archived=1` 返回归档组（软删未清除行，[SolAudit-B][Project-redesign p2]，`routes/read.ts`；docs 原缺此参数） |
| `GET /api/projects/:id` | `Project`：完整字段加 `groups: ProjectGroup[]`（`{ grp, title, items: [{ grp, idx, text, done }] }`，组按 grp 升序、组内按 idx 升序、允许空洞；[SolAudit-B][Project-v2 二期§1] 替换旧 `items: ProjectItem[3][5]` 形状，归档项另含 `archived: true`） |
| `GET /api/calendar/marks?from=2026-01-01&to=2028-12-31` | `{ dates: string[] }`：满足 dayHasContent 的日期 |
| `GET /api/search?q=&from=&to=&limit=20` | `{ hits: { kind: 'slot'\|'todo'\|'list'\|'project'\|'reading'\|'movie', date?, hour?, id?, text, score }[] }`；见 05 `search.ts` |

日期参数非法时返回 400。超出 `YEAR_MIN..YEAR_MAX` 时也返回 400。

### 写入

| 方法 路径 | 请求 | 响应 |
| --- | --- | --- |
| `POST /api/ops` | `{ ops: Op[], summary?: string, coalesceKey?: string, dryRun?: boolean }` | `{ changeId: string\|null, noop: boolean, scopes: string[], summary: string, created: Record<string,string>, preview: OpPreview[] }`。`dryRun=true` 时不写入，返回完整响应包：`changeId=null, noop=false, scopes=[], summary='', created={}`，preview 为模拟结果。请求约束：ops 1..MAX_OPS_PER_CHANGE 项、summary ≤500 字、coalesceKey ≤200 字 |  <!-- [SolAudit-A 2026-11-10] --> 依据：routes/ops.ts Body
| `GET /api/changes?limit=30&before=<changeId>` | — | `{ items: ChangeBrief[] }`，`ChangeBrief = { id, at, source, summary, username, undoable: boolean, undoneBy?: string }` |
| `GET /api/changes/:id` | — | `ChangeBrief` 加 `ops` 和 `preview` |
| `POST /api/changes/:id/undo` | `{ force?: boolean }` | `{ changeId: <新 undo change id>, scopes }` |

`source` 由服务端根据凭据决定，客户端不能指定：cookie 会话是 `web`；提案应用（`/api/agent/proposals/:id/apply`）是 `web-agent`；bearer 的 `client==='dsh'` 是 `dsh`；其它 bearer 是 `api`。

### 网站 agent（只限 owner）

| 方法 路径 | 请求 | 响应 |
| --- | --- | --- |
| `GET /api/agent/status` | — | `{ mode: 'llm' \| 'rules', model?, name }`（`name` = persona 名，空串 = 未命名，前端显示默认「日程助手」；[SolAudit-B] name 字段 docs 原缺，`shared/views.ts AgentStatus`） |
| `GET /api/agent/conversations` | — | 最近 20 个**未归档**会话的 `{ id, title, updatedAt }` |
| `POST /api/agent/conversations` | — | 201 `{ id }` |  <!-- [SolAudit-A 2026-11-10] -->
| `GET /api/agent/conversations/:id` | — | `{ id, archived, messages: ChatMessage[], proposals: ProposalView[] }`；只返回 user 和 assistant 消息，tool 消息不返回（`archived` 字段 [SolAudit-B] docs 原缺） |
| `POST /api/agent/conversations/:id/messages` | `{ text: string(1..2000), view: { name: string(1..40), date: YYYY-MM-DD } }`；路径 id 须为 UUID（合法 UUID 的会话不存在时自动创建） | **SSE 流**（200），事件见下表；请求校验失败 400，同一会话已有执行中的回合 409 `Conflict`，流建立后的执行错误走 `error` 事件 |  <!-- [SolAudit-A 2026-11-10] --> 依据：routes/agent.ts MessageBody/running Map、agent/runner.ts ensureConversation
| `POST /api/agent/conversations/:id/archive` | — | 204；归档当前会话（前端「＋ 新对话」调用；服务端保留 7 天可读，超期 purge 物理清理；[SolAudit-B] 端点 docs 原缺，`routes/agent.ts:79`） |
| `POST /api/agent/proposals/:id/apply` | — | `{ changeId, scopes }`；不存在：`NotFound`，非 pending：`Conflict`，指纹变化：`ProposalStale`（提案置 stale），Op 错误原样返回 |  <!-- [SolAudit-A 2026-11-10] --> 依据：agent/proposals.ts applyProposal
| `POST /api/agent/proposals/:id/discard` | — | 204；不存在：`NotFound`，非 pending：`Conflict` |  <!-- [SolAudit-A 2026-11-10] -->

`ProposalView = { id, status, preview: OpPreview[], changeId?: string }`

消息流的 SSE 事件（每个事件都是 `event: <type>\ndata: <json>\n\n`）：

| event | data |
| --- | --- |
| `delta` | `{ text }`：assistant 文本增量 |
| `tool` | `{ name, status: 'start'\|'done'\|'error' }`：给 UI 显示「正在查询日程…」 |
| `proposal` | `ProposalView` |
| `done` | `{ messageId }` |
| `error` | `{ code, message }` |

### 推送与导出

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/events` | SSE。事件 `change`：`{ changeId, scopes, source, originSession }`。每 25 秒发一次 `: ping` 注释保活。owner 和 agent 都可以订阅 |
| `GET /api/export` | owner；返回 `application/json` 附件 `serai-agenda-YYYYMMDD.json`，包含所有业务表（不含 users、sessions、changes） |

## 4. 静态资源

- GET/HEAD 的非 `/api` 路径：返回 `web/dist` 下的文件。找不到文件时：`/assets/*`（带 hash 的构建产物）返回 404 JSON + `Cache-Control: no-store`，绝不回退（防止部署重启窗口把 HTML 当 JS/CSS 喂给浏览器/边缘缓存，[Project-v2]）；其它路径回退 `index.html`（index 不存在时 404）。  <!-- [SolAudit-A 2026-11-10] --> 依据：routes/static.ts setNotFoundHandler
- `index.html` 返回 `Cache-Control: no-cache`；`assets/*`（文件名带 hash）返回 `max-age=31536000, immutable`。
- 未登录时也返回 index.html，由前端检查 `/api/auth/me` 后显示登录页。静态文件里不包含任何数据。
