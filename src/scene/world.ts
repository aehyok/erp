import * as THREE from 'three';
import type { BusinessState, EntityId, PalletId } from '../domain/types';
import { PALLET_IDS } from '../domain/types';
import {
  ANCHOR_TOLERANCE_M,
  type AnchorId,
  type ReattachRecord,
  type TransformSnapshot,
  type WorldPort,
} from '../simulation/engine';
import { FORKLIFT_DIM, RECEIVING_SLOTS, SCENE, STANDBY_POSE, TRUCK_DIM } from '../simulation/layout';
import { forkliftMotionAt, sideDoorOpenAt, truckMotionAt } from '../simulation/routes';
import { PALETTE } from './palette';
import { makeTextPlane } from './textures';

// 场景对象图：模型、挂点、按模拟时间更新位置与朝向、叉取和落位的换挂检查。
// 不依赖 WebGL 渲染器，单元测试可以直接使用。

export interface WorldOptions {
  /** 是否创建文字贴图（浏览器中为 true，单元测试中为 false） */
  textures?: boolean;
}

interface TruckModel {
  root: THREE.Group;
  door: THREE.Mesh;
  doorClosedZ: number;
  materials: THREE.MeshStandardMaterial[];
}

interface ForkliftModel {
  root: THREE.Group;
  carriage: THREE.Group;
}

interface PalletModel {
  root: THREE.Group;
  anchor: THREE.Object3D;
}

type StdParams = THREE.MeshStandardMaterialParameters;

function std(color: number, params: StdParams = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: 0.02, ...params });
}

export class World implements WorldPort {
  readonly root = new THREE.Group();
  readonly entityRoots: Record<EntityId, THREE.Object3D>;
  readonly anchors: Record<AnchorId, THREE.Object3D>;
  readonly palletAnchors: Record<PalletId, THREE.Object3D>;
  /** 可拾取的网格，userData.entityId 标明所属对象 */
  readonly pickables: THREE.Mesh[] = [];

  private readonly truck: TruckModel;
  private readonly forklift: ForkliftModel;
  private readonly pallets: Record<PalletId, PalletModel>;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly instanced: THREE.InstancedMesh[] = [];
  private readonly withTextures: boolean;
  private disposed = false;
  private lastTime = 0;

  constructor(
    private readonly getBusiness: () => BusinessState,
    options: WorldOptions = {},
  ) {
    this.withTextures = options.textures === true && typeof document !== 'undefined';
    this.root.name = 'world';

    const staticGroup = this.buildStaticScene();
    this.root.add(staticGroup);

    this.truck = this.buildTruck();
    this.root.add(this.truck.root);

    this.forklift = this.buildForklift();
    this.root.add(this.forklift.root);

    this.pallets = {
      'pallet-1': this.buildPallet('pallet-1', 'PAL-01'),
      'pallet-2': this.buildPallet('pallet-2', 'PAL-02'),
    };

    const slotA = this.anchor('slot-a');
    slotA.position.set(RECEIVING_SLOTS['slot-a'].x, 0, RECEIVING_SLOTS['slot-a'].z);
    const slotB = this.anchor('slot-b');
    slotB.position.set(RECEIVING_SLOTS['slot-b'].x, 0, RECEIVING_SLOTS['slot-b'].z);
    this.root.add(slotA, slotB);

    const forkAnchor = this.anchor('fork');
    forkAnchor.position.set(0, 0, FORKLIFT_DIM.forkAnchorZ);
    this.forklift.carriage.add(forkAnchor);

    const slot1 = this.anchor('truck-slot-1');
    slot1.position.set(
      TRUCK_DIM.slotLocal['pallet-1'].x,
      TRUCK_DIM.slotLocal['pallet-1'].y,
      TRUCK_DIM.slotLocal['pallet-1'].z,
    );
    const slot2 = this.anchor('truck-slot-2');
    slot2.position.set(
      TRUCK_DIM.slotLocal['pallet-2'].x,
      TRUCK_DIM.slotLocal['pallet-2'].y,
      TRUCK_DIM.slotLocal['pallet-2'].z,
    );
    this.truck.root.add(slot1, slot2);

    this.anchors = {
      'truck-slot-1': slot1,
      'truck-slot-2': slot2,
      fork: forkAnchor,
      'slot-a': slotA,
      'slot-b': slotB,
    };
    this.palletAnchors = {
      'pallet-1': this.pallets['pallet-1'].anchor,
      'pallet-2': this.pallets['pallet-2'].anchor,
    };
    this.entityRoots = {
      warehouse: staticGroup.getObjectByName('warehouse') as THREE.Object3D,
      'dock-1': staticGroup.getObjectByName('dock-1') as THREE.Object3D,
      'dock-2': staticGroup.getObjectByName('dock-2') as THREE.Object3D,
      'truck-1': this.truck.root,
      'forklift-1': this.forklift.root,
      'pallet-1': this.pallets['pallet-1'].root,
      'pallet-2': this.pallets['pallet-2'].root,
    };

    this.reset();
  }

  // ---------- WorldPort ----------

  setTime(tMs: number): void {
    this.lastTime = tMs;
    const business = this.getBusiness();

    const tm = truckMotionAt(tMs);
    const truckRoot = this.truck.root;
    truckRoot.position.set(tm.pose.x, 0, tm.pose.z);
    truckRoot.rotation.y = tm.pose.heading;
    const truckVisible = tm.present && business.truck.status !== 'departed';
    truckRoot.visible = truckVisible;
    const doorTravel = TRUCK_DIM.sideDoor.z1 - TRUCK_DIM.sideDoor.z0;
    this.truck.door.position.z = this.truck.doorClosedZ - sideDoorOpenAt(tMs) * doorTravel;
    const fading = tm.opacity < 1;
    for (const m of this.truck.materials) {
      m.transparent = fading;
      m.opacity = fading ? tm.opacity : 1;
    }

    const fm = forkliftMotionAt(tMs);
    this.forklift.root.position.set(fm.pose.x, 0, fm.pose.z);
    this.forklift.root.rotation.y = fm.pose.heading;
    this.forklift.carriage.position.y = fm.lift;

    // 车厢是封闭的：托盘在车厢内时场景中看不到，只能从面板选中
    for (const id of PALLET_IDS) {
      this.pallets[id].root.visible = business.pallets[id].location !== 'truck';
    }

    this.root.updateMatrixWorld(true);
  }

  reattach(palletId: PalletId, target: AnchorId, ctx: { eventId: string; simTimeMs: number }): ReattachRecord {
    const pallet = this.pallets[palletId];
    const targetAnchor = this.anchors[target];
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
    for (const id of PALLET_IDS) {
      const pallet = this.pallets[id].root;
      pallet.position.set(0, 0, 0);
      pallet.quaternion.identity();
      pallet.scale.set(1, 1, 1);
      this.anchors[id === 'pallet-1' ? 'truck-slot-1' : 'truck-slot-2'].add(pallet);
    }
    this.setTime(0);
  }

  // ---------- 查询 ----------

  /** 镜头聚焦用：对象在世界中的代表点 */
  getFocus(id: EntityId, out: THREE.Vector3): THREE.Vector3 {
    switch (id) {
      case 'warehouse':
        return out.set(0, 3.5, -9);
      case 'dock-1':
      case 'dock-2':
        return out.set(SCENE.docks[id].x, 2.2, 0.8);
      case 'truck-1':
        return out.set(0, 1.9, 4.4).applyMatrix4(this.truck.root.matrixWorld);
      case 'forklift-1':
        return out.set(0, 1.0, 0.6).applyMatrix4(this.forklift.root.matrixWorld);
      case 'pallet-1':
      case 'pallet-2': {
        this.palletAnchors[id].getWorldPosition(out);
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
    return this.pallets[id].root.parent?.name ?? null;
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
    for (const im of this.instanced) im.dispose();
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

  private box(
    w: number,
    h: number,
    d: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    shadows: { cast?: boolean; receive?: boolean } = {},
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(this.track(new THREE.BoxGeometry(w, h, d)), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = shadows.cast ?? true;
    mesh.receiveShadow = shadows.receive ?? true;
    return mesh;
  }

  private cylinder(
    r: number,
    h: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    segments = 18,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(this.track(new THREE.CylinderGeometry(r, r, h, segments)), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  private anchor(name: AnchorId): THREE.Object3D {
    const o = new THREE.Object3D();
    o.name = name;
    return o;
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

  private buildStaticScene(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'static';

    const mGround = this.trackMat(std(PALETTE.ground, { roughness: 0.95 }));
    const mYard = this.trackMat(std(PALETTE.yard, { roughness: 0.95 }));
    const mRoad = this.trackMat(std(PALETTE.road, { roughness: 0.9 }));
    const mLine = this.trackMat(std(PALETTE.roadLine, { roughness: 0.9 }));
    const mYellow = this.trackMat(std(PALETTE.lineYellow, { roughness: 0.9 }));
    const mBlue = this.trackMat(std(PALETTE.blue));
    const mBlueDark = this.trackMat(std(PALETTE.blueDark));
    const mBlueLight = this.trackMat(std(PALETTE.blueLight));
    const mWall = this.trackMat(std(PALETTE.wall));
    const mWallShade = this.trackMat(std(PALETTE.wallShade));
    const mDark = this.trackMat(std(PALETTE.dark));
    const mInterior = this.trackMat(std(PALETTE.interior, { roughness: 1 }));
    const mMetal = this.trackMat(std(PALETTE.metal, { metalness: 0.3, roughness: 0.6 }));
    const mGlass = this.trackMat(std(PALETTE.glass, { roughness: 0.25, metalness: 0.3 }));

    // 地面
    const ground = new THREE.Mesh(this.track(new THREE.PlaneGeometry(700, 700)), mGround);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.04;
    ground.receiveShadow = true;
    group.add(ground);

    const y = SCENE.yard;
    group.add(
      this.box(y.xMax - y.xMin, 0.02, y.zMax - y.zMin, mYard, (y.xMin + y.xMax) / 2, -0.01, (y.zMin + y.zMax) / 2, {
        cast: false,
      }),
    );

    // 道路与入口车道
    const r = SCENE.road;
    group.add(this.box(r.xMax - r.xMin, 0.02, r.halfWidth * 2, mRoad, 0, -0.012, r.z, { cast: false }));
    group.add(
      this.box(SCENE.gate.halfWidth * 2, 0.02, r.z - r.halfWidth - y.zMax, mRoad, SCENE.gate.x, -0.011, (r.z - r.halfWidth + y.zMax) / 2, {
        cast: false,
      }),
    );
    group.add(this.box(r.xMax - r.xMin, 0.012, 0.16, mLine, 0, 0.004, r.z - r.halfWidth + 0.35, { cast: false }));
    group.add(this.box(r.xMax - r.xMin, 0.012, 0.16, mLine, 0, 0.004, r.z + r.halfWidth - 0.35, { cast: false }));
    const dashGeo = this.track(new THREE.BoxGeometry(2.6, 0.012, 0.18));
    const dashCount = Math.floor((r.xMax - r.xMin) / 6);
    const dashes = new THREE.InstancedMesh(dashGeo, mLine, dashCount);
    const m4 = new THREE.Matrix4();
    for (let i = 0; i < dashCount; i++) {
      m4.makeTranslation(r.xMin + 3 + i * 6, 0.004, r.z);
      dashes.setMatrixAt(i, m4);
    }
    dashes.receiveShadow = true;
    this.instanced.push(dashes);
    group.add(dashes);

    // 仓库
    const w = SCENE.warehouse;
    const W = w.xMax - w.xMin;
    const D = w.zMax - w.zMin;
    const H = w.wallHeight;
    const cx = (w.xMin + w.xMax) / 2;
    const cz = (w.zMin + w.zMax) / 2;
    const warehouse = new THREE.Group();
    warehouse.name = 'warehouse';
    group.add(warehouse);
    const wallT = 0.5;
    // 内部深色体：透过仓门看到的是暗的室内
    warehouse.add(this.box(W - 0.2, H - 0.1, D - 0.2, mInterior, cx, H / 2, cz, { cast: false }));
    // 后墙与侧墙
    warehouse.add(this.box(W, H, wallT, mWall, cx, H / 2, w.zMin + wallT / 2));
    warehouse.add(this.box(wallT, H, D, mWallShade, w.xMin + wallT / 2, H / 2, cz));
    warehouse.add(this.box(wallT, H, D, mWallShade, w.xMax - wallT / 2, H / 2, cz));
    // 前墙：留出两个月台仓门洞口
    const door = SCENE.dockDoor;
    const d1 = SCENE.docks['dock-1'].x;
    const d2 = SCENE.docks['dock-2'].x;
    const fz = w.zMax - wallT / 2;
    const seg = (x0: number, x1: number) => {
      warehouse.add(this.box(x1 - x0, H, wallT, mWall, (x0 + x1) / 2, H / 2, fz));
      // 蓝色墙裙
      warehouse.add(this.box(x1 - x0, 0.9, 0.06, mBlue, (x0 + x1) / 2, 0.45, w.zMax + 0.03, { cast: false }));
    };
    seg(w.xMin, d1 - door.width / 2);
    seg(d1 + door.width / 2, d2 - door.width / 2);
    seg(d2 + door.width / 2, w.xMax);
    for (const dx of [d1, d2]) {
      warehouse.add(this.box(door.width, H - door.height, wallT, mWall, dx, (H + door.height) / 2, fz));
    }
    // 顶部蓝色檐口与双坡屋顶
    warehouse.add(this.box(W + 0.3, 0.6, D + 0.3, mBlue, cx, H - 0.3, cz));
    const rise = 1.9;
    const slopeLen = Math.hypot(D / 2, rise) + 0.9;
    const slope = Math.atan2(rise, D / 2);
    const roofFront = this.box(W + 1.2, 0.22, slopeLen, mBlue, cx, H + rise / 2 + 0.12, cz + D / 4 + 0.2);
    roofFront.rotation.x = slope;
    const roofBack = this.box(W + 1.2, 0.22, slopeLen, mBlue, cx, H + rise / 2 + 0.12, cz - D / 4 - 0.2);
    roofBack.rotation.x = -slope;
    warehouse.add(roofFront, roofBack);
    // 山墙三角
    const gableShape = new THREE.Shape();
    gableShape.moveTo(-D / 2, 0);
    gableShape.lineTo(D / 2, 0);
    gableShape.lineTo(0, rise);
    gableShape.closePath();
    const gableGeo = this.track(new THREE.ShapeGeometry(gableShape));
    for (const gx of [w.xMin + 0.02, w.xMax - 0.02]) {
      const gable = new THREE.Mesh(gableGeo, mWallShade);
      gable.rotation.y = Math.PI / 2;
      gable.position.set(gx, H, cz);
      gable.castShadow = true;
      warehouse.add(gable);
    }
    // 屋脊
    warehouse.add(this.box(W + 1.3, 0.2, 0.5, mBlueDark, cx, H + rise + 0.2, cz));
    // 屋脊通风器
    for (const vx of [-12, 0, 12]) warehouse.add(this.box(2.4, 0.5, 1.3, mBlueDark, vx, H + rise + 0.55, cz));
    // 前墙竖向压型板肋条（避开仓门和名称牌）
    for (let rx = w.xMin + 2.5; rx < w.xMax - 1; rx += 2.5) {
      if (Math.abs(rx - d1) < 2.6 || Math.abs(rx - d2) < 2.6 || Math.abs(rx - cx) < 4.6) continue;
      warehouse.add(this.box(0.08, H - 1.5, 0.05, mWallShade, rx, 0.9 + (H - 1.5) / 2, w.zMax + 0.025, { cast: false }));
    }
    // 右侧墙高窗
    for (let wz = w.zMin + 2.4; wz < w.zMax - 1.6; wz += 2.6) {
      warehouse.add(this.box(0.06, 0.9, 1.7, mGlass, w.xMax + 0.02, 5.3, wz, { cast: false }));
    }
    // 落水管
    for (const px of [w.xMin + 0.4, w.xMax - 0.4]) warehouse.add(this.cylinder(0.07, H - 0.6, mMetal, px, (H - 0.6) / 2, w.zMax + 0.1));
    // 每个仓门上方的小雨棚
    for (const dx of [d1, d2]) {
      warehouse.add(this.box(5.4, 0.18, 2.6, mBlueLight, dx, door.height + 0.75, w.zMax + 1.3));
    }
    // 仓库名称：位于两个月台之间的墙面，不被雨棚遮挡
    const sign = this.textPlane('华东示范仓', 8.4, 1.4, cx, 5.5, w.zMax + 0.02, { color: '#234fc0', px: 160, weight: 800 });
    if (sign) warehouse.add(sign);
    this.pickable(warehouse, 'warehouse');

    // 月台
    for (const id of ['dock-1', 'dock-2'] as const) {
      const dx = SCENE.docks[id].x;
      const dock = new THREE.Group();
      dock.name = id;
      group.add(dock);
      // 门框
      dock.add(this.box(0.28, door.height, 0.7, mBlue, dx - door.width / 2 - 0.14, door.height / 2, w.zMax - 0.1));
      dock.add(this.box(0.28, door.height, 0.7, mBlue, dx + door.width / 2 + 0.14, door.height / 2, w.zMax - 0.1));
      dock.add(this.box(door.width + 0.56, 0.32, 0.7, mBlue, dx, door.height + 0.16, w.zMax - 0.1));
      // 卷帘门收在门洞上方
      dock.add(this.box(door.width, 0.55, 0.12, mBlueLight, dx, door.height - 0.28, w.zMax - 0.2));
      // 门洞内的暗面（可点击）
      dock.add(this.box(door.width, door.height, 0.1, mInterior, dx, door.height / 2, w.zMax - 0.42, { cast: false }));
      // 防撞块
      dock.add(this.box(0.32, 0.7, 0.4, mDark, dx - 1.6, 0.95, w.zMax + 0.2));
      dock.add(this.box(0.32, 0.7, 0.4, mDark, dx + 1.6, 0.95, w.zMax + 0.2));
      // 门封：洞口两侧和上方的深色密封垫，车尾靠台时贴近但不接触
      dock.add(this.box(0.3, door.height, 0.3, mDark, dx - door.width / 2 + 0.15, door.height / 2, w.zMax + 0.15));
      dock.add(this.box(0.3, door.height, 0.3, mDark, dx + door.width / 2 - 0.15, door.height / 2, w.zMax + 0.15));
      dock.add(this.box(door.width, 0.35, 0.3, mDark, dx, door.height - 0.175, w.zMax + 0.15));
      // 月台地面与车道线
      dock.add(this.box(3.4, 0.012, 2.6, mWallShade, dx, 0.006, w.zMax + 1.3, { cast: false }));
      dock.add(this.box(0.14, 0.012, 11.4, mYellow, dx - 1.75, 0.006, w.zMax + 6.1, { cast: false }));
      dock.add(this.box(0.14, 0.012, 11.4, mYellow, dx + 1.75, 0.006, w.zMax + 6.1, { cast: false }));
      // 护柱
      dock.add(this.cylinder(0.13, 1.1, mYellow, dx - 2.7, 0.55, w.zMax + 0.9));
      dock.add(this.cylinder(0.13, 1.1, mYellow, dx + 2.7, 0.55, w.zMax + 0.9));
      // 月台编号牌：门洞左侧墙面，以及车道地面
      dock.add(this.box(1.0, 1.0, 0.08, mBlue, dx - 2.95, 3.3, w.zMax + 0.04, { cast: false }));
      const plate = this.textPlane(id === 'dock-1' ? '1' : '2', 0.86, 0.86, dx - 2.95, 3.3, w.zMax + 0.09, {
        color: '#ffffff',
        px: 128,
        weight: 800,
      });
      if (plate) dock.add(plate);
      const groundNo = this.textPlane(id === 'dock-1' ? '1' : '2', 1.7, 1.7, dx, 0.014, w.zMax + 5.2, {
        color: '#c8a21a',
        px: 128,
        weight: 800,
      });
      if (groundNo) {
        groundNo.rotation.x = -Math.PI / 2;
        dock.add(groundNo);
      }
      this.pickable(dock, id);
    }

    // 收货区 A、B 位
    const a = RECEIVING_SLOTS['slot-a'];
    const b = RECEIVING_SLOTS['slot-b'];
    const zx0 = a.x - 1.1;
    const zx1 = a.x + 1.1;
    const zz0 = a.z - 0.85;
    const zz1 = b.z + 0.85;
    const zcx = (zx0 + zx1) / 2;
    const zcz = (zz0 + zz1) / 2;
    const lw = 0.1;
    group.add(this.box(zx1 - zx0, 0.012, lw, mYellow, zcx, 0.006, zz0, { cast: false }));
    group.add(this.box(zx1 - zx0, 0.012, lw, mYellow, zcx, 0.006, zz1, { cast: false }));
    group.add(this.box(lw, 0.012, zz1 - zz0, mYellow, zx0, 0.006, zcz, { cast: false }));
    group.add(this.box(lw, 0.012, zz1 - zz0, mYellow, zx1, 0.006, zcz, { cast: false }));
    group.add(this.box(zx1 - zx0, 0.012, 0.06, mYellow, zcx, 0.006, (a.z + b.z) / 2, { cast: false }));
    for (const [label, s] of [['A', a], ['B', b]] as const) {
      const t = this.textPlane(label, 0.7, 0.7, s.x + 1.75, 0.012, s.z, { color: '#d99a00', px: 128, weight: 800 });
      if (t) {
        t.rotation.x = -Math.PI / 2;
        group.add(t);
      }
    }
    const zone = this.textPlane('收货区', 1.9, 0.6, zcx, 0.012, zz0 - 0.55, { color: '#d99a00', px: 96, weight: 700 });
    if (zone) {
      zone.rotation.x = -Math.PI / 2;
      group.add(zone);
    }

    // 叉车待命区
    const sb = STANDBY_POSE;
    const half = 1.7;
    const dash = 0.6;
    for (let i = -2; i <= 2; i++) {
      group.add(this.box(dash, 0.012, 0.1, mBlue, sb.x + i * 0.75, 0.006, sb.z - half, { cast: false }));
      group.add(this.box(dash, 0.012, 0.1, mBlue, sb.x + i * 0.75, 0.006, sb.z + half, { cast: false }));
      group.add(this.box(0.1, 0.012, dash, mBlue, sb.x - half, 0.006, sb.z + i * 0.75, { cast: false }));
      group.add(this.box(0.1, 0.012, dash, mBlue, sb.x + half, 0.006, sb.z + i * 0.75, { cast: false }));
    }
    const standby = this.textPlane('待命区', 1.9, 0.6, sb.x, 0.012, sb.z + half + 0.55, { color: '#2f66ea', px: 96, weight: 700 });
    if (standby) {
      standby.rotation.x = -Math.PI / 2;
      group.add(standby);
    }

    // 围栏与大门
    const mFence = this.trackMat(
      new THREE.MeshStandardMaterial({ color: PALETTE.fence, transparent: true, opacity: 0.38, roughness: 0.6, side: THREE.DoubleSide }),
    );
    const fenceH = 1.7;
    const posts: [number, number][] = [];
    const panels: [number, number, number, number][] = [];
    const addRun = (x0: number, z0: number, x1: number, z1: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const n = Math.max(1, Math.round(len / 4));
      for (let i = 0; i <= n; i++) posts.push([x0 + ((x1 - x0) * i) / n, z0 + ((z1 - z0) * i) / n]);
      panels.push([x0, z0, x1, z1]);
    };
    const gx0 = SCENE.gate.x - SCENE.gate.halfWidth;
    const gx1 = SCENE.gate.x + SCENE.gate.halfWidth;
    addRun(y.xMin, y.zMax, gx0, y.zMax);
    addRun(gx1, y.zMax, y.xMax, y.zMax);
    addRun(y.xMin, y.zMin, y.xMax, y.zMin);
    addRun(y.xMin, y.zMin, y.xMin, y.zMax);
    addRun(y.xMax, y.zMin, y.xMax, y.zMax);
    const postGeo = this.track(new THREE.BoxGeometry(0.14, fenceH, 0.14));
    const postMesh = new THREE.InstancedMesh(postGeo, mMetal, posts.length);
    posts.forEach(([px, pz], i) => {
      m4.makeTranslation(px, fenceH / 2, pz);
      postMesh.setMatrixAt(i, m4);
    });
    postMesh.castShadow = true;
    this.instanced.push(postMesh);
    group.add(postMesh);
    for (const [x0, z0, x1, z1] of panels) {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const panel = this.box(len, fenceH - 0.25, 0.05, mFence, (x0 + x1) / 2, fenceH / 2 + 0.05, (z0 + z1) / 2, { cast: false });
      if (Math.abs(x1 - x0) < 1e-6) panel.rotation.y = Math.PI / 2;
      group.add(panel);
    }
    // 门柱与门卫室
    group.add(this.box(0.5, 2.6, 0.5, mBlue, gx0, 1.3, y.zMax));
    group.add(this.box(0.5, 2.6, 0.5, mBlue, gx1, 1.3, y.zMax));
    // 大门内的停止线
    group.add(this.box(SCENE.gate.halfWidth * 2 - 1.2, 0.012, 0.3, mLine, SCENE.gate.x, 0.006, y.zMax - 0.9, { cast: false }));
    group.add(this.box(3.2, 2.6, 2.8, mWall, gx0 - 3.4, 1.3, y.zMax + 2.4));
    group.add(this.box(3.6, 0.22, 3.2, mBlue, gx0 - 3.4, 2.71, y.zMax + 2.4));
    group.add(this.box(3.22, 0.9, 1.6, mDark, gx0 - 3.4, 1.7, y.zMax + 2.4, { cast: false }));

    // 树木
    const mTree = this.trackMat(std(PALETTE.tree, { roughness: 0.95 }));
    const mTreeDark = this.trackMat(std(PALETTE.treeDark, { roughness: 0.95 }));
    const mTrunk = this.trackMat(std(PALETTE.trunk, { roughness: 1 }));
    const trees: [number, number, number][] = [];
    for (const tx of [-25, -19, 9.5, 15, 20.5, 26]) trees.push([tx, y.zMax + 2.4, 0.85]);
    for (const tz of [-17, -8, 1, 10, 19]) {
      trees.push([y.xMin - 3.5, tz, 0.95]);
      trees.push([y.xMax + 3.5, tz, 0.95]);
    }
    for (const tx of [-22, -11, 0, 11, 22]) trees.push([tx, y.zMin - 3.5, 1]);
    const trunkGeo = this.track(new THREE.CylinderGeometry(0.22, 0.3, 2.2, 8));
    const crownGeo = this.track(new THREE.IcosahedronGeometry(1.7, 1));
    const trunks = new THREE.InstancedMesh(trunkGeo, mTrunk, trees.length);
    const crowns = new THREE.InstancedMesh(crownGeo, mTree, trees.length);
    const crowns2 = new THREE.InstancedMesh(crownGeo, mTreeDark, trees.length);
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    trees.forEach(([tx, tz, k], i) => {
      m4.makeTranslation(tx, 1.1 * k, tz);
      trunks.setMatrixAt(i, m4);
      m4.compose(p.set(tx, 3.1 * k, tz), q, s.set(k, k * 1.1, k));
      crowns.setMatrixAt(i, m4);
      m4.compose(p.set(tx + 0.7 * k, 2.5 * k, tz + 0.5 * k), q, s.set(k * 0.6, k * 0.6, k * 0.6));
      crowns2.setMatrixAt(i, m4);
    });
    for (const im of [trunks, crowns, crowns2]) {
      im.castShadow = true;
      im.receiveShadow = true;
      this.instanced.push(im);
      group.add(im);
    }

    return group;
  }

  private buildTruck(): TruckModel {
    const root = new THREE.Group();
    root.name = 'truck-1';
    // 卡车材质独立一份，出园淡出时只影响卡车
    const mBody = this.trackMat(std(PALETTE.white, { roughness: 0.7 }));
    const mFloor = this.trackMat(std(PALETTE.lightMetal));
    const mBlue = this.trackMat(std(PALETTE.blue, { roughness: 0.6 }));
    const mDark = this.trackMat(std(PALETTE.dark));
    const mGlass = this.trackMat(std(PALETTE.glass, { roughness: 0.25, metalness: 0.3 }));
    const mTire = this.trackMat(std(PALETTE.tire, { roughness: 0.95 }));
    const mLight = this.trackMat(std(0xfff6d6, { emissive: 0xfff1c0, emissiveIntensity: 0.35 }));
    const mTail = this.trackMat(std(0xe5484d, { emissive: 0x7a1c1f, emissiveIntensity: 0.3 }));
    const mMetal = this.trackMat(std(PALETTE.metal, { metalness: 0.4, roughness: 0.5 }));
    const mMarker = this.trackMat(std(0xf59e0b, { emissive: 0xf59e0b, emissiveIntensity: 0.25 }));
    const materials = [mBody, mFloor, mBlue, mDark, mGlass, mTire, mLight, mTail, mMetal, mMarker];

    const half = TRUCK_DIM.halfWidth;
    const T = 0.06;
    const y0 = TRUCK_DIM.bedY;
    const y1 = TRUCK_DIM.roofY;
    const H = y1 - y0;
    const yc = (y0 + y1) / 2;
    const L = TRUCK_DIM.trailerLength;
    const d = TRUCK_DIM.sideDoor;

    // 底盘
    root.add(this.box(2.0, 0.32, 8.5, mDark, 0, 0.7, 4.45));
    // 车厢：地板、顶、四壁，侧门一侧留出洞口
    root.add(this.box(half * 2, 0.15, L, mFloor, 0, y0 - 0.075, L / 2));
    root.add(this.box(T, H, L, mBody, -half + T / 2, yc, L / 2));
    root.add(this.box(T, H, d.z0, mBody, half - T / 2, yc, d.z0 / 2));
    root.add(this.box(T, H, L - d.z1, mBody, half - T / 2, yc, (L + d.z1) / 2));
    root.add(this.box(T, y1 - d.topY, d.z1 - d.z0, mBody, half - T / 2, (y1 + d.topY) / 2, (d.z0 + d.z1) / 2));
    root.add(this.box(half * 2, H, T, mBody, 0, yc, L - T / 2));
    root.add(this.box(half * 2, H, T, mBody, 0, yc, T / 2));
    root.add(this.box(half * 2, 0.08, L, mBody, 0, y1 + 0.04, L / 2));
    // 蓝色腰线
    root.add(this.box(0.02, 0.34, L, mBlue, -half - 0.011, y0 + 0.5, L / 2, { cast: false }));
    root.add(this.box(0.02, 0.34, d.z0, mBlue, half + 0.011, y0 + 0.5, d.z0 / 2, { cast: false }));
    root.add(this.box(0.02, 0.34, L - d.z1, mBlue, half + 0.011, y0 + 0.5, (L + d.z1) / 2, { cast: false }));
    // 侧门：关闭时盖住洞口，打开时向后滑开
    const doorClosedZ = (d.z0 + d.z1) / 2;
    const door = this.box(0.05, d.topY - y0, d.z1 - d.z0, mBody, half + 0.03, (y0 + d.topY) / 2, doorClosedZ);
    root.add(door);
    const doorStripe = this.box(0.02, 0.34, d.z1 - d.z0 - 0.1, mBlue, 0.035, y0 + 0.5 - (y0 + d.topY) / 2, 0, { cast: false });
    door.add(doorStripe);
    // 尾门门缝、锁杆、后下部防护栏、侧面防护栏、支腿、挡泥板
    root.add(this.box(0.03, H - 0.2, 0.02, mDark, 0, yc, -0.011, { cast: false }));
    for (const bx of [-0.95, -0.35, 0.35, 0.95]) root.add(this.box(0.04, H - 0.3, 0.04, mMetal, bx, yc, -0.02, { cast: false }));
    root.add(this.box(2.4, 0.12, 0.1, mDark, 0, 0.55, 0.06));
    for (const sx of [1, -1]) {
      root.add(this.box(0.04, 0.1, 2.4, mDark, sx * (half - 0.02), 0.62, 4.4));
      root.add(this.box(0.12, 0.55, 0.12, mDark, sx * 0.8, 0.28, 5.8));
      root.add(this.box(0.42, 0.5, 0.03, mDark, sx * 1.05, 0.5, 0.9, { cast: false }));
    }
    // 驾驶室：下部车身 + 上部座舱，前挡风玻璃略向后倾
    const cabZ = (TRUCK_DIM.cabStartZ + TRUCK_DIM.length) / 2;
    const cabLen = TRUCK_DIM.length - TRUCK_DIM.cabStartZ;
    root.add(this.box(2.5, 1.3, cabLen, mBlue, 0, 1.4, cabZ));
    root.add(this.box(2.4, 1.05, cabLen - 0.35, mBlue, 0, 2.575, cabZ - 0.175));
    const windshield = this.box(2.2, 1.0, 0.06, mGlass, 0, 2.55, 8.82, { cast: false });
    windshield.rotation.x = -0.32;
    root.add(windshield);
    root.add(this.box(0.06, 0.7, 1.2, mGlass, 1.21, 2.6, 7.75, { cast: false }));
    root.add(this.box(0.06, 0.7, 1.2, mGlass, -1.21, 2.6, 7.75, { cast: false }));
    // 进气格栅
    root.add(this.box(1.9, 0.5, 0.05, mDark, 0, 1.45, TRUCK_DIM.length + 0.01, { cast: false }));
    // 后视镜
    for (const sx of [1, -1]) {
      root.add(this.box(0.24, 0.04, 0.04, mDark, sx * 1.3, 2.45, 8.5, { cast: false }));
      root.add(this.box(0.06, 0.42, 0.2, mDark, sx * 1.42, 2.35, 8.52));
    }
    // 顶部导流罩与示廓灯
    const deflector = this.box(2.3, 0.5, 1.1, mBlue, 0, 3.22, 7.5);
    deflector.rotation.x = -0.35;
    root.add(deflector);
    for (const lx of [-0.9, 0, 0.9]) root.add(this.box(0.16, 0.07, 0.1, mMarker, lx, 3.14, 8.6, { cast: false }));
    // 前轮挡泥板
    for (const sx of [1, -1]) root.add(this.box(0.16, 0.1, 1.4, mDark, sx * 1.2, 1.08, 7.7));
    root.add(this.box(2.56, 0.36, 0.3, mDark, 0, 0.62, TRUCK_DIM.length - 0.1));
    root.add(this.box(0.42, 0.18, 0.05, mLight, 0.85, 0.98, TRUCK_DIM.length + 0.02, { cast: false }));
    root.add(this.box(0.42, 0.18, 0.05, mLight, -0.85, 0.98, TRUCK_DIM.length + 0.02, { cast: false }));
    root.add(this.box(0.3, 0.16, 0.05, mTail, 0.95, 0.78, -0.02, { cast: false }));
    root.add(this.box(0.3, 0.16, 0.05, mTail, -0.95, 0.78, -0.02, { cast: false }));
    // 车轮
    const wheelGeo = this.track(new THREE.CylinderGeometry(0.5, 0.5, 0.36, 22));
    const hubGeo = this.track(new THREE.CylinderGeometry(0.24, 0.24, 0.38, 16));
    for (const wz of [1.5, 2.7, 7.7]) {
      for (const wx of [-1.05, 1.05]) {
        const wheel = new THREE.Mesh(wheelGeo, mTire);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(wx, 0.5, wz);
        wheel.castShadow = true;
        root.add(wheel);
        const hub = new THREE.Mesh(hubGeo, mMetal);
        hub.rotation.z = Math.PI / 2;
        hub.position.set(wx, 0.5, wz);
        root.add(hub);
      }
    }
    // 承运商名称（自有命名）：写在侧门上，随侧门一起滑动
    const carrier = this.textPlane('示范物流', 2.3, 0.62, 0.03, 0.55, 0, { color: '#2f66ea', px: 128, weight: 800 });
    if (carrier) {
      carrier.rotation.y = Math.PI / 2;
      door.add(carrier);
    }
    const cab = this.textPlane('TRK-01', 1.5, 0.42, 1.27, 1.55, cabZ - 0.25, { color: '#ffffff', px: 96, weight: 800 });
    if (cab) {
      cab.rotation.y = Math.PI / 2;
      root.add(cab);
    }
    this.pickable(root, 'truck-1');
    return { root, door, doorClosedZ, materials };
  }

  private buildForklift(): ForkliftModel {
    const root = new THREE.Group();
    root.name = 'forklift-1';
    const mBody = this.trackMat(std(PALETTE.yellow, { roughness: 0.6 }));
    const mDark = this.trackMat(std(PALETTE.dark));
    const mMetal = this.trackMat(std(PALETTE.metal, { metalness: 0.4, roughness: 0.5 }));
    const mTire = this.trackMat(std(PALETTE.tire, { roughness: 0.95 }));
    const mSeat = this.trackMat(std(0x2b3550));
    const mDriver = this.trackMat(std(0x3b82f6));
    const mSkin = this.trackMat(std(PALETTE.skin));
    const mBeacon = this.trackMat(std(0xf59e0b, { emissive: 0xf59e0b, emissiveIntensity: 0.4 }));
    const mTail = this.trackMat(std(0xe5484d, { emissive: 0x7a1c1f, emissiveIntensity: 0.3 }));

    // 车身与配重
    root.add(this.box(1.1, 0.72, 1.5, mBody, 0, 0.66, 0.2));
    root.add(this.box(1.14, 0.56, 0.42, mDark, 0, 0.6, -0.44));
    // 座椅与司机
    root.add(this.box(0.52, 0.1, 0.5, mSeat, 0, 1.07, -0.05));
    root.add(this.box(0.52, 0.5, 0.1, mSeat, 0, 1.32, -0.32));
    root.add(this.box(0.38, 0.52, 0.26, mDriver, 0, 1.42, -0.1));
    const head = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.15, 16, 12)), mSkin);
    head.position.set(0, 1.86, -0.08);
    head.castShadow = true;
    root.add(head);
    // 护顶架
    for (const px of [-0.5, 0.5]) {
      root.add(this.box(0.07, 1.1, 0.07, mDark, px, 1.57, -0.5));
      root.add(this.box(0.07, 1.1, 0.07, mDark, px, 1.57, 0.78));
    }
    root.add(this.box(1.1, 0.07, 1.4, mDark, 0, 2.14, 0.14));
    // 护顶架横梁与警示灯
    for (const gz of [-0.2, 0.35]) root.add(this.box(1.1, 0.05, 0.05, mDark, 0, 2.14, gz));
    root.add(this.cylinder(0.07, 0.12, mBeacon, 0.35, 2.24, -0.35));
    // 尾灯
    for (const sx of [1, -1]) root.add(this.box(0.12, 0.08, 0.03, mTail, sx * 0.4, 0.85, -0.66, { cast: false }));
    // 方向盘立柱
    root.add(this.box(0.08, 0.5, 0.08, mDark, 0, 1.2, 0.55));
    const steering = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.16, 0.025, 8, 20)), mDark);
    steering.position.set(0, 1.5, 0.5);
    steering.rotation.x = -1.0;
    root.add(steering);
    // 门架
    for (const mx of [-0.38, 0.38]) root.add(this.box(0.1, 2.2, 0.1, mDark, mx, 1.25, 1.05));
    root.add(this.box(0.86, 0.1, 0.1, mDark, 0, 2.3, 1.05));
    for (const my of [0.55, 1.6]) root.add(this.box(0.86, 0.08, 0.08, mDark, 0, my, 1.05));
    for (const cx of [-0.2, 0.2]) root.add(this.box(0.03, 1.9, 0.03, mMetal, cx, 1.3, 1.02, { cast: false }));
    // 货叉架：随货叉高度上下移动
    const carriage = new THREE.Group();
    carriage.name = 'fork-carriage';
    root.add(carriage);
    carriage.add(this.box(0.9, 0.6, 0.06, mDark, 0, 0.3, 1.12));
    // 挡货架
    for (const bx of [-0.3, 0, 0.3]) carriage.add(this.box(0.04, 0.75, 0.04, mDark, bx, 0.95, 1.12));
    carriage.add(this.box(0.9, 0.04, 0.04, mDark, 0, 1.32, 1.12));
    for (const fx of [-0.28, 0.28]) carriage.add(this.box(0.12, 0.05, 1.2, mMetal, fx, -0.025, 1.72));
    // 车轮
    const wheelGeo = this.track(new THREE.CylinderGeometry(0.3, 0.3, 0.22, 18));
    const hubGeo = this.track(new THREE.CylinderGeometry(0.13, 0.13, 0.24, 12));
    for (const [wx, wz] of [
      [-0.55, 0],
      [0.55, 0],
      [-0.5, 0.78],
      [0.5, 0.78],
    ] as const) {
      const wheel = new THREE.Mesh(wheelGeo, mTire);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(wx, 0.3, wz);
      wheel.castShadow = true;
      root.add(wheel);
      const hub = new THREE.Mesh(hubGeo, mMetal);
      hub.rotation.z = Math.PI / 2;
      hub.position.set(wx, 0.3, wz);
      root.add(hub);
    }
    const plate = this.textPlane('FL-01', 0.9, 0.3, 0.56, 0.72, 0.15, { color: '#1e2a44', px: 96, weight: 800 });
    if (plate) {
      plate.rotation.y = Math.PI / 2;
      root.add(plate);
    }
    this.pickable(root, 'forklift-1');
    return { root, carriage };
  }

  private buildPallet(id: PalletId, code: string): PalletModel {
    const root = new THREE.Group();
    root.name = id;
    const mWood = this.trackMat(std(PALETTE.wood, { roughness: 0.95 }));
    const mCarton = this.trackMat(std(PALETTE.carton, { roughness: 0.9 }));
    const mTape = this.trackMat(std(PALETTE.tape, { roughness: 0.8 }));
    const mPlate = this.trackMat(std(PALETTE.white, { roughness: 0.6 }));
    const mStrap = this.trackMat(std(PALETTE.blueDark, { roughness: 0.7 }));

    // 托盘底座：1.0（X）× 1.2（Z）× 0.15
    for (const rx of [-0.45, 0, 0.45]) root.add(this.box(0.1, 0.1, 1.2, mWood, rx, 0.05, 0));
    for (const bz of [-0.5, -0.25, 0, 0.25, 0.5]) root.add(this.box(1.0, 0.05, 0.2, mWood, 0, 0.125, bz));
    // 纸箱：2 × 2 × 2
    const cw = 0.47;
    const ch = 0.4;
    const cd = 0.56;
    for (let layer = 0; layer < 2; layer++) {
      for (const cx of [-0.245, 0.245]) {
        for (const cz of [-0.29, 0.29]) {
          const cy = 0.15 + ch / 2 + layer * ch;
          root.add(this.box(cw, ch, cd, mCarton, cx, cy, cz));
          root.add(this.box(0.06, 0.012, cd + 0.01, mTape, cx, cy + ch / 2 + 0.004, cz, { cast: false }));
        }
      }
    }
    // 托盘号牌
    const labelY = 0.15 + ch;
    // 打包带：束在两层纸箱的交界处
    root.add(this.box(0.975, 0.05, 1.135, mStrap, 0, labelY, 0, { cast: false }));
    for (const side of [1, -1]) {
      root.add(this.box(0.012, 0.24, 0.62, mPlate, side * 0.488, labelY, 0, { cast: false }));
      const t = this.textPlane(code, 0.56, 0.2, side * 0.497, labelY, 0, { color: '#1e2a44', px: 96, weight: 800 });
      if (t) {
        t.rotation.y = (side * Math.PI) / 2;
        root.add(t);
      }
    }
    for (const side of [1, -1]) {
      root.add(this.box(0.56, 0.24, 0.012, mPlate, 0, labelY, side * 0.578, { cast: false }));
      const t = this.textPlane(code, 0.5, 0.2, 0, labelY, side * 0.587, { color: '#1e2a44', px: 96, weight: 800 });
      if (t) {
        if (side < 0) t.rotation.y = Math.PI;
        root.add(t);
      }
    }
    // 托盘挂点：位于托盘底面中心，作为对准基准
    const anchor = new THREE.Object3D();
    anchor.name = `${id}-anchor`;
    root.add(anchor);
    this.pickable(root, id);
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
