import type { BookRecord, BookSource, SearchQuery, SearchStreamEvent } from '../../shared/types';
import { ONLINE_SEARCH_SOURCES } from '../../shared/constants';
import { searchGutenberg } from './gutenberg';
import { searchOpenLibrary } from './openLibrary';
import { searchInternetArchive } from './internetArchive';
import { searchArxiv } from './arxiv';
import { searchWikisource } from './wikisource';
import { searchLibraryOfCongress, searchStandardEbooks } from './classicProviders';
import { searchCtext, searchShuge } from './chineseProviders';
import { searchDoab, searchGoogleBooks, searchOapen, searchOpenStax, searchOpenTextbookLibrary, searchPressbooks } from './academicProviders';
import { searchOpdsFeed } from './opdsProvider';
import { searchDaizhige } from './daizhigeProvider';
import { searchChinesePoetry } from './poetryProvider';
import { searchFreeProgrammingBooks } from './freeProgBooksProvider';

type BuiltIn = Exclude<BookSource, 'local' | 'opds'>;
const providers: Record<BuiltIn, (query: SearchQuery, signal: AbortSignal) => Promise<BookRecord[]>> = {
  standard_ebooks: searchStandardEbooks,
  loc: searchLibraryOfCongress,
  shuge: searchShuge,
  ctext: searchCtext,
  openstax: searchOpenStax,
  open_textbook_library: searchOpenTextbookLibrary,
  doab: searchDoab,
  oapen: searchOapen,
  pressbooks: searchPressbooks,
  google_books: searchGoogleBooks,
  gutenberg: searchGutenberg,
  open_library: searchOpenLibrary,
  internet_archive: searchInternetArchive,
  arxiv: searchArxiv,
  wikisource: searchWikisource,
  daizhige: searchDaizhige,
  chinese_poetry: searchChinesePoetry,
  free_programming_books: searchFreeProgrammingBooks,
};

// 快源保持 3.5-4 秒严格截断，慢源（LOC / 书格 / OTL / Pressbooks / CText / 自定义 OPDS）单独放宽超时。
export const SOURCE_TIMEOUT_MS: Record<Exclude<BookSource, 'local'>, number> = {
  gutenberg: 4000,
  open_library: 4000,
  internet_archive: 4000,
  wikisource: 4000,
  arxiv: 4000,
  openstax: 4000,
  standard_ebooks: 8000,
  google_books: 4500,
  doab: 4500,
  oapen: 4500,
  shuge: 9000,
  ctext: 10000,
  open_textbook_library: 10000,
  pressbooks: 10000,
  loc: 11000,
  daizhige: 12000,
  chinese_poetry: 10000,
  free_programming_books: 10000,
  opds: 10000,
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
    // 给底层 Promise 挂上静默 catch，避免超时先返回后延迟 reject 触发 unhandledRejection。
    const work = run(signal);
    work.catch(() => {});
    return await Promise.race([work, aborted]);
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
    query.googleBooksApiKey, query.timeoutMs ?? 'per-source',
  ]);
  const jobs: Array<{ source: Exclude<BookSource, 'local'>; timeoutMs: number; run: (signal: AbortSignal) => Promise<BookRecord[]> }> = [
    ...selected.map(source => {
      const timeoutMs = query.timeoutMs ?? SOURCE_TIMEOUT_MS[source];
      return { source, timeoutMs, run: (signal: AbortSignal) => providers[source]({ ...query, timeoutMs }, signal) };
    }),
    ...feeds.map(feed => {
      const timeoutMs = query.timeoutMs ?? SOURCE_TIMEOUT_MS.opds;
      return { source: 'opds' as const, timeoutMs, run: (signal: AbortSignal) => searchOpdsFeed(feed, { ...query, timeoutMs }, signal) };
    }),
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
    await Promise.all(jobs.map(async ({ source, timeoutMs, run }) => {
      const start = Date.now();
      let items: BookRecord[] = [];
      let error: string | undefined;
      try {
        const books = await timedSearch(run, controller.signal, timeoutMs);
        items = books.filter(b => matches(b, query)).slice(0, limit);
      } catch (err) { error = err instanceof Error ? err.message : String(err); }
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
