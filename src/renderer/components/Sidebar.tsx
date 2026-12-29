import React from 'react';
import {
  Compass,
  Search,
  Library,
  BookmarkCheck,
  FolderPlus,
  ShieldCheck,
  PanelLeftClose,
  PanelLeftOpen,
  Flame,
  Clock,
} from 'lucide-react';
import { t } from '../../shared/i18n';
import { useAppStore, type AppView } from '../store/useAppStore';

export const Sidebar: React.FC = () => {
  const {
    view,
    setView,
    library,
    annotations,
    settings,
    stats,
    importLocalBooks,
    isSidebarCollapsed,
    toggleSidebar,
  } = useAppStore();

  const navItems: Array<{
    id: Exclude<AppView, 'reader'>;
    label: string;
    icon: React.FC<{ size?: number; strokeWidth?: number; className?: string }>;
    testId: string;
    badge?: number;
  }> = [
    {
      id: 'discover',
      label: t(settings.locale, 'navDiscover'),
      icon: Compass,
      testId: 'nav-discover',
    },
    {
      id: 'search',
      label: t(settings.locale, 'navSearch'),
      icon: Search,
      testId: 'nav-search',
    },
    {
      id: 'bookshelf',
      label: t(settings.locale, 'navBookshelf'),
      icon: Library,
      testId: 'nav-bookshelf',
      badge: library.length > 0 ? library.length : undefined,
    },
    {
      id: 'notes',
      label: t(settings.locale, 'navNotes'),
      icon: BookmarkCheck,
      testId: 'nav-notes',
      badge: annotations.length > 0 ? annotations.length : undefined,
    },
  ];

  return (
    <aside
      className={`shrink-0 flex flex-col justify-between transition-[width] duration-200 ease-out select-none ${
        isSidebarCollapsed ? 'w-[66px]' : 'w-56'
      }`}
      style={{
        backgroundColor: 'var(--folio-surface)',
        borderRight: '1px solid var(--folio-border)',
      }}
    >
      {/* Top navigation */}
      <div className="p-2.5 flex flex-col gap-1">
        <div
          className={`flex items-center mb-1 ${
            isSidebarCollapsed ? 'justify-center' : 'justify-between px-2'
          }`}
        >
          {!isSidebarCollapsed && (
            <span className="text-[10.5px] font-semibold tracking-[0.14em] uppercase text-[var(--folio-faint)]">
              {settings.locale === 'zh' ? '书阁导航' : 'Library'}
            </span>
          )}
          <button
            type="button"
            onClick={toggleSidebar}
            className="p-1.5 rounded-md transition-colors cursor-pointer text-[var(--folio-faint)] hover:text-[var(--folio-ink)] hover:bg-[var(--folio-elevated)]"
            title={
              isSidebarCollapsed
                ? settings.locale === 'zh'
                  ? '展开侧栏'
                  : 'Expand sidebar'
                : settings.locale === 'zh'
                  ? '收起侧栏'
                  : 'Collapse sidebar'
            }
          >
            {isSidebarCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
          </button>
        </div>

        <nav className="flex flex-col gap-1" aria-label="Main navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={item.testId}
                onClick={() => setView(item.id)}
                title={isSidebarCollapsed ? item.label : undefined}
                className={`relative flex items-center gap-2.5 rounded-lg transition-all cursor-pointer ${
                  isSidebarCollapsed ? 'justify-center h-10 px-0' : 'h-9 px-3'
                }`}
                style={{
                  backgroundColor: active ? 'var(--folio-accent-soft)' : 'transparent',
                  color: active ? 'var(--folio-accent)' : 'var(--folio-ink-soft)',
                  fontWeight: active ? 600 : 500,
                }}
              >
                {active && (
                  <span
                    className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full"
                    style={{ backgroundColor: 'var(--folio-accent)' }}
                  />
                )}
                <Icon size={16} strokeWidth={active ? 2.1 : 1.75} className="shrink-0" />
                {!isSidebarCollapsed && (
                  <>
                    <span className="text-[13.5px] truncate flex-1 text-left">{item.label}</span>
                    {item.badge !== undefined && (
                      <span
                        className="px-1.5 py-0.5 rounded-full text-[11px] font-medium leading-none tabular-nums"
                        style={{
                          backgroundColor: active ? 'var(--folio-surface)' : 'var(--folio-elevated)',
                          color: active ? 'var(--folio-accent)' : 'var(--folio-muted)',
                        }}
                      >
                        {item.badge}
                      </span>
                    )}
                  </>
                )}
              </button>
            );
          })}
        </nav>

        {/* Compact reading stats */}
        {!isSidebarCollapsed && (
          <div
            className="mt-4 mx-0.5 p-3 rounded-xl"
            style={{
              backgroundColor: 'var(--folio-elevated)',
              border: '1px solid var(--folio-border)',
            }}
          >
            <div className="text-[10.5px] font-semibold tracking-[0.12em] uppercase text-[var(--folio-faint)] mb-2.5">
              {settings.locale === 'zh' ? '阅读印记' : 'Reading Log'}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col">
                <div className="flex items-center gap-1 text-[var(--folio-accent)]">
                  <Flame size={12.5} strokeWidth={2} />
                  <span className="text-[16px] font-semibold font-folio-serif tabular-nums leading-tight">
                    {stats.streakDays}
                    <span className="text-[10.5px] font-folio-sans font-normal text-[var(--folio-muted)] ml-0.5">
                      {t(settings.locale, 'daysUnit')}
                    </span>
                  </span>
                </div>
                <span className="text-[10.5px] text-[var(--folio-muted)] mt-0.5">
                  {t(settings.locale, 'readingStreak')}
                </span>
              </div>

              <div className="flex flex-col">
                <div className="flex items-center gap-1 text-[var(--folio-ink)]">
                  <Clock size={12.5} strokeWidth={1.8} className="text-[var(--folio-muted)]" />
                  <span className="text-[16px] font-semibold font-folio-serif tabular-nums leading-tight">
                    {Math.round(stats.totalMinutesRead)}
                    <span className="text-[10.5px] font-folio-sans font-normal text-[var(--folio-muted)] ml-0.5">
                      {t(settings.locale, 'minutesUnit')}
                    </span>
                  </span>
                </div>
                <span className="text-[10.5px] text-[var(--folio-muted)] mt-0.5">
                  {t(settings.locale, 'minutesRead')}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Bottom local import & legal compliance note */}
      <div className="p-2.5 flex flex-col gap-2.5">
        <button
          type="button"
          onClick={() => void importLocalBooks()}
          title={isSidebarCollapsed ? t(settings.locale, 'importLocal') : undefined}
          className={`flex items-center justify-center gap-2 rounded-lg text-[13px] font-medium transition-all cursor-pointer hover:border-[var(--folio-accent)] hover:text-[var(--folio-accent)] ${
            isSidebarCollapsed ? 'h-10 w-full px-0' : 'h-9 w-full px-3'
          }`}
          style={{
            backgroundColor: 'var(--folio-bg)',
            color: 'var(--folio-ink-soft)',
            border: '1px dashed var(--folio-border-strong)',
          }}
        >
          <FolderPlus size={15} strokeWidth={1.8} />
          {!isSidebarCollapsed && <span>{t(settings.locale, 'importLocal')}</span>}
        </button>

        {!isSidebarCollapsed ? (
          <div
            className="flex items-start gap-2 px-2 py-1.5 rounded-lg text-[11px] leading-[1.45]"
            style={{ color: 'var(--folio-faint)' }}
          >
            <ShieldCheck size={14} className="shrink-0 mt-0.5" style={{ color: 'var(--folio-success)' }} />
            <span>
              {settings.locale === 'zh'
                ? '仅聚合公版典籍、开源文献与正版书目链接。'
                : 'Public-domain, open-access, and legal catalog links only.'}
            </span>
          </div>
        ) : (
          <div
            className="flex justify-center py-1"
            title={
              settings.locale === 'zh'
                ? '仅聚合公版典籍、开源文献与正版书目链接。'
                : 'Public-domain, open-access, and legal catalog links only.'
            }
          >
            <ShieldCheck size={15} style={{ color: 'var(--folio-success)' }} />
          </div>
        )}
      </div>
    </aside>
  );
};
