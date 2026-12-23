import type {
  ApiErrorBody,
  EventsResponse,
  HealthResponse,
  IncomingEvent,
  LedgerResponse,
  PostEventsResponse,
  ResetRunResponse,
  RunsResponse,
  StartRunResponse,
  StateResponse,
} from './types';

// 后端接口客户端。接口与页面同源（/api）。

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const BASE = '/api';

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    });
  } catch {
    // 网络错误：无法连接后端
    throw new ApiError(0, '无法连接后端');
  }
  const text = await response.text();
  let body: unknown = null;
  if (text.length > 0) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = null;
    }
  }
  if (!response.ok) {
    const message = (body as ApiErrorBody | null)?.error?.message ?? `接口返回 ${response.status}`;
    throw new ApiError(response.status, message);
  }
  return body as T;
}

export const api = {
  health: () => request<HealthResponse>('/health'),
  getState: () => request<StateResponse>('/state'),
  startRun: () => request<StartRunResponse>('/runs', { method: 'POST' }),
  postEvents: (runId: number, events: IncomingEvent[]) =>
    request<PostEventsResponse>(`/runs/${runId}/events`, { method: 'POST', body: JSON.stringify({ events }) }),
  resetRun: (runId: number) => request<ResetRunResponse>(`/runs/${runId}/reset`, { method: 'POST' }),
  listRuns: (limit = 20) => request<RunsResponse>(`/runs?limit=${limit}`),
  getRunEvents: (runId: number) => request<EventsResponse>(`/runs/${runId}/events`),
  getRunLedger: (runId: number) => request<LedgerResponse>(`/runs/${runId}/ledger`),
  getLedger: () => request<LedgerResponse>('/ledger'),
};
