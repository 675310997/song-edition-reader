import { DEFAULT_CACHE_SETTINGS, DEFAULT_READER_SETTINGS } from '../../shared/constants';
import {
  getBundledBookContent,
  getBundledSampleBooks,
  isBundledPath,
} from '../../shared/bundledBooks';
import { customImportLimitError, MAX_CUSTOM_IMPORT_BYTES, utf8ByteLength } from '../../shared/customSourceParser';
import { createCustomSourceStorage } from '../../mobile/customSourceStorage';
import type {
  AppMeta,
  ExportMarkdownResult,
  FolioApi,
  SaveAnnotationInput,
  WindowControlAction,
} from '../../shared/ipc';
import { detectRuntime, type RuntimeKind } from '../../shared/platform';
import type {
  AppLocale,
  BookAnnotation,
  BookLoadProgressEvent,
  BookRecord,
  CuratedCatalogResponse,
  HighlightColor,
  LibraryEntry,
  LicenseTier,
  LoadedBookContent,
  ReaderSettings,
  ReadingProgress,
  ReadingStats,
  SearchQuery,
  SearchStreamEvent,
} from '../../shared/types';

function createMockBookContent(book: BookRecord): LoadedBookContent {
  const isZh = book.language.startsWith('zh');
  const chapter1Text = isZh
    ? `此开卷第一回也。作者自云：因曾历过一番梦幻之后，故将真事隐去，而借“通灵”之说，撰此《石头记》一书也。故曰“甄士隐”云云。但书中所记何事何人？自又云：“今风尘碌碌，一事无成，忽念及当日所有之女子，一一细考较去，觉其行止见识，皆出于我之上。何我堂堂须眉，诚不若彼裙钗哉？”\n\n当此之时，正是清风徐来，书页生香。阅读并非仓促的占有，而是与跨越时空的灵魂安静对话。选中此段任意文字，即可体验典雅荧光笔高亮、随想批注与引文复制功能。`
    : `It is a truth universally acknowledged, that a single book in possession of good typography must be in want of a quiet afternoon.\n\nThis standalone browser preview provides sample prose so you can experience archival themes, scroll and paginated modes, inline text highlighting, margin notes, and local in-book search.`;

  const chapter2Text = isZh
    ? `且说那年冬日，雪落满庭，窗棂透入微温纸光。窗下静读，纸上烟云徐徐展开，字里行间皆是前人心血。`
    : `In a well-kept library, every volume bears a provenance label. Quiet pages and warm lamplight turn reading into an unhurried conversation across centuries.`;

  const makeHtml = (text: string) =>
    text
      .split('\n\n')
      .map((para) => `<p>${para.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
      .join('\n');

  return {
    bookId: book.id,
    source: book.source,
    format: 'chapters',
    title: book.title,
    authors: book.authors,
    language: book.language,
    chapters: [
      {
        id: 'ch-1',
        title: isZh ? '第一卷 第一回' : 'Chapter I',
        html: makeHtml(chapter1Text),
        plainText: chapter1Text,
        wordCount: chapter1Text.length,
        index: 0,
      },
      {
        id: 'ch-2',
        title: isZh ? '第一卷 第二回' : 'Chapter II',
        html: makeHtml(chapter2Text),
        plainText: chapter2Text,
        wordCount: chapter2Text.length,
        index: 1,
      },
      {
        id: 'ch-3',
        title: isZh ? '第二卷 第一回' : 'Chapter III',
        html: makeHtml(chapter2Text),
        plainText: chapter2Text,
        wordCount: chapter2Text.length,
        index: 2,
      },
      {
        id: 'ch-4',
        title: isZh ? '第二卷 第二回' : 'Chapter IV',
        html: makeHtml(chapter1Text),
        plainText: chapter1Text,
        wordCount: chapter1Text.length,
        index: 3,
      },
    ],
    totalWords: (chapter1Text.length + chapter2Text.length) * 2,
    cachedAt: new Date().toISOString(),
    fromCache: true,
  };
}

export function isBundledBook(book: BookRecord): boolean {
  return isBundledPath(book.localPath);
}

export function getBookFormatLabel(book: BookRecord): string {
  if (isBundledBook(book)) return '典藏';
  const lp = (book.localPath ?? '').toLowerCase();
  const fromPath = lp.match(/\.([a-z0-9]+)$/)?.[1];
  const key = fromPath
    || (book.formats?.pdf ? 'pdf' : book.formats?.epub ? 'epub' : book.formats?.txt ? 'txt' : book.formats?.md ? 'md' : '');
  if (key === 'pdf') return 'PDF';
  if (key === 'txt') return 'TXT';
  if (key === 'md' || key === 'markdown') return 'MD';
  if (key === 'epub') return 'EPUB';
  return 'EPUB';
}

export function bookFormatKind(book: BookRecord): 'epub' | 'txt' | 'pdf' | 'md' | 'bundled' {
  if (isBundledBook(book)) return 'bundled';
  const label = getBookFormatLabel(book);
  if (label === 'PDF') return 'pdf';
  if (label === 'TXT') return 'txt';
  if (label === 'MD') return 'md';
  return 'epub';
}

function createBundledLibraryEntry(book: BookRecord): LibraryEntry {
  const now = new Date().toISOString();
  return {
    book: { ...book },
    addedAt: now,
    cached: true,
    finished: false,
    minutesRead: 0,
    progress: {
      bookId: book.id,
      chapterIndex: 0,
      scrollFraction: 0,
      percent: 0,
      updatedAt: now,
    },
  };
}

function applyMetaPatch(book: BookRecord, patch: { title?: string; authors?: string[]; subjects?: string[]; description?: string }): BookRecord {
  return {
    ...book,
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.authors !== undefined ? { authors: [...patch.authors] } : {}),
    ...(patch.subjects !== undefined ? { subjects: [...patch.subjects] } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
  };
}

function createMockFolioApi(): FolioApi {
  let settings: ReaderSettings = { ...DEFAULT_READER_SETTINGS, cache: { ...DEFAULT_CACHE_SETTINGS } };
  const customSourceStorage = typeof indexedDB !== 'undefined' ? createCustomSourceStorage() : null;
  let sourcesHydrated = false;
  let customSourcesLoadError: string | undefined;
  let memorySources = {
    customOpdsFeeds: [...(settings.customOpdsFeeds ?? [])],
    customRuleSources: [...(settings.customRuleSources ?? [])],
  };
  let settingsWriteQueue: Promise<unknown> = Promise.resolve();

  const ensureSourcesLoaded = async (): Promise<void> => {
    if (!customSourceStorage || sourcesHydrated) return;
    try {
      const stored = await customSourceStorage.load();
      if (stored) {
        memorySources = {
          customOpdsFeeds: stored.customOpdsFeeds,
          customRuleSources: stored.customRuleSources,
        };
      }
      sourcesHydrated = true;
      customSourcesLoadError = undefined;
    } catch (err) {
      customSourcesLoadError = err instanceof Error ? err.message : String(err);
    }
  };

  const settingsSnapshot = (): ReaderSettings => ({
    ...settings,
    cache: { ...DEFAULT_CACHE_SETTINGS, ...settings.cache },
    customOpdsFeeds: [...memorySources.customOpdsFeeds],
    customRuleSources: [...memorySources.customRuleSources],
    ...(customSourcesLoadError ? { customSourcesLoadError } : {}),
  });

  const library: LibraryEntry[] = getBundledSampleBooks().map(createBundledLibraryEntry);
  const annotations: BookAnnotation[] = [];
  const listeners = new Set<(event: SearchStreamEvent) => void>();
  const progressListeners = new Set<(event: BookLoadProgressEvent) => void>();
  const previewCache = new Map<string, number>();
  const cacheStats = () => ({
    totalBytes: [...previewCache.values()].reduce((sum, bytes) => sum + bytes, 0),
    bookCount: previewCache.size,
    evictedCount: 0,
    memoryOnly: settings.cache?.memoryOnly ?? false,
  });

  return {
    async searchStart(query: SearchQuery) {
      const searchId = `local-search-${Date.now()}`;
      const customOnly = Array.isArray(query.sources) && query.sources.length > 0
        && query.sources.every(s => s === 'opds' || s === 'custom_rule');
      const q = query.query.trim().toLowerCase();
      const matches = customOnly
        ? []
        : library.map(e => e.book).filter(b => !q || b.title.toLowerCase().includes(q) || b.authors.some(a => a.toLowerCase().includes(q)));
      window.setTimeout(() => {
        listeners.forEach(cb => cb({
          searchId,
          source: customOnly ? 'opds' : 'local',
          status: { source: customOnly ? 'opds' : 'local', state: 'done', count: matches.length, latencyMs: 0 },
          items: matches,
          merged: matches,
          done: true,
        }));
      }, 10);
      return { searchId };
    },
    async searchCancel() {
      // no-op in local preview
    },
    onSearchChunk(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    async getCuratedCatalog(): Promise<CuratedCatalogResponse> {
      const fallback = library[0]?.book ?? getBundledSampleBooks()[0];
      return { spotlightBook: fallback, spotlightBooks: [], shelves: [] };
    },
    async loadBook(book) {
      if (isBundledPath(book.localPath)) {
        progressListeners.forEach(cb => cb({ bookId: book.id, stage: 'checking_cache', message: '' }));
        const bundled = getBundledBookContent(book.localPath ?? book.id);
        if (bundled) {
          progressListeners.forEach(cb => cb({ bookId: book.id, stage: 'ready', message: '' }));
          return { ...bundled, bookId: book.id, fromCache: true };
        }
      }
      const fromCache = previewCache.has(book.id);
      progressListeners.forEach(cb => cb({ bookId: book.id, stage: 'checking_cache', message: '' }));
      await new Promise(resolve => window.setTimeout(resolve, 40));
      progressListeners.forEach(cb => cb({ bookId: book.id, stage: 'parsing', message: '' }));
      const content = createMockBookContent(book);
      previewCache.set(book.id, new Blob([JSON.stringify(content)]).size);
      return { ...content, fromCache };
    },
    onBookLoadProgress(cb) {
      progressListeners.add(cb);
      return () => progressListeners.delete(cb);
    },
    async cacheGetStats() {
      return cacheStats();
    },
    async cacheClear() {
      previewCache.clear();
      return cacheStats();
    },
    async cacheRunCleanup() {
      return { ...cacheStats(), lastCleanupAt: new Date().toISOString() };
    },
    async opdsTestFeed() {
      return { ok: false, latencyMs: 0, error: '浏览器预览模式不发起网络请求，请在桌面版或安卓版中测速。' };
    },
    async testCustomRule() {
      return { ok: false, kind: 'rule' as const, latencyMs: 0, error: '浏览器预览模式不发起网络请求，请在桌面版或安卓版中测速。' };
    },
    async fetchCustomSourceUrl() {
      return { opdsFeeds: [], ruleSources: [], errors: ['浏览器预览模式不发起网络请求，请改用「本地文件」或「粘贴 JSON」导入。'] };
    },
    async pickCustomSourceJsonFile() {
      if (typeof document === 'undefined') return null;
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
      if (file.size > MAX_CUSTOM_IMPORT_BYTES) throw new Error(customImportLimitError(MAX_CUSTOM_IMPORT_BYTES, 'file'));
      const content = await file.text();
      if (utf8ByteLength(content) > MAX_CUSTOM_IMPORT_BYTES) {
        throw new Error(customImportLimitError(MAX_CUSTOM_IMPORT_BYTES, 'content'));
      }
      return { name: file.name, content, byteLength: file.size };
    },
    async cancelCustomSourceFetch() {
      // no-op in browser preview
    },
    onCustomSourceImportProgress() {
      return () => {};
    },
    async checkSourceHealth() {
      return [];
    },
    async readPdfBytes() {
      return new Uint8Array();
    },
    async libraryList() {
      return [...library];
    },
    async libraryAdd(book) {
      const existing = library.find((entry) => entry.book.id === book.id);
      if (existing) return existing;
      const now = new Date().toISOString();
      const entry: LibraryEntry = {
        book: { ...book },
        addedAt: now,
        cached: book.source === 'local' || isBundledPath(book.localPath),
        finished: false,
        minutesRead: 0,
        progress: {
          bookId: book.id,
          chapterIndex: 0,
          scrollFraction: 0,
          percent: 0,
          updatedAt: now,
        },
      };
      library.unshift(entry);
      return entry;
    },
    async libraryRemove(bookId) {
      const idx = library.findIndex((e) => e.book.id === bookId);
      if (idx >= 0) library.splice(idx, 1);
    },
    async libraryUpdate(bookId, patch) {
      const entry = library.find((e) => e.book.id === bookId);
      if (!entry) throw new Error('未在书架中找到该书');
      entry.book = applyMetaPatch(entry.book, patch);
      return { ...entry, book: { ...entry.book } };
    },
    async restoreBundledBooks() {
      const samples = getBundledSampleBooks();
      const missing = samples
        .filter(b => !library.some(e => e.book.id === b.id))
        .map(createBundledLibraryEntry);
      if (missing.length > 0) library.unshift(...missing);
      return [...library];
    },
    async progressSave(progress: ReadingProgress) {
      const entry = library.find((e) => e.book.id === progress.bookId);
      if (entry) {
        const { minutesReadDelta = 0, ...rest } = progress;
        entry.progress = { ...rest };
        entry.minutesRead = (entry.minutesRead ?? 0) + Math.max(0, minutesReadDelta);
        entry.lastOpenedAt = new Date().toISOString();
        entry.finished = entry.finished || progress.percent >= 98;
      }
    },
    async annotationsList(bookId) {
      return bookId ? annotations.filter((a) => a.bookId === bookId) : [...annotations];
    },
    async annotationSave(input: SaveAnnotationInput) {
      const now = new Date().toISOString();
      if (input.id) {
        const existing = annotations.find((a) => a.id === input.id);
        if (existing) {
          Object.assign(existing, input, { updatedAt: now });
          return { ...existing };
        }
      }
      const created: BookAnnotation = {
        ...input,
        id: `mock-note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: now,
        updatedAt: now,
      };
      annotations.unshift(created);
      return created;
    },
    async annotationDelete(id) {
      const idx = annotations.findIndex((a) => a.id === id);
      if (idx >= 0) annotations.splice(idx, 1);
    },
    async annotationsExportMarkdown(bookId): Promise<ExportMarkdownResult> {
      const list = bookId ? annotations.filter((a) => a.bookId === bookId) : annotations;
      const markdown = list
        .map((a) => `> ${a.quote}\n\n— *${a.bookTitle}* (${a.chapterTitle})${a.note ? `\n\n${a.note}` : ''}`)
        .join('\n\n---\n\n');
      return { canceled: false, markdown };
    },
    async settingsGet() {
      await ensureSourcesLoaded();
      return settingsSnapshot();
    },
    async settingsUpdate(patch) {
      const run = settingsWriteQueue.then(async () => {
        await ensureSourcesLoaded();
        const { customOpdsFeeds, customRuleSources, cache, ...light } = patch ?? {};
        if (customOpdsFeeds !== undefined || customRuleSources !== undefined) {
          const nextSources = {
            customOpdsFeeds: customOpdsFeeds !== undefined ? customOpdsFeeds : memorySources.customOpdsFeeds,
            customRuleSources: customRuleSources !== undefined ? customRuleSources : memorySources.customRuleSources,
          };
          if (customSourceStorage) {
            await customSourceStorage.save(nextSources);
          }
          memorySources = {
            customOpdsFeeds: [...nextSources.customOpdsFeeds],
            customRuleSources: [...nextSources.customRuleSources],
          };
          sourcesHydrated = true;
          customSourcesLoadError = undefined;
        }
        settings = {
          ...settings,
          ...light,
          cache: { ...DEFAULT_CACHE_SETTINGS, ...settings.cache, ...(cache ?? {}) },
        };
        return settingsSnapshot();
      });
      settingsWriteQueue = run.catch(() => {});
      return run;
    },
    async importLocalBooks() {
      return [];
    },
    async importLocalPaths() {
      return [];
    },
    async openExternal() {
      // Pure-local build never opens external URLs.
    },
    async windowControl(_action: WindowControlAction) {
      return false;
    },
    async getStats(): Promise<ReadingStats> {
      return {
        totalBooks: library.length,
        finishedBooks: library.filter((e) => e.finished).length,
        totalAnnotations: annotations.length,
        totalMinutesRead: library.reduce((sum, e) => sum + (e.minutesRead ?? 0), 0),
        streakDays: 0,
        lastReadDate: new Date().toISOString().slice(0, 10),
      };
    },
    async getAppMeta(): Promise<AppMeta> {
      return {
        version: '1.0.0-local',
        platform: 'browser',
        userDataDir: '',
      };
    },
  };
}

let cachedMock: FolioApi | null = null;
let cachedCapacitor: FolioApi | null = null;
let capacitorPromise: Promise<FolioApi> | null = null;

function createLazyCapacitorProxy(): FolioApi {
  const load = () => {
    if (!capacitorPromise) {
      capacitorPromise = import('../../mobile/capacitorAdapter').then((m) => m.createCapacitorAdapter());
    }
    return capacitorPromise;
  };
  return {
    searchStart: (q) => load().then((a) => a.searchStart(q)),
    searchCancel: (id) => load().then((a) => a.searchCancel(id)),
    onSearchChunk(cb) {
      let unsub: (() => void) | null = null;
      let disposed = false;
      void load().then((a) => {
        if (disposed) return;
        unsub = a.onSearchChunk(cb);
      });
      return () => { disposed = true; unsub?.(); };
    },
    getCuratedCatalog: () => load().then((a) => a.getCuratedCatalog()),
    loadBook: (b) => load().then((a) => a.loadBook(b)),
    loadBookChapter: (b, idx) => load().then((a) => {
      if (!a.loadBookChapter) return Promise.reject(new Error('当前平台暂不支持按章加载'));
      return a.loadBookChapter(b, idx);
    }),
    downloadAllChapters: (b) => load().then((a) => {
      if (!a.downloadAllChapters) return Promise.reject(new Error('当前平台暂不支持全本缓存'));
      return a.downloadAllChapters(b);
    }),
    cancelDownloadAll: (bookId) => load().then((a) => a.cancelDownloadAll ? a.cancelDownloadAll(bookId) : undefined),
    onBookLoadProgress(cb) {
      let unsub: (() => void) | null = null;
      let disposed = false;
      void load().then((a) => {
        if (disposed) return;
        unsub = a.onBookLoadProgress(cb);
      });
      return () => { disposed = true; unsub?.(); };
    },
    onBookDownloadProgress(cb) {
      let unsub: (() => void) | null = null;
      let disposed = false;
      void load().then((a) => {
        if (disposed) return;
        unsub = a.onBookDownloadProgress ? a.onBookDownloadProgress(cb) : null;
      });
      return () => { disposed = true; unsub?.(); };
    },
    readPdfBytes: (id) => load().then((a) => a.readPdfBytes(id)),
    cacheGetStats: () => load().then((a) => a.cacheGetStats()),
    cacheClear: () => load().then((a) => a.cacheClear()),
    cacheRunCleanup: () => load().then((a) => a.cacheRunCleanup()),
    opdsTestFeed: (url) => load().then((a) => a.opdsTestFeed(url)),
    testCustomRule: (rule) => load().then((a) => a.testCustomRule
      ? a.testCustomRule(rule)
      : { ok: false, kind: 'rule' as const, latencyMs: 0, error: '当前平台暂不支持规则测速' }),
    fetchCustomSourceUrl: (url, opts) => load().then((a) => a.fetchCustomSourceUrl
      ? a.fetchCustomSourceUrl(url, opts)
      : { opdsFeeds: [], ruleSources: [], errors: ['当前平台暂不支持网络导入'] }),
    cancelCustomSourceFetch: (jobId) => load().then((a) => a.cancelCustomSourceFetch
      ? a.cancelCustomSourceFetch(jobId)
      : undefined),
    onCustomSourceImportProgress(cb) {
      let unsub: (() => void) | null = null;
      let disposed = false;
      void load().then((a) => {
        if (disposed) return;
        unsub = a.onCustomSourceImportProgress ? a.onCustomSourceImportProgress(cb) : null;
      });
      return () => { disposed = true; unsub?.(); };
    },
    pickCustomSourceJsonFile: () => load().then((a) => a.pickCustomSourceJsonFile ? a.pickCustomSourceJsonFile() : null),
    checkSourceHealth: (sources) => load().then((a) => a.checkSourceHealth ? a.checkSourceHealth(sources) : []),
    libraryList: () => load().then((a) => a.libraryList()),
    libraryAdd: (b, dl) => load().then((a) => a.libraryAdd(b, dl)),
    libraryRemove: (id) => load().then((a) => a.libraryRemove(id)),
    libraryUpdate: (id, patch) => load().then((a) => {
      if (!a.libraryUpdate) return Promise.reject(new Error('当前平台暂不支持修改书籍标签'));
      return a.libraryUpdate(id, patch);
    }),
    restoreBundledBooks: () => load().then((a) => (a.restoreBundledBooks ? a.restoreBundledBooks() : a.libraryList())),
    progressSave: (p) => load().then((a) => a.progressSave(p)),
    annotationsList: (id) => load().then((a) => a.annotationsList(id)),
    annotationSave: (input) => load().then((a) => a.annotationSave(input)),
    annotationDelete: (id) => load().then((a) => a.annotationDelete(id)),
    annotationsExportMarkdown: (id) => load().then((a) => a.annotationsExportMarkdown(id)),
    settingsGet: () => load().then((a) => a.settingsGet()),
    settingsUpdate: (patch) => load().then((a) => a.settingsUpdate(patch)),
    importLocalBooks: () => load().then((a) => a.importLocalBooks()),
    importLocalPaths: (paths) => load().then((a) => a.importLocalPaths(paths)),
    openExternal: (url) => load().then((a) => a.openExternal(url)),
    windowControl: (action) => load().then((a) => a.windowControl(action)),
    getStats: () => load().then((a) => a.getStats()),
    getAppMeta: () => load().then((a) => a.getAppMeta()),
  };
}

export function getRuntimeKind(): RuntimeKind {
  return detectRuntime();
}

export function getFolioApi(): FolioApi {
  const runtime = detectRuntime();
  if (runtime === 'electron' && typeof window !== 'undefined' && window.folio) {
    return window.folio;
  }
  if (runtime === 'capacitor') {
    if (!cachedCapacitor) cachedCapacitor = createLazyCapacitorProxy();
    return cachedCapacitor;
  }
  if (!cachedMock) {
    cachedMock = createMockFolioApi();
  }
  return cachedMock;
}

export const isElectronRuntime = (): boolean => detectRuntime() === 'electron';
export const isNativeMobileRuntime = (): boolean => detectRuntime() === 'capacitor';

export const api: FolioApi = new Proxy({} as FolioApi, {
  get(_target, prop: keyof FolioApi) {
    const impl = getFolioApi();
    const val = impl[prop];
    return typeof val === 'function' ? val.bind(impl) : val;
  },
});

export function getLicenseLabel(tier: LicenseTier, locale: AppLocale): string {
  const map: Record<LicenseTier, { zh: string; en: string }> = {
    public_domain: { zh: '公版全文', en: 'Public Domain' },
    open_access: { zh: '开源全文', en: 'Open Access' },
    catalog_external: { zh: '本地书目', en: 'Local Entry' },
    local_user: { zh: '本地导入', en: 'Local Book' },
  };
  return map[tier][locale];
}

export function getLicenseStyle(tier: LicenseTier): {
  bg: string;
  color: string;
  border: string;
} {
  switch (tier) {
    case 'public_domain':
      return {
        bg: 'var(--folio-success-soft)',
        color: 'var(--folio-success)',
        border: 'color-mix(in srgb, var(--folio-success) 25%, transparent)',
      };
    case 'open_access':
      return {
        bg: 'var(--folio-info-soft)',
        color: 'var(--folio-info)',
        border: 'color-mix(in srgb, var(--folio-info) 25%, transparent)',
      };
    case 'catalog_external':
      return {
        bg: 'var(--folio-warn-soft)',
        color: 'var(--folio-warn)',
        border: 'color-mix(in srgb, var(--folio-warn) 25%, transparent)',
      };
    case 'local_user':
    default:
      return {
        bg: 'var(--folio-elevated)',
        color: 'var(--folio-ink-soft)',
        border: 'var(--folio-border-strong)',
      };
  }
}

export function formatRelativeTime(isoDate: string | undefined, locale: AppLocale): string {
  if (!isoDate) return '';
  const time = Date.parse(isoDate);
  if (Number.isNaN(time)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - time) / 60000));
  if (diffMin < 1) return locale === 'zh' ? '刚刚' : 'Just now';
  if (diffMin < 60) return locale === 'zh' ? `${diffMin} 分钟前` : `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return locale === 'zh' ? `${diffHours} 小时前` : `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return locale === 'zh' ? `${diffDays} 天前` : `${diffDays}d ago`;
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
}

export function formatYear(year: number | undefined, locale: AppLocale): string {
  if (year === undefined || year === null || Number.isNaN(year)) return '';
  if (year < 0) {
    return locale === 'zh' ? `前 ${Math.abs(year)} 年` : `${Math.abs(year)} BCE`;
  }
  return `${year}`;
}

export function formatLanguageName(code: string | undefined, locale: AppLocale): string {
  if (!code) return locale === 'zh' ? '未知' : 'Unknown';
  const norm = code.toLowerCase().slice(0, 2);
  const dict: Record<string, { zh: string; en: string }> = {
    zh: { zh: '中文', en: 'Chinese' },
    en: { zh: '英语', en: 'English' },
    ja: { zh: '日语', en: 'Japanese' },
    fr: { zh: '法语', en: 'French' },
    de: { zh: '德语', en: 'German' },
    es: { zh: '西班牙语', en: 'Spanish' },
    ru: { zh: '俄语', en: 'Russian' },
    la: { zh: '拉丁语', en: 'Latin' },
    it: { zh: '意大利语', en: 'Italian' },
    pt: { zh: '葡萄牙语', en: 'Portuguese' },
    el: { zh: '希腊语', en: 'Greek' },
  };
  return dict[norm]?.[locale] ?? code.toUpperCase();
}

export function formatHighlightLabel(color: HighlightColor, locale: AppLocale): string {
  const dict: Record<HighlightColor, { zh: string; en: string }> = {
    amber: { zh: '琥珀金', en: 'Amber' },
    sage: { zh: '青黛绿', en: 'Sage' },
    rose: { zh: '绛桃粉', en: 'Rose' },
    sky: { zh: '晴山蓝', en: 'Sky' },
  };
  return dict[color][locale];
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to textarea fallback
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}
