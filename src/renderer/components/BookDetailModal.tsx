import React, { useEffect } from 'react';
import {
  BookOpen,
  Bookmark,
  BookmarkCheck,
  ExternalLink,
  Globe,
  ShieldCheck,
  X,
  Calendar,
  Download,
  FileText,
} from 'lucide-react';
import { SOURCE_META } from '../../shared/constants';
import { t } from '../../shared/i18n';
import {
  formatLanguageName,
  formatYear,
  getLicenseLabel,
  getLicenseStyle,
} from '../lib/api';
import { useAppStore } from '../store/useAppStore';
import { BookCover } from './BookCover';

export const BookDetailModal: React.FC = () => {
  const {
    selectedBook,
    closeBookDetail,
    settings,
    libraryMap,
    openBook,
    toggleShelf,
    openExternal,
  } = useAppStore();

  useEffect(() => {
    if (!selectedBook) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeBookDetail();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedBook, closeBookDetail]);

  if (!selectedBook) return null;

  const isSaved = libraryMap.has(selectedBook.id);
  const sourceMeta = SOURCE_META[selectedBook.source];
  const licenseStyle = getLicenseStyle(selectedBook.copyright.tier);
  const licenseLabel = getLicenseLabel(selectedBook.copyright.tier, settings.locale);
  const yearLabel = formatYear(selectedBook.publishYear, settings.locale);
  const langLabel = formatLanguageName(selectedBook.language, settings.locale);
  const formatKeys = Object.keys(selectedBook.formats).filter(
    (k) => Boolean(selectedBook.formats[k as keyof typeof selectedBook.formats]),
  );

  return (
    <div
      data-testid="book-detail-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
      style={{
        backgroundColor: 'var(--folio-backdrop)',
        backdropFilter: 'blur(4px)',
      }}
      onClick={closeBookDetail}
      role="dialog"
      aria-modal="true"
      aria-label={selectedBook.title}
    >
      <div
        className="relative w-full max-w-3xl max-h-[88vh] overflow-y-auto rounded-2xl animate-folio-modal-in"
        style={{
          backgroundColor: 'var(--folio-surface)',
          border: '1px solid var(--folio-border)',
          boxShadow: 'var(--folio-shadow-lg)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close button */}
        <button
          type="button"
          onClick={closeBookDetail}
          aria-label={t(settings.locale, 'close')}
          className="absolute top-4 right-4 z-10 w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--folio-hover)]"
          style={{
            backgroundColor: 'var(--folio-elevated)',
            color: 'var(--folio-muted)',
          }}
        >
          <X size={16} />
        </button>

        {/* Header dossier */}
        <div
          className="p-7 pb-6 flex flex-col sm:flex-row gap-7 folio-paper-surface"
          style={{ borderBottom: '1px solid var(--folio-border)' }}
        >
          <div className="shrink-0 flex justify-center sm:justify-start">
            <BookCover book={selectedBook} size="lg" />
          </div>

          <div className="flex-1 min-w-0 flex flex-col">
            {/* Badges */}
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium"
                style={{
                  backgroundColor: licenseStyle.bg,
                  color: licenseStyle.color,
                  border: `1px solid ${licenseStyle.border}`,
                }}
              >
                <ShieldCheck size={12} />
                {licenseLabel}
              </span>
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--folio-elevated)',
                  color: 'var(--folio-ink-soft)',
                  border: '1px solid var(--folio-border)',
                }}
              >
                {settings.locale === 'zh' ? sourceMeta?.nameZh : sourceMeta?.nameEn}
              </span>
            </div>

            <h2 className="font-folio-serif font-semibold text-[26px] leading-[1.28] text-[var(--folio-ink)] pr-8">
              {selectedBook.title}
            </h2>

            {selectedBook.subtitle && (
              <p className="font-folio-serif text-[15px] text-[var(--folio-muted)] mt-1">
                {selectedBook.subtitle}
              </p>
            )}

            <p className="text-[14px] text-[var(--folio-ink-soft)] mt-2.5 font-medium">
              {selectedBook.authors.length > 0
                ? selectedBook.authors.join(' · ')
                : settings.locale === 'zh'
                  ? '佚名 / 未标注'
                  : 'Unknown Author'}
            </p>

            {/* Metadata row */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-4 text-[12px] text-[var(--folio-muted)]">
              <span className="inline-flex items-center gap-1">
                <Globe size={13} />
                {langLabel}
              </span>
              {yearLabel && (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Calendar size={13} />
                  {yearLabel}
                </span>
              )}
              {selectedBook.pageCount && selectedBook.pageCount > 0 && (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <FileText size={13} />
                  {selectedBook.pageCount} {settings.locale === 'zh' ? '页' : 'pages'}
                </span>
              )}
              {selectedBook.downloads && selectedBook.downloads > 0 && (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Download size={13} />
                  {selectedBook.downloads.toLocaleString()}
                </span>
              )}
              {formatKeys.length > 0 && (
                <span className="uppercase text-[10.5px] font-semibold tracking-wider text-[var(--folio-faint)]">
                  {formatKeys.join(' / ')}
                </span>
              )}
            </div>

            {/* Action buttons */}
            <div className="flex flex-wrap items-center gap-2.5 mt-6 pt-1">
              {selectedBook.copyright.readableInApp ? (
                <button
                  type="button"
                  onClick={() => void openBook(selectedBook)}
                  className="h-10 px-5 rounded-lg text-[13.5px] font-medium flex items-center gap-2 transition-colors cursor-pointer"
                  style={{
                    backgroundColor: 'var(--folio-accent)',
                    color: 'var(--folio-accent-ink)',
                    boxShadow: 'var(--folio-shadow-sm)',
                  }}
                >
                  <BookOpen size={15} />
                  {t(settings.locale, 'readNow')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void openExternal(selectedBook.copyright.attributionUrl)}
                  className="h-10 px-5 rounded-lg text-[13.5px] font-medium flex items-center gap-2 transition-colors cursor-pointer"
                  style={{
                    backgroundColor: 'var(--folio-accent)',
                    color: 'var(--folio-accent-ink)',
                    boxShadow: 'var(--folio-shadow-sm)',
                  }}
                >
                  <ExternalLink size={15} />
                  {t(settings.locale, 'openOfficial')}
                </button>
              )}

              <button
                type="button"
                onClick={() => void toggleShelf(selectedBook)}
                className="h-10 px-4 rounded-lg text-[13.5px] font-medium flex items-center gap-2 transition-colors cursor-pointer hover:bg-[var(--folio-hover)]"
                style={{
                  backgroundColor: isSaved ? 'var(--folio-accent-soft)' : 'var(--folio-elevated)',
                  color: isSaved ? 'var(--folio-accent)' : 'var(--folio-ink)',
                  border: `1px solid ${isSaved ? 'color-mix(in srgb, var(--folio-accent) 32%, transparent)' : 'var(--folio-border)'}`,
                }}
              >
                {isSaved ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
                {isSaved
                  ? t(settings.locale, 'savedOnShelf')
                  : t(settings.locale, 'saveToShelf')}
              </button>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="p-7 pt-5 flex flex-col gap-5">
          {/* Synopsis */}
          {selectedBook.description && (
            <section>
              <h3 className="text-[11px] font-semibold tracking-[0.14em] uppercase text-[var(--folio-faint)] mb-2">
                {settings.locale === 'zh' ? '内容提要' : 'Synopsis'}
              </h3>
              <p className="font-folio-serif text-[14.5px] leading-[1.8] text-[var(--folio-ink-soft)] whitespace-pre-line">
                {selectedBook.description}
              </p>
            </section>
          )}

          {/* Subjects */}
          {selectedBook.subjects && selectedBook.subjects.length > 0 && (
            <section>
              <h3 className="text-[11px] font-semibold tracking-[0.14em] uppercase text-[var(--folio-faint)] mb-2">
                {settings.locale === 'zh' ? '主题分类' : 'Subjects'}
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {selectedBook.subjects.slice(0, 10).map((subject) => (
                  <span
                    key={subject}
                    className="px-2.5 py-1 rounded-full text-[11.5px]"
                    style={{
                      backgroundColor: 'var(--folio-elevated)',
                      color: 'var(--folio-ink-soft)',
                      border: '1px solid var(--folio-border)',
                    }}
                  >
                    {subject}
                  </span>
                ))}
              </div>
            </section>
          )}

          {/* Copyright & Provenance */}
          <section
            className="rounded-xl p-4"
            style={{
              backgroundColor: 'var(--folio-elevated)',
              border: '1px solid var(--folio-border)',
            }}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-2.5 min-w-0">
                <ShieldCheck
                  size={17}
                  className="shrink-0 mt-0.5"
                  style={{ color: licenseStyle.color }}
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[13px] font-semibold text-[var(--folio-ink)]">
                      {t(settings.locale, 'copyrightTitle')}
                    </h3>
                    <span className="text-[11.5px] text-[var(--folio-muted)]">
                      · {selectedBook.copyright.licenseName}
                    </span>
                  </div>
                  <p className="text-[12.5px] leading-[1.65] text-[var(--folio-ink-soft)] mt-1">
                    {selectedBook.copyright.notice}
                  </p>
                </div>
              </div>
            </div>

            {selectedBook.copyright.attributionUrl && (
              <div className="mt-3 pt-3 flex items-center justify-between gap-2" style={{ borderTop: '1px solid var(--folio-border)' }}>
                <span className="text-[11.5px] text-[var(--folio-faint)] truncate">
                  {selectedBook.copyright.attributionUrl}
                </span>
                <button
                  type="button"
                  onClick={() => void openExternal(selectedBook.copyright.attributionUrl)}
                  className="inline-flex items-center gap-1 text-[12px] font-medium shrink-0 cursor-pointer hover:underline"
                  style={{ color: 'var(--folio-accent)' }}
                >
                  {settings.locale === 'zh' ? '查看原始出处' : 'View Source'}
                  <ExternalLink size={12} />
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
