/**
 * 浏览器 client bundle（docs/08 §6）：CJS closure-factory 产物，
 * 按 dsh clientBundle 协议注册（window.__ModuleLoader__.load）。
 * 平台模块走 loader 模块表（external），其余全部打进包内。
 * 与参照实现 dsh-agent-teams 的 tsdown 配置同构（无 CSS，去掉 css 插件）。
 */

import { readFileSync } from 'node:fs'
import type { UserConfig } from 'tsdown'

/** 宿主模块表能应答的平台模块（external）。 */
const PLATFORM_MODULES = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
]

const PLUGIN_ID: string = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
).name

const config: UserConfig = {
  name: `${PLUGIN_ID}/client`,
  entry: { client: 'lib/client/index.js' },
  outDir: 'lib',
  format: 'cjs',
  platform: 'browser',
  dts: false,
  sourcemap: true,
  clean: false,
  deps: {
    neverBundle: (id: string) => PLATFORM_MODULES.includes(id),
    alwaysBundle: (id: string) => !PLATFORM_MODULES.includes(id),
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    'import.meta.env.MODE': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    'import.meta.env': JSON.stringify({ MODE: process.env.NODE_ENV ?? 'production' }),
  },
  outputOptions: {
    entryFileNames: 'client.js',
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(PLUGIN_ID)}, factory: (require) => {`,
    footer: 'return module.exports; } });',
    intro: 'var module = { exports: {} }; var exports = module.exports;',
  },
}

/**
 * 服务端入口 bundle：把 workspace 包 @serai-agenda/shared 打进 lib/index.js
 * （docs/08 §1「构建时打包进来」）。安装到 dsh profile 后没有本 monorepo 的
 * workspace 链接，shared 若留在运行时 import 会解析失败；zod 与 peer 依赖保持 external。
 */
const mainConfig: UserConfig = {
  name: PLUGIN_ID,
  entry: { index: 'lib/index.js' },
  outDir: 'lib',
  format: 'esm',
  platform: 'node',
  dts: false,
  sourcemap: true,
  clean: false,
  deps: {
    alwaysBundle: (id: string) => id.startsWith('@serai-agenda/'),
    neverBundle: (id: string) => !id.startsWith('@serai-agenda/') && !id.startsWith('.') && !id.startsWith('/'),
  },
  outputOptions: {
    entryFileNames: 'index.js',
  },
}

export default [mainConfig, config]
