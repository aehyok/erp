import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// base 用相对路径：构建产物可放在任意本地静态服务器的任意目录下打开
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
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
