import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createInitialBusiness } from '../src/simulation/initialData.ts';
import { withTransaction, writeBusinessState } from './stateStore.ts';

// SQLite 建表与初始数据。使用 Node 自带的 node:sqlite，没有原生依赖。

const SCHEMA = `
CREATE TABLE IF NOT EXISTS warehouses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  operating INTEGER NOT NULL,
  base_stock INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS docks (
  id TEXT PRIMARY KEY,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  number INTEGER NOT NULL,
  status TEXT NOT NULL,
  truck_id TEXT,
  order_id TEXT
);
CREATE TABLE IF NOT EXISTS trucks (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  carrier TEXT NOT NULL,
  driver TEXT NOT NULL,
  status TEXT NOT NULL,
  order_id TEXT NOT NULL,
  target_dock_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS forklifts (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  driver TEXT NOT NULL,
  status TEXT NOT NULL,
  carried_pallet_id TEXT
);
CREATE TABLE IF NOT EXISTS inbound_orders (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  total_pallets INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pallets (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES inbound_orders(id),
  code TEXT NOT NULL,
  goods TEXT NOT NULL,
  boxes INTEGER NOT NULL,
  weight_kg REAL NOT NULL,
  location TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS order_received_pallets (
  order_id TEXT NOT NULL REFERENCES inbound_orders(id),
  pallet_id TEXT NOT NULL REFERENCES pallets(id),
  position INTEGER NOT NULL,
  PRIMARY KEY (order_id, pallet_id)
);
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  status TEXT NOT NULL,
  sim_time_ms INTEGER NOT NULL DEFAULT 0,
  stock_start INTEGER NOT NULL,
  stock_end INTEGER
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id),
  seq INTEGER NOT NULL,
  event_id TEXT NOT NULL,
  type TEXT NOT NULL,
  sim_time_ms INTEGER NOT NULL,
  changed INTEGER NOT NULL,
  reason TEXT,
  payload TEXT,
  recorded_at TEXT NOT NULL,
  UNIQUE (run_id, event_id)
);
CREATE TABLE IF NOT EXISTS inventory_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id),
  event_id TEXT NOT NULL,
  sim_time_ms INTEGER NOT NULL,
  order_id TEXT NOT NULL,
  pallet_id TEXT NOT NULL,
  stock_before INTEGER NOT NULL,
  stock_after INTEGER NOT NULL,
  recorded_at TEXT NOT NULL,
  UNIQUE (run_id, pallet_id)
);
CREATE INDEX IF NOT EXISTS idx_events_run ON events(run_id, seq);
`;

export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  seed(db);
  return db;
}

/** 首次打开时写入模拟初始数据（仓库、月台、卡车、叉车、托盘、入库单） */
function seed(db: DatabaseSync): void {
  const row = db.prepare('SELECT COUNT(*) AS n FROM warehouses').get() as { n: number };
  if (row.n > 0) return;
  withTransaction(db, () => {
    writeBusinessState(db, createInitialBusiness());
  });
}
