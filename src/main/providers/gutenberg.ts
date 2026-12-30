import { XMLParser } from 'fast-xml-parser';
import type { BookRecord, SearchQuery } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';
import { fetchJson, fetchText } from '../net/httpClient';

const root = 'https://www.gutenberg.org';
const GUTENDEX_API = 'https://gutendex.com/books/';

export function parseGutenbergOpds(xml: string, query: Partial<SearchQuery> = {}): BookRecord[] {
  const parsed = new XMLParser({ removeNSPrefix: true, parseTagValue: false, ignoreAttributes: false }).parse(xml);
  const feed = parsed?.feed;
  const books: BookRecord[] = [];
  for (const entry of [feed?.entry ?? []].flat()) {
    const id = String(entry?.id ?? '').match(/\/ebooks\/(\d+)\b/)?.[1];
    if (!id) continue;
    const title = String(entry.title?.['#text'] ?? entry.title ?? '').trim();
    const author = String(entry.content?.['#text'] ?? entry.content ?? '').trim();
    const language = String(entry.language ?? 'und').toLowerCase();
    if (!title || (language !== 'und' && query.language && query.language !== 'all' && !language.startsWith(query.language))) continue;
    const base = root + '/cache/epub/' + id + '/pg' + id;
    books.push({
      id: 'gutenberg:' + id, source: 'gutenberg', sourceId: id, title,
      authors: author ? [author] : [], language, coverAccent: pickCoverAccent(id),
      coverUrl: base + '.cover.medium.jpg',
      formats: { epub: base + '.epub', html: base + '-images.html', txt: base + '.txt' },
      copyright: {
        tier: 'public_domain', readableInApp: true, attributionUrl: root + '/ebooks/' + id,
        label: '公版全文', licenseName: 'Project Gutenberg', notice: '美国公版书源，请核对原书许可和所在地区的版权规定。',
      },
    });
  }
  return books.slice(0, query.limitPerSource ?? 20);
}

interface GutendexAuthor {
  name?: unknown;
}

interface GutendexBook {
  id?: unknown;
  title?: unknown;
  authors?: unknown;
  languages?: unknown;
  copyright?: unknown;
  download_count?: unknown;
  subjects?: unknown;
  summaries?: unknown;
  media_type?: unknown;
}

function gutendexAuthorName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw : (raw as GutendexAuthor | null)?.name;
  if (typeof name !== 'string') return '';
  const trimmed = name.trim();
  const parts = trimmed.split(',');
  // Gutendex uses "Last, First" while Gutenberg OPDS <content> uses "First Last".
  if (parts.length === 2 && parts[0].trim() && parts[1].trim()) {
    return `${parts[1].trim()} ${parts[0].trim()}`;
  }
  return trimmed;
}

export function parseGutendexJson(data: unknown, query: Partial<SearchQuery> = {}): BookRecord[] {
  const results = Array.isArray(data)
    ? data
    : Array.isArray((data as { results?: unknown } | null)?.results)
      ? ((data as { results: unknown[] }).results)
      : [];
  const books: BookRecord[] = [];
  const seen = new Set<string>();
  for (const raw of results) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as GutendexBook;
    if (item.copyright === true) continue;
    const id = typeof item.id === 'number' ? String(item.id) : typeof item.id === 'string' && /^\d+$/.test(item.id.trim()) ? item.id.trim() : '';
    if (!id || seen.has(id)) continue;
    const title = typeof item.title === 'string' ? item.title.replace(/\s+/g, ' ').trim() : '';
    if (!title) continue;
    const languages = Array.isArray(item.languages)
      ? item.languages.map((l) => String(l).toLowerCase()).filter(Boolean)
      : [];
    const language = languages[0] ?? 'und';
    if (language !== 'und' && query.language && query.language !== 'all' && !language.startsWith(query.language)) continue;

    const authors = Array.isArray(item.authors)
      ? item.authors.map(gutendexAuthorName).filter(Boolean)
      : [];
    const base = root + '/cache/epub/' + id + '/pg' + id;
    seen.add(id);
    books.push({
      id: 'gutenberg:' + id,
      source: 'gutenberg',
      sourceId: id,
      title,
      authors,
      language,
      languages: languages.length ? languages : undefined,
      subjects: Array.isArray(item.subjects) ? item.subjects.filter((s): s is string => typeof s === 'string').slice(0, 12) : undefined,
      description: Array.isArray(item.summaries) && typeof item.summaries[0] === 'string' ? item.summaries[0] : undefined,
      downloads: typeof item.download_count === 'number' && Number.isFinite(item.download_count) ? item.download_count : undefined,
      coverAccent: pickCoverAccent(id),
      coverUrl: base + '.cover.medium.jpg',
      // Use canonical gutenberg.org URLs (same shape as OPDS and allowed by IPC host validation).
      formats: { epub: base + '.epub', html: base + '-images.html', txt: base + '.txt' },
      copyright: {
        tier: 'public_domain', readableInApp: true, attributionUrl: root + '/ebooks/' + id,
        label: '公版全文', licenseName: 'Project Gutenberg', notice: '美国公版书源，请核对原书许可和所在地区的版权规定。',
      },
    });
  }
  return books.slice(0, query.limitPerSource ?? 20);
}

export async function searchGutenberg(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const opdsUrl = `${root}/ebooks/search.opds/?query=${encodeURIComponent(q)}`;
  try {
    const xml = await fetchText(opdsUrl, {
      signal,
      timeoutMs: query.timeoutMs ?? 12000,
      cache: false,
    });
    if (!/<feed\b/i.test(xml)) throw new Error('Gutenberg OPDS 返回了非目录内容');
    return parseGutenbergOpds(xml, query);
  } catch {
    // 主 OPDS 目录超时、非 2xx 或解析异常时自动回退到 Gutendex 官方镜像 API。
    signal?.throwIfAborted();
  }

  const fallbackUrl = `${GUTENDEX_API}?search=${encodeURIComponent(q)}`;
  const data = await fetchJson<unknown>(fallbackUrl, {
    signal,
    timeoutMs: Math.max(query.timeoutMs ?? 10000, 12000),
    cache: false,
  });
  return parseGutendexJson(data, query);
}
