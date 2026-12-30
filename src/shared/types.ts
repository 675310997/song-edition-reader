export type BookSourceCategory = 'classics' | 'chinese' | 'academic' | 'custom_opds';

export type BookSource =
  | 'gutenberg'
  | 'standard_ebooks'
  | 'loc'
  | 'wikisource'
  | 'ctext'
  | 'shuge'
  | 'internet_archive'
  | 'open_library'
  | 'arxiv'
  | 'doab'
  | 'oapen'
  | 'open_textbook_library'
  | 'openstax'
  | 'pressbooks'
  | 'google_books'
  | 'daizhige'
  | 'chinese_poetry'
  | 'free_programming_books'
  | 'opds'
  | 'local';

export type LicenseTier =
  | 'public_domain'
  | 'open_access'
  | 'catalog_external'
  | 'local_user';

export type ContentFormat = 'epub' | 'html' | 'txt' | 'pdf' | 'wikisource' | 'md';

export interface CopyrightInfo {
  tier: LicenseTier;
  label: string;
  licenseName: string;
  readableInApp: boolean;
  attributionUrl: string;
  notice: string;
}

export interface BookFormats {
  epub?: string;
  html?: string;
  txt?: string;
  pdf?: string;
  wikisource?: string;
  md?: string;
}

export interface BookRecord {
  id: string;
  source: BookSource;
  sourceId: string;
  title: string;
  subtitle?: string;
  authors: string[];
  language: string;
  languages?: string[];
  publishYear?: number;
  description?: string;
  subjects?: string[];
  coverUrl?: string;
  coverAccent: string;
  openingQuote?: string;
  era?: string;
  downloads?: number;
  pageCount?: number;
  formats: BookFormats;
  copyright: CopyrightInfo;
  iaIdentifier?: string;
  wikisourceLang?: string;
  wikisourceTitle?: string;
  localPath?: string;
  ctextUrn?: string;
  opdsFeedId?: string;
}

export interface CustomOpdsFeed {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
}

export interface CacheSettings {
  ttlDays: number;
  maxSizeMb: number;
  memoryOnly: boolean;
}

export interface CacheStats {
  totalBytes: number;
  bookCount: number;
  evictedCount: number;
  lastCleanupAt?: string;
  memoryOnly: boolean;
}

export interface OpdsTestResult {
  ok: boolean;
  version?: '1.2' | '2.0';
  title?: string;
  bookCount?: number;
  latencyMs: number;
  error?: string;
}

export type SourceHealthState = 'ok' | 'slow' | 'limited' | 'error';

export interface SourceHealthResult {
  source: BookSource | string;
  label: string;
  state: SourceHealthState;
  latencyMs: number;
  message: string;
  checkedAt: string;
}

export type BookLoadStage = 'checking_cache' | 'downloading' | 'parsing' | 'ready' | 'error';

export interface BookLoadProgressEvent {
  bookId: string;
  stage: BookLoadStage;
  message: string;
  percent?: number;
}

export type SearchLanguageFilter = 'all' | 'zh' | 'en' | 'ja' | 'fr' | 'de' | 'es' | 'ru';

export interface SearchQuery {
  query: string;
  sources?: BookSource[];
  language?: SearchLanguageFilter;
  freeFullTextOnly?: boolean;
  limitPerSource?: number;
  timeoutMs?: number;
  customOpdsFeeds?: CustomOpdsFeed[];
  googleBooksApiKey?: string;
}

export type ProviderSearchState = 'pending' | 'loading' | 'done' | 'error';

export interface ProviderSearchStatus {
  source: BookSource;
  state: ProviderSearchState;
  count: number;
  latencyMs?: number;
  error?: string;
}

export interface SearchStreamEvent {
  searchId: string;
  source: BookSource;
  status: ProviderSearchStatus;
  items: BookRecord[];
  merged: BookRecord[];
  done: boolean;
}

export interface ChapterContent {
  id: string;
  title: string;
  html: string;
  plainText: string;
  wordCount: number;
  index: number;
}

export interface LoadedBookContent {
  bookId: string;
  source: BookSource;
  format: 'chapters' | 'pdf';
  title: string;
  authors: string[];
  language: string;
  chapters: ChapterContent[];
  startChapterIndex?: number;
  pdfPath?: string;
  pdfPageCount?: number;
  totalWords: number;
  cachedAt: string;
  fromCache: boolean;
}

export type HighlightColor = 'amber' | 'sage' | 'rose' | 'sky';

export interface BookAnnotation {
  id: string;
  bookId: string;
  bookTitle: string;
  bookAuthor: string;
  chapterIndex: number;
  chapterTitle: string;
  quote: string;
  note?: string;
  color: HighlightColor;
  createdAt: string;
  updatedAt: string;
}

export interface ReadingProgress {
  bookId: string;
  chapterIndex: number;
  scrollFraction: number;
  pdfPage?: number;
  totalPages?: number;
  percent: number;
  minutesReadDelta?: number;
  updatedAt: string;
}

export interface LibraryEntry {
  book: BookRecord;
  addedAt: string;
  lastOpenedAt?: string;
  cached: boolean;
  progress: ReadingProgress;
  finished: boolean;
}

export type ReaderTheme = 'paper' | 'sepia' | 'sage' | 'midnight';
export type ReaderFont = 'serif' | 'sans' | 'kai' | 'mono';
export type ReaderLayout = 'scroll' | 'paginated' | 'vertical';
export type AppLocale = 'zh' | 'en';

export interface ReaderSettings {
  theme: ReaderTheme;
  font: ReaderFont;
  fontSize: number;
  lineHeight: number;
  maxWidth: number;
  paragraphSpacing: number;
  layout: ReaderLayout;
  locale: AppLocale;
  ttsRate: number;
  enabledSources?: BookSource[];
  customOpdsFeeds?: CustomOpdsFeed[];
  googleBooksApiKey?: string;
  cache?: CacheSettings;
}

export type ReaderLoadState =
  | { kind: 'idle' }
  | { kind: 'loading'; book: BookRecord; stage: string }
  | { kind: 'ready'; book: BookRecord; content: LoadedBookContent }
  | { kind: 'external_only'; book: BookRecord }
  | { kind: 'error'; book: BookRecord; message: string };

export interface ReadingStats {
  totalBooks: number;
  finishedBooks: number;
  totalAnnotations: number;
  totalMinutesRead: number;
  streakDays: number;
  lastReadDate?: string;
}

export interface CuratedShelf {
  id: string;
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  subtitleEn: string;
  shelfStyle?: 'spines' | 'cards';
  books: BookRecord[];
}

export interface CuratedCatalogResponse {
  spotlightBook: BookRecord;
  spotlightBooks?: BookRecord[];
  shelves: CuratedShelf[];
}
