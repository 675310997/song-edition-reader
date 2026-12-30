import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { DEFAULT_CACHE_SETTINGS, DEFAULT_ENABLED_SOURCES, DEFAULT_READER_SETTINGS, SOURCE_META } from '../../shared/constants';
import { t } from '../../shared/i18n';
import type { SaveAnnotationInput } from '../../shared/ipc';
import type {
  BookAnnotation,
  BookDownloadProgressEvent,
  BookLoadStage,
  BookRecord,
  BookSource,
  BookSourceCategory,
  CacheSettings,
  CacheStats,
  CustomRuleSource,
  CustomSourceImportProgressEvent,
  CustomSourceImportResult,
  CustomSourceTestResult,
  CuratedCatalogResponse,
  LibraryEntry,
  OpdsTestResult,
  ProviderSearchStatus,
  ReaderLoadState,
  ReaderSettings,
  ReadingProgress,
  ReadingStats,
  SearchLanguageFilter,
  SearchStreamEvent,
  SourceHealthResult,
  UpdateBookMetaInput,
} from '../../shared/types';
import { api } from '../lib/api';
import { syncNativeSystemBars } from '../lib/nativeLifecycle';

export type AppView = 'bookshelf' | 'categories' | 'notes' | 'reader';
export type SettingsTab = 'general' | 'custom_sources' | 'cache';
export type SearchScope = 'local' | 'custom';
export type SettingsPatch = Omit<Partial<ReaderSettings>, 'cache'> & { cache?: Partial<CacheSettings> };
type LegacyViewInput = AppView | 'discover' | 'browse' | 'search';

/** Legacy export kept so unmounted legacy modules still type-check offline; never triggers network calls. */
export function enabledSearchSources(settings: ReaderSettings, category: BookSourceCategory | 'all' = 'all'): BookSource[] {
  const enabled = settings.enabledSources ?? DEFAULT_ENABLED_SOURCES;
  return (Object.keys(SOURCE_META) as BookSource[]).filter(
    source => source !== 'opds' && enabled.includes(source) && (category === 'all' || SOURCE_META[source].category === category),
  );
}

const stageLabels: Record<BookLoadStage, [string, string]> = {
  checking_cache: ['正在打开本地书籍…', 'Opening local book…'],
  downloading: ['正在读取文件…', 'Reading local file…'],
  parsing: ['正在解析章节结构…', 'Preparing chapters…'],
  ready: ['正在展卷…', 'Opening the book…'],
  error: ['载入失败', 'Could not load the book'],
};

export interface SearchFilters {
  freeFullTextOnly: boolean;
  category: BookSourceCategory | 'all';
  source: BookSource | 'all';
  language: SearchLanguageFilter;
}

const DEFAULT_FILTERS: SearchFilters = {
  freeFullTextOnly: true,
  category: 'all',
  source: 'all',
  language: 'all',
};

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
}

export interface AppContextValue {
  view: AppView;
  setView: (view: LegacyViewInput) => void;
  shelfSearchQuery: string;
  setShelfSearchQuery: (q: string) => void;
  shelfCategoryFilter: string;
  setShelfCategoryFilter: (filter: string) => void;
  library: LibraryEntry[];
  libraryMap: Map<string, LibraryEntry>;
  isLibraryLoading: boolean;
  annotations: BookAnnotation[];
  settings: ReaderSettings;
  stats: ReadingStats;
  selectedBook: BookRecord | null;
  openBookDetail: (book: BookRecord) => void;
  closeBookDetail: () => void;
  readerState: ReaderLoadState;
  readerTargetChapter: number | null;
  clearReaderTargetChapter: () => void;
  openBook: (book: BookRecord, targetChapterIndex?: number) => Promise<void>;
  retryOpenBook: () => Promise<void>;
  closeReader: () => void;
  ensureChapterLoaded: (chapterIndex: number, windowEnd?: number) => Promise<void>;
  failedChapterIndices: Set<number>;
  retryChapterLoad: (chapterIndex: number) => Promise<void>;
  bookDownloadProgress: BookDownloadProgressEvent | null;
  downloadFullBook: () => Promise<void>;
  cancelFullBookDownload: () => Promise<void>;
  toggleShelf: (book: BookRecord) => Promise<void>;
  removeFromShelf: (bookId: string) => Promise<void>;
  updateBookMeta: (bookId: string, patch: UpdateBookMetaInput) => Promise<void>;
  restoreBundledBooks: () => Promise<void>;
  saveProgress: (progress: ReadingProgress) => Promise<void>;
  saveAnnotation: (input: SaveAnnotationInput) => Promise<BookAnnotation | null>;
  deleteAnnotation: (id: string) => Promise<void>;
  exportMarkdown: (bookId?: string) => Promise<void>;
  importLocalBooks: () => Promise<void>;
  importLocalPaths: (paths: string[]) => Promise<void>;
  updateSettings: (patch: SettingsPatch, opts?: { rethrow?: boolean }) => Promise<void>;
  settingsModalOpen: boolean;
  settingsModalTab: SettingsTab;
  openSettings: (tab?: SettingsTab | 'sources') => void;
  closeSettings: () => void;
  hasImportedSources: boolean;
  searchScope: SearchScope;
  setSearchScope: (scope: SearchScope) => void;
  customSearchResults: BookRecord[];
  isCustomSearching: boolean;
  hasCustomSearched: boolean;
  customSearchError: string | null;
  startCustomSearch: (overrideQuery?: string) => Promise<void>;
  clearCustomSearch: () => void;
  opdsTestFeed: (url: string) => Promise<OpdsTestResult>;
  testCustomRule: (rule: CustomRuleSource) => Promise<CustomSourceTestResult>;
  fetchCustomSourceUrl: (url: string, opts?: { jobId?: string }) => Promise<CustomSourceImportResult>;
  cancelCustomSourceFetch: (jobId: string) => Promise<void>;
  onCustomSourceImportProgress: (cb: (event: CustomSourceImportProgressEvent) => void) => () => void;
  pickCustomSourceJsonFile: () => Promise<{ name: string; content: string; byteLength?: number } | null>;
  customOpdsNameMap: Map<string, string>;
  customRuleNameMap: Map<string, string>;
  checkCustomSourcesHealth: () => Promise<SourceHealthResult[]>;
  cacheStats: CacheStats | null;
  refreshCacheStats: () => Promise<void>;
  clearCache: () => Promise<void>;
  runCacheCleanup: () => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  refreshStats: () => Promise<void>;
  toasts: ToastItem[];
  addToast: (message: string, tone?: ToastTone) => void;
  dismissToast: (id: string) => void;

  // Offline-safe compatibility fields for legacy unmounted components (never fetch online data).
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  searchId: string | null;
  isSearching: boolean;
  searchStatuses: Record<BookSource, ProviderSearchStatus>;
  searchResults: BookRecord[];
  hasSearched: boolean;
  searchFilters: SearchFilters;
  setSearchFilters: (patch: Partial<SearchFilters>, autoRun?: boolean) => void;
  startSearch: (overrideQuery?: string, overrideFilters?: Partial<SearchFilters>) => Promise<void>;
  clearSearch: () => void;
  catalog: CuratedCatalogResponse | null;
  isCatalogLoading: boolean;
  catalogError: string | null;
  reloadCatalog: () => Promise<void>;
}

const DEFAULT_STATS: ReadingStats = {
  totalBooks: 0,
  finishedBooks: 0,
  totalAnnotations: 0,
  totalMinutesRead: 0,
  streakDays: 0,
};

function createOfflineStatuses(): Record<BookSource, ProviderSearchStatus> {
  const result = {} as Record<BookSource, ProviderSearchStatus>;
  for (const key of Object.keys(SOURCE_META) as BookSource[]) {
    result[key] = { source: key, state: 'done', count: 0 };
  }
  return result;
}

function mergeDefinedPatch(base: ReaderSettings, patch: Partial<ReaderSettings>): ReaderSettings {
  const next: ReaderSettings = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (key === 'cache') {
      next.cache = {
        ...DEFAULT_CACHE_SETTINGS,
        ...base.cache,
        ...(value as Partial<CacheSettings>),
      };
    } else {
      Object.assign(next, { [key]: value });
    }
  }
  return next;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [view, setViewState] = useState<AppView>('bookshelf');
  const previousViewRef = useRef<AppView>('bookshelf');

  const [shelfSearchQuery, setShelfSearchQuery] = useState('');
  const [shelfCategoryFilter, setShelfCategoryFilter] = useState('all');
  const [searchFilters, setSearchFiltersState] = useState<SearchFilters>(DEFAULT_FILTERS);

  const [library, setLibrary] = useState<LibraryEntry[]>([]);
  const [isLibraryLoading, setIsLibraryLoading] = useState(true);
  const [annotations, setAnnotations] = useState<BookAnnotation[]>([]);
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_READER_SETTINGS);
  const settingsRef = useRef<ReaderSettings>(DEFAULT_READER_SETTINGS);
  const confirmedSettingsRef = useRef<ReaderSettings>(DEFAULT_READER_SETTINGS);
  const pendingPatchesRef = useRef<Array<{ id: number; patch: Partial<ReaderSettings> }>>([]);
  const patchSeqRef = useRef(0);
  const recomputeOptimisticSettings = useCallback((): ReaderSettings => {
    let next = confirmedSettingsRef.current;
    for (const entry of pendingPatchesRef.current) {
      next = mergeDefinedPatch(next, entry.patch);
    }
    return next;
  }, []);
  const settingsWrite = useRef(Promise.resolve());
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsModalTab, setSettingsModalTab] = useState<SettingsTab>('general');
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const cacheSeq = useRef(0);
  const [stats, setStats] = useState<ReadingStats>(DEFAULT_STATS);

  const [selectedBook, setSelectedBook] = useState<BookRecord | null>(null);
  const [readerState, setReaderState] = useState<ReaderLoadState>({ kind: 'idle' });
  const [readerTargetChapter, setReaderTargetChapter] = useState<number | null>(null);
  const activeBookLoadSeqRef = useRef(0);

  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const addToast = useCallback((message: string, tone: ToastTone = 'info') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3400);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const refreshStats = useCallback(async () => {
    try {
      const next = await api.getStats();
      setStats(next);
    } catch {
      // ignore transient stats error
    }
  }, []);

  // Initial hydration — strictly local APIs only, zero catalog / network fetches.
  useEffect(() => {
    let cancelled = false;

    const hydrate = async () => {
      try {
        const [loadedSettings, loadedLibrary, loadedAnnotations, loadedStats] = await Promise.all([
          api.settingsGet().catch(() => DEFAULT_READER_SETTINGS),
          api.libraryList().catch(() => [] as LibraryEntry[]),
          api.annotationsList().catch(() => [] as BookAnnotation[]),
          api.getStats().catch(() => DEFAULT_STATS),
        ]);
        if (cancelled) return;
        const mergedSettings: ReaderSettings = {
          ...DEFAULT_READER_SETTINGS, ...loadedSettings,
          cache: { ...DEFAULT_CACHE_SETTINGS, ...loadedSettings.cache },
        };
        confirmedSettingsRef.current = mergedSettings;
        const hydratedSettings = recomputeOptimisticSettings();
        settingsRef.current = hydratedSettings;
        setSettings(hydratedSettings);
        if (typeof mergedSettings.customSourcesLoadError === 'string' && mergedSettings.customSourcesLoadError.trim()) {
          addToast(
            mergedSettings.locale === 'zh'
              ? `自定义书源文件读取失败：${mergedSettings.customSourcesLoadError}（已保护磁盘原有数据，不会被空列表覆盖）`
              : `Custom sources could not be loaded: ${mergedSettings.customSourcesLoadError} (existing disk data is protected from being overwritten)`,
            'error',
          );
        }
        if (typeof document !== 'undefined') {
          document.documentElement.dataset.theme = hydratedSettings.theme;
          document.documentElement.lang = hydratedSettings.locale === 'zh' ? 'zh-CN' : 'en';
        }
        syncNativeSystemBars(hydratedSettings.theme);
        setLibrary(loadedLibrary);
        setAnnotations(loadedAnnotations);
        setStats(loadedStats);
      } finally {
        if (!cancelled) {
          setIsLibraryLoading(false);
        }
      }
    };

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [addToast, recomputeOptimisticSettings]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = settings.theme;
    }
    syncNativeSystemBars(settings.theme);
  }, [settings.theme]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = settings.locale === 'zh' ? 'zh-CN' : 'en';
    }
  }, [settings.locale]);

  useEffect(() => api.onBookLoadProgress?.(event => {
    setReaderState(current => {
      if (current.kind !== 'loading' || current.book.id !== event.bookId) return current;
      const labels = event.stage === 'downloading'
        ? ['正在读取本地文件…', 'Reading local file…']
        : stageLabels[event.stage];
      return { ...current, stage: labels[settingsRef.current.locale === 'zh' ? 0 : 1] };
    });
  }), []);

  const setView = useCallback((next: LegacyViewInput) => {
    const normalized: AppView =
      next === 'browse' ? 'categories'
        : next === 'discover' || next === 'search' ? 'bookshelf'
          : next;
    setViewState((curr) => {
      if (curr !== 'reader' && normalized === 'reader') {
        previousViewRef.current = curr;
      }
      return normalized;
    });
  }, []);

  const reloadCatalog = useCallback(async () => {
    // Pure-local edition never loads or fetches an online curated catalog.
  }, []);

  // Pure-local search compatibility: filters bookshelf instead of contacting any provider.
  const startSearch = useCallback(async (overrideQuery?: string) => {
    if (overrideQuery !== undefined) setShelfSearchQuery(overrideQuery);
    setView('bookshelf');
  }, [setView]);

  const setSearchFilters = useCallback((patch: Partial<SearchFilters>, _autoRun = true) => {
    setSearchFiltersState(prev => ({ ...prev, ...patch }));
  }, []);

  const clearSearch = useCallback(() => {
    setShelfSearchQuery('');
  }, []);

  const offlineStatuses = useMemo(() => createOfflineStatuses(), []);

  const openBookDetail = useCallback((book: BookRecord) => {
    setSelectedBook(book);
  }, []);

  const closeBookDetail = useCallback(() => {
    setSelectedBook(null);
  }, []);

  const openBook = useCallback(
    async (book: BookRecord, targetChapterIndex?: number) => {
      setSelectedBook(null);
      setView('reader');
      setReaderTargetChapter(targetChapterIndex ?? null);

      const loadSeq = activeBookLoadSeqRef.current + 1;
      activeBookLoadSeqRef.current = loadSeq;

      const stage = stageLabels.checking_cache[settingsRef.current.locale === 'zh' ? 0 : 1];
      setReaderState({ kind: 'loading', book, stage });

      try {
        const content = await api.loadBook(book);
        if (activeBookLoadSeqRef.current !== loadSeq) return;
        const list = await api.libraryList().catch(() => null);
        if (activeBookLoadSeqRef.current !== loadSeq) return;
        if (list) setLibrary(list);
        setReaderState({ kind: 'ready', book, content });
        void refreshStats();
      } catch (err) {
        if (activeBookLoadSeqRef.current !== loadSeq) return;
        setReaderState({
          kind: 'error',
          book,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [refreshStats, setView],
  );

  const retryOpenBook = useCallback(async () => {
    if (readerState.kind === 'error') {
      await openBook(readerState.book, readerTargetChapter ?? undefined);
    }
  }, [openBook, readerState, readerTargetChapter]);

  const closeReader = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
    activeBookLoadSeqRef.current += 1;
    setReaderState({ kind: 'idle' });
    setReaderTargetChapter(null);
    setFailedChapterIndices(new Set());
    const prev = previousViewRef.current;
    setViewState(prev === 'reader' ? 'bookshelf' : prev);
    void refreshStats();
  }, [refreshStats]);

  const [bookDownloadProgress, setBookDownloadProgress] = useState<BookDownloadProgressEvent | null>(null);
  const [failedChapterIndices, setFailedChapterIndices] = useState<Set<number>>(() => new Set());
  const loadingChapterKeysRef = useRef<Set<string>>(new Set());
  const readerStateRef = useRef(readerState);
  readerStateRef.current = readerState;

  useEffect(() => {
    if (!api.onBookDownloadProgress) return;
    return api.onBookDownloadProgress((ev) => {
      setBookDownloadProgress(ev.done ? null : ev);
    });
  }, []);

  const fetchOneChapter = useCallback(async (book: BookRecord, idx: number) => {
    if (!api.loadBookChapter) return;
    const key = book.id + ':' + idx;
    if (loadingChapterKeysRef.current.has(key)) return;
    loadingChapterKeysRef.current.add(key);
    setFailedChapterIndices((prev) => {
      if (!prev.has(idx)) return prev;
      const next = new Set(prev);
      next.delete(idx);
      return next;
    });
    try {
      const fetched = await api.loadBookChapter(book, idx);
      setReaderState((prev) => {
        if (prev.kind !== 'ready' || prev.book.id !== book.id) return prev;
        const cur = prev.content.chapters[idx];
        if (!cur || (cur.loaded !== false && cur.html === fetched.html)) return prev;
        const nextChapters = prev.content.chapters.slice();
        nextChapters[idx] = fetched;
        return {
          ...prev,
          content: {
            ...prev.content,
            chapters: nextChapters,
            totalWords: nextChapters.reduce((n, c) => n + c.wordCount, 0),
          },
        };
      });
    } catch {
      setFailedChapterIndices((prev) => {
        if (prev.has(idx)) return prev;
        const next = new Set(prev);
        next.add(idx);
        return next;
      });
    } finally {
      loadingChapterKeysRef.current.delete(key);
    }
  }, []);

  const retryChapterLoad = useCallback(async (chapterIndex: number) => {
    const curState = readerStateRef.current;
    if (curState.kind !== 'ready') return;
    const { book, content } = curState;
    if (chapterIndex < 0 || chapterIndex >= content.chapters.length) return;
    await fetchOneChapter(book, chapterIndex);
  }, [fetchOneChapter]);

  const ensureChapterLoaded = useCallback(async (chapterIndex: number, windowEnd?: number) => {
    const curState = readerStateRef.current;
    if (curState.kind !== 'ready') return;
    const { book, content } = curState;
    if (content.format === 'pdf' || book.source !== 'custom_rule') return;
    const start = Math.max(0, chapterIndex);
    const end = Math.min(content.chapters.length - 1, Math.max(start, windowEnd ?? start) + 3);
    const indices: number[] = [];
    for (let i = start; i <= end; i += 1) {
      if (content.chapters[i]?.loaded === false) indices.push(i);
    }
    if (!indices.length) return;
    const [first, ...rest] = indices;
    await fetchOneChapter(book, first);
    if (rest.length) {
      void Promise.all(rest.map((idx) => fetchOneChapter(book, idx)));
    }
  }, [fetchOneChapter]);

  const downloadFullBook = useCallback(async () => {
    const curState = readerStateRef.current;
    if (curState.kind !== 'ready' || !api.downloadAllChapters) return;
    const { book } = curState;
    try {
      const updated = await api.downloadAllChapters(book);
      setReaderState((prev) => (prev.kind === 'ready' && prev.book.id === book.id ? { ...prev, content: updated } : prev));
      setFailedChapterIndices(new Set());
      const remaining = updated.chapters.filter((c) => c.loaded === false && c.sourceUrl).length;
      const total = updated.chapters.length;
      if (remaining === 0) {
        addToast('全本缓存已完成', 'success');
      } else {
        addToast('已缓存 ' + (total - remaining) + '/' + total + ' 章，剩余 ' + remaining + ' 章可再次点击继续缓存', 'info');
      }
    } catch (err) {
      addToast(err instanceof Error ? err.message : '全本缓存失败', 'error');
    } finally {
      setBookDownloadProgress(null);
    }
  }, [addToast]);

  const cancelFullBookDownload = useCallback(async () => {
    const curState = readerStateRef.current;
    if (curState.kind !== 'ready' || !api.cancelDownloadAll) return;
    await api.cancelDownloadAll(curState.book.id).catch(() => {});
    setBookDownloadProgress(null);
  }, []);

  const clearReaderTargetChapter = useCallback(() => {
    setReaderTargetChapter(null);
  }, []);

  const libraryMap = useMemo(() => {
    const map = new Map<string, LibraryEntry>();
    for (const entry of library) {
      map.set(entry.book.id, entry);
    }
    return map;
  }, [library]);

  const toggleShelf = useCallback(
    async (book: BookRecord) => {
      const locale = settingsRef.current.locale;
      const existing = library.some((entry) => entry.book.id === book.id);
      if (existing) {
        try {
          await api.libraryRemove(book.id);
          setLibrary((prev) => prev.filter((e) => e.book.id !== book.id));
          addToast(t(locale, 'removedFromShelf'), 'info');
          void refreshStats();
        } catch (err) {
          addToast(err instanceof Error ? err.message : String(err), 'error');
        }
      } else {
        try {
          const added = await api.libraryAdd(book, false);
          setLibrary((prev) => [added, ...prev.filter((e) => e.book.id !== book.id)]);
          addToast(t(locale, 'addedToShelf'), 'success');
          void refreshStats();
        } catch (err) {
          addToast(err instanceof Error ? err.message : String(err), 'error');
        }
      }
    },
    [addToast, library, refreshStats],
  );

  const removeFromShelf = useCallback(
    async (bookId: string) => {
      const locale = settingsRef.current.locale;
      try {
        await api.libraryRemove(bookId);
        setLibrary((prev) => prev.filter((e) => e.book.id !== bookId));
        setSelectedBook(prev => (prev?.id === bookId ? null : prev));
        addToast(t(locale, 'removedFromShelf'), 'info');
        void refreshStats();
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [addToast, refreshStats],
  );

  const updateBookMeta = useCallback(
    async (bookId: string, patch: UpdateBookMetaInput) => {
      try {
        const updated = api.libraryUpdate ? await api.libraryUpdate(bookId, patch) : null;
        const mergeBook = (b: BookRecord): BookRecord => ({
          ...b,
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.authors !== undefined ? { authors: [...patch.authors] } : {}),
          ...(patch.subjects !== undefined ? { subjects: [...patch.subjects] } : {}),
          ...(patch.description !== undefined ? { description: patch.description } : {}),
        });
        setLibrary((prev) =>
          prev.map((entry) => {
            if (entry.book.id !== bookId) return entry;
            return updated ? { ...updated } : { ...entry, book: mergeBook(entry.book) };
          }),
        );
        setSelectedBook((prev) =>
          prev && prev.id === bookId ? (updated ? updated.book : mergeBook(prev)) : prev,
        );
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [addToast],
  );

  const restoreBundledBooks = useCallback(async () => {
    const locale = settingsRef.current.locale;
    try {
      const list = await api.restoreBundledBooks?.();
      const nextLibrary = list ?? (await api.libraryList());
      setLibrary(nextLibrary);
      addToast(locale === 'zh' ? '已恢复内置公版示例书' : 'Built-in sample books restored', 'success');
      void refreshStats();
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }, [addToast, refreshStats]);

  const saveProgress = useCallback(async (progress: ReadingProgress) => {
    const delta = Math.max(0, progress.minutesReadDelta ?? 0);
    setLibrary((prev) =>
      prev.map((entry) =>
        entry.book.id === progress.bookId
          ? {
              ...entry,
              progress,
              lastOpenedAt: progress.updatedAt,
              finished: entry.finished || progress.percent >= 98,
              minutesRead: (entry.minutesRead ?? 0) + delta,
            }
          : entry,
      ),
    );
    if (delta > 0) {
      setStats(prev => ({ ...prev, totalMinutesRead: (prev.totalMinutesRead || 0) + delta }));
    }
    try {
      await api.progressSave(progress);
    } catch {
      // silent progress sync retry on next tick
    }
  }, []);

  const saveAnnotation = useCallback(
    async (input: SaveAnnotationInput): Promise<BookAnnotation | null> => {
      try {
        const saved = await api.annotationSave(input);
        setAnnotations((prev) => {
          const idx = prev.findIndex((a) => a.id === saved.id);
          if (idx >= 0) {
            const copy = [...prev];
            copy[idx] = saved;
            return copy;
          }
          return [saved, ...prev];
        });
        void refreshStats();
        return saved;
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
        return null;
      }
    },
    [addToast, refreshStats],
  );

  const deleteAnnotation = useCallback(
    async (id: string) => {
      try {
        await api.annotationDelete(id);
        setAnnotations((prev) => prev.filter((a) => a.id !== id));
        void refreshStats();
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [addToast, refreshStats],
  );

  const exportMarkdown = useCallback(
    async (bookId?: string) => {
      const locale = settingsRef.current.locale;
      try {
        const res = await api.annotationsExportMarkdown(bookId);
        if (!res.canceled) {
          addToast(t(locale, 'exportSuccess'), 'success');
        }
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [addToast],
  );

  const importLocalBooks = useCallback(async () => {
    const locale = settingsRef.current.locale;
    try {
      const added = await api.importLocalBooks();
      if (added.length > 0) {
        const nextLib = await api.libraryList();
        setLibrary(nextLib);
        addToast(
          locale === 'zh' ? `已导入 ${added.length} 本本地书籍` : `Imported ${added.length} local book(s)`,
          'success',
        );
        void refreshStats();
      }
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }, [addToast, refreshStats]);

  const importLocalPaths = useCallback(
    async (paths: string[]) => {
      const locale = settingsRef.current.locale;
      if (!paths.length) return;
      try {
        const added = await api.importLocalPaths(paths);
        if (added.length > 0) {
          const nextLib = await api.libraryList();
          setLibrary(nextLib);
          addToast(
            locale === 'zh' ? `已导入 ${added.length} 本本地书籍` : `Imported ${added.length} local book(s)`,
            'success',
          );
          setView('bookshelf');
          void refreshStats();
        }
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [addToast, refreshStats, setView],
  );

  const openSettings = useCallback((tab: SettingsTab | 'sources' = 'general') => {
    const mapped: SettingsTab = tab === 'sources' ? 'custom_sources' : tab;
    setSettingsModalTab(mapped === 'cache' || mapped === 'custom_sources' ? mapped : 'general');
    setSettingsModalOpen(true);
  }, []);
  const closeSettings = useCallback(() => setSettingsModalOpen(false), []);

  // Custom-source search — strictly scoped to user-imported OPDS feeds and JSON rules.
  const [searchScope, setSearchScopeState] = useState<SearchScope>('local');
  const [customSearchResults, setCustomSearchResults] = useState<BookRecord[]>([]);
  const [isCustomSearching, setIsCustomSearching] = useState(false);
  const [hasCustomSearched, setHasCustomSearched] = useState(false);
  const [customSearchError, setCustomSearchError] = useState<string | null>(null);
  const customSearchSeqRef = useRef(0);
  const customSearchIdRef = useRef<string | null>(null);
  const customSearchUnsubRef = useRef<(() => void) | null>(null);
  const customSearchTimerRef = useRef<number | null>(null);

  const hasImportedSources = Boolean(
    settings.customOpdsFeeds?.some(feed => feed.enabled) || settings.customRuleSources?.some(rule => rule.enabled),
  );

  const stopCustomSearchStream = useCallback((cancelRemote = true) => {
    customSearchSeqRef.current += 1;
    if (customSearchTimerRef.current != null) {
      window.clearTimeout(customSearchTimerRef.current);
      customSearchTimerRef.current = null;
    }
    customSearchUnsubRef.current?.();
    customSearchUnsubRef.current = null;
    const activeId = customSearchIdRef.current;
    customSearchIdRef.current = null;
    if (cancelRemote && activeId) {
      void api.searchCancel(activeId).catch(() => {});
    }
  }, []);

  const clearCustomSearch = useCallback(() => {
    stopCustomSearchStream(true);
    setCustomSearchResults([]);
    setIsCustomSearching(false);
    setHasCustomSearched(false);
    setCustomSearchError(null);
  }, [stopCustomSearchStream]);

  useEffect(() => () => stopCustomSearchStream(true), [stopCustomSearchStream]);

  const setSearchScope = useCallback((scope: SearchScope) => {
    setSearchScopeState(scope === 'custom' && hasImportedSources ? 'custom' : 'local');
  }, [hasImportedSources]);

  useEffect(() => {
    if (!hasImportedSources && searchScope !== 'local') {
      setSearchScopeState('local');
      clearCustomSearch();
    }
  }, [hasImportedSources, searchScope, clearCustomSearch]);

  const startCustomSearch = useCallback(async (overrideQuery?: string) => {
    if (!hasImportedSources) {
      setSearchScopeState('local');
      return;
    }
    const raw = overrideQuery !== undefined ? overrideQuery : shelfSearchQuery;
    if (overrideQuery !== undefined) setShelfSearchQuery(overrideQuery);
    const query = raw.replace(/\0/g, '').trim().slice(0, 512);
    stopCustomSearchStream(true);
    setCustomSearchResults([]);
    setCustomSearchError(null);
    if (!query) {
      setIsCustomSearching(false);
      setHasCustomSearched(false);
      return;
    }

    const seq = customSearchSeqRef.current;
    setIsCustomSearching(true);
    setHasCustomSearched(true);

    let resolvedSearchId: string | null = null;
    let latestMerged: BookRecord[] = [];
    const earlyEvents: SearchStreamEvent[] = [];
    const statuses = new Map<string, ProviderSearchStatus>();

    const cleanupStream = () => {
      if (customSearchTimerRef.current != null) {
        window.clearTimeout(customSearchTimerRef.current);
        customSearchTimerRef.current = null;
      }
      customSearchUnsubRef.current?.();
      customSearchUnsubRef.current = null;
      customSearchIdRef.current = null;
    };

    const applyEvent = (event: SearchStreamEvent) => {
      if (seq !== customSearchSeqRef.current) return;
      const statusKey = event.status.sourceKey ?? event.source;
      if (statusKey !== '__deadline__') {
        statuses.set(statusKey, event.status);
      }
      if (Array.isArray(event.merged)) {
        const seen = new Set<string>();
        latestMerged = event.merged.filter((b) => {
          if (!b || seen.has(b.id)) return false;
          seen.add(b.id);
          return true;
        });
      } else if (Array.isArray(event.items)) {
        const seen = new Set(latestMerged.map(b => b.id));
        for (const b of event.items) {
          if (b && !seen.has(b.id)) {
            seen.add(b.id);
            latestMerged.push(b);
          }
        }
      }
      setCustomSearchResults(latestMerged);
      if (event.done) {
        cleanupStream();
        setIsCustomSearching(false);
        const attempted = Array.from(statuses.values());
        const allFailed = latestMerged.length === 0 && (
          (attempted.length > 0 && attempted.every(s => s.state === 'error'))
          || (attempted.length === 0 && event.status.state === 'error')
        );
        if (allFailed) {
          setCustomSearchError('已导入书源暂时无法连接，请检查网络或在设置中测速校验。');
        } else {
          setCustomSearchError(null);
        }
      }
    };

    customSearchUnsubRef.current = api.onSearchChunk((event) => {
      if (seq !== customSearchSeqRef.current) return;
      if (!resolvedSearchId) {
        earlyEvents.push(event);
        return;
      }
      if (event.searchId !== resolvedSearchId) return;
      applyEvent(event);
    });

    customSearchTimerRef.current = window.setTimeout(() => {
      if (seq !== customSearchSeqRef.current) return;
      const activeId = resolvedSearchId ?? customSearchIdRef.current;
      if (activeId) void api.searchCancel(activeId).catch(() => {});
      cleanupStream();
      setIsCustomSearching(false);
      if (latestMerged.length === 0) {
        setCustomSearchError('检索超时，请稍后重试或检查书源连通性。');
      }
    }, 70_000);

    try {
      await settingsWrite.current;
      if (seq !== customSearchSeqRef.current) return;
      // Backend reads persisted custom sources from dedicated storage — never send full arrays over IPC.
      const { searchId } = await api.searchStart({
        query,
        sources: ['opds', 'custom_rule'],
      });
      if (seq !== customSearchSeqRef.current) {
        void api.searchCancel(searchId).catch(() => {});
        return;
      }
      resolvedSearchId = searchId;
      customSearchIdRef.current = searchId;
      const buffered = earlyEvents.splice(0).filter(e => e.searchId === searchId);
      for (const event of buffered) applyEvent(event);
    } catch (err) {
      if (seq !== customSearchSeqRef.current) return;
      cleanupStream();
      setIsCustomSearching(false);
      setHasCustomSearched(true);
      setCustomSearchError(err instanceof Error ? err.message : String(err));
    }
  }, [hasImportedSources, shelfSearchQuery, stopCustomSearchStream]);

  const opdsTestFeed = useCallback((url: string) => api.opdsTestFeed(url), []);
  const testCustomRule = useCallback(async (rule: CustomRuleSource): Promise<CustomSourceTestResult> => {
    if (!api.testCustomRule) return { ok: false, kind: 'rule', latencyMs: 0, error: '当前平台暂不支持规则测速' };
    return api.testCustomRule(rule);
  }, []);
  const fetchCustomSourceUrl = useCallback(async (url: string, opts?: { jobId?: string }): Promise<CustomSourceImportResult> => {
    if (!api.fetchCustomSourceUrl) return { opdsFeeds: [], ruleSources: [], errors: ['当前平台暂不支持网络导入'] };
    return api.fetchCustomSourceUrl(url, opts);
  }, []);
  const cancelCustomSourceFetch = useCallback(async (jobId: string): Promise<void> => {
    if (!api.cancelCustomSourceFetch) return;
    await api.cancelCustomSourceFetch(jobId);
  }, []);
  const onCustomSourceImportProgress = useCallback((cb: (event: CustomSourceImportProgressEvent) => void): (() => void) => {
    if (!api.onCustomSourceImportProgress) return () => {};
    return api.onCustomSourceImportProgress(cb);
  }, []);
  const pickCustomSourceJsonFile = useCallback(async (): Promise<{ name: string; content: string; byteLength?: number } | null> => {
    if (!api.pickCustomSourceJsonFile) return null;
    return api.pickCustomSourceJsonFile();
  }, []);
  const checkCustomSourcesHealth = useCallback(async (): Promise<SourceHealthResult[]> => {
    if (!api.checkSourceHealth) return [];
    return api.checkSourceHealth([]);
  }, []);

  const cacheAction = useCallback(async (method: 'cacheGetStats' | 'cacheClear' | 'cacheRunCleanup') => {
    const seq = ++cacheSeq.current;
    try {
      await settingsWrite.current;
      const next = await api[method]();
      if (seq === cacheSeq.current) setCacheStats(next);
      if (method !== 'cacheGetStats') {
        const entries = await api.libraryList();
        if (seq === cacheSeq.current) setLibrary(entries);
      }
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }, [addToast]);
  const refreshCacheStats = useCallback(() => cacheAction('cacheGetStats'), [cacheAction]);
  const clearCache = useCallback(() => cacheAction('cacheClear'), [cacheAction]);
  const runCacheCleanup = useCallback(() => cacheAction('cacheRunCleanup'), [cacheAction]);

  const updateSettings = useCallback(async (patchInput: SettingsPatch, opts?: { rethrow?: boolean }): Promise<void> => {
    const { cache, ...fields } = patchInput;
    if (fields.customOpdsFeeds !== undefined || fields.customRuleSources !== undefined) {
      clearCustomSearch();
    }
    const patch: Partial<ReaderSettings> = { ...fields };
    if (cache) patch.cache = { ...DEFAULT_CACHE_SETTINGS, ...settingsRef.current.cache, ...cache };
    const id = ++patchSeqRef.current;
    pendingPatchesRef.current = [...pendingPatchesRef.current, { id, patch }];
    const next = recomputeOptimisticSettings();
    settingsRef.current = next;
    setSettings(next);
    // Persist sequentially so rapid toggles never overwrite newer state with stale replies.
    const op = settingsWrite.current.then(async () => {
      try {
        const saved = await api.settingsUpdate(patch);
        pendingPatchesRef.current = pendingPatchesRef.current.filter(entry => entry.id !== id);
        // Advance confirmed state from patch (covers source arrays omitted by lightweight replies)
        // and saved (backend-normalized values win when present).
        const confirmed = mergeDefinedPatch(
          mergeDefinedPatch(confirmedSettingsRef.current, patch),
          saved ?? {},
        );
        confirmedSettingsRef.current = confirmed;
        const reconciled = recomputeOptimisticSettings();
        settingsRef.current = reconciled;
        setSettings(reconciled);
      } catch (err) {
        pendingPatchesRef.current = pendingPatchesRef.current.filter(entry => entry.id !== id);
        const rolledBack = recomputeOptimisticSettings();
        settingsRef.current = rolledBack;
        setSettings(rolledBack);
        if (opts?.rethrow) throw err;
        addToast(rolledBack.locale === 'zh' ? '设置未能保存，重启后可能失效。' : 'Settings could not be saved.', 'error');
      }
    });
    settingsWrite.current = op.catch(() => {});
    await op;
    if (cache) await refreshCacheStats();
  }, [addToast, clearCustomSearch, recomputeOptimisticSettings, refreshCacheStats]);

  const customOpdsNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const feed of settings.customOpdsFeeds ?? []) map.set(feed.id, feed.name);
    return map;
  }, [settings.customOpdsFeeds]);

  const customRuleNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const rule of settings.customRuleSources ?? []) map.set(rule.id, rule.name);
    return map;
  }, [settings.customRuleSources]);

  const openExternal = useCallback(async () => {
    // Pure-local edition never opens online links.
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      view,
      setView,
      shelfSearchQuery,
      setShelfSearchQuery,
      shelfCategoryFilter,
      setShelfCategoryFilter,
      library,
      libraryMap,
      isLibraryLoading,
      annotations,
      settings,
      stats,
      selectedBook,
      openBookDetail,
      closeBookDetail,
      readerState,
      readerTargetChapter,
      clearReaderTargetChapter,
      openBook,
      retryOpenBook,
      closeReader,
      ensureChapterLoaded,
      failedChapterIndices,
      retryChapterLoad,
      bookDownloadProgress,
      downloadFullBook,
      cancelFullBookDownload,
      toggleShelf,
      removeFromShelf,
      updateBookMeta,
      restoreBundledBooks,
      saveProgress,
      saveAnnotation,
      deleteAnnotation,
      exportMarkdown,
      importLocalBooks,
      importLocalPaths,
      updateSettings,
      settingsModalOpen,
      settingsModalTab,
      openSettings,
      closeSettings,
      hasImportedSources,
      searchScope,
      setSearchScope,
      customSearchResults,
      isCustomSearching,
      hasCustomSearched,
      customSearchError,
      startCustomSearch,
      clearCustomSearch,
      opdsTestFeed,
      testCustomRule,
      fetchCustomSourceUrl,
      cancelCustomSourceFetch,
      onCustomSourceImportProgress,
      pickCustomSourceJsonFile,
      customOpdsNameMap,
      customRuleNameMap,
      checkCustomSourcesHealth,
      cacheStats,
      refreshCacheStats,
      clearCache,
      runCacheCleanup,
      openExternal,
      refreshStats,
      toasts,
      addToast,
      dismissToast,
      searchQuery: shelfSearchQuery,
      setSearchQuery: setShelfSearchQuery,
      searchId: null,
      isSearching: false,
      searchStatuses: offlineStatuses,
      searchResults: [],
      hasSearched: false,
      searchFilters,
      setSearchFilters,
      startSearch,
      clearSearch,
      catalog: null,
      isCatalogLoading: false,
      catalogError: null,
      reloadCatalog,
    }),
    [
      addToast,
      annotations,
      cancelCustomSourceFetch,
      checkCustomSourcesHealth,
      clearCustomSearch,
      clearReaderTargetChapter,
      clearSearch,
      closeBookDetail,
      closeReader,
      ensureChapterLoaded,
      bookDownloadProgress,
      downloadFullBook,
      cancelFullBookDownload,
      closeSettings,
      customSearchError,
      customSearchResults,
      deleteAnnotation,
      dismissToast,
      exportMarkdown,
      fetchCustomSourceUrl,
      onCustomSourceImportProgress,
      customOpdsNameMap,
      customRuleNameMap,
      hasCustomSearched,
      hasImportedSources,
      importLocalBooks,
      importLocalPaths,
      isCustomSearching,
      isLibraryLoading,
      library,
      libraryMap,
      offlineStatuses,
      opdsTestFeed,
      openBook,
      openBookDetail,
      openExternal,
      openSettings,
      pickCustomSourceJsonFile,
      readerState,
      readerTargetChapter,
      refreshCacheStats,
      clearCache,
      refreshStats,
      reloadCatalog,
      removeFromShelf,
      restoreBundledBooks,
      retryOpenBook,
      runCacheCleanup,
      saveAnnotation,
      saveProgress,
      searchFilters,
      searchScope,
      selectedBook,
      setSearchFilters,
      setSearchScope,
      setView,
      settings,
      settingsModalOpen,
      settingsModalTab,
      shelfCategoryFilter,
      shelfSearchQuery,
      startCustomSearch,
      startSearch,
      stats,
      testCustomRule,
      toasts,
      toggleShelf,
      updateBookMeta,
      updateSettings,
      view,
    ],
  );

  return React.createElement(AppContext.Provider, { value }, children);
};

export function useAppStore(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useAppStore must be used inside AppProvider');
  }
  return ctx;
}
