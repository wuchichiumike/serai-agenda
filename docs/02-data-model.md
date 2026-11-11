# 02 · 数据模型（SQLite）

总体约定：

- 日期列一律是 `TEXT`，格式 `YYYY-MM-DD`；月份是 `YYYY-MM`；年份是 `INTEGER`。
- 时间戳是 `INTEGER`，单位为 Unix 毫秒。
- 实体 id 是 `TEXT`，值为 UUIDv4，由客户端或服务端生成。服务端必须接受客户端生成的 id，这样前端可以先乐观插入。
- 列表排序用 `position REAL`。插入到 a、b 之间时取 `(a+b)/2`；追加到末尾时取 `max+1`。
- 「空」的约定：空字符串和 `NULL` 一律规范化成**不存行**或 `NULL`，见各表说明。
- 每张业务表都有 `updated_at`，由 `applyOps` 统一维护。
- 迁移文件位于 `server/migrations/NNN_name.sql`，按序号执行。已执行的版本记在 `meta.schema_version`。[SolAudit-C 2026-11-10：现势共 **8 个迁移**，schema_version=8（doctor 钉死）——`001_init`、`002_proposal_summary`、`003_agent_persona`（persona，16a2d32）、`004_agent_archive`（会话归档，d213d94）、`005_movie_fields`（released/note，7863ea5）、`006_project_groups`（组模型放开，0e5d59d）、`007_drop_empty_items`（清预插空行，b58999d）、`008_backfill_items`（每组补齐 idx0/1/2，6a1e630）。下方 DDL 是 001 的历史快照，后续变更以迁移文件与本节注记为准。]

## 1. DDL（`001_init.sql` 基线）  <!-- [SolAudit-A 2026-11-10] -->

以下 DDL 是 001 的逐字基线；当前净结构 = 001 + 迁移 002–008，见 §1.1。

```sql
PRAGMA foreign_keys = ON;

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- ===== 账号与会话 =====
CREATE TABLE users (
  id          TEXT PRIMARY KEY,
  username    TEXT NOT NULL UNIQUE,
  role        TEXT NOT NULL CHECK (role IN ('owner','agent')),
  pw_hash     TEXT NOT NULL,
  disabled    INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE TABLE sessions (
  id          TEXT PRIMARY KEY,             -- uuid
  token_hash  TEXT NOT NULL UNIQUE,         -- sha256(token) hex
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('cookie','bearer')),
  client      TEXT,                         -- bearer 的客户端标签，如 'dsh'
  created_at  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  ip          TEXT,
  user_agent  TEXT
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE login_failures (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  username    TEXT NOT NULL,
  ip          TEXT NOT NULL,
  at          INTEGER NOT NULL
);
CREATE INDEX login_failures_lookup ON login_failures(username, at);

-- ===== 日计划 =====
CREATE TABLE days (
  date        TEXT PRIMARY KEY,
  grid        TEXT NOT NULL DEFAULT '',     -- 方格区
  summary     TEXT NOT NULL DEFAULT '',     -- 今日小结
  mood        INTEGER CHECK (mood BETWEEN 0 AND 4),     -- NULL = 未选
  weather     INTEGER CHECK (weather BETWEEN 0 AND 4),
  updated_at  INTEGER NOT NULL
);
CREATE TABLE slots (
  date        TEXT NOT NULL,
  hour        INTEGER NOT NULL CHECK (hour BETWEEN 5 AND 24),
  text        TEXT NOT NULL CHECK (length(text) > 0),
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (date, hour)
);
CREATE INDEX slots_text ON slots(text);

-- ===== 月计划 =====
CREATE TABLE months (
  month       TEXT PRIMARY KEY,             -- YYYY-MM
  rate        INTEGER NOT NULL DEFAULT 0 CHECK (rate BETWEEN 0 AND 5),  -- 碎银几两 ◇
  income      TEXT NOT NULL DEFAULT '',     -- 四个收支字段保持自由文本，不做计算
  expense     TEXT NOT NULL DEFAULT '',
  balance     TEXT NOT NULL DEFAULT '',
  saving      TEXT NOT NULL DEFAULT '',
  updated_at  INTEGER NOT NULL
);
CREATE TABLE todos (
  id          TEXT PRIMARY KEY,
  month       TEXT NOT NULL,
  text        TEXT NOT NULL DEFAULT '',
  done        INTEGER NOT NULL DEFAULT 0,
  position    REAL NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX todos_month ON todos(month, position);
CREATE TABLE habits (
  month       TEXT NOT NULL,
  idx         INTEGER NOT NULL CHECK (idx BETWEEN 0 AND 3),  -- [MonthUx 010] 最多 4 张习惯卡（原 CHECK idx IN (0,1) 固定两张）
  name        TEXT NOT NULL DEFAULT '',
  checked     TEXT NOT NULL DEFAULT '[]',   -- JSON 升序整数数组，元素 1..31
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (month, idx)
);

-- ===== 年度 =====
CREATE TABLE years (
  year        INTEGER PRIMARY KEY,
  plan_rate   INTEGER NOT NULL DEFAULT 0 CHECK (plan_rate BETWEEN 0 AND 5),  -- Yearly Plan ◇
  notes       TEXT NOT NULL DEFAULT '',     -- 点阵区
  sentence    TEXT NOT NULL DEFAULT '',     -- This Year · 给今年的一句话
  moments     TEXT NOT NULL DEFAULT '',     -- 难忘的瞬间
  moments_rate INTEGER NOT NULL DEFAULT 0 CHECK (moments_rate BETWEEN 0 AND 5),
  updated_at  INTEGER NOT NULL
);
CREATE TABLE list_items (
  id          TEXT PRIMARY KEY,
  year        INTEGER NOT NULL,
  list        TEXT NOT NULL CHECK (list IN ('wish','travel','shopping')),
  text        TEXT NOT NULL DEFAULT '',     -- wish/shopping 的内容；travel 时为「做的事」
  city        TEXT NOT NULL DEFAULT '',     -- 只有 travel 使用
  done        INTEGER NOT NULL DEFAULT 0,   -- travel：已去过
  position    REAL NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX list_items_year ON list_items(year, list, position);
CREATE TABLE readings (
  id          TEXT PRIMARY KEY,
  year        INTEGER NOT NULL,
  title       TEXT NOT NULL DEFAULT '',
  author      TEXT NOT NULL DEFAULT '',
  rate        INTEGER NOT NULL DEFAULT 0 CHECK (rate BETWEEN 0 AND 5),
  note        TEXT NOT NULL DEFAULT '',
  position    REAL NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX readings_year ON readings(year, position);
CREATE TABLE movies (
  id          TEXT PRIMARY KEY,
  year        INTEGER NOT NULL,
  title       TEXT NOT NULL DEFAULT '',
  rate        INTEGER NOT NULL DEFAULT 0 CHECK (rate BETWEEN 0 AND 5),
  position    REAL NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX movies_year ON movies(year, position);

-- ===== 项目 =====
CREATE TABLE projects (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL DEFAULT '',
  priority    TEXT NOT NULL DEFAULT 'B' CHECK (priority IN ('A','B','C')),
  date        TEXT,                         -- 可空
  mood        INTEGER CHECK (mood BETWEEN 0 AND 4),
  goals       TEXT NOT NULL DEFAULT '',     -- 事项目标
  summary     TEXT NOT NULL DEFAULT '',     -- 事项小结
  week_mask   INTEGER NOT NULL DEFAULT 0 CHECK (week_mask BETWEEN 0 AND 127), -- bit0=周日 … bit6=周六
  position    REAL NOT NULL,
  deleted_at  INTEGER,                      -- 软删除；30 天后由维护任务物理删除
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE TABLE project_items (
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  grp         INTEGER NOT NULL CHECK (grp IN (0,1,2)),   -- 页面显示为 1 / 2 / 3
  idx         INTEGER NOT NULL CHECK (idx BETWEEN 0 AND 4), -- 每组固定 5 个圆点
  text        TEXT NOT NULL DEFAULT '',
  done        INTEGER NOT NULL DEFAULT 0,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (project_id, grp, idx)
);
-- [SolAudit-C] 006 重建本表去掉 grp/idx 两个 CHECK（仅 >=0），并新增 project_groups 表
-- （project_id + grp，title）；上方为 001 历史快照，现势见 §3 不变量 3 注记。

-- ===== 变更日志（撤销与审计） =====
CREATE TABLE changes (
  id          TEXT PRIMARY KEY,             -- uuid
  at          INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,             -- 合并（coalesce）时刷新
  user_id     TEXT NOT NULL REFERENCES users(id),
  session_id  TEXT,
  source      TEXT NOT NULL CHECK (source IN ('web','web-agent','dsh','api','undo')),
  summary     TEXT NOT NULL,                -- 人类可读的一句话，见 03 §6
  ops         TEXT NOT NULL,                -- JSON: Op[]（合并时追加）
  before      TEXT NOT NULL,                -- JSON: Record<EntityKey, Row|null>，写前快照
  after_fp    TEXT NOT NULL,                -- JSON: Record<EntityKey, string>，写后指纹
  scopes      TEXT NOT NULL,                -- JSON: string[]
  undone_by   TEXT REFERENCES changes(id),  -- 被哪条 undo change 撤销
  undo_of     TEXT REFERENCES changes(id),  -- 本条是对哪条的撤销
  proposal_id TEXT                          -- source=web-agent 时关联提案
);
CREATE INDEX changes_at ON changes(at DESC);

-- ===== 网站内置 agent =====
CREATE TABLE agent_conversations (
  id          TEXT PRIMARY KEY,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  title       TEXT NOT NULL DEFAULT ''
);
CREATE TABLE agent_messages (
  id          TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES agent_conversations(id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('user','assistant','tool')),
  content     TEXT NOT NULL,                -- 纯文本；assistant 的 tool_calls 和 tool 结果存成 JSON 字符串
  meta        TEXT NOT NULL DEFAULT '{}',   -- JSON：{ toolCalls?, toolCallId?, proposalId?, viewContext? }
  created_at  INTEGER NOT NULL,
  UNIQUE (conversation_id, seq)
);
CREATE TABLE proposals (
  id          TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES agent_conversations(id) ON DELETE CASCADE,
  message_id  TEXT REFERENCES agent_messages(id),
  ops         TEXT NOT NULL,                -- JSON: Op[]
  preview     TEXT NOT NULL,                -- JSON: OpPreview[]（见 03 §7），给前端渲染 diff 用
  base_fp     TEXT NOT NULL,                -- JSON: Record<EntityKey,string>，提案生成时的指纹
  status      TEXT NOT NULL CHECK (status IN ('pending','applied','discarded','stale','undone')),
  change_id   TEXT REFERENCES changes(id),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
```

`meta` 表的初始行：`('schema_version','1')`、`('created_at',<now>)`（后者由迁移执行器 `db/migrate.ts` 写入）。

### 1.1 净效果（迁移 002–008）  <!-- [SolAudit-A 2026-11-10] --> 依据：server/migrations/002–008、domain/rows.ts TABLES

- 002：`proposals` 加 `summary TEXT NOT NULL DEFAULT ''`。
- 003：新增 `agent_persona(id TEXT PRIMARY KEY CHECK (id='default'), name TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL)`。
- 004：`agent_conversations` 加 `archived_at INTEGER`（可空；非空=已归档）。
- 005：`movies` 加 `released TEXT NOT NULL DEFAULT ''`、`note TEXT NOT NULL DEFAULT ''`。
- 006：新增 `project_groups(project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, grp INTEGER NOT NULL CHECK (grp >= 0), title TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL, PRIMARY KEY (project_id, grp))`；`project_items` 重建，`grp`/`idx` 的 CHECK 放开为 `>= 0`（原 3×5 固定约束仅属 001 历史基线），其余列/默认值/复合主键/级联外键不变；每个现存项目回填组 0/1/2。
- 007：数据迁移，删除 `trim(text)='' AND done=0` 的空条目行。
- 008：数据迁移，为每个现存组补齐 idx 0/1/2 的空条目行（INSERT OR IGNORE，已有行按主键保留）。007→008 净效果 = 每组至少 idx 0/1/2 三行；历史非空条目（如 idx 3/4）保留，行总数可以超过 3。
- 以上迁移未新增显式索引。

## 2. 字段约束（`shared/src/limits.ts`）

服务端用 zod 校验，前端用同一组常量设置 `maxlength`。

| 常量 | 值 | 用于 |
| --- | --- | --- |
| `HOUR_MIN` / `HOUR_MAX` | 5 / 24 | slots.hour |
| `LEN_SHORT` | 200 | slot.text、todo/list/movie 的 text 和 title、城市、作者、movie.released、项目 title、project_item.text、habit.name |  <!-- [SolAudit-A 2026-11-10] --> 依据：shared/src/ops.ts MovieAdd/patch、005 迁移注释
| `LEN_MONEY` | 64 | months 的四个收支字段 |
| `LEN_LONG` | 20000 | grid、summary、notes、sentence、moments、goals、reading.note、movie.note |  <!-- [SolAudit-A 2026-11-10] -->
| `RATE_MAX` | 5 | 所有 ◇ 评分，0 = 未评 |
| `ICON_MAX` | 4 | mood / weather，`null` = 未选 |
| `YEAR_MIN` / `YEAR_MAX` | 1970 / 2100 | 所有年份和日期 |
| `CALENDAR_YEARS` | `[2026, 2027, 2028]` | 三年年历页（和纸本一致，写死） |
| `MAX_OPS_PER_CHANGE` | 200 | 单次 applyOps 最多包含的 Op 数 |
| `HABIT_MAX_CARDS` / `HABIT_IDX_MAX` | 4 / 3 | [MonthUx 需求⑤] 每月习惯卡片上限 4 张，槽位 idx 0..3（原 `HABIT_SLOTS=2` 废止） |
| `TODO_SEED_MIN` | 3 | [MonthUx 需求①] 月计划 TO DO 真实行数下限：读取月视图时幂等物化补到此数（见 §5 注） |
| `COALESCE_WINDOW_MS` | 60000 | 合并窗口毫秒数（03 §4） |
| `SUMMARY_MAX_LEN` | 120 | change summary 最大长度（03 §6） |
| `MONTH_GRID_CELLS` | 42 | 月格网格 6 周（周日起始） |  <!-- [SolAudit-A 2026-11-10] --> 依据：shared/src/limits.ts

文本规范化：存储前做 `normalizeText(s)`，即 `s.replace(/\r\n?/g, '\n')`。单行字段额外做 `.trim()` 和 `.replace(/\n/g, ' ')`。slot 规范化后如果是空字符串，就**删除这一行**，不存空串。

## 3. 不变量

1. `slots` 只存非空文本，hour ∈ [5, 24]。
2. `days`、`months`、`years`、`habits` 行按需创建（upsert），全默认值的行可以存在。读取时，行不存在等价于全默认值。[MonthUx 需求①] 例外：`GET /api/months/:m` 读取时幂等物化——未标记月份（标记走独立 `seeded_months` 表，[MonthUx-fixR3] 不用 months 业务行承载：month.patch/undo 可创建/移除该行业务行，标记会丢）建 months 行（全默认）+ `todos` 补到 `TODO_SEED_MIN` 条空 text 真实行（uuid、position 接续，只补缺口原行不动）+ `habits` 无任何真实行才补 idx0 默认真实行（读取层零合成，[MonthUx-fixR1]）→ 写标记。标记后永不补种（`todo.delete` / `habit.delete` 全删均被尊重）。不写 changes、不发 SSE（docs/00 D4b 边界）。`month.patch` 新建 months 行路径同事务种入并标记（[MonthUx-fixR11] 种入前先查标记：undo 删行后重建的已标记月零种子；种入键进该 change 快照，随 month.patch 可撤销——docs/00 D4b②）。迁移 009（0-todo 月补 3）/ 011（零 habits 月补 idx0）/ 012（建 seeded_months + 全部既有月份补到 ≥3 todos / ≥1 habit + 写标记）。
3. ~~每个 `projects` 行恰好有 15 个 `project_items` 行（3 组 × 5 个）。由 `project.create` 一次性插入，之后只更新、不增删。~~ [SolAudit-C 2026-11-10：此不变量自 v6（006_project_groups）起**废止**，PROJECT-REDESIGN §2 已宣布；现势（Project-v4 6a1e630）为——`project.create` 预插 3 组 × 每组 3 条空条目（9 行 items + 3 行 groups）作为**创建基线**；组数与条目数可增删（group.add / item.add / item.remove），grp/idx 仅要求非负、允许空洞（UI 按 idx 升序跳过空洞渲染）。9 行不是永久总数。]
4. `habits.checked` 是去重后的升序 JSON 数组，元素 ∈ [1, 该月天数]。
5. 已软删除的项目（`deleted_at` 不为空）不出现在任何读视图中，只能通过撤销恢复。
6. `changes` 不删除、只追加：合并窗口内允许 UPDATE 既有记录的合并字段（ops/after_fp/updated_at/summary，03 §4）；撤销时不删除原记录，而是新写一条 `source='undo'` 的 change，并回填原记录的 `undone_by`。  <!-- [SolAudit-A 2026-11-10] --> 依据：domain/apply.ts 合并分支、domain/undo.ts

## 4. 派生数据（不存表）

| 名称 | 计算方式 | 用于 |
| --- | --- | --- |
| `yearStats(year).books` | `readings` 中 `year=? AND trim(title)<>''` 的行数 | This Year |
| `yearStats(year).movies` | `movies` 中 `year=? AND trim(title)<>''` 的行数 | This Year |
| `yearStats(year).cities` | `list_items` 中 `list='travel' AND done=1 AND trim(city)<>''` 的 `DISTINCT trim(city)` 计数，同时返回城市列表 | This Year |
| `dayHasContent(date)` | 该日有任意 slot，或者 `days.grid`/`summary` 非空 | 年历上的小绿点 |
| 心愿「已实现」计数 | `list='wish'` 中非空的条数和其中 `done=1` 的条数 | Yearly Plan 标题旁 |

## 5. 实体键（EntityKey）

撤销快照和指纹都以「实体键」为单位，格式是 `表名:主键`，复合主键用 `/` 连接：

| 表 | EntityKey 示例 |
| --- | --- |
| days | `days:2026-11-09` |
| slots | `slots:2026-11-09/9` |
| months | `months:2026-11` |
| todos | `todos:<uuid>` |
| habits | `habits:2026-11/0` |
| years | `years:2026` |
| list_items / readings / movies | `list_items:<uuid>` 等 |
| projects | `projects:<uuid>` |
| project_items | `project_items:<uuid>/1/3` |
| project_groups | `project_groups:<uuid>/1` |  <!-- [SolAudit-A 2026-11-10] --> 依据：domain/rows.ts TABLES.project_groups
| project_groups | `project_groups:<uuid>/<grp>`（006 新增；hardDelete/create 快照含组行）[SolAudit-C] |

指纹定义：`fp(row) = row === null ? 'absent' : sha1(stableStringify(row 去掉 updated_at))`，取前 16 位十六进制。
