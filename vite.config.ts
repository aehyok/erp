import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { warehouseApi } from './server/viteApiPlugin.ts';

// base 用相对路径：构建产物可放在任意本地静态服务器的任意目录下打开
export default defineConfig({
  base: './',
  // 两个开发服务器同时运行时（接口测试用 5175），用 VITE_CACHE_DIR 分开依赖缓存
  cacheDir: process.env.VITE_CACHE_DIR ?? 'node_modules/.vite',
  // warehouseApi：开发服务器上提供 /api 接口（数据写入 data/warehouse.db，可用 DB_PATH 覆盖）
  plugins: [react(), tailwindcss(), warehouseApi()],
  server: {
    watch: {
      // 测试产物目录里有 HTML 文件：Vite 遇到 .html 变化会让页面整页刷新，
      // 会打断正在运行的浏览器测试。这里连同默认忽略项一起排除。
      ignored: [
        '**/.git/**',
        '**/node_modules/**',
        '**/test-results/**',
        '**/test-results-*/**',
        '**/playwright-report/**',
        '**/blob-report/**',
        '**/dist/**',
      ],
    },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
});
