/**
 * [ThemeBoot] 首帧主题引导：在 <head> 内同步执行，早于首帧绘制。
 * 读 localStorage 'sa.theme' → 白名单校验（a–h 八码）→ 写 <html data-theme> + theme-color。
 * 必须同源外链：线上 CSP 为 default-src 'self'（无 'unsafe-inline'/hash），内联脚本会被拦截。
 * 码→色表是各主题 --paper 值，与 src/theme.ts 的 THEME_COLORS 保持对齐。
 */
(function () {
  var colors = {
    a: '#f7f3ea',
    b: '#eef2f6',
    c: '#14120f',
    d: '#f1ece2',
    e: '#e9f0ee',
    f: '#f1f2e3',
    g: '#f9eef0',
    h: '#12171f',
  };
  var t = 'a';
  try {
    var v = globalThis.localStorage.getItem('sa.theme');
    if (Object.prototype.hasOwnProperty.call(colors, v)) t = v;
  } catch {
    /* 无 localStorage（隐私模式 / 受限环境）→ 默认米纸 */
  }
  globalThis.document.documentElement.setAttribute('data-theme', t);
  var m = globalThis.document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute('content', colors[t]);
})();
