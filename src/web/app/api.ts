// HTTP client for the local API. Every request carries this window's id so
// the server can tag the resulting change events (and we can skip our own).
import { newId } from '../../core/ids.ts';

export const CLIENT_ID = newId();

export class ApiError extends Error {
  readonly status: number;
  readonly field: string | null;
  constructor(status: number, message: string, field: string | null) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

/** Set while the page is being left, so last saves outlive it (see useDebounced). */
let leaving = false;
if (typeof window !== 'undefined') {
  const leave = () => {
    leaving = true;
  };
  // beforeunload too: Chrome drops requests started in pagehide when the page reloads.
  window.addEventListener('beforeunload', leave);
  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', () => {
    leaving = false;
  });
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  // The server only accepts writes with a JSON body (a guard against cross-site forms).
  if (body === undefined && (method === 'POST' || method === 'PUT' || method === 'PATCH')) body = {};
  const json = body === undefined ? undefined : JSON.stringify(body);
  // keepalive lets a write finish after a reload or tab close (browsers cap its body at 64 kB).
  const keepalive = method !== 'GET' && (leaving || document.visibilityState === 'hidden') && (json?.length ?? 0) < 60_000;
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: {
        'x-client-id': CLIENT_ID,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: json,
      keepalive,
    });
  } catch {
    throw new ApiError(0, 'The Second Brain server is not reachable. Is it running?', null);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && (data as { login?: boolean }).login) signInAgain();
    throw new ApiError(res.status, (data as { error?: string }).error ?? res.statusText, (data as { field?: string }).field ?? null);
  }
  return data as T;
}

/** The phone's sign-in ran out: reload to show the sign-in page (at most once a minute, so it cannot loop). */
function signInAgain(): void {
  try {
    const last = Number(sessionStorage.getItem('sb-sign-in') ?? 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem('sb-sign-in', String(Date.now()));
  } catch {
    return;
  }
  location.reload();
}
