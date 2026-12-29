import React, { useEffect, useState } from 'react';
import { Minus, Search, Square, Copy, X } from 'lucide-react';
import { t } from '../../shared/i18n';
import type { ReaderTheme } from '../../shared/types';
import { api } from '../lib/api';
import { useAppStore } from '../store/useAppStore';

interface TitleBarProps {
  searchInputRef: React.RefObject<HTMLInputElement | null>;
}

const THEME_SWATCHES: Array<{ id: ReaderTheme; bg: string; ring: string; labelZh: string; labelEn: string }> = [
  { id: 'paper', bg: '#FAF8F3', ring: '#8B4513', labelZh: '宣纸白', labelEn: 'Paper' },
  { id: 'sepia', bg: '#EEDDBB', ring: '#7D4E24', labelZh: '古籍黄', labelEn: 'Sepia' },
  { id: 'sage', bg: '#DCE6DA', ring: '#2D6A4F', labelZh: '竹青绿', labelEn: 'Sage' },
  { id: 'midnight', bg: '#1D1F24', ring: '#D4A373', labelZh: '墨韵黑', labelEn: 'Midnight' },
];

export const TitleBar: React.FC<TitleBarProps> = ({ searchInputRef }) => {
  const {
    settings,
    updateSettings,
    searchQuery,
    setSearchQuery,
    startSearch,
    setView,
  } = useAppStore();

  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    void api
      .windowControl('isMaximized')
      .then((max) => setIsMaximized(Boolean(max)))
      .catch(() => {});
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void startSearch(searchQuery);
  };

  const handleWindowAction = async (action: 'minimize' | 'maximize' | 'close') => {
    try {
      const res = await api.windowControl(action);
      if (action === 'maximize') {
        setIsMaximized(Boolean(res));
      }
    } catch {
      // ignore in browser preview
    }
  };

  return (
    <header
      className="h-12 shrink-0 flex items-center justify-between px-3 select-none app-drag relative z-40"
      style={{
        backgroundColor: 'var(--folio-surface)',
        borderBottom: '1px solid var(--folio-border)',
      }}
    >
      {/* Brand mark */}
      <button
        type="button"
        onClick={() => setView('discover')}
        className="app-no-drag flex items-center gap-2.5 pl-1 pr-2 py-1 rounded-md transition-colors hover:bg-[var(--folio-elevated)] cursor-pointer"
        title={`${t(settings.locale, 'appName')} · ${t(settings.locale, 'appSubtitle')}`}
      >
        <div
          className="w-7 h-7 rounded-[6px] flex items-center justify-center shrink-0"
          style={{
            backgroundColor: 'var(--folio-accent)',
            color: 'var(--folio-accent-ink)',
            boxShadow: 'var(--folio-shadow-sm)',
          }}
        >
          {/* Minimal archival open-folio emblem */}
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M4 5.5C4 4.67 4.67 4 5.5 4H10a2 2 0 0 1 2 2v13.5a2 2 0 0 0-2-2H5.5A1.5 1.5 0 0 1 4 16V5.5z" />
            <path d="M20 5.5C20 4.67 19.33 4 18.5 4H14a2 2 0 0 0-2 2v13.5a2 2 0 0 1 2-2h4.5a1.5 1.5 0 0 0 1.5-1.5V5.5z" />
          </svg>
        </div>
        <div className="flex items-baseline gap-1.5 leading-none">
          <span className="font-folio-serif font-semibold text-[14.5px] tracking-wide text-[var(--folio-ink)]">
            {t(settings.locale, 'appName')}
          </span>
          <span className="hidden xl:inline text-[10.5px] tracking-[0.12em] uppercase text-[var(--folio-faint)]">
            {t(settings.locale, 'appSubtitle')}
          </span>
        </div>
      </button>

      {/* Center quick search */}
      <form
        onSubmit={handleSubmit}
        className="app-no-drag flex-1 max-w-md mx-4 relative"
        role="search"
      >
        <Search
          size={14}
          className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          style={{ color: 'var(--folio-faint)' }}
        />
        <input
          ref={searchInputRef}
          data-testid="titlebar-search-input"
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t(settings.locale, 'searchPlaceholder')}
          className="w-full h-8 pl-8 pr-14 rounded-lg text-[12.5px] transition-all"
          style={{
            backgroundColor: 'var(--folio-elevated)',
            color: 'var(--folio-ink)',
            border: '1px solid var(--folio-border)',
          }}
        />
        <kbd
          className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
          style={{
            backgroundColor: 'var(--folio-surface)',
            color: 'var(--folio-muted)',
            border: '1px solid var(--folio-border)',
          }}
        >
          Ctrl+K
        </kbd>
      </form>

      {/* Right controls: themes, locale, window buttons */}
      <div className="app-no-drag flex items-center gap-2">
        {/* 4-dot theme switcher */}
        <div
          className="flex items-center gap-1.5 px-2 py-1 rounded-full"
          style={{
            backgroundColor: 'var(--folio-elevated)',
            border: '1px solid var(--folio-border)',
          }}
          role="group"
          aria-label={settings.locale === 'zh' ? '主题切换' : 'Theme switcher'}
        >
          {THEME_SWATCHES.map((swatch) => {
            const active = settings.theme === swatch.id;
            return (
              <button
                key={swatch.id}
                type="button"
                onClick={() => void updateSettings({ theme: swatch.id })}
                title={settings.locale === 'zh' ? swatch.labelZh : swatch.labelEn}
                aria-label={settings.locale === 'zh' ? swatch.labelZh : swatch.labelEn}
                aria-pressed={active}
                className="w-3.5 h-3.5 rounded-full transition-transform cursor-pointer hover:scale-110"
                style={{
                  backgroundColor: swatch.bg,
                  border: active
                    ? `2px solid ${swatch.ring}`
                    : '1px solid var(--folio-border-strong)',
                  boxShadow: active ? `0 0 0 1.5px var(--folio-surface)` : undefined,
                }}
              />
            );
          })}
        </div>

        {/* Locale toggle */}
        <button
          type="button"
          onClick={() => void updateSettings({ locale: settings.locale === 'zh' ? 'en' : 'zh' })}
          className="h-7 px-2 rounded-md text-[11.5px] font-medium transition-colors cursor-pointer hover:bg-[var(--folio-hover)]"
          style={{
            backgroundColor: 'var(--folio-elevated)',
            color: 'var(--folio-ink-soft)',
            border: '1px solid var(--folio-border)',
          }}
          title={settings.locale === 'zh' ? 'Switch to English' : '切换为中文'}
        >
          {settings.locale === 'zh' ? '中 / EN' : 'EN / 中'}
        </button>

        {/* Divider */}
        <div
          className="w-px h-4 mx-0.5"
          style={{ backgroundColor: 'var(--folio-border)' }}
        />

        {/* Windows window controls */}
        <div className="flex items-center -mr-1">
          <button
            type="button"
            onClick={() => void handleWindowAction('minimize')}
            aria-label={settings.locale === 'zh' ? '最小化' : 'Minimize'}
            className="w-9 h-8 flex items-center justify-center rounded transition-colors cursor-pointer hover:bg-[var(--folio-elevated)] text-[var(--folio-muted)] hover:text-[var(--folio-ink)]"
          >
            <Minus size={14} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            onClick={() => void handleWindowAction('maximize')}
            aria-label={
              isMaximized
                ? settings.locale === 'zh'
                  ? '还原窗口'
                  : 'Restore'
                : settings.locale === 'zh'
                  ? '最大化'
                  : 'Maximize'
            }
            className="w-9 h-8 flex items-center justify-center rounded transition-colors cursor-pointer hover:bg-[var(--folio-elevated)] text-[var(--folio-muted)] hover:text-[var(--folio-ink)]"
          >
            {isMaximized ? <Copy size={11} strokeWidth={1.7} /> : <Square size={11} strokeWidth={1.7} />}
          </button>
          <button
            type="button"
            onClick={() => void handleWindowAction('close')}
            aria-label={settings.locale === 'zh' ? '关闭' : 'Close'}
            className="w-9 h-8 flex items-center justify-center rounded transition-colors cursor-pointer hover:bg-[#C42B1C] text-[var(--folio-muted)] hover:text-white"
          >
            <X size={14} strokeWidth={1.7} />
          </button>
        </div>
      </div>
    </header>
  );
};
