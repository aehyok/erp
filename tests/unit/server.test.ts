import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyBusinessEvent } from '../../src/domain/inbound';
import type { BizEvent, BusinessState } from '../../src/domain/types';
import { EVENT_TABLE } from '../../src/simulation/events';
import { createInitialBusiness } from '../../src/simulation/initialData';
import { createApiHandler } from '../../server/api';
import { openDatabase } from '../../server/db';
import { RepositoryError, WarehouseRepository, type IncomingEvent } from '../../server/repository';

function toIncoming(event: BizEvent, extra: Partial<IncomingEvent> = {}): IncomingEvent {
  const base: IncomingEvent = { eventId: event.id, type: event.type, simTimeMs: event.tMs };
  if (event.type === 'pick' || event.type === 'place') base.palletId = event.palletId;
  if (event.type === 'place') base.slot = event.slot;
  return { ...base, ...extra };
}

function replayFrontEnd(events: readonly BizEvent[]): BusinessState {
  let state = createInitialBusiness();
  for (const ev of events) state = applyBusinessEvent(state, ev).state;
  return state;
}

describe('仓储层（SQLite）', () => {
  it('首次打开时写入模拟初始数据', () => {
    const db = openDatabase(':memory:');
    expect(new WarehouseRepository(db).getState()).toEqual(createInitialBusiness());
    db.close();
  });

  it('按事件表上报完整一轮：状态与前端推演一致，事件日志、库存流水和运行记录完整', () => {
    const db = openDatabase(':memory:');
    const repo = new WarehouseRepository(db);
    const { runId } = repo.startRun('2026-12-23T01:00:00.000Z');
    expect(runId).toBe(1);

    const { results, state } = repo.applyEvents(runId, EVENT_TABLE.map((e) => toIncoming(e)), '2026-12-23T01:00:00.000Z');
    // 演示起止事件不改变业务数据，记为「未改变」；其余事件都生效
    const changesState = (e: BizEvent): boolean => e.type !== 'demo-start' && e.type !== 'demo-end';
    expect(results.map((r) => r.status)).toEqual(EVENT_TABLE.map((e) => (changesState(e) ? 'applied' : 'unchanged')));
    expect(state).toEqual(replayFrontEnd(EVENT_TABLE));

    const run = repo.getRun(runId)!;
    expect(run.status).toBe('completed');
    expect(run.simTimeMs).toBe(90_000);
    expect(run.stockStart).toBe(120);
    expect(run.stockEnd).toBe(122);
    expect(run.eventCount).toBe(EVENT_TABLE.length);

    const events = repo.listEvents(runId, 100);
    expect(events.map((e) => [e.eventId, e.simTimeMs, e.changed])).toEqual(
      EVENT_TABLE.map((e) => [e.id, e.tMs, changesState(e)]),
    );
    const place = events.find((e) => e.eventId === 'place-1')!;
    expect(place.payload).toEqual({ palletId: 'pallet-1', slot: 'slot-a' });

    const ledger = repo.listLedger(runId);
    expect(ledger.map((l) => [l.eventId, l.palletId, l.stockBefore, l.stockAfter])).toEqual([
      ['place-1', 'pallet-1', 120, 121],
      ['place-2', 'pallet-2', 121, 122],
    ]);
    expect(repo.counts()).toEqual({ runs: 1, events: EVENT_TABLE.length, ledger: 2 });
    db.close();
  });

  it('重复上报同一事件：跳过，状态不变，事件日志不重复', () => {
    const db = openDatabase(':memory:');
    const repo = new WarehouseRepository(db);
    const { runId } = repo.startRun();
    const upTo = EVENT_TABLE.filter((e) => e.tMs <= 48_000);
    repo.applyEvents(runId, upTo.map((e) => toIncoming(e)));
    const before = repo.getState();
    const again = repo.applyEvents(runId, upTo.map((e) => toIncoming(e)));
    expect(again.results.every((r) => r.status === 'duplicate')).toBe(true);
    expect(again.state).toEqual(before);
    expect(repo.getRun(runId)!.eventCount).toBe(upTo.length);
    expect(repo.listLedger(runId)).toHaveLength(1);
    db.close();
  });

  it('非法状态转换：不改变状态，记入事件日志并说明原因', () => {
    const db = openDatabase(':memory:');
    const repo = new WarehouseRepository(db);
    const { runId } = repo.startRun();
    const before = repo.getState();
    const pick = EVENT_TABLE.find((e) => e.id === 'pick-1')!;
    const { results, state } = repo.applyEvents(runId, [toIncoming(pick)]);
    expect(results[0].status).toBe('unchanged');
    expect(results[0].reason).toBeTruthy();
    expect(state).toEqual(before);
    const logged = repo.listEvents(runId, 10);
    expect(logged).toHaveLength(1);
    expect(logged[0].changed).toBe(false);
    expect(logged[0].reason).toBe(results[0].reason);
    db.close();
  });

  it('事件字段不合法时拒绝（400），不写入任何记录', () => {
    const db = openDatabase(':memory:');
    const repo = new WarehouseRepository(db);
    const { runId } = repo.startRun();
    const bad: IncomingEvent[] = [
      { eventId: 'x', type: 'pick', simTimeMs: 38_000 },
      { eventId: 'x', type: 'place', simTimeMs: 48_000, palletId: 'pallet-1' },
      { eventId: 'x', type: 'pick', simTimeMs: 38_000, palletId: 'pallet-9' as never },
      { eventId: 'x', type: 'teleport' as never, simTimeMs: 1 },
      { eventId: 'x', type: 'truck-enter', simTimeMs: -1 },
      { eventId: '', type: 'truck-enter', simTimeMs: 1 },
    ];
    for (const ev of bad) {
      expect(() => repo.applyEvents(runId, [ev]), JSON.stringify(ev)).toThrow(RepositoryError);
      try {
        repo.applyEvents(runId, [ev]);
      } catch (e) {
        expect((e as RepositoryError).status).toBe(400);
      }
    }
    expect(repo.getRun(runId)!.eventCount).toBe(0);
    expect(repo.getState()).toEqual(createInitialBusiness());
    db.close();
  });

  it('运行已结束或已重置后不再接受事件（409）', () => {
    const db = openDatabase(':memory:');
    const repo = new WarehouseRepository(db);
    const { runId } = repo.startRun();
    repo.applyEvents(runId, EVENT_TABLE.map((e) => toIncoming(e)));
    expect(() => repo.applyEvents(runId, [toIncoming(EVENT_TABLE[0])])).toThrow(RepositoryError);
    try {
      repo.applyEvents(runId, [toIncoming(EVENT_TABLE[0])]);
    } catch (e) {
      expect((e as RepositoryError).status).toBe(409);
    }
    db.close();
  });

  it('中途重置：运行标记为已重置，业务状态回到初始，事件日志保留', () => {
    const db = openDatabase(':memory:');
    const repo = new WarehouseRepository(db);
    const { runId } = repo.startRun();
    repo.applyEvents(
      runId,
      EVENT_TABLE.filter((e) => e.tMs <= 43_000).map((e) => toIncoming(e)),
    );
    expect(repo.getState().forklift.carriedPalletId).toBe('pallet-1');
    const run = repo.resetRun(runId)!;
    expect(run.status).toBe('reset');
    expect(run.endedAt).not.toBeNull();
    expect(repo.getState()).toEqual(createInitialBusiness());
    expect(repo.listEvents(runId, 100).length).toBeGreaterThan(0);
    db.close();
  });

  it('开始新运行时，上一次未结束的运行标记为已重置', () => {
    const db = openDatabase(':memory:');
    const repo = new WarehouseRepository(db);
    const first = repo.startRun();
    repo.applyEvents(first.runId, [toIncoming(EVENT_TABLE[0])]);
    const second = repo.startRun();
    expect(second.runId).toBe(first.runId + 1);
    expect(repo.getRun(first.runId)!.status).toBe('reset');
    expect(repo.getRun(second.runId)!.status).toBe('running');
    expect(repo.getState()).toEqual(createInitialBusiness());
    db.close();
  });

  it('数据写入文件后重新打开仍然保留', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wms-db-'));
    const path = join(dir, 'warehouse.db');
    try {
      let db = openDatabase(path);
      let repo = new WarehouseRepository(db);
      const { runId } = repo.startRun('2026-12-23T02:00:00.000Z');
      repo.applyEvents(runId, EVENT_TABLE.map((e) => toIncoming(e, { reattachDistance: 0.000001 })));
      const finalState = repo.getState();
      db.close();

      db = openDatabase(path);
      repo = new WarehouseRepository(db);
      expect(repo.getState()).toEqual(finalState);
      expect(repo.getRun(runId)!.status).toBe('completed');
      expect(repo.listEvents(runId, 100)).toHaveLength(EVENT_TABLE.length);
      expect(repo.listLedger(runId)).toHaveLength(2);
      const place = repo.listEvents(runId, 100).find((e) => e.eventId === 'place-1')!;
      expect(place.payload).toEqual({ palletId: 'pallet-1', slot: 'slot-a', reattachDistance: 0.000001 });
      // 重新打开不会重复写入初始数据
      expect(repo.counts().runs).toBe(1);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('REST 接口', () => {
  let server: Server | null = null;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  async function start(dbPath = ':memory:'): Promise<string> {
    const db = openDatabase(dbPath);
    const api = createApiHandler(new WarehouseRepository(db));
    server = createServer((req, res) => {
      void api(req, res).then((handled) => {
        if (!handled) {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('fallback');
        }
      });
    });
    server.on('close', () => db.close());
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('无法取得监听端口');
    return `http://127.0.0.1:${addr.port}`;
  }

  async function json(res: Response): Promise<Record<string, unknown>> {
    return (await res.json()) as Record<string, unknown>;
  }

  it('完整流程：健康检查 → 状态 → 开始运行 → 上报事件 → 查询事件、流水和运行', async () => {
    const base = await start();
    const health = await fetch(`${base}/api/health`);
    expect(health.status).toBe(200);
    expect(await json(health)).toEqual({ ok: true, runs: 0, events: 0, ledger: 0 });

    const stateRes = await fetch(`${base}/api/state`);
    expect(stateRes.status).toBe(200);
    expect(await json(stateRes)).toMatchObject({ kpis: { stock: 120, vehiclesOnSite: 0, occupiedDocks: 0, todayInbound: 0 } });

    const runRes = await fetch(`${base}/api/runs`, { method: 'POST' });
    expect(runRes.status).toBe(201);
    const { runId } = (await json(runRes)) as { runId: number };
    expect(runId).toBe(1);

    const post = await fetch(`${base}/api/runs/${runId}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: EVENT_TABLE.map((e) => toIncoming(e)) }),
    });
    expect(post.status).toBe(200);
    const posted = (await json(post)) as { results: { status: string }[]; state: BusinessState };
    expect(posted.results).toHaveLength(EVENT_TABLE.length);
    expect(posted.state.order.status).toBe('completed');

    const stateAfter = await json(await fetch(`${base}/api/state`));
    expect(stateAfter).toMatchObject({ kpis: { stock: 122, vehiclesOnSite: 0, occupiedDocks: 0, todayInbound: 2 } });

    const events = (await json(await fetch(`${base}/api/runs/${runId}/events`))) as { events: { eventId: string }[] };
    expect(events.events.map((e) => e.eventId)).toEqual(EVENT_TABLE.map((e) => e.id));

    const ledger = (await json(await fetch(`${base}/api/runs/${runId}/ledger`))) as { ledger: { stockAfter: number }[] };
    expect(ledger.ledger.map((l) => l.stockAfter)).toEqual([121, 122]);

    const runs = (await json(await fetch(`${base}/api/runs?limit=5`))) as { runs: { id: number; status: string; stockEnd: number }[] };
    expect(runs.runs).toEqual([expect.objectContaining({ id: runId, status: 'completed', stockEnd: 122 })]);

    const run = (await json(await fetch(`${base}/api/runs/${runId}`))) as { run: { status: string; eventCount: number } };
    expect(run.run).toMatchObject({ status: 'completed', eventCount: EVENT_TABLE.length });
  });

  it('重置接口：状态回到初始', async () => {
    const base = await start();
    const { runId } = (await json(await fetch(`${base}/api/runs`, { method: 'POST' }))) as { runId: number };
    await fetch(`${base}/api/runs/${runId}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: EVENT_TABLE.filter((e) => e.tMs <= 43_000).map((e) => toIncoming(e)) }),
    });
    const reset = await fetch(`${base}/api/runs/${runId}/reset`, { method: 'POST' });
    expect(reset.status).toBe(200);
    const body = (await json(reset)) as { run: { status: string }; state: BusinessState };
    expect(body.run.status).toBe('reset');
    expect(body.state).toEqual(createInitialBusiness());
  });

  it('错误处理：未知接口 404、方法不对 405、请求体无效 400、运行不存在 404', async () => {
    const base = await start();
    const notFound = await fetch(`${base}/api/nope`);
    expect(notFound.status).toBe(404);
    expect((await json(notFound)).error).toMatchObject({ code: 'NOT_FOUND' });

    const wrongMethod = await fetch(`${base}/api/state`, { method: 'POST' });
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get('allow')).toBe('GET');

    const { runId } = (await json(await fetch(`${base}/api/runs`, { method: 'POST' }))) as { runId: number };
    const badJson = await fetch(`${base}/api/runs/${runId}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    expect(badJson.status).toBe(400);

    const empty = await fetch(`${base}/api/runs/${runId}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [] }),
    });
    expect(empty.status).toBe(400);

    const missing = await fetch(`${base}/api/runs/999/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [toIncoming(EVENT_TABLE[0])] }),
    });
    expect(missing.status).toBe(404);
    expect((await json(missing)).error).toMatchObject({ code: 'NOT_FOUND' });

    const badId = await fetch(`${base}/api/runs/abc`);
    expect(badId.status).toBe(400);

    // 非 /api 路径不归接口处理
    const other = await fetch(`${base}/index.html`);
    expect(other.status).toBe(404);
    expect(await other.text()).toBe('fallback');
  });

  it('请求体过大时返回 413', async () => {
    const base = await start();
    const { runId } = (await json(await fetch(`${base}/api/runs`, { method: 'POST' }))) as { runId: number };
    const big = await fetch(`${base}/api/runs/${runId}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [toIncoming(EVENT_TABLE[0])], padding: 'x'.repeat(300 * 1024) }),
    });
    expect(big.status).toBe(413);
  });
});
