// 第 2.2 节「关键时刻字段预期表」（各行取第 1.1 节同一时刻全部事件执行后的值）
// 以及第 1.1 节的仓库指标和第 1 节的时间轴五步。
// 「—」表示字段为空。速度在各关键时刻均为 0（卡车在起点、倒车起点、靠台、离场起点或已离场）。

export interface Row {
  t: number;
  /** 库存 / 在场车辆 / 占用月台 */
  kpi: [number, number, number];
  /** 时间轴五步：到场、靠台、卸货、收货完成、离场 */
  lit: boolean[];
  truck: { status: string; onboard: string; pallets: string; eta: string };
  forklift: { status: string; task: string; carried: string };
  p1: { location: string; status: string };
  p2: { location: string; status: string };
  order: { status: string; received: number };
  dock: { status: string; vehicle: string; order: string };
}

const L = (n: number): boolean[] => [3, 28, 38, 70, 88].map((s) => n >= s);

export const ROWS: Row[] = [
  { t: 0, kpi: [120, 0, 0], lit: L(0), truck: { status: '待入园', onboard: '2 / 2', pallets: 'PAL-01 PAL-02', eta: '88 秒' }, forklift: { status: '待命', task: '—', carried: '—' }, p1: { location: '车厢', status: '待卸货' }, p2: { location: '车厢', status: '待卸货' }, order: { status: '待收货', received: 0 }, dock: { status: '已预约', vehicle: 'TRK-01（预约）', order: 'IN-001' } },
  { t: 3, kpi: [120, 1, 0], lit: L(3), truck: { status: '驶向月台', onboard: '2 / 2', pallets: 'PAL-01 PAL-02', eta: '85 秒' }, forklift: { status: '待命', task: '—', carried: '—' }, p1: { location: '车厢', status: '待卸货' }, p2: { location: '车厢', status: '待卸货' }, order: { status: '待收货', received: 0 }, dock: { status: '已预约', vehicle: 'TRK-01（预约）', order: 'IN-001' } },
  { t: 15, kpi: [120, 1, 0], lit: L(15), truck: { status: '倒车靠台', onboard: '2 / 2', pallets: 'PAL-01 PAL-02', eta: '73 秒' }, forklift: { status: '待命', task: '—', carried: '—' }, p1: { location: '车厢', status: '待卸货' }, p2: { location: '车厢', status: '待卸货' }, order: { status: '待收货', received: 0 }, dock: { status: '已预约', vehicle: 'TRK-01（预约）', order: 'IN-001' } },
  { t: 28, kpi: [120, 1, 1], lit: L(28), truck: { status: '卸货中', onboard: '2 / 2', pallets: 'PAL-01 PAL-02', eta: '60 秒' }, forklift: { status: '待命', task: '—', carried: '—' }, p1: { location: '车厢', status: '待卸货' }, p2: { location: '车厢', status: '待卸货' }, order: { status: '收货中', received: 0 }, dock: { status: '占用', vehicle: 'TRK-01', order: 'IN-001' } },
  { t: 30, kpi: [120, 1, 1], lit: L(30), truck: { status: '卸货中', onboard: '2 / 2', pallets: 'PAL-01 PAL-02', eta: '58 秒' }, forklift: { status: '前往', task: '卸 IN-001 第 1/2 托', carried: '—' }, p1: { location: '车厢', status: '待卸货' }, p2: { location: '车厢', status: '待卸货' }, order: { status: '收货中', received: 0 }, dock: { status: '占用', vehicle: 'TRK-01', order: 'IN-001' } },
  { t: 38, kpi: [120, 1, 1], lit: L(38), truck: { status: '卸货中', onboard: '1 / 2', pallets: 'PAL-02', eta: '50 秒' }, forklift: { status: '搬运', task: '卸 IN-001 第 1/2 托', carried: 'PAL-01' }, p1: { location: '货叉 FL-01', status: '搬运中' }, p2: { location: '车厢', status: '待卸货' }, order: { status: '收货中', received: 0 }, dock: { status: '占用', vehicle: 'TRK-01', order: 'IN-001' } },
  { t: 48, kpi: [121, 1, 1], lit: L(48), truck: { status: '卸货中', onboard: '1 / 2', pallets: 'PAL-02', eta: '40 秒' }, forklift: { status: '前往', task: '卸 IN-001 第 2/2 托', carried: '—' }, p1: { location: '收货区 A 位', status: '已入库' }, p2: { location: '车厢', status: '待卸货' }, order: { status: '收货中', received: 1 }, dock: { status: '占用', vehicle: 'TRK-01', order: 'IN-001' } },
  { t: 58, kpi: [121, 1, 1], lit: L(58), truck: { status: '卸货中', onboard: '0 / 2', pallets: '—', eta: '30 秒' }, forklift: { status: '搬运', task: '卸 IN-001 第 2/2 托', carried: 'PAL-02' }, p1: { location: '收货区 A 位', status: '已入库' }, p2: { location: '货叉 FL-01', status: '搬运中' }, order: { status: '收货中', received: 1 }, dock: { status: '占用', vehicle: 'TRK-01', order: 'IN-001' } },
  { t: 68, kpi: [122, 1, 1], lit: L(68), truck: { status: '卸货中', onboard: '0 / 2', pallets: '—', eta: '20 秒' }, forklift: { status: '返回', task: '返回待命区', carried: '—' }, p1: { location: '收货区 A 位', status: '已入库' }, p2: { location: '收货区 B 位', status: '已入库' }, order: { status: '收货中', received: 2 }, dock: { status: '占用', vehicle: 'TRK-01', order: 'IN-001' } },
  { t: 70, kpi: [122, 1, 1], lit: L(70), truck: { status: '卸货完成', onboard: '0 / 2', pallets: '—', eta: '18 秒' }, forklift: { status: '返回', task: '返回待命区', carried: '—' }, p1: { location: '收货区 A 位', status: '已入库' }, p2: { location: '收货区 B 位', status: '已入库' }, order: { status: '已完成', received: 2 }, dock: { status: '占用', vehicle: 'TRK-01', order: 'IN-001' } },
  { t: 78, kpi: [122, 1, 1], lit: L(78), truck: { status: '卸货完成', onboard: '0 / 2', pallets: '—', eta: '10 秒' }, forklift: { status: '待命', task: '—', carried: '—' }, p1: { location: '收货区 A 位', status: '已入库' }, p2: { location: '收货区 B 位', status: '已入库' }, order: { status: '已完成', received: 2 }, dock: { status: '占用', vehicle: 'TRK-01', order: 'IN-001' } },
  { t: 80, kpi: [122, 1, 0], lit: L(80), truck: { status: '离场中', onboard: '0 / 2', pallets: '—', eta: '8 秒' }, forklift: { status: '待命', task: '—', carried: '—' }, p1: { location: '收货区 A 位', status: '已入库' }, p2: { location: '收货区 B 位', status: '已入库' }, order: { status: '已完成', received: 2 }, dock: { status: '空闲', vehicle: '—', order: '—' } },
  { t: 88, kpi: [122, 0, 0], lit: L(88), truck: { status: '已离场', onboard: '0 / 2', pallets: '—', eta: '0 秒' }, forklift: { status: '待命', task: '—', carried: '—' }, p1: { location: '收货区 A 位', status: '已入库' }, p2: { location: '收货区 B 位', status: '已入库' }, order: { status: '已完成', received: 2 }, dock: { status: '空闲', vehicle: '—', order: '—' } },
  { t: 90, kpi: [122, 0, 0], lit: L(90), truck: { status: '已离场', onboard: '0 / 2', pallets: '—', eta: '0 秒' }, forklift: { status: '待命', task: '—', carried: '—' }, p1: { location: '收货区 A 位', status: '已入库' }, p2: { location: '收货区 B 位', status: '已入库' }, order: { status: '已完成', received: 2 }, dock: { status: '空闲', vehicle: '—', order: '—' } },
];

export function warehouseFields(r: Row): Record<string, string> {
  return {
    名称: '华东示范仓',
    编号: 'WH-01',
    运行状态: '运行中',
    '库存（托）': String(r.kpi[0]),
    在场车辆: String(r.kpi[1]),
    月台占用: `${r.kpi[2]} / 2`,
    今日入库托数: String(r.kpi[0] - 120),
  };
}

export function dockFields(number: number, d: Row['dock']): Record<string, string> {
  return { 编号: `${number} 号月台`, 状态: d.status, 当前车辆: d.vehicle, 当前入库单: d.order };
}

export const DOCK_2_FIELDS = dockFields(2, { status: '空闲', vehicle: '—', order: '—' });

export function truckFields(r: Row): Record<string, string> {
  return {
    车辆编号: 'TRK-01',
    承运商: '示范物流',
    司机: '张师傅',
    作业状态: r.truck.status,
    入库单号: 'IN-001',
    目标月台: '1 号月台',
    速度: '0 km/h',
    '车上托数 / 总托数': r.truck.onboard,
    车上托盘: r.truck.pallets,
    预计剩余时间: r.truck.eta,
  };
}

export function forkliftFields(r: Row): Record<string, string> {
  return { 编号: 'FL-01', 司机: '李工', 状态: r.forklift.status, 当前任务: r.forklift.task, 载货托盘: r.forklift.carried };
}

export function palletFields(code: 'PAL-01' | 'PAL-02', p: Row['p1']): Record<string, string> {
  return {
    托盘号: code,
    所属入库单: 'IN-001',
    货品: '瓦楞纸箱（中）',
    数量: '48 箱',
    重量: '320 kg',
    当前位置: p.location,
    入库状态: p.status,
  };
}
