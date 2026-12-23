import type { DemoStatus } from '../domain/types';

// 演示主按钮在各状态下的动作和文案。顶栏按钮和空格快捷键共用这一份。

export interface DemoActions {
  startDemo: () => void;
  pauseDemo: () => void;
  resumeDemo: () => void;
  resetDemo: () => void;
}

export interface PrimaryAction {
  label: string;
  title: string;
  run: () => void;
}

/** 演示控制：各状态只提供合法操作 */
export function primaryAction(status: DemoStatus, actions: DemoActions): PrimaryAction {
  switch (status) {
    case 'idle':
      return { label: '开始演示', title: '开始演示（空格）', run: actions.startDemo };
    case 'running':
      return { label: '暂停', title: '暂停（空格）', run: actions.pauseDemo };
    case 'paused':
      return { label: '继续', title: '继续（空格）', run: actions.resumeDemo };
    case 'ended':
      // 重新演示等于先重置再开始
      return {
        label: '重新演示',
        title: '重新演示（空格）',
        run: () => {
          actions.resetDemo();
          actions.startDemo();
        },
      };
  }
}
