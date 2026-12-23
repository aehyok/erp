import { useEffect, useState } from 'react';
import { CameraToolbar } from './components/CameraToolbar';
import { DetailPanel } from './components/DetailPanel';
import { KpiCards } from './components/KpiCards';
import { useKeyboardShortcuts } from './components/KeyboardShortcuts';
import { ListPanel } from './components/ListPanel';
import { MeasurePanel } from './components/MeasurePanel';
import { SceneContextLostOverlay, SceneErrorBoundary, SceneLoadingOverlay } from './components/SceneStatus';
import { TimelinePanel } from './components/TimelinePanel';
import { TopBar } from './components/TopBar';
import { SceneView } from './scene/SceneView';
import { uiStore } from './stores/uiStore';
import { sync } from './api/sync';

export default function App() {
  const [sceneKey, setSceneKey] = useState(0);
  const [sceneMounted, setSceneMounted] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);
  const [sceneFailed, setSceneFailed] = useState(false);
  const [contextLost, setContextLost] = useState(false);

  useKeyboardShortcuts();

  // 数据同步：把业务事件上报给后端写入数据库（?sync=0 时关闭）
  useEffect(() => {
    sync.start();
    return () => sync.stop();
  }, []);

  // 先让「正在加载场景…」提示绘制出来，再挂载场景组件（场景初始化是同步的）
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setSceneMounted(true));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, []);

  // 场景运行时的通知：首帧渲染完成、WebGL 上下文丢失
  useEffect(() => {
    const onReady = (): void => {
      setSceneReady(true);
      setSceneFailed(false);
      setContextLost(false);
    };
    const onContextLost = (): void => setContextLost(true);
    window.addEventListener('wms-scene-ready', onReady);
    window.addEventListener('wms-scene-context-lost', onContextLost);
    return () => {
      window.removeEventListener('wms-scene-ready', onReady);
      window.removeEventListener('wms-scene-context-lost', onContextLost);
    };
  }, []);

  // 测试接口和提示面板可请求卸载并重新挂载场景组件
  useEffect(() => {
    let seq = uiStore.getState().command.seq;
    return uiStore.subscribe((s) => {
      if (s.command.seq === seq) return;
      seq = s.command.seq;
      if (s.command.type !== 'remount') return;
      setSceneKey((k) => k + 1);
      setSceneReady(false);
      setSceneFailed(false);
      setContextLost(false);
    });
  }, []);

  return (
    <div className="relative h-screen w-screen overflow-hidden">
      {sceneMounted && (
        <SceneErrorBoundary key={sceneKey} onError={() => setSceneFailed(true)}>
          <SceneView />
        </SceneErrorBoundary>
      )}
      <SceneLoadingOverlay visible={!sceneReady && !sceneFailed} />
      {contextLost && <SceneContextLostOverlay />}
      <TopBar />
      <KpiCards />
      <CameraToolbar />
      <DetailPanel />
      <ListPanel />
      <TimelinePanel />
      <MeasurePanel />
    </div>
  );
}
