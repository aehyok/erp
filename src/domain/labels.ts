import type {
  BizEventType,
  DockStatus,
  EntityId,
  ForkliftStatus,
  OrderStatus,
  PalletLocation,
  TruckStatus,
} from './types';

// 首版使用中文界面。状态文案集中在这里，面板各处引用同一份。

export const TRUCK_STATUS_LABEL: Record<TruckStatus, string> = {
  waiting: '待入园',
  arriving: '驶向月台',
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

export const PALLET_LOCATION_LABEL: Record<PalletLocation, string> = {
  truck: '车厢',
  fork: '货叉 FL-01',
  'slot-a': '收货区 A 位',
  'slot-b': '收货区 B 位',
};

export const PALLET_INBOUND_STATUS_LABEL: Record<PalletLocation, string> = {
  truck: '待卸货',
  fork: '搬运中',
  'slot-a': '已入库',
  'slot-b': '已入库',
};

export const ENTITY_NAME: Record<EntityId, string> = {
  warehouse: '华东示范仓',
  'dock-1': '1 号月台',
  'dock-2': '2 号月台',
  'truck-1': 'TRK-01',
  'forklift-1': 'FL-01',
  'pallet-1': 'PAL-01',
  'pallet-2': 'PAL-02',
};

export const ENTITY_TYPE_LABEL: Record<EntityId, string> = {
  warehouse: '仓库',
  'dock-1': '月台',
  'dock-2': '月台',
  'truck-1': '卡车',
  'forklift-1': '叉车',
  'pallet-1': '托盘',
  'pallet-2': '托盘',
};

/** 事件类型文案：历史运行记录里使用 */
export const EVENT_TYPE_LABEL: Record<BizEventType, string> = {
  'demo-start': '演示开始',
  'truck-enter': '卡车入园',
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
