import {
  carriedPallet,
  dockCurrentOrder,
  dockCurrentVehicle,
  forkliftTask,
  isTruckVisible,
  occupiedDocks,
  onboardCount,
  onboardPallets,
  receivedCount,
  receivedTotal,
  stock,
  stockTotal,
  todayInbound,
  truckOfOrder,
  vehiclesOnSite,
} from '../domain/inbound';
import {
  DOCK_STATUS_LABEL,
  FORKLIFT_STATUS_LABEL,
  ORDER_STATUS_LABEL,
  SITE_LETTER,
  TRUCK_STATUS_LABEL,
  entityName,
  entityTypeLabel,
  palletInboundStatusLabel,
  palletLocationLabel,
} from '../domain/labels';
import {
  CAMPUS_ID,
  SITE_IDS,
  entityKind,
  siteOf,
  warehouseId,
  type BusinessState,
  type DockId,
  type PalletId,
  type SiteId,
  type SiteState,
  type TruckId,
} from '../domain/types';
import { remainingSeconds, truckMotionAt } from '../simulation/routes';
import { useSimStore } from '../stores/simStore';
import { DOCK_TONE, Field, FORKLIFT_TONE, Pill, TRUCK_TONE, palletTone, type Tone } from './ui';

function PalletChip({ id, code, testId }: { id: PalletId; code: string; testId: string }) {
  const select = useSimStore((s) => s.select);
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={() => select(id, 'panel')}
      className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700 ring-1 ring-inset ring-blue-200 transition hover:bg-blue-100"
    >
      {code}
    </button>
  );
}

/** 托盘所在位置的文字：车厢编号 / 货叉编号 / 收货位 */
function locationText(site: SiteState, palletId: PalletId): string {
  const pallet = site.pallets[palletId];
  const truck = site.trucks[truckOfOrder(site, pallet.orderId)];
  return palletLocationLabel(pallet.location, truck.code, site.forklift.code);
}

/** 园区：合计指标和每座仓库一行 */
function CampusDetail({ b }: { b: BusinessState }) {
  const select = useSimStore((s) => s.select);
  return (
    <>
      <Field label="名称" value={entityName(CAMPUS_ID)} testId="detail-name" />
      <Field label="仓库数" value={`${SITE_IDS.length} 座`} testId="detail-sites" />
      <Field label="库存（托）" value={stockTotal(b)} testId="detail-stock" />
      <Field label="在场车辆" value={vehiclesOnSite(b)} testId="detail-vehicles" />
      <Field label="月台占用" value={`${occupiedDocks(b)} / ${SITE_IDS.length * 2}`} testId="detail-docks" />
      <Field label="今日入库托数" value={todayInbound(b)} testId="detail-today" />
      <div className="py-1.5" data-testid="detail-site-table">
        <div className="mb-1 grid grid-cols-5 gap-2 text-xs text-slate-400">
          <span>仓库</span>
          <span className="text-right">库存</span>
          <span className="text-right">车辆</span>
          <span className="text-right">月台</span>
          <span className="text-right">今日</span>
        </div>
        {SITE_IDS.map((siteId) => {
          const site = b.sites[siteId];
          const vehicles = Object.values(site.trucks).filter((t) => isTruckVisible(t.status)).length;
          const docks = Object.values(site.docks).filter((d) => d.status === 'occupied').length;
          return (
            <button
              key={siteId}
              type="button"
              data-testid={`detail-site-${siteId}`}
              onClick={() => select(warehouseId(siteId), 'panel')}
              className="grid w-full grid-cols-5 gap-2 rounded-lg px-1 py-1 text-left text-sm tabular-nums text-slate-700 transition hover:bg-blue-50"
            >
              <span className="font-semibold text-slate-800">{SITE_LETTER[siteId]} 仓</span>
              <span className="text-right">{stock(site)}</span>
              <span className="text-right">{vehicles}</span>
              <span className="text-right">{docks}/2</span>
              <span className="text-right">{receivedTotal(site)}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

function WarehouseDetail({ site }: { site: SiteState }) {
  const vehicles = Object.values(site.trucks).filter((t) => isTruckVisible(t.status)).length;
  const docks = Object.values(site.docks).filter((d) => d.status === 'occupied').length;
  return (
    <>
      <Field label="名称" value={site.warehouse.name} testId="detail-name" />
      <Field label="编号" value={site.warehouse.code} testId="detail-code" />
      <Field label="运行状态" value={<Pill tone="green">运行中</Pill>} testId="detail-operating" />
      <Field label="库存（托）" value={stock(site)} testId="detail-stock" />
      <Field label="在场车辆" value={vehicles} testId="detail-vehicles" />
      <Field label="月台占用" value={`${docks} / 2`} testId="detail-docks" />
      <Field label="今日入库托数" value={receivedTotal(site)} testId="detail-today" />
    </>
  );
}

function DockDetail({ site, id }: { site: SiteState; id: DockId }) {
  const dock = site.docks[id];
  return (
    <>
      <Field label="编号" value={entityName(id)} testId="detail-number" />
      <Field
        label="状态"
        value={<Pill tone={DOCK_TONE[dock.status]}>{DOCK_STATUS_LABEL[dock.status]}</Pill>}
        testId="detail-status"
      />
      <Field label="当前车辆" value={dockCurrentVehicle(site, id)} testId="detail-vehicle" />
      <Field label="当前入库单" value={dockCurrentOrder(site, id)} testId="detail-order" />
    </>
  );
}

function TruckDetail({ site, id, simTimeMs }: { site: SiteState; id: TruckId; simTimeMs: number }) {
  const truck = site.trucks[id];
  const order = site.orders[truck.orderId];
  const departed = truck.status === 'departed';
  const speedKmh = departed || truck.status === 'scheduled' ? 0 : Math.round(truckMotionAt(id, simTimeMs).speed * 3.6);
  const onboard = onboardPallets(site, id);
  return (
    <>
      <Field label="车辆编号" value={truck.code} testId="detail-code" />
      <Field label="承运商" value={truck.carrier} testId="detail-carrier" />
      <Field label="司机" value={truck.driver} testId="detail-driver" />
      <Field
        label="作业状态"
        value={<Pill tone={TRUCK_TONE[truck.status]}>{TRUCK_STATUS_LABEL[truck.status]}</Pill>}
        testId="detail-status"
      />
      <Field label="入库单号" value={truck.orderId} testId="detail-order" />
      <Field label="目标月台" value={entityName(truck.targetDockId)} testId="detail-target-dock" />
      <Field label="速度" value={`${speedKmh} km/h`} testId="detail-speed" />
      <Field label="车上托数 / 总托数" value={`${onboardCount(site, id)} / ${order.totalPallets}`} testId="detail-onboard" />
      <Field
        label="车上托盘"
        value={
          onboard.length > 0 ? (
            <span className="inline-flex flex-wrap justify-end gap-1">
              {onboard.map((p) => (
                <PalletChip key={p.id} id={p.id} code={p.code} testId={`truck-${p.id}`} />
              ))}
            </span>
          ) : null
        }
        testId="detail-onboard-pallets"
      />
      <Field label="预计剩余时间" value={`${remainingSeconds(id, simTimeMs)} 秒`} testId="detail-eta" />
      {departed && (
        <div
          className="mt-2 rounded-xl bg-emerald-50/80 px-3 py-2 text-xs text-emerald-800 ring-1 ring-inset ring-emerald-200"
          data-testid="detail-completion-record"
        >
          <div className="font-semibold">完成记录</div>
          <div className="mt-0.5">
            入库单 {order.id} · {ORDER_STATUS_LABEL[order.status]} · 已收 {receivedCount(order)}/{order.totalPallets} 托
          </div>
        </div>
      )}
    </>
  );
}

function ForkliftDetail({ site }: { site: SiteState }) {
  const carried = carriedPallet(site);
  return (
    <>
      <Field label="编号" value={site.forklift.code} testId="detail-code" />
      <Field label="司机" value={site.forklift.driver} testId="detail-driver" />
      <Field
        label="状态"
        value={<Pill tone={FORKLIFT_TONE[site.forklift.status]}>{FORKLIFT_STATUS_LABEL[site.forklift.status]}</Pill>}
        testId="detail-status"
      />
      <Field label="当前任务" value={forkliftTask(site)} testId="detail-task" />
      <Field
        label="载货托盘"
        value={carried ? <PalletChip id={carried.id} code={carried.code} testId={`forklift-${carried.id}`} /> : null}
        testId="detail-carried"
      />
    </>
  );
}

function PalletDetail({ site, id }: { site: SiteState; id: PalletId }) {
  const pallet = site.pallets[id];
  return (
    <>
      <Field label="托盘号" value={pallet.code} testId="detail-code" />
      <Field label="所属入库单" value={pallet.orderId} testId="detail-order" />
      <Field label="货品" value={pallet.goods} testId="detail-goods" />
      <Field label="数量" value={`${pallet.boxes} 箱`} testId="detail-boxes" />
      <Field label="重量" value={`${pallet.weightKg} kg`} testId="detail-weight" />
      <Field label="当前位置" value={locationText(site, id)} testId="detail-location" />
      <Field
        label="入库状态"
        value={<Pill tone={palletTone(pallet.location)}>{palletInboundStatusLabel(pallet.location)}</Pill>}
        testId="detail-inbound-status"
      />
    </>
  );
}

export function DetailPanel() {
  const id = useSimStore((s) => s.selectedId);
  const b = useSimStore((s) => s.business);
  const simTimeMs = useSimStore((s) => s.simTimeMs);

  const kind = entityKind(id);
  const siteId = siteOf(id) as SiteId | null;
  const site = siteId ? b.sites[siteId] : null;

  let headTone: Tone = 'blue';
  let headStatus = '';
  if (kind === 'campus') {
    headTone = 'green';
    headStatus = '运行中';
  } else if (site) {
    if (kind === 'warehouse') {
      headTone = 'green';
      headStatus = '运行中';
    } else if (kind === 'dock') {
      const dock = site.docks[id as DockId];
      headTone = DOCK_TONE[dock.status];
      headStatus = DOCK_STATUS_LABEL[dock.status];
    } else if (kind === 'truck') {
      const truck = site.trucks[id as TruckId];
      headTone = TRUCK_TONE[truck.status];
      headStatus = TRUCK_STATUS_LABEL[truck.status];
    } else if (kind === 'forklift') {
      headTone = FORKLIFT_TONE[site.forklift.status];
      headStatus = FORKLIFT_STATUS_LABEL[site.forklift.status];
    } else {
      const pallet = site.pallets[id as PalletId];
      headTone = palletTone(pallet.location);
      headStatus = palletInboundStatusLabel(pallet.location);
    }
  }

  return (
    <aside
      data-panel="detail"
      data-testid="detail-panel"
      className="panel pointer-events-auto absolute top-[68px] right-4 flex max-h-[calc(100vh-300px)] w-[356px] flex-col"
    >
      <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z" />
            <path d="M12 12 20 7.5M12 12 4 7.5M12 12v9" />
          </svg>
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs text-slate-400" data-testid="detail-type">
            {entityTypeLabel(id)}
          </div>
          <div className="truncate text-base font-bold text-slate-900" data-testid="detail-title">
            {entityName(id)}
          </div>
        </div>
        <Pill tone={headTone}>
          <span data-testid="detail-head-status">{headStatus}</span>
        </Pill>
      </div>
      <div className="thin-scroll divide-y divide-slate-50 overflow-y-auto px-4 py-1.5">
        {kind === 'campus' && <CampusDetail b={b} />}
        {site && kind === 'warehouse' && <WarehouseDetail site={site} />}
        {site && kind === 'dock' && <DockDetail site={site} id={id as DockId} />}
        {site && kind === 'truck' && <TruckDetail site={site} id={id as TruckId} simTimeMs={simTimeMs} />}
        {site && kind === 'forklift' && <ForkliftDetail site={site} />}
        {site && kind === 'pallet' && <PalletDetail site={site} id={id as PalletId} />}
      </div>
    </aside>
  );
}
