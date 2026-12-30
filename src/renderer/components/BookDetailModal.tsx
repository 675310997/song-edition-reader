import React, { useEffect, useState } from 'react';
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
} from '../lib/api';
import { useAppStore } from '../store/useAppStore';
import { BookCover } from './BookCover';

export const BookDetailModal: React.FC = () => {
  const {
    selectedBook: result,
    closeBookDetail,
    settings,
    libraryMap,
    openBook,
    toggleShelf,
    openExternal,
  } = useAppStore();

  const [variantId, setVariantId] = useState<string | null>(null);
  useEffect(() => { setVariantId(null); }, [result?.id]);

  useEffect(() => {
    if (!result) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeBookDetail();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [result, closeBookDetail]);

  if (!result) return null;

  const zh = settings.locale === 'zh';
  const alternatives = result.alternatives ?? [];
  const variant = alternatives.find(item => item.id === variantId);
  const selectedBook = variant ? { ...variant.book, alternatives } : result;
  const isSaved = libraryMap.has(selectedBook.id);
  const sourceMeta = SOURCE_META[selectedBook.source];
  const licenseLabel = getLicenseLabel(selectedBook.copyright.tier, settings.locale);
  const yearLabel = formatYear(selectedBook.publishYear, settings.locale);
  const langLabel = formatLanguageName(selectedBook.language, settings.locale);
  const formatKeys = Object.keys(selectedBook.formats).filter(
    (k) => Boolean(selectedBook.formats[k as keyof typeof selectedBook.formats]),
  );

  return (
    <div
      data-testid="book-detail-modal"
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-6"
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
        className="relative w-full max-w-3xl max-h-[92dvh] md:max-h-[88vh] overflow-y-auto overscroll-contain rounded-t-xl md:rounded-sm animate-folio-modal-in pb-[env(safe-area-inset-bottom)] md:pb-0"
        style={{
          backgroundColor: 'var(--folio-surface)',
          border: '1px solid var(--folio-border)',
          boxShadow: 'var(--folio-shadow-lg)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div aria-hidden className="md:hidden mx-auto mt-2.5 h-1 w-9 rounded-full bg-[var(--folio-border-strong)]" />
        {/* Close button */}
        <button
          type="button"
          onClick={closeBookDetail}
          aria-label={t(settings.locale, 'close')}
          className="sticky md:absolute top-3 md:top-4 right-3 md:right-4 z-10 ml-auto mr-3 md:ml-0 md:mr-0 -mb-11 md:mb-0 w-11 h-11 md:w-8 md:h-8 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--folio-hover)] shrink-0"
          style={{
            backgroundColor: 'var(--folio-elevated)',
            color: 'var(--folio-muted)',
          }}
        >
          <X size={16} />
        </button>

        {alternatives.length > 1 && (
          <section data-testid="detail-source-switcher" aria-label={zh ? '切换书源' : 'Choose edition'}
            className="px-4 py-4 md:px-7 md:py-5 border-b border-[var(--folio-border)]">
            <h3 className="pr-12 mb-3 font-folio-serif text-[15px] text-[var(--folio-secondary)]">
              {zh ? '切换书源' : 'Choose edition'} · {alternatives.length}
            </h3>
            <div className="grid gap-2 sm:grid-cols-2 max-h-[28dvh] overflow-y-auto overscroll-contain">
              {alternatives.map(item => {
                const meta = SOURCE_META[item.source];
                const formats = Object.keys(item.formats).filter(key => item.formats[key as keyof typeof item.formats]);
                const feed = item.opdsFeedId && settings.customOpdsFeeds?.find(f => f.id === item.opdsFeedId);
                const mode = !item.readableInApp ? (zh ? '官网阅览' : 'Official site')
                  : item.source === 'standard_ebooks' ? (zh ? '应用内精排' : 'Typeset in app')
                    : (zh ? '应用内直读' : 'Read in app');
                return (
                  <button type="button" key={item.id} aria-pressed={item.id === selectedBook.id}
                    onClick={() => setVariantId(item.id)}
                    className="min-w-0 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border border-[var(--folio-border)] px-3 py-2 text-left hover:bg-[var(--folio-hover)] aria-pressed:border-[var(--folio-accent)] aria-pressed:bg-[var(--folio-accent-soft)]">
                    <span className="truncate font-folio-serif text-[14px]">{feed ? feed.name : zh ? meta.nameZh : meta.nameEn}</span>
                    <span className="text-[12px] text-[var(--folio-muted)]">
                      {mode}{formats.length > 0 && ' · ' + formats.join(' / ').toUpperCase()}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Header dossier */}
        <div
          className="p-4 pb-5 pt-5 md:p-7 md:pb-6 flex flex-row items-start gap-4 md:gap-7 bg-[var(--folio-bg)]"
          style={{ borderBottom: '1px solid var(--folio-border)' }}
        >
          <div className="shrink-0 flex justify-center md:justify-start">
            <BookCover book={selectedBook} size="lg" className="max-md:!w-[92px]" />
          </div>

          <div className="flex-1 min-w-0 flex flex-col">
            <p className="mb-1.5 md:mb-3 pr-14 md:pr-10 text-[12px] md:text-[13px] text-[var(--folio-secondary)] break-words">
              {licenseLabel} · {settings.locale === 'zh' ? sourceMeta.nameZh : sourceMeta.nameEn}
            </p>
            <h2 className="font-display font-semibold text-[22px] md:text-[40px] break-words leading-[1.26] md:leading-[1.28] text-[var(--folio-ink)] pr-1 md:pr-8 line-clamp-3 md:line-clamp-none">
              {selectedBook.title}
            </h2>

            {selectedBook.subtitle && (
              <p className="font-folio-serif text-[13px] md:text-[15px] text-[var(--folio-muted)] mt-1 break-words">
                {selectedBook.subtitle}
              </p>
            )}

            <p className="text-[12px] md:text-[13px] text-[var(--folio-ink-soft)] mt-2 md:mt-2.5 font-medium break-words">
              {selectedBook.authors.length > 0
                ? selectedBook.authors.join(' · ')
                : settings.locale === 'zh'
                  ? '佚名 / 未标注'
                  : 'Unknown Author'}
            </p>

            {selectedBook.openingQuote && <blockquote className="font-folio-kai text-[15px] md:text-[18px] text-[var(--folio-secondary)] mt-3 md:mt-4 line-clamp-3 md:line-clamp-none break-words">{selectedBook.openingQuote}</blockquote>}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 md:gap-x-4 md:gap-y-1.5 mt-3 md:mt-4 text-[12px] text-[var(--folio-muted)]">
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
                <span className="uppercase text-[12px] font-semibold tracking-wider text-[var(--folio-faint)]">
                  {formatKeys.join(' / ')}
                </span>
              )}
            </div>

            {/* Action buttons */}
            <div className="flex flex-wrap items-center gap-2 md:gap-2.5 mt-4 md:mt-6 pt-1">
              {selectedBook.copyright.readableInApp ? (
                <button
                  type="button"
                  onClick={() => void openBook(selectedBook)}
                  className="h-11 md:h-10 px-4 md:px-5 rounded-sm text-[13px] font-medium flex items-center gap-2 transition-colors cursor-pointer"
                  style={{
                    backgroundColor: 'var(--folio-accent)',
                    color: 'var(--folio-accent-ink)',
                    boxShadow: 'var(--folio-shadow-sm)',
                  }}
                >
                  <BookOpen size={15} />
                  {t(settings.locale, 'readVolume')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void openExternal(selectedBook.copyright.attributionUrl)}
                  className="h-11 md:h-10 px-4 md:px-5 rounded-sm text-[13px] font-medium flex items-center gap-2 transition-colors cursor-pointer"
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
                className="h-11 md:h-10 px-3.5 md:px-4 rounded-sm text-[13px] font-medium flex items-center gap-2 transition-colors cursor-pointer hover:bg-[var(--folio-hover)]"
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
        <div className="p-4 pt-5 md:p-7 md:pt-5 flex flex-col gap-4 md:gap-5">
          {/* Synopsis */}
          {selectedBook.description && (
            <section>
              <h3 className="text-[12px] font-semibold text-[var(--folio-muted)] mb-2">
                {settings.locale === 'zh' ? '内容提要' : 'Synopsis'}
              </h3>
              <p className="font-folio-serif text-[14px] md:text-[15px] leading-[1.8] text-[var(--folio-ink-soft)] whitespace-pre-line break-words">
                {selectedBook.description}
              </p>
            </section>
          )}

          {/* Subjects */}
          {selectedBook.subjects && selectedBook.subjects.length > 0 && (
            <section>
              <h3 className="text-[12px] font-semibold text-[var(--folio-muted)] mb-2">
                {settings.locale === 'zh' ? '主题分类' : 'Subjects'}
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {selectedBook.subjects.slice(0, 10).map((subject) => (
                  <span
                    key={subject}
                    className="max-w-full break-words px-2.5 py-1 rounded-full text-[12px]"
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
            className="rounded-sm p-4"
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
                  style={{ color: 'var(--folio-secondary)' }}
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[13px] font-semibold text-[var(--folio-ink)]">
                      {t(settings.locale, 'copyrightTitle')}
                    </h3>
                    <span className="text-[12px] text-[var(--folio-muted)]">
                      · {selectedBook.copyright.licenseName}
                    </span>
                  </div>
                  <p className="text-[12px] leading-[1.65] text-[var(--folio-ink-soft)] mt-1">
                    {selectedBook.copyright.notice}
                  </p>
                </div>
              </div>
            </div>

            {selectedBook.copyright.attributionUrl && (
              <div className="mt-3 pt-3 flex items-center justify-between gap-2" style={{ borderTop: '1px solid var(--folio-border)' }}>
                <span className="text-[12px] text-[var(--folio-faint)] truncate min-w-0">
                  {selectedBook.copyright.attributionUrl}
                </span>
                <button
                  type="button"
                  onClick={() => void openExternal(selectedBook.copyright.attributionUrl)}
                  className="inline-flex items-center gap-1 text-[12px] font-medium shrink-0 cursor-pointer hover:underline max-md:py-2"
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
