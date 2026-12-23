import { useEffect } from 'react';
import { simStore } from '../stores/simStore';
import { uiStore } from '../stores/uiStore';
import { CAMPUS_ID } from '../domain/types';
import { primaryAction } from './demoControl';

// 键盘快捷键：空格触发主按钮动作，R 重置，Home 或 H 回到全景，Esc 等同点击空白。

function isEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  return el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
}

function isSpace(key: string): boolean {
  return key === ' ' || key === 'Spacebar';
}

export function useKeyboardShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      // 带 Ctrl / Alt / Meta 时不响应
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (isEditable(e.target)) return;
      const key = e.key;
      if (isSpace(key)) {
        // 阻止当前聚焦按钮的默认点击：空格只触发主按钮动作
        e.preventDefault();
        if (e.repeat) return;
        const s = simStore.getState();
        primaryAction(s.demoStatus, s).run();
        return;
      }
      if (e.repeat) return;
      if (key === 'r' || key === 'R') {
        e.preventDefault();
        simStore.getState().resetDemo();
      } else if (key === 'Home' || key === 'h' || key === 'H') {
        e.preventDefault();
        uiStore.getState().send('overview');
      } else if (key === 'Escape') {
        // 等同点击空白：恢复园区详情，取消过渡并退出跟随，镜头留在原处
        e.preventDefault();
        simStore.getState().select(CAMPUS_ID, 'blank');
      }
    };
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      // 松开空格时同样不触发聚焦按钮的点击
      if (isSpace(e.key)) e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);
}
