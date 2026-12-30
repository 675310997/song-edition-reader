import { XMLParser } from 'fast-xml-parser';
import type {
  BookFormats,
  BookRecord,
  CustomOpdsFeed,
  LicenseTier,
  OpdsTestResult,
  SearchQuery,
} from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';
import { isAllowedExternalUrl } from '../net/httpClient';

const USER_AGENT = 'LuminaFolio/1.0 (Global Free Legal Book Reader)';
const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  trimValues: true,
  parseTagValue: false,
  isArray: (name) => ['entry', 'link', 'author', 'category', 'contributor'].includes(name),
});

interface FetchedDoc {
  url: string;
  body: string;
  contentType: string;
  status: number;
}

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function textOf(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join(' ');
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if ('#text' in rec) return textOf(rec['#text']);
    if ('name' in rec) return textOf(rec.name);
    if ('value' in rec) return textOf(rec.value);
    const localized = Object.values(rec).map(textOf).filter(Boolean);
    if (localized.length) return localized[0];
  }
  return '';
}

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function stripHtml(value: string): string {
  return collapse(
    value
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/\s+([,.;:!?])/g, '$1'),
  );
}

function yearOf(value: string): number | undefined {
  const match = value.match(/(\d{4})/);
  if (!match) return undefined;
  const year = Number(match[1]);
  return year >= 1 && year <= 9999 ? year : undefined;
}

function resolveUrl(href: string, baseUrl: string): string | undefined {
  const raw = href.trim();
  if (!raw || raw.startsWith('data:') || raw.startsWith('javascript:')) return undefined;
  try {
    const resolved = new URL(raw, baseUrl).href;
    return isAllowedExternalUrl(resolved) ? resolved : undefined;
  } catch {
    return undefined;
  }
}

function attr(node: Record<string, unknown> | undefined, name: string): string {
  if (!node) return '';
  return textOf(node['@_' + name] ?? node[name]);
}

function mimeFormat(type: string, href: string): keyof BookFormats | undefined {
  const mime = type.toLowerCase().split(';')[0].trim();
  if (mime === 'application/epub+zip' || /\.epub(?:$|[?#])/i.test(href)) return 'epub';
  if (mime === 'application/pdf' || /\.pdf(?:$|[?#])/i.test(href)) return 'pdf';
  if (mime === 'text/html' || mime === 'application/xhtml+xml' || /\.x?html?(?:$|[?#])/i.test(href)) return 'html';
  if (mime === 'text/plain' || /\.txt(?:$|[?#])/i.test(href)) return 'txt';
  return undefined;
}

function isCoverRel(rel: string, type: string): boolean {
  const r = rel.toLowerCase();
  const t = type.toLowerCase();
  return (
    r.includes('http://opds-spec.org/image') ||
    r.includes('image/thumbnail') ||
    r.split(/\s+/).includes('cover') ||
    (t.startsWith('image/') && (r.includes('image') || r.includes('thumbnail')))
  );
}

function isAcquisitionRel(rel: string): boolean {
  const r = rel.toLowerCase();
  if (r.includes('sample') || r.includes('preview')) return false;
  return r.includes('acquisition') || r.split(/\s+/).some((part) => part === 'download' || part === 'http://opds-spec.org/acquisition');
}

function copyrightFor(readable: boolean, attributionUrl: string, feedName?: string): BookRecord['copyright'] {
  const tier: LicenseTier = readable ? 'open_access' : 'catalog_external';
  return {
    tier,
    readableInApp: readable,
    label: readable ? '开源全文' : '正版书目',
    licenseName: feedName || (readable ? 'OPDS Open Access' : 'OPDS Catalog'),
    attributionUrl,
    notice: readable
      ? '来自自定义 OPDS 书源的可获取全文，请核对该目录的许可与使用范围。'
      : '该 OPDS 条目未提供可直接获取的全文链接，仅保留目录信息。',
  };
}

function authorsFromXml(entry: Record<string, unknown>): string[] {
  return asArray(entry.author as Record<string, unknown> | Record<string, unknown>[] | undefined)
    .map((author) => collapse(textOf(author?.name ?? author)))
    .filter(Boolean);
}

function languageFromXml(entry: Record<string, unknown>): string {
  return collapse(textOf(entry.language ?? entry['dc:language'])) || 'und';
}

function looksLikeNavigation(entry: Record<string, unknown>, formats: BookFormats, authors: string[]): boolean {
  if (Object.keys(formats).length || authors.length) return false;
  const links = asArray(entry.link as Record<string, unknown> | Record<string, unknown>[] | undefined);
  if (!links.length) return false;
  return links.every((link) => {
    const rel = attr(link, 'rel').toLowerCase();
    const type = attr(link, 'type').toLowerCase();
    return (
      rel.includes('subsection') ||
      rel.includes('collection') ||
      rel.includes('start') ||
      type.includes('opds-catalog') ||
      type.includes('atom+xml')
    );
  });
}

export function parseOpds12Xml(xml: string, baseUrl: string, feedName?: string): BookRecord[] {
  if (!xml || !xml.trim()) return [];
  let parsed: { feed?: Record<string, unknown> };
  try {
    parsed = xmlParser.parse(xml) as { feed?: Record<string, unknown> };
  } catch {
    return [];
  }
  const feed = parsed.feed ?? (parsed as unknown as Record<string, unknown>);
  const books: BookRecord[] = [];
  for (const raw of asArray(feed?.entry as Record<string, unknown> | Record<string, unknown>[] | undefined)) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    const title = collapse(textOf(entry.title));
    const entryId = collapse(textOf(entry.id)) || title;
    if (!title || !entryId) continue;
    const authors = authorsFromXml(entry);
    const summary = stripHtml(textOf(entry.summary) || textOf(entry.content));
    const published = textOf(entry.published) || textOf(entry.updated) || textOf(entry.issued);
    const links = asArray(entry.link as Record<string, unknown> | Record<string, unknown>[] | undefined);
    const formats: BookFormats = {};
    let coverUrl: string | undefined;
    let attributionUrl = resolveUrl(entryId, baseUrl) || baseUrl;
    for (const link of links) {
      const href = attr(link, 'href');
      const resolved = href ? resolveUrl(href, baseUrl) : undefined;
      if (!resolved) continue;
      const rel = attr(link, 'rel');
      const type = attr(link, 'type');
      if (!coverUrl && isCoverRel(rel, type)) coverUrl = resolved;
      if (rel.toLowerCase().split(/\s+/).includes('alternate') && type.toLowerCase().includes('html')) {
        attributionUrl = resolved;
      }
      const format = mimeFormat(type, resolved);
      if (format && (isAcquisitionRel(rel) || (!rel && format !== 'html'))) {
        if (!formats[format]) formats[format] = resolved;
      }
    }
    if (looksLikeNavigation(entry, formats, authors)) continue;
    const readable = Boolean(formats.epub || formats.pdf || formats.html || formats.txt);
    const sourceId = entryId;
    books.push({
      id: 'opds:' + sourceId,
      source: 'opds',
      sourceId,
      title,
      authors,
      language: languageFromXml(entry).toLowerCase(),
      publishYear: yearOf(published),
      description: summary || undefined,
      coverUrl,
      coverAccent: pickCoverAccent(sourceId),
      formats,
      copyright: copyrightFor(readable, attributionUrl, feedName),
    });
  }
  return books;
}

function namesFromUnknown(value: unknown): string[] {
  if (value == null) return [];
  if (typeof value === 'string' || typeof value === 'number') {
    const name = collapse(String(value));
    return name ? [name] : [];
  }
  if (Array.isArray(value)) return value.flatMap(namesFromUnknown);
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    const name = collapse(textOf(rec.name ?? rec));
    return name ? [name] : [];
  }
  return [];
}

function languageFromUnknown(value: unknown): string {
  if (Array.isArray(value)) return collapse(textOf(value[0])) || 'und';
  return collapse(textOf(value)) || 'und';
}

function collectPublications(data: unknown): Record<string, unknown>[] {
  if (!data || typeof data !== 'object') return [];
  const root = data as Record<string, unknown>;
  const pubs = asArray(root.publications as Record<string, unknown> | Record<string, unknown>[] | undefined);
  for (const group of asArray(root.groups as Record<string, unknown> | Record<string, unknown>[] | undefined)) {
    pubs.push(...asArray(group?.publications as Record<string, unknown> | Record<string, unknown>[] | undefined));
  }
  return pubs.filter((item) => item && typeof item === 'object');
}

function relList(rel: unknown): string[] {
  if (Array.isArray(rel)) return rel.map((item) => String(item));
  if (typeof rel === 'string') return rel.split(/\s+/).filter(Boolean);
  return [];
}

export function parseOpds20Json(data: unknown, baseUrl: string, feedName?: string): BookRecord[] {
  const books: BookRecord[] = [];
  for (const pub of collectPublications(data)) {
    const metadata = (pub.metadata && typeof pub.metadata === 'object' ? pub.metadata : {}) as Record<string, unknown>;
    const title = collapse(textOf(metadata.title));
    const identifier = collapse(textOf(metadata.identifier ?? pub.id ?? title));
    if (!title || !identifier) continue;
    const authors = namesFromUnknown(metadata.author ?? metadata.authors);
    const description = stripHtml(textOf(metadata.description));
    const published = textOf(metadata.published ?? metadata.modified);
    const formats: BookFormats = {};
    let coverUrl: string | undefined;
    let attributionUrl = resolveUrl(identifier, baseUrl) || baseUrl;
    let htmlSelfUrl: string | undefined;
    const images = asArray(pub.images as Record<string, unknown> | Record<string, unknown>[] | undefined);
    for (const image of images) {
      const href = textOf(image.href);
      const resolved = href ? resolveUrl(href, baseUrl) : undefined;
      if (resolved) {
        coverUrl = resolved;
        break;
      }
    }
    const links = asArray(pub.links as Record<string, unknown> | Record<string, unknown>[] | undefined);
    for (const link of links) {
      const href = textOf(link.href);
      const resolved = href ? resolveUrl(href, baseUrl) : undefined;
      if (!resolved) continue;
      const rels = relList(link.rel).join(' ');
      const type = textOf(link.type);
      if (!coverUrl && isCoverRel(rels, type)) coverUrl = resolved;
      if (relList(link.rel).includes('alternate') || rels.toLowerCase().includes('alternate')) {
        if (!type.toLowerCase().startsWith('application/epub') || !isAcquisitionRel(rels)) attributionUrl = resolved;
      }
      if (type.toLowerCase().split(';')[0].trim() === 'text/html' && !isAcquisitionRel(rels)) {
        const rList = relList(link.rel).map((r) => r.toLowerCase());
        if (rList.includes('self')) htmlSelfUrl = htmlSelfUrl ?? resolved;
      }
      const format = mimeFormat(type, resolved);
      if (format && (isAcquisitionRel(rels) || format !== 'html' || rels.toLowerCase().includes('acquisition'))) {
        if (!formats[format]) formats[format] = resolved;
      }
    }
    if (htmlSelfUrl && (!/^https?:\/\//i.test(attributionUrl) || attributionUrl === baseUrl)) {
      attributionUrl = htmlSelfUrl;
    }
    const readable = Boolean(formats.epub || formats.pdf || formats.html || formats.txt);
    books.push({
      id: 'opds:' + identifier,
      source: 'opds',
      sourceId: identifier,
      title,
      authors,
      language: languageFromUnknown(metadata.language).toLowerCase(),
      publishYear: yearOf(published),
      description: description || undefined,
      coverUrl,
      coverAccent: pickCoverAccent(identifier),
      formats,
      copyright: copyrightFor(readable, attributionUrl, feedName),
    });
  }
  return books;
}

function detectVersion(contentType: string, body: string): '1.2' | '2.0' | undefined {
  const type = contentType.toLowerCase();
  const trimmed = body.trim();
  if (type.includes('json') || type.includes('opds+json') || trimmed.startsWith('{')) return '2.0';
  if (type.includes('xml') || type.includes('atom') || trimmed.startsWith('<')) return '1.2';
  return undefined;
}

function feedTitle12(xml: string): string | undefined {
  try {
    const parsed = xmlParser.parse(xml) as { feed?: { title?: unknown } };
    const title = collapse(textOf(parsed.feed?.title));
    return title || undefined;
  } catch {
    return undefined;
  }
}

function feedTitle20(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const metadata = (data as { metadata?: { title?: unknown } }).metadata;
  const title = collapse(textOf(metadata?.title));
  return title || undefined;
}

function fillTemplate(template: string, query: string): string {
  const encoded = encodeURIComponent(query);
  return template
    .replace(/%7BsearchTerms%7D/gi, encoded)
    .replace(/\{searchTerms\}/gi, encoded)
    .replace(/%7Bquery%7D/gi, encoded)
    .replace(/\{query\}/gi, encoded)
    .replace(/%7B\?query(?:,[^}%]*)?%7D/gi, query ? '?query=' + encoded : '')
    .replace(/\{\?query(?:,[^}]*)?\}/gi, query ? '?query=' + encoded : '')
    .replace(/%7B&query(?:,[^}%]*)?%7D/gi, query ? '&query=' + encoded : '')
    .replace(/\{&query(?:,[^}]*)?\}/gi, query ? '&query=' + encoded : '');
}

function extractSearchHref12(xml: string, baseUrl: string): string | undefined {
  try {
    const parsed = xmlParser.parse(xml) as { feed?: { link?: unknown } };
    for (const link of asArray(parsed.feed?.link as Record<string, unknown> | Record<string, unknown>[] | undefined)) {
      const rel = attr(link, 'rel').toLowerCase();
      if (!rel.split(/\s+/).includes('search')) continue;
      const href = attr(link, 'href');
      const resolved = href ? resolveUrl(href, baseUrl) ?? (href.includes('{') ? new URL(href, baseUrl).href : undefined) : undefined;
      if (resolved || href) return resolved || href;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function extractOpenSearchTemplate(xml: string): string | undefined {
  try {
    const parsed = xmlParser.parse(xml) as { OpenSearchDescription?: { Url?: unknown }; Url?: unknown };
    const urls = asArray(
      (parsed.OpenSearchDescription?.Url ?? parsed.Url) as Record<string, unknown> | Record<string, unknown>[] | undefined,
    );
    const ranked = urls
      .map((item) => ({ type: attr(item, 'type').toLowerCase(), template: attr(item, 'template') }))
      .filter((item) => item.template);
    const preferred =
      ranked.find((item) => item.type.includes('opds') || item.type.includes('atom')) ||
      ranked.find((item) => item.type.includes('json')) ||
      ranked[0];
    return preferred?.template;
  } catch {
    return undefined;
  }
}

function extractSearchHref20(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const links = asArray((data as { links?: unknown }).links as Record<string, unknown> | Record<string, unknown>[] | undefined);
  for (const link of links) {
    const rels = relList(link.rel).map((item) => item.toLowerCase());
    if (!rels.includes('search')) continue;
    const href = textOf(link.href);
    if (href) return href;
  }
  return undefined;
}

function matchesQuery(book: BookRecord, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (book.title.toLowerCase().includes(q)) return true;
  return book.authors.some((author) => author.toLowerCase().includes(q));
}

function tagOpdsRecords(books: BookRecord[], feed: CustomOpdsFeed): BookRecord[] {
  return books.map((book) => {
    const entryId = book.sourceId || book.id.replace(/^opds:/, '');
    return {
      ...book,
      id: 'opds:' + feed.id + ':' + entryId,
      source: 'opds',
      opdsFeedId: feed.id,
      sourceId: entryId,
    };
  });
}

function allowedOpdsUrl(url: string): boolean {
  return isAllowedExternalUrl(url.replace(/\{[^}]+\}/g, 'x'));
}

async function fetchOpds(url: string, signal?: AbortSignal, timeoutMs = 12000): Promise<FetchedDoc> {
  if (!allowedOpdsUrl(url)) throw new Error('无效网址');
  const timer = AbortSignal.timeout(timeoutMs);
  const response = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/opds+json, application/opds-publication+json, application/atom+xml, application/xml, text/xml, application/json, */*',
    },
    redirect: 'follow',
    signal: signal ? AbortSignal.any([signal, timer]) : timer,
  });
  const body = await response.text();
  return {
    url: response.url || url,
    body,
    contentType: response.headers.get('content-type') ?? '',
    status: response.status,
  };
}

function parseFetched(doc: FetchedDoc, feedName?: string): { version: '1.2' | '2.0'; books: BookRecord[]; title?: string; json?: unknown } {
  const version = detectVersion(doc.contentType, doc.body);
  if (version === '2.0') {
    const json = JSON.parse(doc.body) as unknown;
    return { version, books: parseOpds20Json(json, doc.url, feedName), title: feedTitle20(json), json };
  }
  if (version === '1.2') {
    return { version, books: parseOpds12Xml(doc.body, doc.url, feedName), title: feedTitle12(doc.body) };
  }
  throw new Error('无法识别的 OPDS 目录格式');
}

export async function searchOpdsFeed(
  feed: CustomOpdsFeed,
  query: SearchQuery,
  signal?: AbortSignal,
): Promise<BookRecord[]> {
  const rawUrl = feed.url?.trim() ?? '';
  if (!allowedOpdsUrl(rawUrl)) throw new Error('无效网址');
  const q = query.query?.trim() ?? '';
  const timeoutMs = query.timeoutMs ?? 12000;
  const limit = query.limitPerSource ?? 20;
  let target = rawUrl.includes('{') ? fillTemplate(rawUrl, q) : rawUrl;
  if (!isAllowedExternalUrl(target)) throw new Error('无效网址');

  let doc = await fetchOpds(target, signal, timeoutMs);
  if (doc.status < 200 || doc.status >= 300) throw new Error('HTTP ' + doc.status);
  let parsed = parseFetched(doc, feed.name);
  let usedSearch = rawUrl.includes('{');

  if (q && !usedSearch) {
    if (parsed.version === '1.2') {
      const searchHref = extractSearchHref12(doc.body, doc.url);
      if (searchHref) {
        let searchUrl = searchHref;
        if (!/\{searchTerms\}|\{query\}|\{\?query/i.test(searchHref)) {
          const resolved = resolveUrl(searchHref, doc.url);
          if (resolved) {
            const desc = await fetchOpds(resolved, signal, timeoutMs);
            if (desc.status >= 200 && desc.status < 300) {
              const template = extractOpenSearchTemplate(desc.body);
              if (template) searchUrl = template;
            }
          }
        }
        const filled = fillTemplate(searchUrl, q);
        const absolute = resolveUrl(filled, doc.url) ?? filled;
        if (isAllowedExternalUrl(absolute)) {
          const searched = await fetchOpds(absolute, signal, timeoutMs);
          if (searched.status >= 200 && searched.status < 300) {
            doc = searched;
            parsed = parseFetched(doc, feed.name);
            usedSearch = true;
          }
        }
      }
    } else if (parsed.json) {
      const searchHref = extractSearchHref20(parsed.json);
      if (searchHref) {
        const filled = fillTemplate(searchHref, q);
        let absolute = filled;
        try {
          absolute = new URL(filled, doc.url).href;
        } catch {
          absolute = filled;
        }
        if (isAllowedExternalUrl(absolute)) {
          const searched = await fetchOpds(absolute, signal, timeoutMs);
          if (searched.status >= 200 && searched.status < 300) {
            doc = searched;
            parsed = parseFetched(doc, feed.name);
            usedSearch = true;
          }
        }
      }
    }
  }

  let books = parsed.books;
  if (q && !usedSearch) books = books.filter((book) => matchesQuery(book, q));
  return tagOpdsRecords(books, feed).slice(0, limit);
}

export async function testOpdsFeed(url: string, signal?: AbortSignal): Promise<OpdsTestResult> {
  const trimmed = url?.trim() ?? '';
  if (!/^https?:\/\//i.test(trimmed) || !allowedOpdsUrl(trimmed)) {
    return { ok: false, latencyMs: 0, error: '无效网址：仅支持 http(s) OPDS 地址' };
  }
  const started = Date.now();
  try {
    const target = trimmed.includes('{') ? fillTemplate(trimmed, 'test') : trimmed;
    if (!isAllowedExternalUrl(target)) {
      return { ok: false, latencyMs: 0, error: '无效网址：仅支持 http(s) OPDS 地址' };
    }
    const doc = await fetchOpds(target, signal);
    const latencyMs = Date.now() - started;
    if (doc.status < 200 || doc.status >= 300) {
      return { ok: false, latencyMs, error: 'HTTP ' + doc.status };
    }
    const parsed = parseFetched(doc);
    return {
      ok: true,
      version: parsed.version,
      title: parsed.title,
      bookCount: parsed.books.length,
      latencyMs,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
