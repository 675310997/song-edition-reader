import React, { useEffect, useRef, useState } from 'react';
import { Copy, Minus, Palette, Search, Square, X } from 'lucide-react';
import { t } from '../../shared/i18n';
import { READER_THEMES } from '../../shared/constants';
import { api, isNativeMobileRuntime } from '../lib/api';
import { useAppStore } from '../store/useAppStore';

export function ThemePicker() {
  const { settings, updateSettings } = useAppStore();
  const zh = settings.locale === 'zh';
  return (
    <div className="grid grid-cols-4 gap-x-2 gap-y-3">
      {READER_THEMES.map(theme => {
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
    <div className="app-no-drag hidden md:flex h-full shrink-0 ml-3 folio-window">
      <button aria-label={zh ? '最小化' : 'Minimize'} onClick={() => void api.windowControl('minimize')}><Minus size={15} /></button>
      <button aria-label={maximized ? (zh ? '还原窗口' : 'Restore') : (zh ? '最大化' : 'Maximize')}
        onClick={() => void api.windowControl('maximize').then(setMaximized)}>
        {maximized ? <Copy size={12} /> : <Square size={12} />}
      </button>
      <button aria-label={t(settings.locale, 'close')} onClick={() => void api.windowControl('close')}><X size={15} /></button>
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
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return { ref, open, setOpen };
}

export function TitleBar({ searchInputRef }: { searchInputRef: React.RefObject<HTMLInputElement | null> }) {
  const { settings, updateSettings, searchQuery, setSearchQuery, startSearch, view, setView } = useAppStore();
  const { ref, open, setOpen } = usePopover();
  const zh = settings.locale === 'zh';
  return (
    <header className="app-drag min-h-11 md:min-h-0 md:h-9 pt-[env(safe-area-inset-top)] flex shrink-0 items-center justify-between relative z-40 border-b border-[var(--folio-border)] px-3 md:px-0">
      <button className="app-no-drag flex items-center gap-2.5 md:gap-3 md:ml-5 font-folio-serif text-[15px] font-semibold"
        onClick={() => setView('discover')}>
        <span aria-hidden className="folio-seal size-6"><span className="scale-x-75">寰宇</span></span>
        {t(settings.locale, 'appName')}
      </button>
      {view !== 'search' && (
        <form role="search" onSubmit={e => { e.preventDefault(); void startSearch(searchQuery); }}
          className="app-no-drag hidden md:flex absolute left-1/2 -translate-x-1/2 w-[36%] max-w-96 items-center gap-2 text-[12px] h-6 px-2 bg-[var(--folio-elevated)] text-[var(--folio-muted)] rounded-xs focus-within:shadow-[inset_0_-1px_var(--folio-accent)]">
          <Search size={13} />
          <input ref={searchInputRef} data-testid="titlebar-search-input" value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)} aria-label={t(settings.locale, 'navSearch')}
            placeholder={zh ? '书名、作者或关键词' : 'Title, author or keyword'}
            className="min-w-0 flex-1 outline-none text-[var(--folio-ink)] placeholder:text-[var(--folio-muted)]" />
          <kbd className="font-folio-sans">Ctrl+K</kbd>
        </form>
      )}
      <div className="h-full app-no-drag flex items-center">
        <span className="md:hidden flex items-center">
          <button type="button" data-testid="open-browse-btn" className="folio-tool"
            onClick={() => setView('browse')} aria-current={view === 'browse' ? 'page' : undefined}>
            {zh ? '分类' : 'Browse'}
          </button>
        </span>
        <div ref={ref} className="relative">
          <button className="folio-tool" onClick={() => setOpen(!open)} aria-expanded={open}>
            <Palette size={14} />{t(settings.locale, 'appearance')}
          </button>
          {open && (
            <div className="folio-popover absolute top-9 right-0 w-72">
              <ThemePicker />
              <div className="mt-4 flex items-center justify-between text-[13px]">
                <span>{zh ? '界面语言' : 'Language'}</span>
                <button className="folio-tool" onClick={() => void updateSettings({ locale: zh ? 'en' : 'zh' })}>
                  <span className={zh ? 'text-[var(--folio-accent)]' : ''}>中</span> /
                  <span className={!zh ? 'text-[var(--folio-accent)]' : ''}>EN</span>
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
