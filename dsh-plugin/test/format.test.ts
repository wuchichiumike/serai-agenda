/**
 * format.ts 单测：days / dayDetail / preview / changes 的压缩文本形态。
 */

import { describe, expect, it } from 'vitest';
import type { ChangeBrief, DayBrief, DayView, OpPreview } from '@serai-agenda/shared';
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
