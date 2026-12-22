import { receivedCount } from '../domain/inbound';
import { ORDER_STATUS_LABEL, PALLET_INBOUND_STATUS_LABEL, PALLET_LOCATION_LABEL } from '../domain/labels';
import { PALLET_IDS } from '../domain/types';
import { TIMELINE_STEPS } from '../simulation/events';
import { useSimStore } from '../stores/simStore';
import { ORDER_TONE, PALLET_TONE, Pill, formatClock } from './ui';

export function TimelinePanel() {
  const b = useSimStore((s) => s.business);
  const simTimeMs = useSimStore((s) => s.simTimeMs);
  const selectedId = useSimStore((s) => s.selectedId);
  const select = useSimStore((s) => s.select);
  const received = receivedCount(b);

  return (
    <section
      data-panel="timeline"
      data-testid="timeline-panel"
      className="panel pointer-events-auto absolute bottom-4 left-4 flex w-[min(760px,calc(100vw-448px))] gap-4 px-4 py-3"
    >
      {/* 五步进度 */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2" aria-hidden="true">
            <path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z" />
            <circle cx="7.5" cy="17.5" r="1.8" />
            <circle cx="17.5" cy="17.5" r="1.8" />
          </svg>
          <span className="text-sm font-bold text-slate-900">入库作业时间轴</span>
          <span className="text-xs text-slate-400">模拟时间 {formatClock(simTimeMs)}</span>
        </div>
        <ol className="mt-3 flex items-start">
          {TIMELINE_STEPS.map((step, i) => {
            const lit = simTimeMs >= step.tMs;
            const isLast = i === TIMELINE_STEPS.length - 1;
            return (
              <li key={step.key} className={`flex-1 ${isLast ? 'flex-none' : ''}`} data-testid={`step-${step.key}`} data-lit={lit ? 'true' : 'false'}>
                <div className="flex items-center">
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold transition ${
                      lit ? 'bg-blue-600 text-white shadow-sm' : 'bg-slate-100 text-slate-400'
                    }`}
                  >
                    {lit ? (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                        <path d="M5 12.5 10 17.5 19 7.5" />
                      </svg>
                    ) : (
                      i + 1
                    )}
                  </span>
                  {!isLast && <span className={`mx-2 h-0.5 flex-1 rounded ${lit ? 'bg-blue-500' : 'bg-slate-200'}`} />}
                </div>
                <div className="mt-1.5">
                  <div className={`text-xs font-semibold ${lit ? 'text-slate-800' : 'text-slate-400'}`}>{step.label}</div>
                  <div className="text-[11px] tabular-nums text-slate-400">{formatClock(step.tMs)}</div>
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      {/* 当前入库单与托盘明细 */}
      <div className="w-[268px] shrink-0 border-l border-slate-100 pl-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-bold text-slate-900" data-testid="timeline-order-id">
            {b.order.id}
          </span>
          <Pill tone={ORDER_TONE[b.order.status]}>
            <span data-testid="timeline-order-status">{ORDER_STATUS_LABEL[b.order.status]}</span>
          </Pill>
          <span className="text-xs font-semibold tabular-nums text-slate-600" data-testid="timeline-received">
            已收 {received}/{b.order.totalPallets}
          </span>
        </div>
        <div className="mt-2 space-y-1">
          {PALLET_IDS.map((id) => {
            const pallet = b.pallets[id];
            const selected = selectedId === id;
            return (
              <button
                key={id}
                type="button"
                data-testid={`timeline-${id}`}
                onClick={() => select(id, 'panel')}
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs transition ${
                  selected ? 'bg-blue-50 ring-1 ring-inset ring-blue-200' : 'hover:bg-slate-50'
                }`}
              >
                <span className="font-semibold text-slate-800">{pallet.code}</span>
                <span className="min-w-0 flex-1 truncate text-slate-500" data-testid={`timeline-${id}-location`}>
                  {PALLET_LOCATION_LABEL[pallet.location]}
                </span>
                <Pill tone={PALLET_TONE[pallet.location]}>
                  <span data-testid={`timeline-${id}-status`}>{PALLET_INBOUND_STATUS_LABEL[pallet.location]}</span>
                </Pill>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
