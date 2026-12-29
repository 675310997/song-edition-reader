import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  Square,
  Trash2,
  Volume2,
  X,
  MessageSquarePlus,
} from 'lucide-react';
import { ThemePicker, WindowControls } from './TitleBar';
import { t } from '../../shared/i18n';
import type {
  BookAnnotation,
  HighlightColor,
  ReaderFont,
  ReaderLoadState,
} from '../../shared/types';
import {
  copyTextToClipboard,
  formatHighlightLabel,
} from '../lib/api';
import { useAppStore } from '../store/useAppStore';
import { BookCover } from './BookCover';
const PdfCanvasViewer = React.lazy(async () => {
  const module = await import('./PdfCanvasViewer');
  return { default: module.PdfCanvasViewer };
});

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
  { id: 'serif', labelZh: '宋体/衬线', labelEn: 'Serif', cls: 'font-folio-serif' },
  { id: 'sans', labelZh: '无衬线', labelEn: 'Sans', cls: 'font-folio-sans' },
  { id: 'kai', labelZh: '楷体', labelEn: 'Kai', cls: 'font-folio-kai' },
  { id: 'mono', labelZh: '等宽', labelEn: 'Mono', cls: 'font-folio-mono' },
];

const TTS_RATES = [0.8, 1.0, 1.25, 1.5, 1.75];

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

export function ReaderView() {
  const { readerState, settings: { locale }, closeReader, retryOpenBook, openExternal } = useAppStore();
  if (readerState.kind === 'idle') return null;
  if (readerState.kind === 'ready') return <OpenVolume key={readerState.book.id} readerState={readerState} />;
  const { book } = readerState;
  return (
    <div className="h-full flex flex-col" data-testid="reader-view">
      <header className="app-drag h-10 pl-2 flex items-center justify-between border-b border-[var(--folio-border)]">
        <button data-testid="reader-back-btn" className="app-no-drag folio-tool" onClick={closeReader}>
          <ArrowLeft size={16} />{t(locale, 'back')}
        </button>
        <WindowControls />
      </header>
      <section className="m-auto flex flex-col items-center gap-5 text-center max-w-lg">
        <BookCover book={book} size="lg" />
        <h1 className="font-display text-[24px]">{book.title}</h1>
        {readerState.kind === 'loading' ? (
          <>
            <p role="status" data-testid="reader-load-stage"
              className="font-folio-serif text-[15px] tracking-wide text-[var(--folio-secondary)]">{readerState.stage}</p>
            <div aria-hidden className="folio-skeleton w-56 h-[2px]" />
          </>
        ) : (
          <>
            <p className="text-[15px] text-pretty break-words">{readerState.kind === 'error' ? readerState.message : t(locale, 'externalOnlyDesc')}</p>
            <div className="flex gap-5">
              {readerState.kind === 'error' && (
                <button className="folio-primary" onClick={() => void retryOpenBook()}><RotateCcw size={14} />{t(locale, 'retry')}</button>
              )}
              {book.copyright.attributionUrl && (
                <button className="folio-tool" onClick={() => void openExternal(book.copyright.attributionUrl)}>
                  <ExternalLink size={14} />{t(locale, 'openOfficial')}
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function OpenVolume({ readerState }: { readerState: Extract<ReaderLoadState, { kind: 'ready' }> }) {
  const {
    readerTargetChapter, clearReaderTargetChapter, closeReader, settings, updateSettings,
    libraryMap, toggleShelf, annotations, saveAnnotation, deleteAnnotation, saveProgress, addToast,
  } = useAppStore();
  const { book: activeBook, content: loadedContent } = readerState;
  const { locale, layout } = settings;
  const zh = locale === 'zh';
  const isPdf = loadedContent.format === 'pdf';
  const saved = libraryMap.get(activeBook.id)?.progress;
  const resume = saved && (saved.percent !== 0 || saved.chapterIndex !== 0) && readerTargetChapter === null;
  const totalChapters = loadedContent.chapters.length;
  const [chapterIndex, setChapterIndex] = useState(() => {
    const start = readerTargetChapter ?? (resume ? saved.chapterIndex : loadedContent.startChapterIndex ?? 0);
    return Math.max(0, Math.min(start, totalChapters - 1));
  });
  const activeChapter = loadedContent.chapters[chapterIndex];
  const body = useMemo(() => activeChapter
    ? chapterBody(activeChapter.html, activeChapter.title, activeBook.title) : '', [activeChapter, activeBook.title]);
  const isSaved = Boolean(saved);
  useEffect(() => { clearReaderTargetChapter(); }, [clearReaderTargetChapter]);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('toc');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const [zenToolbarVisible, setZenToolbarVisible] = useState(false);

  // In-book search
  const [inBookQuery, setInBookQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  // 三种排版共享章内比例，翻页仅将其映射到最接近的一屏。
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const proseRef = useRef<HTMLDivElement>(null);
  const paginatedViewportRef = useRef<HTMLDivElement>(null);
  const paginatedContentRef = useRef<HTMLDivElement>(null);
  const [scrollFraction, setScrollFraction] = useState(resume ? saved.scrollFraction : 0);
  const fractionRef = useRef(scrollFraction);
  const [pageCount, setPageCount] = useState(1);
  const [pageStepPx, setPageStepPx] = useState(0);
  const pageIndex = Math.round(scrollFraction * (pageCount - 1));
  const [pdfPercent, setPdfPercent] = useState(0);
  const onPdfPage = useCallback((page: number, total: number) => {
    setPdfPercent(Math.round(100 * page / total));
  }, []);
  const setFraction = useCallback((fraction: number) => {
    fractionRef.current = Math.max(0, Math.min(1, fraction));
    setScrollFraction(fractionRef.current);
  }, []);

  // Selection floating toolbar
  const [selectionBar, setSelectionBar] = useState<SelectionToolbarState | null>(null);
  const selectionBarRef = useRef<HTMLDivElement>(null);

  // TTS state
  const [ttsState, setTtsState] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [ttsMenuOpen, setTtsMenuOpen] = useState(false);

  const lastMinuteSyncRef = useRef(Date.now());

  const bookAnnotations = useMemo(() => {
    if (!activeBook) return [];
    return annotations.filter((a) => a.bookId === activeBook.id);
  }, [annotations, activeBook]);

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

  useLayoutEffect(() => {
    const viewport = paginatedViewportRef.current ?? scrollContainerRef.current;
    if (!viewport || isPdf) return;
    const vertical = layout === 'vertical';
    const measure = () => {
      const pages = paginatedContentRef.current;
      if (pages) {
        const width = viewport.clientWidth;
        if (!width) return;
        pages.style.columnCount = width >= 760 ? '2' : '1';
        const step = width + parseFloat(getComputedStyle(pages).columnGap);
        setPageStepPx(step);
        setPageCount(Math.max(1, Math.ceil((pages.scrollWidth - 1) / step)));
      } else if (vertical) {
        viewport.scrollLeft = -(viewport.scrollWidth - viewport.clientWidth) * fractionRef.current;
      } else {
        viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) * fractionRef.current;
      }
    };
    // 原生非被动监听才能阻止滚轮同时滚动外层窗口。
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        viewport.scrollLeft -= e.deltaY;
      }
    };
    if (vertical) viewport.addEventListener('wheel', wheel, { passive: false });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    if (proseRef.current) observer.observe(proseRef.current);
    viewport.addEventListener('load', measure, true);
    document.fonts.addEventListener('loadingdone', measure);
    return () => {
      observer.disconnect();
      viewport.removeEventListener('wheel', wheel);
      viewport.removeEventListener('load', measure, true);
      document.fonts.removeEventListener('loadingdone', measure);
    };
  }, [layout, chapterIndex, settings.font, settings.fontSize, settings.lineHeight, settings.maxWidth, settings.paragraphSpacing, isPdf]);

  const currentPercent = isPdf ? pdfPercent : Math.min(100,
    Math.round(100 * (chapterIndex + scrollFraction) / Math.max(1, totalChapters)));

  const remainingMinutes = useMemo(() => {
    if (!loadedContent || loadedContent.format !== 'chapters') return 0;
    const wordsPerMin = loadedContent.language.startsWith('zh') ? 420 : 250;
    const readRatio = currentPercent / 100;
    const remainingWords = Math.max(0, loadedContent.totalWords * (1 - readRatio));
    return Math.max(1, Math.ceil(remainingWords / wordsPerMin));
  }, [loadedContent, currentPercent]);

  // 快速退出也要保存最后一次滚动；只在位置变动时延迟写入。
  const pendingSave = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (isPdf || !activeChapter) return;
    const flush = () => {
      pendingSave.current = null;
      const now = Date.now();
      const minutes = Math.floor((now - lastMinuteSyncRef.current) / 60000);
      lastMinuteSyncRef.current += minutes * 60000;
      void saveProgress({
        bookId: activeBook.id, chapterIndex, scrollFraction, percent: currentPercent,
        minutesReadDelta: minutes || undefined, updatedAt: new Date(now).toISOString(),
      });
    };
    pendingSave.current = flush;
    const timer = window.setTimeout(flush, 650);
    return () => window.clearTimeout(timer);
  }, [activeBook.id, activeChapter, chapterIndex, currentPercent, scrollFraction, isPdf, saveProgress]);
  useEffect(() => () => pendingSave.current?.(), []);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const vertical = layout === 'vertical';
    const distance = vertical ? -el.scrollLeft : el.scrollTop;
    const max = vertical ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
    if (max > 0 && Math.abs(distance - max * fractionRef.current) > 0.5) setFraction(distance / max);
  };

  const goToChapter = useCallback((idx: number) => {
    if (idx < 0 || idx >= totalChapters) return;
    setFraction(0);
    setChapterIndex(idx);
    scrollContainerRef.current?.scrollTo({ top: 0, left: 0 });
  }, [totalChapters, setFraction]);

  const stepPage = useCallback((dir: -1 | 1) => {
    const next = pageIndex + dir;
    if (next >= 0 && next < pageCount) setFraction(next / Math.max(1, pageCount - 1));
    else goToChapter(chapterIndex + dir);
  }, [pageIndex, pageCount, chapterIndex, goToChapter, setFraction]);

  // Reader keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');

      if (!isPdf && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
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
        setZenToolbarVisible(false);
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

      if (!inInput && settings.layout === 'vertical' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const el = scrollContainerRef.current;
        if (el) {
          e.preventDefault();
          el.scrollBy({ left: (e.key === 'ArrowLeft' ? -1 : 1) * el.clientWidth * 0.8, behavior: 'smooth' });
        }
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

  const showChrome = !zenMode || zenToolbarVisible || settingsOpen || ttsMenuOpen;
  const vertical = layout === 'vertical';
  const cjk = /^(zh|ja|ko)/i.test(loadedContent.language || activeBook.language);
  const chapterName = activeChapter && headingKey(activeChapter.title) !== headingKey(activeBook.title)
    ? activeChapter.title : '';
  const controlsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (controlsRef.current?.contains(event.target as Node)) return;
      setSettingsOpen(false);
      setTtsMenuOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);
  const chapter = activeChapter && (
    <>
      <header className="folio-chapter">
        <p className="text-[12px] text-[var(--folio-muted)] tabular-nums">
          {t(locale, 'chapterProgress')} {chapterIndex + 1} / {totalChapters}
        </p>
        {chapterName && <h1 className="font-display font-semibold">{chapterName}</h1>}
      </header>
      <div ref={proseRef} lang={loadedContent.language || activeBook.language}
        className={`folio-prose ${FONT_OPTIONS.find(f => f.id === settings.font)?.cls} ${!cjk && !vertical ? 'folio-prose-latin' : ''}`}
        dangerouslySetInnerHTML={{ __html: body }} />
    </>
  );
  const typography = {
    '--reader-font-size': `${settings.fontSize}px`,
    '--reader-line-height': settings.lineHeight,
    '--reader-para-spacing': `${settings.paragraphSpacing}px`,
    '--reader-column': `${(settings.lineHeight + 0.35).toFixed(2)}em`,
  } as React.CSSProperties;
  const backTo = useRef<'scroll' | 'paginated'>('scroll');
  if (!vertical) backTo.current = layout;

  return (
    <div data-testid="reader-view" className="h-full flex flex-col relative overflow-hidden bg-[var(--folio-reader-bg)]">
      {zenMode && !showChrome && <div className="absolute inset-x-0 top-0 h-5 z-20" onMouseEnter={() => setZenToolbarVisible(true)} />}
      <header
        onMouseLeave={() => setZenToolbarVisible(false)}
        onFocus={() => setZenToolbarVisible(true)}
        className={`app-drag h-10 pl-2 flex items-center shrink-0 border-b border-[var(--folio-border)] bg-[var(--folio-bg)] z-30 transition-transform duration-200 ${
          zenMode ? 'absolute inset-x-0 top-0' : 'relative'
        } ${showChrome ? '' : '-translate-y-full pointer-events-none'}`}>
        <button className="app-no-drag folio-tool" data-testid="reader-back-btn" onClick={closeReader}>
          <ArrowLeft size={16} />{t(locale, 'back')}
        </button>
        <div className="flex-1 flex min-w-0 gap-3 items-baseline px-4">
          <span className="font-folio-serif font-semibold truncate text-[15px]">{activeBook.title}</span>
          <span data-testid="reader-chapter-title" className="truncate text-[12px] text-[var(--folio-muted)]">
            {isPdf ? 'PDF' : chapterName}
          </span>
        </div>
        <div className="app-no-drag flex items-center gap-1" ref={controlsRef}>
          {!isPdf && (
            <>
              {([
                ['toc', List, t(locale, 'toc') + ' (Ctrl+B)'],
                ['search', Search, (zh ? '寻词' : 'Find') + ' (Ctrl+F)'],
                ['notes', MessageSquarePlus, zh ? '批注' : 'Notes'],
              ] as const).map(([tab, Icon, label]) => (
                <button key={tab} className="folio-tool" aria-label={label} title={label}
                  aria-pressed={drawerOpen && drawerTab === tab}
                  onClick={() => {
                    setSettingsOpen(false);
                    setTtsMenuOpen(false);
                    setDrawerTab(tab);
                    setDrawerOpen(drawerTab !== tab || !drawerOpen);
                    if (tab === 'search') requestAnimationFrame(() => searchInputRef.current?.focus());
                  }}><Icon size={16} /></button>
              ))}
              <div className="relative">
                <button className="folio-tool" title={t(locale, 'readAloud')} aria-expanded={ttsMenuOpen}
                  onClick={() => {
                    setSettingsOpen(false);
                    if (ttsState === 'idle') setTtsMenuOpen(!ttsMenuOpen);
                    else toggleTts();
                  }}>
                  {ttsState === 'playing' ? <Pause size={16} /> : ttsState === 'paused' ? <Play size={16} /> : <Volume2 size={16} />}
                </button>
                {ttsMenuOpen && (
                  <div className="absolute right-0 top-10 folio-popover w-60">
                    <p className="text-[13px]">{zh ? '朗读速度' : 'Speech rate'}</p>
                    <div className="flex my-3">
                      {TTS_RATES.map(rate => <button key={rate} className="folio-tab" aria-pressed={rate === settings.ttsRate}
                        onClick={() => void updateSettings({ ttsRate: rate })}>{rate}×</button>)}
                    </div>
                    <button className="folio-primary w-full" onClick={() => { toggleTts(); setTtsMenuOpen(false); }}>
                      <Play size={14} />{zh ? '朗读本章' : 'Read chapter'}
                    </button>
                  </div>
                )}
              </div>
              {ttsState !== 'idle' && <button className="folio-tool" title={zh ? '停止朗读' : 'Stop'} onClick={stopTts}><Square size={13} /></button>}
              <button className="folio-tool" aria-pressed={vertical} data-testid="reader-layout-vertical"
                onClick={() => void updateSettings({ layout: vertical ? backTo.current : 'vertical' })}>
                {vertical ? (zh ? '横排' : 'Horizontal') : (zh ? '竖排' : 'Vertical')}
              </button>
              <div className="relative">
                <button data-testid="reader-settings-btn" title={t(locale, 'typography')} className="folio-tool"
                  aria-expanded={settingsOpen} onClick={() => { setTtsMenuOpen(false); setSettingsOpen(!settingsOpen); }}>
                  <span className="font-folio-serif text-[15px]">Aa</span>
                </button>
                {settingsOpen && (
                  <div className="folio-popover absolute right-0 top-10 w-[320px] space-y-4 overflow-auto max-h-[calc(100vh-64px)]">
                    <div className="flex items-center justify-between text-[13px]">
                      {t(locale, 'typography')}
                      <button aria-label={t(locale, 'close')} onClick={() => setSettingsOpen(false)}><X size={15} /></button>
                    </div>
                    <ThemePicker />
                    <div className="grid grid-cols-3">
                      {(['scroll', 'paginated', 'vertical'] as const).map(mode => (
                        <button key={mode} className="folio-tab" aria-pressed={layout === mode}
                          onClick={() => void updateSettings({ layout: mode })}>{t(locale, `${mode}Mode`)}</button>
                      ))}
                    </div>
                    <div className="grid grid-cols-2">
                      {FONT_OPTIONS.map(option => (
                        <button key={option.id} className={`folio-tab ${option.cls}`} aria-pressed={settings.font === option.id}
                          onClick={() => void updateSettings({ font: option.id })}>{zh ? option.labelZh : option.labelEn}</button>
                      ))}
                    </div>
                    {([
                      ['fontSize', zh ? '字号' : 'Type size', 14, 28, 1],
                      ['lineHeight', zh ? '行距' : 'Line height', 1.45, 2.3, 0.05],
                      ['maxWidth', zh ? '版心宽度' : 'Page width', 560, 1020, 20],
                      ['paragraphSpacing', zh ? '段间距' : 'Paragraph gap', 8, 36, 2],
                    ] as const).map(([field, label, min, max, step]) => (
                      <label key={field} className="block text-[12px] text-[var(--folio-ink-soft)]">
                        {label}<span className="float-right tabular-nums">{settings[field]}{step === 0.05 ? '' : 'px'}</span>
                        <input type="range" min={min} max={max} step={step} value={settings[field]}
                          className="block w-full accent-[var(--folio-accent)] cursor-pointer mt-1"
                          onChange={e => void updateSettings({ [field]: Number(e.target.value) })} />
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
          <button className="folio-tool" aria-pressed={isSaved} title={t(locale, isSaved ? 'removeFromShelf' : 'saveToShelf')}
            onClick={() => void toggleShelf(activeBook)}>{isSaved ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}</button>
          <button className="folio-tool" title={t(locale, 'zenMode') + ' (F11)'} onClick={() => {
            setZenToolbarVisible(false);
            setZenMode(!zenMode);
            setSettingsOpen(false);
            setTtsMenuOpen(false);
          }}>{zenMode ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
        </div>
        <WindowControls />
      </header>

      <div className="flex-1 flex min-h-0 relative">
        <div className="flex-1 min-w-0 relative flex flex-col" style={typography}>
          {isPdf ? (
            <React.Suspense fallback={<div className="folio-skeleton h-1" />}>
              <PdfCanvasViewer book={activeBook} initialPage={saved?.pdfPage ?? 1}
                knownPageCount={loadedContent.pdfPageCount} onPageChange={onPdfPage} />
            </React.Suspense>
          ) : layout === 'paginated' ? (
            <div className="flex-1 min-h-0 relative flex items-center justify-center overflow-hidden px-12 py-8">
              <div ref={paginatedViewportRef} onMouseUp={handleTextSelection}
                className="w-full h-full folio-paginated-viewport" style={{ maxWidth: settings.maxWidth + 140 }}>
                <div ref={paginatedContentRef} className="folio-paginated"
                  style={{ transform: `translateX(-${pageIndex * pageStepPx}px)` }}>{chapter}</div>
              </div>
              {([-1, 1] as const).map(dir => (
                <button key={dir} onClick={() => stepPage(dir)}
                  disabled={dir === -1 ? !pageIndex && !chapterIndex : pageIndex >= pageCount - 1 && chapterIndex >= totalChapters - 1}
                  aria-label={dir === -1 ? (zh ? '上一页' : 'Previous page') : (zh ? '下一页' : 'Next page')}
                  className={`absolute inset-y-0 w-12 flex items-center justify-center text-[var(--folio-muted)] hover:text-[var(--folio-accent)] ${dir === -1 ? 'left-0' : 'right-0'}`}>
                  {dir === -1 ? <ChevronLeft size={19} /> : <ChevronRight size={19} />}
                </button>
              ))}
            </div>
          ) : vertical ? (
            <div className="flex-1 min-h-0 flex items-center justify-center px-10">
              <article ref={scrollContainerRef} className="folio-vertical-rtl"
                style={{ maxWidth: settings.maxWidth + 240 }} onScroll={handleScroll} onMouseUp={handleTextSelection}>
                {chapter}
              </article>
            </div>
          ) : (
            <div ref={scrollContainerRef} onScroll={handleScroll} onMouseUp={handleTextSelection}
              className="flex-1 overflow-y-auto px-12 py-12">
              <article className="mx-auto" style={{ maxWidth: settings.maxWidth }}>{chapter}</article>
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
                      className="h-8 px-2.5 rounded-sm text-[12px] font-medium cursor-pointer transition-colors"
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
                className="w-7 h-7 rounded-sm flex items-center justify-center cursor-pointer text-[var(--folio-faint)] hover:text-[var(--folio-ink)] hover:bg-[var(--folio-elevated)]"
              >
                <X size={14} />
              </button>
            </div>

            {/* Drawer body */}
            <div className="flex-1 overflow-y-auto p-3">
              {drawerTab === 'toc' && (
                <div className="flex flex-col gap-0.5">
                  {loadedContent.chapters.map((ch) => {
                    const active = ch.index === chapterIndex;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => goToChapter(ch.index)}
                        className="w-full px-3 py-2 rounded-sm text-left flex items-baseline justify-between gap-2 cursor-pointer transition-colors"
                        style={{
                          backgroundColor: active ? 'var(--folio-accent-soft)' : 'transparent',
                          color: active ? 'var(--folio-accent)' : 'var(--folio-ink-soft)',
                          fontWeight: active ? 600 : 400,
                        }}
                      >
                        <span className="font-folio-serif text-[13px] leading-[1.45] line-clamp-2">
                          {ch.title}
                        </span>
                        <span className="text-[12px] text-[var(--folio-faint)] tabular-nums shrink-0">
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
                      className="w-full h-9 pl-8 pr-8 rounded-sm text-[13px]"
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
                    <div className="text-[12px] text-[var(--folio-faint)] px-1 tabular-nums">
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
                        className="w-full p-2.5 rounded-sm text-left cursor-pointer transition-colors hover:bg-[var(--folio-elevated)]"
                        style={{
                          border: '1px solid var(--folio-border)',
                        }}
                      >
                        <div className="text-[12px] font-medium text-[var(--folio-accent)] truncate mb-1">
                          {hit.chapterTitle}
                        </div>
                        <p className="font-folio-serif text-[12px] leading-[1.6] text-[var(--folio-ink-soft)] line-clamp-3">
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
                    <div className="py-10 px-3 text-center text-[12px] text-[var(--folio-muted)] leading-[1.65]">
                      {t(settings.locale, 'noNotesDesc')}
                    </div>
                  ) : (
                    bookAnnotations.map((note: BookAnnotation) => (
                      <div
                        key={note.id}
                        className={`p-3 rounded-sm border-l-[3px] hl-border-${note.color}`}
                        style={{
                          backgroundColor: 'var(--folio-elevated)',
                        }}
                      >
                        <blockquote className="font-folio-serif text-[13px] leading-[1.65] text-[var(--folio-ink)] line-clamp-4">
                          {note.quote}
                        </blockquote>
                        {note.note && (
                          <p className="text-[12px] text-[var(--folio-ink-soft)] mt-2 pt-2 leading-[1.55]" style={{ borderTop: '1px solid var(--folio-border-strong)' }}>
                            {note.note}
                          </p>
                        )}
                        <div className="flex items-center justify-between mt-2 text-[12px]">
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

      <footer className="relative h-9 shrink-0 group">
        <div className="h-full flex items-center justify-center gap-6 text-[12px] tabular-nums text-[var(--folio-muted)] opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-200">
          {!isPdf && <>
            <button className="folio-tool" disabled={chapterIndex <= 0} onClick={() => goToChapter(chapterIndex - 1)}>
              <ChevronLeft size={14} />{zh ? '上一章' : 'Previous chapter'}
            </button>
            {layout === 'paginated' && <span>{pageIndex + 1} / {pageCount}</span>}
            <button className="folio-tool" disabled={chapterIndex >= totalChapters - 1} onClick={() => goToChapter(chapterIndex + 1)}>
              {zh ? '下一章' : 'Next chapter'}<ChevronRight size={14} />
            </button>
          </>}
          <span>{currentPercent}%</span>
          {!isPdf && <span>{t(locale, 'remainingEst')} {remainingMinutes} {t(locale, 'minutesUnit')}</span>}
        </div>
        <progress aria-label={t(locale, 'chapterProgress')} className="absolute inset-x-0 bottom-0 h-[2px] w-full" max={100} value={currentPercent} />
      </footer>

      {/* Text Selection Floating Highlight Toolbar */}
      {selectionBar && (
        <div
          ref={selectionBarRef}
          className="fixed z-50 -translate-x-1/2 -translate-y-full rounded-sm p-2 animate-folio-modal-in"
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
                className="h-7 px-2 rounded-sm text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]"
              >
                <MessageSquarePlus size={13} />
                {t(settings.locale, 'addNote')}
              </button>

              <button
                type="button"
                onClick={() => void handleCopySelection()}
                className="h-7 px-2 rounded-sm text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]"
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
                className="w-full rounded-sm p-2 text-[12px] resize-none"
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
                  className="h-7 px-2.5 rounded-sm text-[12px] cursor-pointer text-[var(--folio-muted)] hover:bg-[var(--folio-elevated)]"
                >
                  {t(settings.locale, 'cancel')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleSaveHighlight(selectionBar.selectedColor, selectionBar.noteDraft)
                  }
                  className="h-7 px-3 rounded-sm text-[12px] font-medium cursor-pointer"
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
