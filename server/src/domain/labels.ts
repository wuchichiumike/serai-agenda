/**
 * 展示文案的小工具（与 prototype/app.js 的 fmtDate / hourLabel 保持一致）。
 */

import { addDays, parseYmd, weekdayName, ymd } from '@serai-agenda/shared';

/** '11/10 周二（明天）'；diff ∈ {0,1,2,-1} 时加相对日标注（docs/05 summarize.ts） */
export function formatDateLabel(date: string, today: string): string {
  const p = parseYmd(date);
  if (!p) return date;
  const label = `${p.month}/${p.day}`;
  const wd = weekdayName(date);
  let rel = '';
  const t = parseYmd(today);
  if (t) {
    const tMs = Date.UTC(t.year, t.month - 1, t.day);
    const dMs = Date.UTC(p.year, p.month - 1, p.day);
    const diff = Math.round((dMs - tMs) / 86400000);
    const relMap: Record<number, string> = {
      0: '今天',
      1: '明天',
      2: '后天',
      [-1]: '昨天',
    };
    const r = relMap[diff];
    if (r) rel = `（${r}）`;
  }
  return `${label} 周${wd}${rel}`;
}

/** '9:00'（和 prototype 的 hourLabel 一致） */
export function hourLabel(h: number): string {
  return `${h}:00`;
}

/** '2026-11' → '11 月' */
export function monthLabel(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  return m ? `${Number(m[2])} 月` : month;
}

/** '今天' 的日期字符串（用于测试断言的相对日期） */
export function tomorrowOf(today: string): string {
  return addDays(today, 1) ?? today;
}

export { ymd };
