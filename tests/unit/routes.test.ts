import { describe, expect, it } from 'vitest';
import {
  forkliftLegs,
  forkliftMotionAt,
  remainingSeconds,
  sideDoorOpenAt,
  truckLegs,
  truckMotionAt,
} from '../../src/simulation/routes';
import {
  FORKLIFT_DIM,
  SCENE,
  SLOT_COUNT,
  STANDBY_POSE,
  TRUCK_DIM,
  TRUCK_DOCKED_POSE,
  TRUCK_HOLD_POSE,
  TRUCK_REVERSE_START,
  TRUCK_START_POSE,
  pickPose,
  placePose,
  slotPosition,
  type Pose,
} from '../../src/simulation/layout';
import { DEMO_DURATION_MS, SITE_PLANS, slotIndexesOfTruck } from '../../src/simulation/schedule';
import { SITE_IDS, truckIds } from '../../src/domain/types';

function dist(a: { x: number; z: number }, b: { x: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function angleDiff(a: number, b: number): number {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return Math.abs(d);
}

function samePose(a: Pose, b: Pose): boolean {
  return dist(a, b) < 1e-6 && angleDiff(a.heading, b.heading) < 1e-6;
}

/** 货叉挂点的世界坐标 */
function forkAnchor(site: (typeof SITE_IDS)[number], tMs: number): { x: number; y: number; z: number } {
  const m = forkliftMotionAt(site, tMs);
  return {
    x: m.pose.x + Math.sin(m.pose.heading) * FORKLIFT_DIM.forkAnchorZ,
    y: m.lift,
    z: m.pose.z + Math.cos(m.pose.heading) * FORKLIFT_DIM.forkAnchorZ,
  };
}

interface Rect {
  cx: number;
  cz: number;
  hx: number;
  hz: number;
  heading: number;
}

function rectAt(pose: Pose, z0: number, z1: number, halfWidth: number): Rect {
  const s = Math.sin(pose.heading);
  const c = Math.cos(pose.heading);
  const mid = (z0 + z1) / 2;
  return { cx: pose.x + s * mid, cz: pose.z + c * mid, hx: halfWidth, hz: (z1 - z0) / 2, heading: pose.heading };
}

function corners(r: Rect): [number, number][] {
  const s = Math.sin(r.heading);
  const c = Math.cos(r.heading);
  const local: [number, number][] = [
    [-r.hx, -r.hz],
    [r.hx, -r.hz],
    [r.hx, r.hz],
    [-r.hx, r.hz],
  ];
  return local.map(([lx, lz]) => [r.cx + c * lx + s * lz, r.cz - s * lx + c * lz]);
}

/** 两个有向矩形是否相交（分离轴定理） */
function overlap(a: Rect, b: Rect): boolean {
  const ca = corners(a);
  const cb = corners(b);
  for (const rect of [a, b]) {
    const s = Math.sin(rect.heading);
    const c = Math.cos(rect.heading);
    const axes: [number, number][] = [
      [s, c],
      [c, -s],
    ];
    for (const [ax, az] of axes) {
      let minA = Infinity;
      let maxA = -Infinity;
      let minB = Infinity;
      let maxB = -Infinity;
      for (const [x, z] of ca) {
        const d = x * ax + z * az;
        minA = Math.min(minA, d);
        maxA = Math.max(maxA, d);
      }
      for (const [x, z] of cb) {
        const d = x * ax + z * az;
        minB = Math.min(minB, d);
        maxB = Math.max(maxB, d);
      }
      if (maxA <= minB || maxB <= minA) return false;
    }
  }
  return true;
}

describe('路线', () => {
  it('时刻表：每座仓库 3 辆车，后车在前车卸货期间到达大门外', () => {
    for (const site of SITE_IDS) {
      const plans = SITE_PLANS[site];
      expect(plans).toHaveLength(3);
      for (let i = 1; i < plans.length; i++) {
        expect(plans[i].appearMs).toBeLessThan(plans[i - 1].leaveMs);
        expect(plans[i].goMs).toBeGreaterThanOrEqual(plans[i - 1].leaveMs);
        expect(plans[i].reverseMs).toBeGreaterThanOrEqual(plans[i - 1].leaveMs);
      }
    }
    expect(DEMO_DURATION_MS).toBe(284_000);
  });

  it('同一模拟时间总得到同一位置和朝向', () => {
    for (const t of [0, 2999, 6000, 21_345, 29_000, 39_000, 49_000, 59_000, 81_000, 93_000, 150_000, 283_999]) {
      expect(truckMotionAt('truck-a2', t)).toEqual(truckMotionAt('truck-a2', t));
      expect(forkliftMotionAt('b', t)).toEqual(forkliftMotionAt('b', t));
    }
  });

  it('卡车各段首尾相接：驶入 → 排队位 → 倒车起点 → 靠台 → 出园', () => {
    for (const site of SITE_IDS) {
      for (const id of truckIds(site)) {
        const [driveIn, enter, reverse, depart] = truckLegs(id);
        expect(samePose(driveIn.path.sample(0), TRUCK_START_POSE), `${id} 驶入起点`).toBe(true);
        expect(samePose(driveIn.path.sample(driveIn.distance), TRUCK_HOLD_POSE), `${id} 驶入终点`).toBe(true);
        expect(samePose(enter.path.sample(0), TRUCK_HOLD_POSE), `${id} 进门起点`).toBe(true);
        expect(samePose(enter.path.sample(enter.distance), TRUCK_REVERSE_START), `${id} 进门终点`).toBe(true);
        expect(samePose(reverse.path.sample(0), TRUCK_REVERSE_START), `${id} 倒车起点`).toBe(true);
        expect(samePose(reverse.path.sample(reverse.distance), TRUCK_DOCKED_POSE), `${id} 倒车终点`).toBe(true);
        expect(samePose(depart.path.sample(0), TRUCK_DOCKED_POSE), `${id} 驶离起点`).toBe(true);
      }
    }
  });

  it('叉车各段首尾相接，每个循环从待命位出发并回到待命位', () => {
    for (const site of SITE_IDS) {
      const legs = forkliftLegs(site);
      expect(legs).toHaveLength(15);
      expect(samePose(legs[0].path.sample(0), STANDBY_POSE)).toBe(true);
      for (let i = 1; i < legs.length; i++) {
        const prev = legs[i - 1];
        expect(samePose(prev.path.sample(prev.distance), legs[i].path.sample(0)), `${site} 第 ${i} 段`).toBe(true);
      }
      const last = legs[legs.length - 1];
      expect(samePose(last.path.sample(last.distance), STANDBY_POSE)).toBe(true);
    }
  });

  it('卡车靠台后车尾对准 1 号月台仓门，车头朝外，靠台期间不动', () => {
    for (const site of SITE_IDS) {
      for (const p of SITE_PLANS[site]) {
        const docked = truckMotionAt(p.truckId, p.dockMs).pose;
        expect(docked.x).toBeCloseTo(SCENE.docks[1].x, 9);
        expect(docked.z).toBeCloseTo(SCENE.dockRearZ, 9);
        expect(angleDiff(docked.heading, 0)).toBeLessThan(1e-9);
        for (const t of [p.dockMs + 1, p.place1Ms, p.leaveMs - 1]) expect(truckMotionAt(p.truckId, t).pose).toEqual(docked);
        expect(truckMotionAt(p.truckId, p.dockMs).speed).toBe(0);
      }
    }
  });

  it('叉取时刻货叉挂点对准车厢货位挂点（误差远小于 1 厘米）', () => {
    for (const site of SITE_IDS) {
      for (const p of SITE_PLANS[site]) {
        for (const [index, t] of [
          [0, p.pick1Ms],
          [1, p.pick2Ms],
        ] as const) {
          const slot = TRUCK_DIM.slotLocal[index];
          const target = { x: TRUCK_DOCKED_POSE.x + slot.x, y: slot.y, z: TRUCK_DOCKED_POSE.z + slot.z };
          const fork = forkAnchor(site, t);
          expect(Math.hypot(fork.x - target.x, fork.y - target.y, fork.z - target.z), `${p.truckId} 第 ${index + 1} 托`).toBeLessThan(1e-6);
          expect(forkliftMotionAt(site, t).speed).toBe(0);
        }
      }
    }
  });

  it('落位时刻货叉挂点对准收货位', () => {
    for (const site of SITE_IDS) {
      for (const p of SITE_PLANS[site]) {
        const [slot1, slot2] = slotIndexesOfTruck(p.truckId);
        for (const [index, t] of [
          [slot1, p.place1Ms],
          [slot2, p.place2Ms],
        ] as const) {
          const target = slotPosition(index);
          const fork = forkAnchor(site, t);
          expect(Math.hypot(fork.x - target.x, fork.y, fork.z - target.z), `${p.truckId} 收货位 ${index + 1}`).toBeLessThan(1e-6);
          expect(forkliftMotionAt(site, t).speed).toBe(0);
        }
      }
    }
  });

  it('叉车在第一次出发前和每次返回后停在待命位', () => {
    for (const site of SITE_IDS) {
      const plans = SITE_PLANS[site];
      const times = [0, plans[0].departMs - 1, ...plans.map((p) => p.standbyMs), plans[0].standbyMs + 500];
      for (const t of times) {
        const m = forkliftMotionAt(site, t);
        expect(samePose(m.pose, STANDBY_POSE), `${site} t=${t}`).toBe(true);
        expect(m.speed).toBe(0);
      }
    }
  });

  it('卡车速度为正，倒车比前进慢', () => {
    let maxReverse = 0;
    let maxEnter = 0;
    let maxDepart = 0;
    for (const p of SITE_PLANS.a) {
      for (let t = p.appearMs; t <= p.exitMs; t += 50) {
        const m = truckMotionAt(p.truckId, t);
        expect(m.speed).toBeGreaterThanOrEqual(0);
        if (t > p.reverseMs && t < p.dockMs) maxReverse = Math.max(maxReverse, m.speed);
        if (t > p.goMs && t < p.reverseMs) maxEnter = Math.max(maxEnter, m.speed);
        if (t > p.leaveMs && t < p.exitMs) maxDepart = Math.max(maxDepart, m.speed);
      }
    }
    expect(maxReverse).toBeGreaterThan(0);
    expect(maxReverse).toBeLessThan(maxEnter);
    expect(maxDepart).toBeGreaterThan(0);
    // 园区道路限速 30 km/h
    expect(Math.max(maxEnter, maxDepart)).toBeLessThan(30 / 3.6);
  });

  it('卡车在驶入前和出园后不在场景中，出现和消失各有 0.6 秒淡入淡出', () => {
    const p = SITE_PLANS.a[1];
    expect(truckMotionAt(p.truckId, p.appearMs - 1).present).toBe(false);
    expect(truckMotionAt(p.truckId, p.appearMs).present).toBe(true);
    expect(truckMotionAt(p.truckId, p.appearMs).opacity).toBe(0);
    expect(truckMotionAt(p.truckId, p.appearMs + 600).opacity).toBe(1);
    expect(truckMotionAt(p.truckId, p.exitMs - 1).present).toBe(true);
    expect(truckMotionAt(p.truckId, p.exitMs).present).toBe(false);
    expect(remainingSeconds(p.truckId, p.appearMs)).toBe(Math.ceil((p.exitMs - p.appearMs) / 1000));
    expect(remainingSeconds(p.truckId, p.exitMs)).toBe(0);
  });

  it('排队期间卡车停在大门外排队位', () => {
    const p = SITE_PLANS.a[1];
    for (const t of [p.holdMs, (p.holdMs + p.goMs) / 2, p.goMs - 1]) {
      const m = truckMotionAt(p.truckId, t);
      expect(samePose(m.pose, TRUCK_HOLD_POSE), `t=${t}`).toBe(true);
      expect(m.speed).toBe(0);
    }
  });

  it('全程没有瞬移：相邻 1 毫秒的位移不超过当时的行驶速度', () => {
    const check = (sample: (t: number) => { pose: Pose; speed: number }, legs: readonly { t0: number; t1: number }[]) => {
      for (const leg of legs) {
        for (let t = leg.t0; t < leg.t1; t += 1) {
          const a = sample(t);
          const b = sample(t + 1);
          const step = dist(a.pose, b.pose);
          const limit = Math.max(a.speed, b.speed) * 0.001 + 1e-6;
          expect(step, `t=${t}`).toBeLessThanOrEqual(limit);
          expect(angleDiff(a.pose.heading, b.pose.heading)).toBeLessThan(0.01);
        }
      }
    };
    // 一座仓库的全部路线：3 辆卡车、15 段叉车路线
    for (const p of SITE_PLANS.a) check((t) => truckMotionAt(p.truckId, t), truckLegs(p.truckId));
    check((t) => forkliftMotionAt('a', t), forkliftLegs('a'));
  });

  it('倒车段车头朝向与行驶方向相反', () => {
    const p = SITE_PLANS.a[0];
    const t = p.reverseMs + 5_000;
    const a = truckMotionAt(p.truckId, t);
    const b = truckMotionAt(p.truckId, t + 1);
    const motion = Math.atan2(b.pose.x - a.pose.x, b.pose.z - a.pose.z);
    expect(angleDiff(motion, a.pose.heading + Math.PI)).toBeLessThan(1e-3);
  });

  it('侧门在叉车接近时打开、叉取后关闭', () => {
    const d = SITE_PLANS.a[0].departMs;
    expect(sideDoorOpenAt('truck-a1', 0)).toBe(0);
    expect(sideDoorOpenAt('truck-a1', d + 4_000)).toBe(0);
    expect(sideDoorOpenAt('truck-a1', d + 8_000)).toBe(1);
    expect(sideDoorOpenAt('truck-a1', d + 12_000)).toBe(0);
    expect(sideDoorOpenAt('truck-a1', d + 28_000)).toBe(1);
    expect(sideDoorOpenAt('truck-a1', d + 32_000)).toBe(0);
  });

  it('叉取和落位姿态与布局常量一致', () => {
    expect(pickPose(0).x).toBeCloseTo(SCENE.docks[1].x + 0.6 + FORKLIFT_DIM.forkAnchorZ, 9);
    expect(pickPose(0).z).toBeCloseTo(4.0, 9);
    expect(placePose(0).x).toBeCloseTo(slotPosition(0).x, 9);
    expect(placePose(0).z).toBeCloseTo(slotPosition(0).z + FORKLIFT_DIM.forkAnchorZ, 9);
  });

  it('全程互不穿插：卡车之间、卡车与叉车、叉车与仓库墙体和收货位（每 100 毫秒采样）', () => {
    const STEP = 100;
    for (const site of SITE_IDS) {
      const slots: Rect[] = [];
      for (let i = 0; i < SLOT_COUNT; i++) {
        const p = slotPosition(i);
        slots.push({ cx: p.x, cz: p.z, hx: 0.5, hz: 0.6, heading: 0 });
      }
      const placedAt = (slotIndex: number): number | null => {
        for (const p of SITE_PLANS[site]) {
          if (slotIndex === (p.index - 1) * 2) return p.place1Ms;
          if (slotIndex === (p.index - 1) * 2 + 1) return p.place2Ms;
        }
        return null;
      };
      for (let t = 0; t <= DEMO_DURATION_MS; t += STEP) {
        const trucks = truckIds(site)
          .map((id) => ({ id, m: truckMotionAt(id, t) }))
          .filter((x) => x.m.present)
          .map((x) => ({ id: x.id, pose: x.m.pose, rect: rectAt(x.m.pose, 0, TRUCK_DIM.length, TRUCK_DIM.halfWidth) }));
        for (let i = 0; i < trucks.length; i++) {
          for (let j = i + 1; j < trucks.length; j++) {
            expect(overlap(trucks[i].rect, trucks[j].rect), `${site} ${trucks[i].id} 与 ${trucks[j].id} 在 ${t} 毫秒`).toBe(false);
          }
          for (const [x, z] of corners(trucks[i].rect)) {
            const inWall = z < SCENE.warehouse.zMax + 0.05 && x > SCENE.warehouse.xMin && x < SCENE.warehouse.xMax;
            expect(inWall, `${site} ${trucks[i].id} 在 ${t} 毫秒进入仓库墙体`).toBe(false);
          }
          for (const slot of slots) {
            expect(overlap(trucks[i].rect, slot), `${site} ${trucks[i].id} 在 ${t} 毫秒压到收货位`).toBe(false);
          }
        }
        const fm = forkliftMotionAt(site, t);
        const body = rectAt(fm.pose, -0.7, 1.15, 0.58);
        const fork = rectAt(fm.pose, 1.15, FORKLIFT_DIM.forkAnchorZ + 0.47, 0.36);
        for (const [, z] of [...corners(body), ...corners(fork)]) {
          expect(z < SCENE.warehouse.zMax + 0.05, `${site} 叉车在 ${t} 毫秒进入仓库墙体`).toBe(false);
        }
        for (let i = 0; i < slots.length; i++) {
          expect(overlap(body, slots[i]), `${site} 叉车在 ${t} 毫秒压到收货位 ${i + 1}`).toBe(false);
          // 货叉在落位前后约 2.5 秒内会伸进自己服务的那个收货位，这段时间不计
          const at = placedAt(i);
          const serving = at !== null && t >= at - 2_500 && t <= at + 2_500;
          if (!serving) {
            expect(overlap(fork, slots[i]), `${site} 货叉在 ${t} 毫秒碰到收货位 ${i + 1} 的托盘`).toBe(false);
          }
        }
        for (const tr of trucks) {
          expect(overlap(body, tr.rect), `${site} 叉车在 ${t} 毫秒与 ${tr.id} 重叠`).toBe(false);
          // 车厢：门洞前后两段。货叉只允许从侧门伸入
          const parts = [rectAt(tr.pose, 0, TRUCK_DIM.sideDoor.z0, TRUCK_DIM.halfWidth), rectAt(tr.pose, TRUCK_DIM.sideDoor.z1, TRUCK_DIM.length, TRUCK_DIM.halfWidth)];
          for (const part of parts) {
            expect(overlap(body, part), `${site} 叉车在 ${t} 毫秒穿入 ${tr.id} 车厢`).toBe(false);
            expect(overlap(fork, part), `${site} 货叉在 ${t} 毫秒穿入 ${tr.id} 车厢`).toBe(false);
          }
        }
      }
    }
  });
});
