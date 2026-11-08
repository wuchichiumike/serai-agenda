/**
 * 轻提示（prototype 的 toast 迁移，扩展一个可选动作按钮，
 * 用于 docs/06 §6「删除项目 toast 里带撤销按钮」）。
 */

let timer: ReturnType<typeof setTimeout> | null = null;

export function toast(
  msg: string,
  action?: { label: string; onClick: () => void },
): void {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = '';
  t.append(msg);
  if (action) {
    const b = document.createElement('button');
    b.className = 'ghost small';
    b.style.marginLeft = '10px';
    b.textContent = action.label;
    b.addEventListener('click', () => {
      action.onClick();
      hide(t);
    });
    t.append(b);
  }
  t.classList.add('show');
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => hide(t), action ? 5000 : 1800);
}

function hide(t: HTMLElement): void {
  t.classList.remove('show');
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}
