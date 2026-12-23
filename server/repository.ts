import type { DatabaseSync } from 'node:sqlite';
import { applyBusinessEvent, stock } from '../src/domain/inbound.ts';
import { checkInvariants } from '../src/domain/invariants.ts';
import type { BizEvent, BizEventType, BusinessState, PalletId, ReceivingSlotId } from '../src/domain/types.ts';
import { PALLET_IDS } from '../src/domain/types.ts';
import type {
  AppliedEventResult,
  EventRecord,
  IncomingEvent,
  LedgerRecord,
  RunRecord,
  RunStatus,
} from '../src/api/types.ts';
import { createInitialBusiness } from '../src/simulation/initialData.ts';
import { readBusinessState, withTransaction, writeBusinessState } from './stateStore.ts';

// 仓储层：业务状态的读写、演示运行记录、事件日志和库存流水。
// 后端不信任前端传来的状态：每个事件都用同一份业务规则在本库状态上推演，再决定是否落库。

// 接口契约在 src/api/types.ts，前后端共用
export type {
  AppliedEventResult,
  ApplyStatus,
  EventRecord,
  IncomingEvent,
  LedgerRecord,
  RunRecord,
  RunStatus,
} from '../src/api/types.ts';

/** 带 HTTP 状态码的业务错误，由接口层转成响应 */
export class RepositoryError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'RepositoryError';
  }
}

const EVENT_TYPES: readonly BizEventType[] = [
  'demo-start',
  'truck-enter',
  'truck-reverse',
  'truck-docked',
  'forklift-depart',
  'pick',
  'place',
  'receiving-complete',
  'forklift-standby',
  'truck-leave',
  'truck-exit',
  'demo-end',
];

const SLOTS: readonly ReceivingSlotId[] = ['slot-a', 'slot-b'];

function isPalletId(value: unknown): value is PalletId {
  return typeof value === 'string' && (PALLET_IDS as readonly string[]).includes(value);
}

function isSlot(value: unknown): value is ReceivingSlotId {
  return typeof value === 'string' && (SLOTS as readonly string[]).includes(value);
}

/** 校验并转换成领域事件；不合法时抛出 400 */
function toBizEvent(ev: IncomingEvent): BizEvent {
  if (typeof ev.eventId !== 'string' || ev.eventId.length === 0 || ev.eventId.length > 64) {
    throw new RepositoryError(400, 'eventId 无效');
  }
  if (!EVENT_TYPES.includes(ev.type)) throw new RepositoryError(400, `未知事件类型 ${String(ev.type)}`);
  if (typeof ev.simTimeMs !== 'number' || !Number.isFinite(ev.simTimeMs) || ev.simTimeMs < 0) {
    throw new RepositoryError(400, 'simTimeMs 无效');
  }
  const base = { id: ev.eventId, tMs: ev.simTimeMs };
  switch (ev.type) {
    case 'pick':
      if (!isPalletId(ev.palletId)) throw new RepositoryError(400, 'pick 事件缺少有效的 palletId');
      return { ...base, type: 'pick', palletId: ev.palletId };
    case 'place':
      if (!isPalletId(ev.palletId) || !isSlot(ev.slot)) {
        throw new RepositoryError(400, 'place 事件缺少有效的 palletId 或 slot');
      }
      return { ...base, type: 'place', palletId: ev.palletId, slot: ev.slot };
    default:
      return { ...base, type: ev.type } as BizEvent;
  }
}

interface RunRow {
  id: number;
  started_at: string;
  ended_at: string | null;
  status: string;
  sim_time_ms: number;
  stock_start: number;
  stock_end: number | null;
  event_count: number;
}

interface EventRow {
  id: number;
  run_id: number;
  seq: number;
  event_id: string;
  type: string;
  sim_time_ms: number;
  changed: number;
  reason: string | null;
  payload: string | null;
  recorded_at: string;
}

interface LedgerRow {
  id: number;
  run_id: number;
  event_id: string;
  sim_time_ms: number;
  order_id: string;
  pallet_id: string;
  stock_before: number;
  stock_after: number;
  recorded_at: string;
}

function toRun(row: RunRow): RunRecord {
  return {
    id: row.id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    status: row.status as RunStatus,
    simTimeMs: row.sim_time_ms,
    stockStart: row.stock_start,
    stockEnd: row.stock_end,
    eventCount: row.event_count,
  };
}

function toEvent(row: EventRow): EventRecord {
  let payload: unknown = null;
  if (row.payload !== null) {
    try {
      payload = JSON.parse(row.payload);
    } catch {
      payload = row.payload;
    }
  }
  return {
    id: row.id,
    runId: row.run_id,
    seq: row.seq,
    eventId: row.event_id,
    type: row.type,
    simTimeMs: row.sim_time_ms,
    changed: row.changed === 1,
    reason: row.reason,
    payload,
    recordedAt: row.recorded_at,
  };
}

function toLedger(row: LedgerRow): LedgerRecord {
  return {
    id: row.id,
    runId: row.run_id,
    eventId: row.event_id,
    simTimeMs: row.sim_time_ms,
    orderId: row.order_id,
    palletId: row.pallet_id,
    stockBefore: row.stock_before,
    stockAfter: row.stock_after,
    recordedAt: row.recorded_at,
  };
}

const RUN_SELECT =
  'SELECT r.id, r.started_at, r.ended_at, r.status, r.sim_time_ms, r.stock_start, r.stock_end, ' +
  '(SELECT COUNT(*) FROM events e WHERE e.run_id = r.id) AS event_count FROM runs r';

export class WarehouseRepository {
  constructor(private readonly db: DatabaseSync) {}

  /** 当前业务状态 */
  getState(): BusinessState {
    return readBusinessState(this.db);
  }

  /** 开始一次演示：状态回到初始，新建运行记录 */
  startRun(now: string = new Date().toISOString()): { runId: number; state: BusinessState } {
    return withTransaction(this.db, () => {
      // 之前的运行如果还停在「运行中」（例如页面中途刷新），标记为已重置
      this.db.prepare("UPDATE runs SET status = 'reset', ended_at = ? WHERE status = 'running'").run(now);
      const state = createInitialBusiness();
      writeBusinessState(this.db, state);
      const result = this.db
        .prepare("INSERT INTO runs (started_at, status, sim_time_ms, stock_start) VALUES (?, 'running', 0, ?)")
        .run(now, stock(state));
      return { runId: Number(result.lastInsertRowid), state };
    });
  }

  /**
   * 按顺序应用一批事件（一个事务）。同一运行内重复上报的事件直接跳过；
   * 非法状态转换不改变状态，但会记入事件日志。
   */
  applyEvents(
    runId: number,
    events: IncomingEvent[],
    now: string = new Date().toISOString(),
  ): { results: AppliedEventResult[]; state: BusinessState } {
    return withTransaction(this.db, () => {
      const run = this.getRun(runId);
      if (!run) throw new RepositoryError(404, `没有运行记录 ${runId}`);
      if (run.status !== 'running') throw new RepositoryError(409, `运行 ${runId} 已${run.status === 'completed' ? '完成' : '重置'}，不再接受事件`);

      let state = readBusinessState(this.db);
      let seq = run.eventCount;
      let simTimeMs = run.simTimeMs;
      const results: AppliedEventResult[] = [];

      const exists = this.db.prepare('SELECT 1 FROM events WHERE run_id = ? AND event_id = ?');
      const insertEvent = this.db.prepare(
        'INSERT INTO events (run_id, seq, event_id, type, sim_time_ms, changed, reason, payload, recorded_at) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      const insertLedger = this.db.prepare(
        'INSERT OR IGNORE INTO inventory_ledger ' +
          '(run_id, event_id, sim_time_ms, order_id, pallet_id, stock_before, stock_after, recorded_at) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      );

      for (const incoming of events) {
        const biz = toBizEvent(incoming);
        if (exists.get(runId, biz.id)) {
          results.push({ eventId: biz.id, status: 'duplicate', reason: null });
          continue;
        }
        const before = stock(state);
        const result = applyBusinessEvent(state, biz);
        state = result.state;
        if (result.changed) writeBusinessState(this.db, state);

        if (result.changed && biz.type === 'place') {
          insertLedger.run(runId, biz.id, biz.tMs, state.order.id, biz.palletId, before, stock(state), now);
        }

        seq += 1;
        simTimeMs = Math.max(simTimeMs, biz.tMs);
        const payload: Record<string, unknown> = {};
        if (biz.type === 'pick' || biz.type === 'place') {
          payload.palletId = biz.palletId;
          if (biz.type === 'place') payload.slot = biz.slot;
          if (typeof incoming.reattachDistance === 'number' && Number.isFinite(incoming.reattachDistance)) {
            payload.reattachDistance = incoming.reattachDistance;
          }
        }
        insertEvent.run(
          runId,
          seq,
          biz.id,
          biz.type,
          biz.tMs,
          result.changed ? 1 : 0,
          result.reason,
          Object.keys(payload).length > 0 ? JSON.stringify(payload) : null,
          now,
        );
        results.push({ eventId: biz.id, status: result.changed ? 'applied' : 'unchanged', reason: result.reason });

        if (biz.type === 'demo-end') {
          this.db
            .prepare("UPDATE runs SET status = 'completed', ended_at = ?, sim_time_ms = ?, stock_end = ? WHERE id = ?")
            .run(now, simTimeMs, stock(state), runId);
        }
      }

      if (seq !== run.eventCount) {
        this.db.prepare('UPDATE runs SET sim_time_ms = ? WHERE id = ? AND status = ?').run(simTimeMs, runId, 'running');
      }

      const violations = checkInvariants(state);
      if (violations.length > 0) {
        throw new RepositoryError(500, `不变量违反：${violations.join('；')}`);
      }
      return { results, state };
    });
  }

  /** 重置：运行标记为已重置，业务状态回到初始 */
  resetRun(runId: number, now: string = new Date().toISOString()): RunRecord | null {
    return withTransaction(this.db, () => {
      const run = this.getRun(runId);
      if (!run) return null;
      if (run.status === 'running') {
        this.db.prepare("UPDATE runs SET status = 'reset', ended_at = ? WHERE id = ?").run(now, runId);
        writeBusinessState(this.db, createInitialBusiness());
      }
      return this.getRun(runId);
    });
  }

  getRun(runId: number): RunRecord | null {
    const row = this.db.prepare(`${RUN_SELECT} WHERE r.id = ?`).get(runId) as RunRow | undefined;
    return row ? toRun(row) : null;
  }

  listRuns(limit: number): RunRecord[] {
    const rows = this.db.prepare(`${RUN_SELECT} ORDER BY r.id DESC LIMIT ?`).all(limit) as unknown as RunRow[];
    return rows.map(toRun);
  }

  listEvents(runId: number, limit: number): EventRecord[] {
    const rows = this.db
      .prepare(
        'SELECT id, run_id, seq, event_id, type, sim_time_ms, changed, reason, payload, recorded_at ' +
          'FROM events WHERE run_id = ? ORDER BY seq LIMIT ?',
      )
      .all(runId, limit) as unknown as EventRow[];
    return rows.map(toEvent);
  }

  listLedger(runId?: number): LedgerRecord[] {
    const sql =
      'SELECT id, run_id, event_id, sim_time_ms, order_id, pallet_id, stock_before, stock_after, recorded_at FROM inventory_ledger';
    const rows = (
      runId === undefined
        ? this.db.prepare(`${sql} ORDER BY id DESC LIMIT 500`).all()
        : this.db.prepare(`${sql} WHERE run_id = ? ORDER BY id`).all(runId)
    ) as unknown as LedgerRow[];
    return rows.map(toLedger);
  }

  counts(): { runs: number; events: number; ledger: number } {
    const n = (table: string): number => (this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    return { runs: n('runs'), events: n('events'), ledger: n('inventory_ledger') };
  }
}
