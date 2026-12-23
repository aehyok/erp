import * as THREE from 'three';
import gsap from 'gsap';
import type { EntityId, SiteId, TruckId } from '../domain/types';
import { CAMPUS_ID, SITE_IDS, entityKind, forkliftId, truckIds } from '../domain/types';
import { entityName } from '../domain/labels';
import { engine } from '../simulation/engineInstance';
import { SITE_OFFSET, type Pose } from '../simulation/layout';
import { forkliftRoutePoints, truckRoutePoints } from '../simulation/routes';
import { simStore, type SimStore } from '../stores/simStore';
import { uiStore } from '../stores/uiStore';
import { CameraController, type Insets } from './cameraController';
import { CameraRig } from './cameraRig';
import { MeasureSession } from './measure';
import { PALETTE } from './palette';
import { World } from './world';
import { recordSceneCleanup, recordSceneInit, sceneLifecycle } from '../testApi';

// 场景视图：渲染器、灯光、镜头、拾取、渲染循环和资源释放。
// 每次初始化只创建一个渲染循环和一套监听器；清理时停止循环、移除监听器并释放渲染资源。

const CLICK_MAX_MOVE_PX = 5;
/** 悬停描边的不透明度：比选中框淡 */
const HOVER_OUTLINE_OPACITY = 0.45;

/** WebGL 不可用：创建渲染器失败时抛出，由界面显示提示而不是空白页 */
export class WebGLUnavailableError extends Error {
  constructor(cause: unknown) {
    super('当前浏览器无法创建 WebGL 画面，请使用桌面版 Chrome 并开启硬件加速', { cause });
    this.name = 'WebGLUnavailableError';
  }
}

/** 跨挂载保留的生命周期计数，供测试接口读取 */
const lifecycle = { initCount: 0, cleanupCount: 0, activeLoops: 0, listeners: 0 };

export interface SceneStats {
  initCount: number;
  cleanupCount: number;
  activeLoops: number;
  listeners: number;
  /** 渲染器当前持有的几何体和纹理数量 */
  geometries: number;
  textures: number;
  frameCount: number;
  disposed: boolean;
}

export interface FrameLogEntry {
  realDeltaMs: number;
  appliedDeltaMs: number;
  simTimeMs: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
  behind: boolean;
  width: number;
  height: number;
}

/** 悬停反馈状态 */
export interface HoverState {
  /** 当前悬停的对象；没有悬停时为 null */
  id: EntityId | null;
  /** 悬停描边是否显示 */
  outlineVisible: boolean;
  /** 悬停描边的不透明度（比选中框淡） */
  outlineOpacity: number;
  /** 画布光标样式 */
  cursor: string;
  /** 已执行的悬停射线检测次数 */
  pickCount: number;
}

export type { Insets };
export interface SceneRuntime {
  readonly world: World;
  readonly controller: CameraController;
  readonly camera: THREE.PerspectiveCamera;
  readonly rig: CameraRig;
  readonly canvas: HTMLCanvasElement;
  readonly measure: MeasureSession;
  readonly frameLog: FrameLogEntry[];
  readonly defects: string[];
  setClockTakenOver(taken: boolean): void;
  get clockTakenOver(): boolean;
  setFrameLog(enabled: boolean): void;
  simulateVisibility(hidden: boolean): void;
  /** 立即更新镜头并渲染一帧（测试接口用） */
  renderNow(): void;
  project(id: EntityId): ScreenPoint;
  projectPoint(x: number, y: number, z: number): ScreenPoint;
  /** 对象代表点的世界坐标 */
  getFocusPoint(id: EntityId): { x: number; y: number; z: number };
  /** 画布上某个 CSS 像素位置命中的对象；空白处返回 null */
  pickAt(clientX: number, clientY: number): EntityId | null;
  /** 悬停反馈：当前悬停对象、悬停描边、光标 */
  getHover(): HoverState;
  getInsets(): Insets;
  getStats(): SceneStats;
  /** 当前实际渲染像素比和阴影配置 */
  getQuality(): { pixelRatio: number; shadowsEnabled: boolean; shadowMapSize: number; level: number };
  /** 最近一帧的绘制调用数、三角形数，以及渲染器持有的几何体、纹理、着色器程序数量 */
  getRenderInfo(): { calls: number; triangles: number; geometries: number; textures: number; programs: number };
  /** 连续渲染若干帧，返回每帧 CPU 开销（毫秒）的平均值和最大值 */
  measureRenderCost(frames: number): { frames: number; avgMs: number; maxMs: number };
  dispose(): void;
}

function buildRibbon(points: Pose[], width: number, y: number, color: number, opacity: number, offsetX = 0): THREE.Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    let dx = next.x - prev.x;
    let dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    const nx = dz;
    const nz = -dx;
    positions.push(p.x + offsetX + (nx * width) / 2, y, p.z + (nz * width) / 2);
    positions.push(p.x + offsetX - (nx * width) / 2, y, p.z - (nz * width) / 2);
    if (i > 0) {
      const a = (i - 1) * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  const material = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.visible = false;
  mesh.renderOrder = 2;
  return mesh;
}

function visibleInTree(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return false;
    cur = cur.parent;
  }
  return true;
}

export function createSceneView(container: HTMLElement, store: SimStore = simStore): SceneRuntime {
  lifecycle.initCount++;
  recordSceneInit();
  const disposers: (() => void)[] = [];
  const listen = (
    target: EventTarget,
    type: string,
    handler: EventListenerOrEventListenerObject,
    options?: AddEventListenerOptions,
  ): void => {
    target.addEventListener(type, handler, options);
    lifecycle.listeners++;
    disposers.push(() => {
      target.removeEventListener(type, handler, options);
      lifecycle.listeners--;
    });
  };

  // GSAP 只按浏览器时钟推进，不做卡顿补偿：测试中由 Playwright Clock 接管浏览器时间
  gsap.ticker.lagSmoothing(0);

  // ---------- 渲染器与场景 ----------
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  } catch (error) {
    // 初始化失败：撤销初始化记录，交给上层显示提示
    lifecycle.initCount--;
    sceneLifecycle.activeLoops = lifecycle.activeLoops;
    sceneLifecycle.listeners = lifecycle.listeners;
    recordSceneCleanup();
    throw new WebGLUnavailableError(error);
  }
  const canvas = renderer.domElement;
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  canvas.style.touchAction = 'none';
  canvas.setAttribute('data-testid', 'scene-canvas');
  container.appendChild(canvas);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(PALETTE.sky);
  scene.fog = new THREE.Fog(PALETTE.sky, 700, 1800);

  const camera = new THREE.PerspectiveCamera(30, 1, 1, 3200);

  const hemi = new THREE.HemisphereLight(0xffffff, 0xc4d2f4, 1.35);
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  // 阴影覆盖整个园区：范围更大，贴图分辨率不变，单个物体的阴影会略粗
  const campusX = (SITE_OFFSET.a + SITE_OFFSET.c) / 2;
  sun.position.set(campusX + 70, 120, 80);
  sun.target.position.set(campusX, 0, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -130;
  sc.right = 130;
  sc.top = 100;
  sc.bottom = -100;
  sc.near = 1;
  sc.far = 460;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.05;
  scene.add(hemi, sun, sun.target);

  const world = new World(() => store.getState().business, { textures: true });
  scene.add(world.root);
  engine.setWorld(world);

  // 镜头操作（旋转、平移、缩放）由 CameraRig 提供，手势判定在下面统一处理
  const rig = new CameraRig(camera);
  const controller = new CameraController(camera, rig, world, store);

  // 车辆路线：选中某辆卡车或某台叉车时显示它自己的路线
  const truckRibbons = new Map<TruckId, THREE.Mesh>();
  const forkliftRibbons = new Map<SiteId, THREE.Mesh>();
  for (const siteId of SITE_IDS) {
    const ox = SITE_OFFSET[siteId];
    for (const truckId of truckIds(siteId)) {
      const ribbon = buildRibbon(truckRoutePoints(truckId, 1), 0.7, 0.035, PALETTE.blue, 0.5, ox);
      truckRibbons.set(truckId, ribbon);
      scene.add(ribbon);
    }
    const ribbon = buildRibbon(forkliftRoutePoints(siteId, 0.4), 0.34, 0.04, 0xf28c28, 0.7, ox);
    forkliftRibbons.set(siteId, ribbon);
    scene.add(ribbon);
  }

  // 选中高亮框与名称标签
  const selectionBox = new THREE.Box3();
  const selectionHelper = new THREE.Box3Helper(selectionBox, new THREE.Color(PALETTE.blue));
  selectionHelper.visible = false;
  selectionHelper.renderOrder = 3;
  scene.add(selectionHelper);
  const label = document.createElement('div');
  label.className =
    'pointer-events-none absolute z-10 hidden -translate-x-1/2 -translate-y-[150%] whitespace-nowrap rounded-full bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white shadow-md';
  label.setAttribute('data-testid', 'selection-label');
  container.appendChild(label);

  // 悬停描边：颜色更浅、不透明度更低
  const hoverBox = new THREE.Box3();
  const hoverHelper = new THREE.Box3Helper(hoverBox, new THREE.Color(PALETTE.blueLight));
  const hoverMaterial = hoverHelper.material as THREE.LineBasicMaterial;
  hoverMaterial.transparent = true;
  hoverMaterial.opacity = HOVER_OUTLINE_OPACITY;
  hoverHelper.visible = false;
  hoverHelper.renderOrder = 3;
  scene.add(hoverHelper);

  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  let explicitWarehouse = false;

  function updateSelectionVisuals(): void {
    const s = store.getState();
    const id = s.selectedId;
    const kind = entityKind(id);
    const visible = world.isEntityVisible(id);
    const showBox = visible && (kind !== 'warehouse' || explicitWarehouse);
    if (showBox) {
      selectionBox.setFromObject(world.entityRoots[id]);
      selectionBox.expandByScalar(0.08);
      selectionHelper.visible = true;
    } else {
      selectionHelper.visible = false;
    }
    for (const [truckId, ribbon] of truckRibbons) ribbon.visible = id === truckId;
    for (const [siteId, ribbon] of forkliftRibbons) ribbon.visible = id === forkliftId(siteId);

    // 园区的名称已在顶栏显示，场景里不再叠加标签
    if (!visible || id === CAMPUS_ID) {
      label.style.display = 'none';
      return;
    }
    const p = world.getFocus(id, tmp).project(camera);
    if (p.z > 1 || p.z < -1) {
      label.style.display = 'none';
      return;
    }
    const x = ((p.x + 1) / 2) * container.clientWidth;
    const y = ((1 - p.y) / 2) * container.clientHeight;
    // 只在内容变化时写 DOM，避免每帧触发重排
    const name = entityName(id);
    if (label.textContent !== name) label.textContent = name;
    const left = `${x.toFixed(1)}px`;
    const top = `${y.toFixed(1)}px`;
    if (label.style.left !== left) label.style.left = left;
    if (label.style.top !== top) label.style.top = top;
    if (label.style.display !== 'block') label.style.display = 'block';
  }

  // ---------- 尺寸与可见区域偏移 ----------
  function computeInsets(): Insets {
    const c = container.getBoundingClientRect();
    const rect = (sel: string): DOMRect | null => document.querySelector(sel)?.getBoundingClientRect() ?? null;
    const top = rect('[data-panel="topbar"]');
    const detail = rect('[data-panel="detail"]');
    const timeline = rect('[data-panel="timeline"]');
    const list = rect('[data-panel="list"]');
    const bottoms = [timeline, list].filter((r): r is DOMRect => r !== null).map((r) => r.top);
    return {
      top: top ? Math.max(0, top.bottom - c.top) : 0,
      right: detail ? Math.max(0, c.right - detail.left) : 0,
      bottom: bottoms.length > 0 ? Math.max(0, c.bottom - Math.min(...bottoms)) : 0,
    };
  }

  /** 镜头焦点向左偏移：对象位于右侧详情面板以外可见区域的中心 */
  function applyViewOffset(): void {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w === 0 || h === 0) return;
    const insets = computeInsets();
    const cx = (w - insets.right) / 2;
    const cy = (insets.top + h - insets.bottom) / 2;
    camera.setViewOffset(w, h, w / 2 - cx, h / 2 - cy, w, h);
  }

  function resize(): void {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w === 0 || h === 0) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    applyViewOffset();
    camera.updateProjectionMatrix();
    controller.setViewport(w, h, computeInsets());
  }

  const resizeObserver = new ResizeObserver(() => resize());
  resizeObserver.observe(container);
  lifecycle.listeners++;
  disposers.push(() => {
    resizeObserver.disconnect();
    lifecycle.listeners--;
  });

  // ---------- 画质 ----------
  const params = new URLSearchParams(window.location.search);
  const fixedQuality = params.has('quality') ? Math.min(3, Math.max(0, Number(params.get('quality')) || 0)) : null;
  let qualityLevel = 0;
  function applyQuality(level: number): void {
    qualityLevel = level;
    const dpr = window.devicePixelRatio || 1;
    renderer.setPixelRatio(Math.min(dpr, level >= 1 ? 1 : 1.5));
    const mapSize = level >= 2 ? 1024 : 2048;
    const shadowsOn = level < 3;
    if (sun.shadow.mapSize.x !== mapSize) {
      sun.shadow.mapSize.set(mapSize, mapSize);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    sun.castShadow = shadowsOn;
    renderer.shadowMap.enabled = shadowsOn;
    resize();
  }
  applyQuality(fixedQuality ?? 0);

  const governor = { acc: 0, frames: 0, slowWindows: 0 };
  function govern(realDtMs: number): void {
    if (fixedQuality !== null || realDtMs <= 0 || realDtMs > 1000) return;
    governor.acc += realDtMs;
    governor.frames++;
    if (governor.acc < 2000) return;
    const avg = governor.acc / governor.frames;
    governor.acc = 0;
    governor.frames = 0;
    // 帧率不达标时，先把像素比降到 1.0，再降低阴影质量
    if (avg > 1000 / 45) governor.slowWindows++;
    else governor.slowWindows = 0;
    if (governor.slowWindows >= 2 && qualityLevel < 3) {
      governor.slowWindows = 0;
      applyQuality(qualityLevel + 1);
    }
  }

  // ---------- 拾取与手势 ----------
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function pickAt(clientX: number, clientY: number): EntityId | null {
    const rect = canvas.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(world.pickables, false);
    for (const hit of hits) {
      if (visibleInTree(hit.object)) return (hit.object.userData.entityId as EntityId) ?? null;
    }
    return null;
  }

  interface Gesture {
    pointerId: number;
    button: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    maxMove: number;
    dragging: boolean;
    panIntent: boolean;
  }
  let gesture: Gesture | null = null;

  const onPointerDown = (e: Event): void => {
    const pe = e as PointerEvent;
    // 按下即取消悬停：按下后可能开始拖动
    clearHover();
    const panIntent = pe.button === 2 || pe.button === 1 || (pe.button === 0 && (pe.ctrlKey || pe.metaKey || pe.shiftKey));
    gesture = {
      pointerId: pe.pointerId,
      button: pe.button,
      startX: pe.clientX,
      startY: pe.clientY,
      lastX: pe.clientX,
      lastY: pe.clientY,
      maxMove: 0,
      dragging: false,
      panIntent,
    };
  };
  const trackMove = (pe: PointerEvent): void => {
    const g = gesture;
    if (!g || pe.pointerId !== g.pointerId) return;
    // 移动时按键已松开：说明松开事件没有送达，丢弃旧手势
    if (pe.buttons === 0) {
      gesture = null;
      return;
    }
    const dx = pe.clientX - g.lastX;
    const dy = pe.clientY - g.lastY;
    g.lastX = pe.clientX;
    g.lastY = pe.clientY;
    g.maxMove = Math.max(g.maxMove, Math.hypot(pe.clientX - g.startX, pe.clientY - g.startY));
    // 最大位移不超过 5 像素时按点击处理，这段位移不改变镜头
    if (!g.dragging) {
      if (g.maxMove <= CLICK_MAX_MOVE_PX) return;
      g.dragging = true;
      if (g.panIntent) controller.userPan();
      else controller.userRotateOrZoom();
    }
    // 左键拖动为旋转，右键拖动为平移
    if (g.panIntent) rig.pan(dx, dy, container.clientHeight);
    else rig.rotate(dx, dy, container.clientHeight);
  };
  const onPointerMove = (e: Event): void => {
    trackMove(e as PointerEvent);
  };
  const onPointerUp = (e: Event): void => {
    const pe = e as PointerEvent;
    const g = gesture;
    if (!g || pe.pointerId !== g.pointerId) return;
    gesture = null;
    // pointercancel、在画布外松开都按拖动结束处理，不触发拾取
    if (pe.type === 'pointercancel') return;
    // 只有左键、且最大位移不超过 5 像素时按点击处理
    if (g.button !== 0 || pe.button !== 0 || g.panIntent || g.dragging) return;
    const hit = pickAt(pe.clientX, pe.clientY);
    if (hit) store.getState().select(hit, 'scene');
    else store.getState().select(CAMPUS_ID, 'blank');
  };
  const onWheel = (e: Event): void => {
    const pe = e as WheelEvent;
    controller.userRotateOrZoom();
    rig.zoomBy(Math.exp(pe.deltaY * 0.001));
  };
  // 窗口失焦时手势中断：按拖动结束处理
  const onBlur = (): void => {
    gesture = null;
    clearHover();
  };
  // 画布上不弹出右键菜单
  const onContextMenu = (e: Event): void => {
    e.preventDefault();
  };
  listen(canvas, 'pointerdown', onPointerDown);
  listen(window, 'pointermove', onPointerMove);
  listen(window, 'pointerup', onPointerUp);
  listen(window, 'pointercancel', onPointerUp);
  listen(window, 'blur', onBlur);
  listen(canvas, 'contextmenu', onContextMenu);
  listen(canvas, 'wheel', onWheel, { passive: true });

  // ---------- 悬停反馈 ----------
  // 指针位置只做记录；射线检测在渲染帧里按最近的位置进行，每帧最多一次。
  let hoverPointer: { x: number; y: number } | null = null;
  let hoverDirty = false;
  let hoverPicked = false;
  let hoverPickTime = -1;
  let hoverPickCount = 0;
  let hoveredId: EntityId | null = null;
  const hoverPickMatrix = new THREE.Matrix4();

  function applyHover(id: EntityId | null): void {
    if (hoveredId === id) return;
    hoveredId = id;
    const cursor = id ? 'pointer' : '';
    if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
  }

  function clearHover(): void {
    hoverPointer = null;
    hoverDirty = false;
    hoverPicked = false;
    applyHover(null);
  }

  function updateHover(): void {
    const p = hoverPointer;
    if (!p) {
      applyHover(null);
      hoverHelper.visible = false;
      return;
    }
    // 指针移动、模拟时间变化或镜头变化后才重新检测
    camera.updateMatrixWorld();
    if (!hoverPicked || hoverDirty || engine.timeMs !== hoverPickTime || !camera.matrixWorld.equals(hoverPickMatrix)) {
      hoverPicked = true;
      hoverDirty = false;
      hoverPickTime = engine.timeMs;
      hoverPickMatrix.copy(camera.matrixWorld);
      hoverPickCount++;
      applyHover(pickAt(p.x, p.y));
    }
    const id = hoveredId;
    // 已选中的对象由选中框高亮，不再叠加悬停描边
    const show = id !== null && !(id === store.getState().selectedId && selectionHelper.visible);
    if (show) {
      hoverBox.setFromObject(world.entityRoots[id]);
      hoverBox.expandByScalar(0.08);
      hoverHelper.visible = true;
    } else {
      hoverHelper.visible = false;
    }
  }

  const onHoverMove = (e: Event): void => {
    const pe = e as PointerEvent;
    // 按键按下或拖动中不悬停
    if (pe.buttons !== 0 || gesture !== null) {
      clearHover();
      return;
    }
    hoverPointer = { x: pe.clientX, y: pe.clientY };
    hoverDirty = true;
  };
  const onHoverLeave = (): void => {
    clearHover();
  };
  listen(canvas, 'pointermove', onHoverMove);
  listen(canvas, 'pointerleave', onHoverLeave);

  // ---------- WebGL 上下文丢失 ----------
  const onContextLost = (e: Event): void => {
    e.preventDefault();
    clearHover();
    window.dispatchEvent(new CustomEvent('wms-scene-context-lost'));
  };
  listen(canvas, 'webglcontextlost', onContextLost);

  // ---------- 页面可见性 ----------
  let lastNow: number | null = null;
  function applyVisibility(hidden: boolean): void {
    engine.setPageHidden(hidden);
    // 切回前台后的第一帧重新建立时间基准，增量记为 0
    if (!hidden) lastNow = null;
  }
  const onVisibility = (): void => applyVisibility(document.hidden);
  listen(document, 'visibilitychange', onVisibility);

  // ---------- 状态订阅与引擎钩子 ----------
  let selectionSeq = store.getState().selectionSeq;
  const unsubscribe = store.subscribe((s) => {
    if (s.selectionSeq === selectionSeq) return;
    selectionSeq = s.selectionSeq;
    switch (s.selectionSource) {
      case 'scene':
      case 'panel':
        explicitWarehouse = entityKind(s.selectedId) === 'warehouse';
        controller.focusOn(s.selectedId);
        break;
      case 'blank':
        explicitWarehouse = false;
        controller.cancelToFree();
        break;
      case 'reset':
        explicitWarehouse = false;
        controller.reset();
        break;
      case 'auto':
      case 'init':
        explicitWarehouse = false;
        break;
    }
  });
  lifecycle.listeners++;
  disposers.push(() => {
    unsubscribe();
    lifecycle.listeners--;
  });

  const defects: string[] = [];
  engine.hooks = {
    onPalletPicked: (palletId) => controller.onPalletPicked(palletId),
    onTruckRemoved: (truckId) => controller.onTruckRemoved(truckId),
    onReset: () => controller.reset(),
    onDefect: (record) => {
      defects.push(
        `${record.eventId}@${record.simTimeMs}ms` +
          (record.reattach ? ` 对准误差 ${record.reattach.distance.toFixed(4)} 米` : '') +
          (record.violations.length ? ` 不变量：${record.violations.join('；')}` : ''),
      );
    },
  };

  // ---------- 测量模式 ----------
  const measure = new MeasureSession();
  let demoStatus = store.getState().demoStatus;
  const unsubMeasure = store.subscribe((s) => {
    if (s.demoStatus === demoStatus) return;
    const prev = demoStatus;
    demoStatus = s.demoStatus;
    if (!uiStore.getState().measureMode) return;
    if (prev === 'idle' && s.demoStatus === 'running') measure.start(performance.now());
  });
  lifecycle.listeners++;
  disposers.push(() => {
    unsubMeasure();
    lifecycle.listeners--;
  });

  // ---------- 镜头工具栏命令 ----------
  function zoomBy(factor: number): void {
    rig.zoomBy(factor);
    controller.userRotateOrZoom();
  }
  function rotateBy(angle: number): void {
    rig.rotateAround(angle);
    controller.userRotateOrZoom();
  }
  let commandSeq = uiStore.getState().command.seq;
  const unsubCommands = uiStore.subscribe((s) => {
    if (s.command.seq === commandSeq) return;
    commandSeq = s.command.seq;
    switch (s.command.type) {
      case 'zoom-in':
        zoomBy(0.8);
        break;
      case 'zoom-out':
        zoomBy(1.25);
        break;
      case 'rotate-left':
        rotateBy(-Math.PI / 8);
        break;
      case 'rotate-right':
        rotateBy(Math.PI / 8);
        break;
      case 'overview':
        controller.goToOverview();
        break;
      case 'remount':
        break;
    }
  });
  lifecycle.listeners++;
  disposers.push(() => {
    unsubCommands();
    lifecycle.listeners--;
  });

  // ---------- 渲染循环 ----------
  let clockTakenOver = false;
  // 帧日志只在测试显式开启时记录，生产构建不产生这部分开销
  let recordFrames = false;
  const frameLog: FrameLogEntry[] = [];
  let frameCount = 0;
  let rafId = 0;
  let disposed = false;
  let insetTick = 0;

  function renderNow(): void {
    controller.update();
    // 面板尺寸随内容变化，定期重新计算可见区域偏移
    if (insetTick++ % 20 === 0) applyViewOffset();
    updateSelectionVisuals();
    updateHover();
    renderer.render(scene, camera);
    frameCount++;
    if (measure.isActive) {
      const ts = performance.now();
      measure.frame(ts);
      if (store.getState().demoStatus === 'ended') {
        const result = measure.finish(ts, {
          renderer,
          shadowType: 'PCFShadowMap',
          shadowMapSize: sun.shadow.mapSize.x,
          width: container.clientWidth,
          height: container.clientHeight,
        });
        (window as unknown as { __WMS_MEASURE__?: unknown }).__WMS_MEASURE__ = result;
        window.dispatchEvent(new CustomEvent('wms-measure-done', { detail: result }));
      }
    }
  }

  const frame = (now: number): void => {
    if (disposed) return;
    rafId = requestAnimationFrame(frame);
    const realDt = lastNow === null ? 0 : Math.max(0, now - lastNow);
    lastNow = now;
    if (!clockTakenOver) {
      const applied = engine.frameStep(realDt);
      if (recordFrames) {
        if (frameLog.length >= 20000) frameLog.shift();
        frameLog.push({ realDeltaMs: realDt, appliedDeltaMs: applied, simTimeMs: engine.timeMs });
      }
    }
    govern(realDt);
    renderNow();
  };

  // 预编译着色器：临时显示全部对象渲染一帧，避免演示中首次出现对象时卡顿
  resize();
  world.setAllVisible(true);
  renderer.compile(scene, camera);
  renderer.render(scene, camera);
  world.restoreVisibility();
  renderNow();
  // 通知界面：首帧渲染完成，可以隐藏加载提示
  window.dispatchEvent(new CustomEvent('wms-scene-ready'));

  lifecycle.activeLoops++;
  rafId = requestAnimationFrame(frame);

  // ---------- 对外接口 ----------
  const view: SceneRuntime = {
    world,
    controller,
    camera,
    rig,
    canvas,
    measure,
    frameLog,
    defects,
    setClockTakenOver(taken: boolean): void {
      clockTakenOver = taken;
      recordFrames = taken;
      lastNow = null;
    },
    setFrameLog(enabled: boolean): void {
      recordFrames = enabled;
    },
    get clockTakenOver(): boolean {
      return clockTakenOver;
    },
    simulateVisibility(hidden: boolean): void {
      applyVisibility(hidden);
    },
    renderNow,
    project(id: EntityId): ScreenPoint {
      const p = world.getFocus(id, tmp2).project(camera);
      return toScreen(p);
    },
    projectPoint(x: number, y: number, z: number): ScreenPoint {
      return toScreen(tmp2.set(x, y, z).project(camera));
    },
    getFocusPoint(id: EntityId) {
      const v = world.getFocus(id, tmp2);
      return { x: v.x, y: v.y, z: v.z };
    },
    pickAt,
    getHover(): HoverState {
      return {
        id: hoveredId,
        outlineVisible: hoverHelper.visible,
        outlineOpacity: hoverMaterial.opacity,
        cursor: canvas.style.cursor,
        pickCount: hoverPickCount,
      };
    },
    getInsets(): Insets {
      return computeInsets();
    },
    getStats(): SceneStats {
      sceneLifecycle.activeLoops = lifecycle.activeLoops;
      sceneLifecycle.listeners = lifecycle.listeners;
      return {
        initCount: lifecycle.initCount,
        cleanupCount: lifecycle.cleanupCount,
        activeLoops: lifecycle.activeLoops,
        listeners: lifecycle.listeners,
        geometries: disposed ? 0 : renderer.info.memory.geometries,
        textures: disposed ? 0 : renderer.info.memory.textures,
        frameCount,
        disposed,
      };
    },
    getQuality() {
      return {
        pixelRatio: renderer.getPixelRatio(),
        shadowsEnabled: renderer.shadowMap.enabled && sun.castShadow,
        shadowMapSize: sun.shadow.mapSize.x,
        level: qualityLevel,
      };
    },
    getRenderInfo() {
      return {
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        programs: renderer.info.programs ? renderer.info.programs.length : 0,
      };
    },
    measureRenderCost(frames: number) {
      let total = 0;
      let max = 0;
      for (let i = 0; i < frames; i++) {
        const t0 = performance.now();
        renderNow();
        const d = performance.now() - t0;
        total += d;
        if (d > max) max = d;
      }
      return { frames, avgMs: total / Math.max(1, frames), maxMs: max };
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(rafId);
      lifecycle.activeLoops--;
      controller.dispose();
      for (const d of disposers) d();
      engine.hooks = {};
      engine.setWorld(null);
      scene.remove(world.root);
      world.dispose();
      for (const ribbon of [...truckRibbons.values(), ...forkliftRibbons.values()]) {
        ribbon.geometry.dispose();
        (ribbon.material as THREE.Material).dispose();
      }
      selectionHelper.dispose();
      hoverHelper.dispose();
      renderer.dispose();
      canvas.remove();
      label.remove();
      lifecycle.cleanupCount++;
      sceneLifecycle.activeLoops = lifecycle.activeLoops;
      sceneLifecycle.listeners = lifecycle.listeners;
      recordSceneCleanup();
    },
  };

  function toScreen(p: THREE.Vector3): ScreenPoint {
    return {
      x: ((p.x + 1) / 2) * container.clientWidth,
      y: ((1 - p.y) / 2) * container.clientHeight,
      behind: p.z > 1 || p.z < -1,
      width: container.clientWidth,
      height: container.clientHeight,
    };
  }
  return view;
}
