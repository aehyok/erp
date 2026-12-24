import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createInitialBusiness } from '../src/simulation/initialData.ts';
import { withTransaction, writeBusinessState } from './stateStore.ts';

// SQLite 建表与初始数据。使用 Node 自带的 node:sqlite，没有原生依赖。
// 表结构带版本号：结构变化后打开旧数据库会重建表（演示数据，不保留旧记录）。

export const SCHEMA_VERSION = 2;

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
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  code TEXT NOT NULL,
  carrier TEXT NOT NULL,
  driver TEXT NOT NULL,
  status TEXT NOT NULL,
  order_id TEXT NOT NULL,
  target_dock_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS forklifts (
  id TEXT PRIMARY KEY,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  code TEXT NOT NULL,
  driver TEXT NOT NULL,
  status TEXT NOT NULL,
  carried_pallet_id TEXT
);
CREATE TABLE IF NOT EXISTS inbound_orders (
  id TEXT PRIMARY KEY,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  status TEXT NOT NULL,
  total_pallets INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pallets (
  id TEXT PRIMARY KEY,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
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
  site_id TEXT,
  truck_id TEXT,
  forklift_id TEXT,
  pallet_id TEXT,
  slot TEXT,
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
  warehouse_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  pallet_id TEXT NOT NULL,
  stock_before INTEGER NOT NULL,
  stock_after INTEGER NOT NULL,
  recorded_at TEXT NOT NULL,
  UNIQUE (run_id, pallet_id)
);
CREATE INDEX IF NOT EXISTS idx_events_run ON events(run_id, seq);
`;

/** 旧表按依赖顺序删除：先子表后父表 */
const DROP_ALL = `
DROP TABLE IF EXISTS inventory_ledger;
DROP TABLE IF EXISTS events;
DROP TABLE IF EXISTS runs;
DROP TABLE IF EXISTS order_received_pallets;
DROP TABLE IF EXISTS pallets;
DROP TABLE IF EXISTS docks;
DROP TABLE IF EXISTS trucks;
DROP TABLE IF EXISTS forklifts;
DROP TABLE IF EXISTS inbound_orders;
DROP TABLE IF EXISTS warehouses;
`;

export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  const tables = (
    db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").get() as { n: number }
  ).n;
  if (tables > 0 && version !== SCHEMA_VERSION) {
    db.exec(DROP_ALL);
    console.log(`[db] 数据库结构已更新到第 ${SCHEMA_VERSION} 版，旧表已重建`);
  }
  db.exec(SCHEMA);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  seed(db);
  return db;
}

/**
 * 只读打开已有数据库，供查看工具使用：不建表、不重建、不写入。
 * 文件不存在或结构版本不符时抛出错误。
 */
export function openDatabaseReadOnly(path: string): DatabaseSync {
  if (!existsSync(path)) throw new Error(`没有找到数据库文件 ${path}`);
  const db = new DatabaseSync(path, { readOnly: true });
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  if (version !== SCHEMA_VERSION) {
    db.close();
    throw new Error(`数据库结构是第 ${version} 版，当前程序需要第 ${SCHEMA_VERSION} 版：${path}`);
  }
  return db;
}

/** 首次打开时写入模拟初始数据（三座仓库的月台、卡车、叉车、托盘、入库单） */
function seed(db: DatabaseSync): void {
  const row = db.prepare('SELECT COUNT(*) AS n FROM warehouses').get() as { n: number };
  if (row.n > 0) return;
  withTransaction(db, () => {
    writeBusinessState(db, createInitialBusiness());
  });
}
