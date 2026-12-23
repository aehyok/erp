// 帧率测量脚本：按 DEVELOPMENT_PLAN.md 第 3.5 节「固定交互脚本」对生产构建做真实时间测量。
//
// 用法：node scripts/measure.mjs [输出 JSON 路径] [预览地址，默认 http://127.0.0.1:4173]
//
// 页面以 /?measure=1 打开（视口 1920×1080、deviceScaleFactor 1），点击「开始演示」后按真实
// 经过时间执行表中操作，等演示结束后读取 window.__WMS_MEASURE__，连同每一步的实际执行时刻、
// 浏览器版本和视口写入输出 JSON。计时期间不暂停、不重置、不干预镜头。
// 脚本只输出数据，不对帧率做通过/不通过判断。
//
// 可选环境变量 MEASURE_HEADED=1：改用有界面浏览器运行（目标电脑上用真实显卡验收时使用）。
// 默认无界面运行，使用软件渲染，数字只适合验证脚本机制。
//
// 退出码：0 正常；1 运行失败（输出 JSON 的 error 字段记录原因）；
//         2 演示跑完但某一步没有按脚本执行（输出 JSON 的 steps[].detail 中有记录）。

import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const SCRIPT_VERSION = '0.2.0';
const VIEWPORT = { width: 1920, height: 1080 };
const DEVICE_SCALE_FACTOR = 1;
/** 页面就绪后稍等片刻再开始，避免把加载尾部的耗时算进测量窗口 */
const SETTLE_MS = 1000;
/** 软件渲染下模拟可能慢于真实时间，等演示结束的超时留足 */
const END_TIMEOUT_MS = 25 * 60_000;
const RESULT_TIMEOUT_MS = 30_000;
/** 提前多久寻找画布空白点，保证点击落在预定时刻 */
const BLANK_PROBE_LEAD_MS = 1200;
/** 15 秒的拖动：1 秒内向右 200 个 CSS 像素，分 10 步 */
const DRAG = { distancePx: 200, durationMs: 1000, steps: 10 };

/** 第 3.5 节「固定交互脚本」：开始后经过时间（毫秒）与操作 */
const STEPS = [
  { atMs: 0, id: 'start', label: '点击「开始演示」' },
  { atMs: 5_000, id: 'select-truck', label: '在卡车页签选中 TRK-A01，跟随卡车' },
  { atMs: 15_000, id: 'drag', label: '从画布中心按住左键，1 秒内向右拖动 200 个 CSS 像素后松开' },
  { atMs: 25_000, id: 'select-forklift', label: '在叉车页签选中 FL-A，跟随叉车出发' },
  { atMs: 35_000, id: 'overview-1', label: '点击「回到全景」' },
  { atMs: 40_000, id: 'select-pallet-1', label: '从时间轴的入库单明细选中 PAL-A01，跟随至落位' },
  { atMs: 50_000, id: 'click-blank', label: '点击画布空白处，退出跟随' },
  { atMs: 55_000, id: 'select-pallet-2', label: '从同一明细选中 PAL-A02，先跟随卡车，叉取后跟随托盘' },
  { atMs: 72_000, id: 'overview-2', label: '点击「回到全景」，保持全景至结束' },
];

const outPath = resolve(process.argv[2] ?? 'measure-result.json');
const baseUrl = process.argv[3] ?? 'http://127.0.0.1:4173';
const url = `${baseUrl.replace(/\/+$/, '')}/?measure=1`;
const headless = process.env.MEASURE_HEADED !== '1';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function writeOutput(data) {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

const runStartedAt = new Date().toISOString();
const browser = await chromium.launch({ headless });
const steps = [];
const pageErrors = [];
const consoleErrors = [];
let exitCode = 0;

try {
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: DEVICE_SCALE_FACTOR });
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });

  await page.goto(url, { waitUntil: 'load' });
  await page.waitForSelector('[data-testid="scene-canvas"]');
  await page.waitForSelector('[data-testid="btn-primary"]');
  await sleep(SETTLE_MS);

  // 被动记录输入事件的实际发生时刻（只读监听，不改变页面行为）
  await page.evaluate(() => {
    const log = [];
    const testIdOf = (target) => {
      if (!(target instanceof Element)) return null;
      const el = target.closest('button[data-testid]') ?? target.closest('[data-testid]');
      return el ? el.getAttribute('data-testid') : null;
    };
    const record = (type) => (e) => log.push({ type, testId: testIdOf(e.target), ts: performance.now(), x: e.clientX, y: e.clientY });
    document.addEventListener('click', record('click'), true);
    document.addEventListener('pointerdown', record('pointerdown'), true);
    document.addEventListener('pointerup', record('pointerup'), true);
    window.__measureInputLog = log;
  });
  const takeInput = () => page.evaluate(() => ({ now: performance.now(), events: window.__measureInputLog.splice(0) }));

  /** 元素中心点：元素须已渲染，中心不能被其他元素遮挡 */
  async function pointOf(testId) {
    const pt = await page.evaluate(async (id) => {
      const selector = `[data-testid="${id}"]`;
      let el = null;
      for (let i = 0; i < 40 && !el; i++) {
        el = document.querySelector(selector);
        if (!el) await new Promise((r) => setTimeout(r, 50));
      }
      if (!el) return { error: `找不到 ${selector}` };
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { x, y, ok: hit === el || el.contains(hit), hit: hit ? (hit.getAttribute('data-testid') ?? hit.tagName) : null };
    }, testId);
    if (pt.error) throw new Error(pt.error);
    if (!pt.ok) throw new Error(`[data-testid="${testId}"] 的中心被 ${pt.hit} 遮挡`);
    return { x: pt.x, y: pt.y };
  }

  /** 画布中心点：不能被面板遮挡 */
  async function canvasCenter() {
    const c = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="scene-canvas"]');
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      return { x, y, ok: document.elementFromPoint(x, y) === el };
    });
    if (!c.ok) throw new Error('画布中心被面板遮挡');
    return { x: c.x, y: c.y };
  }

  /** 在鼠标当前位置按下并松开左键 */
  const press = async () => {
    await page.mouse.down();
    await page.mouse.up();
  };

  /** 把鼠标移到指定位置（不按下任何按键） */
  async function moveTo(testId) {
    const pt = await pointOf(testId);
    await page.mouse.move(pt.x, pt.y);
  }

  /** 点击指定元素：先把鼠标移过去（不按下任何按键），再按下并松开 */
  const clickTestId = async (testId) => {
    await moveTo(testId);
    await press();
  };

  /** 页面时钟与 Node 时钟的换算，用于按页面时间准时执行每一步 */
  const before = performance.now();
  const pageNow = await page.evaluate(() => performance.now());
  const nodeOffset = (before + performance.now()) / 2 - pageNow;
  async function waitUntil(targetPageMs) {
    const target = targetPageMs + nodeOffset;
    for (;;) {
      const remain = target - performance.now();
      if (remain <= 0) return;
      await sleep(Math.min(remain, 200));
    }
  }

  /** 15 秒：鼠标已在画布中心，按住左键，1 秒内向右拖动 200 个 CSS 像素后松开 */
  async function dragCanvas(center, startMs) {
    await page.mouse.down();
    const pending = [];
    for (let i = 1; i <= DRAG.steps; i++) {
      await waitUntil(startMs + (DRAG.durationMs * i) / DRAG.steps);
      // 不等待每次移动的应答：浏览器按顺序处理，到点即发出，拖动时长不受应答延迟影响
      const move = page.mouse.move(center.x + (DRAG.distancePx * i) / DRAG.steps, center.y);
      move.catch(() => {});
      pending.push(move);
    }
    await page.mouse.up();
    await Promise.all(pending);
    return { from: center, to: { x: center.x + DRAG.distancePx, y: center.y }, moveSteps: DRAG.steps };
  }

  /**
   * 找一个画布空白点：
   * 1. 用 document.elementFromPoint 确认候选点及其四周 16 像素都直接落在画布上（不在任何面板下面）；
   * 2. 在渲染循环之后异步读回画布像素（不阻塞渲染），在画面下半部找出成片的均匀区域（地面），
   *    取其中离非地面像素最远的点。
   * 生产构建没有测试接口，无法直接做射线拾取，因此再用点击后的页面状态复核（见 detail.verify）。
   */
  const findBlankPoint = () =>
    page.evaluate(async () => {
      const canvas = document.querySelector('[data-testid="scene-canvas"]');
      if (!canvas) return { error: '找不到画布' };
      const rect = canvas.getBoundingClientRect();
      const onCanvas = (x, y) => document.elementFromPoint(x, y) === canvas;
      const margin = 16;
      const grid = 32;
      const candidates = [];
      for (let y = rect.top + margin + grid; y <= rect.bottom - margin - grid; y += grid) {
        for (let x = rect.left + margin + grid; x <= rect.right - margin - grid; x += grid) {
          if (onCanvas(x, y) && onCanvas(x - margin, y) && onCanvas(x + margin, y) && onCanvas(x, y - margin) && onCanvas(x, y + margin)) {
            candidates.push({ x, y });
          }
        }
      }
      if (candidates.length === 0) return { error: '找不到不被面板遮挡的画布位置' };
      const lowerRight = candidates.reduce((best, c) => (c.x + c.y > best.x + best.y ? c : best));

      // 下一帧渲染完成后把画布像素异步读回（PBO + fenceSync，不阻塞渲染循环）；读不到时退回到右下角候选点
      const image = await new Promise((done) => {
        const gl = canvas.getContext('webgl2');
        if (!gl || gl.isContextLost()) return done(null);
        const W = canvas.width;
        const H = canvas.height;
        const data = new Uint8Array(W * H * 4);
        const pbo = gl.createBuffer();
        let sync = null;
        let settled = false;
        const finish = (value) => {
          if (settled) return;
          settled = true;
          try {
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
            if (pbo) gl.deleteBuffer(pbo);
            if (sync) gl.deleteSync(sync);
          } catch {
            // 上下文已丢失
          }
          done(value);
        };
        try {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
          gl.bufferData(gl.PIXEL_PACK_BUFFER, data.byteLength, gl.STREAM_READ);
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
          requestAnimationFrame(() => {
            try {
              gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
              gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, 0);
              gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
              sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
              gl.flush();
            } catch {
              finish(null);
              return;
            }
            const deadline = performance.now() + 3000;
            const poll = () => {
              if (settled) return;
              const status = gl.clientWaitSync(sync, 0, 0);
              if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
                try {
                  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
                  gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, data);
                  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
                  finish({ width: W, height: H, data });
                } catch {
                  finish(null);
                }
              } else if (status === gl.WAIT_FAILED || gl.isContextLost() || performance.now() > deadline) {
                finish(null);
              } else {
                setTimeout(poll, 4);
              }
            };
            poll();
          });
          setTimeout(() => finish(null), 4000);
        } catch {
          finish(null);
        }
      });
      if (!image) return { point: { x: lowerRight.x, y: lowerRight.y }, probe: { pixelProbe: false, reason: '未能读取画布像素' } };

      const W = image.width;
      const H = image.height;
      const data = image.data;
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      // WebGL 读回的行序自下而上
      const toPixel = (x, y) => [
        Math.min(W - 1, Math.max(0, Math.round((x - rect.left) * scaleX))),
        H - 1 - Math.min(H - 1, Math.max(0, Math.round((y - rect.top) * scaleY))),
      ];
      // 5×5 均值和 13×13 范围内的最大偏差
      const stats = (cx, cy) => {
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let n = 0;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const px = cx + dx;
            const py = cy + dy;
            if (px < 0 || py < 0 || px >= W || py >= H) continue;
            const i = (py * W + px) * 4;
            sr += data[i];
            sg += data[i + 1];
            sb += data[i + 2];
            n++;
          }
        }
        const mean = [sr / n, sg / n, sb / n];
        let dev = 0;
        for (let dy = -6; dy <= 6; dy++) {
          for (let dx = -6; dx <= 6; dx++) {
            const px = cx + dx;
            const py = cy + dy;
            if (px < 0 || py < 0 || px >= W || py >= H) continue;
            const i = (py * W + px) * 4;
            dev = Math.max(dev, Math.abs(data[i] - mean[0]), Math.abs(data[i + 1] - mean[1]), Math.abs(data[i + 2] - mean[2]));
          }
        }
        return { rgb: mean.map(Math.round), uniform: dev <= 6 };
      };
      for (const c of candidates) {
        const [px, py] = toPixel(c.x, c.y);
        Object.assign(c, stats(px, py));
      }

      // 画面下半部的均匀区域中，颜色最常见的是地面
      const ys = candidates.map((c) => c.y);
      const yMid = (Math.min(...ys) + Math.max(...ys)) / 2;
      const buckets = new Map();
      for (const c of candidates) {
        if (!c.uniform || c.y <= yMid) continue;
        const key = c.rgb.map((v) => v >> 3).join(',');
        const b = buckets.get(key) ?? { count: 0, sum: [0, 0, 0] };
        b.count++;
        b.sum = b.sum.map((v, i) => v + c.rgb[i]);
        buckets.set(key, b);
      }
      let modal = null;
      for (const b of buckets.values()) if (!modal || b.count > modal.count) modal = b;
      if (!modal) {
        return { point: { x: lowerRight.x, y: lowerRight.y }, probe: { pixelProbe: false, reason: '画面下半部没有成片的均匀区域' } };
      }
      const modalRgb = modal.sum.map((v) => Math.round(v / modal.count));
      const isGround = (c) => c.uniform && c.rgb.every((v, i) => Math.abs(v - modalRgb[i]) <= 8);
      const ground = candidates.filter((c) => c.y > yMid && isGround(c));
      const others = candidates.filter((c) => !ground.includes(c));
      let best = null;
      for (const c of ground) {
        let clearance = Infinity;
        for (const o of others) clearance = Math.min(clearance, Math.hypot(c.x - o.x, c.y - o.y));
        if (!best || clearance > best.clearance || (clearance === best.clearance && c.x + c.y > best.x + best.y)) {
          best = { ...c, clearance };
        }
      }
      if (!best) {
        return { point: { x: lowerRight.x, y: lowerRight.y }, probe: { pixelProbe: false, reason: '没有找到与地面同色的位置' } };
      }
      return {
        point: { x: best.x, y: best.y },
        probe: {
          pixelProbe: true,
          candidates: candidates.length,
          groundCandidates: ground.length,
          modalRgb,
          pointRgb: best.rgb,
          clearancePx: Math.round(best.clearance),
          confident: ground.length >= 25 && best.clearance >= 96,
        },
      };
    });

  /** 当前详情类型和选中标签的位置（用于复核空白点击：镜头不动、详情恢复为仓库） */
  const readSelection = () =>
    page.evaluate(() => {
      const type = document.querySelector('[data-testid="detail-type"]')?.textContent?.trim() ?? null;
      const label = document.querySelector('[data-testid="selection-label"]');
      const shown = label !== null && getComputedStyle(label).display !== 'none';
      const left = shown ? Number.parseFloat(label.style.left) : Number.NaN;
      const top = shown ? Number.parseFloat(label.style.top) : Number.NaN;
      return { type, label: Number.isFinite(left) && Number.isFinite(top) ? { left, top, text: label.textContent } : null };
    });

  // 0 秒：点击「开始演示」。演示开始时刻取该点击事件在页面时钟上的时间戳
  await clickTestId('btn-primary');
  let input = await takeInput();
  const startEvent = input.events.find((e) => e.type === 'click' && e.testId === 'btn-primary');
  if (!startEvent) throw new Error('点击「开始演示」没有生效');
  const t0 = startEvent.ts;
  const relative = (events) => events.map((e) => ({ type: e.type, testId: e.testId, ms: e.ts - t0, x: e.x, y: e.y }));
  steps.push({
    id: STEPS[0].id,
    label: STEPS[0].label,
    targetMs: 0,
    actualMs: 0,
    lateMs: 0,
    events: relative(input.events),
    completedMs: input.now - t0,
    detail: {},
  });

  for (const step of STEPS.slice(1)) {
    const detail = {};
    if (step.id === 'click-blank') {
      await waitUntil(t0 + step.atMs - BLANK_PROBE_LEAD_MS);
      const blank = await findBlankPoint();
      if (!blank.point) throw new Error(blank.error ?? '找不到画布空白处');
      detail.point = blank.point;
      detail.probe = blank.probe;
      await page.mouse.move(blank.point.x, blank.point.y);
      await waitUntil(t0 + step.atMs);
      await press();
    } else {
      // 提前把鼠标移到第一个目标位置（不按下任何按键），到点后只需按下和松开，减少输入延迟
      let center = null;
      if (step.id === 'select-truck') await moveTo('tab-trucks');
      else if (step.id === 'select-forklift') await moveTo('tab-forklifts');
      else if (step.id === 'drag') {
        center = await canvasCenter();
        await page.mouse.move(center.x, center.y);
      } else if (step.id === 'overview-1' || step.id === 'overview-2') await moveTo('cam-overview');
      else if (step.id === 'select-pallet-1') await moveTo('timeline-pallet-a1');
      else if (step.id === 'select-pallet-2') await moveTo('timeline-pallet-a2');
      else throw new Error(`未定义的步骤 ${step.id}`);
      await waitUntil(t0 + step.atMs);
      if (step.id === 'select-truck') {
        await press();
        await clickTestId('row-truck-a1');
      } else if (step.id === 'drag') {
        Object.assign(detail, await dragCanvas(center, t0 + step.atMs));
      } else if (step.id === 'select-forklift') {
        await press();
        await clickTestId('row-forklift-a');
      } else {
        await press();
      }
    }
    input = await takeInput();
    const events = relative(input.events);
    const main = step.id === 'drag' ? events.find((e) => e.type === 'pointerdown') : events.find((e) => e.type === 'click');
    const record = {
      id: step.id,
      label: step.label,
      targetMs: step.atMs,
      /** 实际执行时刻：点击取 click 事件，拖动取 pointerdown 事件（相对点击「开始演示」的毫秒） */
      actualMs: main ? main.ms : null,
      lateMs: main ? main.ms - step.atMs : null,
      events,
      completedMs: input.now - t0,
      detail,
    };
    if (step.id === 'drag') {
      const down = events.find((e) => e.type === 'pointerdown' && e.testId === 'scene-canvas');
      const up = events.find((e) => e.type === 'pointerup');
      detail.downMs = down ? down.ms : null;
      detail.upMs = up ? up.ms : null;
      detail.durationMs = down && up ? up.ms - down.ms : null;
      detail.draggedPx = down && up ? Math.round(Math.hypot(up.x - down.x, up.y - down.y)) : null;
    }
    if (step.id === 'click-blank') {
      // 复核：点中空白后详情恢复为园区，镜头不动（园区标签的屏幕位置不变）
      const clickMs = main ? main.ms : step.atMs;
      await waitUntil(t0 + clickMs + 250);
      const first = await readSelection();
      await waitUntil(t0 + clickMs + 1500);
      const second = await readSelection();
      const drift =
        first.label && second.label ? Math.hypot(second.label.left - first.label.left, second.label.top - first.label.top) : null;
      detail.verify = {
        detailType: second.type,
        labelDriftPx: drift === null ? null : Math.round(drift * 10) / 10,
        blankClickConfirmed: second.type === '园区' && (drift === null || drift <= 2),
      };
    }
    steps.push(record);
  }

  // 等演示结束，再读取页面内的测量结果
  await page.waitForFunction(
    () => document.querySelector('[data-testid="demo-status"]')?.textContent?.trim() === '已结束',
    null,
    { timeout: END_TIMEOUT_MS, polling: 500 },
  );
  await page.waitForFunction(() => typeof window.__WMS_MEASURE__ === 'object' && window.__WMS_MEASURE__ !== null, null, {
    timeout: RESULT_TIMEOUT_MS,
    polling: 100,
  });
  const result = await page.evaluate(() => window.__WMS_MEASURE__);
  const browserVersion = browser.version();

  const output = {
    script: 'scripts/measure.mjs',
    scriptVersion: SCRIPT_VERSION,
    runStartedAt,
    runFinishedAt: new Date().toISOString(),
    url,
    browser: { name: 'chromium', version: browserVersion, headless },
    viewport: { ...VIEWPORT, deviceScaleFactor: DEVICE_SCALE_FACTOR },
    steps,
    /** 页面内 MeasureSession 的原始结果：起始时间、每个渲染帧的时间戳、统计值、实际像素比和阴影配置 */
    result,
    pageErrors,
    consoleErrors,
  };
  writeOutput(output);

  console.log(`平均 FPS：${result.avgFps.toFixed(1)}`);
  console.log(`P95 帧耗时：${result.p95Ms.toFixed(1)} 毫秒`);
  console.log(`最长单帧：${result.maxMs.toFixed(1)} 毫秒`);
  console.log(`实际像素比：${result.pixelRatio}`);
  console.log(`阴影：${result.shadows.enabled ? `${result.shadows.type} ${result.shadows.mapSize}` : '关闭'}`);
  console.log(`渲染帧数 / 耗时：${result.frameCount} 帧 / ${result.elapsedSeconds.toFixed(1)} 秒`);
  console.log(`浏览器：chromium ${browserVersion}（${headless ? '无界面' : '有界面'}）`);
  console.log(`视口：${VIEWPORT.width}×${VIEWPORT.height}，deviceScaleFactor ${DEVICE_SCALE_FACTOR}`);
  console.log('各步骤实际执行时刻（相对点击「开始演示」，秒）：');
  for (const s of steps) {
    const actual = s.actualMs === null ? '—' : (s.actualMs / 1000).toFixed(3);
    console.log(`  目标 ${(s.targetMs / 1000).toFixed(0).padStart(2)} → 实际 ${actual.padStart(7)}  ${s.label}`);
  }
  console.log(`未捕获异常：${pageErrors.length} 条；console error：${consoleErrors.length} 条`);
  for (const message of [...pageErrors, ...consoleErrors].slice(0, 5)) console.log(`  ${message}`);
  console.log(`结果已写入：${outPath}`);

  const blankStep = steps.find((s) => s.id === 'click-blank');
  if (blankStep && blankStep.detail.verify && !blankStep.detail.verify.blankClickConfirmed) {
    console.warn('警告：50 秒的画布空白点击没有通过复核（详情未恢复为仓库或镜头发生移动），本次数据未按固定脚本执行。');
    exitCode = 2;
  }
} catch (error) {
  writeOutput({
    script: 'scripts/measure.mjs',
    scriptVersion: SCRIPT_VERSION,
    runStartedAt,
    runFinishedAt: new Date().toISOString(),
    url,
    browser: { name: 'chromium', version: browser.version(), headless },
    viewport: { ...VIEWPORT, deviceScaleFactor: DEVICE_SCALE_FACTOR },
    steps,
    result: null,
    pageErrors,
    consoleErrors,
    error: error instanceof Error ? (error.stack ?? error.message) : String(error),
  });
  console.error(`测量失败：${error instanceof Error ? error.message : String(error)}`);
  console.error(`步骤记录已写入：${outPath}`);
  exitCode = 1;
} finally {
  await browser.close();
}

process.exitCode = exitCode;
