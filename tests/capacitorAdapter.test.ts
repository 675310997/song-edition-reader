import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import type {
  BookAnnotation,
  BookRecord,
  BookSource,
  ChapterContent,
  CustomOpdsFeed,
  CustomRuleSource,
  ReaderSettings,
} from '../src/shared/types';

interface WriteFileOpts {
  path: string;
  directory?: string;
  encoding?: string;
  data: string | Blob | Uint8Array;
  recursive?: boolean;
}
interface ReadFileOpts { path: string; directory?: string; encoding?: string }
interface PathOpts { path: string; directory?: string; recursive?: boolean }

const fsImpl = vi.hoisted(() => {
  type StoredFile = { bytes: Uint8Array; mtime: number; ctime: number };
  const files = new Map<string, StoredFile>();
  const dirs = new Map<string, number>();

  const norm = (p: string) => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const keyOf = (p: string, directory = 'CACHE') => `${directory}:${norm(p)}`;
  const uriOf = (k: string) => 'mock://' + k.replace(':', '/');

  function mkdirInternal(path: string, dir: string, recursive: boolean): void {
    const clean = norm(path);
    if (!clean) return;
    const k = keyOf(clean, dir);
    if (dirs.has(k)) return;
    const parent = clean.includes('/') ? clean.slice(0, clean.lastIndexOf('/')) : '';
    if (parent) {
      if (!recursive && !dirs.has(keyOf(parent, dir))) throw new Error('Parent missing: ' + parent);
      mkdirInternal(parent, dir, true);
    }
    dirs.set(k, Date.now());
  }

  return {
    files,
    dirs,
    reset() {
      files.clear();
      dirs.clear();
    },
    seedFile(path: string, data: string | Uint8Array, directory = 'CACHE'): void {
      const clean = norm(path);
      mkdirInternal(clean.includes('/') ? clean.slice(0, clean.lastIndexOf('/')) : '', directory, true);
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
      files.set(keyOf(clean, directory), { bytes, mtime: Date.now(), ctime: Date.now() });
    },
    hasDir: (path: string, directory = 'CACHE') => dirs.has(keyOf(path, directory)),
    async readFile(opts: ReadFileOpts) {
      const k = keyOf(opts.path, opts.directory);
      const f = files.get(k);
      if (!f) throw new Error('File does not exist: ' + k);
      if (opts.encoding) return { data: new TextDecoder().decode(f.bytes) };
      return { data: Buffer.from(f.bytes).toString('base64') };
    },
    async writeFile(opts: WriteFileOpts) {
      const dir = opts.directory ?? 'CACHE';
      const clean = norm(opts.path);
      const parent = clean.includes('/') ? clean.slice(0, clean.lastIndexOf('/')) : '';
      if (parent && !dirs.has(keyOf(parent, dir))) {
        if (opts.recursive === false) throw new Error('Parent missing: ' + parent);
        mkdirInternal(parent, dir, true);
      }
      let bytes: Uint8Array;
      if (opts.data instanceof Uint8Array) bytes = new Uint8Array(opts.data);
      else if (typeof Blob !== 'undefined' && opts.data instanceof Blob) bytes = new Uint8Array(await opts.data.arrayBuffer());
      else if (opts.encoding) bytes = new TextEncoder().encode(String(opts.data));
      else bytes = new Uint8Array(Buffer.from(String(opts.data), 'base64'));
      const now = Date.now();
      files.set(keyOf(clean, dir), { bytes, mtime: now, ctime: now });
      return { uri: uriOf(keyOf(clean, dir)) };
    },
    async mkdir(opts: PathOpts) {
      mkdirInternal(opts.path, opts.directory ?? 'CACHE', opts.recursive !== false);
      return {};
    },
    async readdir(opts: { path: string; directory?: string }) {
      const dir = opts.directory ?? 'CACHE';
      const clean = norm(opts.path);
      if (clean && !dirs.has(keyOf(clean, dir))) throw new Error('Directory missing: ' + dir + ':' + clean);
      const prefix = `${dir}:${clean ? clean + '/' : ''}`;
      const out = new Map<string, { name: string; type: 'directory' | 'file'; size: number; mtime: number; uri: string }>();
      for (const [dk, mtime] of dirs) {
        if (!dk.startsWith(prefix)) continue;
        const rel = dk.slice(prefix.length);
        if (rel && !rel.includes('/')) out.set(rel, { name: rel, type: 'directory', size: 0, mtime, uri: uriOf(dk) });
      }
      for (const [fk, f] of files) {
        if (!fk.startsWith(prefix)) continue;
        const rel = fk.slice(prefix.length);
        if (rel && !rel.includes('/')) out.set(rel, { name: rel, type: 'file', size: f.bytes.byteLength, mtime: f.mtime, uri: uriOf(fk) });
      }
      return { files: Array.from(out.values()) };
    },
    async rmdir(opts: PathOpts) {
      const k = keyOf(opts.path, opts.directory);
      if (!dirs.has(k)) throw new Error('Directory missing: ' + k);
      const prefix = k + '/';
      for (const dk of Array.from(dirs.keys())) if (dk === k || dk.startsWith(prefix)) dirs.delete(dk);
      for (const fk of Array.from(files.keys())) if (fk.startsWith(prefix)) files.delete(fk);
    },
    async deleteFile(opts: { path: string; directory?: string }) {
      files.delete(keyOf(opts.path, opts.directory));
    },
  };
});

const capMock = vi.hoisted(() => ({
  nativePlatform: true,
  isNativePlatform: vi.fn(),
  convertFileSrc: vi.fn((uri: string) => 'https://localhost/_capacitor_content_/' + uri.slice('content://'.length)),
  get: vi.fn(),
}));

const appMock = vi.hoisted(() => ({
  addListener: vi.fn(),
  minimizeApp: vi.fn(async () => {}),
  exitApp: vi.fn(async () => {}),
}));

vi.mock('@capawesome/capacitor-file-picker', () => ({ FilePicker: { pickFiles: vi.fn() } }));
vi.mock('@capacitor/app', () => ({ App: appMock }));
vi.mock('@capacitor-community/keep-awake', () => ({
  KeepAwake: { keepAwake: vi.fn(async () => {}), allowSleep: vi.fn(async () => {}) },
}));

const prefStore = vi.hoisted(() => new Map<string, string>());

const providerMocks = vi.hoisted(() => ({
  resolveArchiveDownload: vi.fn(),
  fetchWikisourceChapters: vi.fn(),
}));

vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...actual,
    Capacitor: {
      ...actual.Capacitor,
      convertFileSrc: capMock.convertFileSrc,
      isNativePlatform: (...args: unknown[]) => {
        capMock.isNativePlatform(...args);
        return capMock.nativePlatform;
      },
    },
    CapacitorHttp: { ...actual.CapacitorHttp, get: capMock.get },
  };
});

vi.mock('@capacitor/filesystem', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/filesystem')>();
  return {
    ...actual,
    Filesystem: {
      copy: vi.fn(async ({ to }: { to: string }) => ({ uri: 'mock://DATA/' + to })),
      readFile: vi.fn(fsImpl.readFile),
      writeFile: vi.fn(fsImpl.writeFile),
      mkdir: vi.fn(fsImpl.mkdir),
      readdir: vi.fn(fsImpl.readdir),
      rmdir: vi.fn(fsImpl.rmdir),
      stat: vi.fn(async () => { throw new Error('not implemented in mock'); }),
      deleteFile: vi.fn(fsImpl.deleteFile),
    },
  };
});

vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async ({ key }: { key: string }) => ({ value: prefStore.has(key) ? prefStore.get(key)! : null })),
    set: vi.fn(async ({ key, value }: { key: string; value: string }) => { prefStore.set(key, value); }),
    remove: vi.fn(async ({ key }: { key: string }) => { prefStore.delete(key); }),
    clear: vi.fn(async () => { prefStore.clear(); }),
  },
}));

vi.mock('@capacitor/browser', () => ({
  Browser: {
    open: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  },
}));

vi.mock('../src/main/providers/internetArchive', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/main/providers/internetArchive')>();
  return { ...actual, resolveArchiveDownload: providerMocks.resolveArchiveDownload };
});

vi.mock('../src/main/providers/wikisource', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/main/providers/wikisource')>();
  return { ...actual, fetchWikisourceChapters: providerMocks.fetchWikisourceChapters };
});

import { Browser } from '@capacitor/browser';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Preferences } from '@capacitor/preferences';
import { FilePicker } from '@capawesome/capacitor-file-picker';
import { KeepAwake } from '@capacitor-community/keep-awake';
import { setHttpTransport } from '../src/main/net/httpClient';
import { DEFAULT_ENABLED_SOURCES, LEGACY_DEFAULT_ENABLED_SOURCES, LEGACY_V2_DEFAULT_ENABLED_SOURCES, SOURCES_PRESET_VERSION } from '../src/shared/constants';
import { createCapacitorAdapter } from '../src/mobile/capacitorAdapter';
import { createCapacitorCache, mobileBookKey } from '../src/mobile/capacitorCache';
import { createCapacitorHttpTransport } from '../src/mobile/capacitorHttp';
import {
  allowScreenSleep,
  keepScreenAwake,
  subscribeAndroidBackButton,
  subscribeAppBackground,
  syncNativeSystemBars,
} from '../src/mobile/nativeLifecycle';

const SETTINGS_KEY = 'folio:settings:v1';
const LIBRARY_KEY = 'folio:library:v1';
const BUNDLED_KEY = 'folio:bundledSeeded:v1';

function makeBook(id: string, source: BookSource, overrides: Partial<BookRecord> = {}): BookRecord {
  const { copyright, formats, ...rest } = overrides;
  return {
    id,
    source,
    sourceId: id.includes(':') ? id.slice(id.indexOf(':') + 1) : id,
    title: 'Title of ' + id,
    authors: ['Test Author'],
    language: 'en',
    coverAccent: '#B5322A',
    ...rest,
    formats: { ...formats },
    copyright: {
      tier: 'public_domain',
      readableInApp: true,
      label: '公版全文',
      licenseName: 'Public Domain',
      attributionUrl: 'https://example.com/' + encodeURIComponent(id),
      notice: '',
      ...copyright,
    },
  };
}

function mockHttpRoutes(routes: Record<string, { status?: number; data: unknown }>) {
  capMock.get.mockImplementation(async (opts: { url: string }) => {
    const hit = routes[opts.url];
    if (!hit) return { status: 404, data: '', headers: {}, url: opts.url };
    return { status: hit.status ?? 200, data: hit.data, headers: {}, url: opts.url };
  });
}

const b64 = (bytes: Uint8Array | string) =>
  typeof bytes === 'string' ? Buffer.from(bytes, 'utf8').toString('base64') : Buffer.from(bytes).toString('base64');

async function buildEpubBytes(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file(
    'META-INF/container.xml',
    '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  zip.file(
    'OEBPS/content.opf',
    '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>Demo EPUB</dc:title></metadata><manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>',
  );
  zip.file('OEBPS/ch1.xhtml', '<html><body><h1>Chapter One</h1><p>The quick brown fox jumps over the lazy dog today in the forest.</p></body></html>');
  zip.file('OEBPS/ch2.xhtml', '<html><body><h1>Chapter Two</h1><p>Another pleasant chapter filled with wonderful readable prose.</p></body></html>');
  return zip.generateAsync({ type: 'uint8array' });
}

const PDF_BYTES = new TextEncoder().encode('%PDF-1.4\n% song edition test pdf\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF');

const baseAnnotation = {
  bookId: 'gutenberg:1342',
  bookTitle: 'Pride and Prejudice',
  bookAuthor: 'Jane Austen',
  chapterIndex: 0,
  chapterTitle: 'Chapter 1',
  quote: 'It is a truth universally acknowledged',
  note: 'Classic opening line',
  color: 'amber' as const,
};

describe('createCapacitorHttpTransport', () => {
  beforeEach(() => {
    capMock.nativePlatform = true;
    capMock.get.mockReset();
  });

  it('handles Uint8Array, ArrayBuffer, and >64KB base64 string payloads in fetchBytes', async () => {
    const transport = createCapacitorHttpTransport();
    const u8 = new Uint8Array([1, 2, 3, 250, 255]);
    const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    const big = new Uint8Array(200_000);
    for (let i = 0; i < big.length; i++) big[i] = (i * 17) % 256;

    capMock.get
      .mockResolvedValueOnce({ status: 200, data: u8, headers: {}, url: 'https://a.test/1' })
      .mockResolvedValueOnce({ status: 200, data: ab, headers: {}, url: 'https://a.test/2' })
      .mockResolvedValueOnce({ status: 200, data: b64(big), headers: {}, url: 'https://a.test/3' });

    const r1 = await transport.fetchBytes('https://a.test/1', {}, 10000, 60 * 1024 * 1024);
    const r2 = await transport.fetchBytes('https://a.test/2', {}, 10000, 60 * 1024 * 1024);
    const r3 = await transport.fetchBytes('https://a.test/3', {}, 10000, 60 * 1024 * 1024);
    expect(Buffer.from(r1).equals(Buffer.from(u8))).toBe(true);
    expect(Buffer.from(r2).equals(Buffer.from(u8))).toBe(true);
    expect(r3.byteLength).toBe(big.length);
    expect(Buffer.from(r3).equals(Buffer.from(big))).toBe(true);
  });

  it('enforces the 60 MB download cap (and caller maxBytes)', async () => {
    const transport = createCapacitorHttpTransport();
    const sixtyMb = 60 * 1024 * 1024;
    const overCap = new ArrayBuffer(sixtyMb + 1);

    capMock.get.mockResolvedValue({ status: 200, data: overCap, headers: {}, url: 'https://big.test/pdf' });
    await expect(transport.fetchBytes('https://big.test/pdf', {}, 30000, sixtyMb)).rejects.toThrow(/60 MB/);
    // Even if a caller passes a higher maxBytes, the 60 MB safety ceiling still applies.
    await expect(transport.fetchBytes('https://big.test/pdf', {}, 30000, 200 * 1024 * 1024)).rejects.toThrow(/60 MB/);

    // Caller-supplied smaller limit is honored with exact boundary behavior.
    const small = new Uint8Array(1025);
    capMock.get.mockResolvedValue({ status: 200, data: small, headers: {}, url: 'https://small.test' });
    await expect(transport.fetchBytes('https://small.test', {}, 30000, 1024)).rejects.toThrow(/60 MB/);
    const exact = await transport.fetchBytes('https://small.test', {}, 30000, 1025);
    expect(exact.byteLength).toBe(1025);
  });

  it('throws HTTP errors for non-2xx responses in fetchText and fetchBytes', async () => {
    const transport = createCapacitorHttpTransport();
    capMock.get
      .mockResolvedValueOnce({ status: 404, data: 'not found', headers: {}, url: 'https://a.test/404' })
      .mockResolvedValueOnce({ status: 503, data: b64('busy'), headers: {}, url: 'https://a.test/503' })
      .mockResolvedValueOnce({ status: 302, data: '', headers: {}, url: 'https://a.test/302' });
    await expect(transport.fetchText('https://a.test/404', {}, 10000)).rejects.toThrow('HTTP 404');
    await expect(transport.fetchBytes('https://a.test/503', {}, 10000, 1024)).rejects.toThrow('HTTP 503');
    await expect(transport.fetchText('https://a.test/302', {}, 10000)).rejects.toThrow('HTTP 302');
  });

  it('rejects javascript:, file:, and other unsafe URLs before dispatching CapacitorHttp.get', async () => {
    const transport = createCapacitorHttpTransport();
    const badUrls = [
      'javascript:alert(1)',
      'file:///android_asset/public/index.html',
      'file:///data/data/app.luminafolio.reader/shared_prefs/x.xml',
      'data:text/html,<script>alert(1)</script>',
      'ftp://example.com/book.pdf',
      'intent://example.com/book',
      'https://exa mple.com/book',
      'https://',
      '',
    ];
    for (const url of badUrls) {
      await expect(transport.fetchText(url, {}, 10000)).rejects.toThrow('无效网址');
      await expect(transport.fetchBytes(url, {}, 10000, 1024)).rejects.toThrow('无效网址');
    }
    expect(capMock.get).not.toHaveBeenCalled();
  });

  it('fetchText handles string bodies and pre-parsed JSON objects/arrays from Android CapacitorHttp', async () => {
    const transport = createCapacitorHttpTransport();
    const obj = { results: [{ id: 1, title: '道德经' }], count: 1 };
    const arr = [1, 'two', { three: 3 }];
    capMock.get
      .mockResolvedValueOnce({ status: 200, data: 'plain text body', headers: {}, url: 'https://a.test/1' })
      .mockResolvedValueOnce({ status: 200, data: obj, headers: {}, url: 'https://a.test/2' })
      .mockResolvedValueOnce({ status: 200, data: arr, headers: {}, url: 'https://a.test/3' })
      .mockResolvedValueOnce({ status: 200, data: null, headers: {}, url: 'https://a.test/4' });

    expect(await transport.fetchText('https://a.test/1', {}, 10000)).toBe('plain text body');
    expect(JSON.parse(await transport.fetchText('https://a.test/2', {}, 10000))).toEqual(obj);
    expect(JSON.parse(await transport.fetchText('https://a.test/3', {}, 10000))).toEqual(arr);
    expect(await transport.fetchText('https://a.test/4', {}, 10000)).toBe('');
  });

  it('aborts slow requests cleanly with zero unhandled rejections when native requests settle later', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      const transport = createCapacitorHttpTransport();
      // Case 1: native promise rejects AFTER abort.
      capMock.get.mockImplementationOnce(() => new Promise((_resolve, reject) => {
        setTimeout(() => reject(new Error('late native socket failure')), 50);
      }));
      const c1 = new AbortController();
      const p1 = transport.fetchText('https://slow.test/1', { signal: c1.signal }, 10000);
      const check1 = expect(p1).rejects.toMatchObject({ name: 'AbortError' });
      setTimeout(() => c1.abort(), 5);
      await check1;

      // Case 2: native promise resolves AFTER abort.
      capMock.get.mockImplementationOnce(() => new Promise((resolve) => {
        setTimeout(() => resolve({ status: 200, data: 'late ok', headers: {}, url: 'https://slow.test/2' }), 50);
      }));
      const c2 = new AbortController();
      const p2 = transport.fetchBytes('https://slow.test/2', { signal: c2.signal }, 10000, 1024);
      const check2 = expect(p2).rejects.toMatchObject({ name: 'AbortError' });
      setTimeout(() => c2.abort(), 5);
      await check2;

      // Case 3: pre-aborted signal never dispatches native request.
      capMock.get.mockClear();
      const c3 = new AbortController();
      c3.abort();
      await expect(transport.fetchText('https://slow.test/3', { signal: c3.signal }, 10000)).rejects.toThrow();
      expect(capMock.get).not.toHaveBeenCalled();

      // Allow late native promises to settle and any unhandledRejection to fire.
      await new Promise((r) => setTimeout(r, 150));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('nativeLifecycle', () => {
  beforeEach(() => {
    capMock.nativePlatform = true;
    appMock.addListener.mockReset();
    appMock.minimizeApp.mockClear();
    appMock.exitApp.mockClear();
    vi.mocked(KeepAwake.keepAwake).mockClear();
    vi.mocked(KeepAwake.allowSleep).mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('系统栏仅传递六位颜色及图标样式，桥接缺失或异常时安全降级', () => {
    vi.stubGlobal('window', {});
    expect(() => syncNativeSystemBars('#FFFFFF', true)).not.toThrow();
    const setBarStyle = vi.fn();
    vi.stubGlobal('window', { FolioSystemBar: { setBarStyle } });
    for (const color of ['#fff', '#abcdef00', 'red', '000000', '#GGHHII']) syncNativeSystemBars(color, true);
    expect(setBarStyle).not.toHaveBeenCalled();
    syncNativeSystemBars('#F3eeE3', true);
    expect(setBarStyle).toHaveBeenCalledWith('#F3eeE3', true);
    setBarStyle.mockImplementationOnce(() => { throw new Error('原生接口不可用'); });
    expect(() => syncNativeSystemBars('#111111', false)).not.toThrow();
    expect(setBarStyle).toHaveBeenLastCalledWith('#111111', false);
  });

  it('网页端不调用插件，取消订阅可以安全执行', async () => {
    capMock.nativePlatform = false;
    await keepScreenAwake();
    await allowScreenSleep();
    subscribeAndroidBackButton(() => false)();
    subscribeAppBackground(vi.fn())();
    expect(KeepAwake.keepAwake).not.toHaveBeenCalled();
    expect(KeepAwake.allowSleep).not.toHaveBeenCalled();
    expect(appMock.addListener).not.toHaveBeenCalled();
  });

  it('原生端能开启和释放屏幕常亮，插件报错也能继续阅读', async () => {
    await keepScreenAwake();
    await allowScreenSleep();
    expect(KeepAwake.keepAwake).toHaveBeenCalledTimes(1);
    expect(KeepAwake.allowSleep).toHaveBeenCalledTimes(1);
    vi.mocked(KeepAwake.keepAwake).mockRejectedValueOnce(new Error('Unavailable'));
    vi.mocked(KeepAwake.allowSleep).mockRejectedValueOnce(new Error('Unavailable'));
    await expect(keepScreenAwake()).resolves.toBeUndefined();
    await expect(allowScreenSleep()).resolves.toBeUndefined();
  });

  it('快速进出阅读页时，过期的常亮请求不会覆盖 allowSleep', async () => {
    const awakePromise = keepScreenAwake();
    const sleepPromise = allowScreenSleep();
    await Promise.all([awakePromise, sleepPromise]);
    expect(KeepAwake.keepAwake).not.toHaveBeenCalled();
    expect(KeepAwake.allowSleep).toHaveBeenCalledTimes(1);
  });

  it('返回键先交给页面处理，再按历史记录回退或最小化，最小化失败才退出', async () => {
    const back = vi.fn();
    vi.stubGlobal('window', { history: { back } });
    const remove = vi.fn(async () => {});
    appMock.addListener.mockResolvedValueOnce({ remove });
    const handler = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    const unsubscribe = subscribeAndroidBackButton(handler);
    await Promise.resolve();
    expect(appMock.addListener).toHaveBeenCalledWith('backButton', expect.any(Function));
    const onBack = appMock.addListener.mock.calls[0][1];
    onBack({ canGoBack: true });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();
    expect(appMock.minimizeApp).not.toHaveBeenCalled();
    onBack({ canGoBack: true });
    expect(back).toHaveBeenCalledTimes(1);
    onBack({ canGoBack: false });
    expect(appMock.minimizeApp).toHaveBeenCalledTimes(1);
    expect(appMock.exitApp).not.toHaveBeenCalled();
    appMock.minimizeApp.mockRejectedValueOnce(new Error('Unavailable'));
    onBack({ canGoBack: false });
    await Promise.resolve();
    expect(appMock.exitApp).toHaveBeenCalledTimes(1);
    unsubscribe();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('同一次切后台的两个事件只触发一次，稍后仍可再次触发', async () => {
    vi.useFakeTimers();
    const removeState = vi.fn(async () => {});
    const removePause = vi.fn(async () => {});
    appMock.addListener.mockResolvedValueOnce({ remove: removeState }).mockResolvedValueOnce({ remove: removePause });
    const handler = vi.fn();
    const unsubscribe = subscribeAppBackground(handler);
    await Promise.resolve();
    const events = Object.fromEntries(appMock.addListener.mock.calls);
    events.appStateChange({ isActive: true });
    expect(handler).not.toHaveBeenCalled();
    events.appStateChange({ isActive: false });
    vi.advanceTimersByTime(150);
    events.pause();
    expect(handler).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(300);
    events.pause();
    events.appStateChange({ isActive: false });
    expect(handler).toHaveBeenCalledTimes(2);
    unsubscribe();
    expect(removeState).toHaveBeenCalledTimes(1);
    expect(removePause).toHaveBeenCalledTimes(1);
  });

  it('注册完成前取消订阅，忽略迟到事件并移除全部三个监听器', async () => {
    const removals = [vi.fn(async () => {}), vi.fn(async () => {}), vi.fn(async () => {})];
    for (const remove of removals) appMock.addListener.mockResolvedValueOnce({ remove });
    const handler = vi.fn();
    const stopBack = subscribeAndroidBackButton(handler);
    const stopBackground = subscribeAppBackground(handler);
    stopBack();
    stopBackground();
    const events = Object.fromEntries(appMock.addListener.mock.calls);
    events.backButton({ canGoBack: false });
    events.appStateChange({ isActive: false });
    events.pause();
    expect(handler).not.toHaveBeenCalled();
    expect(appMock.minimizeApp).not.toHaveBeenCalled();
    await Promise.resolve();
    for (const remove of removals) expect(remove).toHaveBeenCalledTimes(1);
  });
});

describe('createCapacitorAdapter', () => {
  beforeEach(() => {
    fsImpl.reset();
    prefStore.clear();
    setHttpTransport(null);
    capMock.nativePlatform = true;
    capMock.isNativePlatform.mockClear();
    capMock.convertFileSrc.mockClear();
    vi.mocked(FilePicker.pickFiles).mockReset();
    vi.mocked(Filesystem.copy).mockClear();
    vi.mocked(Filesystem.writeFile).mockClear();
    vi.mocked(Filesystem.mkdir).mockClear();
    capMock.get.mockReset();
    capMock.get.mockImplementation(async () => { throw new Error('Unexpected CapacitorHttp.get call in test'); });
    vi.mocked(Browser.open).mockClear();
    vi.mocked(Preferences.set).mockClear();
    providerMocks.resolveArchiveDownload.mockReset();
    providerMocks.fetchWikisourceChapters.mockReset();
  });

  afterEach(() => {
    setHttpTransport(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('并发启动只写入一次示例书，清空重启后仍为空，支持手动恢复', async () => {
    const adapter = createCapacitorAdapter();
    const [first, second, stats] = await Promise.all([adapter.libraryList(), adapter.libraryList(), adapter.getStats()]);
    expect(first).toHaveLength(3);
    expect(first).toEqual(second);
    expect(stats.totalBooks).toBe(3);
    expect(first.every(e => e.cached && e.minutesRead === 0 && !e.finished && e.progress.percent === 0)).toBe(true);
    expect(vi.mocked(Preferences.set).mock.calls.filter(([opts]) => opts.key === LIBRARY_KEY)).toHaveLength(1);
    expect(prefStore.get(BUNDLED_KEY)).toBe('true');
    await Promise.all(first.map(entry => adapter.libraryRemove(entry.book.id)));
    const fresh = createCapacitorAdapter();
    expect(await fresh.libraryList()).toEqual([]);
    expect((await fresh.restoreBundledBooks!()).map(e => e.book.id)).toEqual(first.map(e => e.book.id));
    expect(capMock.get).not.toHaveBeenCalled();
  });

  it('编辑与存进度同时发生不丢数据，手动恢复不会覆盖仍在架上的示例书', async () => {
    const adapter = createCapacitorAdapter();
    const [kept, removed] = await adapter.libraryList();
    const { id } = kept.book;
    const patch = { title: ' 红楼 ', authors: [' 曹雪芹 ', ' '], subjects: [' 名著 ', '名著', ' ', '精读'], description: ' 节选 ' };
    await Promise.all([
      adapter.libraryUpdate!(id, patch),
      ...[2, -1, 4].map(minutesReadDelta => adapter.progressSave({ ...kept.progress, percent: 35, minutesReadDelta })),
      adapter.libraryRemove(removed.book.id),
    ]);
    const fresh = createCapacitorAdapter();
    expect(await fresh.libraryList()).toHaveLength(2);
    const restored = await fresh.restoreBundledBooks!();
    expect(restored).toHaveLength(3);
    expect(await fresh.restoreBundledBooks!()).toEqual(restored);
    const updated = restored.find(entry => entry.book.id === id)!;
    expect(updated).toMatchObject({
      book: { title: '红楼', authors: ['曹雪芹'], subjects: ['名著', '精读'], description: '节选' },
      progress: { percent: 35 }, minutesRead: 6,
    });
    expect((await fresh.getStats()).totalMinutesRead).toBe(6);
    expect((await fresh.loadBook(updated.book)).title).toBe('红楼');
    await expect(fresh.libraryUpdate!(id, { title: ' ' })).rejects.toThrow('书名不能为空');
    await expect(fresh.libraryUpdate!('missing', patch)).rejects.toThrow('书架中没有这本书');
    expect(await fresh.libraryList()).toEqual(restored);
  });

  it('仅内存模式清理缓存后示例书仍可直接离线打开，不访问文件、偏好或网络', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    prefStore.set(SETTINGS_KEY, JSON.stringify({ cache: { memoryOnly: true } }));
    const adapter = createCapacitorAdapter();
    const books = await adapter.libraryList();
    await adapter.cacheRunCleanup();
    await adapter.cacheClear();
    vi.mocked(Filesystem.readFile).mockClear();
    vi.mocked(Preferences.get).mockClear();
    for (const { book } of books) {
      const content = await adapter.loadBook(book);
      expect(content.bookId).toBe(book.id);
      expect(content.fromCache).toBe(true);
      expect(content.chapters.length).toBeGreaterThanOrEqual(3);
    }
    await expect(adapter.loadBook({ ...books[0].book, localPath: 'bundled://missing' })).rejects.toThrow('未找到内置示例书内容');
    expect(Preferences.get).not.toHaveBeenCalled();
    expect(Filesystem.readFile).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(capMock.get).not.toHaveBeenCalled();
  });

  it('旧书架已有内容时保留原书，之后删除也不自动补书', async () => {
    const original = { book: makeBook('local:existing', 'local'), minutesRead: 7 };
    prefStore.set(LIBRARY_KEY, JSON.stringify([original]));
    const adapter = createCapacitorAdapter();
    expect(await adapter.libraryList()).toEqual([original]);
    await adapter.libraryRemove(original.book.id);
    expect(await createCapacitorAdapter().libraryList()).toEqual([]);
  });

  it('限定搜索范围时不访问范围外的自定义 OPDS', async () => {
    prefStore.set(SETTINGS_KEY, JSON.stringify({
      customOpdsFeeds: [{ id: 'library', name: '书库', url: 'https://example.org/feed', enabled: true }],
    }));
    const fetchFeed = vi.fn().mockRejectedValue(new Error('不应请求此书源'));
    vi.stubGlobal('fetch', fetchFeed);
    const adapter = createCapacitorAdapter();
    const done = new Promise<void>(resolve => adapter.onSearchChunk(event => { if (event.done) resolve(); }));
    await adapter.searchStart({ query: 'test', sources: [] });
    await done;
    expect(fetchFeed).not.toHaveBeenCalled();
  });

  it('将旧六源与 v2 八源预设自动迁移为空预设，并拒绝带凭据的 OPDS 地址', async () => {
    const expected = { enabledSources: DEFAULT_ENABLED_SOURCES, sourcesPresetVersion: SOURCES_PRESET_VERSION };
    for (const legacy of [
      { enabledSources: [...LEGACY_DEFAULT_ENABLED_SOURCES].reverse() },
      { enabledSources: [...LEGACY_V2_DEFAULT_ENABLED_SOURCES].reverse(), sourcesPresetVersion: 2 },
    ]) {
      prefStore.set(SETTINGS_KEY, JSON.stringify(legacy));
      const adapter = createCapacitorAdapter();
      expect(await adapter.settingsGet()).toMatchObject(expected);
      await adapter.settingsUpdate({ fontSize: 20 });
      expect(JSON.parse(prefStore.get(SETTINGS_KEY)!)).toMatchObject({ ...expected, fontSize: 20 });
    }
    const adapter = createCapacitorAdapter();
    const updated = await adapter.settingsUpdate({
      customOpdsFeeds: [{ id: 'cred', name: 'Bad', url: 'https://user:pass@example.org/opds', enabled: true }],
    });
    expect(updated.customOpdsFeeds).toEqual([]);
  });

  it('保留自选书源及旧版本，允许关闭全部，已升级的旧六源保持不变', async () => {
    const adapter = createCapacitorAdapter();
    for (const settings of [
      { enabledSources: ['open_library', 'loc'], sourcesPresetVersion: 1 },
      { enabledSources: [] },
      { enabledSources: LEGACY_DEFAULT_ENABLED_SOURCES, sourcesPresetVersion: SOURCES_PRESET_VERSION },
    ]) {
      prefStore.set(SETTINGS_KEY, JSON.stringify(settings));
      expect(await adapter.settingsUpdate({ fontSize: 20 })).toMatchObject({ sourcesPresetVersion: 0, ...settings });
    }
  });

  it('新阅读设置持久化，越界、非整数版本和非法选项保留原值', async () => {
    const adapter = createCapacitorAdapter();
    for (const theme of ['bean', 'warm', 'oled'] as const) {
      expect((await adapter.settingsUpdate({ theme })).theme).toBe(theme);
    }
    const patch = { firstLineIndent: false, pageMargin: 64, brightness: 30, warmth: 60,
      pageAnimation: 'none' as const, autoReadSpeed: 10, sourcesPresetVersion: 100 };
    await adapter.settingsUpdate(patch);
    expect(await createCapacitorAdapter().settingsGet()).toMatchObject({ ...patch, theme: 'oled' });
    for (const invalid of [
      { firstLineIndent: 1, pageMargin: 7, brightness: 29, warmth: -1, pageAnimation: 'fade', autoReadSpeed: 9, sourcesPresetVersion: -1 },
      { theme: 'blue', pageMargin: 65, brightness: 101, warmth: 61, autoReadSpeed: 201, sourcesPresetVersion: 101 },
      { pageMargin: NaN, brightness: Infinity, autoReadSpeed: NaN, sourcesPresetVersion: 1.5 },
    ]) {
      expect(await adapter.settingsUpdate(invalid as Partial<ReaderSettings>)).toMatchObject({ ...patch, theme: 'oled' });
    }
  });

  it('strips legacy feedbooks/manybooks sources in settingsGet and settingsUpdate with DEFAULT_ENABLED_SOURCES fallback', async () => {
    prefStore.set(SETTINGS_KEY, JSON.stringify({
      enabledSources: ['feedbooks', 'manybooks', 'gutenberg', 'opds', 'gutenberg', 123, 'bogus_source'],
      cache: { ttlDays: 14, memoryOnly: true },
    }));
    const adapter = createCapacitorAdapter();
    const loaded = await adapter.settingsGet();
    expect(loaded.enabledSources).toEqual(['gutenberg', 'opds']);
    expect(loaded.cache).toEqual({ ttlDays: 14, maxSizeMb: 300, memoryOnly: true });

    // All-legacy / invalid inputs fall back to DEFAULT_ENABLED_SOURCES.
    prefStore.set(SETTINGS_KEY, JSON.stringify({ enabledSources: ['feedbooks', 'manybooks'] }));
    expect((await adapter.settingsGet()).enabledSources).toEqual(DEFAULT_ENABLED_SOURCES);
    prefStore.set(SETTINGS_KEY, JSON.stringify({ enabledSources: 'gutenberg' }));
    expect((await adapter.settingsGet()).enabledSources).toEqual(DEFAULT_ENABLED_SOURCES);

    // saveSettings (settingsUpdate) strips legacy IDs before persisting.
    const legacyPatch1 = { enabledSources: ['manybooks', 'arxiv', 'feedbooks', 'arxiv'] } as unknown as Partial<ReaderSettings>;
    const legacyPatch2 = { enabledSources: ['feedbooks', 'manybooks'] } as unknown as Partial<ReaderSettings>;
    const saved1 = await adapter.settingsUpdate(legacyPatch1);
    expect(saved1.enabledSources).toEqual(['arxiv']);
    const saved2 = await adapter.settingsUpdate(legacyPatch2);
    expect(saved2.enabledSources).toEqual(DEFAULT_ENABLED_SOURCES);
    const persisted = JSON.parse(prefStore.get(SETTINGS_KEY)!) as ReaderSettings;
    expect(persisted.enabledSources).toEqual(DEFAULT_ENABLED_SOURCES);
    expect(persisted.enabledSources).not.toContain('feedbooks');
    expect(persisted.enabledSources).not.toContain('manybooks');

    // Nested cache merge preserves sibling cache settings and ignores out-of-range values.
    const partialCache1 = { cache: { maxSizeMb: 500 } } as unknown as Partial<ReaderSettings>;
    const partialCache2 = { cache: { ttlDays: -3 } } as unknown as Partial<ReaderSettings>;
    const cacheMerge = await adapter.settingsUpdate(partialCache1);
    expect(cacheMerge.cache).toEqual({ ttlDays: 7, maxSizeMb: 500, memoryOnly: false });
    const invalidCache = await adapter.settingsUpdate(partialCache2);
    expect(invalidCache.cache?.ttlDays).toBe(7);
    expect(invalidCache.cache?.maxSizeMb).toBe(500);
  });

  it('validates customOpdsFeeds URLs and strips non-http(s) or malformed feeds', async () => {
    const validFeed: CustomOpdsFeed = { id: 'feed-1', name: '标准 OPDS', url: 'https://standardebooks.org/feeds/opds', enabled: true };
    prefStore.set(SETTINGS_KEY, JSON.stringify({
      customOpdsFeeds: [
        validFeed,
        { id: 'bad-js', name: 'JS', url: 'javascript:alert(1)', enabled: true },
        { id: 'bad-file', name: 'File', url: 'file:///sdcard/feed.xml', enabled: true },
        { id: 'bad-ftp', name: 'FTP', url: 'ftp://example.com/feed.xml', enabled: true },
        { id: 'bad-space', name: 'Space', url: 'https://exa mple.com/opds', enabled: true },
        { id: '', name: 'NoId', url: 'https://example.com/opds', enabled: true },
        { name: 'NoEnabled', url: 'https://example.com/opds2' },
        null,
      ],
    }));
    const adapter = createCapacitorAdapter();
    expect((await adapter.settingsGet()).customOpdsFeeds).toEqual([validFeed]);

    const feed2: CustomOpdsFeed = { id: 'feed-2', name: 'Pressbooks', url: 'https://pressbooks.directory/opds', enabled: false };
    const updated = await adapter.settingsUpdate({
      customOpdsFeeds: [feed2, { id: 'x', name: 'Evil', url: 'file:///etc/passwd', enabled: true }],
    });
    expect(updated.customOpdsFeeds).toEqual([feed2]);
  });

  it('keeps custom_rule in enabledSources and sanitizes customRuleSources plus OPDS groups', async () => {
    const adapter = createCapacitorAdapter();
    const rule = {
      id: 'rule-mobile',
      name: 'Mobile Rule',
      baseUrl: 'https://example.org',
      enabled: true,
      search: { url: 'https://example.org/search?q={{query}}', list: '.item', title: '.title', bookUrl: 'a@href' },
      toc: { list: '.chap', title: '.name', url: 'a@href' },
      content: { body: '.content' },
    };
    const saved = await adapter.settingsUpdate({
      enabledSources: ['custom_rule', 'opds', 'feedbooks'] as unknown as ReaderSettings['enabledSources'],
      customOpdsFeeds: [{ id: 'feed-m', name: 'Feed', url: 'https://example.org/opds', group: '移动', enabled: true }],
      customRuleSources: [rule, { name: 'bad' } as CustomRuleSource],
    });
    expect(saved.enabledSources).toEqual(['custom_rule', 'opds']);
    expect(saved.customOpdsFeeds?.[0].group).toBe('移动');
    expect(saved.customRuleSources).toHaveLength(1);
    expect(saved.customRuleSources?.[0].id).toBe('rule-mobile');
  });

  it('recovers from corrupt JSON values stored in Preferences without throwing', async () => {
    prefStore.set(SETTINGS_KEY, '{not-json');
    prefStore.set(LIBRARY_KEY, '{"unexpected":"object"}');
    const adapter = createCapacitorAdapter();
    expect((await adapter.settingsGet()).theme).toBe('paper');
    expect(await adapter.libraryList()).toEqual([]);
  });

  it('runs startup background disk cleanup even when memoryOnly is true', async () => {
    prefStore.set(SETTINGS_KEY, JSON.stringify({
      cache: { ttlDays: 7, maxSizeMb: 300, memoryOnly: true },
    }));
    const now = Date.now();
    const expiredBookId = 'gutenberg:legacy-expired';
    const expiredKey = mobileBookKey(expiredBookId);
    fsImpl.seedFile(
      `folio-books/${expiredKey}/content.json`,
      JSON.stringify({
        bookId: expiredBookId,
        source: 'gutenberg',
        title: 'Old',
        authors: [],
        language: 'en',
        format: 'chapters',
        chapters: [{ id: 'c1', title: 'C1', html: '<p>x</p>', plainText: 'x', wordCount: 1, index: 0 }],
        totalWords: 1,
        cachedAt: new Date(now - 30 * 86_400_000).toISOString(),
        fromCache: false,
        schemaVersion: 3,
      }),
    );
    fsImpl.seedFile('folio-books/cache-index.json', JSON.stringify({
      [expiredKey]: {
        bookId: expiredBookId,
        key: expiredKey,
        lastAccessedAt: now - 30 * 86_400_000,
        sizeBytes: 500,
        isLocal: false,
      },
    }));

    const adapter = createCapacitorAdapter();
    await vi.waitFor(() => {
      if (fsImpl.hasDir(`folio-books/${expiredKey}`)) throw new Error('startup cleanup has not removed legacy cache yet');
    }, { timeout: 2000 });
    expect((await adapter.cacheGetStats()).memoryOnly).toBe(true);
    expect((await adapter.settingsGet()).cache?.memoryOnly).toBe(true);
  });

  it('rejects readableInApp:false and catalog-external books with EXTERNAL_ONLY without downloading', async () => {
    const externalBooks: Array<[string, BookSource, Partial<BookRecord>]> = [
      ['ctext:analects', 'ctext', { copyright: { tier: 'public_domain', readableInApp: false, label: '', licenseName: '', attributionUrl: 'https://ctext.org/', notice: '' } }],
      ['standard_ebooks:1', 'standard_ebooks', { copyright: { tier: 'catalog_external', readableInApp: false, label: '', licenseName: '', attributionUrl: 'https://standardebooks.org/', notice: '' } }],
      ['loc:1', 'loc', { copyright: { tier: 'public_domain', readableInApp: false, label: '', licenseName: '', attributionUrl: 'https://loc.gov/', notice: '' } }],
      ['openstax:1', 'openstax', { copyright: { tier: 'open_access', readableInApp: false, label: '', licenseName: '', attributionUrl: 'https://openstax.org/', notice: '' } }],
      ['google_books:1', 'google_books', { copyright: { tier: 'catalog_external', readableInApp: false, label: '', licenseName: '', attributionUrl: 'https://books.google.com/', notice: '' } }],
      ['shuge:shortlink', 'shuge', { formats: {}, copyright: { tier: 'public_domain', readableInApp: false, label: '', licenseName: '', attributionUrl: 'https://new.shuge.org/', notice: '' } }],
      ['open_library:OL1W', 'open_library', { iaIdentifier: undefined, formats: {} }],
    ];

    const adapter = createCapacitorAdapter();
    const stages: string[] = [];
    adapter.onBookLoadProgress((e) => { stages.push(e.stage); });

    for (const [id, source, overrides] of externalBooks) {
      const book = makeBook(id, source, overrides);
      await expect(adapter.loadBook(book)).rejects.toMatchObject({ code: 'EXTERNAL_ONLY' });
      await expect(adapter.loadBook(book)).rejects.toThrow(/EXTERNAL_ONLY/);
    }
    // shuge with a direct PDF URL missing on formats but readableInApp true is still not external-only by rule,
    // while shuge shortlinks without direct PDF are rejected:
    await expect(adapter.loadBook(makeBook('shuge:nopdf', 'shuge', {
      formats: {},
      copyright: { ...makeBook('x', 'shuge').copyright, readableInApp: true },
    }))).rejects.toMatchObject({ code: 'EXTERNAL_ONLY' });

    expect(capMock.get).not.toHaveBeenCalled();
    expect(providerMocks.resolveArchiveDownload).not.toHaveBeenCalled();
    expect(providerMocks.fetchWikisourceChapters).not.toHaveBeenCalled();
    expect(stages.filter((s) => s === 'error').length).toBeGreaterThanOrEqual(externalBooks.length);
  });

  it('loads arxiv and shuge direct PDFs and caches PDF bytes for readPdfBytes', async () => {
    const arxivPdfUrl = 'https://arxiv.org/pdf/2401.01234.pdf';
    const shugePdfUrl = 'https://img.shuge.org/direct/sample.pdf';
    mockHttpRoutes({
      [arxivPdfUrl]: { data: b64(PDF_BYTES) },
      [shugePdfUrl]: { data: b64(PDF_BYTES) },
    });
    const adapter = createCapacitorAdapter();

    const arxivBook = makeBook('arxiv:2401.01234', 'arxiv', {
      title: 'Test Paper',
      formats: { pdf: arxivPdfUrl },
      copyright: { ...makeBook('x', 'arxiv').copyright, tier: 'open_access' },
    });
    const first = await adapter.loadBook(arxivBook);
    expect(first.format).toBe('pdf');
    expect(first.fromCache).toBe(false);
    expect(capMock.get).toHaveBeenCalledTimes(1);

    const pdfFromDisk = await adapter.readPdfBytes(arxivBook.id);
    expect(Buffer.from(pdfFromDisk).equals(Buffer.from(PDF_BYTES))).toBe(true);

    // Second load hits cache (fromCache: true) without re-downloading.
    const cached = await adapter.loadBook(arxivBook);
    expect(cached.fromCache).toBe(true);
    expect(capMock.get).toHaveBeenCalledTimes(1);

    const shugeBook = makeBook('shuge:123', 'shuge', { formats: { pdf: shugePdfUrl } });
    const shugeLoaded = await adapter.loadBook(shugeBook);
    expect(shugeLoaded.format).toBe('pdf');
  });

  it('loads open_textbook_library, pressbooks (OPDS 2.0 EPUB/PDF), and opds EPUB sources', async () => {
    const epubB64 = b64(await buildEpubBytes());
    const routes: Record<string, { data: unknown }> = {};
    const books: BookRecord[] = [
      makeBook('open_textbook_library:1', 'open_textbook_library', {
        formats: { epub: 'https://open.umn.edu/books/1.epub', pdf: 'https://open.umn.edu/books/1.pdf' },
        copyright: { ...makeBook('x', 'open_textbook_library').copyright, tier: 'open_access' },
      }),
      makeBook('pressbooks:pb-epub', 'pressbooks', {
        formats: { epub: 'https://pressbooks.example/books/pb1.epub' },
        copyright: { ...makeBook('x', 'pressbooks').copyright, tier: 'open_access' },
      }),
      makeBook('opds:feed-1', 'opds', {
        formats: { epub: 'https://opds.example/books/op1.epub' },
        copyright: { ...makeBook('x', 'opds').copyright, tier: 'open_access' },
      }),
    ];
    for (const b of books) routes[b.formats.epub!] = { data: epubB64 };
    routes['https://pressbooks.example/books/pb2.pdf'] = { data: b64(PDF_BYTES) };
    mockHttpRoutes(routes);

    const adapter = createCapacitorAdapter();
    for (const b of books) {
      const loaded = await adapter.loadBook(b);
      expect(loaded.format).toBe('chapters');
      expect(loaded.chapters.length).toBeGreaterThanOrEqual(2);
      expect(loaded.totalWords).toBeGreaterThan(0);
    }

    const pbPdf = makeBook('pressbooks:pb-pdf', 'pressbooks', {
      formats: { pdf: 'https://pressbooks.example/books/pb2.pdf' },
      copyright: { ...makeBook('x', 'pressbooks').copyright, tier: 'open_access' },
    });
    expect((await adapter.loadBook(pbPdf)).format).toBe('pdf');
  });

  it('loads gutenberg with format fallback, opds html, wikisource, internet_archive, and open_library', async () => {
    const epub404 = 'https://www.gutenberg.org/cache/epub/1342/pg1342.epub';
    const htmlOk = 'https://www.gutenberg.org/cache/epub/1342/pg1342-images.html';
    const opdsHtml = 'https://opds.example/book/2.html';
    const iaTxt = 'https://archive.org/download/ia-book-id/ia-book_djvu.txt';
    const olTxt = 'https://archive.org/download/ol-book-id/ol-book_djvu.txt';

    mockHttpRoutes({
      [epub404]: { status: 404, data: '' },
      [htmlOk]: { data: b64('<html><body><h1>Chapter I</h1><p>Call me Ishmael. Some years ago I thought I would sail about a little and see the watery part of the world.</p><h1>Chapter II</h1><p>The Carpet-Bag. I stuffed a shirt or two into my old carpet-bag and started for the Pacific.</p></body></html>') },
      [opdsHtml]: { data: b64('<html><body><h1>第一节</h1><p>这是来自自定义 OPDS 的网页正文内容，包含足够的中文句子供解析测试使用。</p></body></html>') },
      [iaTxt]: { data: b64('Chapter 1\n\nIt was a bright cold day in April, and the clocks were striking thirteen.\n\nChapter 2\n\nWinston Smith hurried home through the streets.') },
      [olTxt]: { data: b64('Chapter 1\n\nA gentle opening to an open library classic with several words of prose to read.') },
    });

    providerMocks.fetchWikisourceChapters.mockResolvedValue([
      { id: 'ws:0', title: '卷一', html: '<p>学而时习之，不亦说乎？有朋自远方来，不亦乐乎？</p>', plainText: '学而时习之，不亦说乎？有朋自远方来，不亦乐乎？', wordCount: 16, index: 0 },
      { id: 'ws:1', title: '卷二', html: '<p>君子坦荡荡，小人长戚戚。</p>', plainText: '君子坦荡荡，小人长戚戚。', wordCount: 10, index: 1 },
    ] as ChapterContent[]);
    providerMocks.resolveArchiveDownload.mockImplementation(async (identifier: string) => {
      if (identifier === 'ia-book-id') return { format: 'txt', fileName: 'ia-book_djvu.txt', url: iaTxt };
      if (identifier === 'ol-book-id') return { format: 'txt', fileName: 'ol-book_djvu.txt', url: olTxt };
      return null;
    });

    const adapter = createCapacitorAdapter();
    const gutenberg = await adapter.loadBook(makeBook('gutenberg:1342', 'gutenberg', {
      formats: { epub: epub404, html: htmlOk },
    }));
    expect(gutenberg.chapters.length).toBeGreaterThan(0);
    expect(capMock.get).toHaveBeenCalledWith(expect.objectContaining({ url: epub404 }));
    expect(capMock.get).toHaveBeenCalledWith(expect.objectContaining({ url: htmlOk }));

    const opdsWeb = await adapter.loadBook(makeBook('opds:html-book', 'opds', {
      formats: { html: opdsHtml },
      copyright: { ...makeBook('x', 'opds').copyright, tier: 'open_access' },
    }));
    expect(opdsWeb.chapters.length).toBeGreaterThan(0);

    const ws = await adapter.loadBook(makeBook('wikisource:论语', 'wikisource', { language: 'zh' }));
    expect(ws.chapters.length).toBeGreaterThanOrEqual(2);
    expect(providerMocks.fetchWikisourceChapters).toHaveBeenCalledTimes(1);

    const iaBook = makeBook('internet_archive:ia-book-id', 'internet_archive', { sourceId: 'ia-book-id' });
    expect((await adapter.loadBook(iaBook)).chapters.length).toBeGreaterThan(0);

    const olBook = makeBook('open_library:OL123W', 'open_library', { iaIdentifier: 'ol-book-id' });
    expect((await adapter.loadBook(olBook)).chapters.length).toBeGreaterThan(0);
    expect(providerMocks.resolveArchiveDownload).toHaveBeenCalledWith('ol-book-id', undefined, expect.objectContaining({ verifiedPublicDomain: true }));
  });

  it('loads local imports from localPath and supports destructured importLocalBooks', async () => {
    const adapter = createCapacitorAdapter();
    fsImpl.seedFile('folio-local/aaaabbbbccccdddd/source.txt', '第一章 本地藏书\n\n本地导入的正文内容，包含若干字词用于章节解析。\n', 'DATA');
    const localBook = makeBook('local:aaaabbbbccccdddd', 'local', {
      localPath: 'folio-local/aaaabbbbccccdddd/source.txt',
      formats: { txt: 'folio-local/aaaabbbbccccdddd/source.txt' },
      language: 'zh',
      copyright: {
        tier: 'local_user',
        readableInApp: true,
        label: '本地导入',
        licenseName: '用户本地藏书',
        attributionUrl: '',
        notice: '',
      },
    });
    const loaded = await adapter.loadBook(localBook);
    expect(loaded.chapters.length).toBeGreaterThan(0);
    const renamed = await adapter.loadBook({ ...localBook, title: '新书名', authors: ['新作者'] });
    expect(renamed).toMatchObject({ fromCache: true, title: '新书名', authors: ['新作者'], chapters: loaded.chapters });
    expect(fsImpl.hasDir('folio-books/' + mobileBookKey(localBook.id))).toBe(true);

    // 切换到网页端，验证原有的文件选择框仍可用。
    capMock.nativePlatform = false;
    const changeListeners: Array<() => void> = [];
    const fakeInput = {
      type: '',
      multiple: false,
      accept: '',
      style: { display: '' },
      files: [{
        name: 'Imported_Book.txt',
        arrayBuffer: async () => new TextEncoder().encode('Chapter 1\n\nImported local manuscript body with words.').buffer,
      }],
      addEventListener: (ev: string, cb: () => void) => { if (ev === 'change') changeListeners.push(cb); },
      click: () => { setTimeout(() => changeListeners.forEach((cb) => cb()), 5); },
      remove: vi.fn(),
    };
    vi.stubGlobal('document', {
      createElement: () => fakeInput,
      body: { appendChild: vi.fn() },
    });
    vi.stubGlobal('window', {
      addEventListener: vi.fn(),
      setTimeout: (cb: () => void, ms: number) => setTimeout(cb, ms),
    });

    const { importLocalBooks } = adapter; // destructured call must not depend on `this`
    const added = await importLocalBooks();
    expect(FilePicker.pickFiles).not.toHaveBeenCalled();
    expect(added.length).toBe(1);
    expect(added[0].book.source).toBe('local');
    expect(added[0].book.title).toBe('Imported Book');
    expect(await adapter.libraryList()).toHaveLength(4);
    expect((await adapter.libraryList())[0]).toEqual(added[0]);
    expect(fsImpl.hasDir(`folio-books/${mobileBookKey(localBook.id)}`)).toBe(true);
  });

  it('原生选择大文件时只复制路径，不读取 Blob 或写入 Base64', async () => {
    const blob = new Blob(['unused']);
    const read = vi.spyOn(blob, 'arrayBuffer');
    const path = 'content://books/42';
    vi.mocked(FilePicker.pickFiles).mockResolvedValueOnce({ files: [
      { name: '宋_本.EPUB', mimeType: 'application/octet-stream', path, size: 100_000_000, blob },
      { name: 'Scan', mimeType: 'application/pdf', path: 'file:///books/scan', size: 80_000_000 },
    ] });
    const adapter = createCapacitorAdapter();
    const samples = await adapter.libraryList();
    const added = await adapter.importLocalBooks();
    expect(FilePicker.pickFiles).toHaveBeenCalledTimes(1);
    expect(FilePicker.pickFiles).toHaveBeenCalledWith({
      types: ['application/epub+zip', 'application/pdf', 'text/plain', 'text/markdown', 'application/octet-stream'],
      readData: false,
    });
    expect(added).toHaveLength(2);
    const slug = added[0].book.sourceId;
    const localPath = `folio-local/${slug}/source.epub`;
    expect(added[0].book).toMatchObject({
      id: `local:${slug}`, source: 'local', title: '宋 本', language: 'zh', localPath,
      formats: { epub: localPath }, copyright: { tier: 'local_user', readableInApp: true },
    });
    expect(Filesystem.mkdir).toHaveBeenCalledWith({
      path: `folio-local/${slug}`, directory: Directory.Data, recursive: true,
    });
    expect(Filesystem.copy).toHaveBeenCalledTimes(2);
    expect(Filesystem.copy).toHaveBeenNthCalledWith(1, { from: path, to: localPath, toDirectory: Directory.Data });
    expect(Filesystem.copy).toHaveBeenNthCalledWith(2, {
      from: 'file:///books/scan', to: `folio-local/${added[1].book.sourceId}/source.pdf`, toDirectory: Directory.Data,
    });
    expect(await adapter.libraryList()).toEqual([added[1], added[0], ...samples]);
    expect(read).not.toHaveBeenCalled();
    expect(capMock.convertFileSrc).not.toHaveBeenCalled();
    expect(Filesystem.writeFile).not.toHaveBeenCalled();
  });

  it('取消、关闭或未选择文件时返回空列表，其他选择器错误继续上报', async () => {
    const adapter = createCapacitorAdapter();
    const pick = vi.mocked(FilePicker.pickFiles);
    const before = await adapter.libraryList();
    for (const error of [new Error('Canceled'), { message: 'Picker dismissed' }, 'Aborted']) {
      pick.mockRejectedValueOnce(error);
      await expect(adapter.importLocalBooks()).resolves.toEqual([]);
    }
    pick.mockResolvedValueOnce({ files: [] });
    await expect(adapter.importLocalBooks()).resolves.toEqual([]);
    pick.mockRejectedValueOnce(new Error('Permission denied'));
    await expect(adapter.importLocalBooks()).rejects.toThrow('Permission denied');
    expect(Filesystem.copy).not.toHaveBeenCalled();
    expect(await adapter.libraryList()).toEqual(before);
  });

  it('文件提供方拒绝复制后，转换 URI 并按原始字节保存', async () => {
    const path = 'content://books/scan';
    vi.mocked(FilePicker.pickFiles).mockResolvedValueOnce({ files: [
      { name: 'scan.pdf', mimeType: 'application/pdf', size: PDF_BYTES.length, path },
    ] });
    vi.mocked(Filesystem.copy).mockRejectedValueOnce(new Error('Unsupported URI'));
    const fetchFile = vi.fn(async () => new Response(PDF_BYTES));
    vi.stubGlobal('fetch', fetchFile);
    const adapter = createCapacitorAdapter();
    const [entry] = await adapter.importLocalBooks();
    expect(capMock.convertFileSrc).toHaveBeenCalledWith(path);
    expect(fetchFile).toHaveBeenCalledWith('https://localhost/_capacitor_content_/books/scan');
    expect(Filesystem.writeFile).toHaveBeenCalledWith(expect.objectContaining({
      directory: Directory.Data, path: entry.book.localPath, data: b64(PDF_BYTES),
    }));
    expect((await adapter.loadBook(entry.book)).format).toBe('pdf');
    expect(await adapter.readPdfBytes(entry.book.id)).toEqual(PDF_BYTES);
  });

  it('文件提供方拒绝复制且文件超过 60 MB 时，备用路径拒绝读入内存', async () => {
    vi.mocked(Filesystem.copy).mockRejectedValueOnce(new Error('Unsupported URI'));
    const arrayBuffer = vi.fn(async () => new ArrayBuffer(1));
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-length': String(61 * 1024 * 1024) }),
      arrayBuffer,
    })));
    const cache = createCapacitorCache();
    await expect(cache.saveLocalImportFromUri('big', 'pdf', 'content://books/big.pdf')).rejects.toThrow(/60 MB/);
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(Filesystem.writeFile).not.toHaveBeenCalled();
  });

  it('清理本地路径并在扩展名无效时默认保存为 txt', async () => {
    const cache = createCapacitorCache();
    await expect(cache.saveLocalImportFromUri('../Ab_1-x', '!?', 'content://a')).resolves.toBe('folio-local/Ab_1-x/source.txt');
    await expect(cache.saveLocalImportFromUri('abc', '.P/D/F', 'content://b')).resolves.toBe('folio-local/abc/source.pdf');
  });

  it('原生复制与备用读取都失败时，书架中不留下错误页面', async () => {
    vi.mocked(FilePicker.pickFiles).mockResolvedValueOnce({ files: [
      { name: 'book.txt', mimeType: 'text/plain', size: 10, path: 'content://books/denied' },
    ] });
    vi.mocked(Filesystem.copy).mockRejectedValueOnce(new Error('Unsupported URI'));
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Forbidden', { status: 403 })));
    const adapter = createCapacitorAdapter();
    const before = await adapter.libraryList();
    await expect(adapter.importLocalBooks()).rejects.toThrow('HTTP 403');
    expect(Filesystem.writeFile).not.toHaveBeenCalled();
    expect(await adapter.libraryList()).toEqual(before);
  });

  it('跳过不支持的后缀和缺少内容的文件，无路径时可从 Blob 导入', async () => {
    vi.mocked(FilePicker.pickFiles).mockResolvedValueOnce({ files: [
      { name: 'skip.exe', mimeType: 'text/plain', path: 'content://skip', size: 12 },
      { name: 'unknown', mimeType: 'application/octet-stream', path: 'content://unknown', size: 1 },
      { name: 'empty.txt', mimeType: 'text/plain', size: 1 },
      { name: 'Notes', mimeType: 'text/markdown', blob: new Blob(['# Notes']), size: 7 },
    ] });
    const adapter = createCapacitorAdapter();
    const before = await adapter.libraryList();
    const added = await adapter.importLocalBooks();
    expect(added).toHaveLength(1);
    expect(added[0].book.localPath).toMatch(/\/source\.md$/);
    expect(Filesystem.copy).not.toHaveBeenCalled();
    expect(Filesystem.writeFile).toHaveBeenCalledWith(expect.objectContaining({
      path: added[0].book.localPath, data: b64('# Notes'), directory: Directory.Data,
    }));
    expect(await adapter.libraryList()).toEqual([...added, ...before]);
  });

  it('validates openExternal URLs via isAllowedExternalUrl before Browser.open', async () => {
    const adapter = createCapacitorAdapter();
    await adapter.openExternal('https://www.gutenberg.org/ebooks/1342');
    await adapter.openExternal('http://example.org/read?id=2');
    expect(Browser.open).toHaveBeenCalledTimes(2);
    expect(Browser.open).toHaveBeenNthCalledWith(1, { url: 'https://www.gutenberg.org/ebooks/1342' });

    for (const bad of ['javascript:alert(1)', 'file:///sdcard/a.pdf', 'intent://scan', 'data:text/html,hi', 'ftp://a.com/x', 'https://bad host/x']) {
      await adapter.openExternal(bad);
    }
    expect(Browser.open).toHaveBeenCalledTimes(2);
  });

  it('saves, updates, deletes annotations and exports markdown via share, clipboard, or blob download without throwing', async () => {
    const adapter = createCapacitorAdapter();
    const created = await adapter.annotationSave(baseAnnotation);
    expect(created.id).toBeTruthy();
    expect(created.createdAt).toBeTruthy();

    const updated = await adapter.annotationSave({ ...baseAnnotation, id: created.id, note: 'Updated thought' });
    expect(updated.id).toBe(created.id);
    expect(await adapter.annotationsList('gutenberg:1342')).toHaveLength(1);
    expect((await adapter.annotationsList('gutenberg:1342'))[0].note).toBe('Updated thought');
    expect((await adapter.getStats()).totalAnnotations).toBe(1);

    // 1) Native share succeeds.
    const shareMock = vi.fn(async (_data: { title: string; text: string }) => undefined);
    vi.stubGlobal('navigator', { share: shareMock });
    capMock.nativePlatform = true;
    const shared = await adapter.annotationsExportMarkdown('gutenberg:1342');
    expect(shared.canceled).toBe(false);
    expect(shared.markdown).toContain('It is a truth universally acknowledged');
    expect(shared.markdown).toContain('Pride and Prejudice');
    expect(shareMock).toHaveBeenCalledTimes(1);
    expect(shareMock.mock.calls[0][0]).toMatchObject({ text: shared.markdown });

    // 2) Share rejects -> falls back to clipboard without throwing.
    const writeTextMock = vi.fn(async () => undefined);
    const rejectingShare = vi.fn(async () => { throw new Error('AbortError: share cancelled'); });
    vi.stubGlobal('navigator', { share: rejectingShare, clipboard: { writeText: writeTextMock } });
    const clipped = await adapter.annotationsExportMarkdown('gutenberg:1342');
    expect(clipped.markdown).toBe(shared.markdown);
    expect(rejectingShare).toHaveBeenCalledTimes(1);
    expect(writeTextMock).toHaveBeenCalledWith(shared.markdown);

    // 3) Non-native with DOM -> clean blob download.
    vi.stubGlobal('navigator', {});
    capMock.nativePlatform = false;
    const clickSpy = vi.fn();
    const removeSpy = vi.fn();
    const fakeAnchor = { href: '', download: '', rel: '', style: { display: '' }, click: clickSpy, remove: removeSpy };
    vi.stubGlobal('document', {
      createElement: (tag: string) => (tag === 'a' ? fakeAnchor : {}),
      body: { appendChild: vi.fn() },
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-annotations');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const downloaded = await adapter.annotationsExportMarkdown('gutenberg:1342');
    expect(downloaded.canceled).toBe(false);
    expect(downloaded.markdown).toContain('Updated thought');
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(removeSpy).toHaveBeenCalledTimes(1);
    expect(fakeAnchor.href).toBe('blob:mock-annotations');
    expect(fakeAnchor.download).toMatch(/\.md$/);
    vi.unstubAllGlobals();

    // 4) Plain Node environment with no DOM/navigator APIs at all -> never throws.
    capMock.nativePlatform = false;
    const fallback = await adapter.annotationsExportMarkdown();
    expect(fallback.canceled).toBe(false);
    expect(fallback.markdown).toContain('Updated thought');

    // Delete annotation.
    await adapter.annotationDelete(created.id);
    expect(await adapter.annotationsList()).toHaveLength(0);
    expect((await adapter.getStats()).totalAnnotations).toBe(0);
  });

  it('round-trips libraryAdd, progressSave, libraryList, and stats across fresh adapter instances', async () => {
    const adapter = createCapacitorAdapter();
    const samples = await adapter.libraryList();
    const book = makeBook('gutenberg:1342', 'gutenberg', { title: 'Pride and Prejudice' });
    const entry = await adapter.libraryAdd(book);
    expect(entry.progress.percent).toBe(0);
    expect(await adapter.libraryList()).toEqual([entry, ...samples]);

    const nowIso = new Date().toISOString();
    await adapter.progressSave({
      bookId: book.id,
      chapterIndex: 4,
      scrollFraction: 0.37,
      percent: 37,
      minutesReadDelta: 12,
      updatedAt: nowIso,
    });
    const list1 = await adapter.libraryList();
    expect(list1[0].progress.chapterIndex).toBe(4);
    expect(list1[0].progress.scrollFraction).toBe(0.37);
    expect(list1[0].progress.percent).toBe(37);
    expect(list1[0].finished).toBe(false);
    expect('minutesReadDelta' in list1[0].progress).toBe(false);
    const stats1 = await adapter.getStats();
    expect(stats1.totalBooks).toBe(4);
    expect(stats1.totalMinutesRead).toBe(12);

    await adapter.progressSave({
      bookId: book.id,
      chapterIndex: 59,
      scrollFraction: 1,
      percent: 99,
      minutesReadDelta: 3,
      updatedAt: new Date().toISOString(),
    });

    // Fresh adapter instance rehydrates from @capacitor/preferences.
    const freshAdapter = createCapacitorAdapter();
    const persistedList = await freshAdapter.libraryList();
    expect(persistedList).toHaveLength(4);
    expect(persistedList[0].minutesRead).toBe(15);
    expect(persistedList[0].book.title).toBe('Pride and Prejudice');
    expect(persistedList[0].progress.percent).toBe(99);
    expect(persistedList[0].finished).toBe(true);
    const stats2 = await freshAdapter.getStats();
    expect(stats2.finishedBooks).toBe(1);
    expect(stats2.totalMinutesRead).toBe(15);

    await freshAdapter.libraryRemove(book.id);
    expect(await adapter.libraryList()).toEqual(samples);
  });
});
