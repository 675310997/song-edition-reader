import React from 'react';
import { BookOpen, Bookmark, Check, ExternalLink, HardDriveDownload, Trash2 } from 'lucide-react';
import { SOURCE_META } from '../../shared/constants';
import { t } from '../../shared/i18n';
import type { BookRecord, LibraryEntry } from '../../shared/types';
import {
  formatRelativeTime,
  formatYear,
  getLicenseLabel,
  getLicenseStyle,
} from '../lib/api';
import { useAppStore } from '../store/useAppStore';
import { BookCover } from './BookCover';

interface BookCardProps {
  book: BookRecord;
  libraryEntry?: LibraryEntry;
  showProgress?: boolean;
  onRemove?: (bookId: string) => void;
  compact?: boolean;
}

export const BookCard: React.FC<BookCardProps> = ({
  book,
  libraryEntry,
  showProgress = false,
  onRemove,
  compact = false,
}) => {
  const { settings, libraryMap, openBookDetail, openBook, toggleShelf, openExternal } =
    useAppStore();

  const savedEntry = libraryEntry ?? libraryMap.get(book.id);
  const isSaved = Boolean(savedEntry);
  const sourceMeta = SOURCE_META[book.source];
  const licenseStyle = getLicenseStyle(book.copyright.tier);
  const licenseLabel = getLicenseLabel(book.copyright.tier, settings.locale);
  const yearLabel = formatYear(book.publishYear, settings.locale);
  const progressPercent = savedEntry ? Math.round(savedEntry.progress.percent) : 0;

  const handlePrimaryAction = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (book.copyright.readableInApp) {
      void openBook(book);
    } else {
      void openExternal(book.copyright.attributionUrl);
    }
  };

  const handleShelfAction = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onRemove) {
      onRemove(book.id);
    } else {
      void toggleShelf(book);
    }
  };

  return (
    <article
      data-testid="book-card"
      onClick={() => openBookDetail(book)}
      className={`group flex flex-col cursor-pointer rounded-xl transition-all duration-200 hover:-translate-y-1 ${
        compact ? 'w-[152px] shrink-0' : 'w-full'
      }`}
    >
      {/* Cover container */}
      <div className="relative mb-2.5">
        <BookCover book={book} size="md" />

        {/* Hover action veil */}
        <div
          className="pointer-events-none group-hover:pointer-events-auto opacity-0 group-hover:opacity-100 transition-opacity duration-200 absolute inset-0 rounded-[4px] flex flex-col justify-end p-2.5"
          style={{
            background:
              'linear-gradient(180deg, transparent 35%, rgba(20, 17, 14, 0.72) 100%)',
          }}
        >
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handlePrimaryAction}
              className="flex-1 h-7 px-2 rounded-md text-[11.5px] font-medium flex items-center justify-center gap-1 cursor-pointer transition-colors"
              style={{
                backgroundColor: 'var(--folio-surface)',
                color: 'var(--folio-ink)',
                boxShadow: 'var(--folio-shadow-sm)',
              }}
            >
              {book.copyright.readableInApp ? (
                <>
                  <BookOpen size={12} />
                  <span className="truncate">{t(settings.locale, 'readNow')}</span>
                </>
              ) : (
                <>
                  <ExternalLink size={11} />
                  <span className="truncate">
                    {settings.locale === 'zh' ? '官网' : 'Open'}
                  </span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleShelfAction}
              aria-label={
                onRemove
                  ? t(settings.locale, 'removeFromShelf')
                  : isSaved
                    ? t(settings.locale, 'removeFromShelf')
                    : t(settings.locale, 'saveToShelf')
              }
              title={
                onRemove
                  ? t(settings.locale, 'removeFromShelf')
                  : isSaved
                    ? t(settings.locale, 'savedOnShelf')
                    : t(settings.locale, 'saveToShelf')
              }
              className="w-7 h-7 rounded-md flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              style={{
                backgroundColor: onRemove
                  ? 'rgba(166, 58, 58, 0.92)'
                  : isSaved
                    ? 'var(--folio-accent)'
                    : 'rgba(255,255,255,0.9)',
                color: onRemove || isSaved ? '#FFFFFF' : '#1F1D1A',
              }}
            >
              {onRemove ? (
                <Trash2 size={12} />
              ) : isSaved ? (
                <Check size={12} strokeWidth={2.4} />
              ) : (
                <Bookmark size={12} />
              )}
            </button>
          </div>
        </div>

        {/* Offline cached indicator on bookshelf */}
        {showProgress && savedEntry?.cached && (
          <span
            className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full flex items-center justify-center"
            style={{
              backgroundColor: 'rgba(250, 248, 243, 0.92)',
              color: 'var(--folio-success)',
              boxShadow: 'var(--folio-shadow-sm)',
            }}
            title={t(settings.locale, 'offlineCached')}
          >
            <HardDriveDownload size={11} />
          </span>
        )}
      </div>

      {/* License pill + source row */}
      <div className="flex items-center justify-between gap-1.5 mb-1">
        <span
          className="inline-flex items-center px-1.5 py-[1px] rounded text-[10px] font-medium leading-[1.4] truncate"
          style={{
            backgroundColor: licenseStyle.bg,
            color: licenseStyle.color,
            border: `1px solid ${licenseStyle.border}`,
          }}
        >
          {licenseLabel}
        </span>
        <span
          className="text-[10px] font-semibold tracking-wider uppercase shrink-0"
          style={{ color: 'var(--folio-faint)' }}
          title={settings.locale === 'zh' ? sourceMeta?.nameZh : sourceMeta?.nameEn}
        >
          {sourceMeta?.shortCode}
        </span>
      </div>

      {/* Title & author */}
      <h3 className="font-folio-serif font-semibold text-[13.5px] leading-[1.35] text-[var(--folio-ink)] line-clamp-2 group-hover:text-[var(--folio-accent)] transition-colors">
        {book.title}
      </h3>
      <p className="text-[12px] text-[var(--folio-muted)] line-clamp-1 mt-0.5">
        {book.authors.length > 0
          ? book.authors.join(', ')
          : settings.locale === 'zh'
            ? sourceMeta?.nameZh
            : sourceMeta?.nameEn}
      </p>

      {/* Progress bar (bookshelf / continue reading) */}
      {showProgress && savedEntry ? (
        <div className="mt-2">
          <div
            className="h-[3px] w-full rounded-full overflow-hidden"
            style={{ backgroundColor: 'var(--folio-elevated)' }}
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${Math.min(100, Math.max(progressPercent > 0 ? 4 : 0, progressPercent))}%`,
                backgroundColor: savedEntry.finished
                  ? 'var(--folio-success)'
                  : 'var(--folio-accent)',
              }}
            />
          </div>
          <div className="flex items-center justify-between text-[10.5px] text-[var(--folio-faint)] mt-1">
            <span className="tabular-nums">
              {savedEntry.finished
                ? t(settings.locale, 'filterFinished')
                : `${progressPercent}%`}
            </span>
            {savedEntry.lastOpenedAt && (
              <span className="truncate ml-2">
                {formatRelativeTime(savedEntry.lastOpenedAt, settings.locale)}
              </span>
            )}
          </div>
        </div>
      ) : (
        yearLabel && (
          <span className="text-[10.5px] text-[var(--folio-faint)] mt-0.5 tabular-nums">
            {yearLabel}
          </span>
        )
      )}
    </article>
  );
};
