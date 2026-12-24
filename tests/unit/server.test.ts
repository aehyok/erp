import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { applyBusinessEvent } from '../../src/domain/inbound';
import type { BizEvent, BusinessState } from '../../src/domain/types';
import { DEMO_DURATION_MS, EVENT_TABLE } from '../../src/simulation/schedule';
import { createInitialBusiness } from '../../src/simulation/initialData';
import { createApiHandler } from '../../server/api';
import { openDatabase, openDatabaseReadOnly } from '../../server/db';
import { RepositoryError, WarehouseRepository, type IncomingEvent } from '../../server/repository';

/** 领域事件 → 前端上报的格式：带上所属仓库和实体编号 */
function toIncoming(event: BizEvent, extra: Partial<IncomingEvent> = {}): IncomingEvent {
  const base: IncomingEvent = { eventId: event.id, type: event.type, simTimeMs: event.tMs };
  if ('siteId' in event) base.siteId = event.siteId;
  if ('truckId' in event) base.truckId = event.truckId;
  if ('forkliftId' in event) base.forkliftId = event.forkliftId;
  if ('palletId' in event) base.palletId = event.palletId;
  if ('slot' in event) base.slot = event.slot;
  return { ...base, ...extra };
}

function replayFrontEnd(events: readonly BizEvent[]): BusinessState {
  let state = createInitialBusiness();
  for (const ev of events) state = applyBusinessEvent(state, ev).state;
  return state;
}

/** 演示起止事件不改变业务数据；其余事件都生效 */
const changesState = (e: BizEvent): boolean => e.type !== 'demo-start' && e.type !== 'demo-end';

describe('仓储层（SQLite）', () => {
  it('首次打开时写入模拟初始数据：三座仓库', () => {
    const db = openDatabase(':memory:');
    expect(new WarehouseRepository(db).getState()).toEqual(createInitialBusiness());
    db.close();
  });

  it('同一批里排在演示结束之后的新事件不接受，整批不写入', () => {
    const db = openDatabase(':memory:');
    const repo = new WarehouseRepository(db);
    const { runId } = repo.startRun();
    const end = EVENT_TABLE[EVENT_TABLE.length - 1];
    const enter = EVENT_TABLE.find((e) => e.type === 'truck-enter')!;
    expect(() => repo.applyEvents(runId, [toIncoming(end), toIncoming(enter)])).toThrow('不再接受事件');
    expect(repo.getRun(runId)).toMatchObject({ status: 'running', eventCount: 0 });
    expect(repo.getState()).toEqual(createInitialBusiness());
    db.close();
  });

  it('只读打开：不新建文件，不改动旧结构的数据库', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wms-ro-'));
    try {
      const missing = join(dir, 'missing.db');
      expect(() => openDatabaseReadOnly(missing)).toThrow('没有找到数据库文件');
      expect(existsSync(missing)).toBe(false);

      const path = join(dir, 'old.db');
      const old = new DatabaseSync(path);
      old.exec("CREATE TABLE runs (id INTEGER, note TEXT); INSERT INTO runs VALUES (1, 'v1'); PRAGMA user_version = 1;");
      old.close();
      expect(() => openDatabaseReadOnly(path)).toThrow('第 1 版');
      const check = new DatabaseSync(path);
      expect(check.prepare('SELECT note FROM runs').get()).toMatchObject({ note: 'v1' });
      check.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('按事件表上报完整一轮：状态与前端推演一致，事件日志、库存流水和运行记录完整', () => {
    const db = openDatabase(':memory:');
    const repo = new WarehouseRepository(db);
    const { runId } = repo.startRun('2026-12-23T01:00:00.000Z');
    expect(runId).toBe(1);

    const { results, state } = repo.applyEvents(runId, EVENT_TABLE.map((e) => toIncoming(e)), '2026-12-23T01:00:00.000Z');
    expect(results.map((r) => r.status)).toEqual(EVENT_TABLE.map((e) => (changesState(e) ? 'applied' : 'unchanged')));
    expect(state).toEqual(replayFrontEnd(EVENT_TABLE));

    const run = repo.getRun(runId)!;
    expect(run.status).toBe('completed');
    expect(run.simTimeMs).toBe(DEMO_DURATION_MS);
    expect(run.stockStart).toBe(360);
    expect(run.stockEnd).toBe(378);
    expect(run.eventCount).toBe(EVENT_TABLE.length);
    expect(EVENT_TABLE).toHaveLength(128);

    const events = repo.listEvents(runId, 500);
    expect(events.map((e) => [e.eventId, e.simTimeMs, e.changed])).toEqual(EVENT_TABLE.map((e) => [e.id, e.tMs, changesState(e)]));
    const place = events.find((e) => e.eventId === 'a1-place-1')!;
    expect(place).toMatchObject({ siteId: 'a', truckId: null, forkliftId: 'forklift-a', palletId: 'pallet-a1', slot: 'slot-a1' });
    const docked = events.find((e) => e.eventId === 'b1-docked')!;
    expect(docked).toMatchObject({ siteId: 'b', truckId: 'truck-b1', forkliftId: null, palletId: null, slot: null });

    // 库存流水按写入顺序（模拟时间先后）：49 秒 A 仓 1 号车第一托，59 秒 B 仓 1 号车第一托
    const ledger = repo.listLedger(runId);
    expect(ledger).toHaveLength(18);
    expect(ledger.slice(0, 2).map((l) => [l.eventId, l.warehouseId, l.orderId, l.palletId, l.stockBefore, l.stockAfter])).toEqual([
      ['a1-place-1', 'warehouse-a', 'IN-A01', 'pallet-a1', 120, 121],
      ['b1-place-1', 'warehouse-b', 'IN-B01', 'pallet-b1', 120, 121],
    ]);
    // 每座仓库 6 条，从 120 起逐托加 1
    const a = ledger.filter((l) => l.warehouseId === 'warehouse-a');
    expect(a.map((l) => [l.eventId, l.palletId, l.stockBefore, l.stockAfter])).toEqual([
      ['a1-place-1', 'pallet-a1', 120, 121],
      ['a1-place-2', 'pallet-a2', 121, 122],
      ['a2-place-1', 'pallet-a3', 122, 123],
      ['a2-place-2', 'pallet-a4', 123, 124],
      ['a3-place-1', 'pallet-a5', 124, 125],
      ['a3-place-2', 'pallet-a6', 125, 126],
    ]);
    const b = ledger.filter((l) => l.warehouseId === 'warehouse-b');
    expect(b.map((l) => l.stockAfter)).toEqual([121, 122, 123, 124, 125, 126]);
    expect(repo.counts()).toEqual({ runs: 1, events: EVENT_TABLE.length, ledger: 18 });
    db.close();
  });

  it('重复上报同一事件：跳过，状态不变，事件日志不重复', () => {
    const db = openDatabase(':memory:');
    const repo = new WarehouseRepository(db);
    const { runId } = repo.startRun();
    const upTo = EVENT_TABLE.filter((e) => e.tMs <= 49_000);
    repo.applyEvents(runId, upTo.map((e) => toIncoming(e)));
    const before = repo.getState();
    const again = repo.applyEvents(runId, upTo.map((e) => toIncoming(e)));
    expect(again.results.every((r) => r.status === 'duplicate')).toBe(true);
    expect(again.state).toEqual(before);
    expect(repo.getRun(runId)!.eventCount).toBe(upTo.length);
    expect(repo.listLedger(runId).length).toBe(upTo.filter((e) => e.type === 'place').length);
    db.close();
  });

  it('非法状态转换：不改变状态，记入事件日志并说明原因', () => {
    const db = openDatabase(':memory:');
    const repo = new WarehouseRepository(db);
    const { runId } = repo.startRun();
    const before = repo.getState();
    const pick = EVENT_TABLE.find((e) => e.id === 'a1-pick-1')!;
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
    const pick = toIncoming(EVENT_TABLE.find((e) => e.id === 'a1-pick-1')!);
    const place = toIncoming(EVENT_TABLE.find((e) => e.id === 'a1-place-1')!);
    const enter = toIncoming(EVENT_TABLE.find((e) => e.id === 'a1-enter')!);
    const bad: IncomingEvent[] = [
      { eventId: 'x', type: 'pick', simTimeMs: 39_000 },
      { ...pick, siteId: undefined },
      { ...pick, forkliftId: undefined },
      { ...pick, palletId: 'pallet-a9' as never },
      { ...pick, siteId: 'b' }, // 托盘和叉车属于 A 仓，事件却说 B 仓
      { ...place, slot: undefined },
      { ...place, slot: 'slot-b1' as never }, // 收货位属于 B 仓
      { ...enter, truckId: 'truck-b1' as never }, // 卡车属于 B 仓
      { ...enter, siteId: undefined },
      { eventId: 'x', type: 'teleport' as never, simTimeMs: 1 },
      { eventId: 'x', type: 'truck-enter', simTimeMs: -1, siteId: 'a', truckId: 'truck-a1' },
      { ...enter, eventId: '' },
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
    const upTo = EVENT_TABLE.filter((e) => e.tMs <= 43_000);
    repo.applyEvents(runId, upTo.map((e) => toIncoming(e)));
    expect(repo.getState().sites.a.forklift.carriedPalletId).toBe('pallet-a1');
    const run = repo.resetRun(runId)!;
    expect(run.status).toBe('reset');
    expect(run.endedAt).not.toBeNull();
    expect(repo.getState()).toEqual(createInitialBusiness());
    expect(repo.listEvents(runId, 500)).toHaveLength(upTo.length);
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
      expect(repo.listEvents(runId, 500)).toHaveLength(EVENT_TABLE.length);
      expect(repo.listLedger(runId)).toHaveLength(18);
      const place = repo.listEvents(runId, 500).find((e) => e.eventId === 'a1-place-1')!;
      expect(place.payload).toEqual({ reattachDistance: 0.000001 });
      // 重新打开不会重复写入初始数据
      expect(repo.counts().runs).toBe(1);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('旧表结构的数据库打开时自动重建', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wms-db-'));
    const path = join(dir, 'old.db');
    try {
      // 模拟单仓库版本留下的库：没有版本号，表结构也不同
      const old = new DatabaseSync(path);
      old.exec('CREATE TABLE warehouses (id TEXT PRIMARY KEY, name TEXT); INSERT INTO warehouses (id, name) VALUES (\'warehouse\', \'旧仓\');');
      old.close();

      const db = openDatabase(path);
      const repo = new WarehouseRepository(db);
      expect(repo.getState()).toEqual(createInitialBusiness());
      expect(repo.counts()).toEqual({ runs: 0, events: 0, ledger: 0 });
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
    expect(await json(stateRes)).toMatchObject({ kpis: { stock: 360, vehiclesOnSite: 0, occupiedDocks: 0, todayInbound: 0 } });

    const runRes = await fetch(`${base}/api/runs`, { method: 'POST' });
    expect(runRes.status).toBe(201);
    const { runId } = (await json(runRes)) as { runId: number };
    expect(runId).toBe(1);

    // 单批最多 100 个事件：128 个事件分两批上报
    const postBatch = async (events: BizEvent[]): Promise<{ results: { status: string }[]; state: BusinessState }> => {
      const res = await fetch(`${base}/api/runs/${runId}/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: events.map((e) => toIncoming(e)) }),
      });
      expect(res.status).toBe(200);
      return (await json(res)) as { results: { status: string }[]; state: BusinessState };
    };
    const first = await postBatch(EVENT_TABLE.slice(0, 100));
    expect(first.results).toHaveLength(100);
    const posted = await postBatch(EVENT_TABLE.slice(100));
    expect(posted.results).toHaveLength(EVENT_TABLE.length - 100);
    expect(posted.state.sites.c.orders['IN-C03'].status).toBe('completed');

    const stateAfter = await json(await fetch(`${base}/api/state`));
    expect(stateAfter).toMatchObject({ kpis: { stock: 378, vehiclesOnSite: 0, occupiedDocks: 0, todayInbound: 18 } });

    const events = (await json(await fetch(`${base}/api/runs/${runId}/events`))) as { events: { eventId: string }[] };
    expect(events.events.map((e) => e.eventId)).toEqual(EVENT_TABLE.map((e) => e.id));

    const ledger = (await json(await fetch(`${base}/api/runs/${runId}/ledger`))) as { ledger: { warehouseId: string; stockAfter: number }[] };
    expect(ledger.ledger).toHaveLength(18);
    expect(ledger.ledger.filter((l) => l.warehouseId === 'warehouse-c').map((l) => l.stockAfter)).toEqual([121, 122, 123, 124, 125, 126]);

    const runs = (await json(await fetch(`${base}/api/runs?limit=5`))) as { runs: { id: number; status: string; stockEnd: number }[] };
    expect(runs.runs).toEqual([expect.objectContaining({ id: runId, status: 'completed', stockEnd: 378 })]);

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

  it('批次里有不是对象的事件时返回 400，不写入任何事件', async () => {
    const base = await start();
    const { runId } = (await json(await fetch(`${base}/api/runs`, { method: 'POST' }))) as { runId: number };
    for (const bad of [null, 1, 'x']) {
      const res = await fetch(`${base}/api/runs/${runId}/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: [toIncoming(EVENT_TABLE[0]), bad] }),
      });
      expect(res.status).toBe(400);
      expect((await json(res)).error).toMatchObject({ code: 'BAD_REQUEST' });
    }
    expect(await json(await fetch(`${base}/api/health`))).toMatchObject({ events: 0 });
  });

  it('错误代码与状态码对应：查询不存在的运行返回 NOT_FOUND', async () => {
    const base = await start();
    for (const path of ['/api/runs/999', '/api/runs/999/events', '/api/runs/999/ledger']) {
      const res = await fetch(`${base}${path}`);
      expect(res.status).toBe(404);
      expect((await json(res)).error).toMatchObject({ code: 'NOT_FOUND' });
    }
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
    expect((await json(big)).error).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
  });
});
