# 03 · 写操作协议（Op）、变更日志与撤销

所有业务数据写入都通过 `applyOps(ctx, ops, meta)` 完成（D4）。包括网页上的手动编辑、网站 agent 的提案、dsh 插件。撤销走 `undoChange`（§8）：独立事务里 `restoreRow` 恢复快照并直接写 `source='undo'` 的 change，不经过 applyOps。  <!-- [SolAudit-A 2026-11-10] --> 依据：server/src/domain/undo.ts。Op 的定义放在 `shared/src/ops.ts`，用 zod 声明，并导出类型 `Op`。

## 1. Op 列表

字段后面的 `?` 表示 patch 时可省略。所有字符串都受 `02 §2` 的长度约束。清单共 **34 个 Op**（原 26 个 + [Project-v2/v4] 新增 6 个项目 Op + [MonthUx 需求⑤] `habit.add`/`habit.delete` 2 个）。  <!-- [SolAudit-A 2026-11-10] -->

```ts
type Op =
  // —— 日计划 ——
  | { op: 'slot.set';   date: string; hour: number; text: string }           // text 规范化后为空 = 删除
  | { op: 'slot.clear'; date: string; hour: number }
  | { op: 'slot.move';  date: string; hour: number; toDate: string; toHour: number;
      onConflict?: 'fail' | 'overwrite' | 'swap' }                           // 默认 'fail'
  | { op: 'day.patch';  date: string; grid?: string; summary?: string;
      mood?: number | null; weather?: number | null }
  // —— 月计划 ——
  | { op: 'month.patch'; month: string; rate?: number;
      income?: string; expense?: string; balance?: string; saving?: string }
  | { op: 'todo.add';    id?: string; month: string; text: string; done?: boolean; after?: string | null }
  | { op: 'todo.patch';  id: string; text?: string; done?: boolean; month?: string }
  | { op: 'todo.delete'; id: string }
  | { op: 'todo.move';   id: string; after: string | null }                 // 移到某条之后；null = 移到最前
  | { op: 'habit.patch'; month: string; idx: 0..3; name?: string }        // [MonthUx] 槽位放宽（原 0|1）
  | { op: 'habit.check'; month: string; idx: 0..3; day: number; checked: boolean }
  | { op: 'habit.add';   month: string; name?: string; after?: number | null } // [MonthUx⑤/fixR2] append 取 0..3 最小空闲槽；null 插最前；n 插第 n 张后；上限 4 张
  | { op: 'habit.delete'; month: string; idx: 0..3 }                       // [MonthUx⑤] 删卡不重排（允许空洞）
  // —— 年度 ——
  | { op: 'year.patch'; year: number; planRate?: number; notes?: string;
      sentence?: string; moments?: string; momentsRate?: number }
  | { op: 'list.add';    id?: string; year: number; list: 'wish' | 'travel' | 'shopping';
      text?: string; city?: string; done?: boolean; after?: string | null }
  | { op: 'list.patch';  id: string; text?: string; city?: string; done?: boolean }
  | { op: 'list.delete'; id: string }
  | { op: 'list.move';   id: string; after: string | null }
  | { op: 'reading.add';    id?: string; year: number; title?: string; author?: string;
      rate?: number; note?: string; after?: string | null }
  | { op: 'reading.patch';  id: string; title?: string; author?: string; rate?: number; note?: string }
  | { op: 'reading.delete'; id: string }
  | { op: 'movie.add';    id?: string; year: number; title?: string; released?: string;
      rate?: number; note?: string; after?: string | null }                   // released/note：迁移 005（dbe0185/7863ea5）
  | { op: 'movie.patch';  id: string; title?: string; released?: string; rate?: number; note?: string }
  | { op: 'movie.delete'; id: string }
  // —— 项目 ——
  | { op: 'project.create'; id?: string; title?: string; priority?: 'A' | 'B' | 'C'; date?: string | null }
  | { op: 'project.patch';  id: string; title?: string; priority?: 'A' | 'B' | 'C';
      date?: string | null; mood?: number | null; goals?: string; summary?: string; weekMask?: number }
  | { op: 'project.delete'; id: string }                                     // 软删除（归档）
  | { op: 'project.unarchive'; id: string }                                  // 归档恢复（c4fb8fe）
  | { op: 'project.item';   projectId: string; grp: number; idx: number;    // [v2] grp/idx 放开 3×5，仅非负；行必须已存在
      text?: string; done?: boolean }
  | { op: 'project.hardDelete'; id: string }                                 // [v2] 物理删（FK 级联条目/组，快照可撤销）
  | { op: 'project.group.add'; projectId: string }                           // [v2] 新组 grp=max+1
  | { op: 'project.group'; projectId: string; grp: number; title: string }   // [v2] 组小标题
  | { op: 'project.item.add'; projectId: string; grp: number; text?: string; done?: boolean }  // [v2] 组内追加 idx=max+1
  | { op: 'project.item.remove'; projectId: string; grp: number; idx: number }                 // [v2] 删行不重排，允许空洞
```

[SolAudit-C 2026-11-10：上表现势共 **32 种 Op**（以 `shared/src/ops.ts` OpSchema 为准）。原表 26 种：项目改版二期（0e5d59d，PROJECT-REDESIGN §二期增补）新增 5 种（hardDelete / group.add / group / item.add / item.remove）+ p2 归档新增 1 种（unarchive，c4fb8fe），movie 两行补 released/note（005），project.item 的 grp/idx 由 `0|1|2 / 0..4` 放开为非负整数。]

zod 层面的约束：

- `date` 匹配 `/^\d{4}-\d{2}-\d{2}$/`，并且是合法日期（2 月 30 日要拒绝）。`month` 匹配 `/^\d{4}-\d{2}$/`。年份 ∈ [1970, 2100]。
- patch 类 Op 至少要带一个可选字段，否则校验失败（`ValidationError: empty patch`）。
- `id` 可选时，如果客户端提供，必须是 UUID 格式。服务端没收到 id 就用 `randomUUID()` 生成。
- 整个 Op 数组的长度 ∈ [1, `MAX_OPS_PER_CHANGE`]。

## 2. 每个 Op 的语义

`touches(op, tx)` 返回这个 Op 会读写的 EntityKey 列表，`applyOne(op, tx, now)` 执行写入。两者都在同一个事务里运行。

| Op | touches | 行为与错误 |
| --- | --- | --- |
| `slot.set` | `slots:d/h` | 规范化后非空就 upsert，为空就 delete |
| `slot.clear` | `slots:d/h` | 删除这一行；行不存在不报错，不产生 diff |
| `slot.move` | 源和目标两个 slot | 源不存在：`NotFound`。目标被占用时：`fail` 报 `Conflict`（`details` 带目标的现有文本）；`overwrite` 覆盖目标并删除源；`swap` 交换两格。源和目标相同：`ValidationError` |
| `day.patch` | `days:d` | upsert，只覆盖传入的字段 |
| `month.patch` | `months:m` | upsert |
| `todo.add` | `todos:id` | `position` 由 `after` 计算（见 §5）。id 已存在：`Conflict` |
| `todo.patch` / `.delete` / `.move` | `todos:id` | id 不存在：`NotFound` |
| `habit.patch` | `habits:m/i` | upsert；`i` ∈ [MonthUx] 0..3 |
| `habit.check` | `habits:m/i` | upsert；`day` 必须 ∈ [1, 当月天数]；从 `checked` 集合里加入或移除这一天 |
| `habit.add` | `habits:m/new` + 移位卡 | [MonthUx-fixR2] 有界确定落位：append 取 0..3 最小空闲槽（优先填空洞，不动老行）；`after` 插位尾槽空闲时后缀自然 +1、尾槽占用（max=3）时全月压缩重排到 0..n——结果恒在 0..3，任何路径不越 CHECK 不 500。变化槽位（旧+新+落点+空洞）全部进写前快照，undo 精确还原原槽与原数据；真满 4 张：`ValidationError` 400；`after` 指向不存在的卡：`NotFound` |
| `habit.delete` | `habits:m/i` | [MonthUx 需求⑤] 物理删行，不重排；行不存在：`NotFound` |
| `year.patch` | `years:y` | upsert |
| `list.*` / `reading.*` / `movie.*` | 对应实体 | 和 todo 相同 |
| `project.create` | `projects:id` + 3 个 `project_groups:id/g` + 9 个 `project_items:id/g/i` | 插入项目行 + 3 组 + 每组 3 条空条目（[Project-v4] 6a1e630 恢复实项基线；原 15 个空条目 3×5 已随 v2 组模型放开废止）。`position` 取 max+1 |
| `project.patch` | `projects:id` | 项目已软删除：`NotFound` |
| `project.delete` | `projects:id` | 设置 `deleted_at = now`（归档）。条目行不动 |
| `project.unarchive` | `projects:id` | 清 `deleted_at` 恢复（c4fb8fe） |
| `project.item` | `project_items:id/g/i` | 更新**已存在**行的文本/完成状态。行不存在：`NotFound`（建行走 item.add）。[v2] grp/idx 不限 3×5 |
| `project.hardDelete` | `projects:id` + 全部条目行 + 全部组行 | [v2] `DELETE FROM projects`，FK 级联删子表；快照整案可撤销（0e5d59d） |
| `project.group.add` / `project.group` | `project_groups:id/g` | [v2] 新组 grp=max+1 / 组小标题；组行不存在：`NotFound` |
| `project.item.add` / `project.item.remove` | `project_items:id/g/新idx` 等 | [v2] 组内追加 idx=max+1 / 删行不重排（允许 idx 空洞，UI 升序跳过） |

## 3. `applyOps` 的流程

```
applyOps(ctx, ops, meta: { userId, sessionId, source, summary?, proposalId?, coalesceKey? })
  1. OpsSchema.parse(ops)                        → 失败抛 ValidationError（400）
  2. BEGIN IMMEDIATE
  3. keys  = 去重 flatMap(touches)
     before = Object.fromEntries(keys.map(k => [k, readRow(k)]))       // 写前快照（null = 不存在）
  4. for op of ops: applyOne(op, tx, now)          → 任何一个抛错就 ROLLBACK，整体失败
  5. after = keys.map(readRow)；去掉 before 和 after 指纹相同的键（无效写）
     如果剩下的键为空：COMMIT，返回 { changeId: null, noop: true }
  6. 合并判断（§4）：命中就 UPDATE 已有 change，否则 INSERT 新 change
  7. COMMIT
  8. 非 noop 时提交后 events.publish({ type: 'change', changeId, scopes, source, originSession: meta.sessionId })
  9. return { changeId, noop, scopes, summary, created: { [临时序号]: id } , preview: OpPreview[] }  <!-- [SolAudit-A 2026-11-10] --> 依据：domain/apply.ts
```

- `scopes` 由实体键推出：`slots:d/*` 和 `days:d` 推出 `day:d` 与 `month:d[0..7]`；`todos`、`habits`、`months` 推出 `month:m`；`years` 和年度清单推出 `year:y`；项目推出 `project:id` 与 `projects`。
- 事务用 `BEGIN IMMEDIATE`，配合 `busy_timeout=5000`。

## 4. 合并（coalesce）

网页上逐字输入会产生大量 Op，不能每次按键都记一条 change。规则如下：

- 只有满足 `source='web'` 且 `meta.coalesceKey` 存在时才考虑合并。`coalesceKey` 由前端给出，等于这次写入涉及的单个实体字段，例如 `slots:2026-11-09/9` 或 `days:2026-11-09#summary`。
- 如果「同一 session 的最近一条 change」满足以下全部条件，就把这次写入合并进去：`coalesceKey` 相同、`updated_at` 距今不超过 **60 秒**、尚未被撤销。合并时 `ops` 追加，`before` **保留原值**，`after_fp` 刷新，`updated_at` 刷新，`summary` 重新生成。
- 合并后的效果是：撤销会一次退回到这一段输入开始之前的状态。

## 5. 位置计算

`positionAfter(table, scopeWhere, afterId)`：

- `afterId === undefined`：返回同一 scope 下 `max(position) + 1`，空表时返回 `1`。
- `afterId === null`：返回 `min(position) - 1`。
- 其它情况：设 a 为 afterId 那一行的 position，b 为下一行的 position（不存在时取 a + 2），返回 `(a + b) / 2`。如果 `b - a < 1e-9`，先把这个 scope 内的所有行按顺序重排成 1, 2, 3…（重排的行也计入 touches），再重新计算。

## 6. summary 文案

`summarize(ops, previews)` 生成一句中文摘要（依据：domain/summarize.ts  <!-- [SolAudit-A 2026-11-10] -->），用于活动列表和插件的返回值，最长 120 字：

- 只有一个 Op 时，示例：「11/10 15:00 新增：和导师开会」「11/9 9:00 → 10:00：组会」「删除 11/11 10:00：牙医预约」「11 月待办：+ 买打印纸」「项目《论文投稿》：Priority A」。
- 有多个 Op 时：取第一个 Op 的摘要，后面加「等 N 项」。
- 网页合并写入时：「编辑 11/9 今日小结」这类字段级的描述。

## 7. OpPreview（diff）

`previewOps(ctx, ops)` 先校验 Op 并为缺省 id 预分配 uuid，再在只读事务里模拟执行（BEGIN 后逐 Op preview→apply 再 ROLLBACK，后一个 Op 的 preview 能看到前一个的模拟写入），为每个 Op 产出：  <!-- [SolAudit-A 2026-11-10] --> 依据：domain/preview.ts

```ts
type OpPreview = {
  kind: 'add' | 'mod' | 'del' | 'move' | 'todo'   // 对应 prototype 提案卡片上的标签
  label: string          // 如 '11/10 周二（明天） 15:00'
  before?: string        // 旧值（删除线显示）
  after?: string         // 新值
  warn?: string          // 如 '将覆盖：写论文 Section 3'
}
```

提案（07）和 dsh 的 `agenda_apply` 返回值都用这个结构。

## 8. 撤销

`undoChange(ctx, changeId, meta: { userId, role, sessionId?, force?: boolean })`：  <!-- [SolAudit-A 2026-11-10] --> 依据：domain/undo.ts

1. 读出这条 change。不存在：`NotFound`。已有 `undone_by`：`Conflict('already undone')`。agent 角色只能撤销 `user_id` 是自己的 change：`Forbidden`。
2. `BEGIN IMMEDIATE`。对 `before` 里的每个键计算当前指纹，和 `after_fp` 比较。有不一致的键，并且 `force` 不为真：ROLLBACK，返回 `UndoConflict`（409），`details.keys` 列出不一致的键和它们当前的值摘要。
3. 对每个键执行 `restoreRow(key, beforeRow)`：beforeRow 是 null 就 DELETE；否则按完整行 `INSERT OR REPLACE`。`updated_at` 设为 now。
4. 用同一个快照机制写一条新 change：`source='undo'`、`undo_of=原 id`、`summary='撤销：' + 原 summary`。这样撤销本身也能再撤销。
5. 回填原 change 的 `undone_by`。如果原 change 关联了提案，把提案状态改为 `undone`。
6. COMMIT，然后 publish。

`restoreRow` 按 EntityKey 前缀分派到各表的 `upsertFullRow` / `deleteByPk`。实现放在 `server/src/domain/rows.ts`，用一张表元数据（表名、主键列、列清单）驱动，不为每张表单独手写。

<!-- [SolAudit-A 2026-11-10] --> 补注（依据 domain/undo.ts）：变更列表/详情的 `undoable`（undone_by 为空、before ≠ '{}'、at 距今 ≤30 天）是展示层判定；`undoChange` 本身只检查 undone_by、角色权限与指纹冲突，不做 30 天窗口检查。
