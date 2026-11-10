# 项目页改版方案（定稿 · 2026-11-09）

用户已批准实施。设计来源：deepseek/deepseek-flash 初稿 + captain 工程审查修正。
回滚基线：git tag `pre-project-redesign`（实施前 HEAD），DB 备份 `agenda-20261109-173750-manual.db`，bundle `~/Downloads/serai-agenda-backup-20261109-project.bundle`。

## 总体方向
「一页纸」详情 + 索引卡列表。桌面保持左列表右详情两栏（右栏单页纸，正文限宽 720px）；移动全宽单页。

## 列表页
- 顶部粘性分段 `全部 / A / B / C` + 「＋新建」（新建 2 步：底部抽屉填标题 → 保存进详情）
- 分组：逾期 / 本周到期 / 无期限 / 已归档（折叠显示计数）
- 行：标题 + 第二行小字（截止日 · 心情 · 7/15）+ 右侧迷你进度环（前端派生）；周例行项目标 ↻
- 左滑行 = 归档（project.delete 软删，进已归档组）

## 详情页（单页纸五段）
1. 页眉：标题就地编辑；优先级徽章 + 心情 + 截止日同排；徽章点按循环 A→B→C（保留肌肉记忆），长按弹三选
2. 进度带：15 格 + 计数，点格跳到对应清单行
3. 事项目标：默认 3 行折叠；空态灰字「写下目标…」
4. 三组清单：默认展开第一组与所有非空组，其余折叠「组名 · 2/5」；行左滑 = 移组/删除（两条 Op 一次 change 整体可撤销）
5. 事项小结：折叠一行，点击展开
- 吸底星期条：**保持 week_mask 原语义 = 每周例行日设置**（flash 稿误作打卡，已修正）
- 勾条目 1 步不离开页面；15/15 浮出「全部完成，要写小结吗？」
- 完结归档：⋯ 菜单 → 确认 → 卡片飞入已归档，4 秒可撤销气泡

## 工程边界
- 归档复用软删除 deleted_at（30 天物理清除、撤销链已有）；新增 Op `project.unarchive`（清 deleted_at）+ 列表接口带归档项
- 全字段继续走统一 Op 写入：逐字段撤销、SSE、dsh 插件、agent 工具零破坏
- 折叠状态写 localStorage 偏好；新文案全部进 i18n 七目录
- 配色沿用现有设计令牌（--accent sage 等），不引入 flash 稿的赭红/墨蓝三色体系

## 分期
1. 前端重构：详情五段 + 列表索引卡 + 分组（纯前端）
2. 归档语义：project.unarchive Op + 已归档分组 + 左滑（前后端）
3. 手势打磨：左滑归档、长按批量勾选、桌面双栏回归

---

# 二期增补（[Project-v2] · 2026-11-09，用户验收一期后提出的六项改动）

回滚基线：git tag `pre-project-v2`。提交四条：p1 后端 / p2 前端 / p3 弹层 / p4 多选修复。
本节是二期规格落点（docs/02、docs/03 只读不回填，以本节为准）。

## 1. 组模型放开（迁移 006）

- 新表 `project_groups(project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, grp INTEGER NOT NULL CHECK(grp>=0), title TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL, PRIMARY KEY(project_id, grp))`。
- `project_items` 重建去旧 CHECK（`grp IN (0,1,2)` / `idx BETWEEN 0 AND 4`），grp/idx 仅 `CHECK >= 0`；PK 与 FK CASCADE 不变。迁移回填：每个现存项目插组 0/1/2（title 空串 = 前端显示「第N组」）；老项目 15 行数据原样保留。
- **不变量 3（02 §3.3「每项目恰好 15 行」）自 v6 起废止**，替换为：条目行数不限、允许 idx 空洞（UI 按 idx 升序渲染，空洞跳过）；组数不限（grp 从 0 连续递增，max+1 追加）。
- `project.create` 改为 **3 组 × 3 条**（9 行 items + 3 行 groups）；组内后续行由 ghost 占位行首次输入（`project.item.add`）或「＋ 添加条目」产生。
- 读视图 `GET /api/projects/:id` 的 `Project.items: ProjectItem[3][5]` 替换为 `Project.groups: [{ grp, title, items: [{ grp, idx, text, done }] }]`（组按 grp 升序、组内按 idx 升序）；`listProjects` 的 doneCount/filledCount SQL 不变，自动兼容。

## 2. 五个新 Op（shared/ops.ts zod + server handler 全套 touches/apply/preview；summarize 中文摘要；undo 走快照天然可逆）

```ts
| { op: 'project.hardDelete'; id: string }                     // 物理删除（见 3）
| { op: 'project.group.add'; projectId: string }               // grp=max+1，只插组行
| { op: 'project.group'; projectId: string; grp: number; title: string }  // 组小标题 LEN_SHORT；组不存在 NotFound
| { op: 'project.item.add'; projectId: string; grp: number; text?: string; done?: boolean }  // idx=max+1 插行；组不存在 NotFound
| { op: 'project.item.remove'; projectId: string; grp: number; idx: number }                 // 删行不重排；行不存在 NotFound
```

- `project.item`（既有）：grp/idx 放开 3×5 限制；语义收紧为**只更新已存在的行**（行不存在 → NotFound，建行走 item.add）。
- `project.create` touches 同步为 projects + 3 组键 + 9 条目键。
- rows.ts TABLES 增 `project_groups`（pk `['project_id','grp']`）；scopesOfKey：`project_groups:*` → `project:<id>` + `projects`；restoreOrder 把 project_groups 与 project_items 同列为子表（父先还原、子后删除）。

## 3. 真删除（project.hardDelete）

- touches = `projects:id` + 该项目**全部** project_items 行 + 全部 project_groups 行；apply = `DELETE FROM projects WHERE id`（FK 级联删子表）。行不存在：NotFound；**未软删也可直接删**（不做前置要求）。
- summarize：「彻底删除项目《X》」（preview kind=del，label 自带「彻底删除」时摘要不再加「删除」前缀）。
- 撤销 = 快照机制整案还原（项目行 + 全部条目 + 全部组；含 15 行老数据的迁移前项目，测试逐行验证）。
- UI：⋯ 菜单两项「完结归档」（project.delete 软删 → 已归档组）/「删除」（hardDelete，统一确认 sheet，文案说明可在「最近修改」撤销；成功 toast 带撤销）。归档组内行 ⋯ 菜单只留「删除」。

## 4. 进度显示规则

- 列表行：`filledCount == 0` 的项目第二行不显示进度（只剩日期·心情），进度环不渲染。
- 详情：无任何真实条目行时进度带整段隐藏；有行后显示，格数 = 真实行总数（done 实心 / 已填未 done 描边 / 空行浅色）。
- 「全部完成写小结」引导判定：`done == 总行数 && 总行数 > 0`（替代固定 15/15）。

## 5. 日期选择器 agenda 化

- `mcalendar.openDayPicker(current, opts?: { onPick?: (d: string) => void })`：传入 onPick 时点日调用回调、不跳路由、关闭 sheet；现有调用方零破坏。
- 项目页日期字段（桌面 + 移动）：`input[type=date]` → 显示当前日期的按钮（无日期显示「选择日期」），点开 `openDayPicker(current || today, { onPick: d → project.patch{date} })`；旁挂「清除日期」小按钮（`project.patch{date:null}`）。

## 6. 项目页弹层统一 agenda 风格

- 新样式族 `.pop-scrim` / `.pop-card`（米纸卡 var(--paper-2)、1px 暖灰描边 var(--line)、现有圆角阴影变量；桌面居中卡片、移动底部弹出 + grabber，同一 DOM 双 CSS）。
- 覆盖：优先级长按三选、移组目标、⋯ 菜单、新建项目输入（内联抽屉 → sheet，标题 + 保存/取消）、多选操作条（底部悬浮卡统一视觉）。
- 项目页全部原生 `confirm()` → `ui/confirm.ts` 统一确认 sheet（标题 + 正文 + 主/次按钮，Promise 语义）；activity 页 UndoConflict force 确认保持现状不扩面。

## 7. 长按多选修复（p4）

- 根因：`wireMobileView` 长按计时器被**任何** touchmove 取消；真机手指静置必产生 1~2px 微抖 → 500ms 长按永不生效。
- 修复：以按下点为锚，位移 >10px 才视为移动并取消；纵向翻页滑动即时取消。happy-dom 钉死测试 5 例（对修复前代码复现为红）。
- **[SolAudit-B] 失效标注（2026-11-10，按代码为准）**：本节所述「长按多选」功能已在三期 [Project-v3]（`a1a9613`）整体移除——wireMobileView 长按进多选监听、mobileUi.multi、itemRow 复选框与 multiBar 悬浮卡、binding multi-* 三 case、相关样式、mlongpress.test.ts（5 例）、project-view 长按多选 describe（2 例）、i18n `project.multiPick/checkN` 全部删除。本节保留仅作历史记录，**不是当前功能**。当前主项目唯一的长按交互 = 优先级徽章长按 500ms 弹 A/B/C 三选（binding.ts touchstart，touchmove 任意移动即取消——本节锚点条款不约束它）。主项目代码从未含沙箱的动效/焦点卡/书签条等「五期」类功能。

## 8. 钉死值更新清单（既有测试合法更新）

- `migration-order.test.ts`：全链 v1→**v6**，pendingMigrationCount 各 +1，新增 006 用例。
- `doctor.test.ts`：`schema_version=6 最新`。
- `op-coverage.test.ts`：27 → **32** 种 Op（+hardDelete / item.add / item.remove / group.add / group）。
- `undo-project-items.test.ts`：15 行 = create(3×3) + item.add 补齐（「undo 不级联删条目」语义不变）。
- `reversibility.test.ts`：project.item 随机池坐标收进 3×3；新 Op 进池；`util.ts` BIZ_TABLES 增 project_groups。
- `shared/test/ops.test.ts`：27 → 32 kinds；`binding.test.ts` pitem grp=9 由非法转合法。
- `web/test/project-view.test.ts`：fixture `items[3][5]` → `groups`；组头部选择器 `pd-group-head` → `pgrp-head`；弹层断言 pop-card DOM。
- `web/e2e/03-project-cities.spec.ts`：删除确认由原生 dialog → `.pop-card .pop-ok` 点击（场景语义保持）。
- i18n 七目录新增 9 key：groupTitlePh / addItem / addGroup / hardDel / hardDelOk / hardDelConfirm / confirmDelTitle / datePick / clearDate。

## 9. 门禁

`pnpm test` **459/459**（422 基线 + 37 新增）· typecheck · lint · build 全绿；无迁移外 server 回归。

# 三期增补（[Project-v3] · 2026-11-09，create 去预插 + ghost 虚行）与四期反转（[Project-v4]）

## 四期（[Project-v4] 用户新指令：虚项改回实项）

- 用户要求：项目详情页每组下的 3 个「虚项」（ghost 占位行）改回「实项」（真实数据行）；
  **保留** v2 fix/p2 的进度规则：未写入内容的条目不显示进度方框（views/project.ts
  band 的 written/bandTotal 过滤与 checkAllDone 已写入判定逐字不动）。
- server：`project.create` 恢复插 3 组 × 3 条空条目行（grp 0..2 × idx 0..2，text '' done 0）
  + 3 组行；touches 恢复 projects:id + 3 组键 + 9 条目键。
- 迁移 008_backfill_items.sql：为每个现存 project_groups 组补齐 idx 0/1/2 空行
  （INSERT OR IGNORE × CROSS JOIN (0,1,2)，updated_at = 迁移执行时刻常量毫秒，与 006 同款写法）。
  已写入的行不受影响；v3 时代建的项目（0 条目）补齐 3 实项；老项目 15 行不变。
  迁移 007 的 DELETE 保留在链里：007 清（trim(text)='' 且 done=0，不限 idx）→ 008 补齐 idx 0/1/2；历史 idx≥3 的非空行保留（组内可 >3 行），idx≥3 的空行删除后不恢复，净效果不是「每组恰好 3 行」。  <!-- [DefectFix-G6 docsync] -->
- web：views/project.ts 删除 ghostRow 渲染（行全部来自真实 items，按 idx 排序，空洞跳过）；
  binding.ts 删除 addGhostPitem 与 pitem ghost 分支（清单 todo/list/reading/movie 的
  ghost 机制不动）；styles.css 删除 .pd-ghostrow / .pt-dot.ghost 三条专属样式。
  「＋ 添加条目」（add-pitem → item.add）与「＋ 添加组」保留。
- dsh-plugin：format.project 的空 text 行过滤本就是「不显示进度」口径，零改动；
  0 条目组渲染用例改为 3 空行场景（输出不变）。
- 钉死值更新：project-v2 create 0→9 行 + 007 用例并入 007+008 链断言 + 008 新用例、
  migration-order 全链 v8 + 008 用例、doctor schema=8、op-coverage item/remove 种子回退、
  reversibility 种子去预 add（保留显式 id）、undo-project-items 15 行回退混合写法、
  read.test 回退 project.item、agent tools get_project 3 空行、plugin format 两用例、
  project-view ghost 用例改「3 实项 + 0 ghost」+ 9 空行→0 格验证、wire.test 删 pitem ghost 用例。
- E2E 03 无项目组 ghost 选择器（唯一「占位行」注释是旅行清单 ghost，机制保留不动；零同步）。
  i18n 无新 key、无删除。
- 门禁：pnpm test 462/462 · typecheck · lint · build 全绿。
