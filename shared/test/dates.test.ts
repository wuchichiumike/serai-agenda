import { describe, expect, it } from 'vitest';
import {
  addDays,
  daysInMonth,
  isValidMonth,
  isValidYmd,
  monthGridRange,
  todayYmd,
  weekdaySundayFirst,
  ym,
  ymd,
} from '../src/dates.js';

describe('date validation', () => {
  it('accepts real dates, rejects impossible ones', () => {
    expect(isValidYmd('2026-11-09')).toBe(true);
    expect(isValidYmd('2028-02-29')).toBe(true); // 2028 闰年
    expect(isValidYmd('2026-02-30')).toBe(false);
    expect(isValidYmd('2026-02-29')).toBe(false); // 2026 平年
    expect(isValidYmd('2026-13-01')).toBe(false);
    expect(isValidYmd('2026-11-9')).toBe(false);
    expect(isValidYmd('1969-01-01')).toBe(false); // YEAR_MIN
    expect(isValidYmd('2101-01-01')).toBe(false); // YEAR_MAX
  });

  it('validates months', () => {
    expect(isValidMonth('2026-11')).toBe(true);
    expect(isValidMonth('2026-00')).toBe(false);
    expect(isValidMonth('2026-13')).toBe(false);
    expect(isValidMonth('2026-11-09')).toBe(false);
  });

  it('daysInMonth', () => {
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2026, 11)).toBe(30);
    expect(daysInMonth(2026, 12)).toBe(31);
  });
});

describe('week starts Sunday (D14)', () => {
  it('2026-11-01 is Sunday', () => {
    expect(weekdaySundayFirst(2026, 11, 1)).toBe(0);
  });
  it('2026-02-01 is Sunday', () => {
    expect(weekdaySundayFirst(2026, 2, 1)).toBe(0);
  });
});

describe('monthGridRange (42 cells, Sunday first)', () => {
  it('2026-11 grid starts on 11-01 (it is a Sunday)', () => {
    const r = monthGridRange('2026-11');
    expect(r).not.toBeNull();
    expect(r!.from).toBe('2026-11-01');
    expect(r!.cells).toHaveLength(42);
    expect(r!.to).toBe('2026-12-12');
    expect(r!.cells[0]).toBe('2026-11-01');
  });

  it('2026-02 grid starts on 02-01 (it is a Sunday)', () => {
    const r = monthGridRange('2026-02');
    expect(r!.from).toBe('2026-02-01');
    expect(r!.cells).toHaveLength(42);
  });

  it('grid start is always Sunday and cells are contiguous', () => {
    for (const m of ['2026-01', '2026-05', '2026-08', '2027-03', '2028-02']) {
      const r = monthGridRange(m)!;
      const p = r.from.split('-').map(Number)!;
      expect(weekdaySundayFirst(p[0]!, p[1]!, p[2]!)).toBe(0);
      for (let i = 1; i < r.cells.length; i++) {
        expect(r.cells[i]).toBe(addDays(r.cells[i - 1]!, 1));
      }
    }
  });

  it('invalid month returns null', () => {
    expect(monthGridRange('2026-13')).toBeNull();
  });
});

describe('ymd / ym / addDays', () => {
  it('formats local fields without timezone shift', () => {
    expect(ymd(new Date(2026, 10, 9))).toBe('2026-11-09');
    expect(ym(new Date(2026, 10, 9))).toBe('2026-11');
  });
  it('addDays crosses month/year boundaries', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDays('2026-02-30', 1)).toBeNull();
  });
});

describe('todayYmd', () => {
  it('computes the local date in the given IANA zone', () => {
    // 2026-11-08T16:30:00Z → Asia/Shanghai 已是 11-09
    expect(todayYmd(Date.UTC(2026, 10, 8, 16, 30), 'Asia/Shanghai')).toBe('2026-11-09');
    expect(todayYmd(Date.UTC(2026, 10, 8, 16, 30), 'UTC')).toBe('2026-11-08');
  });
});
