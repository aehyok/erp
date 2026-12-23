import { defineConfig, devices } from '@playwright/test';

// 浏览器回归用测试接口控制模拟时间，用 Playwright Clock 控制浏览器时间。
// 两种时间分别推进，不依赖真实等待。
export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  // 各用例各自打开独立页面，互不依赖；默认并行执行
  workers: process.env.PW_WORKERS ? Number(process.env.PW_WORKERS) : 4,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    // 用 localhost：pnpm dev 可能只监听 IPv6 回环地址（::1），写死 127.0.0.1 会连不上
    baseURL: 'http://localhost:5173',
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'regression',
      testIgnore: /(prod-smoke|api)\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 },
    },
    {
      // 接口端到端：独立的开发服务器（5175 端口）和独立的测试数据库
      name: 'api',
      testMatch: /api\.spec\.ts/,
      use: { baseURL: 'http://localhost:5175', ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 },
    },
    {
      // 生产构建冒烟测试：没有测试接口，按真实时间运行
      name: 'prod-smoke',
      testMatch: /prod-smoke\.spec\.ts/,
      use: { baseURL: 'http://127.0.0.1:4173', ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 },
    },
  ],
  webServer: [
    {
      command: 'pnpm exec vite --port 5173 --strictPort --host 127.0.0.1',
      url: 'http://localhost:5173',
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      // 5173 上可能已有开发服务器：Vite 8 不允许同一项目同时跑两个，需要 --bypass-lock
      command: 'pnpm exec vite --port 5175 --strictPort --host 127.0.0.1 --bypass-lock',
      url: 'http://localhost:5175',
      reuseExistingServer: false,
      env: { DB_PATH: 'data/e2e-test.db', VITE_CACHE_DIR: 'node_modules/.vite-e2e' },
      timeout: 120_000,
    },
    {
      // 生产服务：同一个进程提供 /api 和静态页面
      command: 'pnpm run build && pnpm start',
      url: 'http://127.0.0.1:4173',
      // 每次都重新构建，保证测的是当前代码的产物
      reuseExistingServer: false,
      // 与接口项目（data/e2e-test.db）分开：两个项目并行时互不重置对方的运行
      env: { DB_PATH: 'data/e2e-smoke.db' },
      timeout: 240_000,
    },
  ],
});
