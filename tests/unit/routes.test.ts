import { describe, expect, it } from 'vitest';
import {
  FORKLIFT_LEGS,
  TRUCK_LEGS,
  TRUCK_REVERSE,
  expectedForkAnchorAt,
  forkliftMotionAt,
  sideDoorOpenAt,
  truckMotionAt,
} from '../../src/simulation/routes';
import { RECEIVING_SLOTS, SCENE, STANDBY_POSE, TRUCK_DIM, FORKLIFT_DIM, pickPose, placePose } from '../../src/simulation/layout';
import type { Pose } from '../../src/simulation/layout';

function dist(a: { x: number; z: number }, b: { x: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function angleDiff(a: number, b: number): number {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return Math.abs(d);
}

describe('路线', () => {
  it('同一模拟时间总得到同一位置和朝向', () => {
    for (const t of [0, 2999, 3000, 7777, 15_000, 21_345, 28_000, 33_333, 38_000, 47_999, 58_000, 68_000, 78_000, 80_000, 84_000, 88_000, 90_000]) {
      expect(truckMotionAt(t)).toEqual(truckMotionAt(t));
      expect(forkliftMotionAt(t)).toEqual(forkliftMotionAt(t));
    }
  });

  it('卡车靠台后车尾对准 1 号月台仓门，车头朝外', () => {
    const docked = truckMotionAt(28_000).pose;
    expect(docked.x).toBeCloseTo(SCENE.docks['dock-1'].x, 9);
    expect(docked.z).toBeCloseTo(SCENE.dockRearZ, 9);
    expect(angleDiff(docked.heading, 0)).toBeLessThan(1e-9);
    // 28–80 秒保持不动
    for (const t of [30_000, 50_000, 79_999]) expect(truckMotionAt(t).pose).toEqual(docked);
    expect(truckMotionAt(28_000).speed).toBe(0);
  });

  it('叉取时刻货叉挂点对准车厢货位挂点（误差远小于 1 厘米）', () => {
    const docked = truckMotionAt(38_000).pose;
    for (const [palletId, t] of [['pallet-1', 38_000], ['pallet-2', 58_000]] as const) {
      const slot = TRUCK_DIM.slotLocal[palletId];
      const slotWorld = {
        x: docked.x + Math.sin(docked.heading) * slot.z + Math.cos(docked.heading) * slot.x,
        y: slot.y,
        z: docked.z + Math.cos(docked.heading) * slot.z - Math.sin(docked.heading) * slot.x,
      };
      const fork = expectedForkAnchorAt(palletId, t);
      expect(Math.hypot(fork.x - slotWorld.x, fork.y - slotWorld.y, fork.z - slotWorld.z)).toBeLessThan(1e-6);
      expect(forkliftMotionAt(t).speed).toBe(0);
    }
  });

  it('落位时刻货叉挂点对准收货位 A、B', () => {
    for (const [slot, t] of [['slot-a', 48_000], ['slot-b', 68_000]] as const) {
      const fork = expectedForkAnchorAt('pallet-1', t);
      const target = RECEIVING_SLOTS[slot];
      expect(Math.hypot(fork.x - target.x, fork.y, fork.z - target.z)).toBeLessThan(1e-6);
      expect(forkliftMotionAt(t).speed).toBe(0);
    }
  });

  it('叉车在 30 秒前和 78 秒后停在待命位', () => {
    for (const t of [0, 15_000, 29_999, 78_000, 90_000]) {
      const m = forkliftMotionAt(t);
      expect(m.pose.x).toBeCloseTo(STANDBY_POSE.x, 9);
      expect(m.pose.z).toBeCloseTo(STANDBY_POSE.z, 9);
      expect(angleDiff(m.pose.heading, STANDBY_POSE.heading)).toBeLessThan(1e-9);
      expect(m.speed).toBe(0);
    }
  });

  it('卡车速度为正，倒车时也不为负', () => {
    let maxReverse = 0;
    let maxApproach = 0;
    let maxDepart = 0;
    for (let t = 0; t <= 90_000; t += 50) {
      const m = truckMotionAt(t);
      expect(m.speed).toBeGreaterThanOrEqual(0);
      if (t > 15_000 && t < 28_000) maxReverse = Math.max(maxReverse, m.speed);
      if (t > 3_000 && t < 15_000) maxApproach = Math.max(maxApproach, m.speed);
      if (t > 80_000 && t < 88_000) maxDepart = Math.max(maxDepart, m.speed);
    }
    // 倒车比前进慢
    expect(maxReverse).toBeGreaterThan(0);
    expect(maxReverse).toBeLessThan(maxApproach);
    expect(maxDepart).toBeGreaterThan(0);
  });

  it('卡车 88 秒起从场景中移除', () => {
    expect(truckMotionAt(87_999).present).toBe(true);
    expect(truckMotionAt(88_000).present).toBe(false);
    expect(truckMotionAt(90_000).present).toBe(false);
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
    check(truckMotionAt, TRUCK_LEGS);
    check(forkliftMotionAt, FORKLIFT_LEGS);
  });

  it('倒车段车头朝向与行驶方向相反', () => {
    const a = truckMotionAt(20_000);
    const b = truckMotionAt(20_001);
    const motion = Math.atan2(b.pose.x - a.pose.x, b.pose.z - a.pose.z);
    expect(angleDiff(motion, a.pose.heading + Math.PI)).toBeLessThan(1e-3);
    expect(TRUCK_REVERSE.distance).toBeGreaterThan(0);
  });

  it('侧门在叉车接近时打开、叉取后关闭', () => {
    expect(sideDoorOpenAt(0)).toBe(0);
    expect(sideDoorOpenAt(34_000)).toBe(0);
    expect(sideDoorOpenAt(38_000)).toBe(1);
    expect(sideDoorOpenAt(42_000)).toBe(0);
    expect(sideDoorOpenAt(58_000)).toBe(1);
    expect(sideDoorOpenAt(62_000)).toBe(0);
  });

  it('叉取和落位姿态与布局常量一致', () => {
    expect(pickPose('pallet-1').x).toBeCloseTo(SCENE.docks['dock-1'].x + 0.6 + FORKLIFT_DIM.forkAnchorZ, 9);
    expect(pickPose('pallet-1').z).toBeCloseTo(4.0, 9);
    expect(placePose('slot-a').x).toBeCloseTo(2.15, 9);
  });
});
