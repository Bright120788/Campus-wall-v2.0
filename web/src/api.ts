const CSRF_KEY = 'bnds.csrf';

export class ApiError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getCsrfToken(): string {
  return sessionStorage.getItem(CSRF_KEY) || '';
}

export function setCsrfToken(token: string | null): void {
  if (token) sessionStorage.setItem(CSRF_KEY, token);
  else sessionStorage.removeItem(CSRF_KEY);
}

type RequestOptions = Omit<RequestInit, 'body'> & {
  body?: unknown;
  rawBody?: BodyInit;
  skipUnauthorizedEvent?: boolean;
};

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers);
  let body = options.rawBody;

  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.body);
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrf = getCsrfToken();
    if (csrf) headers.set('X-CSRF-Token', csrf);
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...options,
      method,
      headers,
      body,
      credentials: 'include',
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', '网络连接失败，请检查网络后重试。');
  }

  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json')
    ? await response.json().catch(() => null)
    : await response.text().catch(() => '');

  if (!response.ok) {
    if (response.status === 401 && !options.skipUnauthorizedEvent) {
      window.dispatchEvent(new CustomEvent('wall:unauthorized'));
    }
    const error =
      payload && typeof payload === 'object' && 'error' in payload
        ? (payload as { error: { code?: string; message?: string; details?: Record<string, unknown> } }).error
        : null;
    throw new ApiError(
      response.status,
      error?.code || 'REQUEST_FAILED',
      error?.message || '请求失败，请稍后重试。',
      error?.details,
    );
  }

  return payload as T;
}

export const api = {
  get<T>(path: string, options?: RequestOptions) {
    return request<T>(path, { ...options, method: 'GET' });
  },
  post<T>(path: string, body?: unknown, options?: RequestOptions) {
    return request<T>(path, { ...options, method: 'POST', body });
  },
  patch<T>(path: string, body?: unknown, options?: RequestOptions) {
    return request<T>(path, { ...options, method: 'PATCH', body });
  },
  delete<T>(path: string, options?: RequestOptions) {
    return request<T>(path, { ...options, method: 'DELETE' });
  },
  upload<T>(path: string, form: FormData) {
    return request<T>(path, { method: 'POST', rawBody: form });
  },
};

export function queryString(values: Record<string, string | number | boolean | null | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return '发生了一点意外，请稍后再试。';
}

export function fieldErrors(error: unknown): Record<string, string> {
  if (error instanceof ApiError && error.code === 'VALIDATION_ERROR' && error.details?.fields) {
    return error.details.fields as Record<string, string>;
  }
  return {};
}

export function safeNext(value: string | null): string {
  if (!value?.startsWith('/') || /[\u0000-\u001f\u007f]/.test(value)) return '/';
  const path = value.split(/[?#]/, 1)[0];
  if (path.startsWith('//') || /\\|%2f|%5c/i.test(path)) return '/';

  // Match browser URL normalization before trusting a redirect, but return the
  // original internal location so its tab, filters and fragment stay intact.
  const origin = 'https://campus-wall.invalid';
  try {
    const url = new URL(value, origin);
    const pathname = decodeURIComponent(url.pathname);
    if (url.origin !== origin || pathname.startsWith('//') || /^\/(?:login|register)\/*$/i.test(pathname)) {
      return '/';
    }
    return value;
  } catch {
    return '/';
  }
}
