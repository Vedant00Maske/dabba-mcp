// Same-origin API client (PLAN.md 16.2): cookies only; on 401 ACCESS_EXPIRED refresh once
// (one refresh at a time across tabs via the Web Locks API) and retry; REFRESH_RACE → retry the refresh.
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

let onAuthLost: () => void = () => {};
export const setAuthLostHandler = (fn: () => void) => (onAuthLost = fn);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let refreshing: Promise<boolean> | null = null;

export function refreshSession(): Promise<boolean> {
  const run = async () => {
    for (let i = 0; i < 3; i++) {
      const r = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' });
      if (r.ok) return true;
      const code = ((await r.json().catch(() => ({}))) as { error?: { code?: string } }).error
        ?.code;
      if (code !== 'REFRESH_RACE') return false;
      await sleep(250 * (i + 1));
    }
    return false;
  };
  refreshing ??= (navigator.locks ? navigator.locks.request('twiggy-refresh', run) : run()).finally(
    () => {
      refreshing = null;
    },
  );
  return refreshing;
}

const EXPIRED = new Set(['ACCESS_EXPIRED', 'UNAUTHENTICATED']);

/** fetch with the refresh-once rule; returns the raw Response (ok or not) after at most one retry. */
export async function authedFetch(
  path: string,
  init: RequestInit = {},
  retried = false,
): Promise<Response> {
  const res = await fetch(path, { credentials: 'same-origin', ...init });
  if (res.status !== 401) return res;
  const body = (await res
    .clone()
    .json()
    .catch(() => ({}))) as { error?: { code?: string } };
  if (!retried && EXPIRED.has(body.error?.code ?? '') && (await refreshSession()))
    return authedFetch(path, init, true);
  if (!path.startsWith('/api/auth/')) onAuthLost();
  return res;
}

export async function api<T = Record<string, unknown>>(
  path: string,
  opts: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await authedFetch(path, {
    method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
    headers: opts.body === undefined ? {} : { 'content-type': 'application/json' },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const json = (await res.json().catch(() => ({}))) as {
    error?: { code: string; message: string; details?: Record<string, unknown> };
  };
  if (!res.ok || json.error) {
    const e = json.error ?? { code: 'HTTP_' + res.status, message: 'Something went wrong.' };
    throw new ApiError(res.status, e.code, e.message, e.details);
  }
  return json as T;
}

/** POST that answers with an SSE stream (/api/chat). Calls onEvent for each event until the stream ends. */
export async function postStream(
  path: string,
  body: unknown,
  onEvent: (event: string, data: Record<string, unknown>) => void,
) {
  const res = await authedFetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    const json = (await res.json().catch(() => ({}))) as {
      error?: { code: string; message: string };
    };
    throw new ApiError(
      res.status,
      json.error?.code ?? 'HTTP_' + res.status,
      json.error?.message ?? 'Something went wrong.',
    );
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let event = 'message';
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) event = line.slice(7);
        else if (line.startsWith('data: ')) data += line.slice(6);
      }
      if (data) onEvent(event, JSON.parse(data) as Record<string, unknown>);
    }
  }
}

export const inr = (n: number) => '₹' + n.toLocaleString('en-IN');
