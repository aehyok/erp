// 随模拟时间变化的一维轨道（货叉高度、侧门开度等）。只依赖模拟时间，不使用随机数。

export interface TrackKey {
  /** 模拟时间（毫秒） */
  t: number;
  v: number;
}

export function sampleTrack(keys: readonly TrackKey[], tMs: number): number {
  if (keys.length === 0) return 0;
  if (tMs <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (tMs >= last.t) return last.v;
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i];
    if (tMs <= b.t) {
      const a = keys[i - 1];
      const u = (tMs - a.t) / (b.t - a.t);
      const eased = u * u * (3 - 2 * u);
      return a.v + (b.v - a.v) * eased;
    }
  }
  return last.v;
}
