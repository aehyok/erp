import type {
  BizEventType,
  DockStatus,
  EntityId,
  EntityKind,
  ForkliftStatus,
  OrderStatus,
  PalletLocation,
  SiteId,
  TruckStatus,
} from './types.ts';
import { CAMPUS_ID, entityKind, siteOf } from './types.ts';

// 首版使用中文界面。状态文案集中在这里，面板各处引用同一份。

export const TRUCK_STATUS_LABEL: Record<TruckStatus, string> = {
  scheduled: '待到达',
  arriving: '驶向园区',
  queued: '排队等待',
  entering: '已放行',
  reversing: '倒车靠台',
  unloading: '卸货中',
  unloaded: '卸货完成',
  leaving: '离场中',
  departed: '已离场',
};

export const FORKLIFT_STATUS_LABEL: Record<ForkliftStatus, string> = {
  standby: '待命',
  going: '前往',
  carrying: '搬运',
  returning: '返回',
};

export const DOCK_STATUS_LABEL: Record<DockStatus, string> = {
  free: '空闲',
  reserved: '已预约',
  occupied: '占用',
};

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  pending: '待收货',
  receiving: '收货中',
  completed: '已完成',
};

export const SITE_LETTER: Record<SiteId, string> = { a: 'A', b: 'B', c: 'C' };

/** 业务编号：由对象编号推出，初始数据和面板共用 */
export function entityCode(id: EntityId): string {
  if (id === CAMPUS_ID) return 'CAMPUS-01';
  const kind = entityKind(id);
  const site = siteOf(id) as SiteId;
  const letter = SITE_LETTER[site];
  const tail = id.slice(-1);
  switch (kind) {
    case 'warehouse':
      return `WH-${letter}`;
    case 'dock':
      return `${letter}-${tail}`;
    case 'truck':
      return `TRK-${letter}0${tail}`;
    case 'forklift':
      return `FL-${letter}`;
    default:
      return `PAL-${letter}0${tail}`;
  }
}

/** 面板标题 */
export function entityName(id: EntityId): string {
  if (id === CAMPUS_ID) return '华东示范仓园区';
  const kind = entityKind(id);
  const site = siteOf(id) as SiteId;
  const letter = SITE_LETTER[site];
  const tail = id.slice(-1);
  switch (kind) {
    case 'warehouse':
      return `华东示范仓 ${letter} 仓`;
    case 'dock':
      return `${letter} 仓 ${tail} 号月台`;
    case 'truck':
    case 'forklift':
    case 'pallet':
      return entityCode(id);
    default:
      return '园区';
  }
}

const KIND_LABEL: Record<EntityKind, string> = {
  campus: '园区',
  warehouse: '仓库',
  dock: '月台',
  truck: '卡车',
  forklift: '叉车',
  pallet: '托盘',
};

export function entityTypeLabel(id: EntityId): string {
  return KIND_LABEL[entityKind(id)];
}

/** 托盘所在位置：车厢 / 货叉 / 收货区 n 位 */
export function palletLocationLabel(location: PalletLocation, truckCode: string, forkliftCode: string): string {
  if (location === 'truck') return `车厢 ${truckCode}`;
  if (location === 'fork') return `货叉 ${forkliftCode}`;
  return `收货区 ${location.slice(-1)} 位`;
}

/** 托盘入库状态 */
export function palletInboundStatusLabel(location: PalletLocation): string {
  if (location === 'truck') return '待卸货';
  if (location === 'fork') return '搬运中';
  return '已入库';
}

/** 事件类型文案：历史运行记录里使用 */
export const EVENT_TYPE_LABEL: Record<BizEventType, string> = {
  'demo-start': '演示开始',
  'truck-enter': '卡车驶入园区道路',
  'truck-queue': '到达大门外排队位',
  'truck-go': '放行入园',
  'truck-reverse': '到达倒车起点',
  'truck-docked': '靠台完成',
  'forklift-depart': '叉车出发',
  pick: '叉取',
  place: '落位',
  'receiving-complete': '收货完成',
  'forklift-standby': '叉车回到待命',
  'truck-leave': '卡车驶离月台',
  'truck-exit': '卡车出园',
  'demo-end': '演示结束',
};
