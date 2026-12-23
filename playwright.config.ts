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
      testIgnore: /prod-smoke\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 },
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
      command: 'pnpm run build && pnpm exec vite preview --port 4173 --strictPort --host 127.0.0.1',
      url: 'http://127.0.0.1:4173',
      // 每次都重新构建，保证测的是当前代码的产物
      reuseExistingServer: false,
      timeout: 240_000,
    },
  ],
});
