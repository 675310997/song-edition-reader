import type { BookRecord, BookSource, SearchQuery, SearchStreamEvent } from '../../shared/types';
import { ONLINE_SEARCH_SOURCES } from '../../shared/constants';
import { searchGutenberg } from './gutenberg';
import { searchOpenLibrary } from './openLibrary';
import { searchInternetArchive } from './internetArchive';
import { searchArxiv } from './arxiv';
import { searchWikisource } from './wikisource';

import { searchFeedbooks, searchLibraryOfCongress, searchManyBooks, searchStandardEbooks } from './classicProviders';
import { searchCtext, searchShuge } from './chineseProviders';
import { searchDoab, searchGoogleBooks, searchOapen, searchOpenStax, searchOpenTextbookLibrary, searchPressbooks } from './academicProviders';
import { searchOpdsFeed } from './opdsProvider';

type BuiltIn = Exclude<BookSource, 'local' | 'opds'>;
const providers: Record<BuiltIn, (query: SearchQuery, signal: AbortSignal) => Promise<BookRecord[]>> = {
  standard_ebooks: searchStandardEbooks, manybooks: searchManyBooks, feedbooks: searchFeedbooks,
  loc: searchLibraryOfCongress, shuge: searchShuge, ctext: searchCtext, openstax: searchOpenStax,
  open_textbook_library: searchOpenTextbookLibrary, doab: searchDoab, oapen: searchOapen,
  pressbooks: searchPressbooks, google_books: searchGoogleBooks,
  gutenberg: searchGutenberg, open_library: searchOpenLibrary, internet_archive: searchInternetArchive,
  arxiv: searchArxiv, wikisource: searchWikisource,
};
const active = new Map<string, AbortController>();
const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const readable = (b: BookRecord) => b.copyright.readableInApp && ['public_domain', 'open_access'].includes(b.copyright.tier);
const codes: Record<string, string> = {
  eng: 'en', english: 'en', chi: 'zh', zho: 'zh', chinese: 'zh', jpn: 'ja', japanese: 'ja',
  fra: 'fr', fre: 'fr', french: 'fr', ger: 'de', deu: 'de', german: 'de', spa: 'es', spanish: 'es', rus: 'ru', russian: 'ru',
};
function matches(book: BookRecord, query: SearchQuery) {
  if (query.freeFullTextOnly && !readable(book)) return false;
  if (!query.language || query.language === 'all') return true;
  const langs = [book.language, ...book.languages ?? []].filter(l => l && l !== 'und');
  return !langs.length || langs.some(l => {
    const key = l.toLowerCase().split(/[-_]/)[0];
    return (codes[key] ?? key) === query.language;
  });
}
export function dedupeAndRankBooks(books: BookRecord[], input: SearchQuery | string = '') {
  const query = typeof input === 'string' ? { query: input } : input;
  const unique = new Map<string, BookRecord>();
  for (const book of books) {
    if (!matches(book, query)) continue;
    const key = normalize(book.title) + '|' + normalize(book.authors[0] ?? '');
    const old = unique.get(key);
    if (!old) { unique.set(key, book); continue; }
    const [first, second] = readable(book) && !readable(old) ? [book, old] : [old, book];
    unique.set(key, {
      ...first, coverUrl: first.coverUrl || second.coverUrl, publishYear: first.publishYear ?? second.publishYear,
      description: (first.description?.length ?? 0) >= (second.description?.length ?? 0) ? first.description : second.description,
      subjects: [...new Set([...first.subjects ?? [], ...second.subjects ?? []])],
      downloads: Math.max(first.downloads ?? 0, second.downloads ?? 0),
    });
  }
  const q = normalize(query.query);
  function score(book: BookRecord) {
    const t = normalize(book.title);
    return t === q ? 3 : t.startsWith(q) ? 2 : t.includes(q) ? 1 : 0;
  }
  return [...unique.values()].sort((a, b) => score(b) - score(a) || Number(readable(b)) - Number(readable(a)) ||
    (b.downloads ?? 0) - (a.downloads ?? 0));
}
export function cancelSearch(searchId: string) {
  active.get(searchId)?.abort();
  active.delete(searchId);
}

type Chunk = Pick<SearchStreamEvent, 'source' | 'status' | 'items'>;
const results = new Map<string, { expires: number; chunks: Chunk[] }>();

async function timedSearch(run: (signal: AbortSignal) => Promise<BookRecord[]>, parent: AbortSignal, timeout: number) {
  const controller = new AbortController();
  const signal = AbortSignal.any([parent, controller.signal]);
  const timer = setTimeout(() => controller.abort(new Error('书源响应超时')), timeout);
  let onAbort: () => void;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    signal.throwIfAborted();
    // 即使某个适配器没有响应取消信号，也不会拖住整轮搜索。
    return await Promise.race([run(signal), aborted]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort!);
  }
}

export async function runFederatedSearch(searchId: string, query: SearchQuery, onEvent: (event: SearchStreamEvent) => void) {
  cancelSearch(searchId);
  const controller = new AbortController();
  active.set(searchId, controller);
  const selected = ONLINE_SEARCH_SOURCES.filter((s): s is BuiltIn =>
    s !== 'local' && s !== 'opds' && (!query.sources || query.sources.includes(s)));
  const feeds = (query.customOpdsFeeds ?? []).filter(feed => feed.enabled);
  const limit = query.limitPerSource ?? 20;
  const key = JSON.stringify([
    query.query.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' '), [...selected].sort(),
    query.language ?? 'all', !!query.freeFullTextOnly, feeds.map(f => f.url).sort(), limit,
    query.googleBooksApiKey, query.timeoutMs ?? 3500,
  ]);
  const jobs: Array<{ source: BookSource; run: (signal: AbortSignal) => Promise<BookRecord[]> }> = [
    ...selected.map(source => ({ source, run: (signal: AbortSignal) => providers[source](query, signal) })),
    ...feeds.map(feed => ({ source: 'opds' as const, run: (signal: AbortSignal) => searchOpdsFeed(feed, query, signal) })),
  ];
  const all: BookRecord[] = [];
  const chunks: Chunk[] = [];
  function emit(chunk: Chunk) {
    if (controller.signal.aborted) return;
    chunks.push(chunk);
    all.push(...chunk.items);
    onEvent({ ...chunk, searchId, merged: dedupeAndRankBooks(all, query), done: chunks.length >= jobs.length });
  }
  try {
    if (!jobs.length) {
      emit({ source: 'opds', items: [], status: { source: 'opds', state: 'done', count: 0 } });
      return;
    }
    const hit = results.get(key);
    if (hit) {
      results.delete(key);
      if (hit.expires > Date.now()) {
        results.set(key, hit);
        for (const chunk of hit.chunks) emit({ ...chunk, status: { ...chunk.status, latencyMs: 0 } });
        return;
      }
    }
    await Promise.all(jobs.map(async ({ source, run }) => {
      const start = Date.now();
      let items: BookRecord[] = [];
      let error: string | undefined;
      try {
        const books = await timedSearch(run, controller.signal, query.timeoutMs ?? 3500);
        items = books.filter(b => matches(b, query)).slice(0, limit);
      } catch (err) { error = String(err); }
      emit({ source, items,
        status: { source, state: error ? 'error' : 'done', count: items.length, latencyMs: Date.now() - start, error },
      });
    }));
    if (!controller.signal.aborted && chunks.some(c => c.status.state === 'done')) {
      results.set(key, { expires: Date.now() + 90000, chunks });
      if (results.size > 64) results.delete(results.keys().next().value!);
    }
  } finally {
    if (active.get(searchId) === controller) active.delete(searchId);
  }
}
