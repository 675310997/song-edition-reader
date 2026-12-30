import React, { useMemo, useState } from 'react';
import {
  BookmarkCheck,
  Copy,
  Download,
  ExternalLink,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { t } from '../../shared/i18n';
import type { BookAnnotation, HighlightColor } from '../../shared/types';
import {
  copyTextToClipboard,
  formatHighlightLabel,
  formatRelativeTime,
} from '../lib/api';
import { useAppStore } from '../store/useAppStore';

const HIGHLIGHT_COLORS: HighlightColor[] = ['amber', 'sage', 'rose', 'sky'];

export const NotesView: React.FC = () => {
  const {
    annotations,
    libraryMap,
    catalog,
    settings,
    exportMarkdown,
    deleteAnnotation,
    openBook,
    addToast,
  } = useAppStore();

  const [colorFilter, setColorFilter] = useState<HighlightColor | 'all'>('all');
  const [bookFilter, setBookFilter] = useState<string>('all');
  const [query, setQuery] = useState('');

  const bookOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of annotations) {
      if (!map.has(a.bookId)) {
        map.set(a.bookId, a.bookTitle);
      }
    }
    return Array.from(map.entries()).map(([id, title]) => ({ id, title }));
  }, [annotations]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return annotations.filter((a) => {
      if (colorFilter !== 'all' && a.color !== colorFilter) return false;
      if (bookFilter !== 'all' && a.bookId !== bookFilter) return false;
      if (q) {
        const hay = `${a.quote} ${a.note ?? ''} ${a.bookTitle} ${a.chapterTitle}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [annotations, colorFilter, bookFilter, query]);

  const grouped = useMemo(() => {
    const groups = new Map<
      string,
      { bookId: string; bookTitle: string; bookAuthor: string; items: BookAnnotation[] }
    >();
    for (const a of filtered) {
      let g = groups.get(a.bookId);
      if (!g) {
        g = {
          bookId: a.bookId,
          bookTitle: a.bookTitle,
          bookAuthor: a.bookAuthor,
          items: [],
        };
        groups.set(a.bookId, g);
      }
      g.items.push(a);
    }
    return Array.from(groups.values());
  }, [filtered]);

  const handleJump = (note: BookAnnotation) => {
    const fromLib = libraryMap.get(note.bookId)?.book;
    if (fromLib) {
      void openBook(fromLib, note.chapterIndex);
      return;
    }
    // 摘录可能来自轮换推荐中未收藏的书。
    if (catalog) {
      const featured = [catalog.spotlightBook, ...(catalog.spotlightBooks ?? [])].find(book => book.id === note.bookId);
      if (featured) {
        void openBook(featured, note.chapterIndex);
        return;
      }
      for (const shelf of catalog.shelves) {
        const found = shelf.books.find((b) => b.id === note.bookId);
        if (found) {
          void openBook(found, note.chapterIndex);
          return;
        }
      }
    }
    addToast(
      settings.locale === 'zh'
        ? '请先在书架或搜索中打开该书'
        : 'Open this book from your bookshelf or search to jump to the chapter',
      'info',
    );
  };

  const handleCopy = async (note: BookAnnotation) => {
    const citation = note.bookAuthor
      ? `“${note.quote}”\n— ${note.bookTitle}，${note.bookAuthor}（${note.chapterTitle}）`
      : `“${note.quote}”\n— ${note.bookTitle}（${note.chapterTitle}）`;
    const ok = await copyTextToClipboard(citation);
    if (ok) {
      addToast(t(settings.locale, 'copySuccess'), 'success');
    }
  };

  return (
    <div className="folio-page">
      <div className="max-w-6xl mx-auto flex flex-col gap-6 pb-10">
        {/* Header */}
        <header className="flex flex-wrap items-center md:items-end justify-between gap-3 md:gap-4">
          <div>
            <h1 className="font-display text-[30px] md:text-[40px] font-semibold text-[var(--folio-ink)]">
              {t(settings.locale, 'navNotes')}
            </h1>
            <p className="text-[13px] text-[var(--folio-muted)] mt-1">
              {settings.locale === 'zh'
                ? `共保存 ${annotations.length} 条摘录与批注`
                : `${annotations.length} highlight(s) & margin notes`}
            </p>
          </div>

          <button
            type="button"
            disabled={annotations.length === 0}
            onClick={() => void exportMarkdown(bookFilter === 'all' ? undefined : bookFilter)}
            className="h-11 md:h-9 px-4 rounded-sm text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer transition-all disabled:opacity-45 disabled:cursor-not-allowed"
            style={{
              backgroundColor: 'var(--folio-accent)',
              color: 'var(--folio-accent-ink)',
              boxShadow: 'var(--folio-shadow-sm)',
            }}
          >
            <Download size={14} />
            {t(settings.locale, 'exportMarkdown')}
          </button>
        </header>

        {/* Filter bar */}
        {annotations.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {/* Color pills */}
              <button
                type="button"
                onClick={() => setColorFilter('all')}
                className="h-10 md:h-8 px-3 rounded-sm text-[12px] font-medium cursor-pointer transition-colors"
                style={{
                  backgroundColor:
                    colorFilter === 'all' ? 'var(--folio-ink)' : 'var(--folio-surface)',
                  color:
                    colorFilter === 'all' ? 'var(--folio-bg)' : 'var(--folio-ink-soft)',
                  border: '1px solid var(--folio-border)',
                }}
              >
                {t(settings.locale, 'filterAll')}
              </button>
              {HIGHLIGHT_COLORS.map((color) => {
                const active = colorFilter === color;
                return (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setColorFilter(color)}
                    className="h-10 md:h-8 px-2.5 rounded-sm text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--folio-elevated)' : 'var(--folio-surface)',
                      color: active ? 'var(--folio-ink)' : 'var(--folio-muted)',
                      border: `1px solid ${active ? 'var(--folio-border-strong)' : 'var(--folio-border)'}`,
                    }}
                  >
                    <span className={`w-2.5 h-2.5 rounded-full hl-dot-${color}`} />
                    {formatHighlightLabel(color, settings.locale)}
                  </button>
                );
              })}

              {bookOptions.length > 1 && (
                <select
                  value={bookFilter}
                  onChange={(e) => setBookFilter(e.target.value)}
                  className="h-10 md:h-8 px-2.5 rounded-sm text-[12px] max-md:text-[16px] min-w-0 max-w-full md:max-w-[200px] cursor-pointer"
                  style={{
                    backgroundColor: 'var(--folio-surface)',
                    color: 'var(--folio-ink-soft)',
                    border: '1px solid var(--folio-border)',
                  }}
                >
                  <option value="all">
                    {settings.locale === 'zh' ? '全部书籍' : 'All Books'}
                  </option>
                  {bookOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="relative w-full sm:w-64">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-[var(--folio-faint)]"
              />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  settings.locale === 'zh' ? '检索摘录或批注…' : 'Search highlights…'
                }
                className="w-full h-10 md:h-8 pl-8 pr-9 md:pr-3 rounded-sm text-[12px] max-md:text-[16px]"
                style={{
                  backgroundColor: 'var(--folio-surface)',
                  color: 'var(--folio-ink)',
                  border: '1px solid var(--folio-border)',
                }}
              />
              {query && (
                <button
                  type="button"
                  aria-label={t(settings.locale, 'close')}
                  onClick={() => setQuery('')}
                  className="md:hidden absolute right-0.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-[var(--folio-faint)]"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Empty state */}
        {annotations.length === 0 ? (
          <div className="py-24 flex flex-col items-center text-center">
            <BookmarkCheck size={24} strokeWidth={1.5} className="mb-4 text-[var(--folio-accent)]" />
            <h2 className="font-folio-serif text-[24px] font-semibold text-[var(--folio-ink)]">
              {t(settings.locale, 'noNotesTitle')}
            </h2>
            <p className="text-[13px] text-[var(--folio-muted)] max-w-md leading-[1.7] mt-2">
              {t(settings.locale, 'noNotesDesc')}
            </p>
          </div>
        ) : grouped.length === 0 ? (
          <div className="py-16 text-center text-[13px] text-[var(--folio-muted)]">
            {settings.locale === 'zh'
              ? '没有符合筛选条件的摘录。'
              : 'No highlights match your current filters.'}
          </div>
        ) : (
          <div className="flex flex-col gap-8">
            {grouped.map((group) => (
              <section key={group.bookId} className="flex flex-col gap-3">
                <div
                  className="flex items-baseline justify-between pb-2"
                  style={{ borderBottom: '1px solid var(--folio-border)' }}
                >
                  <div className="flex items-baseline gap-2.5 min-w-0">
                    <h2 className="font-folio-serif text-[18px] font-semibold text-[var(--folio-ink)] truncate">
                      {group.bookTitle}
                    </h2>
                    {group.bookAuthor && (
                      <span className="text-[12px] text-[var(--folio-muted)] truncate">
                        {group.bookAuthor}
                      </span>
                    )}
                  </div>
                  <span className="text-[12px] text-[var(--folio-faint)] tabular-nums shrink-0">
                    {group.items.length}
                  </span>
                </div>

                <div className="flex flex-col gap-3">
                  {group.items.map((note) => (
                    <article
                      key={note.id}
                      className={`py-3 pl-4 md:pl-5 border-l-2 hl-border-${note.color} min-w-0`}
                    >
                      <blockquote className="font-folio-serif text-[15px] leading-[1.82] text-[var(--folio-ink)] break-words">
                        {note.quote}
                      </blockquote>

                      {note.note && (
                        <div
                          className="mt-3 px-3.5 py-2.5 rounded-sm text-[13px] leading-[1.65] text-[var(--folio-ink-soft)] break-words"
                          style={{
                            backgroundColor: 'var(--folio-elevated)',
                          }}
                        >
                          {note.note}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-2.5" style={{ borderTop: '1px solid var(--folio-border)' }}>
                        <div className="flex items-center gap-2 text-[12px] text-[var(--folio-muted)] min-w-0">
                          <span className={`w-2 h-2 rounded-full shrink-0 hl-dot-${note.color}`} />
                          <span className="truncate">{note.chapterTitle}</span>
                          <span className="text-[var(--folio-faint)] shrink-0">·</span>
                          <span className="shrink-0">
                            {formatRelativeTime(note.updatedAt, settings.locale)}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 md:gap-1 ml-auto shrink-0">
                          <button
                            type="button"
                            onClick={() => handleJump(note)}
                            className="h-10 md:h-7 px-2.5 md:px-2 rounded text-[12px] inline-flex items-center gap-1 cursor-pointer transition-colors hover:bg-[var(--folio-elevated)] text-[var(--folio-accent)]"
                          >
                            <ExternalLink size={12} />
                            {settings.locale === 'zh' ? '跳转章节' : 'Open'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopy(note)}
                            aria-label={t(settings.locale, 'copyQuote')}
                            title={t(settings.locale, 'copyQuote')}
                            className="w-10 h-10 md:w-7 md:h-7 rounded flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--folio-elevated)] text-[var(--folio-muted)] hover:text-[var(--folio-ink)]"
                          >
                            <Copy size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteAnnotation(note.id)}
                            aria-label={t(settings.locale, 'delete')}
                            title={t(settings.locale, 'delete')}
                            className="w-10 h-10 md:w-7 md:h-7 rounded flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--folio-danger-soft)] text-[var(--folio-muted)] hover:text-[var(--folio-danger)]"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
