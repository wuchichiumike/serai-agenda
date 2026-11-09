/**
 * format.ts 单测：days / dayDetail / preview / changes 的压缩文本形态。
 */

import { describe, expect, it } from 'vitest';
import type {
  ChangeBrief,
  DayBrief,
  DayView,
  OpPreview,
  Project,
  ProjectBrief,
  YearView,
} from '@serai-agenda/shared';
import * as format from '../src/format.js';

describe('format.days', () => {
  it('每天一行 + HH:00 列表；空白天写（无）', () => {
    const days: DayBrief[] = [
      { date: '2026-11-09', slots: [[9, '晨跑'], [15, '组会']], hasContent: true },
      { date: '2026-11-10', slots: [], hasContent: false },
    ];
    const text = format.days(days);
    expect(text).toContain('2026-11-09 周一');
    expect(text).toContain('  09:00 晨跑');
    expect(text).toContain('  15:00 组会');
    expect(text).toContain('2026-11-10 周二：（无）');
  });
});

describe('format.dayDetail', () => {
  it('slots 按小时排序，心情/天气转中文', () => {
    const view: DayView = {
      date: '2026-11-09', grid: '重点：初稿', summary: '高效',
      mood: 0, weather: 3, slots: { '15': '组会', '9': '晨跑' },
    };
    const text = format.dayDetail(view);
    expect(text.indexOf('09:00')).toBeLessThan(text.indexOf('15:00'));
    expect(text).toContain('心情：开心');
    expect(text).toContain('天气：雨');
    expect(text).toContain('方格区：重点：初稿');
    expect(text).toContain('小结：高效');
  });
});

describe('format.preview', () => {
  it('渲染为「新增/修改/删除/移动」文字列表', () => {
    const rows: OpPreview[] = [
      { kind: 'add', label: '11/09 周一 09:00', after: '晨跑' },
      { kind: 'mod', label: '11月 待办', before: '旧', after: '新' },
      { kind: 'del', label: '11/10 周二 10:00', before: '开会' },
      { kind: 'move', label: '11/09 → 11/11', after: '体检', warn: '将覆盖：写论文' },
    ];
    const text = format.preview(rows);
    expect(text).toContain('[新增] 11/09 周一 09:00：晨跑');
    expect(text).toContain('[修改] 11月 待办：旧 → 新');
    expect(text).toContain('[删除] 11/10 周二 10:00：开会');
    expect(text).toContain('[移动] 11/09 → 11/11：体检（将覆盖：写论文）');
  });
});

describe('format.changes', () => {
  it('dsh 条目与其它来源分组', () => {
    const mk = (id: string, source: ChangeBrief['source']): ChangeBrief => ({
      id, at: Date.parse('2026-11-09T08:30:00Z'), source, summary: `摘要-${id}`, username: 'u', undoable: source !== 'undo',
    });
    const text = format.changes([mk('a', 'dsh'), mk('b', 'web'), mk('c', 'undo')], { dshLimit: 10, otherLimit: 5 });
    expect(text).toContain('本会话（dsh）的改动');
    expect(text).toContain('id=a');
    expect(text).toContain('[web]');
    expect(text).toContain('[undo]');
  });
});

describe('format.projects · 归档尾行（[Project-redesign p2]）', () => {
  const p: ProjectBrief = {
    id: '3f2504e0-4f89-41d3-9a0c-42495f2b8a77',
    title: '论文投稿',
    priority: 'A',
    date: '2026-12-01',
    doneCount: 2,
    filledCount: 5,
  };
  it('默认不带尾行；传计数则尾行「已归档 N 个」', () => {
    expect(format.projects([p])).not.toContain('已归档');
    expect(format.projects([p], 3)).toMatch(/已归档 3 个$/);
    expect(format.projects([], 1)).toBe('（没有项目）\n已归档 1 个');
  });
  it('[Project-v3] filledCount==0 的行不显示进度（与前端规则一致）', () => {
    const bare: ProjectBrief = { ...p, doneCount: 0, filledCount: 0 };
    expect(format.projects([bare])).toBe(
      '- [A] 论文投稿 截止 2026-12-01 id=3f2504e0-4f89-41d3-9a0c-42495f2b8a77',
    );
    expect(format.projects([bare])).not.toContain('进度');
  });
});

describe('format.project · [Project-v4] 空行组渲染（create 预插 3×3）', () => {
  const emptyItems = (g: number) =>
    [0, 1, 2].map((i) => ({ grp: g, idx: i, text: '', done: false }));
  const base: Project = {
    id: '3f2504e0-4f89-41d3-9a0c-42495f2b8a77',
    title: '论文投稿',
    priority: 'B',
    date: null,
    mood: null,
    goals: '',
    summary: '',
    weekMask: 0,
    position: 1,
    groups: [0, 1, 2].map((g) => ({ grp: g, title: '', items: emptyItems(g) })),
  };
  it('create 后的新 shape：每组 3 条空 text 行 → 不显示进度/组行，只剩标题行', () => {
    expect(format.project(base)).toBe('项目「论文投稿」[B] id=3f2504e0-4f89-41d3-9a0c-42495f2b8a77');
  });
  it('有行的组照常渲染（坐标 = grp,idx），空行不占输出', () => {
    const withRows: Project = {
      ...base,
      groups: [
        { grp: 0, title: '', items: [{ grp: 0, idx: 0, text: '写引言', done: true }, ...emptyItems(0).slice(1)] },
        { grp: 1, title: '', items: emptyItems(1) },
      ],
    };
    const text = format.project(withRows);
    expect(text).toContain('任务分解：');
    expect(text).toContain('[x] (0,0) 写引言');
    expect(text).not.toContain('进展记录');
  });
});

describe('format.year · 电影行（[Movie-card]）', () => {
  const base: YearView = {
    year: 2026,
    planRate: 0,
    notes: '',
    sentence: '',
    moments: '',
    momentsRate: 0,
    wish: [],
    travel: [],
    shopping: [],
    readings: [],
    movies: [],
    stats: { books: 0, movies: 1, cities: 0, cityList: [], wishDone: 0, wishFilled: 0 },
  };
  it('片名带（上映年份）、评分、观后感截断 60 字', () => {
    const out = format.year({
      ...base,
      movies: [
        {
          id: 'm1',
          year: 2026,
          title: '沙丘2',
          released: '2024',
          rate: 4,
          note: '好'.repeat(80),
          position: 1,
        },
      ],
    });
    const line = out.split('\n').find((l) => l.includes('《沙丘2》'))!;
    expect(line).toContain('《沙丘2》 (2024) 4/5');
    expect(line).toContain(`观后感：${'好'.repeat(60)}…`);
    expect(line).not.toContain('好'.repeat(61));
  });
  it('无年份/无观后感时输出与旧版一致', () => {
    const out = format.year({
      ...base,
      movies: [
        { id: 'm2', year: 2026, title: 'A', released: '', rate: 0, note: '  ', position: 1 },
      ],
    });
    expect(out).toContain('  《A》 id=m2');
  });
});
