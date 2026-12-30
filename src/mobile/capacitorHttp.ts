import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { isAllowedExternalUrl, type HttpRequestOptions, type HttpTransport } from '../main/net/httpClient';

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
    async fetchText(url: string, opts: HttpRequestOptions, defaultTimeoutMs: number): Promise<string> {
      assertAllowedUrl(url, opts.signal);
      const timeout = opts.timeoutMs ?? defaultTimeoutMs;
      const headers = { 'User-Agent': USER_AGENT, ...opts.headers };
      const res = await raceAbort(
        opts.method === 'POST'
          ? CapacitorHttp.post({
            url,
            headers,
            data: opts.body,
            connectTimeout: timeout,
            readTimeout: timeout,
            responseType: 'text',
          })
          : CapacitorHttp.get({
            url,
            headers,
            connectTimeout: timeout,
            readTimeout: timeout,
            responseType: 'text',
          }),
        opts.signal,
      );
      if (res.status < 200 || res.status >= 300) {
        throw Object.assign(new Error('HTTP ' + res.status), { status: res.status });
      }
      if (typeof res.data === 'string') return res.data;
      if (res.data === undefined || res.data === null) return '';
      return JSON.stringify(res.data);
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
