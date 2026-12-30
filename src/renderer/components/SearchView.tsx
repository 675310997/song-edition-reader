import { AlertCircle, Loader2, Search, X } from 'lucide-react';
import { LANGUAGE_OPTIONS, SOURCE_META } from '../../shared/constants';
import { t } from '../../shared/i18n';
import type { SearchLanguageFilter } from '../../shared/types';
import { enabledSearchSources, useAppStore } from '../store/useAppStore';
import { BookCard } from './BookCard';

const suggestions = ['紅樓夢', '論語', 'Pride and Prejudice', '道德經', 'Sherlock Holmes', '量子力学', 'Marcus Aurelius'];

export function SearchView() {
  const { settings, openSettings, searchQuery, setSearchQuery, searchFilters, setSearchFilters,
    startSearch, clearSearch, isSearching, hasSearched, searchStatuses, searchResults } = useAppStore();
  const { locale } = settings;
  const sources = enabledSearchSources(settings);
  const zh = locale === 'zh';
  const all = searchFilters.source === 'all';

  return (
    <div className="folio-page">
      <div className="max-w-6xl mx-auto">
        <h1 className="font-display text-[30px] md:text-[40px] font-semibold mb-4 md:mb-5">{zh ? '寻书' : 'Search'}</h1>
        <form role="search" onSubmit={e => { e.preventDefault(); void startSearch(searchQuery); }}
          className="flex gap-2 md:gap-3">
          <div className="flex flex-1 min-w-0 items-center gap-2.5 md:gap-3 px-3 md:px-4 h-11 bg-[var(--folio-surface)] border border-[var(--folio-border-strong)] focus-within:border-b-[var(--folio-accent)]">
            <Search size={17} className="text-[var(--folio-muted)] shrink-0" />
            <input autoFocus data-testid="search-view-input" id="folio-search" className="min-w-0 flex-1 outline-none text-[16px] md:text-[15px] bg-transparent"
              aria-label={t(locale, 'navSearch')} placeholder={zh ? '书名、作者或关键词' : 'Title, author or keyword'}
              value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
            {searchQuery && (
              <button type="button" aria-label={zh ? '清空搜索' : 'Clear'} onClick={clearSearch}
                className="shrink-0 max-md:w-9 max-md:h-9 max-md:-mr-2 max-md:inline-flex max-md:items-center max-md:justify-center"><X size={16} /></button>
            )}
          </div>
          <button data-testid="search-submit-btn" className="folio-primary min-w-20 md:min-w-24 shrink-0" type="submit"
            disabled={!searchQuery.trim() || !sources.length}>{zh ? '搜索' : 'Search'}</button>
        </form>
        <div className="flex flex-col md:flex-row gap-2.5 md:gap-4 md:items-center justify-between text-[13px] my-3.5 md:my-5 whitespace-nowrap">
          <div className="folio-hscroll flex gap-2 md:gap-1 lg:gap-2 min-w-0 items-center overflow-x-auto py-1">
            <button className="folio-tab" aria-pressed={all} onClick={() => setSearchFilters({ source: 'all' })}>
              {t(locale, 'filterAll')}
              {all && hasSearched && (isSearching ? <Loader2 className="animate-spin" size={12} /> : ` (${searchResults.length})`)}
            </button>
            {sources.map(source => {
              const status = searchStatuses[source];
              const meta = SOURCE_META[source];
              const name = source === 'arxiv' ? 'arXiv' : source === 'gutenberg' ? (zh ? '古腾堡' : 'Gutenberg') : zh ? meta.nameZh : meta.nameEn;
              return (
                <button key={source} className="folio-tab" aria-pressed={searchFilters.source === source}
                  onClick={() => setSearchFilters({ source })}
                  title={status.state === 'error' ? (status.error || (zh ? '暂时无法连接' : 'Source unavailable')) : name}>
                  {name}
                  {isSearching && status.state === 'loading' && <Loader2 size={12} className="animate-spin" />}
                  {status.state === 'done' && <span className="tabular-nums text-[12px]">({status.count})</span>}
                  {status.state === 'error' && <AlertCircle size={13} className="text-[var(--folio-danger)]" />}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap md:flex-nowrap gap-x-3 gap-y-2 md:gap-4 items-center shrink-0">
            <button type="button" role="switch" aria-checked={searchFilters.freeFullTextOnly} className="shrink-0 flex items-center gap-2 group min-h-[40px] md:min-h-0"
              onClick={() => setSearchFilters({ freeFullTextOnly: !searchFilters.freeFullTextOnly })}>
              <span className="w-7 h-4 p-0.5 bg-[var(--folio-border-strong)] group-aria-checked:bg-[var(--folio-secondary)] rounded-full shrink-0">
                <span className="block size-3 rounded-full bg-[var(--folio-surface)] transition-transform group-aria-checked:translate-x-3" />
              </span>
              {zh ? '仅免费全文' : 'Free full text'}
            </button>
            <select className="py-1 shrink-0 max-md:min-h-[40px] max-md:px-2 max-md:max-w-[42vw] max-md:rounded-[2px] max-md:border max-md:border-[var(--folio-border-strong)] max-md:bg-[var(--folio-surface)]"
              value={searchFilters.language} aria-label={zh ? '筛选语种' : 'Language'}
              onChange={e => setSearchFilters({ language: e.target.value as SearchLanguageFilter })}>
              {LANGUAGE_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{zh ? opt.labelZh : opt.labelEn}</option>)}
            </select>
            <button type="button" className="folio-link shrink-0" data-testid="search-manage-sources" aria-haspopup="dialog"
              onClick={() => openSettings('sources')}>{t(locale, 'manageSources')}</button>
          </div>
        </div>
        <div className="folio-wusilan mb-5 md:mb-7" />
        {!sources.length ? (
          <p className="text-center py-20 font-folio-serif text-[var(--folio-secondary)]">
            {zh ? '请先在「管理书源」中开启一个书源。' : 'Enable a source in Manage Sources to start searching.'}
          </p>
        ) : !hasSearched ? (
          <section className="mt-10 md:mt-[14vh] text-center">
            <h2 className="font-folio-kai text-[22px] md:text-[24px] text-[var(--folio-secondary)]">{zh ? '不妨从这里读起' : 'Where to begin'}</h2>
            <div className="flex justify-center gap-2.5 md:gap-3 max-w-xl mx-auto flex-wrap mt-5 md:mt-6">
              {suggestions.map(q => <button key={q} className="font-folio-serif text-[14px] md:text-[15px] min-h-[40px] md:min-h-0 px-3.5 md:px-4 py-2 border border-[var(--folio-border-strong)] hover:text-[var(--folio-accent)] hover:border-current"
                onClick={() => void startSearch(q)}>{q}</button>)}
            </div>
          </section>
        ) : searchResults.length > 0 || isSearching ? (
          <div className="folio-grid" aria-busy={isSearching}>
            {searchResults.length ? searchResults.map(book => <BookCard key={book.id} book={book} />)
              : Array.from({ length: 6 }, (_, i) => <div key={i} className="folio-skeleton aspect-[2/3]" />)}
          </div>
        ) : (
          <div className="text-center py-20">
            <h2 className="font-folio-serif text-[18px]">{zh ? '未找到匹配的作品' : 'No matching books'}</h2>
            <p className="my-3 text-[13px] text-[var(--folio-muted)]">{zh ? '请试试缩短关键词或切换书源。' : 'Try fewer keywords or another source.'}</p>
            {searchFilters.freeFullTextOnly && <button className="folio-link" onClick={() => setSearchFilters({ freeFullTextOnly: false })}>
              {zh ? '包含外链书目' : 'Include catalog listings'}
            </button>}
          </div>
        )}
      </div>
    </div>
  );
}
