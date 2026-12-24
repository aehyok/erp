import type { IncomingMessage, ServerResponse } from 'node:http';
import { occupiedDocks, stockTotal, todayInbound, vehiclesOnSite } from '../src/domain/inbound.ts';
import { RepositoryError, type IncomingEvent, WarehouseRepository } from './repository.ts';

// REST 接口。只处理 /api 下的请求，其余交给静态页面服务。

/** 请求体上限：256 KB */
export const MAX_BODY_BYTES = 256 * 1024;
/** 一次最多上报的事件数 */
export const MAX_BATCH_EVENTS = 100;

export type ApiHandler = (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(text);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, '请求体过大');
    chunks.push(buf);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new HttpError(400, '请求体不是有效的 JSON');
  }
}

function parseRunId(raw: string | undefined): number {
  if (!raw || !/^[1-9]\d{0,8}$/.test(raw)) throw new HttpError(400, '运行编号无效');
  return Number(raw);
}

function parseLimit(raw: string | null, fallback: number, max: number): number {
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new HttpError(400, `limit 必须是 1 到 ${max} 之间的整数`);
  return n;
}

function toIncomingEvents(body: unknown): IncomingEvent[] {
  if (typeof body !== 'object' || body === null) throw new HttpError(400, '请求体必须是对象');
  const events = (body as { events?: unknown }).events;
  if (!Array.isArray(events)) throw new HttpError(400, '缺少 events 数组');
  if (events.length === 0) throw new HttpError(400, 'events 不能为空');
  if (events.length > MAX_BATCH_EVENTS) throw new HttpError(400, `一次最多上报 ${MAX_BATCH_EVENTS} 个事件`);
  return events as IncomingEvent[];
}

/** 已知路径但方法不对时返回 405，并带上 Allow */
function methodNotAllowed(res: ServerResponse, allow: string): void {
  sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: `只支持 ${allow}` } }, { Allow: allow });
}

/** 各状态码对应的错误代码 */
function errorCode(status: number): string {
  switch (status) {
    case 400:
      return 'BAD_REQUEST';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 413:
      return 'PAYLOAD_TOO_LARGE';
    default:
      return 'INTERNAL';
  }
}

/** 请求地址里的路径；地址无效（例如 // 开头）时返回 null */
export function parseRequestUrl(raw: string | undefined): URL | null {
  return URL.parse(raw ?? '/', 'http://localhost');
}

export function createApiHandler(repo: WarehouseRepository): ApiHandler {
  return async function handle(req, res): Promise<boolean> {
    const url = parseRequestUrl(req.url);
    if (!url) return false;
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments[0] !== 'api') return false;
    const method = (req.method ?? 'GET').toUpperCase();

    try {
      if (segments.length === 2 && segments[1] === 'health') {
        if (method !== 'GET') return methodNotAllowed(res, 'GET'), true;
        sendJson(res, 200, { ok: true, ...repo.counts() });
        return true;
      }

      if (segments.length === 2 && segments[1] === 'state') {
        if (method !== 'GET') return methodNotAllowed(res, 'GET'), true;
        const state = repo.getState();
        sendJson(res, 200, {
          state,
          kpis: {
            stock: stockTotal(state),
            vehiclesOnSite: vehiclesOnSite(state),
            occupiedDocks: occupiedDocks(state),
            todayInbound: todayInbound(state),
          },
        });
        return true;
      }

      if (segments.length === 2 && segments[1] === 'runs') {
        if (method === 'GET') {
          sendJson(res, 200, { runs: repo.listRuns(parseLimit(url.searchParams.get('limit'), 20, 200)) });
          return true;
        }
        if (method === 'POST') {
          await readJsonBody(req);
          const { runId, state } = repo.startRun();
          sendJson(res, 201, { runId, state });
          return true;
        }
        methodNotAllowed(res, 'GET, POST');
        return true;
      }

      if (segments.length === 2 && segments[1] === 'ledger') {
        if (method !== 'GET') return methodNotAllowed(res, 'GET'), true;
        sendJson(res, 200, { ledger: repo.listLedger() });
        return true;
      }

      if (segments.length >= 3 && segments[1] === 'runs') {
        const runId = parseRunId(segments[2]);
        const tail = segments[3];

        if (tail === undefined) {
          if (method !== 'GET') return methodNotAllowed(res, 'GET'), true;
          const run = repo.getRun(runId);
          if (!run) throw new HttpError(404, `没有运行记录 ${runId}`);
          sendJson(res, 200, { run });
          return true;
        }

        if (tail === 'events') {
          if (method === 'GET') {
            const run = repo.getRun(runId);
            if (!run) throw new HttpError(404, `没有运行记录 ${runId}`);
            sendJson(res, 200, { events: repo.listEvents(runId, parseLimit(url.searchParams.get('limit'), 500, 2000)) });
            return true;
          }
          if (method === 'POST') {
            const events = toIncomingEvents(await readJsonBody(req));
            const result = repo.applyEvents(runId, events);
            sendJson(res, 200, result);
            return true;
          }
          methodNotAllowed(res, 'GET, POST');
          return true;
        }

        if (tail === 'reset') {
          if (method !== 'POST') return methodNotAllowed(res, 'POST'), true;
          await readJsonBody(req);
          const run = repo.resetRun(runId);
          if (!run) throw new HttpError(404, `没有运行记录 ${runId}`);
          sendJson(res, 200, { run, state: repo.getState() });
          return true;
        }

        if (tail === 'ledger') {
          if (method !== 'GET') return methodNotAllowed(res, 'GET'), true;
          const run = repo.getRun(runId);
          if (!run) throw new HttpError(404, `没有运行记录 ${runId}`);
          sendJson(res, 200, { ledger: repo.listLedger(runId) });
          return true;
        }
      }

      sendJson(res, 404, { error: { code: 'NOT_FOUND', message: '接口不存在' } });
      return true;
    } catch (error) {
      if (error instanceof HttpError || error instanceof RepositoryError) {
        sendJson(res, error.status, { error: { code: errorCode(error.status), message: error.message } });
      } else {
        console.error('[api] 未处理的错误', error);
        sendJson(res, 500, { error: { code: 'INTERNAL', message: '服务器内部错误' } });
      }
      return true;
    }
  };
}
