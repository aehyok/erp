import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiHandler, parseRequestUrl } from './api';
import { openDatabase } from './db';
import { WarehouseRepository } from './repository';

// 生产服务：同一个进程提供 /api 接口和 dist/ 静态页面。
// 用法：pnpm build && pnpm start   （PORT、HOST、DB_PATH 可用环境变量覆盖）

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DIST = join(ROOT, 'dist');
const PORT = Number(process.env.PORT ?? 4173);
const HOST = process.env.HOST ?? '127.0.0.1';
const DB_PATH = process.env.DB_PATH ?? join(ROOT, 'data', 'warehouse.db');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

/** 解码后的请求路径；地址或百分号编码无效时返回 null */
function requestPath(raw: string | undefined): string | null {
  const url = parseRequestUrl(raw);
  if (!url) return null;
  try {
    return decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
}

const db = openDatabase(DB_PATH);
const api = createApiHandler(new WarehouseRepository(db));

const server = createServer((req, res) => {
  void (async () => {
    if (await api(req, res)) return;

    const method = (req.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end();
      return;
    }

    if (!existsSync(join(DIST, 'index.html'))) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('没有找到构建产物，请先运行 pnpm build');
      return;
    }

    const pathname = requestPath(req.url);
    if (pathname === null) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }
    const candidate = resolve(DIST, `.${pathname}`);
    // 禁止越出 dist 目录
    const inside = candidate === DIST || candidate.startsWith(DIST + sep);
    let file = inside && existsSync(candidate) && statSync(candidate).isFile() ? candidate : null;
    // 没有扩展名的路径按单页应用处理，回到 index.html
    if (!file && extname(pathname) === '') file = join(DIST, 'index.html');
    if (!file) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const size = statSync(file).size;
    const isHashed = file.includes(`${sep}assets${sep}`);
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': size,
      'Cache-Control': isHashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (method === 'HEAD') res.end();
    else createReadStream(file).pipe(res);
  })().catch((error: unknown) => {
    console.error('[server] 未处理的错误', error);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  });
});

server.listen(PORT, HOST, () => {
  console.log(`仓储看板服务已启动：http://${HOST}:${PORT}/`);
  console.log(`接口：http://${HOST}:${PORT}/api/health`);
  console.log(`数据库：${DB_PATH}`);
});

function shutdown(): void {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  // 兜底：连接迟迟不关闭时强制退出
  setTimeout(() => {
    db.close();
    process.exit(0);
  }, 3000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
