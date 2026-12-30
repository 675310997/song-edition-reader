import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Activity, X } from 'lucide-react';
import {
  DEFAULT_CACHE_SETTINGS, DEFAULT_ENABLED_SOURCES, getSourcesForCategory, ONLINE_SEARCH_SOURCES,
  SOURCE_CATEGORIES, SOURCE_META, SOURCES_PRESET_VERSION,
} from '../../shared/constants';
import type { BookSource, SourceHealthResult } from '../../shared/types';
import { t } from '../../shared/i18n';
import { useAppStore } from '../store/useAppStore';

const rule = 'border-[var(--folio-border)]';
const quiet = 'text-[12px] leading-relaxed text-[var(--folio-muted)]';
const field = 'w-full min-w-0 py-2 max-md:py-2.5 max-md:text-[16px] border-b border-[var(--folio-border-strong)] focus:border-[var(--folio-accent)] placeholder:text-[var(--folio-muted)]';
const action = 'shrink-0 py-2 px-4 max-md:min-h-[44px] max-md:px-3 border border-[var(--folio-border-strong)] hover:enabled:border-current hover:enabled:text-[var(--folio-accent)]';

function Switch({ label, testId, checked, onChange }: {
  label: string;
  testId: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button type="button" role="switch" aria-label={label} data-testid={testId} aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="group shrink-0 py-2 max-md:min-w-[44px] max-md:min-h-[44px] max-md:inline-flex max-md:items-center max-md:justify-center">
      <span className="block w-8 h-4 rounded-full p-0.5 bg-[var(--folio-faint)] group-aria-checked:bg-[var(--folio-accent)]">
        <span className="block size-3 bg-[var(--folio-surface)] rounded-full transition-transform group-aria-checked:translate-x-4" />
      </span>
    </button>
  );
}

function formatLatency(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.max(1, Math.round(ms))}ms`;
}

function HealthBadge({ result, zh }: { result?: SourceHealthResult; zh: boolean }) {
  if (!result) return null;
  const styles: Record<SourceHealthResult['state'], { dot: string; text: string; label: string }> = {
    ok: {
      dot: 'bg-[var(--folio-success)]',
      text: 'text-[var(--folio-success)]',
      label: zh ? `正常 ${formatLatency(result.latencyMs)}` : `OK ${formatLatency(result.latencyMs)}`,
    },
    slow: {
      dot: 'bg-[var(--folio-warn)]',
      text: 'text-[var(--folio-warn)]',
      label: zh ? `较慢 ${formatLatency(result.latencyMs)}` : `Slow ${formatLatency(result.latencyMs)}`,
    },
    limited: {
      dot: 'bg-[var(--folio-warn)]',
      text: 'text-[var(--folio-warn)]',
      label: zh ? '受限不可用' : 'Unavailable',
    },
    error: {
      dot: 'bg-[var(--folio-accent)]',
      text: 'text-[var(--folio-accent)]',
      label: zh ? '异常' : 'Error',
    },
  };
  const s = styles[result.state];
  return (
    <span
      title={result.message}
      className={`inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap text-[11px] tabular-nums ${s.text}`}
    >
      <span className={`size-1.5 rounded-full ${s.dot}`} aria-hidden="true" />
      <span>{s.label}</span>
    </span>
  );
}

function OpdsFeeds({ healthMap }: { healthMap: Record<string, SourceHealthResult> }) {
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
      {feeds.map(feed => {
        const health = healthMap[`opds:${feed.name || '自定义 OPDS'}`];
        return (
        <div key={feed.id} className={`flex items-center gap-3 md:gap-5 border-b py-3 ${rule}`}>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="min-w-0 font-folio-serif text-[15px] [overflow-wrap:anywhere]">{feed.name}</p>
              <HealthBadge result={health} zh={zh} />
            </div>
            <p className={`${quiet} truncate`} title={feed.url}>{feed.url}</p>
            {health && (health.state === 'limited' || health.state === 'error') && (
              <p className="text-[11px] mt-0.5 text-[var(--folio-accent)] break-words">{health.message}</p>
            )}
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
        );
      })}
      <form className="mt-3" noValidate onSubmit={e => {
        e.preventDefault();
        if (!testing && name.trim() && address) addFeed();
      }}>
        <div className="grid grid-cols-2 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto_auto] items-end gap-3">
          <input data-testid="opds-name-input" className={`${field} max-md:col-span-2`}
            aria-label={zh ? '名称' : 'Name'} placeholder={zh ? '名称' : 'Name'}
            value={name} onChange={e => setName(e.target.value)} />
          <input type="url" data-testid="opds-url-input" className={`${field} max-md:col-span-2`}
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
  const { settings, updateSettings, checkSourceHealth } = useAppStore();
  const zh = settings.locale === 'zh';
  const enabled = settings.enabledSources ?? DEFAULT_ENABLED_SOURCES;
  const feeds = settings.customOpdsFeeds ?? [];
  const hasOlderPreset = (settings.sourcesPresetVersion ?? 0) < SOURCES_PRESET_VERSION;
  const countLabel = (count: number, total: number) => zh ? `已启用 ${count} / 共 ${total}` : `${count} / ${total} enabled`;
  const sourceCounts = (ids: BookSource[]) => countLabel(ids.filter(id => enabled.includes(id)).length, ids.length);
  const [checking, setChecking] = useState(false);
  const [healthMap, setHealthMap] = useState<Record<string, SourceHealthResult>>({});
  const [healthSummary, setHealthSummary] = useState('');

  async function runHealthCheck() {
    if (checking) return;
    setChecking(true);
    setHealthSummary(zh ? '正在并发探测各书源连通与响应耗时…' : 'Probing book source latency and availability…');
    try {
      const results = await checkSourceHealth([...ONLINE_SEARCH_SOURCES]);
      const next: Record<string, SourceHealthResult> = {};
      let ok = 0; let slow = 0; let limited = 0; let err = 0;
      for (const item of results) {
        const key = item.source === 'opds' ? `opds:${item.label}` : item.source;
        next[key] = item;
        if (item.state === 'ok') ok += 1;
        else if (item.state === 'slow') slow += 1;
        else if (item.state === 'limited') limited += 1;
        else err += 1;
      }
      setHealthMap(next);
      setHealthSummary(zh
        ? `测速完成：正常 ${ok} · 较慢 ${slow} · 受限 ${limited} · 异常 ${err}`
        : `Checked: ${ok} OK · ${slow} slow · ${limited} limited · ${err} error`);
    } catch (e) {
      setHealthSummary(e instanceof Error ? e.message : (zh ? '测速失败，请检查网络连接' : 'Health check failed'));
    } finally {
      setChecking(false);
    }
  }

  function renderSource(id: BookSource) {
    const meta = SOURCE_META[id];
    const name = zh ? meta.nameZh : meta.nameEn;
    const health = healthMap[id];
    return (
      <div key={id} className={`flex items-center justify-between gap-3 md:gap-6 py-3 border-b last:border-0 ${rule}`}>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-folio-serif text-[15px] font-medium">{name}</h3>
            {(zh ? meta.badgeZh : meta.badgeEn) && (
              <span className="shrink-0 whitespace-nowrap text-[11px] px-1.5 py-0.5 border border-[var(--folio-border-strong)] text-[var(--folio-muted)] rounded-[2px]">
                {zh ? meta.badgeZh : meta.badgeEn}
              </span>
            )}
            <HealthBadge result={health} zh={zh} />
          </div>
          <p className={`${quiet} mt-0.5`}>{zh ? meta.descriptionZh : meta.descriptionEn}</p>
          {health && (health.state === 'limited' || health.state === 'error') && (
            <p className="text-[11px] mt-0.5 text-[var(--folio-accent)] break-words">{health.message}</p>
          )}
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
  }

  return (
    <div className="min-w-0 pb-6">
      <div className={`flex items-center flex-wrap justify-between gap-x-3 gap-y-1 mt-3 ${hasOlderPreset ? 'bg-[var(--folio-elevated)] px-3' : ''}`}>
        <span className={quiet}>
          {hasOlderPreset ? (zh ? '推荐书源已更新，已保留你的选择。' : 'New recommendations available. Your selection is unchanged.')
            : (zh ? `推荐开启 ${DEFAULT_ENABLED_SOURCES.length} 个书源` : `${DEFAULT_ENABLED_SOURCES.length} recommended sources`)}
        </span>
        <button type="button" className="folio-link min-h-10" data-testid="restore-recommended-sources-btn"
          onClick={() => void updateSettings({
            enabledSources: [...DEFAULT_ENABLED_SOURCES], sourcesPresetVersion: SOURCES_PRESET_VERSION,
          })}>{zh ? '恢复推荐书源' : 'Restore recommended sources'}</button>
      </div>
      <div className={`flex flex-wrap items-center justify-between gap-3 pt-4 pb-3 border-b ${rule}`}>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-folio-serif text-[var(--folio-ink)]">
            {zh ? `书源连通与测速（共 ${ONLINE_SEARCH_SOURCES.length} 个内置书源）` : `Source Latency & Health (${ONLINE_SEARCH_SOURCES.length} built-in)`}
          </p>
          <p role="status" className={`${quiet} mt-0.5 break-words`}>
            {healthSummary || (zh ? '检测各书源能否连接和响应耗时。' : 'Check availability and response times.')}
          </p>
        </div>
        <button
          type="button"
          data-testid="sources-health-check-btn"
          disabled={checking}
          onClick={() => void runHealthCheck()}
          className={`${action} inline-flex items-center gap-1.5 text-[12px]`}
        >
          <Activity size={13} className={checking ? 'animate-pulse text-[var(--folio-accent)]' : ''} />
          <span>{checking ? (zh ? '测速中…' : 'Probing…') : (Object.keys(healthMap).length ? (zh ? '重新测速' : 'Re-check') : (zh ? '书源测速' : 'Check Health'))}</span>
        </button>
      </div>
      {SOURCE_CATEGORIES.map((category, index) => {
        const custom = category.id === 'custom_opds';
        const primary = getSourcesForCategory(category.id, 'primary');
        const more = getSourcesForCategory(category.id, 'more');
        const counts = custom ? countLabel(feeds.filter(feed => feed.enabled).length, feeds.length)
          : sourceCounts([...primary, ...more]);
        return (
          <details key={category.id} open className={`min-w-0 border-b ${rule}`}>
            <summary className="cursor-pointer py-4 font-folio-serif text-[16px] font-semibold text-[var(--folio-secondary)]">
              <span className="text-[var(--folio-accent)]">{zh ? category.numeral : index + 1}</span>
              {' · '}{zh ? category.labelZh : category.labelEn}
              <span className={`${quiet} inline-block ml-3 font-normal tabular-nums`}>{counts}</span>
            </summary>
            {custom ? <OpdsFeeds healthMap={healthMap} /> : primary.map(renderSource)}
            {more.length > 0 && (
              <details className="mb-2">
                <summary className="cursor-pointer py-3 text-[13px] text-[var(--folio-muted)] hover:text-[var(--folio-accent)]">
                  {zh ? '更多 / 需自配源' : 'More / setup required'}
                  <span className="inline-block tabular-nums">（{sourceCounts(more)}）</span>
                </summary>
                {more.map(renderSource)}
              </details>
            )}
          </details>
        );
      })}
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
      <div role="group" aria-label={label} className={`inline-flex flex-wrap max-w-full border ${rule}`}>
        {options.map(option => (
          <button key={option} className={`min-h-[40px] md:min-h-0 px-3 py-1.5 border-r last:border-0 ${rule} hover:text-[var(--folio-accent)] aria-pressed:bg-[var(--folio-accent-soft)] aria-pressed:text-[var(--folio-accent)]`}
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
    <section className="py-6 md:py-7">
      <h2 className="font-folio-serif text-[17px] md:text-[19px] tabular-nums" aria-live="polite">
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
      <div className="flex flex-wrap justify-end items-center gap-2 md:gap-3 mt-6" aria-busy={busy}>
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
      className={`settings-modal app-no-drag m-auto w-[min(720px,96vw)] max-h-[90vh] overflow-hidden border ${rule} text-[var(--folio-ink)] bg-[var(--folio-surface)] backdrop:bg-[var(--folio-backdrop)] shadow-[var(--folio-shadow-lg)]`}>
      <div className="settings-modal-inner flex flex-col h-[min(680px,89vh)] text-[13px]">
        <header className={`shrink-0 flex items-center gap-4 md:gap-7 mx-4 md:mx-8 pt-2 md:pt-4 border-b ${rule}`}>
          {(['sources', 'cache'] as const).map(id => (
            <button key={id} data-testid={`settings-tab-${id}`} aria-pressed={tab === id}
              className="font-folio-serif tracking-wide font-semibold text-[18px] py-3 border-b-2 border-transparent text-[var(--folio-muted)] hover:text-[var(--folio-ink)] aria-pressed:border-[var(--folio-accent)] aria-pressed:text-[var(--folio-ink)] focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--folio-accent)] focus-visible:outline-offset-2"
              onClick={() => openSettings(id)}>{t(locale, id === 'sources' ? 'sourcesTab' : 'cacheTab')}</button>
          ))}
          <button type="button" className="folio-tool folio-tool-lg ml-auto shrink-0" aria-label={t(locale, 'close')} onClick={closeSettings}><X size={17} /></button>
        </header>
        <div key={tab} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 md:px-8">
          {tab === 'sources' ? <SourceList /> : <CachePanel />}
        </div>
        <footer className={`shrink-0 mx-4 md:mx-8 pb-4 max-md:pb-[calc(12px+env(safe-area-inset-bottom))] ${quiet}`}>
          {error && <p role="alert" className="py-2 text-[var(--folio-danger)]">{error.message}</p>}
          <div className="folio-wusilan" />
          <dl className="grid grid-cols-2 md:flex md:flex-wrap justify-between gap-x-3 gap-y-1.5 md:gap-2 my-2.5 md:my-3">
            {statsList.map(([key, value]) => (
              <div key={key} className="flex items-baseline gap-2">
                <dt>{t(locale, key)}</dt>
                <dd className="font-folio-serif text-[15px] tabular-nums text-[var(--folio-ink-soft)]">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="max-md:hidden">{zh ? '仅聚合公版典籍、开放获取文献与正版书目链接。版权及授权信息见各书详情。'
            : 'Public domain, open access and authorized listings only. See each book for its license.'}</p>
        </footer>
      </div>
    </dialog>
  );
}
