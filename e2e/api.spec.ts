import { expect, test, type Page } from '@playwright/test';
import { EVENT_TABLE } from '../src/simulation/events';
import { advanceTo, boot, startDemo, state, text } from './helpers';

// 接口端到端：开启同步（?sync=1）后，演示事件经后端写入 SQLite。
// 本项目使用独立的开发服务器和测试数据库，不触碰正式的 data/warehouse.db。

interface SyncState {
  enabled: boolean;
  status: string;
  runId: number | null;
  sent: number;
  pending: number;
  failed: number;
  lastError: string | null;
}

interface ApiRun {
  id: number;
  status: string;
  simTimeMs: number;
  stockStart: number;
  stockEnd: number | null;
  eventCount: number;
}

/** 轮询同步状态直到满足条件。轮询在测试进程里等待，不受页面内冻结时钟影响 */
async function waitForSync(page: Page, ok: (s: SyncState) => boolean, label: string): Promise<SyncState> {
  const deadline = Date.now() + 30_000;
  let last: SyncState | null = null;
  while (Date.now() < deadline) {
    last = await page.evaluate(() => window.__WMS_TEST__!.getSyncState());
    if (ok(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`同步状态超时（${label}）：${JSON.stringify(last)}`);
}

const apiGet = <T>(page: Page, path: string): Promise<T> =>
  page.evaluate(async (p) => (await fetch(p)).json() as Promise<T>, path);

test.describe('接口与数据库', () => {
  test('完整一轮演示：14 个事件写入数据库，库存流水 121 → 122，运行标记为已完成', async ({ page }) => {
    await boot(page, '?quality=0&sync=1');
    await waitForSync(page, (s) => s.status === 'online', '连接后端');
    expect(await text(page, 'sync-status')).toContain('已写入数据库');

    await startDemo(page);
    await advanceTo(page, 90_000);
    const sync = await waitForSync(
      page,
      (s) => s.runId !== null && s.sent === EVENT_TABLE.length && s.pending === 0,
      '全部事件上报',
    );
    expect(sync.failed).toBe(0);
    expect(sync.lastError).toBeNull();

    const runId = sync.runId!;
    const { run } = await apiGet<{ run: ApiRun }>(page, `/api/runs/${runId}`);
    expect(run).toMatchObject({
      id: runId,
      status: 'completed',
      simTimeMs: 90_000,
      stockStart: 120,
      stockEnd: 122,
      eventCount: EVENT_TABLE.length,
    });

    const { events } = await apiGet<{ events: { eventId: string; simTimeMs: number; changed: boolean }[] }>(
      page,
      `/api/runs/${runId}/events`,
    );
    expect(events.map((e) => [e.eventId, e.simTimeMs])).toEqual(EVENT_TABLE.map((e) => [e.id, e.tMs]));
    // 演示起止事件不改变业务数据，其余事件都生效
    expect(events.every((e) => e.changed === (e.eventId !== 'start' && e.eventId !== 'end'))).toBe(true);

    const { ledger } = await apiGet<{ ledger: { palletId: string; stockBefore: number; stockAfter: number }[] }>(
      page,
      `/api/runs/${runId}/ledger`,
    );
    expect(ledger.map((l) => [l.palletId, l.stockBefore, l.stockAfter])).toEqual([
      ['pallet-1', 120, 121],
      ['pallet-2', 121, 122],
    ]);

    // 数据库里的状态与页面一致
    const { kpis } = await apiGet<{ kpis: Record<string, number> }>(page, '/api/state');
    expect(kpis).toEqual({ stock: 122, vehiclesOnSite: 0, occupiedDocks: 0, todayInbound: 2 });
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
    const mid = await apiGet<{ kpis: Record<string, number> }>(page, '/api/state');
    expect(mid.kpis.stock).toBe(120);

    await page.getByTestId('btn-reset').click();
    await page.clock.runFor(16);
    await waitForSync(page, (s) => s.runId === null && s.pending === 0, '重置后清空');

    // 等后端处理完重置请求
    const deadline = Date.now() + 30_000;
    let run: ApiRun | null = null;
    while (Date.now() < deadline) {
      run = (await apiGet<{ run: ApiRun }>(page, `/api/runs/${runId}`)).run;
      if (run.status === 'reset') break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(run?.status).toBe('reset');
    const after = await apiGet<{ kpis: Record<string, number> }>(page, '/api/state');
    expect(after.kpis).toEqual({ stock: 120, vehiclesOnSite: 0, occupiedDocks: 0, todayInbound: 0 });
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
    await advanceTo(page, 90_000);
    const front = await state(page);
    expect(front.demoStatus).toBe('ended');
    expect(front.kpis.stock).toBe(122);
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
    await advanceTo(page, 90_000);
    expect(requests).toEqual([]);
    expect(await page.locator('[data-testid="sync-status"]').count()).toBe(0);
    expect((await state(page)).demoStatus).toBe('ended');
  });
});
