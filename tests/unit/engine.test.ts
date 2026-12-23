import { describe, expect, it } from 'vitest';
import { makeEngine } from './helpers';
import { DEMO_DURATION_MS, EVENT_TABLE } from '../../src/simulation/schedule';
import {
  carriedPallet,
  dockCurrentOrder,
  dockCurrentVehicle,
  forkliftTask,
  occupiedDocks,
  onboardCount,
  receivedCount,
  stockTotal,
  todayInbound,
  vehiclesOnSite,
} from '../../src/domain/inbound';
import {
  DOCK_STATUS_LABEL,
  FORKLIFT_STATUS_LABEL,
  ORDER_STATUS_LABEL,
  TRUCK_STATUS_LABEL,
  palletInboundStatusLabel,
  palletLocationLabel,
} from '../../src/domain/labels';
import { remainingSeconds } from '../../src/simulation/routes';
import type { DemoStatus } from '../../src/domain/types';

// A 仓 1 号车的关键时刻字段预期表：各行取同一时刻全部事件执行后的值
const EXPECTED_ROWS = [
  // 0 秒：演示开始的同时，A 仓 1 号车驶入园区道路
  { t: 0, kpi: [360, 1, 0], truck: ['驶向园区', 2, 93], fl: ['待命', null, null], p1: ['车厢 TRK-A01', '待卸货'], p2: ['车厢 TRK-A01', '待卸货'], order: ['待收货', 0], dock: ['空闲', null, null], queue: ['scheduled', 'scheduled'] },
  { t: 6, kpi: [360, 1, 0], truck: ['已放行', 2, 87], fl: ['待命', null, null], p1: ['车厢 TRK-A01', '待卸货'], p2: ['车厢 TRK-A01', '待卸货'], order: ['待收货', 0], dock: ['已预约', 'TRK-A01（预约）', 'IN-A01'], queue: ['scheduled', 'scheduled'] },
  // 指标两列是园区合计：B 仓、C 仓的车分别在 10 秒、20 秒驶入；靠台和驶离时刻也各不相同
  { t: 16, kpi: [360, 2, 0], truck: ['倒车靠台', 2, 77], fl: ['待命', null, null], p1: ['车厢 TRK-A01', '待卸货'], p2: ['车厢 TRK-A01', '待卸货'], order: ['待收货', 0], dock: ['已预约', 'TRK-A01（预约）', 'IN-A01'], queue: ['scheduled', 'scheduled'] },
  { t: 29, kpi: [360, 3, 1], truck: ['卸货中', 2, 64], fl: ['待命', null, null], p1: ['车厢 TRK-A01', '待卸货'], p2: ['车厢 TRK-A01', '待卸货'], order: ['收货中', 0], dock: ['占用', 'TRK-A01', 'IN-A01'], queue: ['scheduled', 'scheduled'] },
  { t: 31, kpi: [360, 3, 1], truck: ['卸货中', 2, 62], fl: ['前往', '卸 IN-A01 第 1/2 托', null], p1: ['车厢 TRK-A01', '待卸货'], p2: ['车厢 TRK-A01', '待卸货'], order: ['收货中', 0], dock: ['占用', 'TRK-A01', 'IN-A01'], queue: ['scheduled', 'scheduled'] },
  { t: 39, kpi: [360, 3, 2], truck: ['卸货中', 1, 54], fl: ['搬运', '卸 IN-A01 第 1/2 托', 'PAL-A01'], p1: ['货叉 FL-A', '搬运中'], p2: ['车厢 TRK-A01', '待卸货'], order: ['收货中', 0], dock: ['占用', 'TRK-A01', 'IN-A01'], queue: ['scheduled', 'scheduled'] },
  { t: 45, kpi: [360, 4, 2], truck: ['卸货中', 1, 48], fl: ['搬运', '卸 IN-A01 第 1/2 托', 'PAL-A01'], p1: ['货叉 FL-A', '搬运中'], p2: ['车厢 TRK-A01', '待卸货'], order: ['收货中', 0], dock: ['占用', 'TRK-A01', 'IN-A01'], queue: ['arriving', 'scheduled'] },
  { t: 49, kpi: [361, 4, 3], truck: ['卸货中', 1, 44], fl: ['前往', '卸 IN-A01 第 2/2 托', null], p1: ['收货区 1 位', '已入库'], p2: ['车厢 TRK-A01', '待卸货'], order: ['收货中', 1], dock: ['占用', 'TRK-A01', 'IN-A01'], queue: ['arriving', 'scheduled'] },
  // 落位时刻：B 仓 1 号车 59、79 秒，C 仓 1 号车 69、89 秒；B 仓、C 仓 2 号车分别在 55、65 秒驶入
  { t: 59, kpi: [362, 5, 3], truck: ['卸货中', 0, 34], fl: ['搬运', '卸 IN-A01 第 2/2 托', 'PAL-A02'], p1: ['收货区 1 位', '已入库'], p2: ['货叉 FL-A', '搬运中'], order: ['收货中', 1], dock: ['占用', 'TRK-A01', 'IN-A01'], queue: ['queued', 'scheduled'] },
  { t: 69, kpi: [364, 6, 3], truck: ['卸货中', 0, 24], fl: ['返回', '返回待命区', null], p1: ['收货区 1 位', '已入库'], p2: ['收货区 2 位', '已入库'], order: ['收货中', 2], dock: ['占用', 'TRK-A01', 'IN-A01'], queue: ['queued', 'scheduled'] },
  { t: 71, kpi: [364, 6, 3], truck: ['卸货完成', 0, 22], fl: ['返回', '返回待命区', null], p1: ['收货区 1 位', '已入库'], p2: ['收货区 2 位', '已入库'], order: ['已完成', 2], dock: ['占用', 'TRK-A01', 'IN-A01'], queue: ['queued', 'scheduled'] },
  { t: 79, kpi: [365, 6, 3], truck: ['卸货完成', 0, 14], fl: ['待命', null, null], p1: ['收货区 1 位', '已入库'], p2: ['收货区 2 位', '已入库'], order: ['已完成', 2], dock: ['占用', 'TRK-A01', 'IN-A01'], queue: ['queued', 'scheduled'] },
  { t: 81, kpi: [365, 6, 2], truck: ['离场中', 0, 12], fl: ['待命', null, null], p1: ['收货区 1 位', '已入库'], p2: ['收货区 2 位', '已入库'], order: ['已完成', 2], dock: ['空闲', null, null], queue: ['queued', 'scheduled'] },
  // 93 秒：A 仓 2 号车已在 89 秒放行，1 号月台改为预约给 TRK-A02
  { t: 93, kpi: [366, 6, 1], truck: ['已离场', 0, 0], fl: ['待命', null, null], p1: ['收货区 1 位', '已入库'], p2: ['收货区 2 位', '已入库'], order: ['已完成', 2], dock: ['已预约', 'TRK-A02（预约）', 'IN-A02'], queue: ['entering', 'arriving'] },
] as const;

function snapshot(store: ReturnType<typeof makeEngine>['store'], simTimeMs: number) {
  const state = store.getState().business;
  const site = state.sites.a;
  const truck = site.trucks['truck-a1'];
  const order = site.orders[truck.orderId];
  const loc = (id: 'pallet-a1' | 'pallet-a2'): [string, string] => {
    const location = site.pallets[id].location;
    return [palletLocationLabel(location, truck.code, site.forklift.code), palletInboundStatusLabel(location)];
  };
  return {
    kpi: [stockTotal(state), vehiclesOnSite(state), occupiedDocks(state)],
    truck: [TRUCK_STATUS_LABEL[truck.status], onboardCount(site, 'truck-a1'), remainingSeconds('truck-a1', simTimeMs)],
    fl: [FORKLIFT_STATUS_LABEL[site.forklift.status], forkliftTask(site), carriedPallet(site)?.code ?? null],
    p1: loc('pallet-a1'),
    p2: loc('pallet-a2'),
    order: [ORDER_STATUS_LABEL[order.status], receivedCount(order)],
    dock: [DOCK_STATUS_LABEL[site.docks['dock-a1'].status], dockCurrentVehicle(site, 'dock-a1'), dockCurrentOrder(site, 'dock-a1')],
    todayInbound: todayInbound(state),
    dock2: [DOCK_STATUS_LABEL[site.docks['dock-a2'].status], dockCurrentVehicle(site, 'dock-a2'), dockCurrentOrder(site, 'dock-a2')],
    queue: [site.trucks['truck-a2'].status, site.trucks['truck-a3'].status],
  };
}

describe('模拟时钟与事件表', () => {
  it('未开始时的数据和 0 秒行一致', () => {
    const { store } = makeEngine();
    expect(store.getState().demoStatus).toBe('idle');
    const s = snapshot(store, 0);
    // 未开始时没有任何事件执行：车辆待到达，月台空闲
    expect(s.kpi).toEqual([360, 0, 0]);
    expect(s.truck).toEqual(['待到达', 2, 93]);
    expect(s.dock).toEqual(['空闲', null, null]);
  });

  it('逐行核对 A 仓 1 号车的关键时刻字段，同时核对园区指标和后车排队状态', () => {
    const { engine, store } = makeEngine();
    store.getState().startDemo();
    for (const row of EXPECTED_ROWS) {
      engine.advanceTo(row.t * 1000);
      const s = snapshot(store, engine.timeMs);
      expect(s.kpi, `${row.t} 秒 指标`).toEqual(row.kpi);
      expect(s.truck, `${row.t} 秒 卡车`).toEqual(row.truck);
      expect(s.fl, `${row.t} 秒 叉车`).toEqual(row.fl);
      expect(s.p1, `${row.t} 秒 PAL-A01`).toEqual(row.p1);
      expect(s.p2, `${row.t} 秒 PAL-A02`).toEqual(row.p2);
      expect(s.order, `${row.t} 秒 入库单`).toEqual(row.order);
      expect(s.dock, `${row.t} 秒 1 号月台`).toEqual(row.dock);
      expect(s.queue, `${row.t} 秒 后车`).toEqual(row.queue);
      expect(s.todayInbound, `${row.t} 秒 今日入库`).toBe(row.kpi[0] - 360);
      // 2 号月台始终空闲
      expect(s.dock2, `${row.t} 秒 2 号月台`).toEqual(['空闲', null, null]);
    }
  });

  it('事件按表中顺序在精确时刻执行，演示结束后时钟停止', () => {
    const { engine, store, world } = makeEngine();
    store.getState().startDemo();
    expect(store.getState().demoStatus).toBe('running');
    for (let i = 0; i < 10_000 && store.getState().demoStatus === 'running'; i++) {
      engine.frameStep(70);
    }
    expect(store.getState().demoStatus).toBe('ended');
    expect(engine.timeMs).toBe(DEMO_DURATION_MS);
    expect(engine.log.map((r) => [r.eventId, r.simTimeMs])).toEqual(EVENT_TABLE.map((e) => [e.id, e.tMs]));
    expect(engine.log.every((r) => r.violations.length === 0)).toBe(true);
    // 128 个事件：演示起止 2 个 + 9 辆车 × 14 个
    expect(EVENT_TABLE).toHaveLength(128);
    // 每次叉取和落位各换挂一次
    expect(world.reattachCalls).toHaveLength(36);
    expect(world.reattachCalls.filter((c) => c.palletId === 'pallet-a1')).toEqual([
      { palletId: 'pallet-a1', target: 'fork:forklift-a', simTimeMs: 39_000 },
      { palletId: 'pallet-a1', target: 'slot:slot-a1', simTimeMs: 49_000 },
    ]);
    expect(world.reattachCalls.filter((c) => c.palletId === 'pallet-a2')).toEqual([
      { palletId: 'pallet-a2', target: 'fork:forklift-a', simTimeMs: 59_000 },
      { palletId: 'pallet-a2', target: 'slot:slot-a2', simTimeMs: 69_000 },
    ]);
    // 已结束后不再推进
    engine.frameStep(70);
    expect(engine.timeMs).toBe(DEMO_DURATION_MS);
  });

  it('从 38 940 毫秒推进到 39 000 毫秒完成叉取，再推进到 39 010 毫秒', () => {
    const { engine, store } = makeEngine();
    store.getState().startDemo();
    engine.advanceTo(38_940);
    expect(store.getState().business.sites.a.pallets['pallet-a1'].location).toBe('truck');
    engine.advanceTo(39_000);
    expect(engine.timeMs).toBe(39_000);
    expect(store.getState().business.sites.a.pallets['pallet-a1'].location).toBe('fork');
    expect(store.getState().simTimeMs).toBe(39_000);
    engine.advanceTo(39_010);
    expect(engine.timeMs).toBe(39_010);
    expect(engine.log.filter((r) => r.eventId === 'a1-pick-1')).toHaveLength(1);
  });

  it('每帧最多推进 100 毫秒', () => {
    const { engine, store } = makeEngine();
    store.getState().startDemo();
    expect(engine.frameStep(5000)).toBe(100);
    expect(engine.timeMs).toBe(100);
    expect(engine.frameStep(-20)).toBe(0);
    expect(engine.timeMs).toBe(100);
  });

  it('暂停时不推进，继续后从原处运行', () => {
    const { engine, store } = makeEngine();
    store.getState().startDemo();
    engine.frameStep(70);
    engine.frameStep(70);
    const before = engine.timeMs;
    store.getState().pauseDemo();
    expect(store.getState().demoStatus).toBe('paused');
    for (let i = 0; i < 50; i++) expect(engine.frameStep(70)).toBe(0);
    expect(engine.timeMs).toBe(before);
    store.getState().resumeDemo();
    engine.frameStep(70);
    expect(engine.timeMs).toBe(before + 70);
  });

  it('页面隐藏时冻结，恢复首帧增量为 0，下一帧正常继续', () => {
    const { engine, store } = makeEngine();
    store.getState().startDemo();
    engine.frameStep(70);
    const before = engine.timeMs;
    engine.setPageHidden(true);
    for (let i = 0; i < 100; i++) expect(engine.frameStep(70)).toBe(0);
    expect(engine.timeMs).toBe(before);
    expect(store.getState().demoStatus).toBe('running');
    engine.setPageHidden(false);
    expect(engine.frameStep(70)).toBe(0);
    expect(engine.timeMs).toBe(before);
    expect(engine.frameStep(70)).toBe(70);
    expect(engine.timeMs).toBe(before + 70);
  });

  it('已暂停时隐藏再恢复，仍为已暂停，模拟时间不变', () => {
    const { engine, store } = makeEngine();
    store.getState().startDemo();
    engine.frameStep(70);
    store.getState().pauseDemo();
    const before = engine.timeMs;
    engine.setPageHidden(true);
    engine.frameStep(70);
    engine.setPageHidden(false);
    engine.frameStep(70);
    engine.frameStep(70);
    expect(store.getState().demoStatus).toBe('paused');
    expect(engine.timeMs).toBe(before);
  });

  it('演示控制只允许合法转换', () => {
    const { engine, store } = makeEngine();
    const s = store.getState();
    const status = (): DemoStatus => store.getState().demoStatus;
    // 未开始：只能开始
    s.pauseDemo();
    s.resumeDemo();
    s.resetDemo();
    expect(status()).toBe('idle');
    s.startDemo();
    expect(status()).toBe('running');
    // 运行中：再次开始无效
    s.startDemo();
    expect(status()).toBe('running');
    s.pauseDemo();
    expect(status()).toBe('paused');
    s.pauseDemo();
    expect(status()).toBe('paused');
    s.resumeDemo();
    expect(status()).toBe('running');
    engine.advanceTo(DEMO_DURATION_MS);
    expect(status()).toBe('ended');
    s.pauseDemo();
    s.resumeDemo();
    s.startDemo();
    expect(status()).toBe('ended');
    s.resetDemo();
    expect(status()).toBe('idle');
    expect(engine.timeMs).toBe(0);
    expect(engine.log).toHaveLength(0);
    // 重置后回到未开始，再点重置无效
    s.resetDemo();
    expect(status()).toBe('idle');
  });

  it('重新演示等于先重置再开始', () => {
    const { engine, store } = makeEngine();
    store.getState().startDemo();
    engine.advanceTo(DEMO_DURATION_MS);
    store.getState().resetDemo();
    store.getState().startDemo();
    expect(store.getState().demoStatus).toBe('running');
    expect(engine.timeMs).toBe(0);
    // 0 秒同时执行「演示开始」和 A 仓 1 号车的「驶入」
    expect(engine.log.map((r) => r.eventId)).toEqual(['start', 'a1-enter']);
  });

  it('连续 5 次重置与只调用 1 次的结果一致', () => {
    const run = (resets: number, viaStore: boolean) => {
      const { engine, store, world } = makeEngine();
      store.getState().startDemo();
      engine.advanceTo(123_210);
      for (let i = 0; i < resets; i++) {
        if (viaStore) store.getState().resetDemo();
        else engine.reset();
      }
      return { business: store.getState().business, status: store.getState().demoStatus, time: engine.timeMs, log: engine.log.length, worldResets: world.resets };
    };
    // 重置函数本身：连续调用 5 次，每次都完整执行，结果与只调用 1 次一致
    const once = run(1, false);
    const five = run(5, false);
    expect({ ...five, worldResets: 1 }).toEqual(once);
    expect(five.worldResets).toBe(5);
    // 仓库层：回到未开始后重置按钮置灰，再点无效
    const viaStore = run(5, true);
    expect(viaStore).toEqual(once);
  });

  it('注入重复事件和非法事件不改变库存、任务进度和时间', () => {
    const { engine, store } = makeEngine();
    store.getState().startDemo();
    engine.advanceTo(49_000);
    const before = snapshot(store, engine.timeMs);
    const dup = engine.injectEvent({ id: 'a1-place-1', tMs: 49_000, type: 'place', siteId: 'a', forkliftId: 'forklift-a', palletId: 'pallet-a1', slot: 'slot-a1' });
    const illegal = engine.injectEvent({ id: 'a1-place-2', tMs: 49_000, type: 'place', siteId: 'a', forkliftId: 'forklift-a', palletId: 'pallet-a2', slot: 'slot-a2' });
    const otherSite = engine.injectEvent({ id: 'x', tMs: 49_000, type: 'truck-enter', siteId: 'b', truckId: 'truck-a2' });
    expect(dup.changed).toBe(false);
    expect(illegal.changed).toBe(false);
    expect(otherSite.changed).toBe(false);
    expect(snapshot(store, engine.timeMs)).toEqual(before);
    expect(engine.timeMs).toBe(49_000);
  });

  it('连续运行 3 次，完整事件序列和终态一致', () => {
    const finals = [0, 1, 2].map(() => {
      const { engine, store } = makeEngine();
      store.getState().startDemo();
      engine.advanceTo(DEMO_DURATION_MS);
      return { log: engine.log.map((r) => [r.eventId, r.simTimeMs, r.changed]), business: store.getState().business };
    });
    expect(finals[1]).toEqual(finals[0]);
    expect(finals[2]).toEqual(finals[0]);
    expect(finals[0].business.sites.b.orders['IN-B03'].status).toBe('completed');
    expect(stockTotal(finals[0].business)).toBe(378);
  });
});
