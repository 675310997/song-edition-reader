import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Maximize2,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { t } from '../../shared/i18n';
import type { BookRecord } from '../../shared/types';
import { api } from '../lib/api';
import { useAppStore } from '../store/useAppStore';

try {
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
} catch {
  // graceful fallback if worker registration fails in non-standard environment
}

type ZoomMode = 0.75 | 1 | 1.25 | 1.5 | 'fit';

interface PdfCanvasViewerProps {
  book: BookRecord;
  initialPage?: number;
  knownPageCount?: number;
  onPageChange?: (page: number, totalPages: number) => void;
}

const ZOOM_PRESETS: Array<{ value: ZoomMode; label: string }> = [
  { value: 0.75, label: '75%' },
  { value: 1, label: '100%' },
  { value: 1.25, label: '125%' },
  { value: 1.5, label: '150%' },
  { value: 'fit', label: 'Fit' },
];

export const PdfCanvasViewer: React.FC<PdfCanvasViewerProps> = ({
  book,
  initialPage = 1,
  knownPageCount,
  onPageChange,
}) => {
  const { settings, saveProgress } = useAppStore();

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const initialPageRef = useRef<number>(initialPage);
  const lastBookIdRef = useRef<string>(book.id);
  if (lastBookIdRef.current !== book.id) {
    lastBookIdRef.current = book.id;
    initialPageRef.current = initialPage;
  }
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pageNumber, setPageNumber] = useState(Math.max(1, initialPage));
  const [pageInput, setPageInput] = useState(String(Math.max(1, initialPage)));
  const [numPages, setNumPages] = useState(knownPageCount ?? 0);
  const [zoom, setZoom] = useState<ZoomMode>('fit');
  const [containerWidth, setContainerWidth] = useState(860);
  const [isRendering, setIsRendering] = useState(false);

  // Track container width for Fit Width
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width && width > 120) {
        setContainerWidth(width);
      }
    });
    ro.observe(el);
    setContainerWidth(el.clientWidth || 860);
    return () => ro.disconnect();
  }, [isLoading, error]);

  const loadDocument = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      if (pdfDocRef.current) {
        void pdfDocRef.current.destroy();
        pdfDocRef.current = null;
      }

      const raw = await api.readPdfBytes(book.id);
      if (!raw || raw.byteLength === 0) {
        throw new Error(
          settings.locale === 'zh'
            ? '未能读取到有效的 PDF 文件数据。'
            : 'No PDF bytes returned for this book.',
        );
      }

      const copy = new Uint8Array(raw.byteLength);
      copy.set(raw);

      let doc: pdfjsLib.PDFDocumentProxy;
      const savedWorkerSrc = pdfjsLib.GlobalWorkerOptions.workerSrc;
      try {
        doc = await pdfjsLib.getDocument({ data: copy }).promise;
      } catch {
        // Fallback: retry without external worker URL for this load only
        const retryCopy = new Uint8Array(raw.byteLength);
        retryCopy.set(raw);
        try {
          pdfjsLib.GlobalWorkerOptions.workerSrc = '';
          doc = await pdfjsLib.getDocument({
            data: retryCopy,
            useWorkerFetch: false,
            isEvalSupported: false,
          }).promise;
        } finally {
          pdfjsLib.GlobalWorkerOptions.workerSrc = savedWorkerSrc;
        }
      }

      pdfDocRef.current = doc;
      setNumPages(doc.numPages);
      const safePage = Math.min(doc.numPages, Math.max(1, initialPageRef.current));
      setPageNumber(safePage);
      setPageInput(String(safePage));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoading(false);
    }
  }, [book.id, settings.locale]);

  useEffect(() => {
    void loadDocument();
    return () => {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
      }
      if (pdfDocRef.current) {
        void pdfDocRef.current.destroy();
        pdfDocRef.current = null;
      }
    };
  }, [loadDocument]);

  // Render active page to HiDPI canvas
  useEffect(() => {
    const doc = pdfDocRef.current;
    const canvas = canvasRef.current;
    if (!doc || !canvas || isLoading) return;

    let cancelled = false;

    const renderPage = async () => {
      setIsRendering(true);
      try {
        if (renderTaskRef.current) {
          try {
            renderTaskRef.current.cancel();
          } catch {
            // ignore
          }
          renderTaskRef.current = null;
        }

        const page = await doc.getPage(pageNumber);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const targetWidth = Math.max(300, Math.min(containerWidth - 64, 1180));
        const scale = zoom === 'fit' ? targetWidth / baseViewport.width : zoom;
        const viewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const task = page.render({ canvasContext: ctx, viewport });
        renderTaskRef.current = task;
        await task.promise;
      } catch (err) {
        if (
          err &&
          typeof err === 'object' &&
          'name' in err &&
          (err as { name?: string }).name === 'RenderingCancelledException'
        ) {
          return;
        }
      } finally {
        if (!cancelled) {
          setIsRendering(false);
        }
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
    };
  }, [pageNumber, zoom, containerWidth, isLoading, numPages]);

  // Persist reading progress when page changes
  useEffect(() => {
    if (isLoading || error || numPages <= 0) return;
    setPageInput(String(pageNumber));
    const percent = Math.round((pageNumber / numPages) * 100);
    onPageChange?.(pageNumber, numPages);
    void saveProgress({
      bookId: book.id,
      chapterIndex: pageNumber - 1,
      scrollFraction: pageNumber / numPages,
      pdfPage: pageNumber,
      totalPages: numPages,
      percent,
      updatedAt: new Date().toISOString(),
    });
  }, [pageNumber, numPages, book.id, saveProgress, onPageChange, isLoading, error]);

  const goToPage = useCallback(
    (next: number) => {
      if (numPages <= 0) return;
      const clamped = Math.min(numPages, Math.max(1, next));
      setPageNumber(clamped);
      containerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [numPages],
  );

  // ArrowLeft / ArrowRight navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goToPage(pageNumber - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goToPage(pageNumber + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pageNumber, goToPage]);

  const stepZoom = (dir: -1 | 1) => {
    const numericSteps: Array<0.75 | 1 | 1.25 | 1.5> = [0.75, 1, 1.25, 1.5];
    if (zoom === 'fit') {
      setZoom(dir > 0 ? 1.25 : 0.75);
      return;
    }
    const idx = numericSteps.indexOf(zoom);
    const nextIdx = Math.min(numericSteps.length - 1, Math.max(0, idx + dir));
    setZoom(numericSteps[nextIdx]);
  };

  if (isLoading) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 text-[var(--folio-muted)]">
        <Loader2 size={24} className="animate-spin text-[var(--folio-accent)]" />
        <span className="text-[13px]">
          {settings.locale === 'zh' ? '正在渲染 PDF 文档…' : 'Rendering PDF document…'}
        </span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-full flex items-center justify-center p-8">
        <div
          className="max-w-md text-center p-8 rounded-sm"
          style={{
            backgroundColor: 'var(--folio-surface)',
            border: '1px solid var(--folio-border)',
          }}
        >
          <h3 className="font-folio-serif text-[18px] font-semibold text-[var(--folio-ink)]">
            {settings.locale === 'zh' ? 'PDF 渲染失败' : 'Unable to render PDF'}
          </h3>
          <p className="text-[13px] text-[var(--folio-muted)] mt-2 break-words">{error}</p>
          <button
            type="button"
            onClick={() => void loadDocument()}
            className="mt-5 h-9 px-4 rounded-sm text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer"
            style={{
              backgroundColor: 'var(--folio-accent)',
              color: 'var(--folio-accent-ink)',
            }}
          >
            <RotateCcw size={14} />
            {t(settings.locale, 'retry')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full flex flex-col min-h-0">
      {/* PDF controls bar */}
      <div
        className="absolute z-10 bottom-3 left-1/2 -translate-x-1/2 h-9 flex items-center gap-3 px-3 shadow-sm"
        style={{
          backgroundColor: 'var(--folio-surface)',
          border: '1px solid var(--folio-border)',
        }}
      >
        {/* Page navigation */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={pageNumber <= 1}
            onClick={() => goToPage(pageNumber - 1)}
            aria-label={settings.locale === 'zh' ? '上一页' : 'Previous page'}
            className="w-7 h-7 rounded-sm flex items-center justify-center cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed hover:bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]"
          >
            <ChevronLeft size={16} />
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = parseInt(pageInput, 10);
              if (!Number.isNaN(parsed)) {
                goToPage(parsed);
              } else {
                setPageInput(String(pageNumber));
              }
            }}
            className="flex items-center gap-1.5 text-[12px]"
          >
            <input
              type="text"
              inputMode="numeric"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={() => {
                const parsed = parseInt(pageInput, 10);
                if (!Number.isNaN(parsed)) {
                  goToPage(parsed);
                } else {
                  setPageInput(String(pageNumber));
                }
              }}
              aria-label={settings.locale === 'zh' ? '页码' : 'Page number'}
              className="w-12 h-7 text-center rounded-sm tabular-nums text-[12px]"
              style={{
                backgroundColor: 'var(--folio-elevated)',
                color: 'var(--folio-ink)',
                border: '1px solid var(--folio-border)',
              }}
            />
            <span className="text-[var(--folio-muted)] tabular-nums">/ {numPages}</span>
          </form>

          <button
            type="button"
            disabled={pageNumber >= numPages}
            onClick={() => goToPage(pageNumber + 1)}
            aria-label={settings.locale === 'zh' ? '下一页' : 'Next page'}
            className="w-7 h-7 rounded-sm flex items-center justify-center cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed hover:bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]"
          >
            <ChevronRight size={16} />
          </button>
        </div>

        <div className="w-px h-4" style={{ backgroundColor: 'var(--folio-border)' }} />

        {/* Zoom controls */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => stepZoom(-1)}
            aria-label={settings.locale === 'zh' ? '缩小' : 'Zoom out'}
            className="w-7 h-7 rounded-sm flex items-center justify-center cursor-pointer hover:bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]"
          >
            <ZoomOut size={15} />
          </button>
          <select
            value={String(zoom)}
            onChange={(e) => {
              const val = e.target.value;
              setZoom(val === 'fit' ? 'fit' : (Number(val) as ZoomMode));
            }}
            aria-label={settings.locale === 'zh' ? '缩放比例' : 'Zoom level'}
            className="h-7 px-2 rounded-sm text-[12px] cursor-pointer"
            style={{
              backgroundColor: 'var(--folio-elevated)',
              color: 'var(--folio-ink)',
              border: '1px solid var(--folio-border)',
            }}
          >
            {ZOOM_PRESETS.map((preset) => (
              <option key={String(preset.value)} value={String(preset.value)}>
                {preset.value === 'fit'
                  ? settings.locale === 'zh'
                    ? '适应宽度'
                    : 'Fit Width'
                  : preset.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => stepZoom(1)}
            aria-label={settings.locale === 'zh' ? '放大' : 'Zoom in'}
            className="w-7 h-7 rounded-sm flex items-center justify-center cursor-pointer hover:bg-[var(--folio-elevated)] text-[var(--folio-ink-soft)]"
          >
            <ZoomIn size={15} />
          </button>
          <button
            type="button"
            onClick={() => setZoom('fit')}
            title={settings.locale === 'zh' ? '适应宽度' : 'Fit Width'}
            className="w-7 h-7 rounded-sm flex items-center justify-center cursor-pointer hover:bg-[var(--folio-elevated)] text-[var(--folio-muted)]"
          >
            <Maximize2 size={13} />
          </button>
        </div>

        {isRendering && <Loader2 size={13} className="animate-spin text-[var(--folio-faint)]" />}
      </div>

      {/* Canvas scroll surface */}
      <div
        ref={containerRef}
        className="flex-1 overflow-auto flex items-start p-7 pb-16"
        style={{ backgroundColor: 'var(--folio-elevated)' }}
      >
        <div
          className="shrink-0 mx-auto overflow-hidden bg-white"
          style={{
            boxShadow: 'var(--folio-shadow-lg)',
            border: '1px solid var(--folio-border)',
          }}
        >
          <canvas ref={canvasRef} className="block" />
        </div>
      </div>
    </div>
  );
};
