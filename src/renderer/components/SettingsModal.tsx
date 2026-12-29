import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  DEFAULT_CACHE_SETTINGS, DEFAULT_ENABLED_SOURCES, ONLINE_SEARCH_SOURCES, SOURCE_CATEGORIES, SOURCE_META,
} from '../../shared/constants';
import { t } from '../../shared/i18n';
import { useAppStore } from '../store/useAppStore';

const rule = 'border-[var(--folio-border)]';
const quiet = 'text-[12px] leading-relaxed text-[var(--folio-muted)]';
const field = 'w-full min-w-0 py-2 border-b border-[var(--folio-border-strong)] focus:border-[var(--folio-accent)] placeholder:text-[var(--folio-muted)]';
const action = 'shrink-0 py-2 px-4 border border-[var(--folio-border-strong)] hover:enabled:border-current hover:enabled:text-[var(--folio-accent)]';

function Switch({ label, testId, checked, onChange }: {
  label: string;
  testId: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button type="button" role="switch" aria-label={label} data-testid={testId} aria-checked={checked}
      onClick={() => onChange(!checked)} className="group shrink-0 py-2">
      <span className="block w-8 h-4 rounded-full p-0.5 bg-[var(--folio-faint)] group-aria-checked:bg-[var(--folio-accent)]">
        <span className="block size-3 bg-[var(--folio-surface)] rounded-full transition-transform group-aria-checked:translate-x-4" />
      </span>
    </button>
  );
}

function OpdsFeeds() {
  const { settings: { locale, customOpdsFeeds: feeds = [] }, updateSettings, opdsTestFeed } = useAppStore();
  const zh = locale === 'zh';
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState('');
  const address = url.trim();
  const invalid = zh ? '请填写有效的 HTTP 或 HTTPS 地址。' : 'Enter a valid HTTP or HTTPS address.';
  const failure = zh ? '连接失败，请检查地址或网络。' : 'Connection failed. Check the address or network.';

  function validAddress() {
    try {
      const parsed = new URL(address);
      return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password;
    } catch {
      return false;
    }
  }

  async function test() {
    if (!validAddress()) return setFeedback(invalid);
    setTesting(true);
    setFeedback(zh ? '正在连接…' : 'Connecting…');
    try {
      const result = await opdsTestFeed(address);
      setFeedback(result.ok
        ? `✓ OPDS ${result.version} · ${result.bookCount ?? 0} ${zh ? '本书' : 'books'} · ${Math.round(result.latencyMs)}ms`
        : result.error || failure);
    } catch {
      setFeedback(failure);
    } finally {
      setTesting(false);
    }
  }

  function addFeed() {
    if (!validAddress()) return setFeedback(invalid);
    if (feeds.some(feed => feed.url === address)) {
      return setFeedback(zh ? '此地址已添加。' : 'This feed is already listed.');
    }
    const id = crypto.randomUUID?.() ?? `opds-${Date.now()}`;
    const feed = { id, name: name.trim(), url: address, enabled: true };
    void updateSettings({ customOpdsFeeds: [...feeds, feed] });
    setName('');
    setUrl('');
    setFeedback('');
  }

  return (
    <>
      {feeds.map(feed => (
        <div key={feed.id} className={`flex items-center gap-5 border-b py-3 ${rule}`}>
          <div className="flex-1 min-w-0">
            <p className="font-folio-serif text-[15px] break-words">{feed.name}</p>
            <p className={`${quiet} truncate`} title={feed.url}>{feed.url}</p>
          </div>
          <button className="folio-link" aria-label={`${t(locale, 'delete')} ${feed.name}`}
            onClick={() => void updateSettings({ customOpdsFeeds: feeds.filter(item => item.id !== feed.id) })}>
            {zh ? '移除' : 'Remove'}
          </button>
          <Switch label={feed.name} testId={`opds-toggle-${feed.id}`} checked={feed.enabled}
            onChange={enabled => void updateSettings({
              customOpdsFeeds: feeds.map(item => item.id === feed.id ? { ...item, enabled } : item),
            })} />
        </div>
      ))}
      <form className="mt-3" noValidate onSubmit={e => {
        e.preventDefault();
        if (!testing && name.trim() && address) addFeed();
      }}>
        <div className="flex items-end gap-3 flex-wrap">
          <input data-testid="opds-name-input" className={`${field} flex-[1_1_90px]`}
            aria-label={zh ? '名称' : 'Name'} placeholder={zh ? '名称' : 'Name'}
            value={name} onChange={e => setName(e.target.value)} />
          <input type="url" data-testid="opds-url-input" className={`${field} flex-[3_1_210px]`}
            aria-label={zh ? 'OPDS 1.2 / 2.0 地址' : 'OPDS 1.2 / 2.0 URL'} placeholder={zh ? 'OPDS 1.2 / 2.0 地址' : 'OPDS 1.2 / 2.0 URL'}
            value={url} readOnly={testing} onChange={e => { setUrl(e.target.value); setFeedback(''); }} />
          <button type="button" className={action} data-testid="opds-test-btn" disabled={!address || testing}
            onClick={() => void test()}>{t(locale, 'testConnection')}</button>
          <button type="submit" data-testid="opds-add-btn" disabled={!name.trim() || !address || testing}
            className={`${action} text-[var(--folio-accent)]`}>{zh ? '添加' : 'Add'}</button>
        </div>
        <p role="status" className="mt-2 min-h-5 text-[12px] break-words text-[var(--folio-secondary)]">{feedback}</p>
      </form>
    </>
  );
}

function SourceList() {
  const { settings, updateSettings } = useAppStore();
  const zh = settings.locale === 'zh';
  const enabled = settings.enabledSources ?? DEFAULT_ENABLED_SOURCES;
  return (
    <div className="pb-6">
      {SOURCE_CATEGORIES.map((category, index) => (
        <section key={category.id} className="pt-6">
          <h2 className={`font-folio-serif text-[17px] font-semibold pb-2 border-b text-[var(--folio-secondary)] ${rule}`}>
            <span className="text-[var(--folio-accent)]">{zh ? category.numeral : index + 1}</span>
            {' · '}{zh ? category.labelZh : category.labelEn}
          </h2>
          {category.id === 'custom_opds' ? <OpdsFeeds /> : ONLINE_SEARCH_SOURCES
            .filter(id => SOURCE_META[id].category === category.id)
            .map(id => {
              const meta = SOURCE_META[id];
              const name = zh ? meta.nameZh : meta.nameEn;
              return (
                <div key={id} className={`flex items-center justify-between gap-6 py-3 border-b last:border-0 ${rule}`}>
                  <div className="flex-1 min-w-0">
                    <h3 className="font-folio-serif text-[15px] font-medium">{name}</h3>
                    <p className={`${quiet} mt-0.5`}>{zh ? meta.descriptionZh : meta.descriptionEn}</p>
                    {id === 'google_books' && (
                      <input type="password" autoComplete="off" aria-label="Google Books API Key"
                        className={`${field} max-w-sm mt-1`} placeholder={zh ? '可选：填写个人 Google Books API Key' : 'Optional Google Books API Key'}
                        defaultValue={settings.googleBooksApiKey ?? ''}
                        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                        onBlur={e => {
                          const value = e.target.value.trim();
                          if (value !== settings.googleBooksApiKey) void updateSettings({ googleBooksApiKey: value });
                        }} />
                    )}
                  </div>
                  <Switch label={name} testId={`source-toggle-${id}`} checked={enabled.includes(id)}
                    onChange={checked => void updateSettings({
                      enabledSources: checked ? [...enabled, id] : enabled.filter(source => source !== id),
                    })} />
                </div>
              );
            })}
        </section>
      ))}
    </div>
  );
}

function Segments({ label, options, value, format, onChange }: {
  label: string;
  options: number[];
  value: number;
  format: (item: number) => string;
  onChange: (item: number) => void;
}) {
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 py-5 border-b ${rule}`}>
      <h3 className="font-folio-serif text-[16px]">{label}</h3>
      <div role="group" aria-label={label} className={`inline-flex flex-wrap border ${rule}`}>
        {options.map(option => (
          <button key={option} className={`px-3 py-1.5 border-r last:border-0 ${rule} hover:text-[var(--folio-accent)] aria-pressed:bg-[var(--folio-accent-soft)] aria-pressed:text-[var(--folio-accent)]`}
            aria-pressed={option === value} onClick={() => onChange(option)}>
            {format(option)}
          </button>
        ))}
      </div>
    </div>
  );
}

function CachePanel() {
  const { settings, updateSettings, cacheStats, refreshCacheStats, clearCache, runCacheCleanup } = useAppStore();
  const { locale, cache = DEFAULT_CACHE_SETTINGS } = settings;
  const zh = locale === 'zh';
  const [busy, setBusy] = useState(false);
  const used = cacheStats ? cacheStats.totalBytes / 1024 ** 2 : null;
  const size = used === null ? '—' : used > 0 && used < 0.1 ? '<0.1' : Number(used.toFixed(1));
  const count = cacheStats?.bookCount ?? '—';
  const memoryLabel = t(locale, 'memoryOnlyMode');

  useEffect(() => { void refreshCacheStats(); }, [refreshCacheStats]);

  async function clean(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="py-7">
      <h2 className="font-folio-serif text-[19px] tabular-nums" aria-live="polite">
        {zh ? `已用 ${size} MB / 上限 ${cache.maxSizeMb} MB · ${count} 册`
          : `${size} MB used / ${cache.maxSizeMb} MB limit · ${count} books`}
      </h2>
      <progress className="block w-full h-[2px] mt-4" aria-label={t(locale, 'cacheTab')}
        max={cache.maxSizeMb} value={Math.min(used ?? 0, cache.maxSizeMb)} />
      <p className={`${quiet} mt-3 mb-2`}>{zh ? '超过容量上限时，优先清理最久未读的书籍。'
        : 'When space runs out, the least recently read books are removed first.'}</p>
      <Segments label={t(locale, 'cacheRetention')} options={[1, 3, 7, 14, 30]} value={cache.ttlDays}
        format={n => zh ? `${n} 天` : `${n} ${n === 1 ? 'day' : 'days'}`}
        onChange={ttlDays => void updateSettings({ cache: { ttlDays } })} />
      <Segments label={t(locale, 'cacheCap')} options={[100, 300, 500, 1024]} value={cache.maxSizeMb}
        format={n => n === 1024 ? '1 GB' : `${n} MB`}
        onChange={maxSizeMb => void updateSettings({ cache: { maxSizeMb } })} />
      <div className={`flex items-center justify-between gap-4 py-5 border-b ${rule}`}>
        <div>
          <h3 className="font-folio-serif text-[16px]">{memoryLabel}</h3>
          <p className={`${quiet} mt-1`}>{zh ? '开启后在线书籍仅保存在内存，退出即清，本地导入书不受影响'
            : 'Online books stay in memory until you quit. Local imports are unaffected.'}</p>
        </div>
        <Switch label={memoryLabel} testId="cache-memory-only-toggle" checked={cache.memoryOnly}
          onChange={memoryOnly => void updateSettings({ cache: { memoryOnly } })} />
      </div>
      <div className="flex justify-end items-center gap-3 mt-6" aria-busy={busy}>
        <button className={action} disabled={busy} onClick={() => void clean(runCacheCleanup)}>
          {zh ? '立即清理过期' : 'Remove expired books'}
        </button>
        <button data-testid="cache-clear-btn" className={`${action} text-[var(--folio-accent)]`}
          disabled={busy} onClick={() => void clean(clearCache)}>{t(locale, 'clearCache')}</button>
      </div>
    </section>
  );
}

export function SettingsModal() {
  const { settingsModalTab: tab, openSettings, closeSettings, stats, settings: { locale }, toasts } = useAppStore();
  const dialog = useRef<HTMLDialogElement>(null);
  const zh = locale === 'zh';
  const statsList = [
    ['readingStreak', stats.streakDays + t(locale, 'daysUnit')],
    ['minutesRead', Math.round(stats.totalMinutesRead) + t(locale, 'minutesUnit')],
    ['booksCount', stats.totalBooks],
    ['notesCount', stats.totalAnnotations],
  ] as const;
  const error = toasts.find(toast => toast.tone === 'error');

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog ref={dialog} data-testid="settings-modal" aria-label={t(locale, 'settings')}
      onCancel={e => {
        e.preventDefault();
        if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
        closeSettings();
      }}
      onClick={e => { if (e.target === e.currentTarget) closeSettings(); }}
      className={`app-no-drag m-auto w-[min(720px,94vw)] max-h-[90vh] overflow-hidden border ${rule} text-[var(--folio-ink)] bg-[var(--folio-surface)] backdrop:bg-[var(--folio-backdrop)] shadow-[var(--folio-shadow-lg)]`}>
      <div className="flex flex-col h-[min(680px,89vh)] text-[13px]">
        <header className={`flex items-center gap-7 mx-8 pt-4 border-b ${rule}`}>
          {(['sources', 'cache'] as const).map(id => (
            <button key={id} data-testid={`settings-tab-${id}`} aria-pressed={tab === id}
              className="font-folio-serif tracking-wide font-semibold text-[18px] py-3 border-b-2 border-transparent text-[var(--folio-muted)] hover:text-[var(--folio-ink)] aria-pressed:border-[var(--folio-accent)] aria-pressed:text-[var(--folio-ink)]"
              onClick={() => openSettings(id)}>{t(locale, id === 'sources' ? 'sourcesTab' : 'cacheTab')}</button>
          ))}
          <button className="folio-tool ml-auto" aria-label={t(locale, 'close')} onClick={closeSettings}><X size={17} /></button>
        </header>
        <div key={tab} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-8">
          {tab === 'sources' ? <SourceList /> : <CachePanel />}
        </div>
        <footer className={`mx-8 pb-4 ${quiet}`}>
          {error && <p role="alert" className="py-2 text-[var(--folio-danger)]">{error.message}</p>}
          <div className="folio-wusilan" />
          <dl className="flex flex-wrap justify-between gap-2 my-3">
            {statsList.map(([key, value]) => (
              <div key={key} className="flex items-baseline gap-2">
                <dt>{t(locale, key)}</dt>
                <dd className="font-folio-serif text-[15px] tabular-nums text-[var(--folio-ink-soft)]">{value}</dd>
              </div>
            ))}
          </dl>
          <p>{zh ? '仅聚合公版典籍、开放获取文献与正版书目链接。版权及授权信息见各书详情。'
            : 'Public domain, open access and authorized listings only. See each book for its license.'}</p>
        </footer>
      </div>
    </dialog>
  );
}
