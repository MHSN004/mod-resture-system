'use client';

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public body?: unknown,
  ) {
    super(message);
  }
}

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

const KEY = 'mrs.tokens';

export const tokens = {
  get(): Tokens | null {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.localStorage.getItem(KEY);
      return raw ? (JSON.parse(raw) as Tokens) : null;
    } catch {
      return null;
    }
  },
  set(t: Tokens) {
    try {
      window.localStorage.setItem(KEY, JSON.stringify({ accessToken: t.accessToken, refreshToken: t.refreshToken }));
    } catch {
      /* storage unavailable */
    }
  },
  clear() {
    try {
      window.localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
  },
};

let onSessionEnd: (() => void) | null = null;
export function setSessionEndHandler(fn: () => void) {
  onSessionEnd = fn;
}

let refreshing: Promise<boolean> | null = null;

/** One refresh at a time; concurrent 401s wait for the same rotation. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    const t = tokens.get();
    if (!t) return false;
    try {
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: t.refreshToken }),
      });
      if (!res.ok) return false;
      tokens.set((await res.json()) as Tokens);
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export async function api<T = unknown>(path: string, opts: { method?: Method; body?: unknown; auth?: boolean } = {}): Promise<T> {
  const { method = 'GET', body, auth = true } = opts;
  const send = () => {
    const t = auth ? tokens.get() : null;
    return fetch(`${API_URL}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(t ? { Authorization: `Bearer ${t.accessToken}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  };

  let res: Response;
  try {
    res = await send();
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check your internet connection.');
  }
  if (res.status === 401 && auth && tokens.get()) {
    if (await refreshSession()) {
      res = await send();
    } else {
      tokens.clear();
      onSessionEnd?.();
    }
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const errors = data?.errors as { path: string; message: string }[] | undefined;
    const raw = data?.message;
    const message = errors?.length
      ? errors.map((e) => (e.path ? `${e.path}: ${e.message}` : e.message)).join(' · ')
      : Array.isArray(raw)
        ? raw.join(', ')
        : typeof raw === 'string'
          ? raw
          : res.statusText || 'Request failed';
    throw new ApiError(res.status, message, typeof data?.code === 'string' ? data.code : undefined, data);
  }
  return data as T;
}

export function eventsUrl(branchId: string): string {
  return `${API_URL}/branches/${branchId}/events?access_token=${encodeURIComponent(tokens.get()?.accessToken ?? '')}`;
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong';
}
