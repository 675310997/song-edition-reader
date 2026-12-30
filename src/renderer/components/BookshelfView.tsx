import { useState } from 'react';
import { Plus } from 'lucide-react';
import { t } from '../../shared/i18n';
import { useAppStore } from '../store/useAppStore';
import { BookCard } from './BookCard';
import { BookSpineWall, WallToggle } from './BookSpineWall';

export function BookshelfView() {
  const { library, settings: { locale }, importLocalBooks, setView } = useAppStore();
  const [spines, setSpines] = useState(false);
  const zh = locale === 'zh';
  const tabs = {
    all: [t(locale, 'filterAll'), library],
    reading: [t(locale, 'filterReading'), library.filter(e => !e.finished && (e.progress.percent > 0 || e.lastOpenedAt))],
    finished: [t(locale, 'filterFinished'), library.filter(e => e.finished)],
    local: [zh ? '本地' : 'Local', library.filter(e => e.book.source === 'local')],
  } as const;
  const [filter, setFilter] = useState<keyof typeof tabs>('all');
  const entries = tabs[filter][1];

  return (
    <div className="folio-page">
      <div className="max-w-6xl mx-auto">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-[30px] md:text-[40px] font-semibold">{zh ? '书阁' : 'Library'}</h1>
            <p className="text-[12px] md:text-[13px] text-[var(--folio-muted)]">{zh ? '拖入或选取本地书籍导入' : 'Drop or pick local files'} · EPUB / PDF / TXT / MD</p>
          </div>
          <button className="folio-primary" onClick={() => void importLocalBooks()}><Plus size={16} />{t(locale, 'importLocal')}</button>
        </header>
        <div className="flex flex-wrap justify-between items-center gap-x-2 gap-y-2 md:gap-3 my-4 md:my-5">
          <div className="folio-hscroll flex items-center gap-2 md:gap-4 min-w-0 max-w-full overflow-x-auto py-0.5">
            {(Object.keys(tabs) as (keyof typeof tabs)[]).map(id => (
              <button key={id} className="folio-tab" aria-pressed={id === filter} onClick={() => setFilter(id)}>
                {tabs[id][0]} <span className="text-[12px] tabular-nums">{tabs[id][1].length}</span>
              </button>
            ))}
          </div>
          <div className="ml-auto shrink-0">
            <WallToggle spines={spines} onChange={setSpines} />
          </div>
        </div>
        <div className="folio-wusilan mb-5 md:mb-7" />
        {!library.length ? (
          <div className="text-center py-24">
            <h2 className="font-folio-kai text-[24px] mb-5">{t(locale, 'noBooksTitle')}</h2>
            <button onClick={() => setView('discover')} className="folio-link">{t(locale, 'navDiscover')}</button>
          </div>
        ) : !entries.length ? (
          <p className="text-center py-20 text-[var(--folio-muted)]">{zh ? '当前分类下暂无书籍。' : 'No books in this section.'}</p>
        ) : spines ? (
          <BookSpineWall books={entries.map(e => e.book)} />
        ) : (
          <div className="folio-grid">{entries.map(entry => <BookCard key={entry.book.id} book={entry.book} libraryEntry={entry} />)}</div>
        )}
      </div>
    </div>
  );
}
