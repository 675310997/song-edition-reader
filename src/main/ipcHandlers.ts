import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { IPC_CHANNELS as C, type SaveAnnotationInput } from '../shared/ipc';
import { isBundledPath } from '../shared/bundledBooks';
import { LANGUAGE_OPTIONS, ONLINE_SEARCH_SOURCES } from '../shared/constants';
import type { BookRecord, BookSource, ReaderSettings, ReadingProgress, SearchQuery } from '../shared/types';
import { createLibraryStore, hashBookId, validSetting } from './store/libraryStore';
import { createCacheManager } from './store/cacheManager';
import { testOpdsFeed } from './providers/opdsProvider';
import { fetchCustomSourceFromUrl, testCustomRuleSource } from './providers/customRuleProvider';
import { customImportLimitError, isAllowedSourceTemplate, validateCustomRuleSource, MAX_CUSTOM_IMPORT_BYTES } from '../shared/customSourceParser';
import { checkSourceHealth } from './providers/healthCheck';
import { getCuratedCatalog } from './data/curatedCatalog';
import { clearOnlineMemoryCache, downloadAllBookChapters, loadBookChapter, loadBookContent, readBookPdfBytes } from './content/bookLoader';
import { importLocalBookFile } from './content/localImporter';
import { cancelSearch, runFederatedSearch } from './providers/registry';
import { isAllowedExternalUrl } from './net/httpClient';

function check(valid: unknown): asserts valid {
  if (!valid) throw new TypeError('无效的请求参数');
}
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && !v.includes('\0');
function id(v: unknown) {
  check(text(v) && v.length <= 2048);
  return v;
}
function range(n: number, max: number) {
  return Number.isFinite(n) && n >= 0 && n <= max;
}
function validateBook(book: BookRecord) {
  check(book && text(book.title) && text(book.sourceId) && text(book.language) &&
    Array.isArray(book.authors) && book.authors.every(a => typeof a === 'string') &&
    book.formats && typeof book.formats === 'object' && !Array.isArray(book.formats) &&
    typeof book.copyright?.readableInApp === 'boolean' && id(book.id).startsWith(book.source + ':'));
  if (book.source === 'local') {
    check(book.copyright.tier === 'local_user' && text(book.localPath) &&
      (isBundledPath(book.localPath) || path.isAbsolute(book.localPath)));
    return;
  }
  if (book.source === 'custom_rule') {
    check(text(book.customSourceId) && isAllowedExternalUrl(book.customBookUrl ?? '') && !book.localPath &&
      ['public_domain', 'open_access', 'catalog_external'].includes(book.copyright.tier) &&
      isAllowedExternalUrl(book.copyright.attributionUrl));
    return;
  }
  check((book.source === 'opds' || ONLINE_SEARCH_SOURCES.includes(book.source)) && !book.localPath &&
    ['public_domain', 'open_access', 'catalog_external'].includes(book.copyright.tier) &&
    isAllowedExternalUrl(book.copyright.attributionUrl));
  for (const url of Object.values(book.formats)) {
    if (url == null) continue;
    check(isAllowedExternalUrl(url));
    const u = new URL(url);
    check(u.protocol === 'https:' && !u.port && !u.username && !u.password);
    if (book.source === 'gutenberg') check(u.hostname === 'www.gutenberg.org');
    if (book.source === 'arxiv') check(u.hostname === 'arxiv.org');
  }
}
function validateSettings(patch: Partial<ReaderSettings>) {
  check(patch && typeof patch === 'object' && !Array.isArray(patch));
  for (const [k, v] of Object.entries(patch)) check(validSetting(k, v));
}
export function registerIpcHandlers() {
  const userDataDir = app.getPath('userData');
  const booksDir = path.join(userDataDir, 'books');
  const store = createLibraryStore(userDataDir);
  const cacheManager = createCacheManager(booksDir);
  const startupSettings = store.getCacheSettings();
  // 即使处于仅内存模式，启动时仍应清理之前遗留在磁盘上的过期临时缓存。
  void cacheManager.cleanup(startupSettings).catch(() => {});
  ipcMain.handle(C.CACHE_STATS, () => cacheManager.getStats(store.getCacheSettings()));
  ipcMain.handle(C.CACHE_CLEANUP, () => cacheManager.cleanup(store.getCacheSettings()));
  ipcMain.handle(C.CACHE_CLEAR, () => {
    clearOnlineMemoryCache(booksDir);
    return cacheManager.clearOnlineCache(store.getCacheSettings());
  });
  ipcMain.handle(C.OPDS_TEST, (_, url) => {
    check(isAllowedSourceTemplate(url));
    return testOpdsFeed(url);
  });
  ipcMain.handle(C.CUSTOM_RULE_TEST, (_, rule) => {
    const validated = validateCustomRuleSource(rule);
    check(validated.ok);
    return testCustomRuleSource(validated.rule);
  });
  const activeImportFetches = new Map<string, AbortController>();
  ipcMain.handle(C.CUSTOM_SOURCE_FETCH_URL, async ({ sender }, url, opts?: { jobId?: string }) => {
    check(isAllowedSourceTemplate(url));
    check(opts === undefined || (opts && typeof opts === 'object' && !Array.isArray(opts)));
    const jobId = opts?.jobId === undefined ? randomUUID() : id(opts.jobId);
    const controller = new AbortController();
    activeImportFetches.get(jobId)?.abort();
    activeImportFetches.set(jobId, controller);
    const stop = () => controller.abort();
    sender.once('destroyed', stop);
    try {
      return await fetchCustomSourceFromUrl(url, undefined, controller.signal, {
        onProgress: ev => {
          if (!sender.isDestroyed() && !controller.signal.aborted) sender.send(C.CUSTOM_SOURCE_IMPORT_PROGRESS, { ...ev, jobId });
        },
      });
    } finally {
      sender.removeListener('destroyed', stop);
      if (activeImportFetches.get(jobId) === controller) activeImportFetches.delete(jobId);
    }
  });
  ipcMain.handle(C.CUSTOM_SOURCE_FETCH_URL_CANCEL, (_, jobId) => {
    activeImportFetches.get(id(jobId))?.abort();
    activeImportFetches.delete(jobId);
  });
  ipcMain.handle(C.CUSTOM_SOURCE_PICK_JSON, async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const filePath = result.filePaths[0];
    check(path.isAbsolute(filePath) && /\.json$/i.test(filePath));
    const stat = await fs.stat(filePath);
    check(stat.isFile());
    if (stat.size > MAX_CUSTOM_IMPORT_BYTES) throw new Error(customImportLimitError(MAX_CUSTOM_IMPORT_BYTES, 'file'));
    const content = await fs.readFile(filePath, 'utf8');
    if (Buffer.byteLength(content, 'utf8') > MAX_CUSTOM_IMPORT_BYTES) throw new Error(customImportLimitError(MAX_CUSTOM_IMPORT_BYTES, 'file'));
    return { name: path.basename(filePath), content, byteLength: stat.size };
  });
  ipcMain.handle(C.SOURCES_HEALTH_CHECK, (_, sources) => {
    check(sources === undefined || validSetting('enabledSources', sources));
    const settings = store.getSettings();
    return checkSourceHealth({
      sources: (sources as BookSource[] | undefined) ?? [],
      customOpdsFeeds: settings.customOpdsFeeds,
      customRuleSources: settings.customRuleSources,
      googleBooksApiKey: settings.googleBooksApiKey,
    });
  });
  const pending = new Map<string, NodeJS.Immediate>();
  function trustedBook(book: BookRecord) {
    validateBook(book);
    if (book.source !== 'local') return book;
    const local = store.getBook(book.id)?.book;
    check(local?.source === 'local' && local.localPath === book.localPath);
    return local;
  }
  async function importPaths(paths: string[]) {
    check(Array.isArray(paths) && paths.length <= 500);
    for (const p of paths) {
      check(text(p) && path.isAbsolute(p) && !/^[\\/]{2}/.test(p) && /\.(epub|pdf|txt|md)$/i.test(p) &&
        !p.slice(path.parse(p).root.length).includes(':') && (await fs.lstat(p)).isFile());
    }
    const entries = [];
    for (const p of paths) entries.push(store.addBook(await importLocalBookFile(p, booksDir), true));
    return entries;
  }
  ipcMain.handle(C.SEARCH_START, ({ sender }, q: SearchQuery) => {
    check(q && text(q.query) && q.query.length <= 512 &&
      (q.sources === undefined || validSetting('enabledSources', q.sources)) &&
      (q.timeoutMs === undefined || (Number.isSafeInteger(q.timeoutMs) && q.timeoutMs > 0 && q.timeoutMs <= 2147483647)) &&
      (q.language === undefined || LANGUAGE_OPTIONS.some(o => o.value === q.language)) &&
      (q.freeFullTextOnly === undefined || typeof q.freeFullTextOnly === 'boolean') &&
      (q.limitPerSource === undefined || (Number.isInteger(q.limitPerSource) && q.limitPerSource > 0 && q.limitPerSource <= 100)));
    const searchId = randomUUID();
    const settings = store.getSettings();
    const query: SearchQuery = {
      ...q, sources: q.sources ?? settings.enabledSources,
      customOpdsFeeds: !q.sources || q.sources.includes('opds') ? settings.customOpdsFeeds : [],
      customRuleSources: !q.sources || q.sources.includes('custom_rule') ? settings.customRuleSources : [],
      googleBooksApiKey: settings.googleBooksApiKey,
    };
    // 先让界面拿到编号，再发送可能立即命中缓存的结果。
    pending.set(searchId, setImmediate(() => {
      pending.delete(searchId);
      if (sender.isDestroyed()) return;
      const stop = () => cancelSearch(searchId);
      sender.once('destroyed', stop);
      void runFederatedSearch(searchId, query, event => {
        if (!sender.isDestroyed()) sender.send(C.SEARCH_CHUNK, event);
      }).finally(() => sender.removeListener('destroyed', stop));
    }));
    return { searchId };
  });
  ipcMain.handle(C.SEARCH_CANCEL, (_, key) => {
    clearImmediate(pending.get(id(key)));
    pending.delete(key);
    cancelSearch(key);
  });
  ipcMain.handle(C.CATALOG_GET, () => getCuratedCatalog());
  ipcMain.handle(C.BOOK_LOAD, async ({ sender }, input) => {
    const book = trustedBook(input);
    const cacheSettings = store.getCacheSettings();
    const result = await loadBookContent(book, booksDir, undefined, {
      cacheSettings, cacheManager,
      customRuleSources: book.source === 'custom_rule' ? store.getSettings().customRuleSources : undefined,
      onProgress: progress => {
        if (!sender.isDestroyed()) sender.send(C.BOOK_LOAD_PROGRESS, progress);
      },
    });
    store.addBook(book, book.source === 'local' || !cacheSettings?.memoryOnly, true);
    return result;
  });
  const activeBookDownloads = new Map<string, AbortController>();
  ipcMain.handle(C.BOOK_LOAD_CHAPTER, async (_, input, chapterIndex: number) => {
    const book = trustedBook(input);
    check(Number.isSafeInteger(chapterIndex) && chapterIndex >= 0);
    const cacheSettings = store.getCacheSettings();
    return loadBookChapter(book, chapterIndex, booksDir, undefined, {
      cacheSettings,
      cacheManager,
      customRuleSources: book.source === 'custom_rule' ? store.getSettings().customRuleSources : undefined,
    });
  });
  ipcMain.handle(C.BOOK_DOWNLOAD_ALL, async ({ sender }, input) => {
    const book = trustedBook(input);
    activeBookDownloads.get(book.id)?.abort();
    const controller = new AbortController();
    activeBookDownloads.set(book.id, controller);
    const cacheSettings = store.getCacheSettings();
    try {
      const result = await downloadAllBookChapters(book, booksDir, controller.signal, {
        cacheSettings,
        cacheManager,
        customRuleSources: book.source === 'custom_rule' ? store.getSettings().customRuleSources : undefined,
        onDownloadProgress: ev => {
          if (!sender.isDestroyed()) sender.send(C.BOOK_DOWNLOAD_PROGRESS, ev);
        },
      });
      store.addBook(book, book.source === 'local' || !cacheSettings?.memoryOnly, true);
      return result;
    } finally {
      if (activeBookDownloads.get(book.id) === controller) activeBookDownloads.delete(book.id);
    }
  });
  ipcMain.handle(C.BOOK_DOWNLOAD_ALL_CANCEL, (_, bookId: string) => {
    const key = id(bookId);
    activeBookDownloads.get(key)?.abort();
    activeBookDownloads.delete(key);
  });
  ipcMain.handle(C.BOOK_READ_PDF, (_, key) => readBookPdfBytes(id(key), booksDir));
  ipcMain.handle(C.LIBRARY_LIST, () => Promise.all(store.listLibrary().map(async entry => {
    if (entry.book.source === 'local' && isBundledPath(entry.book.localPath)) return { ...entry, cached: true };
    if (!entry.cached || entry.book.source === 'local') return entry;
    const file = path.join(booksDir, hashBookId(entry.book.id), 'content.json');
    return { ...entry, cached: await fs.access(file).then(() => true, () => false) };
  })));
  ipcMain.handle(C.LIBRARY_ADD, async (_, input, download = false) => {
    const book = trustedBook(input);
    check(typeof download === 'boolean');
    const cacheSettings = store.getCacheSettings();
    if (download) await loadBookContent(book, booksDir, undefined, {
      cacheSettings, cacheManager,
      customRuleSources: book.source === 'custom_rule' ? store.getSettings().customRuleSources : undefined,
    });
    return store.addBook(book, download && !cacheSettings?.memoryOnly);
  });
  ipcMain.handle(C.LIBRARY_REMOVE, (_, key) => store.removeBook(id(key)));
  ipcMain.handle(C.LIBRARY_UPDATE, (_, key, patch) => {
    check(patch && typeof patch === 'object' &&
      (Object.getPrototypeOf(patch) === Object.prototype || Object.getPrototypeOf(patch) === null));
    return store.updateBook(id(key), patch);
  });
  ipcMain.handle(C.LIBRARY_RESTORE_SAMPLES, () => store.restoreBundledBooks());
  ipcMain.handle(C.PROGRESS_SAVE, (_, p: ReadingProgress) => {
    check(p && id(p.bookId) && Number.isSafeInteger(p.chapterIndex) && p.chapterIndex >= 0 &&
      range(p.percent, 100) && range(p.scrollFraction, 1) && text(p.updatedAt) && Number.isFinite(Date.parse(p.updatedAt)) &&
      [p.pdfPage, p.totalPages].every(n => n === undefined || (Number.isSafeInteger(n) && n >= 0)) &&
      (p.minutesReadDelta === undefined || range(p.minutesReadDelta, 1440)));
    store.saveProgress(p);
  });
  ipcMain.handle(C.ANNOTATIONS_LIST, (_, key) => store.listAnnotations(key === undefined ? undefined : id(key)));
  ipcMain.handle(C.ANNOTATION_SAVE, (_, a: SaveAnnotationInput) => {
    check(a && id(a.bookId) && text(a.bookTitle) && typeof a.bookAuthor === 'string' && typeof a.chapterTitle === 'string' &&
      text(a.quote) && Number.isSafeInteger(a.chapterIndex) && a.chapterIndex >= 0 && (!a.id || text(a.id)) &&
      (a.note === undefined || typeof a.note === 'string') && ['amber', 'sage', 'rose', 'sky'].includes(a.color));
    return store.saveAnnotation(a);
  });
  ipcMain.handle(C.ANNOTATION_DELETE, (_, key) => store.deleteAnnotation(id(key)));
  ipcMain.handle(C.ANNOTATIONS_EXPORT_MD, async (_, key) => {
    const markdown = store.formatAnnotationsMarkdown(key === undefined ? undefined : id(key));
    const { canceled, filePath } = await dialog.showSaveDialog({
      defaultPath: '寰宇书阁-阅读摘录.md', filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (canceled || !filePath) return { canceled: true, markdown };
    check(path.isAbsolute(filePath) && /\.md$/i.test(filePath));
    await fs.writeFile(filePath, markdown, 'utf8');
    return { canceled, filePath, markdown };
  });
  ipcMain.handle(C.SETTINGS_GET, () => store.getSettings());
  ipcMain.handle(C.SETTINGS_UPDATE, async (_, patch) => {
    validateSettings(patch);
    const settings = await store.updateSettingsAsync(patch);
    if (patch.customOpdsFeeds !== undefined || patch.customRuleSources !== undefined) return settings;
    const { customOpdsFeeds, customRuleSources, ...light } = settings;
    return light;
  });
  ipcMain.handle(C.LOCAL_IMPORT_DIALOG, async () => {
    const result = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'],
      filters: [{ name: '电子书', extensions: ['epub', 'pdf', 'txt', 'md'] }] });
    return result.canceled ? [] : importPaths(result.filePaths);
  });
  ipcMain.handle(C.LOCAL_IMPORT_PATHS, (_, paths) => importPaths(paths));
  ipcMain.handle(C.OPEN_EXTERNAL, (_, url) => { check(isAllowedExternalUrl(url)); return shell.openExternal(url); });
  ipcMain.handle(C.WINDOW_CONTROL, ({ sender }, action) => {
    const win = BrowserWindow.fromWebContents(sender);
    if (!win || win.isDestroyed()) return false;
    switch (action) {
      case 'minimize': win.minimize(); return true;
      case 'maximize': if (win.isMaximized()) win.unmaximize(); else win.maximize(); return win.isMaximized();
      case 'close': win.close(); return true;
      case 'isMaximized': return win.isMaximized();
      default: throw new TypeError('未知窗口操作');
    }
  });
  ipcMain.handle(C.STATS_GET, () => store.getStats());
  ipcMain.handle(C.APP_META, () => ({ version: app.getVersion(), platform: process.platform, userDataDir }));
}
