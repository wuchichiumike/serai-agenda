# SolAudit-B · web/shared 前端域审计

- 审计人：执行器 B（web/shared 前端域）· 核对模型：gpt-6.1-sol（reasoning=medium，Responses API 一次通过，status=completed）
- 基线：主项目 HEAD `054486d`（工作树仅 untracked design-lab/，不在审计范围）
- 纪律：代码文件零修改；「文档落后于代码」已直接补写 docs（带 `[SolAudit-B]` 注释+依据）；「代码违反文档」只报告
- 输入：docs/06 §1-§10、docs/01 §5、docs/04 §3、docs/DELIVERY §3、docs/PROJECT-REDESIGN（含二/三/四期）、web/src 全部 .ts/.css（main/router/api/sync/store/binding/ghost/theme/login/embed + ui×9 + views×8 + panels×2）、shared/src（ops/views/dates/limits/rule-agent）、web/test（18 文件）、web/e2e（4 spec）、prototype/app.js、index.html、server 佐证（migrations 006-008、routes/agent.ts、routes/read.ts、domain/ops/project.ts）
- 实测：`pnpm --filter @serai-agenda/web test` **140/140 绿**；i18n 七目录 key 集脚本核对 **各 297 key 完全对齐**（含 theme.* 五 key）

## 统计

| 分类 | 数量 | 明细 |
| --- | ---: | --- |
| 文档过时（已补写/已改） | **8** | ①06§4 映射表滞后、③主题体系零记载、⑤i18n 零记载、⑦04 端点/形状滞后（含 5 处）、S1 GHOST_MIN、S2 模块清单、S3 Route/boot/导航、S4 limits 死常量注释 |
| 文档超前（已按代码为准加失效标注） | **1** | ④ PROJECT-REDESIGN 二期 §7 长按多选（v3 `a1a9613` 已整体删除） |
| 一致 | **3** | ②06§10 CSS 清单全中、⑥sync/store 行为逐条吻合（含沙箱 mutationId/401 暂停/outbox 零混入）、④ 左滑/进度规则/迁移 006-008/3×3 实项/hardDelete/导航顺序 d915ccd 逐点核过 |
| 代码缺陷（只报告，未改代码） | **1** | P2×1：shared/limits.ts 死常量（见下）；P0/P1 = 0 |

## 逐条裁决（模型意见 + 本地证据复核）

### ① docs/06 §4 映射表 13 行 vs binding.ts toOp —— 文档过时（P1，已补写）
13 行的 Op 对应全部在位（slot/day/todo/habit/habit-check/month/list/reading/movie/year/project/pitem），无一行失效。滞后点：
- `day` 分支实况支持 `grid|summary|mood|weather`，表只列 grid/mood；`summary` 有独立 coalesceKey `days:<date>#summary`。
- `todo.done` 有独立 coalesceKey `todos:<id>#done`（表只写 #text）；`habit.name` coalesce `habits:<m>/<idx>#name`（表写「—」）。
- `month` 支持 income/expense/balance/saving/rate 全五字段；`movie` 支持 title/released/rate/note；`reading` 支持 title/author/rate/note（表用「等」）。
- v2 新增绑定未入表：`project:<id>:group:<grp>:title → project.group`（coalesce `project_groups:<id>/<grp>#title`）。
- v2 起 `pitem` grp/idx 放开 3×5；v4（`6a1e630`）删 addGhostPitem 与 pitem ghost 分支——表与正文按代码实况更新，不保留已删除路径的描述。

### ② docs/06 §10 追加 CSS 清单 vs styles.css —— 一致（INFO）
`.login-wrap`(274)、`.save-status`+`.saving/.offline/.error`(281-284)、`.activity-row`(286)、`.src-badge`+五来源类(291-296)、`.skeleton`+shimmer(298-300)、`.proposal.stale`(302)、`.stale-hint`(304)、`body.embed` 隐藏 `.brand`(306) 全部在位；新增 `.theme-swatch`、B/C 变量组、`body.embed .tabbar/.fab` 移动隐藏规则归入 ③/S3 补写。

### ③ 主题体系 —— 文档过时（P1，已补写 06 §11）
现状（`4896b31` [Theme-port] + `054486d` [Theme-fix]，docs/06 零记载）：
- `web/src/theme.ts`：Theme=a|b|c，`sa.theme` localStorage 持久化（try/catch 兜底），`THEME_COLORS`={a:#f7f3ea,b:#eef2f6,c:#14120f}，`applyTheme`→`html[data-theme]`+`theme-color` meta 联动，`onThemeChange` 订阅（模式同 i18n setLang）。
- `styles.css` 884/934 行 `html[data-theme='b'|'c']` 变量组（霜蓝瓷/夜墨）；A 组为原字面量令牌化零像素差。
- 设置页「外观主题」三 radio（`data-act=set-theme`，`theme-swatch` 色板，桌面/移动共用 bodyHtml）；`binding.ts` `set-theme` case 用 `isTheme` 运行时白名单（同 `isLang` 模式）。
- `index.html` 首帧内联脚本读 `sa.theme` 置 data-theme+theme-color（防首帧闪白）；`main.ts` boot 首步 `initTheme()` 兜底；`onThemeChange`→`localizeShell`+`renderRoute`。
- `apple-mobile-web-app-status-bar-style=black-translucent`：`default` 模式 iOS 按启动时 theme-color 绘状态栏、切换不跟随；translucent 让顶栏 `--glass` 主题玻璃铺进安全区、切换即时生效（054486d 提交说明）。
- 移植边界：外科式仅主题机制——**不含**沙箱的动效/keyframes、.focus-*、.bm-* 书签条、.theme-card 预览卡、boot-splash；`theme.test.ts` 9 例含「无预览卡」断言钉死。

### ④ 项目页 vs PROJECT-REDESIGN 一至四期 —— 主体一致 + 二期 §7 文档超前（P1，已加失效标注）
逐点核对（模型标「证据不足」项已本地补验）：
- 迁移链：`006_project_groups.sql`/`007_drop_empty_items.sql`/`008_backfill_items.sql` 在位；008 注释与四期规格逐字吻合（INSERT OR IGNORE × CROSS JOIN (0,1,2)、007 清→008 补净效果每组 3 行、幂等）。✓
- 组模型 3×3 实项：`domain/ops/project.ts` projectCreate 预插 3 组行 + 9 条空 items，touches = projects:id + 3 组键 + 9 条目键；`shared/views.ts` `Project.groups: ProjectGroup[]` 替换 items[3][5]。✓
- 真删 hardDelete：`binding.ts` delProject = 先 `sync.flush()` 落盘待写 patch → 直发 `POST api/ops [{op:'project.hardDelete'}]` → openConfirm 统一 sheet（v2 §6 要求）→ toast 带撤销 → 回列表页（v3 用户指令，代码注释在案）。✓
- 左滑手势：`ui/mobile.ts` 137-186 行状态机——`.prow-wrap .prow`（列表行→归档按钮）与 `.pd-rowwrap .bullet`（详情行→移组/删除按钮）；`dx<-6` 起位移、封顶 -124px、`dx<-56` 落定 `.swiped`、纵向主导即时取消、打开态点行先收起（capture click stopPropagation）；v3 归档行左滑出红色「删除」（project.ts rowHtml 注释）。一期「左滑行=归档」+ 二期「行左滑=移组/删除」均落地。✓
- 进度规则（v2 §4 + v4 保留口径）：列表行 `filledCount>0` 才显示进度与环（project.ts 121-136）；详情 band 用 `written`（text.trim()≠''）过滤、`bandTotal===0` 整段隐藏、done 实心/lit 描边；`checkAllDone` = 已写入条目全勾（done>0 && done===flat.length，flat 已过滤空文本）。cad598b 的 pitem 输入 700ms 防抖补 rerender 在 binding.ts 997-1000。✓
- 导航顺序（d915ccd）：桌面侧栏 day,month,yearly,project,cards,review,calendar（main.ts 90-96），移动 tab bar day,month,yearly,project,more（151-155）——日/月/年相邻、项目其后。✓
- **二期 §7 长按多选修复 = 文档超前**：`a1a9613` [Project-v3] 已整体移除长按多选（wireMobileView 长按监听、mobileUi.multi、itemRow 复选框、multiBar 悬浮卡、binding 三个 multi-* case、相关样式、mlongpress.test.ts 5 例、project-view 2 例、i18n 2 key）。现存唯一长按 = 优先级徽章 500ms→A/B/C 三选（binding.ts 922-948），且其 touchmove 为「任何移动即取消」——不能拿已删除的多选锚点条款判它违规。已在二期 §7 加失效标注。

### ⑤ i18n —— 文档过时（P2，已补写 06 §12）
- 实测：zh/zhtw/ja/ko/en/es/fr 七目录各 **297 key 完全对齐**（自写脚本逐 key 比对 + `i18n.test.ts` parity 钉死测试在位）；zh.ts 含 `settings.theme/themeHint` + `theme.paper/frost/night` 五 key（4896b31 新增，值抄沙箱 HEAD）。
- 运行时：`sa.lang` 持久化、`Catalog<typeof zh>` 类型级漏译编译不过、`LANGS` 七项语言自称 label 不翻译、`set-lang` 走 `isLang` 白名单、`onLangChange`→localizeShell+chat.refresh+renderRoute（main.ts 563-567）。
- docs/06 通篇无 i18n 章节、模块清单无 `i18n/` 目录（仅 PROJECT-REDESIGN 顺带提「七目录」）→ 补写。

### ⑥ store/sync 行为 —— 一致（INFO）
逐条：文本 debounceMs=400 / 勾选评分 0（binding 992 vs 1029）✓；同 coalesceKey 窗口内留最后（sync 73-81）✓；退避 1s→2s→4s…`Math.min(×2,30000)`、网络错/5xx 入队续发 status=offline（115-123）✓；4xx 不重试→error+toast 服务端 message+invalidate 回滚（126-129）✓；visibilitychange(hidden)/pagehide → flush({keepalive:true})（140-144）✓；ownChanges Set 保留最近 200（33-42）✓；SSE `EventSource('api/events')` 相对路径、changeId∈ownChanges 跳过、其余 invalidate、断线 3s 重连（store 150-176）✓；焦点保留 captureFocus/restoreFocus + 聚焦输入框被外来修改时 `.stale-hint` 提示（main 209-245）✓。
沙箱机制零混入：grep 全 web/src+shared/src，`mutationId` 0 命中、`outbox` 0 命中；401 语义 = api.ts 派发 `agenda:unauthorized` → main 切登录页，sync 对该批直接 return 放弃（**无**沙箱式「401 暂停队列」）。docs/06 无超前记载，无需改；已在 06 §3 补一句 401 专支说明（模型建议）。

### ⑦ api.ts 端点使用 vs docs/04 —— 文档过时（P1，已补写 04）
前端端点全集 23 个（login/me/logout/ops/days×2/months/years/projects×3/calendar-marks/changes×2/undo/agent×7/events）。代码在用而 docs/04 §3 未记载 5 处，全部经 server 源码证实存在（`routes/read.ts:72`、`routes/agent.ts:79`）：
1. `GET /api/projects?archived=1`（归档组，[Project-redesign p2]）→ 已补。
2. `POST /api/agent/conversations/:id/archive`（「＋新对话」归档旧会话，7 天可读）→ 已补。
3. `GET /api/agent/conversations/:id` 响应实含 `archived: boolean`（shared/views.ts ConversationDetail）→ 已补。
4. `GET /api/agent/status` 响应实含 `name`（persona 名，chat.ts applyChatTitle 消费）→ 已补。
5. `GET /api/projects/:id` 文档写 `items: ProjectItem[3][5]`，v2 起实为 `groups: ProjectGroup[]` + `archived?`——**P1 级误导**（消费端按旧形状会写挂），已按 PROJECT-REDESIGN 二期 §1 落点改写。
其余端点（含 changes?limit/before、undo force）与 docs/04 形状一致；CSRF 头/same-origin/401 事件与 01 §5、06 §3 一致。

## 补充发现

- **S1 GHOST_MIN（P2，已改 06 §5）**：docs 写 wish/travel/shopping=6、movie=7；代码全为 3（`[UI-tweak]` 注释：电影与三清单初始占位下调）。以代码为准。
- **S2 模块清单（P2，已改 06 §1）**：缺 `theme.ts`、`i18n/`、`views/settings.ts`、`ui/{confirm,mcalendar,mobile,projstate}.ts`。
- **S3 Route/boot/外壳（P2，已改 06 §2）**：Route view 联合缺 `settings`；boot 首步缺 `initTheme()`；nav-foot 缺「设置」；移动外壳（tab bar/m-topbar/FAB/more sheet/滑动切页）整体未记载。
- **S4 代码缺陷（P2，只报告未改）**：`shared/src/limits.ts:38-40` 仍导出 `PROJECT_ITEM_GRPS=3`、`PROJECT_ITEM_IDX_PER_GRP=5`，注释「项目条目：3 组 × 5 个圆点」——v2 已废止 3×5 模型（PROJECT-REDESIGN 二期 §1「不变量 3 自 v6 起废止」），全仓源码零引用（仅 shared/dist 残留）。属死常量+过时注释，无运行时影响；建议后续单独提交删除该两常量（需确认无外部消费方）。
- **未列项核验无异常**：docs/06 §6 day 周条 `store.days(sun,sat)`+TZ 高亮（day.ts 26-37 + store.nowHour）✓；calendar marks 范围取 `CALENDAR_YEARS=[2026,2027,2028]`（=文档 2026-01-01→2028-12-31）✓；review 三计数取 `YearView.stats`、tooltip=cityList ✓；login 401/429 文案、无注册入口 ✓；chat 提案五状态含 stale、apply→invalidate→goDay(flashHours) ✓；embed 模式 chat 默认收起 ✓。

## 本次文档改动清单（均带 [SolAudit-B] 注释）

1. `docs/06-web-frontend.md`：§1 模块清单补齐；§2 Route/boot/导航顺序；§3 401 专支一句；§4 映射表 13 行字段/coalesceKey 实况化 + project.group 行 + pitem 3×5 放开注记；§5 GHOST_MIN 值；§6 project 行「删除项目」改 hardDelete 实况；新增 §11 主题体系、§12 多语言、§13 移动端外壳（移植原则段补 prototype→现网差异一句）。
2. `docs/04-http-api.md`：projects `archived=1` 参数与 `?` 形状、conversations/:id `archived` 字段、archive 端点行、agent/status `name` 字段、projects/:id 响应 `groups` 替换 `items[3][5]`。
3. `docs/PROJECT-REDESIGN.md`：二期 §7 加失效标注（v3 a1a9613 移除；现存长按仅优先级三选）。
4. 新增本文件。

## 结论

前端实现与文档总体健康：写入协议（sync/store/binding）与 docs/06 逐条吻合，项目页一至四期规格全部落地且四期终态一致，主题/i18n 是「代码先行、文档欠账」的两大块（本次已补），docs/04 有 5 处端点/形状欠账（本次已补，其中 projects/:id 形状为 P1 级）。未发现代码违反文档的 P0/P1 缺陷；P2 一项（limits 死常量）按红线只报告。
