import type { SiteId } from '../domain/types';

// 场景 1 单位 = 1 米。坐标：+X 向右，+Z 朝园区外（道路一侧），+Y 向上。
// 车辆局部坐标：前进方向为局部 +Z，朝向角 h 绕 Y 轴旋转，前进方向 = (sin h, 0, cos h)。
// 下面的坐标都是「仓库局部坐标」；每座仓库整体沿 X 方向平移 SITE_OFFSET。

export interface Pose {
  x: number;
  z: number;
  heading: number;
}

/** 三座仓库沿 X 方向并排，间距 64 米 */
export const SITE_OFFSET: Record<SiteId, number> = { a: 0, b: 64, c: 128 };

export const SCENE = {
  // 场地保持紧凑：建筑约 4 个车身长，镜头聚焦单座仓库时车辆和叉车才看得清
  warehouse: { xMin: -20, xMax: 20, zMin: -16, zMax: 0, wallHeight: 7 },
  yard: { xMin: -28, xMax: 28, zMin: -22, zMax: 28 },
  // 大门开得比车身宽得多：卡车从道路拐入时车头会向左侧甩出约 5 米；进门和出门各走一条车道
  gate: { x: -3, halfWidth: 9, z: 28 },
  road: { z: 37, halfWidth: 5, xMin: -34, xMax: 34 },
  /** 卡车靠台后，车尾（车辆原点）到仓门的距离 */
  dockRearZ: 0.4,
  docks: { 1: { x: -9 }, 2: { x: 13 } },
  dockDoor: { width: 3.6, height: 4.2 },
  /** 进门车道（大门左侧）和出门车道（大门右侧）的 X 坐标 */
  laneIn: { x: -6 },
  laneOut: { x: 1 },
} as const;

export const TRUCK_DIM = {
  /** 车辆原点到车头最前端的距离 */
  length: 9.0,
  trailerLength: 6.6,
  cabStartZ: 6.8,
  halfWidth: 1.3,
  /** 车厢地板高度 */
  bedY: 1.0,
  roofY: 3.6,
  /** 车厢侧门（局部 +X 一侧）：叉车从这一侧叉取 */
  sideDoor: { z0: 2.9, z1: 5.7, topY: 3.3 },
  /** 车厢内两个货位挂点（车辆局部坐标），按卸货顺序 */
  slotLocal: [
    { x: 0.6, y: 1.0, z: 3.6 },
    { x: 0.6, y: 1.0, z: 5.0 },
  ],
} as const;

export const FORKLIFT_DIM = {
  /** 货叉挂点到叉车原点的水平距离（沿前进方向） */
  forkAnchorZ: 1.85,
  turnRadius: 2.5,
  travelLift: 0.45,
  restLift: 0.15,
} as const;

/** 每座仓库 6 个收货位：沿前墙排成一排，叉车倒车入库 */
export const SLOT_COUNT = 6;
export const SLOT_SPACING = 1.5;
const SLOT_X0 = 1.0;
const SLOT_Z = 2.0;

export function slotPosition(index: number): { x: number; z: number } {
  return { x: SLOT_X0 + SLOT_SPACING * index, z: SLOT_Z };
}

/** 叉取时叉车原点姿态：货叉挂点对准车厢货位挂点，货叉朝 -X 伸入侧门。index 从 0 起 */
export function pickPose(index: number): Pose {
  const slot = TRUCK_DIM.slotLocal[index];
  return {
    x: SCENE.docks[1].x + slot.x + FORKLIFT_DIM.forkAnchorZ,
    z: SCENE.dockRearZ + slot.z,
    heading: -Math.PI / 2,
  };
}

/**
 * 叉车待命位：两条 90° 圆弧接到第一托货位的起点，车头朝 -X（朝向月台一侧）。
 * 从收货位返回时先倒车到与待命位同一条车道，再直行回到这里。
 */
export const STANDBY_POSE: Pose = {
  x: pickPose(0).x + 1.5 + 2 * FORKLIFT_DIM.turnRadius,
  z: pickPose(0).z + 2 * FORKLIFT_DIM.turnRadius,
  heading: -Math.PI / 2,
};

/** 卡车驶入点：园区道路右端，车头朝 -X */
export const TRUCK_START_POSE: Pose = { x: 34, z: 37, heading: -Math.PI / 2 };

/** 大门外排队位：车身完全在道路上的停车位置 */
export const TRUCK_HOLD_POSE: Pose = { x: 17, z: 37, heading: -Math.PI / 2 };

export const TRUCK_TURN_RADIUS = 8;
export const TRUCK_REVERSE_RADIUS = 6;

/** 倒车起点：位于 1 号月台左侧，车头朝 -X，车尾距月台中心 6 米 */
export const TRUCK_REVERSE_START: Pose = {
  x: SCENE.docks[1].x - TRUCK_REVERSE_RADIUS,
  z: 12,
  heading: -Math.PI / 2,
};

/** 卡车靠台后的姿态 */
export const TRUCK_DOCKED_POSE: Pose = { x: SCENE.docks[1].x, z: SCENE.dockRearZ, heading: 0 };

/** 落位时叉车原点姿态：货叉挂点对准收货位，货叉朝 -Z 指向仓库。index 从 0 起 */
export function placePose(index: number): Pose {
  const s = slotPosition(index);
  return { x: s.x, z: s.z + FORKLIFT_DIM.forkAnchorZ, heading: Math.PI };
}
