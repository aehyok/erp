import * as THREE from 'three';

// 镜头操作：绕焦点旋转、平移、缩放。相机位置和焦点由这里维护，每帧对准焦点。
// 鼠标左键拖动为旋转，右键拖动为平移，滚轮为缩放；手势判定由场景运行时完成。

export class CameraRig {
  /** 镜头焦点（看向的点） */
  readonly focus = new THREE.Vector3();
  minDistance = 8;
  maxDistance = 340;
  /** 俯仰上限：不让镜头钻到地面以下 */
  maxPolarAngle = Math.PI * 0.47;
  rotateSpeed = 0.6;

  private readonly offset = new THREE.Vector3();
  private readonly spherical = new THREE.Spherical();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();

  constructor(private readonly camera: THREE.PerspectiveCamera) {}

  /** 绕焦点旋转。dx、dy 为指针位移（CSS 像素），viewportHeight 为画布高度 */
  rotate(dx: number, dy: number, viewportHeight: number): void {
    if (viewportHeight <= 0) return;
    this.offset.subVectors(this.camera.position, this.focus);
    this.spherical.setFromVector3(this.offset);
    const k = ((2 * Math.PI) / viewportHeight) * this.rotateSpeed;
    this.spherical.theta -= dx * k;
    this.spherical.phi = Math.min(this.maxPolarAngle, Math.max(0.02, this.spherical.phi - dy * k));
    this.offset.setFromSpherical(this.spherical);
    this.camera.position.copy(this.focus).add(this.offset);
  }

  /** 沿屏幕方向平移：焦点和相机位置一起移动 */
  pan(dx: number, dy: number, viewportHeight: number): void {
    if (viewportHeight <= 0) return;
    const distance = this.camera.position.distanceTo(this.focus);
    const unitsPerPixel = (2 * distance * Math.tan((this.camera.fov * Math.PI) / 360)) / viewportHeight;
    this.right.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    this.up.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
    this.offset
      .copy(this.right)
      .multiplyScalar(-dx * unitsPerPixel)
      .addScaledVector(this.up, dy * unitsPerPixel);
    this.focus.add(this.offset);
    this.camera.position.add(this.offset);
  }

  /** 缩放：factor 小于 1 拉近，大于 1 拉远 */
  zoomBy(factor: number): void {
    this.offset.subVectors(this.camera.position, this.focus);
    const next = Math.min(this.maxDistance, Math.max(this.minDistance, this.offset.length() * factor));
    this.offset.setLength(next);
    this.camera.position.copy(this.focus).add(this.offset);
  }

  /** 绕 Y 轴旋转一个固定角度（工具栏按钮用） */
  rotateAround(angle: number): void {
    this.offset.subVectors(this.camera.position, this.focus);
    this.offset.applyAxisAngle(THREE.Object3D.DEFAULT_UP, angle);
    this.camera.position.copy(this.focus).add(this.offset);
  }

  /** 让镜头对准焦点 */
  lookAt(): void {
    this.camera.lookAt(this.focus);
  }
}
