import type {
  BookAnnotation,
  BookLoadProgressEvent,
  BookRecord,
  BookSource,
  CacheStats,
  CuratedCatalogResponse,
  LibraryEntry,
  LoadedBookContent,
  OpdsTestResult,
  ReaderSettings,
  ReadingProgress,
  ReadingStats,
  SearchQuery,
  SearchStreamEvent,
  SourceHealthResult,
} from './types';

export const IPC_CHANNELS = {
  SEARCH_START: 'folio:search:start',
  SEARCH_CANCEL: 'folio:search:cancel',
  SEARCH_CHUNK: 'folio:search:chunk',
  CATALOG_GET: 'folio:catalog:get',
  BOOK_LOAD: 'folio:book:load',
  BOOK_LOAD_PROGRESS: 'folio:book:loadProgress',
  BOOK_READ_PDF: 'folio:book:readPdf',
  CACHE_STATS: 'folio:cache:stats',
  CACHE_CLEAR: 'folio:cache:clear',
  CACHE_CLEANUP: 'folio:cache:cleanup',
  OPDS_TEST: 'folio:opds:test',
  SOURCES_HEALTH_CHECK: 'folio:sources:healthCheck',
  LIBRARY_LIST: 'folio:library:list',
  LIBRARY_ADD: 'folio:library:add',
  LIBRARY_REMOVE: 'folio:library:remove',
  PROGRESS_SAVE: 'folio:progress:save',
  ANNOTATIONS_LIST: 'folio:annotations:list',
  ANNOTATION_SAVE: 'folio:annotation:save',
  ANNOTATION_DELETE: 'folio:annotation:delete',
  ANNOTATIONS_EXPORT_MD: 'folio:annotations:exportMd',
  SETTINGS_GET: 'folio:settings:get',
  SETTINGS_UPDATE: 'folio:settings:update',
  LOCAL_IMPORT_DIALOG: 'folio:local:importDialog',
  LOCAL_IMPORT_PATHS: 'folio:local:importPaths',
  OPEN_EXTERNAL: 'folio:openExternal',
  WINDOW_CONTROL: 'folio:window:control',
  STATS_GET: 'folio:stats:get',
  APP_META: 'folio:app:meta',
} as const;

export type WindowControlAction = 'minimize' | 'maximize' | 'close' | 'isMaximized';

export interface SaveAnnotationInput
  extends Omit<BookAnnotation, 'id' | 'createdAt' | 'updatedAt'> {
  id?: string;
}

export interface ExportMarkdownResult {
  canceled: boolean;
  filePath?: string;
  markdown: string;
}

export interface AppMeta {
  version: string;
  platform: string;
  userDataDir: string;
}

export interface FolioApi {
  searchStart(query: SearchQuery): Promise<{ searchId: string }>;
  searchCancel(searchId: string): Promise<void>;
  onSearchChunk(cb: (event: SearchStreamEvent) => void): () => void;
  getCuratedCatalog(): Promise<CuratedCatalogResponse>;
  loadBook(book: BookRecord): Promise<LoadedBookContent>;
  onBookLoadProgress(cb: (event: BookLoadProgressEvent) => void): () => void;
  readPdfBytes(bookId: string): Promise<Uint8Array>;
  cacheGetStats(): Promise<CacheStats>;
  cacheClear(): Promise<CacheStats>;
  cacheRunCleanup(): Promise<CacheStats>;
  opdsTestFeed(url: string): Promise<OpdsTestResult>;
  checkSourceHealth?(sources?: BookSource[]): Promise<SourceHealthResult[]>;
  libraryList(): Promise<LibraryEntry[]>;
  libraryAdd(book: BookRecord, downloadNow?: boolean): Promise<LibraryEntry>;
  libraryRemove(bookId: string): Promise<void>;
  progressSave(progress: ReadingProgress): Promise<void>;
  annotationsList(bookId?: string): Promise<BookAnnotation[]>;
  annotationSave(annotation: SaveAnnotationInput): Promise<BookAnnotation>;
  annotationDelete(id: string): Promise<void>;
  annotationsExportMarkdown(bookId?: string): Promise<ExportMarkdownResult>;
  settingsGet(): Promise<ReaderSettings>;
  settingsUpdate(patch: Partial<ReaderSettings>): Promise<ReaderSettings>;
  importLocalBooks(): Promise<LibraryEntry[]>;
  importLocalPaths(filePaths: string[]): Promise<LibraryEntry[]>;
  getPathForFile?(file: File): string;
  openExternal(url: string): Promise<void>;
  windowControl(action: WindowControlAction): Promise<boolean>;
  getStats(): Promise<ReadingStats>;
  getAppMeta(): Promise<AppMeta>;
}

declare global {
  interface Window {
    folio?: FolioApi;
  }
}
