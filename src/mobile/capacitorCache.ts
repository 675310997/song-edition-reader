import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { DEFAULT_CACHE_SETTINGS } from '../shared/constants';
import type { CacheSettings, CacheStats, LoadedBookContent } from '../shared/types';
import { base64ToUint8Array, uint8ArrayToBase64 } from './capacitorHttp';

// Must stay aligned with SCHEMA_VERSION in src/main/content/bookLoader.ts (v3).
export const MOBILE_CACHE_SCHEMA_VERSION = 3;
const CACHE_ROOT = 'folio-books';
const LOCAL_ROOT = 'folio-local';
const INDEX_PATH = `${CACHE_ROOT}/cache-index.json`;
const CACHE_KEY_RE = /^[a-f0-9]{16}$/i;

export interface MobileCacheEntry {
  bookId: string;
  key: string;
  lastAccessedAt: number;
  sizeBytes: number;
  isLocal: boolean;
  hasPdf?: boolean;
}

export type MobileCacheIndex = Record<string, MobileCacheEntry>;

interface DirItem {
  name: string;
  type: 'directory' | 'file';
  size: number;
  mtime: number;
}

function isLocalEntry(entry: Pick<MobileCacheEntry, 'isLocal' | 'bookId'> | undefined): boolean {
  if (!entry) return false;
  return entry.isLocal === true ||
    (typeof entry.bookId === 'string' && entry.bookId.startsWith('local:'));
}

function safeSize(size: unknown): number {
  return typeof size === 'number' && Number.isFinite(size) && size > 0 ? size : 0;
}

function parseTimestamp(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
  }
  return NaN;
}

function safeJsonParse(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Pure FNV-1a 64-bit hex key (browser & Android safe, deterministic, filesystem-safe). */
export function mobileBookKey(bookId: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bookId.length; i++) {
    const c = bookId.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/** Pure TTL + LRU eviction planner shared with unit tests. Never evicts local imports. */
export function planMobileCacheEvictions(
  index: MobileCacheIndex,
  settings: CacheSettings,
  mode: 'cleanup' | 'clear',
  nowMs = Date.now(),
): { evictKeys: string[]; remaining: MobileCacheIndex; totalBytes: number; bookCount: number } {
  const remaining: MobileCacheIndex = { ...index };
  const online = Object.entries(index)
    .filter(([, entry]) => entry && typeof entry === 'object' && !isLocalEntry(entry))
    .sort((a, b) => {
      const ta = Number.isFinite(a[1].lastAccessedAt) ? a[1].lastAccessedAt : 0;
      const tb = Number.isFinite(b[1].lastAccessedAt) ? b[1].lastAccessedAt : 0;
      return ta - tb;
    });

  let totalBytes = online.reduce((sum, [, entry]) => sum + safeSize(entry.sizeBytes), 0);
  let bookCount = online.length;
  const cutoff = nowMs - settings.ttlDays * 86_400_000;
  const limit = settings.maxSizeMb * 1024 * 1024;
  const evictKeys: string[] = [];

  for (const [key, entry] of online) {
    const lastAccessedAt = Number.isFinite(entry.lastAccessedAt) ? entry.lastAccessedAt : 0;
    if (mode !== 'clear' && lastAccessedAt >= cutoff && totalBytes <= limit) break;
    evictKeys.push(key);
    delete remaining[key];
    totalBytes = Math.max(0, totalBytes - safeSize(entry.sizeBytes));
    bookCount -= 1;
  }

  return { evictKeys, remaining, totalBytes, bookCount };
}

export function createCapacitorCache() {
  const memory = new Map<string, { content: LoadedBookContent; pdf?: Uint8Array }>();
  let lastCleanupAt: string | undefined;
  let evictedCount = 0;
  // Serialize read-modify-write cycles on cache-index.json so concurrent loads cannot clobber each other.
  let queue = Promise.resolve();
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.then(work);
    queue = result.then(() => undefined, () => undefined);
    return result;
  }

  async function readTextFile(path: string, directory: Directory = Directory.Cache): Promise<string | null> {
    try {
      const { data } = await Filesystem.readFile({ path, directory, encoding: Encoding.UTF8 });
      return typeof data === 'string' ? data : await data.text();
    } catch {
      return null;
    }
  }

  async function readBinaryFile(path: string, directory: Directory): Promise<Uint8Array> {
    const res = await Filesystem.readFile({ path, directory });
    if (typeof res.data === 'string') return base64ToUint8Array(res.data);
    if (typeof Blob !== 'undefined' && res.data instanceof Blob) {
      return new Uint8Array(await res.data.arrayBuffer());
    }
    return new Uint8Array();
  }

  async function readIndexFile(): Promise<{ index: MobileCacheIndex; exists: boolean }> {
    const raw = await readTextFile(INDEX_PATH);
    if (raw === null) return { index: {}, exists: false };
    const parsed = safeJsonParse(raw);
    if (!parsed) return { index: {}, exists: true };
    const clean: MobileCacheIndex = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === 'object' && !Array.isArray(v) && CACHE_KEY_RE.test(k)) {
        clean[k] = v as unknown as MobileCacheEntry;
      }
    }
    return { index: clean, exists: true };
  }

  async function readIndex(): Promise<MobileCacheIndex> {
    return (await readIndexFile()).index;
  }

  async function writeIndex(index: MobileCacheIndex): Promise<void> {
    await Filesystem.mkdir({ path: CACHE_ROOT, directory: Directory.Cache, recursive: true }).catch(() => {});
    await Filesystem.writeFile({
      path: INDEX_PATH,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
      data: JSON.stringify(index),
      recursive: true,
    });
  }

  async function listCacheDir(path: string): Promise<DirItem[]> {
    try {
      const { files } = await Filesystem.readdir({ path, directory: Directory.Cache });
      if (!Array.isArray(files)) return [];
      const out: DirItem[] = [];
      for (const f of files) {
        const item: DirItem | null = typeof f === 'string'
          ? { name: f, type: 'directory', size: 0, mtime: 0 }
          : f && typeof f.name === 'string'
            ? {
                name: f.name,
                type: f.type === 'file' ? 'file' : 'directory',
                size: safeSize(f.size),
                mtime: typeof f.mtime === 'number' && Number.isFinite(f.mtime) ? f.mtime : 0,
              }
            : null;
        if (item && item.name !== '.' && item.name !== '..' && !/[/\\]/.test(item.name)) out.push(item);
      }
      return out;
    } catch {
      return []; // Cache root does not exist yet.
    }
  }

  async function measureDirBytes(dir: string, fallback: number): Promise<number> {
    const items = await listCacheDir(dir);
    let sum = 0;
    for (const item of items) {
      if (item.type === 'file') sum += item.size;
    }
    return sum > 0 ? sum : safeSize(fallback);
  }

  /** Reconciles index with actual 16-hex cache directories on disk (handles missing/corrupt index and orphan dirs). */
  async function scanDisk(): Promise<{ previous: MobileCacheIndex; index: MobileCacheIndex; indexExisted: boolean }> {
    const { index: previous, exists: indexExisted } = await readIndexFile();
    const dirs = await listCacheDir(CACHE_ROOT);
    const index: MobileCacheIndex = {};
    for (const item of dirs) {
      if (item.type !== 'directory' || !CACHE_KEY_RE.test(item.name)) continue;
      const key = item.name;
      const dir = `${CACHE_ROOT}/${key}`;
      const old = previous[key] as Partial<MobileCacheEntry> | undefined;
      let bookId = old && typeof old.bookId === 'string' ? old.bookId : '';
      let isLocal = old?.isLocal === true || (bookId && bookId.startsWith('local:'));
      let hasPdf = Boolean(old?.hasPdf);
      if (!bookId || !isLocal) {
        const contentRaw = await readTextFile(`${dir}/content.json`);
        const meta = contentRaw !== null ? safeJsonParse(contentRaw) : null;
        if (meta) {
          if (!bookId && typeof meta.bookId === 'string') bookId = meta.bookId;
          if (meta.source === 'local') isLocal = true;
          if (!old && meta.format === 'pdf') hasPdf = true;
        }
      }
      if (!bookId || bookId.startsWith('orphan:')) bookId = isLocal ? `local:${key}` : `orphan:${key}`;
      isLocal = isLocal || bookId.startsWith('local:');
      const parsedTime = old ? parseTimestamp(old.lastAccessedAt) : NaN;
      const lastAccessedAt = Number.isFinite(parsedTime) ? parsedTime : (item.mtime > 0 ? item.mtime : Date.now());
      const sizeBytes = await measureDirBytes(dir, old?.sizeBytes ?? 0);
      index[key] = { bookId, key, lastAccessedAt, sizeBytes, isLocal, hasPdf };
    }
    return { previous, index, indexExisted };
  }

  function onlineTotals(index: MobileCacheIndex): { totalBytes: number; bookCount: number } {
    let totalBytes = 0;
    let bookCount = 0;
    for (const entry of Object.values(index)) {
      if (!isLocalEntry(entry)) {
        totalBytes += safeSize(entry.sizeBytes);
        bookCount += 1;
      }
    }
    return { totalBytes, bookCount };
  }

  function touchMemory(key: string) {
    const hit = memory.get(key);
    if (hit) {
      memory.delete(key);
      memory.set(key, hit);
    }
    return hit;
  }

  async function removeCorruptEntry(key: string): Promise<void> {
    if (!CACHE_KEY_RE.test(key)) return;
    memory.delete(key);
    await Filesystem.rmdir({ path: `${CACHE_ROOT}/${key}`, directory: Directory.Cache, recursive: true }).catch(() => {});
    await serial(async () => {
      const index = await readIndex();
      if (index[key]) {
        delete index[key];
        await writeIndex(index).catch(() => {});
      }
    });
  }

  async function readCachedBook(
    bookId: string,
    settings: CacheSettings,
  ): Promise<{ content: LoadedBookContent; pdf?: Uint8Array } | null> {
    const key = mobileBookKey(bookId);
    if (settings.memoryOnly) {
      const hit = touchMemory(key);
      return hit ? { content: { ...hit.content, fromCache: true }, pdf: hit.pdf } : null;
    }
    const raw = await readTextFile(`${CACHE_ROOT}/${key}/content.json`);
    if (raw === null) return null;
    const parsed = safeJsonParse(raw) as (LoadedBookContent & { schemaVersion?: number }) | null;
    if (!parsed || parsed.schemaVersion !== MOBILE_CACHE_SCHEMA_VERSION || parsed.bookId !== bookId) {
      await removeCorruptEntry(key);
      return null;
    }

    let pdf: Uint8Array | undefined;
    if (parsed.format === 'pdf') {
      try {
        pdf = await readBinaryFile(`${CACHE_ROOT}/${key}/book.pdf`, Directory.Cache);
      } catch {
        pdf = undefined;
      }
      if (!pdf || pdf.byteLength === 0) {
        await removeCorruptEntry(key);
        return null;
      }
    } else if (
      !Array.isArray(parsed.chapters)
      || parsed.chapters.length === 0
      || (parsed.source === 'custom_rule' && parsed.chapters.every((c) => !c.sourceUrl))
    ) {
      await removeCorruptEntry(key);
      return null;
    }

    if (!settings.memoryOnly) {
      await serial(async () => {
        const index = await readIndex();
        if (index[key]) {
          index[key].lastAccessedAt = Date.now();
          await writeIndex(index).catch(() => {});
        }
      }).catch(() => {});
    }
    return { content: { ...parsed, fromCache: true }, pdf };
  }

  async function writeCachedBook(
    content: LoadedBookContent,
    pdf: Uint8Array | undefined,
    settings: CacheSettings,
  ): Promise<void> {
    const key = mobileBookKey(content.bookId);
    if (settings.memoryOnly) {
      memory.delete(key);
      memory.set(key, { content, pdf });
      if (memory.size > 8) memory.delete(memory.keys().next().value!);
      return;
    }
    const dir = `${CACHE_ROOT}/${key}`;
    await Filesystem.mkdir({ path: dir, directory: Directory.Cache, recursive: true }).catch(() => {});
    const jsonText = JSON.stringify({ ...content, schemaVersion: MOBILE_CACHE_SCHEMA_VERSION });
    await Filesystem.writeFile({
      path: `${dir}/content.json`,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
      data: jsonText,
      recursive: true,
    });
    if (pdf) {
      await Filesystem.writeFile({
        path: `${dir}/book.pdf`,
        directory: Directory.Cache,
        data: uint8ArrayToBase64(pdf),
        recursive: true,
      });
    }
    const sizeBytes = new TextEncoder().encode(jsonText).byteLength + (pdf?.byteLength ?? 0);
    await serial(async () => {
      const index = await readIndex();
      index[key] = {
        bookId: content.bookId,
        key,
        lastAccessedAt: Date.now(),
        sizeBytes,
        isLocal: content.source === 'local' || content.bookId.startsWith('local:'),
        hasPdf: Boolean(pdf),
      };
      await writeIndex(index);
    });
  }

  async function readPdfBytes(bookId: string): Promise<Uint8Array> {
    const key = mobileBookKey(bookId);
    const mem = touchMemory(key);
    if (mem?.pdf) return mem.pdf;
    return readBinaryFile(`${CACHE_ROOT}/${key}/book.pdf`, Directory.Cache);
  }

  function localImportPaths(slug: string, ext: string) {
    const safeSlug = slug.replace(/[^a-zA-Z0-9_-]/g, '');
    const safeExt = ext.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'txt';
    const dir = `${LOCAL_ROOT}/${safeSlug}`;
    return { dir, relPath: `${dir}/source.${safeExt}` };
  }

  async function saveLocalImport(slug: string, ext: string, bytes: Uint8Array): Promise<string> {
    const { relPath } = localImportPaths(slug, ext);
    await Filesystem.writeFile({
      path: relPath,
      directory: Directory.Data,
      data: uint8ArrayToBase64(bytes),
      recursive: true,
    });
    return relPath;
  }

  async function saveLocalImportFromUri(slug: string, ext: string, sourceUri: string): Promise<string> {
    const { dir, relPath } = localImportPaths(slug, ext);
    // copy 没有 writeFile 的 recursive 选项，需要先建目录。
    try {
      await Filesystem.mkdir({ path: dir, directory: Directory.Data, recursive: true });
    } catch (error) {
      if ((error as { code?: string })?.code !== 'OS-PLUG-FILE-0010') throw error;
    }
    try {
      await Filesystem.copy({ from: sourceUri, to: relPath, toDirectory: Directory.Data });
      return relPath;
    } catch {
      // 部分 Android 文件提供方不支持直接复制 content://，回退时严格限制 60 MB 上限避免 WebView OOM。
      const MAX_FALLBACK_IMPORT_BYTES = 60 * 1024 * 1024;
      const response = await fetch(Capacitor.convertFileSrc(sourceUri));
      if (!response.ok) throw new Error(`读取本地文件失败（HTTP ${response.status}）`);
      const contentLength = Number(response.headers?.get?.('content-length'));
      if (Number.isFinite(contentLength) && contentLength > MAX_FALLBACK_IMPORT_BYTES) {
        throw new Error('原生复制失败且文件超过 60 MB，无法安全导入');
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > MAX_FALLBACK_IMPORT_BYTES) {
        throw new Error('原生复制失败且文件超过 60 MB，无法安全导入');
      }
      return saveLocalImport(slug, ext, bytes);
    }
  }

  async function readLocalImport(relPath: string): Promise<Uint8Array> {
    if (!relPath.startsWith(`${LOCAL_ROOT}/`) || relPath.split('/').includes('..')) {
      throw new Error('无效的本地文件路径');
    }
    return readBinaryFile(relPath, Directory.Data);
  }

  async function getStats(settings: CacheSettings = DEFAULT_CACHE_SETTINGS): Promise<CacheStats> {
    const { index } = await scanDisk();
    const { totalBytes, bookCount } = onlineTotals(index);
    return { totalBytes, bookCount, evictedCount, lastCleanupAt, memoryOnly: settings.memoryOnly };
  }

  async function runEviction(
    mode: 'cleanup' | 'clear',
    settings: CacheSettings = DEFAULT_CACHE_SETTINGS,
  ): Promise<CacheStats> {
    return serial(async () => {
      const { previous, index, indexExisted } = await scanDisk();
      const plan = planMobileCacheEvictions(index, settings, mode);
      const remaining: MobileCacheIndex = { ...index };
      for (const key of plan.evictKeys) {
        if (!CACHE_KEY_RE.test(key) || isLocalEntry(index[key])) continue;
        await Filesystem.rmdir({ path: `${CACHE_ROOT}/${key}`, directory: Directory.Cache, recursive: true }).catch(() => {});
        memory.delete(key);
        delete remaining[key];
      }
      if (mode === 'clear') {
        for (const [k, entry] of memory) {
          if (entry.content.source !== 'local' && !entry.content.bookId.startsWith('local:')) memory.delete(k);
        }
      }
      const { totalBytes, bookCount } = onlineTotals(remaining);
      const prevOnlineCount = onlineTotals(index).bookCount;
      evictedCount = prevOnlineCount - bookCount;
      lastCleanupAt = new Date().toISOString();

      // Even in memoryOnly mode, legacy expired/oversized disk entries are removed above.
      // Never create a brand-new index file or cache directory when the cache is empty.
      const hasRemainingEntries = Object.keys(remaining).length > 0;
      const shouldWriteIndex = (hasRemainingEntries || indexExisted) && (
        !settings.memoryOnly
          ? (indexChanged(previous, remaining) || hasRemainingEntries)
          : mode === 'clear' || evictedCount > 0
      );
      if (shouldWriteIndex) await writeIndex(remaining).catch(() => {});

      return { totalBytes, bookCount, evictedCount, lastCleanupAt, memoryOnly: settings.memoryOnly };
    });
  }

  function indexChanged(a: MobileCacheIndex, b: MobileCacheIndex): boolean {
    return JSON.stringify(a) !== JSON.stringify(b);
  }

  return {
    readCachedBook,
    writeCachedBook,
    readPdfBytes,
    saveLocalImport,
    saveLocalImportFromUri,
    readLocalImport,
    getStats,
    cleanup: (settings?: CacheSettings) => runEviction('cleanup', settings),
    clearOnlineCache: (settings?: CacheSettings) => runEviction('clear', settings),
  };
}
