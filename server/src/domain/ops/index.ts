/**
 * Op handler 注册表（docs/05 domain/apply.ts）：按 op 名分派。
 */

import type { Op } from '@serai-agenda/shared';
import * as day from './day.js';
import * as month from './month.js';
import * as year from './year.js';
import * as project from './project.js';
import type { OpHandler } from './types.js';

export const handlers: { [K in Op['op']]: OpHandler<Extract<Op, { op: K }>> } = {
  'slot.set': day.slotSet,
  'slot.clear': day.slotClear,
  'slot.move': day.slotMove,
  'day.patch': day.dayPatch,
  'month.patch': month.monthPatch,
  'todo.add': month.todoAdd,
  'todo.patch': month.todoPatch,
  'todo.delete': month.todoDelete,
  'todo.move': month.todoMove,
  'habit.patch': month.habitPatch,
  'habit.check': month.habitCheck,
  'habit.add': month.habitAdd,
  'habit.delete': month.habitDelete,
  'year.patch': year.yearPatch,
  'list.add': year.listAdd,
  'list.patch': year.listPatch,
  'list.delete': year.listDelete,
  'list.move': year.listMove,
  'reading.add': year.readingAdd,
  'reading.patch': year.readingPatch,
  'reading.delete': year.readingDelete,
  'movie.add': year.movieAdd,
  'movie.patch': year.moviePatch,
  'movie.delete': year.movieDelete,
  'project.create': project.projectCreate,
  'project.patch': project.projectPatch,
  'project.delete': project.projectDelete,
  'project.unarchive': project.projectUnarchive,
  'project.item': project.projectItem,
  'project.hardDelete': project.projectHardDelete,
  'project.item.add': project.projectItemAdd,
  'project.item.remove': project.projectItemRemove,
  'project.group.add': project.projectGroupAdd,
  'project.group': project.projectGroup,
};

export type { OpHandler } from './types.js';

/**
 * 判别联合的分派辅助：registry 的构建保证 op.op 与 handler 一一对应，
 * 这里集中做一次安全转换，避免每个调用点重复 cast。
 */
export function handlerFor(op: Op): OpHandler<Op> {
  return handlers[op.op] as unknown as OpHandler<Op>;
}
