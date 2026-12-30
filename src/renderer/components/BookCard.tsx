import { Bookmark, BookmarkCheck, HardDriveDownload } from 'lucide-react';
import { SOURCE_META } from '../../shared/constants';
import { t } from '../../shared/i18n';
import type { BookRecord, LibraryEntry } from '../../shared/types';
import { useAppStore } from '../store/useAppStore';
import { BookCover } from './BookCover';

export function BookCard({ book, libraryEntry, compact = false }: {
  book: BookRecord; libraryEntry?: LibraryEntry; compact?: boolean;
}) {
  const { settings: { locale }, libraryMap, openBookDetail, openBook, toggleShelf, openExternal } = useAppStore();
  const saved = libraryMap.has(book.id);
  const meta = SOURCE_META[book.source];
  const name = locale === 'zh' ? meta.nameZh : meta.nameEn;
  const shortName = book.source === 'gutenberg' ? (locale === 'zh' ? '古腾堡' : 'Gutenberg')
    : name.length > 10 ? meta.shortCode : name;
  const extra = (book.alternatives?.length ?? 1) - 1;
  const label = t(locale, saved ? 'removeFromShelf' : 'saveToShelf');
  const tag = book.copyright.tier === 'catalog_external' ? (locale === 'zh' ? '外链' : 'Catalog')
    : book.source === 'arxiv' ? 'PDF' : null;

  return (
    <article data-testid="book-card" className={`group min-w-0 ${compact ? 'w-[152px] shrink-0 snap-start' : ''}`}>
      <div className="relative transition-transform duration-200 group-hover:-translate-y-1 group-focus-within:-translate-y-1">
        <button className="block w-full" aria-label={book.title} onClick={() => openBookDetail(book)}>
          <BookCover book={book} />
        </button>
        <div className="absolute inset-x-0 bottom-0 flex items-center justify-between p-2 pt-8 bg-linear-to-t from-black/80 to-transparent text-white text-[13px] transition-opacity opacity-0 pointer-events-none group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
          <button className="px-1 h-8 hover:underline underline-offset-4" onClick={() => book.copyright.readableInApp
            ? void openBook(book) : void openExternal(book.copyright.attributionUrl)}>
            {book.copyright.readableInApp ? t(locale, 'readVolume') : locale === 'zh' ? '前往官网' : 'Open link'}
          </button>
          <button className="p-2" aria-label={label} title={label} onClick={() => void toggleShelf(book)}>
            {saved ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
          </button>
        </div>
      </div>
      <h3 className="font-folio-serif text-[15px] font-semibold leading-snug mt-3">
        <button className="line-clamp-2 text-left hover:text-[var(--folio-accent)]" onClick={() => openBookDetail(book)}>{book.title}</button>
      </h3>
      <p className="mt-1 flex gap-2 items-center text-[13px] text-[var(--folio-muted)]">
        <span className="truncate">{book.authors.join(', ') || (locale === 'zh' ? '佚名' : 'Anonymous')}</span>
        {tag && <span className="text-[12px] shrink-0">{tag}</span>}
      </p>
      <p data-testid="book-card-sources" title={name} className="mt-1 flex items-center gap-1 text-[12px] text-[var(--folio-muted)]">
        <span className="truncate">{shortName}</span>
        {extra > 0 && <span className="shrink-0">· +{extra} {locale === 'zh' ? '来源' : extra === 1 ? 'source' : 'sources'}</span>}
      </p>
      {libraryEntry && (
        <div className="mt-2 flex items-center gap-2 text-[12px] text-[var(--folio-muted)]">
          <progress className="h-0.5 flex-1 min-w-0 w-0" max={100} value={libraryEntry.progress.percent} />
          {libraryEntry.finished ? t(locale, 'filterFinished') : `${Math.round(libraryEntry.progress.percent)}%`}
          {libraryEntry.cached && <span title={t(locale, 'offlineCached')}><HardDriveDownload size={13} /></span>}
        </div>
      )}
    </article>
  );
}
