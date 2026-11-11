/**
 * 读视图与响应体的 TS 类型（docs/04 §3、docs/03 §7）。
 * 服务端 query/* 返回这些结构；前端与 dsh 插件按这些类型消费。
 */

import type { Op } from './ops.js';

// —— 实体行（读视图内嵌的形态；布尔已转为 JS boolean，蛇形列已转驼峰）——

export type Todo = {
  id: string;
  month: string; // YYYY-MM
  text: string;
  done: boolean;
  position: number;
};

export type Habit = {
  month: string;
  /** [MonthUx] 卡片槽位 0..3（HABIT_IDX_MAX）；删卡允许空洞 */
  idx: number;
  name: string;
  /** 勾选的日（1..31），去重升序 */
  checked: number[];
};

export type ListItem = {
  id: string;
  year: number;
  list: 'wish' | 'travel' | 'shopping';
  /** wish/shopping 的内容；travel 时为「做的事」 */
  text: string;
  /** 只有 travel 使用 */
  city: string;
  /** travel：已去过 */
  done: boolean;
  position: number;
};

export type Reading = {
  id: string;
  year: number;
  title: string;
  author: string;
  rate: number; // 0..5，0 = 未评
  note: string;
  position: number;
};

export type Movie = {
  id: string;
  year: number;
  title: string;
  released: string;
  rate: number;
  note: string;
  position: number;
};

export type ProjectItem = {
  /** [Project-v2] 组模型放开：grp/idx 不再限 3×5，允许空洞 */
  grp: number;
  idx: number;
  text: string;
  done: boolean;
};

/** [Project-v2] 组行（project_groups）+ 组内真实条目（按 idx 升序，空洞跳过） */
export type ProjectGroup = {
  grp: number;
  title: string;
  items: ProjectItem[];
};

// —— 日计划 ——

export type DayView = {
  date: string; // YYYY-MM-DD
  grid: string;
  summary: string;
  mood: number | null;
  weather: number | null;
  /** hour(5..24 的整数键) → 文本；只含非空格子 */
  slots: Record<string, string>;
};

/** 周条 / 月格用的精简日数据 */
export type DayBrief = {
  date: string;
  /** [hour, text][]，按 hour 升序 */
  slots: [number, string][];
  hasContent: boolean;
};

// —— 月计划 ——

export type MonthMoney = {
  income: string;
  expense: string;
  balance: string;
  saving: string;
};

export type MonthView = {
  month: string; // YYYY-MM
  rate: number;
  money: MonthMoney;
  todos: Todo[]; // 按 position 升序（[MonthUx] 服务端物化至少 3 条真实行，不再前端补虚）
  /**
   * [MonthUx-fixR3] 动态习惯卡片（0..4 张，按 idx 升序、允许空洞，可增删）；
   * 预设的 1 张 = seed 物化的 idx0 真实行，读取层零合成（全删后 0 张）。
   */
  habits: Habit[];
  /** 覆盖 42 格网格（周日起始）完整区间的日数据，按日期升序 */
  days: DayBrief[];
};

// —— 年度 ——

export type ProjectBrief = {
  id: string;
  title: string;
  priority: 'A' | 'B' | 'C';
  date: string | null;
  /** 已勾选条目数 */
  doneCount: number;
  /** 非空文本条目数 */
  filledCount: number;
};

export type Project = {
  id: string;
  title: string;
  priority: 'A' | 'B' | 'C';
  date: string | null;
  mood: number | null;
  goals: string;
  summary: string;
  /** bit0 = 周日 … bit6 = 周六 */
  weekMask: number;
  position: number;
  /** [Project-v2] 组数不限：groups 按 grp 升序，每组 items 按 idx 升序 */
  groups: ProjectGroup[];
  /** [Project-redesign p2] 已归档（软删未清除）；活跃项目省略此字段 */
  archived?: boolean;
};

/** This Year 只读统计（docs/02 §4，D15；docs/05 stats.ts） */
export type YearStats = {
  /** 有非空标题的书数 */
  books: number;
  /** 有非空标题的影片数 */
  movies: number;
  /** 已去过、trim 去重后的城市数 */
  cities: number;
  /** 同上，城市列表 */
  cityList: string[];
  /** 心愿清单已实现条数 */
  wishDone: number;
  /** 心愿清单非空条数 */
  wishFilled: number;
};

export type YearView = {
  year: number;
  planRate: number;
  notes: string;
  sentence: string;
  moments: string;
  momentsRate: number;
  wish: ListItem[];
  travel: ListItem[];
  shopping: ListItem[];
  readings: Reading[];
  movies: Movie[];
  stats: YearStats;
};

// —— 搜索 / 年历标记 ——

export type SearchHit = {
  kind: 'slot' | 'todo' | 'list' | 'project' | 'reading' | 'movie';
  date?: string;
  hour?: number;
  id?: string;
  text: string;
  score: number;
};

export type SearchResponse = { hits: SearchHit[] };

export type CalendarMarks = { dates: string[] };

// —— 变更日志与提案 ——

export type ChangeSource = 'web' | 'web-agent' | 'dsh' | 'api' | 'undo';

export type ChangeBrief = {
  id: string;
  /** Unix 毫秒 */
  at: number;
  source: ChangeSource;
  summary: string;
  username: string;
  undoable: boolean;
  undoneBy?: string;
};

export type ChangeDetail = ChangeBrief & {
  ops: Op[];
  preview: OpPreview[];
  /** [P1-4] 写前快照缺失/损坏或重放失败时为 true；preview 为已构造出的部分或空数组 */
  previewUnavailable?: boolean;
};

/** 提案卡片的 diff 行（docs/03 §7） */
export type OpPreview = {
  kind: 'add' | 'mod' | 'del' | 'move' | 'todo';
  /** 如 '11/10 周二（明天） 15:00' */
  label: string;
  /** 旧值（删除线显示） */
  before?: string;
  /** 新值 */
  after?: string;
  /** 如 '将覆盖：写论文 Section 3' */
  warn?: string;
};

export type ProposalView = {
  id: string;
  status: 'pending' | 'applied' | 'discarded' | 'stale' | 'undone';
  preview: OpPreview[];
  changeId?: string;
};

// —— 写入响应 ——

export type ApplyOpsRequest = {
  ops: Op[];
  summary?: string;
  /** 前端逐字输入的合并键，如 'slots:2026-11-09/9'（docs/03 §4） */
  coalesceKey?: string;
  /** true 时只返回 preview，不写入 */
  dryRun?: boolean;
};

export type ApplyOpsResponse = {
  changeId: string | null;
  noop: boolean;
  scopes: string[];
  summary: string;
  /** 临时序号 → 服务端生成的真实 id */
  created: Record<string, string>;
  preview: OpPreview[];
};

export type UndoResponse = { changeId: string; scopes: string[] };

// —— 鉴权与会话 ——

export type Role = 'owner' | 'agent';

export type UserInfo = { username: string; role: Role };

export type MeResponse = {
  user: UserInfo;
  session: { kind: 'cookie' | 'bearer'; expiresAt: number };
  tz: string;
  /** 按 TZ_NAME 计算的今天，YYYY-MM-DD */
  today: string;
};

export type TokenResponse = {
  token: string;
  expiresAt: number;
  user: UserInfo;
};

export type SessionBrief = {
  id: string;
  kind: 'cookie' | 'bearer';
  client: string | null;
  createdAt: number;
  lastSeen: number;
  expiresAt: number;
  ip: string | null;
  userAgent: string | null;
};

// —— 网站 agent 对话 ——

export type ChatMessage = {
  id: string;
  seq: number;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  meta: {
    proposalId?: string;
    viewContext?: { name: string; date: string };
  };
};

export type ConversationBrief = { id: string; title: string; updatedAt: number };

export type ConversationDetail = {
  id: string;
  /** true = 已归档（「开启新对话」归档，7 天内可读，超期物理清理） */
  archived: boolean;
  messages: ChatMessage[];
  proposals: ProposalView[];
};

/** agent 状态。name = persona 名（空串 = 未命名，前端显示默认「日程助手」） */
export type AgentStatus = { mode: 'llm' | 'rules'; model?: string; name: string };

/** SSE 事件（docs/04 §3 消息流） */
export type AgentStreamEvent =
  | { event: 'delta'; data: { text: string } }
  | { event: 'tool'; data: { name: string; status: 'start' | 'done' | 'error' } }
  | { event: 'proposal'; data: ProposalView }
  | { event: 'done'; data: { messageId: string } }
  | { event: 'error'; data: { code: string; message: string } };

/** SSE /api/events 的 change 事件 */
export type ChangeEvent = {
  changeId: string;
  scopes: string[];
  source: ChangeSource;
  originSession: string | null;
};

// —— 其它 ——

export type HealthResponse = { ok: true; version: string; db: 'ok' };

export type ApiErrorCode =
  | 'ValidationError'
  | 'Unauthorized'
  | 'Forbidden'
  | 'NotFound'
  | 'Conflict'
  | 'UndoConflict'
  | 'ProposalStale'
  | 'TooManyAttempts'
  | 'MisdirectedRequest'
  | 'LlmUnavailable'
  | 'Internal';

export type ApiError = {
  error: { code: ApiErrorCode; message: string; details?: Record<string, unknown> };
};

/** 导出：全部业务表（不含 users / sessions / changes），表名 → 行数组 */
export type ExportPayload = {
  exportedAt: number;
  tables: Record<string, unknown[]>;
};
