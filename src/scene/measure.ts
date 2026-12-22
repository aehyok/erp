import type * as THREE from 'three';

// 测量模式（?measure=1）：从点击「开始演示」到渲染出 90 秒结束画面，
// 记录起始时间和每个渲染帧未经截断的真实时间戳，使用同一单调时钟（performance.now）。

export interface MeasureResult {
  done: boolean;
  startTs: number;
  endTs: number;
  /** 每个渲染帧的时间戳（毫秒） */
  frames: number[];
  frameCount: number;
  elapsedSeconds: number;
  /** 平均 FPS = 实际渲染帧数 ÷ 真实耗时（秒） */
  avgFps: number;
  p95Ms: number;
  maxMs: number;
  pixelRatio: number;
  devicePixelRatio: number;
  shadows: { enabled: boolean; type: string; mapSize: number };
  viewport: { width: number; height: number };
  userAgent: string;
  finishedAt: string;
}

export class MeasureSession {
  private startTs = 0;
  private frames: number[] = [];
  private result: MeasureResult | null = null;
  private active = false;

  start(ts: number): void {
    this.startTs = ts;
    this.frames = [];
    this.result = null;
    this.active = true;
  }

  get isActive(): boolean {
    return this.active;
  }

  get isDone(): boolean {
    return this.result !== null;
  }

  /** 每渲染一帧调用一次 */
  frame(ts: number): void {
    if (this.active) this.frames.push(ts);
  }

  finish(ts: number, info: { renderer: THREE.WebGLRenderer; shadowType: string; shadowMapSize: number; width: number; height: number }): MeasureResult {
    this.active = false;
    const frames = this.frames;
    // 相邻时间戳之差；首帧从起始时间算起
    const deltas: number[] = [];
    let prev = this.startTs;
    for (const f of frames) {
      deltas.push(f - prev);
      prev = f;
    }
    const sorted = [...deltas].sort((a, b) => a - b);
    const p95 = sorted.length > 0 ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] : 0;
    const max = sorted.length > 0 ? sorted[sorted.length - 1] : 0;
    const elapsedSeconds = (ts - this.startTs) / 1000;
    const shadowEnabled = info.renderer.shadowMap.enabled;
    this.result = {
      done: true,
      startTs: this.startTs,
      endTs: ts,
      frames,
      frameCount: frames.length,
      elapsedSeconds,
      avgFps: elapsedSeconds > 0 ? frames.length / elapsedSeconds : 0,
      p95Ms: p95,
      maxMs: max,
      pixelRatio: info.renderer.getPixelRatio(),
      devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio : 1,
      shadows: { enabled: shadowEnabled, type: shadowEnabled ? info.shadowType : 'off', mapSize: info.shadowMapSize },
      viewport: { width: info.width, height: info.height },
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      finishedAt: new Date().toISOString(),
    };
    return this.result;
  }

  getResult(): MeasureResult | null {
    return this.result;
  }
}
