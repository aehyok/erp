import type { BusinessState } from '../domain/types.ts';

// 模拟初始数据，名称均为虚构。每次重置都从这里重新生成，不复用旧对象。

export function createInitialBusiness(): BusinessState {
  return {
    warehouse: { id: 'warehouse', name: '华东示范仓', code: 'WH-01', operating: true, baseStock: 120 },
    docks: {
      'dock-1': { id: 'dock-1', number: 1, status: 'reserved', truckId: 'truck-1', orderId: 'IN-001' },
      'dock-2': { id: 'dock-2', number: 2, status: 'free', truckId: null, orderId: null },
    },
    truck: {
      id: 'truck-1',
      code: 'TRK-01',
      carrier: '示范物流',
      driver: '张师傅',
      status: 'waiting',
      orderId: 'IN-001',
      targetDockId: 'dock-1',
    },
    forklift: { id: 'forklift-1', code: 'FL-01', driver: '李工', status: 'standby', carriedPalletId: null },
    pallets: {
      'pallet-1': {
        id: 'pallet-1',
        code: 'PAL-01',
        orderId: 'IN-001',
        goods: '瓦楞纸箱（中）',
        boxes: 48,
        weightKg: 320,
        location: 'truck',
      },
      'pallet-2': {
        id: 'pallet-2',
        code: 'PAL-02',
        orderId: 'IN-001',
        goods: '瓦楞纸箱（中）',
        boxes: 48,
        weightKg: 320,
        location: 'truck',
      },
    },
    order: { id: 'IN-001', status: 'pending', totalPallets: 2, receivedPalletIds: [] },
  };
}
