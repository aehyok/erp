import type { PalletId } from '../domain/types';
import {
  FORKLIFT_DIM,
  RECEIVING_SLOTS,
  SCENE,
  STANDBY_POSE,
  TRUCK_DIM,
  TRUCK_REVERSE_RADIUS,
  TRUCK_REVERSE_START,
  TRUCK_START_POSE,
  TRUCK_TURN_RADIUS,
  pickPose,
  placePose,
  type Pose,
} from './layout';
import { PathBuilder, type Path } from './path';
import { sampleTrack, type TrackKey } from './tracks';

// 路线只在 src/simulation/ 定义一次。场景层用这里的采样函数计算位置和朝向。

export interface Leg {
  t0: number;
  t1: number;
  path: Path;
  distance: number;
  /** 起步加速时长（秒） */
  accel: number;
  /** 收车减速时长（秒），0 表示结束时仍在行驶 */
  decel: number;
}

const D2R = Math.PI / 180;
const R = FORKLIFT_DIM.turnRadius;

function leg(t0: number, t1: number, path: Path, accel: number, decel: number): Leg {
  return { t0, t1, path, distance: path.length, accel, decel };
}

/** 梯形速度曲线：返回 [已行驶距离, 当前速度（米/秒）] */
export function trapezoid(distance: number, duration: number, accel: number, decel: number, u: number): [number, number] {
  const t = Math.min(Math.max(u, 0), duration);
  const vmax = distance / (duration - accel / 2 - decel / 2);
  if (t < accel) return [(vmax * t * t) / (2 * accel), (vmax * t) / accel];
  if (decel > 0 && t > duration - decel) {
    const r = duration - t;
    return [distance - (vmax * r * r) / (2 * decel), (vmax * r) / decel];
  }
  return [vmax * (t - accel / 2), vmax];
}

export function sampleLeg(l: Leg, tMs: number): { pose: Pose; speed: number } {
  const duration = (l.t1 - l.t0) / 1000;
  const u = (tMs - l.t0) / 1000;
  const [s, v] = trapezoid(l.distance, duration, l.accel, l.decel, u);
  return { pose: l.path.sample(s), speed: v };
}

// ---------- 卡车：前进、倒车、驶离三段固定路线 ----------

/** 3–15 秒：园区外道路 → 大门 → 倒车起点（车头朝 -X） */
function buildTruckApproach(): Path {
  const R = TRUCK_TURN_RADIUS;
  const b = new PathBuilder(TRUCK_START_POSE);
  b.lineToX(SCENE.gate.x + R); // 沿道路驶到大门前
  b.arc(R, 90, 'right'); // 右转，朝 -Z 穿过大门
  b.lineToZ(TRUCK_REVERSE_START.z + R);
  b.arc(R, 90, 'left'); // 左转，朝 -X
  b.lineToX(TRUCK_REVERSE_START.x); // 倒车起点
  return b.build();
}

/** 15–28 秒：倒车靠台，车尾对准 1 号月台仓门 */
function buildTruckReverse(): Path {
  const b = new PathBuilder(TRUCK_REVERSE_START, true);
  b.arc(TRUCK_REVERSE_RADIUS, 90, 'left'); // 车尾转向月台，车头转为朝 +Z
  b.lineToZ(SCENE.dockRearZ); // 直线倒到仓门前
  return b.build();
}

/** 80–88 秒：驶离月台并出园 */
function buildTruckDepart(): Path {
  const dockX = SCENE.docks['dock-1'].x;
  const start: Pose = { x: dockX, z: SCENE.dockRearZ, heading: 0 };
  const b = new PathBuilder(start);
  const turn = 40 * D2R;
  const R = TRUCK_TURN_RADIUS;
  b.line(4.6);
  b.arc(R, 40, 'left');
  // 斜向直线把横向偏移补足到大门中心
  const lateral = SCENE.gate.x - dockX - 2 * R * (1 - Math.cos(turn));
  b.line(lateral / Math.sin(turn));
  b.arc(R, 40, 'right'); // 回到朝 +Z，正对大门
  b.lineToZ(SCENE.road.z - 6);
  b.arc(6, 90, 'left'); // 转入道路，朝 +X
  b.line(6);
  return b.build();
}

export const TRUCK_APPROACH = leg(3_000, 15_000, buildTruckApproach(), 2, 2);
export const TRUCK_REVERSE = leg(15_000, 28_000, buildTruckReverse(), 2, 2);
export const TRUCK_DEPART = leg(80_000, 88_000, buildTruckDepart(), 2, 0);
export const TRUCK_LEGS: readonly Leg[] = [TRUCK_APPROACH, TRUCK_REVERSE, TRUCK_DEPART];

/** 卡车出园时刻：此后从场景中移除 */
export const TRUCK_EXIT_MS = 88_000;

export interface TruckMotion {
  pose: Pose;
  /** 速度（米/秒），倒车时为正值 */
  speed: number;
  /** 是否仍在场景中（出园后移除） */
  present: boolean;
  /** 出园前的淡出系数，1 为完全不透明 */
  opacity: number;
}

export function truckMotionAt(tMs: number): TruckMotion {
  let result: { pose: Pose; speed: number };
  if (tMs < TRUCK_APPROACH.t0) {
    result = { pose: TRUCK_APPROACH.path.sample(0), speed: 0 };
  } else if (tMs < TRUCK_APPROACH.t1) {
    result = sampleLeg(TRUCK_APPROACH, tMs);
  } else if (tMs < TRUCK_REVERSE.t1) {
    result = sampleLeg(TRUCK_REVERSE, tMs);
  } else if (tMs < TRUCK_DEPART.t0) {
    result = { pose: TRUCK_REVERSE.path.sample(TRUCK_REVERSE.distance), speed: 0 };
  } else {
    result = sampleLeg(TRUCK_DEPART, tMs);
  }
  const present = tMs < TRUCK_EXIT_MS;
  const opacity = present ? Math.min(1, Math.max(0, (TRUCK_EXIT_MS - tMs) / 600)) : 0;
  return { ...result, present, opacity };
}

// ---------- 叉车：出发、搬运、返回 ----------

function sBendAngle(lateral: number): number {
  // 两段等半径反向圆弧横移 lateral 所需的转角
  return Math.acos(1 - Math.abs(lateral) / (2 * R));
}

/** 30–38 秒：待命区 → 1 号月台卡车侧门 */
function buildForkliftApproach1(): Path {
  const p1 = pickPose('pallet-1');
  const hookZ = p1.z + 2 * R;
  const b = new PathBuilder(STANDBY_POSE);
  b.line(1);
  const a = sBendAngle(STANDBY_POSE.z - hookZ);
  b.arc(R, a / D2R, 'right');
  b.arc(R, a / D2R, 'left');
  // 最后 1.5 米直线：货叉先摆正再伸入侧门，不擦门框
  b.lineToX(p1.x + 1.5 + 2 * R);
  b.arc(R, 90, 'right'); // 朝 -Z
  b.arc(R, 90, 'left'); // 朝 -X，货叉对准侧门
  b.lineToX(p1.x);
  return b.build();
}

/** 38–48 秒：叉取 PAL-01 → 收货区 A 位 */
function buildForkliftCarry1(): Path {
  const p1 = pickPose('pallet-1');
  const b = new PathBuilder(p1, true);
  b.line(1.5); // 退出侧门
  b.arc(R, 90, 'left'); // 车尾转向仓门一侧，车头转为朝 +Z
  b.forward();
  b.arc(R, 90, 'left'); // 朝 +X
  b.lineToX(placePose('slot-a').x);
  return b.build();
}

/** 48–58 秒：A 位 → 卡车侧门（取 PAL-02） */
function buildForkliftApproach2(): Path {
  const p2 = pickPose('pallet-2');
  const b = new PathBuilder(placePose('slot-a'), true);
  b.line(0.5); // 退出收货位
  b.arc(R, 180, 'left'); // 倒车掉头，车头转为朝 -X
  b.forward();
  // 掉头后位于 z = A 位 z + 2R，再横移到 PAL-02 所在的 z
  const a = sBendAngle(placePose('slot-a').z + 2 * R - p2.z);
  b.arc(R, a / D2R, 'right');
  b.arc(R, a / D2R, 'left');
  b.lineToX(p2.x);
  return b.build();
}

/** 58–68 秒：叉取 PAL-02 → 收货区 B 位 */
function buildForkliftCarry2(): Path {
  const p2 = pickPose('pallet-2');
  const b = new PathBuilder(p2, true);
  b.line(1.5);
  b.arc(R, 90, 'left');
  b.forward();
  b.line(0.5);
  b.arc(R, 90, 'left');
  b.lineToX(placePose('slot-b').x);
  return b.build();
}

/** 68–78 秒：B 位 → 待命区 */
function buildForkliftReturn(): Path {
  const b = new PathBuilder(placePose('slot-b'), true);
  b.line(2);
  b.arc(R, 180, 'left'); // 倒车掉头
  b.lineToX(STANDBY_POSE.x);
  return b.build();
}

export const FORKLIFT_APPROACH_1 = leg(30_000, 38_000, buildForkliftApproach1(), 1.5, 1.5);
export const FORKLIFT_CARRY_1 = leg(38_000, 48_000, buildForkliftCarry1(), 1.5, 1.5);
export const FORKLIFT_APPROACH_2 = leg(48_000, 58_000, buildForkliftApproach2(), 1.5, 1.5);
export const FORKLIFT_CARRY_2 = leg(58_000, 68_000, buildForkliftCarry2(), 1.5, 1.5);
export const FORKLIFT_RETURN = leg(68_000, 78_000, buildForkliftReturn(), 1.5, 1.5);
export const FORKLIFT_LEGS: readonly Leg[] = [
  FORKLIFT_APPROACH_1,
  FORKLIFT_CARRY_1,
  FORKLIFT_APPROACH_2,
  FORKLIFT_CARRY_2,
  FORKLIFT_RETURN,
];

export interface ForkliftMotion {
  pose: Pose;
  speed: number;
  /** 货叉挂点离地高度（米） */
  lift: number;
}

const travel = FORKLIFT_DIM.travelLift;
const rest = FORKLIFT_DIM.restLift;
const bed = TRUCK_DIM.bedY;

/** 货叉高度：叉取前升到车厢地板高度，搬运时降到行驶高度，落位前降到地面 */
export const FORK_LIFT_TRACK: readonly TrackKey[] = [
  { t: 0, v: rest },
  { t: 30_000, v: rest },
  { t: 32_000, v: travel },
  { t: 36_000, v: travel },
  { t: 37_600, v: bed },
  { t: 38_600, v: bed },
  { t: 40_000, v: travel },
  { t: 46_500, v: travel },
  { t: 47_800, v: 0 },
  { t: 48_600, v: 0 },
  { t: 50_000, v: travel },
  { t: 56_000, v: travel },
  { t: 57_600, v: bed },
  { t: 58_600, v: bed },
  { t: 60_000, v: travel },
  { t: 66_500, v: travel },
  { t: 67_800, v: 0 },
  { t: 68_600, v: 0 },
  { t: 70_000, v: travel },
  { t: 76_000, v: travel },
  { t: 78_000, v: rest },
];

export function forkliftMotionAt(tMs: number): ForkliftMotion {
  let result = { pose: FORKLIFT_RETURN.path.sample(FORKLIFT_RETURN.distance), speed: 0 };
  if (tMs < FORKLIFT_APPROACH_1.t0) {
    result = { pose: FORKLIFT_APPROACH_1.path.sample(0), speed: 0 };
  } else {
    for (const l of FORKLIFT_LEGS) {
      if (tMs < l.t1) {
        result = sampleLeg(l, tMs);
        break;
      }
    }
  }
  return { ...result, lift: sampleTrack(FORK_LIFT_TRACK, tMs) };
}

/** 车厢侧门开度：叉车接近时打开，叉取后关闭 */
export const SIDE_DOOR_TRACK: readonly TrackKey[] = [
  { t: 0, v: 0 },
  { t: 34_500, v: 0 },
  { t: 36_000, v: 1 },
  { t: 39_000, v: 1 },
  { t: 40_500, v: 0 },
  { t: 54_500, v: 0 },
  { t: 56_000, v: 1 },
  { t: 59_000, v: 1 },
  { t: 60_500, v: 0 },
];

export function sideDoorOpenAt(tMs: number): number {
  return sampleTrack(SIDE_DOOR_TRACK, tMs);
}

/** 路线上的全部采样点（世界坐标），用于绘制车辆路线 */
export function routePoints(legs: readonly Leg[], step = 1): Pose[] {
  const out: Pose[] = [];
  for (const l of legs) {
    const pts = l.path.points(step);
    for (let i = out.length > 0 ? 1 : 0; i < pts.length; i++) out.push(pts[i]);
  }
  return out;
}

export function truckRoutePoints(step = 1): Pose[] {
  return routePoints(TRUCK_LEGS, step);
}

export function forkliftRoutePoints(step = 0.5): Pose[] {
  return routePoints(FORKLIFT_LEGS, step);
}

/** 叉取 / 落位时刻货叉挂点应到达的世界坐标（测试用） */
export function expectedForkAnchorAt(_palletId: PalletId, tMs: number): { x: number; y: number; z: number } {
  const m = forkliftMotionAt(tMs);
  return {
    x: m.pose.x + Math.sin(m.pose.heading) * FORKLIFT_DIM.forkAnchorZ,
    y: m.lift,
    z: m.pose.z + Math.cos(m.pose.heading) * FORKLIFT_DIM.forkAnchorZ,
  };
}

export { RECEIVING_SLOTS };
