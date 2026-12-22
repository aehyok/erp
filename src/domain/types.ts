// 业务实体类型。所有名称均为虚构的演示数据。

export type WarehouseId = 'warehouse';
export type DockId = 'dock-1' | 'dock-2';
export type TruckId = 'truck-1';
export type ForkliftId = 'forklift-1';
export type PalletId = 'pallet-1' | 'pallet-2';
export type OrderId = 'IN-001';
export type EntityId = WarehouseId | DockId | TruckId | ForkliftId | PalletId;

export type DemoStatus = 'idle' | 'running' | 'paused' | 'ended';

export type DockStatus = 'free' | 'reserved' | 'occupied';
export type TruckStatus =
  | 'waiting'
  | 'arriving'
  | 'reversing'
  | 'unloading'
  | 'unloaded'
  | 'leaving'
  | 'departed';
export type ForkliftStatus = 'standby' | 'going' | 'carrying' | 'returning';
/** 托盘当前位置：车厢 / 货叉 / 收货区 A 位 / 收货区 B 位 */
export type PalletLocation = 'truck' | 'fork' | 'slot-a' | 'slot-b';
export type ReceivingSlotId = 'slot-a' | 'slot-b';
export type OrderStatus = 'pending' | 'receiving' | 'completed';

export interface Warehouse {
  id: WarehouseId;
  name: string;
  code: string;
  operating: boolean;
  /** 系统账面初始库存（托） */
  baseStock: number;
}

export interface Dock {
  id: DockId;
  number: number;
  status: DockStatus;
  truckId: TruckId | null;
  orderId: OrderId | null;
}

export interface Truck {
  id: TruckId;
  code: string;
  carrier: string;
  driver: string;
  status: TruckStatus;
  orderId: OrderId;
  targetDockId: DockId;
}

export interface Forklift {
  id: ForkliftId;
  code: string;
  driver: string;
  status: ForkliftStatus;
  carriedPalletId: PalletId | null;
}

export interface Pallet {
  id: PalletId;
  code: string;
  orderId: OrderId;
  goods: string;
  boxes: number;
  weightKg: number;
  location: PalletLocation;
}

export interface InboundOrder {
  id: OrderId;
  status: OrderStatus;
  totalPallets: number;
  /** 已入库托盘，按入库顺序，去重 */
  receivedPalletIds: PalletId[];
}

export interface BusinessState {
  warehouse: Warehouse;
  docks: Record<DockId, Dock>;
  truck: Truck;
  forklift: Forklift;
  pallets: Record<PalletId, Pallet>;
  order: InboundOrder;
}

export type BizEvent =
  | { id: string; tMs: number; type: 'demo-start' }
  | { id: string; tMs: number; type: 'truck-enter' }
  | { id: string; tMs: number; type: 'truck-reverse' }
  | { id: string; tMs: number; type: 'truck-docked' }
  | { id: string; tMs: number; type: 'forklift-depart' }
  | { id: string; tMs: number; type: 'pick'; palletId: PalletId }
  | { id: string; tMs: number; type: 'place'; palletId: PalletId; slot: ReceivingSlotId }
  | { id: string; tMs: number; type: 'receiving-complete' }
  | { id: string; tMs: number; type: 'forklift-standby' }
  | { id: string; tMs: number; type: 'truck-leave' }
  | { id: string; tMs: number; type: 'truck-exit' }
  | { id: string; tMs: number; type: 'demo-end' };

export type BizEventType = BizEvent['type'];

export const PALLET_IDS: readonly PalletId[] = ['pallet-1', 'pallet-2'];
export const DOCK_IDS: readonly DockId[] = ['dock-1', 'dock-2'];
export const ENTITY_IDS: readonly EntityId[] = [
  'warehouse',
  'dock-1',
  'dock-2',
  'truck-1',
  'forklift-1',
  'pallet-1',
  'pallet-2',
];

export function isMovableEntity(id: EntityId): boolean {
  return id === 'truck-1' || id === 'forklift-1' || id === 'pallet-1' || id === 'pallet-2';
}
