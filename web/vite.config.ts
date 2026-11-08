import { defineConfig } from 'vite';

export default defineConfig({
  // D12：资源用相对路径，同一份构建可挂根路径，也可挂 dsh 代理子路径
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    // 开发时把 /api 代理到本机 server
    proxy: {
      '/api': 'http://127.0.0.1:8080',
    },
  },
});
