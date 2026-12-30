import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { getBundledBookContent, isBundledPath } from '../../shared/bundledBooks';
import type { BookDownloadProgressEvent, BookLoadProgressEvent, BookRecord, CacheSettings, ChapterContent, CustomRuleSource, LoadedBookContent } from '../../shared/types';
import type { createCacheManager } from '../store/cacheManager';
import { fetchCtextChapters } from '../providers/chineseProviders';
import { hashBookId } from '../store/libraryStore';
import { fetchBuffer } from '../net/httpClient';
import { resolveArchiveDownload } from '../providers/internetArchive';
import { fetchWikisourceChapters } from '../providers/wikisource';
import { fetchDaizhigeMarkdown } from '../providers/daizhigeProvider';
import { fetchPoetryChapters } from '../providers/poetryProvider';
import { fetchCustomRuleChapters, fetchCustomRuleOneChapter } from '../providers/customRuleProvider';
import { parseEpubBuffer } from './epubParser';
import { chapterFromHtml, detectStartChapterIndex, parseHtmlToChapters, parseMarkdownToChapters, parsePlainTextToChapters, sanitizeBookHtml, splitHtmlSectionByChapterHeadings } from './htmlTextParser';

const SCHEMA_VERSION = 3;
interface LoadOptions {
  cacheSettings?: CacheSettings;
  onProgress?: (event: BookLoadProgressEvent) => void;
  cacheManager?: ReturnType<typeof createCacheManager>;
  customRuleSources?: CustomRuleSource[];
}
const memory = new Map<string, { content: LoadedBookContent; pdf?: Uint8Array }>();
function memoryHit(key: string) {
  const hit = memory.get(key);
  if (hit) {
    memory.delete(key);
    memory.set(key, hit);
  }
  return hit;
}
export function clearOnlineMemoryCache(booksDir: string) {
  for (const [key, { content }] of memory) {
    if (content.source !== 'local' && key === path.resolve(booksDir, hashBookId(content.bookId))) memory.delete(key);
  }
}

function inside(root: string, ...parts: string[]) {
  const dest = path.resolve(root, ...parts);
  const relative = path.relative(path.resolve(root), dest);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
    throw new Error('路径超出书库范围');
  return dest;
}
async function checkedRead(root: string, file: string) {
  return fs.readFile(inside(await fs.realpath(root), await fs.realpath(file)));
}
async function atomicWrite(file: string, bytes: string | Uint8Array) {
  const temp = file + '.' + randomUUID() + '.tmp';
  await fs.writeFile(temp, bytes, { flag: 'wx' });
  await fs.rename(temp, file);
}
export async function readBookPdfBytes(bookId: string, booksDir: string): Promise<Uint8Array> {
  const dir = inside(booksDir, hashBookId(bookId));
  return memoryHit(dir)?.pdf ?? checkedRead(booksDir, inside(dir, 'book.pdf'));
}
const textDecoder = new TextDecoder();
function isPdfBytes(bytes: Uint8Array): boolean {
  const head = textDecoder.decode(bytes.subarray(0, 1024));
  return head.includes('%PDF-');
}
async function parse(bytes: Uint8Array, format: string, title: string) {
  switch (format) {
    case 'epub': return parseEpubBuffer(bytes);
    case 'htm':
    case 'html': return parseHtmlToChapters(textDecoder.decode(bytes), title);
    case 'md': return parseMarkdownToChapters(textDecoder.decode(bytes), title);
    case 'txt': return parsePlainTextToChapters(textDecoder.decode(bytes), title);
    default: throw new Error('不支持的书籍格式');
  }
}

export async function loadBookContent(
  book: BookRecord, booksDir: string, signal?: AbortSignal, opts: LoadOptions = {},
): Promise<LoadedBookContent> {
  function progress(stage: BookLoadProgressEvent['stage'], message: string, percent?: number) {
    opts.onProgress?.({ bookId: book.id, stage, message, percent });
  }
  try {
    progress('checking_cache', '检查缓存', 5);
    const result = await load();
    progress('ready', '已就绪', 100);
    // 正文缓存可能早于书架上的书名、作者编辑。
    return result.fromCache && book.source === 'local'
      ? { ...result, title: book.title, authors: [...book.authors] } : result;
  } catch (error) {
    progress('error', error instanceof Error ? error.message : '加载失败');
    throw error;
  }

  async function load(): Promise<LoadedBookContent> {
    signal?.throwIfAborted();
    if (book.source === 'local' && isBundledPath(book.localPath)) {
      const content = getBundledBookContent(book.localPath);
      if (!content) throw new Error('未找到内置示例书内容');
      return content;
    }
    if (!book.copyright.readableInApp || book.copyright.tier === 'catalog_external' ||
      (book.source === 'open_library' && !book.iaIdentifier))
      throw Object.assign(new Error('EXTERNAL_ONLY 请前往官方书目阅读'), { code: 'EXTERNAL_ONLY' });
    const dir = inside(booksDir, hashBookId(book.id));
    const json = inside(dir, 'content.json');
    const pdfPath = inside(dir, 'book.pdf');
    const memoryOnly = opts.cacheSettings?.memoryOnly === true;
    const local = book.source === 'local';
    const touch = (size: number) => opts.cacheManager?.touchEntry(book.id, size, local);
    if (memoryOnly) {
      const hit = memoryHit(dir);
      if (hit) return { ...hit.content, fromCache: true };
    } else {
      memory.delete(dir);
      try {
        const bytes = await checkedRead(booksDir, json);
        const cached: LoadedBookContent & { schemaVersion?: number } = JSON.parse(bytes.toString());
        if (cached?.schemaVersion === SCHEMA_VERSION && cached.bookId === book.id && cached.source === book.source) {
          if (cached.format === 'pdf') {
            const stat = await fs.stat(inside(await fs.realpath(booksDir), await fs.realpath(pdfPath)));
            if (stat.isFile() && stat.size) {
              await touch(bytes.length + stat.size);
              return { ...cached, fromCache: true, pdfPath };
            }
          } else if (cached.chapters?.length) {
            const isLegacyTruncatedCustom = book.source === 'custom_rule'
              && cached.chapters.every(c => !c.sourceUrl);
            if (!isLegacyTruncatedCustom) {
              await touch(bytes.length);
              return { ...cached, fromCache: true,
                startChapterIndex: cached.startChapterIndex ?? detectStartChapterIndex(cached.chapters, book.title) };
            }
          }
        }
      } catch (err) {
        if (!(err instanceof SyntaxError) && (err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
    }

    let chapters: ChapterContent[] = [];
    let pdf: Uint8Array | undefined;
    let parsing = false;
    function beginParsing() {
      if (!parsing) progress('parsing', '解析正文', 75);
      parsing = true;
    }
    async function consume(bytes: Uint8Array, format: string) {
      beginParsing();
      if (format === 'pdf') {
        if (!isPdfBytes(bytes)) throw new Error('无效的 PDF 文件');
        pdf = bytes;
      } else chapters = await parse(bytes, format, book.title);
    }
    progress('downloading', local ? '读取本地文件' : '下载书籍', 20);
    if (book.source === 'local') {
      if (!book.localPath) throw new Error('本地书籍路径为空');
      await consume(await checkedRead(booksDir, inside(booksDir, book.localPath)), path.extname(book.localPath).slice(1).toLowerCase());
    } else if (book.source === 'wikisource' || book.source === 'ctext') {
      const fetchChapters = book.source === 'ctext' ? fetchCtextChapters : fetchWikisourceChapters;
      const fetched = await fetchChapters(book, signal);
      beginParsing();
      chapters = fetched.map((c, i) => chapterFromHtml(c.title, sanitizeBookHtml(c.html), i));
      if (chapters.length === 1) {
        const split = splitHtmlSectionByChapterHeadings(chapters[0].html, chapters[0].title);
        if (split.length > 1) chapters = split.map((c, i) => chapterFromHtml(c.title, c.html, i));
      }
    } else if (book.source === 'daizhige') {
      const markdown = await fetchDaizhigeMarkdown(book, signal);
      beginParsing();
      chapters = parseMarkdownToChapters(markdown, book.title);
    } else if (book.source === 'chinese_poetry') {
      const fetched = await fetchPoetryChapters(book, signal);
      beginParsing();
      chapters = fetched.map((c, i) => chapterFromHtml(c.title, sanitizeBookHtml(c.html), i));
    } else if (book.source === 'custom_rule') {
      const rule = (opts.customRuleSources ?? []).find((item) => item.id === book.customSourceId);
      if (!rule) throw new Error('未找到对应的自定义规则');
      beginParsing();
      chapters = await fetchCustomRuleChapters(book, rule, signal);
    } else if (book.source === 'internet_archive' || book.source === 'open_library') {
      const file = await resolveArchiveDownload(book.iaIdentifier ?? book.sourceId, signal, {
        verifiedPublicDomain: book.source === 'open_library' && book.copyright.tier === 'public_domain' && !!book.iaIdentifier,
      });
      if (!file) throw new Error('档案馆暂无已验证公版或开放许可的可读文件');
      await consume(await fetchBuffer(file.url, { signal }), file.format);
    } else {
      let lastError: unknown;
      for (const fmt of ['epub', 'html', 'txt', 'md', 'pdf'] as const) {
        const url = book.formats[fmt];
        if (!url) continue;
        try {
          await consume(await fetchBuffer(url, { signal }), fmt);
          if (pdf || chapters.length) break;
        } catch (err) { signal?.throwIfAborted(); lastError = err; }
      }
      if (!pdf && !chapters.length && lastError) throw lastError;
    }
    signal?.throwIfAborted();
    if (!pdf && !chapters.length) throw new Error('没有找到可阅读的正文');
    const result: LoadedBookContent = {
      bookId: book.id, source: book.source, title: book.title, authors: book.authors, language: book.language,
      chapters, format: pdf ? 'pdf' : 'chapters', totalWords: chapters.reduce((n, c) => n + c.wordCount, 0),
      cachedAt: new Date().toISOString(), fromCache: false,
    };
    if (!pdf) result.startChapterIndex = detectStartChapterIndex(chapters, book.title);
    if (memoryOnly) {
      memory.set(dir, { content: result, pdf });
      if (memory.size > 8) memory.delete(memory.keys().next().value!);
    } else {
      await fs.mkdir(dir, { recursive: true });
      const root = await fs.realpath(booksDir);
      if (path.relative(root, await fs.realpath(dir)) !== hashBookId(book.id)) throw new Error('缓存目录无效');
      if (pdf) {
        await atomicWrite(pdfPath, pdf);
        result.pdfPath = pdfPath;
      }
      const data = JSON.stringify({ ...result, schemaVersion: SCHEMA_VERSION });
      await atomicWrite(json, data);
      await touch(Buffer.byteLength(data) + (pdf?.length ?? 0));
    }
    return result;
  }
}
export { loadBookContent as loadBook };


const inFlightChapters = new Map<string, Promise<ChapterContent>>();
const bookWriteChains = new Map<string, Promise<void>>();

function queueBookWrite(key: string, fn: () => Promise<void>): Promise<void> {
  const prev = bookWriteChains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  bookWriteChains.set(key, next);
  next.finally(() => {
    if (bookWriteChains.get(key) === next) bookWriteChains.delete(key);
  });
  return next;
}

async function persistBookContent(
  book: BookRecord,
  content: LoadedBookContent,
  booksDir: string,
  opts: LoadOptions,
): Promise<void> {
  const dir = inside(booksDir, hashBookId(book.id));
  const json = inside(dir, 'content.json');
  const memoryOnly = opts.cacheSettings?.memoryOnly === true;
  if (memoryOnly) {
    const existing = memory.get(dir);
    memory.set(dir, { content, pdf: existing?.pdf });
    return;
  }
  await queueBookWrite(dir, async () => {
    await fs.mkdir(dir, { recursive: true });
    const root = await fs.realpath(booksDir);
    if (path.relative(root, await fs.realpath(dir)) !== hashBookId(book.id)) throw new Error('缓存目录无效');
    const data = JSON.stringify({ ...content, schemaVersion: SCHEMA_VERSION });
    await atomicWrite(json, data);
    await opts.cacheManager?.touchEntry(book.id, Buffer.byteLength(data), book.source === 'local');
  });
}

export async function loadBookChapter(
  book: BookRecord,
  chapterIndex: number,
  booksDir: string,
  signal?: AbortSignal,
  opts: LoadOptions = {},
): Promise<ChapterContent> {
  const key = book.id + ':' + chapterIndex;
  const existing = inFlightChapters.get(key);
  if (existing) return existing;

  const work = (async () => {
    const content = await loadBookContent(book, booksDir, signal, opts);
    const ch = content.chapters[chapterIndex];
    if (!ch) throw new Error('章节索引超出范围');
    if (ch.loaded !== false && ch.html) return ch;
    if (book.source !== 'custom_rule' || !ch.sourceUrl) return ch;
    const rule = (opts.customRuleSources ?? []).find((item) => item.id === book.customSourceId);
    if (!rule) throw new Error('未找到对应的自定义规则');

    const nextChapterUrl = content.chapters[chapterIndex + 1]?.sourceUrl;
    const fetched = await fetchCustomRuleOneChapter(ch.sourceUrl, ch.title, chapterIndex, rule, { nextChapterUrl, signal });

    // Re-read latest cached content before writing so parallel chapter loads never clobber each other.
    const latest = await loadBookContent(book, booksDir, undefined, opts);
    const updatedChapters = latest.chapters.slice();
    updatedChapters[chapterIndex] = fetched;
    const updated: LoadedBookContent = {
      ...latest,
      chapters: updatedChapters,
      totalWords: updatedChapters.reduce((n, c) => n + c.wordCount, 0),
    };
    await persistBookContent(book, updated, booksDir, opts);
    return fetched;
  })();

  inFlightChapters.set(key, work);
  work.finally(() => {
    if (inFlightChapters.get(key) === work) inFlightChapters.delete(key);
  });
  return work;
}

function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return; }
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });
}

export async function downloadAllBookChapters(
  book: BookRecord,
  booksDir: string,
  signal?: AbortSignal,
  opts: LoadOptions & { onDownloadProgress?: (event: BookDownloadProgressEvent) => void; batchDelayMs?: number } = {},
): Promise<LoadedBookContent> {
  const content = await loadBookContent(book, booksDir, signal, opts);
  const total = content.chapters.length;
  if (book.source !== 'custom_rule') {
    opts.onDownloadProgress?.({ bookId: book.id, loaded: total, total, failed: 0, done: true });
    return content;
  }
  const rule = (opts.customRuleSources ?? []).find((item) => item.id === book.customSourceId);
  if (!rule) throw new Error('未找到对应的自定义规则');

  const chapters = content.chapters.slice();
  const pendingIndices: number[] = [];
  let loaded = 0;
  for (let i = 0; i < chapters.length; i++) {
    if (chapters[i].loaded === false && chapters[i].sourceUrl) {
      pendingIndices.push(i);
    } else {
      loaded += 1;
    }
  }
  opts.onDownloadProgress?.({ bookId: book.id, loaded, total, failed: 0 });

  const BATCH = 3;
  const baseDelay = opts.batchDelayMs ?? 120;
  let dirtySinceSave = 0;
  const failedFirstPass: number[] = [];

  try {
    for (let i = 0; i < pendingIndices.length; i += BATCH) {
      if (signal?.aborted) break;
      const slice = pendingIndices.slice(i, i + BATCH);
      let batchErrors = 0;
      const fetched = await Promise.all(slice.map(async (idx) => {
        const ch = chapters[idx];
        const nextChapterUrl = chapters[idx + 1]?.sourceUrl;
        try {
          return await fetchCustomRuleOneChapter(ch.sourceUrl!, ch.title, idx, rule, { nextChapterUrl, signal, retries: 2 });
        } catch {
          batchErrors += 1;
          return ch;
        }
      }));
      fetched.forEach((ch, offset) => {
        const idx = slice[offset];
        if (ch.loaded !== false) {
          chapters[idx] = ch;
          loaded += 1;
          dirtySinceSave += 1;
        } else {
          failedFirstPass.push(idx);
        }
      });
      opts.onDownloadProgress?.({ bookId: book.id, loaded, total, failed: failedFirstPass.length });
      if (dirtySinceSave >= 50) {
        dirtySinceSave = 0;
        await persistBookContent(book, {
          ...content,
          chapters: chapters.slice(),
          totalWords: chapters.reduce((n, c) => n + c.wordCount, 0),
        }, booksDir, opts);
      }
      if (i + BATCH < pendingIndices.length && !signal?.aborted) {
        await waitMs(batchErrors > 0 ? Math.max(baseDelay, 600) : baseDelay, signal);
      }
    }

    // Automatic gentle retry pass for any chapters that failed due to transient rate-limiting.
    if (failedFirstPass.length > 0 && !signal?.aborted) {
      let remainingFailed = failedFirstPass.length;
      for (const idx of failedFirstPass) {
        if (signal?.aborted) break;
        const ch = chapters[idx];
        if (!ch?.sourceUrl || ch.loaded !== false) continue;
        const nextChapterUrl = chapters[idx + 1]?.sourceUrl;
        try {
          const retried = await fetchCustomRuleOneChapter(ch.sourceUrl, ch.title, idx, rule, { nextChapterUrl, signal, retries: 2 });
          chapters[idx] = retried;
          loaded += 1;
          remainingFailed -= 1;
          dirtySinceSave += 1;
          opts.onDownloadProgress?.({ bookId: book.id, loaded, total, failed: remainingFailed });
        } catch {
          // Keep unloaded so user can retry individually or resume full-book cache later.
        }
        if (!signal?.aborted) await waitMs(Math.min(300, baseDelay * 2), signal);
      }
    }
  } finally {
    const finalFailed = chapters.filter((c) => c.loaded === false && c.sourceUrl).length;
    const finalContent: LoadedBookContent = {
      ...content,
      chapters,
      totalWords: chapters.reduce((n, c) => n + c.wordCount, 0),
    };
    if (dirtySinceSave > 0) {
      await persistBookContent(book, finalContent, booksDir, opts).catch(() => {});
    }
    opts.onDownloadProgress?.({
      bookId: book.id,
      loaded,
      total,
      failed: finalFailed,
      done: true,
      canceled: Boolean(signal?.aborted),
    });
  }
  return {
    ...content,
    chapters,
    totalWords: chapters.reduce((n, c) => n + c.wordCount, 0),
  };
}
