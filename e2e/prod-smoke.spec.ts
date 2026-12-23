import { expect, test } from '@playwright/test';

// 生产构建冒烟测试：页面没有测试接口，按真实时间运行。
// 不使用 e2e/helpers.ts（其中的函数依赖 window.__WMS_TEST__），需要读取页面时直接用 page.evaluate。

const PAGE_TITLE = '华东示范仓 · 3D 仓储看板';
const FORBIDDEN_BRANDS = ['WareTrack', 'Bluepeak', 'Nordline'];
/** 软件渲染下模拟可能慢于真实时间：演示为 90 秒模拟时间，轮询超时留足 */
const DEMO_TIMEOUT_MS = 12 * 60_000;
const POLL_INTERVAL_MS = 200;

/** 本机地址、data: 和 blob: 之外的请求都算外部请求 */
function isLocalUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol === 'data:' || url.protocol === 'blob:') return true;
  return url.hostname === '127.0.0.1' || url.hostname === 'localhost';
}

test('生产构建：无外部请求、无测试接口、演示可完整运行到结束状态', async ({ page }) => {
  test.setTimeout(DEMO_TIMEOUT_MS + 3 * 60_000);

  const externalRequests: string[] = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  // 拦截全部请求：记录并中止外部请求，本机请求照常放行
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (isLocalUrl(url)) return route.continue();
    externalRequests.push(url);
    return route.abort();
  });
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/');
  await expect(page).toHaveTitle(PAGE_TITLE);

  // 生产构建不安装测试接口，也不应残留测量结果
  const readGlobals = () =>
    page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      return { testApi: typeof w.__WMS_TEST__, measure: typeof w.__WMS_MEASURE__ };
    });
  expect(await readGlobals()).toEqual({ testApi: 'undefined', measure: 'undefined' });

  // 不用 Playwright Clock：按真实时间点击「开始演示」，轮询到演示结束
  await page.getByTestId('btn-primary').click();

  const stockSeen = new Set<string>();
  let ended = false;
  const deadline = Date.now() + DEMO_TIMEOUT_MS;
  while (!ended && Date.now() < deadline) {
    const snapshot = await page.evaluate(() => ({
      status: document.querySelector('[data-testid="demo-status"]')?.textContent?.trim() ?? '',
      stock: document.querySelector('[data-testid="kpi-stock-value"]')?.textContent?.trim() ?? '',
    }));
    stockSeen.add(snapshot.stock);
    ended = snapshot.status === '已结束';
    if (!ended) await page.waitForTimeout(POLL_INTERVAL_MS);
  }
  expect(ended, '演示应在超时前结束').toBe(true);
  // 库存在 48 秒变为 121、68 秒变为 122：期间应观察到中间值 121
  expect([...stockSeen], '期间应观察到库存 121').toContain('121');

  // 结束状态：库存 122、在场车辆 0、占用月台 0、时间轴五步全部点亮、入库单已完成、已收 2/2
  const readFinal = () =>
    page.evaluate(() => {
      const text = (id: string): string =>
        document.querySelector(`[data-testid="${id}"]`)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      const steps = [...document.querySelectorAll('[data-testid^="step-"]')].map((el) => ({
        id: el.getAttribute('data-testid'),
        lit: el.getAttribute('data-lit'),
      }));
      return {
        stock: text('kpi-stock-value'),
        vehicles: text('kpi-vehicles-value'),
        docks: text('kpi-docks-value'),
        steps,
        orderStatus: text('timeline-order-status'),
        received: text('timeline-received'),
      };
    });
  await expect.poll(readFinal).toEqual({
    stock: '122',
    vehicles: '0',
    docks: '0',
    steps: [
      { id: 'step-arrive', lit: 'true' },
      { id: 'step-dock', lit: 'true' },
      { id: 'step-unload', lit: 'true' },
      { id: 'step-received', lit: 'true' },
      { id: 'step-leave', lit: 'true' },
    ],
    orderStatus: '已完成',
    received: '已收 2/2',
  });
  expect(await readGlobals()).toEqual({ testApi: 'undefined', measure: 'undefined' });

  // 后端已收到完整事件：数据库里的状态与页面一致
  const readApiKpis = () =>
    page.evaluate(async () => {
      const response = await fetch('/api/state');
      return (await response.json()) as { kpis: { stock: number; vehiclesOnSite: number; occupiedDocks: number; todayInbound: number } };
    });
  await expect.poll(async () => (await readApiKpis()).kpis, { timeout: 30_000 }).toEqual({
    stock: 122,
    vehiclesOnSite: 0,
    occupiedDocks: 0,
    todayInbound: 2,
  });
  await expect(page.getByTestId('sync-status')).toHaveAttribute('data-status', 'online');

  // 页面可见文字和标题不含参考录屏中的品牌名称
  const bodyText = await page.evaluate(() => document.body.innerText);
  const title = await page.title();
  for (const brand of FORBIDDEN_BRANDS) {
    expect(bodyText.toLowerCase(), `页面文字不应包含 ${brand}`).not.toContain(brand.toLowerCase());
    expect(title.toLowerCase(), `标题不应包含 ${brand}`).not.toContain(brand.toLowerCase());
  }

  // 运行期间没有外部请求、没有 console error、没有未捕获异常
  expect(externalRequests).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
