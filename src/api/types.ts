import type {
  BizEventType,
  BusinessState,
  ForkliftId,
  PalletId,
  ReceivingSlotId,
  SiteId,
  TruckId,
} from '../domain/types';

// 接口契约：前端客户端和后端共用这一份类型。

/** 前端上报的事件 */
export interface IncomingEvent {
  eventId: string;
  type: BizEventType;
  simTimeMs: number;
  /** 事件所属仓库；演示起止事件没有 */
  siteId?: SiteId;
  truckId?: TruckId;
  forkliftId?: ForkliftId;
  palletId?: PalletId;
  slot?: ReceivingSlotId;
  /** 换挂对准误差（米），由前端场景测得，仅作记录 */
  reattachDistance?: number;
}

export type ApplyStatus = 'applied' | 'unchanged' | 'duplicate';

export interface AppliedEventResult {
  eventId: string;
  status: ApplyStatus;
  reason: string | null;
}

export type RunStatus = 'running' | 'completed' | 'reset';

export interface RunRecord {
  id: number;
  startedAt: string;
  endedAt: string | null;
  status: RunStatus;
  simTimeMs: number;
  stockStart: number;
  stockEnd: number | null;
  eventCount: number;
}

export interface EventRecord {
  id: number;
  runId: number;
  seq: number;
  eventId: string;
  type: string;
  simTimeMs: number;
  siteId: SiteId | null;
  truckId: TruckId | null;
  forkliftId: ForkliftId | null;
  palletId: PalletId | null;
  slot: ReceivingSlotId | null;
  changed: boolean;
  reason: string | null;
  payload: unknown;
  recordedAt: string;
}

export interface LedgerRecord {
  id: number;
  runId: number;
  eventId: string;
  simTimeMs: number;
  warehouseId: string;
  orderId: string;
  palletId: string;
  stockBefore: number;
  stockAfter: number;
  recordedAt: string;
}

export interface Kpis {
  stock: number;
  vehiclesOnSite: number;
  occupiedDocks: number;
  todayInbound: number;
}

export interface HealthResponse {
  ok: true;
  runs: number;
  events: number;
  ledger: number;
}

export interface StateResponse {
  state: BusinessState;
  kpis: Kpis;
}

export interface StartRunResponse {
  runId: number;
  state: BusinessState;
}

export interface PostEventsResponse {
  results: AppliedEventResult[];
  state: BusinessState;
}

export interface ResetRunResponse {
  run: RunRecord;
  state: BusinessState;
}

export interface RunsResponse {
  runs: RunRecord[];
}

export interface EventsResponse {
  events: EventRecord[];
}

export interface LedgerResponse {
  ledger: LedgerRecord[];
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}
