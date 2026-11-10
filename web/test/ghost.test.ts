/**
 * 占位行（docs/06 §5）：补齐到 GHOST_MIN；id 渲染时生成且在 store 里记住；
 * 首次输入产生 *.add。
 */

import { describe, expect, it } from 'vitest';
import { addOp, toOp } from '../src/binding.js';
import { GHOST_MIN, consumeGhost, ghostId, withGhosts } from '../src/ghost.js';

type Row = { id: string; text: string; done: boolean; ghost?: true };

describe('withGhosts', () => {
  it('空列表补到 GHOST_MIN 行；真实行在前', () => {
    const real: Row[] = [{ id: 'a', text: '交报告', done: false }];
    const out = withGhosts(real, GHOST_MIN.wish, () => ({
      id: ghostId('todo:2026-11', 1),
      text: '',
      done: false,
      ghost: true as const,
    }));
    expect(out).toHaveLength(3);
    expect(out[0]?.id).toBe('a');
    expect(out[1]?.ghost).toBe(true);
    expect(out[2]?.ghost).toBe(true);
  });

  it('占位行 id 在重新渲染后不变（注册表记住）', () => {
    const k = 'list:2026:wish';
    const first = ghostId(k, 6);
    expect(ghostId(k, 6)).toBe(first);
    expect(ghostId(k, 7)).not.toBe(first);
  });

  it('GHOST_MIN 与 docs/06 §5 一致（[UI-tweak] 电影与三清单初始占位下调为 3；[MonthUx 需求①] todo 改服务端真实行后无 todo 键）', () => {
    expect(GHOST_MIN).toEqual({
      wish: 3,
      travel: 3,
      shopping: 3,
      reading: 3,
      movie: 3,
    });
  });

  it('占位行首次输入 → *.add（带该 id 和当前值）；之后按普通行 patch', () => {
    const key = 'todo:2026-12';
    const id = ghostId(key, 0);
    const add = addOp('todo', '2026-12', id, 'text', '买打印纸');
    expect(add?.op).toEqual({
      op: 'todo.add',
      id,
      month: '2026-12',
      text: '买打印纸',
      done: false,
    });
    consumeGhost(key, 0);
    const patch = toOp(`todo:${id}:text`, '买打印纸和笔', { scope: 'month:2026-12' });
    expect(patch?.op).toEqual({
      op: 'todo.patch',
      id,
      text: '买打印纸和笔',
    });
  });

  it('占位行勾选 → *.add done:true', () => {
    const key = 'list:2026:travel';
    const id = ghostId(key, 3);
    expect(addOp('travel', '2026', id, 'done', true)?.op).toEqual({
      op: 'list.add',
      id,
      year: 2026,
      list: 'travel',
      done: true,
    });
  });
});
