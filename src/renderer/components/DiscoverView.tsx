import { useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { t } from '../../shared/i18n';
import type { BookRecord, CuratedShelf } from '../../shared/types';
import { useAppStore } from '../store/useAppStore';
import { BookCard } from './BookCard';
import { BookCover, isCjk, titleParts } from './BookCover';
import { BookSpineWall, WallToggle } from './BookSpineWall';

const numerals = '壹贰叁肆伍陆柒捌玖拾';

function ShelfRow({ shelf, index }: { shelf: CuratedShelf; index: number }) {
  const { settings: { locale } } = useAppStore();
  const row = useRef<HTMLDivElement>(null);
  const wallWrap = useRef<HTMLDivElement>(null);
  const lastSpineTapRef = useRef<string | null>(null);
  const [spines, setSpines] = useState(shelf.shelfStyle === 'spines');
  if (!shelf.books.length) return null;
  const zh = locale === 'zh';

  // 触屏无悬停：窄屏首次点书脊只选中并更新下方题录预览，再点一次才弹出详情；
  // >=768px 桌面保持原有单击直接打开详情（含桌面 smoke Step 4）。
  function onWallClickCapture(e: ReactMouseEvent<HTMLDivElement>) {
    if (!window.matchMedia('(max-width: 767px)').matches) return;
    const target = e.target as HTMLElement | null;
    const spine = target?.closest('.folio-spine') as HTMLButtonElement | null;
    if (!spine || !wallWrap.current?.contains(spine)) return;
    const key = spine.getAttribute('aria-label') || '';
    wallWrap.current.querySelectorAll('.folio-spine.is-previewed').forEach(el => {
      if (el !== spine) el.classList.remove('is-previewed');
    });
    spine.classList.add('is-previewed');
    if (lastSpineTapRef.current !== key) {
      lastSpineTapRef.current = key;
      e.preventDefault();
      e.stopPropagation();
      if (document.activeElement !== spine) spine.focus({ preventScroll: true });
    } else {
      lastSpineTapRef.current = null;
    }
  }

  return (
    <section>
      <div className="flex items-center justify-between gap-2 md:gap-4">
        <h2 className="font-folio-serif text-[20px] md:text-[24px] font-semibold min-w-0">
          <span className="text-[var(--folio-accent)] text-[15px] md:text-[18px] mr-2 md:mr-3">{numerals[index] ?? index + 1} ·</span>
          {zh ? shelf.titleZh : shelf.titleEn}
        </h2>
        <div className="flex items-center gap-2 md:gap-3 shrink-0">
          {shelf.shelfStyle === 'spines' && (
            <WallToggle compact spines={spines} onChange={value => { setSpines(value); lastSpineTapRef.current = null; }} />
          )}
          {!spines && ([-1, 1] as const).map(direction => (
            <button key={direction} className="folio-tool"
              aria-label={direction < 0 ? (zh ? '向左滚动' : 'Scroll left') : (zh ? '向右滚动' : 'Scroll right')}
              onClick={() => row.current?.scrollBy({ left: direction * row.current.clientWidth * 0.85, behavior: 'smooth' })}>
              {direction < 0 ? <ChevronLeft size={17} /> : <ChevronRight size={17} />}
            </button>
          ))}
        </div>
      </div>
      {spines ? (
        <div ref={wallWrap} onClickCapture={onWallClickCapture}>
          <BookSpineWall books={shelf.books} />
        </div>
      ) : (
        <div ref={row} className="folio-hscroll flex gap-4 md:gap-7 overflow-x-auto snap-x snap-proximity px-2 pt-4 md:pt-6 pb-3 -mx-2 scroll-px-2">
          {shelf.books.map(book => <BookCard compact key={book.id} book={book} />)}
        </div>
      )}
    </section>
  );
}

function Spotlight({ books }: { books: BookRecord[] }) {
  const { settings: { locale }, openBook, openBookDetail } = useAppStore();
  const [index, setIndex] = useState(0);
  const book = books[index] ?? books[0];
  const cjk = isCjk(book);
  const [title, edition] = titleParts(book.title);
  const metadata = [book.era || book.publishYear, ...book.authors].filter(Boolean).join(' · ');

  return (
    <section aria-label={t(locale, 'spotlightTag')}>
      <div className="folio-wusilan" />
      <div className="grid grid-cols-1 md:grid-cols-12 items-center gap-y-4 md:gap-y-0 md:gap-x-6 xl:gap-x-10 px-1 md:px-3 xl:px-8 py-4 md:py-7">
        <div className="md:col-span-4 min-w-0">
          <div className="flex flex-wrap md:flex-nowrap items-center gap-2 md:gap-4 mb-3 md:mb-6">
            <span className="font-folio-serif text-[13px] text-[var(--folio-secondary)]">{locale === 'zh' ? '卷首特选' : 'Featured'}</span>
            {books.length > 1 && <div className="flex items-center gap-1 text-[15px] font-folio-serif">
              {books.map((option, i) => (
                <span key={option.id} className="flex items-center gap-1">
                  {i > 0 && <span className="text-[var(--folio-faint)]">·</span>}
                  <button type="button" aria-pressed={index === i} aria-label={option.title} title={option.title}
                    onClick={() => setIndex(i)} className="p-1 min-w-[40px] min-h-[40px] md:min-w-0 md:min-h-0 inline-flex items-center justify-center text-[var(--folio-muted)] aria-pressed:text-[var(--folio-accent)] hover:text-[var(--folio-ink)]">
                    {numerals[i] ?? i + 1}
                  </button>
                </span>
              ))}
            </div>}
          </div>
          <div className="flex items-start justify-between gap-4 md:block">
            <div className="min-w-0 flex-1">
              {cjk ? (
                <div className="flex gap-3 md:gap-4 xl:gap-6 justify-center items-start">
                  <span className="folio-seal w-9 h-9 [writing-mode:vertical-rl] leading-tight shrink-0">公版<br />典藏</span>
                  <p className="spotlight-cjk-meta [writing-mode:vertical-rl] font-folio-kai text-[14px] md:text-[15px] text-[var(--folio-ink-soft)] max-h-44 md:max-h-56">
                    {edition && <>{edition}<br /></>}{metadata}
                  </p>
                  <h1 className="spotlight-vertical-title font-folio-serif font-semibold leading-[1.12] [writing-mode:vertical-rl] h-44 md:h-56 shrink-0 whitespace-nowrap"
                    style={{ fontSize: Math.max(18, Math.min(64, Math.floor(214 / title.length))), '--spot-title-len': title.length } as CSSProperties}>{title}</h1>
                </div>
              ) : (
                <>
                  <h1 className="font-display text-[30px] md:text-[clamp(52px,4.5vw,60px)] font-semibold leading-[1.06] md:leading-[0.98] break-words">{book.title}</h1>
                  <div className="my-3 md:my-5 h-px w-14 bg-[var(--folio-border-strong)]" />
                  <p className="font-folio-serif text-[14px] md:text-[15px] text-[var(--folio-ink-soft)]">{metadata}</p>
                </>
              )}
            </div>
            <button type="button" className="md:hidden w-28 shrink-0 transition-transform active:scale-95"
              aria-label={book.title} onClick={() => openBookDetail(book)}>
              <BookCover book={book} size="md" className="!w-28" />
            </button>
          </div>
        </div>
        <div className="md:col-span-5 min-w-0">
          {book.openingQuote && (
            <blockquote className={`text-[var(--folio-secondary)] text-[18px] md:text-[24px] leading-snug text-pretty ${cjk ? 'font-folio-kai' : 'font-folio-serif italic'}`}>
              {cjk ? book.openingQuote : `“${book.openingQuote}”`}
            </blockquote>
          )}
          <p className="font-folio-serif mt-2.5 md:mt-4 text-[14px] md:text-[15px] text-[var(--folio-ink-soft)] leading-relaxed line-clamp-2">{book.description}</p>
          <div className="flex items-center gap-5 md:gap-6 mt-4 md:mt-6">
            <button className="folio-primary" data-testid="discover-spotlight-read" onClick={() => void openBook(book)}>
              {t(locale, 'readVolume')}
            </button>
            <button className="folio-link" onClick={() => openBookDetail(book)}>{t(locale, 'bookDetails')}</button>
          </div>
        </div>
        <button className="hidden md:block md:col-span-3 justify-self-center transition-transform hover:-translate-y-1"
          aria-label={book.title} onClick={() => openBookDetail(book)}>
          <BookCover book={book} size="hero" />
        </button>
      </div>
      <div className="folio-wusilan" />
    </section>
  );
}

export function DiscoverView() {
  const { catalog, isCatalogLoading, catalogError, reloadCatalog, library, settings, openBook } = useAppStore();
  if (!catalog) return isCatalogLoading ? <div className="folio-skeleton h-80 m-8" /> : (
    <div className="text-center mt-32">
      <p>{catalogError}</p>
      <button onClick={() => void reloadCatalog()} className="folio-link">{t(settings.locale, 'retry')}</button>
    </div>
  );

  const recent = library.filter(entry => entry.lastOpenedAt || entry.progress.percent > 0)
    .sort((a, b) => (b.lastOpenedAt ?? '').localeCompare(a.lastOpenedAt ?? '')).slice(0, 8);

  return (
    <div className="folio-page">
      <div className="max-w-6xl mx-auto space-y-7 md:space-y-9 pb-6 md:pb-10">
        <Spotlight books={catalog.spotlightBooks?.length ? catalog.spotlightBooks : [catalog.spotlightBook]} />
        {recent.length > 0 && (
          <section className="flex flex-col md:flex-row md:items-center gap-2.5 md:gap-8">
            <h2 className="font-folio-serif text-[18px] shrink-0">{t(settings.locale, 'continueReading')}</h2>
            <div className="folio-hscroll flex overflow-x-auto snap-x snap-proximity gap-4 md:gap-7 -mx-2 md:mx-0 px-2 py-2 scroll-px-2">
              {recent.map(({ book, progress }) => (
                <button key={book.id} onClick={() => void openBook(book)} className="flex items-center gap-3 w-48 md:w-52 shrink-0 snap-start text-left">
                  <BookCover book={book} size="sm" />
                  <span className="min-w-0 font-folio-serif text-[15px]">
                    <span className="line-clamp-2">{book.title}</span>
                    <span className="block truncate text-[12px] text-[var(--folio-muted)]">{Math.round(progress.percent)}% · {book.authors[0]}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
        {catalog.shelves.map((shelf, i) => <ShelfRow key={shelf.id} shelf={shelf} index={i} />)}
      </div>
    </div>
  );
}
