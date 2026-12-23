// 业务实体类型。所有名称均为虚构的演示数据。
// 园区里有三座仓库，每座仓库有自己的月台、叉车、卡车、入库单和托盘。
// 实体编号全局唯一，编号里带有所属仓库的字母。

export type SiteId = 'a' | 'b' | 'c';
export const SITE_IDS: readonly SiteId[] = ['a', 'b', 'c'];

export type WarehouseId = `warehouse-${SiteId}`;
export type DockId = `dock-${SiteId}${1 | 2}`;
export type TruckId = `truck-${SiteId}${1 | 2 | 3}`;
export type ForkliftId = `forklift-${SiteId}`;
export type PalletId = `pallet-${SiteId}${1 | 2 | 3 | 4 | 5 | 6}`;
export type OrderId = `IN-${Uppercase<SiteId>}0${1 | 2 | 3}`;
export type ReceivingSlotId = `slot-${SiteId}${1 | 2 | 3 | 4 | 5 | 6}`;

/** 园区：三个仓库的整体，默认选中的对象 */
export const CAMPUS_ID = 'campus';
export type CampusId = typeof CAMPUS_ID;

export type EntityId = CampusId | WarehouseId | DockId | TruckId | ForkliftId | PalletId;

export type DemoStatus = 'idle' | 'running' | 'paused' | 'ended';

export type DockStatus = 'free' | 'reserved' | 'occupied';
export type TruckStatus =
  | 'scheduled'
  | 'arriving'
  | 'queued'
  | 'entering'
  | 'reversing'
  | 'unloading'
  | 'unloaded'
  | 'leaving'
  | 'departed';
export type ForkliftStatus = 'standby' | 'going' | 'carrying' | 'returning';
/** 托盘当前位置：所属卡车车厢 / 货叉 / 某个收货位 */
export type PalletLocation = 'truck' | 'fork' | ReceivingSlotId;
export type OrderStatus = 'pending' | 'receiving' | 'completed';

export interface Warehouse {
  id: WarehouseId;
  siteId: SiteId;
  name: string;
  code: string;
  operating: boolean;
  /** 系统账面初始库存（托） */
  baseStock: number;
}

export interface Dock {
  id: DockId;
  siteId: SiteId;
  number: number;
  status: DockStatus;
  truckId: TruckId | null;
  orderId: OrderId | null;
}

export interface Truck {
  id: TruckId;
  siteId: SiteId;
  code: string;
  carrier: string;
  driver: string;
  status: TruckStatus;
  orderId: OrderId;
  targetDockId: DockId;
}

export interface Forklift {
  id: ForkliftId;
  siteId: SiteId;
  code: string;
  driver: string;
  status: ForkliftStatus;
  carriedPalletId: PalletId | null;
}

export interface Pallet {
  id: PalletId;
  siteId: SiteId;
  code: string;
  orderId: OrderId;
  goods: string;
  boxes: number;
  weightKg: number;
  location: PalletLocation;
}

export interface InboundOrder {
  id: OrderId;
  siteId: SiteId;
  status: OrderStatus;
  totalPallets: number;
  /** 已入库托盘，按入库顺序，去重 */
  receivedPalletIds: PalletId[];
}

/** 一座仓库的全部业务数据 */
export interface SiteState {
  warehouse: Warehouse;
  docks: Record<DockId, Dock>;
  trucks: Record<TruckId, Truck>;
  forklift: Forklift;
  pallets: Record<PalletId, Pallet>;
  orders: Record<OrderId, InboundOrder>;
}

export interface BusinessState {
  sites: Record<SiteId, SiteState>;
}

interface EventBase {
  id: string;
  tMs: number;
  siteId: SiteId;
}

export type BizEvent =
  | { id: string; tMs: number; type: 'demo-start' }
  | { id: string; tMs: number; type: 'demo-end' }
  | (EventBase & { type: 'truck-enter'; truckId: TruckId })
  | (EventBase & { type: 'truck-queue'; truckId: TruckId })
  | (EventBase & { type: 'truck-go'; truckId: TruckId })
  | (EventBase & { type: 'truck-reverse'; truckId: TruckId })
  | (EventBase & { type: 'truck-docked'; truckId: TruckId })
  | (EventBase & { type: 'forklift-depart'; forkliftId: ForkliftId; truckId: TruckId })
  | (EventBase & { type: 'pick'; forkliftId: ForkliftId; palletId: PalletId })
  | (EventBase & { type: 'place'; forkliftId: ForkliftId; palletId: PalletId; slot: ReceivingSlotId })
  | (EventBase & { type: 'receiving-complete'; truckId: TruckId })
  | (EventBase & { type: 'forklift-standby'; forkliftId: ForkliftId })
  | (EventBase & { type: 'truck-leave'; truckId: TruckId })
  | (EventBase & { type: 'truck-exit'; truckId: TruckId });

export type BizEventType = BizEvent['type'];

// ---------- 编号工具 ----------

export const TRUCKS_PER_SITE = 3;
export const PALLETS_PER_TRUCK = 2;
export const SLOTS_PER_SITE = TRUCKS_PER_SITE * PALLETS_PER_TRUCK;
export const DOCKS_PER_SITE = 2;

export const warehouseId = (site: SiteId): WarehouseId => `warehouse-${site}`;
export const forkliftId = (site: SiteId): ForkliftId => `forklift-${site}`;
export const dockIds = (site: SiteId): readonly DockId[] => [`dock-${site}1`, `dock-${site}2`];
export const truckIds = (site: SiteId): readonly TruckId[] => [`truck-${site}1`, `truck-${site}2`, `truck-${site}3`];
export const palletIds = (site: SiteId): readonly PalletId[] => [
  `pallet-${site}1`,
  `pallet-${site}2`,
  `pallet-${site}3`,
  `pallet-${site}4`,
  `pallet-${site}5`,
  `pallet-${site}6`,
];
export const slotIds = (site: SiteId): readonly ReceivingSlotId[] => [
  `slot-${site}1`,
  `slot-${site}2`,
  `slot-${site}3`,
  `slot-${site}4`,
  `slot-${site}5`,
  `slot-${site}6`,
];
export const orderIds = (site: SiteId): readonly OrderId[] => {
  const letter = site.toUpperCase() as Uppercase<SiteId>;
  return [`IN-${letter}01`, `IN-${letter}02`, `IN-${letter}03`];
};

export const ALL_DOCK_IDS: readonly DockId[] = SITE_IDS.flatMap(dockIds);
export const ALL_TRUCK_IDS: readonly TruckId[] = SITE_IDS.flatMap(truckIds);
export const ALL_PALLET_IDS: readonly PalletId[] = SITE_IDS.flatMap(palletIds);
export const ALL_SLOT_IDS: readonly ReceivingSlotId[] = SITE_IDS.flatMap(slotIds);
export const ALL_FORKLIFT_IDS: readonly ForkliftId[] = SITE_IDS.map(forkliftId);
export const ALL_WAREHOUSE_IDS: readonly WarehouseId[] = SITE_IDS.map(warehouseId);

export const ENTITY_IDS: readonly EntityId[] = [
  CAMPUS_ID,
  ...ALL_WAREHOUSE_IDS,
  ...ALL_DOCK_IDS,
  ...ALL_TRUCK_IDS,
  ...ALL_FORKLIFT_IDS,
  ...ALL_PALLET_IDS,
];

export type EntityKind = 'campus' | 'warehouse' | 'dock' | 'truck' | 'forklift' | 'pallet';

export function entityKind(id: EntityId): EntityKind {
  if (id === CAMPUS_ID) return 'campus';
  if (id.startsWith('warehouse-')) return 'warehouse';
  if (id.startsWith('dock-')) return 'dock';
  if (id.startsWith('truck-')) return 'truck';
  if (id.startsWith('forklift-')) return 'forklift';
  return 'pallet';
}

/** 对象所属的仓库；园区没有所属仓库。编号形如 warehouse-a、forklift-b、dock-a1、truck-c3 */
export function siteOf(id: EntityId): SiteId | null {
  if (id === CAMPUS_ID) return null;
  const tail = id.split('-')[1];
  return (tail.length === 1 ? tail : tail[0]) as SiteId;
}

export function isMovableEntity(id: EntityId): boolean {
  const kind = entityKind(id);
  return kind === 'truck' || kind === 'forklift' || kind === 'pallet';
}

/** 卡车对应的入库单 */
export function orderIdOfTruck(truckId: TruckId): OrderId {
  const site = siteOf(truckId) as SiteId;
  const n = Number(truckId.slice(-1));
  return orderIds(site)[n - 1];
}

/** 入库单对应的两个托盘 */
export function palletIdsOfOrder(orderId: OrderId): readonly PalletId[] {
  const site = orderId.slice(3, 4).toLowerCase() as SiteId;
  const n = Number(orderId.slice(-1));
  const ids = palletIds(site);
  return [ids[(n - 1) * 2], ids[(n - 1) * 2 + 1]];
}
