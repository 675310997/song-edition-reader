import { useState } from 'react';
import { ChevronDown, LayoutGrid, Loader2, Search, X } from 'lucide-react';
import { LANGUAGE_OPTIONS, SOURCE_CATEGORIES, SOURCE_META } from '../../shared/constants';
import { t } from '../../shared/i18n';
import type { SearchLanguageFilter } from '../../shared/types';
import { enabledSearchSources, useAppStore } from '../store/useAppStore';
import { BookCard } from './BookCard';

const suggestions = ['紅樓夢', '論語', 'Pride and Prejudice', '道德經', 'Sherlock Holmes', '量子力学', 'Marcus Aurelius'];

export function SearchView() {
  const { settings, openSettings, setView, searchQuery, setSearchQuery, searchFilters, setSearchFilters,
    startSearch, clearSearch, isSearching, hasSearched, searchStatuses, searchResults } = useAppStore();
  const { locale } = settings;
  const { category, source: selectedSource } = searchFilters;
  const [expanded, setExpanded] = useState(false);
  const sources = enabledSearchSources(settings, category);
  const zh = locale === 'zh';
  const categories = [{ id: 'all' as const, labelZh: '全部', labelEn: 'All' }, ...SOURCE_CATEGORIES];
  const failed = sources.length > 0 && sources.filter(id => selectedSource === 'all' || selectedSource === id)
    .every(id => searchStatuses[id].state === 'error');

  return (
    <div className="folio-page">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center justify-between gap-3 mb-4 md:mb-5">
          <h1 className="font-display text-[30px] md:text-[40px] font-semibold">{zh ? '寻书' : 'Search'}</h1>
          <button type="button" data-testid="search-browse-btn" onClick={() => setView('browse')}
            className="folio-link shrink-0 inline-flex items-center gap-1.5 text-[13px]">
            <LayoutGrid size={14} />{zh ? '分类找书' : 'Browse tags'}
          </button>
        </div>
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
        <div className="my-3.5 md:my-5 space-y-2 text-[13px]">
          <div data-testid="search-category-capsules" role="group" aria-label={zh ? '书源分类' : 'Source categories'}
            className="folio-hscroll flex items-center gap-1.5 md:gap-2 overflow-x-auto py-1">
            {categories.map(item => (
              <button key={item.id} className="folio-tab shrink-0 whitespace-nowrap rounded-full border border-transparent px-3! aria-pressed:bg-[var(--folio-accent-soft)]"
                aria-pressed={category === item.id}
                onClick={e => {
                  e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                  setExpanded(false);
                  setSearchFilters({ category: item.id, source: 'all' });
                }}>
                {zh ? item.labelZh : item.labelEn}
                {category === item.id && hasSearched && (isSearching
                  ? <Loader2 className="animate-spin" size={13} aria-label={zh ? '搜索中' : 'Searching'} />
                  : <span className="tabular-nums text-[12px]">{searchResults.length}</span>)}
              </button>
            ))}
          </div>
          {category !== 'all' && sources.length > 0 && (
            <div>
              <button className="flex max-w-full items-center gap-1.5 min-h-9 text-[var(--folio-muted)] hover:text-[var(--folio-ink)]"
                aria-expanded={expanded} aria-controls="search-source-options" onClick={() => setExpanded(!expanded)}>
                <ChevronDown size={14} className={expanded ? 'rotate-180' : ''} />
                <span className="shrink-0">{expanded ? (zh ? '收起书源筛选' : 'Hide sources') : (zh ? '展开书源筛选' : 'Filter by source')}</span>
                {selectedSource !== 'all' && <span className="truncate text-[var(--folio-accent)]">
                  {zh ? SOURCE_META[selectedSource].nameZh : SOURCE_META[selectedSource].nameEn}
                </span>}
              </button>
              <div id="search-source-options" hidden={!expanded}>
                <div className="folio-hscroll flex items-center gap-2 whitespace-nowrap overflow-x-auto py-1">
                  <button className="folio-tab shrink-0" aria-pressed={selectedSource === 'all'}
                    onClick={() => setSearchFilters({ source: 'all' })}>{t(locale, 'filterAll')}</button>
                  {sources.map(source => {
                    const status = searchStatuses[source];
                    const meta = SOURCE_META[source];
                    return (
                      <button key={source} className="folio-tab shrink-0" aria-pressed={selectedSource === source}
                        onClick={() => setSearchFilters({ source })}>
                        {zh ? meta.nameZh : meta.nameEn}
                        {isSearching && status.state === 'loading' && <Loader2 size={12} className="animate-spin" />}
                        {status.state === 'done' && <span className="tabular-nums text-[12px]">{status.count}</span>}
                        {status.state === 'error' && <span className="text-[12px] text-[var(--folio-muted)]">{zh ? '暂不可用' : 'Unavailable'}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-x-3 gap-y-1 md:gap-5 items-center justify-between md:justify-start">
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
        {!sources.length || (hasSearched && !isSearching && !searchResults.length) ? (
          <section className="text-center py-16 md:py-20" role="status">
            <h2 className="font-folio-serif text-[18px] text-[var(--folio-secondary)]">
              {!sources.length ? (zh ? '尚未启用相关书源' : 'No sources enabled here')
                : failed ? (zh ? '所选书源暂不可用' : 'Selected sources are unavailable')
                  : (zh ? '未找到匹配的作品' : 'No matching books')}
            </h2>
            <div className="flex flex-wrap justify-center gap-x-5 gap-y-2 mt-4">
              {category !== 'all' && <button className="folio-link min-h-10" onClick={() => setSearchFilters({ category: 'all' })}>
                {zh ? '搜索全部分类' : 'Search all categories'}
              </button>}
              {sources.length > 0 && !failed && searchFilters.freeFullTextOnly && (
                <button className="folio-link min-h-10" onClick={() => setSearchFilters({ freeFullTextOnly: false })}>
                  {zh ? '包含外链书目' : 'Include catalog listings'}
                </button>
              )}
              <button className="folio-link min-h-10" onClick={() => openSettings('sources')}>{t(locale, 'manageSources')}</button>
            </div>
          </section>
        ) : !hasSearched ? (
          <section className="mt-10 md:mt-[14vh] text-center">
            <h2 className="font-folio-kai text-[22px] md:text-[24px] text-[var(--folio-secondary)]">{zh ? '不妨从这里读起' : 'Where to begin'}</h2>
            <div className="flex justify-center gap-2.5 md:gap-3 max-w-xl mx-auto flex-wrap mt-5 md:mt-6">
              {suggestions.map(q => <button key={q} className="font-folio-serif text-[14px] md:text-[15px] min-h-[40px] md:min-h-0 px-3.5 md:px-4 py-2 border border-[var(--folio-border-strong)] hover:text-[var(--folio-accent)] hover:border-current"
                onClick={() => void startSearch(q)}>{q}</button>)}
            </div>
          </section>
        ) : (
          <div className="folio-grid" data-testid="folio-grid" aria-busy={isSearching}>
            {searchResults.length ? searchResults.map(book => <BookCard key={book.id} book={book} />)
              : Array.from({ length: 6 }, (_, i) => <div key={i} className="folio-skeleton aspect-[2/3]" />)}
          </div>
        )}
      </div>
    </div>
  );
}
