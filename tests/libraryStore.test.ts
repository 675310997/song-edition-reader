import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { promises as fs, statSync, utimesSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createLibraryStore, hashBookId, formatAnnotationsMarkdown } from '../src/main/store/libraryStore';
import { DEFAULT_ENABLED_SOURCES, DEFAULT_READER_SETTINGS, LEGACY_DEFAULT_ENABLED_SOURCES, LEGACY_V2_DEFAULT_ENABLED_SOURCES, SOURCES_PRESET_VERSION } from '../src/shared/constants';
import type { BookAnnotation, BookRecord } from '../src/shared/types';

vi.mock('node:fs', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, readFileSync: vi.fn(actual.readFileSync), writeFileSync: vi.fn(actual.writeFileSync) };
});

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

  const feed = { id: 'fixture', name: '样例', url: 'https://example.org/feed', enabled: true };
  const rule = (i: number) => ({
    id: 'rule-' + i, name: '样例' + i, baseUrl: 'https://example.org', enabled: true,
    search: { url: 'https://example.org/search?q={{query}}', list: '.item', title: '.title', bookUrl: 'a@href' },
    toc: { list: '.chap', title: '.name', url: 'a@href' }, content: { body: '.content' },
  });
  const sourcesFile = () => path.join(tempDir, 'custom-sources.json');
  const stateFile = () => path.join(tempDir, 'folio-state.json');
  const legacy = () => JSON.stringify({ settings: { theme: 'oled', customOpdsFeeds: [feed], customRuleSources: [rule(1)] } });

  it('三千条书源独立保存，进度、批注和轻设置不重写书源', async () => {
    const store = createLibraryStore(tempDir);
    utimesSync(stateFile(), 100, 100);
    const rules = Array.from({ length: 3000 }, (_, i) => rule(i));
    await store.updateSettingsAsync({ customRuleSources: rules, customOpdsFeeds: [feed] });
    expect(statSync(stateFile()).mtimeMs).toBe(100000);
    const data = JSON.parse(readFileSync(sourcesFile(), 'utf8'));
    expect(data).toMatchObject({ version: 1, updatedAt: expect.any(String), customOpdsFeeds: [feed] });
    expect(data.customRuleSources).toHaveLength(3000);
    utimesSync(sourcesFile(), 100, 100);
    const [entry] = store.listLibrary();
    store.saveProgress({ ...entry.progress!, percent: 12 });
    store.saveAnnotation(annotationInput);
    await store.updateSettingsAsync({ theme: 'oled' });
    store.getSettings().customRuleSources!.pop();
    expect(store.getSettings().customRuleSources).toHaveLength(3000);
    expect(statSync(sourcesFile()).mtimeMs).toBe(100000);
    expect(readFileSync(stateFile(), 'utf8')).not.toMatch(/customRuleSources|customOpdsFeeds/);
    const reloaded = createLibraryStore(tempDir).getSettings();
    expect(reloaded.customRuleSources?.[2999]).toEqual(rule(2999));
    expect(reloaded.theme).toBe('oled');
  });

  it('迁移后重复启动不重写，模拟迁移中断时专用空文件优先', () => {
    writeFileSync(stateFile(), legacy());
    const store = createLibraryStore(tempDir);
    expect(store.getSettings()).toMatchObject({ customOpdsFeeds: [feed], customRuleSources: [rule(1)] });
    expect(JSON.parse(readFileSync(stateFile(), 'utf8')).customSourcesMigrated).toBe(true);
    expect(readFileSync(stateFile(), 'utf8')).not.toMatch(/customRuleSources|customOpdsFeeds/);
    utimesSync(sourcesFile(), 100, 100);
    expect(createLibraryStore(tempDir).getSettings().theme).toBe('oled');
    expect(statSync(sourcesFile()).mtimeMs).toBe(100000);
    store.updateSettings({ customOpdsFeeds: [], customRuleSources: [] });
    writeFileSync(stateFile(), legacy());
    for (let i = 0; i < 2; i++) {
      expect(createLibraryStore(tempDir).getSettings()).toMatchObject({ customOpdsFeeds: [], customRuleSources: [] });
    }
    expect(JSON.parse(readFileSync(stateFile(), 'utf8')).customSourcesMigrated).toBe(true);
  });

  it('按条迁移旧书源，局域网地址和无效规则单独隔离', () => {
    const lan = { ...feed, id: 'lan', url: 'http://192.168.1.10:8080/opds' };
    const invalid = { ...rule(2), content: {} };
    writeFileSync(stateFile(), JSON.stringify({ settings: {
      customOpdsFeeds: [lan, feed], customRuleSources: [rule(1), invalid],
    } }));
    const store = createLibraryStore(tempDir);
    expect(store.getSettings()).not.toHaveProperty('customSourcesLoadError');
    expect(JSON.parse(readFileSync(sourcesFile(), 'utf8'))).toMatchObject({
      customOpdsFeeds: [feed], customRuleSources: [rule(1)],
    });
    expect(JSON.parse(readFileSync(path.join(tempDir, 'custom-sources.rejected.json'), 'utf8'))).toMatchObject({
      customOpdsFeeds: [lan], customRuleSources: [invalid],
    });
    expect(readFileSync(stateFile(), 'utf8')).not.toContain('customOpdsFeeds');
  });

  it('迁移写入失败仍能访问原书架，保留旧设置并在重启时重试', () => {
    const entry = createLibraryStore(tempDir).addBook(makeBook('gutenberg:17'));
    const original = JSON.stringify({ ...JSON.parse(legacy()), library: [entry] });
    writeFileSync(stateFile(), original);
    vi.mocked(writeFileSync).mockImplementationOnce(() => { throw new Error('空间不足'); });
    const failed = createLibraryStore(tempDir);
    expect(failed.listLibrary()).toEqual([entry]);
    expect(failed.getSettings().customSourcesLoadError).toMatch(/迁移失败/);
    expect(readFileSync(stateFile(), 'utf8')).toBe(original);
    expect(() => failed.updateSettings({ customOpdsFeeds: [] })).toThrow(/书源/);
    failed.updateSettings({ fontSize: 20 });
    const settings = createLibraryStore(tempDir).getSettings();
    expect(settings).toMatchObject({ fontSize: 20, customOpdsFeeds: [feed], customRuleSources: [rule(1)] });
    expect(settings).not.toHaveProperty('customSourcesLoadError');
  });

  it('主文件被占用时重试，持续失败也不回退到旧备份', () => {
    const store = createLibraryStore(tempDir);
    store.updateSettings({ customOpdsFeeds: [] });
    store.updateSettings({ customOpdsFeeds: [feed] });
    const busy = () => { throw Object.assign(new Error('文件被占用'), { code: 'EBUSY' }); };
    vi.mocked(readFileSync).mockImplementationOnce(busy);
    expect(createLibraryStore(tempDir).getSettings().customOpdsFeeds).toEqual([feed]);
    for (let i = 0; i < 5; i++) vi.mocked(readFileSync).mockImplementationOnce(busy);
    const blocked = createLibraryStore(tempDir);
    expect(blocked.getSettings().customSourcesLoadError).toMatch(/书源/);
    expect(() => blocked.updateSettings({ customOpdsFeeds: [] })).toThrow(/书源/);
    expect(createLibraryStore(tempDir).getSettings().customOpdsFeeds).toEqual([feed]);
  });

  it('主文件损坏且无备份仍可读取缓存设置、调整字号，禁止覆盖书源', async () => {
    writeFileSync(sourcesFile(), '{');
    const store = createLibraryStore(tempDir);
    expect(store.getCacheSettings()).toEqual(DEFAULT_READER_SETTINGS.cache);
    expect(store.updateSettings({ fontSize: 20 })).toMatchObject({
      fontSize: 20, customRuleSources: [], customOpdsFeeds: [], customSourcesLoadError: expect.stringMatching(/书源/),
    });
    await store.updateSettingsAsync({ cache: { memoryOnly: true } });
    expect(store.getCacheSettings().memoryOnly).toBe(true);
    expect(() => store.updateSettings({ customOpdsFeeds: [] })).toThrow(/书源/);
    await expect(store.updateSettingsAsync({ customRuleSources: [] })).rejects.toThrow(/书源/);
    expect(readFileSync(sourcesFile(), 'utf8')).toBe('{');
    expect(createLibraryStore(tempDir).getSettings().fontSize).toBe(20);
  });

  it('读取损坏主文件时使用备份，后续保存保留完好的备份', async () => {
    const store = createLibraryStore(tempDir);
    store.updateSettings({ customOpdsFeeds: [feed] });
    await store.updateSettingsAsync({ customOpdsFeeds: [] });
    writeFileSync(sourcesFile(), '{');
    const recovered = createLibraryStore(tempDir);
    expect(recovered.getSettings().customOpdsFeeds).toEqual([feed]);
    recovered.updateSettings({ customRuleSources: [rule(1)] });
    expect(JSON.parse(readFileSync(sourcesFile() + '.bak', 'utf8')).customOpdsFeeds).toEqual([feed]);
  });

  it('主文件和备份都损坏时阻止覆盖，迁移失败也保留旧设置', async () => {
    writeFileSync(sourcesFile(), '{');
    writeFileSync(sourcesFile() + '.bak', '{}');
    const store = createLibraryStore(tempDir);
    expect(store.getSettings().customSourcesLoadError).toMatch(/书源/);
    expect(() => store.updateSettings({ customRuleSources: [] })).toThrow(/书源/);
    await expect(store.updateSettingsAsync({ customOpdsFeeds: [] })).rejects.toThrow(/书源/);
    expect(readFileSync(sourcesFile(), 'utf8')).toBe('{');
    writeFileSync(stateFile(), legacy());
    const failed = createLibraryStore(tempDir);
    expect(failed.getSettings().customSourcesLoadError).toMatch(/书源/);
    expect(readFileSync(stateFile(), 'utf8')).toBe(legacy());
    failed.updateSettings({ fontSize: 20 });
    expect(JSON.parse(readFileSync(stateFile(), 'utf8')).settings).toMatchObject({
      fontSize: 20, customOpdsFeeds: [feed], customRuleSources: [rule(1)],
    });
  });

  it('替换失败保留内存和磁盘，队列恢复后并发更新不丢字段', async () => {
    const store = createLibraryStore(tempDir);
    store.updateSettings({ customOpdsFeeds: [feed] });
    const before = readFileSync(sourcesFile(), 'utf8');
    const original = fs.rename;
    const rename = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (to === sourcesFile()) throw new Error('模拟替换失败');
      await original(from, to);
    });
    try {
      await expect(store.updateSettingsAsync({ theme: 'oled', customOpdsFeeds: [] })).rejects.toThrow('模拟替换失败');
    } finally { rename.mockRestore(); }
    expect(store.getSettings()).toMatchObject({ theme: 'paper', customOpdsFeeds: [feed] });
    expect(readFileSync(sourcesFile(), 'utf8')).toBe(before);
    expect(readdirSync(tempDir).filter(name => name.includes('.tmp'))).toEqual([]);
    await Promise.all([
      store.updateSettingsAsync({ customRuleSources: [rule(2)] }),
      store.updateSettingsAsync({ customOpdsFeeds: [] }),
      store.updateSettingsAsync({ theme: 'oled' }),
    ]);
    expect(createLibraryStore(tempDir).getSettings()).toMatchObject({
      theme: 'oled', customOpdsFeeds: [], customRuleSources: [rule(2)],
    });
  });

  it('首次启动写入三本离线书，清空后重启不再补书', () => {
    const store = createLibraryStore(tempDir);
    const entries = store.listLibrary();
    expect(entries).toHaveLength(3);
    expect(createLibraryStore(tempDir).listLibrary()).toEqual(entries);
    expect(store.getSettings()).toEqual(DEFAULT_READER_SETTINGS);
    expect(store.getStats()).toMatchObject({
      totalBooks: 3, finishedBooks: 0, totalAnnotations: 0, totalMinutesRead: 0, streakDays: 0,
    });
    for (const entry of entries) {
      expect(entry).toMatchObject({ cached: true, finished: false, minutesRead: 0,
        progress: { bookId: entry.book.id, percent: 0, scrollFraction: 0, chapterIndex: 0, updatedAt: entry.addedAt } });
      store.removeBook(entry.book.id);
    }
    expect(createLibraryStore(tempDir).listLibrary()).toEqual([]);
  });

  it('旧空书架只迁移一次，非空书架不自动加书', () => {
    const file = path.join(tempDir, 'folio-state.json');
    writeFileSync(file, JSON.stringify({ library: [], minutes: 12 }));
    const store = createLibraryStore(tempDir);
    expect(store.getStats()).toMatchObject({ totalBooks: 3, totalMinutesRead: 12 });
    expect(JSON.parse(readFileSync(file, 'utf8')).bundledSeeded).toBe(true);
    const original = store.addBook(makeBook('gutenberg:1342'));
    writeFileSync(file, JSON.stringify({ library: [original] }));
    expect(createLibraryStore(tempDir).listLibrary()).toEqual([original]);
  });

  it('恢复仅补缺书，保留标签、进度和重新打开时的累计时长', () => {
    const store = createLibraryStore(tempDir);
    const [kept, removed] = store.listLibrary();
    const id = kept.book.id;
    const updated = store.updateBook(id, {
      title: '  我的红楼梦 ', authors: [' 曹雪芹 ', ' '], subjects: [' 已读 ', '', '已读', '清代'], description: ' 摘录 ',
    });
    expect(updated.book).toMatchObject({ title: '我的红楼梦', authors: ['曹雪芹'], subjects: ['已读', '清代'], description: '摘录' });
    for (const minutesReadDelta of [3, -1, 5]) store.saveProgress({ ...kept.progress, percent: 42, minutesReadDelta });
    store.addBook(updated.book, true, true);
    store.removeBook(removed.book.id);
    const reopened = createLibraryStore(tempDir);
    expect(reopened.listLibrary()).toHaveLength(2);
    const restored = reopened.restoreBundledBooks();
    expect(restored).toHaveLength(3);
    expect(restored.find(e => e.book.id === removed.book.id)?.cached).toBe(true);
    expect(reopened.restoreBundledBooks()).toEqual(restored);
    expect(createLibraryStore(tempDir).getBook(id)).toMatchObject({
      book: updated.book, progress: { percent: 42 }, minutesRead: 8,
    });
    expect(reopened.getStats().totalMinutesRead).toBe(8);
  });

  it('限制编辑长度与数量，拒绝空标题、未知书号和错误类型并保留原数据', () => {
    const store = createLibraryStore(tempDir);
    const id = store.listLibrary()[0].book.id;
    const names = Array.from({ length: 15 }, (_, i) => String(i) + '字'.repeat(30));
    const { book } = store.updateBook(id, { title: '书'.repeat(210), authors: names, subjects: names, description: '文'.repeat(2010) });
    expect(book.title).toHaveLength(200);
    expect(book.authors).toHaveLength(10);
    expect(book.subjects).toHaveLength(12);
    expect(book.subjects?.every(tag => tag.length === 24)).toBe(true);
    expect(book.description).toHaveLength(2000);
    expect(() => store.updateBook(id, { title: '  ' })).toThrow('书名不能为空');
    expect(() => store.updateBook('missing', {})).toThrow('书架中没有这本书');
    expect(() => store.updateBook(id, { title: '未提交', subjects: [1 as unknown as string] })).toThrow();
    expect(createLibraryStore(tempDir).getBook(id)?.book).toEqual(book);
  });

  it('persists library atomically across a fresh store reload (no leftover tmp files)', () => {
    const store = createLibraryStore(tempDir);
    store.addBook(makeBook('gutenberg:1342', 'Pride and Prejudice'));
    const stateFile = path.join(tempDir, 'folio-state.json');
    expect(existsSync(stateFile)).toBe(true);
    expect(readdirSync(tempDir).filter(f => f.endsWith('.tmp'))).toEqual([]);

    const reloaded = createLibraryStore(tempDir);
    const entries = reloaded.listLibrary();
    expect(entries).toHaveLength(4);
    expect(entries[0].book.id).toBe('gutenberg:1342');
    expect(entries[0].progress.percent).toBe(0);
    expect(entries[0].finished).toBe(false);
  });

  it('addBook deduplicates by id, preserving addedAt and cached flags; removeBook deletes', () => {
    const store = createLibraryStore(tempDir);
    const samples = store.listLibrary();
    const first = store.addBook(makeBook('gutenberg:1342'), true);
    const second = store.addBook(makeBook('gutenberg:1342'), false);
    expect(store.listLibrary()).toEqual([second, ...samples]);
    expect(second.addedAt).toBe(first.addedAt);
    expect(second.cached).toBe(true);
    store.removeBook('gutenberg:1342');
    expect(store.listLibrary()).toEqual(samples);
    expect(createLibraryStore(tempDir).listLibrary()).toEqual(samples);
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
    expect(reloaded.getBook('gutenberg:1342')!.minutesRead).toBe(10);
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

  it('将旧六源与 v2 八源预设自动迁移为空预设并升级版本号，拒绝带凭据的 OPDS 地址', () => {
    const file = path.join(tempDir, 'folio-state.json');
    const expected = { enabledSources: DEFAULT_ENABLED_SOURCES, sourcesPresetVersion: SOURCES_PRESET_VERSION };
    for (const legacy of [
      { enabledSources: [...LEGACY_DEFAULT_ENABLED_SOURCES].reverse() },
      { enabledSources: [...LEGACY_V2_DEFAULT_ENABLED_SOURCES].reverse(), sourcesPresetVersion: 2 },
    ]) {
      writeFileSync(file, JSON.stringify({ settings: legacy }));
      const store = createLibraryStore(tempDir);
      expect(store.getSettings()).toMatchObject(expected);
      store.updateSettings({ fontSize: 22 });
      expect(JSON.parse(readFileSync(file, 'utf8')).settings).toMatchObject(expected);
      expect(createLibraryStore(tempDir).getSettings()).toMatchObject({ ...expected, fontSize: 22 });
    }
    const store = createLibraryStore(tempDir);
    expect(() => store.updateSettings({
      customOpdsFeeds: [{ id: 'cred', name: 'Bad', url: 'https://user:pass@example.org/opds', enabled: true }],
    })).toThrow();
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

  it('persists custom_rule sources and optional OPDS groups without re-enabling built-in sources', () => {
    const store = createLibraryStore(tempDir);
    expect(store.getSettings().enabledSources).toEqual([]);
    const rule = {
      id: 'rule-store',
      name: 'Store Rule',
      baseUrl: 'https://example.org',
      enabled: true,
      search: { url: 'https://example.org/search?q={{query}}', list: '.item', title: '.title', bookUrl: 'a@href' },
      toc: { list: '.chap', title: '.name', url: 'a@href' },
      content: { body: '.content' },
    };
    const updated = store.updateSettings({
      enabledSources: ['custom_rule', 'opds'],
      customOpdsFeeds: [{ id: 'feed-1', name: 'Feed', url: 'https://example.org/opds', group: '公开', enabled: true }],
      customRuleSources: [rule],
    });
    expect(updated.enabledSources).toEqual(['custom_rule', 'opds']);
    expect(updated.customOpdsFeeds?.[0].group).toBe('公开');
    expect(updated.customRuleSources?.[0].id).toBe('rule-store');
    expect(createLibraryStore(tempDir).getSettings().customRuleSources?.[0].name).toBe('Store Rule');
  });

  it('falls back to empty default state when folio-state.json is corrupted', () => {
    writeFileSync(path.join(tempDir, 'folio-state.json'), '{broken json', 'utf8');
    const store = createLibraryStore(tempDir);
    expect(store.listLibrary()).toEqual([]);
    expect(store.listAnnotations()).toEqual([]);
    expect(store.getSettings()).toEqual(DEFAULT_READER_SETTINGS);
  });
});
