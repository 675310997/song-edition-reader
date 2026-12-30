import React, { useEffect, useRef, useState } from 'react';
import { Copy, Minus, Palette, Search, Square, X } from 'lucide-react';
import { t } from '../../shared/i18n';
import type { ReaderTheme } from '../../shared/types';
import { api, isNativeMobileRuntime } from '../lib/api';
import { useAppStore } from '../store/useAppStore';

export const ALL_READER_THEME_OPTIONS: ReadonlyArray<{
  id: ReaderTheme;
  labelZh: string;
  labelEn: string;
  bg: string;
}> = [
  { id: 'purewhite', labelZh: '纯白', labelEn: 'White', bg: '#FFFFFF' },
  { id: 'paper', labelZh: '宣纸', labelEn: 'Paper', bg: '#F3EEE3' },
  { id: 'warm', labelZh: '暖黄', labelEn: 'Warm', bg: '#F4E8CE' },
  { id: 'sepia', labelZh: '羊皮纸', labelEn: 'Sepia', bg: '#F4ECD8' },
  { id: 'bean', labelZh: '豆沙绿', labelEn: 'Bean', bg: '#DCECD8' },
  { id: 'sage', labelZh: '青瓷绿', labelEn: 'Sage', bg: '#E6ECE4' },
  { id: 'mistblue', labelZh: '浅雾蓝', labelEn: 'Mist', bg: '#DCE6F2' },
  { id: 'oled', labelZh: '纯黑', labelEn: 'OLED', bg: '#000000' },
  { id: 'charcoal', labelZh: '深炭灰', labelEn: 'Charcoal', bg: '#1A1C20' },
  { id: 'softink', labelZh: '柔墨灰', labelEn: 'Soft Ink', bg: '#26282C' },
  { id: 'midnight', labelZh: '墨夜', labelEn: 'Midnight', bg: '#141619' },
];

export function ThemePicker() {
  const { settings, updateSettings } = useAppStore();
  const zh = settings.locale === 'zh';
  return (
    <div className="grid grid-cols-4 gap-x-2 gap-y-3">
      {ALL_READER_THEME_OPTIONS.map(theme => {
        const active = settings.theme === theme.id;
        return (
          <button
            key={theme.id}
            type="button"
            data-testid={`reader-theme-${theme.id}`}
            aria-pressed={active}
            title={zh ? theme.labelZh : theme.labelEn}
            onClick={() => void updateSettings({ theme: theme.id })}
            className="flex flex-col items-center gap-1.5 py-1 rounded-sm cursor-pointer"
          >
            <span
              aria-hidden
              className="block size-8 rounded-full transition-transform"
              style={{
                backgroundColor: theme.bg,
                outline: active ? '2px solid var(--folio-accent)' : '1px solid var(--folio-border-strong)',
                outlineOffset: active ? '3px' : '0px',
                boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.06)',
              }}
            />
            <span className={`text-[11px] leading-none ${active ? 'text-[var(--folio-accent)] font-medium' : 'text-[var(--folio-muted)]'}`}>
              {zh ? theme.labelZh : theme.labelEn}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function WindowControls() {
  const { settings } = useAppStore();
  const zh = settings.locale === 'zh';
  const [maximized, setMaximized] = useState(false);
  const nativeMobile = isNativeMobileRuntime();
  useEffect(() => {
    if (nativeMobile) return;
    const sync = () => void api.windowControl('isMaximized').then(setMaximized).catch(() => {});
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, [nativeMobile]);
  if (nativeMobile) return null;
  return (
    <div className="app-no-drag hidden md:flex h-full shrink-0 ml-2 folio-window">
      <button type="button" aria-label={zh ? '最小化' : 'Minimize'} onClick={() => void api.windowControl('minimize')}><Minus size={15} /></button>
      <button
        type="button"
        aria-label={maximized ? (zh ? '还原窗口' : 'Restore') : (zh ? '最大化' : 'Maximize')}
        onClick={() => void api.windowControl('maximize').then(setMaximized)}
      >
        {maximized ? <Copy size={12} /> : <Square size={12} />}
      </button>
      <button type="button" aria-label={t(settings.locale, 'close')} onClick={() => void api.windowControl('close')}><X size={15} /></button>
    </div>
  );
}

export function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return { ref, open, setOpen };
}

export function TitleBar({ searchInputRef }: { searchInputRef: React.RefObject<HTMLInputElement | null> }) {
  const {
    settings,
    updateSettings,
    shelfSearchQuery,
    setShelfSearchQuery,
    setView,
    hasImportedSources,
    searchScope,
    startCustomSearch,
  } = useAppStore();
  const { ref, open, setOpen } = usePopover();
  const zh = settings.locale === 'zh';
  const customScopeActive = hasImportedSources && searchScope === 'custom';

  return (
    <header className="app-drag min-h-11 md:min-h-0 md:h-11 pt-[env(safe-area-inset-top)] flex shrink-0 items-center justify-between relative z-40 bg-[var(--folio-bg)] border-b border-[var(--folio-border)] px-3 md:px-0">
      <button
        type="button"
        className="app-no-drag flex items-center gap-2.5 md:gap-3 md:ml-5 font-folio-serif text-[15px] font-semibold cursor-pointer"
        onClick={() => setView('bookshelf')}
      >
        <span aria-hidden className="folio-seal size-6"><span className="scale-x-75">书阁</span></span>
        <span>{zh ? '宋韵书阁' : t(settings.locale, 'appName')}</span>
      </button>

      <form
        role="search"
        onSubmit={e => {
          e.preventDefault();
          setView('bookshelf');
          if (customScopeActive) void startCustomSearch(shelfSearchQuery);
        }}
        className="app-no-drag hidden md:flex absolute left-1/2 -translate-x-1/2 w-[36%] max-w-96 items-center gap-2 text-[12px] h-7 px-3 bg-[var(--folio-surface)] border border-[var(--folio-border)] text-[var(--folio-muted)] rounded-full focus-within:border-[var(--folio-accent)] transition-colors"
      >
        <Search size={13} className="shrink-0" />
        <input
          ref={searchInputRef}
          id="titlebar-search-input"
          type="text"
          data-testid="titlebar-search-input"
          enterKeyHint="search"
          value={shelfSearchQuery}
          onChange={e => setShelfSearchQuery(e.target.value)}
          aria-label={zh ? (customScopeActive ? '搜索已导入书源' : '搜索本地书架') : (customScopeActive ? 'Search imported sources' : 'Search local shelf')}
          placeholder={zh ? (customScopeActive ? '搜索已导入书源…' : '搜索本地书架…') : (customScopeActive ? 'Search imported sources…' : 'Search local bookshelf…')}
          className="min-w-0 flex-1 outline-none text-[var(--folio-ink)] placeholder:text-[var(--folio-muted)] bg-transparent"
        />
        {shelfSearchQuery ? (
          <button
            type="button"
            aria-label={zh ? '清空搜索' : 'Clear search'}
            onClick={() => setShelfSearchQuery('')}
            className="text-[var(--folio-muted)] hover:text-[var(--folio-ink)] cursor-pointer"
          >
            <X size={12} />
          </button>
        ) : (
          <kbd className="font-folio-sans text-[10px] text-[var(--folio-faint)]">Ctrl+K</kbd>
        )}
      </form>

      <div className="h-full app-no-drag flex items-center">
        <div ref={ref} className="relative">
          <button
            type="button"
            data-testid="titlebar-appearance-btn"
            className="folio-tool rounded-full"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            aria-label={t(settings.locale, 'appearance')}
          >
            <Palette size={15} />
            <span className="hidden sm:inline">{t(settings.locale, 'appearance')}</span>
          </button>
          {open && (
            <div className="folio-popover absolute top-10 right-0 w-72 rounded-xl">
              <p className="mb-3 text-[12px] font-folio-serif text-[var(--folio-muted)]">{zh ? '外观主题' : 'Theme'}</p>
              <ThemePicker />
              <div className="mt-4 pt-3 border-t border-[var(--folio-border)] flex items-center justify-between text-[13px]">
                <span>{zh ? '界面语言' : 'Language'}</span>
                <button type="button" className="folio-tool" onClick={() => void updateSettings({ locale: zh ? 'en' : 'zh' })}>
                  <span className={zh ? 'text-[var(--folio-accent)] font-semibold' : ''}>中</span>
                  <span className="mx-1 text-[var(--folio-faint)]">/</span>
                  <span className={!zh ? 'text-[var(--folio-accent)] font-semibold' : ''}>EN</span>
                </button>
              </div>
            </div>
          )}
        </div>
        <WindowControls />
      </div>
    </header>
  );
}
