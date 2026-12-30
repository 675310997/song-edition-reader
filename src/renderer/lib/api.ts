import { DEFAULT_ENABLED_SOURCES, DEFAULT_READER_SETTINGS, ONLINE_SEARCH_SOURCES, SOURCE_META } from '../../shared/constants';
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
  BookSource,
  HighlightColor,
  LibraryEntry,
  LicenseTier,
  LoadedBookContent,
  ReaderSettings,
  ReadingProgress,
  ReadingStats,
  SearchQuery,
  SearchStreamEvent,
  SourceHealthResult,
} from '../../shared/types';

function createMockBookContent(book: BookRecord): LoadedBookContent {
  const isZh = book.language.startsWith('zh');
  const chapter1Text = isZh
    ? `此开卷第一回也。作者自云：因曾历过一番梦幻之后，故将真事隐去，而借“通灵”之说，撰此《石头记》一书也。故曰“甄士隐”云云。但书中所记何事何人？自又云：“今风尘碌碌，一事无成，忽念及当日所有之女子，一一细考较去，觉其行止见识，皆出于我之上。何我堂堂须眉，诚不若彼裙钗哉？”\n\n当此之时，正是清风徐来，书页生香。阅读并非仓促的占有，而是与跨越时空的灵魂安静对话。选中此段任意文字，即可体验寰宇书阁的典雅荧光笔高亮、随想批注与引文复制功能。`
    : `It is a truth universally acknowledged, that a single book in possession of good typography must be in want of a quiet afternoon.\n\nThis standalone browser preview provides sample prose so you can experience all four archival themes, scroll and paginated book-column modes, inline text highlighting, margin notes, and in-book search before launching inside Electron with live global libraries.`;

  const chapter2Text = isZh
    ? `第二回 贾夫人仙逝扬州城 冷子兴演说荣国府\n\n且说那年冬日，雪落满庭，窗棂透入微温纸光。子兴道：“当日宁国公与荣国公是一母同胞弟兄两个。宁公居长，生了四个儿子……”\n\n寰宇书阁在 Electron 桌面环境中会直接从古腾堡计划、维基文库、互联网档案馆开放文本库与 arXiv 实时抓取完整公版内容并自动本地离线缓存。`
    : `Chapter II — Quiet Shelves and Long Horizons\n\nIn a well-kept library, every volume bears a provenance label. Lumina Folio strictly respects copyright worldwide: public-domain and open-access texts open gracefully inside the reader, while copyrighted catalog listings guide readers directly to official publishers and libraries.`;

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
        title: isZh ? '第一回 甄士隐梦幻识通灵' : 'Chapter I — Opening Pages',
        html: makeHtml(chapter1Text),
        plainText: chapter1Text,
        wordCount: chapter1Text.length,
        index: 0,
      },
      {
        id: 'ch-2',
        title: isZh ? '第二回 贾夫人仙逝扬州城' : 'Chapter II — Quiet Shelves',
        html: makeHtml(chapter2Text),
        plainText: chapter2Text,
        wordCount: chapter2Text.length,
        index: 1,
      },
    ],
    totalWords: chapter1Text.length + chapter2Text.length,
    cachedAt: new Date().toISOString(),
    fromCache: true,
  };
}

function createMockFolioApi(): FolioApi {
  let settings: ReaderSettings = { ...DEFAULT_READER_SETTINGS };
  // 只有独立浏览器预览需要加载纯数据书目，桌面端仍通过主进程取书。
  const catalog = import('../../main/data/curatedCatalog').then(module => module.getCuratedCatalog());
  const library: LibraryEntry[] = [];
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
  let searchSeq = 0;

  return {
    async searchStart(query: SearchQuery) {
      searchSeq += 1;
      const searchId = `mock-search-${searchSeq}`;
      const q = query.query.trim().toLowerCase();
      const sources = query.sources ?? DEFAULT_ENABLED_SOURCES;
      const pool = (await catalog).shelves.flatMap(shelf => shelf.books)
        .filter(book => sources.includes(book.source));
      const matches = q
        ? pool.filter(
            (b) =>
              b.title.toLowerCase().includes(q) ||
              b.authors.some((a) => a.toLowerCase().includes(q)) ||
              (b.description ?? '').toLowerCase().includes(q),
          )
        : pool;

      sources.forEach((source: BookSource, idx) => {
        window.setTimeout(() => {
          const items = matches.filter((m) => m.source === source);
          const done = idx === sources.length - 1;
          const event: SearchStreamEvent = {
            searchId,
            source,
            status: {
              source,
              state: 'done',
              count: items.length,
              latencyMs: 120 + idx * 65,
            },
            items,
            merged: matches,
            done,
          };
          listeners.forEach((cb) => cb(event));
        }, 90 + idx * 80);
      });

      return { searchId };
    },
    async searchCancel() {
      // no-op in preview
    },
    onSearchChunk(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    async getCuratedCatalog() {
      return catalog;
    },
    async loadBook(book) {
      const fromCache = previewCache.has(book.id);
      const stages = fromCache ? ['checking_cache'] as const : ['checking_cache', 'downloading', 'parsing'] as const;
      for (const stage of stages) {
        progressListeners.forEach(cb => cb({ bookId: book.id, stage, message: '' }));
        await new Promise(resolve => window.setTimeout(resolve, 160));
      }
      const content = createMockBookContent(book);
      if (book.source !== 'local') previewCache.set(book.id, new Blob([JSON.stringify(content)]).size);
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
      return {
        ok: false, latencyMs: 0,
        error: settings.locale === 'zh' ? '请在桌面版测试 OPDS 连接。' : 'Test OPDS connections in the desktop app.',
      };
    },
    async checkSourceHealth(sources?: BookSource[]): Promise<SourceHealthResult[]> {
      const list = sources?.length ? sources : [...ONLINE_SEARCH_SOURCES];
      const now = new Date().toISOString();
      return list.map((source) => ({
        source,
        label: SOURCE_META[source]?.nameZh ?? source,
        state: 'limited',
        latencyMs: 0,
        message: '浏览器预览模式无法直连测速，请在桌面版或 Android 端检测',
        checkedAt: now,
      }));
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
      const entry: LibraryEntry = {
        book,
        addedAt: new Date().toISOString(),
        cached: false,
        finished: false,
        progress: {
          bookId: book.id,
          chapterIndex: 0,
          scrollFraction: 0,
          percent: 0,
          updatedAt: new Date().toISOString(),
        },
      };
      library.unshift(entry);
      return entry;
    },
    async libraryRemove(bookId) {
      const idx = library.findIndex((e) => e.book.id === bookId);
      if (idx >= 0) library.splice(idx, 1);
    },
    async progressSave(progress: ReadingProgress) {
      const entry = library.find((e) => e.book.id === progress.bookId);
      if (entry) {
        entry.progress = progress;
        entry.lastOpenedAt = new Date().toISOString();
        entry.finished = progress.percent >= 98;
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
      return { ...settings };
    },
    async settingsUpdate(patch) {
      settings = { ...settings, ...patch };
      return { ...settings };
    },
    async importLocalBooks() {
      return [];
    },
    async importLocalPaths() {
      return [];
    },
    async openExternal(url) {
      if (url && /^https?:\/\//i.test(url)) {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    },
    async windowControl(_action: WindowControlAction) {
      return false;
    },
    async getStats(): Promise<ReadingStats> {
      return {
        totalBooks: library.length,
        finishedBooks: library.filter((e) => e.finished).length,
        totalAnnotations: annotations.length,
        totalMinutesRead: 42,
        streakDays: 3,
        lastReadDate: new Date().toISOString().slice(0, 10),
      };
    },
    async getAppMeta(): Promise<AppMeta> {
      return {
        version: '1.0.0-preview',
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
    onBookLoadProgress(cb) {
      let unsub: (() => void) | null = null;
      let disposed = false;
      void load().then((a) => {
        if (disposed) return;
        unsub = a.onBookLoadProgress(cb);
      });
      return () => { disposed = true; unsub?.(); };
    },
    readPdfBytes: (id) => load().then((a) => a.readPdfBytes(id)),
    cacheGetStats: () => load().then((a) => a.cacheGetStats()),
    cacheClear: () => load().then((a) => a.cacheClear()),
    cacheRunCleanup: () => load().then((a) => a.cacheRunCleanup()),
    opdsTestFeed: (url) => load().then((a) => a.opdsTestFeed(url)),
    checkSourceHealth: (sources) => load().then((a) => a.checkSourceHealth ? a.checkSourceHealth(sources) : []),
    libraryList: () => load().then((a) => a.libraryList()),
    libraryAdd: (b, dl) => load().then((a) => a.libraryAdd(b, dl)),
    libraryRemove: (id) => load().then((a) => a.libraryRemove(id)),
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
    catalog_external: { zh: '正版书目', en: 'Catalog Link' },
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
