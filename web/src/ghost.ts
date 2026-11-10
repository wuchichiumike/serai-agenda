/**
 * 空白占位行（docs/06 §5）。服务端不存空行；前端在列表末尾补占位行还原纸本的空白格。
 * 占位行的 id 在渲染时生成，并在这里记住（模块级注册表），保证重新渲染后不变。
 */

import { uuid } from './binding.js';

/** 各列表的最少行数（[UI-tweak] 电影与三清单初始占位下调为 3；[MonthUx 需求①] todo 已改服务端真实行，todo 键移除） */
export const GHOST_MIN = {
  wish: 3,
  travel: 3,
  shopping: 3,
  reading: 3,
  movie: 3,
} as const;

const registry = new Map<string, string>();

/** 稳定地取（并记住）某列表第 slot 个占位行的 id */
export function ghostId(listKey: string, slot: number): string {
  const k = `${listKey}#${slot}`;
  let id = registry.get(k);
  if (!id) {
    id = uuid();
    registry.set(k, id);
  }
  return id;
}

/** 占位行被首次输入/勾选后消费掉（之后按普通行处理） */
export function consumeGhost(listKey: string, slot: number): void {
  registry.delete(`${listKey}#${slot}`);
}

export function withGhosts<T extends { id: string }>(
  items: T[],
  min: number,
  make: () => T & { ghost: true },
): (T & { ghost: true })[] {
  const out = [...items] as (T & { ghost: true })[];
  for (let i = items.length; i < min; i++) out.push(make());
  return out;
}
