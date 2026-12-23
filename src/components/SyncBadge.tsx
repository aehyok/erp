import { useSyncStore, type SyncStatus } from '../api/sync';
import { Pill, type Tone } from './ui';

// 数据同步状态：是否已写入数据库。

type VisibleStatus = Exclude<SyncStatus, 'off'>;

const LABEL: Record<VisibleStatus, string> = {
  connecting: '连接后端…',
  online: '已写入数据库',
  offline: '仅本地模拟',
  error: '同步失败',
};

const TONE: Record<VisibleStatus, Tone> = {
  connecting: 'gray',
  online: 'green',
  offline: 'amber',
  error: 'red',
};

const TITLE: Record<VisibleStatus, string> = {
  connecting: '正在连接后端接口',
  online: '业务事件已写入 SQLite 数据库',
  offline: '后端未连接：演示照常运行，数据不写入数据库',
  error: '事件上报失败：数据未完整写入数据库',
};

export function SyncBadge() {
  const enabled = useSyncStore((s) => s.enabled);
  const status = useSyncStore((s) => s.status);
  const runId = useSyncStore((s) => s.runId);
  const lastError = useSyncStore((s) => s.lastError);
  if (!enabled || status === 'off') return null;
  return (
    <span title={lastError ? `${TITLE[status]}：${lastError}` : TITLE[status]} data-testid="sync-status" data-status={status}>
      <Pill tone={TONE[status]}>
        {LABEL[status]}
        {status === 'online' && runId !== null ? ` #${runId}` : ''}
      </Pill>
    </span>
  );
}
