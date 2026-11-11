/**
 * 项目页改版（[Project-redesign p1]）视图本地状态：
 * 分段过滤 / 新建抽屉 / ⋯菜单 / 优先级长按弹层 / 移组选择器 /
 * 目标·小结展开 / 详情分组折叠 / 列表分组折叠（localStorage 'sa.projGroups'）。
 * 全部是纯前端偏好，不产生 Op。mobileUi.projFilter 为移动段共用的过滤态。
 */

import { mobileUi } from './mobile.js';

export type ProjFilter = 'all' | 'A' | 'B' | 'C';

export const projUi = {  get filter(): ProjFilter {
    return mobileUi.projFilter;
  },
  set filter(v: ProjFilter) {
    mobileUi.projFilter = v;
  },
  /** 「＋ 新建」抽屉（仅标题一步）是否打开 */
  newOpen: false,
  /** 页眉 ⋯ 菜单 */
  menuOpen: false,
  /** 优先级徽章长按后的 A/B/C 弹层（移动） */
  prioPick: false,
  /** 打开移组选择器的行（"g-i"），'' = 无 */
  movePick: '',
  /** 事项目标 textarea 展开态 */
  goalsOpen: false,
  /** 事项小结展开态 */
  summaryOpen: false,
  /** 详情三组清单显式折叠态（会话内，key = `${id}:${g}`） */
  detailOpen: new Map<string, boolean>(),
};

/** 切换列表分组折叠态时重置这些一次性弹层 */
export function closePopups(): void {
  projUi.menuOpen = false;
  projUi.prioPick = false;
  projUi.movePick = '';
}

const LS_GROUPS = 'sa.projGroups';

function readGroups(): Record<string, boolean> {
  try {
    const v = JSON.parse(localStorage.getItem(LS_GROUPS) ?? '{}') as unknown;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const out: Record<string, boolean> = {};
      for (const [k, b] of Object.entries(v as Record<string, unknown>))
        if (typeof b === 'boolean') out[k] = b;
      return out;
    }
  } catch {
    /* 隐私模式 / 脏数据 → 用默认 */
  }
  return {};
}

/** 列表分组是否折叠：localStorage 有记录用记录，否则 defaultOpen 取反 */
export function isGroupCollapsed(key: string, defaultOpen: boolean): boolean {
  const m = readGroups();
  return key in m ? !m[key] : !defaultOpen;
}

export function toggleGroup(key: string, defaultOpen: boolean): void {
  const m = readGroups();
  const cur = key in m ? m[key] : defaultOpen;
  m[key] = !cur;
  try {
    localStorage.setItem(LS_GROUPS, JSON.stringify(m));
  } catch {
    /* 存不下不阻断交互 */
  }
}

const LS_DETAIL = 'sa.projDetailGroups';

function readDetail(): Record<string, boolean> {
  try {
    const v = JSON.parse(localStorage.getItem(LS_DETAIL) ?? '{}') as unknown;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const out: Record<string, boolean> = {};
      for (const [k, b] of Object.entries(v as Record<string, unknown>))
        if (typeof b === 'boolean') out[k] = b;
      return out;
    }
  } catch {
    /* 隐私模式 / 脏数据 → 用默认（展开） */
  }
  return {};
}

/**
 * 详情各分组清单：默认全部展开（[Proj-default-open] 组 1/2/3 都展开，空组也展开）。
 * [Proj-detail-persist] 用户显式折叠后写 localStorage 'sa.projDetailGroups'，
 * 刷新/重开仍保持收起，直到用户再次手动展开为止。
 */
export function isDetailGroupOpen(id: string, g: number): boolean {
  return readDetail()[`${id}:${g}`] ?? true;
}

export function toggleDetailGroup(id: string, g: number): void {
  const k = `${id}:${g}`;
  const cur = isDetailGroupOpen(id, g);
  const m = readDetail();
  m[k] = !cur;
  try {
    localStorage.setItem(LS_DETAIL, JSON.stringify(m));
  } catch {
    /* 存不下不阻断交互 */
  }
  projUi.detailOpen.set(k, !cur);
}

/** 「全部完成，要写小结吗？」每项目最多提示一次（localStorage 记） */
export function summaryToastOnce(id: string): boolean {
  const KEY = 'sa.projToasted';
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    const list = Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
    if (list.includes(id)) return false;
    list.push(id);
    localStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return true;
  }
}
