// 浏览器回归用的预期数据：A 仓的关键时刻。第 2.1、2.2 节「关键时刻字段预期表」的多仓库版本。
// 指标两列是园区合计，受 B 仓、C 仓影响（B 仓 1 号车 10 秒驶入、39 秒靠台、59 秒落位第一托；
// C 仓 1 号车 20 秒驶入、49 秒靠台、69 秒落位第一托）。
// 时间轴一行显示「当前这辆车」：81 秒起 A 仓 1 号车已驶离，时间轴改为显示 2 号车。

export interface Row {
  t: number;
  /** 园区指标：库存、在场车辆、占用月台 */
  kpi: [number, number, number];
  /** A 仓时间轴五步是否点亮：到场、靠台、卸货、收货完成、离场 */
  lit: [boolean, boolean, boolean, boolean, boolean];
  /** A 仓 1 号车 */
  truck: { status: string; onboard: number; eta: number; pallets: string[] };
  fl: { status: string; task: string | null; carried: string | null };
  dock: { status: string; vehicle: string | null; order: string | null };
  /** A 仓时间轴显示的入库单和两个托盘 */
  order: { id: string; status: string; received: number };
  p1: { code: string; location: string; status: string };
  p2: { code: string; location: string; status: string };
}

const A1 = { id: 'IN-A01', status: '待收货', received: 0 };
const A2 = { id: 'IN-A02', status: '待收货', received: 0 };
const ON_A1 = { code: 'PAL-A01', location: '车厢 TRK-A01', status: '待卸货' };
const ON_A2_1 = { code: 'PAL-A03', location: '车厢 TRK-A02', status: '待卸货' };
const ON_A2_2 = { code: 'PAL-A04', location: '车厢 TRK-A02', status: '待卸货' };
const FORK = { code: 'PAL-A01', location: '货叉 FL-A', status: '搬运中' };
const FORK2 = { code: 'PAL-A02', location: '货叉 FL-A', status: '搬运中' };
const SLOT1 = { code: 'PAL-A01', location: '收货区 1 位', status: '已入库' };
const SLOT2 = { code: 'PAL-A02', location: '收货区 2 位', status: '已入库' };
const STANDBY = { status: '待命', task: null, carried: null };
const FREE = { status: '空闲', vehicle: null, order: null };
const RESERVED = { status: '已预约', vehicle: 'TRK-A01（预约）', order: 'IN-A01' };
const OCCUPIED = { status: '占用', vehicle: 'TRK-A01', order: 'IN-A01' };
const L1 = [true, false, false, false, false] as const;
const L2 = [true, true, false, false, false] as const;
const L3 = [true, true, true, false, false] as const;
const L4 = [true, true, true, true, false] as const;

export const ROWS: Row[] = [
  { t: 0, kpi: [360, 1, 0], lit: [...L1], truck: { status: '驶向园区', onboard: 2, eta: 93, pallets: ['PAL-A01', 'PAL-A02'] }, fl: STANDBY, dock: FREE, order: A1, p1: ON_A1, p2: { ...ON_A1, code: 'PAL-A02' } },
  { t: 6, kpi: [360, 1, 0], lit: [...L1], truck: { status: '已放行', onboard: 2, eta: 87, pallets: ['PAL-A01', 'PAL-A02'] }, fl: STANDBY, dock: RESERVED, order: A1, p1: ON_A1, p2: { ...ON_A1, code: 'PAL-A02' } },
  { t: 16, kpi: [360, 2, 0], lit: [...L1], truck: { status: '倒车靠台', onboard: 2, eta: 77, pallets: ['PAL-A01', 'PAL-A02'] }, fl: STANDBY, dock: RESERVED, order: A1, p1: ON_A1, p2: { ...ON_A1, code: 'PAL-A02' } },
  { t: 29, kpi: [360, 3, 1], lit: [...L2], truck: { status: '卸货中', onboard: 2, eta: 64, pallets: ['PAL-A01', 'PAL-A02'] }, fl: STANDBY, dock: OCCUPIED, order: { ...A1, status: '收货中' }, p1: ON_A1, p2: { ...ON_A1, code: 'PAL-A02' } },
  { t: 31, kpi: [360, 3, 1], lit: [...L2], truck: { status: '卸货中', onboard: 2, eta: 62, pallets: ['PAL-A01', 'PAL-A02'] }, fl: { status: '前往', task: '卸 IN-A01 第 1/2 托', carried: null }, dock: OCCUPIED, order: { ...A1, status: '收货中' }, p1: ON_A1, p2: { ...ON_A1, code: 'PAL-A02' } },
  { t: 39, kpi: [360, 3, 2], lit: [...L3], truck: { status: '卸货中', onboard: 1, eta: 54, pallets: ['PAL-A02'] }, fl: { status: '搬运', task: '卸 IN-A01 第 1/2 托', carried: 'PAL-A01' }, dock: OCCUPIED, order: { ...A1, status: '收货中' }, p1: FORK, p2: { ...ON_A1, code: 'PAL-A02' } },
  { t: 45, kpi: [360, 4, 2], lit: [...L3], truck: { status: '卸货中', onboard: 1, eta: 48, pallets: ['PAL-A02'] }, fl: { status: '搬运', task: '卸 IN-A01 第 1/2 托', carried: 'PAL-A01' }, dock: OCCUPIED, order: { ...A1, status: '收货中' }, p1: FORK, p2: { ...ON_A1, code: 'PAL-A02' } },
  { t: 49, kpi: [361, 4, 3], lit: [...L3], truck: { status: '卸货中', onboard: 1, eta: 44, pallets: ['PAL-A02'] }, fl: { status: '前往', task: '卸 IN-A01 第 2/2 托', carried: null }, dock: OCCUPIED, order: { ...A1, status: '收货中', received: 1 }, p1: SLOT1, p2: { ...ON_A1, code: 'PAL-A02' } },
  { t: 59, kpi: [362, 5, 3], lit: [...L3], truck: { status: '卸货中', onboard: 0, eta: 34, pallets: [] }, fl: { status: '搬运', task: '卸 IN-A01 第 2/2 托', carried: 'PAL-A02' }, dock: OCCUPIED, order: { ...A1, status: '收货中', received: 1 }, p1: SLOT1, p2: FORK2 },
  { t: 69, kpi: [364, 6, 3], lit: [...L3], truck: { status: '卸货中', onboard: 0, eta: 24, pallets: [] }, fl: { status: '返回', task: '返回待命区', carried: null }, dock: OCCUPIED, order: { ...A1, status: '收货中', received: 2 }, p1: SLOT1, p2: SLOT2 },
  { t: 71, kpi: [364, 6, 3], lit: [...L4], truck: { status: '卸货完成', onboard: 0, eta: 22, pallets: [] }, fl: { status: '返回', task: '返回待命区', carried: null }, dock: OCCUPIED, order: { ...A1, status: '已完成', received: 2 }, p1: SLOT1, p2: SLOT2 },
  { t: 79, kpi: [365, 6, 3], lit: [...L4], truck: { status: '卸货完成', onboard: 0, eta: 14, pallets: [] }, fl: STANDBY, dock: OCCUPIED, order: { ...A1, status: '已完成', received: 2 }, p1: SLOT1, p2: SLOT2 },
  // 81 秒：1 号车驶离月台，时间轴改为显示 2 号车（45 秒驶入，112 秒靠台）
  { t: 81, kpi: [365, 6, 2], lit: [...L1], truck: { status: '离场中', onboard: 0, eta: 12, pallets: [] }, fl: STANDBY, dock: FREE, order: A2, p1: ON_A2_1, p2: ON_A2_2 },
  // 93 秒：1 号车出园；2 号车已在 89 秒放行，月台改为预约给 TRK-A02
  { t: 93, kpi: [366, 6, 1], lit: [...L1], truck: { status: '已离场', onboard: 0, eta: 0, pallets: [] }, fl: STANDBY, dock: { status: '已预约', vehicle: 'TRK-A02（预约）', order: 'IN-A02' }, order: A2, p1: ON_A2_1, p2: ON_A2_2 },
];

/** 托盘固定属性：货品、箱数、重量 */
export const PALLET_GOODS: Record<string, { goods: string; boxes: number; weightKg: number }> = {
  'PAL-A01': { goods: '瓦楞纸箱（中）', boxes: 48, weightKg: 320 },
  'PAL-A02': { goods: '保温箱', boxes: 36, weightKg: 280 },
  'PAL-A03': { goods: '周转箱', boxes: 60, weightKg: 410 },
  'PAL-A04': { goods: '瓦楞纸箱（大）', boxes: 24, weightKg: 360 },
};
