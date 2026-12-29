import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_READER_SETTINGS } from '../../shared/constants';
import type { BookAnnotation, BookRecord, LibraryEntry, ReaderSettings, ReadingProgress, ReadingStats } from '../../shared/types';
import type { SaveAnnotationInput } from '../../shared/ipc';

export function hashBookId(bookId: string) {
  return createHash('sha256').update(bookId).digest('hex').slice(0, 32);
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
    library: [], annotations: [], settings: { ...DEFAULT_READER_SETTINGS }, minutes: 0, dates: [],
  });
  let state: State = emptyState();
  if (existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<State>;
      state = {
        library: Array.isArray(parsed.library) ? parsed.library : [],
        annotations: Array.isArray(parsed.annotations) ? parsed.annotations : [],
        settings: { ...DEFAULT_READER_SETTINGS, ...(parsed.settings ?? {}) },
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
    getSettings: () => ({ ...state.settings }),
    updateSettings(patch: Partial<ReaderSettings>) {
      commit({ settings: { ...state.settings, ...patch } });
      return state.settings;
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
