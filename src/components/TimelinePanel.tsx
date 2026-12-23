import { currentTruck, receivedCount, truckOfOrder } from '../domain/inbound';
import { ORDER_STATUS_LABEL, SITE_LETTER, palletInboundStatusLabel, palletLocationLabel } from '../domain/labels';
import { SITE_IDS, palletIdsOfOrder, warehouseId, type SiteId, type SiteState, type Truck } from '../domain/types';
import { truckPlan } from '../simulation/schedule';
import { useSimStore } from '../stores/simStore';
import { ORDER_TONE, Pill, palletTone } from './ui';

/** 时间轴显示哪辆车：正在月台作业的；否则在路上的或排队的；否则下一辆待到达的；都结束后为最后一辆 */
function displayTruck(site: SiteState): Truck {
  const active = currentTruck(site);
  if (active) return active;
  const onRoad = Object.values(site.trucks).find((t) => t.status === 'arriving' || t.status === 'queued');
  if (onRoad) return onRoad;
  const scheduled = Object.values(site.trucks).find((t) => t.status === 'scheduled');
  if (scheduled) return scheduled;
  const trucks = Object.values(site.trucks);
  return trucks[trucks.length - 1];
}

const STEP_LABELS = ['到场', '靠台', '卸货', '收货完成', '离场'] as const;

function SiteRow({ siteId, simTimeMs }: { siteId: SiteId; simTimeMs: number }) {
  const site = useSimStore((s) => s.business.sites[siteId]);
  const selectedId = useSimStore((s) => s.selectedId);
  const select = useSimStore((s) => s.select);
  const truck = displayTruck(site);
  const plan = truckPlan(truck.id);
  const order = site.orders[truck.orderId];
  const steps = [plan.appearMs, plan.dockMs, plan.pick1Ms, plan.completeMs, plan.exitMs];
  // 待到达的车还没上路：未开始和重置后五步都不点亮
  const onRoad = truck.status !== 'scheduled';
  const pallets = palletIdsOfOrder(order.id);
  const truckCode = site.trucks[truckOfOrder(site, order.id)].code;
  const siteSelected = selectedId === warehouseId(siteId);

  return (
    <div className="flex items-center gap-3" data-testid={`timeline-site-${siteId}`}>
      <button
        type="button"
        data-testid={`timeline-site-${siteId}-name`}
        onClick={() => select(warehouseId(siteId), 'panel')}
        className={`w-12 shrink-0 rounded-lg px-2 py-1 text-xs font-bold transition ${
          siteSelected ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-blue-50 hover:text-blue-700'
        }`}
      >
        {SITE_LETTER[siteId]} 仓
      </button>

      {/* 五步进度 */}
      <ol className="flex min-w-0 flex-1 items-start">
        {STEP_LABELS.map((label, i) => {
          const lit = onRoad && simTimeMs >= steps[i];
          const isLast = i === STEP_LABELS.length - 1;
          return (
            <li key={label} className={`flex-1 ${isLast ? 'flex-none' : ''}`} data-testid={`step-${siteId}-${i}`} data-lit={lit ? 'true' : 'false'}>
              <div className="flex items-center">
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold transition ${
                    lit ? 'bg-blue-600 text-white shadow-sm' : 'bg-slate-100 text-slate-400'
                  }`}
                >
                  {lit ? (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                      <path d="M5 12.5 10 17.5 19 7.5" />
                    </svg>
                  ) : (
                    i + 1
                  )}
                </span>
                {!isLast && <span className={`mx-1.5 h-0.5 flex-1 rounded ${lit ? 'bg-blue-500' : 'bg-slate-200'}`} />}
              </div>
              <div className={`mt-1 text-[11px] font-semibold ${lit ? 'text-slate-800' : 'text-slate-400'}`}>{label}</div>
            </li>
          );
        })}
      </ol>

      {/* 当前入库单与托盘明细 */}
      <div className="flex w-[348px] shrink-0 items-center gap-2 border-l border-slate-100 pl-3">
        <div className="w-[96px] shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-bold text-slate-900" data-testid={`timeline-order-${siteId}`}>
              {order.id}
            </span>
            <span className="text-[11px] font-semibold tabular-nums text-slate-600" data-testid={`timeline-received-${siteId}`}>
              {receivedCount(order)}/{order.totalPallets}
            </span>
          </div>
          <Pill tone={ORDER_TONE[order.status]}>
            <span data-testid={`timeline-status-${siteId}`}>{ORDER_STATUS_LABEL[order.status]}</span>
          </Pill>
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          {pallets.map((id) => {
            const pallet = site.pallets[id];
            const selected = selectedId === id;
            return (
              <button
                key={id}
                type="button"
                data-testid={`timeline-${id}`}
                onClick={() => select(id, 'panel')}
                className={`flex w-full items-center gap-1.5 rounded-lg px-1.5 py-0.5 text-left text-[11px] transition ${
                  selected ? 'bg-blue-50 ring-1 ring-inset ring-blue-200' : 'hover:bg-slate-50'
                }`}
              >
                <span className="font-semibold text-slate-800">{pallet.code}</span>
                <span className="min-w-0 flex-1 truncate text-slate-500" data-testid={`timeline-${id}-location`}>
                  {palletLocationLabel(pallet.location, truckCode, site.forklift.code)}
                </span>
                <Pill tone={palletTone(pallet.location)}>
                  <span data-testid={`timeline-${id}-status`}>{palletInboundStatusLabel(pallet.location)}</span>
                </Pill>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** 入库作业时间轴：每座仓库一行，显示当前这辆车的五步进度、入库单和托盘 */
export function TimelinePanel() {
  const simTimeMs = useSimStore((s) => s.simTimeMs);
  return (
    <section
      data-panel="timeline"
      data-testid="timeline-panel"
      className="panel pointer-events-auto absolute bottom-4 left-4 flex w-[min(920px,calc(100vw-448px))] flex-col gap-2 px-4 py-3"
    >
      <div className="flex items-center gap-2">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2" aria-hidden="true">
          <path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z" />
          <circle cx="7.5" cy="17.5" r="1.8" />
          <circle cx="17.5" cy="17.5" r="1.8" />
        </svg>
        <span className="text-sm font-bold text-slate-900">入库作业时间轴</span>
        <span className="text-xs text-slate-400">每座仓库显示当前这辆车：到场 → 靠台 → 卸货 → 收货完成 → 离场</span>
      </div>
      {SITE_IDS.map((siteId) => (
        <SiteRow key={siteId} siteId={siteId} simTimeMs={simTimeMs} />
      ))}
    </section>
  );
}
