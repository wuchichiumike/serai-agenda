# 06 · 前端（`web/`）

技术栈：Vite 6 + TypeScript（strict），不用 UI 框架（D11）。构建产物输出到 `web/dist`，由服务端托管。`vite.config.ts` 里设 `base: './'`（D12）。开发时 `server.proxy` 把 `/api` 转发到 `127.0.0.1:8080`。

**移植原则**：`prototype/styles.css` 整体复制为 `web/src/styles.css`，只在末尾追加新组件的样式（登录页、活动面板、保存状态、骨架屏、内嵌模式）。`prototype/app.js` 的 `views.*`、`diamonds`、`iconRow`、`weekdays`、`listRows`、`travelRows`、SVG 图标和中文文案，**原样迁移**到对应模块。改动只有两处：数据来源从 `state` 换成 store；`data-bind` 写入从 `setPath` 换成 Op。

## 1. 模块

```
web/src/
├─ main.ts            # 启动
├─ router.ts          # hash 路由
├─ api.ts             # fetch 封装
├─ sync.ts            # 写入队列（防抖、合并、重试）
├─ store.ts           # 读缓存 + 乐观更新 + SSE 失效
├─ binding.ts         # data-bind 到 Op 的映射
├─ ghost.ts           # 空白占位行
├─ ui/{icons.ts, widgets.ts, toast.ts, status.ts, skeleton.ts}
├─ views/{day.ts, month.ts, project.ts, yearly.ts, cards.ts, review.ts, calendar.ts}
├─ panels/{chat.ts, activity.ts}
├─ login.ts
└─ embed.ts
```

## 2. 启动与路由

```ts
// main.ts
async function boot(): Promise<void>
```
1. `embed.detect()`，内嵌模式时给 `<body>` 加 `class="embed"`。
2. `const me = await api.get('/api/auth/me').catch(() => null)`。没有登录就 `login.mount(onSuccess = boot)`，然后 return。
3. 挂载外壳（prototype `index.html` 的 `.app` 结构，并在左侧导航底部加「最近修改」入口和「退出登录」）。
4. 依次调用 `router.start(render)`、`store.connectEvents()`、`chat.mount()`、`status.mount()`。

```ts
// router.ts
type Route = { view: 'day'|'month'|'project'|'yearly'|'cards'|'review'|'calendar'|'activity'; date?: string; id?: string }
export function parse(hash: string): Route
export function href(r: Route): string
export function go(r: Route, opts?: { replace?: boolean }): void
export function start(onChange: (r: Route) => void): void
```

| hash | Route |
| --- | --- |
| `#/day/2026-11-09` | day，date 省略时取今天 |
| `#/month/2026-11` | month |
| `#/project/<id>` | project，id 省略时取列表第一个 |
| `#/yearly/2026`、`#/cards/2026`、`#/review/2026` | 按年 |
| `#/calendar` | calendar |
| `#/activity` | 最近修改 |

顶栏的 ‹ 今天 › 改为生成新的 Route，再调用 `go()`。步进规则和 prototype 的 `shift()` 一致。

## 3. 数据层

```ts
// api.ts
export async function get<T>(path: string): Promise<T>
export async function post<T>(path: string, body?: unknown): Promise<T>
export async function del(path: string): Promise<void>
export class ApiError extends Error { code; status; details }
```
- 所有请求都带 `credentials: 'same-origin'`；非 GET 请求带 `X-Agenda-CSRF: 1`。
- 收到 401 时，派发全局事件 `agenda:unauthorized`，`main.ts` 监听这个事件后切换到登录页。

```ts
// sync.ts
export function enqueue(op: Op, opts: { coalesceKey?: string; debounceMs?: number }): void
export function flush(): Promise<void>
export function onStatus(fn: (s: 'saved'|'saving'|'offline'|'error') => void): () => void
```
- 文本输入的 debounceMs 是 400，开关、评分和选择类控件是 0。同一个 `coalesceKey` 在防抖窗口内只保留最后一个 Op。
- 到期后打包成一次 `POST /api/ops`，同一批只有一个 coalesceKey 时把它带上。
- 网络错误时，按指数退避重试（1s、2s、4s，最长 30s），状态设为 `offline`。收到 4xx 时不重试：状态设为 `error`，toast 显示服务端 message，并调用 `store.invalidate(scopes)` 回滚到服务端的状态。
- `visibilitychange`（hidden）和 `pagehide` 时调用 `flush()`，用 `fetch(..., { keepalive: true })` 发出。
- 每次请求成功后，把返回的 `changeId` 记进 `sync.ownChanges`（一个 Set，保留最近 200 条），供 SSE 过滤使用。

```ts
// store.ts
export function day(date: string): Promise<DayView>
export function days(from: string, to: string): Promise<DayBrief[]>
export function month(m: string): Promise<MonthView>
export function year(y: number): Promise<YearView>
export function projects(): Promise<ProjectBrief[]>
export function project(id: string): Promise<Project>
export function marks(): Promise<Set<string>>
export function patchLocal(scope: string, mutate: (v) => void): void   // 乐观更新
export function invalidate(scopes: string[]): void                     // 删除缓存；当前视图受影响时重新渲染
export function connectEvents(): void
```
- 缓存键就是 scope 字符串（00 §术语）。同一个 scope 的并发请求会去重。
- `connectEvents`：用 `new EventSource('api/events')`（相对路径）。收到 change 事件时，如果 `changeId` 在 `sync.ownChanges` 里，就跳过（避免把正在输入的内容覆盖掉），否则调用 `invalidate(scopes)`。断线后 3 秒重连。
- 重新渲染时**保留焦点**：记下 `document.activeElement` 的 `data-bind` 和光标位置，渲染完恢复。当前正在聚焦的输入框，如果它的 scope 被别的来源改了，不打断输入，而是在旁边显示一个「有新的修改，点击刷新」的小提示。

## 4. 控件到 Op 的映射（`binding.ts`）

prototype 的 `data-bind="scope|key|path"` 换成 `data-bind="<kind>:<args>"`，由 `toOp(bind, value)` 生成 Op 和 coalesceKey：

| 控件（prototype 位置） | data-bind | Op | coalesceKey |
| --- | --- | --- | --- |
| 小时行输入框（`views.day`） | `slot:2026-11-09:9` | `slot.set` | `slots:2026-11-09/9` |
| 方格区 / 今日小结 | `day:2026-11-09:grid` | `day.patch { grid }` | `days:…#grid` |
| 表情 / 天气（再点一次取消） | `day:2026-11-09:mood` | `day.patch { mood: v \| null }` | — |
| 月 TO DO 文本 / 勾选 | `todo:<id>:text` / `:done` | `todo.patch` | `todos:<id>#text` |
| Habit 名称 / 圆点 | `habit:2026-11:0:name` / `habit-check:2026-11:0:12` | `habit.patch` / `habit.check` | — |
| 碎银几两字段 / ◇ | `month:2026-11:income` / `:rate` | `month.patch` | `months:…#income` |
| 心愿 / 购物 / 旅行 | `list:<id>:text` / `:city` / `:done` | `list.patch` | `list_items:<id>#text` |
| 阅读卡字段 | `reading:<id>:title` 等 | `reading.patch` | 同上 |
| 电影卡 | `movie:<id>:title` / `:rate` | `movie.patch` | 同上 |
| Yearly ◇ / 点阵区 | `year:2026:planRate` / `:notes` | `year.patch` | |
| This Year 一句话 / 难忘瞬间 / ◇ | `year:2026:sentence` / `:moments` / `:momentsRate` | `year.patch` | |
| 项目字段 | `project:<id>:title` 等；Priority 点击切换；星期字母切换 `weekMask` 的位 | `project.patch` | |
| 项目圆点 / 文本 | `pitem:<id>:1:3:done` / `:text` | `project.item` | |

```ts
export function toOp(bind: string, value: unknown, current?: unknown): { op: Op; coalesceKey?: string; scope: string } | null
export function wire(root: HTMLElement): void     // 事件委托：input / change / click，替代 prototype 的 view 监听器
```
`wire` 中各类事件的处理：`input` → `sync.enqueue(op, { debounceMs: 400 })` 加上 `store.patchLocal`；`click[data-act]` 的处理和 prototype 的 switch 一一对应。`rate`/`pick` 再点一次取消；`add-item` 生成 `*.add` Op，id 由客户端用 `uuid()` 生成；`del-item` 生成 `*.delete` Op。

```ts
export function uuid(): string   // 有 crypto.randomUUID 就用它，没有时用 crypto.getRandomValues 拼 v4（非安全上下文下 randomUUID 不可用）
```

## 5. 占位行（`ghost.ts`）

服务端不存空行。前端为了还原纸本的空白格，在列表末尾补「占位行」：

```ts
export function withGhosts<T>(items: T[], min: number, make: () => T): (T & { ghost?: true })[]
export const GHOST_MIN = { todo: 3, wish: 6, travel: 6, shopping: 6, reading: 3, movie: 7 }
```
- 占位行的 `id` 在渲染时生成，并在 store 里记住，保证重新渲染后不变。
- 在占位行上**第一次输入**或勾选时，先发 `*.add`（带这个 id 和当前值），之后再按普通行处理。占位行不显示删除按钮。
- 「＋ 添加」按钮的行为不变：追加一行真实数据，并聚焦到第一个输入框（prototype 的 `add-item`）。

## 6. 视图

`views/*.ts` 中每个视图导出 `async function render(route: Route): Promise<string>`。函数先 `await` store 拿数据，然后返回和 prototype 相同的 HTML 模板。数据没到之前，先渲染 `skeleton.ts` 提供的占位卡片，等待超过 150 ms 才显示骨架，避免闪烁。

需要注意的差异：

- **day**：本周日期条用 `store.days(sun, sat)`。当前小时的高亮按 `TZ_NAME` 计算，服务端的 `/api/auth/me` 会返回 `tz`。
- **month**：`MonthView.days` 已经覆盖了 42 格，不需要再单独请求。
- **review**：三个计数取自 `YearView.stats`，只读，点击后跳到来源页。tooltip 显示 `cityList`。
- **project**：列表来自 `store.projects()`。「＋ 新建项目」生成 `project.create` Op，id 由客户端生成，然后 `go({ view: 'project', id })`。「删除项目」走 confirm 之后发 `project.delete`，toast 里带一个「撤销」按钮（调用 `/api/changes/:id/undo`）。
- **calendar**：只请求一次 `marks()`，范围是 2026-01-01 到 2028-12-31。

## 7. 面板

```ts
// panels/chat.ts —— 替换 prototype 中的 mock agent
export function mount(): void
async function send(text: string): Promise<void>
function renderMessage(m: ChatMessage | ProposalView): string    // 沿用 prototype 的 .msg / .proposal 样式和 opHtml 结构
async function apply(p: ProposalView): Promise<void>
async function discard(p: ProposalView): Promise<void>
async function undo(p: ProposalView): Promise<void>               // POST /api/changes/:changeId/undo
function readSse(res: Response, on: (event, data) => void): Promise<void>
```
- `mount`：先调用 `GET /api/agent/status`。返回 `rules` 时，欢迎语保留 prototype 中「原型说明」那一段，改写成「当前未配置 LLM，使用规则解析」；返回 `llm` 时显示模型名。会话 id 存在 `localStorage['sa.conv']` 里，不存在或已失效时新建。
- `send`：调用 `fetch(POST messages, { body: { text, view: { name, date } } })`，然后用 `readSse` 逐事件解析 `res.body`（不能用 EventSource，因为它只支持 GET）。`delta` 追加到当前气泡；`tool` 显示「正在查询日程…」；`proposal` 渲染提案卡片；`error` 显示红色提示。
- 提案卡片的按钮和状态与 prototype 一致：待确认、已应用、已放弃、已撤销，另外加一个「已过期」状态。apply 成功后调用 `store.invalidate(scopes)`，并跳转到受影响的那一天，同时让对应行闪烁（沿用 prototype 的 `goDay(key, flashHours)`）。
- 收到 `ProposalStale` 时，卡片显示「数据已变化，请重新描述」。

```ts
// panels/activity.ts —— 路由 #/activity
export async function render(): Promise<string>
```
- 列表来自 `GET /api/changes?limit=30`，下拉到底部时用 `before` 参数加载更多。每一行显示：时间、来源徽章（网页 / 网站助手 / dsh / API / 撤销）、summary，可撤销的条目带一个「撤销」按钮。
- 撤销收到 `UndoConflict` 时，弹 confirm 提示「这些内容之后又被修改过：… 仍要撤销吗？」，用户确认后带 `force: true` 重发。

## 8. 登录页（`login.ts`）

```ts
export function mount(onSuccess: () => void): void
```
- 页面是居中的一张 `.sheet` 卡片，品牌标识和 prototype 侧栏相同（◇ Planner 改为「◇ SerAI Agenda」），下面是用户名输入框、密码输入框和登录按钮。
- 提交时调用 `POST /api/auth/login`。401 显示「用户名或密码错误」；429 显示「尝试次数过多，请 N 分钟后再试」。
- 没有注册和忘记密码入口。

## 9. 状态与内嵌

- `ui/status.ts`：顶栏右侧显示保存状态，对应 sync 的四种状态：「已保存」「保存中…」「离线，稍后重试」「保存失败」。
- `embed.ts`：`detect()` 判断 `window.top !== window` 或 URL 带 `?embed=1`。内嵌模式下隐藏左侧导航的品牌区和「退出登录」，并把 chat 面板默认收起。dsh 插件的面板会用到这个模式（08 §6）。

## 10. 需要追加的 CSS

在 prototype 样式的末尾追加，配色和圆角只用已有的 CSS 变量：

`.login-wrap`、`.save-status`（以及 `.saving`、`.offline`、`.error` 三个修饰类）、`.activity-row`、`.src-badge`（以及 web / web-agent / dsh / api / undo 修饰类）、`.skeleton`（shimmer 动画）、`.proposal.stale`、`.stale-hint`、`body.embed`（隐藏 `.brand`）。
