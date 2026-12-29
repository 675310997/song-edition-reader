import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  List,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  Type,
  Volume2,
  X,
  MessageSquarePlus,
} from 'lucide-react';
import { SOURCE_META } from '../../shared/constants';
import { t } from '../../shared/i18n';
import type {
  BookAnnotation,
  HighlightColor,
  ReaderFont,
  ReaderTheme,
} from '../../shared/types';
import {
  copyTextToClipboard,
  formatHighlightLabel,
} from '../lib/api';
import { useAppStore } from '../store/useAppStore';
import { BookCover } from './BookCover';
import { PdfCanvasViewer } from './PdfCanvasViewer';

type DrawerTab = 'toc' | 'search' | 'notes';

interface SelectionToolbarState {
  quote: string;
  x: number;
  y: number;
  showNoteInput: boolean;
  noteDraft: string;
  selectedColor: HighlightColor;
}

interface SearchHit {
  chapterIndex: number;
  chapterTitle: string;
  snippetBefore: string;
  match: string;
  snippetAfter: string;
}

const HIGHLIGHT_COLORS: HighlightColor[] = ['amber', 'sage', 'rose', 'sky'];

const FONT_OPTIONS: Array<{ id: ReaderFont; labelZh: string; labelEn: string; cls: string }> = [
  { id: 'serif', labelZh: '衬线宋体', labelEn: 'Serif', cls: 'font-folio-serif' },
  { id: 'sans', labelZh: '现代黑体', labelEn: 'Sans', cls: 'font-folio-sans' },
  { id: 'kai', labelZh: '温润楷体', labelEn: 'Kai', cls: 'font-folio-kai' },
  { id: 'mono', labelZh: '等宽代码', labelEn: 'Mono', cls: 'font-folio-mono' },
];

const THEME_OPTIONS: Array<{ id: ReaderTheme; bg: string; ink: string; accent: string; labelZh: string; labelEn: string }> = [
  { id: 'paper', bg: '#FAF8F3', ink: '#1F1D1A', accent: '#8B4513', labelZh: '宣纸', labelEn: 'Paper' },
  { id: 'sepia', bg: '#F2E7D3', ink: '#33271B', accent: '#7D4E24', labelZh: '古籍', labelEn: 'Sepia' },
  { id: 'sage', bg: '#ECF1EB', ink: '#1E2B24', accent: '#2D6A4F', labelZh: '竹青', labelEn: 'Sage' },
  { id: 'midnight', bg: '#141518', ink: '#E4E0D8', accent: '#D4A373', labelZh: '墨韵', labelEn: 'Midnight' },
];

const TTS_RATES = [0.8, 1.0, 1.25, 1.5, 1.75];

function fontClassFor(font: ReaderFont): string {
  switch (font) {
    case 'sans':
      return 'font-folio-sans';
    case 'kai':
      return 'font-folio-kai';
    case 'mono':
      return 'font-folio-mono';
    case 'serif':
    default:
      return 'font-folio-serif';
  }
}

export const ReaderView: React.FC = () => {
  const {
    readerState,
    readerTargetChapter,
    clearReaderTargetChapter,
    closeReader,
    retryOpenBook,
    settings,
    updateSettings,
    libraryMap,
    toggleShelf,
    annotations,
    saveAnnotation,
    deleteAnnotation,
    saveProgress,
    openExternal,
    addToast,
  } = useAppStore();

  const [chapterIndex, setChapterIndex] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('toc');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const [zenToolbarVisible, setZenToolbarVisible] = useState(false);

  // In-book search
  const [inBookQuery, setInBookQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Scroll & pagination tracking
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const proseRef = useRef<HTMLDivElement>(null);
  const paginatedViewportRef = useRef<HTMLDivElement>(null);
  const paginatedContentRef = useRef<HTMLDivElement>(null);
  const [scrollFraction, setScrollFraction] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [pageStepPx, setPageStepPx] = useState(720);
  const [spreadColWidth, setSpreadColWidth] = useState<number>(360);

  // PDF progress echo
  const [pdfPageState, setPdfPageState] = useState<{ page: number; total: number }>({
    page: 1,
    total: 0,
  });

  // Selection floating toolbar
  const [selectionBar, setSelectionBar] = useState<SelectionToolbarState | null>(null);
  const selectionBarRef = useRef<HTMLDivElement>(null);

  // TTS state
  const [ttsState, setTtsState] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [ttsMenuOpen, setTtsMenuOpen] = useState(false);

  // Reading timer (minutesReadDelta)
  const openedAtRef = useRef<number>(Date.now());
  const lastMinuteSyncRef = useRef<number>(Date.now());

  const activeBook = readerState.kind === 'idle' ? null : readerState.book;
  const loadedContent = readerState.kind === 'ready' ? readerState.content : null;
  const activeChapter =
    loadedContent && loadedContent.format === 'chapters'
      ? loadedContent.chapters[Math.min(chapterIndex, Math.max(0, loadedContent.chapters.length - 1))]
      : null;

  const isSaved = activeBook ? libraryMap.has(activeBook.id) : false;

  const bookAnnotations = useMemo(() => {
    if (!activeBook) return [];
    return annotations.filter((a) => a.bookId === activeBook.id);
  }, [annotations, activeBook]);

  // Initialize chapter from targetChapter or saved progress
  useEffect(() => {
    if (!loadedContent || !activeBook) return;
    openedAtRef.current = Date.now();
    lastMinuteSyncRef.current = Date.now();

    if (loadedContent.format === 'chapters') {
      const savedEntry = libraryMap.get(activeBook.id);
      const initial =
        readerTargetChapter !== null
          ? readerTargetChapter
          : savedEntry?.progress.chapterIndex ?? 0;
      const clamped = Math.min(Math.max(0, initial), Math.max(0, loadedContent.chapters.length - 1));
      setChapterIndex(clamped);
      setPageIndex(0);
      setScrollFraction(savedEntry && readerTargetChapter === null ? savedEntry.progress.scrollFraction : 0);
      if (readerTargetChapter !== null) {
        clearReaderTargetChapter();
      }
      requestAnimationFrame(() => {
        scrollContainerRef.current?.scrollTo({ top: 0 });
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedContent?.bookId]);

  // Jump to chapter if readerTargetChapter arrives while already reading same book
  useEffect(() => {
    if (!loadedContent || loadedContent.format !== 'chapters' || readerTargetChapter === null) return;
    const clamped = Math.min(Math.max(0, readerTargetChapter), Math.max(0, loadedContent.chapters.length - 1));
    setChapterIndex(clamped);
    setPageIndex(0);
    setScrollFraction(0);
    clearReaderTargetChapter();
    scrollContainerRef.current?.scrollTo({ top: 0 });
  }, [readerTargetChapter, loadedContent, clearReaderTargetChapter]);

  // Cancel TTS on chapter change or unmount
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

  // Recalculate pagination column metrics
  const measurePagination = useCallback(() => {
    if (settings.layout !== 'paginated') return;
    const viewport = paginatedViewportRef.current;
    const content = paginatedContentRef.current;
    if (!viewport || !content) return;

    const gap = 56;
    const w = viewport.clientWidth;
    if (w <= 0) return;

    const cols = w >= 760 ? 2 : 1;
    const colW = Math.max(240, Math.floor((w - gap * (cols - 1)) / cols));
    setSpreadColWidth(colW);

    const step = w + gap;
    setPageStepPx(step);

    // Measure after applying column width on next frame
    requestAnimationFrame(() => {
      const currentContent = paginatedContentRef.current;
      if (!currentContent) return;
      const totalScrollWidth = currentContent.scrollWidth;
      const estimated = Math.max(1, Math.ceil((totalScrollWidth - 6) / step));
      setPageCount(estimated);
      setPageIndex((curr) => Math.min(curr, estimated - 1));
    });
  }, [settings.layout]);

  useEffect(() => {
    if (settings.layout !== 'paginated') return;
    const raf = requestAnimationFrame(() => measurePagination());
    const timer = window.setTimeout(measurePagination, 180);
    window.addEventListener('resize', measurePagination);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      window.removeEventListener('resize', measurePagination);
    };
  }, [
    settings.layout,
    settings.fontSize,
    settings.lineHeight,
    settings.font,
    settings.paragraphSpacing,
    settings.maxWidth,
    chapterIndex,
    drawerOpen,
    zenMode,
    activeChapter?.id,
    measurePagination,
  ]);

  // Compute overall progress percentage & remaining reading time
  const totalChapters = loadedContent?.chapters.length ?? 0;
  const currentPercent = useMemo(() => {
    if (!loadedContent) return 0;
    if (loadedContent.format === 'pdf') {
      return pdfPageState.total > 0
        ? Math.round((pdfPageState.page / pdfPageState.total) * 100)
        : 0;
    }
    if (totalChapters === 0) return 0;
    const withinChapter =
      settings.layout === 'paginated'
        ? pageCount > 1
          ? (pageIndex + 1) / pageCount
          : 1
        : scrollFraction;
    const overall = (chapterIndex + withinChapter) / totalChapters;
    return Math.min(100, Math.max(0, Math.round(overall * 100)));
  }, [
    loadedContent,
    pdfPageState,
    totalChapters,
    chapterIndex,
    settings.layout,
    pageIndex,
    pageCount,
    scrollFraction,
  ]);

  const remainingMinutes = useMemo(() => {
    if (!loadedContent || loadedContent.format !== 'chapters') return 0;
    const wordsPerMin = loadedContent.language.startsWith('zh') ? 420 : 250;
    const readRatio = currentPercent / 100;
    const remainingWords = Math.max(0, loadedContent.totalWords * (1 - readRatio));
    return Math.max(1, Math.ceil(remainingWords / wordsPerMin));
  }, [loadedContent, currentPercent]);

  // Debounced progress saving for chapters mode
  useEffect(() => {
    if (!activeBook || !loadedContent || loadedContent.format !== 'chapters') return;
    const timer = window.setTimeout(() => {
      const now = Date.now();
      const elapsedMin = Math.floor((now - lastMinuteSyncRef.current) / 60000);
      if (elapsedMin > 0) {
        lastMinuteSyncRef.current = now;
      }
      const fraction =
        settings.layout === 'paginated'
          ? pageCount > 1
            ? pageIndex / (pageCount - 1)
            : 0
          : scrollFraction;
      void saveProgress({
        bookId: activeBook.id,
        chapterIndex,
        scrollFraction: fraction,
        percent: currentPercent,
        minutesReadDelta: elapsedMin > 0 ? elapsedMin : undefined,
        updatedAt: new Date().toISOString(),
      });
    }, 650);
    return () => window.clearTimeout(timer);
  }, [
    activeBook,
    loadedContent,
    chapterIndex,
    scrollFraction,
    pageIndex,
    pageCount,
    currentPercent,
    settings.layout,
    saveProgress,
  ]);

  // Scroll listener
  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    if (max <= 0) {
      setScrollFraction(1);
    } else {
      setScrollFraction(Math.min(1, Math.max(0, el.scrollTop / max)));
    }
  }, []);

  // Chapter navigation
  const goToChapter = useCallback((idx: number) => {
    if (!loadedContent || loadedContent.format !== 'chapters') return;
    const clamped = Math.min(Math.max(0, idx), loadedContent.chapters.length - 1);
    setChapterIndex(clamped);
    setPageIndex(0);
    setScrollFraction(0);
    scrollContainerRef.current?.scrollTo({ top: 0 });
  }, [loadedContent]);

  const stepPage = useCallback(
    (dir: -1 | 1) => {
      if (dir > 0) {
        if (pageIndex < pageCount - 1) {
          setPageIndex((p) => p + 1);
        } else if (chapterIndex < totalChapters - 1) {
          goToChapter(chapterIndex + 1);
        }
      } else {
        if (pageIndex > 0) {
          setPageIndex((p) => p - 1);
        } else if (chapterIndex > 0) {
          goToChapter(chapterIndex - 1);
        }
      }
    },
    [pageIndex, pageCount, chapterIndex, totalChapters, goToChapter],
  );

  // Reader keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setDrawerTab('toc');
        setDrawerOpen((open) => (drawerTab === 'toc' ? !open : true));
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        if (loadedContent?.format === 'chapters') {
          e.preventDefault();
          setDrawerTab('search');
          setDrawerOpen(true);
          window.setTimeout(() => searchInputRef.current?.focus(), 60);
        }
        return;
      }

      if (e.key === 'F11') {
        e.preventDefault();
        setZenMode((z) => !z);
        setSettingsOpen(false);
        setTtsMenuOpen(false);
        return;
      }

      if (e.key === 'Escape') {
        if (selectionBar) {
          setSelectionBar(null);
          return;
        }
        if (settingsOpen) {
          setSettingsOpen(false);
          return;
        }
        if (ttsMenuOpen) {
          setTtsMenuOpen(false);
          return;
        }
        if (drawerOpen) {
          setDrawerOpen(false);
          return;
        }
        if (zenMode) {
          setZenMode(false);
          return;
        }
        return;
      }

      if (!inInput && loadedContent?.format === 'chapters' && settings.layout === 'paginated') {
        if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
          e.preventDefault();
          stepPage(1);
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          stepPage(-1);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    drawerOpen,
    drawerTab,
    loadedContent,
    selectionBar,
    settings.layout,
    settingsOpen,
    stepPage,
    ttsMenuOpen,
    zenMode,
  ]);

  // Text selection listener for floating highlight toolbar
  const handleTextSelection = useCallback(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      return;
    }
    const text = sel.toString().trim();
    if (!text || text.length < 2) {
      return;
    }
    const proseEl = proseRef.current;
    if (!proseEl) return;
    const anchor = sel.anchorNode;
    const focus = sel.focusNode;
    if (
      (!anchor || !proseEl.contains(anchor)) &&
      (!focus || !proseEl.contains(focus))
    ) {
      return;
    }

    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;

    const x = Math.min(window.innerWidth - 180, Math.max(180, rect.left + rect.width / 2));
    const y = Math.max(76, rect.top - 12);

    setSelectionBar({
      quote: text.slice(0, 1200),
      x,
      y,
      showNoteInput: false,
      noteDraft: '',
      selectedColor: 'amber',
    });
  }, []);

  // Close selection toolbar when clicking outside
  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (
        selectionBar &&
        selectionBarRef.current &&
        !selectionBarRef.current.contains(e.target as Node)
      ) {
        setSelectionBar(null);
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    return () => window.removeEventListener('mousedown', onMouseDown);
  }, [selectionBar]);

  const handleSaveHighlight = async (color: HighlightColor, note?: string) => {
    if (!selectionBar || !activeBook || !activeChapter) return;
    const saved = await saveAnnotation({
      bookId: activeBook.id,
      bookTitle: activeBook.title,
      bookAuthor: activeBook.authors.join(', '),
      chapterIndex: activeChapter.index,
      chapterTitle: activeChapter.title,
      quote: selectionBar.quote,
      note: note?.trim() ? note.trim() : undefined,
      color,
    });
    if (saved) {
      addToast(
        settings.locale === 'zh' ? '已保存高亮摘录' : 'Highlight saved',
        'success',
      );
      window.getSelection()?.removeAllRanges();
      setSelectionBar(null);
    }
  };

  const handleCopySelection = async () => {
    if (!selectionBar || !activeBook) return;
    const authorPart = activeBook.authors.length ? `, ${activeBook.authors.join(', ')}` : '';
    const citation = `"${selectionBar.quote}" — ${activeBook.title}${authorPart}`;
    const ok = await copyTextToClipboard(citation);
    if (ok) {
      addToast(t(settings.locale, 'copySuccess'), 'success');
    }
    setSelectionBar(null);
    window.getSelection()?.removeAllRanges();
  };

  // In-book search across ALL chapters
  const searchHits = useMemo<SearchHit[]>(() => {
    if (!loadedContent || loadedContent.format !== 'chapters') return [];
    const q = inBookQuery.trim();
    if (q.length < 1) return [];
    const qLower = q.toLowerCase();
    const hits: SearchHit[] = [];
    for (const ch of loadedContent.chapters) {
      const text = ch.plainText;
      const lower = text.toLowerCase();
      let pos = 0;
      let chCount = 0;
      while (pos < lower.length && chCount < 8 && hits.length < 80) {
        const idx = lower.indexOf(qLower, pos);
        if (idx === -1) break;
        const start = Math.max(0, idx - 26);
        const end = Math.min(text.length, idx + q.length + 34);
        hits.push({
          chapterIndex: ch.index,
          chapterTitle: ch.title,
          snippetBefore: (start > 0 ? '…' : '') + text.slice(start, idx),
          match: text.slice(idx, idx + q.length),
          snippetAfter: text.slice(idx + q.length, end) + (end < text.length ? '…' : ''),
        });
        pos = idx + q.length;
        chCount += 1;
      }
      if (hits.length >= 80) break;
    }
    return hits;
  }, [loadedContent, inBookQuery]);

  // Read-Aloud TTS controls
  const toggleTts = () => {
    if (!activeChapter || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      addToast(
        settings.locale === 'zh'
          ? '当前环境不支持语音朗读'
          : 'Speech synthesis is unavailable',
        'error',
      );
      return;
    }

    const synth = window.speechSynthesis;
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
    const text = activeChapter.plainText.slice(0, 12000);
    const utter = new SpeechSynthesisUtterance(text);
    const isZh = (loadedContent?.language ?? '').startsWith('zh');
    utter.lang = isZh ? 'zh-CN' : 'en-US';
    utter.rate = settings.ttsRate || 1;
    const voices = synth.getVoices();
    const preferred = voices.find((v) =>
      v.lang.toLowerCase().startsWith(isZh ? 'zh' : 'en'),
    );
    if (preferred) {
      utter.voice = preferred;
    }
    utter.onend = () => setTtsState('idle');
    utter.onerror = () => setTtsState('idle');
    setTtsState('playing');
    synth.speak(utter);
  };

  // Render branches for non-ready states
  if (readerState.kind === 'idle') {
    return null;
  }

  if (readerState.kind === 'loading') {
    return (
      <div
        data-testid="reader-view"
        className="h-full flex flex-col"
        style={{ backgroundColor: 'var(--folio-reader-bg)' }}
      >
        <div
          className="h-12 shrink-0 flex items-center px-4"
          style={{ borderBottom: '1px solid var(--folio-border)' }}
        >
          <button
            type="button"
            data-testid="reader-back-btn"
            onClick={closeReader}
            className="h-8 px-2.5 rounded-md text-[13px] inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]"
          >
            <ArrowLeft size={15} />
            {t(settings.locale, 'back')}
          </button>
        </div>
        <div className="flex-1 overflow-y-auto flex justify-center px-8 py-14">
          <div className="w-full max-w-[700px] flex flex-col gap-6">
            <div className="flex items-center gap-4 mb-4">
              <BookCover book={readerState.book} size="sm" />
              <div>
                <h2 className="font-folio-serif text-[22px] font-semibold text-[var(--folio-ink)]">
                  {readerState.book.title}
                </h2>
                <p className="text-[13px] text-[var(--folio-muted)] mt-1">
                  {readerState.stage}
                </p>
              </div>
            </div>
            <div className="h-6 w-2/5 rounded folio-skeleton" />
            <div className="h-4 w-full rounded folio-skeleton" />
            <div className="h-4 w-[96%] rounded folio-skeleton" />
            <div className="h-4 w-[92%] rounded folio-skeleton" />
            <div className="h-4 w-[84%] rounded folio-skeleton" />
            <div className="h-4 w-full rounded folio-skeleton mt-4" />
            <div className="h-4 w-[95%] rounded folio-skeleton" />
            <div className="h-4 w-[88%] rounded folio-skeleton" />
          </div>
        </div>
      </div>
    );
  }

  if (readerState.kind === 'external_only') {
    const meta = SOURCE_META[readerState.book.source];
    return (
      <div
        data-testid="reader-view"
        className="h-full flex flex-col"
        style={{ backgroundColor: 'var(--folio-bg)' }}
      >
        <div
          className="h-12 shrink-0 flex items-center px-4"
          style={{ borderBottom: '1px solid var(--folio-border)' }}
        >
          <button
            type="button"
            data-testid="reader-back-btn"
            onClick={closeReader}
            className="h-8 px-2.5 rounded-md text-[13px] inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]"
          >
            <ArrowLeft size={15} />
            {t(settings.locale, 'back')}
          </button>
        </div>

        <div className="flex-1 flex items-center justify-center p-8">
          <div
            className="max-w-xl w-full rounded-2xl p-8 flex flex-col items-center text-center"
            style={{
              backgroundColor: 'var(--folio-surface)',
              border: '1px solid var(--folio-border)',
              boxShadow: 'var(--folio-shadow-md)',
            }}
          >
            <BookCover book={readerState.book} size="lg" className="mb-6" />
            <span
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11.5px] font-medium mb-3"
              style={{
                backgroundColor: 'var(--folio-warn-soft)',
                color: 'var(--folio-warn)',
              }}
            >
              <ShieldCheck size={13} />
              {t(settings.locale, 'externalOnlyTitle')}
            </span>
            <h2 className="font-folio-serif text-[24px] font-semibold text-[var(--folio-ink)]">
              {readerState.book.title}
            </h2>
            <p className="text-[13px] text-[var(--folio-muted)] mt-1">
              {readerState.book.authors.join(' · ')} ·{' '}
              {settings.locale === 'zh' ? meta?.nameZh : meta?.nameEn}
            </p>
            <p className="text-[13.5px] leading-[1.75] text-[var(--folio-ink-soft)] mt-4">
              {t(settings.locale, 'externalOnlyDesc')}
            </p>
            <div className="flex items-center gap-3 mt-6">
              <button
                type="button"
                onClick={() => void openExternal(readerState.book.copyright.attributionUrl)}
                className="h-10 px-5 rounded-lg text-[13.5px] font-medium inline-flex items-center gap-2 cursor-pointer"
                style={{
                  backgroundColor: 'var(--folio-accent)',
                  color: 'var(--folio-accent-ink)',
                }}
              >
                <ExternalLink size={15} />
                {t(settings.locale, 'openOfficial')}
              </button>
              <button
                type="button"
                onClick={closeReader}
                className="h-10 px-4 rounded-lg text-[13.5px] font-medium cursor-pointer hover:bg-[var(--folio-hover)]"
                style={{
                  backgroundColor: 'var(--folio-elevated)',
                  color: 'var(--folio-ink)',
                  border: '1px solid var(--folio-border)',
                }}
              >
                {t(settings.locale, 'back')}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (readerState.kind === 'error') {
    return (
      <div
        data-testid="reader-view"
        className="h-full flex flex-col"
        style={{ backgroundColor: 'var(--folio-bg)' }}
      >
        <div
          className="h-12 shrink-0 flex items-center px-4"
          style={{ borderBottom: '1px solid var(--folio-border)' }}
        >
          <button
            type="button"
            data-testid="reader-back-btn"
            onClick={closeReader}
            className="h-8 px-2.5 rounded-md text-[13px] inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]"
          >
            <ArrowLeft size={15} />
            {t(settings.locale, 'back')}
          </button>
        </div>
        <div className="flex-1 flex items-center justify-center p-8">
          <div
            className="max-w-md w-full rounded-2xl p-8 text-center"
            style={{
              backgroundColor: 'var(--folio-surface)',
              border: '1px solid var(--folio-border)',
              boxShadow: 'var(--folio-shadow-md)',
            }}
          >
            <h2 className="font-folio-serif text-[21px] font-semibold text-[var(--folio-ink)]">
              {settings.locale === 'zh' ? '无法载入书籍内容' : 'Could not load book'}
            </h2>
            <p className="text-[13px] text-[var(--folio-muted)] mt-2 leading-[1.65] break-words">
              {readerState.message}
            </p>
            <div className="flex justify-center gap-3 mt-6">
              <button
                type="button"
                onClick={() => void retryOpenBook()}
                className="h-9 px-4 rounded-lg text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer"
                style={{
                  backgroundColor: 'var(--folio-accent)',
                  color: 'var(--folio-accent-ink)',
                }}
              >
                <RotateCcw size={14} />
                {t(settings.locale, 'retry')}
              </button>
              {readerState.book.copyright.attributionUrl && (
                <button
                  type="button"
                  onClick={() => void openExternal(readerState.book.copyright.attributionUrl)}
                  className="h-9 px-4 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--folio-hover)]"
                  style={{
                    backgroundColor: 'var(--folio-elevated)',
                    color: 'var(--folio-ink)',
                    border: '1px solid var(--folio-border)',
                  }}
                >
                  <ExternalLink size={14} />
                  {t(settings.locale, 'openOfficial')}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Ready state
  const isPdf = loadedContent!.format === 'pdf';
  const showChrome = !zenMode || zenToolbarVisible;
  const savedPdfPage = activeBook ? libraryMap.get(activeBook.id)?.progress.pdfPage ?? 1 : 1;

  return (
    <div
      data-testid="reader-view"
      className="h-full flex flex-col relative overflow-hidden"
      style={{ backgroundColor: 'var(--folio-reader-bg)' }}
    >
      {/* Top hover trigger strip when Zen Mode hides toolbar */}
      {zenMode && (
        <div
          className="absolute top-0 left-0 right-0 h-5 z-30"
          onMouseEnter={() => setZenToolbarVisible(true)}
        />
      )}

      {/* Top Reader Toolbar */}
      <div
        onMouseLeave={() => {
          if (zenMode && !settingsOpen && !ttsMenuOpen) {
            setZenToolbarVisible(false);
          }
        }}
        className={`h-12 shrink-0 flex items-center justify-between px-4 transition-all duration-200 z-30 ${
          zenMode ? 'absolute top-0 left-0 right-0' : 'relative'
        } ${showChrome ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-full pointer-events-none'}`}
        style={{
          backgroundColor: 'var(--folio-surface)',
          borderBottom: '1px solid var(--folio-border)',
          boxShadow: zenMode ? 'var(--folio-shadow-md)' : undefined,
        }}
      >
        {/* Left: Back + Title / Chapter */}
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <button
            type="button"
            data-testid="reader-back-btn"
            onClick={closeReader}
            className="h-8 px-2.5 rounded-md text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors hover:bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]"
          >
            <ArrowLeft size={15} />
            <span className="hidden sm:inline">{t(settings.locale, 'back')}</span>
          </button>

          <div className="w-px h-4 shrink-0" style={{ backgroundColor: 'var(--folio-border)' }} />

          <div className="flex items-baseline gap-2 min-w-0">
            <span className="font-folio-serif font-semibold text-[14px] text-[var(--folio-ink)] truncate">
              {activeBook!.title}
            </span>
            {activeChapter && (
              <span
                data-testid="reader-chapter-title"
                className="hidden md:inline text-[12px] text-[var(--folio-muted)] truncate"
              >
                {activeChapter.title}
              </span>
            )}
            {isPdf && (
              <span
                data-testid="reader-chapter-title"
                className="hidden md:inline text-[12px] text-[var(--folio-muted)] truncate"
              >
                PDF · {pdfPageState.page} / {pdfPageState.total || '—'}
              </span>
            )}
          </div>
        </div>

        {/* Right: Controls */}
        <div className="flex items-center gap-1 shrink-0">
          {!isPdf && (
            <>
              <button
                type="button"
                onClick={() => {
                  setDrawerTab('toc');
                  setDrawerOpen((o) => (drawerTab === 'toc' ? !o : true));
                }}
                title={`${t(settings.locale, 'toc')} (Ctrl+B)`}
                className="h-8 px-2 rounded-md text-[12px] inline-flex items-center gap-1 cursor-pointer transition-colors hover:bg-[var(--folio-elevated)]"
                style={{
                  backgroundColor:
                    drawerOpen && drawerTab === 'toc' ? 'var(--folio-accent-soft)' : 'transparent',
                  color:
                    drawerOpen && drawerTab === 'toc'
                      ? 'var(--folio-accent)'
                      : 'var(--folio-ink-soft)',
                }}
              >
                <List size={15} />
              </button>

              <button
                type="button"
                onClick={() => {
                  setDrawerTab('search');
                  setDrawerOpen((o) => (drawerTab === 'search' ? !o : true));
                  window.setTimeout(() => searchInputRef.current?.focus(), 60);
                }}
                title={`${t(settings.locale, 'inBookSearch')} (Ctrl+F)`}
                className="h-8 px-2 rounded-md text-[12px] inline-flex items-center gap-1 cursor-pointer transition-colors hover:bg-[var(--folio-elevated)]"
                style={{
                  backgroundColor:
                    drawerOpen && drawerTab === 'search' ? 'var(--folio-accent-soft)' : 'transparent',
                  color:
                    drawerOpen && drawerTab === 'search'
                      ? 'var(--folio-accent)'
                      : 'var(--folio-ink-soft)',
                }}
              >
                <Search size={15} />
              </button>

              <button
                type="button"
                onClick={() => {
                  setDrawerTab('notes');
                  setDrawerOpen((o) => (drawerTab === 'notes' ? !o : true));
                }}
                title={t(settings.locale, 'navNotes')}
                className="h-8 px-2 rounded-md text-[12px] inline-flex items-center gap-1 cursor-pointer transition-colors hover:bg-[var(--folio-elevated)]"
                style={{
                  backgroundColor:
                    drawerOpen && drawerTab === 'notes' ? 'var(--folio-accent-soft)' : 'transparent',
                  color:
                    drawerOpen && drawerTab === 'notes'
                      ? 'var(--folio-accent)'
                      : 'var(--folio-ink-soft)',
                }}
              >
                <MessageSquarePlus size={15} />
                {bookAnnotations.length > 0 && (
                  <span className="text-[10.5px] tabular-nums">{bookAnnotations.length}</span>
                )}
              </button>

              <div className="w-px h-4 mx-1" style={{ backgroundColor: 'var(--folio-border)' }} />

              {/* Read Aloud TTS */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    if (ttsState === 'idle') {
                      setTtsMenuOpen((o) => !o);
                    } else {
                      toggleTts();
                    }
                  }}
                  title={t(settings.locale, 'readAloud')}
                  className="h-8 px-2 rounded-md inline-flex items-center gap-1 cursor-pointer transition-colors hover:bg-[var(--folio-elevated)]"
                  style={{
                    backgroundColor:
                      ttsState !== 'idle' ? 'var(--folio-accent-soft)' : 'transparent',
                    color: ttsState !== 'idle' ? 'var(--folio-accent)' : 'var(--folio-ink-soft)',
                  }}
                >
                  {ttsState === 'playing' ? (
                    <Pause size={14} />
                  ) : ttsState === 'paused' ? (
                    <Play size={14} />
                  ) : (
                    <Volume2 size={15} />
                  )}
                </button>

                {ttsMenuOpen && (
                  <div
                    className="absolute right-0 top-10 w-56 rounded-xl p-3 z-50 animate-folio-modal-in"
                    style={{
                      backgroundColor: 'var(--folio-surface)',
                      border: '1px solid var(--folio-border)',
                      boxShadow: 'var(--folio-shadow-lg)',
                    }}
                  >
                    <div className="flex items-center justify-between mb-2.5">
                      <span className="text-[12.5px] font-semibold text-[var(--folio-ink)]">
                        {t(settings.locale, 'readAloud')}
                      </span>
                      <button
                        type="button"
                        onClick={() => setTtsMenuOpen(false)}
                        className="text-[var(--folio-faint)] hover:text-[var(--folio-ink)] cursor-pointer"
                      >
                        <X size={13} />
                      </button>
                    </div>

                    <div className="flex items-center gap-2 mb-3">
                      <button
                        type="button"
                        onClick={() => {
                          toggleTts();
                          setTtsMenuOpen(false);
                        }}
                        className="flex-1 h-8 rounded-lg text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        style={{
                          backgroundColor: 'var(--folio-accent)',
                          color: 'var(--folio-accent-ink)',
                        }}
                      >
                        <Play size={12} />
                        {ttsState === 'playing'
                          ? settings.locale === 'zh'
                            ? '暂停'
                            : 'Pause'
                          : settings.locale === 'zh'
                            ? '朗读本章'
                            : 'Read Chapter'}
                      </button>
                      {ttsState !== 'idle' && (
                        <button
                          type="button"
                          onClick={() => {
                            stopTts();
                            setTtsMenuOpen(false);
                          }}
                          className="w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer hover:bg-[var(--folio-hover)]"
                          style={{
                            backgroundColor: 'var(--folio-elevated)',
                            color: 'var(--folio-ink)',
                          }}
                        >
                          <Square size={12} />
                        </button>
                      )}
                    </div>

                    <div className="text-[11px] text-[var(--folio-muted)] mb-1.5">
                      {settings.locale === 'zh' ? '语速' : 'Speed'}
                    </div>
                    <div className="flex gap-1">
                      {TTS_RATES.map((rate) => {
                        const active = Math.abs(settings.ttsRate - rate) < 0.01;
                        return (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => void updateSettings({ ttsRate: rate })}
                            className="flex-1 h-7 rounded text-[11px] font-medium cursor-pointer tabular-nums"
                            style={{
                              backgroundColor: active
                                ? 'var(--folio-accent-soft)'
                                : 'var(--folio-elevated)',
                              color: active ? 'var(--folio-accent)' : 'var(--folio-muted)',
                            }}
                          >
                            {rate}x
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {ttsState !== 'idle' && (
                <button
                  type="button"
                  onClick={stopTts}
                  title={settings.locale === 'zh' ? '停止朗读' : 'Stop'}
                  className="h-8 px-1.5 rounded-md inline-flex items-center cursor-pointer text-[var(--folio-danger)] hover:bg-[var(--folio-danger-soft)]"
                >
                  <Square size={12} />
                </button>
              )}

              {/* Typography popover */}
              <div className="relative">
                <button
                  type="button"
                  data-testid="reader-settings-btn"
                  onClick={() => {
                    setSettingsOpen((o) => !o);
                    setTtsMenuOpen(false);
                  }}
                  title={t(settings.locale, 'typography')}
                  className="h-8 px-2.5 rounded-md text-[12.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors hover:bg-[var(--folio-elevated)]"
                  style={{
                    backgroundColor: settingsOpen ? 'var(--folio-accent-soft)' : 'transparent',
                    color: settingsOpen ? 'var(--folio-accent)' : 'var(--folio-ink-soft)',
                  }}
                >
                  <Type size={15} />
                  <span className="font-folio-serif text-[13px]">Aa</span>
                </button>

                {settingsOpen && (
                  <div
                    className="absolute right-0 top-10 w-[312px] rounded-2xl p-4 z-50 animate-folio-modal-in flex flex-col gap-4"
                    style={{
                      backgroundColor: 'var(--folio-surface)',
                      border: '1px solid var(--folio-border)',
                      boxShadow: 'var(--folio-shadow-lg)',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-semibold text-[var(--folio-ink)]">
                        {t(settings.locale, 'typography')}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSettingsOpen(false)}
                        className="text-[var(--folio-faint)] hover:text-[var(--folio-ink)] cursor-pointer"
                      >
                        <X size={14} />
                      </button>
                    </div>

                    {/* Theme picker */}
                    <div>
                      <span className="block text-[11px] font-medium text-[var(--folio-muted)] mb-2">
                        {settings.locale === 'zh' ? '纸张主题' : 'Theme'}
                      </span>
                      <div className="grid grid-cols-4 gap-2">
                        {THEME_OPTIONS.map((th) => {
                          const active = settings.theme === th.id;
                          return (
                            <button
                              key={th.id}
                              type="button"
                              onClick={() => void updateSettings({ theme: th.id })}
                              className="h-10 rounded-lg flex flex-col items-center justify-center text-[11px] font-medium cursor-pointer transition-transform hover:scale-[1.03]"
                              style={{
                                backgroundColor: th.bg,
                                color: th.ink,
                                border: active
                                  ? `2px solid ${th.accent}`
                                  : '1px solid var(--folio-border-strong)',
                              }}
                            >
                              {settings.locale === 'zh' ? th.labelZh : th.labelEn}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Layout mode */}
                    <div>
                      <span className="block text-[11px] font-medium text-[var(--folio-muted)] mb-2">
                        {settings.locale === 'zh' ? '阅读版式' : 'Layout'}
                      </span>
                      <div
                        className="grid grid-cols-2 gap-1 p-1 rounded-lg"
                        style={{ backgroundColor: 'var(--folio-elevated)' }}
                      >
                        {(['scroll', 'paginated'] as const).map((mode) => {
                          const active = settings.layout === mode;
                          return (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => {
                                setPageIndex(0);
                                void updateSettings({ layout: mode });
                              }}
                              className="h-7 rounded-md text-[12px] font-medium cursor-pointer transition-colors"
                              style={{
                                backgroundColor: active ? 'var(--folio-surface)' : 'transparent',
                                color: active ? 'var(--folio-accent)' : 'var(--folio-muted)',
                                boxShadow: active ? 'var(--folio-shadow-sm)' : undefined,
                              }}
                            >
                              {mode === 'scroll'
                                ? t(settings.locale, 'scrollMode')
                                : t(settings.locale, 'paginatedMode')}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Font family */}
                    <div>
                      <span className="block text-[11px] font-medium text-[var(--folio-muted)] mb-2">
                        {settings.locale === 'zh' ? '字体' : 'Typeface'}
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {FONT_OPTIONS.map((fo) => {
                          const active = settings.font === fo.id;
                          return (
                            <button
                              key={fo.id}
                              type="button"
                              onClick={() => void updateSettings({ font: fo.id })}
                              className={`h-8 rounded-lg text-[12.5px] cursor-pointer transition-colors ${fo.cls}`}
                              style={{
                                backgroundColor: active
                                  ? 'var(--folio-accent-soft)'
                                  : 'var(--folio-elevated)',
                                color: active ? 'var(--folio-accent)' : 'var(--folio-ink-soft)',
                                border: active
                                  ? '1px solid color-mix(in srgb, var(--folio-accent) 40%, transparent)'
                                  : '1px solid transparent',
                              }}
                            >
                              {settings.locale === 'zh' ? fo.labelZh : fo.labelEn}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Sliders */}
                    <div className="flex flex-col gap-3">
                      <div>
                        <div className="flex justify-between text-[11px] text-[var(--folio-muted)] mb-1">
                          <span>{settings.locale === 'zh' ? '字号' : 'Font Size'}</span>
                          <span className="tabular-nums">{settings.fontSize}px</span>
                        </div>
                        <input
                          type="range"
                          min={14}
                          max={28}
                          step={1}
                          value={settings.fontSize}
                          onChange={(e) =>
                            void updateSettings({ fontSize: Number(e.target.value) })
                          }
                          className="w-full accent-[var(--folio-accent)] cursor-pointer"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between text-[11px] text-[var(--folio-muted)] mb-1">
                          <span>{settings.locale === 'zh' ? '行距' : 'Line Height'}</span>
                          <span className="tabular-nums">{settings.lineHeight.toFixed(2)}</span>
                        </div>
                        <input
                          type="range"
                          min={1.45}
                          max={2.3}
                          step={0.05}
                          value={settings.lineHeight}
                          onChange={(e) =>
                            void updateSettings({ lineHeight: Number(e.target.value) })
                          }
                          className="w-full accent-[var(--folio-accent)] cursor-pointer"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between text-[11px] text-[var(--folio-muted)] mb-1">
                          <span>{settings.locale === 'zh' ? '版心宽度' : 'Page Width'}</span>
                          <span className="tabular-nums">{settings.maxWidth}px</span>
                        </div>
                        <input
                          type="range"
                          min={560}
                          max={1020}
                          step={20}
                          value={settings.maxWidth}
                          onChange={(e) =>
                            void updateSettings({ maxWidth: Number(e.target.value) })
                          }
                          className="w-full accent-[var(--folio-accent)] cursor-pointer"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between text-[11px] text-[var(--folio-muted)] mb-1">
                          <span>{settings.locale === 'zh' ? '段间距' : 'Paragraph Gap'}</span>
                          <span className="tabular-nums">{settings.paragraphSpacing}px</span>
                        </div>
                        <input
                          type="range"
                          min={8}
                          max={36}
                          step={2}
                          value={settings.paragraphSpacing}
                          onChange={(e) =>
                            void updateSettings({ paragraphSpacing: Number(e.target.value) })
                          }
                          className="w-full accent-[var(--folio-accent)] cursor-pointer"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {/* Save / Bookmark */}
          <button
            type="button"
            onClick={() => void toggleShelf(activeBook!)}
            title={
              isSaved
                ? t(settings.locale, 'savedOnShelf')
                : t(settings.locale, 'saveToShelf')
            }
            className="h-8 px-2 rounded-md inline-flex items-center cursor-pointer transition-colors hover:bg-[var(--folio-elevated)]"
            style={{
              color: isSaved ? 'var(--folio-accent)' : 'var(--folio-ink-soft)',
            }}
          >
            {isSaved ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
          </button>

          {/* Zen Mode */}
          <button
            type="button"
            onClick={() => {
              setZenMode((z) => !z);
              setSettingsOpen(false);
            }}
            title={`${t(settings.locale, 'zenMode')} (F11)`}
            className="h-8 px-2 rounded-md inline-flex items-center cursor-pointer transition-colors hover:bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]"
          >
            {zenMode ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 flex min-h-0 relative">
        {/* Reading Canvas */}
        <div className="flex-1 min-w-0 relative flex flex-col">
          {isPdf ? (
            <PdfCanvasViewer
              book={activeBook!}
              initialPage={savedPdfPage}
              knownPageCount={loadedContent!.pdfPageCount}
              onPageChange={(page, total) => setPdfPageState({ page, total })}
            />
          ) : settings.layout === 'scroll' ? (
            /* Scroll reading mode */
            <div
              ref={scrollContainerRef}
              onScroll={handleScroll}
              onMouseUp={handleTextSelection}
              className="flex-1 overflow-y-auto px-8 sm:px-14 py-12"
            >
              <article
                className="mx-auto animate-folio-fade-up"
                style={{ maxWidth: `${settings.maxWidth}px` }}
              >
                {activeChapter && (
                  <>
                    <header
                      className="mb-10 pb-6"
                      style={{ borderBottom: '1px solid var(--folio-border)' }}
                    >
                      <div className="text-[11px] font-medium tracking-[0.16em] uppercase text-[var(--folio-faint)] mb-2.5 tabular-nums">
                        {t(settings.locale, 'chapterProgress')} {activeChapter.index + 1} /{' '}
                        {totalChapters}
                      </div>
                      <h1 className="font-folio-serif text-[28px] sm:text-[32px] font-semibold leading-[1.3] text-[var(--folio-ink)]">
                        {activeChapter.title}
                      </h1>
                    </header>

                    <div
                      ref={proseRef}
                      className={`folio-prose ${fontClassFor(settings.font)}`}
                      style={
                        {
                          '--reader-font-size': `${settings.fontSize}px`,
                          '--reader-line-height': `${settings.lineHeight}`,
                          '--reader-para-spacing': `${settings.paragraphSpacing}px`,
                        } as React.CSSProperties
                      }
                      dangerouslySetInnerHTML={{ __html: activeChapter.html }}
                    />

                    {/* Chapter end prev/next buttons */}
                    <footer
                      className="mt-16 pt-8 pb-6 flex items-center justify-between gap-4"
                      style={{ borderTop: '1px solid var(--folio-border)' }}
                    >
                      <button
                        type="button"
                        disabled={chapterIndex <= 0}
                        onClick={() => goToChapter(chapterIndex - 1)}
                        className="h-10 px-4 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed transition-colors hover:bg-[var(--folio-elevated)]"
                        style={{
                          color: 'var(--folio-ink-soft)',
                          border: '1px solid var(--folio-border)',
                        }}
                      >
                        <ChevronLeft size={15} />
                        {settings.locale === 'zh' ? '上一章' : 'Previous Chapter'}
                      </button>

                      <span className="text-[12px] text-[var(--folio-faint)] tabular-nums">
                        {chapterIndex + 1} / {totalChapters}
                      </span>

                      <button
                        type="button"
                        disabled={chapterIndex >= totalChapters - 1}
                        onClick={() => goToChapter(chapterIndex + 1)}
                        className="h-10 px-4 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                        style={{
                          backgroundColor:
                            chapterIndex < totalChapters - 1
                              ? 'var(--folio-accent)'
                              : 'var(--folio-elevated)',
                          color:
                            chapterIndex < totalChapters - 1
                              ? 'var(--folio-accent-ink)'
                              : 'var(--folio-faint)',
                        }}
                      >
                        {settings.locale === 'zh' ? '下一章' : 'Next Chapter'}
                        <ChevronRight size={15} />
                      </button>
                    </footer>
                  </>
                )}
              </article>
            </div>
          ) : (
            /* Paginated multi-column book mode */
            <div className="flex-1 relative flex items-center justify-center overflow-hidden px-12 py-8">
              {/* Left edge click zone */}
              <button
                type="button"
                onClick={() => stepPage(-1)}
                disabled={pageIndex === 0 && chapterIndex === 0}
                aria-label={settings.locale === 'zh' ? '上一页' : 'Previous page'}
                className="group absolute left-0 top-0 bottom-0 w-12 flex items-center justify-center cursor-pointer disabled:opacity-0 z-10 hover:bg-[color-mix(in_srgb,var(--folio-ink)_3%,transparent)] transition-colors"
              >
                <ChevronLeft
                  size={22}
                  className="text-[var(--folio-faint)] group-hover:text-[var(--folio-ink)] transition-colors"
                />
              </button>

              {/* Viewport */}
              <div
                ref={paginatedViewportRef}
                onMouseUp={handleTextSelection}
                className="w-full h-full folio-paginated-viewport"
                style={{ maxWidth: `${Math.max(settings.maxWidth + 140, 880)}px` }}
              >
                <div
                  ref={paginatedContentRef}
                  className="folio-paginated"
                  style={
                    {
                      columnWidth: `${spreadColWidth}px`,
                      columnGap: '56px',
                      '--folio-page-gap': '56px',
                      transform: `translateX(-${pageIndex * pageStepPx}px)`,
                    } as React.CSSProperties
                  }
                >
                  {activeChapter && (
                    <div
                      ref={proseRef}
                      className={`folio-prose ${fontClassFor(settings.font)}`}
                      style={
                        {
                          '--reader-font-size': `${settings.fontSize}px`,
                          '--reader-line-height': `${settings.lineHeight}`,
                          '--reader-para-spacing': `${settings.paragraphSpacing}px`,
                        } as React.CSSProperties
                      }
                    >
                      <h1 className="!mt-0 !mb-5 font-folio-serif text-[24px] font-semibold leading-[1.3]">
                        {activeChapter.title}
                      </h1>
                      <div dangerouslySetInnerHTML={{ __html: activeChapter.html }} />
                    </div>
                  )}
                </div>
              </div>

              {/* Right edge click zone */}
              <button
                type="button"
                onClick={() => stepPage(1)}
                disabled={pageIndex >= pageCount - 1 && chapterIndex >= totalChapters - 1}
                aria-label={settings.locale === 'zh' ? '下一页' : 'Next page'}
                className="group absolute right-0 top-0 bottom-0 w-12 flex items-center justify-center cursor-pointer disabled:opacity-0 z-10 hover:bg-[color-mix(in_srgb,var(--folio-ink)_3%,transparent)] transition-colors"
              >
                <ChevronRight
                  size={22}
                  className="text-[var(--folio-faint)] group-hover:text-[var(--folio-ink)] transition-colors"
                />
              </button>
            </div>
          )}
        </div>

        {/* Slide-out Side Drawer (TOC / Search / Notes) */}
        {!isPdf && drawerOpen && (
          <aside
            className="w-80 shrink-0 flex flex-col min-h-0 animate-folio-fade-up z-20"
            style={{
              backgroundColor: 'var(--folio-surface)',
              borderLeft: '1px solid var(--folio-border)',
              boxShadow: 'var(--folio-shadow-md)',
            }}
          >
            {/* Drawer tabs */}
            <div
              className="h-11 shrink-0 flex items-center justify-between px-2"
              style={{ borderBottom: '1px solid var(--folio-border)' }}
            >
              <div className="flex items-center gap-0.5">
                {(
                  [
                    { id: 'toc', label: t(settings.locale, 'toc') },
                    { id: 'search', label: t(settings.locale, 'inBookSearch') },
                    { id: 'notes', label: t(settings.locale, 'navNotes') },
                  ] as const
                ).map((tab) => {
                  const active = drawerTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setDrawerTab(tab.id)}
                      className="h-8 px-2.5 rounded-md text-[12.5px] font-medium cursor-pointer transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--folio-accent-soft)' : 'transparent',
                        color: active ? 'var(--folio-accent)' : 'var(--folio-muted)',
                      }}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="w-7 h-7 rounded-md flex items-center justify-center cursor-pointer text-[var(--folio-faint)] hover:text-[var(--folio-ink)] hover:bg-[var(--folio-elevated)]"
              >
                <X size={14} />
              </button>
            </div>

            {/* Drawer body */}
            <div className="flex-1 overflow-y-auto p-3">
              {drawerTab === 'toc' && (
                <div className="flex flex-col gap-0.5">
                  {loadedContent!.chapters.map((ch) => {
                    const active = ch.index === chapterIndex;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => goToChapter(ch.index)}
                        className="w-full px-3 py-2 rounded-lg text-left flex items-baseline justify-between gap-2 cursor-pointer transition-colors"
                        style={{
                          backgroundColor: active ? 'var(--folio-accent-soft)' : 'transparent',
                          color: active ? 'var(--folio-accent)' : 'var(--folio-ink-soft)',
                          fontWeight: active ? 600 : 400,
                        }}
                      >
                        <span className="font-folio-serif text-[13px] leading-[1.45] line-clamp-2">
                          {ch.title}
                        </span>
                        <span className="text-[10.5px] text-[var(--folio-faint)] tabular-nums shrink-0">
                          {ch.wordCount.toLocaleString()}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {drawerTab === 'search' && (
                <div className="flex flex-col gap-3">
                  <div className="relative">
                    <Search
                      size={14}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--folio-faint)] pointer-events-none"
                    />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={inBookQuery}
                      onChange={(e) => setInBookQuery(e.target.value)}
                      placeholder={
                        settings.locale === 'zh'
                          ? '在全书章节中检索…'
                          : 'Search all chapters…'
                      }
                      className="w-full h-9 pl-8 pr-8 rounded-lg text-[13px]"
                      style={{
                        backgroundColor: 'var(--folio-elevated)',
                        color: 'var(--folio-ink)',
                        border: '1px solid var(--folio-border)',
                      }}
                    />
                    {inBookQuery && (
                      <button
                        type="button"
                        onClick={() => setInBookQuery('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--folio-faint)] hover:text-[var(--folio-ink)] cursor-pointer"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>

                  {inBookQuery.trim() && (
                    <div className="text-[11px] text-[var(--folio-faint)] px-1 tabular-nums">
                      {settings.locale === 'zh'
                        ? `找到 ${searchHits.length} 处匹配`
                        : `${searchHits.length} match(es)`}
                    </div>
                  )}

                  <div className="flex flex-col gap-2">
                    {searchHits.map((hit, i) => (
                      <button
                        key={`${hit.chapterIndex}-${i}`}
                        type="button"
                        onClick={() => goToChapter(hit.chapterIndex)}
                        className="w-full p-2.5 rounded-lg text-left cursor-pointer transition-colors hover:bg-[var(--folio-elevated)]"
                        style={{
                          border: '1px solid var(--folio-border)',
                        }}
                      >
                        <div className="text-[11px] font-medium text-[var(--folio-accent)] truncate mb-1">
                          {hit.chapterTitle}
                        </div>
                        <p className="font-folio-serif text-[12.5px] leading-[1.6] text-[var(--folio-ink-soft)] line-clamp-3">
                          {hit.snippetBefore}
                          <mark
                            className="rounded px-0.5 font-medium"
                            style={{
                              backgroundColor: 'var(--folio-hl-amber)',
                              color: 'var(--folio-ink)',
                            }}
                          >
                            {hit.match}
                          </mark>
                          {hit.snippetAfter}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {drawerTab === 'notes' && (
                <div className="flex flex-col gap-2.5">
                  {bookAnnotations.length === 0 ? (
                    <div className="py-10 px-3 text-center text-[12.5px] text-[var(--folio-muted)] leading-[1.65]">
                      {t(settings.locale, 'noNotesDesc')}
                    </div>
                  ) : (
                    bookAnnotations.map((note: BookAnnotation) => (
                      <div
                        key={note.id}
                        className={`p-3 rounded-lg border-l-[3px] hl-border-${note.color}`}
                        style={{
                          backgroundColor: 'var(--folio-elevated)',
                        }}
                      >
                        <blockquote className="font-folio-serif text-[13px] leading-[1.65] text-[var(--folio-ink)] line-clamp-4">
                          {note.quote}
                        </blockquote>
                        {note.note && (
                          <p className="text-[12px] text-[var(--folio-ink-soft)] mt-2 pt-2 leading-[1.55]" style={{ borderTop: '1px dashed var(--folio-border-strong)' }}>
                            {note.note}
                          </p>
                        )}
                        <div className="flex items-center justify-between mt-2 text-[11px]">
                          <button
                            type="button"
                            onClick={() => goToChapter(note.chapterIndex)}
                            className="text-[var(--folio-accent)] hover:underline truncate max-w-[180px] cursor-pointer"
                          >
                            {note.chapterTitle}
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteAnnotation(note.id)}
                            className="text-[var(--folio-faint)] hover:text-[var(--folio-danger)] cursor-pointer p-1"
                            title={t(settings.locale, 'delete')}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Hairline Progress Bar */}
      <footer
        className={`h-8 shrink-0 flex items-center justify-between px-5 text-[11px] text-[var(--folio-muted)] relative transition-opacity duration-200 ${
          zenMode && !zenToolbarVisible ? 'opacity-40' : 'opacity-100'
        }`}
        style={{
          backgroundColor: 'var(--folio-surface)',
          borderTop: '1px solid var(--folio-border)',
        }}
      >
        {/* Top hairline fill */}
        <div
          className="absolute top-0 left-0 h-[2px] transition-all duration-300"
          style={{
            width: `${currentPercent}%`,
            backgroundColor: 'var(--folio-accent)',
          }}
        />

        <div className="flex items-center gap-3 min-w-0">
          {!isPdf ? (
            <>
              <button
                type="button"
                disabled={chapterIndex <= 0}
                onClick={() => goToChapter(chapterIndex - 1)}
                className="inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-35 hover:text-[var(--folio-ink)]"
              >
                <ChevronLeft size={13} />
              </button>
              <span className="truncate max-w-[260px]">
                {activeChapter?.title ?? ''}
              </span>
              <button
                type="button"
                disabled={chapterIndex >= totalChapters - 1}
                onClick={() => goToChapter(chapterIndex + 1)}
                className="inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-35 hover:text-[var(--folio-ink)]"
              >
                <ChevronRight size={13} />
              </button>
            </>
          ) : (
            <span>PDF · {activeBook?.title}</span>
          )}
        </div>

        <div className="flex items-center gap-4 tabular-nums shrink-0">
          {!isPdf && settings.layout === 'paginated' && (
            <span>
              {pageIndex + 1} / {pageCount}
            </span>
          )}
          {!isPdf && remainingMinutes > 0 && (
            <span>
              {t(settings.locale, 'remainingEst')} {remainingMinutes}{' '}
              {t(settings.locale, 'minutesUnit')}
            </span>
          )}
          <span className="font-medium text-[var(--folio-ink-soft)]">{currentPercent}%</span>
        </div>
      </footer>

      {/* Text Selection Floating Highlight Toolbar */}
      {selectionBar && (
        <div
          ref={selectionBarRef}
          className="fixed z-50 -translate-x-1/2 -translate-y-full rounded-xl p-2 animate-folio-modal-in"
          style={{
            left: `${selectionBar.x}px`,
            top: `${selectionBar.y}px`,
            backgroundColor: 'var(--folio-surface)',
            border: '1px solid var(--folio-border-strong)',
            boxShadow: 'var(--folio-shadow-lg)',
          }}
        >
          {!selectionBar.showNoteInput ? (
            <div className="flex items-center gap-1.5">
              {HIGHLIGHT_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => void handleSaveHighlight(color)}
                  title={`${t(settings.locale, 'highlight')} · ${formatHighlightLabel(color, settings.locale)}`}
                  className={`w-6 h-6 rounded-full cursor-pointer transition-transform hover:scale-115 hl-dot-${color}`}
                  style={{
                    boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.12)',
                  }}
                />
              ))}

              <div className="w-px h-4 mx-1" style={{ backgroundColor: 'var(--folio-border)' }} />

              <button
                type="button"
                onClick={() =>
                  setSelectionBar((curr) =>
                    curr ? { ...curr, showNoteInput: true } : null,
                  )
                }
                className="h-7 px-2 rounded-md text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]"
              >
                <MessageSquarePlus size={13} />
                {t(settings.locale, 'addNote')}
              </button>

              <button
                type="button"
                onClick={() => void handleCopySelection()}
                className="h-7 px-2 rounded-md text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]"
              >
                <Copy size={13} />
                {t(settings.locale, 'copyQuote')}
              </button>
            </div>
          ) : (
            <div className="w-72 flex flex-col gap-2 p-1">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  {HIGHLIGHT_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() =>
                        setSelectionBar((curr) =>
                          curr ? { ...curr, selectedColor: color } : null,
                        )
                      }
                      className={`w-5 h-5 rounded-full cursor-pointer hl-dot-${color}`}
                      style={{
                        outline:
                          selectionBar.selectedColor === color
                            ? '2px solid var(--folio-ink)'
                            : undefined,
                        outlineOffset: '1px',
                      }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectionBar(null)}
                  className="text-[var(--folio-faint)] hover:text-[var(--folio-ink)] cursor-pointer"
                >
                  <X size={13} />
                </button>
              </div>
              <textarea
                autoFocus
                rows={3}
                value={selectionBar.noteDraft}
                onChange={(e) =>
                  setSelectionBar((curr) =>
                    curr ? { ...curr, noteDraft: e.target.value } : null,
                  )
                }
                placeholder={
                  settings.locale === 'zh' ? '记下此刻随想…' : 'Write a margin note…'
                }
                className="w-full rounded-lg p-2 text-[12.5px] resize-none"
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
                  className="h-7 px-2.5 rounded-md text-[12px] cursor-pointer text-[var(--folio-muted)] hover:bg-[var(--folio-elevated)]"
                >
                  {t(settings.locale, 'cancel')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleSaveHighlight(selectionBar.selectedColor, selectionBar.noteDraft)
                  }
                  className="h-7 px-3 rounded-md text-[12px] font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--folio-accent)',
                    color: 'var(--folio-accent-ink)',
                  }}
                >
                  {t(settings.locale, 'save')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
