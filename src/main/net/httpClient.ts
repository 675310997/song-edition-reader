import { setDefaultResultOrder } from 'node:dns';

try { setDefaultResultOrder('ipv4first'); } catch { /* 旧版运行环境使用系统默认顺序 */ }

interface Options {
  signal?: AbortSignal;
  timeoutMs?: number;
  headers?: Record<string, string>;
  cache?: boolean;
}
const cache = new Map<string, { text: string; expires: number }>();
export function isAllowedExternalUrl(raw: string): boolean {
  try {
    return typeof raw === 'string' && /^https?:\/\//i.test(raw) &&
      !!new URL(raw).hostname && !/[\x00-\x20\\]/.test(raw);
  } catch { return false; }
}

// Node 的 fetch 默认复用连接，超时信号也覆盖响应体读取。
async function request(url: string, options: Options, timeout: number) {
  if (!isAllowedExternalUrl(url)) throw new Error('无效网址');
  const timer = AbortSignal.timeout(options.timeoutMs ?? timeout);
  const response = await fetch(url, {
    headers: { ...options.headers, 'User-Agent': 'LuminaFolio/1.0 (Global Free Legal Book Reader)' },
    redirect: 'follow',
    signal: options.signal ? AbortSignal.any([options.signal, timer]) : timer,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('HTTP ' + response.status);
  }
  return response;
}
export async function fetchText(url: string, opts: Options = {}) {
  opts.signal?.throwIfAborted();
  const key = JSON.stringify([url, opts.headers]);
  const useCache = opts.cache !== false;
  const hit = useCache && cache.get(key);
  if (hit) {
    cache.delete(key);
    if (hit.expires > Date.now()) {
      cache.set(key, hit);
      return hit.text;
    }
  }
  const text = await (await request(url, opts, 12000)).text();
  if (useCache && text.length <= 512000) {
    cache.set(key, { text, expires: Date.now() + 900000 });
    if (cache.size > 64) cache.delete(cache.keys().next().value!);
  }
  return text;
}
export async function fetchJson<T>(url: string, opts: Options = {}): Promise<T> {
  return JSON.parse(await fetchText(url, opts));
}
const MAX_BUFFER_BYTES = 60 * 1024 * 1024;

export async function fetchBuffer(url: string, opts: Options = {}) {
  const response = await request(url, opts, 35000);
  const contentLength = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_BUFFER_BYTES) {
    await response.body?.cancel();
    throw new Error('文件超出 60 MB 下载上限');
  }
  if (!response.body) {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.byteLength > MAX_BUFFER_BYTES) throw new Error('文件超出 60 MB 下载上限');
    return buf;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BUFFER_BYTES) {
      await reader.cancel();
      throw new Error('文件超出 60 MB 下载上限');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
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
