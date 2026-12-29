import type { BookRecord, SearchQuery, SearchStreamEvent } from '../../shared/types';
import { ONLINE_SEARCH_SOURCES } from '../../shared/constants';
import { searchGutenberg } from './gutenberg';
import { searchOpenLibrary } from './openLibrary';
import { searchInternetArchive } from './internetArchive';
import { searchArxiv } from './arxiv';
import { searchWikisource } from './wikisource';

const providers = {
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
export async function runFederatedSearch(searchId: string, query: SearchQuery, onEvent: (event: SearchStreamEvent) => void) {
  cancelSearch(searchId);
  const controller = new AbortController();
  active.set(searchId, controller);
  const selected = ONLINE_SEARCH_SOURCES.filter((s): s is keyof typeof providers =>
    s !== 'local' && (!query.sources?.length || query.sources.includes(s)));
  const all: BookRecord[] = [];
  let remaining = selected.length;
  try {
    await Promise.all(selected.map(async source => {
      const start = Date.now();
      let items: BookRecord[] = [];
      let error: string | undefined;
      try {
        items = (await providers[source](query, controller.signal)).filter(b => matches(b, query)).slice(0, query.limitPerSource ?? 20);
      } catch (err) { error = String(err); }
      if (controller.signal.aborted) return;
      all.push(...items);
      onEvent({
        searchId, source, items, merged: dedupeAndRankBooks(all, query), done: --remaining === 0,
        status: { source, state: error ? 'error' : 'done', count: items.length, latencyMs: Date.now() - start, error },
      });
    }));
  } finally {
    if (active.get(searchId) === controller) active.delete(searchId);
  }
}
