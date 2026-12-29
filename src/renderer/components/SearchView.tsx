import React, { useEffect, useRef } from 'react';
import {
  Search,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Clock,
  X,
  BookMarked,
} from 'lucide-react';
import {
  LANGUAGE_OPTIONS,
  ONLINE_SEARCH_SOURCES,
  SOURCE_META,
} from '../../shared/constants';
import { t } from '../../shared/i18n';
import type { BookSource, SearchLanguageFilter } from '../../shared/types';
import { useAppStore } from '../store/useAppStore';
import { BookCard } from './BookCard';

const SUGGESTED_QUERIES = [
  '红楼梦',
  '论语',
  'Pride and Prejudice',
  'Sherlock Holmes',
  '量子力学',
  'Marcus Aurelius',
  '相对论',
  'Don Quixote',
];

export const SearchView: React.FC = () => {
  const {
    settings,
    searchQuery,
    setSearchQuery,
    searchFilters,
    setSearchFilters,
    startSearch,
    clearSearch,
    isSearching,
    hasSearched,
    searchStatuses,
    searchResults,
  } = useAppStore();

  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void startSearch(searchQuery);
  };

  const activeSources: BookSource[] =
    searchFilters.source === 'all' ? ONLINE_SEARCH_SOURCES : [searchFilters.source];

  return (
    <div className="h-full overflow-y-auto px-8 py-7 animate-folio-fade-up">
      <div className="max-w-6xl mx-auto flex flex-col gap-6 pb-10">
        {/* Search header */}
        <header className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between">
            <h1 className="font-folio-serif text-[26px] font-semibold tracking-tight text-[var(--folio-ink)]">
              {t(settings.locale, 'navSearch')}
            </h1>
            {hasSearched && (
              <span className="text-[12.5px] text-[var(--folio-muted)] tabular-nums">
                {settings.locale === 'zh'
                  ? `已汇集 ${searchResults.length} 部作品`
                  : `${searchResults.length} results`}
              </span>
            )}
          </div>

          {/* Search input form */}
          <form onSubmit={handleSubmit} className="flex items-center gap-2.5">
            <div className="relative flex-1">
              <Search
                size={17}
                className="absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: 'var(--folio-faint)' }}
              />
              <input
                ref={inputRef}
                data-testid="search-view-input"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t(settings.locale, 'searchPlaceholder')}
                className="w-full h-12 pl-11 pr-10 rounded-xl text-[14.5px] transition-all"
                style={{
                  backgroundColor: 'var(--folio-surface)',
                  color: 'var(--folio-ink)',
                  border: '1px solid var(--folio-border-strong)',
                  boxShadow: 'var(--folio-shadow-sm)',
                }}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={clearSearch}
                  aria-label={settings.locale === 'zh' ? '清空搜索' : 'Clear search'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full flex items-center justify-center cursor-pointer hover:bg-[var(--folio-elevated)] text-[var(--folio-faint)] hover:text-[var(--folio-ink)]"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <button
              type="submit"
              data-testid="search-submit-btn"
              disabled={!searchQuery.trim() || isSearching}
              className="h-12 px-6 rounded-xl text-[14px] font-medium inline-flex items-center gap-2 shrink-0 transition-all cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
              style={{
                backgroundColor: 'var(--folio-accent)',
                color: 'var(--folio-accent-ink)',
                boxShadow: 'var(--folio-shadow-sm)',
              }}
            >
              {isSearching ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <Search size={16} />
              )}
              {settings.locale === 'zh' ? '搜索' : 'Search'}
            </button>
          </form>

          {/* Filter bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Source filter chips */}
              <button
                type="button"
                onClick={() => setSearchFilters({ source: 'all' })}
                className="h-8 px-3 rounded-lg text-[12px] font-medium transition-colors cursor-pointer"
                style={{
                  backgroundColor:
                    searchFilters.source === 'all'
                      ? 'var(--folio-ink)'
                      : 'var(--folio-surface)',
                  color:
                    searchFilters.source === 'all'
                      ? 'var(--folio-bg)'
                      : 'var(--folio-ink-soft)',
                  border: '1px solid var(--folio-border)',
                }}
              >
                {t(settings.locale, 'allSources')}
              </button>

              {ONLINE_SEARCH_SOURCES.map((source) => {
                const meta = SOURCE_META[source];
                const active = searchFilters.source === source;
                return (
                  <button
                    key={source}
                    type="button"
                    onClick={() => setSearchFilters({ source })}
                    title={settings.locale === 'zh' ? meta.nameZh : meta.nameEn}
                    className="h-8 px-2.5 rounded-lg text-[12px] font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5"
                    style={{
                      backgroundColor: active ? 'var(--folio-accent-soft)' : 'var(--folio-surface)',
                      color: active ? 'var(--folio-accent)' : 'var(--folio-ink-soft)',
                      border: `1px solid ${active ? 'color-mix(in srgb, var(--folio-accent) 40%, transparent)' : 'var(--folio-border)'}`,
                    }}
                  >
                    <span className="font-semibold tracking-wider text-[10.5px]">
                      {meta.shortCode}
                    </span>
                    <span className="hidden lg:inline">
                      {settings.locale === 'zh' ? meta.nameZh : meta.nameEn}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-3">
              {/* Free Full-Text Only toggle */}
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <button
                  type="button"
                  role="switch"
                  aria-checked={searchFilters.freeFullTextOnly}
                  onClick={() =>
                    setSearchFilters({ freeFullTextOnly: !searchFilters.freeFullTextOnly })
                  }
                  className="w-9 h-5 rounded-full relative transition-colors cursor-pointer"
                  style={{
                    backgroundColor: searchFilters.freeFullTextOnly
                      ? 'var(--folio-success)'
                      : 'var(--folio-border-strong)',
                  }}
                >
                  <span
                    className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform shadow-sm ${
                      searchFilters.freeFullTextOnly ? 'left-[18px]' : 'left-0.5'
                    }`}
                  />
                </button>
                <span className="text-[12.5px] font-medium text-[var(--folio-ink-soft)]">
                  {t(settings.locale, 'freeFullTextOnly')}
                </span>
              </label>

              {/* Language selector */}
              <select
                value={searchFilters.language}
                onChange={(e) =>
                  setSearchFilters({ language: e.target.value as SearchLanguageFilter })
                }
                aria-label={settings.locale === 'zh' ? '筛选语种' : 'Filter language'}
                className="h-8 px-2.5 rounded-lg text-[12px] font-medium cursor-pointer"
                style={{
                  backgroundColor: 'var(--folio-surface)',
                  color: 'var(--folio-ink-soft)',
                  border: '1px solid var(--folio-border)',
                }}
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {settings.locale === 'zh' ? opt.labelZh : opt.labelEn}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Live per-provider streaming status strip */}
          {hasSearched && (
            <div
              className="flex flex-wrap items-center gap-2 px-3.5 py-2.5 rounded-xl"
              style={{
                backgroundColor: 'var(--folio-elevated)',
                border: '1px solid var(--folio-border)',
              }}
            >
              {activeSources.map((source) => {
                const status = searchStatuses[source];
                const meta = SOURCE_META[source];
                const state = status?.state ?? 'pending';

                return (
                  <div
                    key={source}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11.5px]"
                    style={{
                      backgroundColor: 'var(--folio-surface)',
                      border: '1px solid var(--folio-border)',
                      color:
                        state === 'error'
                          ? 'var(--folio-danger)'
                          : state === 'done'
                            ? 'var(--folio-ink)'
                            : 'var(--folio-muted)',
                    }}
                    title={status?.error}
                  >
                    {state === 'loading' && (
                      <Loader2 size={12} className="animate-spin text-[var(--folio-accent)]" />
                    )}
                    {state === 'pending' && <Clock size={12} className="text-[var(--folio-faint)]" />}
                    {state === 'done' && (
                      <CheckCircle2 size={12} style={{ color: 'var(--folio-success)' }} />
                    )}
                    {state === 'error' && <AlertCircle size={12} />}
                    <span className="font-semibold tracking-wider text-[10.5px]">
                      {meta.shortCode}
                    </span>
                    <span className="hidden sm:inline">
                      {settings.locale === 'zh' ? meta.nameZh : meta.nameEn}
                    </span>
                    {state === 'done' && (
                      <span className="tabular-nums text-[var(--folio-muted)]">
                        ({status.count})
                      </span>
                    )}
                    {state === 'done' && status.latencyMs !== undefined && (
                      <span className="tabular-nums text-[10px] text-[var(--folio-faint)]">
                        {status.latencyMs}ms
                      </span>
                    )}
                    {state === 'error' && (
                      <span className="text-[10.5px]">
                        {settings.locale === 'zh' ? '超时/失败' : 'Error'}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </header>

        {/* Empty initial state with curated suggestion chips */}
        {!hasSearched && (
          <section
            className="rounded-2xl p-10 flex flex-col items-center text-center folio-paper-surface"
            style={{
              backgroundColor: 'var(--folio-surface)',
              border: '1px solid var(--folio-border)',
            }}
          >
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center mb-4"
              style={{
                backgroundColor: 'var(--folio-accent-soft)',
                color: 'var(--folio-accent)',
              }}
            >
              <BookMarked size={22} strokeWidth={1.7} />
            </div>
            <h2 className="font-folio-serif text-[22px] font-semibold text-[var(--folio-ink)]">
              {t(settings.locale, 'searchEmptyTitle')}
            </h2>
            <p className="text-[13.5px] text-[var(--folio-muted)] max-w-xl leading-[1.7] mt-2">
              {t(settings.locale, 'searchEmptyDesc')}
            </p>

            <div className="flex flex-wrap justify-center gap-2 mt-6 max-w-2xl">
              {SUGGESTED_QUERIES.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void startSearch(q)}
                  className="px-3.5 py-1.5 rounded-full text-[13px] font-folio-serif transition-all cursor-pointer hover:-translate-y-0.5 hover:border-[var(--folio-accent)] hover:text-[var(--folio-accent)]"
                  style={{
                    backgroundColor: 'var(--folio-elevated)',
                    color: 'var(--folio-ink-soft)',
                    border: '1px solid var(--folio-border)',
                  }}
                >
                  {q}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Loading skeleton when no results yet */}
        {hasSearched && isSearching && searchResults.length === 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="flex flex-col gap-2">
                <div className="w-full aspect-[2/3] rounded folio-skeleton" />
                <div className="h-3 w-16 rounded folio-skeleton" />
                <div className="h-3.5 w-full rounded folio-skeleton" />
                <div className="h-3 w-2/3 rounded folio-skeleton" />
              </div>
            ))}
          </div>
        )}

        {/* Results grid */}
        {hasSearched && searchResults.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-5 gap-y-7">
            {searchResults.map((book) => (
              <div key={book.id} className="animate-folio-fade-up">
                <BookCard book={book} />
              </div>
            ))}
          </div>
        )}

        {/* Zero results */}
        {hasSearched && !isSearching && searchResults.length === 0 && (
          <div
            className="rounded-2xl p-10 text-center flex flex-col items-center"
            style={{
              backgroundColor: 'var(--folio-surface)',
              border: '1px solid var(--folio-border)',
            }}
          >
            <h3 className="font-folio-serif text-[19px] font-semibold text-[var(--folio-ink)]">
              {settings.locale === 'zh'
                ? '未找到匹配的作品'
                : 'No matching books found'}
            </h3>
            <p className="text-[13px] text-[var(--folio-muted)] mt-2 max-w-md leading-[1.65]">
              {settings.locale === 'zh'
                ? '请尝试缩短关键词、切换书源或使用英文原名检索。'
                : 'Try broader keywords, switch sources, or search by original title or author.'}
            </p>
            {searchFilters.freeFullTextOnly && (
              <button
                type="button"
                onClick={() => setSearchFilters({ freeFullTextOnly: false })}
                className="mt-4 h-9 px-4 rounded-lg text-[12.5px] font-medium cursor-pointer transition-colors hover:bg-[var(--folio-hover)]"
                style={{
                  backgroundColor: 'var(--folio-elevated)',
                  color: 'var(--folio-ink)',
                  border: '1px solid var(--folio-border)',
                }}
              >
                {settings.locale === 'zh'
                  ? '关闭「仅看免费全文」重试'
                  : 'Include external catalog listings'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
