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
import { fetchLargeText, fetchText } from '../net/httpClient';
import {
  extractHtmlValue,
  extractJsonValue,
  nodeInnerHtml,
  parseHtmlTree,
  queryJsonPath,
  querySelectorAll,
  removeMatchingNodes,
  resolveFormat,
  type HtmlNode,
} from './ruleSelector';

export const MAX_CUSTOM_RULE_CHAPTERS = 40;
const CHAPTER_BATCH = 3;
const CHAPTER_DELAY_MS = 100;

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

function resolveUrl(href: string, baseUrl: string): string | undefined {
  const raw = href.trim();
  if (!raw) return undefined;
  try {
    const resolved = new URL(raw, baseUrl).href;
    return isPublicSourceUrl(resolved) ? resolved : undefined;
  } catch {
    return undefined;
  }
}

function mergeHeaders(...parts: Array<Record<string, string> | undefined>): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const part of parts) {
    if (!part) continue;
    Object.assign(out, part);
  }
  return Object.keys(out).length ? out : undefined;
}

async function fetchRuleText(
  url: string,
  rule: CustomRuleSource,
  extra: { method?: 'GET' | 'POST'; body?: string; headers?: Record<string, string> },
  signal?: AbortSignal,
): Promise<string> {
  const method = extra.method ?? 'GET';
  return fetchText(url, {
    signal,
    timeoutMs: 12000,
    cache: false,
    method,
    body: method === 'POST' ? extra.body : undefined,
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
  return querySelectorAll(root, selector);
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
  fields: { title: string; bookUrl: string; author?: string; cover?: string; intro?: string; language?: string },
): BookRecord {
  const cover = fields.cover ? resolveUrl(fields.cover, rule.baseUrl) : undefined;
  return {
    id: bookId(rule, fields.bookUrl),
    source: 'custom_rule',
    sourceId: fnv1aHex(fields.bookUrl),
    title: fields.title,
    authors: fields.author ? [fields.author] : [],
    language: (fields.language || 'und').toLowerCase(),
    description: fields.intro || undefined,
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

export async function searchCustomRuleSource(
  rule: CustomRuleSource,
  query: string,
  signal?: AbortSignal,
): Promise<BookRecord[]> {
  const q = query.trim();
  const url = fillRuleUrl(rule.search.url, rule.baseUrl, q, 1);
  const method = rule.search.method ?? 'GET';
  const body = rule.search.body ? fillTemplate(rule.search.body, q, 1) : undefined;
  const raw = await fetchText(url, {
    signal,
    timeoutMs: 12000,
    cache: false,
    method,
    body: method === 'POST' ? body : undefined,
    headers: mergeHeaders(rule.headers, rule.search.headers),
  });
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
      const resolved = href ? resolveUrl(href, url) : undefined;
      if (!title || !resolved || seen.has(resolved)) continue;
      seen.add(resolved);
      books.push(toBookRecord(rule, {
        title,
        bookUrl: resolved,
        author: rule.search.author ? extractJsonValue(item, rule.search.author) : undefined,
        cover: rule.search.cover ? extractJsonValue(item, rule.search.cover) : undefined,
        intro: rule.search.intro ? extractJsonValue(item, rule.search.intro) : undefined,
        language: rule.search.language ? extractJsonValue(item, rule.search.language) : undefined,
      }));
    }
    return books;
  }
  const tree = parseHtmlTree(raw);
  for (const node of extractListHtml(tree, rule.search.list)) {
    const title = extractHtmlValue(node, rule.search.title);
    const href = extractHtmlValue(node, rule.search.bookUrl, 'href') || extractHtmlValue(node, rule.search.bookUrl);
    const resolved = href ? resolveUrl(href, url) : undefined;
    if (!title || !resolved || seen.has(resolved)) continue;
    seen.add(resolved);
    books.push(toBookRecord(rule, {
      title,
      bookUrl: resolved,
      author: rule.search.author ? extractHtmlValue(node, rule.search.author) : undefined,
      cover: rule.search.cover ? extractHtmlValue(node, rule.search.cover, 'href') || extractHtmlValue(node, rule.search.cover) : undefined,
      intro: rule.search.intro ? extractHtmlValue(node, rule.search.intro) : undefined,
      language: rule.search.language ? extractHtmlValue(node, rule.search.language) : undefined,
    }));
  }
  return books;
}

export interface CustomRuleTocItem {
  title: string;
  url: string;
}

export async function fetchCustomRuleDetailAndToc(
  book: BookRecord,
  rule: CustomRuleSource,
  signal?: AbortSignal,
): Promise<{ book: BookRecord; chapters: CustomRuleTocItem[] }> {
  const bookUrl = book.customBookUrl ?? book.formats.html ?? '';
  if (!isPublicSourceUrl(bookUrl)) throw new Error('无效网址');
  const detailRaw = await fetchRuleText(bookUrl, rule, { headers: rule.detail?.headers }, signal);
  const detailFormat = resolveFormat(detailRaw, rule.detail?.format);
  let nextBook = { ...book };
  let tocUrl = bookUrl;
  if (detailFormat === 'json') {
    const data = parseJson(detailRaw);
    const title = rule.detail?.title ? extractJsonValue(data, rule.detail.title) : '';
    const author = rule.detail?.author ? extractJsonValue(data, rule.detail.author) : '';
    const cover = rule.detail?.cover ? extractJsonValue(data, rule.detail.cover) : '';
    const intro = rule.detail?.intro ? extractJsonValue(data, rule.detail.intro) : '';
    const tocHref = rule.detail?.tocUrl ? extractJsonValue(data, rule.detail.tocUrl) : '';
    if (title) nextBook = { ...nextBook, title };
    if (author) nextBook = { ...nextBook, authors: [author] };
    if (cover) nextBook = { ...nextBook, coverUrl: resolveUrl(cover, bookUrl) ?? nextBook.coverUrl };
    if (intro) nextBook = { ...nextBook, description: intro };
    if (tocHref) tocUrl = resolveUrl(tocHref, bookUrl) ?? tocUrl;
  } else {
    const tree = parseHtmlTree(detailRaw);
    const title = rule.detail?.title ? extractHtmlValue(tree, rule.detail.title) : '';
    const author = rule.detail?.author ? extractHtmlValue(tree, rule.detail.author) : '';
    const cover = rule.detail?.cover
      ? extractHtmlValue(tree, rule.detail.cover, 'href') || extractHtmlValue(tree, rule.detail.cover)
      : '';
    const intro = rule.detail?.intro ? extractHtmlValue(tree, rule.detail.intro) : '';
    const tocHref = rule.detail?.tocUrl
      ? extractHtmlValue(tree, rule.detail.tocUrl, 'href') || extractHtmlValue(tree, rule.detail.tocUrl)
      : '';
    if (title) nextBook = { ...nextBook, title };
    if (author) nextBook = { ...nextBook, authors: [author] };
    if (cover) nextBook = { ...nextBook, coverUrl: resolveUrl(cover, bookUrl) ?? nextBook.coverUrl };
    if (intro) nextBook = { ...nextBook, description: intro };
    if (tocHref) tocUrl = resolveUrl(tocHref, bookUrl) ?? tocUrl;
  }

  const tocRaw = tocUrl === bookUrl && detailFormat !== 'json' ? detailRaw : await fetchRuleText(tocUrl, rule, { headers: rule.toc.headers }, signal);
  const tocFormat = resolveFormat(tocRaw, rule.toc.format);
  const chapters: CustomRuleTocItem[] = [];
  if (tocFormat === 'json') {
    const data = parseJson(tocRaw);
    const list = queryJsonPath(data, rule.toc.list);
    const items = list.length === 1 && Array.isArray(list[0]) ? list[0] as unknown[] : list;
    for (const item of items) {
      const title = extractJsonValue(item, rule.toc.title);
      const href = extractJsonValue(item, rule.toc.url);
      const resolved = href ? resolveUrl(href, tocUrl) : undefined;
      if (title && resolved) chapters.push({ title, url: resolved });
    }
  } else {
    const tree = parseHtmlTree(tocRaw);
    for (const node of querySelectorAll(tree, rule.toc.list)) {
      const title = extractHtmlValue(node, rule.toc.title);
      const href = extractHtmlValue(node, rule.toc.url, 'href') || extractHtmlValue(node, rule.toc.url);
      const resolved = href ? resolveUrl(href, tocUrl) : undefined;
      if (title && resolved) chapters.push({ title, url: resolved });
    }
  }
  if (rule.toc.reverse) chapters.reverse();
  return { book: nextBook, chapters };
}

async function fetchOneChapter(
  item: CustomRuleTocItem,
  rule: CustomRuleSource,
  signal?: AbortSignal,
): Promise<string> {
  const raw = await fetchRuleText(item.url, rule, { headers: rule.content.headers }, signal);
  const format = resolveFormat(raw, rule.content.format);
  let html = '';
  if (format === 'json') {
    html = extractJsonValue(parseJson(raw), rule.content.body);
  } else {
    const tree = parseHtmlTree(raw);
    if (rule.content.removeSelectors?.length) removeMatchingNodes(tree, rule.content.removeSelectors);
    const nodes = rule.content.body === '.' ? [tree] : querySelectorAll(tree, rule.content.body);
    html = nodes.map((node) => nodeInnerHtml(node) || extractHtmlValue(node, '.', 'html')).join('');
    if (!html) html = extractHtmlValue(tree, rule.content.body, 'html');
  }
  html = applyReplacePatterns(html, rule);
  return wrapPlainText(html);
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
    const results = await Promise.all(batch.map(async (item, offset) => {
      try {
        return await fetchOneChapter(item, rule, signal);
      } catch (err) {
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
    const books = await searchCustomRuleSource(rule, rule.testQuery?.trim() || 'test', signal);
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
