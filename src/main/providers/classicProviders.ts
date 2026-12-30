import type { BookRecord, SearchQuery } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';
import { fetchJson, fetchText } from '../net/httpClient';

const SE_ROOT = 'https://standardebooks.org';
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
      .map((item) => stripTags(item[1]).replace(/^by\s+/i, '').trim())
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
      // Official in-browser single-page HTML full text (CC0 / public-domain edition).
      formats: { html: attributionUrl + '/text/single-page' },
      copyright: {
        tier: 'public_domain',
        readableInApp: true,
        label: '精排全文',
        licenseName: 'Standard Ebooks CC0 / Public Domain Dedication',
        attributionUrl,
        notice:
          'Standard Ebooks 志愿者精排的公版作品，应用内通过官方 /text/single-page 阅读全文，亦可打开官方页面下载电子书。',
      },
    });
    if (books.length >= limit) break;
  }
  return books;
}

export async function searchStandardEbooks(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const limit = limitOf(query);
  // Standard Ebooks 的 /opds 接口现需付费 Patreon 授权（返回 401），不可把 401 当作空结果吞掉；
  // 官网 /ebooks?query=... 站内检索开放可用，若未来尝试 OPDS 遇 401 亦必须回退到此站内检索。
  const perPage = limit <= 12 ? 12 : limit <= 24 ? 24 : 48;
  const html = await fetchText(SE_ROOT + '/ebooks?query=' + encodeURIComponent(q) + '&per-page=' + perPage, {
    signal,
    timeoutMs: query.timeoutMs,
    cache: false,
  });
  return parseStandardEbooksHtml(html, limit);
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
  const data = await fetchJson<unknown>(url, { signal, timeoutMs: query.timeoutMs ?? 12000 });
  return parseLocResponse(data, limit);
}
