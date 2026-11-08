import { defineConfig } from 'vitest/config';

/**
 * 包内独立运行（`pnpm --filter dsh-serai-agenda test`）用：
 * 没有这份配置时，vitest 在包目录会命中根 vitest.config 的
 * root-relative include（一级目录通配），报 No test files found。
 * 根级 `pnpm test` 的 include 照常覆盖本包，
 * 两条路径各跑各的，不重复计数。
 */
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
