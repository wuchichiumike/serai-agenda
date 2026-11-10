import { describe, expect, it } from 'vitest';
import type { ZodError } from 'zod';
import { OpSchema, OpsSchema, parseOps } from '../src/ops.js';
import { MAX_OPS_PER_CHANGE } from '../src/limits.js';

const UUID_A = '3f2504e0-4f89-41d3-9a0c-42495f2b8a77';
const UUID_B = '11111111-2222-4333-8444-555555555555';

function ok(op: unknown) {
  expect(OpSchema.safeParse(op).success).toBe(true);
}
function bad(op: unknown) {
  expect(OpSchema.safeParse(op).success).toBe(false);
}

describe('Op schema — happy paths (all 34 kinds)', () => {
  it('slot ops', () => {
    ok({ op: 'slot.set', date: '2026-11-09', hour: 15, text: '和导师开会' });
    ok({ op: 'slot.set', date: '2026-11-09', hour: 5, text: '' }); // 空 = 删除
    ok({ op: 'slot.clear', date: '2026-11-09', hour: 24 });
    ok({
      op: 'slot.move',
      date: '2026-11-09',
      hour: 9,
      toDate: '2026-11-10',
      toHour: 10,
      onConflict: 'swap',
    });
  });
  it('day/month ops', () => {
    ok({ op: 'day.patch', date: '2026-11-09', mood: null });
    ok({ op: 'month.patch', month: '2026-11', rate: 3, income: '1200' });
  });
  it('todo ops', () => {
    ok({ op: 'todo.add', month: '2026-11', text: '买打印纸' });
    ok({ op: 'todo.add', id: UUID_A, month: '2026-11', text: 'x', after: null });
    ok({ op: 'todo.patch', id: UUID_A, done: true });
    ok({ op: 'todo.delete', id: UUID_A });
    ok({ op: 'todo.move', id: UUID_A, after: UUID_B });
  });
  it('habit ops', () => {
    ok({ op: 'habit.patch', month: '2026-11', idx: 1, name: '健身' });
    ok({ op: 'habit.check', month: '2026-11', idx: 0, day: 31, checked: true });
    // [MonthUx 需求⑤] 槽位放宽 0..3 + 新 Op
    ok({ op: 'habit.patch', month: '2026-11', idx: 3, name: '早睡' });
    ok({ op: 'habit.check', month: '2026-11', idx: 3, day: 1, checked: false });
    ok({ op: 'habit.add', month: '2026-11' });
    ok({ op: 'habit.add', month: '2026-11', name: '阅读', after: null });
    ok({ op: 'habit.add', month: '2026-11', after: 2 });
    ok({ op: 'habit.delete', month: '2026-11', idx: 2 });
  });
  it('year ops', () => {
    ok({ op: 'year.patch', year: 2026, planRate: 4, notes: '点阵区' });
    ok({ op: 'list.add', year: 2026, list: 'travel', city: '大阪', text: '吃寿司' });
    ok({ op: 'list.patch', id: UUID_A, done: true });
    ok({ op: 'list.delete', id: UUID_A });
    ok({ op: 'list.move', id: UUID_A, after: null });
    ok({ op: 'reading.add', year: 2026, title: '沙丘', author: '赫伯特', rate: 5 });
    ok({ op: 'reading.patch', id: UUID_A, note: '很好看' });
    ok({ op: 'reading.delete', id: UUID_A });
    ok({ op: 'movie.add', year: 2026, title: '沙丘2', rate: 4 });
    ok({ op: 'movie.patch', id: UUID_A, title: 'x', rate: 0 });
    ok({ op: 'movie.delete', id: UUID_A });
  });
  it('project ops', () => {
    ok({ op: 'project.create', title: '论文投稿', priority: 'A', date: null });
    ok({ op: 'project.patch', id: UUID_A, weekMask: 127, mood: 2 });
    ok({ op: 'project.delete', id: UUID_A });
    ok({ op: 'project.unarchive', id: UUID_A });
    ok({
      op: 'project.item',
      projectId: UUID_A,
      grp: 2,
      idx: 4,
      text: '投稿',
      done: true,
    });
  });
});

describe('Op schema — validation rules (03 §1)', () => {
  it('rejects impossible dates (Feb 30)', () => {
    bad({ op: 'slot.set', date: '2026-02-30', hour: 9, text: 'x' });
    bad({ op: 'day.patch', date: '2026-11-9', mood: 1 }); // 格式
    bad({ op: 'slot.set', date: '1900-01-01', hour: 9, text: 'x' }); // 年份范围
  });
  it('rejects hour outside 5..24', () => {
    bad({ op: 'slot.set', date: '2026-11-09', hour: 25, text: 'x' });
    bad({ op: 'slot.set', date: '2026-11-09', hour: 4, text: 'x' });
    bad({ op: 'slot.set', date: '2026-11-09', hour: 9.5, text: 'x' });
  });
  it('rejects out-of-range numeric fields', () => {
    bad({ op: 'month.patch', month: '2026-11', rate: 6 });
    bad({ op: 'day.patch', date: '2026-11-09', mood: 5 });
    bad({ op: 'habit.check', month: '2026-11', idx: 0, day: 0, checked: true });
    bad({ op: 'habit.patch', month: '2026-11', idx: 4, name: 'x' });
    bad({ op: 'habit.add', month: '2026-11', after: 4 });
    bad({ op: 'habit.delete', month: '2026-11', idx: -1 });
    bad({ op: 'project.patch', id: UUID_A, weekMask: 128 });
  });
  it('rejects empty patches', () => {
    bad({ op: 'day.patch', date: '2026-11-09' });
    bad({ op: 'month.patch', month: '2026-11' });
    bad({ op: 'todo.patch', id: UUID_A });
    bad({ op: 'habit.patch', month: '2026-11', idx: 0 });
    bad({ op: 'year.patch', year: 2026 });
    bad({ op: 'list.patch', id: UUID_A });
    bad({ op: 'reading.patch', id: UUID_A });
    bad({ op: 'movie.patch', id: UUID_A });
    bad({ op: 'project.patch', id: UUID_A });
    bad({ op: 'project.item', projectId: UUID_A, grp: 0, idx: 0 });
  });
  it('empty-patch error message mentions empty patch', () => {
    const r = OpSchema.safeParse({ op: 'day.patch', date: '2026-11-09' });
    expect(r.success).toBe(false);
    const issues = (r as { error: ZodError }).error.issues;
    expect(issues.some((i) => i.message === 'empty patch')).toBe(true);
  });
  it('ids must be UUID when provided', () => {
    bad({ op: 'todo.add', id: 'not-a-uuid', month: '2026-11', text: 'x' });
    bad({ op: 'todo.delete', id: '1' });
    bad({ op: 'todo.move', id: UUID_A, after: 'x' });
    ok({ op: 'todo.add', id: UUID_A, month: '2026-11', text: 'x' });
  });
  it('text length bounded by LEN_SHORT / LEN_LONG', () => {
    bad({ op: 'slot.set', date: '2026-11-09', hour: 9, text: 'a'.repeat(201) });
    ok({ op: 'slot.set', date: '2026-11-09', hour: 9, text: 'a'.repeat(200) });
    bad({ op: 'day.patch', date: '2026-11-09', grid: 'a'.repeat(20001) });
    bad({ op: 'month.patch', month: '2026-11', income: '1'.repeat(65) });
  });
  it('unknown op rejected', () => {
    bad({ op: 'slot.rename', date: '2026-11-09', hour: 9 });
  });
  it('[Project-redesign p2] project.unarchive：仅 op+id，id 必须 UUID', () => {
    ok({ op: 'project.unarchive', id: UUID_A });
    bad({ op: 'project.unarchive', id: '1' });
    bad({ op: 'project.unarchive' });
  });
  it('[Project-v2 p1] 组模型放开 + 真删除：新 Op 校验', () => {
    ok({ op: 'project.hardDelete', id: UUID_A });
    bad({ op: 'project.hardDelete', id: '1' });
    ok({ op: 'project.group.add', projectId: UUID_A });
    bad({ op: 'project.group.add', projectId: 'x' });
    ok({ op: 'project.group', projectId: UUID_A, grp: 7, title: '任务分解' });
    bad({ op: 'project.group', projectId: UUID_A, grp: -1, title: 'x' });
    bad({ op: 'project.group', projectId: UUID_A, grp: 0, title: 'a'.repeat(201) });
    ok({ op: 'project.item.add', projectId: UUID_A, grp: 3, text: '新条目', done: true });
    ok({ op: 'project.item.add', projectId: UUID_A, grp: 0 });
    bad({ op: 'project.item.add', projectId: UUID_A, grp: 0, text: 'a'.repeat(201) });
    ok({ op: 'project.item.remove', projectId: UUID_A, grp: 12, idx: 30 });
    bad({ op: 'project.item.remove', projectId: UUID_A, grp: 0, idx: -1 });
    // grp/idx 放开：旧 CHECK（grp≤2 / idx≤4）不再拦截
    ok({ op: 'project.item', projectId: UUID_A, grp: 5, idx: 9, text: 'x' });
    bad({ op: 'project.item', projectId: UUID_A, grp: -1, idx: 0, text: 'x' });
  });
  it('[Movie-card] released/note 新字段：合法通过、越界拒绝', () => {
    ok({
      op: 'movie.add',
      year: 2026,
      title: '沙丘2',
      released: '2024',
      note: '视听盛宴',
    });
    ok({ op: 'movie.patch', id: UUID_A, released: '2024 年引进' });
    ok({ op: 'movie.patch', id: UUID_A, note: 'x'.repeat(20000) });
    bad({ op: 'movie.add', year: 2026, released: 'a'.repeat(201) });
    bad({ op: 'movie.patch', id: UUID_A, released: 'a'.repeat(201) });
    bad({ op: 'movie.patch', id: UUID_A, note: 'x'.repeat(20001) });
  });
});

// —— D1/G1：34 个 Op 分支全量 strict（未知键 400，终结静默丢弃）——

function unrecognizedKeysOf(error: ZodError): string[] {
  return error.issues
    .filter((i) => i.code === 'unrecognized_keys')
    .flatMap((i) => (i as { keys?: string[] }).keys ?? []);
}

describe('Op schema — strict: 未知键整体拒绝（D1/D4/D5）', () => {
  it('D1 复现：movie.patch 带拼错 release + 合法字段 → 拒绝且指出未知键（原 200 静默丢）', () => {
    const r = OpSchema.safeParse({
      op: 'movie.patch',
      id: UUID_A,
      title: '天才游戏',
      rate: 3,
      release: '2026', // 拼错的近似键
    });
    expect(r.success).toBe(false);
    if (!r.success) expect(unrecognizedKeysOf(r.error)).toContain('release');
  });

  it('D4 盲区关闭：任意合法字段 + 未知键混合 → 整 op 拒绝，无半成功', () => {
    const mixed = [
      { op: 'slot.set', date: '2026-11-09', hour: 9, text: 'x', txt: 'typo' },
      { op: 'day.patch', date: '2026-11-09', mood: 2, emoticon: 1 },
      { op: 'todo.add', month: '2026-11', text: 'x', completed: true },
      { op: 'movie.add', year: 2026, title: 'x', releaseYear: 2024 },
      { op: 'reading.patch', id: UUID_A, rate: 4, rating: 4 },
    ];
    for (const op of mixed) {
      const r = OpSchema.safeParse(op);
      expect(r.success, JSON.stringify(op)).toBe(false);
      if (!r.success) {
        expect(unrecognizedKeysOf(r.error).length, JSON.stringify(op)).toBeGreaterThan(0);
      }
    }
  });

  it('D5 近似字段名防误写：author/note/notes/released 跨面串用 → 拒绝', () => {
    const nearMiss: [string, unknown][] = [
      ['year.patch 用单数 note', { op: 'year.patch', year: 2026, note: 'x' }],
      ['movie.patch 用复数 notes', { op: 'movie.patch', id: UUID_A, notes: 'x' }],
      ['reading.patch 用复数 notes', { op: 'reading.patch', id: UUID_A, notes: 'x' }],
      ['movie.patch 用 author', { op: 'movie.patch', id: UUID_A, author: '赫伯特' }],
      ['reading.patch 用 released', { op: 'reading.patch', id: UUID_A, released: '2021' }],
      ['movie.add 用 releaseYear', { op: 'movie.add', year: 2026, title: 'x', releaseYear: 2024 }],
    ];
    for (const [label, op] of nearMiss) {
      expect(OpSchema.safeParse(op).success, label).toBe(false);
    }
    // 对照：正确键名必须通过（strict 不误伤已知键）
    ok({ op: 'year.patch', year: 2026, notes: 'x' });
    ok({ op: 'movie.patch', id: UUID_A, note: 'x' });
    ok({ op: 'reading.patch', id: UUID_A, note: 'x', author: '赫伯特' });
    ok({ op: 'movie.patch', id: UUID_A, released: '2024' });
  });

  it('D5：正确键 released 配数字值是类型错误，不是未知键', () => {
    const r = OpSchema.safeParse({ op: 'movie.patch', id: UUID_A, released: 2026 });
    expect(r.success).toBe(false);
    if (!r.success) expect(unrecognizedKeysOf(r.error)).not.toContain('released');
  });

  it('D1 全量：34 个 Op 分支逐一验证额外键被拒', () => {
    const samples: Record<string, object> = {
      'slot.set': { op: 'slot.set', date: '2026-11-09', hour: 9, text: 'x' },
      'slot.clear': { op: 'slot.clear', date: '2026-11-09', hour: 9 },
      'slot.move': { op: 'slot.move', date: '2026-11-09', hour: 9, toDate: '2026-11-10', toHour: 10 },
      'day.patch': { op: 'day.patch', date: '2026-11-09', summary: 'x' },
      'month.patch': { op: 'month.patch', month: '2026-11', rate: 1 },
      'todo.add': { op: 'todo.add', month: '2026-11', text: 'x' },
      'todo.patch': { op: 'todo.patch', id: UUID_A, text: 'x' },
      'todo.delete': { op: 'todo.delete', id: UUID_A },
      'todo.move': { op: 'todo.move', id: UUID_A, after: null },
      'habit.patch': { op: 'habit.patch', month: '2026-11', idx: 0, name: 'x' },
      'habit.check': { op: 'habit.check', month: '2026-11', idx: 0, day: 1, checked: true },
      'habit.add': { op: 'habit.add', month: '2026-11', name: 'x' },
      'habit.delete': { op: 'habit.delete', month: '2026-11', idx: 0 },
      'year.patch': { op: 'year.patch', year: 2026, notes: 'x' },
      'list.add': { op: 'list.add', year: 2026, list: 'wish', text: 'x' },
      'list.patch': { op: 'list.patch', id: UUID_A, text: 'x' },
      'list.delete': { op: 'list.delete', id: UUID_A },
      'list.move': { op: 'list.move', id: UUID_A, after: null },
      'reading.add': { op: 'reading.add', year: 2026, title: 'x' },
      'reading.patch': { op: 'reading.patch', id: UUID_A, title: 'x' },
      'reading.delete': { op: 'reading.delete', id: UUID_A },
      'movie.add': { op: 'movie.add', year: 2026, title: 'x' },
      'movie.patch': { op: 'movie.patch', id: UUID_A, title: 'x' },
      'movie.delete': { op: 'movie.delete', id: UUID_A },
      'project.create': { op: 'project.create', title: 'x' },
      'project.patch': { op: 'project.patch', id: UUID_A, title: 'x' },
      'project.delete': { op: 'project.delete', id: UUID_A },
      'project.unarchive': { op: 'project.unarchive', id: UUID_A },
      'project.item': { op: 'project.item', projectId: UUID_A, grp: 0, idx: 0, text: 'x' },
      'project.hardDelete': { op: 'project.hardDelete', id: UUID_A },
      'project.group.add': { op: 'project.group.add', projectId: UUID_A },
      'project.group': { op: 'project.group', projectId: UUID_A, grp: 0, title: 'x' },
      'project.item.add': { op: 'project.item.add', projectId: UUID_A, grp: 0, text: 'x' },
      'project.item.remove': { op: 'project.item.remove', projectId: UUID_A, grp: 0, idx: 0 },
    };
    expect(Object.keys(samples)).toHaveLength(34);
    for (const [kind, base] of Object.entries(samples)) {
      ok(base); // 对照：合法样本本身通过
      const r = OpSchema.safeParse({ ...base, __extra: 1 });
      expect(r.success, `${kind} 应拒绝额外键`).toBe(false);
      if (!r.success) expect(unrecognizedKeysOf(r.error), kind).toContain('__extra');
    }
  });

  it('parseOps：合法+未知混合数组 → 抛 ZodError 且 issue 指向未知键', () => {
    expect(() =>
      parseOps([
        { op: 'slot.clear', date: '2026-11-09', hour: 9 },
        { op: 'movie.patch', id: UUID_A, rate: 4, relese: '2026' },
      ]),
    ).toThrow();
  });
});

describe('OpsSchema array bounds', () => {
  const one = { op: 'slot.clear', date: '2026-11-09', hour: 9 } as const;
  it('rejects empty array', () => {
    expect(OpsSchema.safeParse([]).success).toBe(false);
  });
  it('accepts 1..MAX_OPS_PER_CHANGE', () => {
    expect(OpsSchema.safeParse([one]).success).toBe(true);
    expect(
      OpsSchema.safeParse(Array.from({ length: MAX_OPS_PER_CHANGE }, () => one)).success,
    ).toBe(true);
    expect(
      OpsSchema.safeParse(Array.from({ length: MAX_OPS_PER_CHANGE + 1 }, () => one))
        .success,
    ).toBe(false);
  });
  it('parseOps throws ZodError on invalid input', () => {
    expect(() => parseOps([{ op: 'day.patch', date: '2026-02-30', mood: 1 }])).toThrow();
  });
});
