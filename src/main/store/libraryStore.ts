import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_CACHE_SETTINGS, DEFAULT_ENABLED_SOURCES, DEFAULT_READER_SETTINGS, isLegacyDefaultSources,
  ONLINE_SEARCH_SOURCES, SOURCES_PRESET_VERSION, VALID_PAGE_ANIMATIONS, VALID_READER_THEMES,
} from '../../shared/constants';
import type { BookAnnotation, BookRecord, CacheSettings, LibraryEntry, ReaderSettings, ReadingProgress, ReadingStats } from '../../shared/types';
import { isAllowedExternalUrl } from '../net/httpClient';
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
      return Array.isArray(value) && value.every(s => s === 'opds' || ONLINE_SEARCH_SOURCES.includes(s));
    case 'customOpdsFeeds':
      return Array.isArray(value) && value.every(feed => feed && nonempty(feed.id) && nonempty(feed.name) &&
        typeof feed.enabled === 'boolean' && isAllowedExternalUrl(feed.url));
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
  const emptyState = (): State => ({
    library: [], annotations: [], settings: structuredClone(DEFAULT_READER_SETTINGS), minutes: 0, dates: [],
  });
  let state: State = emptyState();
  if (existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<State>;
      const rawSettings = { ...(parsed.settings ?? {}) };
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
          (s): s is (typeof ONLINE_SEARCH_SOURCES)[number] | 'opds' => s === 'opds' || ONLINE_SEARCH_SOURCES.includes(s),
        );
      }
      state = {
        library: Array.isArray(parsed.library) ? parsed.library : [],
        annotations: Array.isArray(parsed.annotations) ? parsed.annotations : [],
        settings: mergeSettings(DEFAULT_READER_SETTINGS, Object.fromEntries(
          Object.entries(rawSettings).filter(([k, v]) => validSetting(k, v)),
        )),
        minutes: typeof parsed.minutes === 'number' && Number.isFinite(parsed.minutes) ? parsed.minutes : 0,
        dates: Array.isArray(parsed.dates) ? parsed.dates : [],
      };
    } catch {
      state = emptyState();
    }
  }
  function commit(patch: Partial<State>) {
    const next = { ...state, ...patch };
    const temp = file + '.' + randomUUID() + '.tmp';
    writeFileSync(temp, JSON.stringify(next), { flag: 'wx', flush: true });
    renameSync(temp, file);
    state = next;
  }
  function addBook(book: BookRecord, cached = false, opened = false) {
    const old = state.library.find(e => e.book.id === book.id);
    const now = new Date().toISOString();
    const entry: LibraryEntry = {
      book, cached: cached || !!old?.cached, addedAt: old?.addedAt ?? now,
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
    removeBook(id: string) { commit({ library: state.library.filter(e => e.book.id !== id) }); },
    saveProgress(input: ReadingProgress) {
      const entry = state.library.find(e => e.book.id === input.bookId);
      if (!entry) throw new Error('书架中没有这本书');
      const { minutesReadDelta = 0, ...progress } = input;
      const today = day(new Date());
      commit({
        library: [{ ...entry, progress, lastOpenedAt: input.updatedAt, finished: entry.finished || progress.percent >= 98 },
          ...state.library.filter(e => e !== entry)],
        minutes: state.minutes + Math.max(0, minutesReadDelta),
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
    getSettings: () => structuredClone(state.settings),
    updateSettings(patch: SettingsPatch) {
      if (!Object.entries(patch).every(([key, value]) => validSetting(key, value))) throw new TypeError('无效的设置');
      commit({ settings: mergeSettings(state.settings, patch) });
      return structuredClone(state.settings);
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
