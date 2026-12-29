import { useState } from 'react';
import { t } from '../../shared/i18n';
import type { BookRecord } from '../../shared/types';
import { useAppStore } from '../store/useAppStore';
import { clothColor, isCjk, titleParts } from './BookCover';

export function WallToggle({ spines, onChange, compact = false }: {
  spines: boolean; onChange: (value: boolean) => void; compact?: boolean;
}) {
  const { settings: { locale } } = useAppStore();
  return (
    <div data-testid={compact ? undefined : 'bookshelf-view-toggle'} className="flex items-center text-[13px] gap-2 shrink-0">
      {[true, false].map(value => (
        <button key={String(value)} className="folio-tab" aria-pressed={spines === value} onClick={() => onChange(value)}>
          {compact && locale === 'zh' ? (value ? '书脊' : '封面') : t(locale, value ? 'spineWall' : 'coverGrid')}
        </button>
      ))}
    </div>
  );
}

export function BookSpineWall({ books }: { books: BookRecord[] }) {
  const { settings: { locale }, openBook, openBookDetail, openExternal } = useAppStore();
  const [selected, setSelected] = useState<string>();
  const current = books.find(book => book.id === selected) ?? books[0];
  if (!current) return null;

  return (
    <div data-testid="book-spine-wall" className="folio-wall">
      <div className="min-w-0">
        <div className="folio-shelf">
          {books.map((book, i) => (
            <button key={book.id} aria-label={book.title} className="folio-spine folio-cloth"
              onMouseEnter={() => setSelected(book.id)} onFocus={() => setSelected(book.id)}
              onClick={() => openBookDetail(book)}
              style={{ backgroundColor: clothColor(book), height: 250 + ((i * 19 + 12) % 31), width: 44 + ((i * 7 + 8) % 13) }}>
              <span className="folio-spine-slip">
                <span className="truncate" style={{ fontSize: isCjk(book) ? 18 : 15 }}>
                  {isCjk(book) ? titleParts(book.title)[0] : book.title}
                </span>
                <i />
              </span>
            </button>
          ))}
        </div>
        <div className="folio-ledge" />
      </div>
      <aside className="folio-archive" aria-live="polite">
        <div key={current.id} className="animate-folio-fade-up">
          <h3 className="font-folio-serif text-[24px] font-semibold line-clamp-2 leading-snug">{current.title}</h3>
          <p className="text-[13px] text-[var(--folio-muted)] mt-1 truncate">
            {[current.era || current.publishYear, current.authors.join(' · ')].filter(Boolean).join(' · ')}
          </p>
          <blockquote className="font-folio-kai text-[18px] text-[var(--folio-secondary)] mt-4 leading-relaxed line-clamp-3">
            {current.openingQuote || current.description}
          </blockquote>
        </div>
        <div className="flex items-center gap-6 mt-5 text-[13px]">
          <button className="text-[var(--folio-accent)] hover:underline underline-offset-4" onClick={() => current.copyright.readableInApp
            ? void openBook(current) : void openExternal(current.copyright.attributionUrl)}>
            {t(locale, current.copyright.readableInApp ? 'readVolume' : 'openOfficial')}
          </button>
          <button className="folio-link" onClick={() => openBookDetail(current)}>{locale === 'zh' ? '详情' : 'Details'}</button>
        </div>
      </aside>
    </div>
  );
}
