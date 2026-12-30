import { pickCoverAccent } from '../../shared/constants';
import {
  fillOpdsTemplate,
  fnv1aHex,
  isAllowedSourceTemplate,
  isPublicSourceUrl,
  isSafeRegexPattern,
  MAX_CUSTOM_IMPORT_BYTES,
  parseCustomSourceImportAsync,
  resolveSourceTemplate,
} from '../../shared/customSourceParser';
import type {
  BookRecord,
  ChapterContent,
  CustomRuleSource,
  CustomSourceImportResult,
  CustomSourceImportProgressEvent,
  CustomSourceTestResult,
} from '../../shared/types';
import { chapterFromHtml, sanitizeBookHtml } from '../content/htmlTextParser';
import { fetchLargeText, fetchTextWithMeta, type HttpTextResponse } from '../net/httpClient';
import {
  extractHtmlValue,
  extractJsonValue,
  nodeInnerHtml,
  parseHtmlTree,
  queryJsonPath,
  removeMatchingNodes,
  resolveFormat,
  selectHtmlNodes,
  type HtmlNode,
} from './ruleSelector';

export const MAX_CUSTOM_RULE_CHAPTERS = 40;
const CHAPTER_BATCH = 3;
const CHAPTER_DELAY_MS = 100;
const MAX_NEXT_PAGES = 5;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });
}

function fillTemplate(template: string, query: string, page: number): string {
  const encodedQuery = encodeURIComponent(query);
  const encodedPage = encodeURIComponent(String(page));
  return template
    .replace(/\{\{query\}\}/gi, encodedQuery)
    .replace(/\{query\}/gi, encodedQuery)
    .replace(/\{\{key\}\}/gi, encodedQuery)
    .replace(/\{key\}/gi, encodedQuery)
    .replace(/\{\{page\}\}/gi, encodedPage)
    .replace(/\{page\}/gi, encodedPage);
}

export function fillRuleUrl(template: string, baseUrl: string, query: string, page = 1): string {
  const original = resolveSourceTemplate(template, baseUrl);
  if (!original) throw new Error('无效网址');
  const filled = fillTemplate(template, query, page);
  const resolved = new URL(filled, baseUrl);
  if (!isPublicSourceUrl(resolved.href) || resolved.origin !== new URL(original).origin) throw new Error('无效网址');
  return resolved.href;
}

function stripLegadoUrlOptions(raw: string): string {
  const trimmed = raw.trim();
  const idx = trimmed.search(/,\s*\{[^}]*\}\s*$/);
  return idx >= 0 ? trimmed.slice(0, idx).trim() : trimmed;
}

function resolveUrl(href: string, baseUrl: string, fallbackBaseUrl?: string): string | undefined {
  const raw = stripLegadoUrlOptions(href);
  if (!raw || raw.startsWith('javascript:') || raw.startsWith('data:')) return undefined;
  try {
    const resolved = new URL(raw, baseUrl).href;
    return isPublicSourceUrl(resolved) ? resolved : undefined;
  } catch {
    if (fallbackBaseUrl && fallbackBaseUrl !== baseUrl) {
      try {
        const resolved = new URL(raw, fallbackBaseUrl).href;
        return isPublicSourceUrl(resolved) ? resolved : undefined;
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
}

function mergeHeaders(...parts: Array<Record<string, string> | undefined>): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  const seen = new Map<string, string>();
  for (const part of parts) {
    if (!part) continue;
    for (const [k, v] of Object.entries(part)) {
      if (typeof v !== 'string') continue;
      const lower = k.toLowerCase();
      const prev = seen.get(lower);
      if (prev && prev !== k) delete out[prev];
      seen.set(lower, k);
      out[k] = v;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

async function fetchRulePage(
  url: string,
  rule: CustomRuleSource,
  extra: { method?: 'GET' | 'POST'; body?: string; headers?: Record<string, string>; charset?: string; timeoutMs?: number },
  signal?: AbortSignal,
): Promise<HttpTextResponse> {
  const method = extra.method ?? 'GET';
  return fetchTextWithMeta(url, {
    signal,
    timeoutMs: extra.timeoutMs ?? 12000,
    cache: false,
    method,
    body: method === 'POST' ? extra.body : undefined,
    charset: extra.charset ?? rule.search.charset,
    preservePostOnRedirect: true,
    publicOnly: true,
    headers: mergeHeaders(rule.headers, extra.headers),
  });
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function extractListHtml(root: HtmlNode, selector: string): HtmlNode[] {
  return selectHtmlNodes(root, selector);
}

function applyReplacePatterns(text: string, rule: CustomRuleSource): string {
  let out = text;
  for (const item of rule.content.replacePatterns ?? []) {
    if (!isSafeRegexPattern(item.pattern)) continue;
    try {
      out = out.replace(new RegExp(item.pattern, 'g'), item.replacement ?? '');
    } catch {
      // Keep original text when a stored pattern cannot run.
    }
  }
  return out;
}

function wrapPlainText(text: string): string {
  if (/<[a-z][\s\S]*>/i.test(text)) return text;
  return text
    .split(/\n{2,}/)
    .map((para) => para.trim())
    .filter(Boolean)
    .map((para) => '<p>' + para.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</p>')
    .join('');
}

function bookId(rule: CustomRuleSource, bookUrl: string): string {
  return 'custom_rule:' + rule.id + ':' + fnv1aHex(bookUrl);
}

function toBookRecord(
  rule: CustomRuleSource,
  responseBaseUrl: string,
  fields: {
    title: string;
    bookUrl: string;
    author?: string;
    cover?: string;
    intro?: string;
    kind?: string;
    lastChapter?: string;
    language?: string;
  },
): BookRecord {
  const cover = fields.cover ? resolveUrl(fields.cover, responseBaseUrl, rule.baseUrl) : undefined;
  const subjects = fields.kind
    ? fields.kind.split(/[\s,|/·]+/).map((s) => s.trim()).filter(Boolean).slice(0, 6)
    : undefined;
  return {
    id: bookId(rule, fields.bookUrl),
    source: 'custom_rule',
    sourceId: fnv1aHex(fields.bookUrl),
    title: fields.title,
    subtitle: fields.lastChapter || undefined,
    authors: fields.author ? [fields.author] : [],
    language: (fields.language || 'und').toLowerCase(),
    description: fields.intro || undefined,
    subjects: subjects?.length ? subjects : undefined,
    coverUrl: cover,
    coverAccent: pickCoverAccent(fields.bookUrl),
    formats: { html: fields.bookUrl },
    customSourceId: rule.id,
    customBookUrl: fields.bookUrl,
    copyright: {
      tier: 'open_access',
      readableInApp: true,
      label: '自定义规则',
      licenseName: rule.name,
      attributionUrl: fields.bookUrl,
      notice: '由用户自行导入的声明式书源规则解析，请遵守原站点版权与使用条款。',
    },
  };
}

function extractCoverHtml(node: HtmlNode, expr: string): string {
  return extractHtmlValue(node, expr, 'src')
    || extractHtmlValue(node, expr, 'data-original')
    || extractHtmlValue(node, expr, 'data-src')
    || extractHtmlValue(node, expr, 'href')
    || extractHtmlValue(node, expr);
}

export async function searchCustomRuleSource(
  rule: CustomRuleSource,
  query: string,
  signal?: AbortSignal,
): Promise<BookRecord[]> {
  const q = query.trim();
  const url = fillRuleUrl(rule.search.url, rule.baseUrl, q, 1);
  const method = rule.search.method ?? 'GET';
  const body = rule.search.body ? fillTemplate(rule.search.body, q, 1) : undefined;
  const { text: raw, finalUrl } = await fetchRulePage(url, rule, {
    method,
    body,
    headers: rule.search.headers,
    charset: rule.search.charset,
  }, signal);
  const resolveBase = finalUrl || url;
  const format = resolveFormat(raw, rule.search.format);
  const books: BookRecord[] = [];
  const seen = new Set<string>();
  if (format === 'json') {
    const data = parseJson(raw);
    const list = queryJsonPath(data, rule.search.list);
    const items = list.length === 1 && Array.isArray(list[0]) ? list[0] as unknown[] : list;
    for (const item of items) {
      const title = extractJsonValue(item, rule.search.title);
      const href = extractJsonValue(item, rule.search.bookUrl);
      const resolved = href ? resolveUrl(href, resolveBase, rule.baseUrl) : undefined;
      if (!title || !resolved || seen.has(resolved)) continue;
      seen.add(resolved);
      books.push(toBookRecord(rule, resolveBase, {
        title,
        bookUrl: resolved,
        author: rule.search.author ? extractJsonValue(item, rule.search.author) : undefined,
        cover: rule.search.cover ? extractJsonValue(item, rule.search.cover) : undefined,
        intro: rule.search.intro ? extractJsonValue(item, rule.search.intro) : undefined,
        kind: rule.search.kind ? extractJsonValue(item, rule.search.kind) : undefined,
        lastChapter: rule.search.lastChapter ? extractJsonValue(item, rule.search.lastChapter) : undefined,
        language: rule.search.language ? extractJsonValue(item, rule.search.language) : undefined,
      }));
    }
    return books;
  }
  const tree = parseHtmlTree(raw);
  for (const node of extractListHtml(tree, rule.search.list)) {
    const title = extractHtmlValue(node, rule.search.title);
    const href = extractHtmlValue(node, rule.search.bookUrl, 'href') || extractHtmlValue(node, rule.search.bookUrl);
    const resolved = href ? resolveUrl(href, resolveBase, rule.baseUrl) : undefined;
    if (!title || !resolved || seen.has(resolved)) continue;
    seen.add(resolved);
    books.push(toBookRecord(rule, resolveBase, {
      title,
      bookUrl: resolved,
      author: rule.search.author ? extractHtmlValue(node, rule.search.author) : undefined,
      cover: rule.search.cover ? extractCoverHtml(node, rule.search.cover) : undefined,
      intro: rule.search.intro ? extractHtmlValue(node, rule.search.intro) : undefined,
      kind: rule.search.kind ? extractHtmlValue(node, rule.search.kind) : undefined,
      lastChapter: rule.search.lastChapter ? extractHtmlValue(node, rule.search.lastChapter) : undefined,
      language: rule.search.language ? extractHtmlValue(node, rule.search.language) : undefined,
    }));
  }
  return books;
}

export interface CustomRuleTocItem {
  title: string;
  url: string;
}

function parseTocPage(
  raw: string,
  pageUrl: string,
  rule: CustomRuleSource,
): { items: CustomRuleTocItem[]; nextUrl?: string } {
  const format = resolveFormat(raw, rule.toc.format);
  const items: CustomRuleTocItem[] = [];
  let nextHref = '';
  if (format === 'json') {
    const data = parseJson(raw);
    const list = queryJsonPath(data, rule.toc.list);
    const rows = list.length === 1 && Array.isArray(list[0]) ? list[0] as unknown[] : list;
    for (const item of rows) {
      const title = extractJsonValue(item, rule.toc.title);
      const href = extractJsonValue(item, rule.toc.url);
      const resolved = href ? resolveUrl(href, pageUrl, rule.baseUrl) : undefined;
      if (title && resolved) items.push({ title, url: resolved });
    }
    if (rule.toc.nextTocUrl) nextHref = extractJsonValue(data, rule.toc.nextTocUrl);
  } else {
    const tree = parseHtmlTree(raw);
    for (const node of selectHtmlNodes(tree, rule.toc.list)) {
      const title = extractHtmlValue(node, rule.toc.title);
      const href = extractHtmlValue(node, rule.toc.url, 'href') || extractHtmlValue(node, rule.toc.url);
      const resolved = href ? resolveUrl(href, pageUrl, rule.baseUrl) : undefined;
      if (title && resolved) items.push({ title, url: resolved });
    }
    if (rule.toc.nextTocUrl) {
      nextHref = extractHtmlValue(tree, rule.toc.nextTocUrl, 'href') || extractHtmlValue(tree, rule.toc.nextTocUrl);
    }
  }
  const nextUrl = nextHref ? resolveUrl(nextHref, pageUrl, rule.baseUrl) : undefined;
  return { items, nextUrl };
}

export async function fetchCustomRuleDetailAndToc(
  book: BookRecord,
  rule: CustomRuleSource,
  signal?: AbortSignal,
): Promise<{ book: BookRecord; chapters: CustomRuleTocItem[] }> {
  const bookUrl = book.customBookUrl ?? book.formats.html ?? '';
  if (!isPublicSourceUrl(bookUrl)) throw new Error('无效网址');
  const detailPage = await fetchRulePage(bookUrl, rule, { headers: rule.detail?.headers }, signal);
  const detailRaw = detailPage.text;
  const detailBaseUrl = detailPage.finalUrl || bookUrl;
  const detailFormat = resolveFormat(detailRaw, rule.detail?.format);
  let nextBook = { ...book };
  let tocUrl = detailBaseUrl;
  if (detailFormat === 'json') {
    const data = parseJson(detailRaw);
    const title = rule.detail?.title ? extractJsonValue(data, rule.detail.title) : '';
    const author = rule.detail?.author ? extractJsonValue(data, rule.detail.author) : '';
    const cover = rule.detail?.cover ? extractJsonValue(data, rule.detail.cover) : '';
    const intro = rule.detail?.intro ? extractJsonValue(data, rule.detail.intro) : '';
    const tocHref = rule.detail?.tocUrl ? extractJsonValue(data, rule.detail.tocUrl) : '';
    if (title) nextBook = { ...nextBook, title };
    if (author) nextBook = { ...nextBook, authors: [author] };
    if (cover) nextBook = { ...nextBook, coverUrl: resolveUrl(cover, detailBaseUrl, rule.baseUrl) ?? nextBook.coverUrl };
    if (intro) nextBook = { ...nextBook, description: intro };
    if (tocHref) tocUrl = resolveUrl(tocHref, detailBaseUrl, rule.baseUrl) ?? tocUrl;
  } else {
    const tree = parseHtmlTree(detailRaw);
    const title = rule.detail?.title ? extractHtmlValue(tree, rule.detail.title) : '';
    const author = rule.detail?.author ? extractHtmlValue(tree, rule.detail.author) : '';
    const cover = rule.detail?.cover ? extractCoverHtml(tree, rule.detail.cover) : '';
    const intro = rule.detail?.intro ? extractHtmlValue(tree, rule.detail.intro) : '';
    const tocHref = rule.detail?.tocUrl
      ? extractHtmlValue(tree, rule.detail.tocUrl, 'href') || extractHtmlValue(tree, rule.detail.tocUrl)
      : '';
    if (title) nextBook = { ...nextBook, title };
    if (author) nextBook = { ...nextBook, authors: [author] };
    if (cover) nextBook = { ...nextBook, coverUrl: resolveUrl(cover, detailBaseUrl, rule.baseUrl) ?? nextBook.coverUrl };
    if (intro) nextBook = { ...nextBook, description: intro };
    if (tocHref) tocUrl = resolveUrl(tocHref, detailBaseUrl, rule.baseUrl) ?? tocUrl;
  }

  const chapters: CustomRuleTocItem[] = [];
  const seenChapters = new Set<string>();
  const visitedPages = new Set<string>();
  let currentUrl: string | undefined = tocUrl;
  let firstRaw: string | undefined = tocUrl === detailBaseUrl && detailFormat !== 'json' ? detailRaw : undefined;

  for (let pageIdx = 0; pageIdx < MAX_NEXT_PAGES && currentUrl; pageIdx++) {
    if (visitedPages.has(currentUrl)) break;
    visitedPages.add(currentUrl);
    let raw: string;
    let resolvedPageUrl = currentUrl;
    if (firstRaw !== undefined) {
      raw = firstRaw;
      firstRaw = undefined;
    } else {
      const res = await fetchRulePage(currentUrl, rule, { headers: rule.toc.headers }, signal);
      raw = res.text;
      resolvedPageUrl = res.finalUrl || currentUrl;
    }
    const { items, nextUrl } = parseTocPage(raw, resolvedPageUrl, rule);
    for (const ch of items) {
      if (!seenChapters.has(ch.url)) {
        seenChapters.add(ch.url);
        chapters.push(ch);
      }
    }
    currentUrl = nextUrl && !visitedPages.has(nextUrl) ? nextUrl : undefined;
  }

  if (rule.toc.reverse) chapters.reverse();
  return { book: nextBook, chapters };
}

function parseContentPage(
  raw: string,
  pageUrl: string,
  rule: CustomRuleSource,
): { html: string; nextUrl?: string } {
  const format = resolveFormat(raw, rule.content.format);
  let html = '';
  let nextHref = '';
  if (format === 'json') {
    const data = parseJson(raw);
    html = extractJsonValue(data, rule.content.body);
    if (rule.content.nextContentUrl) nextHref = extractJsonValue(data, rule.content.nextContentUrl);
  } else {
    const tree = parseHtmlTree(raw);
    if (rule.content.removeSelectors?.length) removeMatchingNodes(tree, rule.content.removeSelectors);
    if (rule.content.nextContentUrl) {
      nextHref = extractHtmlValue(tree, rule.content.nextContentUrl, 'href')
        || extractHtmlValue(tree, rule.content.nextContentUrl);
    }
    const hasExplicitMode = /@(?:text|textNodes|ownText|html|all|outerHtml)(?:##|$)/i.test(rule.content.body)
      || /^@xpath:|^(?:\.\/)?\//i.test(rule.content.body);
    if (hasExplicitMode) {
      html = extractHtmlValue(tree, rule.content.body, 'html');
    } else {
      const nodes = rule.content.body === '.' ? [tree] : selectHtmlNodes(tree, rule.content.body);
      html = nodes.map((node) => nodeInnerHtml(node) || extractHtmlValue(node, '.', 'html')).join('');
      if (!html) html = extractHtmlValue(tree, rule.content.body, 'html');
    }
  }
  const nextUrl = nextHref ? resolveUrl(nextHref, pageUrl, rule.baseUrl) : undefined;
  return { html, nextUrl };
}

async function fetchOneChapter(
  item: CustomRuleTocItem,
  rule: CustomRuleSource,
  signal?: AbortSignal,
): Promise<string> {
  const parts: string[] = [];
  const visited = new Set<string>();
  let currentUrl: string | undefined = item.url;
  for (let pageIdx = 0; pageIdx < MAX_NEXT_PAGES && currentUrl; pageIdx++) {
    if (visited.has(currentUrl)) break;
    visited.add(currentUrl);
    const res = await fetchRulePage(currentUrl, rule, { headers: rule.content.headers }, signal);
    const pageUrl = res.finalUrl || currentUrl;
    const { html, nextUrl } = parseContentPage(res.text, pageUrl, rule);
    if (html) parts.push(html);
    currentUrl = nextUrl && !visited.has(nextUrl) ? nextUrl : undefined;
  }
  const combined = applyReplacePatterns(parts.join('\n'), rule);
  return wrapPlainText(combined);
}

export async function fetchCustomRuleChapters(
  book: BookRecord,
  rule: CustomRuleSource,
  signal?: AbortSignal,
): Promise<ChapterContent[]> {
  const { chapters: toc } = await fetchCustomRuleDetailAndToc(book, rule, signal);
  const limited = toc.slice(0, MAX_CUSTOM_RULE_CHAPTERS);
  const htmls: string[] = new Array(limited.length).fill('');
  for (let i = 0; i < limited.length; i += CHAPTER_BATCH) {
    signal?.throwIfAborted();
    const batch = limited.slice(i, i + CHAPTER_BATCH);
    const results = await Promise.all(batch.map(async (item) => {
      try {
        return await fetchOneChapter(item, rule, signal);
      } catch {
        signal?.throwIfAborted();
        return '';
      }
    }));
    results.forEach((html, offset) => {
      htmls[i + offset] = html;
    });
    if (i + CHAPTER_BATCH < limited.length) await sleep(CHAPTER_DELAY_MS, signal);
  }
  return limited.map((item, index) => {
    const html = sanitizeBookHtml(htmls[index] || '<p></p>');
    return chapterFromHtml(item.title || ('第 ' + (index + 1) + ' 章'), html, index);
  });
}

export async function testCustomRuleSource(
  rule: CustomRuleSource,
  signal?: AbortSignal,
): Promise<CustomSourceTestResult> {
  const started = Date.now();
  try {
    const books = await searchCustomRuleSource(rule, rule.testQuery?.trim() || '斗破苍穹', signal);
    if (books.length === 0) {
      return {
        ok: false,
        kind: 'rule',
        title: rule.name,
        itemCount: 0,
        latencyMs: Date.now() - started,
        error: '站点可连通，但规则未匹配到任何书籍',
      };
    }
    return {
      ok: true,
      kind: 'rule',
      title: rule.name,
      itemCount: books.length,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    return {
      ok: false,
      kind: 'rule',
      title: rule.name,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function fetchCustomSourceFromUrl(
  url: string,
  defaultGroup?: string,
  signal?: AbortSignal,
  opts?: { maxBytes?: number; onProgress?: (event: Omit<CustomSourceImportProgressEvent, 'jobId'>) => void },
): Promise<CustomSourceImportResult> {
  try {
    signal?.throwIfAborted();
    const trimmed = url?.trim() ?? '';
    if (!isAllowedSourceTemplate(trimmed)) throw new Error('无效网址：仅支持不含凭据的公网 http(s) 地址');
    const target = fillOpdsTemplate(trimmed, 'test');
    if (!isPublicSourceUrl(target)) throw new Error('无效网址');
    const maxBytes = opts?.maxBytes ?? MAX_CUSTOM_IMPORT_BYTES;
    opts?.onProgress?.({ stage: 'downloading', loadedBytes: 0 });
    const { text, byteLength } = await fetchLargeText(target, {
      signal, maxBytes, onProgress: p => opts?.onProgress?.({ stage: 'downloading', ...p }),
    });
    signal?.throwIfAborted();
    opts?.onProgress?.({ stage: 'parsing', processed: 0 });
    return await parseCustomSourceImportAsync(text, {
      defaultGroup, sourceUrl: trimmed, knownByteLength: byteLength, maxBytes, signal,
      onProgress: p => opts?.onProgress?.({ stage: 'parsing', ...p }),
    });
  } catch (err) {
    if (signal?.aborted) throw new DOMException('已取消导入', 'AbortError');
    return {
      opdsFeeds: [],
      ruleSources: [],
      errors: [err instanceof Error ? err.message : String(err)],
    };
  }
}
