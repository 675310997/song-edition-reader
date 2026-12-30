import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_CACHE_SETTINGS, DEFAULT_ENABLED_SOURCES, DEFAULT_READER_SETTINGS, isLegacyDefaultSources,
  ONLINE_SEARCH_SOURCES, SOURCES_PRESET_VERSION, VALID_PAGE_ANIMATIONS, VALID_READER_THEMES,
} from '../../shared/constants';
import { updateEntryMetadata, withMissingBundledBooks } from '../../shared/bundledBooks';
import type { BookAnnotation, BookRecord, CacheSettings, LibraryEntry, ReaderSettings, ReadingProgress, ReadingStats, UpdateBookMetaInput } from '../../shared/types';
import { isAllowedExternalUrl } from '../net/httpClient';
import { createCustomSourceStore, type CustomSources } from './customSourceStore';
import { isAllowedSourceTemplate, validateCustomRuleSource } from '../../shared/customSourceParser';
import type { SaveAnnotationInput } from '../../shared/ipc';

export function hashBookId(bookId: string) {
  return createHash('sha256').update(bookId).digest('hex').slice(0, 32);
}
type SettingsPatch = Omit<Partial<ReaderSettings>, 'cache'> & { cache?: Partial<CacheSettings> };
const nonempty = (v: unknown) => typeof v === 'string' && !!v.trim() && !v.includes('\0');
const inRange = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
export function validSetting(key: string, value: unknown): boolean {
  switch (key) {
    case 'enabledSources':
      return Array.isArray(value) && value.every(s => s === 'opds' || s === 'custom_rule' || ONLINE_SEARCH_SOURCES.includes(s));
    case 'customOpdsFeeds':
      return Array.isArray(value) && value.every(feed => feed && nonempty(feed.id) && nonempty(feed.name) &&
        typeof feed.enabled === 'boolean' && isAllowedExternalUrl(feed.url) && isAllowedSourceTemplate(feed.url) &&
        (feed.group === undefined || (typeof feed.group === 'string' && feed.group.trim().length <= 64 && !feed.group.includes('\0'))));
    case 'customRuleSources':
      return Array.isArray(value) && value.every(rule => validateCustomRuleSource(rule).ok);
    case 'googleBooksApiKey':
      return typeof value === 'string' && !value.includes('\0');
    case 'cache':
      return !!value && typeof value === 'object' && !Array.isArray(value) && Object.entries(value).every(([k, v]) => {
        if (k === 'memoryOnly') return typeof v === 'boolean';
        if (!Number.isFinite(v)) return false;
        if (k === 'ttlDays') return v >= 1 && v <= 365;
        return k === 'maxSizeMb' && v >= 20 && v <= 5120;
      });
    case 'theme': return typeof value === 'string' && (VALID_READER_THEMES as readonly string[]).includes(value);
    case 'sourcesPresetVersion': return Number.isInteger(value) && inRange(value, 0, 100);
    case 'layoutUserSelected':
    case 'firstLineIndent': return typeof value === 'boolean';
    case 'pageMargin': return inRange(value, 8, 64);
    case 'brightness': return inRange(value, 30, 100);
    case 'warmth': return inRange(value, 0, 60);
    case 'pageAnimation': return typeof value === 'string' && (VALID_PAGE_ANIMATIONS as readonly string[]).includes(value);
    case 'autoReadSpeed': return inRange(value, 10, 200);
    case 'font': return typeof value === 'string' && ['serif', 'sans', 'kai', 'mono'].includes(value);
    case 'locale': return value === 'zh' || value === 'en';
    case 'layout': return value === 'scroll' || value === 'paginated' || value === 'vertical';
    default: return Object.hasOwn(DEFAULT_READER_SETTINGS, key) && typeof value === 'number' &&
      Number.isFinite(value) && value >= 0 && value <= 5000;
  }
}
function splitSettings({ customOpdsFeeds, customRuleSources, ...light }: SettingsPatch) {
  const sources: Partial<CustomSources> = {};
  if (customOpdsFeeds !== undefined) sources.customOpdsFeeds = customOpdsFeeds;
  if (customRuleSources !== undefined) sources.customRuleSources = customRuleSources;
  return { sources: Object.keys(sources).length ? sources : undefined, light };
}
function validateSources(sources: CustomSources) {
  return validSetting('customOpdsFeeds', sources.customOpdsFeeds) && validSetting('customRuleSources', sources.customRuleSources);
}
function partitionLegacySources(legacy: Partial<CustomSources>) {
  const accepted: CustomSources = { customOpdsFeeds: [], customRuleSources: [] };
  const rejected: CustomSources = { customOpdsFeeds: [], customRuleSources: [] };
  function partition<T>(key: keyof CustomSources, entries: T[] = [], valid: T[], invalid: T[]) {
    if (!Array.isArray(entries)) throw new Error('旧版书源列表格式错误');
    for (const entry of entries) {
      (validSetting(key, [entry]) ? valid : invalid).push(entry);
    }
  }
  partition('customOpdsFeeds', legacy.customOpdsFeeds, accepted.customOpdsFeeds, rejected.customOpdsFeeds);
  partition('customRuleSources', legacy.customRuleSources, accepted.customRuleSources, rejected.customRuleSources);
  return { accepted, rejected };
}
function mergeSettings(base: ReaderSettings, patch: SettingsPatch): ReaderSettings {
  return structuredClone({
    ...base, ...patch, cache: { ...DEFAULT_CACHE_SETTINGS, ...base.cache, ...patch.cache },
  });
}
export function formatAnnotationsMarkdown(notes: BookAnnotation[]) {
  return ['# 寰宇书阁 · 阅读摘录', ...notes.map(n => [
    '## ' + n.bookTitle + (n.bookAuthor ? ' · ' + n.bookAuthor : ''),
    '### ' + n.chapterTitle, n.quote.replace(/^/gm, '> '), n.note, n.createdAt,
  ].filter(Boolean).join('\n\n'))].join('\n\n') + '\n';
}
interface State {
  library: LibraryEntry[];
  bundledSeeded?: boolean;
  customSourcesMigrated?: boolean;
  annotations: BookAnnotation[];
  settings: ReaderSettings;
  minutes: number;
  dates: string[];
}
function day(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}
export function createLibraryStore(userDataDir: string) {
  mkdirSync(userDataDir, { recursive: true });
  const file = path.join(userDataDir, 'folio-state.json');
  const sourceStore = createCustomSourceStore(userDataDir, validateSources);
  let loadError = sourceStore.loadError;
  const defaults = splitSettings(DEFAULT_READER_SETTINGS).light as ReaderSettings;
  let legacy: Partial<CustomSources> | undefined;
  const emptyState = (): State => ({
    library: [], annotations: [], settings: structuredClone(defaults), minutes: 0, dates: [],
  });
  let state: State = emptyState();
  let shouldSeed = !existsSync(file);
  if (!shouldSeed) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<State>;
      const { sources, light: rawSettings } = splitSettings(parsed.settings ?? {});
      legacy = sources;
      if (Array.isArray(rawSettings.enabledSources)) {
        // 先识别旧预设，避免合并默认值时掩盖缺失的版本号。
        rawSettings.sourcesPresetVersion ??= 0;
        if (validSetting('sourcesPresetVersion', rawSettings.sourcesPresetVersion) &&
            rawSettings.sourcesPresetVersion < SOURCES_PRESET_VERSION && isLegacyDefaultSources(rawSettings.enabledSources)) {
          rawSettings.enabledSources = [...DEFAULT_ENABLED_SOURCES];
          rawSettings.sourcesPresetVersion = SOURCES_PRESET_VERSION;
        }
        // 自动过滤已下线的旧版书源标识，保证旧配置文件平滑升级。
        rawSettings.enabledSources = rawSettings.enabledSources.filter(
          (s): s is (typeof ONLINE_SEARCH_SOURCES)[number] | 'opds' | 'custom_rule' =>
            s === 'opds' || s === 'custom_rule' || ONLINE_SEARCH_SOURCES.includes(s),
        );
      }
      state = {
        library: Array.isArray(parsed.library) ? parsed.library : [],
        bundledSeeded: parsed.bundledSeeded === true,
        customSourcesMigrated: parsed.customSourcesMigrated === true,
        annotations: Array.isArray(parsed.annotations) ? parsed.annotations : [],
        settings: mergeSettings(defaults, Object.fromEntries(
          Object.entries(rawSettings).filter(([k, v]) => validSetting(k, v)),
        )),
        minutes: typeof parsed.minutes === 'number' && Number.isFinite(parsed.minutes) ? parsed.minutes : 0,
        dates: Array.isArray(parsed.dates) ? parsed.dates : [],
      };
      shouldSeed = !state.bundledSeeded && (parsed.library === undefined ||
        (Array.isArray(parsed.library) && parsed.library.length === 0));
      // 旧版已有藏书的用户，即便日后清空书架也不应自动添加示例书。
      if (state.library.length) state.bundledSeeded = true;
    } catch {
      state = emptyState();
    }
  }
  function commit(patch: Partial<State>) {
    const next = { ...state, ...patch };
    // 迁移失败后，后续进度或轻设置保存仍须带上原始书源，留待下次重试。
    const saved = legacy && !patch.customSourcesMigrated
      ? { ...next, settings: { ...next.settings, ...legacy } } : next;
    const temp = file + '.' + randomUUID() + '.tmp';
    writeFileSync(temp, JSON.stringify(saved), { flag: 'wx', flush: true });
    renameSync(temp, file);
    state = next;
  }
  function restoreBundledBooks(): LibraryEntry[] {
    commit({ library: withMissingBundledBooks(state.library), bundledSeeded: true });
    return state.library.slice();
  }
  if (legacy && !loadError) {
    try {
      if (!state.customSourcesMigrated && !sourceStore.exists()) {
        const { accepted, rejected } = partitionLegacySources(legacy);
        sourceStore.saveRejected(rejected);
        sourceStore.saveSync(accepted);
      }
      commit({ customSourcesMigrated: true });
      legacy = undefined;
    } catch (error) {
      loadError = new Error('旧版书源迁移失败，已保留原设置', { cause: error });
    }
  }
  if (shouldSeed && !legacy) restoreBundledBooks();

  function getSettings(): ReaderSettings {
    if (loadError) return {
      ...structuredClone(state.settings), customOpdsFeeds: [], customRuleSources: [], customSourcesLoadError: loadError.message,
    };
    const { data } = sourceStore.load();
    return {
      ...structuredClone(state.settings),
      customOpdsFeeds: [...data.customOpdsFeeds],
      customRuleSources: [...data.customRuleSources],
    };
  }
  function checkedPatch(patch: SettingsPatch) {
    if (loadError && (patch.customOpdsFeeds !== undefined || patch.customRuleSources !== undefined)) throw loadError;
    if (!Object.entries(patch).every(([key, value]) => validSetting(key, value))) throw new TypeError('无效的设置');
    return splitSettings(patch);
  }
  function saveLight(light: SettingsPatch) {
    if (Object.keys(light).length) commit({ settings: mergeSettings(state.settings, light) });
    return getSettings();
  }
  let settingsQueue = Promise.resolve();
  function updateSettingsAsync(patch: SettingsPatch): Promise<ReaderSettings> {
    const work = settingsQueue.then(async () => {
      const { sources, light } = checkedPatch(patch);
      if (sources) await sourceStore.saveAsync(sources);
      return saveLight(light);
    });
    settingsQueue = work.then(() => {}, () => {});
    return work;
  }

  function addBook(book: BookRecord, cached = false, opened = false) {
    const old = state.library.find(e => e.book.id === book.id);
    const now = new Date().toISOString();
    const entry: LibraryEntry = {
      book, cached: cached || !!old?.cached, addedAt: old?.addedAt ?? now,
      minutesRead: old?.minutesRead ?? 0,
      lastOpenedAt: opened ? now : old?.lastOpenedAt, finished: old?.finished ?? false,
      progress: old?.progress ?? { bookId: book.id, chapterIndex: 0, scrollFraction: 0, percent: 0, updatedAt: now },
    };
    commit({ library: [entry, ...state.library.filter(e => e.book.id !== book.id)] });
    return entry;
  }
  function listAnnotations(bookId?: string) {
    return state.annotations.filter(n => !bookId || n.bookId === bookId);
  }
  return {
    listLibrary: () => state.library.slice(),
    getBook: (id: string) => state.library.find(e => e.book.id === id),
    addBook,
    restoreBundledBooks,
    updateBook(bookId: string, patch: UpdateBookMetaInput): LibraryEntry {
      const entry = state.library.find(e => e.book.id === bookId);
      if (!entry) throw new Error('书架中没有这本书');
      const updated = updateEntryMetadata(entry, patch);
      commit({ library: state.library.map(e => e === entry ? updated : e) });
      return updated;
    },
    removeBook(id: string) { commit({ library: state.library.filter(e => e.book.id !== id) }); },
    saveProgress(input: ReadingProgress) {
      const entry = state.library.find(e => e.book.id === input.bookId);
      if (!entry) throw new Error('书架中没有这本书');
      const { minutesReadDelta = 0, ...progress } = input;
      const minutes = Math.max(0, minutesReadDelta);
      const today = day(new Date());
      commit({
        library: [{ ...entry, progress, minutesRead: (entry.minutesRead ?? 0) + minutes,
          lastOpenedAt: input.updatedAt, finished: entry.finished || progress.percent >= 98 },
          ...state.library.filter(e => e !== entry)],
        minutes: state.minutes + minutes,
        dates: state.dates.includes(today) ? state.dates : [...state.dates, today],
      });
    },
    listAnnotations,
    saveAnnotation(input: SaveAnnotationInput) {
      const old = state.annotations.find(n => n.id === input.id);
      const now = new Date().toISOString();
      const note = { ...input, id: input.id ?? randomUUID(), createdAt: old?.createdAt ?? now, updatedAt: now };
      commit({ annotations: [note, ...state.annotations.filter(n => n.id !== note.id)] });
      return note;
    },
    deleteAnnotation(id: string) { commit({ annotations: state.annotations.filter(n => n.id !== id) }); },
    formatAnnotationsMarkdown: (id?: string) => formatAnnotationsMarkdown(listAnnotations(id)),
    getSettings,
    getCacheSettings: (): CacheSettings => ({ ...DEFAULT_CACHE_SETTINGS, ...state.settings.cache }),
    updateSettingsAsync,
    updateSettings(patch: SettingsPatch) {
      const { sources, light } = checkedPatch(patch);
      if (sources) sourceStore.saveSync(sources);
      return saveLight(light);
    },
    getStats(): ReadingStats {
      const dates = new Set(state.dates);
      const date = new Date();
      if (!dates.has(day(date))) date.setDate(date.getDate() - 1);
      let streakDays = 0;
      while (dates.has(day(date))) {
        streakDays++;
        date.setDate(date.getDate() - 1);
      }
      return {
        totalBooks: state.library.length, finishedBooks: state.library.filter(e => e.finished).length,
        totalAnnotations: state.annotations.length, totalMinutesRead: state.minutes,
        streakDays, lastReadDate: state.dates.at(-1),
      };
    },
  };
}
