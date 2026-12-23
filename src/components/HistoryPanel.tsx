import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { ApiError, api } from '../api/client';
import type { EventRecord, LedgerRecord, RunRecord } from '../api/types';
import type { EntityId } from '../domain/types';
import { EVENT_TYPE_LABEL, SITE_LETTER, entityName } from '../domain/labels';
import { Pill, type Tone } from './ui';

// 历史运行记录：从 SQLite 数据库读取每次演示运行、事件日志和库存流水。
// 用对话框展示，不占用场景周围的固定面板。

const RUN_STATUS: Record<RunRecord['status'], { label: string; tone: Tone }> = {
  running: { label: '运行中', tone: 'blue' },
  completed: { label: '已完成', tone: 'green' },
  reset: { label: '已重置', tone: 'gray' },
};

/** 列表最多显示的运行数 */
const LIST_LIMIT = 50;

function formatTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('zh-CN', { hour12: false });
}

function formatSeconds(ms: number): string {
  return `${ms / 1000} 秒`;
}

function palletCode(id: string): string {
  return entityName(id as EntityId);
}

/** 仓库简称：A 仓 / B 仓 / C 仓 */
function warehouseShort(id: string): string {
  return entityName(id as EntityId).slice(-3);
}

function eventLabel(type: string): string {
  return (EVENT_TYPE_LABEL as Record<string, string>)[type] ?? type;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.status === 0 ? '后端未连接，无法读取历史记录' : `读取失败：${error.message}`;
  }
  return '读取失败';
}

function ErrorBox({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      className="rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-800 ring-1 ring-inset ring-amber-200"
      data-testid="history-error"
    >
      <div>{message}</div>
      <button
        type="button"
        data-testid="history-retry"
        onClick={onRetry}
        className="mt-2 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-300 transition hover:bg-amber-100"
      >
        重试
      </button>
    </div>
  );
}

function RunRow({ run, selected, onSelect }: { run: RunRecord; selected: boolean; onSelect: () => void }) {
  const status = RUN_STATUS[run.status];
  return (
    <button
      type="button"
      data-testid={`history-run-${run.id}`}
      data-selected={selected ? 'true' : 'false'}
      onClick={onSelect}
      className={`block w-full rounded-xl px-3 py-2 text-left transition ${
        selected ? 'bg-blue-50/70 ring-1 ring-inset ring-blue-200' : 'hover:bg-slate-50'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-slate-800">运行 #{run.id}</span>
        <Pill tone={status.tone}>{status.label}</Pill>
      </div>
      <div className="mt-0.5 text-xs tabular-nums text-slate-500">{formatTime(run.startedAt)}</div>
      <div className="mt-0.5 text-xs text-slate-500">
        模拟 {formatSeconds(run.simTimeMs)} · 库存 {run.stockStart} → {run.stockEnd ?? '—'} · 事件 {run.eventCount}
      </div>
    </button>
  );
}

function Item({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <dt className="text-xs text-slate-400">{label}</dt>
      <dd className="font-medium tabular-nums text-slate-800">{value}</dd>
    </div>
  );
}

function SectionTitle({ children }: { children: string }) {
  return <h3 className="mt-5 mb-2 text-sm font-bold text-slate-900">{children}</h3>;
}

function RunDetail({
  run,
  detail,
  error,
  onRetry,
}: {
  run: RunRecord;
  detail: { events: EventRecord[]; ledger: LedgerRecord[] } | null;
  error: string | null;
  onRetry: () => void;
}) {
  const status = RUN_STATUS[run.status];
  return (
    <div>
      <div className="flex items-center gap-2">
        <span className="text-base font-bold text-slate-900" data-testid="history-detail-title">
          运行 #{run.id}
        </span>
        <Pill tone={status.tone}>{status.label}</Pill>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        <Item label="开始" value={formatTime(run.startedAt)} />
        <Item label="结束" value={formatTime(run.endedAt)} />
        <Item label="模拟时间" value={formatSeconds(run.simTimeMs)} />
        <Item label="起始库存" value={`${run.stockStart} 托`} />
        <Item label="结束库存" value={run.stockEnd === null ? '—' : `${run.stockEnd} 托`} />
        <Item label="事件数" value={run.eventCount} />
      </dl>

      {error ? (
        <div className="mt-4">
          <ErrorBox message={error} onRetry={onRetry} />
        </div>
      ) : detail === null ? (
        <div className="mt-4 text-sm text-slate-400">读取中…</div>
      ) : (
        <>
          <SectionTitle>库存流水</SectionTitle>
          {detail.ledger.length === 0 ? (
            <div className="text-sm text-slate-500">这次运行没有库存变动。</div>
          ) : (
            <table className="w-full text-sm" data-testid="history-ledger">
              <thead>
                <tr className="text-left text-xs text-slate-400">
                  <th className="py-1 font-normal">仓库</th>
                  <th className="py-1 font-normal">模拟时刻</th>
                  <th className="font-normal">入库单</th>
                  <th className="font-normal">托盘</th>
                  <th className="font-normal">库存变动</th>
                </tr>
              </thead>
              <tbody>
                {detail.ledger.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100" data-testid="history-ledger-row">
                    <td className="py-1.5">{warehouseShort(row.warehouseId)}</td>
                    <td className="py-1.5 tabular-nums">{formatSeconds(row.simTimeMs)}</td>
                    <td>{row.orderId}</td>
                    <td>{palletCode(row.palletId)}</td>
                    <td className="tabular-nums">
                      {row.stockBefore} → {row.stockAfter}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <SectionTitle>事件日志</SectionTitle>
          {detail.events.length === 0 ? (
            <div className="text-sm text-slate-500">这次运行没有事件记录。</div>
          ) : (
            <table className="w-full text-sm" data-testid="history-events">
              <thead>
                <tr className="text-left text-xs text-slate-400">
                  <th className="py-1 font-normal">序号</th>
                  <th className="font-normal">模拟时刻</th>
                  <th className="font-normal">仓库</th>
                  <th className="font-normal">事件</th>
                  <th className="font-normal">生效</th>
                  <th className="font-normal">说明</th>
                </tr>
              </thead>
              <tbody>
                {detail.events.map((event) => (
                  <tr key={event.id} className="border-t border-slate-100" data-testid="history-event-row">
                    <td className="py-1.5 tabular-nums text-slate-400">{event.seq}</td>
                    <td className="tabular-nums">{formatSeconds(event.simTimeMs)}</td>
                    <td>{event.siteId ? `${SITE_LETTER[event.siteId]} 仓` : '—'}</td>
                    <td>{eventLabel(event.type)}</td>
                    <td>{event.changed ? '是' : '否'}</td>
                    <td className="text-slate-500">{event.reason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}

function HistoryDialog({ onClose }: { onClose: () => void }) {
  const [runs, setRuns] = useState<RunRecord[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<{ events: EventRecord[]; ledger: LedgerRecord[] } | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const retry = useCallback(() => setReloadSeq((n) => n + 1), []);

  // 打开时把焦点移到关闭按钮；关闭后焦点还给之前的元素
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => {
      previous?.focus?.();
    };
  }, []);

  // 对话框打开期间接管键盘：Esc 关闭，Tab 在对话框内循环；
  // 按键不再传给全局快捷键（空格、R、Home、H、Esc），避免误触发演示控制
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;
      const focusable = [
        ...root.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'),
      ];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !root.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !root.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    const swallow = (event: globalThis.KeyboardEvent): void => {
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keydown', swallow, true);
    window.addEventListener('keyup', swallow, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keydown', swallow, true);
      window.removeEventListener('keyup', swallow, true);
    };
  }, [onClose]);

  // 运行列表
  useEffect(() => {
    let ignore = false;
    setRuns(null);
    setListError(null);
    api
      .listRuns(LIST_LIMIT)
      .then((res) => {
        if (ignore) return;
        setRuns(res.runs);
        setSelectedId((current) =>
          current !== null && res.runs.some((run) => run.id === current) ? current : (res.runs[0]?.id ?? null),
        );
      })
      .catch((error: unknown) => {
        if (!ignore) setListError(errorMessage(error));
      });
    return () => {
      ignore = true;
    };
  }, [reloadSeq]);

  // 选中运行的事件日志和库存流水
  useEffect(() => {
    if (selectedId === null) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    let ignore = false;
    setDetail(null);
    setDetailError(null);
    Promise.all([api.getRunEvents(selectedId), api.getRunLedger(selectedId)])
      .then(([events, ledger]) => {
        if (!ignore) setDetail({ events: events.events, ledger: ledger.ledger });
      })
      .catch((error: unknown) => {
        if (!ignore) setDetailError(errorMessage(error));
      });
    return () => {
      ignore = true;
    };
  }, [selectedId, reloadSeq]);

  const selected = runs?.find((run) => run.id === selectedId) ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-6"
      data-testid="history-backdrop"
      onMouseDown={(event: MouseEvent<HTMLDivElement>) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="history-title"
        data-testid="history-dialog"
        className="panel flex h-[min(640px,100%)] w-[min(1040px,100%)] flex-col overflow-hidden"
        // 对话框用不透明底色：半透明的面板底色会让背后的场景透出来，影响文字清晰度
        style={{ backgroundColor: '#ffffff' }}
      >
        <div className="flex items-center justify-between gap-4 border-b border-slate-100 px-4 py-3">
          <div className="min-w-0">
            <div id="history-title" className="text-base font-bold text-slate-900">
              历史运行记录
            </div>
            <div className="truncate text-xs text-slate-400">来自 SQLite 数据库：每次演示的运行、事件日志和库存流水</div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              data-testid="history-refresh"
              onClick={retry}
              className="h-8 rounded-lg border border-slate-200 px-3 text-sm text-slate-600 transition hover:bg-slate-50"
            >
              刷新
            </button>
            <button
              ref={closeRef}
              type="button"
              data-testid="history-close"
              onClick={onClose}
              className="h-8 rounded-lg border border-slate-200 px-3 text-sm text-slate-600 transition hover:bg-slate-50"
            >
              关闭
            </button>
          </div>
        </div>

        <div className="flex min-h-0 flex-1">
          <div className="thin-scroll w-[320px] shrink-0 overflow-y-auto border-r border-slate-100 p-2" data-testid="history-runs">
            {listError ? (
              <ErrorBox message={listError} onRetry={retry} />
            ) : runs === null ? (
              <div className="p-3 text-sm text-slate-400">读取中…</div>
            ) : runs.length === 0 ? (
              <div className="p-3 text-sm text-slate-500">
                数据库里还没有运行记录。点击「开始演示」跑一轮后，这里会出现记录。
              </div>
            ) : (
              runs.map((run) => (
                <RunRow key={run.id} run={run} selected={run.id === selectedId} onSelect={() => setSelectedId(run.id)} />
              ))
            )}
          </div>

          <div className="thin-scroll min-w-0 flex-1 overflow-y-auto p-4" data-testid="history-detail">
            {selected === null ? (
              <div className="text-sm text-slate-500">{runs !== null && runs.length > 0 ? '在左侧选择一次运行。' : ''}</div>
            ) : (
              <RunDetail run={selected} detail={detail} error={detailError} onRetry={retry} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** 顶栏的「历史记录」按钮和对话框 */
export function HistoryPanel() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button
        type="button"
        data-testid="btn-history"
        title="查看数据库中的历史运行"
        onClick={() => setOpen(true)}
        className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
      >
        历史记录
      </button>
      {/* 渲染到 body：对话框不放在顶栏的层叠上下文里，遮罩才能覆盖整个视口 */}
      {open && createPortal(<HistoryDialog onClose={close} />, document.body)}
    </>
  );
}
