import type { AnchorId, TransformSnapshot } from './simulation/engine';
import type { EntityId, ForkliftId, PalletId, SiteId, TruckId } from './domain/types';
import { ALL_PALLET_IDS, SITE_IDS, dockIds, forkliftId, palletIds, truckIds, warehouseId } from './domain/types';
import { occupiedDocks, stockTotal, todayInbound, vehiclesOnSite } from './domain/inbound';
import { engine } from './simulation/engineInstance';
import { SITE_OFFSET } from './simulation/layout';
import { forkliftMotionAt, truckMotionAt } from './simulation/routes';
import { simStore } from './stores/simStore';
import { uiStore } from './stores/uiStore';
import { syncStore } from './api/sync';
import type { SceneRuntime } from './scene/sceneRuntime';

// 浏览器测试接口：仅开发和测试构建可用，生产构建不安装。

const ENABLED = import.meta.env.DEV || import.meta.env.MODE === 'test';

let current: SceneRuntime | null = null;

function createApi() {
  const view = (): SceneRuntime => {
    if (!current) throw new Error('场景尚未挂载');
    return current;
  };
  return {
    version: 2,

    /** 接管模拟时钟：渲染循环不再自动累加时间 */
    takeOverClock(): void {
      view().setClockTakenOver(true);
    },
    releaseClock(): void {
      view().setClockTakenOver(false);
    },
    /** 开启或关闭逐帧日志（真实帧间隔、实际推进量、模拟时间） */
    setFrameLog(enabled: boolean): void {
      view().setFrameLog(enabled);
    },

    /** 推进到指定模拟时刻 */
    advanceTo(tMs: number): void {
      engine.advanceTo(tMs);
      view().renderNow();
    },
    /** 立即更新镜头并渲染一帧 */
    renderNow(): void {
      view().renderNow();
    },
    advanceBy(deltaMs: number): void {
      engine.advanceTo(engine.timeMs + deltaMs);
      view().renderNow();
    },
    /** 按固定步长逐帧输入帧间隔，沿用正常的暂停、后台冻结和恢复首帧规则。返回每帧实际推进的毫秒数 */
    stepFrames(deltaMs: number, count = 1): number[] {
      const applied: number[] = [];
      for (let i = 0; i < count; i++) applied.push(engine.frameStep(deltaMs));
      view().renderNow();
      return applied;
    },

    /** 模拟页面隐藏和恢复，调用与页面可见性变化相同的处理逻辑 */
    setHidden(hidden: boolean): void {
      view().simulateVisibility(hidden);
    },

    /**
     * 当前状态：业务数据、园区指标、每辆车和每台叉车的位置（世界坐标）、
     * 各对象的可见性、托盘挂在哪个挂点上。
     */
    getState() {
      const s = simStore.getState();
      const b = s.business;
      const t = engine.timeMs;
      const w = view().world;
      const trucks = {} as Record<TruckId, { x: number; z: number; heading: number; speedMs: number; speedKmh: number; present: boolean; status: string }>;
      const forklifts = {} as Record<ForkliftId, { x: number; z: number; heading: number; lift: number; status: string }>;
      const visible = {} as Record<EntityId, boolean>;
      const palletParents = {} as Record<PalletId, string | null>;
      for (const siteId of SITE_IDS) {
        const site = b.sites[siteId];
        const ox = SITE_OFFSET[siteId];
        for (const truckId of truckIds(siteId)) {
          const tm = truckMotionAt(truckId, t);
          trucks[truckId] = {
            x: tm.pose.x + ox,
            z: tm.pose.z,
            heading: tm.pose.heading,
            speedMs: tm.speed,
            speedKmh: Math.round(tm.speed * 3.6),
            present: w.isEntityVisible(truckId),
            status: site.trucks[truckId].status,
          };
          visible[truckId] = w.isEntityVisible(truckId);
        }
        const flId = forkliftId(siteId);
        const fm = forkliftMotionAt(siteId, t);
        forklifts[flId] = { x: fm.pose.x + ox, z: fm.pose.z, heading: fm.pose.heading, lift: fm.lift, status: site.forklift.status };
        visible[flId] = w.isEntityVisible(flId);
        visible[warehouseId(siteId)] = w.isEntityVisible(warehouseId(siteId));
        for (const dockId of dockIds(siteId)) visible[dockId] = w.isEntityVisible(dockId);
        for (const palletId of palletIds(siteId)) {
          visible[palletId] = w.isEntityVisible(palletId);
          palletParents[palletId] = w.getPalletParentName(palletId);
        }
      }
      visible.campus = true;
      return {
        simTimeMs: engine.timeMs,
        storeTimeMs: s.simTimeMs,
        demoStatus: s.demoStatus,
        hidden: engine.isHidden,
        business: structuredClone(b),
        kpis: {
          stock: stockTotal(b),
          vehiclesOnSite: vehiclesOnSite(b),
          occupiedDocks: occupiedDocks(b),
          todayInbound: todayInbound(b),
        },
        trucks,
        forklifts,
        selection: { id: s.selectedId, source: s.selectionSource },
        camera: view().controller.getState(),
        visible,
        palletParents,
      };
    },

    /** 各挂点和托盘挂点的世界变换（位置、朝向、缩放） */
    getAnchors(): { anchors: Record<AnchorId, TransformSnapshot>; pallets: Record<PalletId, TransformSnapshot> } {
      const w = view().world;
      const anchors = {} as Record<AnchorId, TransformSnapshot>;
      for (const id of Object.keys(w.anchors) as AnchorId[]) anchors[id] = w.getAnchorSnapshot(id);
      const pallets = {} as Record<PalletId, TransformSnapshot>;
      for (const id of ALL_PALLET_IDS) pallets[id] = w.getPalletAnchorSnapshot(id);
      return { anchors, pallets };
    },

    /** 已处理事件日志：事件顺序、模拟时刻及换挂前后的挂点世界变换 */
    getEventLog() {
      return structuredClone(engine.log);
    },

    getDefects(): string[] {
      return [...view().defects];
    },

    getFrameLog() {
      return [...view().frameLog];
    },

    /** 对象代表点在画布上的 CSS 像素坐标 */
    projectToScreen(id: EntityId) {
      return view().project(id);
    },

    /** 任意世界坐标点在画布上的 CSS 像素坐标 */
    projectPoint(point: [number, number, number]) {
      return view().projectPoint(point[0], point[1], point[2]);
    },

    /** 画布上某个 CSS 像素位置命中的对象；空白处返回 null */
    pickAt(x: number, y: number): EntityId | null {
      return view().pickAt(x, y);
    },

    /** 对象代表点的世界坐标（镜头聚焦和跟随的目标点） */
    getFocusPoint(id: EntityId) {
      return view().getFocusPoint(id);
    },

    /** 悬停反馈：当前悬停对象、悬停描边是否可见及其不透明度、画布光标、已执行的悬停检测次数 */
    getHover() {
      return view().getHover();
    },

    /** 界面状态：选中序号、选中对象及来源、演示状态、镜头模式 */
    getUiState() {
      const s = simStore.getState();
      return {
        selectionSeq: s.selectionSeq,
        selectedId: s.selectedId,
        selectionSource: s.selectionSource,
        demoStatus: s.demoStatus,
        cameraMode: s.cameraMode,
        cameraTargetId: s.cameraTargetId,
      };
    },

    getInsets() {
      return view().getInsets();
    },

    getQuality() {
      return view().getQuality();
    },

    /** 数据同步状态：是否启用、连接状态、运行编号、已上报和待上报事件数 */
    getSyncState() {
      return { ...syncStore.getState() };
    },

    /** 最近一帧的绘制调用数、三角形数等渲染统计 */
    getRenderInfo() {
      return view().getRenderInfo();
    },

    /** 连续渲染若干帧，返回每帧 CPU 开销（毫秒）的平均值和最大值 */
    measureRenderCost(frames: number) {
      return view().measureRenderCost(frames);
    },

    /** 直接设置镜头位置和焦点（调试和截图用），同时取消过渡并退出跟随 */
    setCamera(position: [number, number, number], focus: [number, number, number]): void {
      const v = view();
      v.controller.cancelToFree();
      v.camera.position.set(position[0], position[1], position[2]);
      v.rig.focus.set(focus[0], focus[1], focus[2]);
      v.rig.lookAt();
      v.renderNow();
    },

    /** 场景初始化和清理记录、几何体、纹理、活动渲染循环和场景监听器计数 */
    getSceneStats() {
      const s = view().getStats();
      return { ...s, records: { ...lifecycleRecords } };
    },

    /** 卸载并重新挂载场景组件 */
    remountScene(): void {
      uiStore.getState().send('remount');
    },

    /** 立即回到全景（不经过渡），用于需要固定镜头位置的检查 */
    snapToOverview(): void {
      view().controller.reset();
      view().renderNow();
    },
  };
}

export type WmsTestApi = ReturnType<typeof createApi>;

/** 跨挂载保留的场景初始化与清理记录 */
const lifecycleRecords = {
  init: 0,
  cleanup: 0,
  /** 最近一次清理完成后的活动渲染循环和监听器计数 */
  lastCleanup: { activeLoops: -1, listeners: -1 },
};

export function recordSceneInit(): void {
  lifecycleRecords.init++;
}

export function recordSceneCleanup(): void {
  lifecycleRecords.cleanup++;
  lifecycleRecords.lastCleanup = { activeLoops: sceneLifecycle.activeLoops, listeners: sceneLifecycle.listeners };
}

/** 由场景运行时提供的生命周期计数（避免测试接口与场景运行时循环依赖） */
export const sceneLifecycle = { activeLoops: 0, listeners: 0 };

export function registerSceneView(view: SceneRuntime | null): void {
  current = view;
  if (!ENABLED || typeof window === 'undefined') return;
  const w = window as unknown as { __WMS_TEST__?: WmsTestApi };
  if (view) w.__WMS_TEST__ = createApi();
  else delete w.__WMS_TEST__;
}

// 仓库编号类型保留给测试辅助文件引用
export type { SiteId };
