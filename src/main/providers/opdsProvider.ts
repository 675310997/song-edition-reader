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
import {
  fillOpdsTemplate, hasOpdsTemplate, isAllowedSourceTemplate, isPublicSourceUrl, resolveSourceTemplate,
} from '../../shared/customSourceParser';
import { fetchText } from '../net/httpClient';

export { fillOpdsTemplate, hasOpdsTemplate };

type FeedNode = Record<string, unknown>;

interface Section {
  title: string;
  href: string;
}

interface Catalog {
  version: '1.2' | '2.0';
  title?: string;
  books: BookRecord[];
  navigation: Section[];
  searchHref?: string;
  next?: string;
  alternate?: string;
  indirect: Map<BookRecord, string>;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  trimValues: true,
  parseTagValue: false,
  isArray: (name) => ['entry', 'link', 'author', 'category', 'contributor'].includes(name),
});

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
    // 空的 <content type="text"/> 只有 XML 属性，不能把属性值当成作者。
    for (const [key, child] of Object.entries(rec)) {
      if (key.startsWith('@_')) continue;
      const localized = textOf(child);
      if (localized) return localized;
    }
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
    return isPublicSourceUrl(resolved) ? resolved : undefined;
  } catch {
    return undefined;
  }
}

// 详情页也经过这两个解析器，合并版本时只会拿到桌面端允许的下载地址。
function addFormat(formats: BookFormats, format: keyof BookFormats, resolved: string, baseUrl: string) {
  if (formats[format]) return;
  const url = new URL(resolved);
  if (url.port || url.username || url.password) return;
  if (url.protocol === 'http:') {
    const base = new URL(baseUrl);
    if (base.protocol !== 'https:' || base.port || base.hostname !== url.hostname) return;
    url.protocol = 'https:';
  }
  if (url.protocol === 'https:') formats[format] = url.href;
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
    t.startsWith('image/')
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

function nodes(value: unknown): FeedNode[] {
  return asArray(value).filter((item): item is FeedNode => !!item && typeof item === 'object');
}

function hasRel(link: FeedNode, rel: string): boolean {
  return relList(link.rel ?? link['@_rel']).some((value) => value.toLowerCase() === rel);
}

function addSection(catalog: Catalog, link: FeedNode, base: string, title = attr(link, 'title'), canonical?: string) {
  const href = canonical ?? resolveUrl(attr(link, 'href'), base);
  if (href && !isCoverRel(attr(link, 'rel'), attr(link, 'type'))) catalog.navigation.push({ title, href });
}

// 重定向后的目录有时仍返回相对链接。仅在两级标识都确认同一主机且路径、参数一致时使用正式地址。
function canonicalSection(feed: FeedNode, entry: FeedNode, link: FeedNode, base: string): string | undefined {
  const href = attr(link, 'href');
  const id = textOf(entry.id);
  const feedId = textOf(feed.id);
  if (!/^\/[^/]/.test(href) || !id.startsWith('https://') || !isPublicSourceUrl(id) || !isPublicSourceUrl(feedId)) return;
  const origin = new URL(id);
  const root = new URL(feedId);
  if (root.host === origin.host && root.pathname === new URL(base).pathname && resolveUrl(href, id) === id) return id;
}

function readFeedLinks(catalog: Catalog, links: FeedNode[], base: string) {
  for (const link of links) {
    const href = attr(link, 'href');
    if (hasRel(link, 'search')) catalog.searchHref ||= href;
    if (hasRel(link, 'next')) catalog.next ??= resolveUrl(href, base);
    if (hasRel(link, 'subsection')) addSection(catalog, link, base);
    if (hasRel(link, 'alternate') && /html/i.test(attr(link, 'type'))) {
      catalog.alternate ??= resolveUrl(href, base);
    }
  }
}

function isIndirectBook(entry: FeedNode, link: FeedNode, authors: string[]): boolean {
  if (authors.length) return true;
  const content = textOf(entry.content).trim();
  // 无作者的目录链接默认是导航。Gutenberg 等用 subsection 指向单书，并把作者放在 content 里。
  const href = attr(link, 'href');
  const bookPath = /(?:^|\/)(?:(?:e?books?|publications?)\/[^/?#]+|\d+\.(?:opds|xml))$/i;
  const type = attr(entry.content as FeedNode, 'type');
  return hasRel(link, 'subsection') && bookPath.test(href) &&
    content.length > 0 && content.length <= 80 && !/[\r\n]|[.。]$/.test(content) &&
    (!type || type === 'text') && !/[.。]$/.test(textOf(entry.summary).trim());
}

export function parseOpds12Xml(xml: string, baseUrl: string, feedName?: string): BookRecord[] {
  try {
    return parseXmlCatalog(xml, baseUrl, feedName).books;
  } catch {
    return [];
  }
}

function parseXmlCatalog(xml: string, baseUrl: string, feedName?: string): Catalog {
  const parsed = xmlParser.parse(xml) as { feed?: FeedNode; entry?: FeedNode[] };
  if (parsed.feed == null && !parsed.entry) throw new Error('无法识别的 OPDS 目录格式');
  const feed: FeedNode = parsed.feed ?? parsed;
  const catalog: Catalog = {
    version: '1.2', title: collapse(textOf(feed.title)) || undefined,
    books: [], navigation: [], indirect: new Map(),
  };
  readFeedLinks(catalog, nodes(feed.link), baseUrl);
  for (const entry of nodes(feed.entry)) {
    const title = collapse(textOf(entry.title));
    const entryId = collapse(textOf(entry.id)) || title;
    if (!title || !entryId) continue;
    const authors = authorsFromXml(entry);
    const summary = stripHtml(textOf(entry.summary) || textOf(entry.content));
    const published = textOf(entry.published) || textOf(entry.updated) || textOf(entry.issued);
    const links = nodes(entry.link);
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
        addFormat(formats, format, resolved, baseUrl);
      }
    }
    let subsectionHref: string | undefined;
    const functional = links.filter(link => {
      const rel = attr(link, 'rel');
      const type = attr(link, 'type');
      return !isCoverRel(rel, type) && !isAcquisitionRel(rel) && !mimeFormat(type, attr(link, 'href'));
    });
    const repeatsTitle = collapse(textOf(entry.content)).toLowerCase() === title.toLowerCase();
    const catalogLinks = functional.every(link =>
      hasRel(link, 'subsection') || hasRel(link, 'collection') || hasRel(link, 'start') ||
      /opds-catalog|atom\+xml/i.test(attr(link, 'type')));
    if (!Object.keys(formats).length && functional.length && (repeatsTitle || catalogLinks)) {
      const subsection = functional.find(link => hasRel(link, 'subsection')) ?? functional[0];
      if (repeatsTitle || !isIndirectBook(entry, subsection, authors)) {
        for (const link of functional) addSection(catalog, link, baseUrl, title, canonicalSection(feed, entry, link, baseUrl));
        continue;
      }
      subsectionHref = resolveUrl(attr(subsection, 'href'), baseUrl);
      if (!authors.length) authors.push(collapse(textOf(entry.content)));
    }
    const readable = Boolean(formats.epub || formats.pdf || formats.html || formats.txt);
    const sourceId = entryId;
    const book: BookRecord = {
      id: 'opds:' + sourceId,
      source: 'opds',
      sourceId,
      title,
      authors,
      language: languageFromXml(entry).toLowerCase(),
      publishYear: yearOf(published),
      description: summary && !authors.includes(summary) ? summary : undefined,
      coverUrl,
      coverAccent: pickCoverAccent(sourceId),
      formats,
      copyright: copyrightFor(readable, attributionUrl, feedName),
    };
    catalog.books.push(book);
    if (subsectionHref) catalog.indirect.set(book, subsectionHref);
  }
  return catalog;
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
  const pubs = nodes(root.publications);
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
        addFormat(formats, format, resolved, baseUrl);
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

function parseCatalog(body: string, url: string, feedName?: string): Catalog {
  if (!body.trimStart().startsWith('{')) return parseXmlCatalog(body, url, feedName);
  const data = JSON.parse(body) as FeedNode;
  if (![data.publications, data.navigation, data.groups].some(Array.isArray)) {
    throw new Error('无法识别的 OPDS 目录格式');
  }
  const catalog: Catalog = {
    version: '2.0', title: collapse(textOf((data.metadata as FeedNode)?.title)) || undefined,
    books: parseOpds20Json(data, url, feedName), navigation: [], indirect: new Map(),
  };
  readFeedLinks(catalog, nodes(data.links), url);
  for (const link of nodes(data.navigation)) addSection(catalog, link, url);
  for (const group of nodes(data.groups)) {
    const title = textOf((group.metadata as FeedNode)?.title);
    for (const link of nodes(group.links)) {
      if ((!relList(link.rel).length || hasRel(link, 'self') || hasRel(link, 'subsection')) &&
          /opds|json/i.test(textOf(link.type))) {
        addSection(catalog, link, url, textOf(link.title) || title);
      }
    }
  }
  return catalog;
}

function matchesQuery(book: BookRecord, query: string): boolean {
  const text = [book.title, ...book.authors].join(' ').toLowerCase();
  return query.toLowerCase().split(/\s+/).every(token => text.includes(token));
}

function priority(section: Section): number {
  const url = new URL(section.href);
  const value = section.title + ' ' + url.pathname + url.search;
  if (/random|author|subject|shelf|category|language|login|sign|account|随机|作者|分类|登录/i.test(value)) return -1;
  return /popular|most downloaded|downloads|hot|featured|recently|latest|new|catalog|all books|热门|流行|最新|推荐|全部/i.test(value) ? 1 : 0;
}

// 每批最多六项，后三项复用前三项的并发位置。
function schedule<T>(jobs: Promise<T>[], task: () => Promise<T>) {
  const previous = jobs[jobs.length - 3] ?? Promise.resolve();
  jobs.push(previous.then(task));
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

async function fetchOpds(url: string, signal?: AbortSignal, timeoutMs = 12000): Promise<string> {
  if (!isPublicSourceUrl(url)) throw new Error('无效网址');
  return fetchText(url, {
    signal,
    timeoutMs,
    headers: {
      Accept: 'application/opds+json, application/opds-publication+json, application/atom+xml, application/xml, text/xml, application/json, */*',
    },
  });
}

function mergeDetails(book: BookRecord, details: Catalog, feedName: string) {
  // 单书目录可能按版本分条，且只在目录顶层提供 HTML 主页。
  const editions = details.books.filter(item =>
    item.sourceId === book.sourceId || item.title.toLowerCase() === book.title.toLowerCase());
  if (!editions.length && details.books.length === 1) editions.push(details.books[0]);
  for (const edition of editions) {
    book.formats = { ...edition.formats, ...book.formats };
    book.coverUrl ??= edition.coverUrl;
  }
  if (editions.length) {
    const attribution = details.alternate ?? editions[0].copyright.attributionUrl;
    book.copyright = copyrightFor(!!Object.keys(book.formats).length, attribution, feedName);
  }
}

export async function searchOpdsFeed(
  feed: CustomOpdsFeed,
  query: SearchQuery,
  signal?: AbortSignal,
): Promise<BookRecord[]> {
  const rawUrl = feed.url?.trim() ?? '';
  if (!isAllowedSourceTemplate(rawUrl)) throw new Error('无效网址');
  const q = query.query?.trim() ?? '';
  const timeoutMs = query.timeoutMs ?? 12000;
  // 联邦搜索先开始计时，给已收集的结果留出解析和返回时间。
  const safetyMargin = Math.max(400, Math.round(timeoutMs * 0.15));
  const effectiveBudget = Math.max(300, Math.min(timeoutMs - safetyMargin, 18000));
  const deadline = Date.now() + effectiveBudget;
  const timer = AbortSignal.timeout(effectiveBudget);
  const combined = signal ? AbortSignal.any([signal, timer]) : timer;
  const remainingBudget = () => deadline - Date.now();
  const limit = query.limitPerSource ?? 20;
  const direct = hasOpdsTemplate(rawUrl);
  const target = fillOpdsTemplate(rawUrl, q);
  const root = parseCatalog(await fetchOpds(target, combined, effectiveBudget), target, feed.name);
  const visitedUrls = new Set<string>([new URL(target).href.split('#')[0]]);

  // 分页、分区和详情共用剩余时间，任一请求失败都保留已取得的书目。
  async function follow<T>(url: string | undefined, parse: (body: string, url: string) => T, capMs = 4500) {
    const left = remainingBudget();
    if (!url || left < 450 || combined.aborted || !isPublicSourceUrl(url)) return;
    const key = new URL(url).href.split('#')[0];
    if (visitedUrls.has(key)) return;
    visitedUrls.add(key);
    try {
      const body = await fetchOpds(url, combined, Math.min(left, capMs));
      return parse(body, url);
    } catch {
      return undefined;
    }
  }
  const parse = (body: string, url: string) => parseCatalog(body, url, feed.name);

  async function remoteSearch(href: string): Promise<Catalog | undefined> {
    let template = resolveSourceTemplate(href, target);
    if (!template || !isAllowedSourceTemplate(template)) return;
    if (!hasOpdsTemplate(template)) {
      // 描述文件只读取一次；缺少有效模板时不能把描述文件本身当搜索结果。
      template = await follow(template, (xml, base) => {
        const raw = extractOpenSearchTemplate(xml);
        return raw ? resolveSourceTemplate(raw, base) : undefined;
      }, 3000);
      if (!template || !isAllowedSourceTemplate(template)) return;
    }
    return follow(fillOpdsTemplate(template, q), parse, Math.max(4500, remainingBudget()));
  }

  const searched = q && !direct && root.searchHref ? await remoteSearch(root.searchHref) : undefined;
  const remote = searched && (searched.books.length || !searched.navigation.length) ? searched : undefined;
  const local = !direct && !remote;
  const seen = new Set<string>();
  const matches: BookRecord[] = [];
  const hydration: Promise<void>[] = [];
  function collect(page: Catalog) {
    for (const book of page.books) {
      if (seen.size >= 100 || matches.length >= limit) break;
      const key = book.sourceId || book.id;
      if (seen.has(key)) continue;
      seen.add(key);
      if (local && q && !matchesQuery(book, q)) continue;
      matches.push(book);
      const href = page.indirect.get(book);
      if (href && hydration.length < 6) {
        schedule(hydration, async () => {
          const details = await follow(href, parse, Math.max(4500, remainingBudget()));
          if (details) mergeDetails(book, details, feed.name);
        });
      }
    }
  }

  collect(remote ?? root);
  if (local) {
    let next = root.next;
    for (let page = 2; next && page <= 5 && seen.size < 100 && matches.length < limit; page++) {
      if (q && matches.length && (matches.length >= Math.min(limit, 5) ||
          remainingBudget() < Math.max(2500, effectiveBudget * 0.5))) break;
      const more = await follow(next, parse, 3500);
      if (!more) break;
      collect(more);
      next = more.next;
    }
    if (root.navigation.length && !root.books.some(book => book.copyright.readableInApp) &&
        matches.length < limit && seen.size < 100) {
      const sections = new Set<string>();
      for (const section of root.navigation.sort((a, b) => priority(b) - priority(a))) {
        const url = section.href.split('#')[0];
        if (!visitedUrls.has(url)) sections.add(url);
        if (sections.size >= 6) break;
      }
      const pages: Promise<Catalog | undefined>[] = [];
      for (const url of sections) schedule(pages, () => follow(url, parse, Math.max(4500, remainingBudget())));
      for (const job of pages) {
        const page = await job;
        if (page) collect(page);
      }
    }
  }

  await Promise.all(hydration);
  if (!matches.length) signal?.throwIfAborted();
  return tagOpdsRecords(matches, feed);
}

export async function testOpdsFeed(url: string, signal?: AbortSignal): Promise<OpdsTestResult> {
  const trimmed = url?.trim() ?? '';
  if (!isAllowedSourceTemplate(trimmed)) {
    return { ok: false, latencyMs: 0, error: '无效网址：仅支持 http(s) OPDS 地址' };
  }
  const started = Date.now();
  try {
    const target = fillOpdsTemplate(trimmed, 'test');
    const parsed = parseCatalog(await fetchOpds(target, signal), target);
    const latencyMs = Date.now() - started;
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
