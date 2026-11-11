// @vitest-environment happy-dom
/**
 * [Project-redesign p1] 项目视图单测：分组边界（逾期/本周到期/以后/无期限，
 * 周日为一周结束）、分段过滤、索引卡行（进度环/↻/心情）、详情五段 DOM 骨架。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project, ProjectBrief } from '@serai-agenda/shared/views';

const brief = (
  id: string,
  title: string,
  priority: 'A' | 'B' | 'C',
  date: string | null,
): ProjectBrief => ({ id, title, priority, date, doneCount: 1, filledCount: 3 });

const full = (id: string, over: Partial<Project> = {}): Project => ({
  id,
  title: '论文投稿',
  priority: 'A',
  date: '2026-11-14',
  mood: 1,
  goals: '目标文本',
  summary: '第一行小结\n第二行',
  weekMask: 0b0111110,
  position: 1,
  // [Project-v2 p1] Project.items → groups（fixture 保持 3 组 × 5 行老数据形状）
  groups: [0, 1, 2].map((g) => ({
    grp: g,
    title: '',
    items: [0, 1, 2, 3, 4].map((i) => ({
      grp: g,
      idx: i,
      text: g === 0 && i < 2 ? `条目${g}-${i}` : '',
      done: g === 0 && i === 0,
    })),
  })),
  ...over,
});

const LIST: ProjectBrief[] = [
  brief('p1', '论文投稿', 'A', '2026-11-14'), // 本周到期（2026-11-09 周一 → 周日 11-15）
  brief('p2', '搬家', 'B', '2026-12-20'), // 以后
  brief('p3', '修水管', 'C', '2026-11-01'), // 逾期
  brief('p4', '学吉他', 'A', null), // 无期限
  // [Project-v2 p2] 进度规则 fixture：filledCount==0（无真实行）
  { ...brief('p5', '新项目', 'B', null), doneCount: 0, filledCount: 0 },
];

const ARCHIVED: ProjectBrief[] = [brief('p9', '旧项目', 'B', '2026-10-01')];

vi.mock('../src/store.js', () => ({
  me: () => ({ today: '2026-11-09', tz: 'Asia/Shanghai' }),
  projects: async () => LIST,
  projectsArchived: async () => ARCHIVED,
  project: async (id: string) => {
    // [Project-v4] p6 = 9 空行项目（create 预插 3×3 实项，全部未写入）
    if (id === 'p6')
      return full('p6', {
        title: '空项目',
        groups: [0, 1, 2].map((g) => ({
          grp: g,
          title: '',
          items: [0, 1, 2].map((i) => ({ grp: g, idx: i, text: '', done: false })),
        })),
      });
    const b = [...LIST, ...ARCHIVED].find((x) => x.id === id);
    if (!b) throw new Error('NotFound');
    return full(id, {
      title: b.title,
      priority: b.priority,
      date: b.date,
      ...(id === 'p5' ? { groups: [] } : {}),
      ...(id === 'p9' ? { archived: true } : {}),
    });
  },
  peek: () => undefined,
  patchLocal: () => {},
  invalidate: () => {},
}));
vi.mock('../src/router.js', () => ({
  go: vi.fn(),
  currentRoute: () => ({ view: 'project' }),
}));

import {
  groupProjects,
  render,
  renderMobile,
  ringSvg,
  weekSundayOf,
} from '../src/views/project.js';

import { projUi } from '../src/ui/projstate.js';

/* 本环境 happy-dom 的 localStorage 无方法：注入内存实现（projstate 全部懒调用） */
const mem = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => {
    mem.set(k, v);
  },
} as unknown as Storage;

beforeEach(() => {
  projUi.filter = 'all';
  projUi.newOpen = false;
  projUi.menuOpen = false;
  projUi.prioPick = false;
  projUi.movePick = '';
  projUi.goalsOpen = false;
  projUi.summaryOpen = false;
  projUi.detailOpen.clear();
  mem.clear();
});

describe('分组', () => {
  it('2026-11-09（周一）所在周的周日是 11-15', () => {
    expect(weekSundayOf('2026-11-09')).toBe('2026-11-15');
    expect(weekSundayOf('2026-11-15')).toBe('2026-11-15'); // 周日 = 一周结束
  });

  it('逾期 / 本周到期 / 以后 / 无期限 四组边界', () => {
    const rows = [
      { ...brief('a', 'a', 'A', '2026-11-08'), mood: null, weekMask: 0 },
      { ...brief('b', 'b', 'A', '2026-11-09'), mood: null, weekMask: 0 },
      { ...brief('c', 'c', 'A', '2026-11-15'), mood: null, weekMask: 0 },
      { ...brief('d', 'd', 'A', '2026-11-16'), mood: null, weekMask: 0 },
      { ...brief('e', 'e', 'A', null), mood: null, weekMask: 0 },
    ];
    const g = groupProjects(rows, '2026-11-09');
    expect(g.overdue.map((x) => x.id)).toEqual(['a']);
    expect(g.week.map((x) => x.id)).toEqual(['b', 'c']);
    expect(g.later.map((x) => x.id)).toEqual(['d']);
    expect(g.nodate.map((x) => x.id)).toEqual(['e']);
  });
});

describe('进度环', () => {
  it('filled=0 显示空环（无 accent 弧）', () => {
    expect(ringSvg(0, 0)).not.toContain('var(--accent)');
    expect(ringSvg(0, 0)).toContain('prow-ring');
  });
  it('有进度时画出 accent 弧', () => {
    expect(ringSvg(7, 15)).toContain('var(--accent)');
  });
});

describe('桌面 render（左列表 + 右单页纸）', () => {
  it('分段控件 + 分组标题 + 索引卡行 + 进度环', async () => {
    const html = await render({ view: 'project' });
    expect(html).toContain('plist-seg');
    expect(html).toContain('data-act="proj-filter"');
    expect(html).toContain('data-act="new-project"');
    expect(html).toContain('data-act="proj-group"');
    expect(html).toContain('prow-ring');
    expect(html).toContain('截止 11/14');
    expect(html).toContain('↻'); // weekMask≠0 的详情派生标记
    expect(html).toContain('1/3');
    // 默认展开前两组（逾期、本周到期）：p3（逾期）与 p1（本周）可见
    expect(html).toContain('data-id="p3"');
    expect(html).toContain('data-id="p1"');
    // [Proj-default-open] 未归档分组默认展开：「以后」组的 p2 也直接可见
    expect(html).toContain('>以后<');
    expect(html).toContain('data-id="p2"');
    // 详情五段
    expect(html).toContain('pd-band');
    expect(html).toContain('pd-goal');
    expect(html).toContain('pd-groups');
    expect(html).toContain('pd-sum');
    expect(html).toContain('pd-week');
    expect(html).toContain('写下目标…');
    expect(html).toContain('第1组');
  });

  it('折叠态持久化：收起「逾期」后不再渲染其行', async () => {
    mem.set("sa.projGroups", JSON.stringify({ overdue: false }));
    const html = await render({ view: 'project' });
    expect(html).toContain('data-g="overdue"');
    expect(html).not.toContain('data-id="p3"');
  });

  it('分段过滤 A：只剩 A 组项目', async () => {
    projUi.filter = 'A';
    const html = await render({ view: 'project' });
    expect(html).toContain('data-id="p1"');
    expect(html).not.toContain('data-id="p2"');
    expect(html).not.toContain('data-id="p3"');
    // [Proj-default-open] 未归档分组默认展开：p4（A · 无期限）直接可见
    expect(html).toContain('>无期限<');
    expect(html).toContain('data-id="p4"');
    // 显式收起后行不再渲染
    localStorage.setItem('sa.projGroups', JSON.stringify({ nodate: false }));
    const closed = await render({ view: 'project' });
    expect(closed).toContain('>无期限<');
    expect(closed).not.toContain('data-id="p4"');
  });

  it('新建两步：newOpen 打开抽屉（仅标题 + 保存/取消）', async () => {
    projUi.newOpen = true;
    const html = await render({ view: 'project' });
    expect(html).toContain('id="newTitle"');
    expect(html).toContain('data-act="save-new-project"');
  });

  it('详情：进度带只含已写入条目 + 折叠组 2/5 + 小结首行预览', async () => {
    const html = await render({ view: 'project', id: 'p1' });
   expect((html.match(/pd-cell/g) ?? []).length).toBe(2); // [Project-v2 用户规则] 未写入条目不显示方格
    expect(html).toContain('第一行小结');
    expect(html).toContain('data-act="pd-jump"');
    expect(html).toContain('data-row="0-0"');
    expect(html).toContain('class="pgrp-head"');
    // [Proj-default-open] 组 2/3 也默认展开 → 对应空行渲染
    expect(html).toContain('data-row="1-0"');
  });
});

describe('归档组（[Project-redesign p2]）', () => {
  it('列表末尾「已归档」组默认折叠，展开可见归档行', async () => {
    const html = await render({ view: 'project' });
    expect(html).toContain('>已归档<');
    expect(html).toContain('data-g="archived"');
    expect(html).not.toContain('data-id="p9"');
    localStorage.setItem('sa.projGroups', JSON.stringify({ archived: true }));
    const open = await render({ view: 'project' });
    expect(open).toContain('data-id="p9"');
  });
  it('归档详情：只读横幅 + 恢复按钮，无删除入口', async () => {
    const html = await render({ view: 'project', id: 'p9' });
    expect(html).toContain('pd-readonly');
    expect(html).toContain('pd-banner');
    expect(html).toContain('data-act="restore-project"');
    expect(html).not.toContain('data-act="del-project"');
  });
  it('移动列表行带左滑「归档」动作；归档组行不带', async () => {
    localStorage.setItem('sa.projGroups', JSON.stringify({ archived: true }));
    const html = await renderMobile({ view: 'project' });
    expect(html).toContain('data-act="archive-project"');
    const archRow = html.slice(html.indexOf('data-id="p9"'));
    expect(archRow.slice(0, 400)).not.toContain('data-act="archive-project"');
  });
  it('[Project-v3] 移动归档行带左滑「删除」按钮（del-project 真删链路）；活跃行不带', async () => {
    localStorage.setItem('sa.projGroups', JSON.stringify({ archived: true }));
    const html = await renderMobile({ view: 'project' });
    expect(html).toContain('class="prow-act prow-del" data-act="del-project" data-id="p9"');
    expect(html).toContain('删除项目');
    expect(html).not.toContain('data-act="del-project" data-id="p1"');
  });
});

describe('组模型（[Project-v2 p2]）', () => {
  it('[Project-v4] 组头部 = 衬线数字 + 小标题 input + 折叠计数；行全部来自真实条目（0 ghost）+ ＋添加条目；末尾 ＋添加组', async () => {
    const html = await render({ view: 'project', id: 'p1' });
    expect(html).toContain('class="pgrp-num"');
    expect(html).toContain('>1</span>');
    expect(html).toContain('data-bind="project:p1:group:0:title"');
    expect(html).toContain('placeholder="小标题"');
    // ghost 虚行已移除：整页无 data-ghost / pd-ghostrow；
    // 行 = 真实条目（[Proj-default-open] 详情各组默认全展开 → 1 组 5 行 + 2/3 组各 3 行 = 11 行）
    expect(html).not.toContain('data-ghost');
    expect(html).not.toContain('pd-ghostrow');
    expect((html.match(/class="bullet/g) ?? []).length).toBe(15);
    expect(html).toContain('data-bind="pitem:p1:0:0:text"');
    expect(html).toContain('data-act="add-pitem"');
    expect(html).toContain('＋ 添加条目');
    expect(html).toContain('data-act="add-pgroup"');
    expect(html).toContain('＋ 添加组');
    // 组 0：2 条已填 / 5 行
    expect(html).toContain('2/5');
  });
  it('进度规则：filledCount==0 列表行环仍显示但无数字；详情进度带整段隐藏', async () => {
    const html = await render({ view: 'project' });
    // p5 = filledCount 0 的项目（fixture 扩展见 full({groups: []})）
    const row = html.slice(html.indexOf('data-id="p5"'));
    const sub = row.slice(0, row.indexOf('</button>'));
    // [Proj-ring-always] 环常显（空环），只是不显示 0/0 数字
    expect(sub).toContain('prow-ring');
    expect(sub).not.toContain('0/0');
    const detail = await render({ view: 'project', id: 'p5' });
    expect(detail).not.toContain('pd-band');
    // 有真实行后进度带显示且格数 = 真实行数
    const d1 = await render({ view: 'project', id: 'p1' });
    expect((d1.match(/pd-cell/g) ?? []).length).toBe(2); // 用户规则：格数 = 已写入条目数
    // [Project-v4] 9 条预插空行（全部未写入）→ 进度带 0 格整段隐藏；
    // [Proj-default-open] 详情三组默认全展开 → 3 组 × 3 行 = 9 行
    const d6 = await render({ view: 'project', id: 'p6' });
    expect(d6).not.toContain('pd-band');
    expect((d6.match(/class="bullet/g) ?? []).length).toBe(9);
    expect(d6).not.toContain('data-ghost');
  });
  it('⋯ 菜单：归档 + 删除（真删）两项；归档组详情菜单只留删除', async () => {
    projUi.menuOpen = true;
    const html = await render({ view: 'project', id: 'p1' });
    expect(html).toContain('data-act="archive-project"');
    expect(html).toContain('data-act="del-project"');
    const arch = await render({ view: 'project', id: 'p9' });
    expect(arch).not.toContain('data-act="archive-project" data-id="p9"');
  });
  it('归档详情无 ghost / 添加按钮（只读）', async () => {
    const html = await render({ view: 'project', id: 'p9' });
    expect(html).not.toContain('data-act="add-pitem"');
    expect(html).not.toContain('data-act="add-pgroup"');
    expect(html).not.toContain('data-ghost');
  });
});

describe('弹层统一 + 日期选择（[Project-v2 p3]）', () => {
  it('日期字段 = 按钮（有日期显示日期，无日期显示「选择日期」）+ 清除按钮', async () => {
    const html = await render({ view: 'project', id: 'p1' });
    expect(html).toContain('data-act="pick-date"');
    expect(html).toContain('2026-11-14');
    expect(html).toContain('data-act="clear-date"');
    expect(html).not.toContain('type="date"');
    const nd = await render({ view: 'project', id: 'p4' }); // 无期限
    expect(nd).toContain('选择日期');
    expect(nd).not.toContain('data-act="clear-date"');
  });
  it('⋯ 菜单 / 长按三选 / 移组 / 新建：全部 pop-card sheet DOM', async () => {
    projUi.menuOpen = true;
    const menu = await render({ view: 'project', id: 'p1' });
    expect(menu).toContain('class="pop-card show"');
    expect(menu).toContain('class="pop-scrim"');
    expect(menu).toContain('pop-opt danger');
    projUi.menuOpen = false;
    projUi.prioPick = true;
    const prio = await render({ view: 'project', id: 'p1' });
    expect(prio).toContain('data-act="prio-close"');
    expect((prio.match(/class="pop-opt on"/g) ?? []).length).toBe(1); // 当前优先级 A 高亮
    projUi.prioPick = false;
    projUi.movePick = '0-0';
    const mv = await render({ view: 'project', id: 'p1' });
    expect(mv).toContain('data-act="move-to"');
    expect(mv).toContain('data-act="move-cancel"');
    projUi.movePick = '';
    projUi.newOpen = true;
    const nw = await render({ view: 'project' });
    expect(nw).toContain('id="newTitle"');
    expect(nw).toContain('class="pop-card show"');
  });
});

describe('移动 renderMobile（列表页 / 详情页）', () => {
  it('#/project = 列表页（含分段 + 折叠组）', async () => {
    const html = await renderMobile({ view: 'project' });
    expect(html).toContain('plist-bar');
    expect(html).toContain('data-act="proj-filter"');
  });
  it('#/project/:id = 详情页（返回按钮 + 吸底星期条）', async () => {
    const html = await renderMobile({ view: 'project', id: 'p1' });
    expect(html).toContain('data-act="proj-back"');
    expect(html).toContain('pd-week');
    expect(html).toContain('data-act="del-project"');
  });
});

describe('[Proj-default-open] 未归档分组默认展开', () => {
  it('逾期/本周/以后/无期限默认展开，已归档默认收起', async () => {
    mem.set('sa.projGroups', '{}');
    const html = await render({ view: 'project' });
    // 四组的 data-def="1" 表示默认展开
    for (const k of ['overdue', 'week', 'later', 'nodate']) {
      expect(html).toContain(`data-g="${k}" data-def="1"`);
    }
    // 已归档默认收起
    expect(html).toContain('data-g="archived" data-def="0"');
  });
});

describe('[Project-real-rows] 空条目行也是实条', () => {
  it('空行渲染 ✕ 删除按钮（可删），但不渲染「移动」（仅对有内容的行有意义）', async () => {
    const html = await render({ view: 'project' });
    // 组内既有已写行也有空行；按行切片检查
    const rows = html.split('data-row="').slice(1);
    const empty = rows.filter((r) => /placeholder="写一笔…"|placeholder="写一笔\.\.\.|value=""/.test(r.split('</div>')[0]));
    expect(rows.length).toBeGreaterThan(0);
    // 任意一行都必须带 del-pitem
    for (const r of rows) expect(r).toContain('data-act="del-pitem"');
    // 空行不带 move-item
    for (const r of rows) {
      const head = r.split('</div>')[0];
      const hasText = /value="[^"]+"/.test(head);
      if (!hasText) expect(head).not.toContain('data-act="move-item"');
      else expect(head).toContain('data-act="move-item"');
    }
    void empty;
  });
});

describe('[Proj-detail-persist] 详情组折叠刷新后仍保持', () => {
  it('收起第 2 组后写 localStorage，重渲染仍收起；手动展开后恢复', async () => {
    mem.set('sa.projDetailGroups', '{}');
    const { toggleDetailGroup, isDetailGroupOpen } = await import('../src/ui/projstate.js');
    expect(isDetailGroupOpen('p1', 1)).toBe(true);
    toggleDetailGroup('p1', 1);
    expect(isDetailGroupOpen('p1', 1)).toBe(false);
    expect(localStorage.getItem('sa.projDetailGroups')).toContain('"p1:1":false');
    // 模拟刷新：localStorage 仍在 → 仍收起
    expect(isDetailGroupOpen('p1', 1)).toBe(false);
    // 再次点击 → 展开
    toggleDetailGroup('p1', 1);
    expect(isDetailGroupOpen('p1', 1)).toBe(true);
    // 其他项目/组不受影响
    expect(isDetailGroupOpen('p1', 2)).toBe(true);
  });
});
