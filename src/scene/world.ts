import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { BusinessState, EntityId, PalletId, SiteId, TruckId } from '../domain/types';
import {
  CAMPUS_ID,
  SITE_IDS,
  dockIds,
  entityKind,
  forkliftId,
  palletIds,
  palletIdsOfOrder,
  siteOf,
  slotIds,
  truckIds,
  warehouseId,
} from '../domain/types';
import { entityCode, entityName } from '../domain/labels';
import {
  ANCHOR_TOLERANCE_M,
  type AnchorId,
  type ReattachRecord,
  type TransformSnapshot,
  type WorldPort,
} from '../simulation/engine';
import { FORKLIFT_DIM, SCENE, SITE_OFFSET, SLOT_COUNT, STANDBY_POSE, TRUCK_DIM, slotPosition } from '../simulation/layout';
import { forkliftMotionAt, sideDoorOpenAt, truckMotionAt } from '../simulation/routes';
import { PALETTE } from './palette';
import { makeTextPlane } from './textures';

// 场景对象图：模型、挂点、按模拟时间更新位置与朝向、叉取和落位的换挂检查。
// 不依赖 WebGL 渲染器，单元测试可以直接使用。
//
// 三座仓库各放在一个组里，组内用仓库局部坐标；静态建筑、卡车、叉车和托盘各自合并成少量网格，
// 相同形状的模型共用同一份几何体。文字牌保留为独立的小平面。

export interface WorldOptions {
  /** 是否创建文字贴图（浏览器中为 true，单元测试中为 false） */
  textures?: boolean;
}

interface TruckModel {
  root: THREE.Group;
  door: THREE.Mesh;
  doorClosedZ: number;
  /** 出园淡出时需要一起变透明的材料 */
  materials: THREE.Material[];
}

interface ForkliftModel {
  root: THREE.Group;
  carriage: THREE.Group;
}

interface PalletModel {
  root: THREE.Group;
  anchor: THREE.Object3D;
}

interface SiteModel {
  group: THREE.Group;
  trucks: Record<TruckId, TruckModel>;
  forklift: ForkliftModel;
  pallets: Record<PalletId, PalletModel>;
}

const ONE = new THREE.Vector3(1, 1, 1);

/** 把许多小零件合并成一个带顶点色的网格 */
class Parts {
  private readonly list: THREE.BufferGeometry[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly quat = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly pos = new THREE.Vector3();
  private readonly color = new THREE.Color();

  add(geometry: THREE.BufferGeometry, color: number, x: number, y: number, z: number, rotX = 0, rotY = 0, rotZ = 0): this {
    // 统一成不带索引的几何体：不同来源的几何体才能合并
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (g !== geometry) geometry.dispose();
    this.quat.setFromEuler(this.euler.set(rotX, rotY, rotZ));
    g.applyMatrix4(this.matrix.compose(this.pos.set(x, y, z), this.quat, ONE));
    const count = g.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    this.color.setHex(color);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = this.color.r;
      colors[i * 3 + 1] = this.color.g;
      colors[i * 3 + 2] = this.color.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.list.push(g);
    return this;
  }

  box(w: number, h: number, d: number, color: number, x: number, y: number, z: number, rotX = 0, rotY = 0, rotZ = 0): this {
    return this.add(new THREE.BoxGeometry(w, h, d), color, x, y, z, rotX, rotY, rotZ);
  }

  /** 圆柱：axis 指定轴线方向 */
  cylinder(r: number, h: number, color: number, x: number, y: number, z: number, axis: 'x' | 'y' | 'z' = 'y', segments = 18): this {
    const rotZ = axis === 'x' ? Math.PI / 2 : 0;
    const rotX = axis === 'z' ? Math.PI / 2 : 0;
    return this.add(new THREE.CylinderGeometry(r, r, h, segments), color, x, y, z, rotX, 0, rotZ);
  }

  sphere(r: number, color: number, x: number, y: number, z: number, scaleY = 1): this {
    const g = new THREE.SphereGeometry(r, 10, 8);
    g.scale(1, scaleY, 1);
    return this.add(g, color, x, y, z);
  }

  build(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.list, false);
    if (!merged) throw new Error('零件合并失败');
    for (const g of this.list) g.dispose();
    this.list.length = 0;
    return merged;
  }
}

export class World implements WorldPort {
  readonly root = new THREE.Group();
  readonly entityRoots: Record<EntityId, THREE.Object3D>;
  readonly anchors: Record<AnchorId, THREE.Object3D>;
  readonly palletAnchors: Record<PalletId, THREE.Object3D>;
  /** 可拾取的网格，userData.entityId 标明所属对象 */
  readonly pickables: THREE.Mesh[] = [];

  private readonly sites = {} as Record<SiteId, SiteModel>;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly withTextures: boolean;
  private disposed = false;
  private lastTime = 0;

  constructor(
    private readonly getBusiness: () => BusinessState,
    options: WorldOptions = {},
  ) {
    this.withTextures = options.textures === true && typeof document !== 'undefined';
    this.root.name = 'world';

    const mMatte = this.trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.02 }));
    const mGloss = this.trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.35 }));
    const mFence = this.trackMat(
      new THREE.MeshStandardMaterial({ color: PALETTE.fence, transparent: true, opacity: 0.38, roughness: 0.6, side: THREE.DoubleSide }),
    );

    // 园区地面：一张大平面
    const ground = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(900, 700)),
      this.trackMat(new THREE.MeshStandardMaterial({ color: PALETTE.ground, roughness: 0.95 })),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(SITE_OFFSET.c, -0.04, 0);
    ground.receiveShadow = true;
    this.root.add(ground);

    // 三座仓库形状相同：几何体只建一次
    const siteGeo = this.buildSiteGeometry();
    const truckGeo = this.buildTruckGeometry();
    const forkliftGeo = this.buildForkliftGeometry();
    const palletGeo = this.buildPalletGeometry();

    const entityRoots = {} as Record<EntityId, THREE.Object3D>;
    const anchors = {} as Record<AnchorId, THREE.Object3D>;
    const palletAnchors = {} as Record<PalletId, THREE.Object3D>;
    entityRoots[CAMPUS_ID] = this.root;

    for (const siteId of SITE_IDS) {
      const group = new THREE.Group();
      group.name = `site-${siteId}`;
      group.position.x = SITE_OFFSET[siteId];
      this.root.add(group);

      // 静态部分
      const flat = new THREE.Mesh(siteGeo.ground, mMatte);
      flat.receiveShadow = true;
      group.add(flat);
      const warehouse = new THREE.Mesh(siteGeo.warehouse, mMatte);
      warehouse.name = warehouseId(siteId);
      warehouse.castShadow = true;
      warehouse.receiveShadow = true;
      group.add(warehouse);
      this.pickable(warehouse, warehouseId(siteId));
      entityRoots[warehouseId(siteId)] = warehouse;
      const glass = new THREE.Mesh(siteGeo.glass, mGloss);
      group.add(glass);
      const misc = new THREE.Mesh(siteGeo.misc, mMatte);
      misc.castShadow = true;
      misc.receiveShadow = true;
      group.add(misc);
      const fence = new THREE.Mesh(siteGeo.fence, mFence);
      group.add(fence);
      dockIds(siteId).forEach((dockId, i) => {
        const dock = new THREE.Mesh(siteGeo.docks[i], mMatte);
        dock.name = dockId;
        dock.castShadow = true;
        dock.receiveShadow = true;
        group.add(dock);
        this.pickable(dock, dockId);
        entityRoots[dockId] = dock;
      });
      this.addSiteLabels(group, siteId);

      // 收货位挂点
      slotIds(siteId).forEach((slotId, i) => {
        const anchor = new THREE.Object3D();
        anchor.name = `slot:${slotId}`;
        const p = slotPosition(i);
        anchor.position.set(p.x, 0, p.z);
        group.add(anchor);
        anchors[`slot:${slotId}`] = anchor;
      });

      // 叉车
      const flId = forkliftId(siteId);
      const flRoot = new THREE.Group();
      flRoot.name = flId;
      const flBody = new THREE.Mesh(forkliftGeo.body, mMatte);
      flBody.castShadow = true;
      flBody.receiveShadow = true;
      flRoot.add(flBody);
      const carriage = new THREE.Group();
      carriage.name = 'fork-carriage';
      flRoot.add(carriage);
      const carriageMesh = new THREE.Mesh(forkliftGeo.carriage, mMatte);
      carriageMesh.castShadow = true;
      carriage.add(carriageMesh);
      const forkAnchor = new THREE.Object3D();
      forkAnchor.name = `fork:${flId}`;
      forkAnchor.position.set(0, 0, FORKLIFT_DIM.forkAnchorZ);
      carriage.add(forkAnchor);
      anchors[`fork:${flId}`] = forkAnchor;
      const flPlate = this.textPlane(entityCode(flId), 0.9, 0.3, 0.56, 0.72, 0.15, { color: '#1e2a44', px: 96, weight: 800 });
      if (flPlate) {
        flPlate.rotation.y = Math.PI / 2;
        flRoot.add(flPlate);
      }
      this.pickable(flRoot, flId);
      group.add(flRoot);
      entityRoots[flId] = flRoot;

      // 卡车：每辆一份材料，出园淡出时互不影响
      const trucks = {} as Record<TruckId, TruckModel>;
      for (const truckId of truckIds(siteId)) {
        const truck = this.buildTruck(truckId, truckGeo, mMatte);
        group.add(truck.root);
        trucks[truckId] = truck;
        entityRoots[truckId] = truck.root;
        for (const n of [1, 2] as const) {
          const slot = TRUCK_DIM.slotLocal[n - 1];
          const anchor = new THREE.Object3D();
          anchor.name = `truck-slot:${truckId}:${n}`;
          anchor.position.set(slot.x, slot.y, slot.z);
          truck.root.add(anchor);
          anchors[`truck-slot:${truckId}:${n}`] = anchor;
        }
      }

      // 托盘
      const pallets = {} as Record<PalletId, PalletModel>;
      for (const palletId of palletIds(siteId)) {
        const pallet = this.buildPallet(palletId, palletGeo, mMatte);
        pallets[palletId] = pallet;
        palletAnchors[palletId] = pallet.anchor;
        entityRoots[palletId] = pallet.root;
      }

      this.sites[siteId] = { group, trucks, forklift: { root: flRoot, carriage }, pallets };
    }

    this.entityRoots = entityRoots;
    this.anchors = anchors;
    this.palletAnchors = palletAnchors;
    this.reset();
  }

  // ---------- WorldPort ----------

  setTime(tMs: number): void {
    this.lastTime = tMs;
    const business = this.getBusiness();
    const doorTravel = TRUCK_DIM.sideDoor.z1 - TRUCK_DIM.sideDoor.z0;

    for (const siteId of SITE_IDS) {
      const site = this.sites[siteId];
      const state = business.sites[siteId];

      for (const truckId of truckIds(siteId)) {
        const truck = site.trucks[truckId];
        const tm = truckMotionAt(truckId, tMs);
        truck.root.position.set(tm.pose.x, 0, tm.pose.z);
        truck.root.rotation.y = tm.pose.heading;
        // 待到达和已离场的卡车不在场景中
        const status = state.trucks[truckId].status;
        truck.root.visible = tm.present && status !== 'scheduled' && status !== 'departed';
        truck.door.position.z = truck.doorClosedZ - sideDoorOpenAt(truckId, tMs) * doorTravel;
        const fading = tm.opacity < 1;
        for (const m of truck.materials) {
          m.transparent = fading || m.userData.alwaysTransparent === true;
          m.opacity = fading ? tm.opacity : 1;
        }
      }

      const fm = forkliftMotionAt(siteId, tMs);
      site.forklift.root.position.set(fm.pose.x, 0, fm.pose.z);
      site.forklift.root.rotation.y = fm.pose.heading;
      site.forklift.carriage.position.y = fm.lift;

      // 车厢是封闭的：托盘在车厢内时场景中看不到，只能从面板选中
      for (const id of palletIds(siteId)) {
        site.pallets[id].root.visible = state.pallets[id].location !== 'truck';
      }
    }

    this.root.updateMatrixWorld(true);
  }

  reattach(palletId: PalletId, target: AnchorId, ctx: { eventId: string; simTimeMs: number }): ReattachRecord {
    const siteId = siteOf(palletId) as SiteId;
    const pallet = this.sites[siteId].pallets[palletId];
    const targetAnchor = this.anchors[target];
    if (!targetAnchor) throw new Error(`没有挂点 ${target}`);
    this.root.updateMatrixWorld(true);

    const before = snapshot(pallet.anchor);
    const targetSnap = snapshot(targetAnchor);
    const distance = Math.hypot(
      before.position.x - targetSnap.position.x,
      before.position.y - targetSnap.position.y,
      before.position.z - targetSnap.position.z,
    );
    const withinTolerance = distance <= ANCHOR_TOLERANCE_M;

    // 挂点及其上级节点只用等比缩放，attach 保持世界变换
    targetAnchor.attach(pallet.root);
    pallet.root.visible = true;
    this.root.updateMatrixWorld(true);

    const after = snapshot(pallet.anchor);
    const preserved = sameTransform(before, after);
    return {
      eventId: ctx.eventId,
      simTimeMs: ctx.simTimeMs,
      palletId,
      target,
      distance,
      withinTolerance,
      palletAnchorBefore: before,
      palletAnchorAfter: after,
      targetAnchor: targetSnap,
      preserved,
      ok: withinTolerance && preserved,
    };
  }

  reset(): void {
    for (const siteId of SITE_IDS) {
      for (const truckId of truckIds(siteId)) {
        const order = this.getBusiness().sites[siteId].trucks[truckId].orderId;
        palletIdsOfOrder(order).forEach((palletId, i) => {
          const pallet = this.sites[siteId].pallets[palletId].root;
          pallet.position.set(0, 0, 0);
          pallet.quaternion.identity();
          pallet.scale.set(1, 1, 1);
          this.anchors[`truck-slot:${truckId}:${(i + 1) as 1 | 2}`].add(pallet);
        });
      }
    }
    this.setTime(0);
  }

  // ---------- 查询 ----------

  /** 镜头聚焦用：对象在世界中的代表点 */
  getFocus(id: EntityId, out: THREE.Vector3): THREE.Vector3 {
    if (id === CAMPUS_ID) return out.set((SITE_OFFSET.a + SITE_OFFSET.c) / 2, 3.5, 8);
    const siteId = siteOf(id) as SiteId;
    const offset = SITE_OFFSET[siteId];
    switch (entityKind(id)) {
      case 'warehouse':
        return out.set(offset, 3.5, -9);
      case 'dock':
        return out.set(offset + SCENE.docks[Number(id.slice(-1)) as 1 | 2].x, 2.2, 0.8);
      case 'truck':
        return out.set(0, 1.9, 4.4).applyMatrix4(this.sites[siteId].trucks[id as TruckId].root.matrixWorld);
      case 'forklift':
        return out.set(0, 1.0, 0.6).applyMatrix4(this.sites[siteId].forklift.root.matrixWorld);
      default: {
        this.palletAnchors[id as PalletId].getWorldPosition(out);
        out.y += 0.5;
        return out;
      }
    }
  }

  /** 对象在世界中是否可见（对象自身及其所有上级都可见） */
  isEntityVisible(id: EntityId): boolean {
    let obj: THREE.Object3D | null = this.entityRoots[id];
    while (obj) {
      if (!obj.visible) return false;
      obj = obj.parent;
    }
    return true;
  }

  getAnchorSnapshot(id: AnchorId): TransformSnapshot {
    this.root.updateMatrixWorld(true);
    return snapshot(this.anchors[id]);
  }

  getPalletAnchorSnapshot(id: PalletId): TransformSnapshot {
    this.root.updateMatrixWorld(true);
    return snapshot(this.palletAnchors[id]);
  }

  /** 托盘节点当前的父对象（挂点）名称 */
  getPalletParentName(id: PalletId): string | null {
    return this.sites[siteOf(id) as SiteId].pallets[id].root.parent?.name ?? null;
  }

  /** 预编译着色器时临时显示全部对象 */
  setAllVisible(visible: boolean): void {
    this.root.traverse((obj) => {
      obj.visible = visible;
    });
  }

  restoreVisibility(): void {
    // 可见性只由模拟时间和业务状态决定，重新按当前时间计算即可
    this.setTime(this.lastTime);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.root.removeFromParent();
  }

  // ---------- 建模 ----------

  private track<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private pickable<T extends THREE.Object3D>(obj: T, entityId: EntityId): T {
    obj.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh && !mesh.userData.noPick) {
        mesh.userData.entityId = entityId;
        this.pickables.push(mesh);
      }
    });
    return obj;
  }

  private textPlane(
    text: string,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    opts: { color: string; background?: string; px?: number; weight?: number | string; borderRadius?: number },
  ): THREE.Mesh | null {
    if (!this.withTextures) return null;
    const px = opts.px ?? 128;
    const plane = makeTextPlane(text, {
      width: Math.round((px * w) / h),
      height: px,
      color: opts.color,
      background: opts.background,
      fontSize: Math.round(px * 0.62),
      fontWeight: opts.weight ?? 700,
      borderRadius: opts.borderRadius,
      worldWidth: w,
      worldHeight: h,
    });
    this.track(plane.geometry);
    this.trackMat(plane.material as THREE.Material);
    this.textures.push(plane.userData.ownedTexture as THREE.Texture);
    plane.userData.noPick = true;
    plane.position.set(x, y, z);
    return plane;
  }

  /** 一座仓库的静态几何体：地面标线、仓库、两个月台、围栏与树木 */
  private buildSiteGeometry(): {
    ground: THREE.BufferGeometry;
    warehouse: THREE.BufferGeometry;
    glass: THREE.BufferGeometry;
    docks: THREE.BufferGeometry[];
    misc: THREE.BufferGeometry;
    fence: THREE.BufferGeometry;
  } {
    const P = PALETTE;
    const y = SCENE.yard;
    const r = SCENE.road;
    const w = SCENE.warehouse;
    const door = SCENE.dockDoor;
    const d1 = SCENE.docks[1].x;
    const d2 = SCENE.docks[2].x;

    // 地面：场地、道路、入口车道和全部标线
    const ground = new Parts();
    ground.box(y.xMax - y.xMin, 0.02, y.zMax - y.zMin, P.yard, 0, -0.01, (y.zMin + y.zMax) / 2);
    ground.box(r.xMax - r.xMin, 0.02, r.halfWidth * 2, P.road, 0, -0.012, r.z);
    ground.box(SCENE.gate.halfWidth * 2, 0.02, r.z - r.halfWidth - y.zMax, P.road, SCENE.gate.x, -0.011, (r.z - r.halfWidth + y.zMax) / 2);
    ground.box(r.xMax - r.xMin, 0.012, 0.16, P.roadLine, 0, 0.004, r.z - r.halfWidth + 0.35);
    ground.box(r.xMax - r.xMin, 0.012, 0.16, P.roadLine, 0, 0.004, r.z + r.halfWidth - 0.35);
    for (let x = r.xMin + 3; x < r.xMax; x += 6) ground.box(2.6, 0.012, 0.18, P.roadLine, x, 0.004, r.z);
    // 大门内的停止线
    ground.box(SCENE.gate.halfWidth * 2 - 1.2, 0.012, 0.3, P.roadLine, SCENE.gate.x, 0.006, y.zMax - 0.9);
    // 月台地面与车道线
    for (const dx of [d1, d2]) {
      ground.box(3.4, 0.012, 2.6, P.wallShade, dx, 0.006, w.zMax + 1.3);
      ground.box(0.14, 0.012, 11.4, P.lineYellow, dx - 1.75, 0.006, w.zMax + 6.1);
      ground.box(0.14, 0.012, 11.4, P.lineYellow, dx + 1.75, 0.006, w.zMax + 6.1);
    }
    // 收货位：每个收货位一个黄色边框
    for (let i = 0; i < SLOT_COUNT; i++) {
      const s = slotPosition(i);
      const hx = 0.65;
      const hz = 0.75;
      const lw = 0.08;
      ground.box(hx * 2, 0.012, lw, P.lineYellow, s.x, 0.006, s.z - hz);
      ground.box(hx * 2, 0.012, lw, P.lineYellow, s.x, 0.006, s.z + hz);
      ground.box(lw, 0.012, hz * 2, P.lineYellow, s.x - hx, 0.006, s.z);
      ground.box(lw, 0.012, hz * 2, P.lineYellow, s.x + hx, 0.006, s.z);
    }
    // 叉车待命区：蓝色虚线框
    const sb = STANDBY_POSE;
    const half = 1.7;
    const dash = 0.6;
    for (let i = -2; i <= 2; i++) {
      ground.box(dash, 0.012, 0.1, P.blue, sb.x + i * 0.75, 0.006, sb.z - half);
      ground.box(dash, 0.012, 0.1, P.blue, sb.x + i * 0.75, 0.006, sb.z + half);
      ground.box(0.1, 0.012, dash, P.blue, sb.x - half, 0.006, sb.z + i * 0.75);
      ground.box(0.1, 0.012, dash, P.blue, sb.x + half, 0.006, sb.z + i * 0.75);
    }

    // 仓库
    const W = w.xMax - w.xMin;
    const D = w.zMax - w.zMin;
    const H = w.wallHeight;
    const cx = (w.xMin + w.xMax) / 2;
    const cz = (w.zMin + w.zMax) / 2;
    const wallT = 0.5;
    const fz = w.zMax - wallT / 2;
    const wh = new Parts();
    // 内部深色体：透过仓门看到的是暗的室内
    wh.box(W - 0.2, H - 0.1, D - 0.2, P.interior, cx, H / 2, cz);
    wh.box(W, H, wallT, P.wall, cx, H / 2, w.zMin + wallT / 2);
    wh.box(wallT, H, D, P.wallShade, w.xMin + wallT / 2, H / 2, cz);
    wh.box(wallT, H, D, P.wallShade, w.xMax - wallT / 2, H / 2, cz);
    // 前墙：留出两个月台仓门洞口
    const seg = (x0: number, x1: number) => {
      wh.box(x1 - x0, H, wallT, P.wall, (x0 + x1) / 2, H / 2, fz);
      wh.box(x1 - x0, 0.9, 0.06, P.blue, (x0 + x1) / 2, 0.45, w.zMax + 0.03); // 蓝色墙裙
    };
    seg(w.xMin, d1 - door.width / 2);
    seg(d1 + door.width / 2, d2 - door.width / 2);
    seg(d2 + door.width / 2, w.xMax);
    for (const dx of [d1, d2]) wh.box(door.width, H - door.height, wallT, P.wall, dx, (H + door.height) / 2, fz);
    // 顶部蓝色檐口与双坡屋顶
    wh.box(W + 0.3, 0.6, D + 0.3, P.blue, cx, H - 0.3, cz);
    const rise = 1.9;
    const slopeLen = Math.hypot(D / 2, rise) + 0.9;
    const slope = Math.atan2(rise, D / 2);
    wh.box(W + 1.2, 0.22, slopeLen, P.blue, cx, H + rise / 2 + 0.12, cz + D / 4 + 0.2, slope);
    wh.box(W + 1.2, 0.22, slopeLen, P.blue, cx, H + rise / 2 + 0.12, cz - D / 4 - 0.2, -slope);
    // 山墙三角
    const gableShape = new THREE.Shape();
    gableShape.moveTo(-D / 2, 0);
    gableShape.lineTo(D / 2, 0);
    gableShape.lineTo(0, rise);
    gableShape.closePath();
    for (const gx of [w.xMin + 0.02, w.xMax - 0.02]) {
      wh.add(new THREE.ShapeGeometry(gableShape), P.wallShade, gx, H, cz, 0, Math.PI / 2);
    }
    wh.box(W + 1.3, 0.2, 0.5, P.blueDark, cx, H + rise + 0.2, cz); // 屋脊
    for (const vx of [-12, 0, 12]) wh.box(2.4, 0.5, 1.3, P.blueDark, vx, H + rise + 0.55, cz); // 屋脊通风器
    // 前墙竖向压型板肋条（避开仓门和名称牌）
    for (let rx = w.xMin + 2.5; rx < w.xMax - 1; rx += 2.5) {
      if (Math.abs(rx - d1) < 2.6 || Math.abs(rx - d2) < 2.6 || Math.abs(rx - cx) < 4.6) continue;
      wh.box(0.08, H - 1.5, 0.05, P.wallShade, rx, 0.9 + (H - 1.5) / 2, w.zMax + 0.025);
    }
    // 落水管
    for (const px of [w.xMin + 0.4, w.xMax - 0.4]) wh.cylinder(0.07, H - 0.6, P.metal, px, (H - 0.6) / 2, w.zMax + 0.1);
    // 每个仓门上方的小雨棚
    for (const dx of [d1, d2]) wh.box(5.4, 0.18, 2.6, P.blueLight, dx, door.height + 0.75, w.zMax + 1.3);
    // 右侧墙高窗
    const glass = new Parts();
    for (let wz = w.zMin + 2.4; wz < w.zMax - 1.6; wz += 2.6) {
      glass.box(0.06, 0.9, 1.7, P.glass, w.xMax + 0.02, 5.3, wz);
    }

    // 月台
    const docks = [d1, d2].map((dx) => {
      const dock = new Parts();
      dock.box(0.28, door.height, 0.7, P.blue, dx - door.width / 2 - 0.14, door.height / 2, w.zMax - 0.1);
      dock.box(0.28, door.height, 0.7, P.blue, dx + door.width / 2 + 0.14, door.height / 2, w.zMax - 0.1);
      dock.box(door.width + 0.56, 0.32, 0.7, P.blue, dx, door.height + 0.16, w.zMax - 0.1);
      dock.box(door.width, 0.55, 0.12, P.blueLight, dx, door.height - 0.28, w.zMax - 0.2); // 卷帘门收在门洞上方
      dock.box(door.width, door.height, 0.1, P.interior, dx, door.height / 2, w.zMax - 0.42); // 门洞内的暗面
      dock.box(0.32, 0.7, 0.4, P.dark, dx - 1.6, 0.95, w.zMax + 0.2); // 防撞块
      dock.box(0.32, 0.7, 0.4, P.dark, dx + 1.6, 0.95, w.zMax + 0.2);
      // 门封：洞口两侧和上方的深色密封垫，车尾靠台时贴近但不接触
      dock.box(0.3, door.height, 0.3, P.dark, dx - door.width / 2 + 0.15, door.height / 2, w.zMax + 0.15);
      dock.box(0.3, door.height, 0.3, P.dark, dx + door.width / 2 - 0.15, door.height / 2, w.zMax + 0.15);
      dock.box(door.width, 0.35, 0.3, P.dark, dx, door.height - 0.175, w.zMax + 0.15);
      dock.cylinder(0.13, 1.1, P.lineYellow, dx - 2.7, 0.55, w.zMax + 0.9); // 护柱
      dock.cylinder(0.13, 1.1, P.lineYellow, dx + 2.7, 0.55, w.zMax + 0.9);
      dock.box(1.0, 1.0, 0.08, P.blue, dx - 2.95, 3.3, w.zMax + 0.04); // 编号牌底板
      return dock.build();
    });

    // 围栏立柱、大门、门卫室和树木
    const misc = new Parts();
    const fence = new Parts();
    const fenceH = 1.7;
    const gx0 = SCENE.gate.x - SCENE.gate.halfWidth;
    const gx1 = SCENE.gate.x + SCENE.gate.halfWidth;
    const runs: [number, number, number, number][] = [
      [y.xMin, y.zMax, gx0, y.zMax],
      [gx1, y.zMax, y.xMax, y.zMax],
      [y.xMin, y.zMin, y.xMax, y.zMin],
      [y.xMin, y.zMin, y.xMin, y.zMax],
      [y.xMax, y.zMin, y.xMax, y.zMax],
    ];
    for (const [x0, z0, x1, z1] of runs) {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const n = Math.max(1, Math.round(len / 4));
      for (let i = 0; i <= n; i++) {
        misc.box(0.14, fenceH, 0.14, P.metal, x0 + ((x1 - x0) * i) / n, fenceH / 2, z0 + ((z1 - z0) * i) / n);
      }
      const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
      fence.box(alongX ? len : 0.05, fenceH - 0.25, alongX ? 0.05 : len, P.fence, (x0 + x1) / 2, fenceH / 2 + 0.05, (z0 + z1) / 2);
    }
    misc.box(0.5, 2.6, 0.5, P.blue, gx0, 1.3, y.zMax); // 门柱
    misc.box(0.5, 2.6, 0.5, P.blue, gx1, 1.3, y.zMax);
    misc.box(3.2, 2.6, 2.8, P.wall, gx0 - 3.4, 1.3, y.zMax + 2.4); // 门卫室
    misc.box(3.6, 0.22, 3.2, P.blue, gx0 - 3.4, 2.71, y.zMax + 2.4);
    misc.box(3.22, 0.9, 1.6, P.dark, gx0 - 3.4, 1.7, y.zMax + 2.4);
    // 树木：相邻仓库之间各留一半距离
    const trees: [number, number, number][] = [];
    for (const tx of [-25, -21, 11, 16, 21, 26]) trees.push([tx, y.zMax + 2.4, 0.85]);
    for (const tz of [-17, -8, 1, 10, 19]) {
      trees.push([y.xMin - 2.2, tz, 0.95]);
      trees.push([y.xMax + 2.2, tz, 0.95]);
    }
    for (const tx of [-22, -11, 0, 11, 22]) trees.push([tx, y.zMin - 3.5, 1]);
    for (const [tx, tz, k] of trees) {
      misc.cylinder(0.24, 2.2, P.trunk, tx, 1.1 * k, tz, 'y', 8);
      misc.sphere(1.7 * k, P.tree, tx, 3.1 * k, tz, 1.1);
      misc.sphere(1.0 * k, P.treeDark, tx + 0.7 * k, 2.5 * k, tz + 0.5 * k);
    }

    return {
      ground: this.track(ground.build()),
      warehouse: this.track(wh.build()),
      glass: this.track(glass.build()),
      docks: docks.map((g) => this.track(g)),
      misc: this.track(misc.build()),
      fence: this.track(fence.build()),
    };
  }

  /** 仓库名称、月台编号、收货区、待命区的文字牌 */
  private addSiteLabels(group: THREE.Group, siteId: SiteId): void {
    const w = SCENE.warehouse;
    const cx = (w.xMin + w.xMax) / 2;
    const sign = this.textPlane(entityName(warehouseId(siteId)), 8.4, 1.4, cx, 5.5, w.zMax + 0.02, { color: '#234fc0', px: 160, weight: 800 });
    if (sign) group.add(sign);

    for (const n of [1, 2] as const) {
      const dx = SCENE.docks[n].x;
      const plate = this.textPlane(String(n), 0.86, 0.86, dx - 2.95, 3.3, w.zMax + 0.09, { color: '#ffffff', px: 128, weight: 800 });
      if (plate) group.add(plate);
      const groundNo = this.textPlane(String(n), 1.7, 1.7, dx, 0.014, w.zMax + 5.2, { color: '#c8a21a', px: 128, weight: 800 });
      if (groundNo) {
        groundNo.rotation.x = -Math.PI / 2;
        group.add(groundNo);
      }
    }

    for (let i = 0; i < SLOT_COUNT; i++) {
      const s = slotPosition(i);
      const label = this.textPlane(String(i + 1), 0.55, 0.55, s.x, 0.014, s.z + 1.2, { color: '#d99a00', px: 96, weight: 800 });
      if (label) {
        label.rotation.x = -Math.PI / 2;
        group.add(label);
      }
    }
    const first = slotPosition(0);
    const last = slotPosition(SLOT_COUNT - 1);
    const zone = this.textPlane('收货区', 1.9, 0.6, (first.x + last.x) / 2, 0.014, first.z - 1.0, { color: '#d99a00', px: 96, weight: 700 });
    if (zone) {
      zone.rotation.x = -Math.PI / 2;
      group.add(zone);
    }
    const standby = this.textPlane('待命区', 1.9, 0.6, STANDBY_POSE.x, 0.012, STANDBY_POSE.z + 2.25, { color: '#2f66ea', px: 96, weight: 700 });
    if (standby) {
      standby.rotation.x = -Math.PI / 2;
      group.add(standby);
    }
  }

  /** 卡车几何体：车身（含车厢、驾驶室、车轮）和侧门；所有卡车共用 */
  private buildTruckGeometry(): { body: THREE.BufferGeometry; door: THREE.BufferGeometry } {
    const P = PALETTE;
    const half = TRUCK_DIM.halfWidth;
    const T = 0.06;
    const y0 = TRUCK_DIM.bedY;
    const y1 = TRUCK_DIM.roofY;
    const H = y1 - y0;
    const yc = (y0 + y1) / 2;
    const L = TRUCK_DIM.trailerLength;
    const d = TRUCK_DIM.sideDoor;
    const b = new Parts();

    b.box(2.0, 0.32, 8.5, P.dark, 0, 0.7, 4.45); // 底盘
    // 车厢：地板、顶、四壁，侧门一侧留出洞口
    b.box(half * 2, 0.15, L, P.lightMetal, 0, y0 - 0.075, L / 2);
    b.box(T, H, L, P.white, -half + T / 2, yc, L / 2);
    b.box(T, H, d.z0, P.white, half - T / 2, yc, d.z0 / 2);
    b.box(T, H, L - d.z1, P.white, half - T / 2, yc, (L + d.z1) / 2);
    b.box(T, y1 - d.topY, d.z1 - d.z0, P.white, half - T / 2, (y1 + d.topY) / 2, (d.z0 + d.z1) / 2);
    b.box(half * 2, H, T, P.white, 0, yc, L - T / 2);
    b.box(half * 2, H, T, P.white, 0, yc, T / 2);
    b.box(half * 2, 0.08, L, P.white, 0, y1 + 0.04, L / 2);
    // 蓝色腰线
    b.box(0.02, 0.34, L, P.blue, -half - 0.011, y0 + 0.5, L / 2);
    b.box(0.02, 0.34, d.z0, P.blue, half + 0.011, y0 + 0.5, d.z0 / 2);
    b.box(0.02, 0.34, L - d.z1, P.blue, half + 0.011, y0 + 0.5, (L + d.z1) / 2);
    // 尾门门缝、锁杆、后下部防护栏、侧面防护栏、支腿、挡泥板
    b.box(0.03, H - 0.2, 0.02, P.dark, 0, yc, -0.011);
    for (const bx of [-0.95, -0.35, 0.35, 0.95]) b.box(0.04, H - 0.3, 0.04, P.metal, bx, yc, -0.02);
    b.box(2.4, 0.12, 0.1, P.dark, 0, 0.55, 0.06);
    for (const sx of [1, -1]) {
      b.box(0.04, 0.1, 2.4, P.dark, sx * (half - 0.02), 0.62, 4.4);
      b.box(0.12, 0.55, 0.12, P.dark, sx * 0.8, 0.28, 5.8);
      b.box(0.42, 0.5, 0.03, P.dark, sx * 1.05, 0.5, 0.9);
    }
    // 驾驶室：下部车身 + 上部座舱，前挡风玻璃略向后倾
    const cabZ = (TRUCK_DIM.cabStartZ + TRUCK_DIM.length) / 2;
    const cabLen = TRUCK_DIM.length - TRUCK_DIM.cabStartZ;
    b.box(2.5, 1.3, cabLen, P.blue, 0, 1.4, cabZ);
    b.box(2.4, 1.05, cabLen - 0.35, P.blue, 0, 2.575, cabZ - 0.175);
    b.box(2.2, 1.0, 0.06, P.glass, 0, 2.55, 8.82, -0.32);
    b.box(0.06, 0.7, 1.2, P.glass, 1.21, 2.6, 7.75);
    b.box(0.06, 0.7, 1.2, P.glass, -1.21, 2.6, 7.75);
    b.box(1.9, 0.5, 0.05, P.dark, 0, 1.45, TRUCK_DIM.length + 0.01); // 进气格栅
    for (const sx of [1, -1]) {
      // 后视镜
      b.box(0.24, 0.04, 0.04, P.dark, sx * 1.3, 2.45, 8.5);
      b.box(0.06, 0.42, 0.2, P.dark, sx * 1.42, 2.35, 8.52);
      // 前轮挡泥板
      b.box(0.16, 0.1, 1.4, P.dark, sx * 1.2, 1.08, 7.7);
    }
    b.box(2.3, 0.5, 1.1, P.blue, 0, 3.22, 7.5, -0.35); // 顶部导流罩
    for (const lx of [-0.9, 0, 0.9]) b.box(0.16, 0.07, 0.1, 0xf59e0b, lx, 3.14, 8.6); // 示廓灯
    b.box(2.56, 0.36, 0.3, P.dark, 0, 0.62, TRUCK_DIM.length - 0.1);
    b.box(0.42, 0.18, 0.05, 0xfff1c0, 0.85, 0.98, TRUCK_DIM.length + 0.02); // 前灯
    b.box(0.42, 0.18, 0.05, 0xfff1c0, -0.85, 0.98, TRUCK_DIM.length + 0.02);
    b.box(0.3, 0.16, 0.05, 0xe5484d, 0.95, 0.78, -0.02); // 尾灯
    b.box(0.3, 0.16, 0.05, 0xe5484d, -0.95, 0.78, -0.02);
    // 车轮
    for (const wz of [1.5, 2.7, 7.7]) {
      for (const wx of [-1.05, 1.05]) {
        b.cylinder(0.5, 0.36, P.tire, wx, 0.5, wz, 'x', 22);
        b.cylinder(0.24, 0.38, P.metal, wx, 0.5, wz, 'x', 16);
      }
    }

    // 侧门：关闭时盖住洞口，打开时向后滑开。几何体以门板中心为原点
    const door = new Parts();
    const doorH = d.topY - y0;
    door.box(0.05, doorH, d.z1 - d.z0, P.white, 0, 0, 0);
    door.box(0.02, 0.34, d.z1 - d.z0 - 0.1, P.blue, 0.035, y0 + 0.5 - (y0 + d.topY) / 2, 0);

    return { body: this.track(b.build()), door: this.track(door.build()) };
  }

  private buildTruck(truckId: TruckId, geo: { body: THREE.BufferGeometry; door: THREE.BufferGeometry }, mMatte: THREE.Material): TruckModel {
    const root = new THREE.Group();
    root.name = truckId;
    const material = this.trackMat(mMatte.clone());
    const materials: THREE.Material[] = [material];

    const body = new THREE.Mesh(geo.body, material);
    body.castShadow = true;
    body.receiveShadow = true;
    root.add(body);

    const d = TRUCK_DIM.sideDoor;
    const doorClosedZ = (d.z0 + d.z1) / 2;
    const door = new THREE.Mesh(geo.door, material);
    door.position.set(TRUCK_DIM.halfWidth + 0.03, (TRUCK_DIM.bedY + d.topY) / 2, doorClosedZ);
    door.castShadow = true;
    root.add(door);

    // 承运商名称（自有命名）：写在侧门上，随侧门一起滑动
    const carrierName = this.getBusiness().sites[siteOf(truckId) as SiteId].trucks[truckId].carrier;
    const carrier = this.textPlane(carrierName, 2.3, 0.62, 0.03, 0.55, 0, { color: '#2f66ea', px: 128, weight: 800 });
    if (carrier) {
      carrier.rotation.y = Math.PI / 2;
      (carrier.material as THREE.Material).userData.alwaysTransparent = true;
      door.add(carrier);
      materials.push(carrier.material as THREE.Material);
    }
    const cabZ = (TRUCK_DIM.cabStartZ + TRUCK_DIM.length) / 2;
    const cab = this.textPlane(entityCode(truckId), 1.5, 0.42, 1.27, 1.55, cabZ - 0.25, { color: '#ffffff', px: 96, weight: 800 });
    if (cab) {
      cab.rotation.y = Math.PI / 2;
      (cab.material as THREE.Material).userData.alwaysTransparent = true;
      root.add(cab);
      materials.push(cab.material as THREE.Material);
    }
    this.pickable(root, truckId);
    return { root, door, doorClosedZ, materials };
  }

  /** 叉车几何体：车身和货叉架；所有叉车共用 */
  private buildForkliftGeometry(): { body: THREE.BufferGeometry; carriage: THREE.BufferGeometry } {
    const P = PALETTE;
    const b = new Parts();
    b.box(1.1, 0.72, 1.5, P.yellow, 0, 0.66, 0.2); // 车身
    b.box(1.14, 0.56, 0.42, P.dark, 0, 0.6, -0.44); // 配重
    b.box(0.52, 0.1, 0.5, 0x2b3550, 0, 1.07, -0.05); // 座椅
    b.box(0.52, 0.5, 0.1, 0x2b3550, 0, 1.32, -0.32);
    b.box(0.38, 0.52, 0.26, 0x3b82f6, 0, 1.42, -0.1); // 司机
    b.sphere(0.15, P.skin, 0, 1.86, -0.08);
    for (const px of [-0.5, 0.5]) {
      // 护顶架
      b.box(0.07, 1.1, 0.07, P.dark, px, 1.57, -0.5);
      b.box(0.07, 1.1, 0.07, P.dark, px, 1.57, 0.78);
    }
    b.box(1.1, 0.07, 1.4, P.dark, 0, 2.14, 0.14);
    for (const gz of [-0.2, 0.35]) b.box(1.1, 0.05, 0.05, P.dark, 0, 2.14, gz); // 横梁
    b.cylinder(0.07, 0.12, 0xf59e0b, 0.35, 2.24, -0.35); // 警示灯
    for (const sx of [1, -1]) b.box(0.12, 0.08, 0.03, 0xe5484d, sx * 0.4, 0.85, -0.66); // 尾灯
    b.box(0.08, 0.5, 0.08, P.dark, 0, 1.2, 0.55); // 方向盘立柱
    b.add(new THREE.TorusGeometry(0.16, 0.025, 8, 20), P.dark, 0, 1.5, 0.5, -1.0);
    for (const mx of [-0.38, 0.38]) b.box(0.1, 2.2, 0.1, P.dark, mx, 1.25, 1.05); // 门架
    b.box(0.86, 0.1, 0.1, P.dark, 0, 2.3, 1.05);
    for (const my of [0.55, 1.6]) b.box(0.86, 0.08, 0.08, P.dark, 0, my, 1.05);
    for (const cx of [-0.2, 0.2]) b.box(0.03, 1.9, 0.03, P.metal, cx, 1.3, 1.02);
    for (const [wx, wz] of [
      [-0.55, 0],
      [0.55, 0],
      [-0.5, 0.78],
      [0.5, 0.78],
    ] as const) {
      b.cylinder(0.3, 0.22, P.tire, wx, 0.3, wz, 'x', 18);
      b.cylinder(0.13, 0.24, P.metal, wx, 0.3, wz, 'x', 12);
    }

    // 货叉架：随货叉高度上下移动
    const c = new Parts();
    c.box(0.9, 0.6, 0.06, P.dark, 0, 0.3, 1.12);
    for (const bx of [-0.3, 0, 0.3]) c.box(0.04, 0.75, 0.04, P.dark, bx, 0.95, 1.12); // 挡货架
    c.box(0.9, 0.04, 0.04, P.dark, 0, 1.32, 1.12);
    for (const fx of [-0.28, 0.28]) c.box(0.12, 0.05, 1.2, P.metal, fx, -0.025, 1.72); // 货叉

    return { body: this.track(b.build()), carriage: this.track(c.build()) };
  }

  /** 托盘几何体：底座、纸箱、打包带和号牌底板；所有托盘共用 */
  private buildPalletGeometry(): THREE.BufferGeometry {
    const P = PALETTE;
    const b = new Parts();
    // 托盘底座：1.0（X）× 1.2（Z）× 0.15
    for (const rx of [-0.45, 0, 0.45]) b.box(0.1, 0.1, 1.2, P.wood, rx, 0.05, 0);
    for (const bz of [-0.5, -0.25, 0, 0.25, 0.5]) b.box(1.0, 0.05, 0.2, P.wood, 0, 0.125, bz);
    // 纸箱：2 × 2 × 2
    const cw = 0.47;
    const ch = 0.4;
    const cd = 0.56;
    for (let layer = 0; layer < 2; layer++) {
      for (const cx of [-0.245, 0.245]) {
        for (const cz of [-0.29, 0.29]) {
          const cy = 0.15 + ch / 2 + layer * ch;
          b.box(cw, ch, cd, P.carton, cx, cy, cz);
          b.box(0.06, 0.012, cd + 0.01, P.tape, cx, cy + ch / 2 + 0.004, cz);
        }
      }
    }
    // 打包带：束在两层纸箱的交界处；号牌底板在两侧
    const labelY = 0.15 + ch;
    b.box(0.975, 0.05, 1.135, P.blueDark, 0, labelY, 0);
    for (const side of [1, -1]) b.box(0.012, 0.24, 0.62, P.white, side * 0.488, labelY, 0);
    return this.track(b.build());
  }

  private buildPallet(palletId: PalletId, geo: THREE.BufferGeometry, mMatte: THREE.Material): PalletModel {
    const root = new THREE.Group();
    root.name = palletId;
    const mesh = new THREE.Mesh(geo, mMatte);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    // 托盘号：两侧各一块
    const code = entityCode(palletId);
    const labelY = 0.55;
    for (const side of [1, -1]) {
      const t = this.textPlane(code, 0.56, 0.2, side * 0.497, labelY, 0, { color: '#1e2a44', px: 96, weight: 800 });
      if (t) {
        t.rotation.y = (side * Math.PI) / 2;
        root.add(t);
      }
    }
    // 托盘挂点：位于托盘底面中心，作为对准基准
    const anchor = new THREE.Object3D();
    anchor.name = `${palletId}-anchor`;
    root.add(anchor);
    this.pickable(root, palletId);
    return { root, anchor };
  }
}

function snapshot(obj: THREE.Object3D): TransformSnapshot {
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  obj.matrixWorld.decompose(p, q, s);
  return {
    position: { x: p.x, y: p.y, z: p.z },
    quaternion: { x: q.x, y: q.y, z: q.z, w: q.w },
    scale: { x: s.x, y: s.y, z: s.z },
  };
}

function sameTransform(a: TransformSnapshot, b: TransformSnapshot, eps = 1e-6): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) <= eps;
  return (
    near(a.position.x, b.position.x) &&
    near(a.position.y, b.position.y) &&
    near(a.position.z, b.position.z) &&
    near(a.quaternion.x, b.quaternion.x) &&
    near(a.quaternion.y, b.quaternion.y) &&
    near(a.quaternion.z, b.quaternion.z) &&
    near(a.quaternion.w, b.quaternion.w) &&
    near(a.scale.x, b.scale.x) &&
    near(a.scale.y, b.scale.y) &&
    near(a.scale.z, b.scale.z)
  );
}
