import * as THREE from 'three';

// 文字贴图：只用系统字体，不依赖外部字体文件。

export interface TextTextureOptions {
  width: number;
  height: number;
  color: string;
  background?: string;
  font?: string;
  fontSize?: number;
  fontWeight?: number | string;
  borderRadius?: number;
}

export const UI_FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Segoe UI", system-ui, sans-serif';

export function makeTextTexture(text: string, opts: TextTextureOptions): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = opts.width;
  canvas.height = opts.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 画布');
  if (opts.background) {
    ctx.fillStyle = opts.background;
    const r = opts.borderRadius ?? 0;
    if (r > 0) {
      ctx.beginPath();
      ctx.roundRect(0, 0, opts.width, opts.height, r);
      ctx.fill();
    } else {
      ctx.fillRect(0, 0, opts.width, opts.height);
    }
  }
  const size = opts.fontSize ?? Math.round(opts.height * 0.6);
  ctx.font = `${opts.fontWeight ?? 700} ${size}px ${opts.font ?? UI_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = opts.color;
  ctx.fillText(text, opts.width / 2, opts.height / 2 + size * 0.04);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export interface TextPlaneOptions extends TextTextureOptions {
  /** 贴图平面在世界中的宽高（米） */
  worldWidth: number;
  worldHeight: number;
}

/** 贴有文字的平面；背景透明时用 alphaTest 裁切 */
export function makeTextPlane(text: string, opts: TextPlaneOptions): THREE.Mesh {
  const texture = makeTextTexture(text, opts);
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: !opts.background,
    alphaTest: opts.background ? 0 : 0.05,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(opts.worldWidth, opts.worldHeight), material);
  mesh.userData.ownedTexture = texture;
  return mesh;
}
