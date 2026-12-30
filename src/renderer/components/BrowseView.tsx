import React, { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { BookSourceCategory, SearchLanguageFilter } from '../../shared/types';
import { useAppStore } from '../store/useAppStore';

export interface BrowseTag {
  label: string;
  query: string;
  category: BookSourceCategory;
  language?: SearchLanguageFilter;
}

interface BrowseGroup {
  id: string;
  title: string;
  tags: BrowseTag[];
}

interface BrowseChannel {
  id: string;
  label: string;
  groups: BrowseGroup[];
}

function makeTags(
  items: string[],
  category: BookSourceCategory,
  language: SearchLanguageFilter,
): BrowseTag[] {
  return items.map(label => ({ label, query: label, category, language }));
}

const CHANNELS: BrowseChannel[] = [
  {
    id: 'classics-zh',
    label: '中文古籍',
    groups: [
      {
        id: 'zh-hot',
        title: '热门标签',
        tags: makeTags(['论语', '道德经', '红楼梦', '庄子', '孙子兵法', '史记', '资治通鉴', '诗经', '山海经'], 'chinese', 'zh'),
      },
      {
        id: 'zh-era',
        title: '朝代流派',
        tags: makeTags(['先秦', '汉', '唐', '宋', '明', '清', '魏晋', '隋唐', '两宋', '元代', '晚明', '近代'], 'chinese', 'zh'),
      },
      {
        id: 'zh-sibu',
        title: '四部分类',
        tags: makeTags(['经部', '史部', '子部', '集部', '儒家', '道家', '法家', '墨家', '兵家', '医家', '小说', '戏曲'], 'chinese', 'zh'),
      },
    ],
  },
  {
    id: 'poetry',
    label: '诗词',
    groups: [
      {
        id: 'poetry-hot',
        title: '热门标签',
        tags: makeTags(['唐诗', '宋词', '诗经', '楚辞', '元曲', '李白', '杜甫', '苏轼', '辛弃疾'], 'chinese', 'zh'),
      },
      {
        id: 'poetry-form',
        title: '朝代流派',
        tags: makeTags(['古诗', '乐府', '律诗', '绝句', '豪放派', '婉约派', '花间词', '边塞诗', '山水诗', '田园诗', '咏物诗', '骈文'], 'chinese', 'zh'),
      },
      {
        id: 'poetry-poets',
        title: '诗人词家',
        tags: makeTags(['白居易', '王维', '李商隐', '杜牧', '李清照', '柳永', '欧阳修', '陶渊明', '纳兰性德', '孟浩然', '刘禹锡', '陆游'], 'chinese', 'zh'),
      },
    ],
  },
  {
    id: 'classics-en',
    label: '英文名著',
    groups: [
      {
        id: 'en-hot',
        title: '热门标签',
        tags: [
          ...makeTags(['Austen', 'Dickens', 'Shakespeare', 'Thoreau'], 'classics', 'en'),
          ...makeTags(['维多利亚', '哲学', '科幻', '冒险', '戏剧'], 'classics', 'all'),
        ],
      },
      {
        id: 'en-theme',
        title: '主题',
        tags: [
          ...makeTags(['Gothic', 'Romance', 'Poetry', 'Essays', 'Mystery', 'Satire', 'Fairy Tales'], 'classics', 'en'),
          ...makeTags(['哲学', '历史', '传记'], 'classics', 'all'),
        ],
      },
      {
        id: 'en-authors',
        title: '名家作者',
        tags: makeTags(['Tolstoy', 'Dostoevsky', 'Wilde', 'Twain', 'Hugo', 'Bronte', 'Conan Doyle', 'Stevenson', 'Melville', 'Woolf', 'Joyce', 'Dumas'], 'classics', 'en'),
      },
    ],
  },
  {
    id: 'open-textbooks',
    label: '开源教材',
    groups: [
      {
        id: 'textbook-hot',
        title: '热门标签',
        tags: makeTags(['数学', '物理', '计算机', '经济', '生物', '心理', '统计', '工程'], 'academic', 'all'),
      },
      {
        id: 'textbook-subject',
        title: '学科',
        tags: [
          ...makeTags(['化学', '哲学', '历史', '社会学'], 'academic', 'all'),
          ...makeTags(['Algebra', 'Calculus', 'Physics', 'Biology', 'Chemistry', 'Economics', 'Psychology', 'Statistics'], 'academic', 'en'),
        ],
      },
    ],
  },
  {
    id: 'programming',
    label: '技术编程',
    groups: [
      {
        id: 'tech-hot',
        title: '热门标签',
        tags: [
          ...makeTags(['Python', 'Rust', 'JavaScript', 'Go'], 'academic', 'en'),
          ...makeTags(['算法', '机器学习', 'Linux', 'SQL', 'Web'], 'academic', 'zh'),
        ],
      },
      {
        id: 'tech-lang',
        title: '编程语言',
        tags: makeTags(['TypeScript', 'Java', 'C++', 'C', 'C#', 'Ruby', 'Swift', 'Kotlin', 'PHP', 'Scala', 'Haskell', 'Elixir'], 'academic', 'en'),
      },
      {
        id: 'tech-topic',
        title: '主题',
        tags: [
          ...makeTags(['操作系统', '数据库', '数据结构', '计算机网络', '编译原理', '信息安全', '分布式'], 'academic', 'zh'),
          ...makeTags(['Data Science', 'Deep Learning', 'Cloud', 'DevOps'], 'academic', 'en'),
        ],
      },
    ],
  },
];

export interface BrowseViewProps {
  onSelectTag?: (query: string, category: BookSourceCategory, language?: SearchLanguageFilter) => void;
  onOpenSearch?: () => void;
}

export function BrowseView({ onSelectTag, onOpenSearch }: BrowseViewProps) {
  const { setView, startSearch, settings } = useAppStore();
  const zh = settings.locale !== 'en';
  const [activeChannelId, setActiveChannelId] = useState(CHANNELS[0].id);
  const channel = CHANNELS.find(c => c.id === activeChannelId) ?? CHANNELS[0];
  const [activeGroupId, setActiveGroupId] = useState(channel.groups[0].id);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const programmaticUntilRef = useRef(0);
  const scrollFallbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (scrollFallbackTimerRef.current !== null) window.clearTimeout(scrollFallbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setActiveGroupId(channel.groups[0].id);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [channel]);

  const handleScroll = () => {
    if (Date.now() < programmaticUntilRef.current) return;
    const container = scrollRef.current;
    if (!container) return;
    const containerTop = container.getBoundingClientRect().top;
    let current = channel.groups[0].id;
    for (const group of channel.groups) {
      const el = sectionRefs.current[group.id];
      if (!el) continue;
      if (el.getBoundingClientRect().top - containerTop <= 72) current = group.id;
    }
    if (container.scrollTop + container.clientHeight >= container.scrollHeight - 4 && channel.groups.length) {
      current = channel.groups[channel.groups.length - 1].id;
    }
    if (current !== activeGroupId) setActiveGroupId(current);
  };

  const jumpToGroup = (groupId: string) => {
    setActiveGroupId(groupId);
    const container = scrollRef.current;
    const target = sectionRefs.current[groupId];
    if (!container || !target) return;
    programmaticUntilRef.current = Date.now() + 650;
    const delta = target.getBoundingClientRect().top - container.getBoundingClientRect().top;
    const targetTop = Math.max(0, container.scrollTop + delta - 8);
    container.scrollTo({ top: targetTop, behavior: 'smooth' });
    // Fallback for throttled/headless frames where native smooth scroll does not advance.
    if (scrollFallbackTimerRef.current !== null) window.clearTimeout(scrollFallbackTimerRef.current);
    scrollFallbackTimerRef.current = window.setTimeout(() => {
      scrollFallbackTimerRef.current = null;
      if (Math.abs(container.scrollTop - targetTop) > 4) {
        programmaticUntilRef.current = Date.now() + 200;
        container.scrollTo({ top: targetTop, behavior: 'auto' });
      }
    }, 320);
  };

  const handleSelectTag = (tag: BrowseTag) => {
    if (onSelectTag) {
      onSelectTag(tag.query, tag.category, tag.language);
      return;
    }
    void startSearch(tag.query, { category: tag.category, source: 'all', language: tag.language ?? 'all' });
  };

  const handleOpenSearch = () => {
    if (onOpenSearch) onOpenSearch();
    else setView('search');
  };

  return (
    <div
      data-testid="browse-view"
      className="h-full w-full min-w-0 flex flex-col overflow-hidden bg-[var(--folio-bg)] text-[var(--folio-ink)] pt-[env(safe-area-inset-top)]"
    >
      {/* Top channel bar */}
      <div className="shrink-0 flex items-center h-12 md:h-12 border-b border-[var(--folio-border)] bg-[var(--folio-surface)] px-2 md:px-4 gap-1">
        <nav
          aria-label={zh ? '图书频道' : 'Book channels'}
          className="flex-1 min-w-0 flex items-center gap-0.5 md:gap-2 overflow-x-auto no-scrollbar"
        >
          {CHANNELS.map(c => {
            const active = c.id === channel.id;
            return (
              <button
                key={c.id}
                type="button"
                data-testid={`browse-channel-${c.id}`}
                aria-pressed={active}
                onClick={() => setActiveChannelId(c.id)}
                className={`relative shrink-0 h-12 px-2 md:px-3 text-[12px] md:text-[14px] whitespace-nowrap font-folio-serif transition-colors cursor-pointer ${
                  active ? 'text-[#B5322A] font-semibold' : 'text-[var(--folio-muted)] hover:text-[var(--folio-ink)]'
                }`}
              >
                {c.label}
                {active && <span aria-hidden className="absolute bottom-0 left-2 right-2 h-[2px] rounded-full bg-[#B5322A]" />}
              </button>
            );
          })}
        </nav>
        <button
          type="button"
          data-testid="browse-search-btn"
          aria-label={zh ? '搜索书籍' : 'Search books'}
          title={zh ? '搜索' : 'Search'}
          onClick={handleOpenSearch}
          className="shrink-0 w-10 h-10 rounded-full flex items-center justify-center text-[var(--folio-ink-soft)] hover:bg-[var(--folio-elevated)] cursor-pointer"
        >
          <Search size={18} strokeWidth={1.7} />
        </button>
      </div>

      {/* Two-column body */}
      <div className="flex-1 min-h-0 flex w-full overflow-hidden">
        {/* Left vertical anchor rail */}
        <aside className="w-[84px] md:w-[132px] shrink-0 h-full overflow-y-auto overflow-x-hidden border-r border-[var(--folio-border)] bg-[var(--folio-bg)] py-2 select-none">
          <nav aria-label={zh ? '分类导航' : 'Category groups'} className="flex flex-col gap-0.5">
            {channel.groups.map(group => {
              const active = group.id === activeGroupId;
              return (
                <button
                  key={group.id}
                  type="button"
                  data-testid={`browse-anchor-${group.id}`}
                  aria-current={active ? 'true' : undefined}
                  onClick={() => jumpToGroup(group.id)}
                  className={`relative w-full text-left px-2.5 md:px-4 py-3 text-[12px] md:text-[13px] whitespace-nowrap leading-5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--folio-accent-soft)] text-[#B5322A] font-semibold'
                      : 'text-[var(--folio-muted)] hover:text-[var(--folio-ink)]'
                  }`}
                >
                  {active && <span aria-hidden className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r bg-[#B5322A]" />}
                  {group.title}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Right scrollable tag sections */}
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="flex-1 min-w-0 h-full overflow-y-auto overflow-x-hidden px-3 md:px-6 py-3 md:py-5 pb-[36vh]"
        >
          {channel.groups.map(group => (
            <section
              key={group.id}
              ref={el => { sectionRefs.current[group.id] = el; }}
              data-testid={`browse-section-${group.id}`}
              className="mb-7 last:mb-0 min-w-0"
            >
              <h2 className="font-folio-serif text-[15px] md:text-[17px] font-semibold text-[var(--folio-ink)] mb-3 flex items-center gap-2">
                <span aria-hidden className="inline-block w-1 h-3.5 rounded-full bg-[#B5322A]" />
                {group.title}
              </h2>
              <div className="grid grid-cols-3 gap-2 md:gap-3">
                {group.tags.map(tag => (
                  <button
                    key={`${tag.query}-${tag.category}`}
                    type="button"
                    data-testid={`browse-tag-${tag.query}`}
                    onClick={() => handleSelectTag(tag)}
                    className="min-w-0 h-9 md:h-10 rounded-full px-1.5 md:px-3 bg-[var(--folio-surface)] border border-[var(--folio-border)] text-[11px] md:text-[13px] font-folio-serif text-[var(--folio-ink-soft)] hover:border-[#B5322A]/40 hover:text-[#B5322A] transition-colors whitespace-nowrap overflow-hidden text-ellipsis cursor-pointer"
                  >
                    {tag.label}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
