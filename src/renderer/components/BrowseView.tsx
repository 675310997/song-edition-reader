import { useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { bookFormatKind } from '../lib/api';
import { useAppStore } from '../store/useAppStore';
import { matchesShelfFilter } from './BookshelfView';

export interface BrowseViewProps {
  onSelectTag?: (query: string, category?: unknown, language?: unknown) => void;
  onOpenSearch?: () => void;
}

interface CapsuleItem {
  key: string;
  label: string;
  filter: string;
  count: number;
}

interface CapsuleGroup {
  id: 'status' | 'tags' | 'formats';
  title: string;
  items: CapsuleItem[];
}

export function BrowseView(_props: BrowseViewProps) {
  const {
    library,
    setView,
    setShelfCategoryFilter,
    setShelfSearchQuery,
    importLocalBooks,
    settings: { locale },
  } = useAppStore();
  const zh = locale === 'zh';

  const groups = useMemo<CapsuleGroup[]>(() => {
    const countFor = (filter: string) => library.filter(entry => matchesShelfFilter(entry, filter)).length;

    const statusItems: CapsuleItem[] = [
      { key: 'all', label: zh ? '全部' : 'All', filter: 'all', count: library.length },
      { key: 'reading', label: zh ? '在读' : 'Reading', filter: 'reading', count: countFor('reading') },
      { key: 'unread', label: zh ? '未读' : 'Unread', filter: 'unread', count: countFor('unread') },
      { key: 'finished', label: zh ? '已读完' : 'Finished', filter: 'finished', count: countFor('finished') },
    ];

    const tagCounts = new Map<string, number>();
    for (const entry of library) {
      for (const raw of entry.book.subjects ?? []) {
        const tag = raw.trim();
        if (tag) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }
    }
    const tagItems: CapsuleItem[] = Array.from(tagCounts.entries()).map(([tag, count]) => ({
      key: tag,
      label: tag,
      filter: `tag:${tag}`,
      count,
    }));

    const formatDefs: Array<{ key: string; label: string }> = [
      { key: 'epub', label: 'EPUB' },
      { key: 'txt', label: 'TXT' },
      { key: 'pdf', label: 'PDF' },
      { key: 'md', label: 'Markdown' },
      { key: 'bundled', label: zh ? '内置典藏' : 'Built-in' },
    ];
    const formatItems: CapsuleItem[] = formatDefs.map(def => ({
      key: def.key,
      label: def.label,
      filter: `format:${def.key}`,
      count: library.filter(e => bookFormatKind(e.book) === def.key).length,
    }));

    return [
      { id: 'status', title: zh ? '阅读状态' : 'Reading Status', items: statusItems },
      { id: 'tags', title: zh ? '书籍标签' : 'Tags', items: tagItems },
      { id: 'formats', title: zh ? '文件格式' : 'File Formats', items: formatItems },
    ];
  }, [library, zh]);

  const [activeGroupId, setActiveGroupId] = useState<CapsuleGroup['id']>('status');
  const scrollRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const programmaticUntilRef = useRef(0);

  const handleScroll = () => {
    if (Date.now() < programmaticUntilRef.current) return;
    const container = scrollRef.current;
    if (!container) return;
    const top = container.getBoundingClientRect().top;
    let current: CapsuleGroup['id'] = groups[0].id;
    for (const g of groups) {
      const el = sectionRefs.current[g.id];
      if (el && el.getBoundingClientRect().top - top <= 80) current = g.id;
    }
    if (current !== activeGroupId) setActiveGroupId(current);
  };

  const jumpToGroup = (id: CapsuleGroup['id']) => {
    setActiveGroupId(id);
    const container = scrollRef.current;
    const target = sectionRefs.current[id];
    if (!container || !target) return;
    programmaticUntilRef.current = Date.now() + 500;
    const delta = target.getBoundingClientRect().top - container.getBoundingClientRect().top;
    const nextTop = Math.max(0, container.scrollTop + delta - 10);
    container.scrollTo({ top: nextTop, behavior: 'auto' });
  };

  const applyFilter = (filter: string) => {
    setShelfSearchQuery('');
    setShelfCategoryFilter(filter);
    setView('bookshelf');
  };

  return (
    <div
      data-testid="categories-view"
      className="h-full w-full min-w-0 flex flex-col overflow-hidden bg-[var(--folio-bg)] text-[var(--folio-ink)]"
    >
      {/* Top bar */}
      <div className="shrink-0 min-h-14 md:min-h-16 flex items-center justify-between gap-3 px-4 md:px-7 border-b border-[var(--folio-border)] bg-[var(--folio-bg)]">
        <div className="min-w-0 flex items-baseline gap-3">
          <h1 className="font-folio-serif text-[20px] md:text-[24px] font-semibold text-[var(--folio-ink)]">
            {zh ? '分类' : 'Categories'}
          </h1>
          <span className="hidden sm:inline text-[12px] text-[var(--folio-muted)]">
            {zh ? `本机藏书 ${library.length} 册` : `${library.length} local books`}
          </span>
        </div>
        <button
          type="button"
          data-testid="categories-import-btn"
          onClick={() => void importLocalBooks()}
          className="shrink-0 h-9 md:h-10 px-3.5 md:px-4 rounded-full inline-flex items-center justify-center gap-1 text-[12px] md:text-[13px] font-medium text-[#FAF7F0] bg-[#B5322A] hover:bg-[#98271F] cursor-pointer transition-colors whitespace-nowrap"
        >
          <Plus size={14} strokeWidth={2} />
          <span>{zh ? '导入书籍' : 'Import'}</span>
        </button>
      </div>

      {/* Two-column body */}
      <div className="flex-1 min-h-0 flex w-full overflow-hidden">
        {/* Left vertical anchor rail */}
        <aside className="w-[78px] md:w-[132px] shrink-0 h-full overflow-y-auto overflow-x-hidden border-r border-[var(--folio-border)] bg-[var(--folio-surface)] py-3 select-none">
          <nav aria-label={zh ? '分类导航' : 'Category anchors'} className="flex flex-col gap-1">
            {groups.map(group => {
              const active = group.id === activeGroupId;
              return (
                <button
                  key={group.id}
                  type="button"
                  data-testid={`category-anchor-${group.id}`}
                  aria-current={active ? 'true' : undefined}
                  onClick={() => jumpToGroup(group.id)}
                  className={`relative w-full text-center md:text-left px-2 md:px-5 py-3.5 text-[12px] md:text-[13px] leading-5 font-folio-serif transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--folio-accent-soft)] text-[#B5322A] font-semibold'
                      : 'text-[var(--folio-muted)] hover:text-[var(--folio-ink)]'
                  }`}
                >
                  {active && <span aria-hidden className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r bg-[#B5322A]" />}
                  <span className="block whitespace-nowrap overflow-hidden text-ellipsis">{group.title}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Right scrollable 3-column capsule sections */}
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="flex-1 min-w-0 h-full overflow-y-auto overflow-x-hidden px-3 md:px-6 py-4 md:py-5 pb-16"
        >
          {groups.map(group => (
            <section
              key={group.id}
              ref={el => { sectionRefs.current[group.id] = el; }}
              data-testid={`category-section-${group.id}`}
              className="mb-7 last:mb-0 min-w-0"
            >
              <h2 className="font-folio-serif text-[14px] md:text-[16px] font-semibold text-[var(--folio-ink)] mb-3 flex items-center gap-2">
                <span aria-hidden className="inline-block w-1 h-3.5 rounded-full bg-[#B5322A]" />
                {group.title}
                <span className="text-[11px] font-normal text-[var(--folio-faint)] tabular-nums">{group.items.length}</span>
              </h2>
              {group.items.length === 0 ? (
                <p className="text-[12px] text-[var(--folio-muted)] py-2 leading-relaxed">
                  {zh ? '暂无标签。在书架点击书籍右上角「···」即可添加标签。' : 'No tags yet. Add tags via the book menu on your shelf.'}
                </p>
              ) : (
                <div className="grid grid-cols-3 gap-2 md:gap-3">
                  {group.items.map(item => (
                    <button
                      key={item.key}
                      type="button"
                      data-testid={`category-pill-${item.filter}`}
                      onClick={() => applyFilter(item.filter)}
                      title={`${item.label} (${item.count})`}
                      className="min-w-0 h-11 md:h-11 rounded-full px-2 md:px-3.5 bg-[var(--folio-surface)] border border-[var(--folio-border)] hover:border-[#B5322A]/45 hover:text-[#B5322A] active:bg-[var(--folio-accent-soft)] transition-colors flex items-center justify-center gap-1 overflow-hidden cursor-pointer shadow-[var(--folio-shadow-sm)]"
                    >
                      <span className="min-w-0 truncate text-[11px] md:text-[13px] font-folio-serif text-[var(--folio-ink-soft)]">
                        {item.label}
                      </span>
                      <span className="shrink-0 text-[10px] md:text-[11px] text-[var(--folio-muted)] tabular-nums">
                        {item.count}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
