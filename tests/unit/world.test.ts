import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { World } from '../../src/scene/world';
import { SimulationEngine } from '../../src/simulation/engine';
import { bindEngine, createSimStore } from '../../src/stores/simStore';
import { FORKLIFT_DIM, RECEIVING_SLOTS, SCENE, TRUCK_DIM } from '../../src/simulation/layout';
import { forkliftMotionAt, truckMotionAt } from '../../src/simulation/routes';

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
  it('初始：托盘挂在车厢货位挂点上，场景中不可见', () => {
    const { world } = makeWorldEngine();
    expect(world.getPalletParentName('pallet-1')).toBe('truck-slot-1');
    expect(world.getPalletParentName('pallet-2')).toBe('truck-slot-2');
    expect(world.isEntityVisible('pallet-1')).toBe(false);
    expect(world.isEntityVisible('pallet-2')).toBe(false);
    expect(world.isEntityVisible('truck-1')).toBe(true);
    expect(world.isEntityVisible('forklift-1')).toBe(true);
  });

  it('按每帧 70 毫秒推进：四次换挂在 38、48、58、68 秒，对准误差不超过 1 厘米，挂点世界变换不变', () => {
    const { engine, store, world } = makeWorldEngine();
    store.getState().startDemo();
    for (let i = 0; i < 2000 && store.getState().demoStatus === 'running'; i++) engine.frameStep(70);
    const reattaches = engine.log.filter((r) => r.reattach).map((r) => r.reattach!);
    expect(reattaches.map((r) => [r.eventId, r.simTimeMs])).toEqual([
      ['pick-1', 38_000],
      ['place-1', 48_000],
      ['pick-2', 58_000],
      ['place-2', 68_000],
    ]);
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
    expect(world.getPalletParentName('pallet-1')).toBe('slot-a');
    expect(world.getPalletParentName('pallet-2')).toBe('slot-b');
    // 落位后托盘底面落在收货位地面，世界朝向与收货位一致
    const a = world.getPalletAnchorSnapshot('pallet-1');
    expect(pos(a).distanceTo(new THREE.Vector3(RECEIVING_SLOTS['slot-a'].x, 0, RECEIVING_SLOTS['slot-a'].z))).toBeLessThan(1e-6);
    // 叉车掉头把托盘带转了 180°，托盘本身对称：占地与收货位一致，仍与坐标轴对齐
    const xAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(
      new THREE.Quaternion(a.quaternion.x, a.quaternion.y, a.quaternion.z, a.quaternion.w),
    );
    expect(Math.abs(xAxis.x)).toBeCloseTo(1, 6);
    expect(Math.abs(xAxis.y)).toBeLessThan(1e-6);
    expect(Math.abs(xAxis.z)).toBeLessThan(1e-6);
    const b = world.getPalletAnchorSnapshot('pallet-2');
    expect(pos(b).distanceTo(new THREE.Vector3(RECEIVING_SLOTS['slot-b'].x, 0, RECEIVING_SLOTS['slot-b'].z))).toBeLessThan(1e-6);
    expect(world.isEntityVisible('pallet-1')).toBe(true);
    expect(world.isEntityVisible('pallet-2')).toBe(true);
    expect(world.isEntityVisible('truck-1')).toBe(false);
  });

  it('从 37 940 毫秒推进到 38 000 毫秒完成叉取，再推进到 38 010 毫秒', () => {
    const { engine, store, world } = makeWorldEngine();
    store.getState().startDemo();
    engine.advanceTo(37_940);
    expect(world.getPalletParentName('pallet-1')).toBe('truck-slot-1');
    engine.advanceTo(38_000);
    expect(world.getPalletParentName('pallet-1')).toBe('fork');
    expect(world.isEntityVisible('pallet-1')).toBe(true);
    // 同一模拟时刻：托盘挂点与货叉挂点重合
    expect(pos(world.getPalletAnchorSnapshot('pallet-1')).distanceTo(pos(world.getAnchorSnapshot('fork')))).toBeLessThan(1e-9);
    engine.advanceTo(38_010);
    expect(engine.timeMs).toBe(38_010);
    expect(pos(world.getPalletAnchorSnapshot('pallet-1')).distanceTo(pos(world.getAnchorSnapshot('fork')))).toBeLessThan(1e-9);
    expect(engine.log.filter((r) => r.reattach)).toHaveLength(1);
  });

  it('搬运途中托盘始终在货叉上，不悬空、不脱离', () => {
    const { engine, store, world } = makeWorldEngine();
    store.getState().startDemo();
    for (const t of [38_010, 40_000, 43_500, 47_990]) {
      engine.advanceTo(t);
      const d = pos(world.getPalletAnchorSnapshot('pallet-1')).distanceTo(pos(world.getAnchorSnapshot('fork')));
      expect(d, `t=${t}`).toBeLessThan(1e-9);
      // 行驶高度时托盘离地 0.45 米
      if (t >= 40_000 && t <= 46_500) expect(world.getPalletAnchorSnapshot('pallet-1').position.y).toBeCloseTo(FORKLIFT_DIM.travelLift, 6);
    }
    engine.advanceTo(48_000);
    expect(world.getPalletAnchorSnapshot('pallet-1').position.y).toBeCloseTo(0, 9);
  });

  it('卡车 88 秒出园后从场景中移除，重置后恢复', () => {
    const { engine, store, world } = makeWorldEngine();
    store.getState().startDemo();
    engine.advanceTo(87_990);
    expect(world.isEntityVisible('truck-1')).toBe(true);
    engine.advanceTo(88_000);
    expect(world.isEntityVisible('truck-1')).toBe(false);
    store.getState().resetDemo();
    expect(world.isEntityVisible('truck-1')).toBe(true);
    expect(world.getPalletParentName('pallet-1')).toBe('truck-slot-1');
    expect(world.getPalletParentName('pallet-2')).toBe('truck-slot-2');
    expect(world.isEntityVisible('pallet-1')).toBe(false);
    // 托盘挂点回到车厢货位
    const slot = world.getAnchorSnapshot('truck-slot-1');
    const pallet = world.getPalletAnchorSnapshot('pallet-1');
    expect(pos(pallet).distanceTo(pos(slot))).toBeLessThan(1e-9);
    const start = truckMotionAt(0).pose;
    const local = TRUCK_DIM.slotLocal['pallet-1'];
    expect(pos(slot).x).toBeCloseTo(start.x + Math.sin(start.heading) * local.z + Math.cos(start.heading) * local.x, 9);
    expect(pos(slot).z).toBeCloseTo(start.z + Math.cos(start.heading) * local.z - Math.sin(start.heading) * local.x, 9);
  });

  it('中途重置（搬运中）恢复托盘挂点、模型位置和可见性', () => {
    const { engine, store, world } = makeWorldEngine();
    store.getState().startDemo();
    engine.advanceTo(43_000);
    expect(world.getPalletParentName('pallet-1')).toBe('fork');
    const before = world.getAnchorSnapshot('truck-slot-1');
    expect(before.position.z).not.toBeCloseTo(truckMotionAt(0).pose.z, 3);
    store.getState().resetDemo();
    expect(world.getPalletParentName('pallet-1')).toBe('truck-slot-1');
    // 托盘挂点与车厢货位挂点完全重合，朝向随车头（初始朝 -X）
    const slotAfter = world.getAnchorSnapshot('truck-slot-1');
    const palletAfter = world.getPalletAnchorSnapshot('pallet-1');
    expect(pos(palletAfter).distanceTo(pos(slotAfter))).toBeLessThan(1e-9);
    expect(palletAfter.quaternion.y).toBeCloseTo(slotAfter.quaternion.y, 9);
    expect(palletAfter.quaternion.w).toBeCloseTo(slotAfter.quaternion.w, 9);
    const fork = world.getAnchorSnapshot('fork');
    const m = forkliftMotionAt(0);
    expect(fork.position.x).toBeCloseTo(m.pose.x + Math.sin(m.pose.heading) * FORKLIFT_DIM.forkAnchorZ, 9);
    expect(fork.position.y).toBeCloseTo(FORKLIFT_DIM.restLift, 9);
  });
});

// 穿模检查：用车辆占地矩形的角点做几何校验
function corners(pose: { x: number; z: number; heading: number }, halfWidth: number, zMin: number, zMax: number) {
  const s = Math.sin(pose.heading);
  const c = Math.cos(pose.heading);
  const pts: { x: number; z: number }[] = [];
  for (const lx of [-halfWidth, halfWidth]) {
    for (const lz of [zMin, zMax]) {
      pts.push({ x: pose.x + c * lx + s * lz, z: pose.z - s * lx + c * lz });
    }
  }
  return pts;
}

describe('穿模检查', () => {
  it('叉车全程不穿仓门墙面，也不穿车厢壁', () => {
    const dockX = SCENE.docks['dock-1'].x;
    const side = dockX + TRUCK_DIM.halfWidth; // 车厢朝叉车一侧的外壁
    const doorZ0 = SCENE.dockRearZ + TRUCK_DIM.sideDoor.z0;
    const doorZ1 = SCENE.dockRearZ + TRUCK_DIM.sideDoor.z1;
    for (let t = 0; t <= 90_000; t += 20) {
      const m = forkliftMotionAt(t);
      // 车身（不含货叉）与货叉分别检查
      for (const p of corners(m.pose, 0.57, -0.66, 1.1)) {
        expect(p.z, `车身穿墙 t=${t}`).toBeGreaterThan(0.05);
        expect(p.x < side - 0.02 && p.x > dockX - TRUCK_DIM.halfWidth, `车身穿车厢 t=${t}`).toBe(false);
      }
      for (const p of corners(m.pose, 0.35, 1.1, 2.3)) {
        expect(p.z, `货叉穿墙 t=${t}`).toBeGreaterThan(0.05);
        // 货叉伸入车厢时必须经过侧门洞口
        if (p.x < side && p.x > dockX - TRUCK_DIM.halfWidth) {
          expect(p.z, `货叉穿车厢壁 t=${t} z=${p.z.toFixed(2)}`).toBeGreaterThan(doorZ0 + 0.05);
          expect(p.z, `货叉穿车厢壁 t=${t} z=${p.z.toFixed(2)}`).toBeLessThan(doorZ1 - 0.05);
        }
      }
    }
  });

  it('卡车全程不穿仓库墙面，不碰待命叉车，不压收货位和托盘', () => {
    const fl = forkliftMotionAt(0).pose;
    const flPts = corners(fl, 0.57, -0.66, 2.3);
    for (let t = 0; t <= 90_000; t += 20) {
      const m = truckMotionAt(t);
      const pts = corners(m.pose, TRUCK_DIM.halfWidth, 0, TRUCK_DIM.length);
      for (const p of pts) {
        // 靠台时车尾离仓门 0.4 米，其余时间更远
        expect(p.z, `卡车穿墙 t=${t}`).toBeGreaterThan(0.3);
      }
      // 与待命叉车的最小距离（叉车 30 秒前、78 秒后都在待命位）
      const flNow = forkliftMotionAt(t).pose;
      const flCorners = corners(flNow, 0.57, -0.66, 2.3);
      for (const a of pts) {
        for (const b of flCorners) {
          expect(Math.hypot(a.x - b.x, a.z - b.z), `卡车碰叉车 t=${t}`).toBeGreaterThan(0.5);
        }
      }
      // 驶离时不压收货区
      if (t >= 80_000) {
        for (const slot of Object.values(RECEIVING_SLOTS)) {
          const inside = pts.some((p) => Math.abs(p.x - slot.x) < 0.6 && Math.abs(p.z - slot.z) < 0.7);
          expect(inside, `卡车压收货位 t=${t}`).toBe(false);
        }
      }
    }
    expect(flPts.length).toBe(4);
  });

  it('卡车穿过大门时车身始终在门洞宽度内', () => {
    const gx0 = SCENE.gate.x - SCENE.gate.halfWidth;
    const gx1 = SCENE.gate.x + SCENE.gate.halfWidth;
    const z = SCENE.gate.z;
    const band = 0.4;
    for (let t = 0; t <= 90_000; t += 10) {
      const m = truckMotionAt(t);
      const pts = corners(m.pose, TRUCK_DIM.halfWidth, 0, TRUCK_DIM.length);
      // 取车身四条边与围栏线的交点
      for (let i = 0; i < 4; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % 4];
        if ((a.z - z) * (b.z - z) <= 0 && a.z !== b.z) {
          const k = (z - a.z) / (b.z - a.z);
          const x = a.x + (b.x - a.x) * k;
          expect(x, `穿围栏 t=${t}`).toBeGreaterThan(gx0 + band);
          expect(x, `穿围栏 t=${t}`).toBeLessThan(gx1 - band);
        }
      }
    }
  });
});
