import type { BookRecord, SearchQuery } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';
import { fetchText } from '../net/httpClient';
import { normalizeChineseQuery } from './chineseProviders';

// 100% 同构模块：仅依赖 httpClient 与纯 JS 解析，无 node:* 导入。
const CACHE_TTL_MS = 30 * 60 * 1000;

interface MarkdownListSource {
  id: string;
  lang: string;
  raw: string;
  cdn: string;
}

const LIST_SOURCES: MarkdownListSource[] = [
  {
    id: 'zh-cn-readme',
    lang: 'zh',
    raw: 'https://raw.githubusercontent.com/justjavac/free-programming-books-zh_CN/main/README.md',
    cdn: 'https://cdn.jsdelivr.net/gh/justjavac/free-programming-books-zh_CN@main/README.md',
  },
  {
    id: 'ebf-langs',
    lang: 'en',
    raw: 'https://raw.githubusercontent.com/EbookFoundation/free-programming-books/main/books/free-programming-books-langs.md',
    cdn: 'https://cdn.jsdelivr.net/gh/EbookFoundation/free-programming-books@main/books/free-programming-books-langs.md',
  },
  {
    id: 'ebf-subjects',
    lang: 'en',
    raw: 'https://raw.githubusercontent.com/EbookFoundation/free-programming-books/main/books/free-programming-books-subjects.md',
    cdn: 'https://cdn.jsdelivr.net/gh/EbookFoundation/free-programming-books@main/books/free-programming-books-subjects.md',
  },
];

function decodeEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const n = parseInt(hex, 16);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const n = Number(dec);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    });
}

function cleanHeadingText(raw: string): string {
  return decodeEntities(raw.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]+/g, '').trim());
}

// FNV-1a 32-bit deterministic hash (isomorphic, no node:crypto).
function stableHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const SKIP_HEADING_RE = /^(?:目录|目錄|参与交流|貢獻|贡献|贡献者名单|置顶|index|contributing|contents)$/i;
const BOILERPLATE_SECTIONS = new Set([
  'BY PROGRAMMING LANGUAGE',
  'BY SUBJECT',
  '语言无关类',
  '语言相关类',
]);

export function parseFreeProgrammingBooksMarkdown(
  markdown: string,
  options: { language?: string; sourceId?: string } = {},
): BookRecord[] {
  const books: BookRecord[] = [];
  const seenUrls = new Set<string>();
  const h2: string[] = [''];
  const h3: string[] = [''];
  const h4: string[] = [''];
  let skipLevel = 0;
  const defaultLang = options.language ?? 'en';

  for (const rawLine of String(markdown ?? '').split(/\r?\n/)) {
    const heading = /^(#{2,4})\s+(.+?)\s*#*\s*$/.exec(rawLine);
    if (heading) {
      const level = heading[1].length;
      const text = cleanHeadingText(heading[2]);
      if (skipLevel && level <= skipLevel) skipLevel = 0;
      if (SKIP_HEADING_RE.test(text)) {
        skipLevel = level;
      }
      if (level === 2) {
        h2[0] = text;
        h3[0] = '';
        h4[0] = '';
      } else if (level === 3) {
        h3[0] = text;
        h4[0] = '';
      } else {
        h4[0] = text;
      }
      continue;
    }

    if (skipLevel) continue;
    const itemMatch = /^\s*(?:[-*+]|\d+\.)\s+\[([^\]]+)\]\(/.exec(rawLine);
    if (!itemMatch) continue;

    const rawTitle = itemMatch[1].trim();
    if (!rawTitle || rawTitle.startsWith('!') || rawTitle.includes('![')) continue;

    let cursor = itemMatch[0].length;
    while (cursor < rawLine.length && /\s/.test(rawLine[cursor])) cursor += 1;
    const urlStart = cursor;
    let depth = 1;
    while (cursor < rawLine.length && depth > 0) {
      const ch = rawLine[cursor];
      if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
      if (depth > 0) cursor += 1;
    }
    if (depth !== 0) continue;

    let url = rawLine.slice(urlStart, cursor).trim();
    cursor += 1;
    if (url.startsWith('<') && url.endsWith('>')) url = url.slice(1, -1).trim();
    if (!/^https?:\/\/[^\s]+$/i.test(url)) continue; // Skip #anchor TOC links & relative links.
    if (seenUrls.has(url)) continue;

    const title = decodeEntities(rawTitle).replace(/\s+/g, ' ').trim();
    if (!title) continue;

    const trailing = decodeEntities(rawLine.slice(cursor)).replace(/\s+/g, ' ').trim();
    const trailClean = trailing.replace(/^[-–—:]\s*/, '').trim();
    const parenIdxAscii = trailClean.indexOf('(');
    const parenIdxFull = trailClean.indexOf('（');
    const parenIndices = [parenIdxAscii, parenIdxFull].filter((n) => n >= 0);
    const parenIdx = parenIndices.length ? Math.min(...parenIndices) : -1;
    const beforeParen = (parenIdx === -1 ? trailClean : trailClean.slice(0, parenIdx)).replace(/[,，\s]+$/, '').trim();
    const authors: string[] = [];
    if (
      beforeParen &&
      beforeParen.length <= 60 &&
      !/[（([]/.test(beforeParen) &&
      !/感谢|thanks/i.test(beforeParen) &&
      !/^https?:\/\//i.test(beforeParen) &&
      !/^(?:HTML|PDF|EPUB|DJVU|Mobi|AZW3|\d+\.\d+|[xX]\d+)\b/i.test(beforeParen)
    ) {
      authors.push(beforeParen);
    }

    const subjects = [h2[0], h3[0], h4[0]]
      .map((s) => (s || '').trim())
      .filter((s) => s && !BOILERPLATE_SECTIONS.has(s) && !SKIP_HEADING_RE.test(s));

    const hasCjk = /[㐀-鿿]/.test(title);
    const language = defaultLang === 'zh' ? (hasCjk || /[㐀-鿿]/.test(subjects.join('')) ? 'zh' : defaultLang) : defaultLang;
    seenUrls.add(url);
    const id = `free_programming_books:${stableHash(url)}`;
    books.push({
      id,
      source: 'free_programming_books',
      sourceId: url,
      title,
      authors,
      language,
      description: trailing || undefined,
      subjects: subjects.length ? [...new Set(subjects)] : undefined,
      coverAccent: pickCoverAccent(id),
      formats: {},
      copyright: {
        tier: 'open_access',
        readableInApp: false,
        label: '开源书目',
        licenseName: 'Free Programming Books Index',
        attributionUrl: url,
        notice: '免费编程书开源书目索引，点击前往原书官方公开页面阅读或下载（各资源遵循其自身许可协议）。',
      },
    });
  }
  return books;
}

export function filterFreeProgrammingBooks(books: BookRecord[], query: string, limit = 20): BookRecord[] {
  const q = query.trim();
  if (!q) return [];
  const qLower = q.normalize('NFKC').toLowerCase();
  const qNorm = normalizeChineseQuery(q);
  const tokens = qLower.split(/[^\p{L}\p{N}+#.-]+/u).filter(Boolean);
  const effectiveTokens = tokens.length ? tokens : [qLower];

  const scored: Array<{ book: BookRecord; score: number; order: number }> = [];
  for (let i = 0; i < books.length; i += 1) {
    const book = books[i];
    const titleLower = book.title.normalize('NFKC').toLowerCase();
    const titleNorm = normalizeChineseQuery(book.title);
    const authorsText = book.authors.join(' ');
    const subjectsText = (book.subjects ?? []).join(' ');
    const hayLower = `${book.title} ${authorsText} ${subjectsText} ${book.description ?? ''}`.normalize('NFKC').toLowerCase();
    const normHay = normalizeChineseQuery(hayLower);

    const allMatch = effectiveTokens.every((t) => {
      const nt = normalizeChineseQuery(t);
      return hayLower.includes(t) || (nt.length > 0 && normHay.includes(nt));
    });
    if (!allMatch) continue;

    let score = 0;
    if (titleLower === qLower || (qNorm && titleNorm === qNorm)) score = 100;
    else if (titleLower.startsWith(qLower)) score = 80;
    else if (titleLower.includes(qLower) || (qNorm && titleNorm.includes(qNorm))) score = 60;
    else if (normalizeChineseQuery(authorsText).includes(qNorm) && qNorm) score = 35;
    else if (normalizeChineseQuery(subjectsText).includes(qNorm) && qNorm) score = 30;
    else score = 20;

    scored.push({ book, score, order: i });
  }

  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.slice(0, Math.max(1, limit)).map((s) => s.book);
}

let catalogCache: { books: BookRecord[]; expires: number } | null = null;
let catalogInflight: Promise<BookRecord[]> | null = null;

export function clearFreeProgrammingBooksCache(): void {
  catalogCache = null;
  catalogInflight = null;
}

async function fetchMarkdownSource(src: MarkdownListSource, signal?: AbortSignal, timeoutMs = 12000): Promise<BookRecord[]> {
  const urls = [src.raw, src.cdn];
  let lastErr: unknown;
  for (const url of urls) {
    try {
      const md = await fetchText(url, { signal, timeoutMs, cache: false });
      const parsed = parseFreeProgrammingBooksMarkdown(md, { language: src.lang, sourceId: src.id });
      if (parsed.length > 0) return parsed;
      lastErr = new Error('编程书目解析为空');
    } catch (err) {
      signal?.throwIfAborted();
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('编程书源加载失败');
}

async function loadFreeProgCatalog(signal?: AbortSignal, timeoutMs = 12000): Promise<BookRecord[]> {
  if (catalogCache && catalogCache.expires > Date.now()) return catalogCache.books;
  if (catalogInflight) return catalogInflight;

  catalogInflight = (async () => {
    try {
      const settled = await Promise.allSettled(LIST_SOURCES.map((src) => fetchMarkdownSource(src, signal, timeoutMs)));
      const merged: BookRecord[] = [];
      const seenUrls = new Set<string>();
      let failures = 0;
      for (const r of settled) {
        if (r.status !== 'fulfilled') {
          failures += 1;
          continue;
        }
        for (const book of r.value) {
          if (seenUrls.has(book.sourceId)) continue;
          seenUrls.add(book.sourceId);
          merged.push(book);
        }
      }
      if (!merged.length && failures === LIST_SOURCES.length) {
        throw new Error('免费编程书开源目录暂时无法连接，请稍后重试');
      }
      catalogCache = { books: merged, expires: Date.now() + CACHE_TTL_MS };
      return merged;
    } finally {
      catalogInflight = null;
    }
  })();

  return catalogInflight;
}

export async function searchFreeProgrammingBooks(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const limit = Math.max(1, Math.min(query.limitPerSource ?? 20, 100));
  const catalog = await loadFreeProgCatalog(signal, Math.max(query.timeoutMs ?? 12000, 12000));
  return filterFreeProgrammingBooks(catalog, q, limit);
}
