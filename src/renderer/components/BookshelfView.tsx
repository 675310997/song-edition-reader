import { useMemo, useState } from 'react';
import { BookOpen, LayoutGrid, Library, Loader2, Plus, RotateCcw, Search, X } from 'lucide-react';
import type { LibraryEntry } from '../../shared/types';
import { bookFormatKind } from '../lib/api';
import { useAppStore } from '../store/useAppStore';
import { BookCard } from './BookCard';
import { BookSpineWall } from './BookSpineWall';

export function matchesShelfFilter(entry: LibraryEntry, filter: string): boolean {
  if (!filter || filter === 'all') return true;
  const { book, finished, progress, lastOpenedAt, minutesRead } = entry;
  const pct = progress?.percent ?? 0;
  switch (filter) {
    case 'reading':
      return !finished && pct < 98 && (pct > 0 || Boolean(lastOpenedAt) || (minutesRead ?? 0) > 0);
    case 'unread':
      return !finished && pct < 1;
    case 'finished':
      return finished || pct >= 98;
    default:
      break;
  }
  if (filter.startsWith('tag:')) {
    const tag = filter.slice(4);
    return Boolean(book.subjects?.includes(tag));
  }
  if (filter.startsWith('format:')) {
    const kind = filter.slice(7);
    return bookFormatKind(book) === kind;
  }
  // Allow bare tag or format keys for simple external callers.
  if (book.subjects?.includes(filter)) return true;
  if (['epub', 'txt', 'pdf', 'md', 'bundled'].includes(filter)) return bookFormatKind(book) === filter;
  return true;
}

export function BookshelfView() {
  const {
    library,
    settings: { locale },
    importLocalBooks,
    restoreBundledBooks,
    shelfSearchQuery,
    setShelfSearchQuery,
    shelfCategoryFilter,
    setShelfCategoryFilter,
    hasImportedSources,
    searchScope,
    setSearchScope,
    customSearchResults,
    isCustomSearching,
    hasCustomSearched,
    customSearchError,
    startCustomSearch,
    clearCustomSearch,
    openSettings,
  } = useAppStore();
  const zh = locale === 'zh';
  const [spines, setSpines] = useState(false);
  const isCustomScope = hasImportedSources && searchScope === 'custom';

  const allTags = useMemo(() => {
    const seen = new Set<string>();
    const ordered: string[] = [];
    for (const entry of library) {
      for (const s of entry.book.subjects ?? []) {
        const tag = s.trim();
        if (tag && !seen.has(tag)) {
          seen.add(tag);
          ordered.push(tag);
        }
      }
    }
    return ordered;
  }, [library]);

  const basePills = useMemo(() => [
    { value: 'all', label: zh ? '全部' : 'All' },
    { value: 'reading', label: zh ? '在读' : 'Reading' },
    { value: 'finished', label: zh ? '已读完' : 'Finished' },
    ...allTags.map(tag => ({ value: `tag:${tag}`, label: tag })),
  ], [allTags, zh]);

  const extraPill = useMemo(() => {
    const known = basePills.some(p => p.value === shelfCategoryFilter);
    if (known || shelfCategoryFilter === 'all') return null;
    const labelMap: Record<string, string> = {
      unread: zh ? '未读' : 'Unread',
      'format:epub': 'EPUB',
      'format:txt': 'TXT',
      'format:pdf': 'PDF',
      'format:md': 'Markdown',
      'format:bundled': zh ? '内置典藏' : 'Built-in',
    };
    return {
      value: shelfCategoryFilter,
      label: labelMap[shelfCategoryFilter] ?? (shelfCategoryFilter.startsWith('tag:') ? shelfCategoryFilter.slice(4) : shelfCategoryFilter),
    };
  }, [basePills, shelfCategoryFilter, zh]);

  const pills = extraPill ? [...basePills, extraPill] : basePills;

  const entries = useMemo(() => {
    const q = shelfSearchQuery.trim().toLowerCase();
    return library.filter(entry => {
      if (!matchesShelfFilter(entry, shelfCategoryFilter)) return false;
      if (!q) return true;
      const { book } = entry;
      const hay = [
        book.title,
        book.subtitle ?? '',
        ...book.authors,
        ...(book.subjects ?? []),
        book.description ?? '',
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [library, shelfCategoryFilter, shelfSearchQuery]);

  const resetFilters = () => {
    setShelfSearchQuery('');
    setShelfCategoryFilter('all');
  };

  return (
    <div
      data-testid="bookshelf-view"
      className="h-full w-full min-w-0 overflow-y-auto overflow-x-hidden bg-[var(--folio-bg)] text-[var(--folio-ink)]"
    >
      <div className="max-w-[1440px] mx-auto px-3.5 md:px-8 pt-3.5 md:pt-6 pb-8">
        {/* Row 1: Search + primary vermilion import */}
        <div className="flex items-center gap-2.5 md:gap-4">
          <form
            role="search"
            className="relative flex-1 min-w-0 flex items-center"
            onSubmit={e => {
              e.preventDefault();
              if (isCustomScope) void startCustomSearch(shelfSearchQuery);
            }}
          >
            <Search size={16} strokeWidth={1.7} className="absolute left-3.5 text-[var(--folio-muted)] pointer-events-none shrink-0" />
            <input
              id="folio-shelf-search"
              type="text"
              data-testid="bookshelf-search-input"
              enterKeyHint="search"
              value={shelfSearchQuery}
              onChange={e => setShelfSearchQuery(e.target.value)}
              placeholder={zh ? '搜索书名、作者或标签' : 'Search title, author or tag'}
              aria-label={zh ? '搜索书架' : 'Search bookshelf'}
              className="w-full h-10 md:h-11 rounded-full bg-[var(--folio-surface)] border border-[var(--folio-border-strong)] focus:border-[var(--folio-accent)] outline-none pl-10 pr-10 text-[13px] md:text-[14px] max-md:text-[16px] text-[var(--folio-ink)] placeholder:text-[var(--folio-muted)] shadow-[var(--folio-shadow-sm)] transition-colors"
            />
            {shelfSearchQuery && (
              <button
                type="button"
                aria-label={zh ? '清空搜索' : 'Clear search'}
                onClick={() => { setShelfSearchQuery(''); if (isCustomScope) clearCustomSearch(); }}
                className="absolute right-1 w-9 h-9 rounded-full flex items-center justify-center text-[var(--folio-muted)] hover:text-[var(--folio-ink)] cursor-pointer"
              >
                <X size={14} />
              </button>
            )}
          </form>
          <button
            type="button"
            data-testid="bookshelf-import-btn"
            onClick={() => void importLocalBooks()}
            className="shrink-0 h-10 md:h-11 px-3.5 md:px-5 rounded-full inline-flex items-center justify-center gap-1 text-[13px] md:text-[14px] font-medium text-[#FAF7F0] bg-[#B5322A] hover:bg-[#98271F] shadow-[var(--folio-shadow-sm)] cursor-pointer transition-colors whitespace-nowrap"
          >
            <Plus size={16} strokeWidth={2} />
            <span>{zh ? '导入书籍' : 'Import'}</span>
          </button>
        </div>

        {/* Conditional search scope: only present when the user has enabled imported sources */}
        {hasImportedSources && (
          <div className="mt-2.5 md:mt-3 flex flex-wrap items-center justify-between gap-2 min-w-0">
            <div
              data-testid="search-scope-toggle"
              role="group"
              aria-label={zh ? '搜索范围' : 'Search scope'}
              className="inline-flex items-center rounded-full bg-[var(--folio-elevated)] p-0.5 border border-[var(--folio-border)]"
            >
              <button
                type="button"
                data-testid="search-scope-local"
                aria-pressed={!isCustomScope}
                onClick={() => setSearchScope('local')}
                className={`h-7 px-3 rounded-full text-[12px] whitespace-nowrap cursor-pointer transition-colors ${
                  !isCustomScope ? 'bg-[var(--folio-surface)] text-[var(--folio-accent)] shadow-xs font-medium' : 'text-[var(--folio-muted)] hover:text-[var(--folio-ink)]'
                }`}
              >
                {zh ? '本地书架' : 'Local shelf'}
              </button>
              <button
                type="button"
                data-testid="search-scope-custom"
                aria-pressed={isCustomScope}
                onClick={() => setSearchScope('custom')}
                className={`h-7 px-3 rounded-full text-[12px] whitespace-nowrap cursor-pointer transition-colors ${
                  isCustomScope ? 'bg-[var(--folio-surface)] text-[var(--folio-accent)] shadow-xs font-medium' : 'text-[var(--folio-muted)] hover:text-[var(--folio-ink)]'
                }`}
              >
                {zh ? '已导入书源' : 'Imported sources'}
              </button>
            </div>
            {isCustomScope && (
              <button
                type="button"
                data-testid="custom-search-submit-btn"
                disabled={isCustomSearching || !shelfSearchQuery.trim()}
                onClick={() => void startCustomSearch(shelfSearchQuery)}
                className="h-7 px-3.5 rounded-full text-[12px] font-medium bg-[var(--folio-accent)] text-[var(--folio-accent-ink)] disabled:opacity-45 cursor-pointer transition-colors"
              >
                {zh ? '搜索' : 'Search'}
              </button>
            )}
          </div>
        )}

        {/* Row 2: Capsules + desktop spine/cover toggle (local shelf scope) */}
        {!isCustomScope && (
        <div className="mt-3.5 md:mt-5 flex items-center justify-between gap-3 min-w-0">
          <div
            data-testid="bookshelf-category-pills"
            className="folio-hscroll flex-1 min-w-0 flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5"
          >
            {pills.map(pill => {
              const active = shelfCategoryFilter === pill.value;
              return (
                <button
                  key={pill.value}
                  type="button"
                  data-filter={pill.value}
                  aria-pressed={active}
                  onClick={() => setShelfCategoryFilter(pill.value)}
                  className={`shrink-0 h-8 md:h-9 px-3.5 rounded-full text-[12px] md:text-[13px] whitespace-nowrap cursor-pointer transition-colors border font-folio-serif ${
                    active
                      ? 'bg-[#B5322A] border-[#B5322A] text-[#FAF7F0] font-medium shadow-xs'
                      : 'bg-[var(--folio-surface)] border-[var(--folio-border)] text-[var(--folio-ink-soft)] hover:border-[var(--folio-border-strong)] hover:text-[var(--folio-ink)]'
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <div className="hidden md:flex items-center shrink-0">
            <div
              data-testid="bookshelf-view-toggle"
              className="flex items-center rounded-full bg-[var(--folio-elevated)] p-0.5 border border-[var(--folio-border)]"
            >
              <button
                type="button"
                aria-pressed={spines}
                onClick={() => setSpines(true)}
                className={`h-7 px-2.5 rounded-full text-[12px] inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  spines ? 'bg-[var(--folio-surface)] text-[var(--folio-accent)] shadow-xs font-medium' : 'text-[var(--folio-muted)]'
                }`}
              >
                <Library size={12} />{zh ? '书脊墙' : 'Spines'}
              </button>
              <button
                type="button"
                aria-pressed={!spines}
                onClick={() => setSpines(false)}
                className={`h-7 px-2.5 rounded-full text-[12px] inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  !spines ? 'bg-[var(--folio-surface)] text-[var(--folio-accent)] shadow-xs font-medium' : 'text-[var(--folio-muted)]'
                }`}
              >
                <LayoutGrid size={12} />{zh ? '封面墙' : 'Covers'}
              </button>
            </div>
          </div>
        </div>
        )}

        {/* Quiet shelf summary + wusilan hairline */}
        <div className="mt-4 md:mt-5 flex items-center justify-between text-[12px] text-[var(--folio-muted)]">
          {isCustomScope ? (
            <span className="font-folio-serif">
              {zh ? '仅检索已启用的自定义书源，不访问内置在线源' : 'Searches enabled imported sources only'}
            </span>
          ) : (
            <>
              <span className="font-folio-serif">
                {shelfCategoryFilter !== 'all' || shelfSearchQuery.trim()
                  ? (zh ? `筛出 ${entries.length} 册` : `${entries.length} matching`)
                  : (zh ? `书架藏书 ${library.length} 册` : `${library.length} volumes on shelf`)}
              </span>
              {shelfCategoryFilter !== 'all' && (
                <button type="button" onClick={resetFilters} className="hover:text-[var(--folio-accent)] cursor-pointer">
                  {zh ? '清除筛选' : 'Clear filter'}
                </button>
              )}
            </>
          )}
        </div>
        <div className="folio-wusilan mt-2 mb-4 md:mb-6" />

        {/* Body */}
        {isCustomScope ? (
          <div data-testid="custom-search-view" className="min-w-0">
            {isCustomSearching && customSearchResults.length === 0 && (
              <div data-testid="custom-search-loading" role="status" aria-busy="true">
                <p className="flex items-center gap-2 text-[13px] font-folio-serif text-[var(--folio-muted)] mb-4">
                  <Loader2 size={14} className="animate-spin text-[var(--folio-accent)]" />
                  {zh ? '正在已导入书源中检索…' : 'Searching imported sources…'}
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5 md:gap-5" aria-hidden="true">
                  {[0, 1, 2, 3, 4, 5].map(i => (
                    <div key={i} className="rounded-xl bg-[var(--folio-surface)] border border-[var(--folio-border)] p-2.5 animate-pulse">
                      <div className="aspect-[3/4] rounded-lg bg-[var(--folio-elevated)]" />
                      <div className="mt-2.5 h-3.5 w-3/4 rounded bg-[var(--folio-elevated)]" />
                      <div className="mt-2 h-3 w-1/2 rounded bg-[var(--folio-elevated)]" />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {!isCustomSearching && customSearchError && customSearchResults.length === 0 && (
              <div data-testid="custom-search-error" className="py-12 flex flex-col items-center text-center">
                <p className="font-folio-serif text-[15px] text-[var(--folio-ink-soft)] max-w-md leading-relaxed">{customSearchError}</p>
                <button
                  type="button"
                  onClick={() => void startCustomSearch(shelfSearchQuery)}
                  className="mt-4 h-9 px-4 rounded-full border border-[var(--folio-border-strong)] bg-[var(--folio-surface)] text-[12px] text-[var(--folio-accent)] hover:bg-[var(--folio-accent-soft)] cursor-pointer"
                >
                  {zh ? '重新检索' : 'Retry'}
                </button>
              </div>
            )}

            {customSearchResults.length > 0 && (
              <>
                <p className="mb-3 text-[12px] text-[var(--folio-muted)] font-folio-serif" role={isCustomSearching ? 'status' : undefined}>
                  {isCustomSearching
                    ? (zh ? `已找到 ${customSearchResults.length} 册，仍在检索其余书源…` : `${customSearchResults.length} found so far…`)
                    : (zh ? `找到 ${customSearchResults.length} 册相关作品` : `${customSearchResults.length} results`)}
                </p>
                <div data-testid="custom-search-results" className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5 md:gap-5">
                  {customSearchResults.map(book => (
                    <BookCard key={book.id} book={book} />
                  ))}
                </div>
              </>
            )}

            {!isCustomSearching && !customSearchError && customSearchResults.length === 0 && (
              <div data-testid={hasCustomSearched ? 'custom-search-empty' : 'custom-search-idle'} className="py-16 md:py-20 flex flex-col items-center text-center">
                <BookOpen size={28} strokeWidth={1.3} className="text-[var(--folio-muted)] mb-3" />
                <p className="font-folio-serif text-[15px] text-[var(--folio-ink-soft)]">
                  {hasCustomSearched
                    ? (zh ? '未在已导入书源中找到相关作品' : 'No matching works in imported sources')
                    : (zh ? '输入关键词后按回车，检索已导入书源' : 'Press Enter to search imported sources')}
                </p>
                <p className="mt-2 text-[12px] text-[var(--folio-muted)] max-w-md leading-relaxed">
                  {hasCustomSearched
                    ? (zh ? '可尝试更换关键词，或确认自定义书源已启用并通过测速。' : 'Try another keyword or check source health in Settings.')
                    : (zh ? '结果来自您自行导入且已启用的 OPDS / JSON 规则。' : 'Results come only from your enabled OPDS feeds and JSON rules.')}
                </p>
                {hasCustomSearched && (
                  <button
                    type="button"
                    onClick={() => openSettings('custom_sources')}
                    className="mt-4 h-9 px-4 rounded-full border border-[var(--folio-border-strong)] bg-[var(--folio-surface)] text-[12px] text-[var(--folio-muted)] hover:text-[var(--folio-accent)] cursor-pointer"
                  >
                    {zh ? '管理自定义书源' : 'Manage custom sources'}
                  </button>
                )}
              </div>
            )}
          </div>
        ) : library.length === 0 ? (
          <div className="py-20 md:py-28 flex flex-col items-center text-center">
            <BookOpen size={32} strokeWidth={1.3} className="text-[var(--folio-muted)] mb-4" />
            <h2 className="font-folio-serif text-[20px] md:text-[24px] font-semibold text-[var(--folio-ink)]">
              {zh ? '书架尚空，静候好书' : 'Your bookshelf is quiet'}
            </h2>
            <p className="mt-2 text-[13px] text-[var(--folio-muted)] max-w-md leading-relaxed">
              {zh ? '导入本机 EPUB / PDF / TXT / MD 书籍，或恢复内置的三册公版示例书。' : 'Import local EPUB, PDF, TXT or Markdown files, or restore the built-in classics.'}
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => void importLocalBooks()}
                className="h-10 px-5 rounded-full bg-[#B5322A] text-[#FAF7F0] text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-[#98271F]"
              >
                <Plus size={15} />{zh ? '导入本地书籍' : 'Import books'}
              </button>
              <button
                type="button"
                data-testid="bookshelf-restore-samples"
                onClick={() => void restoreBundledBooks()}
                className="h-10 px-4 rounded-full border border-[var(--folio-border-strong)] bg-[var(--folio-surface)] text-[13px] text-[var(--folio-ink-soft)] inline-flex items-center gap-1.5 cursor-pointer hover:text-[var(--folio-accent)]"
              >
                <RotateCcw size={14} />{zh ? '恢复内置示例书' : 'Restore samples'}
              </button>
            </div>
          </div>
        ) : entries.length === 0 ? (
          <div className="py-20 flex flex-col items-center text-center">
            <p className="font-folio-serif text-[16px] text-[var(--folio-ink-soft)]">{zh ? '未找到匹配的书籍' : 'No matching books found'}</p>
            <button
              type="button"
              onClick={resetFilters}
              className="mt-4 h-9 px-4 rounded-full border border-[var(--folio-border-strong)] bg-[var(--folio-surface)] text-[12px] text-[var(--folio-ink-soft)] hover:text-[var(--folio-accent)] cursor-pointer"
            >
              {zh ? '重置筛选' : 'Reset filters'}
            </button>
          </div>
        ) : spines ? (
          <div className="py-2">
            <BookSpineWall books={entries.map(e => e.book)} />
          </div>
        ) : (
          <div
            data-testid="bookshelf-grid"
            className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5 md:gap-5"
          >
            {entries.map(entry => (
              <BookCard key={entry.book.id} book={entry.book} libraryEntry={entry} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
