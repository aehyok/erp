import { expect, test, type Page } from '@playwright/test';
import { DOCK_2_FIELDS, ROWS, dockFields, forkliftFields, palletFields, truckFields, warehouseFields, type Row } from './expected';
import { advanceTo, boot, clickScene, openListRow, readDetail, startDemo, state, text } from './helpers';

// 第 2.1 节对象入口：两个入口都可用时，打开的详情必须一致。

interface Entry {
  key: string;
  /** 该入口在当前时刻是否可用 */
  available: (row: Row) => boolean;
  /** 打开入口；返回 false 表示此刻场景中点不到该对象 */
  open: (page: Page) => Promise<void | false>;
  expected: (row: Row) => { type: string; title: string; fields: Record<string, string> };
}

const snap = (page: Page) => page.evaluate(() => window.__WMS_TEST__!.snapToOverview());

const ENTRIES: Entry[] = [
  {
    key: '顶栏仓库名',
    available: () => true,
    open: (page) => page.getByTestId('warehouse-name').click().then(() => undefined),
    expected: (row) => ({ type: '仓库', title: '华东示范仓', fields: warehouseFields(row) }),
  },
  {
    key: '场景点击仓库',
    available: () => true,
    open: async (page) => {
      await snap(page);
      await clickScene(page, 'warehouse');
    },
    expected: (row) => ({ type: '仓库', title: '华东示范仓', fields: warehouseFields(row) }),
  },
  {
    key: '月台页签',
    available: () => true,
    open: (page) => openListRow(page, 'docks', 'dock-1'),
    expected: (row) => ({ type: '月台', title: '1 号月台', fields: dockFields(1, row.dock) }),
  },
  {
    key: '场景点击 1 号月台',
    // 卡车靠台期间车尾挡住仓门，只能从月台页签进入
    available: (row) => row.t < 28 || row.t >= 88,
    open: async (page) => {
      await snap(page);
      await clickScene(page, 'dock-1');
    },
    expected: (row) => ({ type: '月台', title: '1 号月台', fields: dockFields(1, row.dock) }),
  },
  {
    key: '月台页签（2 号）',
    available: () => true,
    open: (page) => openListRow(page, 'docks', 'dock-2'),
    expected: () => ({ type: '月台', title: '2 号月台', fields: DOCK_2_FIELDS }),
  },
  {
    key: '场景点击 2 号月台',
    available: () => true,
    open: async (page) => {
      await snap(page);
      await clickScene(page, 'dock-2');
    },
    expected: () => ({ type: '月台', title: '2 号月台', fields: DOCK_2_FIELDS }),
  },
  {
    key: '卡车页签',
    available: () => true,
    open: (page) => openListRow(page, 'trucks', 'truck-1'),
    expected: (row) => ({ type: '卡车', title: 'TRK-01', fields: truckFields(row) }),
  },
  {
    key: '场景点击卡车',
    // 出园后只检查面板入口
    available: (row) => row.t < 88,
    open: async (page) => {
      await snap(page);
      await clickScene(page, 'truck-1');
    },
    expected: (row) => ({ type: '卡车', title: 'TRK-01', fields: truckFields(row) }),
  },
  {
    key: '叉车页签',
    available: () => true,
    open: (page) => openListRow(page, 'forklifts', 'forklift-1'),
    expected: (row) => ({ type: '叉车', title: 'FL-01', fields: forkliftFields(row) }),
  },
  {
    key: '场景点击叉车',
    available: () => true,
    open: async (page) => {
      await snap(page);
      await clickScene(page, 'forklift-1');
    },
    expected: (row) => ({ type: '叉车', title: 'FL-01', fields: forkliftFields(row) }),
  },
  ...(['PAL-01', 'PAL-02'] as const).flatMap((code): Entry[] => {
    const n = code === 'PAL-01' ? 1 : 2;
    const p = (row: Row) => (n === 1 ? row.p1 : row.p2);
    const expected = (row: Row) => ({ type: '托盘', title: code, fields: palletFields(code, p(row)) });
    return [
      {
        key: `卡车详情「车上托盘」${code}`,
        available: (row) => row.truck.pallets.includes(code),
        open: async (page) => {
          await openListRow(page, 'trucks', 'truck-1');
          await page.getByTestId(`truck-pallet-${n}`).click();
        },
        expected,
      },
      {
        key: `叉车详情「载货托盘」${code}`,
        available: (row) => row.forklift.carried === code,
        open: async (page) => {
          await openListRow(page, 'forklifts', 'forklift-1');
          await page.getByTestId(`forklift-pallet-${n}`).click();
        },
        expected,
      },
      {
        key: `时间轴托盘明细 ${code}`,
        available: () => true,
        open: (page) => page.getByTestId(`timeline-pallet-${n}`).click().then(() => undefined),
        expected,
      },
      {
        key: `场景点击托盘 ${code}`,
        // 托盘在车厢内时场景中看不到；出园后也仍可见（托盘留在收货位）
        available: (row) => p(row).location !== '车厢',
        open: async (page) => {
          await snap(page);
          // 刚叉取的瞬间托盘还在车厢侧门洞口里、只露出一条窄缝：此时场景中点不到，跳过
          if (!(await clickScene(page, `pallet-${n}`, true))) return false;
        },
        expected,
      },
    ];
  }),
];

test.describe('详情字段与取值', () => {
  test('按关键时刻字段预期表逐行核对五类对象和入库单；从所有可用入口打开，同一时刻取值一致', async ({ page }) => {
    test.setTimeout(600_000);
    await boot(page);
    await startDemo(page);
    for (const row of ROWS) {
      await advanceTo(page, row.t * 1000);
      const at = `${row.t} 秒`;
      // 列表页签的状态与详情一致
      await page.getByTestId('tab-docks').click();
      expect(await text(page, 'row-dock-1'), at).toContain(row.dock.status);
      expect(await text(page, 'row-dock-2'), at).toContain('空闲');
      await page.getByTestId('tab-trucks').click();
      expect(await text(page, 'row-truck-1'), at).toContain(row.truck.status);
      await page.getByTestId('tab-forklifts').click();
      expect(await text(page, 'row-forklift-1'), at).toContain(row.forklift.status);

      const seen = new Map<string, string>();
      for (const entry of ENTRIES) {
        if (!entry.available(row)) continue;
        const opened = await entry.open(page);
        if (opened === false) continue;
        await page.clock.runFor(16);
        const detail = await readDetail(page);
        const expected = entry.expected(row);
        expect(detail.type, `${at} ${entry.key} 类型`).toBe(expected.type);
        expect(detail.title, `${at} ${entry.key} 标题`).toBe(expected.title);
        expect(detail.fields, `${at} ${entry.key} 字段`).toEqual(expected.fields);
        // 离场后的完成记录
        if (expected.title === 'TRK-01' && row.t >= 88) {
          expect(detail.completion, `${at} ${entry.key} 完成记录`).toContain('IN-001');
        } else {
          expect(detail.completion, `${at} ${entry.key}`).toBeNull();
        }
        const signature = JSON.stringify(detail.fields);
        const first = seen.get(expected.title);
        if (first === undefined) seen.set(expected.title, signature);
        else expect(signature, `${at} ${expected.title} 两个入口取值不一致`).toBe(first);
      }
    }
  });

  test('行驶中的连续字段：速度按米每秒乘以 3.6 取整，倒车时为正值', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    for (const t of [9_000, 20_000]) {
      await advanceTo(page, t);
      await openListRow(page, 'trucks', 'truck-1');
      const s = await state(page);
      expect(s.truck.speedKmh).toBe(Math.round(s.truck.speedMs * 3.6));
      expect(s.truck.speedKmh).toBeGreaterThan(0);
      expect(await text(page, 'detail-speed')).toBe(`${s.truck.speedKmh} km/h`);
    }
    // 靠台后静止
    await advanceTo(page, 40_000);
    await openListRow(page, 'trucks', 'truck-1');
    expect(await text(page, 'detail-speed')).toBe('0 km/h');
    expect(await text(page, 'detail-eta')).toBe('48 秒');
    // 驶离途中
    await advanceTo(page, 84_000);
    await openListRow(page, 'trucks', 'truck-1');
    const leaving = await state(page);
    expect(leaving.truck.speedKmh).toBeGreaterThan(0);
    expect(await text(page, 'detail-speed')).toBe(`${leaving.truck.speedKmh} km/h`);
  });

  test('托盘在货叉上或收货位时可以从场景点击进入', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    // 叉车已退出车厢、托盘在货叉上；以及落位之后
    const checks = [
      { t: 39_500, id: 'pallet-1', code: 'PAL-01', location: '货叉 FL-01', status: '搬运中' },
      { t: 49_000, id: 'pallet-1', code: 'PAL-01', location: '收货区 A 位', status: '已入库' },
      { t: 59_500, id: 'pallet-2', code: 'PAL-02', location: '货叉 FL-01', status: '搬运中' },
      { t: 69_000, id: 'pallet-2', code: 'PAL-02', location: '收货区 B 位', status: '已入库' },
    ];
    for (const c of checks) {
      await advanceTo(page, c.t);
      await page.evaluate(() => window.__WMS_TEST__!.snapToOverview());
      const clicked = await clickScene(page, c.id);
      expect(clicked, `${c.t} 毫秒 ${c.code}`).toBe(true);
      const s = await state(page);
      expect(s.selection).toEqual({ id: c.id, source: 'scene' });
      const detail = await readDetail(page);
      expect(detail.type).toBe('托盘');
      expect(detail.title).toBe(c.code);
      expect(detail.fields['当前位置']).toBe(c.location);
      expect(detail.fields['入库状态']).toBe(c.status);
    }
  });
});
