/**
 * [Movie-card] 电影卡新字段 released/note（005 迁移）：
 * movie.add / movie.patch 新字段 apply→undo 可逆、preview、摘要含年份。
 */

import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { undoChange } from '../../src/domain/undo.js';
import { getYearView } from '../../src/query/year.js';
import { dumpAll, makeCtx, meta, USER_ID } from '../util.js';

const Y = 2026;

describe('movie 新字段 released/note（docs/03 movie.*）', () => {
  it('movie.add 带 released/note：落库、视图回读、preview 摘要含年份；撤销后全表一致', () => {
    const { ctx, db } = makeCtx();
    const base = dumpAll(db);
    const r = applyOps(
      ctx,
      [
        {
          op: 'movie.add',
          year: Y,
          title: '沙丘2',
          released: '2024',
          rate: 4,
          note: '视听盛宴，第二幕节奏极佳。',
        },
      ],
      meta(),
    );
    const id = Object.values(r.created)[0]!;
    const m = getYearView(db, Y).movies.find((x) => x.id === id)!;
    expect(m).toMatchObject({
      title: '沙丘2',
      released: '2024',
      rate: 4,
      note: '视听盛宴，第二幕节奏极佳。',
    });
    // preview/摘要含上映年份
    expect(r.preview[0]).toMatchObject({ kind: 'add', after: '沙丘2(2024)' });
    expect(r.summary).toContain('沙丘2(2024)');

    undoChange(ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(db)).toEqual(base);
  });

  it('movie.patch 改 released/note：写库 + 撤销逐字段还原（多轮 undo 可逆）', () => {
    const { ctx, db } = makeCtx();
    const a = applyOps(
      ctx,
      [{ op: 'movie.add', year: Y, title: 'A', released: '2020', note: '初稿' }],
      meta(),
    );
    const id = Object.values(a.created)[0]!;
    const before = dumpAll(db);

    const p = applyOps(ctx, [{ op: 'movie.patch', id, note: '看完改写长评' }], meta());
    expect(getYearView(db, Y).movies.find((x) => x.id === id)!.note).toBe('看完改写长评');
    expect(p.preview[0]).toMatchObject({ kind: 'mod', after: '观后感' });
    undoChange(ctx, p.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(db)).toEqual(before);

    const q = applyOps(ctx, [{ op: 'movie.patch', id, released: '2021' }], meta());
    expect(getYearView(db, Y).movies.find((x) => x.id === id)!.released).toBe('2021');
    undoChange(ctx, q.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(db)).toEqual(before);
  });

  it('movie.patch 同时改 title+note：coalesce 分字段；撤销一次回全部', () => {
    const { ctx, db } = makeCtx();
    const a = applyOps(
      ctx,
      [{ op: 'movie.add', year: Y, title: '旧名', note: '旧评' }],
      meta(),
    );
    const id = Object.values(a.created)[0]!;
    const before = dumpAll(db);
    const p = applyOps(
      ctx,
      [{ op: 'movie.patch', id, title: '新名', note: '新评' }],
      meta(),
    );
    const m = getYearView(db, Y).movies.find((x) => x.id === id)!;
    expect(m.title).toBe('新名');
    expect(m.note).toBe('新评');
    undoChange(ctx, p.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(db)).toEqual(before);
  });

  it('note 换行规范化为 \\n，released 单行化（多行折叠 + trim）', () => {
    const { ctx, db } = makeCtx();
    const r = applyOps(
      ctx,
      [
        {
          op: 'movie.add',
          year: Y,
          title: 'T',
          released: ' 2024 年\r\n 引进 ',
          note: '第一行\r\n第二行',
        },
      ],
      meta(),
    );
    const m = getYearView(db, Y).movies.find((x) => x.id === Object.values(r.created)[0])!;
    expect(m.released).toBe('2024 年  引进'); // \r\n→空格（不折叠连续空格），首尾 trim
    expect(m.note).toBe('第一行\n第二行');
  });
});
