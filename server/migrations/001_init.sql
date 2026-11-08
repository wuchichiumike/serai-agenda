-- 001_init.sql · SerAI Agenda 初始 schema（docs/02 §1，逐字对应）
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
  idx         INTEGER NOT NULL CHECK (idx IN (0,1)),  -- 每月固定两个 Habit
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

INSERT INTO meta(key, value) VALUES ('schema_version', '1')
  ON CONFLICT(key) DO NOTHING;
