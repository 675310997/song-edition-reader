import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  List,
  Maximize2,
  MessageSquarePlus,
  Moon,
  MoreHorizontal,
  Pause,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { WindowControls } from './TitleBar';
import { t } from '../../shared/i18n';
import { LICENSE_META, READER_THEMES } from '../../shared/constants';
import type {
  BookAnnotation,
  ChapterContent,
  HighlightColor,
  PageTurnAnimation,
  ReaderFont,
  ReaderLayout,
  ReaderLoadState,
  ReaderTheme,
} from '../../shared/types';
import { copyTextToClipboard, formatHighlightLabel } from '../lib/api';
import { allowScreenSleep, keepScreenAwake } from '../lib/nativeLifecycle';
import {
  EDGE_PREFETCH_SCREENS,
  MAX_AFTER_ACTIVE,
  MAX_BEFORE_ACTIVE,
  appendNextChapter,
  compensateScrollTop,
  computeActiveChapterAndProgress,
  computeTargetScrollTopForChapter,
  createInitialWindow,
  prependPrevChapter,
  shouldAppendNext,
  shouldPrependPrev,
  trimWindowAroundActive,
  type ChapterWindow,
} from '../lib/continuousScroll';
import { useAppStore } from '../store/useAppStore';
import { BookCover } from './BookCover';

const PdfCanvasViewer = React.lazy(async () => {
  const module = await import('./PdfCanvasViewer');
  return { default: module.PdfCanvasViewer };
});

type BookTab = 'detail' | 'toc' | 'notes';
type NotesFilter = 'all' | 'note' | 'bookmark' | 'highlight';
type FontChoiceId = 'song' | 'kai' | 'hei' | 'serif' | 'mono';

interface SelectionToolbarState {
  quote: string;
  x: number;
  y: number;
  showNoteInput: boolean;
  noteDraft: string;
  selectedColor: HighlightColor;
  chapterIndex?: number;
  chapterTitle?: string;
}

interface FullSearchHit {
  before: string;
  match: string;
  after: string;
  offset: number;
}

interface FullSearchGroup {
  chapterIndex: number;
  chapterTitle: string;
  totalInChapter: number;
  hits: FullSearchHit[];
}

interface PositionSnapshot {
  chapterIndex: number;
  scrollFraction: number;
}

interface TocItem {
  ch: ChapterContent;
  arrayIndex: number;
}

interface TocGroup {
  key: string;
  label: string | null;
  sticky: boolean;
  items: TocItem[];
}

const HIGHLIGHT_COLORS: HighlightColor[] = ['amber', 'sage', 'rose', 'sky'];

const FONT_CHOICES: Array<{ id: FontChoiceId; label: string; font: ReaderFont; cls: string; family?: string }> = [
  { id: 'song', label: '宋体', font: 'serif', cls: 'font-folio-serif', family: '"Songti SC", "STSong", "SimSun", "Noto Serif SC", "Source Han Serif SC", serif' },
  { id: 'kai', label: '楷体', font: 'kai', cls: 'font-folio-kai' },
  { id: 'hei', label: '黑体', font: 'sans', cls: 'font-folio-sans' },
  { id: 'serif', label: '衬线', font: 'serif', cls: 'font-folio-serif' },
  { id: 'mono', label: '等宽', font: 'mono', cls: 'font-folio-mono' },
];

function initialFontChoice(font: ReaderFont): FontChoiceId {
  if (font === 'kai') return 'kai';
  if (font === 'sans') return 'hei';
  if (font === 'mono') return 'mono';
  return 'song';
}

const LIGHT_THEMES: ReaderTheme[] = ['purewhite', 'paper', 'bean', 'mistblue', 'warm', 'sepia', 'sage'];
const DARK_THEMES: ReaderTheme[] = ['oled', 'charcoal', 'softink', 'midnight'];

const DRAWER_SWATCH_IDS: ReaderTheme[] = [
  'purewhite', 'paper', 'bean', 'mistblue', 'oled', 'charcoal', 'softink', 'warm',
];

const PAGING_SEGMENTS: Array<{ id: string; label: string; layout: ReaderLayout; anim: PageTurnAnimation }> = [
  { id: 'curl', label: '仿真', layout: 'paginated', anim: 'curl' },
  { id: 'cover', label: '覆盖', layout: 'paginated', anim: 'cover' },
  { id: 'slide', label: '平移', layout: 'paginated', anim: 'slide' },
  { id: 'scroll', label: '上下', layout: 'scroll', anim: 'slide' },
  { id: 'none', label: '无动画', layout: 'paginated', anim: 'none' },
];

// 比较时忽略标点和空白，原始标题与正文仍保留原样。
function headingKey(text: string) {
  return text.toLowerCase().replace(/[\p{P}\s]/gu, '');
}

function chapterBody(html: string, title: string, bookTitle: string) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const titles = [headingKey(title), headingKey(bookTitle)];
  const illustrations: HTMLImageElement[] = [];
  let first = template.content.firstElementChild;
  while (first && (first.matches('hr') ||
    (first.matches('h1,h2,h3') && titles.includes(headingKey(first.textContent ?? ''))))) {
    illustrations.push(...first.querySelectorAll('img'));
    first.remove();
    first = template.content.firstElementChild;
  }
  template.content.prepend(...illustrations);
  return template.innerHTML;
}

function formatClock(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatPercent(n: number): string {
  const clamped = Math.max(0, Math.min(100, n));
  const rounded = Math.round(clamped * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(2)}%`;
}

/** Extract volume/part/act prefix from TOC chapter titles (standalone dividers or delimited titles). */
function volumeInfoForTitle(rawTitle: string): { key: string; label: string; standalone: boolean } | null {
  const title = rawTitle.trim().replace(/\s+/g, ' ');
  if (!title) return null;
  const token = '(?:第[0-9一二三四五六七八九十百千万零〇兩两]+\\s*[卷部]|卷\\s*[0-9一二三四五六七八九十百千万零〇兩两]+|(?:Part|Book|ACT)\\s+(?:\\d+|[IVXLC]+|One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten)\\.?)';
  const standaloneRe = new RegExp(`^${token}$`, 'i');
  if (standaloneRe.test(title)) {
    const label = title.replace(/\s+/g, ' ');
    return { key: label.toUpperCase(), label, standalone: true };
  }
  const delimitedRe = new RegExp(`^(${token})(?:\\s*[·・:：\\-—–]\\s*|\\s+)(.+)$`, 'i');
  const m = delimitedRe.exec(title);
  if (m) {
    const label = m[1].trim().replace(/\s+/g, ' ');
    const rest = m[2].trim();
    // Require substantive remainder (chapter/scene/title) so bare volume labels stay standalone.
    if (rest) return { key: label.toUpperCase(), label, standalone: false };
  }
  // Compact CJK form without space: 第一卷第三章...
  const compact = /^(第[0-9一二三四五六七八九十百千万零〇兩两]+[卷部])(第?[0-9一二三四五六七八九十百千万零〇兩两]+[章节回節].*)$/.exec(title);
  if (compact) {
    return { key: compact[1], label: compact[1], standalone: false };
  }
  return null;
}

function buildTocGroups(chapters: ChapterContent[]): TocGroup[] {
  const groups: TocGroup[] = [];
  chapters.forEach((ch, arrayIndex) => {
    const vi = volumeInfoForTitle(ch.title);
    if (vi?.standalone) {
      groups.push({ key: vi.key, label: vi.label, sticky: true, items: [{ ch, arrayIndex }] });
      return;
    }
    if (vi) {
      const last = groups[groups.length - 1];
      if (last && last.label !== null && last.key === vi.key) {
        last.items.push({ ch, arrayIndex });
      } else {
        groups.push({ key: vi.key, label: vi.label, sticky: false, items: [{ ch, arrayIndex }] });
      }
      return;
    }
    const last = groups[groups.length - 1];
    if (last) {
      last.items.push({ ch, arrayIndex });
    } else {
      groups.push({ key: '__lead__', label: null, sticky: false, items: [{ ch, arrayIndex }] });
    }
  });
  const namedCount = groups.filter(g => g.label !== null).length;
  if (namedCount < 2) {
    return [{ key: '__all__', label: null, sticky: false, items: chapters.map((ch, arrayIndex) => ({ ch, arrayIndex })) }];
  }
  return groups;
}

function historyStorageKey(bookId: string) {
  return `folio:inbook-history:${bookId}`;
}

function readSearchHistory(bookId: string): string[] {
  try {
    const raw = window.localStorage.getItem(historyStorageKey(bookId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 24);
  } catch {
    return [];
  }
}

function writeSearchHistory(bookId: string, terms: string[]): void {
  try {
    window.localStorage.setItem(historyStorageKey(bookId), JSON.stringify(terms.slice(0, 24)));
  } catch {
    // localStorage unavailable / quota exceeded — search still works in memory.
  }
}

function stripSimpleHtml(text: string): string {
  return text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function ReaderView() {
  const { readerState, settings: { locale }, closeReader, retryOpenBook } = useAppStore();
  const readerActive = readerState.kind !== 'idle';
  useEffect(() => {
    if (!readerActive) return;
    void keepScreenAwake();
    return () => {
      void allowScreenSleep();
    };
  }, [readerActive]);
  if (readerState.kind === 'idle') return null;
  if (readerState.kind === 'ready') return <OpenVolume key={readerState.book.id} readerState={readerState} />;
  const { book } = readerState;
  return (
    <div className="h-full flex flex-col" data-testid="reader-view">
      <header className="app-drag h-11 max-md:min-h-11 max-md:pt-[env(safe-area-inset-top)] pl-2 flex items-center justify-between border-b border-[var(--folio-border)] shrink-0">
        <button data-testid="reader-back-btn" className="app-no-drag folio-tool" onClick={closeReader}>
          <ArrowLeft size={16} /><span className="max-md:hidden">{t(locale, 'back')}</span>
        </button>
        <WindowControls />
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto flex px-5 py-6">
        <section className="m-auto flex flex-col items-center gap-5 text-center max-w-lg w-full min-w-0">
          <BookCover book={book} size="lg" />
          <h1 className="font-display text-[22px] md:text-[24px] break-words">{book.title}</h1>
          {readerState.kind === 'loading' ? (
            <>
              <p role="status" data-testid="reader-load-stage"
                className="font-folio-serif text-[15px] tracking-wide text-[var(--folio-secondary)]">{readerState.stage}</p>
              <div aria-hidden className="folio-skeleton w-56 h-[2px]" />
            </>
          ) : (
            <>
              <p className="text-[15px] text-pretty break-words">{readerState.kind === 'error' ? readerState.message : t(locale, 'externalOnlyDesc')}</p>
              <div className="flex flex-wrap justify-center gap-5">
                {readerState.kind === 'error' && (
                  <button type="button" className="folio-primary" onClick={() => void retryOpenBook()}><RotateCcw size={14} />{t(locale, 'retry')}</button>
                )}
                <button type="button" onClick={closeReader} className="h-9 px-4 rounded-full border border-[var(--folio-border-strong)] text-[13px] text-[var(--folio-ink-soft)] hover:text-[var(--folio-accent)] cursor-pointer">
                  {locale === 'zh' ? '返回书架' : 'Back to shelf'}
                </button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function OpenVolume({ readerState }: { readerState: Extract<ReaderLoadState, { kind: 'ready' }> }) {
  const {
    readerTargetChapter, clearReaderTargetChapter, closeReader, ensureChapterLoaded, failedChapterIndices, retryChapterLoad, bookDownloadProgress, downloadFullBook, cancelFullBookDownload, settings, updateSettings,
    libraryMap, toggleShelf, openBookDetail, annotations, saveAnnotation, deleteAnnotation, saveProgress, addToast,
  } = useAppStore();
  const { book: activeBook, content: loadedContent } = readerState;
  const { locale, layout } = settings;
  const zh = locale === 'zh';
  const isPdf = loadedContent.format === 'pdf';
  const libraryEntry = libraryMap.get(activeBook.id);
  const saved = libraryEntry?.progress;
  const resume = saved && (saved.percent !== 0 || saved.chapterIndex !== 0) && readerTargetChapter === null;
  const totalChapters = loadedContent.chapters.length;
  const initialChapterIndex = Math.max(0, Math.min(
    readerTargetChapter ?? (resume ? saved.chapterIndex : loadedContent.startChapterIndex ?? 0),
    Math.max(0, totalChapters - 1),
  ));
  const [chapterIndex, setChapterIndex] = useState(initialChapterIndex);
  const chapterIndexRef = useRef(chapterIndex);
  chapterIndexRef.current = chapterIndex;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const activeChapter = loadedContent.chapters[chapterIndex] ?? loadedContent.chapters[0];
  const body = useMemo(() => {
    if (!activeChapter) return '';
    if (activeChapter.loaded === false) {
      return `<p class="folio-chapter-empty">${zh ? '正在加载本章全文…' : 'Loading chapter…'}</p>`;
    }
    return chapterBody(activeChapter.html, activeChapter.title, activeBook.title);
  }, [activeChapter, activeBook.title, zh]);

  // Keep initial chapter & continuous-scroll window chapters fetched on demand.
  const isSaved = Boolean(saved);
  useEffect(() => { clearReaderTargetChapter(); }, [clearReaderTargetChapter]);

  // Song Edition calm defaults: immersive zen mode on, chrome collapsed until center tap.
  const [zenMode, setZenMode] = useState(true);
  const [chromeVisible, setChromeVisible] = useState(false);

  // Settings drawer + sub-panels, in-book 3-tab drawer, and full-text search page.
  const [settingsDrawerOpen, setSettingsDrawerOpen] = useState(false);
  const [spacingSubPanelOpen, setSpacingSubPanelOpen] = useState(false);
  const [fontSubPanelOpen, setFontSubPanelOpen] = useState(false);
  const [bookDrawerOpen, setBookDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<BookTab>('toc');
  const [fullSearchOpen, setFullSearchOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const [draftChapter, setDraftChapter] = useState<number | null>(null);
  const sliderCommitTimerRef = useRef<number | null>(null);

  // Full-text search local state & history.
  const [fullSearchQuery, setFullSearchQuery] = useState('');
  const [searchHistory, setSearchHistory] = useState<string[]>(() => readSearchHistory(activeBook.id));
  const fullSearchInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = fullSearchInputRef;

  // Return-to-previous-position marker (only from TOC / full-text search jumps).
  const [prevPosition, setPrevPosition] = useState<PositionSnapshot | null>(null);

  // Auto-read.
  const [autoRead, setAutoRead] = useState(false);
  const autoReadRef = useRef(autoRead);
  autoReadRef.current = autoRead;

  // Eye-care / night tracking refs.
  const lastLightThemeRef = useRef<ReaderTheme>(LIGHT_THEMES.includes(settings.theme) ? settings.theme : 'paper');
  const lastDarkThemeRef = useRef<ReaderTheme>(DARK_THEMES.includes(settings.theme) ? settings.theme : 'charcoal');
  useEffect(() => {
    if (LIGHT_THEMES.includes(settings.theme)) lastLightThemeRef.current = settings.theme;
    if (DARK_THEMES.includes(settings.theme)) lastDarkThemeRef.current = settings.theme;
  }, [settings.theme]);
  const lastWarmthRef = useRef(35);

  // Live clock (HH:MM + cumulative reading time refreshed every 15s).
  const [nowDate, setNowDate] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNowDate(new Date()), 15000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (e: Event) => {
      if (!moreMenuRef.current?.contains(e.target as Node)) setMoreMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [moreMenuOpen]);

  // TOC state.
  const [tocReversed, setTocReversed] = useState(false);
  const [volumeExpandedOverrides, setVolumeExpandedOverrides] = useState<Record<string, boolean>>({});
  const activeTocRowRef = useRef<HTMLButtonElement | null>(null);

  // Notes filter.
  const [notesFilter, setNotesFilter] = useState<NotesFilter>('all');

  // Font choice local nuance (宋体 vs 衬线 both map to ReaderFont 'serif').
  const [fontChoice, setFontChoice] = useState<FontChoiceId>(() => initialFontChoice(settings.font));
  useEffect(() => {
    setFontChoice(prev => {
      const current = FONT_CHOICES.find(f => f.id === prev);
      if (current && current.font === settings.font) return prev;
      return initialFontChoice(settings.font);
    });
  }, [settings.font]);

  // In-book position & pagination shared across scroll / paginated / vertical.
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const proseRef = useRef<HTMLDivElement>(null);
  const paginatedViewportRef = useRef<HTMLDivElement>(null);
  const paginatedContentRef = useRef<HTMLDivElement>(null);
  const [scrollFraction, setScrollFraction] = useState(resume ? saved.scrollFraction : 0);
  const fractionRef = useRef(scrollFraction);

  // Continuous vertical stream windowing & native-scroll compensation refs.
  const [streamWindow, setStreamWindow] = useState<ChapterWindow>(() =>
    createInitialWindow(initialChapterIndex, totalChapters));
  const streamWindowRef = useRef(streamWindow);
  streamWindowRef.current = streamWindow;

  useEffect(() => {
    if (isPdf) return;
    if (layout === 'vertical') {
      void ensureChapterLoaded(Math.min(chapterIndex, streamWindow.start), Math.max(chapterIndex, streamWindow.end));
    } else {
      void ensureChapterLoaded(chapterIndex);
    }
  }, [activeBook.id, chapterIndex, layout, streamWindow.start, streamWindow.end, isPdf, ensureChapterLoaded]);
  const sectionRefs = useRef<Map<number, HTMLElement>>(new Map());
  const pendingAnchorRef = useRef<{ chapterIndex: number; beforeTop: number } | null>(null);
  const programmaticTargetRef = useRef<{ chapterIndex: number; scrollFraction: number } | null>(null);
  const lockedTargetRef = useRef<{ chapterIndex: number; scrollFraction: number } | null>(null);
  const lockedScrollTopRef = useRef<number | null>(null);
  const lastScrollAtRef = useRef(0);
  const isCompensatingRef = useRef(false);
  const ignoreScrollUntilRef = useRef(0);
  const streamRafRef = useRef<number | null>(null);
  const initialStreamPositionDoneRef = useRef(false);
  const prevLayoutForStreamRef = useRef<ReaderLayout>(layout);
  const [pageCount, setPageCount] = useState(1);
  const [pageStepPx, setPageStepPx] = useState(0);
  const pageIndex = Math.max(0, Math.min(pageCount - 1, Math.round(scrollFraction * (pageCount - 1))));
  const [positionNonce, setPositionNonce] = useState(0);
  const [isTurning, setIsTurning] = useState(false);

  const pdfPageRef = useRef<{ page: number; total: number } | null>(
    saved?.pdfPage ? { page: saved.pdfPage, total: saved.totalPages ?? 0 } : null,
  );
  const pdfLoadedRef = useRef(false);
  const [pdfPercent, setPdfPercent] = useState(saved?.percent ?? 0);
  const onPdfPage = useCallback((page: number, total: number) => {
    pdfLoadedRef.current = true;
    pdfPageRef.current = { page, total };
    setPdfPercent(Math.round(100 * page / Math.max(1, total)));
  }, []);

  const setFraction = useCallback((fraction: number) => {
    fractionRef.current = Math.max(0, Math.min(1, fraction));
    setScrollFraction(fractionRef.current);
  }, []);

  // Selection floating toolbar & TTS state.
  const [selectionBar, setSelectionBar] = useState<SelectionToolbarState | null>(null);
  const selectionBarRef = useRef<HTMLDivElement>(null);
  const [ttsState, setTtsState] = useState<'idle' | 'playing' | 'paused'>('idle');

  // Per-book reading time tracker: lastTickRef resets on each flush; carryMsRef holds sub-minute remainder.
  const lastTickRef = useRef(Date.now());
  const carryMsRef = useRef(0);

  const bookAnnotations = useMemo(() => {
    if (!activeBook) return [];
    return annotations.filter(a => a.bookId === activeBook.id);
  }, [annotations, activeBook]);

  const stopTts = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setTtsState('idle');
  }, []);

  useEffect(() => {
    stopTts();
    setSelectionBar(null);
  }, [chapterIndex, activeBook?.id, stopTts]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const goToChapter = useCallback((idx: number, fraction = 0) => {
    if (idx < 0 || idx >= totalChapters) return;
    const clampedFraction = Math.max(0, Math.min(1, fraction));
    if (layoutRef.current === 'scroll') {
      pendingAnchorRef.current = null;
      const target = { chapterIndex: idx, scrollFraction: clampedFraction };
      programmaticTargetRef.current = target;
      lockedTargetRef.current = target;
      lockedScrollTopRef.current = null;
      const w = streamWindowRef.current;
      if (idx < w.start || idx > w.end) {
        const nextWin = createInitialWindow(idx, totalChapters);
        streamWindowRef.current = nextWin;
        setStreamWindow(nextWin);
      }
    } else {
      lockedTargetRef.current = null;
      lockedScrollTopRef.current = null;
    }
    setFraction(clampedFraction);
    chapterIndexRef.current = idx;
    setChapterIndex(idx);
    setPositionNonce(n => n + 1);
  }, [totalChapters, setFraction]);

  const jumpToLocation = useCallback((idx: number, fraction: number) => {
    if (totalChapters <= 0) return;
    const clampedIdx = Math.max(0, Math.min(totalChapters - 1, idx));
    goToChapter(clampedIdx, fraction);
  }, [totalChapters, goToChapter]);

  const stepPage = useCallback((dir: -1 | 1, fromAuto = false) => {
    if (!fromAuto && autoReadRef.current) setAutoRead(false);
    const next = pageIndex + dir;
    if (next >= 0 && next < pageCount) {
      setFraction(next / Math.max(1, pageCount - 1));
    } else {
      goToChapter(chapterIndex + dir, dir > 0 ? 0 : 0.999);
    }
  }, [pageIndex, pageCount, chapterIndex, goToChapter, setFraction]);

  const switchLayout = useCallback((nextLayout: ReaderLayout, anim?: PageTurnAnimation) => {
    if (isPdf) return;
    void updateSettings(anim
      ? { layout: nextLayout, pageAnimation: anim, layoutUserSelected: true }
      : { layout: nextLayout, layoutUserSelected: true });
    if (nextLayout === 'scroll') {
      const w = streamWindowRef.current;
      if (chapterIndexRef.current < w.start || chapterIndexRef.current > w.end) {
        const nextWin = createInitialWindow(chapterIndexRef.current, totalChapters);
        streamWindowRef.current = nextWin;
        setStreamWindow(nextWin);
      }
      pendingAnchorRef.current = null;
      const target = { chapterIndex: chapterIndexRef.current, scrollFraction: fractionRef.current };
      programmaticTargetRef.current = target;
      lockedTargetRef.current = target;
      lockedScrollTopRef.current = null;
    } else {
      lockedTargetRef.current = null;
      lockedScrollTopRef.current = null;
    }
    setPositionNonce(n => n + 1);
  }, [isPdf, updateSettings, totalChapters]);

  const backToLayoutRef = useRef<'scroll' | 'paginated'>(layout === 'paginated' ? 'paginated' : 'scroll');
  if (layout !== 'vertical') backToLayoutRef.current = layout;

  const toggleVertical = useCallback(() => {
    if (isPdf) return;
    switchLayout(layout === 'vertical' ? backToLayoutRef.current : 'vertical');
  }, [isPdf, layout, switchLayout]);

  // Measure columns / restore chapter position fraction whenever layout or typography changes.
  // Continuous 'scroll' mode has its own layout effect below so passive chapterIndex changes never reset scrollTop.
  useLayoutEffect(() => {
    const viewport = paginatedViewportRef.current ?? scrollContainerRef.current;
    if (!viewport || isPdf || layout === 'scroll') return;
    const vertical = layout === 'vertical';
    const applyPosition = () => {
      const pages = paginatedContentRef.current;
      if (pages) {
        const width = viewport.clientWidth;
        if (!width) return;
        pages.style.columnCount = width >= 760 ? '2' : '1';
        const gap = parseFloat(getComputedStyle(pages).columnGap) || 0;
        const step = width + gap;
        setPageStepPx(step);
        setPageCount(Math.max(1, Math.ceil((pages.scrollWidth - 1) / Math.max(1, step))));
      } else if (vertical) {
        viewport.scrollLeft = -(viewport.scrollWidth - viewport.clientWidth) * fractionRef.current;
      } else {
        viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) * fractionRef.current;
      }
    };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        viewport.scrollLeft -= e.deltaY;
      }
    };
    if (vertical) viewport.addEventListener('wheel', wheel, { passive: false });
    applyPosition();
    const raf = requestAnimationFrame(applyPosition);
    const observer = new ResizeObserver(applyPosition);
    observer.observe(viewport);
    if (proseRef.current) observer.observe(proseRef.current);
    viewport.addEventListener('load', applyPosition, true);
    if (document.fonts) document.fonts.addEventListener('loadingdone', applyPosition);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      viewport.removeEventListener('wheel', wheel);
      viewport.removeEventListener('load', applyPosition, true);
      if (document.fonts) document.fonts.removeEventListener('loadingdone', applyPosition);
    };
  }, [layout, chapterIndex, positionNonce, settings.font, settings.fontSize, settings.lineHeight, settings.maxWidth, settings.paragraphSpacing, settings.pageMargin, settings.firstLineIndent, isPdf]);

  // Page-turn overlay shadow animation trigger (GPU opacity/transform only).
  useEffect(() => {
    if (layout !== 'paginated' || (settings.pageAnimation ?? 'slide') === 'none') return;
    setIsTurning(true);
    const timer = window.setTimeout(() => setIsTurning(false), 360);
    return () => window.clearTimeout(timer);
  }, [pageIndex, chapterIndex, layout, settings.pageAnimation]);

  const currentPercent = isPdf ? pdfPercent : Math.min(100,
    (100 * (chapterIndex + scrollFraction)) / Math.max(1, totalChapters));
  const barProgressPercent = isPdf ? pdfPercent : layout === 'paginated'
    ? Math.min(100, Math.round(100 * (chapterIndex + (pageCount > 1 ? (pageIndex + 1) / pageCount : 1)) / Math.max(1, totalChapters)))
    : currentPercent;

  // Position-only debounced save: never consumes minutes, so 60s time flushes never double-count.
  const saveTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (isPdf || !activeChapter) return;
    const timer = window.setTimeout(() => {
      if (saveTimerRef.current === timer) saveTimerRef.current = null;
      void saveProgress({
        bookId: activeBook.id,
        chapterIndex,
        scrollFraction: fractionRef.current,
        percent: Math.min(100, (100 * (chapterIndex + fractionRef.current)) / Math.max(1, totalChapters)),
        updatedAt: new Date().toISOString(),
      });
    }, 650);
    saveTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (saveTimerRef.current === timer) saveTimerRef.current = null;
    };
  }, [activeBook.id, activeChapter, chapterIndex, scrollFraction, isPdf, saveProgress, totalChapters]);

  const latestProgressRef = useRef({
    bookId: activeBook.id, chapterIndex, currentPercent, pdfPercent, isPdf,
    hasChapter: Boolean(activeChapter), saveProgress,
  });
  latestProgressRef.current = {
    bookId: activeBook.id, chapterIndex, currentPercent, pdfPercent, isPdf,
    hasChapter: Boolean(activeChapter), saveProgress,
  };
  const flushProgressNowRef = useRef<() => void>(() => {});
  flushProgressNowRef.current = () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const now = Date.now();
    // Reset lastTickRef on every flush and carry fractional ms so no minute is counted twice or lost.
    const elapsedMs = Math.min(5 * 60_000, Math.max(0, now - lastTickRef.current));
    lastTickRef.current = now;
    carryMsRef.current += elapsedMs;
    const minutes = Math.floor(carryMsRef.current / 60_000);
    if (minutes > 0) carryMsRef.current -= minutes * 60_000;

    const latest = latestProgressRef.current;
    const updatedAt = new Date(now).toISOString();
    const minutesReadDelta = minutes > 0 ? minutes : undefined;
    if (latest.isPdf) {
      if (!pdfLoadedRef.current) return;
      void latest.saveProgress({
        bookId: latest.bookId,
        chapterIndex: 0,
        scrollFraction: 0,
        pdfPage: pdfPageRef.current?.page,
        totalPages: pdfPageRef.current?.total || undefined,
        percent: latest.pdfPercent,
        minutesReadDelta,
        updatedAt,
      });
      return;
    }
    if (!latest.hasChapter) return;
    const liveChapterIndex = chapterIndexRef.current;
    void latest.saveProgress({
      bookId: latest.bookId,
      chapterIndex: liveChapterIndex,
      scrollFraction: fractionRef.current,
      percent: Math.min(100, (100 * (liveChapterIndex + fractionRef.current)) / Math.max(1, totalChapters)),
      minutesReadDelta,
      updatedAt,
    });
  };

  useEffect(() => {
    const flush = () => flushProgressNowRef.current();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flush();
      } else {
        // Resume from foreground return so background idle time is never counted.
        lastTickRef.current = Date.now();
      }
    };
    const minuteInterval = window.setInterval(flush, 60_000);
    window.addEventListener('folio:app-background', flush);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', flush);
    return () => {
      window.clearInterval(minuteInterval);
      window.removeEventListener('folio:app-background', flush);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const vertical = layout === 'vertical';
    const distance = vertical ? -el.scrollLeft : el.scrollTop;
    const max = vertical ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
    if (max <= 0) return;
    const next = Math.max(0, Math.min(1, distance / max));
    if (Math.abs(distance - max * fractionRef.current) > 0.5) {
      fractionRef.current = next;
      setScrollFraction(next);
    }
  };

  // --- Continuous multi-chapter vertical stream (layout === 'scroll') ---
  const releaseStreamTargetLock = useCallback(() => {
    if (!lockedTargetRef.current) return;
    lockedTargetRef.current = null;
    lockedScrollTopRef.current = null;
    ignoreScrollUntilRef.current = 0;
  }, []);

  const syncStreamProgressOnly = useCallback(() => {
    const vp = scrollContainerRef.current;
    if (!vp || layoutRef.current !== 'scroll') return;
    const locked = lockedTargetRef.current;
    if (locked) {
      // Explicit-jump target lock: never overwrite target chapter/progress with a probe-recomputed neighbor
      // while auto-expansion appends/prepends or short-chapter probe offsets would drift to a neighbor.
      if (chapterIndexRef.current !== locked.chapterIndex) {
        chapterIndexRef.current = locked.chapterIndex;
        setChapterIndex(locked.chapterIndex);
      }
      if (Math.abs(fractionRef.current - locked.scrollFraction) > 0.0005) {
        setFraction(locked.scrollFraction);
      }
      return;
    }
    const vpRect = vp.getBoundingClientRect();
    const w = streamWindowRef.current;
    const list: Array<{ index: number; top: number; height: number }> = [];
    for (let i = w.start; i <= w.end; i += 1) {
      const el = sectionRefs.current.get(i)
        ?? vp.querySelector<HTMLElement>(`section[data-chapter-index="${i}"]`);
      if (!el) continue;
      list.push({
        index: i,
        top: el.getBoundingClientRect().top - vpRect.top + vp.scrollTop - vp.clientTop,
        height: el.offsetHeight,
      });
    }
    if (!list.length || vp.clientHeight <= 0) return;
    const res = computeActiveChapterAndProgress(list, vp.scrollTop, vp.clientHeight, totalChapters);
    if (res.chapterIndex !== chapterIndexRef.current) {
      chapterIndexRef.current = res.chapterIndex;
      setChapterIndex(res.chapterIndex);
    }
    fractionRef.current = res.scrollFraction;
    setScrollFraction(prev => (Math.abs(prev - res.scrollFraction) > 0.001 ? res.scrollFraction : prev));
  }, [totalChapters, setFraction]);

  const runStreamMeasure = useCallback(() => {
    if (layoutRef.current !== 'scroll') return;
    const viewport = scrollContainerRef.current;
    if (!viewport || viewport.clientHeight <= 0) return;

    syncStreamProgressOnly();

    const scrollTop = viewport.scrollTop;
    const clientHeight = viewport.clientHeight;
    const prefetchPx = Math.max(clientHeight * EDGE_PREFETCH_SCREENS, 900);
    const vpRect = viewport.getBoundingClientRect();
    let nextWindow = streamWindowRef.current;
    const startWindow = nextWindow;

    // 1. Append at bottom — pure append below never shifts visible content.
    if (shouldAppendNext(nextWindow, totalChapters, scrollTop, viewport.scrollHeight, clientHeight)) {
      nextWindow = appendNextChapter(nextWindow, totalChapters);
    }

    // 2. Prepend above — 1 chapter per measure; anchor compensation runs once on the final window below.
    if (shouldPrependPrev(nextWindow, scrollTop, clientHeight)) {
      nextWindow = prependPrevChapter(nextWindow);
    }

    // 3. Trim far chapters around active — allowed in the same window update as append/prepend (never
    // starved by continuous scrolling), and ONLY trims sections strictly outside BOTH active±MAX bounds
    // AND the pixel prefetch distance so append/prepend and trim cannot oscillate.
    const mountedCount = nextWindow.end - nextWindow.start + 1;
    const activeIdx = chapterIndexRef.current;
    if (
      mountedCount > MAX_BEFORE_ACTIVE + MAX_AFTER_ACTIVE + 1
      && activeIdx >= nextWindow.start && activeIdx <= nextWindow.end
    ) {
      const bounds = trimWindowAroundActive(nextWindow, activeIdx, totalChapters).window;
      const targetStart = Math.min(nextWindow.end, Math.max(nextWindow.start, bounds.start));
      const targetEnd = Math.max(nextWindow.start, Math.min(nextWindow.end, bounds.end));
      let trimStart = nextWindow.start;
      let trimEnd = nextWindow.end;

      while (trimStart < targetStart) {
        const el = sectionRefs.current.get(trimStart);
        if (!el || el.getBoundingClientRect().bottom >= vpRect.top - prefetchPx) break;
        trimStart += 1;
      }
      while (trimEnd > targetEnd) {
        const el = sectionRefs.current.get(trimEnd);
        if (!el || el.getBoundingClientRect().top <= vpRect.top + clientHeight + prefetchPx) break;
        trimEnd -= 1;
      }

      if (trimStart > nextWindow.start || trimEnd < nextWindow.end) {
        nextWindow = { start: trimStart, end: Math.max(trimStart, trimEnd) };
      }
    }

    if (nextWindow.start !== startWindow.start || nextWindow.end !== startWindow.end) {
      if (nextWindow.start !== startWindow.start) {
        // Content above changed (prepend and/or top-trim): capture anchor BEFORE React commits so the
        // layout effect compensates scrollTop synchronously for 0px visual shift.
        let anchorIdx = activeIdx >= nextWindow.start && activeIdx <= nextWindow.end ? activeIdx : -1;
        if (anchorIdx < 0 || !sectionRefs.current.has(anchorIdx)) {
          anchorIdx = -1;
          for (let i = nextWindow.start; i <= nextWindow.end; i += 1) {
            const el = sectionRefs.current.get(i);
            if (el && el.getBoundingClientRect().bottom > vpRect.top + 4) {
              anchorIdx = i;
              break;
            }
          }
        }
        const anchorEl = anchorIdx >= 0 ? sectionRefs.current.get(anchorIdx) : undefined;
        if (anchorEl) {
          pendingAnchorRef.current = { chapterIndex: anchorIdx, beforeTop: anchorEl.getBoundingClientRect().top };
        }
      }
      streamWindowRef.current = nextWindow;
      setStreamWindow(nextWindow);
    }
  }, [syncStreamProgressOnly, totalChapters]);

  const handleStreamScroll = useCallback(() => {
    lastScrollAtRef.current = Date.now();
    if (layoutRef.current !== 'scroll' || isCompensatingRef.current) return;
    if (lockedTargetRef.current) {
      const vp = scrollContainerRef.current;
      const baseline = lockedScrollTopRef.current;
      if (vp && baseline !== null && Math.abs(vp.scrollTop - baseline) > 8) {
        // Genuine user scroll away from the snapped position — release target lock.
        lockedTargetRef.current = null;
        lockedScrollTopRef.current = null;
      } else {
        // Echo of programmatic snap/compensation — remain pinned to the requested target.
        return;
      }
    }
    // Never drop genuine user scroll events on a timer window: continuous scrolling must keep
    // appending, trimming, and updating active chapter every animation frame.
    if (streamRafRef.current !== null) return;
    streamRafRef.current = window.requestAnimationFrame(() => {
      streamRafRef.current = null;
      runStreamMeasure();
    });
  }, [runStreamMeasure]);

  useEffect(() => () => {
    if (streamRafRef.current !== null) {
      window.cancelAnimationFrame(streamRafRef.current);
      streamRafRef.current = null;
    }
  }, []);

  // Continuous positioning: programmatic jumps / layout entry / initial restore, plus anchor compensation
  // and explicit-jump target lock alignment while auto-expansion grows maxScrollTop.
  // Passive chapterIndex updates from scrolling intentionally never trigger scrollTop writes.
  useLayoutEffect(() => {
    if (layout !== 'scroll' || isPdf) {
      prevLayoutForStreamRef.current = layout;
      lockedTargetRef.current = null;
      lockedScrollTopRef.current = null;
      return;
    }
    const viewport = scrollContainerRef.current;
    if (!viewport) return;

    const enteredScroll = prevLayoutForStreamRef.current !== 'scroll';
    prevLayoutForStreamRef.current = 'scroll';

    // A. Synchronous scrollTop compensation on window start changes (prepend & top-trim) before paint.
    const pendingAnchor = pendingAnchorRef.current;
    if (pendingAnchor) {
      pendingAnchorRef.current = null;
      const anchorEl = sectionRefs.current.get(pendingAnchor.chapterIndex)
        ?? viewport.querySelector<HTMLElement>(`[data-chapter-index="${pendingAnchor.chapterIndex}"]`);
      if (anchorEl) {
        const afterTop = anchorEl.getBoundingClientRect().top;
        isCompensatingRef.current = true;
        viewport.scrollTop = compensateScrollTop(viewport.scrollTop, pendingAnchor.beforeTop, afterTop);
        isCompensatingRef.current = false;
      }
    }

    // B. Programmatic target jump, layout entry / initial restore, OR active locked target.
    let target = programmaticTargetRef.current;
    const isInitialRestore = !initialStreamPositionDoneRef.current;
    if (!target && (enteredScroll || isInitialRestore)) {
      target = { chapterIndex: chapterIndexRef.current, scrollFraction: fractionRef.current };
    }
    if (!target && lockedTargetRef.current) {
      // Keep locked target aligned as window expands/contracts: early scrollTop writes can be clamped
      // by the browser to 0 until enough chapters are mounted below to provide scroll range.
      target = lockedTargetRef.current;
    }
    programmaticTargetRef.current = null;
    initialStreamPositionDoneRef.current = true;

    if (!target) {
      if (pendingAnchor) {
        syncStreamProgressOnly();
        const raf = requestAnimationFrame(() => runStreamMeasure());
        return () => cancelAnimationFrame(raf);
      }
      return;
    }

    if (target.chapterIndex < streamWindow.start || target.chapterIndex > streamWindow.end) {
      pendingAnchorRef.current = null;
      programmaticTargetRef.current = target;
      const nextWin = createInitialWindow(target.chapterIndex, totalChapters);
      streamWindowRef.current = nextWin;
      setStreamWindow(nextWin);
      return;
    }

    const snapToTarget = () => {
      const vp = scrollContainerRef.current;
      if (!vp || layoutRef.current !== 'scroll') return;
      const el = sectionRefs.current.get(target!.chapterIndex)
        ?? vp.querySelector<HTMLElement>(`section[data-chapter-index="${target!.chapterIndex}"]`);
      if (!el) return;
      const vpRect = vp.getBoundingClientRect();
      const secTop = el.getBoundingClientRect().top - vpRect.top + vp.scrollTop - vp.clientTop;
      const targetTop = computeTargetScrollTopForChapter(secTop, el.offsetHeight, vp.clientHeight, target!.scrollFraction);
      isCompensatingRef.current = true;
      if (Math.abs(vp.scrollTop - targetTop) > 0.5) vp.scrollTop = targetTop;
      lockedTargetRef.current = {
        chapterIndex: target!.chapterIndex,
        scrollFraction: target!.scrollFraction,
      };
      lockedScrollTopRef.current = vp.scrollTop;
      isCompensatingRef.current = false;
      syncStreamProgressOnly();
    };

    snapToTarget();
    if (enteredScroll || isInitialRestore) {
      const raf = requestAnimationFrame(snapToTarget);
      return () => cancelAnimationFrame(raf);
    }
  }, [
    layout, isPdf, positionNonce, streamWindow.start, streamWindow.end, totalChapters,
    settings.font, settings.fontSize, settings.lineHeight, settings.maxWidth,
    settings.paragraphSpacing, settings.pageMargin, settings.firstLineIndent,
    runStreamMeasure, syncStreamProgressOnly,
  ]);

  // Post-layout expansion check: after open/jump, grow the mounted window so the viewport becomes
  // scrollable and has above/below prefetch buffers even when chapters are shorter than one viewport.
  useLayoutEffect(() => {
    if (layout !== 'scroll' || isPdf || totalChapters <= 0) return;
    if (programmaticTargetRef.current) return; // let snapToTarget position target first
    const vp = scrollContainerRef.current;
    if (!vp || vp.clientHeight <= 0) return;

    const clientHeight = vp.clientHeight;
    const scrollTop = vp.scrollTop;
    const scrollHeight = vp.scrollHeight;
    const w = streamWindowRef.current;
    const activeAnchor = lockedTargetRef.current?.chapterIndex ?? chapterIndexRef.current;

    // 1. If the target chapter is the very first mounted section and an earlier chapter exists, prepend
    // exactly 1 previous chapter with synchronous anchor compensation (0px visual jump) so the user can
    // immediately scroll both UP and DOWN. Bounded to 1 because w.start becomes activeAnchor - 1.
    if (w.start > 0 && w.start >= activeAnchor && shouldPrependPrev(w, scrollTop, clientHeight)) {
      const anchorEl = sectionRefs.current.get(activeAnchor)
        ?? vp.querySelector<HTMLElement>(`section[data-chapter-index="${activeAnchor}"]`);
      if (anchorEl) {
        pendingAnchorRef.current = {
          chapterIndex: activeAnchor,
          beforeTop: anchorEl.getBoundingClientRect().top,
        };
        const nextWin = prependPrevChapter(w);
        if (nextWin.start !== w.start) {
          streamWindowRef.current = nextWin;
          setStreamWindow(nextWin);
          return;
        }
      }
    }

    // 2. Append until bottom prefetch buffer is satisfied OR end reaches min(total-1, activeAnchor+MAX_AFTER_ACTIVE);
    // while content still fits inside one viewport (not yet scrollable), keep expanding past MAX_AFTER_ACTIVE
    // up to span < 12 so ultra-short chapters fill the screen and scroll smoothly.
    if (shouldAppendNext(w, totalChapters, scrollTop, scrollHeight, clientHeight)) {
      const withinAfterCap = w.end < Math.min(totalChapters - 1, activeAnchor + MAX_AFTER_ACTIVE);
      const unscrollableExpand = scrollHeight <= clientHeight && w.end - w.start < 12;
      if (withinAfterCap || unscrollableExpand) {
        const nextWin = appendNextChapter(w, totalChapters);
        if (nextWin.end !== w.end) {
          streamWindowRef.current = nextWin;
          setStreamWindow(nextWin);
        }
      }
    }
  }, [
    layout, isPdf, activeBook.id, positionNonce, streamWindow.start, streamWindow.end, totalChapters,
    settings.font, settings.fontSize, settings.lineHeight, settings.maxWidth,
    settings.paragraphSpacing, settings.pageMargin, settings.firstLineIndent,
  ]);

  const scrollStreamBy = useCallback((deltaPx: number) => {
    if (autoReadRef.current) setAutoRead(false);
    releaseStreamTargetLock();
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollBy({ top: deltaPx, behavior: 'smooth' });
  }, [releaseStreamTargetLock]);

  const pauseAutoRead = useCallback(() => {
    if (autoReadRef.current) setAutoRead(false);
  }, []);

  const handleStreamWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    pauseAutoRead();
    if (!e.ctrlKey && e.deltaY !== 0) releaseStreamTargetLock();
  }, [pauseAutoRead, releaseStreamTargetLock]);

  const scrollStep = useCallback((dir: -1 | 1) => {
    if (autoReadRef.current) setAutoRead(false);
    if (layout === 'paginated') {
      stepPage(dir);
      return;
    }
    const el = scrollContainerRef.current;
    if (!el) return;
    if (layout === 'vertical') {
      const maxDistance = el.scrollWidth - el.clientWidth;
      const distance = -el.scrollLeft; // increases as reading advances leftward in vertical-RTL
      if (dir < 0 && distance <= 8 && chapterIndex > 0) {
        goToChapter(chapterIndex - 1, 0.99);
        return;
      }
      if (dir > 0 && maxDistance - distance <= 8 && chapterIndex < totalChapters - 1) {
        goToChapter(chapterIndex + 1, 0);
        return;
      }
      el.scrollBy({ left: -dir * el.clientWidth * 0.85 });
      return;
    }
    releaseStreamTargetLock();
    el.scrollBy({ top: dir * el.clientHeight * 0.85, behavior: 'smooth' });
  }, [layout, stepPage, chapterIndex, totalChapters, goToChapter, releaseStreamTargetLock]);

  const returnToPrevPosition = useCallback(() => {
    if (!prevPosition) return;
    jumpToLocation(prevPosition.chapterIndex, prevPosition.scrollFraction);
    setPrevPosition(null);
  }, [prevPosition, jumpToLocation]);

  // Keyboard shortcuts & Android physical back priority.
  const keyStateRef = useRef({
    fullSearchOpen, selectionBar, spacingSubPanelOpen, fontSubPanelOpen, settingsDrawerOpen, bookDrawerOpen,
    autoRead, chromeVisible, zenMode, layout, isPdf, chapterIndex, totalChapters, ttsState, drawerTab, moreMenuOpen,
  });
  keyStateRef.current = {
    fullSearchOpen, selectionBar, spacingSubPanelOpen, fontSubPanelOpen, settingsDrawerOpen, bookDrawerOpen,
    autoRead, chromeVisible, zenMode, layout, isPdf, chapterIndex, totalChapters, ttsState, drawerTab, moreMenuOpen,
  };

  useEffect(() => {
    const onAndroidBack = (e: Event) => {
      const s = keyStateRef.current;
      if (s.fullSearchOpen) {
        setFullSearchOpen(false);
        e.preventDefault();
      } else if (s.moreMenuOpen) {
        setMoreMenuOpen(false);
        e.preventDefault();
      } else if (s.selectionBar) {
        setSelectionBar(null);
        e.preventDefault();
      } else if (s.spacingSubPanelOpen || s.fontSubPanelOpen) {
        if (s.spacingSubPanelOpen) setSpacingSubPanelOpen(false);
        if (s.fontSubPanelOpen) setFontSubPanelOpen(false);
        e.preventDefault();
      } else if (s.settingsDrawerOpen || s.bookDrawerOpen) {
        if (s.settingsDrawerOpen) setSettingsDrawerOpen(false);
        else setBookDrawerOpen(false);
        e.preventDefault();
      } else if (s.autoRead) {
        setAutoRead(false);
        e.preventDefault();
      }
      // Otherwise leave defaultPrevented=false so App.tsx flushes progress and closes the reader.
    };
    window.addEventListener('folio:android-back', onAndroidBack);
    return () => window.removeEventListener('folio:android-back', onAndroidBack);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = keyStateRef.current;
      const target = e.target as HTMLElement | null;
      const inInput = Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable));

      if (!s.isPdf && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        if (s.bookDrawerOpen && s.drawerTab === 'toc') {
          setBookDrawerOpen(false);
        } else {
          setSettingsDrawerOpen(false);
          setDrawerTab('toc');
          setBookDrawerOpen(true);
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        if (!s.isPdf) {
          e.preventDefault();
          setFullSearchOpen(true);
          window.setTimeout(() => fullSearchInputRef.current?.focus(), 60);
        }
        return;
      }
      if (e.key === 'F11') {
        e.preventDefault();
        setAutoRead(false);
        const nextZen = !s.zenMode;
        setZenMode(nextZen);
        setChromeVisible(!nextZen);
        return;
      }
      if (e.key === 'Escape') {
        if (s.fullSearchOpen) { setFullSearchOpen(false); return; }
        if (s.moreMenuOpen) { setMoreMenuOpen(false); return; }
        if (s.selectionBar) { setSelectionBar(null); return; }
        if (s.spacingSubPanelOpen) { setSpacingSubPanelOpen(false); return; }
        if (s.fontSubPanelOpen) { setFontSubPanelOpen(false); return; }
        if (s.settingsDrawerOpen) { setSettingsDrawerOpen(false); return; }
        if (s.bookDrawerOpen) { setBookDrawerOpen(false); return; }
        if (s.chromeVisible) { setChromeVisible(false); return; }
        if (s.zenMode) { setZenMode(false); setChromeVisible(true); return; }
        return;
      }
      if (inInput) return;

      if (s.layout === 'paginated' && !s.isPdf) {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) {
          e.preventDefault();
          stepPage(1);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) {
          e.preventDefault();
          stepPage(-1);
        }
        return;
      }

      if (s.layout === 'scroll' && !s.isPdf) {
        const el = scrollContainerRef.current;
        if (!el) return;
        const pageStep = Math.round(el.clientHeight * 0.85);
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          scrollStreamBy(72);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          scrollStreamBy(-72);
        } else if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) {
          e.preventDefault();
          scrollStreamBy(pageStep);
        } else if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) {
          e.preventDefault();
          scrollStreamBy(-pageStep);
        }
        // ArrowLeft / ArrowRight intentionally not hijacked in continuous scroll mode.
        return;
      }

      if (e.key === 'ArrowDown' || e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) {
        e.preventDefault();
        scrollStep(1);
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) {
        e.preventDefault();
        scrollStep(-1);
      } else if (s.layout === 'vertical' && e.key === 'ArrowRight') {
        e.preventDefault();
        scrollStep(-1);
      } else if (s.layout === 'vertical' && e.key === 'ArrowLeft') {
        e.preventDefault();
        scrollStep(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [scrollStep, stepPage, scrollStreamBy]);

  // Auto-read rAF smooth scroll (scroll/vertical) or timed page turns (paginated).
  useEffect(() => {
    if (!autoRead || isPdf) return;
    const speed = settings.autoReadSpeed ?? 40;
    if (layout === 'paginated') {
      const intervalMs = Math.max(1500, Math.min(30000, Math.round(480000 / Math.max(10, speed))));
      const timer = window.setInterval(() => {
        const nextPage = pageIndex + 1;
        if (nextPage < pageCount) {
          stepPage(1, true);
        } else if (chapterIndex < totalChapters - 1) {
          goToChapter(chapterIndex + 1, 0);
        } else {
          setAutoRead(false);
        }
      }, intervalMs);
      return () => window.clearInterval(timer);
    }

    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.08, Math.max(0, (now - last) / 1000));
      last = now;
      const stepPx = (speed * 1.5) * dt;
      const el = scrollContainerRef.current;
      if (el && stepPx > 0) {
        if (layout === 'vertical') {
          const maxDist = el.scrollWidth - el.clientWidth;
          const nextDist = Math.min(maxDist, -el.scrollLeft + stepPx);
          el.scrollLeft = -nextDist;
          if (nextDist >= maxDist - 1 && maxDist > 0) {
            if (chapterIndex < totalChapters - 1) goToChapter(chapterIndex + 1, 0);
            else setAutoRead(false);
          }
        } else {
          // Continuous native vertical auto-read: flow across chapter boundaries without chapter replacement.
          const maxTop = el.scrollHeight - el.clientHeight;
          const nextTop = Math.min(maxTop, el.scrollTop + stepPx);
          el.scrollTop = nextTop;
          if (nextTop >= maxTop - 1 && maxTop > 0 && streamWindowRef.current.end >= totalChapters - 1) {
            setAutoRead(false);
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [autoRead, layout, isPdf, settings.autoReadSpeed, pageIndex, pageCount, chapterIndex, totalChapters, stepPage, goToChapter]);

  // Text selection floating toolbar.
  const handleTextSelection = useCallback(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const text = sel.toString().trim();
    if (!text || text.length < 2) return;

    const anchor = sel.anchorNode;
    const focus = sel.focusNode;
    let selChapterIndex: number | undefined;
    let selChapterTitle: string | undefined;

    if (layoutRef.current === 'scroll') {
      const viewport = scrollContainerRef.current;
      const streamEl = viewport?.querySelector('[data-testid="reader-continuous-stream"]') ?? null;
      if (!streamEl) return;
      if ((!anchor || !streamEl.contains(anchor)) && (!focus || !streamEl.contains(focus))) return;

      const anchorEl = anchor instanceof Element ? anchor : anchor?.parentElement ?? null;
      const focusEl = focus instanceof Element ? focus : focus?.parentElement ?? null;
      const secEl = (anchorEl?.closest('[data-chapter-index]') ?? focusEl?.closest('[data-chapter-index]')) as HTMLElement | null;
      const parsed = secEl ? Number(secEl.getAttribute('data-chapter-index')) : NaN;
      if (Number.isInteger(parsed) && loadedContent.chapters[parsed]) {
        selChapterIndex = parsed;
        selChapterTitle = loadedContent.chapters[parsed].title;
      } else {
        selChapterIndex = chapterIndexRef.current;
        selChapterTitle = activeChapter?.title;
      }
    } else {
      const proseEl = proseRef.current;
      if (!proseEl) return;
      if ((!anchor || !proseEl.contains(anchor)) && (!focus || !proseEl.contains(focus))) return;
      selChapterIndex = chapterIndexRef.current;
      selChapterTitle = activeChapter?.title;
    }

    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;

    const x = Math.min(window.innerWidth - 24, Math.max(24, rect.left + rect.width / 2));
    const y = rect.top - 12;
    setSelectionBar(curr => curr?.showNoteInput
      ? curr
      : {
          quote: text.slice(0, 1200),
          x,
          y,
          showNoteInput: false,
          noteDraft: '',
          selectedColor: curr?.selectedColor ?? 'amber',
          chapterIndex: selChapterIndex,
          chapterTitle: selChapterTitle,
        });
  }, [activeChapter?.title, loadedContent.chapters]);

  useLayoutEffect(() => {
    const el = selectionBarRef.current;
    if (!selectionBar || !el) return;
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const margin = 10;
    const minX = Math.min(margin + width / 2, window.innerWidth / 2);
    const maxX = Math.max(window.innerWidth - margin - width / 2, window.innerWidth / 2);
    const nextX = Math.min(maxX, Math.max(minX, selectionBar.x));
    let nextY = Math.min(selectionBar.y, window.innerHeight - margin);
    if (nextY - height < margin) nextY = Math.min(window.innerHeight - margin, nextY + height + 48);
    if (nextY - height < margin) nextY = Math.min(window.innerHeight - margin, margin + height);
    if (Math.abs(nextX - selectionBar.x) > 0.5 || Math.abs(nextY - selectionBar.y) > 0.5) {
      setSelectionBar(curr => curr ? { ...curr, x: nextX, y: nextY } : null);
    }
  }, [selectionBar]);

  useEffect(() => {
    let timer: number | undefined;
    const onSelectionChange = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => handleTextSelection(), 350);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, [handleTextSelection]);

  useEffect(() => {
    const onOutside = (e: Event) => {
      if (selectionBar && selectionBarRef.current && !selectionBarRef.current.contains(e.target as Node)) {
        setSelectionBar(null);
      }
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('touchstart', onOutside, { passive: true });
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('touchstart', onOutside);
    };
  }, [selectionBar]);

  const handleSaveHighlight = async (color: HighlightColor, note?: string) => {
    if (!selectionBar || !activeBook || !activeChapter) return;
    const targetChapterIdx = selectionBar.chapterIndex ?? chapterIndex;
    const targetChapterTitle = selectionBar.chapterTitle ?? activeChapter.title;
    const savedHighlight = await saveAnnotation({
      bookId: activeBook.id,
      bookTitle: activeBook.title,
      bookAuthor: activeBook.authors.join(', '),
      chapterIndex: targetChapterIdx,
      chapterTitle: targetChapterTitle,
      quote: selectionBar.quote,
      note: note?.trim() ? note.trim() : undefined,
      color,
      kind: note?.trim() ? 'note' : 'highlight',
    });
    if (savedHighlight) {
      addToast(zh ? '已保存摘录' : 'Saved', 'success');
      window.getSelection()?.removeAllRanges();
      setSelectionBar(null);
    }
  };

  const handleCopySelection = async () => {
    if (!selectionBar || !activeBook) return;
    const authorPart = activeBook.authors.length ? `, ${activeBook.authors.join(', ')}` : '';
    const citation = `"${selectionBar.quote}" — ${activeBook.title}${authorPart}`;
    const ok = await copyTextToClipboard(citation);
    if (ok) addToast(t(settings.locale, 'copySuccess'), 'success');
    setSelectionBar(null);
    window.getSelection()?.removeAllRanges();
  };

  // Read-aloud TTS via browser speechSynthesis.
  const toggleTts = useCallback(() => {
    if (!activeChapter || typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      addToast(zh ? '当前设备暂不支持语音朗读' : 'Speech synthesis is not supported on this device', 'info');
      return;
    }
    const synth = window.speechSynthesis;
    if (!synth) {
      addToast(zh ? '当前设备暂不支持语音朗读' : 'Speech synthesis is not supported on this device', 'info');
      return;
    }
    try {
      if (ttsState === 'playing') {
        synth.pause();
        setTtsState('paused');
        return;
      }
      if (ttsState === 'paused') {
        synth.resume();
        setTtsState('playing');
        return;
      }
      synth.cancel();
      const plain = (activeChapter.plainText || '').trim() || stripSimpleHtml(activeChapter.html);
      const utter = new SpeechSynthesisUtterance(plain.slice(0, 12000));
      const isZhLang = (loadedContent?.language ?? '').startsWith('zh');
      utter.lang = isZhLang ? 'zh-CN' : 'en-US';
      utter.rate = settings.ttsRate || 1;
      utter.onend = () => setTtsState('idle');
      utter.onerror = () => setTtsState('idle');
      setTtsState('playing');
      synth.speak(utter);
    } catch {
      setTtsState('idle');
      addToast(zh ? '当前设备暂不支持语音朗读' : 'Speech synthesis is not supported on this device', 'info');
    }
  }, [activeChapter, addToast, zh, loadedContent?.language, ttsState, settings.ttsRate]);

  // Local full-text search (strictly inside loaded chapters — zero network calls).
  const commitSearchTerm = useCallback((term: string) => {
    const clean = term.trim();
    if (!clean) return;
    setSearchHistory(prev => {
      const next = [clean, ...prev.filter(t0 => t0 !== clean)].slice(0, 24);
      writeSearchHistory(activeBook.id, next);
      return next;
    });
  }, [activeBook.id]);

  const clearSearchHistory = useCallback(() => {
    setSearchHistory([]);
    try {
      window.localStorage.removeItem(historyStorageKey(activeBook.id));
    } catch {
      // ignore storage errors
    }
  }, [activeBook.id]);

  useEffect(() => {
    if (fullSearchOpen) setSearchHistory(readSearchHistory(activeBook.id));
  }, [fullSearchOpen, activeBook.id]);

  useEffect(() => {
    if (fullSearchOpen) {
      const timer = window.setTimeout(() => fullSearchInputRef.current?.focus(), 50);
      return () => window.clearTimeout(timer);
    }
  }, [fullSearchOpen]);

  const fullSearchGroups = useMemo<FullSearchGroup[]>(() => {
    if (isPdf || loadedContent.format !== 'chapters') return [];
    const q = fullSearchQuery.trim();
    if (!q) return [];
    const qLower = q.toLowerCase();
    const groups: FullSearchGroup[] = [];
    let totalHits = 0;
    for (const ch of loadedContent.chapters) {
      const text = ch.plainText || '';
      const lower = text.toLowerCase();
      const titleMatch = ch.title.toLowerCase().includes(qLower);
      let pos = 0;
      const hits: FullSearchHit[] = [];
      let chCount = 0;
      while (pos < lower.length && chCount < 30 && totalHits < 600) {
        const idx = lower.indexOf(qLower, pos);
        if (idx === -1) break;
        const start = Math.max(0, idx - 28);
        const end = Math.min(text.length, idx + q.length + 36);
        hits.push({
          before: (start > 0 ? '…' : '') + text.slice(start, idx),
          match: text.slice(idx, idx + q.length),
          after: text.slice(idx + q.length, end) + (end < text.length ? '…' : ''),
          offset: idx,
        });
        pos = idx + Math.max(1, q.length);
        chCount += 1;
        totalHits += 1;
      }
      if (hits.length > 0 || titleMatch) {
        groups.push({
          chapterIndex: ch.index,
          chapterTitle: ch.title,
          totalInChapter: chCount,
          hits,
        });
      }
    }
    return groups;
  }, [fullSearchQuery, loadedContent, isPdf]);

  // TOC volume groups & notes filtering.
  const tocGroups = useMemo(() => buildTocGroups(loadedContent.chapters), [loadedContent.chapters]);
  const activeVolumeKey = useMemo(() => {
    if (!activeChapter) return null;
    const group = tocGroups.find(g => g.label !== null && g.items.some(it => it.arrayIndex === chapterIndex));
    return group?.key ?? null;
  }, [tocGroups, activeChapter, chapterIndex]);

  // Auto-expand active chapter's volume when drawer opens or active volume changes.
  useEffect(() => {
    if (!bookDrawerOpen || drawerTab !== 'toc') return;
    if (activeVolumeKey) setVolumeExpandedOverrides(prev => ({ ...prev, [activeVolumeKey]: true }));
  }, [bookDrawerOpen, drawerTab, activeVolumeKey]);

  useEffect(() => {
    if (!bookDrawerOpen || drawerTab !== 'toc') return;
    const timer = window.setTimeout(() => {
      activeTocRowRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [bookDrawerOpen, drawerTab, tocReversed]);

  const filteredNotes = useMemo(() => {
    return bookAnnotations.filter((a: BookAnnotation) => {
      if (notesFilter === 'all') return true;
      if (notesFilter === 'bookmark') return a.kind === 'bookmark';
      if (notesFilter === 'note') return a.kind === 'note' || Boolean(a.note);
      return a.kind === 'highlight' || !a.kind;
    });
  }, [bookAnnotations, notesFilter]);

  const handleAddBookmark = async () => {
    if (!activeChapter) return;
    const savedBookmark = await saveAnnotation({
      bookId: activeBook.id,
      bookTitle: activeBook.title,
      bookAuthor: activeBook.authors.join(', '),
      chapterIndex,
      chapterTitle: activeChapter.title,
      quote: activeChapter.title,
      color: 'amber',
      kind: 'bookmark',
    });
    if (savedBookmark) addToast(zh ? '已添加当前页书签' : 'Bookmark added', 'success');
  };

  // Chapter jump helpers that set prevPosition ONLY for TOC and full-text search jumps.
  const jumpFromToc = (targetIdx: number, fraction = 0, dismiss = false) => {
    const sameSpot = targetIdx === chapterIndex && Math.abs(fraction - scrollFraction) < 0.005;
    if (!sameSpot) {
      setPrevPosition({ chapterIndex, scrollFraction: fractionRef.current });
      jumpToLocation(targetIdx, fraction);
    }
    if (dismiss || window.innerWidth < 768) {
      setBookDrawerOpen(false);
      setChromeVisible(false);
      setZenMode(true);
    }
  };

  const jumpFromSearchResult = (targetIdx: number, offset: number) => {
    commitSearchTerm(fullSearchQuery);
    setPrevPosition({ chapterIndex, scrollFraction: fractionRef.current });
    const ch = loadedContent.chapters[targetIdx];
    const textLen = Math.max(1, ch?.plainText.length ?? 1);
    const frac = offset > 0 ? Math.max(0, Math.min(1, (offset - 40) / textLen)) : 0;
    jumpToLocation(targetIdx, frac);
    setFullSearchOpen(false);
    setBookDrawerOpen(false);
    setSettingsDrawerOpen(false);
    setChromeVisible(false);
  };

  // 3-zone tap hotspots & swipe.
  const touchStartRef = useRef<{ x: number; y: number; time: number; wasScrollingAtStart: boolean } | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number; time: number; wasScrollingAtStart: boolean } | null>(null);
  const lastTouchHandledRef = useRef(0);

  const isInteractiveTarget = (target: EventTarget | null) => {
    return Boolean((target as HTMLElement | null)?.closest?.('a, button, input, select, textarea, summary, label, [role="button"], [data-no-hotspot]'));
  };

  const hasNonEmptySelection = () => {
    const sel = window.getSelection();
    return Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0);
  };

  const handleZoneTap = useCallback((clientX: number, clientY: number, rect: DOMRect) => {
    if (rect.width <= 0) return;
    const ratio = (clientX - rect.left) / rect.width;
    if (layout === 'scroll') {
      // Continuous stream: left/right thirds are inert; center third toggles minimalist reading menu.
      if (ratio >= 1 / 3 && ratio <= 2 / 3) {
        pauseAutoRead();
        setMoreMenuOpen(false);
        setChromeVisible(v => {
          const next = !v;
          if (!next) {
            setZenMode(true);
            setSettingsDrawerOpen(false);
            setBookDrawerOpen(false);
            setSpacingSubPanelOpen(false);
            setFontSubPanelOpen(false);
          } else {
            setSettingsDrawerOpen(false);
            setBookDrawerOpen(false);
          }
          return next;
        });
      }
      return;
    }
    pauseAutoRead();
    if (ratio < 1 / 3) {
      if (layout === 'paginated') stepPage(-1);
      else if (layout === 'vertical') scrollStep(1); // vertical-RTL advance leftward
      else scrollStep(-1);
    } else if (ratio > 2 / 3) {
      if (layout === 'paginated') stepPage(1);
      else if (layout === 'vertical') scrollStep(-1); // back rightward
      else scrollStep(1);
    } else {
      setMoreMenuOpen(false);
      setChromeVisible(v => {
        const next = !v;
        if (!next) {
          setZenMode(true);
          setSettingsDrawerOpen(false);
          setBookDrawerOpen(false);
          setSpacingSubPanelOpen(false);
          setFontSubPanelOpen(false);
        } else {
          setSettingsDrawerOpen(false);
          setBookDrawerOpen(false);
        }
        return next;
      });
    }
  }, [layout, stepPage, scrollStep, pauseAutoRead]);

  const onSurfacePointerDown = useCallback((e: React.PointerEvent<HTMLElement>) => {
    pointerStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      time: Date.now(),
      wasScrollingAtStart: !autoReadRef.current && Date.now() - lastScrollAtRef.current < 160,
    };
  }, []);

  const onSurfaceTouchStart = useCallback((e: React.TouchEvent<HTMLElement>) => {
    pauseAutoRead();
    if (e.touches.length !== 1) return;
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      time: Date.now(),
      wasScrollingAtStart: !autoReadRef.current && Date.now() - lastScrollAtRef.current < 160,
    };
  }, [pauseAutoRead]);

  const onSurfaceTouchEnd = useCallback((e: React.TouchEvent<HTMLElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || e.changedTouches.length !== 1) return;
    if (isInteractiveTarget(e.target)) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    const elapsed = Date.now() - start.time;
    if (layout === 'paginated' && Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.3 && elapsed < 700) {
      if (hasNonEmptySelection()) return;
      lastTouchHandledRef.current = Date.now();
      stepPage(dx < 0 ? 1 : -1);
      return;
    }
    if (Math.hypot(dx, dy) < 12 && elapsed < 380) {
      if (start.wasScrollingAtStart || hasNonEmptySelection() || selectionBar) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (layout === 'scroll') {
        const ratio = rect.width > 0 ? (e.changedTouches[0].clientX - rect.left) / rect.width : -1;
        if (ratio < 1 / 3 || ratio > 2 / 3) return;
      }
      lastTouchHandledRef.current = Date.now();
      handleZoneTap(e.changedTouches[0].clientX, e.changedTouches[0].clientY, rect);
    }
  }, [layout, stepPage, selectionBar, handleZoneTap]);

  const onSurfaceClick = useCallback((e: React.MouseEvent<HTMLElement>) => {
    if (Date.now() - lastTouchHandledRef.current < 550) return;
    if (isInteractiveTarget(e.target)) return;
    if (hasNonEmptySelection() || selectionBar) return;
    const down = pointerStartRef.current;
    pointerStartRef.current = null;
    const wasScrolling = down
      ? down.wasScrollingAtStart
      : (!autoReadRef.current && Date.now() - lastScrollAtRef.current < 160);
    if (wasScrolling) return;
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) >= 12) return;
    handleZoneTap(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
  }, [selectionBar, handleZoneTap]);

  const openSettingsDrawer = () => {
    setBookDrawerOpen(false);
    setSettingsDrawerOpen(v => !v);
  };

  const closeSettingsDrawer = () => {
    setSettingsDrawerOpen(false);
    setSpacingSubPanelOpen(false);
    setFontSubPanelOpen(false);
  };

  const openTocFromDock = () => {
    setSettingsDrawerOpen(false);
    setDrawerTab('toc');
    setBookDrawerOpen(open => (drawerTab === 'toc' ? !open : true));
  };

  const [isNarrowViewport, setIsNarrowViewport] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768);
  useEffect(() => {
    const onResize = () => setIsNarrowViewport(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const marginSetting = settings.pageMargin ?? 22;
  const pageMargin = isNarrowViewport ? Math.max(20, Math.min(24, marginSetting)) : marginSetting;
  const firstLineIndent = settings.firstLineIndent ?? true;
  const brightness = settings.brightness ?? 100;
  const warmth = settings.warmth ?? 0;
  const eyeCareOn = warmth > 0;
  const pageAnimation = settings.pageAnimation ?? 'slide';
  const autoReadSpeed = settings.autoReadSpeed ?? 40;
  const isDarkTheme = DARK_THEMES.includes(settings.theme);

  const showFullToolbar = chromeVisible || !zenMode;
  const showDock = chromeVisible || settingsDrawerOpen || bookDrawerOpen || moreMenuOpen;

  // ETA from remaining words (300 CJK chars/min, 220 Latin words/min).
  const isZhContent = /^(zh|ja|ko)/i.test(loadedContent.language || activeBook.language);
  const remainingWords = useMemo(() => {
    if (isPdf) return 0;
    return loadedContent.chapters.reduce((sum, ch, idx) => {
      if (idx < chapterIndex) return sum;
      const words = ch.wordCount || ch.plainText.length || 0;
      if (idx === chapterIndex) return sum + words * (1 - Math.min(1, Math.max(0, fractionRef.current)));
      return sum + words;
    }, 0);
  }, [loadedContent.chapters, chapterIndex, isPdf]);
  const etaMinutes = remainingWords / (isZhContent ? 300 : 220);
  const etaLabel = isPdf
    ? ''
    : etaMinutes < 1
      ? (zh ? '即将读完' : 'Almost finished')
      : etaMinutes < 60
        ? (zh ? `约 ${Math.max(1, Math.round(etaMinutes))} 分钟读完` : `~${Math.max(1, Math.round(etaMinutes))} min left`)
        : (zh ? `约 ${(etaMinutes / 60).toFixed(1)} 小时读完` : `~${(etaMinutes / 60).toFixed(1)} hrs left`);

  // Cumulative reading time: persisted minutesRead + live unflushed session minutes (no double counting).
  const unflushedMs = carryMsRef.current + Math.min(5 * 60_000, Math.max(0, nowDate.getTime() - lastTickRef.current));
  const cumulativeMinutesExact = (libraryEntry?.minutesRead ?? 0) + unflushedMs / 60_000;
  const cumulativeWhole = Math.floor(cumulativeMinutesExact + 1e-6);
  const cumulativeLabel = cumulativeWhole >= 60
    ? (zh ? `已读 ${Math.floor(cumulativeWhole / 60)} 小时 ${cumulativeWhole % 60} 分钟` : `Read ${Math.floor(cumulativeWhole / 60)}h ${cumulativeWhole % 60}m`)
    : cumulativeWhole >= 1
      ? (zh ? `已读 ${cumulativeWhole} 分钟` : `Read ${cumulativeWhole} min`)
      : (zh ? '计时中' : 'Timing');

  const toggleFullscreenAndZen = () => {
    try {
      if (document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {});
      } else {
        void document.documentElement.requestFullscreen?.().catch(() => {});
      }
    } catch {
      // Fullscreen API unavailable — zen mode toggle still works.
    }
    setZenMode(false);
    setChromeVisible(true);
  };

  const commitChapterJump = useCallback((targetIdx: number) => {
    if (sliderCommitTimerRef.current !== null) {
      window.clearTimeout(sliderCommitTimerRef.current);
      sliderCommitTimerRef.current = null;
    }
    const clamped = Math.max(0, Math.min(Math.max(0, totalChapters - 1), targetIdx));
    setDraftChapter(null);
    if (clamped === chapterIndex) return;
    setPrevPosition({ chapterIndex, scrollFraction: fractionRef.current });
    goToChapter(clamped, 0);
    window.setTimeout(() => flushProgressNowRef.current(), 0);
  }, [chapterIndex, totalChapters, goToChapter]);

  const scheduleChapterCommit = (targetIdx: number) => {
    if (sliderCommitTimerRef.current !== null) window.clearTimeout(sliderCommitTimerRef.current);
    sliderCommitTimerRef.current = window.setTimeout(() => commitChapterJump(targetIdx), 450);
  };

  const pdfCurrentPage = pdfPageRef.current?.page ?? 1;
  const pdfTotalPages = pdfPageRef.current?.total || loadedContent.pdfPageCount || 1;
  const dispatchPdfArrow = (key: 'ArrowLeft' | 'ArrowRight') => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  };

  const jumpPrevChapterOrPage = () => {
    if (isPdf) { dispatchPdfArrow('ArrowLeft'); return; }
    if (chapterIndex > 0) {
      setPrevPosition({ chapterIndex, scrollFraction: fractionRef.current });
      goToChapter(chapterIndex - 1, 0);
    }
  };
  const jumpNextChapterOrPage = () => {
    if (isPdf) { dispatchPdfArrow('ArrowRight'); return; }
    if (chapterIndex < totalChapters - 1) {
      setPrevPosition({ chapterIndex, scrollFraction: fractionRef.current });
      goToChapter(chapterIndex + 1, 0);
    }
  };

  const vertical = layout === 'vertical';
  const cjk = /^(zh|ja|ko)/i.test(loadedContent.language || activeBook.language);
  const chapterName = activeChapter && headingKey(activeChapter.title) !== headingKey(activeBook.title)
    ? activeChapter.title : '';
  const activeFontChoice = FONT_CHOICES.find(f => f.id === fontChoice) ?? FONT_CHOICES[0];

  const proseClasses = [
    'folio-prose',
    activeFontChoice.cls,
    cjk ? 'folio-prose-cjk' : 'folio-prose-latin',
    firstLineIndent && cjk ? 'folio-indent' : '',
  ].filter(Boolean).join(' ');

  const typography = {
    '--reader-font-size': `${settings.fontSize}px`,
    '--reader-line-height': settings.lineHeight,
    '--reader-para-spacing': `${settings.paragraphSpacing}px`,
    '--reader-column': `${(settings.lineHeight + 0.35).toFixed(2)}em`,
    fontFamily: activeFontChoice.family ?? undefined,
  } as React.CSSProperties;

  const chapter = activeChapter && (
    <>
      <div className="folio-chapter">
        <p className="folio-no-indent text-[12px] text-[var(--folio-muted)] tabular-nums">
          {t(locale, 'chapterProgress')} {chapterIndex + 1} / {totalChapters}
        </p>
        {chapterName && <h1 className="font-display font-semibold">{chapterName}</h1>}
      </div>
      <div
        ref={proseRef}
        lang={loadedContent.language || activeBook.language}
        className={proseClasses}
        style={activeFontChoice.family ? { fontFamily: activeFontChoice.family } : undefined}
        dangerouslySetInnerHTML={{ __html: body }}
      />
    </>
  );

  const streamItems = useMemo(() => {
    const items: Array<{ index: number; id: string; title: string; html: string }> = [];
    if (isPdf) return items;
    for (let idx = streamWindow.start; idx <= streamWindow.end; idx += 1) {
      const ch = loadedContent.chapters[idx];
      if (!ch) continue;
      const cleanHtml = chapterBody(ch.html, ch.title, activeBook.title);
      const plain = (ch.plainText || '').trim();
      const fallbackText = cleanHtml.replace(/<[^>]+>/g, '').replace(/\s+/g, '').trim();
      const hasMedia = /<img\b/i.test(cleanHtml);
      const isEmpty = !plain && !fallbackText && !hasMedia;
      const fallbackHtml = ch.loaded === false
        ? `<p class="folio-chapter-empty">${zh ? '正在加载本章全文…' : 'Loading chapter…'}</p>`
        : `<p class="folio-chapter-empty">${zh ? '（本章暂无正文）' : 'This chapter has no text content.'}</p>`;
      items.push({
        index: idx,
        id: ch.id || `chapter-${idx}`,
        title: ch.title || `${t(locale, 'chapterProgress')} ${idx + 1}`,
        html: isEmpty ? fallbackHtml : cleanHtml,
      });
    }
    return items;
  }, [activeBook.title, isPdf, loadedContent.chapters, locale, streamWindow.end, streamWindow.start, zh]);

  // Ordered TOC groups for display.
  const displayTocGroups = useMemo(() => {
    if (!tocReversed) return tocGroups;
    return [...tocGroups].reverse().map(g => ({ ...g, items: [...g.items].reverse() }));
  }, [tocGroups, tocReversed]);

  const renderChapterRow = (item: TocItem) => {
    const { ch, arrayIndex } = item;
    const active = arrayIndex === chapterIndex;
    return (
      <button
        key={ch.id || `${arrayIndex}-${ch.title}`}
        type="button"
        ref={active ? activeTocRowRef : undefined}
        data-testid={`reader-toc-item-${arrayIndex}`}
        aria-current={active ? 'true' : undefined}
        onClick={() => jumpFromToc(arrayIndex, 0, true)}
        className="w-full px-3 py-2 max-md:py-2.5 rounded-sm text-left flex items-baseline justify-between gap-2 cursor-pointer transition-colors"
        style={{
          backgroundColor: active ? 'var(--folio-accent-soft)' : 'transparent',
          color: active ? '#B5322A' : 'var(--folio-ink-soft)',
          fontWeight: active ? 600 : 400,
        }}
      >
        <span className="min-w-0 flex-1">
          <span className="font-folio-serif text-[13px] leading-[1.45] line-clamp-2">{ch.title}</span>
          {active && (
            <span className="block text-[11px] mt-0.5 tabular-nums" style={{ color: '#B5322A' }}>
              已读至 {formatPercent(currentPercent)}
            </span>
          )}
        </span>
        <span className="text-[11px] text-[var(--folio-faint)] tabular-nums shrink-0">
          {ch.wordCount.toLocaleString()} 字
        </span>
      </button>
    );
  };

  return (
    <div
      data-testid="reader-view"
      className="h-full w-full flex flex-col relative overflow-hidden min-w-0"
      style={{ backgroundColor: 'var(--folio-reader-bg)', color: 'var(--folio-reader-ink)' }}
    >
      {/* Single adaptive top bar: faint "< 当前章节名" (h-9) when collapsed, clean airy toolbar when expanded. */}
      <header
        data-testid="reader-header"
        className={`app-drag relative z-30 shrink-0 flex flex-nowrap items-center overflow-hidden px-1.5 md:px-3 select-none ${
          showFullToolbar
            ? 'h-12 min-h-12 max-h-12 border-b border-[var(--folio-border)]'
            : 'h-9 min-h-9 max-h-9 border-b border-transparent'
        }`}
        style={{
          backgroundColor: 'var(--folio-reader-bg)',
          color: showFullToolbar ? 'var(--folio-ink)' : 'var(--folio-muted)',
        }}
      >
        <button
          type="button"
          data-testid="reader-back-btn"
          aria-label={showFullToolbar ? (zh ? '返回' : 'Back') : (zh ? '返回书架' : 'Back to shelf')}
          title={zh ? '返回书架' : 'Back to shelf'}
          onClick={() => {
            flushProgressNowRef.current();
            closeReader();
          }}
          className={`app-no-drag shrink-0 inline-flex items-center gap-1.5 h-8 rounded-full cursor-pointer transition-colors hover:bg-[var(--folio-elevated)] ${
            showFullToolbar ? 'px-2.5 text-[var(--folio-ink)]' : 'px-2 opacity-50'
          }`}
        >
          {showFullToolbar ? (
            <>
              <ArrowLeft size={16} strokeWidth={1.8} />
              <span className="text-[13px] font-folio-serif">{zh ? '返回' : 'Back'}</span>
            </>
          ) : (
            <span className="text-[15px] leading-none font-folio-serif">&lt;</span>
          )}
        </button>
        <div className={`flex-1 min-w-0 flex items-center overflow-hidden ${showFullToolbar ? 'px-2' : 'px-0.5'}`}>
          <span
            data-testid="reader-chapter-title"
            title={chapterName || activeBook.title}
            className={`min-w-0 truncate font-folio-serif ${showFullToolbar ? 'text-[13px] opacity-90' : 'text-[12px] opacity-50'}`}
          >
            {chapterName || activeBook.title}
          </span>
        </div>

        {showFullToolbar && (
          <div className="app-no-drag flex items-center gap-0.5 md:gap-1 shrink-0">
            <button
              type="button"
              aria-label="书架状态"
              title={isSaved ? (zh ? '已在书架' : 'In shelf') : (zh ? '加入书架' : 'Add to shelf')}
              aria-pressed={isSaved}
              onClick={() => void toggleShelf(activeBook)}
              className="size-9 rounded-full inline-flex items-center justify-center cursor-pointer hover:bg-[var(--folio-elevated)] transition-colors"
              style={{ color: isSaved ? 'var(--folio-accent)' : 'var(--folio-ink-soft)' }}
            >
              {isSaved ? <BookmarkCheck size={18} strokeWidth={1.7} /> : <Bookmark size={18} strokeWidth={1.7} />}
            </button>
            {!isPdf && (
              <button
                type="button"
                data-testid="reader-top-fullsearch-btn"
                aria-label={zh ? '搜全文' : 'Search in book'}
                title={zh ? '搜全文 (Ctrl+F)' : 'Search in book (Ctrl+F)'}
                onClick={() => {
                  setMoreMenuOpen(false);
                  setFullSearchOpen(true);
                }}
                className="size-9 rounded-full inline-flex items-center justify-center text-[var(--folio-ink-soft)] hover:bg-[var(--folio-elevated)] cursor-pointer transition-colors"
              >
                <Search size={18} strokeWidth={1.7} />
              </button>
            )}
            <button
              type="button"
              data-testid="reader-settings-btn"
              title={zh ? '阅读设置' : 'Reader settings'}
              aria-label={zh ? '阅读设置' : 'Reader settings'}
              aria-expanded={settingsDrawerOpen}
              onClick={() => {
                setMoreMenuOpen(false);
                openSettingsDrawer();
              }}
              className="size-9 rounded-full inline-flex items-center justify-center font-folio-serif text-[15px] text-[var(--folio-ink-soft)] hover:bg-[var(--folio-elevated)] cursor-pointer transition-colors"
            >
              Aa
            </button>
            <div ref={moreMenuRef} className="relative">
              <button
                type="button"
                data-testid="reader-more-btn"
                aria-label={zh ? '更多' : 'More'}
                title={zh ? '更多' : 'More'}
                aria-expanded={moreMenuOpen}
                onClick={() => setMoreMenuOpen(v => !v)}
                className="size-9 rounded-full inline-flex items-center justify-center text-[var(--folio-ink-soft)] hover:bg-[var(--folio-elevated)] cursor-pointer transition-colors"
              >
                <MoreHorizontal size={19} strokeWidth={1.8} />
              </button>
              {moreMenuOpen && (
                <div
                  data-testid="reader-more-menu"
                  className="absolute right-0 top-11 z-50 w-44 rounded-xl border border-[var(--folio-border-strong)] bg-[var(--folio-surface)] p-1.5 text-[13px] text-[var(--folio-ink)] shadow-[var(--folio-shadow-lg)] animate-folio-modal-in"
                >
                  {!isPdf && (
                    <button
                      type="button"
                      data-testid="reader-layout-vertical"
                      aria-pressed={vertical}
                      onClick={() => {
                        toggleVertical();
                        setMoreMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg hover:bg-[var(--folio-elevated)] cursor-pointer text-left transition-colors"
                    >
                      <span className="font-folio-serif">{vertical ? '横排' : '竖排'}</span>
                      <span className="text-[11px] text-[var(--folio-muted)]">{vertical ? '当前竖排' : '当前横排'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="reader-more-detail-btn"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      openBookDetail(activeBook);
                    }}
                    className="w-full px-3 py-2.5 rounded-lg hover:bg-[var(--folio-elevated)] cursor-pointer text-left font-folio-serif transition-colors"
                  >
                    {zh ? '书籍详情与标签' : 'Details & tags'}
                  </button>
                  <div className="hidden md:block">
                    <button
                      type="button"
                      data-testid="reader-more-fullscreen-btn"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        toggleFullscreenAndZen();
                      }}
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg hover:bg-[var(--folio-elevated)] cursor-pointer text-left font-folio-serif transition-colors"
                    >
                      <span>{zh ? '全屏' : 'Fullscreen'}</span>
                      <span className="text-[11px] text-[var(--folio-muted)]">F11</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
            <WindowControls />
          </div>
        )}
      </header>

      {/* Reading surface */}
      <div className="flex-1 flex min-h-0 relative z-0">
        <div className="flex-1 min-w-0 relative flex flex-col" style={typography}>
          {isPdf ? (
            <React.Suspense fallback={<div className="folio-skeleton h-1" />}>
              <PdfCanvasViewer book={activeBook} initialPage={saved?.pdfPage ?? 1}
                knownPageCount={loadedContent.pdfPageCount} onPageChange={onPdfPage} />
            </React.Suspense>
          ) : layout === 'paginated' ? (
            <div
              onTouchStart={onSurfaceTouchStart}
              onTouchEnd={onSurfaceTouchEnd}
              onClick={onSurfaceClick}
              onWheel={pauseAutoRead}
              className="flex-1 min-h-0 relative overflow-hidden"
              style={{ paddingLeft: pageMargin, paddingRight: pageMargin, paddingTop: 16, paddingBottom: 16 }}
            >
              <div
                ref={paginatedViewportRef}
                data-testid="reader-viewport"
                onMouseUp={handleTextSelection}
                data-anim={pageAnimation}
                className={`w-full h-full mx-auto folio-paginated-viewport ${isTurning ? 'is-turning' : ''}`}
                style={{ maxWidth: settings.maxWidth + 140 }}
              >
                <div
                  ref={paginatedContentRef}
                  className="folio-paginated"
                  data-anim={pageAnimation}
                  style={{ transform: `translateX(-${pageIndex * pageStepPx}px)` }}
                >
                  {chapter}
                </div>
              </div>
            </div>
          ) : vertical ? (
            <div
              onTouchStart={onSurfaceTouchStart}
              onTouchEnd={onSurfaceTouchEnd}
              onClick={onSurfaceClick}
              onWheel={pauseAutoRead}
              className="flex-1 min-h-0 flex items-center justify-center overflow-hidden"
              style={{ paddingLeft: Math.max(8, Math.round(pageMargin / 2)), paddingRight: Math.max(8, Math.round(pageMargin / 2)), paddingTop: 6, paddingBottom: 6 }}
            >
              <article
                ref={scrollContainerRef}
                data-testid="reader-viewport"
                className="folio-vertical-rtl"
                style={{ maxWidth: settings.maxWidth + 240, height: '100%' }}
                onScroll={handleScroll}
                onMouseUp={handleTextSelection}
              >
                {chapter}
              </article>
            </div>
          ) : (
            <div
              ref={scrollContainerRef}
              data-testid="reader-viewport"
              onScroll={handleStreamScroll}
              onMouseUp={handleTextSelection}
              onPointerDown={onSurfacePointerDown}
              onTouchStart={onSurfaceTouchStart}
              onTouchMove={releaseStreamTargetLock}
              onTouchEnd={onSurfaceTouchEnd}
              onClick={onSurfaceClick}
              onWheel={handleStreamWheel}
              className="folio-continuous-scroll flex-1 min-w-0 max-w-full"
              style={{ '--reader-page-margin': `${pageMargin}px`, overflowAnchor: 'none' } as React.CSSProperties}
            >
              <article
                data-testid="reader-continuous-stream"
                className="folio-continuous-stream mx-auto w-full min-w-0 max-w-full"
                style={{ maxWidth: settings.maxWidth }}
              >
                {streamItems.map(item => (
                  <section
                    key={item.id}
                    ref={el => {
                      if (el) sectionRefs.current.set(item.index, el);
                      else sectionRefs.current.delete(item.index);
                    }}
                    data-chapter-index={item.index}
                    className="folio-chapter-section"
                  >
                    {item.index > streamWindow.start ? (
                      <div className="folio-chapter-divider">
                        <p className="folio-chapter-divider-meta">
                          {t(locale, 'chapterProgress')} {item.index + 1} / {totalChapters}
                        </p>
                        <h2>{item.title}</h2>
                      </div>
                    ) : (
                      <div className="folio-chapter">
                        <p className="folio-no-indent text-[12px] text-[var(--folio-muted)] tabular-nums">
                          {t(locale, 'chapterProgress')} {item.index + 1} / {totalChapters}
                        </p>
                        {item.title && <h1 className="font-display font-semibold">{item.title}</h1>}
                      </div>
                    )}
                    {loadedContent.chapters[item.index]?.loaded === false && failedChapterIndices.has(item.index) ? (
                      <div className="my-8 py-6 text-center">
                        <p className="text-[13px] text-[var(--folio-muted)] mb-3">
                          {zh ? '本章加载失败，可能是书源限流或网络波动' : 'Failed to load chapter'}
                        </p>
                        <button
                          type="button"
                          onClick={() => void retryChapterLoad(item.index)}
                          className="h-8 px-4 rounded-full border border-[#B5322A]/50 text-[12px] text-[#B5322A] hover:bg-[var(--folio-accent-soft)] cursor-pointer"
                        >
                          {zh ? '点击重试本章' : 'Retry chapter'}
                        </button>
                      </div>
                    ) : (
                      <div
                        lang={loadedContent.language || activeBook.language}
                        className={proseClasses}
                        style={activeFontChoice.family ? { fontFamily: activeFontChoice.family } : undefined}
                        dangerouslySetInnerHTML={{ __html: item.html }}
                      />
                    )}
                  </section>
                ))}
                {totalChapters > 0 && streamWindow.end === totalChapters - 1 && (
                  <div className="folio-colophon" data-testid="reader-end-colophon">
                    {zh ? '· 全书终 ·' : '· The End ·'}
                  </div>
                )}
              </article>
            </div>
          )}
        </div>
      </div>

      {/* Software brightness & warmth overlays strictly inside ReaderView */}
      {brightness < 100 && (
        <div
          aria-hidden
          data-testid="reader-brightness-overlay"
          className="pointer-events-none absolute inset-0 z-10"
          style={{ backgroundColor: '#000000', opacity: Math.min(0.85, Math.max(0, (100 - brightness) / 100)) }}
        />
      )}
      {warmth > 0 && (
        <div
          aria-hidden
          data-testid="reader-warmth-overlay"
          className="pointer-events-none absolute inset-0 z-10"
          style={{ backgroundColor: '#FFA940', opacity: Math.min(0.6, (warmth / 100) * 0.55) }}
        />
      )}

      {/* Minimalist faint single-line bottom status bar (immersive reading). */}
      {!showDock && (
        <footer className="relative z-20 shrink-0 select-none" style={{ backgroundColor: 'var(--folio-reader-bg)' }}>
          <div className="h-8 px-4 flex items-center justify-between gap-2 text-[11px] tabular-nums font-folio-sans opacity-65" style={{ color: 'var(--folio-muted)' }}>
            <span className="min-w-[54px] shrink-0 tabular-nums">
              {isPdf
                ? `${pdfPageRef.current?.page ?? 1} / ${pdfPageRef.current?.total || loadedContent.pdfPageCount || 1}`
                : layout === 'paginated'
                  ? `${pageIndex + 1} / ${pageCount}`
                  : formatPercent(currentPercent)}
            </span>
            <div className="flex-1 min-w-0 flex items-center justify-center">
              {prevPosition && (
                <button
                  type="button"
                  data-testid="reader-return-prev-pos"
                  onClick={returnToPrevPosition}
                  className="inline-flex items-center gap-1 px-2.5 h-6 rounded-full text-[11px] font-folio-sans cursor-pointer whitespace-nowrap"
                  style={{ backgroundColor: 'var(--folio-accent-soft)', color: 'var(--folio-accent)' }}
                >
                  ↺ 继续上次阅读
                </button>
              )}
            </div>
            <span className="min-w-[54px] shrink-0 text-right tabular-nums font-folio-sans">{formatClock(nowDate)}</span>
          </div>
        </footer>
      )}

      {/* Expanded Tomato-style Bottom Quick Panel (Listen float + stats + chapter slider + 3-entry dock) */}
      {showDock && (
        <section
          data-testid="reader-quick-panel"
          aria-label={zh ? '阅读快捷面板' : 'Quick reading panel'}
          className="relative z-30 shrink-0 select-none"
          style={{ backgroundColor: 'var(--folio-surface)', color: 'var(--folio-ink)' }}
        >
          {/* Floating chapter title preview while dragging slider */}
          {draftChapter !== null && (
            <div className="pointer-events-none absolute left-4 right-20 -top-11 z-40 flex justify-center">
              <div
                data-testid="reader-chapter-preview-pill"
                className="max-w-full truncate rounded-full px-3.5 py-1.5 text-[12px] font-folio-serif shadow-md border border-[var(--folio-border-strong)]"
                style={{ backgroundColor: 'var(--folio-surface)', color: 'var(--folio-accent)' }}
              >
                {draftChapter + 1}. {loadedContent.chapters[draftChapter]?.title ?? ''}
              </div>
            </div>
          )}

          {/* Floating round Listen (听) button above top-right edge of panel */}
          {!isPdf && (
            <button
              type="button"
              data-testid="reader-listen-btn"
              aria-label={ttsState === 'playing' ? (zh ? '暂停朗读' : 'Pause reading aloud') : (zh ? '听书朗读' : 'Listen to chapter')}
              title={zh ? '语音朗读本章' : 'Read aloud'}
              aria-pressed={ttsState === 'playing'}
              onClick={toggleTts}
              className="absolute right-4 -top-14 size-11 rounded-full shadow-md border flex items-center justify-center cursor-pointer transition-transform active:scale-95"
              style={{
                backgroundColor: 'var(--folio-surface)',
                color: ttsState === 'playing' ? '#B5322A' : 'var(--folio-ink)',
                borderColor: ttsState === 'playing' ? '#B5322A' : 'var(--folio-border-strong)',
              }}
            >
              {ttsState === 'playing'
                ? <Pause size={17} strokeWidth={2} />
                : <span className="font-folio-kai text-[18px] font-semibold leading-none">听</span>}
            </button>
          )}

          <div
            className="border-t border-[var(--folio-border)] pt-2 pb-[env(safe-area-inset-bottom)]"
            style={{ boxShadow: '0 -8px 28px rgba(25,20,14,0.06)' }}
          >
            {/* Row 1 — Reading progress % + ETA on left, cumulative local reading time on right */}
            <div
              data-testid="reader-panel-stats"
              className="px-4 pt-1 pb-1.5 flex items-center justify-between gap-3 min-w-0"
            >
              <div className="min-w-0 flex items-baseline gap-2.5">
                <span className="font-folio-serif text-[16px] font-semibold tabular-nums leading-none" style={{ color: 'var(--folio-ink)' }}>
                  {formatPercent(currentPercent)}
                </span>
                {etaLabel && <span className="text-[12px] text-[var(--folio-muted)] truncate">{etaLabel}</span>}
              </div>
              <span data-testid="reader-panel-time" className="shrink-0 text-[12px] text-[var(--folio-muted)] tabular-nums whitespace-nowrap">
                {cumulativeLabel}
              </span>
            </div>

            {/* Row 2 — Chapter progress slider with prev / next */}
            <div
              data-testid="reader-chapter-slider-row"
              className="px-3 pb-2 flex items-center gap-2 min-w-0"
            >
              <button
                type="button"
                data-testid="reader-prev-chapter-btn"
                disabled={isPdf ? false : chapterIndex <= 0}
                onClick={jumpPrevChapterOrPage}
                className="shrink-0 h-9 px-2.5 rounded-full text-[12px] text-[var(--folio-ink-soft)] hover:bg-[var(--folio-elevated)] disabled:opacity-35 cursor-pointer inline-flex items-center gap-0.5 transition-colors"
              >
                <ChevronLeft size={14} className="shrink-0" />{isPdf ? '上一页' : (zh ? '上一章' : 'Prev')}
              </button>

              {isPdf ? (
                <input
                  type="range"
                  min={1}
                  max={Math.max(1, pdfTotalPages)}
                  step={1}
                  value={Math.min(Math.max(1, pdfCurrentPage), Math.max(1, pdfTotalPages))}
                  aria-label="页码进度"
                  onChange={e => {
                    const delta = Number(e.target.value) - pdfCurrentPage;
                    const key = delta >= 0 ? 'ArrowRight' : 'ArrowLeft';
                    for (let i = 0; i < Math.min(20, Math.abs(delta)); i += 1) dispatchPdfArrow(key);
                  }}
                  className="flex-1 min-w-0 accent-[#B5322A] cursor-pointer h-6"
                />
              ) : (
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, totalChapters - 1)}
                  step={1}
                  disabled={totalChapters <= 1}
                  value={draftChapter ?? chapterIndex}
                  aria-label="章节进度"
                  aria-valuetext={loadedContent.chapters[draftChapter ?? chapterIndex]?.title ?? ''}
                  data-testid="reader-chapter-slider"
                  onChange={e => {
                    const next = Number(e.target.value);
                    setDraftChapter(next);
                    scheduleChapterCommit(next);
                  }}
                  onPointerUp={() => {
                    if (draftChapter !== null) commitChapterJump(draftChapter);
                  }}
                  onKeyUp={() => {
                    if (draftChapter !== null) commitChapterJump(draftChapter);
                  }}
                  onBlur={() => {
                    if (draftChapter !== null) commitChapterJump(draftChapter);
                  }}
                  className="flex-1 min-w-0 accent-[#B5322A] cursor-pointer h-6 disabled:opacity-40"
                />
              )}

              <button
                type="button"
                data-testid="reader-next-chapter-btn"
                disabled={isPdf ? false : chapterIndex >= totalChapters - 1}
                onClick={jumpNextChapterOrPage}
                className="shrink-0 h-9 px-2.5 rounded-full text-[12px] text-[var(--folio-ink-soft)] hover:bg-[var(--folio-elevated)] disabled:opacity-35 cursor-pointer inline-flex items-center gap-0.5 transition-colors"
              >
                {isPdf ? '下一页' : (zh ? '下一章' : 'Next')}<ChevronRight size={14} className="shrink-0" />
              </button>
            </div>

            {/* Row 3 — Clean 3-entry bottom bar: 目录 / 夜间(日间) / 设置 (ZERO color dots) */}
            <nav
              data-testid="reader-bottom-dock"
              aria-label={zh ? '阅读工具栏' : 'Reader controls'}
              className="grid grid-cols-3 items-center min-h-[56px] border-t border-[var(--folio-border)] px-2 pt-1"
            >
              <button
                type="button"
                data-testid="reader-dock-toc"
                disabled={isPdf}
                onClick={openTocFromDock}
                aria-pressed={bookDrawerOpen && drawerTab === 'toc'}
                className="h-12 flex flex-col items-center justify-center gap-1 rounded-lg cursor-pointer hover:bg-[var(--folio-elevated)] transition-colors"
                style={{ color: bookDrawerOpen ? 'var(--folio-accent)' : 'var(--folio-ink)' }}
              >
                <List size={19} strokeWidth={1.65} />
                <span className="text-[11px] leading-none font-folio-serif">{zh ? '目录' : 'Contents'}</span>
              </button>

              <button
                type="button"
                data-testid="reader-dock-daynight"
                onClick={() => void updateSettings({ theme: isDarkTheme ? lastLightThemeRef.current : lastDarkThemeRef.current })}
                className="h-12 flex flex-col items-center justify-center gap-1 rounded-lg cursor-pointer hover:bg-[var(--folio-elevated)] transition-colors"
                style={{ color: 'var(--folio-ink)' }}
              >
                {isDarkTheme
                  ? <Sun size={19} strokeWidth={1.65} />
                  : <Moon size={19} strokeWidth={1.65} />}
                <span className="text-[11px] leading-none font-folio-serif whitespace-nowrap">{isDarkTheme ? '日间' : '夜间'}</span>
              </button>

              <button
                type="button"
                data-testid="reader-dock-settings"
                onClick={openSettingsDrawer}
                aria-pressed={settingsDrawerOpen}
                className="h-12 flex flex-col items-center justify-center gap-1 rounded-lg cursor-pointer hover:bg-[var(--folio-elevated)] transition-colors"
                style={{ color: settingsDrawerOpen ? 'var(--folio-accent)' : 'var(--folio-ink)' }}
              >
                <SlidersHorizontal size={18} strokeWidth={1.65} />
                <span className="text-[11px] leading-none font-folio-serif">{zh ? '设置' : 'Settings'}</span>
              </button>
            </nav>
          </div>
        </section>
      )}

      {/* Subtle 2px progress hairline along the very bottom edge */}
      <div
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-[2px] z-40 pointer-events-none"
        style={{ backgroundColor: 'var(--folio-border)' }}
      >
        <div
          className="h-full transition-[width] duration-200"
          style={{ width: `${barProgressPercent}%`, backgroundColor: '#B5322A', opacity: 0.75 }}
        />
      </div>

      {/* 5-Row Settings Drawer */}
      {settingsDrawerOpen && (
        <>
          <div
            data-testid="reader-typography-backdrop"
            className="fixed inset-0 z-30"
            style={{ backgroundColor: 'var(--folio-backdrop)' }}
            onClick={closeSettingsDrawer}
          />
          <div
            data-testid="reader-typography-sheet"
            className="fixed inset-x-0 bottom-0 z-40 flex justify-center pointer-events-none md:px-6 md:pb-5"
          >
            <div
              data-testid="reader-settings-drawer"
              role="dialog"
              aria-modal="false"
              aria-label={zh ? '阅读设置' : 'Reader settings'}
              className="pointer-events-auto w-full max-w-[620px] max-h-[86dvh] overflow-y-auto overscroll-contain rounded-t-2xl md:rounded-xl border-t md:border border-[var(--folio-border-strong)] px-4 pt-3 pb-[calc(14px+env(safe-area-inset-bottom))] md:p-5 space-y-3 text-[13px] text-[var(--folio-ink)]"
              style={{ backgroundColor: 'var(--folio-surface)', boxShadow: 'var(--folio-shadow-lg)' }}
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between h-6">
                <span className="text-[12px] font-folio-serif font-semibold text-[var(--folio-muted)]">阅读设置</span>
                <button
                  type="button"
                  aria-label={t(locale, 'close')}
                  onClick={closeSettingsDrawer}
                  className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--folio-muted)] hover:bg-[var(--folio-elevated)] cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>

              {/* Row 1 — 亮度 + 护眼模式 */}
              <div className="space-y-2">
                <div className="flex items-center gap-3">
                  <span className="w-10 shrink-0 text-[12px] text-[var(--folio-muted)]">亮度</span>
                  <input
                    type="range"
                    min={30}
                    max={100}
                    step={1}
                    value={brightness}
                    aria-label="亮度"
                    data-testid="reader-brightness-slider"
                    onChange={e => void updateSettings({ brightness: Number(e.target.value) })}
                    className="flex-1 min-w-0 accent-[#B5322A] cursor-pointer"
                  />
                  <button
                    type="button"
                    data-testid="reader-eyecare-toggle"
                    aria-pressed={eyeCareOn}
                    onClick={() => {
                      if (eyeCareOn) {
                        lastWarmthRef.current = warmth || 35;
                        void updateSettings({ warmth: 0 });
                      } else {
                        void updateSettings({ warmth: lastWarmthRef.current || 35 });
                      }
                    }}
                    className={`shrink-0 h-7 px-2.5 rounded-full text-[11px] border transition-colors cursor-pointer whitespace-nowrap ${
                      eyeCareOn
                        ? 'border-[#B5322A]/50 text-[#B5322A] bg-[var(--folio-accent-soft)]'
                        : 'border-[var(--folio-border-strong)] text-[var(--folio-ink-soft)]'
                    }`}
                  >
                    护眼模式
                  </button>
                </div>
                {eyeCareOn && (
                  <div className="flex items-center gap-3 pl-12 pr-1">
                    <span className="text-[11px] text-[var(--folio-faint)] tabular-nums">色温 {warmth}%</span>
                    <input
                      type="range"
                      min={5}
                      max={60}
                      step={5}
                      value={Math.min(60, warmth)}
                      aria-label="护眼色温"
                      onChange={e => void updateSettings({ warmth: Number(e.target.value) })}
                      className="flex-1 min-w-0 accent-[#B5322A] cursor-pointer"
                    />
                  </div>
                )}
              </div>

              {/* Row 2 — 字号 + 字体 */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-8 shrink-0 text-[12px] text-[var(--folio-muted)]">字号</span>
                    <button
                      type="button"
                      disabled={isPdf}
                      onClick={() => void updateSettings({ fontSize: Math.max(12, settings.fontSize - 1) })}
                      className="h-8 px-3 rounded-full border border-[var(--folio-border-strong)] text-[13px] font-folio-serif cursor-pointer disabled:opacity-40"
                    >
                      A-
                    </button>
                    <span className="w-7 text-center text-[14px] tabular-nums font-medium">{settings.fontSize}</span>
                    <button
                      type="button"
                      disabled={isPdf}
                      onClick={() => void updateSettings({ fontSize: Math.min(36, settings.fontSize + 1) })}
                      className="h-8 px-3 rounded-full border border-[var(--folio-border-strong)] text-[13px] font-folio-serif cursor-pointer disabled:opacity-40"
                    >
                      A+
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={isPdf}
                    aria-expanded={fontSubPanelOpen}
                    onClick={() => {
                      setSpacingSubPanelOpen(false);
                      setFontSubPanelOpen(v => !v);
                    }}
                    className="h-8 px-2.5 rounded-full text-[12px] text-[var(--folio-ink-soft)] hover:bg-[var(--folio-elevated)] cursor-pointer shrink-0"
                  >
                    {activeFontChoice.label} · 字体 &gt;
                  </button>
                </div>
                {fontSubPanelOpen && (
                  <div data-testid="reader-font-panel" className="flex items-center gap-1.5 pl-10 overflow-x-auto no-scrollbar">
                    {FONT_CHOICES.map(option => {
                      const active = fontChoice === option.id;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            setFontChoice(option.id);
                            void updateSettings({ font: option.font });
                          }}
                          className={`flex-1 min-w-[52px] h-8 rounded-full text-[12px] cursor-pointer border whitespace-nowrap ${option.cls} ${
                            active
                              ? 'border-[#B5322A] text-[#B5322A] bg-[var(--folio-accent-soft)]'
                              : 'border-[var(--folio-border)] text-[var(--folio-ink-soft)]'
                          }`}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Row 3 — 颜色 (8 circular swatches with outer ring on active) */}
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-7 shrink-0 text-[12px] text-[var(--folio-muted)]">颜色</span>
                <div className="flex-1 min-w-0 flex items-center justify-between gap-1">
                  {DRAWER_SWATCH_IDS.map(id => {
                    const meta = READER_THEMES.find(th => th.id === id);
                    const bg = meta?.bg ?? '#F3EEE3';
                    const active = settings.theme === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        data-testid={`reader-theme-${id}`}
                        aria-label={meta?.labelZh ?? id}
                        title={meta?.labelZh ?? id}
                        aria-pressed={active}
                        onClick={() => void updateSettings({ theme: id })}
                        className="size-7 md:size-8 shrink-0 rounded-full cursor-pointer transition-transform"
                        style={{
                          backgroundColor: bg,
                          outline: active ? '2px solid #B5322A' : '1px solid rgba(128,120,108,0.38)',
                          outlineOffset: active ? '2px' : '0px',
                        }}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Row 4 — 翻页 5-segment capsule */}
              <div className="flex items-center gap-2">
                <span className="w-7 shrink-0 text-[12px] text-[var(--folio-muted)]">翻页</span>
                <div
                  data-testid="reader-paging-segment"
                  className="flex-1 min-w-0 flex items-center rounded-full bg-[var(--folio-elevated)] p-0.5"
                >
                  {PAGING_SEGMENTS.map(seg => {
                    const active = !isPdf && (seg.layout === 'scroll'
                      ? layout === 'scroll'
                      : layout === 'paginated' && pageAnimation === seg.anim);
                    return (
                      <button
                        key={seg.id}
                        type="button"
                        disabled={isPdf}
                        aria-pressed={active}
                        onClick={() => switchLayout(seg.layout, seg.anim)}
                        className={`flex-1 min-w-0 h-7 rounded-full text-[11px] md:text-[12px] whitespace-nowrap transition-colors cursor-pointer disabled:opacity-40 ${
                          active
                            ? 'bg-[var(--folio-surface)] text-[#B5322A] font-semibold shadow-xs'
                            : 'text-[var(--folio-ink-soft)]'
                        }`}
                      >
                        {seg.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Row 5 — 其他: 间距设置 / 开启自动阅读 */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--folio-border)]">
                  <button
                    type="button"
                    data-testid="reader-spacing-btn"
                    aria-expanded={spacingSubPanelOpen}
                    onClick={() => {
                      setFontSubPanelOpen(false);
                      setSpacingSubPanelOpen(v => !v);
                    }}
                    className={`h-9 px-3 rounded-full text-[12px] inline-flex items-center gap-1.5 cursor-pointer border ${
                      spacingSubPanelOpen
                        ? 'border-[#B5322A]/50 text-[#B5322A]'
                        : 'border-[var(--folio-border-strong)] text-[var(--folio-ink-soft)]'
                    }`}
                  >
                    间距设置<ChevronDown size={12} className={spacingSubPanelOpen ? 'rotate-180' : ''} />
                  </button>
                  <button
                    type="button"
                    data-testid="reader-autoread-toggle"
                    aria-pressed={autoRead}
                    disabled={isPdf}
                    onClick={() => setAutoRead(v => !v)}
                    className={`h-9 px-3 rounded-full text-[12px] cursor-pointer border transition-colors disabled:opacity-40 ${
                      autoRead
                        ? 'border-[#B5322A] text-[#B5322A] bg-[var(--folio-accent-soft)] font-medium'
                        : 'border-[var(--folio-border-strong)] text-[var(--folio-ink)]'
                    }`}
                  >
                    {autoRead ? '暂停自动阅读' : '开启自动阅读 ▷'}
                  </button>
                </div>
                {autoRead && (
                  <div className="flex items-center gap-3 px-1">
                    <span className="text-[11px] text-[var(--folio-muted)] shrink-0 tabular-nums">速度 {autoReadSpeed}</span>
                    <input
                      type="range"
                      min={10}
                      max={200}
                      step={5}
                      value={autoReadSpeed}
                      aria-label="自动阅读速度"
                      data-testid="reader-autoread-speed"
                      onChange={e => void updateSettings({ autoReadSpeed: Number(e.target.value) })}
                      className="flex-1 min-w-0 accent-[#B5322A] cursor-pointer"
                    />
                  </div>
                )}

                {spacingSubPanelOpen && (
                  <div
                    data-testid="reader-spacing-panel"
                    className="rounded-lg bg-[var(--folio-elevated)] p-3 space-y-2.5 text-[12px]"
                  >
                    <label className="flex items-center gap-3 text-[var(--folio-ink-soft)]">
                      <span className="w-14 shrink-0">行距</span>
                      <input
                        type="range"
                        min={1.5}
                        max={2.2}
                        step={0.05}
                        value={settings.lineHeight}
                        aria-label="行距"
                        onChange={e => void updateSettings({ lineHeight: Number(e.target.value) })}
                        className="flex-1 min-w-0 accent-[#B5322A]"
                      />
                      <span className="w-8 text-right tabular-nums">{settings.lineHeight.toFixed(2)}</span>
                    </label>
                    <label className="flex items-center gap-3 text-[var(--folio-ink-soft)]">
                      <span className="w-14 shrink-0">段间距</span>
                      <input
                        type="range"
                        min={4}
                        max={32}
                        step={1}
                        value={settings.paragraphSpacing}
                        aria-label="段间距"
                        onChange={e => void updateSettings({ paragraphSpacing: Number(e.target.value) })}
                        className="flex-1 min-w-0 accent-[#B5322A]"
                      />
                      <span className="w-8 text-right tabular-nums">{settings.paragraphSpacing}px</span>
                    </label>
                    <label className="flex items-center gap-3 text-[var(--folio-ink-soft)]">
                      <span className="w-14 shrink-0">页边距</span>
                      <input
                        type="range"
                        min={8}
                        max={64}
                        step={2}
                        value={marginSetting}
                        aria-label="页边距"
                        onChange={e => void updateSettings({ pageMargin: Number(e.target.value) })}
                        className="flex-1 min-w-0 accent-[#B5322A]"
                      />
                      <span className="w-8 text-right tabular-nums">{marginSetting}px</span>
                    </label>
                    <div className="flex items-center gap-2 text-[var(--folio-ink-soft)]">
                      <span className="w-14 shrink-0">版式</span>
                      <div className="grid grid-cols-3 gap-2 flex-1 min-w-0">
                        {([
                          { id: 'scroll' as ReaderLayout, label: zh ? '滚动' : 'Scroll' },
                          { id: 'paginated' as ReaderLayout, label: zh ? '翻页' : 'Paged' },
                          { id: 'vertical' as ReaderLayout, label: zh ? '竖排' : 'Vertical' },
                        ]).map(item => {
                          const active = !isPdf && layout === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              disabled={isPdf}
                              aria-pressed={active}
                              onClick={() => switchLayout(item.id)}
                              className={`h-7 rounded-full text-[11px] border cursor-pointer disabled:opacity-40 ${
                                active
                                  ? 'border-[#B5322A] text-[#B5322A] bg-[var(--folio-surface)] font-medium'
                                  : 'border-[var(--folio-border)] text-[var(--folio-ink-soft)]'
                              }`}
                            >
                              {item.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                      <button
                        type="button"
                        data-testid="reader-indent-toggle"
                        aria-pressed={firstLineIndent}
                        onClick={() => void updateSettings({ firstLineIndent: !firstLineIndent })}
                        className={`h-8 px-3 rounded-full text-[12px] border cursor-pointer ${
                          firstLineIndent
                            ? 'border-[#B5322A]/50 text-[#B5322A] bg-[var(--folio-surface)]'
                            : 'border-[var(--folio-border-strong)] text-[var(--folio-muted)]'
                        }`}
                      >
                        首行缩进 2em {firstLineIndent ? '开' : '关'}
                      </button>
                      <button
                        type="button"
                        data-testid="reader-orientation-toggle"
                        aria-pressed={vertical}
                        onClick={toggleVertical}
                        className={`h-8 px-3 rounded-full text-[12px] border cursor-pointer ${
                          vertical
                            ? 'border-[#B5322A]/50 text-[#B5322A] bg-[var(--folio-surface)]'
                            : 'border-[var(--folio-border-strong)] text-[var(--folio-ink-soft)]'
                        }`}
                      >
                        竖排 / 横排
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* E3: In-Book 3-Tab Drawer (详情 / 目录 / 笔记) */}
      {!isPdf && bookDrawerOpen && (
        <>
          <div
            data-testid="reader-toc-backdrop"
            className="fixed inset-0 z-30 bg-[var(--folio-backdrop)]"
            onClick={() => setBookDrawerOpen(false)}
          />
          <aside
            data-testid="reader-book-drawer"
            aria-label={zh ? '书籍抽屉' : 'Book drawer'}
            className="fixed inset-y-0 right-0 z-40 w-[min(88vw,360px)] max-w-[88vw] flex flex-col min-h-0 border-l border-[var(--folio-border-strong)] shadow-[var(--folio-shadow-lg)] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
            style={{ backgroundColor: 'var(--folio-surface)', color: 'var(--folio-ink)' }}
          >
            {/* Drawer header: cover + title + author + 搜全文 */}
            <div className="shrink-0 p-3.5 pb-3 flex items-center gap-3 border-b border-[var(--folio-border)]">
              <BookCover book={activeBook} size="sm" className="!w-11 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-folio-serif text-[14px] font-semibold leading-[1.4] line-clamp-2">{activeBook.title}</p>
                <p className="text-[11px] text-[var(--folio-muted)] truncate mt-0.5">{activeBook.authors.join(' · ') || activeBook.copyright.label}</p>
              </div>
              <button
                type="button"
                data-testid="reader-fullsearch-btn"
                onClick={() => setFullSearchOpen(true)}
                className="shrink-0 h-8 px-2.5 rounded-full text-[11px] border border-[var(--folio-border-strong)] text-[var(--folio-ink-soft)] hover:text-[var(--folio-accent)] hover:border-[var(--folio-accent)] inline-flex items-center gap-1 cursor-pointer"
              >
                <Search size={12} />搜全文
              </button>
              <button
                type="button"
                aria-label={t(locale, 'close')}
                onClick={() => setBookDrawerOpen(false)}
                className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-[var(--folio-faint)] hover:text-[var(--folio-ink)] cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>

            {/* 3 Tabs */}
            <div className="shrink-0 h-11 flex items-center gap-1 px-3 border-b border-[var(--folio-border)]">
              {([
                { id: 'detail' as BookTab, label: '详情', testId: 'reader-booktab-detail' },
                { id: 'toc' as BookTab, label: '目录', testId: 'reader-booktab-toc' },
                { id: 'notes' as BookTab, label: '笔记', testId: 'reader-booktab-notes' },
              ]).map(tab => {
                const active = drawerTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={tab.testId}
                    aria-pressed={active}
                    onClick={() => setDrawerTab(tab.id)}
                    className={`flex-1 h-11 text-[13px] font-folio-serif relative cursor-pointer ${
                      active ? 'text-[#B5322A] font-semibold' : 'text-[var(--folio-muted)]'
                    }`}
                  >
                    {tab.label}
                    {active && <span aria-hidden className="absolute bottom-0 left-4 right-4 h-[2px] bg-[#B5322A] rounded-full" />}
                  </button>
                );
              })}
            </div>

            {/* Tab body */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
              {drawerTab === 'detail' && (
                <div data-testid="reader-booktab-detail-panel" className="p-4 space-y-4 text-[13px] leading-[1.75]">
                  <div>
                    <h3 className="text-[12px] font-semibold text-[var(--folio-muted)] mb-1.5">内容简介</h3>
                    <p className="font-folio-serif text-[13.5px] text-[var(--folio-ink-soft)] whitespace-pre-line break-words">
                      {activeBook.description ? stripSimpleHtml(activeBook.description) : '本书暂无简介。'}
                    </p>
                  </div>
                  <div className="space-y-1.5 text-[12px] text-[var(--folio-muted)]">
                    {activeBook.era && <p>时代：{activeBook.era}</p>}
                    {activeBook.language && <p>语言：{activeBook.language}</p>}
                    <p>版权状态：{LICENSE_META[activeBook.copyright.tier]?.labelZh ?? activeBook.copyright.label} · {activeBook.copyright.licenseName}</p>
                  </div>
                  {((activeBook.subjects && activeBook.subjects.length > 0) || activeBook.era) && (
                    <div>
                      <h3 className="text-[12px] font-semibold text-[var(--folio-muted)] mb-2">分类与主题</h3>
                      <div className="flex flex-wrap gap-2">
                        {activeBook.era && (
                          <span className="px-2.5 py-1 rounded-full text-[11px] bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]">{activeBook.era}</span>
                        )}
                        {(activeBook.subjects ?? []).slice(0, 16).map(subject => (
                          <span key={subject} className="px-2.5 py-1 rounded-full text-[11px] bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]">
                            {subject}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {drawerTab === 'toc' && (
                <div data-testid="reader-booktab-toc-panel" className="flex flex-col min-h-full">
                  <div className="px-3.5 pt-3 pb-2 flex flex-col gap-2 text-[12px] text-[var(--folio-muted)] sticky top-0 z-10 bg-[var(--folio-surface)]">
                    <div className="flex items-center justify-between">
                      <span className="tabular-nums">共 {totalChapters} 章 · 阅读进度 {formatPercent(currentPercent)}</span>
                      <button
                        type="button"
                        data-testid="reader-toc-order-toggle"
                        onClick={() => setTocReversed(v => !v)}
                        className="h-7 px-2.5 rounded-full border border-[var(--folio-border-strong)] text-[11px] text-[var(--folio-ink-soft)] hover:text-[#B5322A] cursor-pointer"
                      >
                        {tocReversed ? '倒序' : '正序'} / {tocReversed ? '正序' : '倒序'}
                      </button>
                    </div>
                    {activeBook.source === 'custom_rule' && (loadedContent.chapters.some(c => c.loaded === false) || bookDownloadProgress?.bookId === activeBook.id) && (
                      <div className="flex items-center justify-between gap-2 py-1 px-2 rounded-sm bg-[var(--folio-bg)] border border-[var(--folio-border)]">
                        {bookDownloadProgress?.bookId === activeBook.id ? (
                          <>
                            <span className="text-[11px] tabular-nums text-[var(--folio-ink-soft)]">
                              正在缓存全本 {bookDownloadProgress.loaded} / {bookDownloadProgress.total} 章
                            </span>
                            <button
                              type="button"
                              data-testid="reader-toc-cancel-download"
                              onClick={() => void cancelFullBookDownload()}
                              className="h-6 px-2 rounded-full border border-[var(--folio-border-strong)] text-[11px] text-[#B5322A] cursor-pointer"
                            >
                              暂停
                            </button>
                          </>
                        ) : (
                          <>
                            <span className="text-[11px] tabular-nums">
                              已缓存 {loadedContent.chapters.filter(c => c.loaded !== false).length} / {totalChapters} 章
                            </span>
                            <button
                              type="button"
                              data-testid="reader-toc-download-all"
                              onClick={() => void downloadFullBook()}
                              className="h-6 px-2.5 rounded-full border border-[#B5322A]/50 text-[11px] text-[#B5322A] hover:bg-[var(--folio-accent-soft)] cursor-pointer"
                            >
                              {loadedContent.chapters.some(c => c.loaded !== false) && loadedContent.chapters.some(c => c.loaded === false) ? '继续缓存' : '全本缓存'}
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="px-2 pb-3 flex flex-col gap-0.5">
                    {displayTocGroups.map(group => {
                      if (group.label === null) return group.items.map(item => renderChapterRow(item));
                      const expanded = group.key in volumeExpandedOverrides
                        ? volumeExpandedOverrides[group.key]
                        : (activeVolumeKey ? group.key === activeVolumeKey : true);
                      return (
                        <div key={group.key} className="mb-1">
                          <button
                            type="button"
                            aria-expanded={expanded}
                            onClick={() => setVolumeExpandedOverrides(prev => ({ ...prev, [group.key]: !expanded }))}
                            className="w-full px-3 py-2 rounded-sm flex items-center gap-1.5 text-left text-[12px] font-folio-serif font-semibold text-[var(--folio-ink)] hover:bg-[var(--folio-elevated)] cursor-pointer"
                          >
                            <span aria-hidden className="text-[12px] text-[var(--folio-muted)] w-3 shrink-0">{expanded ? '▾' : '>'}</span>
                            <span className="flex-1 min-w-0 truncate">{group.label}</span>
                            <span className="text-[10px] font-normal text-[var(--folio-faint)] tabular-nums">{group.items.length}</span>
                          </button>
                          {expanded && group.items.map(item => renderChapterRow(item))}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {drawerTab === 'notes' && (
                <div data-testid="reader-booktab-notes-panel" className="p-3 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div data-testid="reader-notes-filters" className="flex items-center gap-1 flex-wrap">
                      {([
                        { id: 'all' as NotesFilter, label: '全部' },
                        { id: 'note' as NotesFilter, label: '笔记' },
                        { id: 'bookmark' as NotesFilter, label: '书签' },
                        { id: 'highlight' as NotesFilter, label: '划线' },
                      ]).map(f => {
                        const active = notesFilter === f.id;
                        return (
                          <button
                            key={f.id}
                            type="button"
                            data-testid={`reader-notes-filter-${f.id}`}
                            aria-pressed={active}
                            onClick={() => setNotesFilter(f.id)}
                            className={`h-7 px-2.5 rounded-full text-[11px] cursor-pointer border ${
                              active
                                ? 'border-[#B5322A] text-[#B5322A] bg-[var(--folio-accent-soft)] font-medium'
                                : 'border-[var(--folio-border)] text-[var(--folio-muted)]'
                            }`}
                          >
                            {f.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="reader-add-bookmark"
                    onClick={() => void handleAddBookmark()}
                    className="w-full h-9 rounded-sm border border-[var(--folio-border-strong)] text-[12px] text-[var(--folio-ink-soft)] hover:text-[#B5322A] hover:border-[#B5322A]/50 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Bookmark size={13} />添加当前页书签
                  </button>

                  {filteredNotes.length === 0 ? (
                    <div className="py-10 px-3 text-center text-[12px] text-[var(--folio-muted)] leading-[1.65]">
                      {bookAnnotations.length === 0 ? '还没有笔记或书签。选中正文文字即可划线或写下随想。' : '该分类下暂无内容。'}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2.5">
                      {filteredNotes.map((note: BookAnnotation) => {
                        const isBookmark = note.kind === 'bookmark';
                        const isNote = note.kind === 'note' || Boolean(note.note);
                        const badge = isBookmark ? '书签' : isNote ? '笔记' : '划线';
                        return (
                          <div
                            key={note.id}
                            className={`p-3 rounded-sm border-l-[3px] cursor-pointer hover:bg-[var(--folio-elevated)] transition-colors ${isBookmark ? 'hl-border-amber' : `hl-border-${note.color}`}`}
                            style={{ backgroundColor: 'var(--folio-bg)' }}
                            onClick={() => {
                              jumpToLocation(Math.max(0, Math.min(totalChapters - 1, note.chapterIndex)), 0);
                              if (window.innerWidth < 768) setBookDrawerOpen(false);
                            }}
                          >
                            <div className="flex items-center justify-between mb-1.5">
                              <span className="text-[10px] px-1.5 py-0.5 rounded-xs bg-[var(--folio-elevated)] text-[var(--folio-muted)]">{badge}</span>
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); void deleteAnnotation(note.id); }}
                                aria-label={t(locale, 'delete')}
                                className="text-[var(--folio-faint)] hover:text-[var(--folio-danger)] p-1 cursor-pointer"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                            {!isBookmark && (
                              <blockquote className="font-folio-serif text-[13px] leading-[1.65] text-[var(--folio-ink)] line-clamp-4">
                                {note.quote}
                              </blockquote>
                            )}
                            {note.note && (
                              <p className="text-[12px] text-[var(--folio-ink-soft)] mt-2 pt-2 leading-[1.55]" style={{ borderTop: '1px solid var(--folio-border)' }}>
                                {note.note}
                              </p>
                            )}
                            <p className="text-[11px] text-[#B5322A] mt-2 truncate">{note.chapterTitle}</p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* TOC bottom chapter progress slider + prev/next */}
            {drawerTab === 'toc' && (
              <div className="shrink-0 px-3.5 pt-2 pb-3 border-t border-[var(--folio-border)] bg-[var(--folio-surface)] space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-[var(--folio-muted)] tabular-nums">
                  <span>章节进度</span>
                  <span>{chapterIndex + 1} / {totalChapters}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, totalChapters - 1)}
                  step={1}
                  value={chapterIndex}
                  aria-label="章节进度"
                  onChange={e => jumpFromToc(Number(e.target.value), 0)}
                  className="w-full accent-[#B5322A] cursor-pointer"
                />
                <div className="flex items-center justify-between pt-0.5">
                  <button
                    type="button"
                    disabled={chapterIndex <= 0}
                    onClick={() => jumpFromToc(chapterIndex - 1, 0)}
                    className="h-8 px-2.5 rounded-sm inline-flex items-center gap-1 text-[12px] text-[var(--folio-ink-soft)] hover:bg-[var(--folio-elevated)] cursor-pointer disabled:opacity-40"
                  >
                    <ChevronLeft size={14} />上一章
                  </button>
                  <button
                    type="button"
                    disabled={chapterIndex >= totalChapters - 1}
                    onClick={() => jumpFromToc(chapterIndex + 1, 0)}
                    className="h-8 px-2.5 rounded-sm inline-flex items-center gap-1 text-[12px] text-[var(--folio-ink-soft)] hover:bg-[var(--folio-elevated)] cursor-pointer disabled:opacity-40"
                  >
                    下一章<ChevronRight size={14} />
                  </button>
                </div>
              </div>
            )}
          </aside>
        </>
      )}

      {/* E3: Local Full-Text Search Page */}
      {!isPdf && fullSearchOpen && (
        <section
          data-testid="reader-fullsearch-page"
          aria-label="书内全文搜索"
          className="fixed inset-0 z-50 flex flex-col min-w-0"
          style={{ backgroundColor: 'var(--folio-bg)', color: 'var(--folio-ink)' }}
        >
          <div className="shrink-0 pt-[env(safe-area-inset-top)] border-b border-[var(--folio-border)] bg-[var(--folio-surface)]">
            <form
              role="search"
              onSubmit={e => { e.preventDefault(); commitSearchTerm(fullSearchQuery); }}
              className="min-h-12 h-12 px-2.5 md:px-4 flex items-center gap-2"
            >
              <button
                type="button"
                data-testid="reader-fullsearch-back"
                aria-label="返回阅读"
                onClick={() => setFullSearchOpen(false)}
                className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-[var(--folio-ink-soft)] hover:bg-[var(--folio-elevated)] cursor-pointer"
              >
                <ChevronLeft size={20} />
              </button>
              <div className="flex-1 min-w-0 h-9 rounded-full bg-[var(--folio-elevated)] flex items-center px-3 gap-2">
                <Search size={14} className="shrink-0 text-[var(--folio-muted)]" />
                <input
                  ref={searchInputRef}
                  type="text"
                  data-testid="reader-fullsearch-input"
                  value={fullSearchQuery}
                  onChange={e => setFullSearchQuery(e.target.value)}
                  placeholder="搜索全文中的句子、章节、角色名"
                  aria-label="搜索全文中的句子、章节、角色名"
                  className="flex-1 min-w-0 bg-transparent outline-none text-[14px] text-[var(--folio-ink)] placeholder:text-[var(--folio-muted)]"
                />
                {fullSearchQuery && (
                  <button
                    type="button"
                    aria-label="清空输入"
                    onClick={() => setFullSearchQuery('')}
                    className="shrink-0 text-[var(--folio-muted)] hover:text-[var(--folio-ink)] cursor-pointer p-1"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            </form>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-4 md:px-8 md:py-5">
            {!fullSearchQuery.trim() ? (
              <div className="max-w-2xl mx-auto">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-[13px] font-semibold text-[var(--folio-muted)]">本书搜索历史</h2>
                  <button
                    type="button"
                    aria-label="清空搜索历史"
                    title="清空搜索历史"
                    onClick={clearSearchHistory}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--folio-muted)] hover:text-[var(--folio-danger)] hover:bg-[var(--folio-elevated)] cursor-pointer"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
                {searchHistory.length === 0 ? (
                  <p className="text-[12px] text-[var(--folio-faint)] py-8 text-center">暂无本地搜索记录</p>
                ) : (
                  <div className="grid grid-cols-2 gap-2 md:gap-2.5" data-testid="reader-fullsearch-history">
                    {searchHistory.map(term => (
                      <button
                        key={term}
                        type="button"
                        onClick={() => { setFullSearchQuery(term); commitSearchTerm(term); }}
                        className="min-w-0 h-9 px-3 rounded-full bg-[var(--folio-surface)] border border-[var(--folio-border)] text-[12px] text-[var(--folio-ink-soft)] text-left truncate hover:border-[var(--folio-accent)]/40 cursor-pointer"
                      >
                        {term}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="max-w-2xl mx-auto space-y-4">
                <p className="text-[12px] text-[var(--folio-muted)] tabular-nums">
                  {fullSearchGroups.length > 0
                    ? `在 ${fullSearchGroups.length} 个章节中找到 ${fullSearchGroups.reduce((sum, g) => sum + g.totalInChapter, 0)} 处匹配`
                    : '未在本书已加载章节中找到相关内容'}
                </p>
                {fullSearchGroups.map(group => (
                  <div key={group.chapterIndex} className="space-y-2">
                    <button
                      type="button"
                      onClick={() => jumpFromSearchResult(group.chapterIndex, 0)}
                      className="w-full flex items-baseline justify-between gap-2 px-1 text-left cursor-pointer hover:text-[#B5322A]"
                    >
                      <h3 className="font-folio-serif text-[14px] font-semibold text-[var(--folio-ink)] truncate">{group.chapterTitle}</h3>
                      <span className="text-[11px] text-[var(--folio-faint)] tabular-nums shrink-0">
                        {group.totalInChapter > 0 ? `${group.totalInChapter} 处` : '章节匹配'}
                      </span>
                    </button>
                    <div className="space-y-1.5">
                      {group.hits.map((hit, i) => (
                        <button
                          key={`${group.chapterIndex}-${i}-${hit.offset}`}
                          type="button"
                          onClick={() => jumpFromSearchResult(group.chapterIndex, hit.offset)}
                          className="w-full text-left p-3 rounded-md bg-[var(--folio-surface)] border border-[var(--folio-border)] hover:border-[var(--folio-accent)]/35 cursor-pointer transition-colors"
                        >
                          <p className="font-folio-serif text-[13px] leading-[1.65] text-[var(--folio-ink-soft)]">
                            {hit.before}
                            <mark
                              className="rounded-xs px-0.5 font-semibold"
                              style={{ backgroundColor: 'var(--folio-accent-soft)', color: 'var(--folio-accent)' }}
                            >
                              {hit.match}
                            </mark>
                            {hit.after}
                          </p>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Text Selection Floating Highlight Toolbar */}
      {selectionBar && (
        <div
          ref={selectionBarRef}
          className="fixed z-50 -translate-x-1/2 -translate-y-full rounded-sm p-2 max-w-[calc(100vw-20px)] animate-folio-modal-in"
          style={{
            left: `${selectionBar.x}px`,
            top: `${selectionBar.y}px`,
            backgroundColor: 'var(--folio-surface)',
            border: '1px solid var(--folio-border-strong)',
            boxShadow: 'var(--folio-shadow-lg)',
          }}
        >
          {!selectionBar.showNoteInput ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {HIGHLIGHT_COLORS.map(color => (
                <button
                  key={color}
                  type="button"
                  onClick={() => void handleSaveHighlight(color)}
                  aria-label={`${t(settings.locale, 'highlight')} · ${formatHighlightLabel(color, settings.locale)}`}
                  title={`${t(settings.locale, 'highlight')} · ${formatHighlightLabel(color, settings.locale)}`}
                  className={`w-6 h-6 max-md:w-7 max-md:h-7 shrink-0 rounded-full cursor-pointer transition-transform hover:scale-115 hl-dot-${color}`}
                  style={{ boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.12)' }}
                />
              ))}
              <div className="w-px h-4 mx-1 shrink-0" style={{ backgroundColor: 'var(--folio-border)' }} />
              <button
                type="button"
                onClick={() => setSelectionBar(curr => curr ? { ...curr, showNoteInput: true } : null)}
                className="h-7 max-md:h-9 px-2 rounded-sm text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]"
              >
                <MessageSquarePlus size={13} />
                {t(settings.locale, 'addNote')}
              </button>
              <button
                type="button"
                onClick={() => void handleCopySelection()}
                className="h-7 max-md:h-9 px-2 rounded-sm text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]"
              >
                <Copy size={13} />
                {t(settings.locale, 'copyQuote')}
              </button>
            </div>
          ) : (
            <div className="w-72 max-w-full flex flex-col gap-2 p-1">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  {HIGHLIGHT_COLORS.map(color => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setSelectionBar(curr => curr ? { ...curr, selectedColor: color } : null)}
                      aria-label={formatHighlightLabel(color, settings.locale)}
                      className={`w-5 h-5 max-md:w-7 max-md:h-7 rounded-full cursor-pointer hl-dot-${color}`}
                      style={{
                        outline: selectionBar.selectedColor === color ? '2px solid var(--folio-ink)' : undefined,
                        outlineOffset: '1px',
                      }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectionBar(null)}
                  aria-label={t(locale, 'close')}
                  className="text-[var(--folio-faint)] hover:text-[var(--folio-ink)] cursor-pointer max-md:w-9 max-md:h-9 max-md:flex max-md:items-center max-md:justify-center"
                >
                  <X size={13} />
                </button>
              </div>
              <textarea
                autoFocus
                rows={3}
                value={selectionBar.noteDraft}
                onChange={e => setSelectionBar(curr => curr ? { ...curr, noteDraft: e.target.value } : null)}
                placeholder={zh ? '记下此刻随想…' : 'Write a margin note…'}
                className="w-full rounded-sm p-2 text-[12px] max-md:text-[16px] resize-none"
                style={{
                  backgroundColor: 'var(--folio-elevated)',
                  color: 'var(--folio-ink)',
                  border: '1px solid var(--folio-border)',
                }}
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectionBar(null)}
                  className="h-7 max-md:h-10 px-2.5 rounded-sm text-[12px] cursor-pointer text-[var(--folio-muted)] hover:bg-[var(--folio-elevated)]"
                >
                  {t(locale, 'cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveHighlight(selectionBar.selectedColor, selectionBar.noteDraft)}
                  className="h-7 max-md:h-10 px-3 rounded-sm text-[12px] font-medium cursor-pointer"
                  style={{ backgroundColor: 'var(--folio-accent)', color: 'var(--folio-accent-ink)' }}
                >
                  {t(locale, 'save')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
