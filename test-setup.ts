/**
 * 测试基线：固定系统语言为 zh-CN。
 * 语言默认值已改为「按系统语言匹配，匹配不到回退英文」（web/src/i18n），
 * 而既有大量断言以中文文案为基线；Node 环境自带 navigator（en-US）会让它们全红。
 * 需要别的系统语言时在用例内用 vi.stubGlobal('navigator', ...) 覆盖。
 */
Object.defineProperty(globalThis, 'navigator', {
  value: { language: 'zh-CN', languages: ['zh-CN'] },
  configurable: true,
  writable: true,
});
