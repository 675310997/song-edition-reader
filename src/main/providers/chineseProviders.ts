import type { BookRecord, ChapterContent, SearchQuery } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';
import { fetchJson } from '../net/httpClient';

const SHUGE_API = 'https://new.shuge.org/wp-json/wp/v2/posts';
const CTEXT_TITLES_URL = 'https://api.ctext.org/gettexttitles';
const CTEXT_TEXT_URL = 'https://api.ctext.org/gettext';
const CACHE_TTL_MS = 30 * 60 * 1000;

const WORD_CJK_RE = /[぀-ヿ㐀-䶿一-鿿豈-﫿]/g;
const LATIN_WORD_RE = /[A-Za-z0-9]+(?:'[A-Za-z]+)?/g;

function safeCodePoint(n: number): string {
  try {
    return String.fromCodePoint(n);
  } catch {
    return '';
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => safeCodePoint(Number(dec)))
    .replace(/&amp;/gi, '&');
}

function stripHtml(html: unknown): string {
  if (typeof html !== 'string') return '';
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function countWords(text: string): number {
  const cjk = text.match(WORD_CJK_RE)?.length ?? 0;
  const latin = text.replace(WORD_CJK_RE, ' ').match(LATIN_WORD_RE)?.length ?? 0;
  return cjk + latin;
}

/* ------------------------------------------------------------------ */
/* 书格 Shuge                                                          */
/* ------------------------------------------------------------------ */

function extractShugePdf(content: string): string | undefined {
  if (!content) return undefined;
  const re = /https?:\/\/[^\s"'<>]+?\.pdf(?:\?[^\s"'<>]*)?/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    const url = match[0];
    if (!url.startsWith('https://')) continue;
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (host === 'shuge.org' || host.endsWith('.shuge.org')) return url;
    } catch {
      /* 忽略非法 URL */
    }
  }
  return undefined;
}

export function parseShugePosts(posts: unknown): BookRecord[] {
  if (!Array.isArray(posts)) return [];
  const books: BookRecord[] = [];
  for (const post of posts) {
    if (!post || typeof post !== 'object') continue;
    const p = post as Record<string, any>;
    const title = stripHtml(p.title?.rendered);
    if (!title) continue;

    const sourceId = String(p.id ?? p.slug ?? title);
    const id = `shuge:${sourceId}`;
    const link = typeof p.link === 'string' && p.link ? p.link : 'https://new.shuge.org/';
    const description = stripHtml(p.excerpt?.rendered) || undefined;

    let coverUrl: string | undefined;
    const media = p._embedded?.['wp:featuredmedia'];
    const sourceUrl = Array.isArray(media) ? media[0]?.source_url : undefined;
    if (typeof sourceUrl === 'string' && sourceUrl.startsWith('https://')) coverUrl = sourceUrl;

    let authors: string[] = [];
    const embeddedAuthors = p._embedded?.author;
    if (Array.isArray(embeddedAuthors)) {
      authors = embeddedAuthors
        .map((a: any) => (typeof a?.name === 'string' ? a.name.trim() : ''))
        .filter(Boolean);
    }

    const content = typeof p.content?.rendered === 'string' ? p.content.rendered : '';
    const pdfUrl = extractShugePdf(content);

    books.push({
      id,
      source: 'shuge',
      sourceId,
      title,
      authors,
      language: 'zh',
      description,
      coverUrl,
      coverAccent: pickCoverAccent(id),
      formats: pdfUrl ? { pdf: pdfUrl } : { html: link },
      copyright: {
        tier: 'public_domain',
        readableInApp: !!pdfUrl,
        licenseName: 'Public Domain / 公版古籍',
        label: '古籍影像',
        attributionUrl: link,
        notice: pdfUrl
          ? '书格公版古籍影像 PDF，可应用内阅读。'
          : '书格公版古籍影像，前往官方页面浏览与下载。',
      },
    });
  }
  return books;
}

export async function searchShuge(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const limit = Math.max(1, Math.min(query.limitPerSource ?? 20, 100));
  const url = `${SHUGE_API}?search=${encodeURIComponent(q)}&per_page=${limit}&_embed`;
  const data = await fetchJson<unknown>(url, { signal, timeoutMs: query.timeoutMs });
  return parseShugePosts(data).slice(0, limit);
}

/* ------------------------------------------------------------------ */
/* 中国哲学书电子化计划 CText                                          */
/* ------------------------------------------------------------------ */

let ctextTitlesCache: { data: unknown; expires: number } | null = null;

async function loadCtextTitles(signal?: AbortSignal, timeoutMs?: number): Promise<unknown> {
  if (ctextTitlesCache && ctextTitlesCache.expires > Date.now()) return ctextTitlesCache.data;
  const data = await fetchJson<unknown>(CTEXT_TITLES_URL, {
    signal,
    timeoutMs: timeoutMs ?? 20000,
    cache: false,
  });
  ctextTitlesCache = { data, expires: Date.now() + CACHE_TTL_MS };
  return data;
}

function normalizeText(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function ctextOfficialUrl(urn: string): string {
  return `https://ctext.org/${urn.replace(/^ctp:/, '')}`;
}

export function filterCtextTitles(data: unknown, query: string, limit = 20): BookRecord[] {
  const raw = Array.isArray(data) ? data : (data as Record<string, any>)?.books;
  if (!Array.isArray(raw)) return [];
  const q = normalizeText(query ?? '');
  if (!q) return [];

  const scored: Array<{ book: BookRecord; score: number }> = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, any>;
    const title = typeof e.title === 'string' ? e.title.trim() : '';
    const urn = typeof e.urn === 'string' ? e.urn.trim() : '';
    if (!title || !urn) continue;
    const norm = normalizeText(title);
    if (!norm.includes(q) && !q.includes(norm)) continue;
    const score = norm === q ? 3 : norm.startsWith(q) ? 2 : 1;
    const id = `ctext:${urn}`;
    const officialUrl = ctextOfficialUrl(urn);
    scored.push({
      score,
      book: {
        id,
        source: 'ctext',
        sourceId: urn,
        title,
        authors: [],
        language: 'zh',
        coverAccent: pickCoverAccent(id),
        ctextUrn: urn,
        formats: { html: officialUrl },
        copyright: {
          tier: 'public_domain',
          readableInApp: true,
          licenseName: 'Public Domain / 公版古籍',
          label: '公版全文',
          attributionUrl: officialUrl,
          notice: '中国哲学书电子化计划公版古籍全文。',
        },
      },
    });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, limit)).map((item) => item.book);
}

export async function searchCtext(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const limit = Math.max(1, query.limitPerSource ?? 20);
  const data = await loadCtextTitles(signal, query.timeoutMs);
  return filterCtextTitles(data, q, limit);
}

function resolveCtextUrn(book: BookRecord): string {
  if (book.ctextUrn) return book.ctextUrn;
  if (book.sourceId && book.sourceId.startsWith('ctp:')) return book.sourceId;
  if (book.id.startsWith('ctext:')) {
    const rest = book.id.slice('ctext:'.length);
    if (rest.startsWith('ctp:')) return rest;
  }
  return '';
}

interface CtextLeaf {
  title: string;
  lines: string[];
}

function collectCtextLeaves(node: unknown, out: CtextLeaf[], fallbackTitle: string): void {
  if (!node || typeof node !== 'object') return;
  const n = node as Record<string, any>;
  const subsections = n.subsections;
  if (Array.isArray(subsections) && subsections.length > 0) {
    for (const sub of subsections) collectCtextLeaves(sub, out, fallbackTitle);
    return;
  }
  const fulltext = n.fulltext;
  let lines: string[] = [];
  if (Array.isArray(fulltext)) lines = fulltext.filter((x): x is string => typeof x === 'string');
  else if (typeof fulltext === 'string') lines = fulltext.split(/\r?\n/);
  lines = lines.map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return;
  const title = typeof n.title === 'string' && n.title.trim() ? n.title.trim() : fallbackTitle;
  out.push({ title, lines });
}

export async function fetchCtextChapters(book: BookRecord, signal?: AbortSignal): Promise<ChapterContent[]> {
  const urn = resolveCtextUrn(book);
  if (!urn) throw new Error('缺少 CText 书籍 URN');
  const url = `${CTEXT_TEXT_URL}?urn=${encodeURIComponent(urn)}`;
  const data = await fetchJson<Record<string, any>>(url, { signal });
  if (data && data.error) {
    throw new Error('CText 全文接口暂不可用（可能需要授权）');
  }
  const leaves: CtextLeaf[] = [];
  collectCtextLeaves(data, leaves, book.title);
  if (leaves.length === 0) throw new Error('未能从 CText 解析出章节内容');
  return leaves.map((leaf, index) => {
    const html = leaf.lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n');
    const plainText = leaf.lines.join('\n');
    return {
      id: `${book.id}:${index}`,
      title: leaf.title,
      html,
      plainText,
      wordCount: countWords(plainText),
      index,
    };
  });
}