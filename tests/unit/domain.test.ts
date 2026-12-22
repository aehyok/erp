import { describe, expect, it } from 'vitest';
import { applyBusinessEvent } from '../../src/domain/inbound';
import { checkInvariants } from '../../src/domain/invariants';
import { createInitialBusiness } from '../../src/simulation/initialData';
import { EVENT_TABLE } from '../../src/simulation/events';
import type { BizEvent, BusinessState } from '../../src/domain/types';

function replay(events: readonly BizEvent[], upToMs = Infinity): BusinessState {
  let state = createInitialBusiness();
  for (const ev of events) {
    if (ev.tMs > upToMs) break;
    state = applyBusinessEvent(state, ev).state;
  }
  return state;
}

const ev = (id: string): BizEvent => {
  const found = EVENT_TABLE.find((e) => e.id === id);
  if (!found) throw new Error(`未知事件 ${id}`);
  return found;
};

describe('入库规则', () => {
  it('初始状态满足全部不变量，库存 120', () => {
    const state = createInitialBusiness();
    expect(checkInvariants(state)).toEqual([]);
    expect(state.warehouse.baseStock).toBe(120);
    expect(state.order.receivedPalletIds).toEqual([]);
  });

  it('完整事件序列的每一步都满足不变量', () => {
    let state = createInitialBusiness();
    for (const event of EVENT_TABLE) {
      const result = applyBusinessEvent(state, event);
      if (result.changed) state = result.state;
      expect(checkInvariants(state), `事件 ${event.id}`).toEqual([]);
    }
  });

  it('库存只在 48 秒和 68 秒各加 1', () => {
    const changes: { t: number; stock: number }[] = [];
    let state = createInitialBusiness();
    let prev = 120;
    for (const event of EVENT_TABLE) {
      state = applyBusinessEvent(state, event).state;
      const stock = state.warehouse.baseStock + state.order.receivedPalletIds.length;
      if (stock !== prev) {
        changes.push({ t: event.tMs / 1000, stock });
        prev = stock;
      }
    }
    expect(changes).toEqual([
      { t: 48, stock: 121 },
      { t: 68, stock: 122 },
    ]);
  });

  it('重复事件不改变业务状态', () => {
    const base = replay(EVENT_TABLE);
    for (const event of EVENT_TABLE) {
      const again = applyBusinessEvent(base, event);
      expect(again.changed, `重复事件 ${event.id}`).toBe(false);
      expect(again.state).toBe(base);
    }
  });

  it('非法状态转换不改变业务状态', () => {
    const illegal: { from: number; event: BizEvent; why: string }[] = [
      { from: 0, event: ev('pick-1'), why: '叉车未出发时叉取' },
      { from: 0, event: ev('place-1'), why: '未叉取直接落位' },
      { from: 0, event: ev('docked'), why: '未到倒车起点就靠台' },
      { from: 0, event: ev('complete'), why: '未收货就完成' },
      { from: 0, event: ev('leave'), why: '未卸完就驶离' },
      { from: 0, event: ev('exit'), why: '未驶离就出园' },
      { from: 0, event: ev('standby'), why: '未返回就待命' },
      { from: 48_000, event: ev('pick-1'), why: '托盘不在车厢时叉取' },
      { from: 38_000, event: ev('pick-2'), why: '货叉已有托盘时再叉取' },
      { from: 48_000, event: ev('place-1'), why: '托盘已落位后重复落位' },
      { from: 48_000, event: ev('place-2'), why: '货叉为空时落位第二托' },
    ];
    for (const { from, event, why } of illegal) {
      const state = replay(EVENT_TABLE, from);
      const result = applyBusinessEvent(state, event);
      expect(result.changed, why).toBe(false);
      expect(result.state, why).toBe(state);
      expect(result.reason, why).toBeTruthy();
      expect(checkInvariants(state), why).toEqual([]);
    }
  });

  it('跳过叉取直接落位、货叉载货时再落位，都不改变库存和任务进度', () => {
    const before = replay(EVENT_TABLE, 38_000);
    const stockBefore = before.warehouse.baseStock + before.order.receivedPalletIds.length;
    const skip = applyBusinessEvent(before, { id: 'x', tMs: 0, type: 'place', palletId: 'pallet-2', slot: 'slot-b' });
    expect(skip.changed).toBe(false);
    expect(skip.state.warehouse.baseStock + skip.state.order.receivedPalletIds.length).toBe(stockBefore);

    const carrying = applyBusinessEvent(before, { id: 'x', tMs: 0, type: 'place', palletId: 'pallet-1', slot: 'slot-b' });
    expect(carrying.changed).toBe(true);
    // 把第一托放到 B 位是合法落位：库存加 1，叉车继续前往取第二托
    expect(carrying.state.order.receivedPalletIds).toEqual(['pallet-1']);
    expect(carrying.state.forklift.status).toBe('going');
    expect(carrying.state.forklift.carriedPalletId).toBeNull();
  });

  it('收货位各最多一托', () => {
    const state = replay(EVENT_TABLE, 48_000);
    // 人为构造：B 位已有 PAL-02，货叉上有 PAL-01，尝试把 PAL-01 落位到 B 位
    const tampered: BusinessState = {
      ...state,
      forklift: { ...state.forklift, status: 'carrying', carriedPalletId: 'pallet-1' },
      pallets: {
        ...state.pallets,
        'pallet-1': { ...state.pallets['pallet-1'], location: 'fork' },
        'pallet-2': { ...state.pallets['pallet-2'], location: 'slot-b' },
      },
      order: { ...state.order, receivedPalletIds: ['pallet-2'] },
      truck: { ...state.truck, status: 'unloading' },
    };
    const result = applyBusinessEvent(tampered, { id: 'x', tMs: 0, type: 'place', palletId: 'pallet-1', slot: 'slot-b' });
    expect(result.changed).toBe(false);
  });
});
