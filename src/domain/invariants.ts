import type { BusinessState, SiteState } from './types.ts';
import { SITE_IDS, dockIds, palletIds, slotIds } from './types.ts';
import { receivedCount, receivedTotal, stock } from './inbound.ts';

// 每次业务事件处理后检查。返回违反项的说明，空数组表示全部满足。
// 先逐仓库检查，再汇总；每条说明带仓库编号，便于定位。

function checkSite(site: SiteState): string[] {
  const violations: string[] = [];
  const pallets = palletIds(site.warehouse.siteId).map((id) => site.pallets[id]);
  const orders = Object.values(site.orders);

  // 每托只有一个当前位置（类型上已保证），货叉同时最多一托，收货位各最多一托
  const onFork = pallets.filter((p) => p.location === 'fork');
  if (onFork.length > 1) violations.push(`货叉同时载有 ${onFork.length} 托`);
  const carried = site.forklift.carriedPalletId;
  if ((carried === null) !== (onFork.length === 0)) {
    violations.push('叉车载货托盘与货叉上的托盘不一致');
  }
  if (carried !== null && site.pallets[carried].location !== 'fork') {
    violations.push('叉车载货托盘不在货叉上');
  }
  for (const slot of slotIds(site.warehouse.siteId)) {
    if (pallets.filter((p) => p.location === slot).length > 1) {
      violations.push(`${slot} 有多于一托`);
    }
  }

  // 每张单：车上托数 + 货叉托数 + 已收托数 = 总托数；已收托盘不重复、在收货位、属于本单
  for (const order of orders) {
    const own = pallets.filter((p) => p.orderId === order.id);
    const sum = own.filter((p) => p.location === 'truck').length + own.filter((p) => p.location === 'fork').length + receivedCount(order);
    if (sum !== order.totalPallets) violations.push(`${order.id}：车上 + 货叉 + 已收 = ${sum}，应为 ${order.totalPallets}`);
    if (new Set(order.receivedPalletIds).size !== order.receivedPalletIds.length) {
      violations.push(`${order.id}：已收托盘列表有重复`);
    }
    for (const id of order.receivedPalletIds) {
      const p = site.pallets[id];
      if (!p || p.orderId !== order.id || (p.location !== 'truck' && p.location !== 'fork' && !p.location.startsWith('slot-'))) {
        violations.push(`${order.id}：已收托盘 ${id} 不在收货位或不属于本单`);
      }
    }
  }

  // 已收托数 = 已入库托盘去重后的数量；库存 = 初始库存 + 已收托数
  const stored = pallets.filter((p) => p.location !== 'truck' && p.location !== 'fork');
  const distinct = new Set(stored.map((p) => `${p.orderId}#${p.id}`));
  const received = receivedTotal(site);
  if (received !== distinct.size) {
    violations.push(`已收托数 ${received} 与已入库去重数量 ${distinct.size} 不一致`);
  }
  if (stock(site) !== site.warehouse.baseStock + received) {
    violations.push('库存不等于初始库存 + 已收托数');
  }

  // 月台与卡车互相一致：预约和占用时记录卡车，占用时卡车在卸货，预约时卡车在进场
  for (const id of dockIds(site.warehouse.siteId)) {
    const dock = site.docks[id];
    if (dock.status === 'free') {
      if (dock.truckId !== null || dock.orderId !== null) violations.push(`${dock.number} 号月台空闲但仍记录着车辆或入库单`);
      continue;
    }
    if (!dock.truckId || !dock.orderId) {
      violations.push(`${dock.number} 号月台${dock.status === 'occupied' ? '占用' : '预约'}但没有车辆或入库单`);
      continue;
    }
    const truck = site.trucks[dock.truckId];
    if (truck.orderId !== dock.orderId) violations.push(`${dock.number} 号月台的入库单与卡车不一致`);
    const allowed = dock.status === 'occupied' ? ['unloading', 'unloaded'] : ['entering', 'reversing'];
    if (!allowed.includes(truck.status)) {
      violations.push(`${dock.number} 号月台${dock.status === 'occupied' ? '占用' : '预约'}，但卡车状态不符`);
    }
  }

  // 卡车与入库单互相一致：卸货中的卡车对应收货中的单，卸货完成的对应已完成的单
  for (const truck of Object.values(site.trucks)) {
    const order = site.orders[truck.orderId];
    if (truck.status === 'unloading' && order.status !== 'receiving') {
      violations.push(`${truck.code} 卸货中，但入库单不是收货中`);
    }
    if (truck.status === 'unloaded' && order.status !== 'completed') {
      violations.push(`${truck.code} 卸货完成，但入库单不是已完成`);
    }
  }

  return violations;
}

export function checkInvariants(state: BusinessState): string[] {
  const violations: string[] = [];
  for (const id of SITE_IDS) {
    const site = state.sites[id];
    for (const v of checkSite(site)) violations.push(`${site.warehouse.code}：${v}`);
  }
  return violations;
}
