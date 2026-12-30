export interface HttpRequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  headers?: Record<string, string>;
  cache?: boolean;
  method?: 'GET' | 'POST';
  body?: string;
}

export interface HttpTransport {
  fetchText(url: string, opts: HttpRequestOptions, defaultTimeoutMs: number): Promise<string>;
  fetchBytes(url: string, opts: HttpRequestOptions, defaultTimeoutMs: number, maxBytes: number): Promise<Uint8Array>;
}

const USER_AGENT = 'LuminaFolio/1.0 (Global Free Legal Book Reader)';
const MAX_BUFFER_BYTES = 60 * 1024 * 1024;
const cache = new Map<string, { text: string; expires: number }>();

let customTransport: HttpTransport | null = null;

export function setHttpTransport(transport: HttpTransport | null): void {
  customTransport = transport;
}

export function isAllowedExternalUrl(raw: string): boolean {
  try {
    if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw) || /[\x00-\x20\\]/.test(raw)) return false;
    const u = new URL(raw);
    return Boolean(u.hostname) && !u.username && !u.password;
  } catch { return false; }
}

function concatUint8Arrays(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

// 默认基于标准 fetch（兼容 Node 22 与浏览器/Capacitor WebView），超时信号覆盖响应体读取。
async function request(url: string, options: HttpRequestOptions, timeout: number) {
  if (!isAllowedExternalUrl(url)) throw new Error('无效网址');
  const timer = AbortSignal.timeout(options.timeoutMs ?? timeout);
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    body: options.method === 'POST' ? options.body : undefined,
    headers: { ...options.headers, 'User-Agent': USER_AGENT },
    redirect: 'follow',
    signal: options.signal ? AbortSignal.any([options.signal, timer]) : timer,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new Error('HTTP ' + response.status), { status: response.status });
  }
  return response;
}

const defaultTransport: HttpTransport = {
  async fetchText(url, opts, defaultTimeoutMs) {
    return (await request(url, opts, defaultTimeoutMs)).text();
  },
  async fetchBytes(url, opts, defaultTimeoutMs, maxBytes) {
    const response = await request(url, opts, defaultTimeoutMs);
    const contentLength = Number(response.headers.get('content-length') ?? '0');
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await response.body?.cancel();
      throw new Error('文件超出 60 MB 下载上限');
    }
    if (!response.body) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > maxBytes) throw new Error('文件超出 60 MB 下载上限');
      return bytes;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('文件超出 60 MB 下载上限');
      }
      chunks.push(value);
    }
    return concatUint8Arrays(chunks, total);
  },
};

export async function fetchText(url: string, opts: HttpRequestOptions = {}) {
  opts.signal?.throwIfAborted();
  if (!isAllowedExternalUrl(url)) throw new Error('无效网址');
  const key = JSON.stringify([url, opts.headers]);
  const useCache = opts.cache !== false && opts.method !== 'POST';
  const hit = useCache && cache.get(key);
  if (hit) {
    cache.delete(key);
    if (hit.expires > Date.now()) {
      cache.set(key, hit);
      return hit.text;
    }
  }
  const transport = customTransport ?? defaultTransport;
  const text = await transport.fetchText(url, opts, 12000);
  if (useCache && text.length <= 512000) {
    cache.set(key, { text, expires: Date.now() + 900000 });
    if (cache.size > 64) cache.delete(cache.keys().next().value!);
  }
  return text;
}

export async function fetchJson<T>(url: string, opts: HttpRequestOptions = {}): Promise<T> {
  return JSON.parse(await fetchText(url, opts));
}

export async function fetchBuffer(url: string, opts: HttpRequestOptions = {}): Promise<Uint8Array> {
  opts.signal?.throwIfAborted();
  if (!isAllowedExternalUrl(url)) throw new Error('无效网址');
  const transport = customTransport ?? defaultTransport;
  return transport.fetchBytes(url, opts, 35000, MAX_BUFFER_BYTES);
}

export function prewarmConnections() {
  for (const url of [
    'https://www.gutenberg.org/ebooks/search.opds/?query=a',
    'https://openlibrary.org/search.json?q=a&limit=1',
    'https://archive.org/advancedsearch.php?q=mediatype:texts&rows=1&output=json',
    'https://zh.wikisource.org/w/api.php?action=query&list=search&srsearch=a&srlimit=1&format=json',
    'https://export.arxiv.org/api/query?search_query=all:a&max_results=1',
  ]) void fetchText(url).catch(() => undefined);
}
