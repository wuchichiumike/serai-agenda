/**
 * 内嵌模式（docs/06 §9；dsh 插件面板用，08 §6）。
 */

let embedded = false;

export function detect(): boolean {
  if (typeof window === 'undefined') return false;
  let inFrame = false;
  try {
    inFrame = window.top !== window;
  } catch {
    inFrame = true; // 跨域访问 window.top 抛异常 → 一定在 iframe 里
  }
  const param = new URLSearchParams(window.location.search).get('embed');
  embedded = inFrame || param === '1';
  return embedded;
}

export function isEmbed(): boolean {
  return embedded;
}
