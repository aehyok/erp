import type {
  BusinessState,
  BizEvent,
  DemoStatus,
  ForkliftId,
  PalletId,
  ReceivingSlotId,
  SiteId,
  TruckId,
} from '../domain/types';
import { applyBusinessEvent } from '../domain/inbound';
import { checkInvariants } from '../domain/invariants';
import { EVENT_TABLE } from './schedule';
import { createInitialBusiness } from './initialData';

// 模拟时钟与事件处理。业务时间只由这里推进；物体位置由 WorldPort.setTime 按时间算出。

/** 每帧最多推进 100 毫秒 */
export const MAX_FRAME_MS = 100;
/** 换挂对准误差上限：1 厘米 */
export const ANCHOR_TOLERANCE_M = 0.01;
/** 状态仓库每秒同步 4 次连续字段 */
export const STORE_SYNC_MS = 250;

/** 挂点：按实体区分——某台叉车的货叉、某辆卡车车厢里的第 n 个货位、某个收货位 */
export type AnchorId = `fork:${ForkliftId}` | `truck-slot:${TruckId}:${1 | 2}` | `slot:${ReceivingSlotId}`;

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface QuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface TransformSnapshot {
  position: Vec3Like;
  quaternion: QuatLike;
  scale: Vec3Like;
}

export interface ReattachRecord {
  eventId: string;
  simTimeMs: number;
  palletId: PalletId;
  target: AnchorId;
  /** 换挂前托盘挂点与目标挂点的世界位置距离（米） */
  distance: number;
  withinTolerance: boolean;
  palletAnchorBefore: TransformSnapshot;
  palletAnchorAfter: TransformSnapshot;
  targetAnchor: TransformSnapshot;
  /** 换挂后托盘挂点的世界位置、朝向和缩放均未改变 */
  preserved: boolean;
  ok: boolean;
}

export interface ProcessedEventRecord {
  order: number;
  eventId: string;
  type: BizEvent['type'];
  simTimeMs: number;
  changed: boolean;
  reason: string | null;
  reattach: ReattachRecord | null;
  violations: string[];
  /** 事件所属仓库；演示起止事件没有 */
  siteId?: SiteId;
  truckId?: TruckId;
  forkliftId?: ForkliftId;
  /** 叉取和落位事件涉及的托盘 */
  palletId?: PalletId;
  /** 落位事件的目标收货位 */
  slot?: ReceivingSlotId;
}

export interface WorldPort {
  /** 按给定模拟时间更新物体位置、朝向和世界矩阵 */
  setTime(tMs: number): void;
  /** 检查对准并把托盘换挂到目标挂点 */
  reattach(palletId: PalletId, target: AnchorId, ctx: { eventId: string; simTimeMs: number }): ReattachRecord;
  reset(): void;
}

export interface EngineStorePort {
  getState(): { business: BusinessState; demoStatus: DemoStatus };
  setBusiness(business: BusinessState): void;
  setSimTime(tMs: number): void;
  setDemoStatus(status: DemoStatus): void;
}

export interface EngineHooks {
  onEvent?(record: ProcessedEventRecord): void;
  onPalletPicked?(palletId: PalletId): void;
  onTruckRemoved?(truckId: TruckId): void;
  onReset?(): void;
  onDefect?(record: ProcessedEventRecord): void;
}

/** 事件订阅者：每个已处理事件调用一次 */
export type EngineListener = (record: ProcessedEventRecord) => void;

const IS_PROD = import.meta.env?.PROD === true;

export class SimulationEngine {
  /** 当前模拟时间（毫秒） */
  timeMs = 0;
  /** 已处理事件日志，按处理顺序 */
  readonly log: ProcessedEventRecord[] = [];
  hooks: EngineHooks = {};
  /** 开发和测试构建：不变量或对准检查失败时抛出错误 */
  strict = !IS_PROD;
  /** 事件订阅者：与 hooks 互不影响，可在运行中随时订阅和取消 */
  private readonly listeners = new Set<EngineListener>();

  private nextIndex = 0;
  private store: EngineStorePort | null = null;
  private world: WorldPort | null = null;
  private hidden = false;
  private resumePending = false;

  bind(store: EngineStorePort, world: WorldPort | null = null): void {
    this.store = store;
    this.world = world;
  }

  /** 订阅已处理的事件。返回取消订阅函数 */
  subscribe(listener: EngineListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** 登记场景世界。演示中途重新加载场景时，新世界的托盘都在车厢里：按已发生的换挂逐次重放，恢复到当前位置 */
  setWorld(world: WorldPort | null): void {
    this.world = world;
    if (!world) return;
    for (const { eventId, simTimeMs, reattach } of this.log) {
      if (!reattach) continue;
      world.setTime(simTimeMs);
      world.reattach(reattach.palletId, reattach.target, { eventId, simTimeMs });
    }
    world.setTime(this.timeMs);
  }

  get isHidden(): boolean {
    return this.hidden;
  }

  /** 点击「开始演示」：进入运行状态并立即执行 0 秒事件 */
  start(): boolean {
    const store = this.store;
    if (!store || store.getState().demoStatus !== 'idle') return false;
    store.setDemoStatus('running');
    this.runDueEvents();
    return true;
  }

  /**
   * 渲染循环每帧调用：按帧间隔推进模拟时间。
   * 后台冻结、恢复首帧记 0、暂停不推进、单帧上限 100 毫秒。返回实际推进的毫秒数。
   */
  frameStep(deltaMs: number): number {
    if (this.hidden) return 0;
    if (this.resumePending) {
      this.resumePending = false;
      return 0;
    }
    const store = this.store;
    if (!store || store.getState().demoStatus !== 'running') return 0;
    const delta = Math.min(Math.max(deltaMs, 0), MAX_FRAME_MS);
    this.advanceInternal(delta);
    return delta;
  }

  /** 页面可见性变化：切到后台冻结业务时间，切回前台后的第一帧增量记为 0 */
  setPageHidden(hidden: boolean): void {
    if (hidden === this.hidden) return;
    this.hidden = hidden;
    if (!hidden) this.resumePending = true;
  }

  /** 直接推进到指定模拟时刻（测试接口用，不受单帧上限约束） */
  advanceTo(targetMs: number): void {
    const store = this.store;
    if (!store || store.getState().demoStatus !== 'running') return;
    const delta = Math.max(0, targetMs - this.timeMs);
    this.advanceInternal(delta);
  }

  /** 把精确的模拟时间同步到状态仓库（暂停时调用） */
  syncTime(): void {
    this.store?.setSimTime(this.timeMs);
  }

  /** 重置：时间、事件、状态和场景全部回到初始。可重复调用，结果一致 */
  reset(): void {
    const store = this.store;
    this.timeMs = 0;
    this.nextIndex = 0;
    this.log.length = 0;
    this.hidden = false;
    this.resumePending = false;
    this.hooks.onReset?.();
    if (store) {
      store.setBusiness(createInitialBusiness());
      store.setSimTime(0);
      store.setDemoStatus('idle');
    }
    // 业务状态先回到初始，场景再按初始状态恢复
    this.world?.reset();
  }

  /** 供单元测试直接注入事件：重复事件和非法事件不应改变业务状态 */
  injectEvent(event: BizEvent): ProcessedEventRecord {
    return this.fire(event);
  }

  private advanceInternal(remaining: number): void {
    const store = this.store;
    if (!store) return;
    // 剩余时间为 0 时仍要处理同一时刻的后续事件，所以循环条件只看运行状态
    while (store.getState().demoStatus === 'running') {
      const next = EVENT_TABLE[this.nextIndex];
      if (!next) {
        this.setTime(this.timeMs + remaining);
        remaining = 0;
        break;
      }
      const gap = Math.max(0, next.tMs - this.timeMs);
      if (gap > remaining) {
        this.setTime(this.timeMs + remaining);
        remaining = 0;
        break;
      }
      // 先推进到事件的精确时刻并更新世界矩阵，再处理该时刻的事件
      this.setTime(next.tMs);
      remaining -= gap;
      this.fire(next);
    }
  }

  private runDueEvents(): void {
    while (this.nextIndex < EVENT_TABLE.length && EVENT_TABLE[this.nextIndex].tMs <= this.timeMs) {
      this.fire(EVENT_TABLE[this.nextIndex]);
    }
  }

  private setTime(tMs: number): void {
    const prev = this.timeMs;
    this.timeMs = tMs;
    this.world?.setTime(tMs);
    if (Math.floor(tMs / STORE_SYNC_MS) !== Math.floor(prev / STORE_SYNC_MS)) {
      this.store?.setSimTime(tMs);
    }
  }

  private fire(event: BizEvent): ProcessedEventRecord {
    const store = this.store;
    if (!store) throw new Error('引擎尚未绑定状态仓库');
    const result = applyBusinessEvent(store.getState().business, event);
    if (result.changed) store.setBusiness(result.state);
    // 事件发生时同步更新连续字段
    store.setSimTime(this.timeMs);

    let reattach: ReattachRecord | null = null;
    if (result.changed && (event.type === 'pick' || event.type === 'place')) {
      if (!this.world) throw new Error(`事件 ${event.id} 需要场景世界才能换挂`);
      const target: AnchorId = event.type === 'pick' ? `fork:${event.forkliftId}` : `slot:${event.slot}`;
      reattach = this.world.reattach(event.palletId, target, {
        eventId: event.id,
        simTimeMs: this.timeMs,
      });
    }

    const violations = checkInvariants(result.state);
    const record: ProcessedEventRecord = {
      order: this.log.length,
      eventId: event.id,
      type: event.type,
      simTimeMs: this.timeMs,
      changed: result.changed,
      reason: result.reason,
      reattach,
      violations,
      ...(event.type === 'demo-start' || event.type === 'demo-end' ? {} : { siteId: event.siteId }),
      ...('truckId' in event ? { truckId: event.truckId } : {}),
      ...('forkliftId' in event ? { forkliftId: event.forkliftId } : {}),
      ...(event.type === 'pick' || event.type === 'place' ? { palletId: event.palletId } : {}),
      ...(event.type === 'place' ? { slot: event.slot } : {}),
    };
    this.log.push(record);
    if (event === EVENT_TABLE[this.nextIndex]) this.nextIndex++;

    if (event.type === 'demo-end') store.setDemoStatus('ended');
    if (result.changed) {
      if (event.type === 'pick') this.hooks.onPalletPicked?.(event.palletId);
      if (event.type === 'truck-exit') this.hooks.onTruckRemoved?.(event.truckId);
    }
    this.hooks.onEvent?.(record);
    for (const listener of this.listeners) {
      try {
        listener(record);
      } catch (error) {
        console.error('[模拟引擎] 事件订阅者抛出错误', error);
      }
    }

    if (violations.length > 0 || (reattach && !reattach.ok)) {
      this.reportDefect(record);
    }
    return record;
  }

  private reportDefect(record: ProcessedEventRecord): void {
    const parts: string[] = [];
    if (record.violations.length > 0) parts.push(`不变量违反：${record.violations.join('；')}`);
    if (record.reattach && !record.reattach.withinTolerance) {
      parts.push(
        `换挂对准误差 ${record.reattach.distance.toFixed(4)} 米，超过 ${ANCHOR_TOLERANCE_M} 米` +
          `（事件 ${record.eventId}，模拟时刻 ${record.simTimeMs} 毫秒）`,
      );
    }
    if (record.reattach && !record.reattach.preserved) {
      parts.push(`换挂后托盘挂点世界变换发生变化（事件 ${record.eventId}）`);
    }
    const message = parts.join(' | ');
    this.hooks.onDefect?.(record);
    if (this.strict) throw new Error(`模拟缺陷：${message}`);
    console.warn(`[模拟缺陷] ${message}`);
  }
}
