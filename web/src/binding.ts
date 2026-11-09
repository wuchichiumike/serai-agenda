/**
 * 控件 → Op 的映射与事件委托（docs/06 §4、§5）。
 * data-bind 格式 `<kind>:<args>`；toOp 生成 Op + coalesceKey + scope。
 * coalesceKey 与 docs/06 §4 表一致（= 服务端 domain/coalesce.ts 的字段键，
 * 如 `slots:2026-11-09/9`、`days:2026-11-09#grid`、`todos:<id>#text`）。
 */

import type { Op } from '@serai-agenda/shared/ops';
import type {
  ApplyOpsResponse,
  DayView,
  ListItem,
  MonthView,
  Project,
  ProjectBrief,
  UndoResponse,
  YearView,
} from '@serai-agenda/shared/views';
import * as api from './api.js';
import { ApiError } from './api.js';
import { consumeGhost } from './ghost.js';
import { isLang, setLang, t } from './i18n/index.js';
import * as router from './router.js';
import * as store from './store.js';
import * as sync from './sync.js';
import {
  closePopups,
  projUi,
  toggleDetailGroup,
  toggleGroup,
} from './ui/projstate.js';
import * as mcalendar from './ui/mcalendar.js';
import { openConfirm } from './ui/confirm.js';
import { toast } from './ui/toast.js';

export type BindResult = { op: Op; coalesceKey?: string; scope: string };

/** 有 crypto.randomUUID 就用它；非安全上下文下用 getRandomValues 拼 v4（docs/06 §4） */
export function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = ((b[6] as number) & 0x0f) | 0x40;
  b[8] = ((b[8] as number) & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const str = (v: unknown): string => String(v ?? '');
const iconValue = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number(v);
const ctxScope = (current: unknown): string =>
  typeof current === 'object' && current !== null
    ? String((current as { scope?: unknown }).scope ?? '')
    : '';

/** bind 最后一段（字段名） */
export function fieldOf(bind: string): string {
  return bind.split(':').pop() ?? '';
}

/** 控件 → Op（docs/06 §4 表逐行）。current 传 { scope } 提供行级缓存 scope。 */
export function toOp(
  bind: string,
  value: unknown,
  current?: unknown,
): BindResult | null {
  const p = bind.split(':');
  const kind = p[0] ?? '';
  switch (kind) {
    case 'slot': {
      const date = p[1];
      const hour = Number(p[2]);
      if (!date || !Number.isInteger(hour)) return null;
      return {
        op: { op: 'slot.set', date, hour, text: str(value) },
        coalesceKey: `slots:${date}/${hour}`,
        scope: `day:${date}`,
      };
    }
    case 'day': {
      const date = p[1];
      const field = p[2];
      if (!date || !field) return null;
      if (field === 'grid')
        return {
          op: { op: 'day.patch', date, grid: str(value) },
          coalesceKey: `days:${date}#grid`,
          scope: `day:${date}`,
        };
      if (field === 'summary')
        return {
          op: { op: 'day.patch', date, summary: str(value) },
          coalesceKey: `days:${date}#summary`,
          scope: `day:${date}`,
        };
      if (field === 'mood')
        return {
          op: { op: 'day.patch', date, mood: iconValue(value) },
          scope: `day:${date}`,
        };
      if (field === 'weather')
        return {
          op: { op: 'day.patch', date, weather: iconValue(value) },
          scope: `day:${date}`,
        };
      return null;
    }
    case 'todo': {
      const id = p[1];
      const field = p[2];
      if (!id || !field) return null;
      const scope = ctxScope(current);
      if (field === 'text')
        return {
          op: { op: 'todo.patch', id, text: str(value) },
          coalesceKey: `todos:${id}#text`,
          scope,
        };
      if (field === 'done')
        return {
          op: { op: 'todo.patch', id, done: value === true },
          coalesceKey: `todos:${id}#done`,
          scope,
        };
      return null;
    }
    case 'habit': {
      const month = p[1];
      const idx = Number(p[2]);
      const field = p[3];
      if (!month || (idx !== 0 && idx !== 1) || field !== 'name') return null;
      return {
        op: { op: 'habit.patch', month, idx, name: str(value) },
        coalesceKey: `habits:${month}/${idx}#name`,
        scope: `month:${month}`,
      };
    }
    case 'habit-check': {
      const month = p[1];
      const idx = Number(p[2]);
      const day = Number(p[3]);
      if (!month || (idx !== 0 && idx !== 1) || !Number.isInteger(day)) return null;
      return {
        op: { op: 'habit.check', month, idx, day, checked: value === true },
        scope: `month:${month}`,
      };
    }
    case 'month': {
      const month = p[1];
      const field = p[2];
      if (!month || !field) return null;
      if (field === 'rate')
        return {
          op: { op: 'month.patch', month, rate: Number(value) },
          coalesceKey: `months:${month}#rate`,
          scope: `month:${month}`,
        };
      if (field === 'income' || field === 'expense' || field === 'balance' || field === 'saving')
        return {
          op: {
            op: 'month.patch',
            month,
            [field]: str(value),
          } as Op,
          coalesceKey: `months:${month}#${field}`,
          scope: `month:${month}`,
        };
      return null;
    }
    case 'list': {
      const id = p[1];
      const field = p[2];
      if (!id || !field) return null;
      const scope = ctxScope(current);
      if (field === 'text')
        return {
          op: { op: 'list.patch', id, text: str(value) },
          coalesceKey: `list_items:${id}#text`,
          scope,
        };
      if (field === 'city')
        return {
          op: { op: 'list.patch', id, city: str(value) },
          coalesceKey: `list_items:${id}#city`,
          scope,
        };
      if (field === 'done')
        return {
          op: { op: 'list.patch', id, done: value === true },
          coalesceKey: `list_items:${id}#done`,
          scope,
        };
      return null;
    }
    case 'reading': {
      const id = p[1];
      const field = p[2];
      if (!id || !field) return null;
      const scope = ctxScope(current);
      if (field === 'rate')
        return {
          op: { op: 'reading.patch', id, rate: Number(value) },
          coalesceKey: `readings:${id}#rate`,
          scope,
        };
      if (field === 'title' || field === 'author' || field === 'note')
        return {
          op: {
            op: 'reading.patch',
            id,
            [field]: str(value),
          } as Op,
          coalesceKey: `readings:${id}#${field}`,
          scope,
        };
      return null;
    }
    case 'movie': {
      const id = p[1];
      const field = p[2];
      if (!id || !field) return null;
      const scope = ctxScope(current);
      if (field === 'rate')
        return {
          op: { op: 'movie.patch', id, rate: Number(value) },
          coalesceKey: `movies:${id}#rate`,
          scope,
        };
      if (field === 'title' || field === 'released')
        return {
          op: { op: 'movie.patch', id, [field]: str(value) } as Op,
          coalesceKey: `movies:${id}#${field}`,
          scope,
        };
      if (field === 'note')
        return {
          op: { op: 'movie.patch', id, note: str(value) },
          coalesceKey: `movies:${id}#note`,
          scope,
        };
      return null;
    }
    case 'year': {
      const y = Number(p[1]);
      const field = p[2];
      if (!Number.isInteger(y) || !field) return null;
      if (field === 'planRate' || field === 'momentsRate')
        return {
          op: {
            op: 'year.patch',
            year: y,
            [field]: Number(value),
          } as Op,
          coalesceKey: `years:${y}#${field}`,
          scope: `year:${y}`,
        };
      if (field === 'notes' || field === 'sentence' || field === 'moments')
        return {
          op: {
            op: 'year.patch',
            year: y,
            [field]: str(value),
          } as Op,
          coalesceKey: `years:${y}#${field}`,
          scope: `year:${y}`,
        };
      return null;
    }
    case 'project': {
      const id = p[1];
      const field = p[2];
      if (!id || !field) return null;
      if (field === 'week') {
        const i = Number(p[3]);
        if (!Number.isInteger(i) || i < 0 || i > 6) return null;
        return {
          op: { op: 'project.patch', id, weekMask: Number(value) },
          coalesceKey: `projects:${id}#weekMask`,
          scope: `project:${id}`,
        };
      }
      if (field === 'title' || field === 'goals' || field === 'summary')
        return {
          op: {
            op: 'project.patch',
            id,
            [field]: str(value),
          } as Op,
          coalesceKey: `projects:${id}#${field}`,
          scope: `project:${id}`,
        };
      if (field === 'priority') {
        const v = str(value);
        if (v !== 'A' && v !== 'B' && v !== 'C') return null;
        return {
          op: { op: 'project.patch', id, priority: v },
          coalesceKey: `projects:${id}#priority`,
          scope: `project:${id}`,
        };
      }
      if (field === 'date') {
        const d = str(value);
        return {
          op: { op: 'project.patch', id, date: d === '' ? null : d },
          coalesceKey: `projects:${id}#date`,
          scope: `project:${id}`,
        };
      }
      if (field === 'mood')
        return {
          op: { op: 'project.patch', id, mood: iconValue(value) },
          scope: `project:${id}`,
        };
      // [Project-v2 p2] 组小标题：project:<id>:group:<grp>:title
      if (field === 'group') {
        const grp = Number(p[3]);
        if (!Number.isInteger(grp) || grp < 0 || p[4] !== 'title') return null;
        return {
          op: { op: 'project.group', projectId: id, grp, title: str(value) },
          coalesceKey: `project_groups:${id}/${grp}#title`,
          scope: `project:${id}`,
        };
      }
      return null;
    }
    case 'pitem': {
      const id = p[1];
      const grp = Number(p[2]);
      const idx = Number(p[3]);
      const field = p[4];
      // [Project-v2 p1] 组模型放开：grp/idx 不再限 3×5
      if (!id || !Number.isInteger(grp) || grp < 0) return null;
      if (!Number.isInteger(idx) || idx < 0 || !field) return null;
      if (field === 'text')
        return {
          op: { op: 'project.item', projectId: id, grp, idx, text: str(value) },
          coalesceKey: `project_items:${id}/${grp}/${idx}#text`,
          scope: `project:${id}`,
        };
      if (field === 'done')
        return {
          op: { op: 'project.item', projectId: id, grp, idx, done: value === true },
          coalesceKey: `project_items:${id}/${grp}/${idx}#done`,
          scope: `project:${id}`,
        };
      return null;
    }
    default:
      return null;
  }
}

/** 新增行（占位行首次输入 / ＋添加）；ctx：todo=月份，其它=年份 */
export function addOp(
  tpl: string,
  ctx: string,
  id: string,
  field?: string,
  value?: unknown,
): BindResult | null {
  switch (tpl) {
    case 'todo':
      return {
        op: {
          op: 'todo.add',
          id,
          month: ctx,
          text: field === 'text' ? str(value) : '',
          done: field === 'done' ? true : false,
        },
        scope: `month:${ctx}`,
      };
    case 'wish':
    case 'shopping':
      return {
        op: {
          op: 'list.add',
          id,
          year: Number(ctx),
          list: tpl,
          text: field === 'text' ? str(value) : '',
          done: field === 'done' ? true : false,
        },
        scope: `year:${ctx}`,
      };
    case 'travel': {
      const base = { op: 'list.add' as const, id, year: Number(ctx), list: 'travel' as const };
      const op: Op =
        field === 'city'
          ? { ...base, city: str(value) }
          : field === 'text'
            ? { ...base, text: str(value) }
            : field === 'done'
              ? { ...base, done: true }
              : { ...base, city: '', text: '' };
      return { op, scope: `year:${ctx}` };
    }
    case 'reading': {
      const base = { op: 'reading.add' as const, id, year: Number(ctx) };
      const op: Op =
        field === 'author'
          ? { ...base, author: str(value) }
          : field === 'note'
            ? { ...base, note: str(value) }
            : field === 'rate'
              ? { ...base, rate: Number(value) }
              : { ...base, title: str(value ?? '') };
      return { op, scope: `year:${ctx}` };
    }
    case 'movie': {
      const base = { op: 'movie.add' as const, id, year: Number(ctx) };
      const op: Op =
        field === 'rate'
          ? { ...base, rate: Number(value) }
          : field === 'released'
            ? { ...base, released: str(value) }
            : field === 'note'
              ? { ...base, note: str(value) }
              : { ...base, title: str(value ?? '') };
      return { op, scope: `year:${ctx}` };
    }
    default:
      return null;
  }
}

/** 删除行；ctx：todo=月份，其它=年份 */
export function delOp(tpl: string, ctx: string, id: string): BindResult | null {
  switch (tpl) {
    case 'todo':
      return { op: { op: 'todo.delete', id }, scope: `month:${ctx}` };
    case 'wish':
    case 'shopping':
    case 'travel':
      return { op: { op: 'list.delete', id }, scope: `year:${ctx}` };
    case 'reading':
      return { op: { op: 'reading.delete', id }, scope: `year:${ctx}` };
    case 'movie':
      return { op: { op: 'movie.delete', id }, scope: `year:${ctx}` };
    default:
      return null;
  }
}

/** 行级新增写入本地缓存（乐观更新） */
export function pushLocalRow(scope: string, tpl: string, id: string): void {
  if (scope.startsWith('month:')) {
    const month = scope.slice(6);
    store.patchLocal<MonthView>(scope, (m) => {
      if (tpl === 'todo')
        m.todos.push({
          id,
          month,
          text: '',
          done: false,
          position: m.todos.length + 1,
        });
    });
    return;
  }
  if (scope.startsWith('year:')) {
    const year = Number(scope.slice(5));
    store.patchLocal<YearView>(scope, (y) => {
      if (tpl === 'wish' || tpl === 'shopping')
        y[tpl].push({
          id,
          year,
          list: tpl,
          text: '',
          city: '',
          done: false,
          position: y[tpl].length + 1,
        });
      if (tpl === 'travel')
        y.travel.push({
          id,
          year,
          list: 'travel',
          text: '',
          city: '',
          done: false,
          position: y.travel.length + 1,
        });
      if (tpl === 'reading')
        y.readings.push({
          id,
          year,
          title: '',
          author: '',
          rate: 0,
          note: '',
          position: y.readings.length + 1,
        });
      if (tpl === 'movie')
        y.movies.push({
          id,
          year,
          title: '',
          released: '',
          rate: 0,
          note: '',
          position: y.movies.length + 1,
        });
    });
    return;
  }
  if (scope === 'projects') {
    store.patchLocal<ProjectBrief[]>('projects', (list) => {
      list.push({
        id,
        title: '',
        priority: 'B',
        date: null,
        doneCount: 0,
        filledCount: 0,
      });
    });
  }
}

function removeLocalRow(scope: string, tpl: string, id: string): void {
  if (scope.startsWith('month:')) {
    store.patchLocal<MonthView>(scope, (m) => {
      m.todos = m.todos.filter((t) => t.id !== id);
    });
    return;
  }
  if (scope.startsWith('year:')) {
    store.patchLocal<YearView>(scope, (y) => {
      const drop = <T extends { id: string }>(l: T[]): T[] => l.filter((x) => x.id !== id);
      if (tpl === 'wish') y.wish = drop(y.wish);
      if (tpl === 'travel') y.travel = drop(y.travel);
      if (tpl === 'shopping') y.shopping = drop(y.shopping);
      if (tpl === 'reading') y.readings = drop(y.readings);
      if (tpl === 'movie') y.movies = drop(y.movies);
    });
  }
}

/** 乐观更新：把 Op 的效果直接写进 store 缓存 */
export function applyLocal(r: BindResult): void {
  const op = r.op;
  const scope = r.scope;
  switch (op.op) {
    case 'slot.set':
      store.patchLocal<DayView>(scope, (d) => {
        const k = String(op.hour);
        if (op.text.trim() === '') delete d.slots[k];
        else d.slots[k] = op.text;
      });
      return;
    case 'slot.clear':
      store.patchLocal<DayView>(scope, (d) => {
        delete d.slots[String(op.hour)];
      });
      return;
    case 'day.patch':
      store.patchLocal<DayView>(scope, (d) => {
        if (op.grid !== undefined) d.grid = op.grid;
        if (op.summary !== undefined) d.summary = op.summary;
        if (op.mood !== undefined) d.mood = op.mood;
        if (op.weather !== undefined) d.weather = op.weather;
      });
      return;
    case 'month.patch':
      store.patchLocal<MonthView>(scope, (m) => {
        if (op.rate !== undefined) m.rate = op.rate;
        if (op.income !== undefined) m.money.income = op.income;
        if (op.expense !== undefined) m.money.expense = op.expense;
        if (op.balance !== undefined) m.money.balance = op.balance;
        if (op.saving !== undefined) m.money.saving = op.saving;
      });
      return;
    case 'todo.add':
      pushLocalRow(scope, 'todo', op.id ?? '');
      return;
    case 'todo.patch':
      store.patchLocal<MonthView>(scope, (m) => {
        const t = m.todos.find((x) => x.id === op.id);
        if (!t) return;
        if (op.text !== undefined) t.text = op.text;
        if (op.done !== undefined) t.done = op.done;
      });
      return;
    case 'todo.delete':
      removeLocalRow(scope, 'todo', op.id);
      return;
    case 'habit.patch':
      store.patchLocal<MonthView>(scope, (m) => {
        const h = m.habits[op.idx];
        if (h && op.name !== undefined) h.name = op.name;
      });
      return;
    case 'habit.check':
      store.patchLocal<MonthView>(scope, (m) => {
        const h = m.habits[op.idx];
        if (!h) return;
        const i = h.checked.indexOf(op.day);
        if (op.checked && i < 0) h.checked.push(op.day);
        if (!op.checked && i >= 0) h.checked.splice(i, 1);
        h.checked.sort((a, b) => a - b);
      });
      return;
    case 'year.patch':
      store.patchLocal<YearView>(scope, (y) => {
        if (op.planRate !== undefined) y.planRate = op.planRate;
        if (op.notes !== undefined) y.notes = op.notes;
        if (op.sentence !== undefined) y.sentence = op.sentence;
        if (op.moments !== undefined) y.moments = op.moments;
        if (op.momentsRate !== undefined) y.momentsRate = op.momentsRate;
      });
      return;
    case 'list.add':
      pushLocalRow(scope, op.list, op.id ?? '');
      return;
    case 'list.patch':
      store.patchLocal<YearView>(scope, (y) => {
        for (const l of [y.wish, y.travel, y.shopping]) {
          const it: ListItem | undefined = l.find((x) => x.id === op.id);
          if (it) {
            if (op.text !== undefined) it.text = op.text;
            if (op.city !== undefined) it.city = op.city;
            if (op.done !== undefined) it.done = op.done;
            return;
          }
        }
      });
      return;
    case 'list.delete':
      store.patchLocal<YearView>(scope, (y) => {
        for (const key of ['wish', 'travel', 'shopping'] as const) {
          const l = y[key];
          const i = l.findIndex((x) => x.id === op.id);
          if (i >= 0) {
            l.splice(i, 1);
            return;
          }
        }
      });
      return;
    case 'reading.add':
      pushLocalRow(scope, 'reading', op.id ?? '');
      return;
    case 'reading.patch':
      store.patchLocal<YearView>(scope, (y) => {
        const it = y.readings.find((x) => x.id === op.id);
        if (!it) return;
        if (op.title !== undefined) it.title = op.title;
        if (op.author !== undefined) it.author = op.author;
        if (op.rate !== undefined) it.rate = op.rate;
        if (op.note !== undefined) it.note = op.note;
      });
      return;
    case 'reading.delete':
      store.patchLocal<YearView>(scope, (y) => {
        y.readings = y.readings.filter((x) => x.id !== op.id);
      });
      return;
    case 'movie.add':
      pushLocalRow(scope, 'movie', op.id ?? '');
      return;
    case 'movie.patch':
      store.patchLocal<YearView>(scope, (y) => {
        const it = y.movies.find((x) => x.id === op.id);
        if (!it) return;
        if (op.title !== undefined) it.title = op.title;
        if (op.released !== undefined) it.released = op.released;
        if (op.rate !== undefined) it.rate = op.rate;
        if (op.note !== undefined) it.note = op.note;
      });
      return;
    case 'movie.delete':
      store.patchLocal<YearView>(scope, (y) => {
        y.movies = y.movies.filter((x) => x.id !== op.id);
      });
      return;
    case 'project.create':
      store.patchLocal<ProjectBrief[]>('projects', (list) => {
        list.push({
          id: op.id ?? '',
          title: op.title ?? '',
          priority: op.priority ?? 'B',
          date: op.date ?? null,
          doneCount: 0,
          filledCount: 0,
        });
      });
      return;
    case 'project.patch':
      store.patchLocal<Project>(scope, (pr) => {
        if (op.title !== undefined) pr.title = op.title;
        if (op.priority !== undefined) pr.priority = op.priority;
        if (op.date !== undefined) pr.date = op.date;
        if (op.mood !== undefined) pr.mood = op.mood;
        if (op.goals !== undefined) pr.goals = op.goals;
        if (op.summary !== undefined) pr.summary = op.summary;
        if (op.weekMask !== undefined) pr.weekMask = op.weekMask;
      });
      if (op.title !== undefined) {
        const title = op.title;
        store.patchLocal<ProjectBrief[]>('projects', (list) => {
          const b = list.find((x) => x.id === op.id);
          if (b) b.title = title;
        });
      }
      return;
    case 'project.item':
      store.patchLocal<Project>(scope, (pr) => {
        const it = pr.groups.find((g) => g.grp === op.grp)?.items.find((x) => x.idx === op.idx);
        if (!it) return;
        if (op.text !== undefined) it.text = op.text;
        if (op.done !== undefined) it.done = op.done;
      });
      return;
    case 'project.item.add':
      store.patchLocal<Project>(scope, (pr) => {
        const g = pr.groups.find((x) => x.grp === op.grp);
        if (!g) return;
        const idx = g.items.reduce((m, x) => Math.max(m, x.idx + 1), 0);
        g.items.push({ grp: op.grp, idx, text: op.text ?? '', done: op.done ?? false });
      });
      return;
    case 'project.item.remove':
      store.patchLocal<Project>(scope, (pr) => {
        const g = pr.groups.find((x) => x.grp === op.grp);
        if (g) g.items = g.items.filter((x) => x.idx !== op.idx);
      });
      return;
    case 'project.group.add':
      store.patchLocal<Project>(scope, (pr) => {
        const grp = pr.groups.reduce((m, x) => Math.max(m, x.grp + 1), 0);
        pr.groups.push({ grp, title: '', items: [] });
      });
      return;
    case 'project.group':
      store.patchLocal<Project>(scope, (pr) => {
        const g = pr.groups.find((x) => x.grp === op.grp);
        if (g) g.title = op.title;
      });
      return;
    default:
      return;
  }
}

function paintDiamonds(wrap: HTMLElement, val: number): void {
  [...wrap.querySelectorAll('button')].forEach((b, i) => {
    b.classList.toggle('on', i < val);
    b.textContent = i < val ? '◆' : '◇';
  });
}

function paintIcons(wrap: HTMLElement, val: number): void {
  [...wrap.querySelectorAll('button')].forEach((b, i) => {
    b.classList.toggle('on', i === val);
  });
}

export function errMsg(e: unknown): string {
  return e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e);
}

let rerender: () => void = () => {};

/* 优先级徽章长按状态（wire 内使用） */
let lpTimer: ReturnType<typeof setTimeout> | null = null;
let lpFired = false;
function lpCancel(): void {
  if (lpTimer) {
    clearTimeout(lpTimer);
    lpTimer = null;
  }
}

/** main.ts 注入：局部操作（添加/删除行、撤销后）触发整页重渲染 */
export function setRerender(fn: () => void): void {
  rerender = fn;
}

/** 撤销一条 change；UndoConflict 时 confirm 后带 force 重发（docs/06 §7） */
export async function undoChange(id: string): Promise<void> {
  if (!id) return;
  const send = async (body: Record<string, unknown>): Promise<UndoResponse> =>
    api.post<UndoResponse>(`api/changes/${id}/undo`, body);
  try {
    const res = await send({});
    store.invalidate(res.scopes);
    toast(t('toast.undone'));
    rerender();
  } catch (e) {
    if (e instanceof ApiError && e.code === 'UndoConflict') {
      const keys = Array.isArray(e.details['keys'])
        ? (e.details['keys'] as string[]).join(t('common.listSep'))
        : '';
      if (!confirm(t('toast.undoConflict', { keys }))) return;
      try {
        const res = await send({ force: true });
        store.invalidate(res.scopes);
        toast(t('toast.undone'));
        rerender();
      } catch (e2) {
        toast(errMsg(e2));
      }
      return;
    }
    toast(errMsg(e));
  }
}

/** [Project-redesign p1] 新建 2 步之「保存」：project.create(带 title) → 进详情 */
function saveNewProject(): void {
  const inp = document.getElementById('newTitle') as HTMLInputElement | null;
  const title = inp?.value.trim() ?? '';
  projUi.newOpen = false;
  closePopups();
  const id = uuid();
  const op: Op = { op: 'project.create', id, title };
  sync.enqueue(op, { debounceMs: 0, scope: 'projects' });
  applyLocal({ op, scope: 'projects' });
  router.go({ view: 'project', id });
  requestAnimationFrame(() => {
    document.querySelector<HTMLInputElement>('.pd-title')?.focus();
  });
}

/**
 * [Project-v2 p2] 「删除」= project.hardDelete 物理删除（不可即时恢复，
 * 可在「最近修改」撤销整案）。确认文案说明可撤销；成功后 toast 带撤销。
 */
async function delProject(id: string): Promise<void> {
  projUi.menuOpen = false;
  if (!id) return;
  const title = store.peek<Project>(`project:${id}`)?.title ?? '';
  // [Project-v2 p3] 项目页原生 confirm() → agenda 风格统一确认 sheet
  const ok = await openConfirm({
    title: t('project.confirmDelTitle'),
    body: t('project.hardDelConfirm', { title: title || t('project.untitled') }),
    ok: t('project.hardDelOk'),
    danger: true,
  });
  if (!ok) return;
  try {
    // 先落盘该项目在队列里的待写 Op（如标题防抖），再删除，避免 patch 落在 delete 后 404
    await sync.flush();
    const res = await api.post<ApplyOpsResponse>('api/ops', {
      ops: [{ op: 'project.hardDelete', id }],
    });
    store.invalidate(res.scopes);
    if (res.changeId) {
      const cid = res.changeId;
      toast(t('toast.projectDeleted'), { label: t('toast.undo'), onClick: () => void undoChange(cid) });
    } else {
      toast(t('toast.projectDeleted'));
    }
    const list = await store.projects();
    router.go(list[0] ? { view: 'project', id: list[0].id } : { view: 'project' });
  } catch (e) {
    toast(errMsg(e));
  }
}

/**
 * [Project-redesign p2] 归档 = project.delete 软删（进「已归档」组），
 * 4 秒可撤销 toast；与删除共用现成 undo 链。
 */
async function archiveProject(id: string): Promise<void> {
  if (!id) return;
  projUi.menuOpen = false;
  try {
    await sync.flush();
    const res = await api.post<ApplyOpsResponse>('api/ops', {
      ops: [{ op: 'project.delete', id }],
    });
    store.invalidate([...res.scopes, 'projects:archived']);
    if (res.changeId) {
      const cid = res.changeId;
      toast(t('toast.projectArchived'), {
        label: t('toast.undo'),
        onClick: () => void undoChange(cid),
      });
    } else {
      toast(t('toast.projectArchived'));
    }
    const r = router.currentRoute();
    if (r.view === 'project' && r.id === id) {
      const list = await store.projects();
      router.go(list[0] ? { view: 'project', id: list[0].id } : { view: 'project' });
    } else {
      rerender();
    }
  } catch (e) {
    toast(errMsg(e));
  }
}

/** [Project-redesign p2] 恢复 = project.unarchive（清 deleted_at），落盘后重取详情 */
async function restoreProject(id: string): Promise<void> {
  if (!id) return;
  try {
    sync.enqueue({ op: 'project.unarchive', id }, { debounceMs: 0, scope: `project:${id}` });
    await sync.flush();
    store.invalidate(['projects', 'projects:archived', `project:${id}`]);
    rerender();
  } catch (e) {
    toast(errMsg(e));
  }
}

/**
 * 事件委托：input / change / click（docs/06 §4，替代 prototype 的 view 监听器）
 */
/**
 * [Project-v2 p2] 项目组占位行首次输入/勾选 → project.item.add（带该值），
 * 乐观更新后把整行控件的 data-bind 重写为真实坐标并清 data-ghost，
 * 之后按普通行处理（与 ghost.ts 的清单占位行语义一致）。
 */
function addGhostPitem(el: HTMLInputElement, field: string, value: unknown): void {
  const id = el.dataset.ctx ?? '';
  const grp = Number(el.dataset.g);
  if (!id || !Number.isInteger(grp) || grp < 0) return;
  const scope = `project:${id}`;
  const op: Op =
    field === 'done'
      ? { op: 'project.item.add', projectId: id, grp, done: true }
      : { op: 'project.item.add', projectId: id, grp, text: str(value) };
  consumeGhost(el.dataset.gkey ?? '', Number(el.dataset.gslot ?? -1));
  sync.enqueue(op, { debounceMs: field === 'done' ? 0 : 400, scope });
  applyLocal({ op, scope });
  // 刚 push 的本地行 = 组内最大 idx；重写整行坐标
  const g = store.peek<Project>(scope)?.groups.find((x) => x.grp === grp);
  const idx = g && g.items.length > 0 ? Math.max(...g.items.map((x) => x.idx)) : 0;
  el.closest('.bullet')
    ?.querySelectorAll<HTMLElement>('[data-ghost]')
    .forEach((n) => {
      delete n.dataset.ghost;
      const f = (n.dataset.bind ?? '').split(':').pop();
      n.dataset.bind = `pitem:${id}:${grp}:${idx}:${f}`;
    });
  // 进度带/组计数是渲染期派生：防抖落库后补一次重渲染（焦点保持由 store 渲染层负责）
  setTimeout(() => rerender(), field === 'done' ? 150 : 650);
}

export function wire(root: HTMLElement): void {
  if (root.dataset.wired === '1') return;
  root.dataset.wired = '1';

  /* [Project-redesign p1] 优先级徽章长按 500ms → A/B/C 弹层（移动）；桌面 hover 弹层走 CSS */
  root.addEventListener(
    'touchstart',
    (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>(
        '[data-act="cycle-prio"]',
      );
      if (!el) return;
      lpFired = false;
      lpCancel();
      lpTimer = setTimeout(() => {
        lpFired = true;
        projUi.prioPick = true;
        projUi.menuOpen = false;
        rerender();
      }, 500);
    },
    { passive: true },
  );
  root.addEventListener('touchend', () => {
    lpCancel();
    setTimeout(() => {
      lpFired = false;
    }, 350);
  });
  root.addEventListener('touchmove', lpCancel, { passive: true });
  root.addEventListener('touchcancel', lpCancel);

  /* [Project-redesign p1] 新建抽屉：Enter = 保存 */
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const el = e.target as HTMLElement | null;
    if (!(el instanceof HTMLInputElement) || el.id !== 'newTitle') return;
    e.preventDefault();
    el.closest<HTMLElement>('.pop-card')
      ?.querySelector<HTMLElement>('[data-act="save-new-project"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

  root.addEventListener('input', (e) => {
    const el = e.target as HTMLElement | null;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
    if (el instanceof HTMLInputElement && el.type === 'checkbox') return;
    const bind = el.dataset.bind;
    if (!bind) return;
    const value = el.value;
    if (el.dataset.ghost === '1' && el.dataset.tpl === 'pitem' && el instanceof HTMLInputElement) {
      addGhostPitem(el, fieldOf(bind), value);
      return;
    }
    if (el.dataset.ghost === '1') {
      // 占位行第一次输入：先发 *.add（带这个 id 和当前值），之后按普通行处理
      const r = addOp(
        el.dataset.tpl ?? '',
        el.dataset.ctx ?? '',
        el.dataset.id ?? '',
        fieldOf(bind),
        value,
      );
      if (!r) return;
      consumeGhost(el.dataset.gkey ?? '', Number(el.dataset.gslot ?? -1));
      // P3-1：清整行的 data-ghost（兄弟控件也要清），之后全行按普通行处理，
      // 避免勾选再发同 id 的 *.add → 服务端 Conflict
      el.closest('div[data-id]')
        ?.querySelectorAll('[data-ghost]')
        .forEach((n) => delete (n as HTMLElement).dataset.ghost);
      sync.enqueue(r.op, { debounceMs: 0, scope: r.scope });
      pushLocalRow(r.scope, el.dataset.tpl ?? '', el.dataset.id ?? '');
      return;
    }
    const r = toOp(bind, value, { scope: el.dataset.scope });
    if (!r) return;
    sync.enqueue(r.op, { coalesceKey: r.coalesceKey, debounceMs: 400, scope: r.scope });
    applyLocal(r);
    el.closest('.hour')?.classList.toggle('filled', !!value);
  });

  root.addEventListener('change', (e) => {
    const el = e.target as HTMLElement | null;
    if (!(el instanceof HTMLInputElement) || el.type !== 'checkbox') return;
    const bind = el.dataset.bind;
    if (!bind) return;
    if (el.dataset.ghost === '1' && el.dataset.tpl === 'pitem') {
      addGhostPitem(el, 'done', true);
      return;
    }
    if (el.dataset.ghost === '1') {
      const r = addOp(
        el.dataset.tpl ?? '',
        el.dataset.ctx ?? '',
        el.dataset.id ?? '',
        'done',
        true,
      );
      if (!r) return;
      consumeGhost(el.dataset.gkey ?? '', Number(el.dataset.gslot ?? -1));
      // P3-1：清整行的 data-ghost（兄弟控件也要清），之后全行按普通行处理
      el.closest('div[data-id]')
        ?.querySelectorAll('[data-ghost]')
        .forEach((n) => delete (n as HTMLElement).dataset.ghost);
      sync.enqueue(r.op, { debounceMs: 0, scope: r.scope });
      pushLocalRow(r.scope, el.dataset.tpl ?? '', el.dataset.id ?? '');
      el.closest('.todo')?.classList.toggle('done', el.checked);
      return;
    }
    const r = toOp(bind, el.checked, { scope: el.dataset.scope });
    if (!r) return;
    sync.enqueue(r.op, { coalesceKey: r.coalesceKey, debounceMs: 0, scope: r.scope });
    applyLocal(r);
    el.closest('.todo')?.classList.toggle('done', el.checked);
    el.closest('.bullet')?.classList.toggle('done', el.checked);
  });

  root.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    const bind = el.dataset.bind ?? '';
    const v = Number(el.dataset.v);
    switch (act) {
      case 'rate': {
        const wrap = el.closest<HTMLElement>('.diamonds');
        const cur = Number(wrap?.dataset.val ?? 0);
        const next = cur === v ? 0 : v; // 再点一次取消
        const r = toOp(bind, next, { scope: el.dataset.scope });
        if (!r) return;
        sync.enqueue(r.op, { coalesceKey: r.coalesceKey, debounceMs: 0, scope: r.scope });
        applyLocal(r);
        if (wrap) {
          wrap.dataset.val = String(next);
          paintDiamonds(wrap, next);
        }
        return;
      }
      case 'pick': {
        const wrap = el.closest<HTMLElement>('.icon-row');
        const cur = Number(wrap?.dataset.val ?? -1);
        const next = cur === v ? null : v; // 再点一次取消
        const r = toOp(bind, next, { scope: el.dataset.scope });
        if (!r) return;
        sync.enqueue(r.op, { debounceMs: 0, scope: r.scope });
        applyLocal(r);
        if (wrap) {
          wrap.dataset.val = String(next ?? -1);
          paintIcons(wrap, next ?? -1);
        }
        return;
      }
      case 'toggle': {
        if (bind.startsWith('pitem:')) {
          // 项目圆点：勾选切换（[Project-redesign p1] 勾选后整页重渲染，
          // 进度带格数 / 列表进度环由 patchLocal 的 store 缓存即时驱动 +1）
          const bullet = el.closest('.bullet');
          const next = !bullet?.classList.contains('done');
          const r = toOp(bind, next, { scope: el.dataset.scope });
          if (!r) return;
          sync.enqueue(r.op, { coalesceKey: r.coalesceKey, debounceMs: 0, scope: r.scope });
          applyLocal(r);
          bullet?.classList.toggle('done', next);
          el.classList.toggle('on', next);
          rerender();
          return;
        }
        // 项目星期字母：切换 weekMask 的位
        const wrap = el.closest<HTMLElement>('.weekdays');
        const mask = Number(wrap?.dataset.mask ?? 0);
        const spans = wrap ? [...wrap.querySelectorAll('span')] : [];
        const i = spans.indexOf(el);
        if (i < 0) return;
        const next = mask ^ (1 << i);
        const r = toOp(bind, next, { scope: el.dataset.scope });
        if (!r) return;
        sync.enqueue(r.op, { debounceMs: 0, scope: r.scope });
        applyLocal(r);
        el.classList.toggle('on');
        return;
      }
      case 'habit': {
        const checked = !el.classList.contains('on');
        const r = toOp(bind, checked, { scope: el.dataset.scope });
        if (!r) return;
        sync.enqueue(r.op, { debounceMs: 0, scope: r.scope });
        applyLocal(r);
        el.classList.toggle('on', checked);
        const month = bind.split(':')[1] ?? '';
        const idx = Number(bind.split(':')[2]);
        const m = store.peek<MonthView>(`month:${month}`);
        const sheet = el.closest<HTMLElement>('.sheet');
        const count = sheet?.querySelector<HTMLElement>('.habit-count');
        if (m && count) {
          const dim = Number(sheet?.dataset.dim ?? 0);
          count.textContent = t('month.habitCount', {
            n: m.habits[idx]?.checked.length ?? 0,
            d: dim,
          });
        }
        return;
      }
      case 'add-item': {
        const tpl = el.dataset.tpl ?? '';
        const ctx = el.dataset.ctx ?? '';
        const id = uuid();
        const r = addOp(tpl, ctx, id);
        if (!r) return;
        sync.enqueue(r.op, { debounceMs: 0, scope: r.scope });
        pushLocalRow(r.scope, tpl, id);
        rerender();
        requestAnimationFrame(() => {
          document
            .querySelector<HTMLInputElement>(`[data-id="${id}"] input[type=text]`)
            ?.focus();
        });
        return;
      }
      case 'add-moment': {
        // 「难忘的瞬间」加一条：从同 sheet 的 moments textarea 定位年份，
        // 追加「· 」项目符号起头的新条目（与纸本一致），乐观更新后聚焦文末。
        const ta = el
          .closest<HTMLElement>('.sheet')
          ?.querySelector<HTMLTextAreaElement>('textarea[data-bind^="year:"]');
        const p = (ta?.dataset.bind ?? '').split(':');
        const year = Number(p[1]);
        if (p[0] !== 'year' || p[2] !== 'moments' || !Number.isInteger(year)) return;
        const scope = `year:${year}`;
        // 以 textarea 当前显示值为基底追加（用户所见即真源）：
        // store.peek 在「SSE change 事件先于 POST 响应到达 → 缓存失效」的竞态下会读到空，
        // 导致连点两次只留一条。textarea 与 applyLocal 同步更新，不受缓存失效影响。
        const cur = ta?.value ?? store.peek<YearView>(scope)?.moments ?? '';
        const next = cur ? `${cur}\n· ` : '· ';
        const op: Op = { op: 'year.patch', year, moments: next };
        sync.enqueue(op, { coalesceKey: `years:${year}#moments`, debounceMs: 0, scope });
        applyLocal({ op, scope });
        if (ta) {
          ta.value = next;
          ta.focus();
          ta.setSelectionRange(next.length, next.length);
          ta.scrollIntoView?.({ block: 'nearest' });
        }
        return;
      }
      case 'del-item': {
        const tpl = el.dataset.tpl ?? '';
        const ctx = el.dataset.ctx ?? '';
        const id = el.dataset.id ?? '';
        const r = delOp(tpl, ctx, id);
        if (!r) return;
        sync.enqueue(r.op, { debounceMs: 0, scope: r.scope });
        removeLocalRow(r.scope, tpl, id);
        rerender();
        return;
      }
      case 'multi-tick': {
        const key = `${el.dataset.g}:${el.dataset.i}`;
        const sel = projUi.multi.sel;
        if (sel.has(key)) sel.delete(key);
        else sel.add(key);
        rerender();
        return;
      }
      case 'multi-cancel':
        projUi.multi.on = false;
        projUi.multi.sel.clear();
        rerender();
        return;
      case 'multi-done': {
        // 确认勾选：N 条 project.item done=true 同一 tick 入队 → 一次 change 整体可撤销
        const id = el.dataset.id ?? router.currentRoute().id ?? '';
        if (!id) return;
        const p = store.peek<Project>(`project:${id}`);
        if (!p) return;
        for (const key of [...projUi.multi.sel]) {
          const g = Number(key.split(':')[0]);
          const i = Number(key.split(':')[1]);
          if (!(g >= 0) || !(i >= 0)) continue;
          const it = p.groups.find((x) => x.grp === g)?.items.find((x) => x.idx === i);
          if (!it || it.text.trim() === '' || it.done) continue;
          const op: Op = {
            op: 'project.item',
            projectId: id,
            grp: g,
            idx: i,
            done: true,
          };
          sync.enqueue(op, { debounceMs: 0, scope: `project:${id}` });
          applyLocal({ op, scope: `project:${id}` });
        }
        projUi.multi.on = false;
        projUi.multi.sel.clear();
        rerender();
        return;
      }
      case 'goto-day':
        router.go({ view: 'day', date: el.dataset.date });
        return;
      case 'goto-view':
        router.go({
          view: (el.dataset.view ?? 'cards') as router.RouteView,
          date: router.currentRoute().date,
        });
        return;
      case 'goto-month':
        router.go({ view: 'month', date: el.dataset.date });
        return;
      case 'pick-project':
        router.go({ view: 'project', id: el.dataset.id });
        return;
      case 'new-project':
        projUi.newOpen = true;
        closePopups();
        rerender();
        requestAnimationFrame(() =>
          document.getElementById('newTitle')?.focus(),
        );
        return;
      case 'save-new-project':
        saveNewProject();
        return;
      case 'cancel-new-project':
        projUi.newOpen = false;
        rerender();
        return;
      case 'proj-filter': {
        const v = el.dataset.v;
        projUi.filter = v === 'A' || v === 'B' || v === 'C' ? v : 'all';
        closePopups();
        rerender();
        return;
      }
      case 'proj-group':
        toggleGroup(el.dataset.g ?? '', el.dataset.def === '1');
        rerender();
        return;
      case 'proj-back':
        router.go({ view: 'project' });
        return;
      case 'pd-menu':
        projUi.menuOpen = !projUi.menuOpen;
        projUi.prioPick = false;
        projUi.movePick = '';
        rerender();
        return;
      case 'prio-pick': {
        projUi.prioPick = false;
        const r = toOp(bind, el.dataset.v, { scope: el.dataset.scope });
        if (!r) return;
        sync.enqueue(r.op, { debounceMs: 0, scope: r.scope });
        applyLocal(r);
        rerender();
        return;
      }
      case 'pd-group':
        toggleDetailGroup(
          el.dataset.id ?? '',
          Number(el.dataset.g),
          Number(el.dataset.filled),
        );
        rerender();
        return;
      case 'pd-goals':
        projUi.goalsOpen = !projUi.goalsOpen;
        rerender();
        return;
      case 'pd-summary':
        projUi.summaryOpen = !projUi.summaryOpen;
        rerender();
        return;
      case 'pd-jump': {
        const target = root.querySelector<HTMLElement>(
          `[data-row="${el.dataset.g}-${el.dataset.i}"]`,
        );
        if (!target) return;
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
        target.classList.add('flash');
        setTimeout(() => target.classList.remove('flash'), 1400);
        return;
      }
      case 'move-item':
        projUi.movePick = `${el.dataset.g}-${el.dataset.i}`;
        rerender();
        return;
      case 'move-cancel':
        projUi.movePick = '';
        rerender();
        return;
      case 'move-to': {
        // 移组 = 两条 project.item Op（目标写 + 源清，含 done 状态），
        // 同一 tick 入队 → 一次 POST /api/ops = 同一个 change，可整体撤销
        const id = el.dataset.id ?? '';
        const g = Number(el.dataset.g);
        const i = Number(el.dataset.i);
        const to = Number(el.dataset.to);
        if (!id || !(g >= 0) || !(to >= 0) || to === g) return;
        const p = store.peek<Project>(`project:${id}`);
        const cur = p?.groups.find((x) => x.grp === g)?.items.find((x) => x.idx === i);
        if (!cur) return;
        // [Project-v2 p2] 移组 = item.add（目标组追加）+ item.remove（源行删除）
        const write: Op = {
          op: 'project.item.add',
          projectId: id,
          grp: to,
          text: cur.text,
          done: cur.done,
        };
        const clear: Op = {
          op: 'project.item.remove',
          projectId: id,
          grp: g,
          idx: i,
        };
        sync.enqueue(write, { debounceMs: 0, scope: `project:${id}` });
        sync.enqueue(clear, { debounceMs: 0, scope: `project:${id}` });
        applyLocal({ op: write, scope: `project:${id}` });
        applyLocal({ op: clear, scope: `project:${id}` });
        projUi.movePick = '';
        rerender();
        return;
      }
      case 'del-pitem': {        // [Project-v2 p2] 删除行 = item.remove（真删行，undo 可还原）
        const id = el.dataset.id ?? '';
        const g = Number(el.dataset.g);
        const i = Number(el.dataset.i);
        if (!id || !(g >= 0) || !(i >= 0)) return;
        const op: Op = {
          op: 'project.item.remove',
          projectId: id,
          grp: g,
          idx: i,
        };
        sync.enqueue(op, { debounceMs: 0, scope: `project:${id}` });
        applyLocal({ op, scope: `project:${id}` });
        projUi.movePick = '';
        rerender();
        return;
      }
      case 'add-pitem': {
        // [Project-v2 p2] ＋添加条目 = item.add 空行并聚焦新行
        const id = el.dataset.id ?? '';
        const grp = Number(el.dataset.g);
        if (!id || !Number.isInteger(grp) || grp < 0) return;
        const scope = `project:${id}`;
        const op: Op = { op: 'project.item.add', projectId: id, grp };
        sync.enqueue(op, { debounceMs: 0, scope });
        applyLocal({ op, scope });
        rerender();
        requestAnimationFrame(() => {
          const inputs = document.querySelectorAll<HTMLInputElement>(
            `.pd-group[data-g="${grp}"] .bullet input[data-bind^="pitem:${id}:${grp}:"]`,
          );
          inputs[inputs.length - 1]?.focus();
        });
        return;
      }
      case 'add-pgroup': {
        // [Project-v2 p2] ＋添加组 = group.add（grp=max+1，只插组行）
        const id = el.dataset.id ?? '';
        if (!id) return;
        const scope = `project:${id}`;
        const op: Op = { op: 'project.group.add', projectId: id };
        sync.enqueue(op, { debounceMs: 0, scope });
        applyLocal({ op, scope });
        rerender();
        return;
      }
      case 'pick-date': {
        // [Project-v2 p3] 日期字段 → agenda 月历 sheet；点日 = project.patch{date}
        const id = el.dataset.id ?? '';
        if (!id) return;
        const cur = el.dataset.d || store.me()?.today || '';
        if (!cur) return;
        mcalendar.openDayPicker(cur, {
          onPick: (d) => {
            const op: Op = { op: 'project.patch', id, date: d };
            sync.enqueue(op, { debounceMs: 0, scope: `project:${id}` });
            applyLocal({ op, scope: `project:${id}` });
            rerender();
          },
        });
        return;
      }
      case 'clear-date': {
        const id = el.dataset.id ?? '';
        if (!id) return;
        const op: Op = { op: 'project.patch', id, date: null };
        sync.enqueue(op, { debounceMs: 0, scope: `project:${id}` });
        applyLocal({ op, scope: `project:${id}` });
        rerender();
        return;
      }
      case 'prio-close':
        projUi.prioPick = false;
        rerender();
        return;
      case 'del-project':
        void delProject(el.dataset.id ?? router.currentRoute().id ?? '');
        return;
      case 'archive-project':
        void archiveProject(el.dataset.id ?? router.currentRoute().id ?? '');
        return;
      case 'restore-project':
        void restoreProject(el.dataset.id ?? '');
        return;
      case 'cycle-prio': {
        if (lpFired) {
          lpFired = false; // 长按弹层刚打开：吞掉这次 click，不做循环切换
          return;
        }
        const cur = el.dataset.prio ?? 'B';
        const next = cur === 'A' ? 'B' : cur === 'B' ? 'C' : 'A';
        const r = toOp(bind, next, { scope: el.dataset.scope });
        if (!r) return;
        sync.enqueue(r.op, { debounceMs: 0, scope: r.scope });
        applyLocal(r);
        rerender();
        return;
      }
      case 'undo-change':
        void undoChange(el.dataset.id ?? '');
        return;
      case 'set-lang': {
        const l = el.dataset.lang ?? '';
        if (isLang(l)) setLang(l); // onLangChange 订阅方负责全局重渲染
        return;
      }
      default:
        return;
    }
  });
}
