import { Bookmark, LayoutGrid, Library, Plus, Settings2 } from 'lucide-react';
import type { AppView } from '../store/useAppStore';
import { useAppStore } from '../store/useAppStore';

const navItems = [
  { id: 'bookshelf' as AppView, label: '书架', en: 'Shelf', Icon: Library },
  { id: 'categories' as AppView, label: '分类', en: 'Categories', Icon: LayoutGrid },
  { id: 'notes' as AppView, label: '笔记', en: 'Notes', Icon: Bookmark },
] as const;

export function Sidebar() {
  const { view, setView, settings: { locale }, openSettings, importLocalBooks } = useAppStore();
  const zh = locale === 'zh';

  return (
    <aside className="hidden md:flex w-[76px] shrink-0 flex-col justify-between items-center border-r border-[var(--folio-border)] bg-[var(--folio-surface)] pt-6 pb-4 select-none z-20">
      <nav className="flex flex-col w-full items-center gap-2 px-2" aria-label={zh ? '主导航' : 'Primary navigation'}>
        {navItems.map(({ id, label, en, Icon }) => {
          const active = view === id;
          return (
            <button
              key={id}
              type="button"
              data-testid={`nav-${id}`}
              aria-current={active ? 'page' : undefined}
              onClick={() => setView(id)}
              className={`relative w-full flex flex-col items-center justify-center gap-1.5 py-3 rounded-xl cursor-pointer transition-colors ${
                active
                  ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent)] font-medium'
                  : 'text-[var(--folio-muted)] hover:text-[var(--folio-ink)] hover:bg-[var(--folio-hover)]'
              }`}
            >
              <Icon size={19} strokeWidth={active ? 1.9 : 1.55} />
              <span className="font-folio-serif text-[12px] leading-none">{zh ? label : en}</span>
            </button>
          );
        })}
      </nav>

      <div className="flex flex-col items-center gap-2 w-full px-2">
        <button
          type="button"
          data-testid="sidebar-import-btn"
          onClick={() => void importLocalBooks()}
          title={zh ? '导入书籍' : 'Import books'}
          aria-label={zh ? '导入书籍' : 'Import books'}
          className="w-full flex flex-col items-center justify-center gap-1 py-2.5 rounded-xl text-[var(--folio-muted)] hover:text-[var(--folio-accent)] hover:bg-[var(--folio-accent-soft)] cursor-pointer transition-colors"
        >
          <Plus size={19} strokeWidth={1.8} />
          <span className="font-folio-serif text-[11px] leading-none">{zh ? '导入' : 'Import'}</span>
        </button>
        <button
          type="button"
          data-testid="nav-settings"
          aria-haspopup="dialog"
          title={zh ? '设置' : 'Settings'}
          aria-label={zh ? '设置' : 'Settings'}
          onClick={() => openSettings('general')}
          className="w-full flex flex-col items-center justify-center gap-1 py-2.5 rounded-xl text-[var(--folio-muted)] hover:text-[var(--folio-accent)] hover:bg-[var(--folio-hover)] cursor-pointer transition-colors"
        >
          <Settings2 size={19} strokeWidth={1.6} />
          <span className="font-folio-serif text-[11px] leading-none">{zh ? '设置' : 'Settings'}</span>
        </button>
      </div>
    </aside>
  );
}

/** Song Edition minimalist 4-tab portrait bottom tab bar shown on mobile viewports (<768px). */
export function MobileBottomNav() {
  const { view, setView, settings: { locale }, settingsModalOpen, openSettings } = useAppStore();
  const zh = locale === 'zh';

  return (
    <nav
      data-testid="mobile-bottom-nav"
      aria-label={zh ? '主导航' : 'Primary navigation'}
      className="md:hidden shrink-0 grid grid-cols-4 border-t border-[var(--folio-border)] bg-[var(--folio-surface)] pb-[env(safe-area-inset-bottom)] select-none z-30"
    >
      {navItems.map(({ id, label, en, Icon }) => {
        const active = !settingsModalOpen && view === id;
        return (
          <button
            key={id}
            type="button"
            data-testid={`mobile-nav-${id}`}
            aria-current={active ? 'page' : undefined}
            onClick={() => setView(id)}
            className={`relative flex flex-col items-center justify-center gap-1 min-h-[56px] pt-2.5 pb-2 transition-colors ${
              active ? 'text-[var(--folio-ink)] font-medium' : 'text-[var(--folio-muted)]'
            }`}
          >
            {active && <span aria-hidden className="absolute top-0 left-1/2 -translate-x-1/2 h-[2.5px] w-8 rounded-b-full bg-[#B5322A]" />}
            <Icon size={19} strokeWidth={active ? 1.85 : 1.5} />
            <span className="font-folio-serif text-[11px] leading-none">{zh ? label : en}</span>
          </button>
        );
      })}
      <button
        type="button"
        data-testid="mobile-nav-settings"
        aria-haspopup="dialog"
        aria-current={settingsModalOpen ? 'page' : undefined}
        onClick={() => openSettings('general')}
        className={`relative flex flex-col items-center justify-center gap-1 min-h-[56px] pt-2.5 pb-2 transition-colors ${
          settingsModalOpen ? 'text-[var(--folio-ink)]' : 'text-[var(--folio-muted)]'
        }`}
      >
        {settingsModalOpen && <span aria-hidden className="absolute top-0 left-1/2 -translate-x-1/2 h-[2.5px] w-8 rounded-b-full bg-[#B5322A]" />}
        <Settings2 size={19} strokeWidth={settingsModalOpen ? 1.85 : 1.5} />
        <span className="font-folio-serif text-[11px] leading-none">{zh ? '设置' : 'Settings'}</span>
      </button>
    </nav>
  );
}
