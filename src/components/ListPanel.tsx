import { useState } from 'react';
import { dockCurrentVehicle, forkliftTask, onboardCount } from '../domain/inbound';
import { DOCK_STATUS_LABEL, FORKLIFT_STATUS_LABEL, TRUCK_STATUS_LABEL } from '../domain/labels';
import type { BusinessState, EntityId } from '../domain/types';
import { useSimStore } from '../stores/simStore';
import { DOCK_TONE, FORKLIFT_TONE, Pill, TRUCK_TONE, type Tone } from './ui';

type TabKey = 'docks' | 'forklifts' | 'trucks';

interface Row {
  id: EntityId;
  title: string;
  sub: string;
  status: string;
  tone: Tone;
}

function dockRows(b: BusinessState): Row[] {
  return (['dock-1', 'dock-2'] as const).map((id) => {
    const dock = b.docks[id];
    const vehicle = dockCurrentVehicle(b, id);
    return {
      id,
      title: `${dock.number} 号月台`,
      sub: vehicle ? `${vehicle}${dock.orderId ? ` · ${dock.orderId}` : ''}` : '无车辆',
      status: DOCK_STATUS_LABEL[dock.status],
      tone: DOCK_TONE[dock.status],
    };
  });
}

function forkliftRows(b: BusinessState): Row[] {
  return [
    {
      id: 'forklift-1',
      title: b.forklift.code,
      sub: `${b.forklift.driver}${forkliftTask(b) ? ` · ${forkliftTask(b)}` : ''}`,
      status: FORKLIFT_STATUS_LABEL[b.forklift.status],
      tone: FORKLIFT_TONE[b.forklift.status],
    },
  ];
}

function truckRows(b: BusinessState): Row[] {
  return [
    {
      id: 'truck-1',
      title: b.truck.code,
      sub: `${b.truck.carrier} · 车上 ${onboardCount(b)}/${b.order.totalPallets}`,
      status: TRUCK_STATUS_LABEL[b.truck.status],
      tone: TRUCK_TONE[b.truck.status],
    },
  ];
}

export function ListPanel() {
  const [tab, setTab] = useState<TabKey>('docks');
  const b = useSimStore((s) => s.business);
  const selectedId = useSimStore((s) => s.selectedId);
  const select = useSimStore((s) => s.select);

  const rows = tab === 'docks' ? dockRows(b) : tab === 'forklifts' ? forkliftRows(b) : truckRows(b);
  const tabs: { key: TabKey; label: string; count: number }[] = [
    { key: 'docks', label: '月台', count: 2 },
    { key: 'forklifts', label: '叉车', count: 1 },
    { key: 'trucks', label: '卡车', count: 1 },
  ];

  return (
    <section
      data-panel="list"
      data-testid="list-panel"
      className="panel pointer-events-auto absolute right-4 bottom-4 flex h-[212px] w-[400px] flex-col"
    >
      <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
        <div className="flex items-center gap-1" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              data-testid={`tab-${t.key}`}
              onClick={() => setTab(t.key)}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                tab === t.key ? 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200' : 'text-slate-500 hover:bg-slate-50'
              }`}
            >
              {t.label} <span className="font-normal text-slate-400">{t.count}</span>
            </button>
          ))}
        </div>
        <span className="text-xs text-slate-400">{b.warehouse.name}</span>
      </div>
      <div className="thin-scroll flex-1 divide-y divide-slate-50 overflow-y-auto px-2 py-1">
        {rows.map((row) => {
          const selected = selectedId === row.id;
          return (
            <button
              key={row.id}
              type="button"
              data-testid={`row-${row.id}`}
              onClick={() => select(row.id, 'panel')}
              className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition ${
                selected ? 'bg-blue-50/70 ring-1 ring-inset ring-blue-200' : 'hover:bg-slate-50'
              }`}
            >
              <span className={`h-2 w-2 shrink-0 rounded-full ${selected ? 'bg-blue-600' : 'bg-slate-300'}`} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-slate-800">{row.title}</span>
                <span className="block truncate text-xs text-slate-500">{row.sub}</span>
              </span>
              <Pill tone={row.tone}>{row.status}</Pill>
            </button>
          );
        })}
      </div>
    </section>
  );
}
