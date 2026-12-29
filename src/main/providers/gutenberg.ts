import { XMLParser } from 'fast-xml-parser';
import type { BookRecord, SearchQuery } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';
import { fetchText } from '../net/httpClient';

const root = 'https://www.gutenberg.org';
export function parseGutenbergOpds(xml: string, query: Partial<SearchQuery> = {}): BookRecord[] {
  const feed = new XMLParser({ removeNSPrefix: true, parseTagValue: false, ignoreAttributes: false }).parse(xml).feed;
  const books: BookRecord[] = [];
  for (const entry of [feed?.entry ?? []].flat()) {
    const id = String(entry.id).match(/\/ebooks\/(\d+)\b/)?.[1];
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
export async function searchGutenberg(query: SearchQuery, signal?: AbortSignal) {
  const xml = await fetchText(root + '/ebooks/search.opds/?query=' + encodeURIComponent(query.query), { signal });
  return parseGutenbergOpds(xml, query);
}
