import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { World } from '../../src/scene/world';
import { SimulationEngine } from '../../src/simulation/engine';
import { bindEngine, createSimStore } from '../../src/stores/simStore';
import { FORKLIFT_DIM, SITE_OFFSET, TRUCK_DIM, slotPosition } from '../../src/simulation/layout';
import { forkliftMotionAt, truckMotionAt } from '../../src/simulation/routes';
import { DEMO_DURATION_MS, SITE_PLANS, slotIndexesOfTruck } from '../../src/simulation/schedule';
import { ALL_PALLET_IDS, SITE_IDS, palletIds, truckIds } from '../../src/domain/types';

function makeWorldEngine() {
  const engine = new SimulationEngine();
  const store = createSimStore(engine);
  const world = new World(() => store.getState().business, { textures: false });
  bindEngine(engine, store, world);
  return { engine, store, world };
}

function pos(s: { position: { x: number; y: number; z: number } }) {
  return new THREE.Vector3(s.position.x, s.position.y, s.position.z);
}

describe('场景世界与换挂', () => {
  it('初始：18 个托盘挂在各自卡车的货位挂点上，场景中不可见；卡车待到达，也不可见', () => {
    const { world } = makeWorldEngine();
    for (const site of SITE_IDS) {
      truckIds(site).forEach((truckId, i) => {
        expect(world.getPalletParentName(palletIds(site)[i * 2])).toBe(`truck-slot:${truckId}:1`);
        expect(world.getPalletParentName(palletIds(site)[i * 2 + 1])).toBe(`truck-slot:${truckId}:2`);
      });
      for (const palletId of palletIds(site)) expect(world.isEntityVisible(palletId)).toBe(false);
      for (const truckId of truckIds(site)) expect(world.isEntityVisible(truckId)).toBe(false);
      expect(world.isEntityVisible(`forklift-${site}`)).toBe(true);
      expect(world.isEntityVisible(`warehouse-${site}`)).toBe(true);
      expect(world.isEntityVisible(`dock-${site}1`)).toBe(true);
      expect(world.isEntityVisible(`dock-${site}2`)).toBe(true);
    }
    expect(world.isEntityVisible('campus')).toBe(true);
  });

  it('按每帧 70 毫秒推进全程：36 次换挂对准误差远小于 1 厘米，挂点世界变换不变', () => {
    const { engine, store, world } = makeWorldEngine();
    store.getState().startDemo();
    for (let i = 0; i < 10_000 && store.getState().demoStatus === 'running'; i++) engine.frameStep(70);
    expect(engine.timeMs).toBe(DEMO_DURATION_MS);
    const reattaches = engine.log.filter((r) => r.reattach).map((r) => r.reattach!);
    expect(reattaches).toHaveLength(36);
    for (const r of reattaches) {
      expect(r.distance, r.eventId).toBeLessThanOrEqual(0.01);
      expect(r.distance, r.eventId).toBeLessThan(1e-6);
      expect(r.withinTolerance, r.eventId).toBe(true);
      expect(r.preserved, r.eventId).toBe(true);
      expect(r.ok, r.eventId).toBe(true);
      // 换挂前后托盘挂点的世界位置、朝向和缩放一致
      expect(pos(r.palletAnchorAfter).distanceTo(pos(r.palletAnchorBefore)), r.eventId).toBeLessThan(1e-9);
      const qa = r.palletAnchorAfter.quaternion;
      const qb = r.palletAnchorBefore.quaternion;
      const dot = qa.x * qb.x + qa.y * qb.y + qa.z * qb.z + qa.w * qb.w;
      expect(Math.abs(dot), r.eventId).toBeCloseTo(1, 9);
      expect(r.palletAnchorAfter.scale).toEqual(r.palletAnchorBefore.scale);
    }

    // 结束后：托盘落在各自仓库的收货位上，世界坐标 = 仓库偏移 + 收货位
    for (const site of SITE_IDS) {
      truckIds(site).forEach((truckId, i) => {
        const [slot1, slot2] = slotIndexesOfTruck(truckId);
        const [p1, p2] = [palletIds(site)[i * 2], palletIds(site)[i * 2 + 1]];
        expect(world.getPalletParentName(p1)).toBe(`slot:slot-${site}${slot1 + 1}`);
        expect(world.getPalletParentName(p2)).toBe(`slot:slot-${site}${slot2 + 1}`);
        const s1 = slotPosition(slot1);
        const s2 = slotPosition(slot2);
        expect(pos(world.getPalletAnchorSnapshot(p1)).distanceTo(new THREE.Vector3(SITE_OFFSET[site] + s1.x, 0, s1.z))).toBeLessThan(1e-6);
        expect(pos(world.getPalletAnchorSnapshot(p2)).distanceTo(new THREE.Vector3(SITE_OFFSET[site] + s2.x, 0, s2.z))).toBeLessThan(1e-6);
        expect(world.isEntityVisible(p1)).toBe(true);
        expect(world.isEntityVisible(p2)).toBe(true);
        // 叉取时车头朝 -X、落位时朝 -Z，叉车把托盘带转了 90°；托盘本身对称，仍与坐标轴对齐
        const a = world.getPalletAnchorSnapshot(p1);
        const xAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(a.quaternion.x, a.quaternion.y, a.quaternion.z, a.quaternion.w));
        expect(Math.max(Math.abs(xAxis.x), Math.abs(xAxis.z))).toBeCloseTo(1, 6);
        expect(Math.abs(xAxis.y)).toBeLessThan(1e-6);
      });
      for (const truckId of truckIds(site)) expect(world.isEntityVisible(truckId)).toBe(false);
    }
  });

  it('从 38 940 毫秒推进到 39 000 毫秒完成叉取，再推进到 39 010 毫秒', () => {
    const { engine, store, world } = makeWorldEngine();
    store.getState().startDemo();
    engine.advanceTo(38_940);
    expect(world.getPalletParentName('pallet-a1')).toBe('truck-slot:truck-a1:1');
    engine.advanceTo(39_000);
    expect(world.getPalletParentName('pallet-a1')).toBe('fork:forklift-a');
    expect(world.isEntityVisible('pallet-a1')).toBe(true);
    // 同一模拟时刻：托盘挂点与货叉挂点重合
    expect(pos(world.getPalletAnchorSnapshot('pallet-a1')).distanceTo(pos(world.getAnchorSnapshot('fork:forklift-a')))).toBeLessThan(1e-9);
    engine.advanceTo(39_010);
    expect(engine.timeMs).toBe(39_010);
    expect(pos(world.getPalletAnchorSnapshot('pallet-a1')).distanceTo(pos(world.getAnchorSnapshot('fork:forklift-a')))).toBeLessThan(1e-9);
    expect(engine.log.filter((r) => r.reattach)).toHaveLength(1);
  });

  it('搬运途中托盘始终在货叉上，不悬空、不脱离', () => {
    const { engine, store, world } = makeWorldEngine();
    store.getState().startDemo();
    const p = SITE_PLANS.b[0];
    for (const t of [p.pick1Ms + 10, p.pick1Ms + 2_000, p.pick1Ms + 5_500, p.place1Ms - 10]) {
      engine.advanceTo(t);
      const d = pos(world.getPalletAnchorSnapshot('pallet-b1')).distanceTo(pos(world.getAnchorSnapshot('fork:forklift-b')));
      expect(d, `t=${t}`).toBeLessThan(1e-9);
      // 行驶高度时托盘离地 0.45 米
      if (t >= p.pick1Ms + 1_000 && t <= p.place1Ms - 2_500) {
        expect(world.getPalletAnchorSnapshot('pallet-b1').position.y).toBeCloseTo(FORKLIFT_DIM.travelLift, 6);
      }
    }
    engine.advanceTo(p.place1Ms);
    expect(world.getPalletAnchorSnapshot('pallet-b1').position.y).toBeCloseTo(0, 9);
  });

  it('卡车出园后从场景中移除，重置后恢复', () => {
    const { engine, store, world } = makeWorldEngine();
    store.getState().startDemo();
    const p = SITE_PLANS.c[0];
    engine.advanceTo(p.exitMs - 10);
    expect(world.isEntityVisible('truck-c1')).toBe(true);
    engine.advanceTo(p.exitMs);
    expect(world.isEntityVisible('truck-c1')).toBe(false);
    // 排队中的 2 号车此时可见
    expect(world.isEntityVisible('truck-c2')).toBe(true);
    store.getState().resetDemo();
    expect(world.isEntityVisible('truck-c1')).toBe(false); // 重置后回到待到达
    expect(world.getPalletParentName('pallet-c1')).toBe('truck-slot:truck-c1:1');
    expect(world.getPalletParentName('pallet-c2')).toBe('truck-slot:truck-c1:2');
    expect(world.isEntityVisible('pallet-c1')).toBe(false);
    // 托盘挂点回到车厢货位
    const slot = world.getAnchorSnapshot('truck-slot:truck-c1:1');
    const pallet = world.getPalletAnchorSnapshot('pallet-c1');
    expect(pos(pallet).distanceTo(pos(slot))).toBeLessThan(1e-9);
  });

  it('中途重置（搬运中）恢复托盘挂点、模型位置和可见性', () => {
    const { engine, store, world } = makeWorldEngine();
    store.getState().startDemo();
    const p = SITE_PLANS.a[0];
    engine.advanceTo(p.pick1Ms + 5_000);
    expect(world.getPalletParentName('pallet-a1')).toBe('fork:forklift-a');
    const before = world.getAnchorSnapshot('truck-slot:truck-a1:1');
    expect(before.position.z).not.toBeCloseTo(truckMotionAt('truck-a1', 0).pose.z, 3);
    store.getState().resetDemo();
    expect(world.getPalletParentName('pallet-a1')).toBe('truck-slot:truck-a1:1');
    // 托盘挂点与车厢货位挂点完全重合，朝向随车头（初始朝 -X）
    const slotAfter = world.getAnchorSnapshot('truck-slot:truck-a1:1');
    const palletAfter = world.getPalletAnchorSnapshot('pallet-a1');
    expect(pos(palletAfter).distanceTo(pos(slotAfter))).toBeLessThan(1e-9);
    expect(palletAfter.quaternion.y).toBeCloseTo(slotAfter.quaternion.y, 9);
    expect(palletAfter.quaternion.w).toBeCloseTo(slotAfter.quaternion.w, 9);
    const fork = world.getAnchorSnapshot('fork:forklift-a');
    const m = forkliftMotionAt('a', 0);
    expect(fork.position.x).toBeCloseTo(SITE_OFFSET.a + m.pose.x + Math.sin(m.pose.heading) * FORKLIFT_DIM.forkAnchorZ, 9);
    expect(fork.position.y).toBeCloseTo(FORKLIFT_DIM.restLift, 9);
  });

  it('演示中途重新加载场景：托盘的挂点、位置和可见性与重新加载前一致，之后能继续演示到结束', () => {
    // 53 秒：A 仓第一托已落位；65 秒：A 仓第二托在货叉上；284 秒：18 托全部落位
    for (const tMs of [53_000, 65_000, DEMO_DURATION_MS]) {
      const { engine, store, world } = makeWorldEngine();
      store.getState().startDemo();
      engine.advanceTo(tMs);
      engine.setWorld(null);
      const reloaded = new World(() => store.getState().business, { textures: false });
      engine.setWorld(reloaded);
      for (const id of ALL_PALLET_IDS) {
        const label = `${tMs} 毫秒 ${id}`;
        expect(reloaded.getPalletParentName(id), label).toBe(world.getPalletParentName(id));
        expect(reloaded.isEntityVisible(id), label).toBe(world.isEntityVisible(id));
        const before = world.getPalletAnchorSnapshot(id);
        const after = reloaded.getPalletAnchorSnapshot(id);
        expect(pos(after).distanceTo(pos(before)), label).toBeLessThan(1e-6);
        const q = (s: typeof before) => new THREE.Quaternion(s.quaternion.x, s.quaternion.y, s.quaternion.z, s.quaternion.w);
        expect(q(after).angleTo(q(before)), label).toBeLessThan(1e-6);
      }
      // strict 模式下换挂对不准会抛出错误
      engine.advanceTo(DEMO_DURATION_MS);
      expect(store.getState().demoStatus).toBe('ended');
    }
  });

  it('对象代表点：三座仓库沿 X 方向并排，间距 64 米', () => {
    const { world } = makeWorldEngine();
    const out = new THREE.Vector3();
    expect(world.getFocus('warehouse-a', out).x).toBeCloseTo(0, 9);
    expect(world.getFocus('warehouse-b', out).x).toBeCloseTo(64, 9);
    expect(world.getFocus('warehouse-c', out).x).toBeCloseTo(128, 9);
    expect(world.getFocus('campus', out).x).toBeCloseTo(64, 9);
    expect(world.getFocus('dock-c2', out).x).toBeCloseTo(128 + 13, 9);
  });

  it('可拾取网格覆盖全部实体，文字牌不参与拾取', () => {
    const { world } = makeWorldEngine();
    const ids = new Set(world.pickables.map((m) => m.userData.entityId as string));
    for (const site of SITE_IDS) {
      expect(ids.has(`warehouse-${site}`)).toBe(true);
      expect(ids.has(`dock-${site}1`)).toBe(true);
      expect(ids.has(`dock-${site}2`)).toBe(true);
      expect(ids.has(`forklift-${site}`)).toBe(true);
      for (const truckId of truckIds(site)) expect(ids.has(truckId)).toBe(true);
      for (const palletId of palletIds(site)) expect(ids.has(palletId)).toBe(true);
    }
    expect(ids.has('campus')).toBe(false);
    expect(ALL_PALLET_IDS).toHaveLength(18);
    // 合并网格后网格总数远小于零件数
    expect(world.pickables.length).toBeLessThan(120);
  });

  it('卡车车厢货位挂点随车辆移动', () => {
    const { engine, store, world } = makeWorldEngine();
    store.getState().startDemo();
    const p = SITE_PLANS.a[1];
    engine.advanceTo(p.dockMs);
    const slot = world.getAnchorSnapshot('truck-slot:truck-a2:1');
    const local = TRUCK_DIM.slotLocal[0];
    expect(slot.position.x).toBeCloseTo(SITE_OFFSET.a + truckMotionAt('truck-a2', p.dockMs).pose.x + local.x, 6);
    expect(slot.position.z).toBeCloseTo(truckMotionAt('truck-a2', p.dockMs).pose.z + local.z, 6);
    expect(slot.position.y).toBeCloseTo(local.y, 9);
  });
});
