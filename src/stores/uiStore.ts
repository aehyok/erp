import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';

// 界面与场景之间的命令通道：镜头工具栏按钮、场景重新挂载、测量模式开关。

export type SceneCommand =
  | 'zoom-in'
  | 'zoom-out'
  | 'rotate-left'
  | 'rotate-right'
  | 'overview'
  | 'remount';

interface UiState {
  command: { seq: number; type: SceneCommand };
  send: (type: SceneCommand) => void;
  /** 测量模式（URL 参数 ?measure=1） */
  measureMode: boolean;
}

const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();

export const uiStore = createStore<UiState>()((set) => ({
  command: { seq: 0, type: 'overview' },
  send: (type) => set((s) => ({ command: { seq: s.command.seq + 1, type } })),
  measureMode: params.get('measure') === '1',
}));

export function useUiStore<T>(selector: (state: UiState) => T): T {
  return useStore(uiStore, selector);
}
