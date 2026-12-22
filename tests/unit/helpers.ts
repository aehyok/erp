import { SimulationEngine, type WorldPort, type ReattachRecord, type AnchorId } from '../../src/simulation/engine';
import { bindEngine, createSimStore, type SimStore } from '../../src/stores/simStore';
import type { PalletId } from '../../src/domain/types';

/** 不含三维场景的替身世界：只记录调用，换挂结果固定为对准 */
export class FakeWorld implements WorldPort {
  times: number[] = [];
  reattachCalls: { palletId: PalletId; target: AnchorId; simTimeMs: number }[] = [];
  resets = 0;

  setTime(tMs: number): void {
    this.times.push(tMs);
  }

  reattach(palletId: PalletId, target: AnchorId, ctx: { eventId: string; simTimeMs: number }): ReattachRecord {
    this.reattachCalls.push({ palletId, target, simTimeMs: ctx.simTimeMs });
    const t = { position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } };
    return {
      eventId: ctx.eventId,
      simTimeMs: ctx.simTimeMs,
      palletId,
      target,
      distance: 0,
      withinTolerance: true,
      palletAnchorBefore: t,
      palletAnchorAfter: t,
      targetAnchor: t,
      preserved: true,
      ok: true,
    };
  }

  reset(): void {
    this.resets++;
  }
}

export function makeEngine(): { engine: SimulationEngine; store: SimStore; world: FakeWorld } {
  const engine = new SimulationEngine();
  const store = createSimStore(engine);
  const world = new FakeWorld();
  bindEngine(engine, store, world);
  return { engine, store, world };
}
