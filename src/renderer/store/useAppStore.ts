import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  DEFAULT_CACHE_SETTINGS, DEFAULT_ENABLED_SOURCES, DEFAULT_READER_SETTINGS, ONLINE_SEARCH_SOURCES, SOURCE_META,
} from '../../shared/constants';
import { t } from '../../shared/i18n';
import type { SaveAnnotationInput } from '../../shared/ipc';
import type {
  BookAnnotation,
  BookLoadStage,
  BookRecord,
  BookSource,
  BookSourceCategory,
  CacheSettings,
  CacheStats,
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
} from '../../shared/types';
import { api } from '../lib/api';

export type AppView = 'discover' | 'browse' | 'search' | 'bookshelf' | 'notes' | 'reader';
type SettingsTab = 'sources' | 'cache';
type SettingsPatch = Omit<Partial<ReaderSettings>, 'cache'> & { cache?: Partial<CacheSettings> };

export function enabledSearchSources(settings: ReaderSettings, category: SearchFilters['category'] = 'all'): BookSource[] {
  const enabled = settings.enabledSources ?? DEFAULT_ENABLED_SOURCES;
  const sources = ONLINE_SEARCH_SOURCES.filter(source => enabled.includes(source));
  if (settings.customOpdsFeeds?.some(feed => feed.enabled)) sources.push('opds');
  return category === 'all' ? sources : sources.filter(source => SOURCE_META[source].category === category);
}

const stageLabels: Record<BookLoadStage, [string, string]> = {
  checking_cache: ['正在检查临时缓存…', 'Checking temporary cache…'],
  downloading: ['正在连接书源并下载正文…', 'Downloading the book…'],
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

function mergeSearchFilters(current: SearchFilters, patch: Partial<SearchFilters>): SearchFilters {
  const changed = patch.category !== undefined && patch.category !== current.category;
  return { ...current, ...patch, source: patch.source ?? (changed ? 'all' : current.source) };
}

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
}

export interface AppContextValue {
  view: AppView;
  setView: (view: AppView) => void;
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
  toggleShelf: (book: BookRecord) => Promise<void>;
  removeFromShelf: (bookId: string) => Promise<void>;
  saveProgress: (progress: ReadingProgress) => Promise<void>;
  saveAnnotation: (input: SaveAnnotationInput) => Promise<BookAnnotation | null>;
  deleteAnnotation: (id: string) => Promise<void>;
  exportMarkdown: (bookId?: string) => Promise<void>;
  importLocalBooks: () => Promise<void>;
  importLocalPaths: (paths: string[]) => Promise<void>;
  updateSettings: (patch: SettingsPatch) => Promise<void>;
  settingsModalOpen: boolean;
  settingsModalTab: SettingsTab;
  openSettings: (tab?: SettingsTab) => void;
  closeSettings: () => void;
  cacheStats: CacheStats | null;
  refreshCacheStats: () => Promise<void>;
  clearCache: () => Promise<void>;
  runCacheCleanup: () => Promise<void>;
  opdsTestFeed: (url: string) => Promise<OpdsTestResult>;
  checkSourceHealth: (sources?: BookSource[]) => Promise<SourceHealthResult[]>;
  openExternal: (url: string) => Promise<void>;
  refreshStats: () => Promise<void>;
  toasts: ToastItem[];
  addToast: (message: string, tone?: ToastTone) => void;
  dismissToast: (id: string) => void;
}

const DEFAULT_FILTERS: SearchFilters = {
  freeFullTextOnly: true,
  category: 'all',
  source: 'all',
  language: 'all',
};

const DEFAULT_STATS: ReadingStats = {
  totalBooks: 0,
  finishedBooks: 0,
  totalAnnotations: 0,
  totalMinutesRead: 0,
  streakDays: 0,
};

function createEmptyStatuses(initialState: 'pending' | 'loading' = 'pending'): Record<BookSource, ProviderSearchStatus> {
  const result = {} as Record<BookSource, ProviderSearchStatus>;
  for (const source of ONLINE_SEARCH_SOURCES) {
    result[source] = { source, state: initialState, count: 0 };
  }
  result.local = { source: 'local', state: 'done', count: 0 };
  result.opds = { source: 'opds', state: initialState, count: 0 };
  return result;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [view, setViewState] = useState<AppView>('discover');
  const previousViewRef = useRef<AppView>('discover');

  const [searchQuery, setSearchQuery] = useState('');
  const [searchId, setSearchId] = useState<string | null>(null);
  const activeSearchIdRef = useRef<string | null>(null);
  const searchSeq = useRef(0);
  const startingSearchRef = useRef(false);
  const bufferedChunksRef = useRef<SearchStreamEvent[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchStatuses, setSearchStatuses] = useState<Record<BookSource, ProviderSearchStatus>>(() =>
    createEmptyStatuses('pending'),
  );
  const [searchResults, setSearchResults] = useState<BookRecord[]>([]);
  const [searchFilters, setSearchFiltersState] = useState<SearchFilters>(DEFAULT_FILTERS);
  const searchFiltersRef = useRef<SearchFilters>(DEFAULT_FILTERS);
  const searchQueryRef = useRef('');

  const [catalog, setCatalog] = useState<CuratedCatalogResponse | null>(null);
  const [isCatalogLoading, setIsCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [library, setLibrary] = useState<LibraryEntry[]>([]);
  const [isLibraryLoading, setIsLibraryLoading] = useState(true);
  const [annotations, setAnnotations] = useState<BookAnnotation[]>([]);
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_READER_SETTINGS);
  const settingsRef = useRef<ReaderSettings>(DEFAULT_READER_SETTINGS);
  const settingsWrite = useRef(Promise.resolve());
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsModalTab, setSettingsModalTab] = useState<SettingsTab>('sources');
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const cacheSeq = useRef(0);
  const [stats, setStats] = useState<ReadingStats>(DEFAULT_STATS);

  const [selectedBook, setSelectedBook] = useState<BookRecord | null>(null);
  const [readerState, setReaderState] = useState<ReaderLoadState>({ kind: 'idle' });
  const [readerTargetChapter, setReaderTargetChapter] = useState<number | null>(null);
  const activeBookLoadSeqRef = useRef(0);

  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    searchFiltersRef.current = searchFilters;
  }, [searchFilters]);

  useEffect(() => {
    searchQueryRef.current = searchQuery;
  }, [searchQuery]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = settings.theme;
      document.documentElement.lang = settings.locale === 'zh' ? 'zh-CN' : 'en';
    }
  }, [settings]);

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

  const reloadCatalog = useCallback(async () => {
    setIsCatalogLoading(true);
    setCatalogError(null);
    try {
      const data = await api.getCuratedCatalog();
      setCatalog(data);
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsCatalogLoading(false);
    }
  }, []);

  // Initial hydration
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
        settingsRef.current = mergedSettings;
        setSettings(mergedSettings);
        document.documentElement.dataset.theme = mergedSettings.theme;
        document.documentElement.lang = mergedSettings.locale === 'zh' ? 'zh-CN' : 'en';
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
    void reloadCatalog();

    return () => {
      cancelled = true;
    };
  }, [reloadCatalog]);

  useEffect(() => api.onBookLoadProgress?.(event => {
    setReaderState(current => {
      if (current.kind !== 'loading' || current.book.id !== event.bookId) return current;
      const localRead = current.book.source === 'local' && event.stage === 'downloading';
      const labels = localRead ? ['正在读取本地文件…', 'Reading local file…'] : stageLabels[event.stage];
      return { ...current, stage: labels[settingsRef.current.locale === 'zh' ? 0 : 1] };
    });
  }), []);

  const applySearchChunk = useCallback((event: SearchStreamEvent) => {
    setSearchStatuses(prev => {
      const { source, status } = event;
      // 多个 OPDS 地址共用一个筛选项，后到的失败不能覆盖已成功的结果。
      if (source === 'opds' && prev.opds.state === 'done') {
        if (status.state === 'error') return prev;
        return { ...prev, opds: { ...status, count: prev.opds.count + status.count } };
      }
      return { ...prev, [source]: status };
    });
    setSearchResults(event.merged);
    if (event.done) setIsSearching(false);
  }, []);

  // 搜索编号返回前先暂存结果，之后只接收当前搜索的结果。
  useEffect(() => {
    const unsubscribe = api.onSearchChunk((event: SearchStreamEvent) => {
      if (startingSearchRef.current) {
        bufferedChunksRef.current.push(event);
        return;
      }
      if (!activeSearchIdRef.current || event.searchId !== activeSearchIdRef.current) {
        return;
      }
      applySearchChunk(event);
    });
    return () => {
      unsubscribe();
    };
  }, [applySearchChunk]);

  const setView = useCallback(
    (next: AppView) => {
      setViewState((curr) => {
        if (curr !== 'reader' && next === 'reader') {
          previousViewRef.current = curr;
        }
        return next;
      });
    },
    [],
  );

  const resetSearchResults = useCallback(() => {
    searchSeq.current += 1;
    if (activeSearchIdRef.current) {
      void api.searchCancel(activeSearchIdRef.current).catch(() => {});
      activeSearchIdRef.current = null;
    }
    startingSearchRef.current = false;
    bufferedChunksRef.current = [];
    setSearchId(null);
    setSearchResults([]);
    setHasSearched(false);
    setIsSearching(false);
    setSearchStatuses(createEmptyStatuses());
  }, []);

  const startSearch = useCallback(
    async (overrideQuery?: string, overrideFilters?: Partial<SearchFilters>) => {
      const nextQuery = (overrideQuery !== undefined ? overrideQuery : searchQueryRef.current).trim();
      const nextFilters: SearchFilters = overrideFilters
        ? mergeSearchFilters(searchFiltersRef.current, overrideFilters)
        : searchFiltersRef.current;

      if (overrideQuery !== undefined) {
        setSearchQuery(overrideQuery);
        searchQueryRef.current = overrideQuery;
      }
      if (overrideFilters) {
        setSearchFiltersState(nextFilters);
        searchFiltersRef.current = nextFilters;
      }

      if (!nextQuery) {
        setView('search');
        return;
      }

      resetSearchResults();
      const seq = searchSeq.current;
      setView('search');
      const current = settingsRef.current;
      const sources = enabledSearchSources(current, nextFilters.category)
        .filter(source => nextFilters.source === 'all' || source === nextFilters.source);
      if (!sources.length) return;
      setHasSearched(true);
      setIsSearching(true);
      startingSearchRef.current = true;

      const nextStatuses = createEmptyStatuses('pending');
      for (const s of sources) {
        nextStatuses[s] = { source: s, state: 'loading', count: 0 };
      }
      setSearchStatuses(nextStatuses);

      try {
        const res = await api.searchStart({
          query: nextQuery,
          sources,
          customOpdsFeeds: sources.includes('opds') ? current.customOpdsFeeds ?? [] : [],
          googleBooksApiKey: current.googleBooksApiKey,
          language: nextFilters.language,
          freeFullTextOnly: nextFilters.freeFullTextOnly,
        });
        if (seq !== searchSeq.current) {
          void api.searchCancel(res.searchId).catch(() => {});
          return;
        }
        activeSearchIdRef.current = res.searchId;
        setSearchId(res.searchId);
        const queued = bufferedChunksRef.current.filter((evt) => evt.searchId === res.searchId);
        bufferedChunksRef.current = [];
        startingSearchRef.current = false;
        queued.forEach(applySearchChunk);
      } catch (err) {
        if (seq !== searchSeq.current) return;
        bufferedChunksRef.current = [];
        startingSearchRef.current = false;
        setIsSearching(false);
        addToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [addToast, applySearchChunk, resetSearchResults, setView],
  );

  const setSearchFilters = useCallback(
    (patch: Partial<SearchFilters>, autoRun = true) => {
      const merged = mergeSearchFilters(searchFiltersRef.current, patch);
      setSearchFiltersState(merged);
      searchFiltersRef.current = merged;
      if (autoRun && searchQueryRef.current.trim()) {
        void startSearch(searchQueryRef.current, merged);
      } else if (autoRun) {
        resetSearchResults();
      }
    },
    [resetSearchResults, startSearch],
  );

  const clearSearch = useCallback(() => {
    resetSearchResults();
    setSearchQuery('');
    searchQueryRef.current = '';
  }, [resetSearchResults]);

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

      if (!book.copyright.readableInApp) {
        setReaderState({ kind: 'external_only', book });
        return;
      }

      const stage = stageLabels.checking_cache[settingsRef.current.locale === 'zh' ? 0 : 1];
      setReaderState({ kind: 'loading', book, stage });

      try {
        const content = await api.loadBook(book);
        if (activeBookLoadSeqRef.current !== loadSeq) return;
        // 打开书籍可能新增馆藏，先同步进度再挂载阅读器，避免首帧落到目录。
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
      window.speechSynthesis.cancel();
    }
    activeBookLoadSeqRef.current += 1;
    setReaderState({ kind: 'idle' });
    setReaderTargetChapter(null);
    const back = previousViewRef.current === 'reader' ? 'discover' : previousViewRef.current;
    setViewState(back);
    void refreshStats();
  }, [refreshStats]);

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
      const existing = library.find((entry) => entry.book.id === book.id);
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
          const added = await api.libraryAdd(book, book.copyright.readableInApp);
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
        addToast(t(locale, 'removedFromShelf'), 'info');
        void refreshStats();
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [addToast, refreshStats],
  );

  const saveProgress = useCallback(async (progress: ReadingProgress) => {
    setLibrary((prev) =>
      prev.map((entry) =>
        entry.book.id === progress.bookId
          ? {
              ...entry,
              progress,
              lastOpenedAt: progress.updatedAt,
              finished: entry.finished || progress.percent >= 98,
            }
          : entry,
      ),
    );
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

  const openSettings = useCallback((tab: SettingsTab = 'sources') => {
    setSettingsModalTab(tab);
    setSettingsModalOpen(true);
  }, []);
  const closeSettings = useCallback(() => setSettingsModalOpen(false), []);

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
  const opdsTestFeed = useCallback((url: string) => api.opdsTestFeed(url), []);
  const checkSourceHealth = useCallback(
    (sources?: BookSource[]) => api.checkSourceHealth ? api.checkSourceHealth(sources) : Promise.resolve([]),
    [],
  );

  const updateSettings = useCallback(async ({ cache, ...fields }: SettingsPatch) => {
    const patch: Partial<ReaderSettings> = { ...fields };
    if (cache) patch.cache = { ...DEFAULT_CACHE_SETTINGS, ...settingsRef.current.cache, ...cache };
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setSettings(next);
    if (patch.enabledSources || patch.customOpdsFeeds || patch.googleBooksApiKey !== undefined) {
      const selected = searchFiltersRef.current.source;
      if (selected !== 'all' && !enabledSearchSources(next).includes(selected)) {
        setSearchFilters({ source: 'all' }, false);
      }
      resetSearchResults();
    }
    // 连续切换时按点击顺序保存，旧请求的回执不能覆盖更新的选择。
    settingsWrite.current = settingsWrite.current.then(async () => {
      try {
        const saved = await api.settingsUpdate(patch);
        if (settingsRef.current === next) {
          settingsRef.current = { ...next, ...saved };
          setSettings(settingsRef.current);
        }
      } catch {
        addToast(next.locale === 'zh' ? '设置未能保存，重启后可能失效。' : 'Settings could not be saved.', 'error');
      }
    });
    await settingsWrite.current;
    if (cache) await refreshCacheStats();
  }, [addToast, refreshCacheStats, resetSearchResults, setSearchFilters]);

  const openExternal = useCallback(
    async (url: string) => {
      try {
        await api.openExternal(url);
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [addToast],
  );

  const value = useMemo<AppContextValue>(
    () => ({
      view,
      setView,
      searchQuery,
      setSearchQuery,
      searchId,
      isSearching,
      searchStatuses,
      searchResults,
      hasSearched,
      searchFilters,
      setSearchFilters,
      startSearch,
      clearSearch,
      catalog,
      isCatalogLoading,
      catalogError,
      reloadCatalog,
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
      toggleShelf,
      removeFromShelf,
      saveProgress,
      saveAnnotation,
      deleteAnnotation,
      exportMarkdown,
      importLocalBooks,
      importLocalPaths,
      updateSettings,
      settingsModalOpen, settingsModalTab, openSettings, closeSettings,
      cacheStats, refreshCacheStats, clearCache, runCacheCleanup, opdsTestFeed, checkSourceHealth,
      openExternal,
      refreshStats,
      toasts,
      addToast,
      dismissToast,
    }),
    [
      addToast,
      annotations,
      catalog,
      catalogError,
      checkSourceHealth,
      clearReaderTargetChapter,
      clearSearch,
      closeBookDetail,
      closeReader,
      deleteAnnotation,
      dismissToast,
      exportMarkdown,
      hasSearched,
      importLocalBooks,
      importLocalPaths,
      isCatalogLoading,
      isLibraryLoading,
      isSearching,
      library,
      libraryMap,
      openBook,
      openBookDetail,
      openExternal,
      readerState,
      readerTargetChapter,
      refreshStats,
      reloadCatalog,
      removeFromShelf,
      retryOpenBook,
      saveAnnotation,
      saveProgress,
      searchFilters,
      searchId,
      searchQuery,
      searchResults,
      searchStatuses,
      selectedBook,
      setSearchFilters,
      setView,
      settings,
      settingsModalOpen, settingsModalTab, openSettings, closeSettings,
      cacheStats, refreshCacheStats, clearCache, runCacheCleanup, opdsTestFeed,
      startSearch,
      stats,
      toasts,
      toggleShelf,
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
