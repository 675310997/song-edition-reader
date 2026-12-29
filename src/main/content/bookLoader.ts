import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { BookRecord, ChapterContent, LoadedBookContent } from '../../shared/types';
import { hashBookId } from '../store/libraryStore';
import { fetchBuffer } from '../net/httpClient';
import { resolveArchiveDownload } from '../providers/internetArchive';
import { fetchWikisourceChapters } from '../providers/wikisource';
import { parseEpubBuffer } from './epubParser';
import { chapterFromHtml, detectStartChapterIndex, parseHtmlToChapters, parseMarkdownToChapters, parsePlainTextToChapters, sanitizeBookHtml, splitHtmlSectionByChapterHeadings } from './htmlTextParser';

const PARSER_VERSION = 2;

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
  return checkedRead(booksDir, inside(booksDir, hashBookId(bookId), 'book.pdf'));
}
async function parse(bytes: Buffer, format: string, title: string) {
  switch (format) {
    case 'epub': return parseEpubBuffer(bytes);
    case 'htm':
    case 'html': return parseHtmlToChapters(bytes.toString(), title);
    case 'md': return parseMarkdownToChapters(bytes.toString(), title);
    case 'txt': return parsePlainTextToChapters(bytes.toString(), title);
    default: throw new Error('不支持的书籍格式');
  }
}
export async function loadBookContent(book: BookRecord, booksDir: string, signal?: AbortSignal): Promise<LoadedBookContent> {
  if (!book.copyright.readableInApp || book.copyright.tier === 'catalog_external' ||
    (book.source === 'open_library' && !book.iaIdentifier))
    throw Object.assign(new Error('EXTERNAL_ONLY 请前往官方书目阅读'), { code: 'EXTERNAL_ONLY' });
  const dir = inside(booksDir, hashBookId(book.id));
  await fs.mkdir(dir, { recursive: true });
  inside(await fs.realpath(booksDir), await fs.realpath(dir));
  const json = inside(booksDir, dir, 'content.json');
  const pdfPath = inside(booksDir, dir, 'book.pdf');
  const base = { bookId: book.id, source: book.source, title: book.title, authors: book.authors, language: book.language };
  try {
    const cached: LoadedBookContent & { parserVersion?: number } = JSON.parse((await checkedRead(booksDir, json)).toString());
    if (
      cached.parserVersion === PARSER_VERSION &&
      cached.bookId === book.id &&
      cached.source === book.source &&
      cached.chapters?.length
    ) {
      return {
        ...cached,
        fromCache: true,
        startChapterIndex: typeof cached.startChapterIndex === 'number'
          ? cached.startChapterIndex
          : detectStartChapterIndex(cached.chapters, book.title),
      };
    }
  } catch (err) {
    if (!(err instanceof SyntaxError) && (err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  try {
    const stat = await fs.stat(inside(await fs.realpath(booksDir), await fs.realpath(pdfPath)));
    if (stat.isFile() && stat.size) return { ...base, format: 'pdf', chapters: [], totalWords: 0, pdfPath,
      cachedAt: stat.mtime.toISOString(), fromCache: true };
  } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err; }

  let chapters: ChapterContent[] = [];
  let pdf: Buffer | undefined;
  if (book.source === 'gutenberg') {
    let lastError: unknown;
    for (const fmt of ['epub', 'html', 'txt'] as const) {
      const url = book.formats[fmt];
      if (!url) continue;
      try {
        chapters = await parse(await fetchBuffer(url, { signal }), fmt, book.title);
        if (chapters.length) break;
      } catch (err) { signal?.throwIfAborted(); lastError = err; }
    }
    if (!chapters.length && lastError) throw lastError;
  } else if (book.source === 'wikisource') {
    const fetched = (await fetchWikisourceChapters(book, signal)).map(c => ({ ...c, html: sanitizeBookHtml(c.html) }));
    if (fetched.length === 1) {
      const split = splitHtmlSectionByChapterHeadings(fetched[0].html, fetched[0].title);
      chapters = split.length > 1
        ? split.map((section, index) => chapterFromHtml(section.title, section.html, index))
        : fetched;
    } else {
      chapters = fetched;
    }
  } else if (book.source === 'arxiv') {
    if (!book.formats.pdf) throw new Error('缺少论文链接');
    pdf = await fetchBuffer(book.formats.pdf, { signal });
  } else if (book.source === 'local') {
    if (!book.localPath) throw new Error('本地书籍路径为空');
    const bytes = await checkedRead(booksDir, inside(booksDir, book.localPath));
    const fmt = path.extname(book.localPath).slice(1).toLowerCase();
    if (fmt === 'pdf') pdf = bytes;
    else chapters = await parse(bytes, fmt, book.title);
  } else {
    const verifiedPublicDomain =
      book.source === 'open_library' &&
      book.copyright.tier === 'public_domain' &&
      Boolean(book.iaIdentifier);
    const file = await resolveArchiveDownload(book.iaIdentifier ?? book.sourceId, signal, {
      verifiedPublicDomain,
    });
    if (!file) throw new Error('档案馆暂无已验证公版或开放许可的可读文件');
    const bytes = await fetchBuffer(file.url, { signal });
    if (file.format === 'pdf') pdf = bytes;
    else chapters = await parse(bytes, file.format, book.title);
  }
  signal?.throwIfAborted();
  if (!pdf && !chapters.length) throw new Error('没有找到可阅读的正文');
  const result: LoadedBookContent = {
    ...base, chapters, format: pdf ? 'pdf' : 'chapters', totalWords: chapters.reduce((n, c) => n + c.wordCount, 0),
    cachedAt: new Date().toISOString(), fromCache: false,
  };
  if (pdf) {
    if (!pdf.subarray(0, 1024).includes('%PDF-')) throw new Error('无效的 PDF 文件');
    await atomicWrite(pdfPath, pdf);
    result.pdfPath = pdfPath;
  } else {
    result.startChapterIndex = detectStartChapterIndex(chapters, book.title);
    await atomicWrite(json, JSON.stringify({ ...result, parserVersion: PARSER_VERSION }));
  }
  return result;
}
export { loadBookContent as loadBook };
