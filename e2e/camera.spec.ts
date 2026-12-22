import { expect, test, type Page } from '@playwright/test';
import {
  advanceTo,
  boot,
  camera,
  clickBlank,
  clickScene,
  dist,
  focusPoint,
  openListRow,
  pointInRect,
  project,
  readDetail,
  rectsOverlap,
  runClock,
  scenePoint,
  settleCamera,
  startDemo,
  state,
  stepFrames,
  text,
  type Rect,
} from './helpers';

async function panels(page: Page): Promise<Record<string, Rect>> {
  return page.evaluate(() => {
    const out: Record<string, Rect> = {};
    document.querySelectorAll('.panel, [data-panel]').forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const key = el.getAttribute('data-panel') ?? el.getAttribute('data-testid') ?? `panel-${i}`;
      out[key] = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    });
    return out;
  });
}

/** 面板以外的可见区域：左侧到右侧详情面板之间、顶栏与底部面板之间 */
function visibleRect(rects: Record<string, Rect>, width: number, height: number): Rect {
  const top = rects.topbar?.bottom ?? 0;
  const right = rects.detail?.left ?? width;
  const bottom = Math.min(rects.timeline?.top ?? height, rects.list?.top ?? height);
  return { left: 0, top, right, bottom };
}

async function expectCenterVisible(page: Page, id: string, centered = true): Promise<void> {
  const p = await project(page, id);
  const rects = await panels(page);
  for (const [k, r] of Object.entries(rects)) {
    expect(pointInRect(p, r), `${id} 的中心被 ${k} 遮挡`).toBe(false);
  }
  const vis = visibleRect(rects, p.width, p.height);
  expect(p.x, `${id} 超出可见区域`).toBeGreaterThan(vis.left + 8);
  expect(p.x, `${id} 超出可见区域`).toBeLessThan(vis.right - 8);
  expect(p.y, `${id} 超出可见区域`).toBeGreaterThan(vis.top + 8);
  expect(p.y, `${id} 超出可见区域`).toBeLessThan(vis.bottom - 8);
  if (centered) {
    // 聚焦和跟随时位于可见区域的中心
    expect(Math.abs(p.x - (vis.left + vis.right) / 2), `${id} 水平居中`).toBeLessThan(8);
    expect(Math.abs(p.y - (vis.top + vis.bottom) / 2), `${id} 垂直居中`).toBeLessThan(8);
  }
}

for (const vp of [
  { width: 1920, height: 1080 },
  { width: 1366, height: 768 },
]) {
  test.describe(`视口 ${vp.width}×${vp.height}`, () => {
    test.use({ viewport: vp });

    test('面板互不遮挡；聚焦和跟随对象的中心位于面板以外的可见区域', async ({ page }) => {
      await boot(page);
      const rects = await panels(page);
      const keys = Object.keys(rects);
      expect(keys).toEqual(expect.arrayContaining(['topbar', 'detail', 'list', 'timeline', 'camera-toolbar']));
      for (let i = 0; i < keys.length; i++) {
        const r = rects[keys[i]];
        expect(r.left, `${keys[i]} 超出视口`).toBeGreaterThanOrEqual(0);
        expect(r.top, `${keys[i]} 超出视口`).toBeGreaterThanOrEqual(0);
        expect(r.right, `${keys[i]} 超出视口`).toBeLessThanOrEqual(vp.width);
        expect(r.bottom, `${keys[i]} 超出视口`).toBeLessThanOrEqual(vp.height);
        for (let j = i + 1; j < keys.length; j++) {
          expect(rectsOverlap(r, rects[keys[j]]), `${keys[i]} 与 ${keys[j]} 互相遮挡`).toBe(false);
        }
      }

      await startDemo(page);
      await advanceTo(page, 20_000);
      await openListRow(page, 'trucks', 'truck-1');
      await settleCamera(page);
      expect((await camera(page)).mode).toBe('follow');
      await expectCenterVisible(page, 'truck-1');

      await advanceTo(page, 43_000);
      await openListRow(page, 'forklifts', 'forklift-1');
      await settleCamera(page);
      await expectCenterVisible(page, 'forklift-1');

      // 车厢内的托盘：检查所属卡车的中心；叉取后检查托盘的中心
      await page.getByTestId('btn-reset').click();
      await startDemo(page);
      await advanceTo(page, 20_000);
      await page.getByTestId('timeline-pallet-1').click();
      await settleCamera(page);
      expect((await camera(page)).targetId).toBe('truck-1');
      await expectCenterVisible(page, 'truck-1');
      await advanceTo(page, 38_500);
      expect((await camera(page)).targetId).toBe('pallet-1');
      // 过渡中：托盘中心已在可见区域内；过渡结束后位于可见区域中心
      await expectCenterVisible(page, 'pallet-1', false);
      await settleCamera(page);
      await expectCenterVisible(page, 'pallet-1');
      await advanceTo(page, 50_000);
      await expectCenterVisible(page, 'pallet-1');

      // 已离场卡车只显示历史详情
      await advanceTo(page, 89_000);
      await openListRow(page, 'trucks', 'truck-1');
      expect(await text(page, 'detail-head-status')).toBe('已离场');
      expect((await camera(page)).mode).toBe('free');
    });
  });
}

test.describe('镜头与交互', () => {
  test('只有左键且最大位移不超过 5 像素才算点击；点击空白恢复仓库详情并退出跟随', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    await advanceTo(page, 43_000);
    await page.evaluate(() => window.__WMS_TEST__!.snapToOverview());

    // 点击场景中的叉车：选中并进入跟随
    await clickScene(page, 'forklift-1');
    let s = await state(page);
    expect(s.selection).toEqual({ id: 'forklift-1', source: 'scene' });
    await settleCamera(page);
    expect((await camera(page)).mode).toBe('follow');

    // 拖出再拖回原处：旋转镜头，不改变选中对象，保持跟随
    let p = await project(page, 'forklift-1');
    const before = await camera(page);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 120, p.y + 40, { steps: 6 });
    const dragged = await camera(page);
    expect(dragged.mode).toBe('follow');
    expect(dist(dragged.position, before.position)).toBeGreaterThan(1);
    await page.mouse.move(p.x, p.y, { steps: 6 });
    await page.mouse.up();
    await runClock(page, 50);
    expect((await state(page)).selection.id).toBe('forklift-1');
    let after = await camera(page);
    expect(after.mode).toBe('follow');
    expect(after.targetId).toBe('forklift-1');
    // 拖回原处：旋转量只取决于总位移，镜头回到原位；期间没有触发拾取
    expect(dist(after.position, before.position)).toBeLessThan(1e-6);

    // 在面板上松开（画布以外的元素）：按拖动结束处理，不改变选中对象
    p = await project(page, 'forklift-1');
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x - 150, p.y + 60, { steps: 5 });
    await page.mouse.move(p.width - 200, 200, { steps: 5 });
    await page.mouse.up();
    await runClock(page, 50);
    expect((await state(page)).selection.id).toBe('forklift-1');

    // 在视口之外松开：同样按拖动结束处理，不改变选中对象
    p = await project(page, 'forklift-1');
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 100, p.y + 30, { steps: 5 });
    await page.evaluate(() =>
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 5000, clientY: 5000, button: 0, bubbles: true })),
    );
    await page.mouse.up();
    await runClock(page, 50);
    expect((await state(page)).selection.id).toBe('forklift-1');

    // 右键拖动（平移）：不改变选中对象，立即退出跟随
    p = await project(page, 'forklift-1');
    await page.mouse.move(p.x, p.y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(p.x + 80, p.y, { steps: 4 });
    expect((await camera(page)).mode).toBe('free');
    // 必须指定松开右键：默认松开的是左键
    await page.mouse.up({ button: 'right' });
    await runClock(page, 50);
    expect((await state(page)).selection.id).toBe('forklift-1');

    // 位移不超过 5 像素的左键点击：仍按点击处理（点击货叉上的托盘）
    await page.evaluate(() => window.__WMS_TEST__!.snapToOverview());
    // 按下点和松开点（水平偏移 4 像素）都命中托盘
    const pp = await scenePoint(page, 'pallet-1', { offsets: [[4, 0]] });
    expect(pp).not.toBeNull();
    if (!pp) return;
    await page.mouse.move(pp.x, pp.y);
    await page.mouse.down();
    await page.mouse.move(pp.x + 4, pp.y);
    await page.mouse.up();
    await runClock(page, 50);
    s = await state(page);
    expect(s.selection).toEqual({ id: 'pallet-1', source: 'scene' });

    // 位移超过 5 像素：不触发拾取
    await page.evaluate(() => window.__WMS_TEST__!.snapToOverview());
    const pf = await project(page, 'forklift-1');
    await page.mouse.move(pf.x, pf.y);
    await page.mouse.down();
    await page.mouse.move(pf.x + 8, pf.y);
    await page.mouse.up();
    await runClock(page, 50);
    expect((await state(page)).selection.id).toBe('pallet-1');

    // 点击空白：恢复仓库详情，退出跟随，镜头位置和焦点不变
    await clickScene(page, 'forklift-1');
    await settleCamera(page);
    expect((await camera(page)).mode).toBe('follow');
    const camBefore = await camera(page);
    await clickBlank(page);
    s = await state(page);
    expect(s.selection).toEqual({ id: 'warehouse', source: 'blank' });
    expect(await text(page, 'detail-type')).toBe('仓库');
    let camAfter = await camera(page);
    expect(camAfter.mode).toBe('free');
    expect(camAfter.targetId).toBeNull();
    expect(dist(camAfter.position, camBefore.position)).toBeLessThan(1e-6);
    expect(dist(camAfter.focus, camBefore.focus)).toBeLessThan(1e-6);
    // 没有残留的过渡继续移动镜头
    await runClock(page, 500);
    camAfter = await camera(page);
    expect(dist(camAfter.position, camBefore.position)).toBeLessThan(1e-6);
    expect(dist(camAfter.focus, camBefore.focus)).toBeLessThan(1e-6);
  });

  test('跟随中旋转、缩放保持跟随，平移立即退出跟随；选中静止叉车后开始作业，镜头自动跟上', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    await advanceTo(page, 29_000);
    await openListRow(page, 'forklifts', 'forklift-1');
    await settleCamera(page);
    let cam = await camera(page);
    expect(cam.mode).toBe('follow');
    expect(cam.targetId).toBe('forklift-1');
    const f0 = await focusPoint(page, 'forklift-1');
    expect(dist(cam.focus, f0)).toBeLessThan(1e-6);

    // 叉车出发后镜头自动跟上
    await advanceTo(page, 35_000);
    cam = await camera(page);
    const f1 = await focusPoint(page, 'forklift-1');
    expect(dist(f1, f0)).toBeGreaterThan(5);
    expect(cam.mode).toBe('follow');
    expect(dist(cam.focus, f1)).toBeLessThan(1e-6);
    // 镜头位置和焦点一起平移，保持相对距离
    expect(dist(cam.position, cam.focus)).toBeCloseTo(26, 6);

    // 旋转：以对象为中心，保持跟随
    const p = await project(page, 'forklift-1');
    const before = await camera(page);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 150, p.y, { steps: 6 });
    await page.mouse.up();
    await runClock(page, 50);
    cam = await camera(page);
    expect(cam.mode).toBe('follow');
    expect(cam.targetId).toBe('forklift-1');
    expect(dist(cam.focus, await focusPoint(page, 'forklift-1'))).toBeLessThan(1e-6);
    expect(dist(cam.position, before.position)).toBeGreaterThan(1);
    expect(dist(cam.position, cam.focus)).toBeCloseTo(26, 6);

    // 缩放：保持跟随
    const d0 = dist(cam.position, cam.focus);
    await page.mouse.move(p.x, p.y);
    await page.mouse.wheel(0, -400);
    // 滚轮事件在后续帧派发：推进浏览器时间直到镜头距离变化
    for (let i = 0; i < 20; i++) {
      await runClock(page, 50);
      cam = await camera(page);
      if (dist(cam.position, cam.focus) < d0 - 0.5) break;
    }
    expect(cam.mode).toBe('follow');
    expect(cam.targetId).toBe('forklift-1');
    expect(dist(cam.position, cam.focus)).toBeLessThan(d0);

    // 平移：立即退出跟随
    await page.mouse.move(p.x, p.y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(p.x + 60, p.y, { steps: 3 });
    cam = await camera(page);
    expect(cam.mode).toBe('free');
    expect(cam.targetId).toBeNull();
    await page.mouse.up({ button: 'right' });

    // 暂停时旋转、缩放同样可用
    await page.getByTestId('btn-primary').click();
    expect((await state(page)).demoStatus).toBe('paused');
    await openListRow(page, 'forklifts', 'forklift-1');
    await settleCamera(page);
    const q = await project(page, 'forklift-1');
    await page.mouse.move(q.x, q.y);
    await page.mouse.wheel(0, 300);
    await runClock(page, 50);
    expect((await camera(page)).mode).toBe('follow');
    expect((await state(page)).demoStatus).toBe('paused');
  });

  test('过渡期间对象移动：进度从 0 到 1，结束时对准移动对象的当前位置', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    await advanceTo(page, 20_000);
    await openListRow(page, 'trucks', 'truck-1');
    const start = await camera(page);
    expect(start.mode).toBe('transition');
    expect(start.targetId).toBe('truck-1');
    expect(start.progress).toBeLessThan(0.01);

    const progress: number[] = [];
    for (let i = 0; i < 24; i++) {
      // 逐帧推进模拟时间使对象移动，同时推进浏览器时间驱动 GSAP 过渡
      await stepFrames(page, 50, 1);
      await runClock(page, 50);
      progress.push((await camera(page)).progress);
    }
    expect(progress[0]).toBeLessThan(0.1);
    expect(progress[progress.length - 1]).toBe(1);
    for (let i = 1; i < progress.length; i++) expect(progress[i]).toBeGreaterThanOrEqual(progress[i - 1]);
    const end = await camera(page);
    expect(end.mode).toBe('follow');
    expect(end.targetId).toBe('truck-1');
    expect((await state(page)).simTimeMs).toBe(21_200);
    expect(dist(end.focus, await focusPoint(page, 'truck-1'))).toBeLessThan(1e-6);
  });

  test('从面板选中车厢内的托盘：详情为托盘，镜头跟随卡车，叉取后改为跟随托盘', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    await advanceTo(page, 20_000);

    // PAL-01：从卡车详情的「车上托盘」进入
    await openListRow(page, 'trucks', 'truck-1');
    await page.getByTestId('truck-pallet-1').click();
    await page.clock.runFor(16);
    let s = await state(page);
    expect(s.selection).toEqual({ id: 'pallet-1', source: 'panel' });
    expect(await text(page, 'detail-title')).toBe('PAL-01');
    expect(await text(page, 'detail-type')).toBe('托盘');
    expect(s.visible['pallet-1']).toBe(false);
    let cam = await camera(page);
    expect(cam.mode).toBe('transition');
    expect(cam.targetId).toBe('truck-1');
    await settleCamera(page);
    cam = await camera(page);
    expect(cam.mode).toBe('follow');
    expect(cam.targetId).toBe('truck-1');
    expect(dist(cam.focus, await focusPoint(page, 'truck-1'))).toBeLessThan(1e-6);

    // 38 秒叉取：自动改为跟随托盘本身
    await advanceTo(page, 38_100);
    cam = await camera(page);
    expect(cam.targetId).toBe('pallet-1');
    expect(cam.mode).toBe('transition');
    await settleCamera(page);
    cam = await camera(page);
    expect(cam.mode).toBe('follow');
    expect(cam.targetId).toBe('pallet-1');
    expect(dist(cam.focus, await focusPoint(page, 'pallet-1'))).toBeLessThan(1e-6);
    expect((await state(page)).selection.id).toBe('pallet-1');

    // 落位后继续跟随
    await advanceTo(page, 50_000);
    cam = await camera(page);
    expect(cam.mode).toBe('follow');
    expect(cam.targetId).toBe('pallet-1');
    expect(dist(cam.focus, await focusPoint(page, 'pallet-1'))).toBeLessThan(1e-6);
    expect(await text(page, 'detail-location')).toBe('收货区 A 位');

    // PAL-02：从时间轴进入，叉取发生在过渡中：进度不重置，过渡结束后跟随该托盘
    await advanceTo(page, 57_500);
    await page.getByTestId('timeline-pallet-2').click();
    await page.clock.runFor(16);
    cam = await camera(page);
    expect(cam.mode).toBe('transition');
    expect(cam.targetId).toBe('truck-1');
    expect(cam.progress).toBeLessThan(0.01);
    await runClock(page, 300);
    const mid = await camera(page);
    expect(mid.progress).toBeGreaterThan(0.05);
    expect(mid.progress).toBeLessThan(0.9);
    await advanceTo(page, 58_100);
    cam = await camera(page);
    expect(cam.targetId).toBe('pallet-2');
    expect(cam.mode).toBe('transition');
    expect(cam.progress).toBeGreaterThanOrEqual(mid.progress - 1e-9);
    expect(cam.progress).toBeLessThan(1);
    await runClock(page, 1000);
    cam = await camera(page);
    expect(cam.mode).toBe('follow');
    expect(cam.targetId).toBe('pallet-2');
    await advanceTo(page, 70_000);
    expect((await camera(page)).targetId).toBe('pallet-2');
    expect((await state(page)).selection.id).toBe('pallet-2');
  });

  test('用户已退出跟随时，叉取不会自动恢复跟随', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    await advanceTo(page, 20_000);
    await page.getByTestId('timeline-pallet-1').click();
    await settleCamera(page);
    expect((await camera(page)).mode).toBe('follow');
    // 平移镜头退出跟随，选中对象仍是该托盘
    const p = await project(page, 'truck-1');
    await page.mouse.move(p.x, p.y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(p.x + 60, p.y, { steps: 3 });
    await page.mouse.up({ button: 'right' });
    expect((await camera(page)).mode).toBe('free');
    await advanceTo(page, 38_100);
    const cam = await camera(page);
    expect(cam.mode).toBe('free');
    expect(cam.targetId).toBeNull();
    expect((await state(page)).selection.id).toBe('pallet-1');
  });

  test('选中的卡车在 88 秒出园：镜头回到全景，详情恢复仓库；之后只显示历史详情', async ({ page }) => {
    await boot(page);
    const initial = await camera(page);
    expect(initial.mode).toBe('overview');
    await startDemo(page);
    await advanceTo(page, 85_000);
    await openListRow(page, 'trucks', 'truck-1');
    await settleCamera(page);
    expect((await camera(page)).mode).toBe('follow');

    await advanceTo(page, 88_000);
    const s = await state(page);
    expect(s.selection.id).toBe('warehouse');
    expect(s.visible['truck-1']).toBe(false);
    expect(s.business.truck.status).toBe('departed');
    let cam = await camera(page);
    expect(cam.targetId).toBeNull();
    await runClock(page, 1000);
    cam = await camera(page);
    expect(cam.mode).toBe('overview');
    expect(dist(cam.position, initial.position)).toBeLessThan(1e-6);
    expect(dist(cam.focus, initial.focus)).toBeLessThan(1e-6);
    expect(await text(page, 'detail-type')).toBe('仓库');

    // 出园后再从卡车页签选中 TRK-01：只打开历史详情
    await openListRow(page, 'trucks', 'truck-1');
    cam = await camera(page);
    expect(cam.mode).toBe('free');
    expect(cam.targetId).toBeNull();
    const pos = cam.position;
    const foc = cam.focus;
    await runClock(page, 2000);
    cam = await camera(page);
    expect(cam.mode).toBe('free');
    expect(cam.targetId).toBeNull();
    expect(dist(cam.position, pos)).toBeLessThan(1e-9);
    expect(dist(cam.focus, foc)).toBeLessThan(1e-9);
    expect(await text(page, 'detail-head-status')).toBe('已离场');
    expect((await readDetail(page)).completion).toContain('IN-001');
    const lit = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid^="step-"]')].map((el) => el.getAttribute('data-lit') === 'true'),
    );
    expect(lit.every(Boolean)).toBe(true);
  });

  test('出园时未选中卡车：镜头和详情不变', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    await advanceTo(page, 85_000);
    await openListRow(page, 'forklifts', 'forklift-1');
    await settleCamera(page);
    await advanceTo(page, 88_000);
    const cam = await camera(page);
    expect(cam.mode).toBe('follow');
    expect(cam.targetId).toBe('forklift-1');
    expect((await state(page)).selection.id).toBe('forklift-1');
    expect(await text(page, 'detail-title')).toBe('FL-01');
  });
});
