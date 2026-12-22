import {
  carriedPallet,
  dockCurrentOrder,
  dockCurrentVehicle,
  forkliftTask,
  occupiedDocks,
  onboardCount,
  onboardPallets,
  receivedCount,
  remainingSeconds,
  stock,
  todayInbound,
  vehiclesOnSite,
} from '../domain/inbound';
import {
  DOCK_STATUS_LABEL,
  ENTITY_NAME,
  ENTITY_TYPE_LABEL,
  FORKLIFT_STATUS_LABEL,
  ORDER_STATUS_LABEL,
  PALLET_INBOUND_STATUS_LABEL,
  PALLET_LOCATION_LABEL,
  TRUCK_STATUS_LABEL,
} from '../domain/labels';
import type { BusinessState, EntityId, PalletId } from '../domain/types';
import { truckMotionAt } from '../simulation/routes';
import { useSimStore } from '../stores/simStore';
import { DOCK_TONE, Field, FORKLIFT_TONE, PALLET_TONE, Pill, TRUCK_TONE, type Tone } from './ui';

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

function WarehouseDetail({ b }: { b: BusinessState }) {
  return (
    <>
      <Field label="名称" value={b.warehouse.name} testId="detail-name" />
      <Field label="编号" value={b.warehouse.code} testId="detail-code" />
      <Field label="运行状态" value={<Pill tone="green">运行中</Pill>} testId="detail-operating" />
      <Field label="库存（托）" value={stock(b)} testId="detail-stock" />
      <Field label="在场车辆" value={vehiclesOnSite(b)} testId="detail-vehicles" />
      <Field label="月台占用" value={`${occupiedDocks(b)} / 2`} testId="detail-docks" />
      <Field label="今日入库托数" value={todayInbound(b)} testId="detail-today" />
    </>
  );
}

function DockDetail({ b, id }: { b: BusinessState; id: EntityId }) {
  const dock = b.docks[id as 'dock-1' | 'dock-2'];
  return (
    <>
      <Field label="编号" value={`${dock.number} 号月台`} testId="detail-number" />
      <Field
        label="状态"
        value={<Pill tone={DOCK_TONE[dock.status]}>{DOCK_STATUS_LABEL[dock.status]}</Pill>}
        testId="detail-status"
      />
      <Field label="当前车辆" value={dockCurrentVehicle(b, dock.id)} testId="detail-vehicle" />
      <Field label="当前入库单" value={dockCurrentOrder(b, dock.id)} testId="detail-order" />
    </>
  );
}

function TruckDetail({ b, simTimeMs }: { b: BusinessState; simTimeMs: number }) {
  const departed = b.truck.status === 'departed';
  const speedKmh = departed ? 0 : Math.round(truckMotionAt(simTimeMs).speed * 3.6);
  const onboard = onboardPallets(b);
  return (
    <>
      <Field label="车辆编号" value={b.truck.code} testId="detail-code" />
      <Field label="承运商" value={b.truck.carrier} testId="detail-carrier" />
      <Field label="司机" value={b.truck.driver} testId="detail-driver" />
      <Field
        label="作业状态"
        value={<Pill tone={TRUCK_TONE[b.truck.status]}>{TRUCK_STATUS_LABEL[b.truck.status]}</Pill>}
        testId="detail-status"
      />
      <Field label="入库单号" value={b.truck.orderId} testId="detail-order" />
      <Field label="目标月台" value="1 号月台" testId="detail-target-dock" />
      <Field label="速度" value={`${speedKmh} km/h`} testId="detail-speed" />
      <Field label="车上托数 / 总托数" value={`${onboardCount(b)} / ${b.order.totalPallets}`} testId="detail-onboard" />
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
      <Field label="预计剩余时间" value={`${remainingSeconds(simTimeMs)} 秒`} testId="detail-eta" />
      {departed && (
        <div
          className="mt-2 rounded-xl bg-emerald-50/80 px-3 py-2 text-xs text-emerald-800 ring-1 ring-inset ring-emerald-200"
          data-testid="detail-completion-record"
        >
          <div className="font-semibold">完成记录</div>
          <div className="mt-0.5">
            入库单 {b.order.id} · {ORDER_STATUS_LABEL[b.order.status]} · 已收 {receivedCount(b)}/{b.order.totalPallets} 托
          </div>
        </div>
      )}
    </>
  );
}

function ForkliftDetail({ b }: { b: BusinessState }) {
  const carried = carriedPallet(b);
  return (
    <>
      <Field label="编号" value={b.forklift.code} testId="detail-code" />
      <Field label="司机" value={b.forklift.driver} testId="detail-driver" />
      <Field
        label="状态"
        value={<Pill tone={FORKLIFT_TONE[b.forklift.status]}>{FORKLIFT_STATUS_LABEL[b.forklift.status]}</Pill>}
        testId="detail-status"
      />
      <Field label="当前任务" value={forkliftTask(b)} testId="detail-task" />
      <Field
        label="载货托盘"
        value={carried ? <PalletChip id={carried.id} code={carried.code} testId={`forklift-${carried.id}`} /> : null}
        testId="detail-carried"
      />
    </>
  );
}

function PalletDetail({ b, id }: { b: BusinessState; id: EntityId }) {
  const pallet = b.pallets[id as PalletId];
  return (
    <>
      <Field label="托盘号" value={pallet.code} testId="detail-code" />
      <Field label="所属入库单" value={pallet.orderId} testId="detail-order" />
      <Field label="货品" value={pallet.goods} testId="detail-goods" />
      <Field label="数量" value={`${pallet.boxes} 箱`} testId="detail-boxes" />
      <Field label="重量" value={`${pallet.weightKg} kg`} testId="detail-weight" />
      <Field label="当前位置" value={PALLET_LOCATION_LABEL[pallet.location]} testId="detail-location" />
      <Field
        label="入库状态"
        value={<Pill tone={PALLET_TONE[pallet.location]}>{PALLET_INBOUND_STATUS_LABEL[pallet.location]}</Pill>}
        testId="detail-inbound-status"
      />
    </>
  );
}

export function DetailPanel() {
  const id = useSimStore((s) => s.selectedId);
  const b = useSimStore((s) => s.business);
  const simTimeMs = useSimStore((s) => s.simTimeMs);

  let headTone: Tone = 'blue';
  if (id === 'warehouse') headTone = 'green';
  else if (id === 'dock-1' || id === 'dock-2') headTone = DOCK_TONE[b.docks[id].status];
  else if (id === 'truck-1') headTone = TRUCK_TONE[b.truck.status];
  else if (id === 'forklift-1') headTone = FORKLIFT_TONE[b.forklift.status];
  else headTone = PALLET_TONE[b.pallets[id].location];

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
            {ENTITY_TYPE_LABEL[id]}
          </div>
          <div className="truncate text-base font-bold text-slate-900" data-testid="detail-title">
            {ENTITY_NAME[id]}
          </div>
        </div>
        <Pill tone={headTone}>
          <span data-testid="detail-head-status">
            {id === 'warehouse'
              ? '运行中'
              : id === 'dock-1' || id === 'dock-2'
                ? DOCK_STATUS_LABEL[b.docks[id].status]
                : id === 'truck-1'
                  ? TRUCK_STATUS_LABEL[b.truck.status]
                  : id === 'forklift-1'
                    ? FORKLIFT_STATUS_LABEL[b.forklift.status]
                    : PALLET_INBOUND_STATUS_LABEL[b.pallets[id].location]}
          </span>
        </Pill>
      </div>
      <div className="thin-scroll divide-y divide-slate-50 overflow-y-auto px-4 py-1.5">
        {id === 'warehouse' && <WarehouseDetail b={b} />}
        {(id === 'dock-1' || id === 'dock-2') && <DockDetail b={b} id={id} />}
        {id === 'truck-1' && <TruckDetail b={b} simTimeMs={simTimeMs} />}
        {id === 'forklift-1' && <ForkliftDetail b={b} />}
        {(id === 'pallet-1' || id === 'pallet-2') && <PalletDetail b={b} id={id} />}
      </div>
    </aside>
  );
}
