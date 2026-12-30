import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CacheSettings, LoadedBookContent } from '../src/shared/types';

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
      if (!recursive && !dirs.has(keyOf(parent, dir))) {
        throw new Error('Parent directory does not exist: ' + parent);
      }
      mkdirInternal(parent, dir, true);
    }
    dirs.set(k, Date.now());
  }

  function reset() {
    files.clear();
    dirs.clear();
  }

  function seedFile(path: string, data: string | Uint8Array, directory = 'CACHE', mtime = Date.now()): void {
    const clean = norm(path);
    mkdirInternal(clean.includes('/') ? clean.slice(0, clean.lastIndexOf('/')) : '', directory, true);
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
    files.set(keyOf(clean, directory), { bytes, mtime, ctime: mtime });
  }

  function readTextSeed(path: string, directory = 'CACHE'): string | null {
    const f = files.get(keyOf(path, directory));
    return f ? new TextDecoder().decode(f.bytes) : null;
  }

  return {
    files,
    dirs,
    reset,
    seedFile,
    readTextSeed,
    hasDir: (path: string, directory = 'CACHE') => dirs.has(keyOf(path, directory)),
    hasFile: (path: string, directory = 'CACHE') => files.has(keyOf(path, directory)),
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
        if (opts.recursive === false) throw new Error('Parent directory missing: ' + parent);
        mkdirInternal(parent, dir, true);
      }
      let bytes: Uint8Array;
      if (opts.data instanceof Uint8Array) {
        bytes = new Uint8Array(opts.data);
      } else if (typeof Blob !== 'undefined' && opts.data instanceof Blob) {
        bytes = new Uint8Array(await opts.data.arrayBuffer());
      } else if (opts.encoding) {
        bytes = new TextEncoder().encode(String(opts.data));
      } else {
        bytes = new Uint8Array(Buffer.from(String(opts.data), 'base64'));
      }
      const now = Date.now();
      const prev = files.get(keyOf(clean, dir));
      files.set(keyOf(clean, dir), { bytes, mtime: now, ctime: prev?.ctime ?? now });
      return { uri: uriOf(keyOf(clean, dir)) };
    },
    async mkdir(opts: PathOpts) {
      mkdirInternal(opts.path, opts.directory ?? 'CACHE', opts.recursive !== false);
      return {};
    },
    async readdir(opts: { path: string; directory?: string }) {
      const dir = opts.directory ?? 'CACHE';
      const clean = norm(opts.path);
      if (clean && !dirs.has(keyOf(clean, dir))) {
        throw new Error('Directory does not exist: ' + dir + ':' + clean);
      }
      const prefix = `${dir}:${clean ? clean + '/' : ''}`;
      const out = new Map<string, { name: string; type: 'directory' | 'file'; size: number; mtime: number; uri: string }>();
      for (const [dk, mtime] of dirs) {
        if (!dk.startsWith(prefix)) continue;
        const rel = dk.slice(prefix.length);
        if (rel && !rel.includes('/')) {
          out.set(rel, { name: rel, type: 'directory', size: 0, mtime, uri: uriOf(dk) });
        }
      }
      for (const [fk, f] of files) {
        if (!fk.startsWith(prefix)) continue;
        const rel = fk.slice(prefix.length);
        if (rel && !rel.includes('/')) {
          out.set(rel, { name: rel, type: 'file', size: f.bytes.byteLength, mtime: f.mtime, uri: uriOf(fk) });
        }
      }
      return { files: Array.from(out.values()) };
    },
    async rmdir(opts: PathOpts) {
      const k = keyOf(opts.path, opts.directory);
      if (!dirs.has(k)) throw new Error('Directory does not exist: ' + k);
      const prefix = k + '/';
      if (opts.recursive === false) {
        for (const dk of dirs.keys()) if (dk.startsWith(prefix)) throw new Error('Directory not empty');
        for (const fk of files.keys()) if (fk.startsWith(prefix)) throw new Error('Directory not empty');
      }
      for (const dk of Array.from(dirs.keys())) if (dk === k || dk.startsWith(prefix)) dirs.delete(dk);
      for (const fk of Array.from(files.keys())) if (fk.startsWith(prefix)) files.delete(fk);
    },
    async deleteFile(opts: { path: string; directory?: string }) {
      const k = keyOf(opts.path, opts.directory);
      if (!files.has(k)) throw new Error('File does not exist: ' + k);
      files.delete(k);
    },
    async stat(opts: { path: string; directory?: string }) {
      const k = keyOf(opts.path, opts.directory);
      const f = files.get(k);
      if (f) return { name: norm(opts.path).split('/').pop() ?? '', type: 'file', size: f.bytes.byteLength, mtime: f.mtime, uri: uriOf(k) };
      const dm = dirs.get(k);
      if (dm !== undefined) return { name: norm(opts.path).split('/').pop() ?? '', type: 'directory', size: 0, mtime: dm, uri: uriOf(k) };
      throw new Error('Not found: ' + k);
    },
  };
});

const capMock = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
  get: vi.fn(),
}));

vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...actual,
    Capacitor: { ...actual.Capacitor, isNativePlatform: capMock.isNativePlatform },
    CapacitorHttp: { ...actual.CapacitorHttp, get: capMock.get },
  };
});

vi.mock('@capacitor/filesystem', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/filesystem')>();
  return {
    ...actual,
    Filesystem: {
      readFile: vi.fn(fsImpl.readFile),
      writeFile: vi.fn(fsImpl.writeFile),
      mkdir: vi.fn(fsImpl.mkdir),
      readdir: vi.fn(fsImpl.readdir),
      rmdir: vi.fn(fsImpl.rmdir),
      stat: vi.fn(fsImpl.stat),
      deleteFile: vi.fn(fsImpl.deleteFile),
    },
  };
});

vi.mock('@capacitor/preferences', () => ({
  Preferences: { get: vi.fn(), set: vi.fn(), remove: vi.fn(), clear: vi.fn() },
}));

vi.mock('@capacitor/browser', () => ({
  Browser: { open: vi.fn(), close: vi.fn() },
}));

import { Filesystem } from '@capacitor/filesystem';
import { DEFAULT_CACHE_SETTINGS } from '../src/shared/constants';
import {
  MOBILE_CACHE_SCHEMA_VERSION,
  createCapacitorCache,
  mobileBookKey,
  planMobileCacheEvictions,
  type MobileCacheIndex,
} from '../src/mobile/capacitorCache';
import { base64ToUint8Array, uint8ArrayToBase64 } from '../src/mobile/capacitorHttp';
import { detectRuntime } from '../src/shared/platform';

function makeContent(bookId: string, overrides: Partial<LoadedBookContent> = {}): LoadedBookContent {
  return {
    bookId,
    source: 'gutenberg',
    title: 'Title ' + bookId,
    authors: ['Author'],
    language: 'en',
    chapters: [{
      id: bookId + ':0',
      title: 'Chapter 1',
      html: '<p>Hello world</p>',
      plainText: 'Hello world',
      wordCount: 2,
      index: 0,
    }],
    format: 'chapters',
    totalWords: 2,
    cachedAt: new Date().toISOString(),
    fromCache: false,
    ...overrides,
  };
}

function seedDiskBook(bookId: string, lastAccessedAt: number, padBytes = 100, isLocal = false): { key: string; dir: string } {
  const key = mobileBookKey(bookId);
  const dir = `folio-books/${key}`;
  const content = makeContent(bookId, { source: isLocal ? 'local' : 'gutenberg' });
  fsImpl.seedFile(`${dir}/content.json`, JSON.stringify({ ...content, schemaVersion: MOBILE_CACHE_SCHEMA_VERSION, pad: 'x'.repeat(padBytes) }));
  const indexRaw = fsImpl.readTextSeed('folio-books/cache-index.json');
  const index: MobileCacheIndex = indexRaw ? JSON.parse(indexRaw) as MobileCacheIndex : {};
  index[key] = { bookId, key, lastAccessedAt, sizeBytes: padBytes, isLocal };
  fsImpl.seedFile('folio-books/cache-index.json', JSON.stringify(index));
  return { key, dir };
}

const diskSettings: CacheSettings = { ttlDays: 7, maxSizeMb: 300, memoryOnly: false };
const memorySettings: CacheSettings = { ttlDays: 7, maxSizeMb: 300, memoryOnly: true };

describe('Capacitor mobile cache & transport utilities', () => {
  it('generates deterministic 16-hex filesystem-safe keys', () => {
    const a = mobileBookKey('gutenberg:1342');
    const b = mobileBookKey('gutenberg:1342');
    const c = mobileBookKey('gutenberg:205');
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('round-trips binary Uint8Array through base64 accurately', () => {
    const sample = new Uint8Array([0, 1, 2, 127, 128, 200, 255, 37, 80, 68, 70, 45]);
    const b64 = uint8ArrayToBase64(sample);
    const decoded = base64ToUint8Array(b64);
    expect(Array.from(decoded)).toEqual(Array.from(sample));
  });

  it('round-trips multi-megabyte buffers without stack overflow in both Node and WebView (no Buffer) paths', () => {
    const size = 3 * 1024 * 1024 + 37;
    const sample = new Uint8Array(size);
    for (let i = 0; i < size; i++) sample[i] = (i * 31 + 7) % 256;
    const SavedBuffer = globalThis.Buffer;

    // Node Buffer path
    expect(SavedBuffer.from(base64ToUint8Array(uint8ArrayToBase64(sample))).equals(SavedBuffer.from(sample))).toBe(true);

    // Android WebView path (no global Buffer, relies on btoa/atob + chunked conversion)
    let b64Web = '';
    let decodedWeb: Uint8Array = new Uint8Array(0);
    try {
      vi.stubGlobal('Buffer', undefined);
      b64Web = uint8ArrayToBase64(sample);
      decodedWeb = base64ToUint8Array(b64Web);
      expect(decodedWeb.byteLength).toBe(size);
      expect(decodedWeb[0]).toBe(sample[0]);
      expect(decodedWeb[size - 1]).toBe(sample[size - 1]);
      expect(uint8ArrayToBase64(sample)).toBe(b64Web);
    } finally {
      vi.unstubAllGlobals();
      globalThis.Buffer = SavedBuffer;
    }
    expect(SavedBuffer.from(b64Web, 'base64').equals(SavedBuffer.from(sample))).toBe(true);
    expect(SavedBuffer.from(decodedWeb.buffer, decodedWeb.byteOffset, decodedWeb.byteLength).equals(SavedBuffer.from(sample))).toBe(true);

    // Data URI prefix + embedded whitespace are tolerated.
    const wrapped = 'data:application/octet-stream;base64, ' + b64Web.slice(0, 80) + '\n' + b64Web.slice(80);
    const fromWrapped = base64ToUint8Array(wrapped);
    expect(SavedBuffer.from(fromWrapped.buffer, fromWrapped.byteOffset, fromWrapped.byteLength).equals(SavedBuffer.from(sample))).toBe(true);
  });

  it('evicts expired and LRU-excess online books while never evicting local: imports', () => {
    const now = 1_700_000_000_000;
    const index: MobileCacheIndex = {
      kExpired: {
        bookId: 'gutenberg:1',
        key: 'kExpired',
        lastAccessedAt: now - 10 * 86_400_000,
        sizeBytes: 500_000,
        isLocal: false,
      },
      kOldest: {
        bookId: 'gutenberg:2',
        key: 'kOldest',
        lastAccessedAt: now - 2 * 86_400_000,
        sizeBytes: 700_000,
        isLocal: false,
      },
      kNewest: {
        bookId: 'gutenberg:3',
        key: 'kNewest',
        lastAccessedAt: now - 10_000,
        sizeBytes: 700_000,
        isLocal: false,
      },
      kLocal: {
        bookId: 'local:abcdef0123456789',
        key: 'kLocal',
        lastAccessedAt: now - 90 * 86_400_000,
        sizeBytes: 5_000_000,
        isLocal: true,
      },
    };

    const plan = planMobileCacheEvictions(
      index,
      { ttlDays: 7, maxSizeMb: 1, memoryOnly: false },
      'cleanup',
      now,
    );
    expect(plan.evictKeys).toEqual(['kExpired', 'kOldest']);
    expect(Object.keys(plan.remaining).sort()).toEqual(['kLocal', 'kNewest']);
    expect(plan.bookCount).toBe(1);
    expect(plan.totalBytes).toBe(700_000);

    const cleared = planMobileCacheEvictions(
      index,
      { ttlDays: 7, maxSizeMb: 300, memoryOnly: false },
      'clear',
      now,
    );
    expect(cleared.evictKeys.sort()).toEqual(['kExpired', 'kNewest', 'kOldest']);
    expect(Object.keys(cleared.remaining)).toEqual(['kLocal']);
    expect(cleared.bookCount).toBe(0);
    expect(cleared.totalBytes).toBe(0);
  });

  it('detects web runtime safely in non-Electron Node test environment', () => {
    expect(detectRuntime()).toBe('web');
  });
});

describe('createCapacitorCache (disk-backed with mocked Capacitor Filesystem)', () => {
  beforeEach(() => {
    fsImpl.reset();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports zero stats without crashing or creating files when cache directory does not exist yet', async () => {
    const cache = createCapacitorCache();
    const stats = await cache.getStats(diskSettings);
    expect(stats).toMatchObject({ totalBytes: 0, bookCount: 0, evictedCount: 0, memoryOnly: false });
    const cleanupStats = await cache.cleanup(diskSettings);
    expect(cleanupStats.bookCount).toBe(0);
    const memCleanup = await cache.cleanup(memorySettings);
    expect(memCleanup.bookCount).toBe(0);
    // Empty cache must never create cache-index.json or mkdir folio-books.
    expect(vi.mocked(Filesystem.writeFile)).not.toHaveBeenCalled();
    expect(vi.mocked(Filesystem.mkdir)).not.toHaveBeenCalled();
    expect(fsImpl.hasDir('folio-books')).toBe(false);
    expect(fsImpl.files.size).toBe(0);
  });

  it('evicts expired books by TTL and keeps fresh ones and local imports on disk', async () => {
    const cache = createCapacitorCache();
    const now = Date.now();
    const expired = seedDiskBook('gutenberg:expired', now - 10 * 86_400_000);
    const fresh = seedDiskBook('gutenberg:fresh', now - 1 * 86_400_000);
    const local = seedDiskBook('local:0123456789abcdef', now - 90 * 86_400_000, 100, true);
    // Imported original in Directory.Data must never be touched by cache cleanup.
    fsImpl.seedFile('folio-local/0123456789abcdef/source.txt', 'local manuscript', 'DATA');
    const onlineBefore = await cache.getStats(diskSettings);
    expect(onlineBefore.bookCount).toBe(2); // excludes local
    expect(onlineBefore.totalBytes).toBeGreaterThan(0);

    const stats = await cache.cleanup(diskSettings);
    expect(stats.evictedCount).toBe(1);
    expect(stats.bookCount).toBe(1);
    expect(stats.lastCleanupAt).toBeTruthy();
    expect(fsImpl.hasFile(`${expired.dir}/content.json`)).toBe(false);
    expect(fsImpl.hasFile(`${fresh.dir}/content.json`)).toBe(true);
    expect(fsImpl.hasFile(`${local.dir}/content.json`)).toBe(true);
    expect(fsImpl.hasFile('folio-local/0123456789abcdef/source.txt', 'DATA')).toBe(true);

    const cleared = await cache.clearOnlineCache(diskSettings);
    expect(cleared.bookCount).toBe(0);
    expect(fsImpl.hasFile(`${fresh.dir}/content.json`)).toBe(false);
    expect(fsImpl.hasFile(`${local.dir}/content.json`)).toBe(true);
  });

  it('evicts least-recently-used books first in order until under maxSizeMb', async () => {
    const cache = createCapacitorCache();
    const now = Date.now();
    // Overwrite index timestamps cleanly in oldest -> newest order.
    const oldest = seedDiskBook('gutenberg:old', now - 30_000, 700_000);
    const mid = seedDiskBook('gutenberg:mid', now - 20_000, 700_000);
    const newest = seedDiskBook('gutenberg:new', now - 10_000, 700_000);

    const stats = await cache.cleanup({ ttlDays: 30, maxSizeMb: 1, memoryOnly: false });
    expect(fsImpl.hasFile(`${oldest.dir}/content.json`)).toBe(false);
    expect(fsImpl.hasFile(`${mid.dir}/content.json`)).toBe(false);
    expect(fsImpl.hasFile(`${newest.dir}/content.json`)).toBe(true);
    expect(stats.evictedCount).toBe(2);
    expect(stats.bookCount).toBe(1);
    expect(stats.totalBytes).toBeLessThan(1024 * 1024);
  });

  it('respects schemaVersion 3, updates lastAccessedAt on disk hit only when !memoryOnly, and cleans corrupt entries', async () => {
    expect(MOBILE_CACHE_SCHEMA_VERSION).toBe(3);
    const cache = createCapacitorCache();
    await cache.writeCachedBook(makeContent('gutenberg:10'), undefined, diskSettings);
    const key = mobileBookKey('gutenberg:10');

    // Backdate index entry to verify read touches it.
    const backdated: MobileCacheIndex = {
      [key]: { bookId: 'gutenberg:10', key, lastAccessedAt: 1000, sizeBytes: 100, isLocal: false },
    };
    fsImpl.seedFile('folio-books/cache-index.json', JSON.stringify(backdated));
    const hit = await cache.readCachedBook('gutenberg:10', diskSettings);
    expect(hit?.content.fromCache).toBe(true);
    expect(hit?.content.chapters.length).toBe(1);
    const touchedIndex = JSON.parse(fsImpl.readTextSeed('folio-books/cache-index.json')!) as MobileCacheIndex;
    expect(touchedIndex[key].lastAccessedAt).toBeGreaterThan(1000);

    // memoryOnly read never reads or mutates disk cache / index.
    const writesBefore = vi.mocked(Filesystem.writeFile).mock.calls.length;
    const memMiss = await cache.readCachedBook('gutenberg:10', memorySettings);
    expect(memMiss).toBeNull();
    expect(vi.mocked(Filesystem.writeFile).mock.calls.length).toBe(writesBefore);

    // Wrong schemaVersion is rejected and cleaned.
    const staleContent = JSON.stringify({ ...makeContent('gutenberg:old-schema'), schemaVersion: MOBILE_CACHE_SCHEMA_VERSION + 1 });
    fsImpl.seedFile(`folio-books/${key}/content.json`, staleContent);
    expect(await cache.readCachedBook('gutenberg:10', diskSettings)).toBeNull();
    expect(fsImpl.hasDir(`folio-books/${key}`)).toBe(false);

    // Corrupt JSON is ignored without throwing and cleaned up.
    const book2 = makeContent('gutenberg:11');
    await cache.writeCachedBook(book2, undefined, diskSettings);
    const key2 = mobileBookKey('gutenberg:11');
    fsImpl.seedFile(`folio-books/${key2}/content.json`, '{"broken": ', 'CACHE');
    expect(await cache.readCachedBook('gutenberg:11', diskSettings)).toBeNull();
    expect(fsImpl.hasDir(`folio-books/${key2}`)).toBe(false);
  });

  it('writes zero cache files when memoryOnly is enabled and serves reads from memory', async () => {
    const cache = createCapacitorCache();
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3, 4, 5]);
    await cache.writeCachedBook(makeContent('gutenberg:mem', { format: 'pdf', chapters: [] }), pdf, memorySettings);
    expect(vi.mocked(Filesystem.writeFile)).not.toHaveBeenCalled();
    expect(vi.mocked(Filesystem.mkdir)).not.toHaveBeenCalled();
    expect(fsImpl.files.size).toBe(0);

    const hit = await cache.readCachedBook('gutenberg:mem', memorySettings);
    expect(hit?.content.fromCache).toBe(true);
    expect(hit?.pdf && Array.from(hit.pdf)).toEqual(Array.from(pdf));
    expect(await cache.readPdfBytes('gutenberg:mem')).toEqual(pdf);
    expect((await cache.getStats(memorySettings)).bookCount).toBe(0);
  });

  it('cleanup in memoryOnly mode still evicts legacy expired and oversized disk cache files', async () => {
    const cache = createCapacitorCache();
    const now = Date.now();
    const legacyExpired = seedDiskBook('gutenberg:legacy-old', now - 20 * 86_400_000, 500);
    const legacyLargeOld = seedDiskBook('gutenberg:legacy-large', now - 2 * 86_400_000, 900_000);
    const legacyLargeNew = seedDiskBook('gutenberg:legacy-new', now - 1 * 86_400_000, 900_000);
    const local = seedDiskBook('local:fedcba9876543210', now - 60 * 86_400_000, 50, true);

    const stats = await cache.cleanup({ ttlDays: 7, maxSizeMb: 1, memoryOnly: true });
    expect(stats.memoryOnly).toBe(true);
    expect(fsImpl.hasDir(legacyExpired.dir)).toBe(false);
    expect(fsImpl.hasDir(legacyLargeOld.dir)).toBe(false);
    expect(fsImpl.hasDir(legacyLargeNew.dir)).toBe(true); // only newest fits under 1 MB cap
    expect(fsImpl.hasDir(local.dir)).toBe(true);

    // Index was rewritten without the evicted entries and remains valid JSON.
    const persisted = JSON.parse(fsImpl.readTextSeed('folio-books/cache-index.json')!) as MobileCacheIndex;
    expect(Object.keys(persisted)).not.toContain(legacyExpired.key);
    expect(Object.keys(persisted)).not.toContain(legacyLargeOld.key);
    expect(Object.keys(persisted)).toContain(legacyLargeNew.key);
  });

  it('recovers from a corrupt cache-index.json by scanning disk directories and rewrites a valid index', async () => {
    const cache = createCapacitorCache();
    const now = Date.now();
    const a = seedDiskBook('gutenberg:recover-a', now - 1000, 1234);
    const b = seedDiskBook('gutenberg:recover-b', now - 2000, 5678);
    // Corrupt index file on disk.
    fsImpl.seedFile('folio-books/cache-index.json', '{"not-valid-json":', 'CACHE');

    const stats = await cache.getStats(diskSettings);
    expect(stats.bookCount).toBe(2);
    expect(stats.totalBytes).toBeGreaterThan(6000);

    await cache.cleanup(diskSettings);
    const repaired = JSON.parse(fsImpl.readTextSeed('folio-books/cache-index.json')!) as MobileCacheIndex;
    expect(Object.keys(repaired).sort()).toEqual([a.key, b.key].sort());
  });

  it('persists PDF and local imports to disk and reads them back accurately', async () => {
    const cache = createCapacitorCache();
    const pdf = new Uint8Array(80_000);
    for (let i = 0; i < pdf.length; i++) pdf[i] = (i * 13) % 256;
    await cache.writeCachedBook(
      makeContent('arxiv:2301.00001', { source: 'arxiv', format: 'pdf', chapters: [] }),
      pdf,
      diskSettings,
    );
    const hit = await cache.readCachedBook('arxiv:2301.00001', diskSettings);
    expect(hit?.content.format).toBe('pdf');
    expect(hit?.pdf).toBeDefined();
    expect(Buffer.from(hit!.pdf!).equals(Buffer.from(pdf))).toBe(true);
    expect(Buffer.from(await cache.readPdfBytes('arxiv:2301.00001')).equals(Buffer.from(pdf))).toBe(true);

    const bytes = new Uint8Array([65, 66, 67, 0, 255]);
    const rel = await cache.saveLocalImport('abc123', 'pdf', bytes);
    expect(rel).toBe('folio-local/abc123/source.pdf');
    expect(Buffer.from(await cache.readLocalImport(rel)).equals(Buffer.from(bytes))).toBe(true);
    await expect(cache.readLocalImport('../etc/passwd')).rejects.toThrow();
  });

  it('auto-invalidates legacy custom_rule caches missing sourceUrl (old 40-chapter ~100k-word cap)', async () => {
    const cache = createCapacitorCache();
    const legacy = makeContent('custom_rule:rule-old:book1', {
      source: 'custom_rule',
      chapters: Array.from({ length: 40 }, (_, i) => ({
        id: `ch-${i}`,
        index: i,
        title: `第${i + 1}章`,
        html: '<p>正文内容</p>',
        plainText: '正文内容',
        wordCount: 2500,
      })),
    });
    await cache.writeCachedBook(legacy, undefined, diskSettings);
    const hit = await cache.readCachedBook('custom_rule:rule-old:book1', diskSettings);
    expect(hit).toBeNull();

    const modern = makeContent('custom_rule:rule-old:book2', {
      source: 'custom_rule',
      chapters: [
        { id: 'ch-0', index: 0, title: '第1章', html: '<p>正文</p>', plainText: '正文', wordCount: 2, sourceUrl: 'https://example.org/1.html', loaded: true },
        { id: 'ch-1', index: 1, title: '第2章', html: '', plainText: '', wordCount: 0, sourceUrl: 'https://example.org/2.html', loaded: false },
      ],
    });
    await cache.writeCachedBook(modern, undefined, diskSettings);
    const validHit = await cache.readCachedBook('custom_rule:rule-old:book2', diskSettings);
    expect(validHit?.content.chapters).toHaveLength(2);
    expect(validHit?.content.chapters[1].loaded).toBe(false);
  });
});
