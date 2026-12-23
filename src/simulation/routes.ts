import type { SiteId, TruckId } from '../domain/types';
import {
  FORKLIFT_DIM,
  SCENE,
  STANDBY_POSE,
  TRUCK_DIM,
  TRUCK_DOCKED_POSE,
  TRUCK_HOLD_POSE,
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
import { SITE_PLANS, slotIndexesOfTruck, truckPlan } from './schedule';

// 路线只在 src/simulation/ 定义一次。场景层用这里的采样函数计算位置和朝向。
// 所有坐标都是仓库局部坐标；三座仓库的路线形状相同，只是时刻不同。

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

// ---------- 卡车：驶入、进门、倒车、驶离四段固定路线（所有卡车共用） ----------

/** 道路右端 → 大门外排队位 */
function buildTruckDriveIn(): Path {
  const b = new PathBuilder(TRUCK_START_POSE);
  b.lineToX(TRUCK_HOLD_POSE.x);
  return b.build();
}

/** 排队位 → 倒车起点：右转进大门左侧车道，再左转朝 -X */
function buildTruckEnter(): Path {
  const Rt = TRUCK_TURN_RADIUS;
  const b = new PathBuilder(TRUCK_HOLD_POSE);
  b.lineToX(SCENE.laneIn.x + Rt); // 沿道路驶到大门前
  b.arc(Rt, 90, 'right'); // 右转，朝 -Z 穿过大门
  b.lineToZ(TRUCK_REVERSE_START.z + Rt);
  b.arc(Rt, 90, 'left'); // 左转，朝 -X
  b.lineToX(TRUCK_REVERSE_START.x); // 倒车起点
  return b.build();
}

/** 倒车靠台，车尾对准 1 号月台仓门 */
function buildTruckReverse(): Path {
  const b = new PathBuilder(TRUCK_REVERSE_START, true);
  b.arc(TRUCK_REVERSE_RADIUS, 90, 'left'); // 车尾转向月台，车头转为朝 +Z
  b.lineToZ(SCENE.dockRearZ); // 直线倒到仓门前
  return b.build();
}

/** 驶离月台，从大门右侧车道出园，右转进入道路后向左驶离 */
function buildTruckDepart(): Path {
  const dockX = SCENE.docks[1].x;
  const b = new PathBuilder(TRUCK_DOCKED_POSE);
  const turn = 40 * D2R;
  const Rt = TRUCK_TURN_RADIUS;
  b.line(4.6);
  b.arc(Rt, 40, 'left');
  // 斜向直线把横向偏移补足到出门车道
  const lateral = SCENE.laneOut.x - dockX - 2 * Rt * (1 - Math.cos(turn));
  b.line(lateral / Math.sin(turn));
  b.arc(Rt, 40, 'right'); // 回到朝 +Z，正对大门
  b.lineToZ(SCENE.road.z - 6);
  b.arc(6, 90, 'right'); // 右转进入道路，朝 -X
  b.lineToX(SCENE.road.xMin);
  return b.build();
}

const TRUCK_PATHS = {
  driveIn: buildTruckDriveIn(),
  enter: buildTruckEnter(),
  reverse: buildTruckReverse(),
  depart: buildTruckDepart(),
};

const truckLegCache = new Map<TruckId, readonly Leg[]>();

/** 一辆卡车的四段路线和起止时刻 */
export function truckLegs(truckId: TruckId): readonly Leg[] {
  const cached = truckLegCache.get(truckId);
  if (cached) return cached;
  const p = truckPlan(truckId);
  const legs = [
    leg(p.appearMs, p.holdMs, TRUCK_PATHS.driveIn, 2, 2),
    leg(p.goMs, p.reverseMs, TRUCK_PATHS.enter, 2, 2),
    leg(p.reverseMs, p.dockMs, TRUCK_PATHS.reverse, 2, 2),
    leg(p.leaveMs, p.exitMs, TRUCK_PATHS.depart, 2, 0),
  ];
  truckLegCache.set(truckId, legs);
  return legs;
}

export interface TruckMotion {
  pose: Pose;
  /** 速度（米/秒），倒车时为正值 */
  speed: number;
  /** 是否仍在场景中（出园后移除） */
  present: boolean;
  /** 出现和消失时的淡入淡出系数，1 为完全不透明 */
  opacity: number;
}

const FADE_MS = 600;

export function truckMotionAt(truckId: TruckId, tMs: number): TruckMotion {
  const p = truckPlan(truckId);
  const [driveIn, enter, reverse, depart] = truckLegs(truckId);
  let result: { pose: Pose; speed: number };
  if (tMs < p.appearMs) {
    result = { pose: driveIn.path.sample(0), speed: 0 };
  } else if (tMs < p.holdMs) {
    result = sampleLeg(driveIn, tMs);
  } else if (tMs < p.goMs) {
    result = { pose: enter.path.sample(0), speed: 0 };
  } else if (tMs < p.reverseMs) {
    result = sampleLeg(enter, tMs);
  } else if (tMs < p.dockMs) {
    result = sampleLeg(reverse, tMs);
  } else if (tMs < p.leaveMs) {
    result = { pose: reverse.path.sample(reverse.distance), speed: 0 };
  } else if (tMs < p.exitMs) {
    result = sampleLeg(depart, tMs);
  } else {
    result = { pose: depart.path.sample(depart.distance), speed: 0 };
  }
  const present = tMs >= p.appearMs && tMs < p.exitMs;
  const opacity = present
    ? Math.min(1, Math.max(0, Math.min((tMs - p.appearMs) / FADE_MS, (p.exitMs - tMs) / FADE_MS)))
    : 0;
  return { ...result, present, opacity };
}

/** 预计剩余时间：从当前模拟时刻到该车出园还有多少秒，向上取整；出园后为 0 */
export function remainingSeconds(truckId: TruckId, simTimeMs: number): number {
  const p = truckPlan(truckId);
  return Math.max(0, Math.ceil((p.exitMs - simTimeMs) / 1000 - 1e-9));
}

// ---------- 叉车：每辆车一个循环（出发、搬运、回门、搬运、返回），所有仓库共用形状 ----------

/** 横移所需的转角、直线段长度和沿原方向前进的距离：两段等半径反向圆弧，中间夹一段直线 */
function shiftShape(distance: number): { angle: number; straight: number; forward: number } {
  const abs = Math.abs(distance);
  const maxAngle = 80 * D2R;
  if (abs >= 2 * R * (1 - Math.cos(maxAngle))) {
    const straight = (abs - 2 * R * (1 - Math.cos(maxAngle))) / Math.sin(maxAngle);
    return { angle: maxAngle, straight, forward: 2 * R * Math.sin(maxAngle) + straight * Math.cos(maxAngle) };
  }
  const angle = Math.acos(1 - abs / (2 * R));
  return { angle, straight: 0, forward: 2 * R * Math.sin(angle) };
}

/** 向运动方向的左侧或右侧横移 distance 米，结束后恢复原朝向 */
function sideShift(b: PathBuilder, distance: number, side: 'left' | 'right'): void {
  const { angle, straight } = shiftShape(distance);
  b.arc(R, angle / D2R, side);
  if (straight > 1e-6) b.line(straight);
  b.arc(R, angle / D2R, side === 'left' ? 'right' : 'left');
}

/** 接货车道：两条 90° 圆弧从这条车道接到货叉位（第二托在另一条车道上） */
const HOOK_LANE_Z = pickPose(1).z + 2 * R;
const HOOK_START_X = STANDBY_POSE.x;
/** 从收货位倒车退出后所在的车道，与待命位同一条 */
const BACKOUT_LANE_Z = STANDBY_POSE.z;

/** 待命位 → 卡车侧门（取第一托） */
function buildForkliftApproach(): Path {
  const p1 = pickPose(0);
  const b = new PathBuilder(STANDBY_POSE);
  b.arc(R, 90, 'right'); // 朝 -Z
  b.arc(R, 90, 'left'); // 朝 -X，货叉对准侧门
  b.lineToX(p1.x);
  return b.build();
}

/** 侧门 → 收货位：先直线退出侧门，再向右甩尾倒车入库，货叉朝 -Z */
function buildForkliftCarry(pickIndex: number, slotIndex: number): Path {
  const p = pickPose(pickIndex);
  const s = placePose(slotIndex);
  const b = new PathBuilder(p, true);
  b.lineToX(s.x - R); // 退出侧门，直到收货位左侧一个转弯半径处
  b.arc(R, 90, 'right'); // 倒车甩尾，车头转为朝 -Z，正好对准收货位
  b.forward();
  b.lineToZ(s.z); // 货叉朝 -Z 前进到收货位前
  return b.build();
}

/** 收货位 → 倒车退出并甩尾到车道，之后车头朝 -X 位于 (收货位 x + R, BACKOUT_LANE_Z) */
function backOut(slotIndex: number): PathBuilder {
  const b = new PathBuilder(placePose(slotIndex), true);
  b.lineToZ(BACKOUT_LANE_Z - R); // 退出收货位
  b.arc(R, 90, 'left'); // 倒车甩尾，车头转为朝 -X
  b.forward();
  return b;
}

/** 收货位 → 侧门（取第二托）：倒车退出，再前进回侧门 */
function buildForkliftApproach2(slotIndex: number): Path {
  const p2 = pickPose(1);
  const b = backOut(slotIndex);
  const lateral = HOOK_LANE_Z - BACKOUT_LANE_Z; // 向左横移到第二托的接货车道
  b.lineToX(HOOK_START_X + shiftShape(lateral).forward);
  sideShift(b, lateral, 'left');
  b.arc(R, 90, 'right');
  b.arc(R, 90, 'left');
  b.lineToX(p2.x);
  return b.build();
}

/** 收货位 → 待命位：倒车退出后沿车道直行回去 */
function buildForkliftReturn(slotIndex: number): Path {
  const b = backOut(slotIndex);
  b.lineToX(STANDBY_POSE.x);
  return b.build();
}

const FORKLIFT_APPROACH = buildForkliftApproach();

const travel = FORKLIFT_DIM.travelLift;
const rest = FORKLIFT_DIM.restLift;
const bed = TRUCK_DIM.bedY;

/** 一个卸货循环的货叉高度：叉取前升到车厢地板高度，搬运时降到行驶高度，落位前降到地面 */
function forkLiftKeys(departMs: number): TrackKey[] {
  const d = departMs;
  return [
    { t: d, v: rest },
    { t: d + 2_000, v: travel },
    { t: d + 6_000, v: travel },
    { t: d + 7_600, v: bed },
    { t: d + 8_600, v: bed },
    { t: d + 10_000, v: travel },
    { t: d + 16_500, v: travel },
    { t: d + 17_800, v: 0 },
    { t: d + 18_600, v: 0 },
    { t: d + 20_000, v: travel },
    { t: d + 26_000, v: travel },
    { t: d + 27_600, v: bed },
    { t: d + 28_600, v: bed },
    { t: d + 30_000, v: travel },
    { t: d + 36_500, v: travel },
    { t: d + 37_800, v: 0 },
    { t: d + 38_600, v: 0 },
    { t: d + 40_000, v: travel },
    { t: d + 46_000, v: travel },
    { t: d + 48_000, v: rest },
  ];
}

/** 一个卸货循环的侧门开度：叉车接近时打开，叉取后关闭 */
function sideDoorKeys(departMs: number): TrackKey[] {
  const d = departMs;
  return [
    { t: d, v: 0 },
    { t: d + 4_500, v: 0 },
    { t: d + 6_000, v: 1 },
    { t: d + 9_000, v: 1 },
    { t: d + 10_500, v: 0 },
    { t: d + 24_500, v: 0 },
    { t: d + 26_000, v: 1 },
    { t: d + 29_000, v: 1 },
    { t: d + 30_500, v: 0 },
  ];
}

interface ForkliftPlan {
  legs: readonly Leg[];
  lift: readonly TrackKey[];
}

const forkliftCache = new Map<SiteId, ForkliftPlan>();

function forkliftPlan(siteId: SiteId): ForkliftPlan {
  const cached = forkliftCache.get(siteId);
  if (cached) return cached;
  const legs: Leg[] = [];
  const lift: TrackKey[] = [{ t: 0, v: rest }];
  for (const p of SITE_PLANS[siteId]) {
    const [slot1, slot2] = slotIndexesOfTruck(p.truckId);
    legs.push(
      leg(p.departMs, p.pick1Ms, FORKLIFT_APPROACH, 1.5, 1.5),
      leg(p.pick1Ms, p.place1Ms, buildForkliftCarry(0, slot1), 1.5, 1.5),
      leg(p.place1Ms, p.pick2Ms, buildForkliftApproach2(slot1), 1.5, 1.5),
      leg(p.pick2Ms, p.place2Ms, buildForkliftCarry(1, slot2), 1.5, 1.5),
      leg(p.place2Ms, p.standbyMs, buildForkliftReturn(slot2), 1.5, 1.5),
    );
    lift.push(...forkLiftKeys(p.departMs));
  }
  const plan = { legs, lift };
  forkliftCache.set(siteId, plan);
  return plan;
}

export interface ForkliftMotion {
  pose: Pose;
  speed: number;
  /** 货叉挂点离地高度（米） */
  lift: number;
}

export function forkliftMotionAt(siteId: SiteId, tMs: number): ForkliftMotion {
  const { legs, lift } = forkliftPlan(siteId);
  let result = { pose: STANDBY_POSE, speed: 0 };
  for (const l of legs) {
    if (tMs < l.t0) break;
    if (tMs < l.t1) {
      result = sampleLeg(l, tMs);
      break;
    }
    // 两段之间停在上一段的终点
    result = { pose: l.path.sample(l.distance), speed: 0 };
  }
  return { ...result, lift: sampleTrack(lift, tMs) };
}

/** 车厢侧门开度：叉车接近时打开，叉取后关闭 */
export function sideDoorOpenAt(truckId: TruckId, tMs: number): number {
  return sampleTrack(sideDoorKeys(truckPlan(truckId).departMs), tMs);
}

/** 路线上的全部采样点（仓库局部坐标），用于绘制车辆路线 */
export function routePoints(legs: readonly Leg[], step = 1): Pose[] {
  const out: Pose[] = [];
  for (const l of legs) {
    const pts = l.path.points(step);
    for (let i = out.length > 0 ? 1 : 0; i < pts.length; i++) out.push(pts[i]);
  }
  return out;
}

export function truckRoutePoints(truckId: TruckId, step = 1): Pose[] {
  return routePoints(truckLegs(truckId), step);
}

export function forkliftRoutePoints(siteId: SiteId, step = 0.5): Pose[] {
  return routePoints(forkliftPlan(siteId).legs, step);
}

/** 叉车各段路线（测试用） */
export function forkliftLegs(siteId: SiteId): readonly Leg[] {
  return forkliftPlan(siteId).legs;
}
