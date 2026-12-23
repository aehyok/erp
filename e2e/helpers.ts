import { expect, type Page } from '@playwright/test';
import type { WmsTestApi } from '../src/testApi';

declare global {
  interface Window {
    __WMS_TEST__?: WmsTestApi;
  }
}

export const INSTALL_TIME = new Date('2026-01-01T08:00:00Z');
// 暂停时刻比安装时刻晚 60 秒：机器繁忙时两次调用之间可能相隔超过 1 秒，
// 间隔太小会报「不能快进到过去」。暂停发生在导航之前，页面上还没有定时器。
export const PAUSE_TIME = new Date(INSTALL_TIME.getTime() + 60_000);

/** 打开页面并接管两套时钟：浏览器时间停在固定时刻，由测试显式推进 */
export async function boot(page: Page, query = '?quality=0&sync=0'): Promise<void> {
  await page.clock.install({ time: INSTALL_TIME });
  // 先暂停再导航：页面加载全程浏览器时间冻结，不受真实耗时影响
  await page.clock.pauseAt(PAUSE_TIME);
  await page.goto(`/${query}`);
  // 逐帧推进直到场景挂载完成并注册测试接口
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    await page.clock.runFor(16);
    ready = await page.evaluate(() => Boolean(window.__WMS_TEST__));
  }
  expect(ready).toBe(true);
  // 让首帧渲染和 GSAP 计时器启动
  await runClock(page, 64);
}

/** 推进浏览器时间（毫秒），按 step 分步推进，保证每一步都触发渲染帧和 GSAP 计时 */
export async function runClock(page: Page, ms: number, step = 50): Promise<void> {
  let left = ms;
  while (left > 0) {
    const d = Math.min(step, left);
    await page.clock.runFor(d);
    left -= d;
  }
}

export const api = (page: Page) => page.evaluate.bind(page);

export function state(page: Page) {
  return page.evaluate(() => window.__WMS_TEST__!.getState());
}

export function advanceTo(page: Page, tMs: number) {
  return page.evaluate((t) => window.__WMS_TEST__!.advanceTo(t), tMs).then(() => page.clock.runFor(16));
}

export function stepFrames(page: Page, deltaMs: number, count = 1) {
  return page.evaluate(([d, n]) => window.__WMS_TEST__!.stepFrames(d, n), [deltaMs, count] as const).then((r) => page.clock.runFor(16).then(() => r));
}

export function project(page: Page, id: string) {
  return page.evaluate((i) => window.__WMS_TEST__!.projectToScreen(i as never), id);
}

export function projectPoint(page: Page, point: [number, number, number]) {
  return page.evaluate((p) => window.__WMS_TEST__!.projectPoint(p), point);
}

export function focusPoint(page: Page, id: string) {
  return page.evaluate((i) => window.__WMS_TEST__!.getFocusPoint(i as never), id);
}

export function sceneStats(page: Page) {
  return page.evaluate(() => window.__WMS_TEST__!.getSceneStats());
}

export function eventLog(page: Page) {
  return page.evaluate(() => window.__WMS_TEST__!.getEventLog());
}

export function anchors(page: Page) {
  return page.evaluate(() => window.__WMS_TEST__!.getAnchors());
}

export function frameLog(page: Page) {
  return page.evaluate(() => window.__WMS_TEST__!.getFrameLog());
}

export function text(page: Page, testId: string) {
  return page.evaluate((id) => document.querySelector(`[data-testid="${id}"]`)?.textContent?.replace(/\s+/g, ' ').trim() ?? null, testId);
}

/** 读取右侧详情：类型、标题和全部字段（标签 → 取值） */
export function readDetail(page: Page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-panel="detail"]')!;
    const fields: Record<string, string> = {};
    panel.querySelectorAll(':scope > div:last-child > div').forEach((row) => {
      const spans = row.querySelectorAll(':scope > span');
      if (spans.length !== 2) return;
      const value = spans[1];
      const chips = [...value.querySelectorAll('button')];
      fields[spans[0].textContent!.trim()] = chips.length > 0 ? chips.map((c) => c.textContent!.trim()).join(' ') : value.textContent!.replace(/\s+/g, ' ').trim();
    });
    return {
      type: panel.querySelector('[data-testid="detail-type"]')!.textContent!.trim(),
      title: panel.querySelector('[data-testid="detail-title"]')!.textContent!.trim(),
      fields,
      completion: panel.querySelector('[data-testid="detail-completion-record"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
    };
  });
}

/** 在场景中点击对象的代表点 */
export async function clickScene(page: Page, id: string, optional = false): Promise<boolean> {
  const p = await scenePoint(page, id, { step: 2, radius: 60 });
  if (!p) {
    if (optional) return false;
    throw new Error(`场景中找不到可点击的 ${id}`);
  }
  await page.mouse.click(p.x, p.y);
  await page.clock.runFor(16);
  return true;
}

/** 对象在场景中一个确实可点中的屏幕位置（代表点被别的对象挡住时在附近查找） */
export function scenePoint(
  page: Page,
  id: string,
  opts: { margin?: number; step?: number; radius?: number; offsets?: [number, number][] } = {},
): Promise<{ x: number; y: number } | null> {
  return page.evaluate(([entity, m, step, radius, offsets]) => {
    const t = window.__WMS_TEST__!;
    const c = t.projectToScreen(entity as never);
    const hits = (x: number, y: number): boolean => {
      const el = document.elementFromPoint(x, y);
      if (el?.getAttribute('data-testid') !== 'scene-canvas') return false;
      if (t.pickAt(x, y) !== entity) return false;
      // 留出余量：周围 m×m 方形区域内的每个像素都命中该对象（细小的遮挡物也不能落在中间）
      for (let dy = -m; dy <= m; dy++) {
        for (let dx = -m; dx <= m; dx++) {
          if (m > 0 && t.pickAt(x + dx, y + dy) !== entity) return false;
        }
      }
      // 指定的偏移位置（例如点击带抖动时的松开点）也必须命中该对象
      for (const [ox, oy] of offsets) {
        if (t.pickAt(x + ox, y + oy) !== entity) return false;
      }
      return true;
    };
    for (let r = 0; r <= radius; r += step) {
      for (let dy = -r; dy <= r; dy += step) {
        for (let dx = -r; dx <= r; dx += step) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = Math.round(c.x + dx);
          const y = Math.round(c.y + dy);
          if (hits(x, y)) return { x, y };
        }
      }
    }
    return null;
  }, [id, opts.margin ?? 0, opts.step ?? 6, opts.radius ?? 90, opts.offsets ?? []] as const);
}

export async function clickBlank(page: Page): Promise<void> {
  // 在可见区域内找一个没有命中任何对象的屏幕点
  const p = await page.evaluate(() => {
    const t = window.__WMS_TEST__!;
    const insets = t.getInsets();
    for (let y = insets.top + 40; y < window.innerHeight - insets.bottom - 40; y += 50) {
      for (let x = 40; x < window.innerWidth - insets.right - 40; x += 70) {
        // 该位置必须直接落在画布上（不在任何面板下面），且没有命中对象
        const el = document.elementFromPoint(x, y);
        if (el?.getAttribute('data-testid') === 'scene-canvas' && t.pickAt(x, y) === null) return { x, y };
      }
    }
    return null;
  });
  if (!p) throw new Error('找不到空白处');
  await page.mouse.click(p.x, p.y);
  await page.clock.runFor(16);
}

export async function openListRow(page: Page, tab: 'docks' | 'forklifts' | 'trucks', rowId: string): Promise<void> {
  await page.getByTestId(`tab-${tab}`).click();
  await page.getByTestId(`row-${rowId}`).click();
  await page.clock.runFor(16);
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
}

export function pointInRect(p: { x: number; y: number }, r: Rect, margin = 0): boolean {
  return p.x > r.left + margin && p.x < r.right - margin && p.y > r.top + margin && p.y < r.bottom - margin;
}

// ---------- 接口与同步（api、history 项目用） ----------

export interface SyncState {
  enabled: boolean;
  status: string;
  runId: number | null;
  sent: number;
  pending: number;
  failed: number;
  lastError: string | null;
}

export interface ApiRun {
  id: number;
  status: string;
  simTimeMs: number;
  stockStart: number;
  stockEnd: number | null;
  eventCount: number;
}

/** 轮询同步状态直到满足条件。轮询在测试进程里等待，不受页面内冻结时钟影响 */
export async function waitForSync(page: Page, ok: (s: SyncState) => boolean, label: string): Promise<SyncState> {
  const deadline = Date.now() + 30_000;
  let last: SyncState | null = null;
  while (Date.now() < deadline) {
    last = await page.evaluate(() => window.__WMS_TEST__!.getSyncState());
    if (ok(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`同步状态超时（${label}）：${JSON.stringify(last)}`);
}

/** 在页面里读取接口（同源 fetch） */
export const apiGet = <T>(page: Page, path: string): Promise<T> =>
  page.evaluate(async (p) => (await fetch(p)).json() as Promise<T>, path);

/** 轮询接口直到某次运行达到指定状态 */
export async function waitForRunStatus(page: Page, runId: number, status: string): Promise<ApiRun> {
  const deadline = Date.now() + 30_000;
  let run: ApiRun | null = null;
  while (Date.now() < deadline) {
    run = (await apiGet<{ run: ApiRun }>(page, `/api/runs/${runId}`)).run;
    if (run.status === status) return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`运行 ${runId} 没有达到状态 ${status}：${JSON.stringify(run)}`);
}
export function camera(page: Page) {
  return page.evaluate(() => window.__WMS_TEST__!.getState().camera);
}

export function dist(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** 选中对象后等待镜头过渡完成（镜头过渡 0.9 秒） */
export async function settleCamera(page: Page): Promise<void> {
  // 直接让浏览器时间跳到 1 秒后：定时器最多触发一次，不必逐帧渲染约 60 帧
  await page.clock.fastForward(1000);
  await page.clock.runFor(16);
}

export async function startDemo(page: Page): Promise<void> {
  await page.getByTestId('btn-primary').click();
  await page.evaluate(() => window.__WMS_TEST__!.takeOverClock());
}
