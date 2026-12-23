import type { DatabaseSync } from 'node:sqlite';
import type {
  BusinessState,
  Dock,
  DockId,
  DockStatus,
  Forklift,
  ForkliftId,
  ForkliftStatus,
  InboundOrder,
  OrderId,
  OrderStatus,
  Pallet,
  PalletId,
  PalletLocation,
  SiteId,
  SiteState,
  Truck,
  TruckId,
  TruckStatus,
  Warehouse,
  WarehouseId,
} from '../src/domain/types.ts';
import {
  SITE_IDS,
  dockIds,
  forkliftId,
  orderIds,
  palletIds,
  truckIds,
  warehouseId,
} from '../src/domain/types.ts';

// 业务状态与 SQLite 表之间的映射。只做读写，不管理事务（由调用方负责）。
// 每张表一次读出全部行，再按仓库组装；数据量很小（几十行）。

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

function byId<T extends { id: string }>(rows: unknown[]): Map<string, T> {
  return new Map((rows as T[]).map((row) => [row.id, row]));
}

function must<T>(map: Map<string, T>, id: string, what: string): T {
  const row = map.get(id);
  if (!row) throw new Error(`数据库中缺少${what} ${id}`);
  return row;
}

/** 从表中读出当前业务状态 */
export function readBusinessState(db: DatabaseSync): BusinessState {
  const warehouses = byId<WarehouseRow>(db.prepare('SELECT id, name, code, operating, base_stock FROM warehouses').all());
  const docks = byId<DockRow>(db.prepare('SELECT id, number, status, truck_id, order_id FROM docks').all());
  const trucks = byId<TruckRow>(db.prepare('SELECT id, code, carrier, driver, status, order_id, target_dock_id FROM trucks').all());
  const forklifts = byId<ForkliftRow>(db.prepare('SELECT id, code, driver, status, carried_pallet_id FROM forklifts').all());
  const orders = byId<OrderRow>(db.prepare('SELECT id, status, total_pallets FROM inbound_orders').all());
  const pallets = byId<PalletRow>(db.prepare('SELECT id, order_id, code, goods, boxes, weight_kg, location FROM pallets').all());
  const received = db.prepare('SELECT order_id, pallet_id FROM order_received_pallets ORDER BY order_id, position').all() as {
    order_id: string;
    pallet_id: string;
  }[];

  const sites = {} as Record<SiteId, SiteState>;
  for (const siteId of SITE_IDS) {
    const w = must(warehouses, warehouseId(siteId), '仓库');
    const warehouse: Warehouse = {
      id: w.id as WarehouseId,
      siteId,
      name: w.name,
      code: w.code,
      operating: w.operating === 1,
      baseStock: w.base_stock,
    };

    const siteDocks = {} as Record<DockId, Dock>;
    for (const id of dockIds(siteId)) {
      const row = must(docks, id, '月台');
      siteDocks[id] = {
        id,
        siteId,
        number: row.number,
        status: row.status as DockStatus,
        truckId: (row.truck_id as Dock['truckId']) ?? null,
        orderId: (row.order_id as Dock['orderId']) ?? null,
      };
    }

    const siteTrucks = {} as Record<TruckId, Truck>;
    for (const id of truckIds(siteId)) {
      const row = must(trucks, id, '卡车');
      siteTrucks[id] = {
        id,
        siteId,
        code: row.code,
        carrier: row.carrier,
        driver: row.driver,
        status: row.status as TruckStatus,
        orderId: row.order_id as Truck['orderId'],
        targetDockId: row.target_dock_id as Truck['targetDockId'],
      };
    }

    const f = must(forklifts, forkliftId(siteId), '叉车');
    const forklift: Forklift = {
      id: f.id as ForkliftId,
      siteId,
      code: f.code,
      driver: f.driver,
      status: f.status as ForkliftStatus,
      carriedPalletId: (f.carried_pallet_id as PalletId | null) ?? null,
    };

    const siteOrders = {} as Record<OrderId, InboundOrder>;
    for (const id of orderIds(siteId)) {
      const row = must(orders, id, '入库单');
      siteOrders[id] = {
        id,
        siteId,
        status: row.status as OrderStatus,
        totalPallets: row.total_pallets,
        receivedPalletIds: received.filter((r) => r.order_id === id).map((r) => r.pallet_id as PalletId),
      };
    }

    const sitePallets = {} as Record<PalletId, Pallet>;
    for (const id of palletIds(siteId)) {
      const row = must(pallets, id, '托盘');
      sitePallets[id] = {
        id,
        siteId,
        code: row.code,
        orderId: row.order_id as Pallet['orderId'],
        goods: row.goods,
        boxes: row.boxes,
        weightKg: row.weight_kg,
        location: row.location as PalletLocation,
      };
    }

    sites[siteId] = { warehouse, docks: siteDocks, trucks: siteTrucks, forklift, pallets: sitePallets, orders: siteOrders };
  }
  return { sites };
}

/** 用给定状态整体替换实体表（先清空再写入）。数据量很小，整体替换比逐字段比对更简单可靠。 */
export function writeBusinessState(db: DatabaseSync, state: BusinessState): void {
  db.exec(
    'DELETE FROM order_received_pallets; DELETE FROM pallets; DELETE FROM docks; DELETE FROM trucks; DELETE FROM forklifts; DELETE FROM inbound_orders; DELETE FROM warehouses;',
  );
  const insertWarehouse = db.prepare('INSERT INTO warehouses (id, name, code, operating, base_stock) VALUES (?, ?, ?, ?, ?)');
  const insertDock = db.prepare('INSERT INTO docks (id, warehouse_id, number, status, truck_id, order_id) VALUES (?, ?, ?, ?, ?, ?)');
  const insertTruck = db.prepare(
    'INSERT INTO trucks (id, warehouse_id, code, carrier, driver, status, order_id, target_dock_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const insertForklift = db.prepare('INSERT INTO forklifts (id, warehouse_id, code, driver, status, carried_pallet_id) VALUES (?, ?, ?, ?, ?, ?)');
  const insertOrder = db.prepare('INSERT INTO inbound_orders (id, warehouse_id, status, total_pallets) VALUES (?, ?, ?, ?)');
  const insertPallet = db.prepare(
    'INSERT INTO pallets (id, warehouse_id, order_id, code, goods, boxes, weight_kg, location) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const insertReceived = db.prepare('INSERT INTO order_received_pallets (order_id, pallet_id, position) VALUES (?, ?, ?)');

  for (const siteId of SITE_IDS) {
    const site = state.sites[siteId];
    const w = site.warehouse;
    insertWarehouse.run(w.id, w.name, w.code, w.operating ? 1 : 0, w.baseStock);
    for (const id of dockIds(siteId)) {
      const d = site.docks[id];
      insertDock.run(d.id, w.id, d.number, d.status, d.truckId, d.orderId);
    }
    for (const id of truckIds(siteId)) {
      const t = site.trucks[id];
      insertTruck.run(t.id, w.id, t.code, t.carrier, t.driver, t.status, t.orderId, t.targetDockId);
    }
    const f = site.forklift;
    insertForklift.run(f.id, w.id, f.code, f.driver, f.status, f.carriedPalletId);
    for (const id of orderIds(siteId)) {
      const o = site.orders[id];
      insertOrder.run(o.id, w.id, o.status, o.totalPallets);
    }
    for (const id of palletIds(siteId)) {
      const p = site.pallets[id];
      insertPallet.run(p.id, w.id, p.orderId, p.code, p.goods, p.boxes, p.weightKg, p.location);
    }
    // 已收托盘关联行引用托盘，必须在托盘写入之后
    for (const id of orderIds(siteId)) {
      site.orders[id].receivedPalletIds.forEach((palletId, index) => {
        insertReceived.run(id, palletId, index + 1);
      });
    }
  }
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
