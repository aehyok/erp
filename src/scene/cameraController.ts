import gsap from 'gsap';
import * as THREE from 'three';
import type { EntityId, EntityKind, PalletId, TruckId } from '../domain/types';
import { CAMPUS_ID, SITE_IDS, entityKind, isMovableEntity, siteOf } from '../domain/types';
import type { SiteId } from '../domain/types';
import { truckOfOrder } from '../domain/inbound';
import type { CameraMode, SimStore } from '../stores/simStore';
import { SCENE, SITE_OFFSET, SLOT_COUNT, STANDBY_POSE, TRUCK_DIM, TRUCK_HOLD_POSE, slotPosition } from '../simulation/layout';
import type { CameraRig } from './cameraRig';
import type { World } from './world';

// 镜头四种模式：全景、过渡、跟随、自由。
// GSAP 只驱动 0 到 1 的过渡进度；每帧按进度在起始镜头和对象当前位置对应的镜头之间插值，
// 因此终点随移动对象实时更新，又不在每帧重启缓动。

const D2R = Math.PI / 180;

export const OVERVIEW_POSE = {
  focus: new THREE.Vector3((SITE_OFFSET.a + SITE_OFFSET.c) / 2, 0, 10),
  azimuthDeg: 24,
  elevationDeg: 34,
  /** 距离上限；实际距离按视口求解，保证关键对象都在可见区域内 */
  maxDistance: 380,
} as const;

export const TRANSITION_SECONDS = 0.9;

/** 面板占位：顶栏、右侧详情、底部面板 */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
}

/** 全景必须容纳的关键点：三座仓库的外廓、月台、收货区、待命区和大门外排队位 */
function overviewKeyPoints(): THREE.Vector3[] {
  const w = SCENE.warehouse;
  const pts: THREE.Vector3[] = [];
  for (const siteId of SITE_IDS) {
    const ox = SITE_OFFSET[siteId];
    for (const x of [w.xMin, w.xMax]) {
      for (const z of [w.zMin, w.zMax]) {
        pts.push(new THREE.Vector3(ox + x, 0, z), new THREE.Vector3(ox + x, w.wallHeight + 1.9, z));
      }
    }
    for (const n of [1, 2] as const) pts.push(new THREE.Vector3(ox + SCENE.docks[n].x, 0, w.zMax));
    for (let i = 0; i < SLOT_COUNT; i++) {
      const s = slotPosition(i);
      pts.push(new THREE.Vector3(ox + s.x, 0, s.z));
    }
    pts.push(new THREE.Vector3(ox + STANDBY_POSE.x, 0, STANDBY_POSE.z + 1.7));
    const s = Math.sin(TRUCK_HOLD_POSE.heading);
    const c = Math.cos(TRUCK_HOLD_POSE.heading);
    for (const lz of [0, TRUCK_DIM.length]) {
      for (const lx of [-TRUCK_DIM.halfWidth, TRUCK_DIM.halfWidth]) {
        for (const y of [0, TRUCK_DIM.roofY]) {
          pts.push(new THREE.Vector3(ox + TRUCK_HOLD_POSE.x + c * lx + s * lz, y, TRUCK_HOLD_POSE.z - s * lx + c * lz));
        }
      }
    }
  }
  return pts;
}

const OVERVIEW_POINTS = overviewKeyPoints();

/** 求使全部关键点落在可见区域内的最小全景距离 */
function fitOverviewDistance(camera: THREE.PerspectiveCamera, width: number, height: number, insets: Insets): number {
  const probe = new THREE.PerspectiveCamera(camera.fov, width / height, 1, 2000);
  const cx = (width - insets.right) / 2;
  const cy = (insets.top + height - insets.bottom) / 2;
  probe.setViewOffset(width, height, width / 2 - cx, height / 2 - cy, width, height);
  const dir = new THREE.Vector3();
  const p = new THREE.Vector3();
  const margin = 24;
  const fits = (dist: number): boolean => {
    directionFromAngles(OVERVIEW_POSE.azimuthDeg * D2R, OVERVIEW_POSE.elevationDeg * D2R, dir).multiplyScalar(dist);
    probe.position.copy(OVERVIEW_POSE.focus).add(dir);
    probe.lookAt(OVERVIEW_POSE.focus);
    probe.updateMatrixWorld(true);
    probe.updateProjectionMatrix();
    for (const key of OVERVIEW_POINTS) {
      p.copy(key).project(probe);
      const x = ((p.x + 1) / 2) * width;
      const y = ((1 - p.y) / 2) * height;
      if (x < margin || x > width - insets.right - margin || y < insets.top + margin || y > height - insets.bottom - margin) {
        return false;
      }
    }
    return true;
  };
  let lo = 40;
  let hi: number = OVERVIEW_POSE.maxDistance;
  if (!fits(hi)) return hi;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** 聚焦时的取景距离和仰角；水平视角沿用当前镜头 */
const FRAMING: Record<EntityKind, { distance: number; elevationDeg: number }> = {
  campus: { distance: 300, elevationDeg: 34 },
  warehouse: { distance: 124, elevationDeg: 36 },
  dock: { distance: 44, elevationDeg: 30 },
  truck: { distance: 42, elevationDeg: 30 },
  forklift: { distance: 26, elevationDeg: 32 },
  pallet: { distance: 16, elevationDeg: 34 },
};

/** 水平角从 +Z 轴起算、转向 +X 为正；仰角为镜头相对焦点的抬升角 */
function directionFromAngles(azimuth: number, elevation: number, out: THREE.Vector3): THREE.Vector3 {
  const ce = Math.cos(elevation);
  return out.set(Math.sin(azimuth) * ce, Math.sin(elevation), Math.cos(azimuth) * ce);
}

export interface CameraStateSnapshot {
  mode: CameraMode;
  /** 过渡或跟随的目标；全景和自由模式为 null */
  targetId: EntityId | null;
  progress: number;
  position: { x: number; y: number; z: number };
  focus: { x: number; y: number; z: number };
}

export class CameraController {
  mode: CameraMode = 'overview';
  targetId: EntityId | null = null;
  progress = 0;

  private readonly proxy = { p: 0 };
  private tween: gsap.core.Tween | null = null;
  private readonly startPos = new THREE.Vector3();
  private readonly startFocus = new THREE.Vector3();
  private readonly endPos = new THREE.Vector3();
  private readonly endFocus = new THREE.Vector3();
  private readonly lastFocus = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly delta = new THREE.Vector3();
  private toOverview = false;
  private disposed = false;
  private overviewDistance: number = OVERVIEW_POSE.maxDistance;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly rig: CameraRig,
    private readonly world: World,
    private readonly store: SimStore,
  ) {
    this.reset();
  }

  /** 选中对象：过渡到对象处。车厢内的托盘改为聚焦并跟随所属卡车 */
  focusOn(id: EntityId): void {
    if (id === CAMPUS_ID) {
      this.beginTransition(null);
      return;
    }
    const business = this.store.getState().business;
    const site = business.sites[siteOf(id) as SiteId];
    const kind = entityKind(id);
    if (kind === 'truck' && site.trucks[id as TruckId].status === 'departed') {
      // 已离场的卡车只打开历史详情：取消原有过渡或跟随，镜头不动
      this.cancelToFree();
      return;
    }
    let target: EntityId = id;
    if (kind === 'pallet' && site.pallets[id as PalletId].location === 'truck') {
      target = truckOfOrder(site, site.pallets[id as PalletId].orderId);
    }
    this.beginTransition(target);
  }

  goToOverview(): void {
    this.beginTransition(null);
  }

  /** 取消进行中的过渡并退出跟随，镜头留在原处，进入自由模式 */
  cancelToFree(): void {
    this.killTween();
    this.mode = 'free';
    this.targetId = null;
    this.publish();
  }

  /** 用户旋转或缩放：过渡中则取消过渡，全景下进入自由模式，跟随中保持跟随 */
  userRotateOrZoom(): void {
    if (this.mode === 'transition') {
      this.cancelToFree();
    } else if (this.mode === 'overview') {
      this.mode = 'free';
      this.publish();
    }
  }

  /** 用户平移：立即取消过渡并退出跟随 */
  userPan(): void {
    this.cancelToFree();
  }

  /** 托盘被叉取：若正在跟随或过渡到所属卡车，自动改为跟随托盘本身 */
  onPalletPicked(palletId: PalletId): void {
    const s = this.store.getState();
    if (s.selectedId !== palletId) return;
    const site = s.business.sites[siteOf(palletId) as SiteId];
    if (this.targetId !== truckOfOrder(site, site.pallets[palletId].orderId)) return;
    if (this.mode === 'follow') {
      // 跟随中：镜头过渡到托盘取景，过渡结束后跟随托盘
      this.beginTransition(palletId);
    } else if (this.mode === 'transition') {
      // 保留进度，只把终点改为托盘
      this.targetId = palletId;
      this.publish();
    }
  }

  /** 卡车出园移除：取消过渡或跟随，镜头回到全景；选中卡车时详情恢复园区 */
  onTruckRemoved(truckId: TruckId): void {
    if (this.store.getState().selectedId === truckId) {
      this.store.getState().select(CAMPUS_ID, 'auto');
    }
    if (this.targetId === truckId) this.goToOverview();
  }

  /** 立即回到全景（重置时使用） */
  reset(): void {
    this.killTween();
    this.mode = 'overview';
    this.targetId = null;
    this.progress = 0;
    this.proxy.p = 0;
    this.toOverview = false;
    this.applyOverviewPose();
    this.rig.lookAt();
    this.publish();
  }

  update(): void {
    if (this.mode === 'transition') {
      this.computeEnd();
      const p = this.proxy.p;
      this.progress = p;
      this.camera.position.lerpVectors(this.startPos, this.endPos, p);
      this.rig.focus.lerpVectors(this.startFocus, this.endFocus, p);
    } else if (this.mode === 'follow' && this.targetId) {
      // 镜头位置和焦点一起平移，保持相对距离
      const focus = this.world.getFocus(this.targetId, this.tmp);
      this.delta.subVectors(focus, this.lastFocus);
      this.camera.position.add(this.delta);
      this.rig.focus.add(this.delta);
      this.lastFocus.copy(focus);
    }
    this.rig.lookAt();
  }

  getState(): CameraStateSnapshot {
    return {
      mode: this.mode,
      targetId: this.targetId,
      progress: this.progress,
      position: { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
      focus: { x: this.rig.focus.x, y: this.rig.focus.y, z: this.rig.focus.z },
    };
  }

  dispose(): void {
    this.disposed = true;
    this.killTween();
  }

  private beginTransition(target: EntityId | null): void {
    if (this.disposed) return;
    this.killTween();
    this.startPos.copy(this.camera.position);
    this.startFocus.copy(this.rig.focus);
    this.targetId = target;
    this.toOverview = target === null;
    this.mode = 'transition';
    this.progress = 0;
    this.proxy.p = 0;
    this.computeEnd();
    this.tween = gsap.to(this.proxy, {
      p: 1,
      duration: TRANSITION_SECONDS,
      ease: 'power2.inOut',
      onComplete: () => this.complete(),
    });
    this.publish();
  }

  private complete(): void {
    this.tween = null;
    if (this.mode !== 'transition') return;
    // 过渡结束时对准对象的当前位置
    this.computeEnd();
    this.camera.position.copy(this.endPos);
    this.rig.focus.copy(this.endFocus);
    this.progress = 1;
    if (this.toOverview) {
      this.mode = 'overview';
      this.targetId = null;
    } else if (this.targetId && isMovableEntity(this.targetId)) {
      this.mode = 'follow';
      this.world.getFocus(this.targetId, this.lastFocus);
    } else {
      this.mode = 'free';
    }
    this.publish();
  }

  /** 终点镜头：对象当前位置对应的取景，随对象移动实时更新 */
  private computeEnd(): void {
    if (this.toOverview) {
      this.endFocus.copy(OVERVIEW_POSE.focus);
      directionFromAngles(OVERVIEW_POSE.azimuthDeg * D2R, OVERVIEW_POSE.elevationDeg * D2R, this.tmp).multiplyScalar(
        this.overviewDistance,
      );
      this.endPos.copy(this.endFocus).add(this.tmp);
      return;
    }
    const id = this.targetId;
    if (!id) return;
    const framing = FRAMING[entityKind(id)];
    this.world.getFocus(id, this.endFocus);
    // 水平视角取自过渡起点，避免插值过程中终点漂移
    const azimuth = Math.atan2(this.startPos.x - this.startFocus.x, this.startPos.z - this.startFocus.z);
    directionFromAngles(azimuth, framing.elevationDeg * D2R, this.tmp).multiplyScalar(framing.distance);
    this.endPos.copy(this.endFocus).add(this.tmp);
  }

  private applyOverviewPose(): void {
    this.rig.focus.copy(OVERVIEW_POSE.focus);
    directionFromAngles(OVERVIEW_POSE.azimuthDeg * D2R, OVERVIEW_POSE.elevationDeg * D2R, this.tmp).multiplyScalar(
      this.overviewDistance,
    );
    this.camera.position.copy(OVERVIEW_POSE.focus).add(this.tmp);
  }

  private killTween(): void {
    if (this.tween) {
      this.tween.kill();
      this.tween = null;
    }
  }

  private publish(): void {
    this.store.getState().setCamera(this.mode, this.targetId);
  }

  /** 视口或面板尺寸变化：重新求解全景距离；当前处于全景时立即套用 */
  setViewport(width: number, height: number, insets: Insets): void {
    if (width <= 0 || height <= 0) return;
    this.overviewDistance = fitOverviewDistance(this.camera, width, height, insets);
    if (this.mode === 'overview') {
      this.applyOverviewPose();
      this.rig.lookAt();
    }
  }
}
