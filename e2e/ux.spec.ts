import { expect, test, type Page } from '@playwright/test';
import {
  INSTALL_TIME,
  PAUSE_TIME,
  advanceTo,
  boot,
  camera,
  dist,
  openListRow,
  project,
  runClock,
  scenePoint,
  sceneStats,
  settleCamera,
  startDemo,
  state,
  text,
} from './helpers';

// 交互反馈与健壮性：悬停、键盘快捷键、加载与异常提示。

const hover = (page: Page) => page.evaluate(() => window.__WMS_TEST__!.getHover());
const ui = (page: Page) => page.evaluate(() => window.__WMS_TEST__!.getUiState());
const count = (page: Page, testId: string) =>
  page.evaluate((id) => document.querySelectorAll(`[data-testid="${id}"]`).length, testId);
const canvasCursor = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="scene-canvas"]')!).cursor);

/** 可见区域内一个没有命中任何对象、直接落在画布上的点 */
function blankPoint(page: Page): Promise<{ x: number; y: number } | null> {
  return page.evaluate(() => {
    const t = window.__WMS_TEST__!;
    const insets = t.getInsets();
    for (let y = insets.top + 40; y < window.innerHeight - insets.bottom - 40; y += 50) {
      for (let x = 40; x < window.innerWidth - insets.right - 40; x += 70) {
        const el = document.elementFromPoint(x, y);
        if (el?.getAttribute('data-testid') === 'scene-canvas' && t.pickAt(x, y) === null) return { x, y };
      }
    }
    return null;
  });
}

test.describe('交互反馈与健壮性', () => {
  test('悬停：光标变为 pointer、显示更淡的描边；移开、拖动或离开画布时取消；不改变选中和状态', async ({ page }) => {
    await boot(page);
    await startDemo(page);
    await advanceTo(page, 29_000);
    // 聚焦 A 仓：全景下叉车只有十几个像素宽
    await page.getByTestId('site-tab-a').click();
    await settleCamera(page);
    const before = await state(page);

    // 悬停场景中的叉车
    const f = await scenePoint(page, 'forklift-a');
    expect(f).not.toBeNull();
    if (!f) return;
    await page.mouse.move(f.x, f.y);
    await runClock(page, 32);
    let h = await hover(page);
    expect(h.id).toBe('forklift-a');
    expect(h.outlineVisible).toBe(true);
    expect(h.outlineOpacity).toBeLessThan(1);
    expect(h.cursor).toBe('pointer');
    expect(await canvasCursor(page)).toBe('pointer');

    // 悬停不改变选中对象、镜头模式或业务状态
    const after = await state(page);
    expect(after.selection).toEqual(before.selection);
    expect(after.camera).toEqual(before.camera);
    expect(after.business).toEqual(before.business);
    expect(after.simTimeMs).toBe(before.simTimeMs);

    // 每帧最多一次射线检测：多次指针移动后只推进一帧
    const picksBefore = h.pickCount;
    for (let i = 1; i <= 20; i++) await page.mouse.move(f.x + i, f.y);
    await runClock(page, 16);
    h = await hover(page);
    expect(h.pickCount - picksBefore).toBe(1);

    // 移开
    const blank = await blankPoint(page);
    expect(blank).not.toBeNull();
    if (!blank) return;
    await page.mouse.move(blank.x, blank.y);
    await runClock(page, 32);
    h = await hover(page);
    expect(h.id).toBeNull();
    expect(h.outlineVisible).toBe(false);
    expect(h.cursor).toBe('');

    // 车厢内的托盘不参与悬停：指向托盘所在位置命中的是卡车
    const p1 = await project(page, 'pallet-a1');
    await page.mouse.move(p1.x, p1.y);
    await runClock(page, 32);
    h = await hover(page);
    expect(h.id).not.toBe('pallet-a1');
    expect(h.id).not.toBe('pallet-a2');

    // 开始拖动时取消
    await page.mouse.move(f.x, f.y);
    await runClock(page, 32);
    expect((await hover(page)).id).toBe('forklift-a');
    await page.mouse.down();
    await page.mouse.move(f.x + 100, f.y + 30, { steps: 5 });
    await runClock(page, 16);
    h = await hover(page);
    expect(h.id).toBeNull();
    expect(h.outlineVisible).toBe(false);
    await page.mouse.up();
    await runClock(page, 16);
    // 拖动不是点击：选中对象不变
    expect((await state(page)).selection).toEqual(before.selection);

    // 指针离开画布（移到面板上）时取消
    const f2 = await scenePoint(page, 'forklift-a');
    expect(f2).not.toBeNull();
    if (!f2) return;
    await page.mouse.move(f2.x, f2.y);
    await runClock(page, 32);
    expect((await hover(page)).id).toBe('forklift-a');
    await page.mouse.move(1700, 200);
    await runClock(page, 32);
    h = await hover(page);
    expect(h.id).toBeNull();
    expect(h.outlineVisible).toBe(false);

    // 卡车出园后不参与悬停；留在收货位的托盘参与
    await advanceTo(page, 95_000);
    const t = await project(page, 'truck-a1');
    await page.mouse.move(t.x, t.y);
    await runClock(page, 32);
    expect((await hover(page)).id).not.toBe('truck-a1');
    const slot = await scenePoint(page, 'pallet-a1');
    expect(slot).not.toBeNull();
    if (!slot) return;
    await page.mouse.move(slot.x, slot.y);
    await runClock(page, 32);
    h = await hover(page);
    expect(h.id).toBe('pallet-a1');
    expect(h.outlineVisible).toBe(true);

    // 全程没有改变选中对象
    expect((await state(page)).selection).toEqual(before.selection);
  });

  test('快捷键：空格主按钮动作（不重复触发聚焦按钮）、R 重置、Home / H 回到全景、Esc 等同点击空白', async ({ page }) => {
    await boot(page);
    const status = () => text(page, 'demo-status');

    // 按钮标题写明快捷键
    expect(await page.getByTestId('btn-primary').getAttribute('title')).toBe('开始演示（空格）');
    expect(await page.getByTestId('btn-reset').getAttribute('title')).toBe('重置（R）');
    expect(await page.getByTestId('cam-overview').getAttribute('title')).toBe('回到全景（Home）');

    // 空格：开始演示 → 暂停 → 继续
    await page.keyboard.press('Space');
    await page.clock.runFor(16);
    expect(await status()).toBe('运行中');
    await page.keyboard.press('Space');
    await page.clock.runFor(16);
    expect(await status()).toBe('已暂停');
    await page.keyboard.press('Space');
    await page.clock.runFor(16);
    expect(await status()).toBe('运行中');

    // 带 Ctrl / Alt / Meta 时不响应
    for (const combo of ['Control+Space', 'Alt+Space', 'Meta+Space']) {
      await page.keyboard.press(combo);
      await page.clock.runFor(16);
      expect(await status(), combo).toBe('运行中');
    }

    // 先点列表行（按钮获得焦点），再按空格：聚焦按钮不被重复点击，主按钮动作只触发一次
    await page.getByTestId('tab-docks').click();
    await page.getByTestId('row-dock-a2').click();
    await page.clock.runFor(16);
    const before = await ui(page);
    expect(before.selectedId).toBe('dock-a2');
    expect(before.selectionSource).toBe('panel');
    expect(before.demoStatus).toBe('running');
    await page.keyboard.press('Space');
    await page.clock.runFor(16);
    const after = await ui(page);
    expect(after.selectionSeq).toBe(before.selectionSeq);
    expect(after.selectedId).toBe('dock-a2');
    expect(after.demoStatus).toBe('paused');
    expect(await text(page, 'btn-primary')).toBe('继续');

    // 焦点在主按钮上时按空格也只触发一次
    await page.getByTestId('btn-primary').click();
    await page.clock.runFor(16);
    expect((await ui(page)).demoStatus).toBe('running');
    await page.keyboard.press('Space');
    await page.clock.runFor(16);
    expect((await ui(page)).demoStatus).toBe('paused');

    // R：重置；未开始时再按无效
    await page.keyboard.press('r');
    await page.clock.runFor(16);
    expect(await status()).toBe('未开始');
    expect((await state(page)).simTimeMs).toBe(0);
    await page.keyboard.press('r');
    await page.clock.runFor(16);
    expect(await status()).toBe('未开始');
    expect((await state(page)).simTimeMs).toBe(0);

    // Home / H：回到全景
    await startDemo(page);
    await advanceTo(page, 20_000);
    await openListRow(page, 'trucks', 'truck-a1');
    await settleCamera(page);
    expect((await camera(page)).mode).toBe('follow');
    await page.keyboard.press('Home');
    await runClock(page, 16);
    expect((await camera(page)).mode).toBe('transition');
    await settleCamera(page);
    expect((await camera(page)).mode).toBe('overview');

    await openListRow(page, 'forklifts', 'forklift-a');
    await settleCamera(page);
    expect((await camera(page)).mode).toBe('follow');
    await page.keyboard.press('h');
    await settleCamera(page);
    expect((await camera(page)).mode).toBe('overview');

    // Esc：等同点击空白——恢复园区详情、取消过渡并退出跟随、镜头留在原处
    await openListRow(page, 'trucks', 'truck-a1');
    await settleCamera(page);
    const camBefore = await camera(page);
    expect(camBefore.mode).toBe('follow');
    await page.keyboard.press('Escape');
    await runClock(page, 16);
    const s = await state(page);
    expect(s.selection).toEqual({ id: 'campus', source: 'blank' });
    expect(s.camera.mode).toBe('free');
    expect(s.camera.targetId).toBeNull();
    expect(dist(s.camera.position, camBefore.position)).toBeLessThan(1e-6);
    expect(dist(s.camera.focus, camBefore.focus)).toBeLessThan(1e-6);
    expect(await text(page, 'detail-type')).toBe('园区');
  });

  test('加载提示：场景初始化期间显示，首帧渲染完成后消失', async ({ page }) => {
    await page.clock.install({ time: INSTALL_TIME });
    await page.clock.pauseAt(PAUSE_TIME);
    await page.goto('/?quality=0&sync=0');

    // 场景尚未挂载：显示加载提示，没有画布
    let loading = false;
    for (let i = 0; i < 30 && !loading; i++) {
      loading = await page.evaluate(
        () => Boolean(document.querySelector('[data-testid="scene-loading"]')) && !document.querySelector('[data-testid="scene-canvas"]'),
      );
      if (!loading) await page.clock.runFor(16);
    }
    expect(loading).toBe(true);
    expect(await text(page, 'scene-loading')).toBe('正在加载场景…');
    expect(await count(page, 'scene-canvas')).toBe(0);

    // 逐帧推进直到场景挂载完成并注册测试接口
    let ready = false;
    for (let i = 0; i < 100 && !ready; i++) {
      await page.clock.runFor(16);
      ready = await page.evaluate(() => Boolean(window.__WMS_TEST__));
    }
    expect(ready).toBe(true);
    await runClock(page, 64);

    // 首帧渲染完成后提示消失，画布出现
    expect(await count(page, 'scene-loading')).toBe(0);
    expect(await count(page, 'scene-canvas')).toBe(1);
    expect((await state(page)).demoStatus).toBe('idle');
  });

  test('WebGL 不可用：显示明确提示而不是空白页', async ({ page }) => {
    // 模拟 WebGL 不可用：画布拿不到 webgl / webgl2 上下文
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
        if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
        return (original as unknown as (...a: unknown[]) => unknown).apply(this, [type, ...args]);
      } as typeof HTMLCanvasElement.prototype.getContext;
    });
    await page.goto('/?quality=0&sync=0');
    await page.waitForSelector('[data-testid="scene-error"]', { timeout: 60_000 });

    const message = await text(page, 'scene-error-message');
    expect(message).toContain('WebGL');
    expect(message).toContain('桌面版 Chrome');
    expect(message).toContain('硬件加速');
    // 不是空白页：页面有可见文字，场景没有挂载
    const bodyText = (await page.evaluate(() => document.body.innerText)).trim();
    expect(bodyText).toContain('无法显示 3D 场景');
    expect(bodyText).toContain('重新加载场景');
    expect(await count(page, 'scene-canvas')).toBe(0);
    expect(await count(page, 'scene-loading')).toBe(0);
    expect(await page.evaluate(() => typeof window.__WMS_TEST__)).toBe('undefined');

    // 「重新加载场景」走重新挂载机制：WebGL 仍不可用时继续提示
    await page.getByTestId('scene-reload').click();
    await page.waitForSelector('[data-testid="scene-error"]');
    expect(await count(page, 'scene-canvas')).toBe(0);
  });

  test('WebGL 上下文丢失：显示提示，点「重新加载场景」后场景恢复', async ({ page }) => {
    await boot(page);
    const before = await sceneStats(page);
    expect(before.activeLoops).toBe(1);

    await page.evaluate(() => {
      document.querySelector('[data-testid="scene-canvas"]')!.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    });
    await page.clock.runFor(16);
    expect(await count(page, 'scene-context-lost')).toBe(1);
    expect(await text(page, 'scene-reload')).toBe('重新加载场景');

    await page.getByTestId('scene-reload').click();
    await runClock(page, 64);

    // 提示消失，场景重新挂载并可用
    expect(await count(page, 'scene-context-lost')).toBe(0);
    expect(await count(page, 'scene-canvas')).toBe(1);
    const after = await sceneStats(page);
    expect(after.activeLoops).toBe(1);
    expect(after.initCount).toBe(before.initCount + 2);
    expect(after.cleanupCount).toBe(before.cleanupCount + 2);
    expect(after.records.lastCleanup).toEqual({ activeLoops: 0, listeners: 0 });
    expect((await state(page)).demoStatus).toBe('idle');
  });
});
