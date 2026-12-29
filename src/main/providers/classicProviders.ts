import type { BookRecord, SearchQuery } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';
import { fetchJson, fetchText } from '../net/httpClient';
import { parseOpds12Xml } from './opdsProvider';

const SE_ROOT = 'https://standardebooks.org';
const MB_ROOT = 'https://manybooks.net';
const FB_SEARCH = 'https://catalog.feedbooks.com/publicdomain/search.atom?query=';
const LOC_ROOT = 'https://www.loc.gov';

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function stripTags(value: string): string {
  return decodeEntities(value.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function attr(tag: string, name: string): string {
  const match = new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(tag);
  return decodeEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
}

function absUrl(href: string, base: string): string | undefined {
  try {
    return new URL(href, base).href;
  } catch {
    return undefined;
  }
}

function limitOf(query: SearchQuery): number {
  return Math.max(1, query.limitPerSource ?? 20);
}

function isManyBooksChallenge(html: string): boolean {
  return /just a moment|cf-browser-verification|challenges\.cloudflare\.com|enable javascript and cookies to continue|attention required/i.test(
    html,
  );
}

export function parseStandardEbooksHtml(html: string, limit = 20): BookRecord[] {
  const books: BookRecord[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/<li\b([^>]*)>([\s\S]*?)<\/li>/gi)) {
    const attrs = match[1];
    const body = match[2];
    if (!/typeof\s*=\s*["']schema:Book["']/i.test(attrs) && !/\/ebooks\//i.test(attrs + body)) continue;
    const about = attr(attrs, 'about') || /href=["'](\/ebooks\/[^"']+)["']/i.exec(body)?.[1] || '';
    const path = about.replace(/\/+$/, '');
    if (!/^\/ebooks\/[^/]+\/[^/]+/.test(path) || seen.has(path)) continue;
    const title =
      stripTags(/property=["']schema:name["'][^>]*>([\s\S]*?)<\/span>/i.exec(body)?.[1] ?? '') ||
      stripTags(/<p>\s*<a\b[^>]*>[\s\S]*?<\/a>/i.exec(body)?.[0] ?? '');
    if (!title) continue;
    const authors = [...body.matchAll(/<p\b[^>]*class=["'][^"']*author[^"']*["'][^>]*>([\s\S]*?)<\/p>/gi)]
      .map((item) => stripTags(item[1]))
      .filter(Boolean);
    const imgTag = /<img\b[^>]*>/i.exec(body)?.[0];
    const coverSrc = imgTag ? attr(imgTag, 'src') : '';
    const coverUrl = coverSrc ? absUrl(coverSrc, SE_ROOT) : undefined;
    const attributionUrl = SE_ROOT + path;
    const sourceId = path.replace(/^\/ebooks\//, '');
    seen.add(path);
    books.push({
      id: 'standard_ebooks:' + sourceId,
      source: 'standard_ebooks',
      sourceId,
      title,
      authors,
      language: 'en',
      coverUrl,
      coverAccent: pickCoverAccent(sourceId),
      formats: {},
      copyright: {
        tier: 'open_access',
        readableInApp: false,
        label: '精排官网',
        licenseName: 'Standard Ebooks CC0 / Public Domain Dedication',
        attributionUrl,
        notice:
          'Standard Ebooks 提供志愿者精排的公版作品。请打开官方页面阅读或下载，本应用不提供非官方直链。',
      },
    });
    if (books.length >= limit) break;
  }
  return books;
}

export async function searchStandardEbooks(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const html = await fetchText(SE_ROOT + '/ebooks?query=' + encodeURIComponent(q), {
    signal,
    timeoutMs: query.timeoutMs,
  });
  return parseStandardEbooksHtml(html, limitOf(query));
}

export function parseManyBooksHtml(html: string, limit = 20): BookRecord[] {
  const books: BookRecord[] = [];
  const seen = new Set<string>();
  const blocks = html.split(/<(?:article|div|li)\b/i);
  const consider = (chunk: string) => {
    const link = /<a\b([^>]*href=["']([^"']*\/titles\/[^"']+)["'][^>]*)>([\s\S]*?)<\/a>/i.exec(chunk);
    if (!link) return;
    const href = absUrl(link[2], MB_ROOT);
    if (!href || seen.has(href)) return;
    const title = stripTags(link[3]) || stripTags(attr(link[1], 'title'));
    if (!title || /^(download|read more|by)$/i.test(title)) return;
    const authors: string[] = [];
    const byLine = /(?:^|>|\b)by\b([\s\S]{0,240}?)(?:download|read more|<div|<article|$)/i.exec(chunk);
    if (byLine) {
      for (const name of stripTags(byLine[1]).split(/\s{2,}|\n| and |,/)) {
        const cleaned = name.replace(/^by\s+/i, '').trim();
        if (cleaned && !/^(download|read more)$/i.test(cleaned)) authors.push(cleaned);
      }
    }
    const imgTag = /<img\b[^>]*>/i.exec(chunk)?.[0];
    const coverSrc = imgTag ? attr(imgTag, 'src') || attr(imgTag, 'data-src') : '';
    const sourceId = href.replace(/^https?:\/\/[^/]+/i, '').replace(/^\//, '');
    seen.add(href);
    books.push({
      id: 'manybooks:' + sourceId,
      source: 'manybooks',
      sourceId,
      title,
      authors,
      language: 'en',
      coverUrl: coverSrc ? absUrl(coverSrc, MB_ROOT) : undefined,
      coverAccent: pickCoverAccent(sourceId),
      formats: {},
      copyright: {
        tier: 'catalog_external',
        readableInApp: false,
        label: 'ManyBooks',
        licenseName: 'ManyBooks catalog listing',
        attributionUrl: href,
        notice: 'ManyBooks 同时收录公版与独立作者作品。请在官方页面核对许可以后阅读或下载。',
      },
    });
  };
  for (const block of blocks) {
    consider(block);
    if (books.length >= limit) break;
  }
  if (!books.length) {
    for (const match of html.matchAll(/<a\b([^>]*href=["']([^"']*\/titles\/[^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi)) {
      consider(match[0]);
      if (books.length >= limit) break;
    }
  }
  return books.slice(0, limit);
}

export async function searchManyBooks(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  let html: string;
  try {
    html = await fetchText(MB_ROOT + '/search-book?search=' + encodeURIComponent(q), {
      signal,
      timeoutMs: query.timeoutMs,
      cache: false,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/\bHTTP 403\b|\bHTTP 401\b|\bHTTP 503\b/.test(message)) {
      throw new Error('ManyBooks 当前需浏览器验证，暂无法直连');
    }
    throw err;
  }
  if (isManyBooksChallenge(html)) {
    throw new Error('ManyBooks 当前需浏览器验证，暂无法直连');
  }
  return parseManyBooksHtml(html, limitOf(query));
}

export async function searchFeedbooks(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  let xml: string;
  try {
    xml = await fetchText(FB_SEARCH + encodeURIComponent(q), {
      signal,
      timeoutMs: query.timeoutMs,
      cache: false,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/\bHTTP 404\b|\bHTTP 410\b|\bHTTP 403\b/.test(message)) {
      throw new Error('Feedbooks 公版目录暂不可用');
    }
    throw new Error('Feedbooks 公版目录暂不可用');
  }
  if (!xml.trim() || /^\s*</.test(xml) === false || /<html[\s>]/i.test(xml) || /404 Not found/i.test(xml)) {
    throw new Error('Feedbooks 公版目录暂不可用');
  }
  return parseOpds12Xml(xml, 'https://catalog.feedbooks.com/', 'Feedbooks')
    .slice(0, limitOf(query))
    .map((book) => {
      const readable = Boolean(book.formats.epub || book.formats.pdf || book.formats.html || book.formats.txt);
      return {
        ...book,
        id: 'feedbooks:' + book.sourceId,
        source: 'feedbooks' as const,
        opdsFeedId: undefined,
        copyright: {
          tier: readable ? 'public_domain' : 'catalog_external',
          readableInApp: readable,
          label: readable ? '公版全文' : '正版书目',
          licenseName: 'Feedbooks Public Domain',
          attributionUrl: book.copyright.attributionUrl,
          notice: readable
            ? 'Feedbooks 公版目录条目，请核对该作品在所在地区的版权状态。'
            : 'Feedbooks 条目未提供可直接获取的全文链接。',
        },
      };
    });
}

function firstString(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (Array.isArray(value)) {
    for (const item of value) {
      const text = firstString(item);
      if (text) return text;
    }
  }
  return '';
}

function stringList(value: unknown): string[] {
  if (value == null) return [];
  if (typeof value === 'string' || typeof value === 'number') {
    const text = String(value).trim();
    return text ? [text] : [];
  }
  if (Array.isArray(value)) return value.flatMap(stringList);
  return [];
}

function locHttps(url: string): string {
  return url.replace(/^http:\/\//i, 'https://');
}

function locYear(value: string): number | undefined {
  const match = value.match(/(\d{4})/);
  if (!match) return undefined;
  const year = Number(match[1]);
  return year >= 1 && year <= 9999 ? year : undefined;
}

function locLanguage(value: unknown): string {
  const raw = firstString(value).toLowerCase();
  if (!raw) return 'und';
  if (raw.startsWith('eng')) return 'en';
  if (raw.startsWith('chi') || raw.includes('chinese')) return 'zh';
  if (raw.startsWith('fre') || raw.startsWith('fra')) return 'fr';
  if (raw.startsWith('ger') || raw.startsWith('deu')) return 'de';
  if (raw.startsWith('spa')) return 'es';
  if (raw.startsWith('jpn') || raw.startsWith('jap')) return 'ja';
  if (raw.startsWith('rus')) return 'ru';
  return raw.slice(0, 8);
}

export function parseLocResponse(data: unknown, limit = 20): BookRecord[] {
  if (!data || typeof data !== 'object') return [];
  const results = (data as { results?: unknown }).results;
  if (!Array.isArray(results)) return [];
  const books: BookRecord[] = [];
  for (const raw of results) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const title = firstString(item.title);
    const pageUrl = locHttps(firstString(item.url) || firstString(item.id));
    if (!title || !pageUrl || !/loc\.gov/i.test(pageUrl)) continue;
    const sourceId = pageUrl.replace(/^https?:\/\/(www\.)?loc\.gov\//i, '').replace(/\/+$/, '') || pageUrl;
    const authors = stringList(item.contributor);
    const description = stringList(item.description).join(' ').trim();
    const coverRaw = firstString(item.image_url).split('#')[0];
    books.push({
      id: 'loc:' + sourceId,
      source: 'loc',
      sourceId,
      title,
      authors,
      language: locLanguage(item.language),
      publishYear: locYear(firstString(item.date) || firstString(item.dates)),
      description: description || undefined,
      subjects: stringList(item.subject).slice(0, 12),
      coverUrl: coverRaw ? locHttps(coverRaw) : undefined,
      coverAccent: pickCoverAccent(sourceId),
      formats: {},
      copyright: {
        tier: 'public_domain',
        readableInApp: false,
        label: '国会馆藏',
        licenseName: 'Library of Congress Digital Collection',
        attributionUrl: pageUrl.startsWith('https://') ? pageUrl : LOC_ROOT + '/item/' + sourceId,
        notice: '美国国会图书馆公开馆藏目录。请在 loc.gov 官方页面查阅数字化文本与使用说明。',
      },
    });
    if (books.length >= limit) break;
  }
  return books;
}

export async function searchLibraryOfCongress(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const limit = limitOf(query);
  const url =
    LOC_ROOT +
    '/books/?q=' +
    encodeURIComponent(q) +
    '&fa=online-format:online+text&fo=json&c=' +
    limit;
  const data = await fetchJson<unknown>(url, { signal, timeoutMs: query.timeoutMs ?? 25000 });
  return parseLocResponse(data, limit);
}
