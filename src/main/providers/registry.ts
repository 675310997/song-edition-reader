import type { BookRecord, BookSource, BookSourceAlternative, SearchQuery, SearchStreamEvent } from '../../shared/types';
import { ONLINE_SEARCH_SOURCES } from '../../shared/constants';
import { searchGutenberg } from './gutenberg';
import { searchOpenLibrary } from './openLibrary';
import { searchInternetArchive } from './internetArchive';
import { searchArxiv } from './arxiv';
import { searchWikisource } from './wikisource';
import { searchLibraryOfCongress, searchStandardEbooks } from './classicProviders';
import { normalizeChineseQuery, searchCtext, searchShuge } from './chineseProviders';
import { searchDoab, searchGoogleBooks, searchOapen, searchOpenStax, searchOpenTextbookLibrary, searchPressbooks } from './academicProviders';
import { searchOpdsFeed } from './opdsProvider';
import { searchCustomRuleSource } from './customRuleProvider';
import { searchDaizhige } from './daizhigeProvider';
import { searchChinesePoetry } from './poetryProvider';
import { searchFreeProgrammingBooks } from './freeProgBooksProvider';

type BuiltIn = Exclude<BookSource, 'local' | 'opds' | 'custom_rule'>;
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

// 结合海外 HTTPS 往返实测（~6s）为各源设置独立超时；快源仍严格低于慢源，且流式返回不拖慢整体首屏。
export const SOURCE_TIMEOUT_MS: Record<Exclude<BookSource, 'local'>, number> = {
  gutenberg: 9000,
  open_library: 8500,
  internet_archive: 8500,
  wikisource: 8500,
  arxiv: 8500,
  openstax: 8500,
  standard_ebooks: 11000,
  google_books: 8000,
  doab: 8000,
  oapen: 8000,
  shuge: 11000,
  ctext: 11000,
  open_textbook_library: 12000,
  pressbooks: 12000,
  loc: 14000,
  daizhige: 15000,
  chinese_poetry: 12000,
  free_programming_books: 12000,
  opds: 12000,
  custom_rule: 12000,
};

const MAX_CONCURRENT_SOURCES = 10;
const active = new Map<string, AbortController>();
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
export function toSourceAlternative(record: BookRecord): BookSourceAlternative {
  // 只保存单个版本的快照，避免再次聚合时递归嵌套。
  const { alternatives: _, ...book } = record;
  const { id, source, sourceId, title, formats, copyright, iaIdentifier, wikisourceLang,
    wikisourceTitle, ctextUrn, opdsFeedId, customSourceId, customBookUrl, downloads, coverUrl } = book;
  return { id, source, sourceId, title, formats, copyright, iaIdentifier, wikisourceLang,
    wikisourceTitle, ctextUrn, opdsFeedId, customSourceId, customBookUrl, downloads, coverUrl, readableInApp: readable(book), book };
}

function formatRank({ source, formats }: BookRecord) {
  if (source === 'standard_ebooks' || formats.epub || formats.html || formats.md || formats.wikisource) return 2;
  return formats.pdf && !formats.txt ? 0 : 1;
}

function compareVersions(a: BookRecord, b: BookRecord) {
  return Number(readable(b)) - Number(readable(a)) || formatRank(b) - formatRank(a) ||
    (b.downloads ?? 0) - (a.downloads ?? 0);
}

function mergeVersions(versions: BookRecord[]): BookRecord {
  const [first] = versions.sort(compareVersions);
  if (versions.length === 1) return first;
  return {
    ...first,
    coverUrl: versions.find(b => b.coverUrl)?.coverUrl,
    publishYear: versions.find(b => b.publishYear != null)?.publishYear,
    description: versions.reduce((best, b) =>
      (b.description?.length ?? 0) > (best?.length ?? 0) ? b.description : best, first.description),
    subjects: [...new Set(versions.flatMap(b => b.subjects ?? []))],
    downloads: Math.max(...versions.map(b => b.downloads ?? 0)),
    alternatives: versions.map(toSourceAlternative),
  };
}

export function dedupeAndRankBooks(books: BookRecord[], input: SearchQuery | string = '') {
  const query = typeof input === 'string' ? { query: input } : input;
  const q = normalizeChineseQuery(query.query);
  const tokens = query.query.split(/[^\p{L}\p{N}]+/u).map(normalizeChineseQuery)
    .filter(word => word.length >= 2 || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(word));
  const groups = new Map<string, Map<string, BookRecord>>();
  for (const entry of books) {
    // 已合并的卡片可能带有其他版本的下载量，重新排序须用原始数据。
    const variants = entry.alternatives?.map(a => a.book) ?? [];
    if (!variants.some(b => b.source === entry.source && b.sourceId === entry.sourceId)) variants.push(entry);
    for (const book of variants) {
      const title = book.title?.trim();
      if (!title || title === '\uFFFD' || /\uFFFD.*\uFFFD/s.test(title) || !matches(book, query)) continue;
      const key = normalizeChineseQuery(title) + '|' + normalizeChineseQuery(book.authors[0] ?? '');
      const group = groups.get(key) ?? new Map<string, BookRecord>();
      const sourceKey = book.source + ':' + book.sourceId;
      const old = group.get(sourceKey);
      if (!old || compareVersions(book, old) < 0) group.set(sourceKey, book);
      groups.set(key, group);
    }
  }

  const ranked: Array<{ book: BookRecord; score: number }> = [];
  for (const group of groups.values()) {
    const versions = [...group.values()];
    const title = normalizeChineseQuery(versions[0].title);
    const score = !q ? 0 : title === q ? 3 : title.startsWith(q) ? 2 : title.includes(q) ? 1 : 0;
    // 少量结果可能来自正文检索。其余按整组匹配（含诗句摘录 openingQuote 与反向书名包含），避免误删合法古籍/诗词结果。
    if (books.length > 2 && tokens.length && !score &&
      !(title.length >= 2 && q.length >= 2 && q.includes(title)) &&
      !versions.some(b =>
        [b.title, ...b.authors, b.openingQuote, b.description, ...b.subjects ?? []].some(field => {
          if (!field) return false;
          const text = normalizeChineseQuery(field);
          return tokens.some(token => text.includes(token));
        }))) continue;
    ranked.push({ book: mergeVersions(versions), score });
  }
  return ranked.sort((a, b) => Number(readable(b.book)) - Number(readable(a.book)) ||
    b.score - a.score || (b.book.downloads ?? 0) - (a.book.downloads ?? 0)).map(item => item.book);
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
  const rules = (!query.sources || query.sources.includes('custom_rule'))
    ? (query.customRuleSources ?? []).filter(rule => rule.enabled)
    : [];
  const limit = query.limitPerSource ?? 20;
  const key = JSON.stringify([
    query.query.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' '), [...selected].sort(),
    query.language ?? 'all', !!query.freeFullTextOnly, feeds.map(f => f.url).sort(),
    rules.map(r => r.id + '@' + r.baseUrl).sort(), limit,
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
    ...rules.map(rule => {
      const timeoutMs = query.timeoutMs ?? SOURCE_TIMEOUT_MS.custom_rule;
      return { source: 'custom_rule' as const, timeoutMs, run: (signal: AbortSignal) => searchCustomRuleSource(rule, query.query, signal) };
    }),
  ];
  const all: BookRecord[] = [];
  const chunks: Chunk[] = [];
  let lastSent = Date.now();
  let pending: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    clearTimeout(pending);
    pending = undefined;
    if (controller.signal.aborted) return;
    lastSent = Date.now();
    onEvent({ ...chunks[chunks.length - 1], searchId, merged: dedupeAndRankBooks(all, query), done: chunks.length >= jobs.length });
  }
  function emit(chunk: Chunk) {
    if (controller.signal.aborted) return;
    const firstHit = !all.length && chunk.items.length > 0;
    chunks.push(chunk);
    all.push(...chunk.items);
    const remaining = 150 - (Date.now() - lastSent);
    if (firstHit || chunks.length >= jobs.length || remaining <= 0) flush();
    else pending ??= setTimeout(flush, remaining);
  }
  let next = 0;
  const overallTimeoutMs = Math.min(30_000, Math.max(15_000, (query.timeoutMs ?? 12_000) * 2));
  const deadline = setTimeout(() => {
    if (controller.signal.aborted || chunks.length >= jobs.length) return;
    const error = '搜索已达总时限';
    controller.abort(new Error(error));
    const source = jobs[next - 1].source;
    onEvent({ searchId, source, items: [], merged: dedupeAndRankBooks(all, query), done: true,
      status: { source, state: 'error', count: 0, latencyMs: overallTimeoutMs, error },
    });
  }, overallTimeoutMs);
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
    async function worker() {
      while (!controller.signal.aborted && next < jobs.length) {
        const { source, timeoutMs, run } = jobs[next++];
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
      }
    }
    await Promise.all(Array.from({ length: Math.min(jobs.length, MAX_CONCURRENT_SOURCES) }, worker));
    if (!controller.signal.aborted && chunks.some(c => c.status.state === 'done')) {
      results.set(key, { expires: Date.now() + 90000, chunks });
      if (results.size > 64) results.delete(results.keys().next().value!);
    }
  } finally {
    clearTimeout(deadline);
    clearTimeout(pending);
    if (active.get(searchId) === controller) active.delete(searchId);
  }
}
