import type {
  BusinessState,
  BizEvent,
  Dock,
  DockId,
  Forklift,
  InboundOrder,
  OrderId,
  Pallet,
  PalletId,
  PalletLocation,
  SiteId,
  SiteState,
  Truck,
  TruckId,
  TruckStatus,
} from './types.ts';
import { palletIdsOfOrder } from './types.ts';
import { ORDER_STATUS_LABEL, TRUCK_STATUS_LABEL } from './labels.ts';

// 入库规则：纯函数。每个事件只在合法状态下生效，重复事件和非法转换原样返回。
// 事件只影响所属仓库的那一份数据，其余仓库原样保留。

export interface EventResult {
  state: BusinessState;
  changed: boolean;
  /** 未生效的原因，供日志和测试使用 */
  reason: string | null;
}

const unchanged = (state: BusinessState, reason: string): EventResult => ({
  state,
  changed: false,
  reason,
});

const changed = (state: BusinessState): EventResult => ({ state, changed: true, reason: null });

function withSite(state: BusinessState, siteId: SiteId, patch: Partial<SiteState>): BusinessState {
  return { sites: { ...state.sites, [siteId]: { ...state.sites[siteId], ...patch } } };
}

/** 事件指向的卡车；编号不属于事件所说的仓库时返回 null */
function truckOf(state: BusinessState, event: { siteId: SiteId; truckId: TruckId }): Truck | null {
  const truck: Truck | undefined = state.sites[event.siteId].trucks[event.truckId];
  return truck && truck.siteId === event.siteId ? truck : null;
}

function palletOf(state: BusinessState, event: { siteId: SiteId; palletId: PalletId }): Pallet | null {
  const pallet: Pallet | undefined = state.sites[event.siteId].pallets[event.palletId];
  return pallet && pallet.siteId === event.siteId ? pallet : null;
}

function forkliftOf(state: BusinessState, event: { siteId: SiteId; forkliftId: Forklift['id'] }): Forklift | null {
  const forklift = state.sites[event.siteId].forklift;
  return forklift.id === event.forkliftId ? forklift : null;
}

function setTruck(site: SiteState, truck: Truck): Partial<SiteState> {
  return { trucks: { ...site.trucks, [truck.id]: truck } };
}

function setDock(site: SiteState, dock: Dock): Partial<SiteState> {
  return { docks: { ...site.docks, [dock.id]: dock } };
}

function setOrder(site: SiteState, order: InboundOrder): Partial<SiteState> {
  return { orders: { ...site.orders, [order.id]: order } };
}

function setPallet(site: SiteState, pallet: Pallet): Partial<SiteState> {
  return { pallets: { ...site.pallets, [pallet.id]: pallet } };
}

const MISMATCH = '事件与仓库不一致';

export function applyBusinessEvent(state: BusinessState, event: BizEvent): EventResult {
  switch (event.type) {
    case 'demo-start':
    case 'demo-end':
      return unchanged(state, '演示起止事件不改变业务数据');

    case 'truck-enter': {
      const truck = truckOf(state, event);
      if (!truck) return unchanged(state, MISMATCH);
      if (truck.status !== 'scheduled') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[truck.status]}」，不能入园`);
      }
      const site = state.sites[event.siteId];
      return changed(withSite(state, event.siteId, setTruck(site, { ...truck, status: 'arriving' })));
    }

    case 'truck-queue': {
      const truck = truckOf(state, event);
      if (!truck) return unchanged(state, MISMATCH);
      if (truck.status !== 'arriving') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[truck.status]}」，不能进入排队`);
      }
      const site = state.sites[event.siteId];
      return changed(withSite(state, event.siteId, setTruck(site, { ...truck, status: 'queued' })));
    }

    case 'truck-go': {
      const truck = truckOf(state, event);
      if (!truck) return unchanged(state, MISMATCH);
      if (truck.status !== 'queued') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[truck.status]}」，不能放行`);
      }
      const site = state.sites[event.siteId];
      const dock: Dock | undefined = site.docks[truck.targetDockId];
      if (!dock || dock.status !== 'free') {
        return unchanged(state, `${dock ? dock.number : '目标'} 号月台未空闲，不能放行`);
      }
      const order = site.orders[truck.orderId];
      if (order.status !== 'pending') {
        return unchanged(state, `入库单当前为「${ORDER_STATUS_LABEL[order.status]}」，不能放行`);
      }
      return changed(
        withSite(state, event.siteId, {
          ...setTruck(site, { ...truck, status: 'entering' }),
          ...setDock(site, { ...dock, status: 'reserved', truckId: truck.id, orderId: truck.orderId }),
        }),
      );
    }

    case 'truck-reverse': {
      const truck = truckOf(state, event);
      if (!truck) return unchanged(state, MISMATCH);
      if (truck.status !== 'entering') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[truck.status]}」，不能开始倒车`);
      }
      const site = state.sites[event.siteId];
      return changed(withSite(state, event.siteId, setTruck(site, { ...truck, status: 'reversing' })));
    }

    case 'truck-docked': {
      const truck = truckOf(state, event);
      if (!truck) return unchanged(state, MISMATCH);
      if (truck.status !== 'reversing') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[truck.status]}」，不能靠台`);
      }
      const site = state.sites[event.siteId];
      const dock = site.docks[truck.targetDockId];
      if (dock.status !== 'reserved' || dock.truckId !== truck.id) {
        return unchanged(state, `${dock.number} 号月台未预约给 ${truck.code}`);
      }
      const order = site.orders[truck.orderId];
      if (order.status !== 'pending') {
        return unchanged(state, `入库单当前为「${ORDER_STATUS_LABEL[order.status]}」，不能开始收货`);
      }
      return changed(
        withSite(state, event.siteId, {
          ...setTruck(site, { ...truck, status: 'unloading' }),
          ...setDock(site, { ...dock, status: 'occupied' }),
          ...setOrder(site, { ...order, status: 'receiving' }),
        }),
      );
    }

    case 'forklift-depart': {
      const forklift = forkliftOf(state, event);
      const truck = truckOf(state, event);
      if (!forklift || !truck) return unchanged(state, MISMATCH);
      if (forklift.status !== 'standby') {
        return unchanged(state, '叉车不在待命状态，不能出发');
      }
      if (truck.status !== 'unloading') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[truck.status]}」，不能开始卸货`);
      }
      const site = state.sites[event.siteId];
      if (site.docks[truck.targetDockId].status !== 'occupied') {
        return unchanged(state, '目标月台未占用，不能开始卸货');
      }
      return changed(withSite(state, event.siteId, { forklift: { ...forklift, status: 'going' } }));
    }

    case 'pick': {
      const forklift = forkliftOf(state, event);
      const pallet = palletOf(state, event);
      if (!forklift || !pallet) return unchanged(state, MISMATCH);
      if (forklift.status !== 'going') {
        return unchanged(state, '叉车不在前往状态，不能叉取');
      }
      if (forklift.carriedPalletId !== null) {
        return unchanged(state, '货叉上已有托盘，不能再叉取');
      }
      if (pallet.location !== 'truck') {
        return unchanged(state, `${pallet.code} 不在车厢，不能叉取`);
      }
      const site = state.sites[event.siteId];
      const order = site.orders[pallet.orderId];
      if (order.status !== 'receiving') {
        return unchanged(state, `入库单当前为「${ORDER_STATUS_LABEL[order.status]}」，不能叉取`);
      }
      const truck: Truck | undefined = site.trucks[truckOfOrder(site, pallet.orderId)];
      if (!truck || truck.status !== 'unloading') {
        return unchanged(state, '所属卡车不在卸货状态，不能叉取');
      }
      return changed(
        withSite(state, event.siteId, {
          forklift: { ...forklift, status: 'carrying', carriedPalletId: pallet.id },
          ...setPallet(site, { ...pallet, location: 'fork' }),
        }),
      );
    }

    case 'place': {
      const forklift = forkliftOf(state, event);
      const pallet = palletOf(state, event);
      if (!forklift || !pallet) return unchanged(state, MISMATCH);
      if (forklift.status !== 'carrying' || forklift.carriedPalletId !== pallet.id) {
        return unchanged(state, `货叉上没有 ${pallet.code}，不能落位`);
      }
      if (pallet.location !== 'fork') {
        return unchanged(state, `${pallet.code} 不在货叉，不能落位`);
      }
      const site = state.sites[event.siteId];
      const slot: PalletLocation = event.slot;
      if (siteOfSlot(event.slot) !== event.siteId) {
        return unchanged(state, MISMATCH);
      }
      if (Object.values(site.pallets).some((p) => p.location === slot && p.id !== pallet.id)) {
        return unchanged(state, '该收货位已有托盘，不能落位');
      }
      const order = site.orders[pallet.orderId];
      if (order.receivedPalletIds.includes(pallet.id)) {
        return unchanged(state, `${pallet.code} 已计入入库，不能重复落位`);
      }
      const receivedPalletIds = [...order.receivedPalletIds, pallet.id];
      const done = receivedPalletIds.length >= order.totalPallets;
      return changed(
        withSite(state, event.siteId, {
          forklift: {
            ...forklift,
            status: done ? 'returning' : 'going',
            carriedPalletId: null,
          },
          ...setPallet(site, { ...pallet, location: slot }),
          ...setOrder(site, { ...order, receivedPalletIds }),
        }),
      );
    }

    case 'receiving-complete': {
      const truck = truckOf(state, event);
      if (!truck) return unchanged(state, MISMATCH);
      const site = state.sites[event.siteId];
      const order = site.orders[truck.orderId];
      if (order.status !== 'receiving') {
        return unchanged(state, `入库单当前为「${ORDER_STATUS_LABEL[order.status]}」，不能完成收货`);
      }
      if (order.receivedPalletIds.length !== order.totalPallets) {
        return unchanged(state, '已收托数未达到总托数，不能完成收货');
      }
      if (truck.status !== 'unloading') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[truck.status]}」，不能完成收货`);
      }
      return changed(
        withSite(state, event.siteId, {
          ...setTruck(site, { ...truck, status: 'unloaded' }),
          ...setOrder(site, { ...order, status: 'completed' }),
        }),
      );
    }

    case 'forklift-standby': {
      const forklift = forkliftOf(state, event);
      if (!forklift) return unchanged(state, MISMATCH);
      if (forklift.status !== 'returning') {
        return unchanged(state, '叉车不在返回状态，不能回到待命');
      }
      if (forklift.carriedPalletId !== null) {
        return unchanged(state, '货叉上还有托盘，不能回到待命');
      }
      return changed(withSite(state, event.siteId, { forklift: { ...forklift, status: 'standby' } }));
    }

    case 'truck-leave': {
      const truck = truckOf(state, event);
      if (!truck) return unchanged(state, MISMATCH);
      if (truck.status !== 'unloaded') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[truck.status]}」，不能驶离`);
      }
      const site = state.sites[event.siteId];
      const dock = site.docks[truck.targetDockId];
      if (dock.status !== 'occupied' || dock.truckId !== truck.id) {
        return unchanged(state, `${dock.number} 号月台当前不是该卡车占用，不能驶离`);
      }
      return changed(
        withSite(state, event.siteId, {
          ...setTruck(site, { ...truck, status: 'leaving' }),
          ...setDock(site, { ...dock, status: 'free', truckId: null, orderId: null }),
        }),
      );
    }

    case 'truck-exit': {
      const truck = truckOf(state, event);
      if (!truck) return unchanged(state, MISMATCH);
      if (truck.status !== 'leaving') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[truck.status]}」，不能出园`);
      }
      const site = state.sites[event.siteId];
      return changed(withSite(state, event.siteId, setTruck(site, { ...truck, status: 'departed' })));
    }
  }
}

/** 入库单对应的卡车编号 */
export function truckOfOrder(site: SiteState, orderId: OrderId): TruckId {
  const found = Object.values(site.trucks).find((t) => t.orderId === orderId);
  if (!found) throw new Error(`入库单 ${orderId} 没有对应的卡车`);
  return found.id;
}

function siteOfSlot(slot: string): SiteId {
  return slot.slice(-2, -1) as SiteId;
}

// ---------- 派生取值：面板、指标和测试共用同一份计算 ----------

export function receivedCount(order: InboundOrder): number {
  return order.receivedPalletIds.length;
}

/** 本仓库已入库托数 */
export function receivedTotal(site: SiteState): number {
  return Object.values(site.orders).reduce((sum, order) => sum + receivedCount(order), 0);
}

/** 仓库库存 = 初始账面库存 + 已收托数 */
export function stock(site: SiteState): number {
  return site.warehouse.baseStock + receivedTotal(site);
}

/** 园区库存 */
export function stockTotal(state: BusinessState): number {
  return Object.values(state.sites).reduce((sum, site) => sum + stock(site), 0);
}

/** 今日入库托数 */
export function todayInbound(state: BusinessState): number {
  return Object.values(state.sites).reduce((sum, site) => sum + receivedTotal(site), 0);
}

/** 场景中可见的卡车：已进场且尚未离场 */
const VISIBLE_STATUSES: readonly TruckStatus[] = [
  'arriving',
  'queued',
  'entering',
  'reversing',
  'unloading',
  'unloaded',
  'leaving',
];

export function isTruckVisible(status: TruckStatus): boolean {
  return VISIBLE_STATUSES.includes(status);
}

export function vehiclesOnSite(state: BusinessState): number {
  let count = 0;
  for (const site of Object.values(state.sites)) {
    for (const truck of Object.values(site.trucks)) {
      if (isTruckVisible(truck.status)) count++;
    }
  }
  return count;
}

export function occupiedDocks(state: BusinessState): number {
  let count = 0;
  for (const site of Object.values(state.sites)) {
    for (const dock of Object.values(site.docks)) {
      if (dock.status === 'occupied') count++;
    }
  }
  return count;
}

export function palletsAt(site: SiteState, location: PalletLocation): Pallet[] {
  return Object.values(site.pallets).filter((p) => p.location === location);
}

/** 车上托盘：仍在车厢的托盘，按托盘号顺序 */
export function onboardPallets(site: SiteState, truckId: TruckId): Pallet[] {
  const truck: Truck | undefined = site.trucks[truckId];
  if (!truck) return [];
  return palletIdsOfOrder(truck.orderId)
    .map((id) => site.pallets[id])
    .filter((p): p is Pallet => Boolean(p) && p.location === 'truck');
}

export function onboardCount(site: SiteState, truckId: TruckId): number {
  return onboardPallets(site, truckId).length;
}

export function carriedPallet(site: SiteState): Pallet | null {
  const id = site.forklift.carriedPalletId;
  return id ? site.pallets[id] : null;
}

/** 叉车当前任务：前往或搬运时为「卸 IN-A01 第 n/总 托」，返回时为「返回待命区」，待命时为空 */
export function forkliftTask(site: SiteState): string | null {
  const order = currentOrder(site);
  switch (site.forklift.status) {
    case 'standby':
      return null;
    case 'returning':
      return '返回待命区';
    case 'going':
    case 'carrying': {
      const n = Math.min(receivedCount(order) + 1, order.totalPallets);
      return `卸 ${order.id} 第 ${n}/${order.totalPallets} 托`;
    }
  }
}

/** 月台当前车辆：已预约显示「TRK-A01（预约）」，占用显示「TRK-A01」，空闲为空 */
export function dockCurrentVehicle(site: SiteState, dockId: DockId): string | null {
  const dock = site.docks[dockId];
  if (!dock.truckId) return null;
  const truck = site.trucks[dock.truckId];
  if (!truck) return null;
  if (dock.status === 'occupied') return truck.code;
  if (dock.status === 'reserved') return `${truck.code}（预约）`;
  return null;
}

/** 月台当前入库单：已预约、占用时均显示单号，空闲为空 */
export function dockCurrentOrder(site: SiteState, dockId: DockId): string | null {
  const dock = site.docks[dockId];
  return dock.status === 'free' ? null : dock.orderId;
}

/** 正在月台作业的卡车：已放行到卸货完成之间；没有则为 null */
export function currentTruck(site: SiteState): Truck | null {
  const active: readonly TruckStatus[] = ['entering', 'reversing', 'unloading', 'unloaded'];
  const trucks = Object.values(site.trucks).filter((t) => active.includes(t.status));
  return trucks.length > 0 ? trucks[0] : null;
}

/** 时间轴显示的入库单：正在作业的卡车对应的单；否则下一张待收货的单；都完成时为最后一张 */
export function currentOrder(site: SiteState): InboundOrder {
  const active = currentTruck(site);
  if (active) return site.orders[active.orderId];
  const next = Object.values(site.trucks).find((t) => t.status === 'arriving' || t.status === 'queued');
  if (next) return site.orders[next.orderId];
  const scheduled = Object.values(site.trucks).find((t) => t.status === 'scheduled');
  if (scheduled) return site.orders[scheduled.orderId];
  const orders = Object.values(site.orders);
  return orders[orders.length - 1];
}
