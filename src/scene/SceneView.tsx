import { useEffect, useRef } from 'react';
import { createSceneView, type SceneRuntime } from './sceneRuntime';
import { registerSceneView } from '../testApi';

// 场景挂在一个 React 组件内：Effect 负责初始化和清理，不使用 React Three Fiber。

export function SceneView() {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const view: SceneRuntime = createSceneView(container);
    registerSceneView(view);
    return () => {
      registerSceneView(null);
      view.dispose();
    };
  }, []);

  return <div ref={containerRef} className="absolute inset-0 overflow-hidden" data-testid="scene-container" />;
}
