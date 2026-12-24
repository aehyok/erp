import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sync, syncStore } from '../../src/api/sync';
import type { IncomingEvent } from '../../src/api/types';
import { EVENT_TABLE } from '../../src/simulation/schedule';
import { engine } from '../../src/simulation/engineInstance';
import { simStore } from '../../src/stores/simStore';
import { openDatabase } from '../../server/db';
import { WarehouseRepository } from '../../server/repository';

// 事件同步：真实的同步服务和模拟引擎，后端用内存数据库的仓储层代替，可以控制断开和延迟。
// 只推进到第一次叉取（39 秒）之前，不需要场景。

let db: DatabaseSync;
let repo: WarehouseRepository;
let down = false;
/** 非空时，开始运行的请求停在这里，直到测试放行 */
let startGate: Promise<void> | null = null;

const reply = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });

async function fakeFetch(input: string, init: RequestInit = {}): Promise<Response> {
  if (down) throw new TypeError('fetch failed');
  const method = init.method ?? 'GET';
  if (input === '/api/health') return reply(200, { ok: true });
  if (input === '/api/runs' && method === 'POST') {
    if (startGate) await startGate;
    return reply(201, repo.startRun());
  }
  const match = /^\/api\/runs\/(\d+)\/(events|reset)$/.exec(input);
  if (!match || method !== 'POST') return reply(404, {});
  const runId = Number(match[1]);
  if (match[2] === 'reset') return reply(200, { run: repo.resetRun(runId) });
  try {
    const { events } = JSON.parse(String(init.body)) as { events: IncomingEvent[] };
    return reply(200, repo.applyEvents(runId, events));
  } catch (error) {
    return reply((error as { status?: number }).status ?? 500, { error: { message: (error as Error).message } });
  }
}

/** 等全部排队中的请求处理完 */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

const expectedIds = (untilMs: number): string[] => EVENT_TABLE.filter((e) => e.tMs <= untilMs).map((e) => e.id);
const recordedIds = (runId: number): string[] => repo.listEvents(runId, 500).map((e) => e.eventId);

beforeEach(() => {
  db = openDatabase(':memory:');
  repo = new WarehouseRepository(db);
  down = false;
  startGate = null;
  vi.stubGlobal('window', { location: { search: '' } });
  vi.stubGlobal('fetch', fakeFetch);
});

afterEach(async () => {
  simStore.getState().resetDemo();
  await settle();
  sync.stop();
  db.close();
  vi.unstubAllGlobals();
});

describe('事件同步', () => {
  it('后端先不可用、恢复后再开始演示：从第一个事件起完整写入', async () => {
    down = true;
    sync.start();
    await settle();
    expect(syncStore.getState().status).toBe('offline');

    down = false;
    simStore.getState().startDemo();
    engine.advanceTo(30_000);
    await settle();
    const { status, runId } = syncStore.getState();
    expect(status).toBe('online');
    expect(recordedIds(runId!)).toEqual(expectedIds(30_000));
    expect(repo.getState()).toEqual(simStore.getState().business);
  });

  it('一轮上报失败后重置再开始：新一轮完整写入', async () => {
    sync.start();
    simStore.getState().startDemo();
    await settle();
    down = true;
    engine.advanceTo(6_000);
    await settle();
    expect(syncStore.getState().status).toBe('offline');

    down = false;
    simStore.getState().resetDemo();
    simStore.getState().startDemo();
    engine.advanceTo(30_000);
    await settle();
    const { runId } = syncStore.getState();
    expect(recordedIds(runId!)).toEqual(expectedIds(30_000));
    expect(repo.getState()).toEqual(simStore.getState().business);
  });

  it('创建运行的请求还没返回就重置并重新开始：两轮事件不混在一起', async () => {
    sync.start();
    await settle();
    let release = (): void => {};
    startGate = new Promise((resolve) => (release = resolve));
    simStore.getState().startDemo();
    await settle();
    simStore.getState().resetDemo();
    simStore.getState().startDemo();
    engine.advanceTo(6_000);
    release();
    await settle();
    const { runId } = syncStore.getState();
    expect(recordedIds(runId!)).toEqual(expectedIds(6_000));
    expect(repo.getState()).toEqual(simStore.getState().business);
    expect(repo.listRuns(10).filter((r) => r.status === 'running').map((r) => r.id)).toEqual([runId]);
  });

  it('创建运行的请求还没返回就重置：后端不留下运行中的记录', async () => {
    sync.start();
    await settle();
    let release = (): void => {};
    startGate = new Promise((resolve) => (release = resolve));
    simStore.getState().startDemo();
    await settle();
    simStore.getState().resetDemo();
    release();
    await settle();
    expect(repo.listRuns(10).filter((r) => r.status === 'running')).toEqual([]);
    expect(syncStore.getState()).toMatchObject({ runId: null, pending: 0 });
  });
});
