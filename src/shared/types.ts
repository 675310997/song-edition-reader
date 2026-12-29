export type BookSource =
  | 'gutenberg'
  | 'wikisource'
  | 'internet_archive'
  | 'open_library'
  | 'arxiv'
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
}

export type SearchLanguageFilter = 'all' | 'zh' | 'en' | 'ja' | 'fr' | 'de' | 'es' | 'ru';

export interface SearchQuery {
  query: string;
  sources?: BookSource[];
  language?: SearchLanguageFilter;
  freeFullTextOnly?: boolean;
  limitPerSource?: number;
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
