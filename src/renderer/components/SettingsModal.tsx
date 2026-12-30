import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Download, FileUp, Link2, Loader2, RotateCcw, Trash2, X } from 'lucide-react';
import { DEFAULT_CACHE_SETTINGS } from '../../shared/constants';
import {
  MAX_CUSTOM_IMPORT_BYTES,
  mergeCustomSources,
  parseCustomSourceImport,
} from '../../shared/customSourceParser';
import { t } from '../../shared/i18n';
import type {
  CustomOpdsFeed,
  CustomRuleSource,
  CustomSourceImportResult,
  ReaderLayout,
  SourceHealthState,
} from '../../shared/types';
import { useAppStore } from '../store/useAppStore';
import { ThemePicker } from './TitleBar';

const rule = 'border-[var(--folio-border)]';
const quiet = 'text-[12px] leading-relaxed text-[var(--folio-muted)]';
const action = 'shrink-0 py-2 px-4 max-md:min-h-[40px] rounded-full border border-[var(--folio-border-strong)] text-[12px] hover:enabled:border-current hover:enabled:text-[var(--folio-accent)] cursor-pointer transition-colors';

function Switch({ label, testId, checked, onChange }: {
  label: string;
  testId: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      data-testid={testId}
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="group shrink-0 py-1 max-md:min-w-[44px] max-md:min-h-[44px] max-md:inline-flex max-md:items-center max-md:justify-center cursor-pointer"
    >
      <span className="block w-9 h-5 rounded-full p-0.5 bg-[var(--folio-faint)] group-aria-checked:bg-[var(--folio-accent)] transition-colors">
        <span className="block size-4 bg-[var(--folio-surface)] rounded-full transition-transform group-aria-checked:translate-x-4 shadow-xs" />
      </span>
    </button>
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
    <div className={`flex flex-wrap items-center justify-between gap-3 py-4 border-b ${rule}`}>
      <h3 className="font-folio-serif text-[14px] md:text-[15px]">{label}</h3>
      <div role="group" aria-label={label} className={`inline-flex flex-wrap max-w-full rounded-full overflow-hidden border ${rule}`}>
        {options.map(option => (
          <button
            key={option}
            type="button"
            className={`min-h-[36px] px-3 py-1.5 border-r last:border-0 text-[12px] ${rule} hover:text-[var(--folio-accent)] aria-pressed:bg-[var(--folio-accent-soft)] aria-pressed:text-[var(--folio-accent)] cursor-pointer`}
            aria-pressed={option === value}
            onClick={() => onChange(option)}
          >
            {format(option)}
          </button>
        ))}
      </div>
    </div>
  );
}

function GeneralPanel() {
  const {
    settings: { locale, firstLineIndent = true, layout },
    updateSettings,
    importLocalBooks,
    restoreBundledBooks,
  } = useAppStore();
  const zh = locale === 'zh';

  const layoutOptions: Array<{ id: ReaderLayout; labelZh: string; labelEn: string }> = [
    { id: 'scroll', labelZh: '滚动', labelEn: 'Scroll' },
    { id: 'paginated', labelZh: '分页', labelEn: 'Paged' },
    { id: 'vertical', labelZh: '竖排', labelEn: 'Vertical' },
  ];

  return (
    <div className="pt-4 pb-7 md:py-5 md:pb-8 space-y-1 min-w-0">
      <div className={`flex items-center justify-between gap-3 py-4 border-b ${rule}`}>
        <div className="min-w-0">
          <h3 className="font-folio-serif text-[15px] font-medium text-[var(--folio-ink)]">{zh ? '导入本地书籍' : 'Import Local Books'}</h3>
          <p className={`${quiet} mt-0.5`}>{zh ? '支持 EPUB / PDF / TXT / MD，也可直接拖入窗口' : 'EPUB / PDF / TXT / MD — or drop files into the window'}</p>
        </div>
        <button
          type="button"
          data-testid="settings-import-btn"
          onClick={() => void importLocalBooks()}
          className={`${action} text-[var(--folio-accent)] inline-flex items-center gap-1.5`}
        >
          <Download size={13} />{zh ? '导入书籍' : 'Import'}
        </button>
      </div>

      <div className={`flex items-center justify-between gap-3 py-4 border-b ${rule}`}>
        <div className="min-w-0">
          <h3 className="font-folio-serif text-[15px] font-medium text-[var(--folio-ink)]">{zh ? '内置公版示例书' : 'Built-in Classics'}</h3>
          <p className={`${quiet} mt-0.5`}>{zh ? '红楼梦（节选）、宋词名篇选、Walden (Selected Chapters)' : 'Hongloumeng, Song Ci anthology, and Walden selections'}</p>
        </div>
        <button
          type="button"
          data-testid="restore-samples-btn"
          onClick={() => void restoreBundledBooks()}
          className={`${action} inline-flex items-center gap-1.5`}
        >
          <RotateCcw size={13} />{zh ? '恢复内置示例书' : 'Restore samples'}
        </button>
      </div>

      <div className={`py-5 border-b ${rule}`}>
        <h3 className="font-folio-serif text-[15px] font-medium mb-3 text-[var(--folio-ink)]">{zh ? '外观主题' : 'Appearance Theme'}</h3>
        <ThemePicker />
      </div>

      <div className={`flex items-center justify-between gap-3 py-4 border-b ${rule}`}>
        <h3 className="font-folio-serif text-[15px] font-medium text-[var(--folio-ink)]">{zh ? '界面语言' : 'Interface Language'}</h3>
        <div className={`inline-flex rounded-full overflow-hidden border ${rule}`}>
          {(['zh', 'en'] as const).map(loc => (
            <button
              key={loc}
              type="button"
              aria-pressed={locale === loc}
              onClick={() => void updateSettings({ locale: loc })}
              className={`h-8 px-3.5 text-[12px] cursor-pointer ${locale === loc ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent)] font-medium' : 'text-[var(--folio-muted)]'}`}
            >
              {loc === 'zh' ? '中' : 'EN'}
            </button>
          ))}
        </div>
      </div>

      <div className="pt-3">
        <h3 className="font-folio-serif text-[15px] font-semibold text-[var(--folio-ink)] mb-1">{zh ? '默认排版' : 'Default Typography'}</h3>
        <div className={`flex items-center justify-between gap-4 py-3 border-b ${rule}`}>
          <div>
            <p className="text-[14px] font-folio-serif">{zh ? '首行缩进' : 'First-line indent'}</p>
            <p className={`${quiet} mt-0.5`}>{zh ? '中文段落默认缩进 2em' : 'Indent Chinese paragraphs by 2em'}</p>
          </div>
          <Switch
            label={zh ? '首行缩进' : 'First-line indent'}
            testId="settings-indent-switch"
            checked={firstLineIndent}
            onChange={next => void updateSettings({ firstLineIndent: next })}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 py-4">
          <p className="text-[14px] font-folio-serif">{zh ? '默认布局' : 'Default Layout'}</p>
          <div className={`inline-flex rounded-full overflow-hidden border ${rule}`}>
            {layoutOptions.map(opt => (
              <button
                key={opt.id}
                type="button"
                data-testid={`settings-layout-${opt.id}`}
                aria-pressed={layout === opt.id}
                onClick={() => void updateSettings({ layout: opt.id, layoutUserSelected: true })}
                className={`h-8 px-3.5 text-[12px] cursor-pointer ${layout === opt.id ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent)] font-medium' : 'text-[var(--folio-muted)]'}`}
              >
                {zh ? opt.labelZh : opt.labelEn}
              </button>
            ))}
          </div>
        </div>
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
  const memoryLabel = zh ? '仅内存模式' : t(locale, 'memoryOnlyMode');

  useEffect(() => { void refreshCacheStats(); }, [refreshCacheStats]);

  async function clean(actionFn: () => Promise<void>) {
    setBusy(true);
    try {
      await actionFn();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="pt-5 pb-8 md:py-6 min-w-0">
      <h2 className="font-folio-serif text-[16px] md:text-[18px] tabular-nums text-[var(--folio-ink)]" aria-live="polite">
        {zh ? `临时缓存 ${size} MB / 上限 ${cache.maxSizeMb} MB · ${count} 册`
          : `${size} MB cached / ${cache.maxSizeMb} MB limit · ${count} volumes`}
      </h2>
      <progress className="block w-full h-[3px] mt-4" aria-label={zh ? '存储与缓存' : 'Cache'}
        max={cache.maxSizeMb} value={Math.min(used ?? 0, cache.maxSizeMb)} />
      <p className={`${quiet} mt-3 mb-1`}>
        {zh ? '超过容量上限时，仅按 LRU 清理最久未读的临时缓存文件。' : 'Only least-recently-used temporary cache entries are evicted when limits are exceeded.'}
      </p>
      <p className="rounded-xl bg-[var(--folio-accent-soft)] text-[var(--folio-accent)] text-[12px] leading-relaxed px-3.5 py-2.5 mt-3 flex items-start gap-2">
        <BookOpen size={14} className="shrink-0 mt-0.5" />
        <span>{zh
          ? '本地导入的书籍与内置示例书永久保存在本机，绝不会因过期清理或清空缓存而被移除。'
          : 'Locally imported books and built-in sample books are never evicted by TTL/LRU cleanup.'}</span>
      </p>

      <Segments label={zh ? '自动过期时长' : 'Auto-expire TTL'} options={[1, 3, 7, 14, 30]} value={cache.ttlDays}
        format={n => zh ? `${n} 天` : `${n} ${n === 1 ? 'day' : 'days'}`}
        onChange={ttlDays => void updateSettings({ cache: { ttlDays } })} />
      <Segments label={zh ? '容量上限' : 'Size Limit'} options={[100, 300, 500, 1024]} value={cache.maxSizeMb}
        format={n => n === 1024 ? '1 GB' : `${n} MB`}
        onChange={maxSizeMb => void updateSettings({ cache: { maxSizeMb } })} />
      <div className={`flex items-center justify-between gap-4 py-4 border-b ${rule}`}>
        <div className="min-w-0">
          <h3 className="font-folio-serif text-[15px]">{memoryLabel}</h3>
          <p className={`${quiet} mt-1`}>{zh ? '开启后临时缓存仅驻留内存，退出即清，本机书籍不受影响'
            : 'Temporary cache stays in memory until exit. Local books are unaffected.'}</p>
        </div>
        <Switch label={memoryLabel} testId="cache-memory-only-toggle" checked={cache.memoryOnly}
          onChange={memoryOnly => void updateSettings({ cache: { memoryOnly } })} />
      </div>
      <div className="flex flex-wrap justify-end items-center gap-2.5 mt-5" aria-busy={busy}>
        <button type="button" data-testid="cache-cleanup-btn" className={action} disabled={busy} onClick={() => void clean(runCacheCleanup)}>
          {zh ? '立即清理过期' : 'Clean expired'}
        </button>
        <button type="button" data-testid="cache-clear-btn" className={`${action} text-[var(--folio-accent)]`}
          disabled={busy} onClick={() => void clean(clearCache)}>{zh ? '一键清空缓存' : t(locale, 'clearCache')}</button>
      </div>
    </section>
  );
}

type ImportMode = 'url' | 'file' | 'paste';

interface PreviewRow {
  key: string;
  kind: 'opds' | 'rule';
  id: string;
  name: string;
  host: string;
  group?: string;
}

interface ManagedRow {
  kind: 'opds' | 'rule';
  key: string;
  id: string;
  name: string;
  url: string;
  group?: string;
  enabled: boolean;
  rule?: CustomRuleSource;
}

interface HealthEntry {
  state: SourceHealthState;
  latencyMs: number;
  message?: string;
}

function hostnameOf(raw: string): string {
  try {
    return new URL(raw).hostname || raw;
  } catch {
    return raw;
  }
}

function HealthBadge({ entry, loading, zh }: { entry?: HealthEntry; loading?: boolean; zh: boolean }) {
  if (loading) {
    return (
      <span className="inline-flex items-center gap-1 h-5.5 px-2 rounded-full text-[10.5px] bg-[var(--folio-elevated)] text-[var(--folio-muted)] whitespace-nowrap">
        <Loader2 size={10} className="animate-spin" />{zh ? '测速中' : 'Testing'}
      </span>
    );
  }
  if (!entry) {
    return (
      <span className="inline-flex items-center h-5.5 px-2 rounded-full text-[10.5px] text-[var(--folio-faint)] border border-dashed border-[var(--folio-border)] whitespace-nowrap">
        {zh ? '未测速' : 'Untested'}
      </span>
    );
  }
  const label = entry.state === 'ok'
    ? (zh ? '正常' : 'OK')
    : entry.state === 'slow'
      ? (zh ? '较慢' : 'Slow')
      : entry.state === 'limited'
        ? (zh ? '受限不可用' : 'Limited')
        : (zh ? '异常' : 'Error');
  const tone = entry.state === 'ok'
    ? 'text-[var(--folio-success)] bg-[var(--folio-success-soft)]'
    : entry.state === 'slow'
      ? 'text-[var(--folio-warn)] bg-[var(--folio-warn-soft)]'
      : entry.state === 'limited'
        ? 'text-[var(--folio-muted)] bg-[var(--folio-elevated)]'
        : 'text-[var(--folio-danger)] bg-[var(--folio-danger-soft)]';
  return (
    <span
      title={entry.message}
      className={`inline-flex items-center gap-1 h-5.5 px-2 rounded-full text-[10.5px] tabular-nums whitespace-nowrap ${tone}`}
    >
      <span>{label}</span>
      <span className="opacity-80">· {Math.round(entry.latencyMs)}ms</span>
    </span>
  );
}

function CustomSourcesPanel() {
  const {
    settings,
    updateSettings,
    addToast,
    opdsTestFeed,
    testCustomRule,
    fetchCustomSourceUrl,
    pickCustomSourceJsonFile,
    checkCustomSourcesHealth,
  } = useAppStore();
  const zh = settings.locale === 'zh';
  const opdsFeeds = useMemo(() => settings.customOpdsFeeds ?? [], [settings.customOpdsFeeds]);
  const ruleSources = useMemo(() => settings.customRuleSources ?? [], [settings.customRuleSources]);

  const [importMode, setImportMode] = useState<ImportMode>('url');
  const [urlInput, setUrlInput] = useState('');
  const [urlBusy, setUrlBusy] = useState(false);
  const [fileBusy, setFileBusy] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [preview, setPreview] = useState<CustomSourceImportResult | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [importGroup, setImportGroup] = useState('');
  const [overwriteSameName, setOverwriteSameName] = useState(true);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [healthMap, setHealthMap] = useState<Record<string, HealthEntry>>({});
  const [testingKeys, setTestingKeys] = useState<Set<string>>(new Set());
  const [batchChecking, setBatchChecking] = useState(false);
  const [editingGroupKey, setEditingGroupKey] = useState<string | null>(null);
  const [groupDraft, setGroupDraft] = useState('');
  const skipGroupBlurSaveRef = useRef(false);

  const applyPreview = (result: CustomSourceImportResult) => {
    const next: CustomSourceImportResult = {
      opdsFeeds: result.opdsFeeds ?? [],
      ruleSources: result.ruleSources ?? [],
      errors: result.errors ?? [],
    };
    setPreview(next);
    setSelectedKeys(new Set([
      ...next.opdsFeeds.map(f => `o:${f.id}`),
      ...next.ruleSources.map(r => `r:${r.id}`),
    ]));
  };

  const previewRows = useMemo<PreviewRow[]>(() => {
    if (!preview) return [];
    return [
      ...preview.opdsFeeds.map(f => ({
        key: `o:${f.id}`, kind: 'opds' as const, id: f.id, name: f.name, host: hostnameOf(f.url), group: f.group,
      })),
      ...preview.ruleSources.map(r => ({
        key: `r:${r.id}`, kind: 'rule' as const, id: r.id, name: r.name, host: hostnameOf(r.baseUrl), group: r.group,
      })),
    ];
  }, [preview]);
  const showPreview = Boolean(preview && (previewRows.length > 0 || preview.errors.length > 0));
  const selectedCount = previewRows.filter(r => selectedKeys.has(r.key)).length;
  const allSelected = previewRows.length > 0 && selectedCount === previewRows.length;
  const someSelected = selectedCount > 0;

  const togglePreviewKey = (key: string) => {
    setSelectedKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  async function handleFetchUrl() {
    const url = urlInput.trim();
    if (!url || urlBusy) return;
    setUrlBusy(true);
    try {
      applyPreview(await fetchCustomSourceUrl(url));
    } catch (err) {
      applyPreview({ opdsFeeds: [], ruleSources: [], errors: [err instanceof Error ? err.message : String(err)] });
    } finally {
      setUrlBusy(false);
    }
  }

  async function handlePickFile() {
    if (fileBusy) return;
    setFileBusy(true);
    try {
      const picked = await pickCustomSourceJsonFile();
      if (picked) applyPreview(parseCustomSourceImport(picked.content));
    } catch (err) {
      applyPreview({ opdsFeeds: [], ruleSources: [], errors: [err instanceof Error ? err.message : String(err)] });
    } finally {
      setFileBusy(false);
    }
  }

  async function handleDirectFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    if (file.size > MAX_CUSTOM_IMPORT_BYTES) {
      applyPreview({ opdsFeeds: [], ruleSources: [], errors: ['导入文件超过 2 MB 上限'] });
      return;
    }
    try {
      applyPreview(parseCustomSourceImport(await file.text()));
    } catch (err) {
      applyPreview({ opdsFeeds: [], ruleSources: [], errors: [err instanceof Error ? err.message : String(err)] });
    }
  }

  async function handleClipboard() {
    try {
      if (!navigator.clipboard?.readText) throw new Error('unavailable');
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        addToast(zh ? '剪贴板为空，请手动粘贴书源内容' : 'Clipboard is empty', 'info');
        return;
      }
      setPasteText(text);
      addToast(zh ? '已读取剪贴板，可点击「解析并预览」' : 'Clipboard loaded', 'info');
    } catch {
      addToast(zh ? '无法读取剪贴板，请手动粘贴到输入框中' : 'Cannot read clipboard — paste manually', 'info');
    }
  }

  async function handleConfirmImport() {
    if (!preview || selectedCount === 0 || confirmBusy) return;
    setConfirmBusy(true);
    try {
      const merged = mergeCustomSources(
        opdsFeeds,
        ruleSources,
        preview.opdsFeeds.filter(f => selectedKeys.has(`o:${f.id}`)),
        preview.ruleSources.filter(r => selectedKeys.has(`r:${r.id}`)),
        { overwriteSameName, defaultGroup: importGroup.trim() || undefined },
      );
      await updateSettings({ customOpdsFeeds: merged.opdsFeeds, customRuleSources: merged.ruleSources });
      addToast(`新增 ${merged.added} · 覆盖 ${merged.updated} · 跳过 ${merged.skipped}`, 'success');
      setPreview(null);
      setSelectedKeys(new Set());
      setPasteText('');
      setUrlInput('');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setConfirmBusy(false);
    }
  }

  const managedRows = useMemo<ManagedRow[]>(() => [
    ...opdsFeeds.map(f => ({
      kind: 'opds' as const, key: `opds:${f.id}`, id: f.id, name: f.name, url: f.url, group: f.group, enabled: f.enabled,
    })),
    ...ruleSources.map(r => ({
      kind: 'rule' as const, key: `custom_rule:${r.id}`, id: r.id, name: r.name, url: r.baseUrl, group: r.group, enabled: r.enabled, rule: r,
    })),
  ], [opdsFeeds, ruleSources]);

  const groupNames = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const row of managedRows) {
      const g = row.group?.trim();
      if (g && !seen.has(g)) { seen.add(g); out.push(g); }
    }
    return out;
  }, [managedRows]);

  const showGroupPills = groupNames.length >= 2;
  const groupPillValues = useMemo(() => {
    const vals: Array<string | null> = [null, ...groupNames];
    if (managedRows.some(r => !r.group?.trim())) vals.push('');
    return vals;
  }, [groupNames, managedRows]);
  const effectiveGroupFilter = groupFilter !== null && (!showGroupPills || !groupPillValues.includes(groupFilter))
    ? null
    : groupFilter;

  const visibleRows = useMemo(() => (
    effectiveGroupFilter === null
      ? managedRows
      : managedRows.filter(r => (r.group?.trim() || '') === effectiveGroupFilter)
  ), [managedRows, effectiveGroupFilter]);

  const groupedSections = useMemo(() => {
    const map = new Map<string, ManagedRow[]>();
    for (const row of visibleRows) {
      const g = row.group?.trim() || '';
      const list = map.get(g);
      if (list) list.push(row); else map.set(g, [row]);
    }
    return Array.from(map.entries());
  }, [visibleRows]);

  const toggleEnabled = (row: ManagedRow, enabled: boolean) => {
    if (row.kind === 'opds') {
      void updateSettings({ customOpdsFeeds: opdsFeeds.map(f => f.id === row.id ? { ...f, enabled } : f) });
    } else {
      void updateSettings({ customRuleSources: ruleSources.map(r => r.id === row.id ? { ...r, enabled } : r) });
    }
  };

  const deleteRow = (row: ManagedRow) => {
    if (row.kind === 'opds') {
      void updateSettings({ customOpdsFeeds: opdsFeeds.filter(f => f.id !== row.id) });
    } else {
      void updateSettings({ customRuleSources: ruleSources.filter(r => r.id !== row.id) });
    }
  };

  const saveGroup = (row: ManagedRow) => {
    const trimmed = groupDraft.trim().slice(0, 64);
    const nextGroup = trimmed || undefined;
    setEditingGroupKey(null);
    if ((row.group || undefined) === nextGroup) return;
    if (row.kind === 'opds') {
      void updateSettings({ customOpdsFeeds: opdsFeeds.map(f => f.id === row.id ? { ...f, group: nextGroup } : f) });
    } else {
      void updateSettings({ customRuleSources: ruleSources.map(r => r.id === row.id ? { ...r, group: nextGroup } : r) });
    }
  };

  const testSingle = async (row: ManagedRow) => {
    if (testingKeys.has(row.key)) return;
    setTestingKeys(prev => new Set(prev).add(row.key));
    try {
      if (row.kind === 'opds') {
        const res = await opdsTestFeed(row.url);
        setHealthMap(prev => ({
          ...prev,
          [row.key]: res.ok
            ? { state: res.latencyMs > 4500 ? 'slow' : 'ok', latencyMs: res.latencyMs, message: res.version ? `OPDS ${res.version}` : 'OPDS' }
            : { state: 'error', latencyMs: res.latencyMs, message: res.error },
        }));
      } else if (row.rule) {
        const res = await testCustomRule(row.rule);
        setHealthMap(prev => ({
          ...prev,
          [row.key]: res.ok
            ? { state: res.latencyMs > 4500 ? 'slow' : 'ok', latencyMs: res.latencyMs, message: res.itemCount != null ? `${res.itemCount} items` : 'OK' }
            : { state: 'error', latencyMs: res.latencyMs, message: res.error },
        }));
      }
    } catch (err) {
      setHealthMap(prev => ({
        ...prev,
        [row.key]: { state: 'error', latencyMs: 0, message: err instanceof Error ? err.message : String(err) },
      }));
    } finally {
      setTestingKeys(prev => {
        const next = new Set(prev);
        next.delete(row.key);
        return next;
      });
    }
  };

  const runBatchCheck = async () => {
    if (batchChecking) return;
    setBatchChecking(true);
    try {
      const results = await checkCustomSourcesHealth();
      if (!results.length) {
        addToast(zh ? '没有可校验的已启用书源（预览模式不发起网络请求）' : 'No enabled custom sources to check', 'info');
        return;
      }
      const next: Record<string, HealthEntry> = {};
      for (const item of results) {
        const legacyId = (item as { id?: string }).id;
        const key = item.sourceKey ?? (item.source === 'opds'
          ? `opds:${legacyId ?? ''}`
          : item.source === 'custom_rule'
            ? `custom_rule:${legacyId ?? ''}`
            : String(item.source));
        next[key] = { state: item.state, latencyMs: item.latencyMs, message: item.message };
      }
      setHealthMap(prev => ({ ...prev, ...next }));
      const okCount = results.filter(r => r.state === 'ok').length;
      addToast(zh ? `测速校验完成：${okCount} 正常 / 共 ${results.length} 个` : `Checked ${results.length} sources`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBatchChecking(false);
    }
  };

  const renderRow = (row: ManagedRow) => {
    const isEditingGroup = editingGroupKey === row.key;
    return (
      <div
        key={row.key}
        data-testid={`custom-source-row-${row.id}`}
        data-source-kind={row.kind}
        className={`min-w-0 rounded-lg border ${rule} bg-[var(--folio-bg)] px-3 py-2.5 space-y-1.5 ${row.enabled ? '' : 'opacity-75'}`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <h4 className="min-w-0 flex-1 truncate font-folio-serif text-[14px] font-semibold text-[var(--folio-ink)]" title={row.name}>
            {row.name}
          </h4>
          <span className="shrink-0 inline-flex items-center h-5 px-1.5 rounded text-[10px] tracking-wide border border-[var(--folio-border-strong)] bg-[var(--folio-surface)] text-[var(--folio-muted)]">
            {row.kind === 'opds' ? 'OPDS' : 'JSON'}
          </span>
          <Switch
            label={row.name}
            testId={row.kind === 'opds' ? `opds-toggle-${row.id}` : `rule-toggle-${row.id}`}
            checked={row.enabled}
            onChange={next => toggleEnabled(row, next)}
          />
        </div>
        <p className="w-full truncate text-[11px] text-[var(--folio-muted)] leading-tight" title={row.url}>{row.url}</p>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 pt-0.5 min-w-0">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <HealthBadge entry={healthMap[row.key]} loading={testingKeys.has(row.key)} zh={zh} />
            {isEditingGroup ? (
              <input
                type="text"
                autoFocus
                value={groupDraft}
                maxLength={64}
                data-testid={`custom-group-input-${row.id}`}
                aria-label={zh ? '编辑分组' : 'Edit group'}
                onChange={e => setGroupDraft(e.target.value)}
                onBlur={() => {
                  if (skipGroupBlurSaveRef.current) { skipGroupBlurSaveRef.current = false; return; }
                  saveGroup(row);
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    skipGroupBlurSaveRef.current = true;
                    setEditingGroupKey(null);
                  }
                }}
                placeholder={zh ? '分组名' : 'Group'}
                className="w-24 h-6 px-2 rounded-full text-[11px] bg-[var(--folio-surface)] border border-[var(--folio-accent)] outline-none text-[var(--folio-ink)]"
              />
            ) : (
              <button
                type="button"
                data-testid={`custom-group-btn-${row.id}`}
                title={zh ? '点击修改分组' : 'Edit group'}
                onClick={() => { setEditingGroupKey(row.key); setGroupDraft(row.group ?? ''); }}
                className="max-w-[120px] truncate h-5.5 px-2 rounded-full text-[10.5px] border border-dashed border-[var(--folio-border-strong)] text-[var(--folio-muted)] hover:text-[var(--folio-accent)] hover:border-[var(--folio-accent)] cursor-pointer"
              >
                {row.group?.trim() || (zh ? '+ 分组' : '+ Group')}
              </button>
            )}
          </div>
          <div className="flex items-center gap-1 ml-auto shrink-0">
            <button
              type="button"
              data-testid={`custom-test-${row.id}`}
              disabled={testingKeys.has(row.key) || batchChecking}
              onClick={() => void testSingle(row)}
              className="h-7 px-2.5 rounded-full text-[11px] text-[var(--folio-ink-soft)] hover:text-[var(--folio-accent)] hover:bg-[var(--folio-accent-soft)] disabled:opacity-40 cursor-pointer transition-colors"
            >
              {zh ? '测速' : 'Test'}
            </button>
            <button
              type="button"
              data-testid={`custom-delete-${row.id}`}
              aria-label={`${zh ? '删除' : 'Delete'} ${row.name}`}
              onClick={() => deleteRow(row)}
              className="h-7 px-2 rounded-full text-[11px] text-[var(--folio-muted)] hover:text-[var(--folio-danger)] hover:bg-[var(--folio-danger-soft)] inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <Trash2 size={11} />{zh ? '删除' : 'Delete'}
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="pt-4 pb-7 md:py-5 md:pb-8 space-y-4 min-w-0" data-testid="custom-sources-panel">
      <p className="text-[11.5px] leading-relaxed text-[var(--folio-muted)] break-words">
        {zh
          ? '仅提供通用格式解析，不内置任何第三方书源，用户自行导入的外部书源由用户自担合规责任。'
          : 'Generic format parsing only — no third-party sources are bundled. Imported sources are the user\'s responsibility.'}
      </p>

      {/* Legado-style 3-way import */}
      <section className="min-w-0 rounded-xl border border-[var(--folio-border)] bg-[var(--folio-bg)] p-3 space-y-3">
        <div role="group" aria-label={zh ? '导入方式' : 'Import method'} className={`grid grid-cols-3 rounded-full border ${rule} bg-[var(--folio-surface)] p-0.5`}>
          {([
            { id: 'url', labelZh: '网络导入', labelEn: 'URL', icon: Link2 },
            { id: 'file', labelZh: '本地文件', labelEn: 'File', icon: FileUp },
            { id: 'paste', labelZh: '粘贴 JSON', labelEn: 'Paste JSON', icon: BookOpen },
          ] as const).map(item => {
            const Icon = item.icon;
            const active = importMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`custom-import-tab-${item.id}`}
                aria-pressed={active}
                onClick={() => setImportMode(item.id)}
                className={`h-8 rounded-full text-[12px] font-folio-serif inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                  active ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent)] font-medium' : 'text-[var(--folio-muted)] hover:text-[var(--folio-ink)]'
                }`}
              >
                <Icon size={12} className="shrink-0" />{zh ? item.labelZh : item.labelEn}
              </button>
            );
          })}
        </div>

        {importMode === 'url' && (
          <div className="space-y-2.5 min-w-0">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 min-w-0">
              <input
                type="text"
                data-testid="custom-url-input"
                value={urlInput}
                onChange={e => setUrlInput(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void handleFetchUrl(); } }}
                placeholder={zh ? '输入 .json 规则链接或 OPDS 1.2 / 2.0 地址' : 'Enter .json rule URL or OPDS 1.2 / 2.0 URL'}
                aria-label={zh ? '书源链接' : 'Source URL'}
                className="w-full min-w-0 flex-1 h-9 rounded-full bg-[var(--folio-surface)] border border-[var(--folio-border-strong)] focus:border-[var(--folio-accent)] outline-none px-3.5 text-[12px] max-md:text-[16px] text-[var(--folio-ink)] placeholder:text-[var(--folio-muted)]"
              />
              <button
                type="button"
                data-testid="custom-url-fetch-btn"
                disabled={urlBusy || !urlInput.trim()}
                onClick={() => void handleFetchUrl()}
                className="shrink-0 h-9 px-4 rounded-full text-[12px] font-medium bg-[var(--folio-accent)] text-[var(--folio-accent-ink)] hover:bg-[var(--folio-accent-hover)] disabled:opacity-45 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                {urlBusy && <Loader2 size={12} className="animate-spin" />}{zh ? '获取并预览' : 'Fetch & Preview'}
              </button>
            </div>
            <p className={`${quiet} text-[11px]`}>{zh ? '自动识别 JSON 规则（含规则数组）或标准 OPDS 目录，单个导入不超过 2 MB。' : 'Detects JSON rules (single or array) and standard OPDS feeds, up to 2 MB.'}</p>
          </div>
        )}

        {importMode === 'file' && (
          <div className="space-y-2.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="custom-file-pick-btn"
                disabled={fileBusy}
                onClick={() => void handlePickFile()}
                className="h-9 px-4 rounded-full text-[12px] font-medium border border-[var(--folio-accent)] text-[var(--folio-accent)] hover:bg-[var(--folio-accent-soft)] inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-45"
              >
                {fileBusy ? <Loader2 size={12} className="animate-spin" /> : <FileUp size={12} />}{zh ? '选择 .json 文件' : 'Choose .json file'}
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-9 px-3 rounded-full text-[12px] text-[var(--folio-muted)] hover:text-[var(--folio-accent)] cursor-pointer"
              >
                {zh ? '手动浏览' : 'Browse'}
              </button>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json,text/plain"
              data-testid="custom-json-file-input"
              className="hidden"
              onChange={e => void handleDirectFile(e)}
            />
            <p className={`${quiet} text-[11px]`}>{zh ? '支持本机通用规则 JSON、规则数组或 OPDS JSON 文件（≤ 2 MB）。' : 'Local rule JSON, rule arrays, or OPDS JSON up to 2 MB.'}</p>
          </div>
        )}

        {importMode === 'paste' && (
          <div className="space-y-2.5 min-w-0">
            <textarea
              data-testid="custom-json-textarea"
              rows={4}
              value={pasteText}
              onChange={e => setPasteText(e.target.value)}
              placeholder={zh ? '粘贴 OPDS 地址、通用 JSON 规则或规则数组' : 'Paste an OPDS URL, JSON rule, or array of rules'}
              aria-label={zh ? '粘贴书源内容' : 'Paste source JSON'}
              className="w-full max-w-full min-w-0 resize-none rounded-lg bg-[var(--folio-surface)] border border-[var(--folio-border-strong)] focus:border-[var(--folio-accent)] outline-none p-2.5 font-mono text-[12px] leading-relaxed text-[var(--folio-ink)] placeholder:text-[var(--folio-muted)] placeholder:font-sans break-all"
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                data-testid="custom-paste-clipboard-btn"
                onClick={() => void handleClipboard()}
                className={`h-8 px-3 rounded-full text-[12px] border ${rule} text-[var(--folio-muted)] hover:text-[var(--folio-ink)] cursor-pointer`}
              >
                {zh ? '读取剪贴板' : 'Read clipboard'}
              </button>
              <button
                type="button"
                data-testid="custom-json-parse-btn"
                onClick={() => applyPreview(parseCustomSourceImport(pasteText))}
                className="h-8 px-4 rounded-full text-[12px] font-medium bg-[var(--folio-accent)] text-[var(--folio-accent-ink)] hover:bg-[var(--folio-accent-hover)] cursor-pointer transition-colors"
              >
                {zh ? '解析并预览' : 'Parse & Preview'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Import preview panel */}
      {showPreview && preview && (
        <section data-testid="custom-import-preview" className="min-w-0 rounded-xl border border-[var(--folio-border-strong)] bg-[var(--folio-bg)] p-3 space-y-3">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <label className="inline-flex items-center gap-2 text-[12.5px] font-folio-serif font-semibold text-[var(--folio-ink)] cursor-pointer">
              <input
                type="checkbox"
                data-testid="custom-import-select-all"
                checked={allSelected}
                ref={el => { if (el) el.indeterminate = !allSelected && someSelected; }}
                onChange={e => {
                  setSelectedKeys(e.target.checked ? new Set(previewRows.map(r => r.key)) : new Set());
                }}
                className="size-3.5 accent-[#B5322A]"
              />
              <span>{zh ? '导入预览' : 'Import Preview'}</span>
            </label>
            <span className="text-[11px] text-[var(--folio-muted)] tabular-nums">
              {zh ? `已选 ${selectedCount} / ${previewRows.length} 项` : `${selectedCount} / ${previewRows.length} selected`}
            </span>
          </div>

          {previewRows.length > 0 && (
            <ul className="max-h-44 overflow-y-auto overscroll-contain space-y-1.5 pr-0.5 min-w-0">
              {previewRows.map(item => (
                <li key={item.key} className={`flex items-center gap-1.5 min-w-0 overflow-hidden rounded-md px-2 py-1.5 border ${rule} bg-[var(--folio-surface)]`}>
                  <input
                    type="checkbox"
                    data-testid="custom-import-item-checkbox"
                    data-source-id={item.id}
                    checked={selectedKeys.has(item.key)}
                    onChange={() => togglePreviewKey(item.key)}
                    aria-label={item.name}
                    className="custom-import-item-checkbox size-3.5 shrink-0 accent-[#B5322A]"
                  />
                  <span className="min-w-0 flex-1 truncate font-folio-serif text-[12px] text-[var(--folio-ink)]" title={item.name}>{item.name}</span>
                  <span className="shrink-0 inline-flex items-center px-1 h-4.5 rounded text-[9.5px] border border-[var(--folio-border)] text-[var(--folio-muted)]">
                    {item.kind === 'opds' ? 'OPDS' : 'JSON'}
                  </span>
                  <span className="min-w-0 max-w-[76px] shrink truncate text-[10px] text-[var(--folio-muted)]" title={item.host}>{item.host}</span>
                  {(item.group || importGroup.trim()) && (
                    <span className="min-w-0 max-w-[56px] shrink truncate text-[10px] text-[var(--folio-faint)]" title={item.group || importGroup.trim()}>{item.group || importGroup.trim()}</span>
                  )}
                </li>
              ))}
            </ul>
          )}

          {previewRows.length > 0 && (
            <div className="space-y-2 min-w-0">
              <input
                type="text"
                data-testid="custom-import-group-input"
                value={importGroup}
                maxLength={64}
                onChange={e => setImportGroup(e.target.value)}
                placeholder={zh ? '统一分组（可选）' : 'Group name (optional)'}
                aria-label={zh ? '统一分组（可选）' : 'Group name (optional)'}
                className="w-full min-w-0 h-8.5 rounded-full bg-[var(--folio-surface)] border border-[var(--folio-border-strong)] focus:border-[var(--folio-accent)] outline-none px-3.5 text-[12px] text-[var(--folio-ink)] placeholder:text-[var(--folio-muted)]"
              />
              <label className="inline-flex items-center gap-2 text-[12px] text-[var(--folio-ink-soft)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  data-testid="custom-import-overwrite"
                  checked={overwriteSameName}
                  onChange={e => setOverwriteSameName(e.target.checked)}
                  className="size-3.5 accent-[#B5322A]"
                />
                <span>{zh ? '覆盖同名书源' : 'Overwrite sources with the same name'}</span>
              </label>
            </div>
          )}

          {preview.errors.length > 0 && (
            <ul data-testid="custom-import-errors" className="max-h-24 overflow-y-auto space-y-1 rounded-lg bg-[var(--folio-warn-soft)] text-[var(--folio-warn)] text-[11px] leading-relaxed px-2.5 py-2">
              {preview.errors.map((err, idx) => (
                <li key={`${idx}-${err}`} className="break-words">{err}</li>
              ))}
            </ul>
          )}

          <div className="flex items-center justify-end gap-2 pt-0.5">
            <button
              type="button"
              data-testid="custom-import-cancel-btn"
              onClick={() => { setPreview(null); setSelectedKeys(new Set()); }}
              className={`h-8.5 px-3.5 rounded-full text-[12px] border ${rule} text-[var(--folio-muted)] hover:text-[var(--folio-ink)] cursor-pointer`}
            >
              {zh ? '取消' : 'Cancel'}
            </button>
            <button
              type="button"
              data-testid="custom-import-confirm-btn"
              disabled={selectedCount === 0 || confirmBusy}
              onClick={() => void handleConfirmImport()}
              className="h-8.5 px-4 rounded-full text-[12px] font-medium bg-[#B5322A] text-[#FAF7F0] hover:bg-[#98271F] disabled:opacity-45 shadow-xs cursor-pointer transition-colors"
            >
              {zh ? `确认导入（已选 ${selectedCount} 项）` : `Import (${selectedCount})`}
            </button>
          </div>
        </section>
      )}

      {/* Managed custom sources — strictly user-imported OPDS / JSON rules */}
      <section className="min-w-0 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <h3 className="font-folio-serif text-[14px] font-semibold text-[var(--folio-ink)]">
            {zh ? '已导入书源' : 'Imported Sources'}
            {managedRows.length > 0 && <span className="ml-2 text-[11px] font-normal text-[var(--folio-muted)] tabular-nums">{managedRows.length}</span>}
          </h3>
          {managedRows.length > 0 && (
            <button
              type="button"
              data-testid="custom-sources-batch-check-btn"
              disabled={batchChecking}
              onClick={() => void runBatchCheck()}
              className="h-8 px-3 rounded-full text-[11.5px] border border-[var(--folio-border-strong)] text-[var(--folio-ink-soft)] hover:border-[var(--folio-accent)] hover:text-[var(--folio-accent)] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              {batchChecking && <Loader2 size={11} className="animate-spin" />}
              {batchChecking ? (zh ? '校验中…' : 'Checking…') : (zh ? '一键测速校验' : 'Check all')}
            </button>
          )}
        </div>

        {managedRows.length === 0 ? (
          <div data-testid="custom-sources-empty" className={`rounded-xl border border-dashed ${rule} px-4 py-7 text-center`}>
            <p className="font-folio-serif text-[13px] leading-relaxed text-[var(--folio-muted)]">
              {zh
                ? '尚未导入自定义书源。支持标准 OPDS 1.2/2.0 与通用声明式 JSON 规则。'
                : 'No custom sources imported yet. Supports standard OPDS 1.2/2.0 and declarative JSON rules.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3 min-w-0">
            {showGroupPills && (
              <div data-testid="custom-group-pills" className="flex flex-wrap items-center gap-1.5 min-w-0">
                {groupPillValues.map(val => {
                  const active = effectiveGroupFilter === val;
                  const label = val === null ? (zh ? '全部' : 'All') : val === '' ? (zh ? '未分组' : 'Ungrouped') : val;
                  return (
                    <button
                      key={val === null ? '__all__' : val || '__ungrouped__'}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setGroupFilter(val)}
                      className={`max-w-full truncate h-7 px-2.5 rounded-full text-[11px] border cursor-pointer transition-colors ${
                        active
                          ? 'bg-[var(--folio-accent-soft)] border-[var(--folio-accent)] text-[var(--folio-accent)] font-medium'
                          : 'bg-[var(--folio-surface)] border-[var(--folio-border)] text-[var(--folio-muted)] hover:text-[var(--folio-ink)]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}

            {groupedSections.map(([groupKey, rows]) => (
              <div key={groupKey || '__ungrouped__'} className="space-y-2 min-w-0">
                {showGroupPills && (
                  <h4 className="text-[11px] font-folio-serif text-[var(--folio-muted)] tracking-wide pt-1">
                    {groupKey || (zh ? '未分组' : 'Ungrouped')} · {rows.length}
                  </h4>
                )}
                {rows.map(renderRow)}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export function SettingsModal() {
  const {
    settingsModalTab: tab,
    openSettings,
    closeSettings,
    stats,
    library,
    annotations,
    settings: { locale },
    toasts,
  } = useAppStore();
  const dialog = useRef<HTMLDialogElement>(null);
  const zh = locale === 'zh';
  const statsList = [
    { key: 'streak', label: zh ? '连续阅读' : 'Streak', value: `${stats.streakDays}${zh ? '天' : 'd'}` },
    { key: 'minutes', label: zh ? '累计阅读' : 'Time read', value: `${Math.round(stats.totalMinutesRead)}${zh ? '分钟' : 'min'}` },
    { key: 'books', label: zh ? '书架藏书' : 'Books', value: library.length },
    { key: 'notes', label: zh ? '笔记摘录' : 'Notes', value: annotations.length || stats.totalAnnotations },
  ];
  const error = toasts.find(toast => toast.tone === 'error');

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    return () => {
      if (element.open) element.close();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      data-testid="settings-modal"
      aria-label={zh ? '设置' : 'Settings'}
      onCancel={e => {
        e.preventDefault();
        if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
        closeSettings();
      }}
      onClick={e => { if (e.target === e.currentTarget) closeSettings(); }}
      className={`settings-modal app-no-drag m-auto p-0 w-[min(680px,94vw)] max-h-[90vh] overflow-hidden rounded-xl border ${rule} text-[var(--folio-ink)] bg-[var(--folio-surface)] backdrop:bg-[var(--folio-backdrop)] shadow-[var(--folio-shadow-lg)]`}
    >
      <div className="settings-modal-inner flex flex-col h-[min(640px,88vh)] text-[13px]">
        <header className={`shrink-0 flex items-center gap-3.5 md:gap-7 mx-4 md:mx-7 pt-1 md:pt-2 border-b ${rule} min-w-0`}>
          {(['general', 'custom_sources', 'cache'] as const).map(id => (
            <button
              key={id}
              type="button"
              data-testid={`settings-tab-${id}`}
              aria-pressed={tab === id}
              className="shrink-0 whitespace-nowrap font-folio-serif tracking-wide font-semibold text-[14.5px] md:text-[17px] py-3 md:py-3.5 border-b-2 border-transparent focus:outline-none text-[var(--folio-muted)] hover:text-[var(--folio-ink)] aria-pressed:border-[var(--folio-accent)] aria-pressed:text-[var(--folio-ink)] cursor-pointer"
              onClick={() => openSettings(id)}
            >
              {id === 'general'
                ? (zh ? '阅读与导入' : 'Reading & Import')
                : id === 'custom_sources'
                  ? (zh ? '自定义书源' : 'Custom Sources')
                  : (zh ? '存储与缓存' : 'Storage & Cache')}
            </button>
          ))}
          <button
            type="button"
            aria-label={t(locale, 'close')}
            onClick={closeSettings}
            className="ml-auto shrink-0 size-9 rounded-full inline-flex items-center justify-center text-[var(--folio-muted)] hover:bg-[var(--folio-hover)] hover:text-[var(--folio-ink)] cursor-pointer"
          >
            <X size={17} />
          </button>
        </header>
        <div key={tab} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 md:px-7">
          {tab === 'cache' ? <CachePanel /> : tab === 'custom_sources' ? <CustomSourcesPanel /> : <GeneralPanel />}
        </div>
        <footer className={`shrink-0 mx-4 md:mx-7 pt-2.5 pb-3.5 max-md:pb-[calc(12px+env(safe-area-inset-bottom))] ${quiet}`}>
          {error && <p role="alert" className="py-1.5 text-[var(--folio-danger)]">{error.message}</p>}
          <div className="folio-wusilan mb-2.5" />
          <dl className="grid grid-cols-2 sm:flex sm:flex-wrap justify-between gap-x-4 gap-y-1.5 md:gap-3 mb-2">
            {statsList.map(item => (
              <div key={item.key} className="flex items-baseline gap-2">
                <dt>{item.label}</dt>
                <dd className="font-folio-serif text-[14px] tabular-nums text-[var(--folio-ink-soft)]">{item.value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-[11.5px] text-[var(--folio-faint)]">
            {zh ? '纯本地离线阅读，所有书籍与笔记仅保存在本机。' : 'Purely local offline reading — all books and notes stay on this device.'}
          </p>
        </footer>
      </div>
    </dialog>
  );
}
