import type { BizEvent } from '../domain/types';

// 事件时间表：开发和测试共用的预期结果。模拟时间到达或超过事件时刻时执行，
// 同一时刻的多个事件按表中顺序执行。

export const EVENT_TABLE: readonly BizEvent[] = [
  { id: 'start', tMs: 0, type: 'demo-start' },
  { id: 'enter', tMs: 3_000, type: 'truck-enter' },
  { id: 'reverse', tMs: 15_000, type: 'truck-reverse' },
  { id: 'docked', tMs: 28_000, type: 'truck-docked' },
  { id: 'depart', tMs: 30_000, type: 'forklift-depart' },
  { id: 'pick-1', tMs: 38_000, type: 'pick', palletId: 'pallet-1' },
  { id: 'place-1', tMs: 48_000, type: 'place', palletId: 'pallet-1', slot: 'slot-a' },
  { id: 'pick-2', tMs: 58_000, type: 'pick', palletId: 'pallet-2' },
  { id: 'place-2', tMs: 68_000, type: 'place', palletId: 'pallet-2', slot: 'slot-b' },
  { id: 'complete', tMs: 70_000, type: 'receiving-complete' },
  { id: 'standby', tMs: 78_000, type: 'forklift-standby' },
  { id: 'leave', tMs: 80_000, type: 'truck-leave' },
  { id: 'exit', tMs: 88_000, type: 'truck-exit' },
  { id: 'end', tMs: 90_000, type: 'demo-end' },
];

/** 时间轴五步的点亮时刻（毫秒） */
export const TIMELINE_STEPS = [
  { key: 'arrive', label: '到场', tMs: 3_000 },
  { key: 'dock', label: '靠台', tMs: 28_000 },
  { key: 'unload', label: '卸货', tMs: 38_000 },
  { key: 'received', label: '收货完成', tMs: 70_000 },
  { key: 'leave', label: '离场', tMs: 88_000 },
] as const;

export const DEMO_DURATION_MS = 90_000;
