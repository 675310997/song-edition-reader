import { customImportLimitError, isPublicSourceUrl, MAX_CUSTOM_IMPORT_BYTES, utf8ByteLength } from '../../shared/customSourceParser';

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
  charset?: string;
  preservePostOnRedirect?: boolean;
  publicOnly?: boolean;
}

export interface HttpTextResponse {
  text: string;
  finalUrl: string;
}

export interface HttpTransport {
  fetchLargeText?(url: string, opts: LargeTextRequestOptions): Promise<{ text: string; byteLength: number }>;
  fetchText(url: string, opts: HttpRequestOptions, defaultTimeoutMs: number): Promise<string>;
  fetchTextWithMeta?(url: string, opts: HttpRequestOptions, defaultTimeoutMs: number): Promise<HttpTextResponse>;
  fetchBytes(url: string, opts: HttpRequestOptions, defaultTimeoutMs: number, maxBytes: number): Promise<Uint8Array>;
}

const USER_AGENT = 'LuminaFolio/1.0 (Global Free Legal Book Reader)';
const MAX_BUFFER_BYTES = 60 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SENSITIVE_HEADERS = new Set(['authorization', 'cookie', 'proxy-authorization']);
const cache = new Map<string, { text: string; finalUrl: string; expires: number }>();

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

function assertValidUrl(url: string, publicOnly?: boolean): void {
  if (!isAllowedExternalUrl(url)) throw new Error('无效网址');
  if (publicOnly && !isPublicSourceUrl(url)) throw new Error('无效网址');
}

export function prepareRequestHeaders(
  headers: Record<string, string> | undefined,
  method: 'GET' | 'POST',
  body: string | undefined,
  defaultUserAgent = USER_AGENT,
): Record<string, string> {
  const out: Record<string, string> = {};
  const seen = new Map<string, string>();
  if (headers) {
    for (const [k, v] of Object.entries(headers)) {
      if (typeof v !== 'string') continue;
      const lower = k.toLowerCase();
      const prev = seen.get(lower);
      if (prev && prev !== k) delete out[prev];
      seen.set(lower, k);
      out[k] = v;
    }
  }
  if (!seen.has('user-agent')) {
    out['User-Agent'] = defaultUserAgent;
  }
  if (method === 'POST' && !seen.has('content-type')) {
    const trimmed = (body ?? '').trim();
    out['Content-Type'] = trimmed.startsWith('{') || trimmed.startsWith('[')
      ? 'application/json; charset=UTF-8'
      : 'application/x-www-form-urlencoded; charset=UTF-8';
  }
  return out;
}

function stripHeaders(headers: Record<string, string>, names: Set<string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!names.has(k.toLowerCase())) out[k] = v;
  }
  return out;
}

export function normalizeCharsetLabel(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().toLowerCase().replace(/^["']|["']$/g, '');
  if (!cleaned) return undefined;
  if (/^(gbk|gb2312|gb_2312|gb-2312|gb_2312-80|gb18030|x-gbk|csgb2312)$/.test(cleaned)) return 'gb18030';
  if (/^(big5|big-5|big5-hkscs|csbig5)$/.test(cleaned)) return 'big5';
  if (/^(utf-?8|utf8)$/.test(cleaned)) return 'utf-8';
  if (/^[a-z0-9][a-z0-9_-]{0,31}$/.test(cleaned)) return cleaned;
  return undefined;
}

function extractCharsetFromContentType(contentType: string | null | undefined): string | undefined {
  if (!contentType) return undefined;
  const m = /charset\s*=\s*["']?([a-z0-9_-]+)/i.exec(contentType);
  return normalizeCharsetLabel(m?.[1]);
}

function sniffCharsetFromHtml(bytes: Uint8Array): string | undefined {
  const limit = Math.min(bytes.byteLength, 4096);
  let head = '';
  for (let i = 0; i < limit; i++) {
    head += String.fromCharCode(bytes[i]);
  }
  const m1 = /<meta\s+[^>]*charset\s*=\s*["']?\s*([a-z0-9_-]+)/i.exec(head);
  if (m1) return normalizeCharsetLabel(m1[1]);
  const m2 = /<meta\s+[^>]*http-equiv\s*=\s*["']?content-type["']?[^>]*content\s*=\s*["'][^"']*charset\s*=\s*([a-z0-9_-]+)/i.exec(head);
  if (m2) return normalizeCharsetLabel(m2[1]);
  const m3 = /<\?xml[^>]*encoding\s*=\s*["']([a-z0-9_-]+)["']/i.exec(head);
  if (m3) return normalizeCharsetLabel(m3[1]);
  return undefined;
}

export function decodeResponseBytes(
  bytes: Uint8Array,
  contentType?: string | null,
  explicitCharset?: string,
): string {
  const label =
    normalizeCharsetLabel(explicitCharset)
    ?? extractCharsetFromContentType(contentType)
    ?? sniffCharsetFromHtml(bytes)
    ?? 'utf-8';
  try {
    return new TextDecoder(label, { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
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

// 默认基于标准 fetch（兼容 Node 22 与浏览器/Capacitor WebView），手动处理重定向以校验每跳并支持保留 POST。
async function request(url: string, options: HttpRequestOptions, timeout: number): Promise<{ response: Response; finalUrl: string }> {
  assertValidUrl(url, options.publicOnly);
  const timer = AbortSignal.timeout(options.timeoutMs ?? timeout);
  const signal = options.signal ? AbortSignal.any([options.signal, timer]) : timer;

  let currentUrl = url;
  let method: 'GET' | 'POST' = options.method ?? 'GET';
  let body: string | undefined = method === 'POST' ? options.body : undefined;
  let headers = prepareRequestHeaders(options.headers, method, body, USER_AGENT);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetch(currentUrl, {
      method,
      body: method === 'POST' ? body : undefined,
      headers,
      redirect: 'manual',
      signal,
    });

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers?.get?.('location');
      await response.body?.cancel().catch(() => {});
      if (!location) {
        throw Object.assign(new Error('HTTP ' + response.status), { status: response.status });
      }
      if (hop >= MAX_REDIRECTS) {
        throw new Error('重定向次数过多');
      }
      let nextUrl: string;
      try {
        nextUrl = new URL(location, currentUrl).href;
      } catch {
        throw new Error('无效重定向地址');
      }
      assertValidUrl(nextUrl, options.publicOnly);
      if (new URL(nextUrl).origin !== new URL(currentUrl).origin) {
        headers = stripHeaders(headers, SENSITIVE_HEADERS);
      }
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && !options.preservePostOnRedirect)) {
        if (method === 'POST') {
          method = 'GET';
          body = undefined;
          headers = stripHeaders(headers, new Set(['content-type', 'content-length']));
        }
      }
      currentUrl = nextUrl;
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw Object.assign(new Error('HTTP ' + response.status), { status: response.status });
    }
    const finalUrl = response.url && isAllowedExternalUrl(response.url) ? response.url : currentUrl;
    return { response, finalUrl };
  }
  throw new Error('重定向次数过多');
}

async function readDecodedText(response: Response, explicitCharset?: string): Promise<string> {
  const contentType = response.headers?.get?.('content-type');
  if (typeof response.arrayBuffer === 'function') {
    const buf = await response.arrayBuffer();
    return decodeResponseBytes(new Uint8Array(buf), contentType, explicitCharset);
  }
  return response.text();
}

const defaultTransport: HttpTransport = {
  async fetchText(url, opts, defaultTimeoutMs) {
    const { response } = await request(url, opts, defaultTimeoutMs);
    return readDecodedText(response, opts.charset);
  },
  async fetchTextWithMeta(url, opts, defaultTimeoutMs) {
    const { response, finalUrl } = await request(url, opts, defaultTimeoutMs);
    const text = await readDecodedText(response, opts.charset);
    return { text, finalUrl };
  },
  async fetchBytes(url, opts, defaultTimeoutMs, maxBytes) {
    const { response } = await request(url, opts, defaultTimeoutMs);
    const contentLength = Number(response.headers?.get?.('content-length') ?? '0');
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await response.body?.cancel().catch(() => {});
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

export async function fetchTextWithMeta(url: string, opts: HttpRequestOptions = {}): Promise<HttpTextResponse> {
  opts.signal?.throwIfAborted();
  assertValidUrl(url, opts.publicOnly);
  const key = JSON.stringify([url, opts.headers, opts.charset ?? '']);
  const useCache = opts.cache !== false && opts.method !== 'POST';
  const hit = useCache && cache.get(key);
  if (hit) {
    cache.delete(key);
    if (hit.expires > Date.now()) {
      cache.set(key, hit);
      return { text: hit.text, finalUrl: hit.finalUrl };
    }
  }
  const transport = customTransport ?? defaultTransport;
  const result = transport.fetchTextWithMeta
    ? await transport.fetchTextWithMeta(url, opts, 12000)
    : { text: await transport.fetchText(url, opts, 12000), finalUrl: url };
  if (useCache && result.text.length <= 512000) {
    cache.set(key, { text: result.text, finalUrl: result.finalUrl, expires: Date.now() + 900000 });
    if (cache.size > 64) cache.delete(cache.keys().next().value!);
  }
  return result;
}

export async function fetchText(url: string, opts: HttpRequestOptions = {}) {
  return (await fetchTextWithMeta(url, opts)).text;
}

export async function fetchJson<T>(url: string, opts: HttpRequestOptions = {}): Promise<T> {
  return JSON.parse(await fetchText(url, opts));
}

export async function fetchBuffer(url: string, opts: HttpRequestOptions = {}): Promise<Uint8Array> {
  opts.signal?.throwIfAborted();
  assertValidUrl(url, opts.publicOnly);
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
    const headers = prepareRequestHeaders(opts.headers, 'GET', undefined, USER_AGENT);
    const response = await fetch(url, { signal, headers });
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
