import { useState } from 'react';
import { dockCurrentVehicle, forkliftTask, onboardCount } from '../domain/inbound';
import { DOCK_STATUS_LABEL, FORKLIFT_STATUS_LABEL, TRUCK_STATUS_LABEL, entityName } from '../domain/labels';
import { SITE_IDS, dockIds, truckIds, type BusinessState, type EntityId } from '../domain/types';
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
  return SITE_IDS.flatMap((siteId) =>
    dockIds(siteId).map((id) => {
      const site = b.sites[siteId];
      const dock = site.docks[id];
      const vehicle = dockCurrentVehicle(site, id);
      return {
        id,
        title: entityName(id),
        sub: vehicle ? `${vehicle}${dock.orderId ? ` · ${dock.orderId}` : ''}` : '无车辆',
        status: DOCK_STATUS_LABEL[dock.status],
        tone: DOCK_TONE[dock.status],
      };
    }),
  );
}

function forkliftRows(b: BusinessState): Row[] {
  return SITE_IDS.map((siteId) => {
    const site = b.sites[siteId];
    const task = forkliftTask(site);
    return {
      id: site.forklift.id,
      title: site.forklift.code,
      sub: `${site.forklift.driver}${task ? ` · ${task}` : ''}`,
      status: FORKLIFT_STATUS_LABEL[site.forklift.status],
      tone: FORKLIFT_TONE[site.forklift.status],
    };
  });
}

function truckRows(b: BusinessState): Row[] {
  return SITE_IDS.flatMap((siteId) => {
    const site = b.sites[siteId];
    return truckIds(siteId).map((id) => {
      const truck = site.trucks[id];
      const order = site.orders[truck.orderId];
      return {
        id,
        title: truck.code,
        sub: `${truck.carrier} · 车上 ${onboardCount(site, id)}/${order.totalPallets}`,
        status: TRUCK_STATUS_LABEL[truck.status],
        tone: TRUCK_TONE[truck.status],
      };
    });
  });
}

/** 三座仓库的月台、叉车和卡车列表 */
export function ListPanel() {
  const [tab, setTab] = useState<TabKey>('trucks');
  const b = useSimStore((s) => s.business);
  const selectedId = useSimStore((s) => s.selectedId);
  const select = useSimStore((s) => s.select);

  const rows = tab === 'docks' ? dockRows(b) : tab === 'forklifts' ? forkliftRows(b) : truckRows(b);
  const tabs: { key: TabKey; label: string; count: number }[] = [
    { key: 'trucks', label: '卡车', count: SITE_IDS.length * 3 },
    { key: 'docks', label: '月台', count: SITE_IDS.length * 2 },
    { key: 'forklifts', label: '叉车', count: SITE_IDS.length },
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
        <span className="text-xs text-slate-400">三座仓库</span>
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
