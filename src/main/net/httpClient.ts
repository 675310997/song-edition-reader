import { customImportLimitError, MAX_CUSTOM_IMPORT_BYTES, utf8ByteLength } from '../../shared/customSourceParser';

export interface LargeTextRequestOptions {
  signal?: AbortSignal;
  connectTimeoutMs?: number;
  idleTimeoutMs?: number;
  totalTimeoutMs?: number;
  maxBytes?: number;
  headers?: Record<string, string>;
  onProgress?: (p: { loadedBytes: number; totalBytes?: number }) => void;
}

export interface HttpRequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  headers?: Record<string, string>;
  cache?: boolean;
  method?: 'GET' | 'POST';
  body?: string;
}

export interface HttpTransport {
  fetchLargeText?(url: string, opts: LargeTextRequestOptions): Promise<{ text: string; byteLength: number }>;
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

/** 仅导入书源使用，普通正文和二进制下载沿用原有策略。 */
export async function fetchLargeText(url: string, opts: LargeTextRequestOptions = {}): Promise<{ text: string; byteLength: number }> {
  opts.signal?.throwIfAborted();
  if (!isAllowedExternalUrl(url)) throw new Error('无效网址');
  const { connectTimeoutMs = 15_000, idleTimeoutMs = 30_000, totalTimeoutMs = 180_000 } = opts;
  const maxBytes = Number.isFinite(opts.maxBytes) ? Math.min(opts.maxBytes!, MAX_CUSTOM_IMPORT_BYTES) : MAX_CUSTOM_IMPORT_BYTES;
  if (customTransport?.fetchLargeText) {
    return customTransport.fetchLargeText(url, { ...opts, maxBytes, connectTimeoutMs, idleTimeoutMs, totalTimeoutMs });
  }
  const controller = new AbortController();
  const signal = controller.signal;
  const abort = () => controller.abort(opts.signal?.reason);
  opts.signal?.addEventListener('abort', abort, { once: true });
  const timeout = (ms: number, message: string) =>
    setTimeout(() => controller.abort(new DOMException(message, 'TimeoutError')), ms);
  const total = timeout(totalTimeoutMs, '下载总时间超时');
  let stage = timeout(connectTimeoutMs, '连接超时');
  const resetIdle = () => {
    clearTimeout(stage);
    stage = timeout(idleTimeoutMs, '下载等待超时');
  };
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const checkSize = (bytes: number) => {
    if (bytes > maxBytes) throw new Error(customImportLimitError(maxBytes, 'content'));
  };
  const finish = (text: string, byteLength: number, totalBytes?: number) => {
    signal.throwIfAborted();
    checkSize(byteLength);
    opts.onProgress?.({ loadedBytes: byteLength, totalBytes });
    signal.throwIfAborted();
    return { text, byteLength };
  };
  async function download() {
    if (customTransport) {
      // 兼容仅实现普通文本接口的旧传输层。
      clearTimeout(stage);
      const text = await customTransport.fetchText(url, { signal, headers: opts.headers, cache: false }, totalTimeoutMs);
      return finish(text, utf8ByteLength(text));
    }
    const response = await fetch(url, { signal, headers: { ...opts.headers, 'User-Agent': USER_AGENT } });
    if (!signal.aborted) resetIdle();
    const length = Number(response.headers?.get('content-length'));
    const totalBytes = Number.isFinite(length) && length > 0 ? length : undefined;
    if (signal.aborted || !response.ok || (totalBytes && totalBytes > maxBytes)) {
      void response.body?.cancel().catch(() => {});
      signal.throwIfAborted();
      checkSize(totalBytes ?? 0);
      throw Object.assign(new Error('HTTP ' + response.status), { status: response.status });
    }
    const decoder = new TextDecoder('utf-8');
    if (!response.body) {
      if (response.arrayBuffer) {
        const bytes = await response.arrayBuffer();
        checkSize(bytes.byteLength);
        return finish(decoder.decode(bytes), bytes.byteLength, totalBytes);
      }
      const text = await response.text();
      return finish(text, utf8ByteLength(text), totalBytes);
    }
    reader = response.body.getReader();
    const parts: string[] = [];
    let loadedBytes = 0;
    let last = -Infinity;
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      resetIdle();
      loadedBytes += value.byteLength;
      checkSize(loadedBytes);
      parts.push(decoder.decode(value, { stream: true }));
      const now = Date.now();
      if (now - last >= 100) {
        last = now;
        opts.onProgress?.({ loadedBytes, totalBytes });
      }
    }
    parts.push(decoder.decode());
    return finish(parts.join(''), loadedBytes, totalBytes);
  }
  // 某些传输层不会响应 signal，仍要让等待者立即退出。
  const aborted = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  try {
    return await Promise.race([download(), aborted]);
  } catch (error) {
    void reader?.cancel().catch(() => {});
    throw error;
  } finally {
    clearTimeout(stage);
    clearTimeout(total);
    opts.signal?.removeEventListener('abort', abort);
  }
}
