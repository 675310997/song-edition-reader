import type { BookRecord, LibraryEntry } from '../../shared/types';
import { getBookFormatLabel } from '../lib/api';
import { useAppStore } from '../store/useAppStore';
import { BookCover } from './BookCover';

function plainDescription(text?: string): string {
  if (!text) return '';
  return text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function BookCard({ book, libraryEntry, compact = false }: {
  book: BookRecord;
  libraryEntry?: LibraryEntry;
  compact?: boolean;
}) {
  const { libraryMap, openBookDetail, openBook, settings, customOpdsNameMap, customRuleNameMap } = useAppStore();
  const { locale } = settings;
  const entry = libraryEntry ?? libraryMap.get(book.id);
  const percent = entry?.progress?.percent ?? 0;
  const isFinished = Boolean(entry?.finished) || percent >= 98;
  const progressLabel = isFinished
    ? (locale === 'zh' ? '已读完' : 'Finished')
    : percent >= 1
      ? (locale === 'zh' ? `已读 ${Math.round(percent)}%` : `${Math.round(percent)}% read`)
      : (locale === 'zh' ? '未读' : 'Unread');
  const isCustomSource = book.source === 'opds' || book.source === 'custom_rule';
  const customSourceName = book.source === 'opds'
    ? (book.opdsFeedId ? customOpdsNameMap.get(book.opdsFeedId) : undefined) || book.copyright?.licenseName || 'OPDS'
    : (book.customSourceId ? customRuleNameMap.get(book.customSourceId) : undefined) || book.copyright?.licenseName || (locale === 'zh' ? '规则' : 'Rule');
  const formatLabel = getBookFormatLabel(book);
  const desc = plainDescription(book.description) || book.authors.join(' · ') || (locale === 'zh' ? '佚名' : 'Unknown');

  return (
    <article
      data-testid="book-card"
      className={`group min-w-0 rounded-xl bg-[var(--folio-surface)] border border-[var(--folio-border)] p-2.5 md:p-3 transition-shadow duration-200 hover:shadow-[var(--folio-shadow-md)] shadow-[var(--folio-shadow-sm)] ${compact ? 'w-[152px] shrink-0 snap-start' : ''}`}
    >
      <div className="relative">
        <button
          type="button"
          className="block w-full rounded-lg focus:outline-none cursor-pointer"
          aria-label={book.title}
          title={book.title}
          onClick={() => void openBook(book)}
        >
          <BookCover book={book} />
        </button>
        <button
          type="button"
          data-testid="book-card-more"
          aria-label="书籍详情与标签"
          title={locale === 'zh' ? '书籍详情与标签' : 'Details & tags'}
          onClick={(e) => {
            e.stopPropagation();
            openBookDetail(book);
          }}
          className="absolute top-1.5 right-1.5 z-10 size-7 rounded-full flex items-center justify-center cursor-pointer transition-colors backdrop-blur-[3px] hover:scale-105"
          style={{
            backgroundColor: 'rgba(24,20,16,0.42)',
            color: '#FAF6EC',
            fontSize: '16px',
            lineHeight: 1,
          }}
        >
          <span className="translate-y-[2px] tracking-[1px]">···</span>
        </button>
      </div>

      <div className="pt-2.5 px-0.5 pb-0.5">
        <h3 className="font-folio-serif text-[14px] md:text-[15px] font-semibold line-clamp-1 text-[var(--folio-ink)] leading-[1.4]">
          <button
            type="button"
            className="text-left max-w-full truncate hover:text-[var(--folio-accent)] transition-colors cursor-pointer"
            onClick={() => void openBook(book)}
            title={book.title}
          >
            {book.title}
          </button>
        </h3>
        <p className="mt-1 text-[12px] leading-[1.45] text-[var(--folio-muted)] line-clamp-2 min-h-[2.9em] break-words">
          {desc}
        </p>
        <div className="mt-2.5 flex items-center justify-between gap-1.5 min-w-0">
          <span
            className="inline-flex shrink-0 items-center h-5.5 px-2 rounded-full text-[10.5px] leading-none whitespace-nowrap tabular-nums"
            style={{
              backgroundColor: isFinished
                ? 'var(--folio-accent-soft)'
                : percent >= 1
                  ? 'var(--folio-accent-soft)'
                  : 'var(--folio-elevated)',
              color: isFinished || percent >= 1 ? 'var(--folio-accent)' : 'var(--folio-muted)',
            }}
          >
            {progressLabel}
          </span>
          {isCustomSource ? (
            <span
              data-testid="book-card-source"
              title={customSourceName}
              className="inline-flex items-center min-w-0 max-w-[108px] h-5.5 px-2 rounded-full text-[10px] leading-none tracking-wide bg-[var(--folio-elevated)] text-[var(--folio-muted)] border border-[var(--folio-border)]"
            >
              <span className="truncate">{customSourceName || (book.source === 'opds' ? 'OPDS' : (locale === 'zh' ? '规则' : 'Rule'))}</span>
            </span>
          ) : (
            <span className="inline-flex items-center h-5.5 px-2 rounded-full text-[10px] leading-none tracking-wide bg-[var(--folio-elevated)] text-[var(--folio-muted)] border border-[var(--folio-border)] whitespace-nowrap shrink-0">
              {formatLabel}
            </span>
          )}
        </div>
      </div>
    </article>
  );
}
