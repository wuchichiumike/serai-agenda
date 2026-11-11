/**
 * 字段长度和数值约束常量（docs/02 §2）。
 * 服务端 zod 校验与前端 maxlength 共用这一组常量。
 */

/** slot 时间粒度：整点槽位 5–24（docs/00 D13） */
export const HOUR_MIN = 5;
export const HOUR_MAX = 24;

/** 短文本：slot.text、todo/list/movie 的 text/title、城市、作者、项目 title、project_item.text、habit.name */
export const LEN_SHORT = 200;

/** 月计划的四个收支字段（自由文本） */
export const LEN_MONEY = 64;

/** 长文本：grid、summary、notes、sentence、moments、goals、reading.note */
export const LEN_LONG = 20000;

/** 所有 ◇ 评分上限，0 = 未评 */
export const RATE_MAX = 5;

/** mood / weather 图标上限（取值 0..ICON_MAX，null = 未选） */
export const ICON_MAX = 4;

/** 年份合法范围（所有年份和日期） */
export const YEAR_MIN = 1970;
export const YEAR_MAX = 2100;

/** 三年年历页（和纸本一致，写死） */
export const CALENDAR_YEARS: readonly number[] = [2026, 2027, 2028];

/** 单次 applyOps 最多包含的 Op 数 */
export const MAX_OPS_PER_CHANGE = 200;

/** [MonthUx-fixR3] 月计划 Habit 卡片上限 4 张（idx 0..HABIT_IDX_MAX）；预设 1 张 = seed 物化的 idx0 真实行（读取层零合成，可增删至 0..4） */
export const HABIT_MAX_CARDS = 4;
/** habit.* Op 的 idx 上限（HABIT_MAX_CARDS - 1） */
export const HABIT_IDX_MAX = HABIT_MAX_CARDS - 1;

/** [MonthUx] 月计划 TO DO 真实行数下限：服务端读取月视图时幂等物化补到此数（docs/03 §2） */
export const TODO_SEED_MIN = 3;

/** 撤销合并窗口：同一 coalesceKey 距上次写入不超过该毫秒数时合并（docs/03 §4） */
export const COALESCE_WINDOW_MS = 60_000;

/** summary 文案最长 120 字（docs/03 §6） */
export const SUMMARY_MAX_LEN = 120;

/** 月格网格固定 42 格（6 周，周日起始） */
export const MONTH_GRID_CELLS = 42;

/**
 * 文本规范化：统一换行符。存储前一律调用。
 * 单行字段额外调用 `normalizeSingleLine`。
 */
export function normalizeText(s: string): string {
  return s.replace(/\r\n?/g, '\n');
}

/** 单行字段规范化：统一换行 → 换行替换为空格 → trim */
export function normalizeSingleLine(s: string): string {
  return normalizeText(s).replace(/\n/g, ' ').trim();
}
