import { useEffect, useState } from 'react';
import type { MeasureResult } from '../scene/measure';
import { useUiStore } from '../stores/uiStore';

// 测量模式面板：演示结束后显示帧率统计，可导出原始记录。

export function MeasurePanel() {
  const measureMode = useUiStore((s) => s.measureMode);
  const [result, setResult] = useState<MeasureResult | null>(null);

  useEffect(() => {
    if (!measureMode) return;
    const onDone = (e: Event): void => setResult((e as CustomEvent<MeasureResult>).detail);
    window.addEventListener('wms-measure-done', onDone);
    const existing = (window as unknown as { __WMS_MEASURE__?: MeasureResult }).__WMS_MEASURE__;
    if (existing) setResult(existing);
    return () => window.removeEventListener('wms-measure-done', onDone);
  }, [measureMode]);

  if (!measureMode) return null;

  const exportJson = (): void => {
    if (!result) return;
    const blob = new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'frame-measure.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      data-testid="measure-panel"
      className="panel pointer-events-auto absolute top-[160px] left-4 w-[300px] px-4 py-3 text-xs text-slate-600"
    >
      <div className="font-bold text-slate-900">帧率测量模式</div>
      {!result ? (
        <div className="mt-1">点击「开始演示」后开始记录，演示结束时显示结果。</div>
      ) : (
        <>
          <dl className="mt-2 space-y-1">
            <div className="flex justify-between">
              <dt>平均帧率</dt>
              <dd className="font-semibold tabular-nums text-slate-900" data-testid="measure-avg-fps">
                {result.avgFps.toFixed(1)} FPS
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>P95 帧耗时</dt>
              <dd className="font-semibold tabular-nums text-slate-900">{result.p95Ms.toFixed(1)} 毫秒</dd>
            </div>
            <div className="flex justify-between">
              <dt>最长单帧</dt>
              <dd className="font-semibold tabular-nums text-slate-900">{result.maxMs.toFixed(1)} 毫秒</dd>
            </div>
            <div className="flex justify-between">
              <dt>渲染帧数 / 耗时</dt>
              <dd className="font-semibold tabular-nums text-slate-900">
                {result.frameCount} / {result.elapsedSeconds.toFixed(1)} 秒
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>实际像素比</dt>
              <dd className="font-semibold tabular-nums text-slate-900">{result.pixelRatio}</dd>
            </div>
            <div className="flex justify-between">
              <dt>阴影</dt>
              <dd className="font-semibold text-slate-900">
                {result.shadows.enabled ? `${result.shadows.type} ${result.shadows.mapSize}` : '关闭'}
              </dd>
            </div>
          </dl>
          <button
            type="button"
            data-testid="measure-export"
            onClick={exportJson}
            className="mt-2 w-full rounded-lg bg-blue-600 py-1.5 font-semibold text-white transition hover:bg-blue-700"
          >
            导出原始记录（JSON）
          </button>
        </>
      )}
    </div>
  );
}
