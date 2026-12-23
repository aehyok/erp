import { useUiStore } from '../stores/uiStore';
import { IconButton } from './ui';

export function CameraToolbar() {
  const send = useUiStore((s) => s.send);
  return (
    <div
      data-testid="camera-toolbar"
      className="panel pointer-events-auto absolute top-[68px] right-[384px] flex flex-col gap-0.5 p-1"
    >
      <IconButton title="放大" testId="cam-zoom-in" onClick={() => send('zoom-in')}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </IconButton>
      <IconButton title="缩小" testId="cam-zoom-out" onClick={() => send('zoom-out')}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M5 12h14" />
        </svg>
      </IconButton>
      <IconButton title="向左旋转" testId="cam-rotate-left" onClick={() => send('rotate-left')}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M4 12a8 8 0 1 0 2.6-5.9" />
          <path d="M4 4v5h5" />
        </svg>
      </IconButton>
      <IconButton title="向右旋转" testId="cam-rotate-right" onClick={() => send('rotate-right')}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M20 12a8 8 0 1 1-2.6-5.9" />
          <path d="M20 4v5h-5" />
        </svg>
      </IconButton>
      <div className="my-0.5 h-px bg-slate-100" />
      <IconButton title="回到全景（Home）" testId="cam-overview" onClick={() => send('overview')}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z" />
        </svg>
      </IconButton>
    </div>
  );
}
