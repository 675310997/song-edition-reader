import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createLibraryStore, hashBookId, formatAnnotationsMarkdown } from '../src/main/store/libraryStore';
import { DEFAULT_ENABLED_SOURCES, DEFAULT_READER_SETTINGS, LEGACY_DEFAULT_ENABLED_SOURCES, SOURCES_PRESET_VERSION } from '../src/shared/constants';
import type { BookAnnotation, BookRecord } from '../src/shared/types';

const makeBook = (id: string, title = 'Test Book'): BookRecord => ({
  id,
  source: 'gutenberg',
  sourceId: id.split(':')[1] ?? '1',
  title,
  authors: ['Jane Austen'],
  language: 'en',
  coverAccent: '#123456',
  formats: { epub: 'https://www.gutenberg.org/cache/epub/1/pg1.epub' },
  copyright: {
    tier: 'public_domain',
    readableInApp: true,
    label: '公版全文',
    licenseName: 'Project Gutenberg',
    attributionUrl: 'https://www.gutenberg.org/ebooks/1',
    notice: '',
  },
});

const today = () => {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};

const annotationInput = {
  bookId: 'gutenberg:1342',
  bookTitle: 'Pride and Prejudice',
  bookAuthor: 'Jane Austen',
  chapterIndex: 0,
  chapterTitle: 'Chapter 1',
  quote: 'It is a truth universally acknowledged',
  note: 'famous opening',
  color: 'amber' as const,
};

describe('hashBookId', () => {
  it('is a deterministic 32-char sha256 prefix', () => {
    const hash = hashBookId('gutenberg:1342');
    expect(hash).toHaveLength(32);
    expect(hash).toMatch(/^[0-9a-f]{32}$/);
    expect(hash).toBe(createHash('sha256').update('gutenberg:1342').digest('hex').slice(0, 32));
    expect(hashBookId('gutenberg:1342')).toBe(hash);
    expect(hashBookId('gutenberg:84')).not.toBe(hash);
  });
});

describe('createLibraryStore', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'folio-store-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('starts empty with default settings and zero stats', () => {
    const store = createLibraryStore(tempDir);
    expect(store.listLibrary()).toEqual([]);
    expect(store.getSettings()).toEqual(DEFAULT_READER_SETTINGS);
    expect(store.getStats()).toMatchObject({
      totalBooks: 0, finishedBooks: 0, totalAnnotations: 0, totalMinutesRead: 0, streakDays: 0,
    });
  });

  it('persists library atomically across a fresh store reload (no leftover tmp files)', () => {
    const store = createLibraryStore(tempDir);
    store.addBook(makeBook('gutenberg:1342', 'Pride and Prejudice'));
    const stateFile = path.join(tempDir, 'folio-state.json');
    expect(existsSync(stateFile)).toBe(true);
    expect(readdirSync(tempDir).filter(f => f.endsWith('.tmp'))).toEqual([]);

    const reloaded = createLibraryStore(tempDir);
    const entries = reloaded.listLibrary();
    expect(entries).toHaveLength(1);
    expect(entries[0].book.id).toBe('gutenberg:1342');
    expect(entries[0].progress.percent).toBe(0);
    expect(entries[0].finished).toBe(false);
  });

  it('addBook deduplicates by id, preserving addedAt and cached flags; removeBook deletes', () => {
    const store = createLibraryStore(tempDir);
    const first = store.addBook(makeBook('gutenberg:1342'), true);
    const second = store.addBook(makeBook('gutenberg:1342'), false);
    expect(store.listLibrary()).toHaveLength(1);
    expect(second.addedAt).toBe(first.addedAt);
    expect(second.cached).toBe(true);
    store.removeBook('gutenberg:1342');
    expect(store.listLibrary()).toEqual([]);
    expect(createLibraryStore(tempDir).listLibrary()).toEqual([]);
  });

  it('saveProgress updates percent/finished, accumulates minutes and streak', () => {
    const store = createLibraryStore(tempDir);
    store.addBook(makeBook('gutenberg:1342'));
    const updatedAt = new Date().toISOString();
    store.saveProgress({
      bookId: 'gutenberg:1342', chapterIndex: 2, scrollFraction: 0.5, percent: 42,
      minutesReadDelta: 7, updatedAt,
    });
    let entry = store.getBook('gutenberg:1342')!;
    expect(entry.progress.percent).toBe(42);
    expect(entry.progress.chapterIndex).toBe(2);
    expect(entry.finished).toBe(false);
    expect(entry.lastOpenedAt).toBe(updatedAt);
    let stats = store.getStats();
    expect(stats.totalMinutesRead).toBe(7);
    expect(stats.streakDays).toBeGreaterThanOrEqual(1);
    expect(stats.lastReadDate).toBe(today());

    store.saveProgress({
      bookId: 'gutenberg:1342', chapterIndex: 10, scrollFraction: 1, percent: 99,
      minutesReadDelta: 3, updatedAt,
    });
    entry = store.getBook('gutenberg:1342')!;
    expect(entry.finished).toBe(true);
    stats = store.getStats();
    expect(stats.totalMinutesRead).toBe(10);
    expect(stats.finishedBooks).toBe(1);

    const reloaded = createLibraryStore(tempDir);
    expect(reloaded.getBook('gutenberg:1342')!.progress.percent).toBe(99);
    expect(reloaded.getStats().totalMinutesRead).toBe(10);
  });

  it('saveProgress rejects unknown books', () => {
    const store = createLibraryStore(tempDir);
    expect(() => store.saveProgress({
      bookId: 'gutenberg:404', chapterIndex: 0, scrollFraction: 0, percent: 10,
      updatedAt: new Date().toISOString(),
    })).toThrow('书架中没有这本书');
  });

  it('saves, lists, updates and deletes annotations with persistence', () => {
    const store = createLibraryStore(tempDir);
    const saved = store.saveAnnotation(annotationInput);
    expect(saved.id).toBeTruthy();
    expect(saved.createdAt).toBeTruthy();
    expect(store.listAnnotations()).toHaveLength(1);
    expect(store.listAnnotations('gutenberg:1342')).toHaveLength(1);
    expect(store.listAnnotations('gutenberg:84')).toEqual([]);

    const updated = store.saveAnnotation({ ...annotationInput, id: saved.id, note: 'updated note' });
    expect(updated.createdAt).toBe(saved.createdAt);
    expect(updated.note).toBe('updated note');
    expect(store.listAnnotations()).toHaveLength(1);

    const reloaded = createLibraryStore(tempDir);
    expect(reloaded.listAnnotations()).toHaveLength(1);
    reloaded.deleteAnnotation(saved.id);
    expect(reloaded.listAnnotations()).toEqual([]);
    expect(createLibraryStore(tempDir).listAnnotations()).toEqual([]);
  });

  it('formatAnnotationsMarkdown renders quotes, notes and book headers', () => {
    const store = createLibraryStore(tempDir);
    store.saveAnnotation(annotationInput);
    const md = store.formatAnnotationsMarkdown('gutenberg:1342');
    expect(md.startsWith('# 寰宇书阁 · 阅读摘录')).toBe(true);
    expect(md).toContain('## Pride and Prejudice · Jane Austen');
    expect(md).toContain('### Chapter 1');
    expect(md).toContain('> It is a truth universally acknowledged');
    expect(md).toContain('famous opening');

    const note: BookAnnotation = { ...annotationInput, id: 'n1', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
    const standalone = formatAnnotationsMarkdown([note]);
    expect(standalone).toContain('## ' + note.bookTitle + ' · ' + note.bookAuthor);
    expect(standalone).toContain('> It is a truth universally acknowledged');
    expect(standalone.endsWith('\n')).toBe(true);
  });

  it('无版本旧六源按集合升级，下一次保存时写入八源及版本', () => {
    const file = path.join(tempDir, 'folio-state.json');
    writeFileSync(file, JSON.stringify({ settings: { enabledSources: [...LEGACY_DEFAULT_ENABLED_SOURCES].reverse() } }));
    const store = createLibraryStore(tempDir);
    const expected = { enabledSources: DEFAULT_ENABLED_SOURCES, sourcesPresetVersion: SOURCES_PRESET_VERSION };
    expect(store.getSettings()).toMatchObject(expected);
    store.updateSettings({ fontSize: 22 });
    expect(JSON.parse(readFileSync(file, 'utf8')).settings).toMatchObject(expected);
    expect(createLibraryStore(tempDir).getSettings()).toMatchObject({ ...expected, fontSize: 22 });
  });

  it('保留用户自选、主动关闭全部及已升级后重新选择的旧六源', () => {
    for (const settings of [
      { enabledSources: ['loc', 'arxiv'], sourcesPresetVersion: 1 },
      { enabledSources: [] },
      { enabledSources: LEGACY_DEFAULT_ENABLED_SOURCES, sourcesPresetVersion: SOURCES_PRESET_VERSION },
    ]) {
      writeFileSync(path.join(tempDir, 'folio-state.json'), JSON.stringify({ settings }));
      expect(createLibraryStore(tempDir).getSettings()).toMatchObject({ sourcesPresetVersion: 0, ...settings });
    }
  });

  it('保存并校验阅读主题、排版、翻页、亮度和自动阅读设置', () => {
    const store = createLibraryStore(tempDir);
    for (const theme of ['purewhite', 'bean', 'mistblue', 'warm', 'oled', 'charcoal', 'softink'] as const) {
      expect(store.updateSettings({ theme }).theme).toBe(theme);
    }
    expect(store.updateSettings({ pageAnimation: 'curl' }).pageAnimation).toBe('curl');
    const patch = { firstLineIndent: false, pageMargin: 8, brightness: 30, warmth: 60,
      pageAnimation: 'cover' as const, autoReadSpeed: 200, sourcesPresetVersion: 100 };
    store.updateSettings(patch);
    expect(createLibraryStore(tempDir).getSettings()).toMatchObject({ ...patch, theme: 'softink' });
    for (const [key, values] of Object.entries({
      theme: ['blue'], firstLineIndent: [1], pageMargin: [7, 65, NaN], brightness: [29, 101],
      warmth: [-1, 61], pageAnimation: ['fade'], autoReadSpeed: [9, 201, Infinity],
      sourcesPresetVersion: [-1, 1.5, 101],
    })) {
      for (const value of values) expect(() => store.updateSettings({ [key]: value })).toThrow('无效的设置');
    }
  });

  it('settingsGet/settingsUpdate merge patches and persist across reload', () => {
    const store = createLibraryStore(tempDir);
    const updated = store.updateSettings({ fontSize: 22, theme: 'sepia' });
    expect(updated.fontSize).toBe(22);
    expect(updated.theme).toBe('sepia');
    expect(updated.font).toBe(DEFAULT_READER_SETTINGS.font);
    const settings = store.getSettings();
    expect(settings).toEqual(updated);
    settings.fontSize = 999;
    expect(store.getSettings().fontSize).toBe(22);

    const reloaded = createLibraryStore(tempDir);
    expect(reloaded.getSettings().fontSize).toBe(22);
    expect(reloaded.getSettings().theme).toBe('sepia');
  });

  it('falls back to empty default state when folio-state.json is corrupted', () => {
    writeFileSync(path.join(tempDir, 'folio-state.json'), '{broken json', 'utf8');
    const store = createLibraryStore(tempDir);
    expect(store.listLibrary()).toEqual([]);
    expect(store.listAnnotations()).toEqual([]);
    expect(store.getSettings()).toEqual(DEFAULT_READER_SETTINGS);
  });
});
