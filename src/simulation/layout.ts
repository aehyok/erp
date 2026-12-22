import type { DockId, PalletId, ReceivingSlotId } from '../domain/types';

// 场景 1 单位 = 1 米。坐标：+X 向右，+Z 朝园区外（道路一侧），+Y 向上。
// 车辆局部坐标：前进方向为局部 +Z，朝向角 h 绕 Y 轴旋转，前进方向 = (sin h, 0, cos h)。

export interface Pose {
  x: number;
  z: number;
  heading: number;
}

export const SCENE = {
  // 场地保持紧凑：建筑约 4 个车身长，全景下车辆和叉车才看得清
  warehouse: { xMin: -20, xMax: 20, zMin: -16, zMax: 0, wallHeight: 7 },
  yard: { xMin: -28, xMax: 28, zMin: -22, zMax: 28 },
  // 大门开得比车身宽得多：卡车从道路拐入时车头会向左侧甩出
  gate: { x: -2.5, halfWidth: 7, z: 28 },
  road: { z: 37, halfWidth: 5, xMin: -130, xMax: 130 },
  /** 卡车靠台后，车尾（车辆原点）到仓门的距离 */
  dockRearZ: 0.4,
  docks: {
    'dock-1': { x: -9 },
    'dock-2': { x: 9 },
  } as Record<DockId, { x: number }>,
  dockDoor: { width: 3.6, height: 4.2 },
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
  /** 车厢内两个货位挂点（车辆局部坐标） */
  slotLocal: {
    'pallet-1': { x: 0.6, y: 1.0, z: 3.6 },
    'pallet-2': { x: 0.6, y: 1.0, z: 5.0 },
  } as Record<PalletId, { x: number; y: number; z: number }>,
} as const;

export const FORKLIFT_DIM = {
  /** 货叉挂点到叉车原点的水平距离（沿前进方向） */
  forkAnchorZ: 1.85,
  turnRadius: 2.5,
  travelLift: 0.45,
  restLift: 0.15,
} as const;

/** 收货区 A、B 位（世界坐标，托盘底面中心） */
export const RECEIVING_SLOTS: Record<ReceivingSlotId, { x: number; z: number }> = {
  'slot-a': { x: 4, z: 4.0 },
  'slot-b': { x: 4, z: 5.9 },
};

/** 叉车待命位 */
export const STANDBY_POSE: Pose = { x: 9, z: 10.9, heading: -Math.PI / 2 };

/** 卡车起点：园区大门外的道路上，车头朝 -X */
export const TRUCK_START_POSE: Pose = { x: 16, z: 37, heading: -Math.PI / 2 };

const TRUCK_TURN_R = 8;
const TRUCK_REVERSE_R = 6;

/** 倒车起点：位于 1 号月台左侧，车头朝 -X，车尾距月台中心 6 米 */
export const TRUCK_REVERSE_START: Pose = {
  x: SCENE.docks['dock-1'].x - TRUCK_REVERSE_R,
  z: 12,
  heading: -Math.PI / 2,
};

export const TRUCK_TURN_RADIUS = TRUCK_TURN_R;
export const TRUCK_REVERSE_RADIUS = TRUCK_REVERSE_R;

/** 叉取时叉车原点姿态：货叉挂点对准车厢货位挂点，货叉朝 -X 伸入侧门 */
export function pickPose(palletId: PalletId): Pose {
  const slot = TRUCK_DIM.slotLocal[palletId];
  return {
    x: SCENE.docks['dock-1'].x + slot.x + FORKLIFT_DIM.forkAnchorZ,
    z: SCENE.dockRearZ + slot.z,
    heading: -Math.PI / 2,
  };
}

/** 落位时叉车原点姿态：货叉挂点对准收货位，货叉朝 +X */
export function placePose(slot: ReceivingSlotId): Pose {
  const s = RECEIVING_SLOTS[slot];
  return { x: s.x - FORKLIFT_DIM.forkAnchorZ, z: s.z, heading: Math.PI / 2 };
}
