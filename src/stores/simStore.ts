import { createStore, type StoreApi } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { BusinessState, DemoStatus, EntityId } from '../domain/types';
import { CAMPUS_ID } from '../domain/types';
import { createInitialBusiness } from '../simulation/initialData';
import type { SimulationEngine } from '../simulation/engine';
import type { WorldPort } from '../simulation/engine';
import { engine as appEngine } from '../simulation/engineInstance';

export type CameraMode = 'overview' | 'transition' | 'follow' | 'free';

/** 选中来源：决定镜头如何响应 */
export type SelectionSource = 'init' | 'scene' | 'panel' | 'blank' | 'reset' | 'auto';

export interface SimState {
  business: BusinessState;
  demoStatus: DemoStatus;
  /** 状态仓库中的模拟时间：每秒同步 4 次，事件发生时精确同步 */
  simTimeMs: number;
  selectedId: EntityId;
  selectionSeq: number;
  selectionSource: SelectionSource;
  cameraMode: CameraMode;
  cameraTargetId: EntityId | null;

  startDemo: () => void;
  pauseDemo: () => void;
  resumeDemo: () => void;
  resetDemo: () => void;
  select: (id: EntityId, source: SelectionSource) => void;

  setBusiness: (business: BusinessState) => void;
  setSimTime: (tMs: number) => void;
  setDemoStatus: (status: DemoStatus) => void;
  setCamera: (mode: CameraMode, targetId: EntityId | null) => void;
}

export type SimStore = StoreApi<SimState>;

/** 把引擎绑定到状态仓库：引擎通过状态对象上的动作读写仓库 */
export function bindEngine(engine: SimulationEngine, store: SimStore, world: WorldPort | null = null): void {
  engine.bind(
    {
      getState: () => store.getState(),
      setBusiness: (business) => store.getState().setBusiness(business),
      setSimTime: (tMs) => store.getState().setSimTime(tMs),
      setDemoStatus: (status) => store.getState().setDemoStatus(status),
    },
    world,
  );
}

export function createSimStore(engine: SimulationEngine): SimStore {
  const store = createStore<SimState>()((set, get) => ({
    business: createInitialBusiness(),
    demoStatus: 'idle',
    simTimeMs: 0,
    selectedId: CAMPUS_ID,
    selectionSeq: 0,
    selectionSource: 'init',
    cameraMode: 'overview',
    cameraTargetId: null,

    startDemo: () => {
      if (get().demoStatus !== 'idle') return;
      engine.start();
    },
    pauseDemo: () => {
      if (get().demoStatus !== 'running') return;
      engine.syncTime();
      set({ demoStatus: 'paused' });
    },
    resumeDemo: () => {
      if (get().demoStatus !== 'paused') return;
      set({ demoStatus: 'running' });
    },
    resetDemo: () => {
      // 未开始时重置按钮置灰，再点无效
      if (get().demoStatus === 'idle') return;
      engine.reset();
      set((s) => ({
        selectedId: CAMPUS_ID,
        selectionSeq: s.selectionSeq + 1,
        selectionSource: 'reset',
        cameraMode: 'overview',
        cameraTargetId: null,
      }));
    },
    select: (id, source) => {
      set((s) => ({ selectedId: id, selectionSeq: s.selectionSeq + 1, selectionSource: source }));
    },

    setBusiness: (business) => set({ business }),
    setSimTime: (simTimeMs) => set({ simTimeMs }),
    setDemoStatus: (demoStatus) => set({ demoStatus }),
    setCamera: (cameraMode, cameraTargetId) => set({ cameraMode, cameraTargetId }),
  }));
  bindEngine(engine, store);
  return store;
}

/** 应用内唯一的状态仓库 */
export const simStore = createSimStore(appEngine);

export function useSimStore<T>(selector: (state: SimState) => T): T {
  return useStore(simStore, selector);
}
