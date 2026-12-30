import { Bookmark, Compass, LayoutGrid, Library, Plus, Search, Settings2 } from 'lucide-react';
import { t } from '../../shared/i18n';
import { useAppStore } from '../store/useAppStore';

const desktopLinks = [
  ['discover', '发现', 'Discover', Compass],
  ['browse', '分类', 'Browse', LayoutGrid],
  ['search', '寻书', 'Search', Search],
  ['bookshelf', '书阁', 'Library', Library],
  ['notes', '摘录', 'Notes', Bookmark],
] as const;

const links = [
  ['discover', '发现', 'Discover', Compass],
  ['search', '寻书', 'Search', Search],
  ['bookshelf', '书阁', 'Library', Library],
  ['notes', '摘录', 'Notes', Bookmark],
] as const;

export function Sidebar() {
  const { view, setView, settings: { locale }, openSettings, importLocalBooks } = useAppStore();
  const zh = locale === 'zh';
  return (
    <aside className="hidden md:flex w-[72px] shrink-0 flex-col justify-between items-center border-r border-[var(--folio-border)] pt-5 pb-4 select-none">
      <nav className="flex flex-col w-full gap-2">
        {desktopLinks.map(([id, label, en, Icon]) => (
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
        <button className="folio-tool" data-testid="nav-settings" aria-haspopup="dialog"
          title={t(locale, 'settings')} aria-label={t(locale, 'settings')}
          onClick={() => openSettings('sources')}><Settings2 size={18} strokeWidth={1.55} /></button>
      </div>
    </aside>
  );
}

/** Song Edition portrait bottom tab bar shown on mobile viewports (<768px). */
export function MobileBottomNav() {
  const { view, setView, settings: { locale }, settingsModalOpen, openSettings } = useAppStore();
  const zh = locale === 'zh';
  return (
    <nav
      data-testid="mobile-bottom-nav"
      aria-label={zh ? '主导航' : 'Primary navigation'}
      className="md:hidden shrink-0 grid grid-cols-5 border-t border-[var(--folio-border)] bg-[var(--folio-surface)] pb-[env(safe-area-inset-bottom)] select-none z-30"
    >
      {links.map(([id, label, en, Icon]) => {
        const active = !settingsModalOpen && view === id;
        return (
          <button
            key={id}
            type="button"
            data-testid={`mobile-nav-${id}`}
            aria-current={active ? 'page' : undefined}
            onClick={() => setView(id)}
            className="relative flex flex-col items-center justify-center gap-1 min-h-[56px] pt-2.5 pb-2 text-[var(--folio-muted)] aria-[current=page]:text-[var(--folio-ink)] transition-colors"
          >
            {active && <span aria-hidden className="absolute top-0 left-1/2 -translate-x-1/2 h-[2.5px] w-7 rounded-b-full bg-[#B5322A]" />}
            <Icon size={18} strokeWidth={active ? 1.85 : 1.5} />
            <span className="font-folio-serif text-[11px] tracking-wide">{zh ? label : en}</span>
          </button>
        );
      })}
      <button
        type="button"
        data-testid="mobile-nav-settings"
        aria-haspopup="dialog"
        aria-current={settingsModalOpen ? 'page' : undefined}
        onClick={() => openSettings('sources')}
        className="relative flex flex-col items-center justify-center gap-1 min-h-[56px] pt-2.5 pb-2 text-[var(--folio-muted)] aria-[current=page]:text-[var(--folio-ink)] transition-colors"
      >
        {settingsModalOpen && <span aria-hidden className="absolute top-0 left-1/2 -translate-x-1/2 h-[2.5px] w-7 rounded-b-full bg-[#B5322A]" />}
        <Settings2 size={18} strokeWidth={settingsModalOpen ? 1.85 : 1.5} />
        <span className="font-folio-serif text-[11px] tracking-wide">{zh ? '设置' : 'Sources'}</span>
      </button>
    </nav>
  );
}
