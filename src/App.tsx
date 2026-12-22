import { useEffect, useState } from 'react';
import { CameraToolbar } from './components/CameraToolbar';
import { DetailPanel } from './components/DetailPanel';
import { KpiCards } from './components/KpiCards';
import { ListPanel } from './components/ListPanel';
import { MeasurePanel } from './components/MeasurePanel';
import { TimelinePanel } from './components/TimelinePanel';
import { TopBar } from './components/TopBar';
import { SceneView } from './scene/SceneView';
import { uiStore } from './stores/uiStore';

export default function App() {
  const [sceneKey, setSceneKey] = useState(0);

  // 测试接口可请求卸载并重新挂载场景组件
  useEffect(() => {
    let seq = uiStore.getState().command.seq;
    return uiStore.subscribe((s) => {
      if (s.command.seq === seq) return;
      seq = s.command.seq;
      if (s.command.type === 'remount') setSceneKey((k) => k + 1);
    });
  }, []);

  return (
    <div className="relative h-screen w-screen overflow-hidden">
      <SceneView key={sceneKey} />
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
