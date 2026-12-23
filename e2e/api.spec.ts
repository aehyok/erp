import { expect, test } from '@playwright/test';
import { DEMO_DURATION_MS, EVENT_TABLE } from '../src/simulation/schedule';
import { advanceTo, apiGet, boot, startDemo, state, text, waitForRunStatus, waitForSync, type ApiRun } from './helpers';

// 接口端到端：开启同步（?sync=1）后，演示事件经后端写入 SQLite；历史运行记录从数据库读取。
// 本项目使用独立的开发服务器和测试数据库，不触碰正式的 data/warehouse.db。
// 这些用例放在同一个文件里串行执行：业务状态全局唯一，开始新运行会把之前未结束的运行标记为已重置。

const INITIAL_KPIS = { stock: 360, vehiclesOnSite: 0, occupiedDocks: 0, todayInbound: 0 };
const FINAL_KPIS = { stock: 378, vehiclesOnSite: 0, occupiedDocks: 0, todayInbound: 18 };

test.describe('接口与数据库', () => {
  test('完整一轮演示：128 个事件写入数据库，库存流水 18 条，库存 360 → 378，运行标记为已完成', async ({ page }) => {
    await boot(page, '?quality=0&sync=1');
    await waitForSync(page, (s) => s.status === 'online', '连接后端');
    expect(await text(page, 'sync-status')).toContain('已写入数据库');

    await startDemo(page);
    await advanceTo(page, DEMO_DURATION_MS);
    const sync = await waitForSync(page, (s) => s.runId !== null && s.sent === EVENT_TABLE.length && s.pending === 0, '全部事件上报');
    expect(sync.failed).toBe(0);
    expect(sync.lastError).toBeNull();

    const runId = sync.runId!;
    const { run } = await apiGet<{ run: ApiRun }>(page, `/api/runs/${runId}`);
    expect(run).toMatchObject({
      id: runId,
      status: 'completed',
      simTimeMs: DEMO_DURATION_MS,
      stockStart: 360,
      stockEnd: 378,
      eventCount: EVENT_TABLE.length,
    });

    const { events } = await apiGet<{ events: { eventId: string; simTimeMs: number; changed: boolean; siteId: string | null }[] }>(
      page,
      `/api/runs/${runId}/events`,
    );
    expect(events.map((e) => [e.eventId, e.simTimeMs])).toEqual(EVENT_TABLE.map((e) => [e.id, e.tMs]));
    // 演示起止事件不改变业务数据，其余事件都生效
    expect(events.every((e) => e.changed === (e.eventId !== 'start' && e.eventId !== 'end'))).toBe(true);
    expect(events.find((e) => e.eventId === 'b1-place-1')?.siteId).toBe('b');
    expect(events.find((e) => e.eventId === 'start')?.siteId).toBeNull();

    // 库存流水按写入顺序：49 秒 A 仓 1 号车第一托，59 秒 B 仓 1 号车第一托；每座仓库从 120 起逐托加 1
    const { ledger } = await apiGet<{ ledger: { warehouseId: string; palletId: string; stockBefore: number; stockAfter: number }[] }>(
      page,
      `/api/runs/${runId}/ledger`,
    );
    expect(ledger).toHaveLength(18);
    expect(ledger.slice(0, 2).map((l) => [l.palletId, l.stockBefore, l.stockAfter])).toEqual([
      ['pallet-a1', 120, 121],
      ['pallet-b1', 120, 121],
    ]);
    for (const site of ['a', 'b', 'c']) {
      expect(ledger.filter((l) => l.warehouseId === `warehouse-${site}`).map((l) => l.stockAfter)).toEqual([121, 122, 123, 124, 125, 126]);
    }

    // 数据库里的状态与页面一致
    const { kpis } = await apiGet<{ kpis: Record<string, number> }>(page, '/api/state');
    expect(kpis).toEqual(FINAL_KPIS);
    const front = await state(page);
    expect(front.kpis).toEqual(kpis);
  });

  test('中途重置：后端把运行标记为已重置，数据库状态回到初始', async ({ page }) => {
    await boot(page, '?quality=0&sync=1');
    await waitForSync(page, (s) => s.status === 'online', '连接后端');
    await startDemo(page);
    await advanceTo(page, 43_000);
    const expected = EVENT_TABLE.filter((e) => e.tMs <= 43_000).length;
    const before = await waitForSync(page, (s) => s.runId !== null && s.sent === expected && s.pending === 0, '上报到 43 秒');
    const runId = before.runId!;
    // 43 秒时还没有托盘落位（第一次落位在 49 秒）
    const mid = await apiGet<{ kpis: Record<string, number> }>(page, '/api/state');
    expect(mid.kpis.stock).toBe(360);
    // 43 秒：A 仓 1 号车 29 秒靠台，B 仓 1 号车 39 秒靠台
    expect(mid.kpis.occupiedDocks).toBe(2);

    await page.getByTestId('btn-reset').click();
    await page.clock.runFor(16);
    await waitForSync(page, (s) => s.runId === null && s.pending === 0, '重置后清空');

    // 等后端处理完重置请求
    await waitForRunStatus(page, runId, 'reset');
    const after = await apiGet<{ kpis: Record<string, number> }>(page, '/api/state');
    expect(after.kpis).toEqual(INITIAL_KPIS);
    // 事件日志保留
    const { events } = await apiGet<{ events: unknown[] }>(page, `/api/runs/${runId}/events`);
    expect(events).toHaveLength(expected);
  });

  test('后端不可用：演示照常运行，显示「仅本地模拟」，不发送事件', async ({ page }) => {
    // 只拦截接口请求：按路径判断，避免误伤 /src/api/ 下的源码模块
    await page.route(
      (url) => url.pathname.startsWith('/api/'),
      (route) => route.abort(),
    );
    await boot(page, '?quality=0&sync=1');
    await waitForSync(page, (s) => s.status === 'offline', '后端不可用');
    await startDemo(page);
    await advanceTo(page, DEMO_DURATION_MS);
    const front = await state(page);
    expect(front.demoStatus).toBe('ended');
    expect(front.kpis).toEqual(FINAL_KPIS);
    expect(await text(page, 'sync-status')).toBe('仅本地模拟');
    const sync = await page.evaluate(() => window.__WMS_TEST__!.getSyncState());
    expect(sync.sent).toBe(0);
    expect(sync.runId).toBeNull();
  });

  test('默认关闭同步（?sync=0）：不发出任何接口请求', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.url());
    });
    await boot(page);
    await startDemo(page);
    await advanceTo(page, DEMO_DURATION_MS);
    expect(requests).toEqual([]);
    expect(await page.locator('[data-testid="sync-status"]').count()).toBe(0);
    expect((await state(page)).demoStatus).toBe('ended');
  });
});

test.describe('历史运行记录', () => {
  test('列出运行，点开看事件日志和库存流水；对话框打开时屏蔽全局快捷键', async ({ page }) => {
    await boot(page, '?quality=0&sync=1');
    await waitForSync(page, (s) => s.status === 'online', '连接后端');
    await startDemo(page);
    await advanceTo(page, DEMO_DURATION_MS);
    const sync = await waitForSync(page, (s) => s.runId !== null && s.sent === EVENT_TABLE.length && s.pending === 0, '全部事件上报');
    const runId = sync.runId!;

    // 默认不显示
    expect(await page.locator('[data-testid="history-dialog"]').count()).toBe(0);

    await page.getByTestId('btn-history').click();
    await page.clock.runFor(16);
    const row = page.getByTestId(`history-run-${runId}`);
    await expect(row).toBeVisible();
    const rowText = (await row.textContent()) ?? '';
    expect(rowText).toContain('已完成');
    expect(rowText).toContain(`模拟 ${DEMO_DURATION_MS / 1000} 秒`);
    expect(rowText).toContain('库存 360 → 378');
    expect(rowText).toContain('事件 128');

    await row.click();
    await expect(page.getByTestId('history-detail-title')).toHaveText(`运行 #${runId}`);
    await expect(page.getByTestId('history-ledger-row')).toHaveCount(18);
    const ledgerText = (await page.getByTestId('history-ledger').textContent()) ?? '';
    expect(ledgerText).toContain('A 仓');
    expect(ledgerText).toContain('PAL-A01');
    expect(ledgerText).toContain('120 → 121');
    expect(ledgerText).toContain('125 → 126');
    await expect(page.getByTestId('history-event-row')).toHaveCount(EVENT_TABLE.length);
    const eventsText = (await page.getByTestId('history-events').textContent()) ?? '';
    for (const label of ['演示开始', '卡车驶入园区道路', '到达大门外排队位', '放行入园', '到达倒车起点', '靠台完成', '叉车出发', '叉取', '落位', '收货完成', '叉车回到待命', '卡车驶离月台', '卡车出园', '演示结束']) {
      expect(eventsText, `事件日志应包含「${label}」`).toContain(label);
    }
    expect(eventsText).toContain('演示起止事件不改变业务数据');

    // 对话框打开时：空格不触发演示控制，焦点留在对话框内
    const statusBefore = await text(page, 'demo-status');
    await page.keyboard.press('Space');
    await page.clock.runFor(16);
    expect(await text(page, 'demo-status')).toBe(statusBefore);
    for (let i = 0; i < 12; i++) await page.keyboard.press('Tab');
    for (let i = 0; i < 12; i++) await page.keyboard.press('Shift+Tab');
    const inside = await page.evaluate(() =>
      Boolean(document.querySelector('[data-testid="history-dialog"]')?.contains(document.activeElement)),
    );
    expect(inside).toBe(true);

    // Esc 关闭对话框，且不触发全局的「等同点击空白」
    const before = await page.evaluate(() => window.__WMS_TEST__!.getUiState());
    await page.keyboard.press('Escape');
    await page.clock.runFor(16);
    expect(await page.locator('[data-testid="history-dialog"]').count()).toBe(0);
    expect(await page.evaluate(() => window.__WMS_TEST__!.getUiState())).toEqual(before);

    // 再次打开后点遮罩关闭
    await page.getByTestId('btn-history').click();
    await page.clock.runFor(16);
    await expect(page.getByTestId('history-dialog')).toBeVisible();
    await page.mouse.click(8, 540);
    await page.clock.runFor(16);
    expect(await page.locator('[data-testid="history-dialog"]').count()).toBe(0);
  });

  test('中途重置的运行显示为已重置，事件日志保留', async ({ page }) => {
    await boot(page, '?quality=0&sync=1');
    await waitForSync(page, (s) => s.status === 'online', '连接后端');
    await startDemo(page);
    await advanceTo(page, 43_000);
    const expected = EVENT_TABLE.filter((e) => e.tMs <= 43_000).length;
    const sync = await waitForSync(page, (s) => s.runId !== null && s.sent === expected && s.pending === 0, '上报到 43 秒');
    const runId = sync.runId!;
    await page.getByTestId('btn-reset').click();
    await page.clock.runFor(16);
    await waitForSync(page, (s) => s.runId === null && s.pending === 0, '重置后清空');
    await waitForRunStatus(page, runId, 'reset');

    await page.getByTestId('btn-history').click();
    await page.clock.runFor(16);
    const row = page.getByTestId(`history-run-${runId}`);
    await expect(row).toBeVisible();
    expect(await row.textContent()).toContain('已重置');
    await row.click();
    await expect(page.getByTestId('history-event-row')).toHaveCount(expected);
    const detailText = (await page.getByTestId('history-detail').textContent()) ?? '';
    expect(detailText).toContain('这次运行没有库存变动');
  });

  test('后端不可用：显示错误提示和重试按钮，仍可关闭', async ({ page }) => {
    await page.route(
      (url) => url.pathname.startsWith('/api/'),
      (route) => route.abort(),
    );
    await boot(page);
    await page.getByTestId('btn-history').click();
    await page.clock.runFor(16);
    await expect(page.getByTestId('history-error')).toContainText('后端未连接，无法读取历史记录');
    await page.getByTestId('history-retry').click();
    await page.clock.runFor(16);
    await expect(page.getByTestId('history-error')).toBeVisible();
    await page.getByTestId('history-close').click();
    await page.clock.runFor(16);
    expect(await page.locator('[data-testid="history-dialog"]').count()).toBe(0);
  });

  test('数据库里没有运行记录时显示空状态', async ({ page }) => {
    await page.route(
      (url) => url.pathname === '/api/runs',
      (route) => route.fulfill({ json: { runs: [] } }),
    );
    await boot(page);
    await page.getByTestId('btn-history').click();
    await page.clock.runFor(16);
    await expect(page.getByTestId('history-runs')).toContainText('数据库里还没有运行记录');
  });
});
