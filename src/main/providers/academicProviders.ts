import type { BookFormats, BookRecord, SearchQuery } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';
import { fetchJson } from '../net/httpClient';
import { parseOpds20Json } from './opdsProvider';

export const OPENSTAX_URL =
  'https://openstax.org/apps/cms/api/v2/pages/?type=books.Book&book_state=live&fields=title,slug,book_subjects,webview_rex_link,cover_url&limit=150';
const OTL_URL = 'https://open.umn.edu/opentextbooks/textbooks.json';
const DOAB_API = 'https://directory.doabooks.org/rest/search';
const OAPEN_API = 'https://library.oapen.org/rest/search';
const PRESSBOOKS_OPDS_URL = 'https://pressbooks.directory/opds';
const GOOGLE_BOOKS_API = 'https://www.googleapis.com/books/v1/volumes';
const CACHE_TTL_MS = 30 * 60 * 1000;

const LANG_MAP: Record<string, string> = {
  eng: 'en', english: 'en',
  zho: 'zh', chi: 'zh', chinese: 'zh',
  jpn: 'ja', japanese: 'ja',
  fra: 'fr', fre: 'fr', french: 'fr',
  deu: 'de', ger: 'de', german: 'de',
  spa: 'es', spanish: 'es',
  rus: 'ru', russian: 'ru',
};

function mapLang(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
  const key = raw.toLowerCase().split(/[-_]/)[0];
  return LANG_MAP[key] ?? key;
}

function extractYear(raw: unknown): number | undefined {
  if (raw == null) return undefined;
  const m = String(raw).match(/(\d{4})/);
  if (!m) return undefined;
  const year = Number(m[1]);
  return Number.isFinite(year) ? year : undefined;
}

function tokenize(query: string): string[] {
  return query.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function statusOf(err: unknown): number | undefined {
  if (err instanceof Error) {
    const m = err.message.match(/^HTTP (\d{3})$/);
    if (m) return Number(m[1]);
  }
  return undefined;
}

function stripTags(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

/* ------------------------------------------------------------------ */
/* OpenStax                                                            */
/* ------------------------------------------------------------------ */

let openstaxCache: { data: unknown; expires: number } | null = null;

export function clearOpenStaxCache(): void {
  openstaxCache = null;
}

async function loadOpenStax(signal?: AbortSignal, timeoutMs?: number): Promise<unknown> {
  if (openstaxCache && openstaxCache.expires > Date.now()) return openstaxCache.data;
  const data = await fetchJson<unknown>(OPENSTAX_URL, {
    signal,
    timeoutMs: timeoutMs ?? 12000,
    cache: false,
  });
  openstaxCache = { data, expires: Date.now() + CACHE_TTL_MS };
  return data;
}

export function parseOpenStaxResponse(data: unknown, query: string, limit = 20): BookRecord[] {
  const items = (data as Record<string, any>)?.items;
  if (!Array.isArray(items)) return [];
  const tokens = tokenize(query ?? '');
  const scored: Array<{ book: BookRecord; score: number }> = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const it = item as Record<string, any>;
    const title = typeof it.title === 'string' ? it.title.trim() : '';
    if (!title) continue;
    const slug = typeof it.slug === 'string' ? it.slug : it.meta?.slug;
    if (typeof slug !== 'string' || !slug) continue;

    const subjects: string[] = Array.isArray(it.book_subjects)
      ? it.book_subjects.map((s: any) => (typeof s?.subject_name === 'string' ? s.subject_name : '')).filter(Boolean)
      : [];

    const haystack = [title, slug, ...subjects].join(' ').normalize('NFKC').toLowerCase();
    if (tokens.length > 0 && !tokens.every((token) => haystack.includes(token))) continue;

    const attributionUrl =
      (typeof it.webview_rex_link === 'string' && it.webview_rex_link) ||
      `https://openstax.org/details/books/${slug}`;
    const coverUrl =
      typeof it.cover_url === 'string' && it.cover_url.startsWith('https://') ? it.cover_url : undefined;

    const normTitle = title.normalize('NFKC').toLowerCase();
    const normQuery = (query ?? '').normalize('NFKC').toLowerCase().trim();
    const score = normTitle === normQuery ? 3 : normTitle.startsWith(normQuery) ? 2 : normTitle.includes(normQuery) ? 1 : 0;
    const id = `openstax:${slug}`;

    scored.push({
      score,
      book: {
        id,
        source: 'openstax',
        sourceId: slug,
        title,
        authors: [],
        language: 'en',
        subjects: subjects.length > 0 ? subjects : undefined,
        coverUrl,
        coverAccent: pickCoverAccent(id),
        formats: {},
        copyright: {
          tier: 'open_access',
          readableInApp: false,
          licenseName: 'OpenStax CC BY',
          label: '开放教材',
          attributionUrl,
          notice: 'OpenStax 开放许可大学教材，前往官方页面免费阅读。',
        },
      },
    });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, limit)).map((item) => item.book);
}

export async function searchOpenStax(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const limit = Math.max(1, query.limitPerSource ?? 20);
  const data = await loadOpenStax(signal, query.timeoutMs);
  return parseOpenStaxResponse(data, q, limit);
}

/* ------------------------------------------------------------------ */
/* Open Textbook Library                                               */
/* ------------------------------------------------------------------ */

function contributorNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((c: any) => {
      if (typeof c === 'string') return c.trim();
      if (c && typeof c === 'object') {
        const parts = [c.first_name, c.middle_name, c.last_name].filter(
          (x) => typeof x === 'string' && x.trim(),
        );
        const name = parts.join(' ').trim();
        return name || (typeof c.name === 'string' ? c.name.trim() : '');
      }
      return '';
    })
    .filter(Boolean);
}

export function parseOpenTextbookLibraryResponse(data: unknown, limit = 20): BookRecord[] {
  const arr = Array.isArray(data) ? data : (data as Record<string, any>)?.data;
  if (!Array.isArray(arr)) return [];
  const books: BookRecord[] = [];

  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const it = item as Record<string, any>;
    const title = typeof it.title === 'string' ? it.title.trim() : '';
    if (!title) continue;

    const officialUrl =
      (typeof it.url === 'string' && it.url) || `https://open.umn.edu/opentextbooks/textbooks/${it.id}`;
    const subjects: string[] = Array.isArray(it.subjects)
      ? it.subjects.map((s: any) => (typeof s?.name === 'string' ? s.name : '')).filter(Boolean)
      : [];

    let pdf: string | undefined;
    let epub: string | undefined;
    if (Array.isArray(it.formats)) {
      for (const f of it.formats) {
        const u = f?.url;
        if (typeof u !== 'string' || !u.startsWith('https://')) continue;
        if (/\.pdf(?:[?#]|$)/i.test(u)) pdf = pdf ?? u;
        else if (/\.epub(?:[?#]|$)/i.test(u)) epub = epub ?? u;
      }
    }
    const readable = Boolean(pdf || epub);
    const id = `open_textbook_library:${it.id}`;

    books.push({
      id,
      source: 'open_textbook_library',
      sourceId: String(it.id),
      title,
      authors: contributorNames(it.contributors),
      language: mapLang(it.language) ?? 'en',
      publishYear: extractYear(it.copyright_year),
      description: stripTags(it.description) || undefined,
      subjects: subjects.length > 0 ? subjects : undefined,
      coverAccent: pickCoverAccent(id),
      formats: readable ? { ...(pdf ? { pdf } : {}), ...(epub ? { epub } : {}) } : {},
      copyright: {
        tier: 'open_access',
        readableInApp: readable,
        licenseName: typeof it.license === 'string' && it.license ? it.license : 'Open License',
        label: readable ? '开放教材' : '官网阅览',
        attributionUrl: officialUrl,
        notice: readable
          ? 'Open Textbook Library 开放许可教材，可应用内阅读。'
          : 'Open Textbook Library 开放许可教材，请前往官方页面免费阅读。',
      },
    });
    if (books.length >= Math.max(1, limit)) break;
  }
  return books;
}

export async function searchOpenTextbookLibrary(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const limit = Math.max(1, query.limitPerSource ?? 20);
  // 官方接口有效检索参数为 ?q=（?term= 会被忽略并返回首页默认目录）。
  const url = `${OTL_URL}?q=${encodeURIComponent(q)}`;
  const data = await fetchJson<unknown>(url, { signal, timeoutMs: query.timeoutMs ?? 10000 });
  return parseOpenTextbookLibraryResponse(data, limit);
}

/* ------------------------------------------------------------------ */
/* DOAB / OAPEN (DSpace REST)                                          */
/* ------------------------------------------------------------------ */

function metadataValues(item: Record<string, any>, key: string): string[] {
  const md = item.metadata;
  if (!Array.isArray(md)) return [];
  return md
    .filter((m: any) => m && m.key === key && typeof m.value === 'string')
    .map((m: any) => m.value as string);
}

function parseDspaceResponse(
  data: unknown,
  source: 'doab' | 'oapen',
  baseUrl: string,
  limit: number,
): BookRecord[] {
  const items = Array.isArray(data)
    ? data
    : (data as Record<string, any>)?.results ?? (data as Record<string, any>)?.items ?? [];
  if (!Array.isArray(items)) return [];
  const books: BookRecord[] = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const it = item as Record<string, any>;
    const handle = typeof it.handle === 'string' ? it.handle : '';
    const title =
      (typeof it.name === 'string' && it.name.trim()) || metadataValues(it, 'dc.title')[0] || '';
    if (!title) continue;

    const officialUrl = handle ? `${baseUrl}/handle/${handle}` : baseUrl;
    const subjects = metadataValues(it, 'dc.subject');
    const description = metadataValues(it, 'dc.description.abstract')[0] || metadataValues(it, 'dc.description')[0];

    let pdf: string | undefined;
    if (Array.isArray(it.bitstreams)) {
      for (const b of it.bitstreams) {
        if (!b || typeof b !== 'object') continue;
        const isPdf = /pdf/i.test(b.format ?? '') || /\.pdf$/i.test(b.name ?? '');
        if (!isPdf) continue;
        if (b.bundleName && b.bundleName !== 'ORIGINAL') continue;
        pdf = b.retrieveLink
          ? `${baseUrl}${b.retrieveLink}`
          : `${baseUrl}/rest/bitstreams/${b.uuid ?? b.id}/retrieve`;
        break;
      }
    }
    const readable = Boolean(pdf);
    const sourceId = String(handle || it.uuid || it.id || title);
    const id = `${source}:${sourceId}`;

    books.push({
      id,
      source,
      sourceId,
      title,
      authors: metadataValues(it, 'dc.contributor.author'),
      language: mapLang(metadataValues(it, 'dc.language.iso')[0]) ?? 'en',
      publishYear: extractYear(metadataValues(it, 'dc.date.issued')[0]),
      description: description || undefined,
      subjects: subjects.length > 0 ? subjects : undefined,
      coverAccent: pickCoverAccent(id),
      formats: readable ? { pdf } : {},
      copyright: {
        tier: 'open_access',
        readableInApp: readable,
        licenseName: 'Open Access (CC)',
        label: '开放专著',
        attributionUrl: officialUrl,
        notice: `开放获取学术专著，来自 ${source === 'doab' ? 'DOAB' : 'OAPEN'}。`,
      },
    });
    if (books.length >= Math.max(1, limit)) break;
  }
  return books;
}

async function searchDspace(
  query: SearchQuery,
  signal: AbortSignal | undefined,
  cfg: { apiUrl: string; source: 'doab' | 'oapen'; baseUrl: string; blockMessage: string },
): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const limit = Math.max(1, query.limitPerSource ?? 20);
  const url = `${cfg.apiUrl}?query=${encodeURIComponent(q)}&expand=metadata,bitstreams`;
  let data: unknown;
  try {
    data = await fetchJson<unknown>(url, { signal, timeoutMs: query.timeoutMs });
  } catch (err) {
    if (statusOf(err) === 403) throw new Error(cfg.blockMessage);
    throw err;
  }
  return parseDspaceResponse(data, cfg.source, cfg.baseUrl, limit);
}

export async function searchDoab(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  return searchDspace(query, signal, {
    apiUrl: DOAB_API,
    source: 'doab',
    baseUrl: 'https://directory.doabooks.org',
    blockMessage: 'DOAB 当前地区 IP 受限，请切换网络或关闭该源',
  });
}

export async function searchOapen(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  return searchDspace(query, signal, {
    apiUrl: OAPEN_API,
    source: 'oapen',
    baseUrl: 'https://library.oapen.org',
    blockMessage: 'OAPEN 当前地区 IP 受限，请切换网络或关闭该源',
  });
}

/* ------------------------------------------------------------------ */
/* Pressbooks Directory (官方公开 OPDS 2.0 目录)                        */
/* ------------------------------------------------------------------ */

let pressbooksCache: { data: unknown; expires: number } | null = null;

export function clearPressbooksCache(): void {
  pressbooksCache = null;
}

function rawPublications(data: unknown): Array<Record<string, any>> {
  if (!data || typeof data !== 'object') return [];
  const root = data as Record<string, any>;
  const pubs = Array.isArray(root.publications) ? [...root.publications] : [];
  if (Array.isArray(root.groups)) {
    for (const g of root.groups) {
      if (Array.isArray(g?.publications)) pubs.push(...g.publications);
    }
  }
  return pubs.filter((p) => p && typeof p === 'object');
}

async function loadPressbooksOpds(signal?: AbortSignal, timeoutMs?: number): Promise<unknown> {
  if (pressbooksCache && pressbooksCache.expires > Date.now()) return pressbooksCache.data;
  const timeout = timeoutMs ?? 10000;
  // Official root feed is https://pressbooks.directory/opds (20 items/page, 197 pages, no OPDS search link).
  // Fetch page 1 plus 2 adjacent pages concurrently and merge/dedupe so topic queries find more than 20 books.
  const [firstRes, ...restRes] = await Promise.allSettled([
    fetchJson<unknown>(PRESSBOOKS_OPDS_URL, { signal, timeoutMs: timeout, cache: false }),
    fetchJson<unknown>(`${PRESSBOOKS_OPDS_URL}?page=2`, { signal, timeoutMs: timeout, cache: false }),
    fetchJson<unknown>(`${PRESSBOOKS_OPDS_URL}?page=3`, { signal, timeoutMs: timeout, cache: false }),
  ]);
  if (firstRes.status !== 'fulfilled') throw firstRes.reason;
  const first = (firstRes.value && typeof firstRes.value === 'object' ? firstRes.value : {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const publications: unknown[] = [];
  for (const r of [firstRes, ...restRes]) {
    if (r.status !== 'fulfilled') continue;
    for (const pub of rawPublications(r.value)) {
      const key = String((pub as Record<string, any>).metadata?.identifier ?? (pub as Record<string, any>).metadata?.title ?? '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      publications.push(pub);
    }
  }
  const merged = { ...first, publications };
  pressbooksCache = { data: merged, expires: Date.now() + CACHE_TTL_MS };
  return merged;
}

export function parsePressbooksOpds(data: unknown, query: string, limit = 20): BookRecord[] {
  const tokens = tokenize(query ?? '');
  const parsed = parseOpds20Json(data, PRESSBOOKS_OPDS_URL, 'Pressbooks');
  const webUrls = new Map<string, string>();
  for (const pub of rawPublications(data)) {
    const meta = (pub.metadata ?? {}) as Record<string, any>;
    const identifier = typeof meta.identifier === 'string' ? meta.identifier : '';
    if (!identifier || webUrls.has(identifier)) continue;
    const links = Array.isArray(pub.links) ? pub.links : [];
    const htmlLinks = links.filter((l: any) => {
      if (!l || typeof l.href !== 'string' || !l.href.startsWith('http')) return false;
      if (!String(l.type ?? '').toLowerCase().startsWith('text/html')) return false;
      const rels = Array.isArray(l.rel) ? l.rel.join(' ') : String(l.rel ?? '');
      return !rels.toLowerCase().includes('acquisition');
    });
    const selfLink = htmlLinks.find((l: any) => {
      const rels = (Array.isArray(l.rel) ? l.rel.join(' ') : String(l.rel ?? '')).toLowerCase().split(/\s+/);
      return rels.includes('self') || rels.includes('alternate');
    }) ?? htmlLinks[0];
    if (selfLink) webUrls.set(identifier, selfLink.href);
  }

  const results: BookRecord[] = [];
  for (const book of parsed) {
    if (tokens.length > 0) {
      const haystack = [
        book.title,
        ...book.authors,
        book.description ?? '',
        ...(book.subjects ?? []),
      ]
        .join(' ')
        .normalize('NFKC')
        .toLowerCase();
      if (!tokens.every((token) => haystack.includes(token))) continue;
    }
    // Prefer EPUB (plus acquisition HTML/TXT) and strip Pressbooks PDF links which frequently fail with HTTP 500.
    const formats: BookFormats = {};
    if (book.formats.epub) formats.epub = book.formats.epub;
    if (book.formats.html) formats.html = book.formats.html;
    if (book.formats.txt) formats.txt = book.formats.txt;
    const readable = Boolean(formats.epub || formats.html || formats.txt);
    const webUrl = webUrls.get(book.sourceId) ||
      (/^https?:\/\//i.test(book.copyright.attributionUrl) ? book.copyright.attributionUrl : 'https://pressbooks.directory/');
    results.push({
      ...book,
      id: `pressbooks:${book.sourceId}`,
      source: 'pressbooks',
      opdsFeedId: undefined,
      formats,
      copyright: {
        tier: 'open_access',
        readableInApp: readable,
        licenseName: 'Pressbooks Open Access (OPDS 2.0)',
        label: readable ? '开放教材' : '官网阅览',
        attributionUrl: webUrl,
        notice: readable
          ? 'Pressbooks Directory OPDS 2.0 开放教材，优先通过 EPUB 在应用内阅读（已过滤易报错的 PDF 链接）。'
          : '该教材暂无稳定直链全文格式，请前往官方出版页面在线免费阅读。',
      },
    });
    if (results.length >= Math.max(1, limit)) break;
  }
  return results;
}

export async function searchPressbooks(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const limit = Math.max(1, query.limitPerSource ?? 20);
  const data = await loadPressbooksOpds(signal, query.timeoutMs);
  return parsePressbooksOpds(data, q, limit);
}

/* ------------------------------------------------------------------ */
/* Google Books (free-ebooks)                                          */
/* ------------------------------------------------------------------ */

export function parseGoogleBooksResponse(data: unknown, limit = 20): BookRecord[] {
  const items = (data as Record<string, any>)?.items;
  if (!Array.isArray(items)) return [];
  const books: BookRecord[] = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const it = item as Record<string, any>;
    const vi = it.volumeInfo ?? {};
    const ai = it.accessInfo ?? {};
    const isPublicDomain = ai.publicDomain === true;
    const fullView = ai.viewability === 'ALL_PAGES';
    if (!isPublicDomain && !fullView) continue;

    const title = typeof vi.title === 'string' ? vi.title.trim() : '';
    if (!title) continue;
    const link = (typeof vi.infoLink === 'string' && vi.infoLink) || (typeof vi.previewLink === 'string' ? vi.previewLink : '');

    let coverUrl: string | undefined = vi.imageLinks?.thumbnail || vi.imageLinks?.smallThumbnail;
    if (typeof coverUrl === 'string' && coverUrl.startsWith('http://')) coverUrl = coverUrl.replace('http://', 'https://');
    if (typeof coverUrl !== 'string') coverUrl = undefined;

    const id = `google_books:${it.id}`;
    books.push({
      id,
      source: 'google_books',
      sourceId: String(it.id),
      title,
      subtitle: typeof vi.subtitle === 'string' ? vi.subtitle : undefined,
      authors: Array.isArray(vi.authors) ? vi.authors.filter((a: any) => typeof a === 'string') : [],
      language: mapLang(vi.language) ?? 'en',
      publishYear: extractYear(vi.publishedDate),
      description: stripTags(vi.description) || undefined,
      subjects: Array.isArray(vi.categories) ? vi.categories.filter((c: any) => typeof c === 'string') : undefined,
      coverUrl,
      coverAccent: pickCoverAccent(id),
      formats: {},
      copyright: {
        tier: isPublicDomain ? 'public_domain' : 'open_access',
        readableInApp: false,
        licenseName: isPublicDomain ? 'Public Domain' : 'Google Books Free View',
        label: isPublicDomain ? '公版全文' : '官网阅览',
        attributionUrl: link,
        notice: 'Google Books 免费完整视图，前往官方页面阅读。',
      },
    });
    if (books.length >= Math.max(1, limit)) break;
  }
  return books;
}

export async function searchGoogleBooks(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const limit = Math.max(1, Math.min(query.limitPerSource ?? 20, 40));
  let url = `${GOOGLE_BOOKS_API}?q=${encodeURIComponent(q)}&filter=free-ebooks&maxResults=${limit}`;
  if (query.googleBooksApiKey) url += `&key=${encodeURIComponent(query.googleBooksApiKey)}`;
  let data: unknown;
  try {
    data = await fetchJson<unknown>(url, { signal, timeoutMs: query.timeoutMs });
  } catch (err) {
    if (statusOf(err) === 429) throw new Error('Google Books 公共额度已满，可在设置中填入个人 API Key');
    throw err;
  }
  return parseGoogleBooksResponse(data, limit);
}
