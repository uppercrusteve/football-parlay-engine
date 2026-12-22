/**
 * 平台无关的 HTTP 抽象：默认基于全局 fetch（React Native / Expo / Node 18+ / 浏览器都有）。
 * 也可以注入任意实现（axios、OkHttp bridge 等）。
 */

export interface HttpRequest {
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export interface HttpResponse {
  status: number;
  ok: boolean;
  text(): Promise<string>;
  json<T = unknown>(): Promise<T>;
}

export interface HttpClient {
  get(url: string, init?: HttpRequest): Promise<HttpResponse>;
}

type FetchLike = (url: string, init: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;

export function createFetchClient(fetchImpl?: FetchLike): HttpClient {
  const f: FetchLike | undefined = fetchImpl ?? (typeof globalThis !== 'undefined' ? (globalThis as { fetch?: FetchLike }).fetch : undefined);
  if (!f) throw new Error('No fetch implementation available; pass one via createFetchClient(fetchImpl)');
  return {
    async get(url: string, init: HttpRequest = {}): Promise<HttpResponse> {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl && init.timeoutMs ? setTimeout(() => ctrl.abort(), init.timeoutMs) : null;
      try {
        const res = await f(url, { headers: init.headers, signal: ctrl?.signal });
        const text = await res.text();
        return {
          status: res.status, ok: res.status >= 200 && res.status < 300,
          text: async () => text,
          json: async <T>() => JSON.parse(text) as T,
        };
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
  };
}

/** 简单限流器：保证两次请求之间至少间隔 minIntervalMs */
export class RateLimiter {
  private last = 0;
  minIntervalMs: number;
  constructor(minIntervalMs: number) { this.minIntervalMs = minIntervalMs; }
  async wait(): Promise<void> {
    const now = Date.now();
    const delta = this.last + this.minIntervalMs - now;
    if (delta > 0) await new Promise((r) => setTimeout(r, delta));
    this.last = Date.now();
  }
}

/** 带 TTL 的内存缓存 */
export class TtlCache<T> {
  private store = new Map<string, { value: T; expires: number }>();
  private ttlMs: number;
  constructor(ttlMs: number) { this.ttlMs = ttlMs; }
  get(key: string): T | undefined {
    const e = this.store.get(key);
    if (!e) return undefined;
    if (Date.now() > e.expires) { this.store.delete(key); return undefined; }
    return e.value;
  }
  set(key: string, value: T, ttlMs = this.ttlMs): void {
    this.store.set(key, { value, expires: Date.now() + ttlMs });
  }
  clear(): void { this.store.clear(); }
}

export class HttpError extends Error {
  status: number;
  url: string;
  constructor(status: number, url: string, body: string) {
    super(`HTTP ${status} for ${url}: ${body.slice(0, 200)}`);
    this.name = 'HttpError';
    this.status = status;
    this.url = url;
  }
}
