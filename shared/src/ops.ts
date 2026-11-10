/**
 * 写操作协议 Op 的 zod v4 schema 与 TS 类型（docs/03 §1）。
 *
 * 校验规则：
 * - `date` 匹配 YYYY-MM-DD 且是真实日历日期（2 月 30 日拒绝）；`month` 匹配 YYYY-MM；
 *   年份 ∈ [YEAR_MIN, YEAR_MAX]。
 * - patch 类 Op 必须至少带一个可选字段，否则失败（`empty patch`）。
 * - `id` 客户端提供时必须是 UUID；服务端没收到 id 时自行 randomUUID()。
 * - Op 数组长度 ∈ [1, MAX_OPS_PER_CHANGE]。
 */

import { z } from 'zod';
import {
  HOUR_MAX,
  HOUR_MIN,
  ICON_MAX,
  LEN_LONG,
  LEN_MONEY,
  LEN_SHORT,
  MAX_OPS_PER_CHANGE,
  RATE_MAX,
  HABIT_IDX_MAX,
  YEAR_MAX,
  YEAR_MIN,
} from './limits.js';
import { isValidMonth, isValidYmd } from './dates.js';

// —— 基础字段片段 ——

const DateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'invalid date format' })
  .refine(isValidYmd, { message: 'invalid date' });

const MonthStr = z
  .string()
  .regex(/^\d{4}-\d{2}$/, { message: 'invalid month format' })
  .refine(isValidMonth, { message: 'invalid month' });

const YearNum = z.int().min(YEAR_MIN).max(YEAR_MAX);

const Hour = z.int().min(HOUR_MIN).max(HOUR_MAX);

const Uuid = z.uuid();
const OptUuid = Uuid.optional();
/** 排序锚点：某条之后；null = 移到最前；缺省 = 追加到末尾 */
const AfterRef = z.union([Uuid, z.null()]).optional();

const ShortText = z.string().max(LEN_SHORT);
const MoneyText = z.string().max(LEN_MONEY);
const LongText = z.string().max(LEN_LONG);

const Rate = z.int().min(0).max(RATE_MAX);
const Icon = z.int().min(0).max(ICON_MAX).nullable();
const Bool = z.boolean();
const Priority = z.enum(['A', 'B', 'C']);
const ListKind = z.enum(['wish', 'travel', 'shopping']);
const MoveConflict = z.enum(['fail', 'overwrite', 'swap']);

/** patch 类 Op：除 op 与定位键外，至少带一个可省略字段 */
function nonEmptyPatch(requiredKeys: string[]) {
  return (o: Record<string, unknown>) =>
    Object.keys(o).some((k) => !requiredKeys.includes(k));
}

const emptyPatchMsg = { message: 'empty patch' } as const;

// —— 日计划 ——

export const SlotSetSchema = z.strictObject({
  op: z.literal('slot.set'),
  date: DateStr,
  hour: Hour,
  /** 规范化后为空 = 删除该格 */
  text: ShortText,
});

export const SlotClearSchema = z.strictObject({
  op: z.literal('slot.clear'),
  date: DateStr,
  hour: Hour,
});

export const SlotMoveSchema = z.strictObject({
  op: z.literal('slot.move'),
  date: DateStr,
  hour: Hour,
  toDate: DateStr,
  toHour: Hour,
  /** 默认 'fail' */
  onConflict: MoveConflict.optional(),
});

export const DayPatchSchema = z
  .strictObject({
    op: z.literal('day.patch'),
    date: DateStr,
    grid: LongText.optional(),
    summary: LongText.optional(),
    mood: Icon.optional(),
    weather: Icon.optional(),
  })
  .refine(nonEmptyPatch(['op', 'date']), emptyPatchMsg);

// —— 月计划 ——

export const MonthPatchSchema = z
  .strictObject({
    op: z.literal('month.patch'),
    month: MonthStr,
    rate: Rate.optional(),
    income: MoneyText.optional(),
    expense: MoneyText.optional(),
    balance: MoneyText.optional(),
    saving: MoneyText.optional(),
  })
  .refine(nonEmptyPatch(['op', 'month']), emptyPatchMsg);

export const TodoAddSchema = z.strictObject({
  op: z.literal('todo.add'),
  id: OptUuid,
  month: MonthStr,
  text: ShortText,
  done: Bool.optional(),
  after: AfterRef,
});

export const TodoPatchSchema = z
  .strictObject({
    op: z.literal('todo.patch'),
    id: Uuid,
    text: ShortText.optional(),
    done: Bool.optional(),
    month: MonthStr.optional(),
  })
  .refine(nonEmptyPatch(['op', 'id']), emptyPatchMsg);

export const TodoDeleteSchema = z.strictObject({
  op: z.literal('todo.delete'),
  id: Uuid,
});

export const TodoMoveSchema = z.strictObject({
  op: z.literal('todo.move'),
  id: Uuid,
  /** 移到某条之后；null = 移到最前 */
  after: z.union([Uuid, z.null()]),
});

export const HabitPatchSchema = z
  .strictObject({
    op: z.literal('habit.patch'),
    month: MonthStr,
    /** [MonthUx] 卡片槽位放宽为 0..HABIT_IDX_MAX（0..3） */
    idx: z.int().min(0).max(HABIT_IDX_MAX),
    name: ShortText.optional(),
  })
  .refine(nonEmptyPatch(['op', 'month', 'idx']), emptyPatchMsg);

export const HabitCheckSchema = z.strictObject({
  op: z.literal('habit.check'),
  month: MonthStr,
  /** [MonthUx] 卡片槽位放宽为 0..HABIT_IDX_MAX（0..3） */
  idx: z.int().min(0).max(HABIT_IDX_MAX),
  /** ∈ [1, 当月天数]（当月天数由服务端在 applyOne 校验） */
  day: z.int().min(1).max(31),
  checked: Bool,
});

/**
 * [MonthUx] 新增习惯卡片：服务端 append idx=max+1（after=null 插最前、
 * after=n 插在第 n 张之后，其后卡片整体后移），上限 HABIT_MAX_CARDS 张（超限报错）。
 */
export const HabitAddSchema = z.strictObject({
  op: z.literal('habit.add'),
  month: MonthStr,
  name: ShortText.optional(),
  after: z.union([z.int().min(0).max(HABIT_IDX_MAX), z.null()]).optional(),
});

/** [MonthUx] 删除习惯卡片：删 (month, idx) 真实行，不重排（允许空洞，UI 按 idx 升序渲染） */
export const HabitDeleteSchema = z.strictObject({
  op: z.literal('habit.delete'),
  month: MonthStr,
  idx: z.int().min(0).max(HABIT_IDX_MAX),
});

// —— 年度 ——

export const YearPatchSchema = z
  .strictObject({
    op: z.literal('year.patch'),
    year: YearNum,
    planRate: Rate.optional(),
    notes: LongText.optional(),
    sentence: LongText.optional(),
    moments: LongText.optional(),
    momentsRate: Rate.optional(),
  })
  .refine(nonEmptyPatch(['op', 'year']), emptyPatchMsg);

export const ListAddSchema = z.strictObject({
  op: z.literal('list.add'),
  id: OptUuid,
  year: YearNum,
  list: ListKind,
  text: ShortText.optional(),
  city: ShortText.optional(),
  done: Bool.optional(),
  after: AfterRef,
});

export const ListPatchSchema = z
  .strictObject({
    op: z.literal('list.patch'),
    id: Uuid,
    text: ShortText.optional(),
    city: ShortText.optional(),
    done: Bool.optional(),
  })
  .refine(nonEmptyPatch(['op', 'id']), emptyPatchMsg);

export const ListDeleteSchema = z.strictObject({
  op: z.literal('list.delete'),
  id: Uuid,
});

export const ListMoveSchema = z.strictObject({
  op: z.literal('list.move'),
  id: Uuid,
  after: z.union([Uuid, z.null()]),
});

export const ReadingAddSchema = z.strictObject({
  op: z.literal('reading.add'),
  id: OptUuid,
  year: YearNum,
  title: ShortText.optional(),
  author: ShortText.optional(),
  rate: Rate.optional(),
  note: LongText.optional(),
  after: AfterRef,
});

export const ReadingPatchSchema = z
  .strictObject({
    op: z.literal('reading.patch'),
    id: Uuid,
    title: ShortText.optional(),
    author: ShortText.optional(),
    rate: Rate.optional(),
    note: LongText.optional(),
  })
  .refine(nonEmptyPatch(['op', 'id']), emptyPatchMsg);

export const ReadingDeleteSchema = z.strictObject({
  op: z.literal('reading.delete'),
  id: Uuid,
});

export const MovieAddSchema = z.strictObject({
  op: z.literal('movie.add'),
  id: OptUuid,
  year: YearNum,
  title: ShortText.optional(),
  released: ShortText.optional(),
  rate: Rate.optional(),
  note: LongText.optional(),
  after: AfterRef,
});

export const MoviePatchSchema = z
  .strictObject({
    op: z.literal('movie.patch'),
    id: Uuid,
    title: ShortText.optional(),
    released: ShortText.optional(),
    rate: Rate.optional(),
    note: LongText.optional(),
  })
  .refine(nonEmptyPatch(['op', 'id']), emptyPatchMsg);

export const MovieDeleteSchema = z.strictObject({
  op: z.literal('movie.delete'),
  id: Uuid,
});

// —— 项目 ——

export const ProjectCreateSchema = z.strictObject({
  op: z.literal('project.create'),
  id: OptUuid,
  title: ShortText.optional(),
  priority: Priority.optional(),
  date: z.union([DateStr, z.null()]).optional(),
});

export const ProjectPatchSchema = z
  .strictObject({
    op: z.literal('project.patch'),
    id: Uuid,
    title: ShortText.optional(),
    priority: Priority.optional(),
    date: z.union([DateStr, z.null()]).optional(),
    mood: Icon.optional(),
    goals: LongText.optional(),
    summary: LongText.optional(),
    weekMask: z.int().min(0).max(127).optional(),
  })
  .refine(nonEmptyPatch(['op', 'id']), emptyPatchMsg);

export const ProjectDeleteSchema = z.strictObject({
  op: z.literal('project.delete'),
  id: Uuid,
});

/** [Project-redesign p2] 归档 = 软删；恢复 = 清 deleted_at（docs/PROJECT-REDESIGN §工程边界） */
export const ProjectUnarchiveSchema = z.strictObject({
  op: z.literal('project.unarchive'),
  id: Uuid,
});

export const ProjectItemSchema = z
  .strictObject({
    op: z.literal('project.item'),
    projectId: Uuid,
    /** [Project-v2] 组模型放开：grp/idx 不再限 3×5，行必须已存在（item.add 建行） */
    grp: z.int().min(0),
    idx: z.int().min(0),
    text: ShortText.optional(),
    done: Bool.optional(),
  })
  .refine(nonEmptyPatch(['op', 'projectId', 'grp', 'idx']), emptyPatchMsg);

/** [Project-v2 p1] 真删除：物理删项目行（FK 级联删条目与组），快照可整案撤销 */
export const ProjectHardDeleteSchema = z.strictObject({
  op: z.literal('project.hardDelete'),
  id: Uuid,
});

/** [Project-v2 p1] 新组：grp = max+1，只插组行（条目走 project.item.add） */
export const ProjectGroupAddSchema = z.strictObject({
  op: z.literal('project.group.add'),
  projectId: Uuid,
});

/** [Project-v2 p1] 组小标题（LEN_SHORT）；组行不存在：NotFound */
export const ProjectGroupSchema = z.strictObject({
  op: z.literal('project.group'),
  projectId: Uuid,
  grp: z.int().min(0),
  title: ShortText,
});

/** [Project-v2 p1] 组内追加条目：idx = max+1（允许空洞后接最大值） */
export const ProjectItemAddSchema = z.strictObject({
  op: z.literal('project.item.add'),
  projectId: Uuid,
  grp: z.int().min(0),
  text: ShortText.optional(),
  done: Bool.optional(),
});

/** [Project-v2 p1] 删条目行：不重排，允许 idx 空洞（UI 按 idx 升序渲染） */
export const ProjectItemRemoveSchema = z.strictObject({
  op: z.literal('project.item.remove'),
  projectId: Uuid,
  grp: z.int().min(0),
  idx: z.int().min(0),
});

// —— 汇总 ——

/** 全部 Op（discriminated union，docs/03 §1） */
export const OpSchema = z.discriminatedUnion('op', [
  SlotSetSchema,
  SlotClearSchema,
  SlotMoveSchema,
  DayPatchSchema,
  MonthPatchSchema,
  TodoAddSchema,
  TodoPatchSchema,
  TodoDeleteSchema,
  TodoMoveSchema,
  HabitPatchSchema,
  HabitCheckSchema,
  HabitAddSchema,
  HabitDeleteSchema,
  YearPatchSchema,
  ListAddSchema,
  ListPatchSchema,
  ListDeleteSchema,
  ListMoveSchema,
  ReadingAddSchema,
  ReadingPatchSchema,
  ReadingDeleteSchema,
  MovieAddSchema,
  MoviePatchSchema,
  MovieDeleteSchema,
  ProjectCreateSchema,
  ProjectPatchSchema,
  ProjectDeleteSchema,
  ProjectUnarchiveSchema,
  ProjectItemSchema,
  ProjectHardDeleteSchema,
  ProjectGroupAddSchema,
  ProjectGroupSchema,
  ProjectItemAddSchema,
  ProjectItemRemoveSchema,
]);

/** 一次 applyOps 提交的 Op 数组：长度 ∈ [1, MAX_OPS_PER_CHANGE] */
export const OpsSchema = z.array(OpSchema).min(1).max(MAX_OPS_PER_CHANGE);

export type Op = z.infer<typeof OpSchema>;
export type OpKind = Op['op'];

/** 校验并返回 Op[]；失败抛 zod ZodError（HTTP 层映射为 ValidationError + details.issues） */
export function parseOps(input: unknown): Op[] {
  return OpsSchema.parse(input);
}

/** 校验单个 Op */
export function parseOp(input: unknown): Op {
  return OpSchema.parse(input);
}
