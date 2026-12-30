import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { Preferences } from '@capacitor/preferences';
import { FilePicker, type PickedFile } from '@capawesome/capacitor-file-picker';
import { Encoding, Filesystem } from '@capacitor/filesystem';
import { getBundledBookContent, isBundledPath, updateEntryMetadata, withMissingBundledBooks } from '../shared/bundledBooks';
import {
  DEFAULT_CACHE_SETTINGS,
  DEFAULT_ENABLED_SOURCES,
  DEFAULT_READER_SETTINGS,
  isLegacyDefaultSources,
  ONLINE_SEARCH_SOURCES,
  pickCoverAccent,
  SOURCES_PRESET_VERSION,
  VALID_PAGE_ANIMATIONS,
  VALID_READER_THEMES,
} from '../shared/constants';
import type {
  AppMeta,
  ExportMarkdownResult,
  SaveAnnotationInput,
  WindowControlAction,
} from '../shared/ipc';
import type { PlatformAdapter } from '../shared/platform';
import type {
  BookAnnotation,
  BookLoadProgressEvent,
  BookRecord,
  BookSource,
  CacheSettings,
  ChapterContent,
  CustomOpdsFeed,
  CustomRuleSource,
  LibraryEntry,
  LoadedBookContent,
  ReaderSettings,
  ReadingProgress,
  ReadingStats,
  SearchQuery,
  SearchStreamEvent,
} from '../shared/types';
import { getCuratedCatalog } from '../main/data/curatedCatalog';
import { fetchBuffer, isAllowedExternalUrl, setHttpTransport } from '../main/net/httpClient';
import { cancelSearch, runFederatedSearch } from '../main/providers/registry';
import { testOpdsFeed } from '../main/providers/opdsProvider';
import { fetchCustomRuleChapters, fetchCustomSourceFromUrl, testCustomRuleSource } from '../main/providers/customRuleProvider';
import { MAX_CUSTOM_IMPORT_BYTES, sanitizeCustomRuleSources, validateCustomRuleSource } from '../shared/customSourceParser';
import { fetchWikisourceChapters } from '../main/providers/wikisource';
import { fetchCtextChapters } from '../main/providers/chineseProviders';
import { fetchDaizhigeMarkdown } from '../main/providers/daizhigeProvider';
import { fetchPoetryChapters } from '../main/providers/poetryProvider';
import { checkSourceHealth as runSourceHealthCheck } from '../main/providers/healthCheck';
import { resolveArchiveDownload } from '../main/providers/internetArchive';
import { parseEpubBuffer } from '../main/content/epubParser';
import {
  chapterFromHtml,
  detectStartChapterIndex,
  parseHtmlToChapters,
  parseMarkdownToChapters,
  parsePlainTextToChapters,
  sanitizeBookHtml,
  splitHtmlSectionByChapterHeadings,
} from '../main/content/htmlTextParser';
import { createCapacitorCache } from './capacitorCache';
import { createCapacitorHttpTransport, isCapacitorNative } from './capacitorHttp';

const PREF_KEYS = {
  SETTINGS: 'folio:settings:v1',
  LIBRARY: 'folio:library:v1',
  BUNDLED_SEEDED: 'folio:bundledSeeded:v1',
  ANNOTATIONS: 'folio:annotations:v1',
  STATS: 'folio:stats:v1',
} as const;

const DEFAULT_STATS: ReadingStats = {
  totalBooks: 0,
  finishedBooks: 0,
  totalAnnotations: 0,
  totalMinutesRead: 0,
  streakDays: 0,
};

const decoder = new TextDecoder();

function isPdfBytes(bytes: Uint8Array): boolean {
  return decoder.decode(bytes.subarray(0, 1024)).includes('%PDF-');
}

async function readPref<T>(key: string, fallback: T): Promise<T> {
  try {
    const { value } = await Preferences.get({ key });
    if (!value) return fallback;
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

async function writePref(key: string, value: unknown): Promise<void> {
  await Preferences.set({ key, value: JSON.stringify(value) });
}

async function readListPref<T>(key: string): Promise<T[]> {
  const value = await readPref<unknown>(key, []);
  return Array.isArray(value) ? (value as T[]) : [];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function defaultReaderSettings(): ReaderSettings {
  return {
    ...DEFAULT_READER_SETTINGS,
    enabledSources: [...DEFAULT_ENABLED_SOURCES],
    customOpdsFeeds: [],
    customRuleSources: [],
    cache: { ...DEFAULT_CACHE_SETTINGS },
  };
}

function isAllowedSource(value: unknown): value is BookSource {
  return typeof value === 'string' &&
    (value === 'opds' || value === 'custom_rule' || (ONLINE_SEARCH_SOURCES as readonly string[]).includes(value));
}

function sanitizeEnabledSources(value: unknown): BookSource[] {
  if (!Array.isArray(value)) return [...DEFAULT_ENABLED_SOURCES];
  if (!value.length) return [];
  // Strip legacy retired source IDs (feedbooks, manybooks, ...) and duplicates.
  const valid = Array.from(new Set(value.filter(isAllowedSource)));
  return valid.length > 0 ? valid : [...DEFAULT_ENABLED_SOURCES];
}

function isValidOpdsFeed(value: unknown): value is CustomOpdsFeed {
  return isPlainObject(value) &&
    typeof value.id === 'string' && !!value.id.trim() &&
    typeof value.name === 'string' && !!value.name.trim() &&
    typeof value.enabled === 'boolean' &&
    typeof value.url === 'string' && isAllowedExternalUrl(value.url);
}

function sanitizeCustomOpdsFeeds(value: unknown): CustomOpdsFeed[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isValidOpdsFeed).map((feed) => {
    const group = typeof feed.group === 'string' ? feed.group.trim() : '';
    const next: CustomOpdsFeed = {
      id: feed.id.trim(),
      name: feed.name.trim(),
      url: feed.url,
      enabled: feed.enabled,
    };
    if (group && group.length <= 64 && !group.includes('\0')) next.group = group;
    return next;
  });
}

function sanitizeCacheSettings(value: unknown, base: CacheSettings): CacheSettings {
  const out: CacheSettings = { ...base };
  if (!isPlainObject(value)) return out;
  if (typeof value.ttlDays === 'number' && Number.isFinite(value.ttlDays) && value.ttlDays >= 1 && value.ttlDays <= 365) {
    out.ttlDays = value.ttlDays;
  }
  if (typeof value.maxSizeMb === 'number' && Number.isFinite(value.maxSizeMb) && value.maxSizeMb >= 20 && value.maxSizeMb <= 5120) {
    out.maxSizeMb = value.maxSizeMb;
  }
  if (typeof value.memoryOnly === 'boolean') out.memoryOnly = value.memoryOnly;
  return out;
}

/** Mirrors src/main/store/libraryStore.ts sanitization so stored mobile settings never carry stale or unsafe values. */
function sanitizeReaderSettings(raw: unknown, base: ReaderSettings): ReaderSettings {
  const src = isPlainObject(raw) ? raw : {};
  const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
    typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
  const validNum = <T extends number | undefined>(v: unknown, fallback: T, min = 0, max = 5000): number | T =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fallback;

  return {
    theme: oneOf(src.theme, VALID_READER_THEMES, base.theme),
    sourcesPresetVersion: Number.isInteger(src.sourcesPresetVersion)
      ? validNum(src.sourcesPresetVersion, base.sourcesPresetVersion, 0, 100) : base.sourcesPresetVersion,
    firstLineIndent: typeof src.firstLineIndent === 'boolean' ? src.firstLineIndent : base.firstLineIndent,
    pageMargin: validNum(src.pageMargin, base.pageMargin, 8, 64),
    brightness: validNum(src.brightness, base.brightness, 30, 100),
    warmth: validNum(src.warmth, base.warmth, 0, 60),
    pageAnimation: oneOf(src.pageAnimation, VALID_PAGE_ANIMATIONS, base.pageAnimation ?? 'slide'),
    autoReadSpeed: validNum(src.autoReadSpeed, base.autoReadSpeed, 10, 200),
    font: oneOf(src.font, ['serif', 'sans', 'kai', 'mono'] as const, base.font),
    fontSize: validNum(src.fontSize, base.fontSize),
    lineHeight: validNum(src.lineHeight, base.lineHeight),
    maxWidth: validNum(src.maxWidth, base.maxWidth),
    paragraphSpacing: validNum(src.paragraphSpacing, base.paragraphSpacing),
    layout: oneOf(src.layout, ['scroll', 'paginated', 'vertical'] as const, base.layout),
    layoutUserSelected: typeof src.layoutUserSelected === 'boolean' ? src.layoutUserSelected : base.layoutUserSelected,
    locale: oneOf(src.locale, ['zh', 'en'] as const, base.locale),
    ttsRate: validNum(src.ttsRate, base.ttsRate),
    enabledSources: src.enabledSources === undefined
      ? [...(base.enabledSources ?? DEFAULT_ENABLED_SOURCES)]
      : sanitizeEnabledSources(src.enabledSources),
    customOpdsFeeds: src.customOpdsFeeds === undefined
      ? (base.customOpdsFeeds ?? []).map((f) => ({ ...f }))
      : sanitizeCustomOpdsFeeds(src.customOpdsFeeds),
    customRuleSources: src.customRuleSources === undefined
      ? sanitizeCustomRuleSources(base.customRuleSources ?? [])
      : sanitizeCustomRuleSources(src.customRuleSources),
    googleBooksApiKey: typeof src.googleBooksApiKey === 'string' && !src.googleBooksApiKey.includes('\0')
      ? src.googleBooksApiKey
      : (base.googleBooksApiKey ?? ''),
    cache: sanitizeCacheSettings(src.cache, base.cache ?? DEFAULT_CACHE_SETTINGS),
  };
}

function externalOnlyError(): Error & { code: string } {
  return Object.assign(new Error('EXTERNAL_ONLY 请前往官方书目阅读'), { code: 'EXTERNAL_ONLY' });
}

function isExternalOnlyBook(book: BookRecord): boolean {
  if (!book.copyright?.readableInApp || book.copyright?.tier === 'catalog_external') return true;
  if (book.source === 'open_library' && !book.iaIdentifier) return true;
  if (book.source === 'shuge' && !book.formats?.pdf) return true;
  // Sources that fetch content from their own resolver rather than book.formats URLs.
  if (book.source === 'custom_rule' && (!book.customSourceId || !book.customBookUrl)) return true;
  const usesOwnResolver = book.source === 'local' || book.source === 'wikisource' ||
    book.source === 'ctext' || book.source === 'daizhige' || book.source === 'chinese_poetry' ||
    book.source === 'internet_archive' || book.source === 'open_library' || book.source === 'custom_rule';
  if (!usesOwnResolver && !book.formats?.epub && !book.formats?.html && !book.formats?.txt && !book.formats?.md && !book.formats?.pdf) {
    return true;
  }
  return false;
}

function formatNotesMarkdown(notes: BookAnnotation[]): string {
  return ['# 寰宇书阁 · 阅读摘录', ...notes.map((n) => [
    '## ' + n.bookTitle + (n.bookAuthor ? ' · ' + n.bookAuthor : ''),
    '### ' + n.chapterTitle,
    String(n.quote ?? '').replace(/^/gm, '> '),
    n.note ?? '',
    n.createdAt,
  ].filter(Boolean).join('\n\n'))].join('\n\n') + '\n';
}

async function tryShareMarkdown(markdown: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
  try {
    await navigator.share({ title: '寰宇书阁 · 阅读摘录', text: markdown });
    return true;
  } catch {
    return false; // User dismissed sheet or share rejected — fall back.
  }
}

async function tryClipboardMarkdown(markdown: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') return false;
  try {
    await navigator.clipboard.writeText(markdown);
    return true;
  } catch {
    return false;
  }
}

function tryBlobDownloadMarkdown(markdown: string): boolean {
  try {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function' ||
      !document.body || typeof Blob === 'undefined' ||
      typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `folio-notes-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.md`;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    try {
      a.click();
    } finally {
      a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }, 1000);
    }
    return true;
  } catch {
    return false;
  }
}

async function deliverMarkdownExport(markdown: string): Promise<void> {
  try {
    if (isCapacitorNative()) {
      if (await tryShareMarkdown(markdown)) return;
      if (await tryClipboardMarkdown(markdown)) return;
      tryBlobDownloadMarkdown(markdown);
    } else {
      if (tryBlobDownloadMarkdown(markdown)) return;
      if (await tryShareMarkdown(markdown)) return;
      await tryClipboardMarkdown(markdown);
    }
  } catch {
    // Export must never throw even if WebView bridge / download APIs are unavailable.
  }
}

function randomSlug(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const LOCAL_FORMATS = new Map([
  ['application/epub+zip', 'epub'],
  ['application/pdf', 'pdf'],
  ['text/plain', 'txt'],
  ['text/markdown', 'md'],
]);
const LOCAL_EXTENSIONS = new Set(LOCAL_FORMATS.values());

async function pickBooksForImport(): Promise<PickedFile[]> {
  if (!isCapacitorNative()) {
    if (typeof document === 'undefined' || typeof window === 'undefined') return [];
    const files = await pickLocalFiles();
    return files.map((blob) => ({ name: blob.name, size: blob.size, mimeType: blob.type, blob }));
  }
  try {
    const result = await FilePicker.pickFiles({
      types: [...LOCAL_FORMATS.keys(), 'application/octet-stream'],
      readData: false,
    });
    return result.files;
  } catch (error) {
    const message = isPlainObject(error) ? error.message : error;
    if (/cancel|dismiss|abort/i.test(String(message))) return [];
    throw error;
  }
}

function pickLocalFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = '.epub,.pdf,.txt,.md,application/epub+zip,application/pdf,text/plain,text/markdown';
    input.style.display = 'none';
    document.body.appendChild(input);
    let settled = false;
    const finish = (files: File[]) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener('change', () => finish(Array.from(input.files ?? [])));
    window.addEventListener('focus', () => window.setTimeout(() => finish([]), 600), { once: true });
    input.click();
  });
}

function parseBookBytes(bytes: Uint8Array, format: string, title: string): Promise<ChapterContent[]> | ChapterContent[] {
  switch (format) {
    case 'epub':
      return parseEpubBuffer(bytes);
    case 'htm':
    case 'html':
      return parseHtmlToChapters(decoder.decode(bytes), title);
    case 'md':
      return parseMarkdownToChapters(decoder.decode(bytes), title);
    case 'txt':
      return parsePlainTextToChapters(decoder.decode(bytes), title);
    default:
      throw new Error('不支持的书籍格式');
  }
}

export function createCapacitorAdapter(): PlatformAdapter {
  if (isCapacitorNative()) {
    setHttpTransport(createCapacitorHttpTransport());
  }

  const cache = createCapacitorCache();
  const searchListeners = new Set<(event: SearchStreamEvent) => void>();
  const progressListeners = new Set<(event: BookLoadProgressEvent) => void>();
  let searchSeq = 0;

  async function loadSettings(): Promise<ReaderSettings> {
    const stored = await readPref<unknown>(PREF_KEYS.SETTINGS, {});
    const loaded = sanitizeReaderSettings(stored, defaultReaderSettings());
    if (isPlainObject(stored) && Array.isArray(stored.enabledSources)) {
      if (stored.sourcesPresetVersion == null) loaded.sourcesPresetVersion = 0;
      if ((loaded.sourcesPresetVersion ?? 0) < SOURCES_PRESET_VERSION && isLegacyDefaultSources(stored.enabledSources)) {
        loaded.enabledSources = [...DEFAULT_ENABLED_SOURCES];
        loaded.sourcesPresetVersion = SOURCES_PRESET_VERSION;
      }
    }
    return loaded;
  }

  // Silent TTL/LRU disk cleanup on startup; cache.cleanup also sweeps legacy disk entries when memoryOnly is true.
  void loadSettings().then((s) => cache.cleanup(s.cache)).catch(() => {});

  let seeding: Promise<void> | undefined;
  function ensureBundledSeeded(): Promise<void> {
    return seeding ??= (async () => {
      const { value: seeded } = await Preferences.get({ key: PREF_KEYS.BUNDLED_SEEDED });
      if (seeded === 'true') return;
      // 读取失败或数据损坏时不能用空书架覆盖原数据。
      const { value } = await Preferences.get({ key: PREF_KEYS.LIBRARY });
      const library: unknown = value === null ? [] : JSON.parse(value);
      if (!Array.isArray(library)) return;
      if (!library.length) await writePref(PREF_KEYS.LIBRARY, withMissingBundledBooks([]));
      await writePref(PREF_KEYS.BUNDLED_SEEDED, true);
    })().catch(error => {
      seeding = undefined;
      throw error;
    });
  }
  void ensureBundledSeeded().catch(() => {});

  // Preferences 以整份书架读写，串行处理以免保存进度、编辑和导入互相覆盖。
  let libraryQueue = Promise.resolve();
  function withLibrary<T>(action: (library: LibraryEntry[]) => Promise<T>): Promise<T> {
    const run = libraryQueue.then(async () => {
      await ensureBundledSeeded();
      const { value } = await Preferences.get({ key: PREF_KEYS.LIBRARY });
      const library = value === null ? [] : JSON.parse(value);
      if (!Array.isArray(library)) throw new Error('书架数据异常');
      return action(library);
    });
    libraryQueue = run.then(() => {}, () => {});
    return run;
  }
  async function libraryList(): Promise<LibraryEntry[]> {
    await ensureBundledSeeded().catch(() => {});
    await libraryQueue;
    return readListPref<LibraryEntry>(PREF_KEYS.LIBRARY);
  }

  function emitProgress(event: BookLoadProgressEvent) {
    progressListeners.forEach((cb) => cb(event));
  }

  async function computeStats(): Promise<ReadingStats> {
    const [library, annotations, stored] = await Promise.all([
      libraryList(),
      readListPref<BookAnnotation>(PREF_KEYS.ANNOTATIONS),
      readPref<ReadingStats>(PREF_KEYS.STATS, DEFAULT_STATS),
    ]);
    return {
      ...(isPlainObject(stored) ? stored : DEFAULT_STATS),
      totalBooks: library.length,
      finishedBooks: library.filter((e) => e.finished).length,
      totalAnnotations: annotations.length,
    };
  }

  async function addLibraryBook(book: BookRecord): Promise<LibraryEntry> {
    return withLibrary(async library => {
      const existing = library.find((e) => e.book.id === book.id);
      if (existing) return existing;
      const now = new Date().toISOString();
      const entry: LibraryEntry = {
        book, addedAt: now, cached: isBundledPath(book.localPath), finished: false, minutesRead: 0,
        progress: { bookId: book.id, chapterIndex: 0, scrollFraction: 0, percent: 0, updatedAt: now },
      };
      await writePref(PREF_KEYS.LIBRARY, [entry, ...library]);
      return entry;
    });
  }

  return {
    runtime: 'capacitor',

    async searchStart(query: SearchQuery) {
      searchSeq += 1;
      const searchId = `cap-search-${searchSeq}`;
      const settings = await loadSettings();
      const enriched: SearchQuery = {
        ...query,
        sources: query.sources ?? settings.enabledSources ?? [],
        customOpdsFeeds: query.sources && !query.sources.includes('opds') ? []
          : query.customOpdsFeeds !== undefined ? sanitizeCustomOpdsFeeds(query.customOpdsFeeds)
            : (settings.customOpdsFeeds ?? []),
        customRuleSources: query.sources && !query.sources.includes('custom_rule') ? []
          : query.customRuleSources !== undefined ? sanitizeCustomRuleSources(query.customRuleSources)
            : (settings.customRuleSources ?? []),
        googleBooksApiKey: query.googleBooksApiKey ?? settings.googleBooksApiKey,
      };
      void runFederatedSearch(searchId, enriched, (event) => {
        searchListeners.forEach((cb) => cb(event));
      });
      return { searchId };
    },

    async searchCancel(searchId: string) {
      cancelSearch(searchId);
    },

    onSearchChunk(cb) {
      searchListeners.add(cb);
      return () => searchListeners.delete(cb);
    },

    async getCuratedCatalog() {
      return getCuratedCatalog();
    },

    async loadBook(book: BookRecord): Promise<LoadedBookContent> {
      if (book.source === 'local' && isBundledPath(book.localPath)) {
        const content = getBundledBookContent(book.localPath);
        if (!content) throw new Error('未找到内置示例书内容');
        return { ...content, title: book.title, authors: [...book.authors] };
      }
      const settings = await loadSettings();
      const cacheSettings = settings.cache ?? DEFAULT_CACHE_SETTINGS;
      const progress = (stage: BookLoadProgressEvent['stage'], message: string, percent?: number) =>
        emitProgress({ bookId: book.id, stage, message, percent });

      try {
        progress('checking_cache', '检查临时缓存', 5);
        if (isExternalOnlyBook(book)) throw externalOnlyError();

        const cached = await cache.readCachedBook(book.id, cacheSettings);
        if (cached) {
          progress('ready', '已就绪', 100);
          return book.source === 'local'
            ? { ...cached.content, title: book.title, authors: [...book.authors] } : cached.content;
        }

        let chapters: ChapterContent[] = [];
        let pdf: Uint8Array | undefined;
        let parsing = false;
        const beginParsing = () => {
          if (!parsing) progress('parsing', '解析正文', 75);
          parsing = true;
        };
        const consume = async (bytes: Uint8Array, format: string) => {
          beginParsing();
          if (format === 'pdf') {
            if (!isPdfBytes(bytes)) throw new Error('无效的 PDF 文件');
            pdf = bytes;
          } else {
            chapters = await parseBookBytes(bytes, format, book.title);
          }
        };

        progress('downloading', book.source === 'local' ? '读取本地文件' : '下载书籍', 20);
        if (book.source === 'local') {
          if (!book.localPath) throw new Error('本地书籍路径为空');
          const ext = book.localPath.split('.').pop()?.toLowerCase() ?? 'txt';
          await consume(await cache.readLocalImport(book.localPath), ext);
        } else if (book.source === 'wikisource' || book.source === 'ctext') {
          const fetchFn = book.source === 'ctext' ? fetchCtextChapters : fetchWikisourceChapters;
          const fetched = await fetchFn(book);
          beginParsing();
          chapters = fetched.map((c, i) => chapterFromHtml(c.title, sanitizeBookHtml(c.html), i));
          if (chapters.length === 1) {
            const split = splitHtmlSectionByChapterHeadings(chapters[0].html, chapters[0].title);
            if (split.length > 1) chapters = split.map((c, i) => chapterFromHtml(c.title, c.html, i));
          }
        } else if (book.source === 'daizhige') {
          const markdown = await fetchDaizhigeMarkdown(book);
          beginParsing();
          chapters = parseMarkdownToChapters(markdown, book.title);
        } else if (book.source === 'chinese_poetry') {
          const fetched = await fetchPoetryChapters(book);
          beginParsing();
          chapters = fetched.map((c, i) => chapterFromHtml(c.title, sanitizeBookHtml(c.html), i));
        } else if (book.source === 'custom_rule') {
          const rule = (settings.customRuleSources ?? []).find((item) => item.id === book.customSourceId);
          if (!rule) throw new Error('未找到对应的自定义规则');
          beginParsing();
          chapters = await fetchCustomRuleChapters(book, rule);
        } else if (book.source === 'internet_archive' || book.source === 'open_library') {
          const file = await resolveArchiveDownload(book.iaIdentifier ?? book.sourceId, undefined, {
            verifiedPublicDomain: book.source === 'open_library' && book.copyright.tier === 'public_domain' && !!book.iaIdentifier,
          });
          if (!file) throw new Error('档案馆暂无已验证公版或开放许可的可读文件');
          await consume(await fetchBuffer(file.url), file.format);
        } else {
          let lastError: unknown;
          for (const fmt of ['epub', 'html', 'txt', 'md', 'pdf'] as const) {
            const url = book.formats[fmt];
            if (!url) continue;
            try {
              await consume(await fetchBuffer(url), fmt);
              if (pdf || chapters.length) break;
            } catch (err) {
              lastError = err;
            }
          }
          if (!pdf && !chapters.length && lastError) throw lastError;
        }

        if (!pdf && !chapters.length) throw new Error('没有找到可阅读的正文');
        const result: LoadedBookContent = {
          bookId: book.id,
          source: book.source,
          title: book.title,
          authors: book.authors,
          language: book.language,
          chapters,
          format: pdf ? 'pdf' : 'chapters',
          totalWords: chapters.reduce((n, c) => n + c.wordCount, 0),
          cachedAt: new Date().toISOString(),
          fromCache: false,
          startChapterIndex: pdf ? undefined : detectStartChapterIndex(chapters, book.title),
        };
        await cache.writeCachedBook(result, pdf, cacheSettings);
        progress('ready', '已就绪', 100);
        return result;
      } catch (err) {
        progress('error', err instanceof Error ? err.message : '加载失败');
        throw err;
      }
    },

    onBookLoadProgress(cb) {
      progressListeners.add(cb);
      return () => progressListeners.delete(cb);
    },

    async readPdfBytes(bookId: string) {
      return cache.readPdfBytes(bookId);
    },

    async cacheGetStats() {
      const settings = await loadSettings();
      return cache.getStats(settings.cache);
    },

    async cacheClear() {
      const settings = await loadSettings();
      return cache.clearOnlineCache(settings.cache);
    },

    async cacheRunCleanup() {
      const settings = await loadSettings();
      return cache.cleanup(settings.cache);
    },

    async opdsTestFeed(url: string) {
      return testOpdsFeed(url);
    },

    async checkSourceHealth(sources?: BookSource[]) {
      const settings = await loadSettings();
      return runSourceHealthCheck({
        sources: sources ?? [],
        customOpdsFeeds: settings.customOpdsFeeds,
        customRuleSources: settings.customRuleSources,
        googleBooksApiKey: settings.googleBooksApiKey,
      });
    },

    async testCustomRule(rule: CustomRuleSource) {
      const validated = validateCustomRuleSource(rule);
      if (!validated.ok) {
        return { ok: false, kind: 'rule' as const, latencyMs: 0, error: validated.error };
      }
      return testCustomRuleSource(validated.rule);
    },

    async fetchCustomSourceUrl(url: string) {
      return fetchCustomSourceFromUrl(url);
    },

    async pickCustomSourceJsonFile() {
      const readUtf8 = async (bytes: Uint8Array) => {
        if (bytes.byteLength > MAX_CUSTOM_IMPORT_BYTES) throw new Error('导入内容超过 2 MB 上限');
        return new TextDecoder().decode(bytes);
      };
      if (!isCapacitorNative()) {
        if (typeof document === 'undefined' || typeof window === 'undefined') return null;
        const file = await new Promise<File | null>((resolve) => {
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = '.json,application/json,text/plain';
          input.style.display = 'none';
          document.body.appendChild(input);
          let settled = false;
          const finish = (picked: File | null) => {
            if (settled) return;
            settled = true;
            input.remove();
            resolve(picked);
          };
          input.addEventListener('change', () => finish(input.files?.[0] ?? null));
          window.addEventListener('focus', () => window.setTimeout(() => finish(null), 600), { once: true });
          input.click();
        });
        if (!file) return null;
        if (file.size > MAX_CUSTOM_IMPORT_BYTES) throw new Error('导入内容超过 2 MB 上限');
        return { name: file.name, content: await file.text() };
      }
      try {
        const result = await FilePicker.pickFiles({
          types: ['application/json', 'text/plain'],
          readData: false,
        });
        const file = result.files[0];
        if (!file) return null;
        if (typeof file.size === 'number' && file.size > MAX_CUSTOM_IMPORT_BYTES) {
          throw new Error('导入内容超过 2 MB 上限');
        }
        let content = '';
        if (file.path) {
          try {
            const read = await Filesystem.readFile({ path: file.path, encoding: Encoding.UTF8 });
            content = typeof read.data === 'string' ? read.data : await read.data.text();
          } catch {
            const response = await fetch(Capacitor.convertFileSrc(file.path));
            content = await readUtf8(new Uint8Array(await response.arrayBuffer()));
          }
        } else if (file.blob) {
          content = await readUtf8(new Uint8Array(await file.blob.arrayBuffer()));
        } else {
          return null;
        }
        if (new TextEncoder().encode(content).byteLength > MAX_CUSTOM_IMPORT_BYTES) {
          throw new Error('导入内容超过 2 MB 上限');
        }
        return { name: file.name, content };
      } catch (error) {
        const message = isPlainObject(error) ? error.message : error;
        if (/cancel|dismiss|abort/i.test(String(message))) return null;
        throw error;
      }
    },

    libraryList,

    async libraryAdd(book: BookRecord) {
      return addLibraryBook(book);
    },

    async libraryRemove(bookId: string) {
      return withLibrary(library => writePref(PREF_KEYS.LIBRARY, library.filter(e => e.book.id !== bookId)));
    },

    async libraryUpdate(bookId, patch) {
      return withLibrary(async library => {
        const index = library.findIndex(e => e.book.id === bookId);
        if (index < 0) throw new Error('书架中没有这本书');
        library[index] = updateEntryMetadata(library[index], patch);
        await writePref(PREF_KEYS.LIBRARY, library);
        return library[index];
      });
    },

    async restoreBundledBooks() {
      return withLibrary(async library => {
        const restored = withMissingBundledBooks(library);
        await writePref(PREF_KEYS.LIBRARY, restored);
        await writePref(PREF_KEYS.BUNDLED_SEEDED, true);
        return restored;
      });
    },

    async progressSave(progress: ReadingProgress) {
      return withLibrary(async library => {
        const entry = library.find((e) => e.book.id === progress.bookId);
        if (entry) {
          const { minutesReadDelta = 0, ...rest } = progress;
          entry.minutesRead = (entry.minutesRead ?? 0) + Math.max(0, minutesReadDelta);
          entry.progress = { ...entry.progress, ...rest };
          entry.lastOpenedAt = new Date().toISOString();
          entry.finished = entry.finished || progress.percent >= 98;
          await writePref(PREF_KEYS.LIBRARY, library);
        }
        if (progress.minutesReadDelta && progress.minutesReadDelta > 0) {
          const stats = await readPref<ReadingStats>(PREF_KEYS.STATS, DEFAULT_STATS);
          const today = new Date().toISOString().slice(0, 10);
          const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
          const streakDays = stats.lastReadDate === today
            ? Math.max(1, stats.streakDays)
            : stats.lastReadDate === yesterday
              ? stats.streakDays + 1
              : 1;
          await writePref(PREF_KEYS.STATS, {
            ...stats,
            totalMinutesRead: stats.totalMinutesRead + progress.minutesReadDelta,
            streakDays,
            lastReadDate: today,
          });
        }
      });
    },

    async annotationsList(bookId?: string) {
      const list = await readListPref<BookAnnotation>(PREF_KEYS.ANNOTATIONS);
      return bookId ? list.filter((a) => a.bookId === bookId) : list;
    },

    async annotationSave(input: SaveAnnotationInput) {
      const list = await readListPref<BookAnnotation>(PREF_KEYS.ANNOTATIONS);
      const now = new Date().toISOString();
      if (input.id) {
        const existing = list.find((a) => a.id === input.id);
        if (existing) {
          Object.assign(existing, input, { updatedAt: now });
          await writePref(PREF_KEYS.ANNOTATIONS, list);
          return existing;
        }
      }
      const created: BookAnnotation = {
        ...input,
        id: `note-${Date.now()}-${randomSlug().slice(0, 6)}`,
        createdAt: now,
        updatedAt: now,
      };
      list.unshift(created);
      await writePref(PREF_KEYS.ANNOTATIONS, list);
      return created;
    },

    async annotationDelete(id: string) {
      const list = await readListPref<BookAnnotation>(PREF_KEYS.ANNOTATIONS);
      await writePref(PREF_KEYS.ANNOTATIONS, list.filter((a) => a.id !== id));
    },

    async annotationsExportMarkdown(bookId?: string): Promise<ExportMarkdownResult> {
      const list = await readListPref<BookAnnotation>(PREF_KEYS.ANNOTATIONS);
      const filtered = bookId ? list.filter((a) => a.bookId === bookId) : list;
      const markdown = formatNotesMarkdown(filtered);
      await deliverMarkdownExport(markdown);
      return { canceled: false, markdown };
    },

    async settingsGet() {
      return loadSettings();
    },

    async settingsUpdate(patch: Omit<Partial<ReaderSettings>, 'cache'> & { cache?: Partial<CacheSettings> }) {
      const current = await loadSettings();
      const safePatch: Omit<Partial<ReaderSettings>, 'cache'> & { cache?: Partial<CacheSettings> } =
        isPlainObject(patch) ? patch : {};
      const merged = {
        ...current,
        ...safePatch,
        cache: { ...current.cache, ...(isPlainObject(safePatch.cache) ? safePatch.cache : {}) },
      } as Record<string, unknown>;
      const sanitized = sanitizeReaderSettings(merged, current);
      await writePref(PREF_KEYS.SETTINGS, sanitized);
      return sanitized;
    },

    async importLocalBooks() {
      const files = await pickBooksForImport();
      const added: LibraryEntry[] = [];
      for (const file of files) {
        const ext = file.name.match(/\.([^.]+)$/)?.[1].toLowerCase() ??
          LOCAL_FORMATS.get(file.mimeType?.toLowerCase());
        if (!ext || !LOCAL_EXTENSIONS.has(ext)) continue;
        const slug = randomSlug();
        let localPath: string;
        if (file.path) {
          localPath = await cache.saveLocalImportFromUri(slug, ext, file.path);
        } else if (file.blob) {
          localPath = await cache.saveLocalImport(slug, ext, new Uint8Array(await file.blob.arrayBuffer()));
        } else {
          continue;
        }
        const title = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || '未命名本地书籍';
        const id = `local:${slug}`;
        const book: BookRecord = {
          id,
          source: 'local',
          sourceId: slug,
          title,
          authors: [],
          language: /[\u4e00-\u9fff]/.test(title) ? 'zh' : 'en',
          coverAccent: pickCoverAccent(id),
          localPath,
          formats: { [ext]: localPath },
          copyright: {
            tier: 'local_user',
            readableInApp: true,
            label: '本地导入',
            licenseName: '用户本地藏书',
            attributionUrl: '',
            notice: '由用户主动导入的本地书籍，仅保存于本机应用私有目录。',
          },
        };
        added.push(await addLibraryBook(book));
      }
      return added;
    },

    async importLocalPaths() {
      return [];
    },

    async openExternal(url: string) {
      if (!isAllowedExternalUrl(url)) return;
      await Browser.open({ url });
    },

    async windowControl(_action: WindowControlAction) {
      return false;
    },

    async getStats() {
      return computeStats();
    },

    async getAppMeta(): Promise<AppMeta> {
      return {
        version: '1.0.0-android',
        platform: 'android',
        userDataDir: 'capacitor://app-cache',
      };
    },
  };
}
