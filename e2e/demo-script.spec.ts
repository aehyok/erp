import { expect, test } from '@playwright/test';
import { DEMO_DURATION_MS, EVENT_TABLE } from '../src/simulation/schedule';
import { ALL_PALLET_IDS, SITE_IDS, palletIds, slotIds, truckIds } from '../src/domain/types';
import { ROWS } from './expected';
import { advanceTo, anchors, boot, dist, eventLog, frameLog, sceneStats, startDemo, state, stepFrames, text } from './helpers';

test.describe('三仓库持续车流演示脚本', () => {
  test('逐行核对 A 仓关键时刻：园区指标、时间轴五步、入库单状态与已收托数', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    for (const row of ROWS) {
      const at = `${row.t} 秒`;
      await advanceTo(page, row.t * 1000);
      const s = await state(page);
      expect(s.simTimeMs, at).toBe(row.t * 1000);
      expect([s.kpis.stock, s.kpis.vehiclesOnSite, s.kpis.occupiedDocks], `${at} 指标`).toEqual(row.kpi);
      expect(s.kpis.todayInbound, `${at} 今日入库`).toBe(row.kpi[0] - 360);
      expect(await text(page, 'kpi-stock-value'), at).toBe(String(row.kpi[0]));
      expect(await text(page, 'kpi-vehicles-value'), at).toBe(String(row.kpi[1]));
      expect(await text(page, 'kpi-docks-value'), at).toBe(String(row.kpi[2]));
      expect(await text(page, 'kpi-inbound-value'), at).toBe(String(row.kpi[0] - 360));
      const lit = await page.evaluate(() =>
        [0, 1, 2, 3, 4].map((i) => document.querySelector(`[data-testid="step-a-${i}"]`)?.getAttribute('data-lit') === 'true'),
      );
      expect(lit, `${at} 时间轴`).toEqual(row.lit);
      expect(await text(page, 'timeline-order-a'), at).toBe(row.order.id);
      expect(await text(page, 'timeline-status-a'), at).toBe(row.order.status);
      expect(await text(page, 'timeline-received-a'), at).toBe(`${row.order.received}/2`);
      // 时间轴显示当前这辆车的两个托盘：81 秒起是 2 号车的 PAL-A03、PAL-A04
      // 托盘编号 PAL-A01 对应对象编号 pallet-a1
      const palletId = (code: string): string => `pallet-${code[4].toLowerCase()}${Number(code.slice(-1))}`;
      const p1 = palletId(row.p1.code);
      const p2 = palletId(row.p2.code);
      expect(await text(page, `timeline-${p1}-location`), at).toBe(row.p1.location);
      expect(await text(page, `timeline-${p1}-status`), at).toBe(row.p1.status);
      expect(await text(page, `timeline-${p2}-location`), at).toBe(row.p2.location);
      expect(await text(page, `timeline-${p2}-status`), at).toBe(row.p2.status);
    }
    // 库存随三座仓库的落位逐步增加
    const stockByTime = Object.fromEntries(ROWS.map((r) => [r.t, r.kpi[0]]));
    expect(stockByTime[39]).toBe(360);
    expect(stockByTime[49]).toBe(361);
    expect(stockByTime[59]).toBe(362);
    expect(stockByTime[69]).toBe(364);
    expect(stockByTime[93]).toBe(366);
  });

  test('按每帧 70 毫秒推进全程：事件顺序、36 次换挂、不变量、终态', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    const result = await page.evaluate(() => {
      const t = window.__WMS_TEST__!;
      // 一次调用推进 4100 帧（只渲染一帧）：284 秒 / 70 毫秒 = 4057.1 帧
      const applied = t.stepFrames(70, 4100);
      return { applied, log: t.getEventLog(), defects: t.getDefects(), end: t.getState() };
    });
    expect(result.end.demoStatus).toBe('ended');
    expect(result.end.simTimeMs).toBe(DEMO_DURATION_MS);
    // 前 4058 帧每帧推进 70 毫秒（最后一帧在结束事件处停下），之后不再推进
    expect(result.applied.slice(0, 4058).every((d) => d === 70)).toBe(true);
    expect(result.applied.slice(4058).every((d) => d === 0)).toBe(true);
    // 128 个事件：演示起止 2 个 + 9 辆车 × 14 个
    expect(EVENT_TABLE).toHaveLength(128);
    expect(result.log.map((r) => [r.eventId, r.simTimeMs])).toEqual(EVENT_TABLE.map((e) => [e.id, e.tMs]));
    // 每个事件后检查全部不变量
    expect(result.log.every((r) => r.violations.length === 0)).toBe(true);
    const re = result.log.filter((r) => r.reattach).map((r) => r.reattach!);
    expect(re).toHaveLength(36);
    expect(re.filter((r) => r.palletId === 'pallet-a1').map((r) => [r.eventId, r.simTimeMs, r.target])).toEqual([
      ['a1-pick-1', 39_000, 'fork:forklift-a'],
      ['a1-place-1', 49_000, 'slot:slot-a1'],
    ]);
    for (const r of re) {
      expect(r.distance, r.eventId).toBeLessThanOrEqual(0.01);
      expect(r.withinTolerance, r.eventId).toBe(true);
      // 换挂前后托盘挂点的世界位置、朝向和缩放不变
      expect(r.preserved, r.eventId).toBe(true);
      expect(dist(r.palletAnchorAfter.position, r.palletAnchorBefore.position), r.eventId).toBeLessThan(1e-9);
      expect(r.palletAnchorAfter.scale, r.eventId).toEqual(r.palletAnchorBefore.scale);
    }
    expect(result.defects).toEqual([]);
    expect(result.end.kpis).toEqual({ stock: 378, vehiclesOnSite: 0, occupiedDocks: 0, todayInbound: 18 });
    // 18 个托盘落在 18 个不同的收货位；9 辆车全部离场
    for (const site of SITE_IDS) {
      palletIds(site).forEach((id, i) => {
        expect(result.end.palletParents[id], id).toBe(`slot:${slotIds(site)[i]}`);
        expect(result.end.visible[id], id).toBe(true);
      });
      for (const truckId of truckIds(site)) expect(result.end.visible[truckId], truckId).toBe(false);
    }
    expect(ALL_PALLET_IDS).toHaveLength(18);
  });

  test('从 38 940 毫秒推进到 39 000 毫秒完成叉取，再推进到 39 010 毫秒', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    await advanceTo(page, 38_940);
    let a = await anchors(page);
    expect(dist(a.pallets['pallet-a1'].position, a.anchors['truck-slot:truck-a1:1'].position)).toBeLessThan(1e-9);
    const before = a.pallets['pallet-a1'];

    await advanceTo(page, 39_000);
    const picks = (await eventLog(page)).filter((r) => r.eventId === 'a1-pick-1');
    expect(picks).toHaveLength(1);
    expect(picks[0].simTimeMs).toBe(39_000);
    expect(picks[0].reattach!.distance).toBeLessThanOrEqual(0.01);
    a = await anchors(page);
    // 同一模拟时刻：托盘挂点与货叉挂点重合，世界变换未变
    expect(dist(a.pallets['pallet-a1'].position, a.anchors['fork:forklift-a'].position)).toBeLessThan(1e-9);
    expect(dist(a.pallets['pallet-a1'].position, before.position)).toBeLessThan(1e-9);
    for (const k of ['x', 'y', 'z', 'w'] as const) {
      expect(a.pallets['pallet-a1'].quaternion[k], `朝向 ${k}`).toBeCloseTo(before.quaternion[k], 9);
    }
    expect(a.pallets['pallet-a1'].scale).toEqual(before.scale);
    expect((await state(page)).palletParents['pallet-a1']).toBe('fork:forklift-a');

    // 换挂后推进完帧内剩余时间
    await advanceTo(page, 39_010);
    expect((await state(page)).simTimeMs).toBe(39_010);
    a = await anchors(page);
    expect(dist(a.pallets['pallet-a1'].position, a.anchors['fork:forklift-a'].position)).toBeLessThan(1e-9);

    // 逐帧推进同样成立：38 870 → 38 940 → 39 010
    await page.getByTestId('btn-reset').click();
    await startDemo(page);
    await advanceTo(page, 38_870);
    await stepFrames(page, 70, 1);
    expect((await state(page)).simTimeMs).toBe(38_940);
    await stepFrames(page, 70, 1);
    const s = await state(page);
    expect(s.simTimeMs).toBe(39_010);
    expect(s.palletParents['pallet-a1']).toBe('fork:forklift-a');
    expect((await eventLog(page)).filter((r) => r.eventId === 'a1-pick-1')).toHaveLength(1);
  });

  test('连续运行 3 次，完整事件序列和终态一致，渲染资源和事件监听器数量不增长', async ({ page }) => {
    await boot(page);
    const runs = [];
    for (let i = 0; i < 3; i++) {
      if (i > 0) await page.getByTestId('btn-reset').click();
      await startDemo(page);
      runs.push(
        await page.evaluate(() => {
          const t = window.__WMS_TEST__!;
          t.stepFrames(70, 4100);
          return {
            log: t.getEventLog().map((r) => [r.eventId, r.simTimeMs, r.changed]),
            business: t.getState().business,
            kpis: t.getState().kpis,
            stats: t.getSceneStats(),
            defects: t.getDefects(),
          };
        }),
      );
    }
    expect(runs[1].log).toEqual(runs[0].log);
    expect(runs[2].log).toEqual(runs[0].log);
    expect(runs[0].log).toHaveLength(EVENT_TABLE.length);
    expect(runs[1].business).toEqual(runs[0].business);
    expect(runs[2].business).toEqual(runs[0].business);
    expect(runs[1].kpis).toEqual(runs[0].kpis);
    expect(runs[2].kpis).toEqual(runs[0].kpis);
    for (const r of runs.slice(1)) {
      expect(r.stats.geometries).toBe(runs[0].stats.geometries);
      expect(r.stats.textures).toBe(runs[0].stats.textures);
      expect(r.stats.listeners).toBe(runs[0].stats.listeners);
      expect(r.stats.activeLoops).toBe(1);
      expect(r.defects).toEqual([]);
    }
  });

  test('切换选中对象不改变作业进度：渲染循环按浏览器时钟推进模拟时间', async ({ page }) => {
    await boot(page);
    // 不接管模拟时钟：由渲染循环按浏览器帧间隔推进
    await page.evaluate(() => window.__WMS_TEST__!.setFrameLog(true));
    await page.getByTestId('btn-primary').click();
    const startIndex = (await frameLog(page)).length;
    await page.evaluate(() => window.__WMS_TEST__!.advanceTo(0));
    await page.clock.runFor(400);
    const t1 = (await state(page)).simTimeMs;
    expect(t1).toBeGreaterThan(0);
    const sum = (frames: { appliedDeltaMs: number }[]) => frames.reduce((acc, f) => acc + f.appliedDeltaMs, 0);
    expect(sum(await frameLog(page))).toBeCloseTo(t1, 6);

    // 依次从面板、仓库切换和场景切换选中对象
    await page.getByTestId('tab-trucks').click();
    await page.getByTestId('row-truck-b2').click();
    await page.clock.runFor(200);
    await page.getByTestId('tab-forklifts').click();
    await page.getByTestId('row-forklift-c').click();
    await page.clock.runFor(200);
    await page.getByTestId('tab-docks').click();
    await page.getByTestId('row-dock-a1').click();
    await page.clock.runFor(200);
    await page.getByTestId('site-tab-b').click();
    await page.clock.runFor(200);
    await page.getByTestId('warehouse-name').click();
    await page.clock.runFor(200);

    // 只统计点击「开始演示」之后的帧
    const frames = (await frameLog(page)).slice(startIndex).filter((f) => f.realDeltaMs > 0);
    const s = await state(page);
    // 模拟时间 = 各帧实际推进量之和；每帧推进量等于帧间隔（未超过 100 毫秒上限）
    expect(sum(frames)).toBeCloseTo(s.simTimeMs, 6);
    for (const f of frames) expect(f.appliedDeltaMs).toBe(Math.min(f.realDeltaMs, 100));
    expect(s.simTimeMs).toBeGreaterThan(t1);
    expect(s.selection.id).toBe('campus');

    // 事件仍按顺序执行
    await page.evaluate(() => window.__WMS_TEST__!.takeOverClock());
    await advanceTo(page, DEMO_DURATION_MS);
    expect((await eventLog(page)).map((r) => r.eventId)).toEqual(EVENT_TABLE.map((e) => e.id));
  });

  test('页面加载后的场景资源计数', async ({ page }) => {
    await boot(page);
    const stats = await sceneStats(page);
    expect(stats.activeLoops).toBe(1);
    expect(stats.listeners).toBeGreaterThan(0);
    expect(stats.geometries).toBeGreaterThan(0);
    expect(stats.textures).toBeGreaterThan(0);
  });
});
