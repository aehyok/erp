import { expect, test, type Page } from '@playwright/test';
import { PALLET_GOODS, ROWS, type Row } from './expected';
import { advanceTo, boot, clickScene, openListRow, readDetail, settleCamera, startDemo, state, text } from './helpers';

// 详情字段与取值：面板入口和场景入口打开的详情必须一致。
// 取 A 仓 1 号车的 8 个关键时刻：未开始、倒车、靠台、叉取、落位、第二托叉取、第二托落位、出园。

const TIMES = [0, 16, 29, 39, 49, 59, 69, 93];
const rowAt = (t: number): Row => {
  const row = ROWS.find((r) => r.t === t);
  if (!row) throw new Error(`没有 ${t} 秒的预期行`);
  return row;
};

/** A 仓在某一时刻的本地指标 */
function siteA(row: Row): { stock: number; vehicles: number; docks: number; inbound: number } {
  const inbound = row.t >= 69 ? 2 : row.t >= 49 ? 1 : 0;
  return {
    stock: 120 + inbound,
    inbound,
    vehicles: row.t >= 45 ? 2 : 1,
    docks: row.t >= 29 && row.t < 81 ? 1 : 0,
  };
}

/** A 仓 1 号车两个托盘各自的位置和入库状态 */
function palletState(id: 'pallet-a1' | 'pallet-a2', t: number): { location: string; status: string } {
  const pick = id === 'pallet-a1' ? 39 : 59;
  const place = id === 'pallet-a1' ? 49 : 69;
  const slot = id === 'pallet-a1' ? 1 : 2;
  if (t >= place) return { location: `收货区 ${slot} 位`, status: '已入库' };
  if (t >= pick) return { location: '货叉 FL-A', status: '搬运中' };
  return { location: '车厢 TRK-A01', status: '待卸货' };
}

const speedOf = async (page: Page): Promise<number> => (await state(page)).trucks['truck-a1'].speedKmh;

interface Entry {
  key: string;
  available: (row: Row) => boolean;
  open: (page: Page) => Promise<void | false>;
  expected: (row: Row, speedKmh: number) => { type: string; title: string; fields: Record<string, string> };
  /** 打开前先把镜头聚焦到 A 仓，让场景里的对象足够大 */
  focus?: boolean;
}

function palletExpected(id: 'pallet-a1' | 'pallet-a2', row: Row) {
  const code = id === 'pallet-a1' ? 'PAL-A01' : 'PAL-A02';
  const goods = PALLET_GOODS[code];
  const p = palletState(id, row.t);
  return {
    type: '托盘',
    title: code,
    fields: {
      托盘号: code,
      所属入库单: 'IN-A01',
      货品: goods.goods,
      数量: `${goods.boxes} 箱`,
      重量: `${goods.weightKg} kg`,
      当前位置: p.location,
      入库状态: p.status,
    },
  };
}

const ENTRIES: Entry[] = [
  {
    key: '顶栏园区名',
    available: () => true,
    open: (page) => page.getByTestId('warehouse-name').click().then(() => undefined),
    expected: (row) => ({
      type: '园区',
      title: '华东示范仓园区',
      fields: {
        名称: '华东示范仓园区',
        仓库数: '3 座',
        '库存（托）': String(row.kpi[0]),
        在场车辆: String(row.kpi[1]),
        月台占用: `${row.kpi[2]} / 6`,
        今日入库托数: String(row.kpi[0] - 360),
      },
    }),
  },
  {
    key: '仓库切换页签',
    available: () => true,
    open: (page) => page.getByTestId('site-tab-a').click().then(() => undefined),
    expected: (row) => {
      const a = siteA(row);
      return {
        type: '仓库',
        title: '华东示范仓 A 仓',
        fields: {
          名称: '华东示范仓 A 仓',
          编号: 'WH-A',
          运行状态: '运行中',
          '库存（托）': String(a.stock),
          在场车辆: String(a.vehicles),
          月台占用: `${a.docks} / 2`,
          今日入库托数: String(a.inbound),
        },
      };
    },
  },
  {
    key: '场景点击仓库',
    available: () => true,
    focus: true,
    open: async (page) => {
      await clickScene(page, 'warehouse-a');
    },
    expected: (row) => ENTRIES[1].expected(row, 0),
  },
  {
    key: '月台页签',
    available: () => true,
    open: (page) => openListRow(page, 'docks', 'dock-a1'),
    expected: (row) => ({
      type: '月台',
      title: 'A 仓 1 号月台',
      fields: { 编号: 'A 仓 1 号月台', 状态: row.dock.status, 当前车辆: row.dock.vehicle ?? '—', 当前入库单: row.dock.order ?? '—' },
    }),
  },
  {
    key: '场景点击 1 号月台',
    // 卡车靠台期间车尾挡住仓门，只能从月台页签进入
    available: (row) => row.t < 29 || row.t >= 93,
    focus: true,
    open: async (page) => {
      await clickScene(page, 'dock-a1');
    },
    expected: (row) => ENTRIES[3].expected(row, 0),
  },
  {
    key: '月台页签（2 号）',
    available: () => true,
    open: (page) => openListRow(page, 'docks', 'dock-a2'),
    expected: () => ({
      type: '月台',
      title: 'A 仓 2 号月台',
      fields: { 编号: 'A 仓 2 号月台', 状态: '空闲', 当前车辆: '—', 当前入库单: '—' },
    }),
  },
  {
    key: '场景点击 2 号月台',
    available: () => true,
    focus: true,
    open: async (page) => {
      await clickScene(page, 'dock-a2');
    },
    expected: () => ENTRIES[5].expected({} as Row, 0),
  },
  {
    key: '卡车页签',
    available: () => true,
    open: (page) => openListRow(page, 'trucks', 'truck-a1'),
    expected: (row, speedKmh) => ({
      type: '卡车',
      title: 'TRK-A01',
      fields: {
        车辆编号: 'TRK-A01',
        承运商: '示范物流',
        司机: '张师傅',
        作业状态: row.truck.status,
        入库单号: 'IN-A01',
        目标月台: 'A 仓 1 号月台',
        速度: `${speedKmh} km/h`,
        '车上托数 / 总托数': `${row.truck.onboard} / 2`,
        车上托盘: row.truck.pallets.length > 0 ? row.truck.pallets.join(' ') : '—',
        预计剩余时间: `${row.truck.eta} 秒`,
      },
    }),
  },
  {
    key: '场景点击卡车',
    // 出园后只检查面板入口
    available: (row) => row.t < 93,
    open: async (page) => {
      // 先从列表选中并等镜头跟上：车辆位于画面中央，场景点击不受面板遮挡影响
      await openListRow(page, 'trucks', 'truck-a1');
      await settleCamera(page);
      await clickScene(page, 'truck-a1');
    },
    expected: (row, speedKmh) => ENTRIES[7].expected(row, speedKmh),
  },
  {
    key: '叉车页签',
    available: () => true,
    open: (page) => openListRow(page, 'forklifts', 'forklift-a'),
    expected: (row) => ({
      type: '叉车',
      title: 'FL-A',
      fields: { 编号: 'FL-A', 司机: '李工', 状态: row.fl.status, 当前任务: row.fl.task ?? '—', 载货托盘: row.fl.carried ?? '—' },
    }),
  },
  {
    key: '场景点击叉车',
    available: () => true,
    open: async (page) => {
      await openListRow(page, 'forklifts', 'forklift-a');
      await settleCamera(page);
      await clickScene(page, 'forklift-a');
    },
    expected: (row) => ENTRIES[9].expected(row, 0),
  },
  ...(['pallet-a1', 'pallet-a2'] as const).flatMap((id): Entry[] => {
    const code = id === 'pallet-a1' ? 'PAL-A01' : 'PAL-A02';
    const expected = (row: Row) => palletExpected(id, row);
    return [
      {
        key: `卡车详情「车上托盘」${code}`,
        available: (row) => row.truck.pallets.includes(code),
        open: async (page) => {
          await openListRow(page, 'trucks', 'truck-a1');
          await page.getByTestId(`truck-${id}`).click();
        },
        expected,
      },
      {
        key: `叉车详情「载货托盘」${code}`,
        available: (row) => row.fl.carried === code,
        open: async (page) => {
          await openListRow(page, 'forklifts', 'forklift-a');
          await page.getByTestId(`forklift-${id}`).click();
        },
        expected,
      },
      {
        key: `时间轴托盘明细 ${code}`,
        // 时间轴显示当前这辆车：1 号车驶离后不再显示它的托盘
        available: (row) => row.order.id === 'IN-A01',
        open: (page) => page.getByTestId(`timeline-${id}`).click().then(() => undefined),
        expected,
      },
      {
        key: `场景点击托盘 ${code}`,
        // 托盘在车厢内时场景中看不到
        available: (row) => palletState(id, row.t).status !== '待卸货',
        focus: true,
        open: async (page) => {
          // 刚叉取的瞬间托盘还在车厢侧门洞口里、只露出一条窄缝：此时场景中点不到，跳过
          if (!(await clickScene(page, id, true))) return false;
        },
        expected,
      },
    ];
  }),
];

test.describe('详情字段与取值', () => {
  test('按关键时刻核对六类详情；从面板和场景入口打开，同一时刻取值一致', async ({ page }) => {
    test.setTimeout(900_000);
    await boot(page);
    await startDemo(page);
    for (const t of TIMES) {
      const row = rowAt(t);
      await advanceTo(page, t * 1000);
      const at = `${t} 秒`;
      // 列表页签的状态与详情一致
      await page.getByTestId('tab-docks').click();
      expect(await text(page, 'row-dock-a1'), at).toContain(row.dock.status);
      expect(await text(page, 'row-dock-a2'), at).toContain('空闲');
      await page.getByTestId('tab-trucks').click();
      expect(await text(page, 'row-truck-a1'), at).toContain(row.truck.status);
      await page.getByTestId('tab-forklifts').click();
      expect(await text(page, 'row-forklift-a'), at).toContain(row.fl.status);

      const speedKmh = await speedOf(page);
      const seen = new Map<string, string>();
      for (const entry of ENTRIES) {
        if (!entry.available(row)) continue;
        if (entry.focus) {
          await page.getByTestId('site-tab-a').click();
          await settleCamera(page);
        }
        const opened = await entry.open(page);
        if (opened === false) continue;
        await page.clock.runFor(16);
        const detail = await readDetail(page);
        const expected = entry.expected(row, speedKmh);
        expect(detail.type, `${at} ${entry.key} 类型`).toBe(expected.type);
        expect(detail.title, `${at} ${entry.key} 标题`).toBe(expected.title);
        expect(detail.fields, `${at} ${entry.key} 字段`).toEqual(expected.fields);
        // 离场后的完成记录
        if (expected.title === 'TRK-A01' && t >= 93) {
          expect(detail.completion, `${at} ${entry.key} 完成记录`).toContain('IN-A01');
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
    for (const t of [9_000, 22_000]) {
      await advanceTo(page, t);
      await openListRow(page, 'trucks', 'truck-a1');
      const s = await state(page);
      expect(s.trucks['truck-a1'].speedKmh).toBe(Math.round(s.trucks['truck-a1'].speedMs * 3.6));
      expect(s.trucks['truck-a1'].speedKmh).toBeGreaterThan(0);
      expect(await text(page, 'detail-speed')).toBe(`${s.trucks['truck-a1'].speedKmh} km/h`);
    }
    // 靠台后静止
    await advanceTo(page, 40_000);
    await openListRow(page, 'trucks', 'truck-a1');
    expect(await text(page, 'detail-speed')).toBe('0 km/h');
    expect(await text(page, 'detail-eta')).toBe('53 秒');
    // 驶离途中
    await advanceTo(page, 84_000);
    await openListRow(page, 'trucks', 'truck-a1');
    const leaving = await state(page);
    expect(leaving.trucks['truck-a1'].speedKmh).toBeGreaterThan(0);
    expect(await text(page, 'detail-speed')).toBe(`${leaving.trucks['truck-a1'].speedKmh} km/h`);
  });

  test('托盘在货叉上或收货位时可以从场景点击进入', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    await page.getByTestId('site-tab-a').click();
    await settleCamera(page);
    const checks = [
      { t: 39_500, id: 'pallet-a1', code: 'PAL-A01', location: '货叉 FL-A', status: '搬运中' },
      { t: 49_000, id: 'pallet-a1', code: 'PAL-A01', location: '收货区 1 位', status: '已入库' },
      { t: 59_500, id: 'pallet-a2', code: 'PAL-A02', location: '货叉 FL-A', status: '搬运中' },
      { t: 69_000, id: 'pallet-a2', code: 'PAL-A02', location: '收货区 2 位', status: '已入库' },
    ] as const;
    for (const c of checks) {
      await advanceTo(page, c.t);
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
