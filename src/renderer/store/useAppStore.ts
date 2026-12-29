import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { DEFAULT_READER_SETTINGS, ONLINE_SEARCH_SOURCES } from '../../shared/constants';
import { t } from '../../shared/i18n';
import type { SaveAnnotationInput } from '../../shared/ipc';
import type {
  BookAnnotation,
  BookRecord,
  BookSource,
  CuratedCatalogResponse,
  LibraryEntry,
  ProviderSearchStatus,
  ReaderLoadState,
  ReaderSettings,
  ReadingProgress,
  ReadingStats,
  SearchLanguageFilter,
  SearchStreamEvent,
} from '../../shared/types';
import { api } from '../lib/api';

export type AppView = 'discover' | 'search' | 'bookshelf' | 'notes' | 'reader';

export interface SearchFilters {
  freeFullTextOnly: boolean;
  source: BookSource | 'all';
  language: SearchLanguageFilter;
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
  updateSettings: (patch: Partial<ReaderSettings>) => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  refreshStats: () => Promise<void>;
  toasts: ToastItem[];
  addToast: (message: string, tone?: ToastTone) => void;
  dismissToast: (id: string) => void;
  isSidebarCollapsed: boolean;
  toggleSidebar: () => void;
}

const DEFAULT_FILTERS: SearchFilters = {
  freeFullTextOnly: false,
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
  return result;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [view, setViewState] = useState<AppView>('discover');
  const previousViewRef = useRef<AppView>('discover');

  const [searchQuery, setSearchQuery] = useState('');
  const [searchId, setSearchId] = useState<string | null>(null);
  const activeSearchIdRef = useRef<string | null>(null);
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
  const [stats, setStats] = useState<ReadingStats>(DEFAULT_STATS);

  const [selectedBook, setSelectedBook] = useState<BookRecord | null>(null);
  const [readerState, setReaderState] = useState<ReaderLoadState>({ kind: 'idle' });
  const [readerTargetChapter, setReaderTargetChapter] = useState<number | null>(null);
  const activeBookLoadSeqRef = useRef(0);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  useEffect(() => {
    searchFiltersRef.current = searchFilters;
  }, [searchFilters]);

  useEffect(() => {
    searchQueryRef.current = searchQuery;
  }, [searchQuery]);

  useEffect(() => {
    settingsRef.current = settings;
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
        const mergedSettings: ReaderSettings = { ...DEFAULT_READER_SETTINGS, ...loadedSettings };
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

  // Progressive search stream subscription with stale searchId guard and pre-ack buffering
  useEffect(() => {
    const applyChunk = (event: SearchStreamEvent) => {
      setSearchStatuses((prev) => ({
        ...prev,
        [event.source]: event.status,
      }));
      setSearchResults(event.merged);
      if (event.done) {
        setIsSearching(false);
      }
    };
    const unsubscribe = api.onSearchChunk((event: SearchStreamEvent) => {
      if (startingSearchRef.current) {
        bufferedChunksRef.current.push(event);
        return;
      }
      if (!activeSearchIdRef.current || event.searchId !== activeSearchIdRef.current) {
        return;
      }
      applyChunk(event);
    });
    return () => {
      unsubscribe();
    };
  }, []);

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

  const startSearch = useCallback(
    async (overrideQuery?: string, overrideFilters?: Partial<SearchFilters>) => {
      const nextQuery = (overrideQuery !== undefined ? overrideQuery : searchQueryRef.current).trim();
      const nextFilters: SearchFilters = overrideFilters
        ? { ...searchFiltersRef.current, ...overrideFilters }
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

      if (activeSearchIdRef.current) {
        void api.searchCancel(activeSearchIdRef.current).catch(() => {});
        activeSearchIdRef.current = null;
      }

      setView('search');
      setHasSearched(true);
      setIsSearching(true);
      setSearchResults([]);
      startingSearchRef.current = true;
      bufferedChunksRef.current = [];

      const sources = nextFilters.source === 'all' ? ONLINE_SEARCH_SOURCES : [nextFilters.source];
      const nextStatuses = createEmptyStatuses('pending');
      for (const s of sources) {
        nextStatuses[s] = { source: s, state: 'loading', count: 0 };
      }
      setSearchStatuses(nextStatuses);

      try {
        const res = await api.searchStart({
          query: nextQuery,
          sources,
          language: nextFilters.language,
          freeFullTextOnly: nextFilters.freeFullTextOnly,
        });
        activeSearchIdRef.current = res.searchId;
        setSearchId(res.searchId);
        const queued = bufferedChunksRef.current.filter((evt) => evt.searchId === res.searchId);
        bufferedChunksRef.current = [];
        startingSearchRef.current = false;
        for (const evt of queued) {
          setSearchStatuses((prev) => ({
            ...prev,
            [evt.source]: evt.status,
          }));
          setSearchResults(evt.merged);
          if (evt.done) {
            setIsSearching(false);
          }
        }
      } catch (err) {
        bufferedChunksRef.current = [];
        startingSearchRef.current = false;
        setIsSearching(false);
        addToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [addToast, setView],
  );

  const setSearchFilters = useCallback(
    (patch: Partial<SearchFilters>, autoRun = true) => {
      const merged = { ...searchFiltersRef.current, ...patch };
      setSearchFiltersState(merged);
      searchFiltersRef.current = merged;
      if (autoRun && searchQueryRef.current.trim()) {
        void startSearch(searchQueryRef.current, merged);
      }
    },
    [startSearch],
  );

  const clearSearch = useCallback(() => {
    if (activeSearchIdRef.current) {
      void api.searchCancel(activeSearchIdRef.current).catch(() => {});
      activeSearchIdRef.current = null;
    }
    setSearchId(null);
    setSearchQuery('');
    searchQueryRef.current = '';
    setSearchResults([]);
    setHasSearched(false);
    setIsSearching(false);
    setSearchStatuses(createEmptyStatuses('pending'));
  }, []);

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

      const stage =
        settingsRef.current.locale === 'zh'
          ? '正在从合法书源获取并排版正文…'
          : 'Fetching and typesetting full text from source…';
      setReaderState({ kind: 'loading', book, stage });

      try {
        const content = await api.loadBook(book);
        if (activeBookLoadSeqRef.current !== loadSeq) return;
        setReaderState({ kind: 'ready', book, content });
        void api
          .libraryList()
          .then((list) => setLibrary(list))
          .catch(() => {});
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

  const updateSettings = useCallback(async (patch: Partial<ReaderSettings>) => {
    setSettings((prev) => {
      const optimistic = { ...prev, ...patch };
      if (typeof document !== 'undefined') {
        document.documentElement.dataset.theme = optimistic.theme;
        document.documentElement.lang = optimistic.locale === 'zh' ? 'zh-CN' : 'en';
      }
      return optimistic;
    });
    try {
      const saved = await api.settingsUpdate(patch);
      setSettings((prev) => ({ ...prev, ...saved }));
    } catch {
      // keep optimistic UI update
    }
  }, []);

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

  const toggleSidebar = useCallback(() => {
    setIsSidebarCollapsed((prev) => !prev);
  }, []);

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
      openExternal,
      refreshStats,
      toasts,
      addToast,
      dismissToast,
      isSidebarCollapsed,
      toggleSidebar,
    }),
    [
      addToast,
      annotations,
      catalog,
      catalogError,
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
      isSidebarCollapsed,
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
      startSearch,
      stats,
      toasts,
      toggleShelf,
      toggleSidebar,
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
