import React, { useMemo, useRef } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Info,
  ShieldCheck,
  Sparkles,
  RotateCcw,
} from 'lucide-react';
import { SOURCE_META } from '../../shared/constants';
import { t } from '../../shared/i18n';
import type { CuratedShelf } from '../../shared/types';
import {
  formatLanguageName,
  formatRelativeTime,
  formatYear,
  getLicenseLabel,
  getLicenseStyle,
} from '../lib/api';
import { useAppStore } from '../store/useAppStore';
import { BookCard } from './BookCard';
import { BookCover } from './BookCover';

const ShelfRow: React.FC<{ shelf: CuratedShelf }> = ({ shelf }) => {
  const { settings } = useAppStore();
  const scrollerRef = useRef<HTMLDivElement>(null);

  const scrollByAmount = (dir: -1 | 1) => {
    if (!scrollerRef.current) return;
    scrollerRef.current.scrollBy({
      left: dir * 560,
      behavior: 'smooth',
    });
  };

  if (!shelf.books.length) return null;

  return (
    <section className="flex flex-col gap-3.5">
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-folio-serif text-[20px] font-semibold tracking-tight text-[var(--folio-ink)]">
            {settings.locale === 'zh' ? shelf.titleZh : shelf.titleEn}
          </h2>
          <p className="text-[12.5px] text-[var(--folio-muted)] mt-0.5">
            {settings.locale === 'zh' ? shelf.subtitleZh : shelf.subtitleEn}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => scrollByAmount(-1)}
            aria-label={settings.locale === 'zh' ? '向左滚动' : 'Scroll left'}
            className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--folio-hover)]"
            style={{
              backgroundColor: 'var(--folio-surface)',
              color: 'var(--folio-ink-soft)',
              border: '1px solid var(--folio-border)',
            }}
          >
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            onClick={() => scrollByAmount(1)}
            aria-label={settings.locale === 'zh' ? '向右滚动' : 'Scroll right'}
            className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--folio-hover)]"
            style={{
              backgroundColor: 'var(--folio-surface)',
              color: 'var(--folio-ink-soft)',
              border: '1px solid var(--folio-border)',
            }}
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </div>

      <div
        ref={scrollerRef}
        className="flex gap-5 overflow-x-auto pb-2 snap-x snap-mandatory no-scrollbar"
      >
        {shelf.books.map((book) => (
          <div key={book.id} className="snap-start">
            <BookCard book={book} compact />
          </div>
        ))}
      </div>
    </section>
  );
};

export const DiscoverView: React.FC = () => {
  const {
    catalog,
    isCatalogLoading,
    catalogError,
    reloadCatalog,
    library,
    settings,
    openBook,
    openBookDetail,
  } = useAppStore();

  const continueReading = useMemo(() => {
    return library
      .filter((entry) => Boolean(entry.lastOpenedAt) || entry.progress.percent > 0)
      .sort((a, b) => {
        const ta = a.lastOpenedAt ? Date.parse(a.lastOpenedAt) : 0;
        const tb = b.lastOpenedAt ? Date.parse(b.lastOpenedAt) : 0;
        return tb - ta;
      })
      .slice(0, 8);
  }, [library]);

  if (isCatalogLoading && !catalog) {
    return (
      <div className="h-full overflow-y-auto px-8 py-7">
        <div className="max-w-6xl mx-auto flex flex-col gap-10">
          <div
            className="rounded-2xl p-8 h-[340px] folio-skeleton"
            style={{ border: '1px solid var(--folio-border)' }}
          />
          <div className="flex gap-5">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="w-[152px] shrink-0 flex flex-col gap-2">
                <div className="w-full aspect-[2/3] rounded folio-skeleton" />
                <div className="h-3.5 w-3/4 rounded folio-skeleton" />
                <div className="h-3 w-1/2 rounded folio-skeleton" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (catalogError && !catalog) {
    return (
      <div className="h-full flex items-center justify-center p-8">
        <div
          className="max-w-md text-center p-8 rounded-2xl"
          style={{
            backgroundColor: 'var(--folio-surface)',
            border: '1px solid var(--folio-border)',
          }}
        >
          <h2 className="font-folio-serif text-[20px] font-semibold text-[var(--folio-ink)]">
            {settings.locale === 'zh' ? '暂时无法载入精选书目' : 'Could not load catalog'}
          </h2>
          <p className="text-[13px] text-[var(--folio-muted)] mt-2">{catalogError}</p>
          <button
            type="button"
            onClick={() => void reloadCatalog()}
            className="mt-5 h-9 px-4 rounded-lg text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer"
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

  if (!catalog) return null;

  const spotlight = catalog.spotlightBook;
  const spotLicenseStyle = getLicenseStyle(spotlight.copyright.tier);
  const spotSource = SOURCE_META[spotlight.source];
  const spotYear = formatYear(spotlight.publishYear, settings.locale);
  const spotLang = formatLanguageName(spotlight.language, settings.locale);

  return (
    <div className="h-full overflow-y-auto px-8 py-7 animate-folio-fade-up">
      <div className="max-w-6xl mx-auto flex flex-col gap-10 pb-10">
        {/* Editorial Hero Spotlight */}
        <section
          className="relative overflow-hidden rounded-2xl px-8 py-8 lg:px-10 lg:py-9 folio-paper-surface"
          style={{
            backgroundColor: 'var(--folio-surface)',
            border: '1px solid var(--folio-border)',
            boxShadow: 'var(--folio-shadow-md)',
          }}
        >
          {/* Decorative archival double hairline corners */}
          <div
            className="pointer-events-none hidden sm:block absolute top-3.5 left-3.5 w-6 h-6"
            style={{
              borderTop: '1px solid var(--folio-border-strong)',
              borderLeft: '1px solid var(--folio-border-strong)',
            }}
          />
          <div
            className="pointer-events-none hidden sm:block absolute bottom-3.5 right-3.5 w-6 h-6"
            style={{
              borderBottom: '1px solid var(--folio-border-strong)',
              borderRight: '1px solid var(--folio-border-strong)',
            }}
          />

          <div className="relative flex flex-col-reverse md:flex-row items-center gap-8 lg:gap-12">
            {/* Editorial copy */}
            <div className="flex-1 min-w-0 flex flex-col items-start">
              <div className="flex flex-wrap items-center gap-2 mb-4">
                <span
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium tracking-wide"
                  style={{
                    backgroundColor: 'var(--folio-accent-soft)',
                    color: 'var(--folio-accent)',
                  }}
                >
                  <Sparkles size={11} />
                  {t(settings.locale, 'spotlightTag')}
                </span>
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
                  style={{
                    backgroundColor: spotLicenseStyle.bg,
                    color: spotLicenseStyle.color,
                    border: `1px solid ${spotLicenseStyle.border}`,
                  }}
                >
                  <ShieldCheck size={11} />
                  {getLicenseLabel(spotlight.copyright.tier, settings.locale)}
                </span>
              </div>

              <h1 className="font-folio-serif text-[34px] lg:text-[40px] font-semibold leading-[1.18] tracking-tight text-[var(--folio-ink)]">
                {spotlight.title}
              </h1>

              {spotlight.subtitle && (
                <p className="font-folio-serif text-[16px] text-[var(--folio-muted)] mt-1.5">
                  {spotlight.subtitle}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--folio-ink-soft)] mt-3">
                <span className="font-medium">{spotlight.authors.join(' · ')}</span>
                {spotYear && (
                  <>
                    <span className="text-[var(--folio-faint)]">·</span>
                    <span className="tabular-nums text-[var(--folio-muted)]">{spotYear}</span>
                  </>
                )}
                <span className="text-[var(--folio-faint)]">·</span>
                <span className="text-[var(--folio-muted)]">{spotLang}</span>
                <span className="text-[var(--folio-faint)]">·</span>
                <span className="text-[var(--folio-muted)]">
                  {settings.locale === 'zh' ? spotSource?.nameZh : spotSource?.nameEn}
                </span>
              </div>

              {spotlight.description && (
                <p className="font-folio-serif text-[14.5px] leading-[1.82] text-[var(--folio-ink-soft)] mt-4 max-w-2xl line-clamp-3">
                  {spotlight.description}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3 mt-6">
                <button
                  type="button"
                  data-testid="discover-spotlight-read"
                  onClick={() => void openBook(spotlight)}
                  className="h-10 px-6 rounded-lg text-[13.5px] font-medium inline-flex items-center gap-2 cursor-pointer transition-all hover:opacity-92"
                  style={{
                    backgroundColor: 'var(--folio-accent)',
                    color: 'var(--folio-accent-ink)',
                    boxShadow: 'var(--folio-shadow-sm)',
                  }}
                >
                  <BookOpen size={15} />
                  {t(settings.locale, 'readNow')}
                </button>
                <button
                  type="button"
                  onClick={() => openBookDetail(spotlight)}
                  className="h-10 px-4 rounded-lg text-[13.5px] font-medium inline-flex items-center gap-2 cursor-pointer transition-colors hover:bg-[var(--folio-hover)]"
                  style={{
                    backgroundColor: 'var(--folio-elevated)',
                    color: 'var(--folio-ink)',
                    border: '1px solid var(--folio-border)',
                  }}
                >
                  <Info size={15} />
                  {settings.locale === 'zh' ? '典籍详情' : 'Details'}
                </button>
              </div>
            </div>

            {/* Tactile jacket preview */}
            <div
              className="shrink-0 cursor-pointer transition-transform duration-300 hover:-translate-y-1.5"
              onClick={() => openBookDetail(spotlight)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openBookDetail(spotlight);
                }
              }}
              aria-label={spotlight.title}
            >
              <BookCover book={spotlight} size="hero" />
            </div>
          </div>
        </section>

        {/* Continue Reading strip */}
        {continueReading.length > 0 && (
          <section className="flex flex-col gap-3.5">
            <div className="flex items-baseline justify-between">
              <h2 className="font-folio-serif text-[20px] font-semibold tracking-tight text-[var(--folio-ink)]">
                {t(settings.locale, 'continueReading')}
              </h2>
              <span className="text-[12px] text-[var(--folio-faint)]">
                {continueReading.length}{' '}
                {settings.locale === 'zh' ? '本最近阅读' : 'recent'}
              </span>
            </div>

            <div className="flex gap-4 overflow-x-auto pb-1 no-scrollbar">
              {continueReading.map((entry) => {
                const pct = Math.round(entry.progress.percent);
                return (
                  <button
                    key={entry.book.id}
                    type="button"
                    onClick={() => void openBook(entry.book)}
                    className="group w-[290px] shrink-0 p-3.5 rounded-xl flex items-center gap-3.5 text-left cursor-pointer transition-all hover:-translate-y-0.5"
                    style={{
                      backgroundColor: 'var(--folio-surface)',
                      border: '1px solid var(--folio-border)',
                      boxShadow: 'var(--folio-shadow-sm)',
                    }}
                  >
                    <BookCover book={entry.book} size="sm" />
                    <div className="flex-1 min-w-0">
                      <h3 className="font-folio-serif text-[14px] font-semibold text-[var(--folio-ink)] line-clamp-1 group-hover:text-[var(--folio-accent)] transition-colors">
                        {entry.book.title}
                      </h3>
                      <p className="text-[11.5px] text-[var(--folio-muted)] line-clamp-1 mt-0.5">
                        {entry.book.authors[0] ?? ''}
                      </p>
                      <div className="mt-2.5 flex items-center gap-2">
                        <div
                          className="flex-1 h-[3px] rounded-full overflow-hidden"
                          style={{ backgroundColor: 'var(--folio-elevated)' }}
                        >
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.min(100, Math.max(pct > 0 ? 5 : 0, pct))}%`,
                              backgroundColor: entry.finished
                                ? 'var(--folio-success)'
                                : 'var(--folio-accent)',
                            }}
                          />
                        </div>
                        <span className="text-[10.5px] font-medium tabular-nums text-[var(--folio-muted)]">
                          {pct}%
                        </span>
                      </div>
                      {entry.lastOpenedAt && (
                        <span className="block text-[10px] text-[var(--folio-faint)] mt-1">
                          {formatRelativeTime(entry.lastOpenedAt, settings.locale)}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Curated shelves */}
        {catalog.shelves.map((shelf) => (
          <ShelfRow key={shelf.id} shelf={shelf} />
        ))}
      </div>
    </div>
  );
};
