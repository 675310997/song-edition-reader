import { Bookmark, Compass, Info, Library, Plus, Search } from 'lucide-react';
import { t } from '../../shared/i18n';
import { useAppStore } from '../store/useAppStore';
import { usePopover } from './TitleBar';

const links = [
  ['discover', '发现', 'Discover', Compass],
  ['search', '寻书', 'Search', Search],
  ['bookshelf', '书阁', 'Library', Library],
  ['notes', '摘录', 'Notes', Bookmark],
] as const;

export function Sidebar() {
  const { view, setView, settings: { locale }, stats, importLocalBooks } = useAppStore();
  const { ref, open, setOpen } = usePopover();
  const zh = locale === 'zh';
  const items = [
    ['readingStreak', stats.streakDays + t(locale, 'daysUnit')],
    ['minutesRead', Math.round(stats.totalMinutesRead) + t(locale, 'minutesUnit')],
    ['booksCount', stats.totalBooks],
    ['notesCount', stats.totalAnnotations],
  ] as const;
  return (
    <aside className="w-[72px] shrink-0 flex flex-col justify-between items-center border-r border-[var(--folio-border)] pt-5 pb-4 select-none">
      <nav className="flex flex-col w-full gap-2">
        {links.map(([id, label, en, Icon]) => (
          <button key={id} data-testid={`nav-${id}`} aria-current={view === id ? 'page' : undefined}
            onClick={() => setView(id)}
            className="relative flex flex-col gap-2 items-center py-3 text-[var(--folio-muted)] hover:text-[var(--folio-ink)] aria-[current=page]:text-[var(--folio-ink)]">
            {view === id && <span className="absolute top-[18px] left-3 w-1.5 h-1.5 rounded-full bg-[#B5322A]" />}
            <Icon size={18} strokeWidth={1.55} />
            <span className={zh ? 'font-folio-serif text-[15px] [writing-mode:vertical-rl] tracking-[0.22em]' : 'text-[12px]'}>
              {zh ? label : en}
            </span>
          </button>
        ))}
      </nav>
      <div className="flex flex-col gap-3">
        <button className="folio-tool" title={t(locale, 'importLocal')} aria-label={t(locale, 'importLocal')}
          onClick={() => void importLocalBooks()}><Plus size={19} /></button>
        <div ref={ref} className="relative z-30">
          <button className="folio-tool" aria-expanded={open} title={zh ? '阅读印记与版权' : 'Reading log and copyright'}
            onClick={() => setOpen(!open)}><Info size={17} /></button>
          {open && (
            <section className="folio-popover absolute left-14 bottom-0 w-72">
              <h2 className="font-folio-serif text-[18px]">{zh ? '阅读印记' : 'Reading log'}</h2>
              <dl className="grid grid-cols-2 gap-3 my-4">
                {items.map(([key, value]) => <div key={key}>
                  <dt className="text-[12px] text-[var(--folio-muted)]">{t(locale, key)}</dt>
                  <dd className="font-folio-serif text-[18px]">{value}</dd>
                </div>)}
              </dl>
              <div className="folio-wusilan" />
              <p className="mt-3 text-[13px] leading-relaxed text-[var(--folio-ink-soft)]">
                {zh ? '仅聚合公版典籍、开放获取文献与正版书目链接。版权及授权信息见各书详情。'
                  : 'Public domain, open access and authorized listings only. See each book for its license.'}
              </p>
            </section>
          )}
        </div>
      </div>
    </aside>
  );
}
