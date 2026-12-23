import { occupiedDocks, stockTotal, todayInbound, vehiclesOnSite } from '../domain/inbound';
import { SITE_IDS } from '../domain/types';
import { useSimStore } from '../stores/simStore';

function KpiCard({
  label,
  value,
  unit,
  testId,
  icon,
}: {
  label: string;
  value: number;
  unit: string;
  testId: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="panel pointer-events-auto flex items-center gap-3 px-4 py-3" data-testid={testId}>
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">{icon}</div>
      <div>
        <div className="text-xs text-slate-500">{label}</div>
        <div className="flex items-baseline gap-1">
          <span className="text-2xl leading-tight font-bold tabular-nums text-slate-900" data-testid={`${testId}-value`}>
            {value}
          </span>
          <span className="text-xs text-slate-400">{unit}</span>
        </div>
      </div>
    </div>
  );
}

/** 园区合计指标：三座仓库的库存、在场车辆、占用月台和今日入库 */
export function KpiCards() {
  const stockValue = useSimStore((s) => stockTotal(s.business));
  const vehicles = useSimStore((s) => vehiclesOnSite(s.business));
  const docks = useSimStore((s) => occupiedDocks(s.business));
  const inbound = useSimStore((s) => todayInbound(s.business));
  return (
    <div className="pointer-events-none absolute top-[68px] left-4 flex gap-3">
      <KpiCard
        label="库存"
        value={stockValue}
        unit="托"
        testId="kpi-stock"
        icon={
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z" />
            <path d="M12 12 20 7.5M12 12 4 7.5M12 12v9" />
          </svg>
        }
      />
      <KpiCard
        label="在场车辆"
        value={vehicles}
        unit="辆"
        testId="kpi-vehicles"
        icon={
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z" />
            <circle cx="7.5" cy="17.5" r="1.8" />
            <circle cx="17.5" cy="17.5" r="1.8" />
          </svg>
        }
      />
      <KpiCard
        label="占用月台"
        value={docks}
        unit={`/ ${SITE_IDS.length * 2}`}
        testId="kpi-docks"
        icon={
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M4 20V8l8-4 8 4v12" />
            <path d="M9 20v-7h6v7" />
          </svg>
        }
      />
      <KpiCard
        label="今日入库"
        value={inbound}
        unit="托"
        testId="kpi-inbound"
        icon={
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M4 7h16M4 12h16M4 17h10" />
            <path d="M17 15l3 3-3 3" />
          </svg>
        }
      />
    </div>
  );
}
