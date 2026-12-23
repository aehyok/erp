import type {
  BusinessState,
  BizEvent,
  DockId,
  Pallet,
  PalletId,
  PalletLocation,
  TruckStatus,
} from './types.ts';
import { PALLET_IDS } from './types.ts';
import { ORDER_STATUS_LABEL, TRUCK_STATUS_LABEL } from './labels.ts';

// 入库规则：纯函数。每个事件只在合法状态下生效，重复事件和非法转换原样返回。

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

export function applyBusinessEvent(state: BusinessState, event: BizEvent): EventResult {
  switch (event.type) {
    case 'demo-start':
    case 'demo-end':
      return unchanged(state, '演示起止事件不改变业务数据');

    case 'truck-enter': {
      if (state.truck.status !== 'waiting') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[state.truck.status]}」，不能入园`);
      }
      return changed({ ...state, truck: { ...state.truck, status: 'arriving' } });
    }

    case 'truck-reverse': {
      if (state.truck.status !== 'arriving') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[state.truck.status]}」，不能开始倒车`);
      }
      return changed({ ...state, truck: { ...state.truck, status: 'reversing' } });
    }

    case 'truck-docked': {
      if (state.truck.status !== 'reversing') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[state.truck.status]}」，不能靠台`);
      }
      const dock = state.docks[state.truck.targetDockId];
      if (dock.status !== 'reserved' || dock.truckId !== state.truck.id) {
        return unchanged(state, `${dock.number} 号月台未预约给 ${state.truck.code}`);
      }
      if (state.order.status !== 'pending') {
        return unchanged(state, `入库单当前为「${ORDER_STATUS_LABEL[state.order.status]}」，不能开始收货`);
      }
      return changed({
        ...state,
        truck: { ...state.truck, status: 'unloading' },
        docks: {
          ...state.docks,
          [dock.id]: { ...dock, status: 'occupied' },
        },
        order: { ...state.order, status: 'receiving' },
      });
    }

    case 'forklift-depart': {
      if (state.forklift.status !== 'standby') {
        return unchanged(state, '叉车不在待命状态，不能出发');
      }
      if (state.truck.status !== 'unloading') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[state.truck.status]}」，不能开始卸货`);
      }
      if (state.docks[state.truck.targetDockId].status !== 'occupied') {
        return unchanged(state, '目标月台未占用，不能开始卸货');
      }
      return changed({ ...state, forklift: { ...state.forklift, status: 'going' } });
    }

    case 'pick': {
      const pallet = state.pallets[event.palletId];
      if (state.forklift.status !== 'going') {
        return unchanged(state, '叉车不在前往状态，不能叉取');
      }
      if (state.forklift.carriedPalletId !== null) {
        return unchanged(state, '货叉上已有托盘，不能再叉取');
      }
      if (pallet.location !== 'truck') {
        return unchanged(state, `${pallet.code} 不在车厢，不能叉取`);
      }
      if (pallet.orderId !== state.order.id) {
        return unchanged(state, `${pallet.code} 不属于入库单 ${state.order.id}`);
      }
      if (state.truck.status !== 'unloading') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[state.truck.status]}」，不能叉取`);
      }
      return changed({
        ...state,
        forklift: { ...state.forklift, status: 'carrying', carriedPalletId: pallet.id },
        pallets: { ...state.pallets, [pallet.id]: { ...pallet, location: 'fork' } },
      });
    }

    case 'place': {
      const pallet = state.pallets[event.palletId];
      if (state.forklift.status !== 'carrying' || state.forklift.carriedPalletId !== pallet.id) {
        return unchanged(state, `货叉上没有 ${pallet.code}，不能落位`);
      }
      if (pallet.location !== 'fork') {
        return unchanged(state, `${pallet.code} 不在货叉，不能落位`);
      }
      if (PALLET_IDS.some((id) => state.pallets[id].location === event.slot)) {
        return unchanged(state, '该收货位已有托盘，不能落位');
      }
      if (state.order.receivedPalletIds.includes(pallet.id)) {
        return unchanged(state, `${pallet.code} 已计入入库，不能重复落位`);
      }
      const receivedPalletIds = [...state.order.receivedPalletIds, pallet.id];
      const done = receivedPalletIds.length >= state.order.totalPallets;
      return changed({
        ...state,
        forklift: {
          ...state.forklift,
          status: done ? 'returning' : 'going',
          carriedPalletId: null,
        },
        pallets: { ...state.pallets, [pallet.id]: { ...pallet, location: event.slot } },
        order: { ...state.order, receivedPalletIds },
      });
    }

    case 'receiving-complete': {
      if (state.order.status !== 'receiving') {
        return unchanged(state, `入库单当前为「${ORDER_STATUS_LABEL[state.order.status]}」，不能完成收货`);
      }
      if (state.order.receivedPalletIds.length !== state.order.totalPallets) {
        return unchanged(state, '已收托数未达到总托数，不能完成收货');
      }
      if (state.truck.status !== 'unloading') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[state.truck.status]}」，不能完成收货`);
      }
      return changed({
        ...state,
        truck: { ...state.truck, status: 'unloaded' },
        order: { ...state.order, status: 'completed' },
      });
    }

    case 'forklift-standby': {
      if (state.forklift.status !== 'returning') {
        return unchanged(state, '叉车不在返回状态，不能回到待命');
      }
      if (state.forklift.carriedPalletId !== null) {
        return unchanged(state, '货叉上还有托盘，不能回到待命');
      }
      return changed({ ...state, forklift: { ...state.forklift, status: 'standby' } });
    }

    case 'truck-leave': {
      if (state.truck.status !== 'unloaded') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[state.truck.status]}」，不能驶离`);
      }
      const dock = state.docks[state.truck.targetDockId];
      if (dock.status !== 'occupied' || dock.truckId !== state.truck.id) {
        return unchanged(state, `${dock.number} 号月台当前不是该卡车占用，不能驶离`);
      }
      return changed({
        ...state,
        truck: { ...state.truck, status: 'leaving' },
        docks: {
          ...state.docks,
          [dock.id]: { ...dock, status: 'free', truckId: null, orderId: null },
        },
      });
    }

    case 'truck-exit': {
      if (state.truck.status !== 'leaving') {
        return unchanged(state, `卡车当前为「${TRUCK_STATUS_LABEL[state.truck.status]}」，不能出园`);
      }
      return changed({ ...state, truck: { ...state.truck, status: 'departed' } });
    }
  }
}

// ---------- 派生取值：面板、指标和测试共用同一份计算 ----------

export function receivedCount(state: BusinessState): number {
  return state.order.receivedPalletIds.length;
}

/** 库存 = 初始账面库存 + 本单已收托数 */
export function stock(state: BusinessState): number {
  return state.warehouse.baseStock + receivedCount(state);
}

/** 今日入库托数 = 本单已收托数 */
export function todayInbound(state: BusinessState): number {
  return receivedCount(state);
}

const ON_SITE_STATUSES: readonly TruckStatus[] = [
  'arriving',
  'reversing',
  'unloading',
  'unloaded',
  'leaving',
];

export function vehiclesOnSite(state: BusinessState): number {
  return ON_SITE_STATUSES.includes(state.truck.status) ? 1 : 0;
}

export function occupiedDocks(state: BusinessState): number {
  return Object.values(state.docks).filter((d) => d.status === 'occupied').length;
}

export function palletsAt(state: BusinessState, location: PalletLocation): Pallet[] {
  return PALLET_IDS.map((id) => state.pallets[id]).filter((p) => p.location === location);
}

/** 车上托盘：仍在车厢的托盘，按托盘号顺序 */
export function onboardPallets(state: BusinessState): Pallet[] {
  return palletsAt(state, 'truck');
}

export function onboardCount(state: BusinessState): number {
  return onboardPallets(state).length;
}

export function carriedPallet(state: BusinessState): Pallet | null {
  const id = state.forklift.carriedPalletId;
  return id ? state.pallets[id] : null;
}

/** 叉车当前任务：前往或搬运时为「卸 IN-001 第 n/总 托」，返回时为「返回待命区」，待命时为空 */
export function forkliftTask(state: BusinessState): string | null {
  switch (state.forklift.status) {
    case 'standby':
      return null;
    case 'returning':
      return '返回待命区';
    case 'going':
    case 'carrying': {
      const n = Math.min(receivedCount(state) + 1, state.order.totalPallets);
      return `卸 ${state.order.id} 第 ${n}/${state.order.totalPallets} 托`;
    }
  }
}

/** 月台当前车辆：已预约显示「TRK-01（预约）」，占用显示「TRK-01」，空闲为空 */
export function dockCurrentVehicle(state: BusinessState, dockId: DockId): string | null {
  const dock = state.docks[dockId];
  if (dock.status === 'occupied' && dock.truckId) return state.truck.code;
  if (dock.status === 'reserved' && dock.truckId) return `${state.truck.code}（预约）`;
  return null;
}

/** 月台当前入库单：已预约、占用时均显示单号，空闲为空 */
export function dockCurrentOrder(state: BusinessState, dockId: DockId): string | null {
  const dock = state.docks[dockId];
  return dock.status === 'free' ? null : dock.orderId;
}

export const EXIT_TIME_S = 88;

/** 预计剩余时间：88 秒前为 88 减去当前模拟秒数并向上取整；自 88 秒起为 0 */
export function remainingSeconds(simTimeMs: number): number {
  const t = simTimeMs / 1000;
  if (t >= EXIT_TIME_S) return 0;
  return Math.ceil(EXIT_TIME_S - t - 1e-9);
}

export function palletById(state: BusinessState, id: PalletId): Pallet {
  return state.pallets[id];
}
