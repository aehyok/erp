import { expect, test, type Page } from '@playwright/test';
import { advanceTo, boot, camera, clickBlank, dist, focusPoint, openListRow, project, runClock, settleCamera, startDemo, state, text } from './helpers';

// 镜头与交互：全景、聚焦、跟随、自由四种模式，以及点击和拖动的判定。

const CAM = { overview: 'overview', transition: 'transition', follow: 'follow', free: 'free' } as const;

interface PanelRect {
  name: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function panelRects(page: Page): Promise<PanelRect[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-panel]')].map((el) => {
      const r = el.getBoundingClientRect();
      return { name: el.getAttribute('data-panel') ?? '', left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    }),
  );
}

function overlaps(a: PanelRect, b: PanelRect): boolean {
  return a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
}

/** 对象的代表点是否落在面板以外的可见区域内 */
async function inVisibleArea(page: Page, id: string, margin = 8): Promise<boolean> {
  const p = await project(page, id);
  const insets = await page.evaluate(() => window.__WMS_TEST__!.getInsets());
  return !p.behind && p.x >= margin && p.x <= p.width - insets.right - margin && p.y >= insets.top + margin && p.y <= p.height - insets.bottom - margin;
}

test.describe('镜头与交互', () => {
  for (const viewport of [
    { width: 1920, height: 1080 },
    { width: 1366, height: 768 },
  ]) {
    test(`视口 ${viewport.width}×${viewport.height}：全景容纳三座仓库和全部车辆；面板互不遮挡`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await boot(page);
      await startDemo(page);
      // 70 秒：三座仓库各有一辆车在月台卸货、一辆在大门外排队（C 仓 2 号车 65 秒驶入）
      await advanceTo(page, 70_000);

      for (const id of ['warehouse-a', 'warehouse-b', 'warehouse-c', 'dock-a1', 'dock-b2', 'dock-c1', 'forklift-a', 'forklift-b', 'forklift-c', 'truck-a1', 'truck-a2', 'truck-b1', 'truck-b2', 'truck-c1', 'truck-c2']) {
        expect(await inVisibleArea(page, id), `${id} 应在可见区域内`).toBe(true);
      }

      const rects = await panelRects(page);
      expect(rects.length).toBeGreaterThanOrEqual(4);
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          expect(overlaps(rects[i], rects[j]), `${rects[i].name} 与 ${rects[j].name} 不应重叠`).toBe(false);
        }
        expect(rects[i].left, rects[i].name).toBeGreaterThanOrEqual(0);
        expect(rects[i].top, rects[i].name).toBeGreaterThanOrEqual(0);
        expect(rects[i].right, rects[i].name).toBeLessThanOrEqual(viewport.width);
        expect(rects[i].bottom, rects[i].name).toBeLessThanOrEqual(viewport.height);
      }

      // 聚焦单座仓库：焦点落在该仓库上，仓库在可见区域内
      await page.getByTestId('site-tab-b').click();
      await settleCamera(page);
      const cam = await camera(page);
      const focus = await focusPoint(page, 'warehouse-b');
      expect(dist(cam.focus, focus)).toBeLessThan(1e-6);
      expect(await inVisibleArea(page, 'warehouse-b')).toBe(true);
      expect(await inVisibleArea(page, 'truck-b1')).toBe(true);
    });
  }

  test('只有左键且最大位移不超过 5 像素才算点击；点击空白恢复园区详情并退出跟随', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    await advanceTo(page, 40_000);
    const blank = await page.evaluate(() => {
      const t = window.__WMS_TEST__!;
      const insets = t.getInsets();
      for (let y = insets.top + 40; y < window.innerHeight - insets.bottom - 40; y += 40) {
        for (let x = 40; x < window.innerWidth - insets.right - 40; x += 60) {
          const el = document.elementFromPoint(x, y);
          if (el?.getAttribute('data-testid') === 'scene-canvas' && t.pickAt(x, y) === null) return { x, y };
        }
      }
      return null;
    });
    expect(blank).not.toBeNull();
    if (!blank) return;

    // 左键点击空白：选中园区
    await page.mouse.click(blank.x, blank.y);
    await page.clock.runFor(16);
    let s = await state(page);
    expect(s.selection).toEqual({ id: 'campus', source: 'blank' });
    expect(s.camera.mode).toBe(CAM.free);

    // 选中卡车并进入跟随
    await openListRow(page, 'trucks', 'truck-a1');
    await settleCamera(page);
    expect((await camera(page)).mode).toBe(CAM.follow);

    // 左键拖动超过 5 像素：旋转镜头，不触发点击，选中不变
    const before = await camera(page);
    await page.mouse.move(blank.x, blank.y);
    await page.mouse.down();
    await page.mouse.move(blank.x + 120, blank.y + 20, { steps: 6 });
    await page.mouse.up();
    await page.clock.runFor(16);
    s = await state(page);
    expect(s.selection.id).toBe('truck-a1');
    const afterDrag = await camera(page);
    expect(dist(afterDrag.position, before.position)).toBeGreaterThan(1);
    expect(afterDrag.mode).toBe(CAM.follow);

    // 右键拖动：平移，立即退出跟随
    await page.mouse.move(blank.x, blank.y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(blank.x + 80, blank.y + 10, { steps: 4 });
    await page.mouse.up({ button: 'right' });
    await page.clock.runFor(16);
    expect((await camera(page)).mode).toBe(CAM.free);
    expect((await state(page)).selection.id).toBe('truck-a1');

    // 再点空白：恢复园区详情，镜头留在原处
    const free = await camera(page);
    // 镜头已经移动：重新找一个此刻没有命中任何对象的点
    await clickBlank(page);
    s = await state(page);
    expect(s.selection).toEqual({ id: 'campus', source: 'blank' });
    expect(s.camera.mode).toBe(CAM.free);
    expect(dist(s.camera.position, free.position)).toBeLessThan(1e-6);
    expect(await text(page, 'detail-type')).toBe('园区');
  });

  test('跟随中旋转、缩放保持跟随，平移立即退出跟随', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    await advanceTo(page, 20_000);
    await openListRow(page, 'trucks', 'truck-a1');
    await settleCamera(page);
    let cam = await camera(page);
    expect(cam.mode).toBe(CAM.follow);
    expect(cam.targetId).toBe('truck-a1');

    // 滚轮缩放：保持跟随
    await page.mouse.move(700, 500);
    await page.mouse.wheel(0, -300);
    await page.clock.runFor(16);
    cam = await camera(page);
    expect(cam.mode).toBe(CAM.follow);
    expect(cam.targetId).toBe('truck-a1');

    // 左键拖动旋转：保持跟随
    await page.mouse.down();
    await page.mouse.move(820, 520, { steps: 5 });
    await page.mouse.up();
    await page.clock.runFor(16);
    cam = await camera(page);
    expect(cam.mode).toBe(CAM.follow);

    // 右键拖动平移：退出跟随
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(760, 500, { steps: 5 });
    await page.mouse.up({ button: 'right' });
    await page.clock.runFor(16);
    cam = await camera(page);
    expect(cam.mode).toBe(CAM.free);
    expect(cam.targetId).toBeNull();
  });

  test('从面板选中车厢内的托盘：镜头跟随所属卡车，叉取后改为跟随托盘', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    await advanceTo(page, 20_000);
    // 20 秒：托盘还在车厢里
    await page.getByTestId('timeline-pallet-a1').click();
    await page.clock.runFor(16);
    let cam = await camera(page);
    expect(cam.targetId).toBe('truck-a1');
    await settleCamera(page);
    cam = await camera(page);
    expect(cam.mode).toBe(CAM.follow);
    expect(cam.targetId).toBe('truck-a1');
    expect((await state(page)).selection.id).toBe('pallet-a1');

    // 39 秒叉取：正在跟随卡车 → 过渡到托盘
    await advanceTo(page, 39_000);
    cam = await camera(page);
    expect(cam.targetId).toBe('pallet-a1');
    await settleCamera(page);
    cam = await camera(page);
    expect(cam.mode).toBe(CAM.follow);
    expect(cam.targetId).toBe('pallet-a1');
    const focus = await focusPoint(page, 'pallet-a1');
    expect(dist(cam.focus, focus)).toBeLessThan(1e-6);
  });

  test('选中的卡车出园：镜头回到全景，详情恢复园区', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    await advanceTo(page, 85_000);
    await openListRow(page, 'trucks', 'truck-a1');
    await settleCamera(page);
    expect((await camera(page)).mode).toBe(CAM.follow);

    // 93 秒出园
    await advanceTo(page, 93_000);
    let s = await state(page);
    expect(s.selection).toEqual({ id: 'campus', source: 'auto' });
    expect(s.camera.mode).toBe(CAM.transition);
    await settleCamera(page);
    expect((await camera(page)).mode).toBe(CAM.overview);
    expect(await text(page, 'detail-type')).toBe('园区');
    const overviewCam = await camera(page);

    // 之后只显示历史详情
    await openListRow(page, 'trucks', 'truck-a1');
    await page.clock.runFor(16);
    s = await state(page);
    expect(s.selection).toEqual({ id: 'truck-a1', source: 'panel' });
    // 已离场的卡车只打开详情：镜头不动，进入自由模式
    expect(s.camera.mode).toBe(CAM.free);
    expect(dist(s.camera.position, overviewCam.position)).toBeLessThan(1e-6);
    expect(await text(page, 'detail-completion-record')).toContain('IN-A01');
  });

  test('出园时未选中卡车：镜头和详情不变', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    await advanceTo(page, 85_000);
    // 跟随叉车后点空白：退出跟随，选中园区（不是卡车）
    await openListRow(page, 'forklifts', 'forklift-a');
    await settleCamera(page);
    await clickBlank(page);
    const before = await camera(page);
    await advanceTo(page, 93_000);
    const s = await state(page);
    expect(s.selection.id).toBe('campus');
    expect(dist(s.camera.position, before.position)).toBeLessThan(1e-6);
    expect(dist(s.camera.focus, before.focus)).toBeLessThan(1e-6);
  });

  test('用户已退出跟随时，叉取不会自动恢复跟随', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    await advanceTo(page, 30_000);
    await page.getByTestId('timeline-pallet-a1').click();
    await settleCamera(page);
    expect((await camera(page)).targetId).toBe('truck-a1');
    // 用户右键平移：退出跟随，选中仍是托盘
    await page.mouse.move(700, 500);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(780, 500, { steps: 5 });
    await page.mouse.up({ button: 'right' });
    await page.clock.runFor(16);
    const before = await camera(page);
    expect(before.mode).toBe(CAM.free);
    expect(before.targetId).toBeNull();
    expect((await state(page)).selection.id).toBe('pallet-a1');
    await advanceTo(page, 39_000);
    const after = await camera(page);
    expect(after.targetId).toBeNull();
    expect(after.mode).toBe(CAM.free);
    expect(dist(after.position, before.position)).toBeLessThan(1e-6);
  });

  test('仓库切换页签：聚焦对应仓库；全景页签回到全景', async ({ page }) => {
    await boot(page);
    for (const site of ['a', 'b', 'c'] as const) {
      await page.getByTestId(`site-tab-${site}`).click();
      await settleCamera(page);
      const cam = await camera(page);
      expect(dist(cam.focus, await focusPoint(page, `warehouse-${site}`))).toBeLessThan(1e-6);
      expect(await text(page, 'detail-title')).toBe(`华东示范仓 ${site.toUpperCase()} 仓`);
      // 仓库不可移动：过渡结束后为自由模式
      expect(cam.mode).toBe(CAM.free);
    }
    await page.getByTestId('site-tab-campus').click();
    await settleCamera(page);
    expect((await camera(page)).mode).toBe(CAM.overview);
    expect(await text(page, 'detail-title')).toBe('华东示范仓园区');
    // 运行中切换不影响进度
    await startDemo(page);
    await runClock(page, 100);
    await page.getByTestId('site-tab-a').click();
    await settleCamera(page);
    expect((await state(page)).demoStatus).toBe('running');
  });
});
