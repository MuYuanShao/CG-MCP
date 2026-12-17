export type ApiState<T> = {
  data: T | null;
  loading: boolean;
  error: string | null;
  empty: boolean;
};

export type ApiResult<T> = {
  data: T;
  traceId?: string;
};

type ApiEnvelope<T> = {
  code?: string;
  message?: string;
  data?: T;
};

export class ApiError extends Error {
  status: number;
  traceId?: string;

  constructor(message: string, status: number, traceId?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.traceId = traceId;
  }
}

declare global {
  interface Window {
    __APP_CONFIG__?: {
      VITE_API_BASE_URL?: string;
    };
  }
}

let _authToken = '';
let authSession = 0;
let authRecovery: { refresh: () => Promise<void>; expired: () => void } | undefined;
let refreshFlight: Promise<void> | undefined;

export function configureAuthRecovery(refresh: () => Promise<void>, expired: () => void) {
  const handlers = { refresh, expired };
  authRecovery = handlers;
  return () => { if (authRecovery === handlers) authRecovery = undefined; };
}

export function setAuthToken(token: string) {
  _authToken = token;
}

export function clearAuthToken() {
  _authToken = '';
  authSession++;
  refreshFlight = undefined;
}

function getApiBaseUrl() {
  const runtimeBaseUrl = typeof window !== 'undefined'
    ? window.__APP_CONFIG__?.VITE_API_BASE_URL
    : undefined;
  return (runtimeBaseUrl ?? import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
}

function buildApiUrl(path: string) {
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${getApiBaseUrl()}${normalizedPath}`;
}

function getAuthToken() {
  return _authToken;
}

async function isExpiredCredential(response: Response) {
  if (response.status !== 401) return false;
  try {
    const body = await response.clone().json();
    return ['TOKEN_EXPIRED', 'TOKEN_INVALID', 'TOKEN_MISSING'].includes(body.code);
  } catch { return false; }
}

/** Refresh only after an authentication rejection, before the business handler ran. */
async function fetchAuthenticated(path: string, init: RequestInit): Promise<Response> {
  const session = authSession;
  const token = getAuthToken();
  const headers = new Headers(init.headers);
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
  const send = () => fetch(buildApiUrl(path), { credentials: 'include', ...init, headers });
  let response = await send();
  const handlers = authRecovery;
  if (!handlers || !token || headers.get('Authorization') !== `Bearer ${token}`
    || /\/auth\/(login|refresh|logout)(?:[/?#]|$)/.test(path)
    || !await isExpiredCredential(response) || session !== authSession) return response;

  // Concurrent requests share the rotating refresh cookie; delayed old-token responses
  // reuse the replacement token instead of rotating the cookie again.
  if (token === getAuthToken()) {
    if (!refreshFlight) {
      const flight = Promise.resolve().then(handlers.refresh).finally(() => {
        if (refreshFlight === flight) refreshFlight = undefined;
      });
      refreshFlight = flight;
    }
    try { await refreshFlight; }
    catch (error) {
      if (session === authSession && error instanceof ApiError && error.status === 401) handlers.expired();
      throw error;
    }
  }
  if (session !== authSession) return response;
  init.signal?.throwIfAborted();
  const replacement = getAuthToken();
  headers.set('Authorization', `Bearer ${replacement}`);
  response = await send();
  if (await isExpiredCredential(response) && session === authSession && replacement === getAuthToken()) handlers.expired();
  return response;
}

export async function requestJson<T>(
  path: string,
  init: RequestInit = {},
): Promise<ApiResult<T>> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetchAuthenticated(path, {
    ...init,
    headers,
  });

  const traceId = response.headers.get('x-trace-id') ?? undefined;

  if (!response.ok) {
    let message = '请求失败，请稍后重试';
    try {
      const body = await response.json();
      message = body.message ?? message;
    } catch {
      message = response.statusText || message;
    }
    throw new ApiError(message, response.status, traceId);
  }

  if (response.status === 204) {
    return {
      data: null as T,
      traceId,
    };
  }

  const body = (await response.json()) as ApiEnvelope<T> | T;
  const data = typeof body === 'object' && body !== null && 'data' in body
    ? (body as ApiEnvelope<T>).data as T
    : body as T;

  return { data, traceId };
}

export async function requestFormData<T>(
  path: string,
  init: RequestInit = {},
): Promise<ApiResult<T>> {
  const response = await fetchAuthenticated(path, init);

  const traceId = response.headers.get('x-trace-id') ?? undefined;

  if (!response.ok) {
    let message = '请求失败，请稍后重试';
    try {
      const body = await response.json();
      message = body.message ?? message;
    } catch {
      message = response.statusText || message;
    }
    throw new ApiError(message, response.status, traceId);
  }

  if (response.status === 204) {
    return {
      data: null as T,
      traceId,
    };
  }

  const body = (await response.json()) as ApiEnvelope<T> | T;
  const data = typeof body === 'object' && body !== null && 'data' in body
    ? (body as ApiEnvelope<T>).data as T
    : body as T;

  return { data, traceId };
}

export const initialApiState = <T>(): ApiState<T> => ({
  data: null,
  loading: false,
  error: null,
  empty: false,
});

/** 认证下载只使用请求头；等待完整响应后才交给浏览器保存。 */
export async function requestBlob(path: string, signal?: AbortSignal, init: RequestInit = {}): Promise<{ blob: Blob; fileName: string }> {
  const response = await fetchAuthenticated(path, { ...init, signal });
  if (!response.ok) {
    let message = '文件下载失败，请稍后重试';
    try { const body = await response.json(); if (typeof body.message === 'string') message = body.message; } catch { /* 保留统一错误提示 */ }
    throw new ApiError(message, response.status);
  }
  const disposition = response.headers.get('content-disposition') ?? '';
  let fileName = 'contract.bin';
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  const plain = disposition.match(/filename="([^"]+)"/i);
  try { fileName = encoded ? decodeURIComponent(encoded[1]!) : plain?.[1] ?? fileName; } catch { /* 保留安全默认名称 */ }
  fileName = fileName.replace(/[\x00-\x1f\x7f/\\]/g, '_');
  const blob = await response.blob();
  return { blob, fileName };
}
