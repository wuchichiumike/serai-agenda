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
├─ refresh.ts         # [MonthUx-sync] SSE 失效 → 当前视图自动重渲染（需求④，docs 原缺）
├─ binding.ts         # data-bind 到 Op 的映射
├─ ghost.ts           # 空白占位行
├─ theme.ts           # [SolAudit-B][4896b31] 三主题运行时（见 §11，docs 原缺）
├─ i18n/{index.ts, zh.ts, zhtw.ts, ja.ts, ko.ts, en.ts, es.ts, fr.ts}   # [SolAudit-B] 七语言目录（见 §12，docs 原缺）
├─ ui/{icons.ts, widgets.ts, toast.ts, status.ts, savebanner.ts, skeleton.ts,
│      confirm.ts, mcalendar.ts, mobile.ts, projstate.ts}               # [SolAudit-B] 后四个为改版新增（确认 sheet / 月历选择器 / 移动外壳 / 项目页本地态），docs 原缺；[MonthUx-sync] savebanner 为保存失败 banner（需求③）
├─ views/{day.ts, month.ts, project.ts, yearly.ts, cards.ts, review.ts, calendar.ts,
│         settings.ts}                                                  # [SolAudit-B] settings 为 i18n/主题设置页，docs 原缺
├─ panels/{chat.ts, activity.ts}
├─ login.ts
└─ embed.ts
```

## 2. 启动与路由

```ts
// main.ts
async function boot(): Promise<void>
```
1. `initTheme()`（[SolAudit-B][4896b31] 首步应用持久化主题，index.html 内联脚本的兜底，docs 原缺）。
2. `embed.detect()`，内嵌模式时给 `<body>` 加 `class="embed"`。
3. `const me = await api.get('/api/auth/me').catch(() => null)`。没有登录就 `login.mount(onSuccess = boot)`，然后 return。
4. 挂载外壳（prototype `index.html` 的 `.app` 结构，并在左侧导航底部加「最近修改」「设置」「退出登录」）。
5. 依次调用 `router.start(render)`、`store.connectEvents()`、`chat.mount()`、`status.mount()`。

```ts
// router.ts
// [SolAudit-B] Route view 联合类型实况含 'settings'（i18n/主题设置页）；VIEWS 九项
type Route = { view: 'day'|'month'|'project'|'yearly'|'cards'|'review'|'calendar'|'activity'|'settings'; date?: string; id?: string }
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
| `#/settings` | 设置（[SolAudit-B] i18n/主题设置页，docs 原缺） |

顶栏的 ‹ 今天 › 改为生成新的 Route，再调用 `go()`。步进规则和 prototype 的 `shift()` 一致。

导航顺序（[SolAudit-B][d915ccd]）：桌面侧栏与移动 tab bar 均为 日 → 月 → 年计划 相邻，项目其后（桌面续 卡片/回顾/年历；移动 tab bar = 日/月/年/项目/更多，卡片·回顾·年历·最近修改·设置收进「更多」sheet）。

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
- 网络错误时，按指数退避重试（1s、2s、4s，最长 30s），状态设为 `offline`。收到 4xx 时不重试：状态设为 `error`，toast 显示服务端 message，并调用 `store.invalidate(scopes)` 回滚到服务端的状态。`401` 是专支：`api.ts` 已派发 `agenda:unauthorized`（main 切登录页），sync 直接放弃本批、不走 toast/invalidate（[SolAudit-B] 实况补充；主项目没有「401 暂停队列」——那是未合并的沙箱机制）。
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
- 重新渲染时**保留焦点**：记下 `document.activeElement` 的 `data-bind` 和光标位置，渲染完恢复。
- **多设备自动刷新（[MonthUx-sync] 需求④）**：SSE change → `invalidate(scopes)` 后当前视图自动重渲染（`refresh.ts makeInvalidateHandler`，main.ts 注册到 `store.onInvalidate`）。焦点在被失效 scope 的输入框内时，先等 `sync.flush()` 把未落库编辑发出再重渲染，不丢正在输入的内容（焦点/光标由 captureFocus/restoreFocus 恢复）。原聚焦输入框旁的「有新的修改」手动刷新小提示与 `shell.staleHint` 键已删除，不提供任何手动刷新入口。

## 4. 控件到 Op 的映射（`binding.ts`）

prototype 的 `data-bind="scope|key|path"` 换成 `data-bind="<kind>:<args>"`，由 `toOp(bind, value)` 生成 Op 和 coalesceKey：

| 控件（prototype 位置） | data-bind | Op | coalesceKey |
| --- | --- | --- | --- |
| 小时行输入框（`views.day`） | `slot:2026-11-09:9` | `slot.set` | `slots:2026-11-09/9` |
| 方格区 / 今日小结 | `day:2026-11-09:grid` / `day:2026-11-09:summary` | `day.patch { grid }` / `{ summary }` | `days:…#grid` / `days:…#summary`（[SolAudit-B] summary 行 docs 原缺） |
| 表情 / 天气（再点一次取消） | `day:2026-11-09:mood` / `:weather` | `day.patch { mood: v \| null }` | — |
| 月 TO DO 文本 / 勾选 | `todo:<id>:text` / `:done` | `todo.patch` | `todos:<id>#text` / `todos:<id>#done`（[SolAudit-B] #done docs 原缺） |
| Habit 名称 / 圆点 | `habit:2026-11:0:name` / `habit-check:2026-11:0:12` | `habit.patch` / `habit.check` | `habits:2026-11/0#name` / —（[SolAudit-B] name 键 docs 原写「—」） |
| 碎银几两字段 / ◇ | `month:2026-11:income`（及 `expense/balance/saving`）/ `:rate` | `month.patch` | `months:…#<字段名>`（逐字段） |
| 心愿 / 购物 / 旅行 | `list:<id>:text` / `:city` / `:done` | `list.patch` | `list_items:<id>#<字段名>` |
| 阅读卡字段 | `reading:<id>:title` / `:author` / `:note` / `:rate` | `reading.patch` | `readings:<id>#<字段名>` |
| 电影卡 | `movie:<id>:title` / `:released` / `:note` / `:rate` | `movie.patch` | `movies:<id>#<字段名>` |
| Yearly ◇ / 点阵区 | `year:2026:planRate` / `:notes` | `year.patch` | `years:2026#<字段名>` |
| This Year 一句话 / 难忘瞬间 / ◇ | `year:2026:sentence` / `:moments` / `:momentsRate` | `year.patch` | 同上 |
| 项目字段 | `project:<id>:title` 等；Priority 点击切换；星期字母切换 `weekMask` 的位 | `project.patch` | `projects:<id>#<字段名>` |
| 组小标题（[SolAudit-B][v2] docs 原缺） | `project:<id>:group:<grp>:title` | `project.group` | `project_groups:<id>/<grp>#title` |
| 项目圆点 / 文本 | `pitem:<id>:<grp>:<idx>:done` / `:text` | `project.item` | `project_items:<id>/<grp>/<idx>#<字段名>` |

> [SolAudit-B] 实况注记：自 [Project-v2]（`90329d0` 二期 §1）起 `pitem` 的 grp/idx 不再限 3×5（zod `min(0)` 放开）；自 [Project-v4]（`6a1e630`）起项目组 ghost 虚行删除（`addGhostPitem` 与 pitem ghost 分支不存在，清单 todo/list/reading/movie 的 ghost 机制保留）。`item.add/item.remove/group.add/hardDelete/unarchive` 等 v2 新 Op 由 `data-act` 事件路径直发（`add-pitem`/`del-pitem`/`add-pgroup`/`move-to`/`del-project`/`archive-project`/`restore-project`），不在本表的 data-bind 映射内。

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
export const GHOST_MIN = { wish: 3, travel: 3, shopping: 3, reading: 3, movie: 3 }
// [MonthUx 需求①] todo 键已移除：TO DO 虚改实，服务端读取时物化 3 条真实行（02 §5），月视图直接渲染
// 原值：{ todo: 3, wish: 3, travel: 3, shopping: 3, reading: 3, movie: 3 }
// [SolAudit-B] 实况：[UI-tweak] 已把 wish/travel/shopping/movie 的初始占位下调为 3（ghost.ts 注释在案），docs 原值 6/6/6/7 作废
```
- 占位行的 `id` 在渲染时生成，并在 store 里记住，保证重新渲染后不变。
- 在占位行上**第一次输入**或勾选时，先发 `*.add`（带这个 id 和当前值），之后再按普通行处理。占位行不显示删除按钮。
- 「＋ 添加」按钮的行为不变：追加一行真实数据，并聚焦到第一个输入框（prototype 的 `add-item`）。
- [MonthUx 需求①] 月 TO DO 不再走占位行：`views/month.ts` 的 `todoRows` 直接渲染真实行（每行带删除按钮，删后不补种）。年度清单（wish/travel/shopping/reading/movie）占位行为不变。
- [MonthUx 需求⑤] 习惯卡片动态渲染（`MonthView.habits: Habit[]`，桌面 + 手机）：`data-bind` 用行内 `idx`（0..3）；卡头删除按钮 `data-act="habit-remove"` + `data-bind="habit-del:<月>:<idx>"` → `habit.delete`；列表末尾「＋ 添加习惯」`data-act="habit-add"` + `data-bind="habit-add:<月>"` → `habit.add`（服务端落 0..3 最小空闲槽，[MonthUx-fixR2]；满 4 张隐藏按钮）；i18n 新键 `month.habitAdd` / `month.habitRemove`（7 语言）。

## 6. 视图

`views/*.ts` 中每个视图导出 `async function render(route: Route): Promise<string>`。函数先 `await` store 拿数据，然后返回和 prototype 相同的 HTML 模板。数据没到之前，先渲染 `skeleton.ts` 提供的占位卡片，等待超过 150 ms 才显示骨架，避免闪烁。

需要注意的差异：

- **day**：本周日期条用 `store.days(sun, sat)`。当前小时的高亮按 `TZ_NAME` 计算，服务端的 `/api/auth/me` 会返回 `tz`。
- **month**：`MonthView.days` 已经覆盖了 42 格，不需要再单独请求。
- **review**：三个计数取自 `YearView.stats`，只读，点击后跳到来源页。tooltip 显示 `cityList`。
- **project**：列表来自 `store.projects()`（+ 归档组 `store.projectsArchived()` = `GET /api/projects?archived=1`）。「＋ 新建项目」生成 `project.create` Op，id 由客户端生成，然后 `go({ view: 'project', id })`。「删除项目」（[SolAudit-B][v2 §3] 实况）= 统一确认 sheet（`ui/confirm.ts`）→ 先 `sync.flush()` 落盘该项目的待写 Op → 直发 `project.hardDelete`（不经防抖队列），toast 带「撤销」；「完结归档」= `project.delete` 软删进已归档组；恢复 = `project.unarchive`。详见 docs/PROJECT-REDESIGN 一至四期。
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
- `ui/savebanner.ts`（[MonthUx-sync] 需求③）：sync 状态进入 `offline`（网络失败、指数退避自动重试期）时，页面顶部固定 banner「未能保存，正在自动重试…」（`status.offlineBanner`，七目录）；回到 `saved` 自动隐藏。4xx 的既有 toast + 回滚行为不变，不弹 banner。boot 时 `savebanner.mount()`（main.ts，status.mount 之后）。
- `embed.ts`：`detect()` 判断 `window.top !== window` 或 URL 带 `?embed=1`。内嵌模式下隐藏左侧导航的品牌区和「退出登录」，并把 chat 面板默认收起。dsh 插件的面板会用到这个模式（08 §6）。

## 10. 需要追加的 CSS

在 prototype 样式的末尾追加，配色和圆角只用已有的 CSS 变量：

`.login-wrap`、`.save-status`（以及 `.saving`、`.offline`、`.error` 三个修饰类）、`.activity-row`、`.src-badge`（以及 web / web-agent / dsh / api / undo 修饰类）、`.skeleton`（shimmer 动画）、`.proposal.stale`、`.stale-hint`（现仅 chat 提案过期提示使用；[MonthUx-sync] 输入框刷新提示已删除）、`body.embed`（隐藏 `.brand`）。[MonthUx-sync] 追加 `.save-banner`（+`.show`，offline 保存失败 banner，只用已有主题变量）。

（[SolAudit-B] 2026-11-10 逐条核对：以上选择器全部在位（styles.css 274–307 行），本清单与代码一致，无失效项。后续新增的主题/移动端选择器见 §11/§13。）

## 11. 主题体系（[SolAudit-B] 补写 · 4896b31 [Theme-port] + 054486d [Theme-fix]，docs 原零记载）

- `theme.ts`：三主题 `a` 米纸（默认）/ `b` 霜蓝瓷 / `c` 夜墨。持久化在 `localStorage['sa.theme']`（try/catch 兜底，无 localStorage 环境回退 a）；`applyTheme` 写 `html[data-theme]` 并联动 `theme-color` meta（`THEME_COLORS` = a `#f7f3ea` / b `#eef2f6` / c `#14120f`，各主题 `--paper` 值）；`onThemeChange` 订阅模式与 i18n `onLangChange` 一致，订阅方（main.ts）负责 `localizeShell` + 当前视图重渲染。DOM 结构与类名不随主题变化，色值真源是 `styles.css` 的 `html[data-theme='b'|'c']` 变量组（A 组 = 原字面量令牌化，零像素差基线）。
- 首帧防闪：`index.html` 内联脚本在模块加载前读 `sa.theme` 置 `data-theme` + `theme-color`；`main.ts` boot 首步 `initTheme()` 兜底。
- 设置页「外观主题」组（语言组上方，桌面/移动共用）：三枚 `.theme-swatch` radio（`data-act=set-theme` + `data-theme-code`），`binding.ts` 用 `isTheme` 运行时白名单校验（同 `isLang` 模式）。
- iOS 主屏：`apple-mobile-web-app-status-bar-style=black-translucent`（054486d）。原因：`default` 模式状态栏按启动时 theme-color 绘制、切换不跟随；translucent 让顶栏 `--glass` 主题玻璃铺进安全区、切换即时生效。`theme-color` meta 保留供 Safari 地址栏着色。
- 移植边界（外科式，4896b31）：只带主题机制——**不含**沙箱的动效令牌/keyframes、focus 卡（.focus-*）、书签条（.bm-*）、.stamp-*、.theme-card 预览卡、boot-splash、data-keyboard、夜班功能。`web/test/theme.test.ts` 9 例钉死（含「设置页无预览卡」断言）。

## 12. 多语言（[SolAudit-B] 补写 · i18n 一期/二期，docs 原零记载）

- `i18n/index.ts`：`t(key, params)` 查表 + `{x}` 插值；七目录 `zh/zhtw/ja/ko/en/es/fr`，目录类型 `Catalog<typeof zh>` 以 zh 为源语言（漏译编译不过）；语言持久化 `localStorage['sa.lang']`，非法值回退 zh；`onLangChange` 订阅 → main.ts 做 `localizeShell`（`data-i18n`/`data-i18n-ph`/`data-i18n-aria`/`data-i18n-title` 属性驱动，不重建 DOM）+ `chat.refresh()` + 当前视图重渲染。
- `LANGS` 的 label 是语言自称（中文/繁體中文/日本語/한국어/English/Español/Français），不翻译；设置页「语言」组三态同主题组（`data-act=set-lang` + `isLang` 白名单）。
- 日期本地化辅助：星期名 `wdAt`、月名 `monthAt`、相对日名 `relNameOf`（今天/明天/…，D14 周日起始）。
- key 集现状（2026-11-10 实测）：七目录各 **297 key 完全对齐**（含 [Theme-port] 新增 `settings.theme/themeHint` + `theme.paper/frost/night` 五 key）；`web/test/i18n.test.ts` parity 钉死 + `i18n-langs.test.ts` 五语言渲染冒烟。新增文案必须七目录同步（PROJECT-REDESIGN 工程边界既定规则）。

## 13. 移动端外壳（[SolAudit-B] 补写 · [UI-upgrade] 系列，docs 原零记载）

- 断点 `max-width: 768px`（`ui/mobile.ts isMobile()`）；`main.ts` 按断点选 `views/*.render`（桌面）或 `renderMobile`（移动，activity 除外），跨断点重渲染。
- 移动外壳：`m-topbar`（‹ › 步进 + 面包屑点开设日期选择器 + 今天/本月/本年按钮）、底部 `tabbar`（日/月/年/项目/更多）、`fab`（开助手抽屉）、more sheet（卡片/回顾/年历/最近修改/设置）；`body[data-mview]` 驱动四页标题置中。
- 手势：列表/日/月/年左右滑动切页（600ms 内 |dx|≥60 且横向主导）；项目行左滑状态机见 §6 project 行与 PROJECT-REDESIGN；chat 抽屉下拉关闭（>90px）。
- `ui/mcalendar.ts`：agenda 风格月历/年宫格选择器 sheet（`openDayPicker(current, {onPick})` 回调模式，项目页日期字段复用）；`ui/confirm.ts`：统一确认 sheet（Promise 语义，项目页原生 confirm 已全部替换，activity 页 UndoConflict 确认保持原生）。
- 内嵌模式下移动 chrome 一并隐藏（`body.embed .tabbar/.fab`）。
