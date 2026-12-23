import { useSimStore } from '../stores/simStore';
import { DEMO_TONE, LogoMark, Pill, formatClock } from './ui';
import { primaryAction } from './demoControl';
import { SyncBadge } from './SyncBadge';
import { HistoryPanel } from './HistoryPanel';
import type { DemoStatus } from '../domain/types';

const STATUS_LABEL: Record<DemoStatus, string> = {
  idle: '未开始',
  running: '运行中',
  paused: '已暂停',
  ended: '已结束',
};

export function TopBar() {
  const status = useSimStore((s) => s.demoStatus);
  const simTimeMs = useSimStore((s) => s.simTimeMs);
  const name = useSimStore((s) => s.business.warehouse.name);
  const code = useSimStore((s) => s.business.warehouse.code);
  const select = useSimStore((s) => s.select);
  const startDemo = useSimStore((s) => s.startDemo);
  const pauseDemo = useSimStore((s) => s.pauseDemo);
  const resumeDemo = useSimStore((s) => s.resumeDemo);
  const resetDemo = useSimStore((s) => s.resetDemo);

  // 演示控制：各状态只提供合法操作，不合法的按钮置灰
  const primary = primaryAction(status, { startDemo, pauseDemo, resumeDemo, resetDemo });

  return (
    <header
      data-panel="topbar"
      className="pointer-events-auto absolute inset-x-0 top-0 flex h-14 items-center justify-between gap-4 border-b border-blue-100/80 bg-white/95 px-4 shadow-sm backdrop-blur"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <LogoMark />
        <button
          type="button"
          data-testid="warehouse-name"
          onClick={() => select('warehouse', 'panel')}
          className="truncate text-base font-bold text-slate-900 transition hover:text-blue-600"
          title="查看仓库详情"
        >
          {name}
        </button>
        <span className="hidden text-xs font-medium text-slate-400 sm:inline">{code}</span>
        <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700 ring-1 ring-inset ring-blue-200">
          模拟数据
        </span>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="btn-primary"
          title={primary.title}
          onClick={primary.run}
          className="h-9 min-w-24 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 active:scale-[0.98]"
        >
          {primary.label}
        </button>
        <button
          type="button"
          data-testid="btn-reset"
          title="重置（R）"
          onClick={resetDemo}
          disabled={status === 'idle'}
          className="h-9 rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:border-slate-100 disabled:bg-slate-50 disabled:text-slate-300"
        >
          重置
        </button>
        <div
          className="ml-1 hidden items-center gap-1.5 rounded-xl bg-slate-50 px-3 py-1.5 text-sm tabular-nums text-slate-600 md:flex"
          data-testid="sim-clock"
        >
          <span className="text-xs text-slate-400">模拟时间</span>
          <span className="font-semibold text-slate-800">{formatClock(simTimeMs)}</span>
          <span className="text-slate-300">/</span>
          <span className="text-slate-400">01:30</span>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <SyncBadge />
        <HistoryPanel />
        <Pill tone={DEMO_TONE[status]}>
          <span data-testid="demo-status">{STATUS_LABEL[status]}</span>
        </Pill>
        <span className="hidden text-xs text-slate-400 lg:inline">桌面演示 v0.1</span>
      </div>
    </header>
  );
}
