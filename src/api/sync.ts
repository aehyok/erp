import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { DemoStatus } from '../domain/types';
import type { ProcessedEventRecord } from '../simulation/engine';
import { engine } from '../simulation/engineInstance';
import { simStore } from '../stores/simStore';
import { ApiError, api } from './client';
import type { IncomingEvent } from './types';

// 数据同步：把模拟引擎处理的每个业务事件按顺序上报给后端，由后端校验并写入 SQLite。
// 模拟仍在浏览器里运行；后端不可用时演示照常进行，只是不落库。

export type SyncStatus = 'off' | 'connecting' | 'online' | 'offline' | 'error';

export interface SyncState {
  /** 是否启用同步（?sync=0 时关闭） */
  enabled: boolean;
  status: SyncStatus;
  /** 后端分配的运行编号 */
  runId: number | null;
  /** 已成功上报的事件数 */
  sent: number;
  /** 等待上报的事件数 */
  pending: number;
  /** 上报失败的批次数 */
  failed: number;
  lastError: string | null;
}

/** 等待上报的事件上限：超过后停止同步，避免无限积压 */
const MAX_PENDING = 512;
/** 一个请求最多携带的事件数 */
const MAX_BATCH = 50;

export const syncStore = createStore<SyncState>()(() => ({
  enabled: false,
  status: 'off',
  runId: null,
  sent: 0,
  pending: 0,
  failed: 0,
  lastError: null,
}));

export function useSyncStore<T>(selector: (state: SyncState) => T): T {
  return useStore(syncStore, selector);
}

function toIncoming(record: ProcessedEventRecord): IncomingEvent {
  const event: IncomingEvent = { eventId: record.eventId, type: record.type, simTimeMs: record.simTimeMs };
  if (record.siteId) event.siteId = record.siteId;
  if (record.truckId) event.truckId = record.truckId;
  if (record.forkliftId) event.forkliftId = record.forkliftId;
  if (record.palletId) event.palletId = record.palletId;
  if (record.slot) event.slot = record.slot;
  if (record.reattach) event.reattachDistance = record.reattach.distance;
  return event;
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

class SyncService {
  private active = false;
  /** 每次启动递增：异步任务完成时若已不是本次启动，直接丢弃结果 */
  private generation = 0;
  private runId: number | null = null;
  private queue: IncomingEvent[] = [];
  /** 串行执行的任务链，保证请求顺序与事件顺序一致 */
  private chain: Promise<void> = Promise.resolve();
  private unsubscribeEngine: (() => void) | null = null;
  private unsubscribeStore: (() => void) | null = null;

  /** 启动同步。地址带 ?sync=0 时不启动（测试默认关闭） */
  start(): void {
    if (this.active) return;
    this.active = true;
    this.generation += 1;
    const enabled = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('sync') !== '0';
    if (!enabled) {
      syncStore.setState({ enabled: false, status: 'off', runId: null, pending: 0, lastError: null });
      return;
    }
    syncStore.setState({ enabled: true, status: 'connecting', runId: null, sent: 0, pending: 0, failed: 0, lastError: null });
    this.unsubscribeEngine = engine.subscribe((record) => this.onEvent(record));
    this.unsubscribeStore = simStore.subscribe((state, prev) => this.onStatusChange(state.demoStatus, prev.demoStatus));
    this.enqueue(async () => {
      try {
        await api.health();
        syncStore.setState({ status: 'online', lastError: null });
      } catch (error) {
        syncStore.setState({ status: 'offline', lastError: describe(error) });
      }
    });
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    this.generation += 1;
    this.unsubscribeEngine?.();
    this.unsubscribeEngine = null;
    this.unsubscribeStore?.();
    this.unsubscribeStore = null;
    this.runId = null;
    this.queue = [];
    this.chain = Promise.resolve();
    syncStore.setState({ enabled: false, status: 'off', runId: null, pending: 0 });
  }

  private enqueue(task: () => Promise<void>): void {
    const generation = this.generation;
    this.chain = this.chain
      .then(() => (generation === this.generation ? task() : undefined))
      .catch((error: unknown) => {
        if (generation === this.generation) this.fail(error);
      });
  }

  private fail(error: unknown): void {
    const offline = error instanceof ApiError && error.status === 0;
    syncStore.setState((s) => ({
      status: offline ? 'offline' : 'error',
      failed: s.failed + 1,
      lastError: describe(error),
    }));
  }

  private onStatusChange(status: DemoStatus, prev: DemoStatus): void {
    if (status === prev) return;
    if (status === 'running' && prev === 'idle') {
      // 新一轮演示：先在后台创建运行记录，再上报本轮事件
      this.enqueue(async () => {
        try {
          const { runId } = await api.startRun();
          this.runId = runId;
          syncStore.setState({ runId, status: 'online', sent: 0, failed: 0, lastError: null });
          await this.drain();
        } catch (error) {
          this.runId = null;
          this.fail(error);
        }
      });
      return;
    }
    if (status === 'idle' && this.runId !== null) {
      // 重置：通知后台把这次运行标记为已重置
      const runId = this.runId;
      this.runId = null;
      this.queue = [];
      syncStore.setState({ runId: null, pending: 0 });
      this.enqueue(async () => {
        try {
          await api.resetRun(runId);
        } catch (error) {
          this.fail(error);
        }
      });
    }
  }

  private onEvent(record: ProcessedEventRecord): void {
    const { status } = syncStore.getState();
    // 后端不可用或已出错：不再积压事件，演示照常运行
    if (status === 'offline' || status === 'error') return;
    if (this.queue.length >= MAX_PENDING) {
      this.fail(new Error('待上报事件过多，已停止同步'));
      return;
    }
    this.queue.push(toIncoming(record));
    syncStore.setState({ pending: this.queue.length });
    this.enqueue(() => this.drain());
  }

  private async drain(): Promise<void> {
    const runId = this.runId;
    if (runId === null || this.queue.length === 0) return;
    const batch = this.queue.splice(0, MAX_BATCH);
    syncStore.setState({ pending: this.queue.length });
    try {
      await api.postEvents(runId, batch);
      syncStore.setState((s) => ({ sent: s.sent + batch.length, status: 'online', lastError: null }));
    } catch (error) {
      // 上报失败：后端状态可能已与前端不一致，不再积压后续事件
      this.queue = [];
      syncStore.setState({ pending: 0 });
      this.fail(error);
    }
  }
}

export const sync = new SyncService();
