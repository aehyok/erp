import type { BusinessState, Dock, InboundOrder, Pallet, SiteId, SiteState, Truck } from '../domain/types.ts';
import {
  SITE_IDS,
  dockIds,
  forkliftId,
  orderIds,
  palletIds,
  palletIdsOfOrder,
  truckIds,
  warehouseId,
} from '../domain/types.ts';
import { entityCode } from '../domain/labels.ts';

// 模拟初始数据，名称均为虚构。每次重置都从这里重新生成，不复用旧对象。

const SITE_NAME: Record<SiteId, string> = {
  a: '华东示范仓 A 仓',
  b: '华东示范仓 B 仓',
  c: '华东示范仓 C 仓',
};

const FORKLIFT_DRIVER: Record<SiteId, string> = { a: '李工', b: '陈工', c: '周工' };

const CARRIERS = ['示范物流', '远航货运', '恒通供应链'] as const;
const DRIVERS = ['张师傅', '王师傅', '赵师傅', '孙师傅', '钱师傅', '郑师傅', '冯师傅', '褚师傅', '卫师傅'] as const;

const GOODS = [
  { goods: '瓦楞纸箱（中）', boxes: 48, weightKg: 320 },
  { goods: '保温箱', boxes: 36, weightKg: 280 },
  { goods: '周转箱', boxes: 60, weightKg: 410 },
  { goods: '瓦楞纸箱（大）', boxes: 24, weightKg: 360 },
  { goods: '泡沫箱', boxes: 40, weightKg: 180 },
  { goods: '纸箱（配件）', boxes: 72, weightKg: 450 },
] as const;

/** 每座仓库的账面初始库存（托） */
export const BASE_STOCK = 120;

function createSite(siteId: SiteId): SiteState {
  const siteIndex = SITE_IDS.indexOf(siteId);
  const docks = {} as Record<Dock['id'], Dock>;
  for (const [i, id] of dockIds(siteId).entries()) {
    docks[id] = { id, siteId, number: i + 1, status: 'free', truckId: null, orderId: null };
  }

  const trucks = {} as Record<Truck['id'], Truck>;
  const orders = {} as Record<InboundOrder['id'], InboundOrder>;
  const pallets = {} as Record<Pallet['id'], Pallet>;
  for (const [i, id] of truckIds(siteId).entries()) {
    const orderId = orderIds(siteId)[i];
    trucks[id] = {
      id,
      siteId,
      code: entityCode(id),
      carrier: CARRIERS[(siteIndex + i) % CARRIERS.length],
      driver: DRIVERS[(siteIndex * 3 + i) % DRIVERS.length],
      status: 'scheduled',
      orderId,
      targetDockId: dockIds(siteId)[0],
    };
    orders[orderId] = { id: orderId, siteId, status: 'pending', totalPallets: 2, receivedPalletIds: [] };
    for (const palletId of palletIdsOfOrder(orderId)) {
      const goods = GOODS[(siteIndex * 2 + palletIds(siteId).indexOf(palletId)) % GOODS.length];
      pallets[palletId] = {
        id: palletId,
        siteId,
        code: entityCode(palletId),
        orderId,
        goods: goods.goods,
        boxes: goods.boxes,
        weightKg: goods.weightKg,
        location: 'truck',
      };
    }
  }

  return {
    warehouse: {
      id: warehouseId(siteId),
      siteId,
      name: SITE_NAME[siteId],
      code: entityCode(warehouseId(siteId)),
      operating: true,
      baseStock: BASE_STOCK,
    },
    docks,
    trucks,
    forklift: {
      id: forkliftId(siteId),
      siteId,
      code: entityCode(forkliftId(siteId)),
      driver: FORKLIFT_DRIVER[siteId],
      status: 'standby',
      carriedPalletId: null,
    },
    pallets,
    orders,
  };
}

export function createInitialBusiness(): BusinessState {
  const sites = {} as Record<SiteId, SiteState>;
  for (const id of SITE_IDS) sites[id] = createSite(id);
  return { sites };
}
