/**
 * 骨架屏（docs/06 §10）。视图数据未到时先渲染占位卡片；
 * 由 main.ts 控制：等待超过 150 ms 才显示，避免闪烁。
 */

const card = (h: number): string => `<div class="skeleton" style="height:${h}px"></div>`;

export function viewSkeleton(view: string): string {
  switch (view) {
    case 'day':
      return `<div class="day-grid"><div class="sheet skeleton" style="height:640px"></div><div class="side-stack">${card(220)}${card(180)}${card(140)}</div></div>`;
    case 'month':
      return `<div class="month-wrap"><div>${card(420)}${card(160)}</div><div class="side-stack">${card(90)}${card(220)}${card(180)}</div></div>`;
    case 'project':
      return `<div class="proj-wrap"><div class="stack">${card(80)}${card(80)}</div>${card(480)}</div>`;
    case 'activity':
      return `<div class="sheet" style="padding:8px 20px">${card(40)}${card(40)}${card(40)}${card(40)}</div>`;
    default:
      return `<div class="stack">${card(140)}${card(260)}${card(180)}</div>`;
  }
}
