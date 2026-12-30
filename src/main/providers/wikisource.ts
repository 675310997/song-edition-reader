import type { BookRecord, ChapterContent, SearchQuery } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';
import { toSimplifiedChinese } from './chineseProviders';

const USER_AGENT = 'LuminaFolio/1.0 (Global Free Legal Book Reader)';
const TIMEOUT_MS = 12_000;
const SUPPORTED_LANGS = ['zh', 'en', 'ja', 'fr', 'de', 'es', 'ru'] as const;
type WikisourceLang = (typeof SUPPORTED_LANGS)[number];

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const HIRAGANA_KATAKANA_RE = /[\u3040-\u309f\u30a0-\u30ff]/;
const CYRILLIC_RE = /[\u0400-\u04ff]/;
const WORD_CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
const LATIN_WORD_RE = /[A-Za-z0-9]+(?:'[A-Za-z]+)?/g;

const DANGEROUS_TAGS = ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'meta', 'link'];
const STRIP_MARKERS = [
  'mw-editsection',
  'ws-noexport',
  'noprint',
  'headertemplate',
  'header_notes',
  'footertemplate',
  'mw-empty-elt',
  'toc',
  'toccolours',
  'toctitle',
  'mw-jump-link',
];
const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);
const URI_ATTRS = ['href', 'src', 'xlink:href', 'action', 'formaction', 'poster', 'cite', 'background', 'data'];

interface WikisourceSearchHit {
  title: string;
  snippet?: string;
  wordcount?: number;
  size?: number;
}

function isSupportedLang(value: string): value is WikisourceLang {
  return (SUPPORTED_LANGS as readonly string[]).includes(value);
}

function mergeAbortSignals(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  if (!signal) return timeout;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([signal, timeout]);
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted || timeout.aborted) {
    controller.abort();
    return controller.signal;
  }
  signal.addEventListener('abort', abort, { once: true });
  timeout.addEventListener('abort', abort, { once: true });
  return controller.signal;
}

async function fetchWikisourceJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      signal: mergeAbortSignals(signal),
    });
    if (response.status === 429 && attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 800));
      continue;
    }
    if (!response.ok) {
      throw new Error(`Wikisource request failed (${response.status})`);
    }
    return (await response.json()) as T;
  }
  throw new Error('Wikisource request failed (429)');
}

function detectSearchLangs(query: SearchQuery): WikisourceLang[] {
  if (query.language && query.language !== 'all' && isSupportedLang(query.language)) {
    return [query.language];
  }
  const text = query.query ?? '';
  if (CJK_RE.test(text)) {
    return HIRAGANA_KATAKANA_RE.test(text) ? ['zh', 'ja'] : ['zh'];
  }
  if (CYRILLIC_RE.test(text)) return ['ru'];
  return ['en'];
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)));
}

function stripHtml(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function bookPrefix(title: string): string {
  const slash = title.indexOf('/');
  return slash === -1 ? title : title.slice(0, slash);
}

function dedupeSearchHits(hits: WikisourceSearchHit[]): WikisourceSearchHit[] {
  const groups = new Map<string, WikisourceSearchHit[]>();
  for (const hit of hits) {
    const prefix = bookPrefix(hit.title);
    const list = groups.get(prefix);
    if (list) list.push(hit);
    else groups.set(prefix, [hit]);
  }

  const seen = new Set<string>();
  const result: WikisourceSearchHit[] = [];
  for (const hit of hits) {
    const prefix = bookPrefix(hit.title);
    if (seen.has(prefix)) continue;
    seen.add(prefix);
    const group = groups.get(prefix) ?? [hit];
    const root = group.find((item) => item.title === prefix);
    if (root) result.push(root);
    else result.push(...group);
  }
  return result;
}

function wikiPageUrl(lang: string, title: string): string {
  return `https://${lang}.wikisource.org/wiki/${encodeURIComponent(title)}`;
}

function toBookRecord(lang: WikisourceLang, hit: WikisourceSearchHit): BookRecord {
  const canonicalTitle = hit.title;
  const displayTitle = lang === 'zh' ? toSimplifiedChinese(canonicalTitle) : canonicalTitle;
  const pageUrl = wikiPageUrl(lang, canonicalTitle);
  const id = `wikisource:${lang}:${canonicalTitle}`;
  return {
    id,
    source: 'wikisource',
    sourceId: `${lang}:${canonicalTitle}`,
    title: displayTitle,
    authors: [],
    language: lang,
    description: hit.snippet ? (lang === 'zh' ? toSimplifiedChinese(stripHtml(hit.snippet)) : stripHtml(hit.snippet)) : undefined,
    coverAccent: pickCoverAccent(id),
    formats: { wikisource: pageUrl },
    // Keep canonical page title for prefix/parse API lookups (redirects/variants resolve server-side).
    wikisourceTitle: canonicalTitle,
    copyright: {
      tier: 'public_domain',
      readableInApp: true,
      licenseName: 'Wikisource Free License / Public Domain',
      label: '公版全文',
      attributionUrl: pageUrl,
      notice: '维基文库自由公版文献，可应用内阅读。',
    },
  };
}

function variantQueryParam(lang: string): string {
  return lang === 'zh' ? '&variant=zh-hans' : '';
}

async function searchOneLang(
  lang: WikisourceLang,
  q: string,
  limit: number,
  signal?: AbortSignal,
): Promise<BookRecord[]> {
  const url =
    `https://${lang}.wikisource.org/w/api.php?action=query&list=search` +
    `&srsearch=${encodeURIComponent(q)}&srnamespace=0&srlimit=${limit}&format=json${variantQueryParam(lang)}`;
  const data = await fetchWikisourceJson<{
    query?: { search?: WikisourceSearchHit[] };
    error?: { info?: string };
  }>(url, signal);
  if (data.error) {
    throw new Error(data.error.info || 'Wikisource search failed');
  }
  const hits = dedupeSearchHits(data.query?.search ?? []);
  return hits.slice(0, limit).map((hit) => toBookRecord(lang, hit));
}

export async function searchWikisource(
  query: SearchQuery,
  signal?: AbortSignal,
): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const limit = Math.max(1, query.limitPerSource ?? 20);
  const langs = detectSearchLangs(query);
  const batches = await Promise.all(langs.map((lang) => searchOneLang(lang, q, limit, signal)));
  return batches.flat();
}

function attrValue(tag: string, name: string): string {
  const re = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = tag.match(re);
  return match?.[2] ?? match?.[3] ?? match?.[4] ?? '';
}

function skipElement(html: string, from: number, tagName: string): number {
  let depth = 1;
  let i = from;
  const openRe = new RegExp(`<\\s*${tagName}\\b`, 'ig');
  const closeRe = new RegExp(`<\\s*/\\s*${tagName}\\s*>`, 'ig');
  while (i < html.length && depth > 0) {
    openRe.lastIndex = i;
    closeRe.lastIndex = i;
    const nextOpen = openRe.exec(html);
    const nextClose = closeRe.exec(html);
    if (!nextClose) return html.length;
    if (nextOpen && nextOpen.index < nextClose.index) {
      const gt = html.indexOf('>', nextOpen.index);
      const chunk = gt === -1 ? '' : html.slice(nextOpen.index, gt + 1);
      if (!/\/\s*>$/.test(chunk) && !VOID_TAGS.has(tagName)) depth += 1;
      i = gt === -1 ? html.length : gt + 1;
    } else {
      depth -= 1;
      i = nextClose.index + nextClose[0].length;
    }
  }
  return i;
}

function removeDangerousTags(html: string): string {
  let i = 0;
  let out = '';
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      out += html.slice(i);
      break;
    }
    out += html.slice(i, lt);
    const nameMatch = html.slice(lt).match(/^<\s*\/?\s*([a-zA-Z0-9:-]+)/);
    const name = nameMatch?.[1]?.toLowerCase() ?? '';
    const closing = /^<\s*\//.test(html.slice(lt, lt + 3));
    if (!closing && DANGEROUS_TAGS.includes(name)) {
      const gt = html.indexOf('>', lt + 1);
      if (gt === -1) break;
      const raw = html.slice(lt, gt + 1);
      if (VOID_TAGS.has(name) || /\/\s*>$/.test(raw)) {
        i = gt + 1;
      } else {
        i = skipElement(html, gt + 1, name);
      }
      continue;
    }
    if (closing && DANGEROUS_TAGS.includes(name)) {
      const gt = html.indexOf('>', lt + 1);
      i = gt === -1 ? html.length : gt + 1;
      continue;
    }
    const gt = html.indexOf('>', lt + 1);
    if (gt === -1) {
      out += html.slice(lt);
      break;
    }
    out += html.slice(lt, gt + 1);
    i = gt + 1;
  }
  return out;
}

function removeMarkedElements(html: string, markers: string[]): string {
  const markerSet = new Set(markers.map((item) => item.toLowerCase()));
  let i = 0;
  let out = '';
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      out += html.slice(i);
      break;
    }
    out += html.slice(i, lt);
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    const gt = html.indexOf('>', lt + 1);
    if (gt === -1) {
      out += html.slice(lt);
      break;
    }
    const rawTag = html.slice(lt, gt + 1);
    const closing = /^<\s*\//.test(rawTag);
    const nameMatch = rawTag.match(/^<\s*\/?\s*([a-zA-Z0-9:-]+)/);
    const name = nameMatch?.[1]?.toLowerCase() ?? '';
    if (!closing && name) {
      const classes = attrValue(rawTag, 'class').toLowerCase().split(/\s+/).filter(Boolean);
      const id = attrValue(rawTag, 'id').toLowerCase();
      const hit = classes.some((cls) => markerSet.has(cls)) || markerSet.has(id);
      if (hit) {
        if (VOID_TAGS.has(name) || /\/\s*>$/.test(rawTag)) {
          i = gt + 1;
        } else {
          i = skipElement(html, gt + 1, name);
        }
        continue;
      }
    }
    out += rawTag;
    i = gt + 1;
  }
  return out;
}

function stripEventAttributes(html: string): string {
  return html.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

function isDangerousUri(value: string): boolean {
  const normalized = decodeHtmlEntities(value).trim().replace(/[\u0000-\u001f\u007f\s]+/g, '').toLowerCase();
  return (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('data:')
  );
}

function sanitizeUrisAndProtocols(html: string): string {
  return html.replace(/<([a-zA-Z0-9:-]+)(\s[^>]*)?>/g, (full, tagName: string, rawAttrs = '') => {
    if (!rawAttrs) return full;
    let attrs = rawAttrs;
    for (const attr of URI_ATTRS) {
      const re = new RegExp(`(\\s${attr}\\s*=\\s*)("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'ig');
      attrs = attrs.replace(re, (_m: string, prefix: string, quoted: string, d1?: string, d2?: string, bare?: string) => {
        const value = d1 ?? d2 ?? bare ?? '';
        if (isDangerousUri(value)) return `${prefix}"#"`;
        const trimmed = value.trim();
        if (trimmed.startsWith('//')) {
          const rewritten = `https:${trimmed}`;
          return quoted.startsWith("'") ? `${prefix}'${rewritten}'` : `${prefix}"${rewritten}"`;
        }
        return `${prefix}${quoted}`;
      });
    }
    attrs = attrs.replace(/url\(\s*(['"]?)\/\//gi, 'url($1https://');
    return `<${tagName}${attrs}>`;
  });
}

export function cleanWikisourceHtml(rawHtml: string): string {
  let html = String(rawHtml ?? '');
  html = html.replace(/<!--[\s\S]*?-->/g, '');
  html = removeDangerousTags(html);
  html = stripEventAttributes(html);
  html = sanitizeUrisAndProtocols(html);
  html = removeMarkedElements(html, STRIP_MARKERS);
  return html.trim();
}

function htmlToPlainText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|section)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function countWords(text: string): number {
  const cjk = text.match(WORD_CJK_RE)?.length ?? 0;
  const latinSource = text.replace(WORD_CJK_RE, ' ');
  const latin = latinSource.match(LATIN_WORD_RE)?.length ?? 0;
  return cjk + latin;
}

function resolveBookIdentity(book: BookRecord): { lang: WikisourceLang; title: string } {
  const langRaw = book.wikisourceLang || book.language || 'en';
  const lang: WikisourceLang = isSupportedLang(langRaw) ? langRaw : 'en';
  if (book.wikisourceTitle) return { lang, title: book.wikisourceTitle };
  const prefix = `wikisource:${lang}:`;
  if (book.id.startsWith(prefix)) return { lang, title: book.id.slice(prefix.length) };
  return { lang, title: book.title };
}

function isUsableSubpage(rootTitle: string, pageTitle: string, lang?: string): boolean {
  const norm = (s: string) => (lang === 'zh' ? toSimplifiedChinese(s) : s);
  const leaf = pageTitle.startsWith(`${rootTitle}/`)
    ? pageTitle.slice(rootTitle.length + 1)
    : norm(pageTitle).startsWith(`${norm(rootTitle)}/`)
      ? pageTitle.slice(rootTitle.length + 1)
      : '';
  if (!norm(pageTitle).startsWith(`${norm(rootTitle)}/`)) return false;
  if (/^(作者|Author|Talk|討論|讨论|User|用戶|用户|Wikisource|Index|索引|Category|分類|分类)[:：]/i.test(pageTitle)) {
    return false;
  }
  if (pageTitle.includes('作者:') || pageTitle.includes('Author:')) return false;
  const cleanLeaf = toSimplifiedChinese(leaf).trim();
  if (!cleanLeaf) return false;
  if (/^(index|全覽|全览|目錄|目录|目录页|header|footer|notes?)$/i.test(cleanLeaf)) return false;
  return true;
}

const CN_DIGITS: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4,
  五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};

function parseLooseNumber(raw: string): number | null {
  if (/^\d+$/.test(raw)) return Number(raw);
  if (raw === '十') return 10;
  const ten = raw.indexOf('十');
  if (ten === -1) return CN_DIGITS[raw] ?? null;
  const left = ten === 0 ? 1 : CN_DIGITS[raw[0]];
  const right = ten === raw.length - 1 ? 0 : CN_DIGITS[raw[raw.length - 1]];
  if (left == null || right == null) return null;
  return left * 10 + right;
}

function chapterSortParts(title: string): { group: number; num: number; label: string } {
  const leaf = title.includes('/') ? title.slice(title.indexOf('/') + 1) : title;
  if (/^(序|序言|序說|序说|自序|前言|引言|題辭|题辞)/.test(leaf)) {
    return { group: 0, num: 0, label: leaf };
  }
  const numbered =
    leaf.match(/第([0-9]+|[一二三四五六七八九十百零〇兩两]+)[章回卷篇節节]?/) ||
    leaf.match(/(?:卷|章|回|篇)?\s*([0-9]+)$/);
  const num = numbered ? parseLooseNumber(numbered[1]) : null;
  return { group: 1, num: num ?? Number.MAX_SAFE_INTEGER, label: leaf };
}

function naturalCompare(a: string, b: string): number {
  const left = chapterSortParts(a);
  const right = chapterSortParts(b);
  if (left.group !== right.group) return left.group - right.group;
  if (left.num !== right.num) return left.num - right.num;
  return left.label.localeCompare(right.label, undefined, { numeric: true, sensitivity: 'base' });
}

async function listSubpages(lang: string, title: string, signal?: AbortSignal): Promise<string[]> {
  const collected: string[] = [];
  let offset = 0;
  for (let page = 0; page < 4; page += 1) {
    const url =
      `https://${lang}.wikisource.org/w/api.php?action=query&list=prefixsearch` +
      `&pssearch=${encodeURIComponent(`${title}/`)}&pslimit=40&psoffset=${offset}&format=json${variantQueryParam(lang)}`;
    const data = await fetchWikisourceJson<{
      continue?: { psoffset?: number };
      query?: { prefixsearch?: Array<{ title?: string; ns?: number }> };
    }>(url, signal);
    const batch = (data.query?.prefixsearch ?? [])
      .filter((item) => (item.ns ?? 0) === 0 && typeof item.title === 'string')
      .map((item) => item.title as string)
      .filter((pageTitle) => isUsableSubpage(title, pageTitle, lang));
    collected.push(...batch);
    const nextOffset = data.continue?.psoffset;
    if (typeof nextOffset !== 'number' || nextOffset <= offset) break;
    offset = nextOffset;
  }
  const unique = [...new Set(collected)];
  unique.sort(naturalCompare);
  return unique.slice(0, 40);
}

async function parsePage(
  lang: string,
  pageTitle: string,
  signal?: AbortSignal,
): Promise<{ title: string; html: string }> {
  const url =
    `https://${lang}.wikisource.org/w/api.php?action=parse` +
    `&page=${encodeURIComponent(pageTitle)}&prop=text|displaytitle&format=json&redirects=1${variantQueryParam(lang)}`;
  const data = await fetchWikisourceJson<{
    parse?: { title?: string; displaytitle?: string; text?: { '*': string } | string };
    error?: { info?: string };
  }>(url, signal);
  if (data.error || !data.parse) {
    throw new Error(data.error?.info || `Failed to parse Wikisource page: ${pageTitle}`);
  }
  const rawHtml = typeof data.parse.text === 'string' ? data.parse.text : data.parse.text?.['*'] ?? '';
  const rawDisplay = stripHtml(data.parse.displaytitle || data.parse.title || pageTitle);
  const display = lang === 'zh' ? toSimplifiedChinese(rawDisplay) : rawDisplay;
  return { title: display || (lang === 'zh' ? toSimplifiedChinese(pageTitle) : pageTitle), html: rawHtml };
}

function toChapter(bookId: string, index: number, title: string, rawHtml: string): ChapterContent {
  const html = cleanWikisourceHtml(rawHtml);
  const plainText = htmlToPlainText(html);
  return {
    id: `${bookId}:${index}`,
    title,
    html,
    plainText,
    wordCount: countWords(plainText),
    index,
  };
}

async function mapInBatches<T, R>(
  items: T[],
  batchSize: number,
  mapper: (item: T, index: number) => Promise<R>,
  delayMs = 0,
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    if (i > 0 && delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    const batch = items.slice(i, i + batchSize);
    const mapped = await Promise.all(batch.map((item, offset) => mapper(item, i + offset)));
    results.push(...mapped);
  }
  return results;
}

export async function fetchWikisourceChapters(
  book: BookRecord,
  signal?: AbortSignal,
): Promise<ChapterContent[]> {
  const { lang, title } = resolveBookIdentity(book);
  let subpages: string[] = [];
  try {
    subpages = await listSubpages(lang, title, signal);
  } catch {
    subpages = [];
  }

  if (subpages.length > 0) {
    const parsed = await mapInBatches(subpages, 2, async (pageTitle, index) => {
      try {
        const page = await parsePage(lang, pageTitle, signal);
        const rawLeaf = page.title.includes('/')
          ? page.title.slice(page.title.indexOf('/') + 1)
          : page.title;
        const chapterTitle = lang === 'zh' ? toSimplifiedChinese(rawLeaf) : rawLeaf;
        return toChapter(book.id, index, chapterTitle, page.html);
      } catch {
        return null;
      }
    }, 150);
    const chapters = parsed.filter((chapter): chapter is ChapterContent => {
      return !!chapter && (chapter.plainText.length > 0 || chapter.html.length > 0);
    });
    if (chapters.length > 0) {
      return chapters.map((chapter, index) => ({ ...chapter, index, id: `${book.id}:${index}` }));
    }
  }

  const root = await parsePage(lang, title, signal);
  const rootTitle = root.title || (lang === 'zh' ? toSimplifiedChinese(title) : title);
  return [toChapter(book.id, 0, rootTitle, root.html)];
}
