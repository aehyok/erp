import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';

// 在应用根节点启用 StrictMode：开发环境下场景 Effect 会经历「初始化 → 清理 → 再初始化」
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
