import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 只跑单测；web/e2e/*.spec.ts 属于 Playwright（pnpm --filter web e2e）
    include: ['test/**/*.test.ts'],
  },
});
