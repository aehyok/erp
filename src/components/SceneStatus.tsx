import { Component, type ErrorInfo, type ReactNode } from 'react';
import { uiStore } from '../stores/uiStore';

// 场景的加载提示和异常提示。重新加载都走现有的重新挂载机制。

const reloadScene = (): void => {
  uiStore.getState().send('remount');
};

const RELOAD_BUTTON_CLASS =
  'mt-4 h-9 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 active:scale-[0.98]';

/** 场景初始化期间的轻量提示；首帧渲染完成后消失 */
export function SceneLoadingOverlay({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center" aria-live="polite">
      <div className="panel flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-600" data-testid="scene-loading">
        <span className="h-2 w-2 animate-pulse rounded-full bg-blue-500" />
        正在加载场景…
      </div>
    </div>
  );
}

/** WebGL 上下文丢失提示 */
export function SceneContextLostOverlay() {
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-900/20" data-testid="scene-context-lost">
      <div className="panel max-w-sm px-6 py-5 text-center">
        <div className="text-base font-bold text-slate-900">WebGL 画面已丢失</div>
        <p className="mt-1.5 text-sm text-slate-600">浏览器或显卡重置了画面。重新加载场景后可以继续。</p>
        <button type="button" data-testid="scene-reload" onClick={reloadScene} className={RELOAD_BUTTON_CLASS}>
          重新加载场景
        </button>
      </div>
    </div>
  );
}

interface BoundaryProps {
  onError?: () => void;
  children: ReactNode;
}

interface BoundaryState {
  error: Error | null;
}

/** 场景初始化失败时显示提示，而不是让整个页面空白 */
export class SceneErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    this.props.onError?.();
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const webgl = error.name === 'WebGLUnavailableError';
    return (
      <div className="absolute inset-0 z-30 flex items-center justify-center" data-testid="scene-error">
        <div className="panel max-w-md px-6 py-5 text-center">
          <div className="text-base font-bold text-slate-900">{webgl ? '无法显示 3D 场景' : '场景初始化失败'}</div>
          <p className="mt-1.5 text-sm text-slate-600" data-testid="scene-error-message">
            {webgl
              ? '当前浏览器无法创建 WebGL 画面，请使用桌面版 Chrome 并开启硬件加速。'
              : '场景初始化时发生错误，可以重新加载场景再试。'}
          </p>
          <button type="button" data-testid="scene-reload" onClick={reloadScene} className={RELOAD_BUTTON_CLASS}>
            重新加载场景
          </button>
        </div>
      </div>
    );
  }
}
