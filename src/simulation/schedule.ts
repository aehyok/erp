import type { BizEvent, SiteId, TruckId } from '../domain/types';
import { SITE_IDS, forkliftId, orderIds, palletIdsOfOrder, slotIds, truckIds } from '../domain/types';

// 调度：每座仓库 3 辆车依次进场。时刻表由固定规则推算，不使用随机数。
// 到达间隔短于月台周转时间，所以后面的车会在大门外排队；放行还要等大门区域清空。

export const TIMING = {
  /** 三座仓库错开起步 */
  siteOffset: { a: 0, b: 10_000, c: 20_000 } as Record<SiteId, number>,
  /** 同一仓库相邻两辆车驶入道路的间隔 */
  headway: 45_000,
  /** 道路起点 → 大门外排队位 */
  driveIn: 5_000,
  /** 放行后：排队位 → 倒车起点 */
  enter: 10_000,
  /** 倒车靠台 */
  reverse: 13_000,
  /** 靠台后叉车出发 */
  forkliftDepart: 2_000,
  /** 出发后叉取第一托 */
  pick: 8_000,
  /** 每次搬运（叉取 → 落位，或落位 → 下一次叉取） */
  carry: 10_000,
  /** 第二托落位后：收货完成、叉车回到待命、卡车驶离、驶离到出园 */
  complete: 2_000,
  standby: 10_000,
  leave: 12_000,
  depart: 12_000,
  /** 前一辆车驶离后，大门区域和月台区域清空所需时间 */
  gateClear: 8_000,
  dockClear: 8_000,
  /** 演示在最后一辆车出园后 5 秒结束 */
  tail: 5_000,
} as const;

export interface TruckPlan {
  truckId: TruckId;
  siteId: SiteId;
  /** 第几辆（从 1 起） */
  index: number;
  /** 驶入道路 */
  appearMs: number;
  /** 到达大门外排队位 */
  holdMs: number;
  /** 放行入园 */
  goMs: number;
  /** 到达倒车起点，开始倒车 */
  reverseMs: number;
  /** 靠台完成 */
  dockMs: number;
  /** 叉车出发 */
  departMs: number;
  pick1Ms: number;
  place1Ms: number;
  pick2Ms: number;
  place2Ms: number;
  /** 收货完成 */
  completeMs: number;
  /** 叉车回到待命 */
  standbyMs: number;
  /** 卡车驶离月台 */
  leaveMs: number;
  /** 卡车出园 */
  exitMs: number;
}

function buildTruckPlan(siteId: SiteId, index: number, prev: TruckPlan | null): TruckPlan {
  const truckId = truckIds(siteId)[index];
  const appearMs = TIMING.siteOffset[siteId] + index * TIMING.headway;
  const holdMs = appearMs + TIMING.driveIn;
  // 放行条件：到达排队位；大门区域没有正在离场的车
  const goMs = Math.max(holdMs + 1_000, prev ? prev.leaveMs + TIMING.gateClear : 0);
  // 倒车条件：已驶入倒车起点；月台上的车已经离开
  const reverseMs = Math.max(goMs + TIMING.enter, prev ? prev.leaveMs + TIMING.dockClear : 0);
  const dockMs = reverseMs + TIMING.reverse;
  const departMs = dockMs + TIMING.forkliftDepart;
  const pick1Ms = departMs + TIMING.pick;
  const place1Ms = pick1Ms + TIMING.carry;
  const pick2Ms = place1Ms + TIMING.carry;
  const place2Ms = pick2Ms + TIMING.carry;
  return {
    truckId,
    siteId,
    index: index + 1,
    appearMs,
    holdMs,
    goMs,
    reverseMs,
    dockMs,
    departMs,
    pick1Ms,
    place1Ms,
    pick2Ms,
    place2Ms,
    completeMs: place2Ms + TIMING.complete,
    standbyMs: place2Ms + TIMING.standby,
    leaveMs: place2Ms + TIMING.leave,
    exitMs: place2Ms + TIMING.leave + TIMING.depart,
  };
}

function buildPlans(): { sites: Record<SiteId, readonly TruckPlan[]>; trucks: Record<TruckId, TruckPlan> } {
  const sites = {} as Record<SiteId, readonly TruckPlan[]>;
  const trucks = {} as Record<TruckId, TruckPlan>;
  for (const siteId of SITE_IDS) {
    const plans: TruckPlan[] = [];
    for (let i = 0; i < truckIds(siteId).length; i++) {
      const plan = buildTruckPlan(siteId, i, plans[i - 1] ?? null);
      plans.push(plan);
      trucks[plan.truckId] = plan;
    }
    sites[siteId] = plans;
  }
  return { sites, trucks };
}

const built = buildPlans();

/** 每座仓库的车辆时刻表，按进场顺序 */
export const SITE_PLANS: Record<SiteId, readonly TruckPlan[]> = built.sites;

/** 每辆车的时刻表 */
export const TRUCK_PLANS: Record<TruckId, TruckPlan> = built.trucks;

export function truckPlan(truckId: TruckId): TruckPlan {
  const plan: TruckPlan | undefined = TRUCK_PLANS[truckId];
  if (!plan) throw new Error(`没有卡车 ${truckId} 的时刻表`);
  return plan;
}

/** 卡车 k 的两个托盘落在哪两个收货位（从 0 起）：第 2k-2 和 2k-1 位 */
export function slotIndexesOfTruck(truckId: TruckId): [number, number] {
  const plan = truckPlan(truckId);
  return [(plan.index - 1) * 2, (plan.index - 1) * 2 + 1];
}

/** 演示总时长：最后一辆车出园后 5 秒 */
export const DEMO_DURATION_MS = Math.max(...Object.values(TRUCK_PLANS).map((p) => p.exitMs)) + TIMING.tail;

function eventsOfTruck(plan: TruckPlan): BizEvent[] {
  const { siteId, truckId, index } = plan;
  const [pallet1, pallet2] = palletIdsOfOrder(orderIds(siteId)[index - 1]);
  const [slot1, slot2] = slotIndexesOfTruck(truckId);
  const fl = forkliftId(siteId);
  const tag = truckId.slice(-2); // 例如 a1
  const site = { siteId };
  return [
    { id: `${tag}-enter`, tMs: plan.appearMs, type: 'truck-enter', ...site, truckId },
    { id: `${tag}-queue`, tMs: plan.holdMs, type: 'truck-queue', ...site, truckId },
    { id: `${tag}-go`, tMs: plan.goMs, type: 'truck-go', ...site, truckId },
    { id: `${tag}-reverse`, tMs: plan.reverseMs, type: 'truck-reverse', ...site, truckId },
    { id: `${tag}-docked`, tMs: plan.dockMs, type: 'truck-docked', ...site, truckId },
    { id: `${tag}-depart`, tMs: plan.departMs, type: 'forklift-depart', ...site, forkliftId: fl, truckId },
    { id: `${tag}-pick-1`, tMs: plan.pick1Ms, type: 'pick', ...site, forkliftId: fl, palletId: pallet1 },
    { id: `${tag}-place-1`, tMs: plan.place1Ms, type: 'place', ...site, forkliftId: fl, palletId: pallet1, slot: slotIds(siteId)[slot1] },
    { id: `${tag}-pick-2`, tMs: plan.pick2Ms, type: 'pick', ...site, forkliftId: fl, palletId: pallet2 },
    { id: `${tag}-place-2`, tMs: plan.place2Ms, type: 'place', ...site, forkliftId: fl, palletId: pallet2, slot: slotIds(siteId)[slot2] },
    { id: `${tag}-complete`, tMs: plan.completeMs, type: 'receiving-complete', ...site, truckId },
    { id: `${tag}-standby`, tMs: plan.standbyMs, type: 'forklift-standby', ...site, forkliftId: fl },
    { id: `${tag}-leave`, tMs: plan.leaveMs, type: 'truck-leave', ...site, truckId },
    { id: `${tag}-exit`, tMs: plan.exitMs, type: 'truck-exit', ...site, truckId },
  ];
}

// 事件时间表：开发和测试共用的预期结果。模拟时间到达或超过事件时刻时执行，
// 同一时刻的多个事件按表中顺序执行。
function buildEvents(): BizEvent[] {
  const events: BizEvent[] = [
    { id: 'start', tMs: 0, type: 'demo-start' },
    { id: 'end', tMs: DEMO_DURATION_MS, type: 'demo-end' },
  ];
  for (const siteId of SITE_IDS) {
    for (const plan of SITE_PLANS[siteId]) events.push(...eventsOfTruck(plan));
  }
  // 排序是稳定的：同一时刻的事件保持「按仓库、再按进场顺序」的排列
  return events.sort((a, b) => a.tMs - b.tMs);
}

export const EVENT_TABLE: readonly BizEvent[] = buildEvents();
