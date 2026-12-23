import { describe, expect, it } from 'vitest';
import {
  applyBusinessEvent,
  currentOrder,
  currentTruck,
  occupiedDocks,
  stock,
  stockTotal,
  todayInbound,
  vehiclesOnSite,
} from '../../src/domain/inbound';
import { checkInvariants } from '../../src/domain/invariants';
import { createInitialBusiness } from '../../src/simulation/initialData';
import { EVENT_TABLE, SITE_PLANS } from '../../src/simulation/schedule';
import { SITE_IDS, palletIds, truckIds } from '../../src/domain/types';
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
  it('初始状态：三座仓库，每座 3 辆车、3 张入库单、6 个托盘，库存合计 360', () => {
    const state = createInitialBusiness();
    expect(checkInvariants(state)).toEqual([]);
    for (const siteId of SITE_IDS) {
      const site = state.sites[siteId];
      expect(Object.values(site.trucks).map((t) => t.status)).toEqual(['scheduled', 'scheduled', 'scheduled']);
      expect(Object.values(site.orders).map((o) => o.status)).toEqual(['pending', 'pending', 'pending']);
      expect(Object.values(site.pallets).map((p) => p.location)).toHaveLength(6);
      expect(Object.values(site.pallets).every((p) => p.location === 'truck')).toBe(true);
      expect(Object.values(site.docks).map((d) => d.status)).toEqual(['free', 'free']);
      expect(stock(site)).toBe(120);
    }
    expect(stockTotal(state)).toBe(360);
    expect(vehiclesOnSite(state)).toBe(0);
    expect(occupiedDocks(state)).toBe(0);
    expect(todayInbound(state)).toBe(0);
    // 业务编号由对象编号推出
    expect(state.sites.b.trucks['truck-b2'].code).toBe('TRK-B02');
    expect(state.sites.c.pallets['pallet-c6'].code).toBe('PAL-C06');
    expect(state.sites.a.warehouse.code).toBe('WH-A');
    expect(state.sites.a.forklift.code).toBe('FL-A');
  });

  it('完整事件序列的每一步都满足不变量', () => {
    let state = createInitialBusiness();
    for (const event of EVENT_TABLE) {
      const result = applyBusinessEvent(state, event);
      if (result.changed) state = result.state;
      expect(checkInvariants(state), `事件 ${event.id}`).toEqual([]);
    }
  });

  it('只有落位事件改变库存：18 托各加 1，库存 360 → 378', () => {
    const changes: { id: string; stock: number }[] = [];
    let state = createInitialBusiness();
    let prev = stockTotal(state);
    for (const event of EVENT_TABLE) {
      state = applyBusinessEvent(state, event).state;
      const now = stockTotal(state);
      if (now !== prev) {
        expect(event.type, `事件 ${event.id} 改变了库存`).toBe('place');
        changes.push({ id: event.id, stock: now });
        prev = now;
      }
    }
    expect(changes).toHaveLength(18);
    expect(stockTotal(state)).toBe(378);
    expect(todayInbound(state)).toBe(18);
    for (const siteId of SITE_IDS) expect(stock(state.sites[siteId])).toBe(126);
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
      { from: 0, event: ev('a1-pick-1'), why: '叉车未出发时叉取' },
      { from: 0, event: ev('a1-place-1'), why: '未叉取直接落位' },
      { from: 0, event: ev('a1-docked'), why: '未到倒车起点就靠台' },
      { from: 0, event: ev('a1-complete'), why: '未收货就完成' },
      { from: 0, event: ev('a1-leave'), why: '未卸完就驶离' },
      { from: 0, event: ev('a1-exit'), why: '未驶离就出园' },
      { from: 0, event: ev('a1-standby'), why: '未返回就待命' },
      { from: 0, event: ev('a1-go'), why: '未到排队位就放行' },
      { from: 0, event: ev('a1-reverse'), why: '未放行就开始倒车' },
      { from: 0, event: ev('a2-docked'), why: '第二辆车未放行就靠台' },
      { from: 49_000, event: ev('a1-pick-1'), why: '托盘不在车厢时叉取' },
      { from: 39_000, event: ev('a1-pick-2'), why: '货叉已有托盘时再叉取' },
      { from: 49_000, event: ev('a1-place-1'), why: '托盘已落位后重复落位' },
      { from: 49_000, event: ev('a1-place-2'), why: '货叉为空时落位第二托' },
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

  it('事件指向的实体不属于所说的仓库时不生效', () => {
    const state = createInitialBusiness();
    const wrongTruck = applyBusinessEvent(state, { id: 'x', tMs: 0, type: 'truck-enter', siteId: 'a', truckId: 'truck-b1' });
    expect(wrongTruck.changed).toBe(false);
    expect(wrongTruck.reason).toBe('事件与仓库不一致');
    const wrongSlot = applyBusinessEvent(state, { id: 'x', tMs: 0, type: 'place', siteId: 'a', forkliftId: 'forklift-a', palletId: 'pallet-a1', slot: 'slot-b1' });
    expect(wrongSlot.changed).toBe(false);
    const wrongForklift = applyBusinessEvent(state, { id: 'x', tMs: 0, type: 'forklift-depart', siteId: 'a', forkliftId: 'forklift-b', truckId: 'truck-a1' });
    expect(wrongForklift.changed).toBe(false);
  });

  it('收货位各最多一托', () => {
    const state = replay(EVENT_TABLE, 49_000);
    // 人为构造：2 号收货位已有 PAL-A02，货叉上有 PAL-A01，尝试把 PAL-A01 落位到 2 号位
    const site = state.sites.a;
    const tampered: BusinessState = {
      sites: {
        ...state.sites,
        a: {
          ...site,
          forklift: { ...site.forklift, status: 'carrying', carriedPalletId: 'pallet-a1' },
          pallets: {
            ...site.pallets,
            'pallet-a1': { ...site.pallets['pallet-a1'], location: 'fork' },
            'pallet-a2': { ...site.pallets['pallet-a2'], location: 'slot-a2' },
          },
          orders: { ...site.orders, 'IN-A01': { ...site.orders['IN-A01'], receivedPalletIds: ['pallet-a2'] } },
        },
      },
    };
    const result = applyBusinessEvent(tampered, { id: 'x', tMs: 0, type: 'place', siteId: 'a', forkliftId: 'forklift-a', palletId: 'pallet-a1', slot: 'slot-a2' });
    expect(result.changed).toBe(false);
  });

  it('月台未空闲时不能放行', () => {
    const state = replay(EVENT_TABLE, 60_000); // A 仓 1 号车卸货中，2 号车在排队
    const site = state.sites.a;
    expect(site.trucks['truck-a2'].status).toBe('queued');
    expect(site.docks['dock-a1'].status).toBe('occupied');
    // 让 1 号车提前驶离：月台仍被占用（人为改状态），2 号车放行应被拒绝
    const tampered: BusinessState = {
      sites: { ...state.sites, a: { ...site, trucks: { ...site.trucks, 'truck-a1': { ...site.trucks['truck-a1'], status: 'unloaded' } } } },
    };
    const result = applyBusinessEvent(tampered, ev('a2-go'));
    expect(result.changed).toBe(false);
    expect(result.reason).toContain('未空闲');
  });

  it('持续车流：后车在前车卸货期间排队，前车驶离后放行', () => {
    const [a1, a2, a3] = SITE_PLANS.a;
    expect(a2.appearMs).toBeLessThan(a1.leaveMs);
    expect(a3.appearMs).toBeLessThan(a2.leaveMs);

    const during = replay(EVENT_TABLE, a1.pick2Ms).sites.a;
    expect(during.trucks['truck-a1'].status).toBe('unloading');
    expect(during.trucks['truck-a2'].status).toBe('queued');
    expect(during.trucks['truck-a3'].status).toBe('scheduled');
    expect(currentTruck(during)?.id).toBe('truck-a1');
    expect(currentOrder(during).id).toBe('IN-A01');

    const afterLeave = replay(EVENT_TABLE, a1.leaveMs).sites.a;
    expect(afterLeave.trucks['truck-a1'].status).toBe('leaving');
    expect(afterLeave.docks['dock-a1'].status).toBe('free');

    const second = replay(EVENT_TABLE, a2.dockMs).sites.a;
    expect(second.trucks['truck-a2'].status).toBe('unloading');
    expect(second.trucks['truck-a3'].status).toBe('queued');
    expect(currentTruck(second)?.id).toBe('truck-a2');
    expect(currentOrder(second).id).toBe('IN-A02');
    // 第一辆车的两托留在 1、2 号收货位
    expect(second.pallets['pallet-a1'].location).toBe('slot-a1');
    expect(second.pallets['pallet-a2'].location).toBe('slot-a2');
  });

  it('同一时刻最多一辆车在月台作业', () => {
    let state = createInitialBusiness();
    for (const event of EVENT_TABLE) {
      state = applyBusinessEvent(state, event).state;
      for (const siteId of SITE_IDS) {
        const active = truckIds(siteId).filter((id) => ['entering', 'reversing', 'unloading', 'unloaded'].includes(state.sites[siteId].trucks[id].status));
        expect(active.length, `${event.id} 时 ${siteId} 仓`).toBeLessThanOrEqual(1);
      }
    }
    // 18 个托盘全部落在 18 个不同的收货位
    const placed = SITE_IDS.flatMap((s) => palletIds(s).map((id) => state.sites[s].pallets[id].location));
    expect(new Set(placed).size).toBe(18);
  });
});
