import { describe, expect, it } from 'vitest';
import { makeEngine } from './helpers';
import { EVENT_TABLE } from '../../src/simulation/events';
import {
  dockCurrentOrder,
  dockCurrentVehicle,
  forkliftTask,
  occupiedDocks,
  onboardCount,
  receivedCount,
  remainingSeconds,
  stock,
  todayInbound,
  vehiclesOnSite,
  carriedPallet,
} from '../../src/domain/inbound';
import { PALLET_LOCATION_LABEL, PALLET_INBOUND_STATUS_LABEL, TRUCK_STATUS_LABEL, FORKLIFT_STATUS_LABEL, DOCK_STATUS_LABEL, ORDER_STATUS_LABEL } from '../../src/domain/labels';
import type { DemoStatus } from '../../src/domain/types';

// 第 2.2 节「关键时刻字段预期表」：各行取第 1.1 节同一时刻全部事件执行后的值
const EXPECTED_ROWS = [
  { t: 0, kpi: [120, 0, 0], truck: ['待入园', 2, 88], fl: ['待命', null, null], p1: ['车厢', '待卸货'], p2: ['车厢', '待卸货'], order: ['待收货', 0], dock: ['已预约', 'TRK-01（预约）', 'IN-001'] },
  { t: 3, kpi: [120, 1, 0], truck: ['驶向月台', 2, 85], fl: ['待命', null, null], p1: ['车厢', '待卸货'], p2: ['车厢', '待卸货'], order: ['待收货', 0], dock: ['已预约', 'TRK-01（预约）', 'IN-001'] },
  { t: 15, kpi: [120, 1, 0], truck: ['倒车靠台', 2, 73], fl: ['待命', null, null], p1: ['车厢', '待卸货'], p2: ['车厢', '待卸货'], order: ['待收货', 0], dock: ['已预约', 'TRK-01（预约）', 'IN-001'] },
  { t: 28, kpi: [120, 1, 1], truck: ['卸货中', 2, 60], fl: ['待命', null, null], p1: ['车厢', '待卸货'], p2: ['车厢', '待卸货'], order: ['收货中', 0], dock: ['占用', 'TRK-01', 'IN-001'] },
  { t: 30, kpi: [120, 1, 1], truck: ['卸货中', 2, 58], fl: ['前往', '卸 IN-001 第 1/2 托', null], p1: ['车厢', '待卸货'], p2: ['车厢', '待卸货'], order: ['收货中', 0], dock: ['占用', 'TRK-01', 'IN-001'] },
  { t: 38, kpi: [120, 1, 1], truck: ['卸货中', 1, 50], fl: ['搬运', '卸 IN-001 第 1/2 托', 'PAL-01'], p1: ['货叉 FL-01', '搬运中'], p2: ['车厢', '待卸货'], order: ['收货中', 0], dock: ['占用', 'TRK-01', 'IN-001'] },
  { t: 48, kpi: [121, 1, 1], truck: ['卸货中', 1, 40], fl: ['前往', '卸 IN-001 第 2/2 托', null], p1: ['收货区 A 位', '已入库'], p2: ['车厢', '待卸货'], order: ['收货中', 1], dock: ['占用', 'TRK-01', 'IN-001'] },
  { t: 58, kpi: [121, 1, 1], truck: ['卸货中', 0, 30], fl: ['搬运', '卸 IN-001 第 2/2 托', 'PAL-02'], p1: ['收货区 A 位', '已入库'], p2: ['货叉 FL-01', '搬运中'], order: ['收货中', 1], dock: ['占用', 'TRK-01', 'IN-001'] },
  { t: 68, kpi: [122, 1, 1], truck: ['卸货中', 0, 20], fl: ['返回', '返回待命区', null], p1: ['收货区 A 位', '已入库'], p2: ['收货区 B 位', '已入库'], order: ['收货中', 2], dock: ['占用', 'TRK-01', 'IN-001'] },
  { t: 70, kpi: [122, 1, 1], truck: ['卸货完成', 0, 18], fl: ['返回', '返回待命区', null], p1: ['收货区 A 位', '已入库'], p2: ['收货区 B 位', '已入库'], order: ['已完成', 2], dock: ['占用', 'TRK-01', 'IN-001'] },
  { t: 78, kpi: [122, 1, 1], truck: ['卸货完成', 0, 10], fl: ['待命', null, null], p1: ['收货区 A 位', '已入库'], p2: ['收货区 B 位', '已入库'], order: ['已完成', 2], dock: ['占用', 'TRK-01', 'IN-001'] },
  { t: 80, kpi: [122, 1, 0], truck: ['离场中', 0, 8], fl: ['待命', null, null], p1: ['收货区 A 位', '已入库'], p2: ['收货区 B 位', '已入库'], order: ['已完成', 2], dock: ['空闲', null, null] },
  { t: 88, kpi: [122, 0, 0], truck: ['已离场', 0, 0], fl: ['待命', null, null], p1: ['收货区 A 位', '已入库'], p2: ['收货区 B 位', '已入库'], order: ['已完成', 2], dock: ['空闲', null, null] },
  { t: 90, kpi: [122, 0, 0], truck: ['已离场', 0, 0], fl: ['待命', null, null], p1: ['收货区 A 位', '已入库'], p2: ['收货区 B 位', '已入库'], order: ['已完成', 2], dock: ['空闲', null, null] },
] as const;

function snapshot(store: ReturnType<typeof makeEngine>['store'], simTimeMs: number) {
  const b = store.getState().business;
  return {
    kpi: [stock(b), vehiclesOnSite(b), occupiedDocks(b)],
    truck: [TRUCK_STATUS_LABEL[b.truck.status], onboardCount(b), remainingSeconds(simTimeMs)],
    fl: [FORKLIFT_STATUS_LABEL[b.forklift.status], forkliftTask(b), carriedPallet(b)?.code ?? null],
    p1: [PALLET_LOCATION_LABEL[b.pallets['pallet-1'].location], PALLET_INBOUND_STATUS_LABEL[b.pallets['pallet-1'].location]],
    p2: [PALLET_LOCATION_LABEL[b.pallets['pallet-2'].location], PALLET_INBOUND_STATUS_LABEL[b.pallets['pallet-2'].location]],
    order: [ORDER_STATUS_LABEL[b.order.status], receivedCount(b)],
    dock: [DOCK_STATUS_LABEL[b.docks['dock-1'].status], dockCurrentVehicle(b, 'dock-1'), dockCurrentOrder(b, 'dock-1')],
    todayInbound: todayInbound(b),
    dock2: [DOCK_STATUS_LABEL[b.docks['dock-2'].status], dockCurrentVehicle(b, 'dock-2'), dockCurrentOrder(b, 'dock-2')],
  };
}

describe('模拟时钟与事件表', () => {
  it('未开始时的数据和 0 秒行一致', () => {
    const { store } = makeEngine();
    expect(store.getState().demoStatus).toBe('idle');
    const s = snapshot(store, 0);
    expect(s.kpi).toEqual(EXPECTED_ROWS[0].kpi);
    expect(s.truck).toEqual(EXPECTED_ROWS[0].truck);
    expect(s.dock).toEqual(EXPECTED_ROWS[0].dock);
  });

  it('逐行核对关键时刻字段预期表，同时核对仓库指标', () => {
    const { engine, store } = makeEngine();
    store.getState().startDemo();
    for (const row of EXPECTED_ROWS) {
      engine.advanceTo(row.t * 1000);
      const s = snapshot(store, engine.timeMs);
      expect(s.kpi, `${row.t} 秒 指标`).toEqual(row.kpi);
      expect(s.truck, `${row.t} 秒 卡车`).toEqual(row.truck);
      expect(s.fl, `${row.t} 秒 叉车`).toEqual(row.fl);
      expect(s.p1, `${row.t} 秒 PAL-01`).toEqual(row.p1);
      expect(s.p2, `${row.t} 秒 PAL-02`).toEqual(row.p2);
      expect(s.order, `${row.t} 秒 入库单`).toEqual(row.order);
      expect(s.dock, `${row.t} 秒 1 号月台`).toEqual(row.dock);
      expect(s.todayInbound, `${row.t} 秒 今日入库`).toBe(row.kpi[0] - 120);
      // 2 号月台始终空闲
      expect(s.dock2, `${row.t} 秒 2 号月台`).toEqual(['空闲', null, null]);
    }
  });

  it('事件按表中顺序在精确时刻执行，90 秒后时钟停止', () => {
    const { engine, store, world } = makeEngine();
    store.getState().startDemo();
    expect(store.getState().demoStatus).toBe('running');
    for (let i = 0; i < 2000 && store.getState().demoStatus === 'running'; i++) {
      engine.frameStep(70);
    }
    expect(store.getState().demoStatus).toBe('ended');
    expect(engine.timeMs).toBe(90_000);
    expect(engine.log.map((r) => [r.eventId, r.simTimeMs])).toEqual(EVENT_TABLE.map((e) => [e.id, e.tMs]));
    expect(engine.log.every((r) => r.violations.length === 0)).toBe(true);
    expect(world.reattachCalls).toEqual([
      { palletId: 'pallet-1', target: 'fork', simTimeMs: 38_000 },
      { palletId: 'pallet-1', target: 'slot-a', simTimeMs: 48_000 },
      { palletId: 'pallet-2', target: 'fork', simTimeMs: 58_000 },
      { palletId: 'pallet-2', target: 'slot-b', simTimeMs: 68_000 },
    ]);
    // 已结束后不再推进
    engine.frameStep(70);
    expect(engine.timeMs).toBe(90_000);
  });

  it('从 37 940 毫秒推进到 38 000 毫秒完成叉取，再推进到 38 010 毫秒', () => {
    const { engine, store } = makeEngine();
    store.getState().startDemo();
    engine.advanceTo(37_940);
    expect(store.getState().business.pallets['pallet-1'].location).toBe('truck');
    engine.advanceTo(38_000);
    expect(engine.timeMs).toBe(38_000);
    expect(store.getState().business.pallets['pallet-1'].location).toBe('fork');
    expect(store.getState().simTimeMs).toBe(38_000);
    engine.advanceTo(38_010);
    expect(engine.timeMs).toBe(38_010);
    expect(engine.log.filter((r) => r.eventId === 'pick-1')).toHaveLength(1);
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
    engine.advanceTo(90_000);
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
    engine.advanceTo(90_000);
    store.getState().resetDemo();
    store.getState().startDemo();
    expect(store.getState().demoStatus).toBe('running');
    expect(engine.timeMs).toBe(0);
    expect(engine.log.map((r) => r.eventId)).toEqual(['start']);
  });

  it('连续 5 次重置与只调用 1 次的结果一致', () => {
    const run = (resets: number, viaStore: boolean) => {
      const { engine, store, world } = makeEngine();
      store.getState().startDemo();
      engine.advanceTo(43_210);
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

  it('注入重复事件和非法事件不改变库存、任务进度和时间轴', () => {
    const { engine, store } = makeEngine();
    store.getState().startDemo();
    engine.advanceTo(48_000);
    const before = snapshot(store, engine.timeMs);
    const dup = engine.injectEvent({ id: 'place-1', tMs: 48_000, type: 'place', palletId: 'pallet-1', slot: 'slot-a' });
    const illegal = engine.injectEvent({ id: 'place-2', tMs: 48_000, type: 'place', palletId: 'pallet-2', slot: 'slot-b' });
    expect(dup.changed).toBe(false);
    expect(illegal.changed).toBe(false);
    expect(snapshot(store, engine.timeMs)).toEqual(before);
    // 时间轴点亮只取决于模拟时间
    expect(engine.timeMs).toBe(48_000);
  });

  it('连续运行 3 次，完整事件序列和终态一致', () => {
    const finals = [0, 1, 2].map(() => {
      const { engine, store } = makeEngine();
      store.getState().startDemo();
      engine.advanceTo(90_000);
      return { log: engine.log.map((r) => [r.eventId, r.simTimeMs, r.changed]), business: store.getState().business };
    });
    expect(finals[1]).toEqual(finals[0]);
    expect(finals[2]).toEqual(finals[0]);
  });
});
