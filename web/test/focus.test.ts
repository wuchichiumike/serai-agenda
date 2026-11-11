/**
 * [MonthUx-fixR456] R4 单测：refresh.ts 焦点/光标恢复与 draft 覆盖两层
 * （happy-dom 真实 DOM + 真实 refresh 模块）：
 * - 干净聚焦 + 服务端新值 → 采用服务端值（远端更新不被旧值遮住），焦点保留、光标末尾；
 * - 脏字段（在途 GET 期间键入）→ 恢复最新 draft，不回落旧快照；
 * - draft 与服务端值一致（已确认落库）→ 清 draft，走精确光标恢复；
 * - 远端删行（data-bind 无匹配）→ 放弃恢复，绝不写进其他绑定；
 * - 干净 + 值未变 → 光标精确恢复。
 */

// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  captureFocus,
  confirmDrafts,
  hasDraft,
  noteInput,
  restoreFocus,
} from '../src/refresh.js';

function mountInput(bind: string, value: string): HTMLInputElement {
  document.body.innerHTML = `<div id="view"><input data-bind="${bind}" data-scope="day:2026-11-09" value="${value}"></div>`;
  return document.querySelector<HTMLInputElement>(`[data-bind="${bind}"]`)!;
}

const view = (): HTMLElement => document.getElementById('view')!;

describe('restoreFocus 两层语义（R4）', () => {
  it('干净聚焦 + 远端更新同字段：采用服务端新值，焦点保留、光标末尾', () => {
    const bind = 'slot:2026-11-09:9';
    const el = mountInput(bind, 'old');
    el.focus();
    el.setSelectionRange(3, 3);
    const f = captureFocus();
    expect(f?.value).toBe('old');
    // 重渲染落地：新元素携带服务端新值（远端把 old 改成了 remote）
    const el2 = mountInput(bind, 'remote');
    restoreFocus(view(), f);
    expect(el2.value).toBe('remote'); // 不再回放旧值遮住远端更新
    expect(document.activeElement).toBe(el2);
    expect(el2.selectionStart).toBe(6);
    expect(el2).not.toBe(el); // 确实是重建后的元素
  });

  it('脏字段：在途 GET 期间键入，迟到旧快照落地后恢复最新 draft', () => {
    const bind = 'slot:2026-11-09:10';
    const el = mountInput(bind, 'old');
    el.focus();
    el.setSelectionRange(3, 3);
    const f = captureFocus();
    noteInput(bind, 'oldX'); // 渲染窗口内用户继续键入（委托监听已记录）
    const el2 = mountInput(bind, 'old'); // 旧快照落地（服务端还没有 X）
    restoreFocus(view(), f);
    expect(el2.value).toBe('oldX'); // 不回落旧快照
    expect(document.activeElement).toBe(el2);
    expect(el2.selectionStart).toBe(4);
  });

  it('draft 已确认（服务端值 == draft）：清除 draft，此后远端更新可正常覆盖', () => {
    const bind = 'slot:2026-11-09:11';
    const el = mountInput(bind, 'old');
    el.focus();
    const f1 = captureFocus();
    noteInput(bind, 'abc');
    const el2 = mountInput(bind, 'abc'); // flush 确认后重渲染：服务端已是 abc
    restoreFocus(view(), f1);
    expect(el2.value).toBe('abc');
    expect(hasDraft(bind)).toBe(false); // 已确认 → draft 清除
    // 之后远端把 abc 改成 xyz：干净聚焦 → 采用服务端值
    el2.focus();
    const f2 = captureFocus();
    const el3 = mountInput(bind, 'xyz');
    restoreFocus(view(), f2);
    expect(el3.value).toBe('xyz');
  });

  it('远端删行（data-bind 无匹配）：放弃恢复，不把旧输入写进其他绑定', () => {
    const bind = 'todo:t9:text';
    const el = mountInput(bind, 'typing');
    el.focus();
    const f = captureFocus();
    noteInput(bind, 'typing-more');
    document.body.innerHTML =
      '<div id="view"><input data-bind="todo:t1:text" value="other-row"><input data-bind="day:2026-11-09:grid"></div>';
    restoreFocus(view(), f);
    expect(document.querySelector<HTMLInputElement>('[data-bind="todo:t1:text"]')!.value).toBe(
      'other-row',
    );
    expect(document.querySelector<HTMLInputElement>('[data-bind="day:2026-11-09:grid"]')!.value).toBe(
      '',
    );
    expect(document.activeElement).not.toBe(
      document.querySelector('[data-bind="todo:t1:text"]'),
    );
  });

  it('干净聚焦 + 服务端值未变：光标精确恢复', () => {
    const bind = 'slot:2026-11-09:12';
    const el = mountInput(bind, 'keep');
    el.focus();
    el.setSelectionRange(2, 2);
    const f = captureFocus();
    const el2 = mountInput(bind, 'keep');
    restoreFocus(view(), f);
    expect(el2.value).toBe('keep');
    expect(document.activeElement).toBe(el2);
    expect(el2.selectionStart).toBe(2);
  });
});

describe('R10：draft 修订确认清除（confirmDrafts 落库回执）', () => {
  it('落库回执后 draft 清除：后续远端同字段更新不被陈旧 draft 遮蔽', () => {
    const bind = 'slot:2026-11-09:13';
    const el = mountInput(bind, 'saved-local');
    el.focus();
    const f = captureFocus();
    noteInput(bind, 'saved-local');
    confirmDrafts(); // sync 'saved' 回执：该修订已确认落库
    expect(hasDraft(bind)).toBe(false);
    const el2 = mountInput(bind, 'remote-later'); // 远端更新后重渲染
    restoreFocus(view(), f);
    expect(el2.value).toBe('remote-later'); // 采用服务端新值（缺陷行为：停留 saved-local）
  });

  it('回执后确认窗口内新键入：新修订 draft 保留，不被旧确认清除', () => {
    const bind = 'slot:2026-11-09:14';
    noteInput(bind, 'saved-local');
    confirmDrafts(); // 上一修订确认
    noteInput(bind, 'final'); // 回执之后的新键入（更新修订）
    expect(hasDraft(bind)).toBe(true);
    const el = mountInput(bind, 'saved-local'); // 服务端只有上一修订
    el.focus();
    const f = captureFocus();
    noteInput(bind, 'final'); // 捕获期间继续编辑
    restoreFocus(view(), f);
    expect(el.value).toBe('final'); // 最新 draft 不被吞
    confirmDrafts(); // final 自身落库回执 → 才清除
    expect(hasDraft(bind)).toBe(false);
  });

  it('confirmDrafts 幂等且空表安全', () => {
    expect(() => confirmDrafts()).not.toThrow();
    noteInput('slot:2026-11-09:15', 'x');
    confirmDrafts();
    confirmDrafts();
    expect(hasDraft('slot:2026-11-09:15')).toBe(false);
  });
});
