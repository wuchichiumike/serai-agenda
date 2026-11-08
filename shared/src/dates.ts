/**
 * 日期工具（docs/02 约定 + docs/00 D14/D16）。
 *
 * 约定：所有日期都是「本地日期字符串」`YYYY-MM-DD`，月份是 `YYYY-MM`。
 * 这里不使用运行环境时区做换算；需要「今天」时用 `todayYmd(nowMs, tzName)`。
 * 周起始：UI 一律从周日开始（weekday 返回值 0 = 周日 … 6 = 周六）。
 */

import { YEAR_MAX, YEAR_MIN, MONTH_GRID_CELLS } from './limits.js';

export type YmdParts = { year: number; month: number; day: number };

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const YM_RE = /^(\d{4})-(\d{2})$/;

/** 该年是否闰年 */
export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** 每月天数；month 为 1..12 */
export function daysInMonth(year: number, month: number): number {
  const table = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12) return 0;
  if (month === 2 && isLeapYear(year)) return 29;
  return table[month - 1] as number;
}

/** 校验 `YYYY-MM-DD` 字符串：格式 + 真实日历日期（2 月 30 日拒绝）+ 年份范围 */
export function isValidYmd(s: string): boolean {
  const m = YMD_RE.exec(s);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < YEAR_MIN || year > YEAR_MAX) return false;
  if (month < 1 || month > 12) return false;
  return day >= 1 && day <= daysInMonth(year, month);
}

/** 校验 `YYYY-MM` 字符串 + 年份范围 */
export function isValidMonth(s: string): boolean {
  const m = YM_RE.exec(s);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (year < YEAR_MIN || year > YEAR_MAX) return false;
  return month >= 1 && month <= 12;
}

/** 解析 `YYYY-MM-DD`；非法返回 null */
export function parseYmd(s: string): YmdParts | null {
  if (!isValidYmd(s)) return null;
  const m = YMD_RE.exec(s) as RegExpExecArray;
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

/** 解析 `YYYY-MM`；非法返回 null */
export function parseYm(s: string): { year: number; month: number } | null {
  if (!isValidMonth(s)) return null;
  const m = YM_RE.exec(s) as RegExpExecArray;
  return { year: Number(m[1]), month: Number(m[2]) };
}

/** Date → `YYYY-MM-DD`（取 Date 的本地字段，不做时区换算） */
export function ymd(d: Date): string {
  const y = String(d.getFullYear()).padStart(4, '0');
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Date → `YYYY-MM` */
export function ym(d: Date): string {
  return ymd(d).slice(0, 7);
}

/** 组装 `YYYY-MM-DD`；不校验范围，day 溢出按公历进位 */
export function formatYmd(year: number, month: number, day: number): string {
  const d = new Date(Date.UTC(year, month - 1, day));
  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(
    d.getUTCMonth() + 1,
  ).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** 星期几（周日起始）：0 = 周日, 1 = 周一 … 6 = 周六 */
export function weekdaySundayFirst(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/** `YYYY-MM-DD` 加 n 天（n 可为负）；非法输入返回 null */
export function addDays(date: string, n: number): string | null {
  const p = parseYmd(date);
  if (!p) return null;
  return formatYmd(p.year, p.month, p.day + n);
}

/** `YYYY-MM` 加 n 月；非法输入返回 null */
export function addMonths(month: string, n: number): string | null {
  const p = parseYm(month);
  if (!p) return null;
  const total = p.year * 12 + (p.month - 1) + n;
  const year = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return `${String(year).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
}

/** 某月的第一天（`YYYY-MM-01`） */
export function firstOfMonth(month: string): string | null {
  return isValidMonth(month) ? `${month}-01` : null;
}

/** 某月的最后一天 */
export function lastOfMonth(month: string): string | null {
  const p = parseYm(month);
  if (!p) return null;
  return formatYmd(p.year, p.month, daysInMonth(p.year, p.month));
}

/** 月格网格范围：42 格（6 周），从 1 号所在周的周日起，连续 42 天。 */
export type MonthGridRange = {
  /** 网格第一格日期 */
  from: string;
  /** 网格最后一格日期 */
  to: string;
  /** 42 个连续日期（升序） */
  cells: string[];
};

/**
 * 计算 `YYYY-MM` 月视图 42 格网格覆盖的完整区间（周日起始）。
 * 例：2026-11-01 是周日 → from = 2026-11-01；2026-02-01 是周日 → from = 2026-02-01。
 * 非法输入返回 null。
 */
export function monthGridRange(month: string): MonthGridRange | null {
  const p = parseYm(month);
  if (!p) return null;
  const lead = weekdaySundayFirst(p.year, p.month, 1); // 1 号前的空格数（周日为一周首日）
  const from = formatYmd(p.year, p.month, 1 - lead);
  const cells: string[] = [];
  for (let i = 0; i < MONTH_GRID_CELLS; i++) {
    const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number];
    cells.push(formatYmd(fy, fm, fd + i));
  }
  const to = cells[cells.length - 1] as string;
  return { from, to, cells };
}

/**
 * 按 IANA 时区计算「今天」的 `YYYY-MM-DD`（docs/00 D16，供 `/api/auth/me` 与服务端使用）。
 * nowMs 为 Unix 毫秒；tzName 非法时抛 RangeError（由调用方兜底为 UTC）。
 */
export function todayYmd(nowMs: number, tzName: string): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tzName,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  // en-CA 输出 YYYY-MM-DD
  return fmt.format(new Date(nowMs));
}

/** 中文周日起始的星期名：['日','一','二','三','四','五','六'] */
export const WEEKDAY_NAMES_CN: readonly string[] = [
  '日',
  '一',
  '二',
  '三',
  '四',
  '五',
  '六',
];

/** `YYYY-MM-DD` → 星期名（周日起始体系），如 '日'；非法返回 null */
export function weekdayName(date: string): string | null {
  const p = parseYmd(date);
  if (!p) return null;
  return WEEKDAY_NAMES_CN[weekdaySundayFirst(p.year, p.month, p.day)] as string;
}
