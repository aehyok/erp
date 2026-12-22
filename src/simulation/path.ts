import type { Pose } from './layout';

// 路线由直线段和圆弧段组成。采样只依赖弧长，因此同一模拟时间总得到同一位置和朝向。
// 约定：朝向 h 的左法线为 (cos h, -sin h)（面朝 +Z 时左手边是 +X）。
// 倒车段用「运动方向」描述：运动朝向 = 车辆朝向 + π。

// reversed 按段记录：同一路径里可以从倒车切换到前进。
type Segment =
  | { kind: 'line'; len: number; x0: number; z0: number; h0: number; reversed: boolean }
  | {
      kind: 'arc';
      len: number;
      cx: number;
      cz: number;
      radius: number;
      h0: number;
      dir: 1 | -1;
      reversed: boolean;
    };

export interface Path {
  readonly length: number;
  /** 弧长 s 处的位置和运动朝向 */
  sample(s: number): Pose;
  /** 沿路径每隔 step 米取点，用于绘制路线 */
  points(step: number): Pose[];
}

export class PathBuilder {
  private x: number;
  private z: number;
  private h: number;
  private reversed: boolean;
  private readonly segs: Segment[] = [];
  private total = 0;

  constructor(start: Pose, reversed = false) {
    this.x = start.x;
    this.z = start.z;
    // reversed 表示车辆倒车行驶：运动方向与车头朝向相反
    this.h = reversed ? start.heading + Math.PI : start.heading;
    this.reversed = reversed;
  }

  get length(): number {
    return this.total;
  }

  /** 沿当前运动方向前进 d 米 */
  line(d: number): this {
    if (!(d > 0)) throw new Error(`直线段长度必须为正：${d}`);
    this.segs.push({ kind: 'line', len: d, x0: this.x, z0: this.z, h0: this.h, reversed: this.reversed });
    this.x += Math.sin(this.h) * d;
    this.z += Math.cos(this.h) * d;
    this.total += d;
    return this;
  }

  /** 沿当前运动方向前进到指定的 X 坐标（要求当前运动方向与 X 轴平行） */
  lineToX(x: number): this {
    return this.lineAlong('x', x);
  }

  /** 沿当前运动方向前进到指定的 Z 坐标（要求当前运动方向与 Z 轴平行） */
  lineToZ(z: number): this {
    return this.lineAlong('z', z);
  }

  private lineAlong(axis: 'x' | 'z', value: number): this {
    const dir = axis === 'x' ? Math.sin(this.h) : Math.cos(this.h);
    if (Math.abs(Math.abs(dir) - 1) > 1e-9) {
      throw new Error('lineTo 只用于与坐标轴平行的直线段');
    }
    const d = (value - (axis === 'x' ? this.x : this.z)) / dir;
    return this.line(d);
  }

  /** 圆弧：radius 半径，angleDeg 转角（度），left / right 按运动方向的左右 */
  arc(radius: number, angleDeg: number, side: 'left' | 'right'): this {
    if (!(radius > 0) || !(angleDeg > 0)) throw new Error('圆弧半径和转角必须为正');
    const angle = (angleDeg * Math.PI) / 180;
    const dir: 1 | -1 = side === 'left' ? 1 : -1;
    const lx = Math.cos(this.h);
    const lz = -Math.sin(this.h);
    const cx = dir === 1 ? this.x + radius * lx : this.x - radius * lx;
    const cz = dir === 1 ? this.z + radius * lz : this.z - radius * lz;
    const len = radius * angle;
    this.segs.push({ kind: 'arc', len, cx, cz, radius, h0: this.h, dir, reversed: this.reversed });
    const h1 = this.h + dir * angle;
    const l1x = Math.cos(h1);
    const l1z = -Math.sin(h1);
    this.x = dir === 1 ? cx - radius * l1x : cx + radius * l1x;
    this.z = dir === 1 ? cz - radius * l1z : cz + radius * l1z;
    this.h = h1;
    this.total += len;
    return this;
  }

  /** 在当前点切换为前进：运动方向变为车头朝向 */
  forward(): this {
    if (this.reversed) {
      this.h += Math.PI;
      this.reversed = false;
    }
    return this;
  }

  /** 在当前点切换为倒车：运动方向与车头朝向相反 */
  reverse(): this {
    if (!this.reversed) {
      this.h += Math.PI;
      this.reversed = true;
    }
    return this;
  }

  /** 当前车辆朝向（车头方向） */
  get heading(): number {
    return this.reversed ? this.h + Math.PI : this.h;
  }

  get pose(): Pose {
    return { x: this.x, z: this.z, heading: this.heading };
  }

  build(): Path {
    const segs = this.segs;
    const total = this.total;
    const sampleMotion = (s: number): Pose => {
      const clamped = Math.min(Math.max(s, 0), total);
      let acc = 0;
      for (let i = 0; i < segs.length; i++) {
        const seg = segs[i];
        const last = i === segs.length - 1;
        if (clamped <= acc + seg.len || last) {
          const d = Math.min(Math.max(clamped - acc, 0), seg.len);
          if (seg.kind === 'line') {
            return {
              x: seg.x0 + Math.sin(seg.h0) * d,
              z: seg.z0 + Math.cos(seg.h0) * d,
              heading: seg.h0,
            };
          }
          const h = seg.h0 + seg.dir * (d / seg.radius);
          const lx = Math.cos(h);
          const lz = -Math.sin(h);
          return {
            x: seg.dir === 1 ? seg.cx - seg.radius * lx : seg.cx + seg.radius * lx,
            z: seg.dir === 1 ? seg.cz - seg.radius * lz : seg.cz + seg.radius * lz,
            heading: h,
          };
        }
        acc += seg.len;
      }
      throw new Error('路径为空');
    };
    return {
      length: total,
      sample(s: number): Pose {
        const m = sampleMotion(s);
        // 倒车段：车辆朝向（车头方向）与运动方向相反
        const seg = findSegment(s);
        return { x: m.x, z: m.z, heading: seg.reversed ? m.heading + Math.PI : m.heading };
      },
      points(step: number): Pose[] {
        const n = Math.max(1, Math.ceil(total / step));
        const out: Pose[] = [];
        for (let i = 0; i <= n; i++) out.push(sampleMotion((total * i) / n));
        return out;
      },
    };

    function findSegment(s: number): Segment {
      const clamped = Math.min(Math.max(s, 0), total);
      let acc = 0;
      for (let i = 0; i < segs.length; i++) {
        const seg = segs[i];
        if (clamped <= acc + seg.len || i === segs.length - 1) return seg;
        acc += seg.len;
      }
      throw new Error('路径为空');
    }
  }
}
