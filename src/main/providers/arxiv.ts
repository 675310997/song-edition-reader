import { XMLParser } from 'fast-xml-parser';
import type { BookRecord, SearchQuery } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';

const USER_AGENT = 'LuminaFolio/1.0';
const TIMEOUT_MS = 12_000;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  trimValues: true,
  parseTagValue: false,
});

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

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function textOf(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (typeof value === 'object' && value !== null && '#text' in value) {
    return textOf((value as { '#text': unknown })['#text']);
  }
  return '';
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function extractArxivId(rawId: string): string {
  const trimmed = rawId.trim();
  const absMatch = trimmed.match(/arxiv\.org\/abs\/([^?#]+)/i);
  const pdfMatch = trimmed.match(/arxiv\.org\/pdf\/([^?#]+?)(?:\.pdf)?$/i);
  let id = absMatch?.[1] || pdfMatch?.[1] || trimmed.replace(/^https?:\/\/arxiv\.org\//i, '');
  id = id.replace(/\.pdf$/i, '');
  id = id.replace(/v\d+$/i, '');
  return id;
}

function extractYear(published: string): number | undefined {
  const match = published.match(/^(\d{4})/);
  if (!match) return undefined;
  const year = Number(match[1]);
  return Number.isFinite(year) ? year : undefined;
}

function categoryTerms(entry: Record<string, unknown>): string[] {
  const terms = asArray(entry.category as Record<string, unknown> | Record<string, unknown>[] | undefined)
    .map((item) => collapseWhitespace(textOf(item?.['@_term'] ?? item?.term ?? '')))
    .filter(Boolean);
  const primary = entry.primary_category as Record<string, unknown> | undefined;
  const primaryTerm = collapseWhitespace(textOf(primary?.['@_term'] ?? ''));
  if (primaryTerm && !terms.includes(primaryTerm)) terms.unshift(primaryTerm);
  return terms;
}

function authorNames(entry: Record<string, unknown>): string[] {
  return asArray(entry.author as Record<string, unknown> | Record<string, unknown>[] | undefined)
    .map((author) => collapseWhitespace(textOf(author?.name ?? author)))
    .filter(Boolean);
}

function toBookRecord(entry: Record<string, unknown>): BookRecord | null {
  const rawId = textOf(entry.id);
  const id = extractArxivId(rawId);
  const title = collapseWhitespace(textOf(entry.title));
  if (!id || !title) return null;

  const authors = authorNames(entry);
  const summary = collapseWhitespace(textOf(entry.summary));
  const published = textOf(entry.published) || textOf(entry.updated);
  const subjects = categoryTerms(entry);
  const pdfUrl = `https://arxiv.org/pdf/${id}.pdf`;
  const absUrl = `https://arxiv.org/abs/${id}`;
  const bookId = `arxiv:${id}`;

  return {
    id: bookId,
    source: 'arxiv',
    sourceId: id,
    title,
    authors,
    language: 'en',
    publishYear: extractYear(published),
    description: summary || undefined,
    subjects: subjects.length > 0 ? subjects : undefined,
    coverAccent: pickCoverAccent(bookId),
    formats: { pdf: pdfUrl },
    copyright: {
      tier: 'open_access',
      readableInApp: true,
      licenseName: 'arXiv Open Access',
      label: 'Open Access',
      attributionUrl: absUrl,
      notice: 'Open-access preprint from arXiv. See the abstract page for the authors’ license.',
    },
  };
}

export function parseArxivAtomXml(xml: string, limit?: number): BookRecord[] {
  if (!xml || !xml.trim()) return [];
  const parsed = xmlParser.parse(xml) as { feed?: { entry?: unknown } };
  const entries = asArray(parsed.feed?.entry as Record<string, unknown> | Record<string, unknown>[] | undefined);
  const books: BookRecord[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const book = toBookRecord(entry);
    if (book) books.push(book);
    if (limit != null && books.length >= limit) break;
  }
  return books;
}

export async function searchArxiv(
  query: SearchQuery,
  signal?: AbortSignal,
): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const limit = Math.max(1, query.limitPerSource ?? 20);
  const url =
    `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(q)}` +
    `&max_results=${limit}`;
  const response = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/atom+xml, application/xml, text/xml',
    },
    signal: mergeAbortSignals(signal),
  });
  if (!response.ok) {
    throw new Error(`arXiv request failed (${response.status})`);
  }
  const xml = await response.text();
  return parseArxivAtomXml(xml, limit);
}
