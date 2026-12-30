import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, Upload, X } from 'lucide-react';
import { t } from '../shared/i18n';
import { api } from './lib/api';
import { subscribeAndroidBackButton, subscribeAppBackground } from './lib/nativeLifecycle';
import { AppProvider, useAppStore } from './store/useAppStore';
import { TitleBar } from './components/TitleBar';
import { MobileBottomNav, Sidebar } from './components/Sidebar';
import { BrowseView } from './components/BrowseView';
import { BookshelfView } from './components/BookshelfView';
import { NotesView } from './components/NotesView';
import { ReaderView } from './components/ReaderView';
import { BookDetailModal } from './components/BookDetailModal';
import { SettingsModal } from './components/SettingsModal';

const SUPPORTED_EXT_RE = /\.(epub|pdf|txt|md)$/i;

function isVisibleElement(el: HTMLElement | null): el is HTMLElement {
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && getComputedStyle(el).display !== 'none';
}

const AppShell: React.FC = () => {
  const {
    view,
    setView,
    selectedBook,
    closeBookDetail,
    closeReader,
    settings,
    settingsModalOpen,
    closeSettings,
    importLocalPaths,
    toasts,
    dismissToast,
    addToast,
  } = useAppStore();

  const titlebarSearchRef = useRef<HTMLInputElement | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragDepthRef = useRef(0);

  const backStateRef = useRef({ settingsModalOpen, selectedBook, view });
  backStateRef.current = { settingsModalOpen, selectedBook, view };
  const backActionsRef = useRef({ closeSettings, closeBookDetail, closeReader, setView });
  backActionsRef.current = { closeSettings, closeBookDetail, closeReader, setView };

  // Native Android physical Back button and background transitions
  useEffect(() => {
    return subscribeAndroidBackButton(() => {
      const state = backStateRef.current;
      const actions = backActionsRef.current;
      if (state.settingsModalOpen) {
        actions.closeSettings();
        return true;
      }
      if (state.selectedBook) {
        actions.closeBookDetail();
        return true;
      }
      if (state.view === 'reader') {
        const ev = new CustomEvent('folio:android-back', { cancelable: true });
        window.dispatchEvent(ev);
        if (ev.defaultPrevented) return true;
        window.dispatchEvent(new CustomEvent('folio:app-background'));
        actions.closeReader();
        return true;
      }
      if (state.view !== 'bookshelf') {
        actions.setView('bookshelf');
        return true;
      }
      return false;
    });
  }, []);

  useEffect(() => {
    return subscribeAppBackground(() => {
      window.dispatchEvent(new CustomEvent('folio:app-background'));
    });
  }, []);

  // Global keyboard shortcuts: Ctrl+K focuses local bookshelf search; Escape closes detail modal.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        if (settingsModalOpen) return;
        e.preventDefault();
        const titleInput = titlebarSearchRef.current;
        const shelfInput = document.getElementById('folio-shelf-search');
        const target = isVisibleElement(titleInput) ? titleInput : isVisibleElement(shelfInput) ? shelfInput : null;
        if (target instanceof HTMLInputElement) {
          target.focus();
          target.select();
        } else {
          setView('bookshelf');
          window.setTimeout(() => {
            const fallback = isVisibleElement(titlebarSearchRef.current)
              ? titlebarSearchRef.current
              : document.getElementById('folio-shelf-search');
            if (fallback instanceof HTMLInputElement) {
              fallback.focus();
              fallback.select();
            }
          }, 90);
        }
        return;
      }

      if (e.key === 'Escape' && selectedBook) {
        closeBookDetail();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedBook, closeBookDetail, settingsModalOpen, setView]);

  // Global drag-and-drop overlay for local books
  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDraggingFiles(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
    };

    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDraggingFiles(false);
      }
    };

    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingFiles(false);

      const files = Array.from(e.dataTransfer?.files ?? []);
      const validPaths = files
        .filter((f) => SUPPORTED_EXT_RE.test(f.name))
        .map((f) => {
          try {
            return api.getPathForFile?.(f) || (f as File & { path?: string }).path || '';
          } catch {
            return (f as File & { path?: string }).path || '';
          }
        })
        .filter((p): p is string => Boolean(p));

      if (validPaths.length > 0) {
        void importLocalPaths(validPaths);
      } else if (files.length > 0) {
        addToast(
          settings.locale === 'zh'
            ? '仅支持导入 EPUB / PDF / TXT / MD 格式，或点击「导入本地书籍」按钮选择。'
            : 'Drop EPUB, PDF, TXT, or MD files (or use the Import Local Book button).',
          'info',
        );
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [importLocalPaths, addToast, settings.locale]);

  const inReader = view === 'reader';

  return (
    <div
      className="h-full w-full flex flex-col overflow-hidden"
      style={{
        backgroundColor: 'var(--folio-bg)',
        color: 'var(--folio-ink)',
      }}
    >
      {!inReader && <TitleBar searchInputRef={titlebarSearchRef} />}

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {!inReader && <Sidebar />}

        <main className="flex-1 min-w-0 min-h-0 overflow-hidden relative">
          {view === 'bookshelf' && <BookshelfView />}
          {view === 'categories' && <BrowseView />}
          {view === 'notes' && <NotesView />}
          {view === 'reader' && <ReaderView />}
        </main>
      </div>
      {!inReader && <MobileBottomNav />}

      <BookDetailModal />
      {settingsModalOpen && <SettingsModal />}

      {/* Global Drag & Drop Overlay */}
      {isDraggingFiles && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-10 pointer-events-none"
          style={{
            backgroundColor: 'var(--folio-backdrop)',
            backdropFilter: 'blur(4px)',
          }}
        >
          <div
            className="max-w-lg w-full rounded-xl p-12 flex flex-col items-center text-center animate-folio-modal-in"
            style={{
              backgroundColor: 'var(--folio-surface)',
              border: '2px dashed var(--folio-accent)',
              boxShadow: 'var(--folio-shadow-lg)',
            }}
          >
            <div
              className="w-14 h-14 rounded-full flex items-center justify-center mb-4"
              style={{
                backgroundColor: 'var(--folio-accent-soft)',
                color: 'var(--folio-accent)',
              }}
            >
              <Upload size={26} />
            </div>
            <p className="font-folio-serif text-[20px] font-semibold text-[var(--folio-ink)]">
              {t(settings.locale, 'dropHint')}
            </p>
            <span className="text-[12px] tracking-widest uppercase text-[var(--folio-faint)] mt-2">
              EPUB · PDF · TXT · MD
            </span>
          </div>
        </div>
      )}

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div
          className="fixed bottom-16 md:bottom-5 right-3 md:right-5 left-3 md:left-auto z-[80] flex flex-col gap-2 md:max-w-sm pointer-events-none"
          aria-live="polite"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className="pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-[13px] animate-folio-fade-up"
              style={{
                backgroundColor: 'var(--folio-surface)',
                color: 'var(--folio-ink)',
                border: '1px solid var(--folio-border-strong)',
                boxShadow: 'var(--folio-shadow-md)',
              }}
            >
              {toast.tone === 'success' && (
                <CheckCircle2 size={16} className="shrink-0" style={{ color: 'var(--folio-success)' }} />
              )}
              {toast.tone === 'error' && (
                <AlertCircle size={16} className="shrink-0" style={{ color: 'var(--folio-danger)' }} />
              )}
              {toast.tone === 'info' && (
                <Info size={16} className="shrink-0" style={{ color: 'var(--folio-accent)' }} />
              )}
              <span className="flex-1 leading-[1.4]">{toast.message}</span>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                className="text-[var(--folio-faint)] hover:text-[var(--folio-ink)] cursor-pointer shrink-0"
                aria-label="关闭提示"
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="h-screen w-screen flex items-center justify-center p-8"
          style={{
            backgroundColor: 'var(--folio-bg)',
            color: 'var(--folio-ink)',
          }}
        >
          <div
            className="max-w-md w-full p-8 rounded-xl text-center"
            style={{
              backgroundColor: 'var(--folio-surface)',
              border: '1px solid var(--folio-border)',
              boxShadow: 'var(--folio-shadow-md)',
            }}
          >
            <h1 className="font-folio-serif text-[24px] font-semibold">
              宋韵书阁 · 界面遇到异常
            </h1>
            <p className="text-[13px] text-[var(--folio-muted)] mt-2 break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 h-9 px-5 rounded-lg text-[13px] font-medium cursor-pointer"
              style={{
                backgroundColor: 'var(--folio-accent)',
                color: 'var(--folio-accent-ink)',
              }}
            >
              重新加载 / Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export const App: React.FC = () => {
  return (
    <AppErrorBoundary>
      <AppProvider>
        <AppShell />
      </AppProvider>
    </AppErrorBoundary>
  );
};

export default App;
