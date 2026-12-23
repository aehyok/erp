import type { DatabaseSync } from 'node:sqlite';
import type {
  BusinessState,
  Dock,
  DockId,
  DockStatus,
  ForkliftStatus,
  OrderStatus,
  Pallet,
  PalletId,
  PalletLocation,
  TruckStatus,
} from '../src/domain/types.ts';
import { DOCK_IDS, PALLET_IDS } from '../src/domain/types';

// 业务状态与 SQLite 表之间的映射。只做读写，不管理事务（由调用方负责）。

interface WarehouseRow {
  id: string;
  name: string;
  code: string;
  operating: number;
  base_stock: number;
}

interface DockRow {
  id: string;
  number: number;
  status: string;
  truck_id: string | null;
  order_id: string | null;
}

interface TruckRow {
  id: string;
  code: string;
  carrier: string;
  driver: string;
  status: string;
  order_id: string;
  target_dock_id: string;
}

interface ForkliftRow {
  id: string;
  code: string;
  driver: string;
  status: string;
  carried_pallet_id: string | null;
}

interface OrderRow {
  id: string;
  status: string;
  total_pallets: number;
}

interface PalletRow {
  id: string;
  order_id: string;
  code: string;
  goods: string;
  boxes: number;
  weight_kg: number;
  location: string;
}

/** 从表中读出当前业务状态 */
export function readBusinessState(db: DatabaseSync): BusinessState {
  const w = db.prepare('SELECT id, name, code, operating, base_stock FROM warehouses LIMIT 1').get() as
    | WarehouseRow
    | undefined;
  if (!w) throw new Error('数据库中没有仓库数据');

  const docks = {} as Record<DockId, Dock>;
  for (const id of DOCK_IDS) {
    const row = db.prepare('SELECT id, number, status, truck_id, order_id FROM docks WHERE id = ?').get(id) as
      | DockRow
      | undefined;
    if (!row) throw new Error(`数据库中缺少月台 ${id}`);
    docks[id] = {
      id,
      number: row.number,
      status: row.status as DockStatus,
      truckId: (row.truck_id as Dock['truckId']) ?? null,
      orderId: (row.order_id as Dock['orderId']) ?? null,
    };
  }

  const t = db.prepare('SELECT id, code, carrier, driver, status, order_id, target_dock_id FROM trucks LIMIT 1').get() as
    | TruckRow
    | undefined;
  if (!t) throw new Error('数据库中缺少卡车数据');

  const f = db.prepare('SELECT id, code, driver, status, carried_pallet_id FROM forklifts LIMIT 1').get() as
    | ForkliftRow
    | undefined;
  if (!f) throw new Error('数据库中缺少叉车数据');

  const o = db.prepare('SELECT id, status, total_pallets FROM inbound_orders LIMIT 1').get() as OrderRow | undefined;
  if (!o) throw new Error('数据库中缺少入库单数据');

  const pallets = {} as Record<PalletId, Pallet>;
  for (const id of PALLET_IDS) {
    const row = db
      .prepare('SELECT id, order_id, code, goods, boxes, weight_kg, location FROM pallets WHERE id = ?')
      .get(id) as PalletRow | undefined;
    if (!row) throw new Error(`数据库中缺少托盘 ${id}`);
    pallets[id] = {
      id,
      code: row.code,
      orderId: row.order_id as Pallet['orderId'],
      goods: row.goods,
      boxes: row.boxes,
      weightKg: row.weight_kg,
      location: row.location as PalletLocation,
    };
  }

  const received = db
    .prepare('SELECT pallet_id FROM order_received_pallets WHERE order_id = ? ORDER BY position')
    .all(o.id) as { pallet_id: string }[];

  return {
    warehouse: { id: 'warehouse', name: w.name, code: w.code, operating: w.operating === 1, baseStock: w.base_stock },
    docks,
    truck: {
      id: 'truck-1',
      code: t.code,
      carrier: t.carrier,
      driver: t.driver,
      status: t.status as TruckStatus,
      orderId: t.order_id as BusinessState['truck']['orderId'],
      targetDockId: t.target_dock_id as BusinessState['truck']['targetDockId'],
    },
    forklift: {
      id: 'forklift-1',
      code: f.code,
      driver: f.driver,
      status: f.status as ForkliftStatus,
      carriedPalletId: (f.carried_pallet_id as PalletId | null) ?? null,
    },
    pallets,
    order: {
      id: o.id as BusinessState['order']['id'],
      status: o.status as OrderStatus,
      totalPallets: o.total_pallets,
      receivedPalletIds: received.map((r) => r.pallet_id as PalletId),
    },
  };
}

/** 用给定状态整体替换实体表（先清空再写入）。数据量很小，整体替换比逐字段比对更简单可靠。 */
export function writeBusinessState(db: DatabaseSync, state: BusinessState): void {
  db.exec(
    'DELETE FROM order_received_pallets; DELETE FROM pallets; DELETE FROM docks; DELETE FROM trucks; DELETE FROM forklifts; DELETE FROM inbound_orders; DELETE FROM warehouses;',
  );
  db.prepare('INSERT INTO warehouses (id, name, code, operating, base_stock) VALUES (?, ?, ?, ?, ?)').run(
    state.warehouse.id,
    state.warehouse.name,
    state.warehouse.code,
    state.warehouse.operating ? 1 : 0,
    state.warehouse.baseStock,
  );
  db.prepare('INSERT INTO inbound_orders (id, status, total_pallets) VALUES (?, ?, ?)').run(
    state.order.id,
    state.order.status,
    state.order.totalPallets,
  );
  db.prepare('INSERT INTO trucks (id, code, carrier, driver, status, order_id, target_dock_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    state.truck.id,
    state.truck.code,
    state.truck.carrier,
    state.truck.driver,
    state.truck.status,
    state.truck.orderId,
    state.truck.targetDockId,
  );
  db.prepare('INSERT INTO forklifts (id, code, driver, status, carried_pallet_id) VALUES (?, ?, ?, ?, ?)').run(
    state.forklift.id,
    state.forklift.code,
    state.forklift.driver,
    state.forklift.status,
    state.forklift.carriedPalletId,
  );
  const insertPallet = db.prepare(
    'INSERT INTO pallets (id, order_id, code, goods, boxes, weight_kg, location) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  for (const id of PALLET_IDS) {
    const p = state.pallets[id];
    insertPallet.run(p.id, p.orderId, p.code, p.goods, p.boxes, p.weightKg, p.location);
  }
  const insertDock = db.prepare(
    'INSERT INTO docks (id, warehouse_id, number, status, truck_id, order_id) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const id of DOCK_IDS) {
    const d = state.docks[id];
    insertDock.run(d.id, state.warehouse.id, d.number, d.status, d.truckId, d.orderId);
  }
  const insertReceived = db.prepare(
    'INSERT INTO order_received_pallets (order_id, pallet_id, position) VALUES (?, ?, ?)',
  );
  state.order.receivedPalletIds.forEach((palletId, index) => {
    insertReceived.run(state.order.id, palletId, index + 1);
  });
}

/** 在一个事务里执行 fn；出错时回滚 */
export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
