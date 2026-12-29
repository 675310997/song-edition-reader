import React, { useMemo, useState } from 'react';
import { FolderPlus, Library, Upload } from 'lucide-react';
import { t } from '../../shared/i18n';
import { useAppStore } from '../store/useAppStore';
import { BookCard } from './BookCard';

type ShelfFilter = 'all' | 'reading' | 'finished' | 'local';

export const BookshelfView: React.FC = () => {
  const {
    library,
    settings,
    importLocalBooks,
    removeFromShelf,
    setView,
  } = useAppStore();

  const [filter, setFilter] = useState<ShelfFilter>('all');

  const counts = useMemo(() => {
    const reading = library.filter((e) => !e.finished && e.progress.percent > 0).length;
    const finished = library.filter((e) => e.finished).length;
    const local = library.filter((e) => e.book.source === 'local').length;
    return { all: library.length, reading, finished, local };
  }, [library]);

  const filtered = useMemo(() => {
    switch (filter) {
      case 'reading':
        return library.filter((e) => !e.finished && e.progress.percent > 0);
      case 'finished':
        return library.filter((e) => e.finished);
      case 'local':
        return library.filter((e) => e.book.source === 'local');
      case 'all':
      default:
        return library;
    }
  }, [library, filter]);

  const tabs: Array<{ id: ShelfFilter; label: string; count: number }> = [
    { id: 'all', label: t(settings.locale, 'filterAll'), count: counts.all },
    { id: 'reading', label: t(settings.locale, 'filterReading'), count: counts.reading },
    { id: 'finished', label: t(settings.locale, 'filterFinished'), count: counts.finished },
    { id: 'local', label: t(settings.locale, 'filterLocal'), count: counts.local },
  ];

  return (
    <div className="h-full overflow-y-auto px-8 py-7 animate-folio-fade-up">
      <div className="max-w-6xl mx-auto flex flex-col gap-6 pb-10">
        {/* Header */}
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-folio-serif text-[26px] font-semibold tracking-tight text-[var(--folio-ink)]">
              {t(settings.locale, 'navBookshelf')}
            </h1>
            <p className="text-[13px] text-[var(--folio-muted)] mt-1">
              {settings.locale === 'zh'
                ? `共收藏 ${library.length} 部书籍 · 支持拖拽导入本地 EPUB / PDF / TXT / MD`
                : `${library.length} book(s) in your library · Drop EPUB / PDF / TXT / MD anywhere`}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void importLocalBooks()}
            className="h-9 px-4 rounded-lg text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer transition-all hover:opacity-92"
            style={{
              backgroundColor: 'var(--folio-accent)',
              color: 'var(--folio-accent-ink)',
              boxShadow: 'var(--folio-shadow-sm)',
            }}
          >
            <FolderPlus size={15} />
            {t(settings.locale, 'importLocal')}
          </button>
        </header>

        {/* Filter tabs */}
        <div
          className="flex items-center gap-1 border-b pb-0"
          style={{ borderColor: 'var(--folio-border)' }}
        >
          {tabs.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className="relative px-3.5 py-2.5 text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer transition-colors"
                style={{
                  color: active ? 'var(--folio-accent)' : 'var(--folio-muted)',
                }}
              >
                <span>{tab.label}</span>
                <span
                  className="text-[11px] px-1.5 py-0.5 rounded-full leading-none tabular-nums"
                  style={{
                    backgroundColor: active ? 'var(--folio-accent-soft)' : 'var(--folio-elevated)',
                    color: active ? 'var(--folio-accent)' : 'var(--folio-faint)',
                  }}
                >
                  {tab.count}
                </span>
                {active && (
                  <span
                    className="absolute bottom-0 left-2 right-2 h-[2px] rounded-full"
                    style={{ backgroundColor: 'var(--folio-accent)' }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Empty shelf state */}
        {library.length === 0 ? (
          <div
            className="rounded-2xl p-12 flex flex-col items-center text-center folio-paper-surface"
            style={{
              backgroundColor: 'var(--folio-surface)',
              border: '1.5px dashed var(--folio-border-strong)',
            }}
          >
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center mb-4"
              style={{
                backgroundColor: 'var(--folio-elevated)',
                color: 'var(--folio-accent)',
              }}
            >
              <Library size={22} strokeWidth={1.7} />
            </div>
            <h2 className="font-folio-serif text-[21px] font-semibold text-[var(--folio-ink)]">
              {t(settings.locale, 'noBooksTitle')}
            </h2>
            <p className="text-[13.5px] text-[var(--folio-muted)] max-w-md leading-[1.7] mt-2">
              {t(settings.locale, 'noBooksDesc')}
            </p>
            <div className="flex flex-wrap justify-center gap-3 mt-6">
              <button
                type="button"
                onClick={() => void importLocalBooks()}
                className="h-9 px-4 rounded-lg text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer"
                style={{
                  backgroundColor: 'var(--folio-accent)',
                  color: 'var(--folio-accent-ink)',
                }}
              >
                <Upload size={14} />
                {t(settings.locale, 'importLocal')}
              </button>
              <button
                type="button"
                onClick={() => setView('discover')}
                className="h-9 px-4 rounded-lg text-[13px] font-medium cursor-pointer transition-colors hover:bg-[var(--folio-hover)]"
                style={{
                  backgroundColor: 'var(--folio-elevated)',
                  color: 'var(--folio-ink)',
                  border: '1px solid var(--folio-border)',
                }}
              >
                {t(settings.locale, 'navDiscover')}
              </button>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-16 text-center text-[13.5px] text-[var(--folio-muted)]">
            {settings.locale === 'zh'
              ? '当前分类下暂无书籍。'
              : 'No books match this filter yet.'}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-5 gap-y-7">
            {filtered.map((entry) => (
              <BookCard
                key={entry.book.id}
                book={entry.book}
                libraryEntry={entry}
                showProgress
                onRemove={(bookId) => void removeFromShelf(bookId)}
              />
            ))}

            {/* Tactile drop-zone import tile */}
            <button
              type="button"
              onClick={() => void importLocalBooks()}
              className="group flex flex-col cursor-pointer text-center"
            >
              <div
                className="w-full aspect-[2/3] rounded-[4px] flex flex-col items-center justify-center gap-2.5 p-4 transition-colors group-hover:border-[var(--folio-accent)] group-hover:bg-[var(--folio-accent-soft)]"
                style={{
                  backgroundColor: 'var(--folio-surface)',
                  border: '1.5px dashed var(--folio-border-strong)',
                }}
              >
                <FolderPlus
                  size={24}
                  strokeWidth={1.6}
                  className="text-[var(--folio-faint)] group-hover:text-[var(--folio-accent)] transition-colors"
                />
                <span className="text-[12px] font-medium text-[var(--folio-muted)] group-hover:text-[var(--folio-accent)] transition-colors">
                  {t(settings.locale, 'importLocal')}
                </span>
                <span className="text-[10px] tracking-wider uppercase text-[var(--folio-faint)]">
                  EPUB · PDF · TXT · MD
                </span>
              </div>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
