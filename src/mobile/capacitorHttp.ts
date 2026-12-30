import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { customImportLimitError, MAX_CUSTOM_IMPORT_BYTES, utf8ByteLength } from '../shared/customSourceParser';
import { decodeResponseBytes, isAllowedExternalUrl, normalizeCharsetLabel, prepareRequestHeaders, type HttpRequestOptions, type HttpTextResponse, type HttpTransport, type LargeTextRequestOptions } from '../main/net/httpClient';

const USER_AGENT = 'LuminaFolio/1.0 (Global Free Legal Book Reader; Android)';
const MAX_DOWNLOAD_BYTES = 60 * 1024 * 1024;
// Keep String.fromCharCode spread chunks well below V8's argument-count stack limit.
const BASE64_CHUNK_SIZE = 0x4000;

export function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(clean, 'base64');
    return new Uint8Array(buf);
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BASE64_CHUNK_SIZE));
  }
  return btoa(binary);
}

async function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  // Observe late native rejections even after the abort branch wins the race.
  promise.catch(() => {});
  if (!signal) return promise;
  if (signal.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => { signal.removeEventListener('abort', onAbort); resolve(val); },
      (err) => { signal.removeEventListener('abort', onAbort); reject(err); },
    );
  });
}

function assertAllowedUrl(url: string, signal?: AbortSignal): void {
  if (!isAllowedExternalUrl(url)) throw new Error('无效网址');
  signal?.throwIfAborted();
}

/**
 * Native CapacitorHttp transport for Android/iOS — bypasses WebView CORS limits
 * while preserving timeouts, status validation, URL scheme checks, and 60 MB download safety cap.
 */
export function createCapacitorHttpTransport(): HttpTransport {
  return {
    fetchLargeText: downloadLargeText,
    async fetchTextWithMeta(url: string, opts: HttpRequestOptions, defaultTimeoutMs: number): Promise<HttpTextResponse> {
      assertAllowedUrl(url, opts.signal);
      const timeout = opts.timeoutMs ?? defaultTimeoutMs;
      const method = opts.method ?? 'GET';
      const headers = prepareRequestHeaders(opts.headers, method, opts.body, USER_AGENT);
      const explicitCharset = normalizeCharsetLabel(opts.charset);
      const useBinary = Boolean(explicitCharset && explicitCharset !== 'utf-8');
      const responseType = useBinary ? 'arraybuffer' : 'text';
      const res = await raceAbort(
        method === 'POST'
          ? CapacitorHttp.post({
            url,
            headers,
            data: opts.body,
            connectTimeout: timeout,
            readTimeout: timeout,
            responseType,
          })
          : CapacitorHttp.get({
            url,
            headers,
            connectTimeout: timeout,
            readTimeout: timeout,
            responseType,
          }),
        opts.signal,
      );
      if (res.status < 200 || res.status >= 300) {
        throw Object.assign(new Error('HTTP ' + res.status), { status: res.status });
      }
      const resHeaders = res.headers ?? {};
      const contentType = resHeaders['content-type'] ?? resHeaders['Content-Type'] ?? null;
      const finalUrl = res.url && isAllowedExternalUrl(res.url) ? res.url : url;
      let text: string;
      if (res.data instanceof Uint8Array) {
        text = decodeResponseBytes(res.data, contentType, explicitCharset);
      } else if (res.data instanceof ArrayBuffer) {
        text = decodeResponseBytes(new Uint8Array(res.data), contentType, explicitCharset);
      } else if (typeof res.data === 'string') {
        text = useBinary ? decodeResponseBytes(base64ToUint8Array(res.data), contentType, explicitCharset) : res.data;
      } else if (res.data === undefined || res.data === null) {
        text = '';
      } else {
        text = JSON.stringify(res.data);
      }
      return { text, finalUrl };
    },

    async fetchText(url: string, opts: HttpRequestOptions, defaultTimeoutMs: number): Promise<string> {
      return (await this.fetchTextWithMeta!(url, opts, defaultTimeoutMs)).text;
    },

    async fetchBytes(
      url: string,
      opts: HttpRequestOptions,
      defaultTimeoutMs: number,
      maxBytes: number,
    ): Promise<Uint8Array> {
      assertAllowedUrl(url, opts.signal);
      const timeout = opts.timeoutMs ?? defaultTimeoutMs;
      const limit = Number.isFinite(maxBytes) ? Math.min(maxBytes, MAX_DOWNLOAD_BYTES) : MAX_DOWNLOAD_BYTES;
      const res = await raceAbort(
        CapacitorHttp.get({
          url,
          headers: { 'User-Agent': USER_AGENT, ...opts.headers },
          connectTimeout: timeout,
          readTimeout: timeout,
          responseType: 'arraybuffer',
        }),
        opts.signal,
      );
      if (res.status < 200 || res.status >= 300) {
        throw Object.assign(new Error('HTTP ' + res.status), { status: res.status });
      }
      let bytes: Uint8Array;
      if (res.data instanceof Uint8Array) {
        bytes = res.data;
      } else if (res.data instanceof ArrayBuffer) {
        bytes = new Uint8Array(res.data);
      } else if (typeof res.data === 'string') {
        bytes = base64ToUint8Array(res.data);
      } else {
        throw new Error('无法解析二进制下载内容');
      }
      if (bytes.byteLength > limit) {
        throw new Error('文件超出 60 MB 下载上限');
      }
      return bytes;
    },
  };
}

export function isCapacitorNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** 清理上次进程退出后遗留的下载，不碰近期创建的文件。 */
export async function sweepStaleImportTemps() {
  const directory = Directory.Cache;
  const cutoff = Date.now() - 5 * 60_000;
  try {
    const { files } = await Filesystem.readdir({ path: '', directory });
    for (const file of files) {
      if (file.type === 'file' && file.mtime < cutoff && /^folio-import-[^/\\]+\.tmp$/.test(file.name)) {
        await Filesystem.deleteFile({ path: file.name, directory }).catch(() => {});
      }
    }
  } catch { /* 清理失败不影响正常启动。 */ }
}

/** WebView 直接读本地文件，避免一次经由原生桥传输整本 JSON。 */
export async function readMobileText(path: string, directory?: Directory, signal?: AbortSignal, maxBytes?: number): Promise<string> {
  const options = { path, directory };
  const check = (size: number) => {
    if (maxBytes !== undefined && size > maxBytes) throw new RangeError(customImportLimitError(maxBytes, 'file'));
  };
  if (isCapacitorNative()) {
    try {
      const uri = directory ? (await Filesystem.getUri({ path, directory })).uri : path;
      const response = await fetch(Capacitor.convertFileSrc(uri), { signal });
      if (!response.ok) throw new Error('本地文件读取失败');
      if (!response.body || maxBytes === undefined) return await response.text();
      check(Number(response.headers.get('content-length')));
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parts: string[] = [];
      let bytes = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          check(bytes += value.byteLength);
          parts.push(decoder.decode(value, { stream: true }));
        }
      } finally {
        void reader.cancel().catch(() => {});
      }
      parts.push(decoder.decode());
      return parts.join('');
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof RangeError) throw error;
    }
    if (typeof Filesystem.readFileInChunks === 'function') {
      // 原生分块按字节切分，二进制读取后由同一个解码器处理跨块字符。
      try {
        return await new Promise<string>((resolve, reject) => {
          const decoder = new TextDecoder();
          const parts: string[] = [];
          let size = 0;
          let ended = false;
          void Filesystem.readFileInChunks({ ...options, chunkSize: 256 * 1024 }, (chunk, error) => {
            if (ended) return;
            try {
              signal?.throwIfAborted();
              if (error) throw error;
              if (!chunk?.data) {
                ended = true;
                parts.push(decoder.decode());
                resolve(parts.join(''));
                return;
              }
              if (typeof chunk.data !== 'string') throw new Error('不支持的分块类型');
              const bytes = base64ToUint8Array(chunk.data);
              check(size += bytes.byteLength);
              parts.push(decoder.decode(bytes, { stream: true }));
            } catch (err) { ended = true; reject(err); }
          }).catch(reject);
        });
      } catch (error) {
        signal?.throwIfAborted();
        if (error instanceof RangeError) throw error;
      }
    }
  }
  const { data } = await Filesystem.readFile({ ...options, encoding: Encoding.UTF8 });
  const text = typeof data === 'string' ? data : await data.text();
  if (maxBytes !== undefined) check(utf8ByteLength(text));
  return text;
}

async function downloadLargeText(url: string, opts: LargeTextRequestOptions = {}) {
  assertAllowedUrl(url, opts.signal);
  const maxBytes = Number.isFinite(opts.maxBytes) ? Math.min(opts.maxBytes!, MAX_CUSTOM_IMPORT_BYTES) : MAX_CUSTOM_IMPORT_BYTES;
  const { connectTimeoutMs = 15_000, idleTimeoutMs = 30_000, totalTimeoutMs = 180_000 } = opts;
  const request = {
    url, headers: { 'User-Agent': USER_AGENT, ...opts.headers },
    connectTimeout: connectTimeoutMs, readTimeout: idleTimeoutMs,
  };
  const controller = new AbortController();
  const signal = controller.signal;
  const abort = () => controller.abort(opts.signal?.reason);
  opts.signal?.addEventListener('abort', abort, { once: true });
  const timeout = () => controller.abort(new DOMException('书源下载超时', 'TimeoutError'));
  const total = setTimeout(timeout, totalTimeoutMs);
  let idle: ReturnType<typeof setTimeout> | undefined;
  const tooLarge = () => new Error(customImportLimitError(maxBytes, 'content'));
  try {
    if (!isCapacitorNative() || typeof Filesystem.downloadFile !== 'function') {
      const res = await raceAbort(CapacitorHttp.get({ ...request, responseType: 'text' }), signal);
      if (res.status < 200 || res.status >= 300) {
        throw Object.assign(new Error('HTTP ' + res.status), { status: res.status });
      }
      const text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '');
      const byteLength = utf8ByteLength(text);
      if (byteLength > maxBytes) throw tooLarge();
      opts.onProgress?.({ loadedBytes: byteLength, totalBytes: byteLength });
      signal.throwIfAborted();
      return { text, byteLength };
    }

    const temp = { directory: Directory.Cache, path: 'folio-import-' + crypto.randomUUID() + '.tmp' };
    const cleanup = () => Filesystem.deleteFile(temp).catch(() => {});
    let listener: { remove: () => Promise<void> } | undefined;
    try {
      const registration = Filesystem.addListener('progress', p => {
        if (p.url !== url || signal.aborted) return;
        if (p.contentLength > maxBytes || p.bytes > maxBytes) {
          controller.abort(tooLarge());
          return;
        }
        clearTimeout(idle);
        idle = setTimeout(timeout, idleTimeoutMs);
        opts.onProgress?.({ loadedBytes: p.bytes, totalBytes: p.contentLength > 0 ? p.contentLength : undefined });
      });
      try { listener = await raceAbort(registration, signal); } catch (error) {
        void registration.then(handle => handle.remove()).catch(() => {});
        throw error;
      }
      signal.throwIfAborted();
      idle = setTimeout(timeout, idleTimeoutMs);
      const downloading = Filesystem.downloadFile({ ...request, ...temp, progress: true });
      // 插件没有取消句柄。原生任务晚于取消才落盘时，再清一次同名临时文件。
      const lateCleanup = () => { if (signal.aborted) void cleanup(); };
      void downloading.then(lateCleanup, lateCleanup);
      await raceAbort(downloading, signal);
      clearTimeout(idle);
      const { size } = await raceAbort(Filesystem.stat(temp), signal);
      if (size > maxBytes) throw tooLarge();
      const text = await raceAbort(readMobileText(temp.path, temp.directory, signal), signal);
      const byteLength = Number.isFinite(size) ? size : utf8ByteLength(text);
      if (byteLength > maxBytes) throw tooLarge();
      opts.onProgress?.({ loadedBytes: byteLength, totalBytes: byteLength });
      signal.throwIfAborted();
      return { text, byteLength };
    } finally {
      await listener?.remove().catch(() => {});
      await cleanup();
    }
  } finally {
    clearTimeout(total);
    clearTimeout(idle);
    opts.signal?.removeEventListener('abort', abort);
  }
}
