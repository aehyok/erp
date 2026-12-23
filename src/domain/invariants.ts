import type { BusinessState } from './types.ts';
import { PALLET_IDS } from './types.ts';
import { receivedCount, stock, todayInbound } from './inbound.ts';

// 每次业务事件处理后检查。返回违反项的说明，空数组表示全部满足。

export function checkInvariants(state: BusinessState): string[] {
  const violations: string[] = [];
  const pallets = PALLET_IDS.map((id) => state.pallets[id]);

  // 每托只有一个当前位置（类型上已保证），货叉同时最多一托，收货位各最多一托
  const onFork = pallets.filter((p) => p.location === 'fork');
  if (onFork.length > 1) violations.push(`货叉同时载有 ${onFork.length} 托`);
  const carried = state.forklift.carriedPalletId;
  if ((carried === null) !== (onFork.length === 0)) {
    violations.push('叉车载货托盘与货叉上的托盘不一致');
  }
  if (carried !== null && state.pallets[carried].location !== 'fork') {
    violations.push('叉车载货托盘不在货叉上');
  }
  for (const slot of ['slot-a', 'slot-b'] as const) {
    if (pallets.filter((p) => p.location === slot).length > 1) {
      violations.push(`${slot} 有多于一托`);
    }
  }

  // 车上托数 + 货叉托数 + 本单已收托数 = 总托数
  const total = state.order.totalPallets;
  const sum = pallets.filter((p) => p.location === 'truck').length + onFork.length + receivedCount(state);
  if (sum !== total) violations.push(`车上 + 货叉 + 已收 = ${sum}，应为 ${total}`);

  // 本单已收托数 = 已入库托盘按（入库单号 + 托盘号）去重后的数量
  const stored = pallets.filter((p) => p.location === 'slot-a' || p.location === 'slot-b');
  const distinct = new Set(stored.map((p) => `${p.orderId}#${p.id}`));
  if (receivedCount(state) !== distinct.size) {
    violations.push(`已收托数 ${receivedCount(state)} 与已入库去重数量 ${distinct.size} 不一致`);
  }
  if (new Set(state.order.receivedPalletIds).size !== state.order.receivedPalletIds.length) {
    violations.push('已收托盘列表有重复');
  }
  for (const id of state.order.receivedPalletIds) {
    const p = state.pallets[id];
    if (!p || p.orderId !== state.order.id || (p.location !== 'slot-a' && p.location !== 'slot-b')) {
      violations.push(`已收托盘 ${id} 不在收货位或不属于本单`);
    }
  }

  // 库存 = 120 + 本单已收托数；今日入库托数 = 本单已收托数
  if (stock(state) !== 120 + receivedCount(state)) violations.push('库存不等于 120 + 已收托数');
  if (todayInbound(state) !== receivedCount(state)) violations.push('今日入库托数不等于已收托数');

  return violations;
}
