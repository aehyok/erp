import { expect, test, type Page } from '@playwright/test';
import { DEMO_DURATION_MS, EVENT_TABLE } from '../src/simulation/schedule';
import { createInitialBusiness } from '../src/simulation/initialData';
import { SITE_OFFSET } from '../src/simulation/layout';
import { forkliftMotionAt, truckMotionAt } from '../src/simulation/routes';
import { ALL_PALLET_IDS, SITE_IDS, palletIds, truckIds } from '../src/domain/types';
import { advanceTo, anchors, boot, camera, dist, eventLog, frameLog, openListRow, runClock, sceneStats, settleCamera, startDemo, state, stepFrames, text } from './helpers';

const resetDisabled = (page: Page) =>
  page.evaluate(() => (document.querySelector('[data-testid="btn-reset"]') as HTMLButtonElement).disabled);

/** 绕过置灰状态直接触发点击，验证不可用的按钮无法触发 */
const forceClick = (page: Page, testId: string) =>
  page.evaluate((id) => (document.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement).click(), testId);

/** 初始状态下 18 个托盘各自挂在所属卡车的货位挂点上 */
function expectedPalletParents(): Record<string, string> {
  const parents: Record<string, string> = {};
  for (const site of SITE_IDS) {
    truckIds(site).forEach((truckId, i) => {
      parents[palletIds(site)[i * 2]] = `truck-slot:${truckId}:1`;
      parents[palletIds(site)[i * 2 + 1]] = `truck-slot:${truckId}:2`;
    });
  }
  return parents;
}

const INITIAL_KPIS = { stock: 360, vehiclesOnSite: 0, occupiedDocks: 0, todayInbound: 0 };

test.describe('演示控制、暂停、后台与重置', () => {
  test('覆盖四种状态的全部合法转换，不合法的按钮置灰且无法触发', async ({ page }) => {
    await boot(page);
    const primary = page.getByTestId('btn-primary');
    const reset = page.getByTestId('btn-reset');

    // 未开始：开始演示可用，重置置灰
    expect(await text(page, 'demo-status')).toBe('未开始');
    expect(await text(page, 'btn-primary')).toBe('开始演示');
    expect(await resetDisabled(page)).toBe(true);
    await forceClick(page, 'btn-reset');
    expect(await text(page, 'demo-status')).toBe('未开始');
    expect((await state(page)).simTimeMs).toBe(0);

    // 运行中：暂停、重置。0 秒同时执行「演示开始」和 A 仓 1 号车的「驶入」
    await primary.click();
    await page.clock.runFor(16);
    expect(await text(page, 'demo-status')).toBe('运行中');
    expect(await text(page, 'btn-primary')).toBe('暂停');
    expect(await resetDisabled(page)).toBe(false);
    expect((await eventLog(page)).map((r) => r.eventId)).toEqual(['start', 'a1-enter']);

    // 已暂停：继续、重置
    await primary.click();
    await page.clock.runFor(16);
    expect(await text(page, 'demo-status')).toBe('已暂停');
    expect(await text(page, 'btn-primary')).toBe('继续');
    const paused = (await state(page)).simTimeMs;
    await runClock(page, 1000);
    expect((await state(page)).simTimeMs).toBe(paused);

    await primary.click();
    await page.clock.runFor(16);
    expect(await text(page, 'demo-status')).toBe('运行中');
    expect(await text(page, 'btn-primary')).toBe('暂停');
    await runClock(page, 300);
    expect((await state(page)).simTimeMs).toBeGreaterThan(paused);

    // 已结束：重新演示、重置
    await page.evaluate((end) => {
      const t = window.__WMS_TEST__!;
      t.takeOverClock();
      t.advanceTo(end);
    }, DEMO_DURATION_MS);
    await page.clock.runFor(16);
    expect(await text(page, 'demo-status')).toBe('已结束');
    expect(await text(page, 'btn-primary')).toBe('重新演示');
    expect(await resetDisabled(page)).toBe(false);
    expect((await state(page)).simTimeMs).toBe(DEMO_DURATION_MS);

    // 重新演示等于先重置再开始
    await primary.click();
    await page.clock.runFor(16);
    expect(await text(page, 'demo-status')).toBe('运行中');
    let s = await state(page);
    expect(s.simTimeMs).toBe(0);
    expect((await eventLog(page)).map((r) => r.eventId)).toEqual(['start', 'a1-enter']);
    expect(s.kpis).toEqual({ ...INITIAL_KPIS, vehiclesOnSite: 1 });
    expect(s.palletParents).toEqual(expectedPalletParents());

    // 重置后回到未开始，重置按钮置灰，再点无效
    await runClock(page, 300);
    await reset.click();
    await page.clock.runFor(16);
    expect(await text(page, 'demo-status')).toBe('未开始');
    expect(await text(page, 'btn-primary')).toBe('开始演示');
    expect(await resetDisabled(page)).toBe(true);
    await forceClick(page, 'btn-reset');
    s = await state(page);
    expect(s.demoStatus).toBe('idle');
    expect(s.simTimeMs).toBe(0);
    expect(s.business).toEqual(createInitialBusiness());
    expect(s.kpis).toEqual(INITIAL_KPIS);
    expect(await eventLog(page)).toEqual([]);
  });

  test('货叉载货时暂停：推进浏览器时间 10 秒并尝试逐帧推进，模拟时间、位置、库存、任务和指标全部不变', async ({ page }) => {
    // 暂停的 10 秒内渲染循环仍逐帧渲染：用小视口降低软件渲染的开销
    await page.setViewportSize({ width: 800, height: 450 });
    test.setTimeout(600_000);
    await boot(page);
    await startDemo(page);
    await advanceTo(page, 43_000);
    await page.getByTestId('btn-primary').click();
    await page.clock.runFor(16);
    const before = await state(page);
    const anchorsBefore = await anchors(page);
    expect(before.demoStatus).toBe('paused');
    expect(before.business.sites.a.forklift.carriedPalletId).toBe('pallet-a1');
    expect(before.business.sites.a.pallets['pallet-a1'].location).toBe('fork');

    // 浏览器时间推进 10 秒
    await runClock(page, 10_000);
    // 期间尝试逐帧推进模拟时间
    const applied = await stepFrames(page, 70, 50);
    expect(applied.every((d) => d === 0)).toBe(true);

    const after = await state(page);
    expect(after.simTimeMs).toBe(43_000);
    expect(after.trucks).toEqual(before.trucks);
    expect(after.forklifts).toEqual(before.forklifts);
    expect(after.kpis).toEqual(before.kpis);
    expect(after.business).toEqual(before.business);
    expect(await anchors(page)).toEqual(anchorsBefore);

    // 继续后从原位置运行
    await page.getByTestId('btn-primary').click();
    await page.clock.runFor(16);
    const resumed = await stepFrames(page, 70, 1);
    expect(resumed).toEqual([70]);
    const s = await state(page);
    expect(s.simTimeMs).toBe(43_070);
    expect(s.business.sites.a.forklift.carriedPalletId).toBe('pallet-a1');
  });

  test('运行中模拟页面隐藏：隐藏期间和恢复首帧增量均为 0，下一帧按正常步长继续；已暂停时同理', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    await advanceTo(page, 20_000);

    await page.evaluate(() => window.__WMS_TEST__!.setHidden(true));
    let applied = await stepFrames(page, 70, 100);
    expect(applied.every((d) => d === 0)).toBe(true);
    let s = await state(page);
    expect(s.simTimeMs).toBe(20_000);
    // 页面切到后台不改变演示状态
    expect(s.demoStatus).toBe('running');

    await page.evaluate(() => window.__WMS_TEST__!.setHidden(false));
    applied = await stepFrames(page, 70, 1);
    expect(applied).toEqual([0]);
    expect((await state(page)).simTimeMs).toBe(20_000);
    applied = await stepFrames(page, 70, 1);
    expect(applied).toEqual([70]);
    expect((await state(page)).simTimeMs).toBe(20_070);

    // 已暂停时重复：恢复后仍为已暂停，模拟时间不变
    await page.getByTestId('btn-primary').click();
    await page.clock.runFor(16);
    await page.evaluate(() => window.__WMS_TEST__!.setHidden(true));
    applied = await stepFrames(page, 70, 10);
    expect(applied.every((d) => d === 0)).toBe(true);
    await page.evaluate(() => window.__WMS_TEST__!.setHidden(false));
    await stepFrames(page, 70, 3);
    s = await state(page);
    expect(s.demoStatus).toBe('paused');
    expect(s.simTimeMs).toBe(20_070);
  });

  test('渲染循环下隐藏 30 秒：隐藏期间不推进，恢复首帧增量为 0', async ({ page }) => {
    // 30 秒内渲染循环要逐帧跑一千多帧：用小视口降低软件渲染的开销
    await page.setViewportSize({ width: 800, height: 450 });
    test.setTimeout(600_000);
    await boot(page);
    // 不接管模拟时钟：由渲染循环按浏览器帧间隔推进
    await page.evaluate(() => window.__WMS_TEST__!.setFrameLog(true));
    await page.getByTestId('btn-primary').click();
    await runClock(page, 200);
    const before = (await state(page)).simTimeMs;
    expect(before).toBeGreaterThan(0);
    const framesBefore = (await frameLog(page)).length;

    await page.evaluate(() => window.__WMS_TEST__!.setHidden(true));
    await runClock(page, 30_000, 500);
    expect((await state(page)).simTimeMs).toBe(before);
    expect((await state(page)).demoStatus).toBe('running');
    const hiddenFrames = (await frameLog(page)).slice(framesBefore);
    expect(hiddenFrames.length).toBeGreaterThan(10);
    expect(hiddenFrames.every((f) => f.appliedDeltaMs === 0)).toBe(true);

    await page.evaluate(() => window.__WMS_TEST__!.setHidden(false));
    const count = (await frameLog(page)).length;
    await runClock(page, 50);
    const resumed = (await frameLog(page)).slice(count);
    expect(resumed.length).toBeGreaterThanOrEqual(2);
    // 恢复后的第一帧增量记为 0，下一帧按正常步长继续
    expect(resumed[0].appliedDeltaMs).toBe(0);
    expect(resumed[1].appliedDeltaMs).toBeGreaterThan(0);
  });

  test('搬运中、镜头过渡中点击重置：恢复初始状态；首次重置后回到未开始，重置按钮置灰', async ({ page }) => {
    await boot(page);
    const initialCam = await camera(page);
    await startDemo(page);
    await advanceTo(page, 43_000);
    await openListRow(page, 'forklifts', 'forklift-a');
    await runClock(page, 300);
    let cam = await camera(page);
    expect(cam.mode).toBe('transition');
    expect(cam.progress).toBeGreaterThan(0);
    expect((await state(page)).palletParents['pallet-a1']).toBe('fork:forklift-a');
    expect(await text(page, 'detail-title')).toBe('FL-A');

    await page.getByTestId('btn-reset').click();
    await page.clock.runFor(16);
    const s = await state(page);
    expect(s.demoStatus).toBe('idle');
    expect(s.simTimeMs).toBe(0);
    expect(s.business).toEqual(createInitialBusiness());
    expect(s.kpis).toEqual(INITIAL_KPIS);
    expect(s.selection.id).toBe('campus');
    expect(s.palletParents).toEqual(expectedPalletParents());
    for (const id of ALL_PALLET_IDS) expect(s.visible[id], id).toBe(false);
    // 待到达的卡车不在场景中
    for (const site of SITE_IDS) {
      for (const truckId of truckIds(site)) expect(s.visible[truckId], truckId).toBe(false);
    }
    expect(s.trucks['truck-a1'].x).toBeCloseTo(SITE_OFFSET.a + truckMotionAt('truck-a1', 0).pose.x, 9);
    expect(s.trucks['truck-a1'].z).toBeCloseTo(truckMotionAt('truck-a1', 0).pose.z, 9);
    expect(s.forklifts['forklift-a'].x).toBeCloseTo(SITE_OFFSET.a + forkliftMotionAt('a', 0).pose.x, 9);
    expect(s.forklifts['forklift-a'].z).toBeCloseTo(forkliftMotionAt('a', 0).pose.z, 9);
    expect(await eventLog(page)).toEqual([]);
    // 托盘挂点恢复
    const a = await anchors(page);
    expect(dist(a.pallets['pallet-a1'].position, a.anchors['truck-slot:truck-a1:1'].position)).toBeLessThan(1e-9);
    expect(dist(a.pallets['pallet-c6'].position, a.anchors['truck-slot:truck-c3:2'].position)).toBeLessThan(1e-9);
    // 镜头模式、选中状态、高亮和路线显示恢复
    cam = await camera(page);
    expect(cam.mode).toBe('overview');
    expect(cam.targetId).toBeNull();
    expect(dist(cam.position, initialCam.position)).toBeLessThan(1e-6);
    expect(dist(cam.focus, initialCam.focus)).toBeLessThan(1e-6);
    expect(await text(page, 'detail-type')).toBe('园区');
    const lit = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid^="step-"]')].map((el) => el.getAttribute('data-lit') === 'true'),
    );
    expect(lit).toHaveLength(15);
    expect(lit.some(Boolean)).toBe(false);
    expect(await text(page, 'timeline-status-a')).toBe('待收货');

    // 没有残留的动画或回调：推进浏览器时间后镜头和场景都不动
    await runClock(page, 1000);
    cam = await camera(page);
    expect(cam.mode).toBe('overview');
    expect(dist(cam.position, initialCam.position)).toBeLessThan(1e-6);
    expect((await state(page)).simTimeMs).toBe(0);

    // 首次重置后回到未开始，重置按钮置灰，再点无效
    expect(await resetDisabled(page)).toBe(true);
    await forceClick(page, 'btn-reset');
    expect((await state(page)).demoStatus).toBe('idle');
    expect((await state(page)).simTimeMs).toBe(0);
  });

  test('跟随中点击重置：退出跟随并回到全景', async ({ page }) => {
    await boot(page);
    const initialCam = await camera(page);
    await startDemo(page);
    await advanceTo(page, 43_000);
    await openListRow(page, 'forklifts', 'forklift-a');
    await settleCamera(page);
    expect((await camera(page)).mode).toBe('follow');
    await page.getByTestId('btn-reset').click();
    await page.clock.runFor(16);
    const cam = await camera(page);
    expect(cam.mode).toBe('overview');
    expect(cam.targetId).toBeNull();
    expect(dist(cam.position, initialCam.position)).toBeLessThan(1e-6);
  });

  test('开发环境 StrictMode：首次挂载经历初始化 → 清理 → 再初始化；重新挂载后各只有一个循环和一套监听器', async ({ page }) => {
    await boot(page);
    let stats = await sceneStats(page);
    // 根节点启用 StrictMode 时，首次挂载额外执行一次初始化和清理
    expect(stats.initCount).toBe(2);
    expect(stats.cleanupCount).toBe(1);
    expect(stats.activeLoops).toBe(1);
    const listeners = stats.listeners;
    expect(listeners).toBeGreaterThan(0);
    // 每次清理后活动渲染循环和场景监听器计数均为 0
    expect(stats.records.lastCleanup).toEqual({ activeLoops: 0, listeners: 0 });

    // 卸载并重新挂载场景组件
    await page.evaluate(() => window.__WMS_TEST__!.remountScene());
    await runClock(page, 64);
    stats = await sceneStats(page);
    // 新挂载的实例在 StrictMode 下同样经历「初始化 → 清理 → 再初始化」
    expect(stats.initCount).toBe(4);
    expect(stats.cleanupCount).toBe(3);
    expect(stats.activeLoops).toBe(1);
    expect(stats.listeners).toBe(listeners);
    expect(stats.records.lastCleanup).toEqual({ activeLoops: 0, listeners: 0 });

    const runAll = () =>
      page.evaluate(() => {
        const t = window.__WMS_TEST__!;
        t.stepFrames(70, 4100);
        return { log: t.getEventLog().map((r) => r.eventId), status: t.getState().demoStatus, stats: t.getSceneStats() };
      });

    // 重新挂载后完整运行：每个事件只执行一次
    await startDemo(page);
    let result = await runAll();
    expect(result.status).toBe('ended');
    expect(result.log).toEqual(EVENT_TABLE.map((e) => e.id));
    expect(result.stats.activeLoops).toBe(1);
    expect(result.stats.listeners).toBe(listeners);

    // 重新演示后每个事件只执行一次
    await page.getByTestId('btn-primary').click();
    await page.clock.runFor(16);
    await page.evaluate(() => window.__WMS_TEST__!.takeOverClock());
    result = await runAll();
    expect(result.status).toBe('ended');
    expect(result.log).toEqual(EVENT_TABLE.map((e) => e.id));
  });
});
