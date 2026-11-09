/**
 * binding.toOp 覆盖 docs/06 §4 表的每一行（Phase 3 测试 1）。
 */

import { describe, expect, it } from 'vitest';
import { addOp, delOp, toOp, uuid } from '../src/binding.js';

const ID = '3f2a1b6c-0d4e-5f60-91a2-b3c4d5e6f708';

describe('toOp · docs/06 §4 表逐行', () => {
  it('小时行输入框 slot:DATE:H → slot.set', () => {
    const r = toOp('slot:2026-11-09:9', '写论文');
    expect(r).toEqual({
      op: { op: 'slot.set', date: '2026-11-09', hour: 9, text: '写论文' },
      coalesceKey: 'slots:2026-11-09/9',
      scope: 'day:2026-11-09',
    });
  });

  it('方格区 day:DATE:grid → day.patch { grid }', () => {
    const r = toOp('day:2026-11-09:grid', '今天重点：');
    expect(r).toEqual({
      op: { op: 'day.patch', date: '2026-11-09', grid: '今天重点：' },
      coalesceKey: 'days:2026-11-09#grid',
      scope: 'day:2026-11-09',
    });
  });

  it('今日小结 day:DATE:summary → day.patch { summary }', () => {
    const r = toOp('day:2026-11-09:summary', '不错');
    expect(r?.coalesceKey).toBe('days:2026-11-09#summary');
    expect(r?.op).toEqual({ op: 'day.patch', date: '2026-11-09', summary: '不错' });
  });

  it('表情 day:DATE:mood → day.patch { mood: v | null }，无 coalesceKey', () => {
    expect(toOp('day:2026-11-09:mood', 1)).toEqual({
      op: { op: 'day.patch', date: '2026-11-09', mood: 1 },
      scope: 'day:2026-11-09',
    });
    expect(toOp('day:2026-11-09:mood', null)?.op).toEqual({
      op: 'day.patch',
      date: '2026-11-09',
      mood: null,
    });
  });

  it('天气 day:DATE:weather → day.patch { weather }', () => {
    expect(toOp('day:2026-11-09:weather', 3)?.op).toEqual({
      op: 'day.patch',
      date: '2026-11-09',
      weather: 3,
    });
  });

  it('月 TO DO 文本 / 勾选 todo:<id>:text|done → todo.patch', () => {
    expect(toOp(`todo:${ID}:text`, '交报告', { scope: 'month:2026-11' })).toEqual({
      op: { op: 'todo.patch', id: ID, text: '交报告' },
      coalesceKey: `todos:${ID}#text`,
      scope: 'month:2026-11',
    });
    expect(toOp(`todo:${ID}:done`, true, { scope: 'month:2026-11' })?.op).toEqual({
      op: 'todo.patch',
      id: ID,
      done: true,
    });
  });

  it('Habit 名称 habit:M:IDX:name → habit.patch', () => {
    expect(toOp('habit:2026-11:0:name', '早起')).toEqual({
      op: { op: 'habit.patch', month: '2026-11', idx: 0, name: '早起' },
      coalesceKey: 'habits:2026-11/0#name',
      scope: 'month:2026-11',
    });
  });

  it('Habit 圆点 habit-check:M:IDX:D → habit.check', () => {
    expect(toOp('habit-check:2026-11:1:12', true)).toEqual({
      op: { op: 'habit.check', month: '2026-11', idx: 1, day: 12, checked: true },
      scope: 'month:2026-11',
    });
  });

  it('碎银几两字段 month:M:income → month.patch；◇ month:M:rate → month.patch { rate }', () => {
    expect(toOp('month:2026-11:income', '12000')).toEqual({
      op: { op: 'month.patch', month: '2026-11', income: '12000' },
      coalesceKey: 'months:2026-11#income',
      scope: 'month:2026-11',
    });
    expect(toOp('month:2026-11:rate', 4)?.op).toEqual({
      op: 'month.patch',
      month: '2026-11',
      rate: 4,
    });
  });

  it('心愿/购物/旅行 list:<id>:text|city|done → list.patch', () => {
    expect(toOp(`list:${ID}:text`, '学会游泳', { scope: 'year:2026' })).toEqual({
      op: { op: 'list.patch', id: ID, text: '学会游泳' },
      coalesceKey: `list_items:${ID}#text`,
      scope: 'year:2026',
    });
    expect(toOp(`list:${ID}:city`, '京都', { scope: 'year:2026' })?.op).toEqual({
      op: 'list.patch',
      id: ID,
      city: '京都',
    });
    expect(toOp(`list:${ID}:done`, true, { scope: 'year:2026' })?.op).toEqual({
      op: 'list.patch',
      id: ID,
      done: true,
    });
  });

  it('阅读卡字段 reading:<id>:title → reading.patch', () => {
    expect(toOp(`reading:${ID}:title`, '置身事内', { scope: 'year:2026' })).toEqual({
      op: { op: 'reading.patch', id: ID, title: '置身事内' },
      coalesceKey: `readings:${ID}#title`,
      scope: 'year:2026',
    });
    expect(toOp(`reading:${ID}:note`, '摘录', { scope: 'year:2026' })?.op).toEqual({
      op: 'reading.patch',
      id: ID,
      note: '摘录',
    });
  });

  it('电影卡 movie:<id>:title / :rate → movie.patch', () => {
    expect(toOp(`movie:${ID}:title`, '花样年华', { scope: 'year:2026' })).toEqual({
      op: { op: 'movie.patch', id: ID, title: '花样年华' },
      coalesceKey: `movies:${ID}#title`,
      scope: 'year:2026',
    });
    expect(toOp(`movie:${ID}:rate`, 5, { scope: 'year:2026' })?.op).toEqual({
      op: 'movie.patch',
      id: ID,
      rate: 5,
    });
  });

  it('[Movie-card] movie:<id>:released / :note → movie.patch，coalesceKey 对齐 reading 口径', () => {
    expect(
      toOp(`movie:${ID}:released`, '2024', { scope: 'year:2026' }),
    ).toEqual({
      op: { op: 'movie.patch', id: ID, released: '2024' },
      coalesceKey: `movies:${ID}#released`,
      scope: 'year:2026',
    });
    expect(
      toOp(`movie:${ID}:note`, '视听盛宴', { scope: 'year:2026' }),
    ).toEqual({
      op: { op: 'movie.patch', id: ID, note: '视听盛宴' },
      coalesceKey: `movies:${ID}#note`,
      scope: 'year:2026',
    });
  });

  it('Yearly ◇ / 点阵区 year:Y:planRate / :notes → year.patch', () => {
    expect(toOp('year:2026:planRate', 3)).toEqual({
      op: { op: 'year.patch', year: 2026, planRate: 3 },
      coalesceKey: 'years:2026#planRate',
      scope: 'year:2026',
    });
    expect(toOp('year:2026:notes', '随手记')?.op).toEqual({
      op: 'year.patch',
      year: 2026,
      notes: '随手记',
    });
  });

  it('This Year 一句话 / 难忘瞬间 / ◇ → year.patch', () => {
    expect(toOp('year:2026:sentence', '稳住')?.op).toEqual({
      op: 'year.patch',
      year: 2026,
      sentence: '稳住',
    });
    expect(toOp('year:2026:moments', '那个秋天')?.op).toEqual({
      op: 'year.patch',
      year: 2026,
      moments: '那个秋天',
    });
    expect(toOp('year:2026:momentsRate', 2)?.op).toEqual({
      op: 'year.patch',
      year: 2026,
      momentsRate: 2,
    });
  });

  it('项目字段 project:<id>:title 等 → project.patch；week 位切换 weekMask', () => {
    expect(toOp(`project:${ID}:title`, '论文投稿')).toEqual({
      op: { op: 'project.patch', id: ID, title: '论文投稿' },
      coalesceKey: `projects:${ID}#title`,
      scope: `project:${ID}`,
    });
    expect(toOp(`project:${ID}:priority`, 'A')?.op).toEqual({
      op: 'project.patch',
      id: ID,
      priority: 'A',
    });
    expect(toOp(`project:${ID}:date`, '')?.op).toEqual({
      op: 'project.patch',
      id: ID,
      date: null,
    });
    expect(toOp(`project:${ID}:mood`, 1)?.op).toEqual({
      op: 'project.patch',
      id: ID,
      mood: 1,
    });
    expect(toOp(`project:${ID}:week:2`, 0b100)?.op).toEqual({
      op: 'project.patch',
      id: ID,
      weekMask: 0b100,
    });
  });

  it('项目圆点 / 文本 pitem:<id>:G:I:done|text → project.item', () => {
    expect(toOp(`pitem:${ID}:1:3:done`, true)).toEqual({
      op: { op: 'project.item', projectId: ID, grp: 1, idx: 3, done: true },
      coalesceKey: `project_items:${ID}/1/3#done`,
      scope: `project:${ID}`,
    });
    expect(toOp(`pitem:${ID}:0:4:text`, '摘要')?.op).toEqual({
      op: 'project.item',
      projectId: ID,
      grp: 0,
      idx: 4,
      text: '摘要',
    });
  });

  it('非法 bind 返回 null', () => {
    expect(toOp('bogus:x', 1)).toBeNull();
    expect(toOp('slot:2026-11-09', 'x')).toBeNull();
    expect(toOp('day:2026-11-09:nope', 'x')).toBeNull();
    expect(toOp('habit:2026-11:5:name', 'x')).toBeNull();
    // [Project-v2 p1] grp/idx 放开 3×5 限制：负数才非法，grp=9 现在合法
    expect(toOp('pitem:x:-1:0:text', 'x')).toBeNull();
    expect(toOp('pitem:x:9:0:text', 'x')).not.toBeNull();
    expect(toOp('pitem:x:9:0:nope', 'x')).toBeNull();
  });
});

describe('addOp / delOp（占位行与 ＋添加 / ✕ 删除）', () => {
  it('todo 占位：todo.add 带客户端 id 与当前值', () => {
    expect(addOp('todo', '2026-11', ID, 'text', '买打印纸')).toEqual({
      op: { op: 'todo.add', id: ID, month: '2026-11', text: '买打印纸', done: false },
      scope: 'month:2026-11',
    });
  });
  it('wish / travel / shopping 占位：list.add', () => {
    expect(addOp('wish', '2026', ID, 'text', '学会游泳')?.op).toEqual({
      op: 'list.add',
      id: ID,
      year: 2026,
      list: 'wish',
      text: '学会游泳',
      done: false,
    });
    expect(addOp('travel', '2026', ID, 'city', '京都')?.op).toEqual({
      op: 'list.add',
      id: ID,
      year: 2026,
      list: 'travel',
      city: '京都',
    });
    expect(addOp('shopping', '2026', ID, 'done', true)?.op).toEqual({
      op: 'list.add',
      id: ID,
      year: 2026,
      list: 'shopping',
      text: '',
      done: true,
    });
  });
  it('reading / movie 占位：reading.add / movie.add', () => {
    expect(addOp('reading', '2026', ID, 'title', '置身事内')?.op).toEqual({
      op: 'reading.add',
      id: ID,
      year: 2026,
      title: '置身事内',
    });
    expect(addOp('movie', '2026', ID, 'rate', 5)?.op).toEqual({
      op: 'movie.add',
      id: ID,
      year: 2026,
      rate: 5,
    });
    // [Movie-card] 占位行首输入落在 released / note 字段
    expect(addOp('movie', '2026', ID, 'released', '2024')?.op).toEqual({
      op: 'movie.add',
      id: ID,
      year: 2026,
      released: '2024',
    });
    expect(addOp('movie', '2026', ID, 'note', '很好看')?.op).toEqual({
      op: 'movie.add',
      id: ID,
      year: 2026,
      note: '很好看',
    });
  });
  it('delOp 映射到 *.delete', () => {
    expect(delOp('todo', '2026-11', ID)?.op).toEqual({ op: 'todo.delete', id: ID });
    expect(delOp('travel', '2026', ID)?.op).toEqual({ op: 'list.delete', id: ID });
    expect(delOp('reading', '2026', ID)?.op).toEqual({ op: 'reading.delete', id: ID });
    expect(delOp('movie', '2026', ID)?.op).toEqual({ op: 'movie.delete', id: ID });
  });
});

describe('uuid', () => {
  it('生成 v4 UUID', () => {
    for (let i = 0; i < 20; i++) {
      expect(uuid()).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    }
  });
});
