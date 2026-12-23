import type { ReactNode } from 'react';
import type {
  DemoStatus,
  DockStatus,
  ForkliftStatus,
  OrderStatus,
  PalletLocation,
  TruckStatus,
} from '../domain/types';

export type Tone = 'green' | 'blue' | 'amber' | 'gray' | 'red';

const TONE_CLASS: Record<Tone, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  blue: 'bg-blue-50 text-blue-700 ring-blue-200',
  amber: 'bg-amber-50 text-amber-700 ring-amber-200',
  gray: 'bg-slate-100 text-slate-600 ring-slate-200',
  red: 'bg-rose-50 text-rose-700 ring-rose-200',
};

export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${TONE_CLASS[tone]}`}>
      {children}
    </span>
  );
}

export const DOCK_TONE: Record<DockStatus, Tone> = { free: 'gray', reserved: 'amber', occupied: 'blue' };
export const TRUCK_TONE: Record<TruckStatus, Tone> = {
  scheduled: 'gray',
  arriving: 'blue',
  queued: 'amber',
  entering: 'blue',
  reversing: 'blue',
  unloading: 'green',
  unloaded: 'green',
  leaving: 'amber',
  departed: 'gray',
};
export const FORKLIFT_TONE: Record<ForkliftStatus, Tone> = { standby: 'gray', going: 'blue', carrying: 'green', returning: 'amber' };
export const ORDER_TONE: Record<OrderStatus, Tone> = { pending: 'gray', receiving: 'blue', completed: 'green' };
/** 托盘色调：车厢内灰色，货叉上蓝色，收货位绿色 */
export function palletTone(location: PalletLocation): Tone {
  if (location === 'truck') return 'gray';
  if (location === 'fork') return 'blue';
  return 'green';
}
export const DEMO_TONE: Record<DemoStatus, Tone> = { idle: 'gray', running: 'green', paused: 'amber', ended: 'blue' };

/** 详情字段行：标签在左，取值在右；空值显示「—」 */
export function Field({ label, value, testId }: { label: string; value: ReactNode; testId?: string }) {
  const empty = value === null || value === undefined || value === '';
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <span className="shrink-0 text-slate-500">{label}</span>
      <span className="min-w-0 text-right font-medium text-slate-800" data-testid={testId}>
        {empty ? '—' : value}
      </span>
    </div>
  );
}

export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M16 3 28 9.5v13L16 29 4 22.5v-13z" fill="#2563eb" />
      <path d="M16 16 28 9.5M16 16 4 9.5M16 16v13" stroke="#fff" strokeWidth="1.6" fill="none" />
    </svg>
  );
}

export function IconButton({
  title,
  onClick,
  testId,
  children,
}: {
  title: string;
  onClick: () => void;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      data-testid={testId}
      onClick={onClick}
      className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition hover:bg-blue-50 hover:text-blue-600 active:scale-95"
    >
      {children}
    </button>
  );
}
