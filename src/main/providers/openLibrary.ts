import type { BookRecord, SearchQuery } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';
import { fetchJson } from '../net/httpClient';

interface Doc {
  key: string; title: string; subtitle?: string; author_name?: string[]; first_publish_year?: number;
  cover_i?: number; ia?: string[]; ebook_access?: string; language?: string[]; subject?: string[];
  number_of_pages_median?: number;
}
export function mapOpenLibraryDoc(doc: Doc): BookRecord {
  const iaIdentifier = doc.ebook_access === 'public' && Array.isArray(doc.ia) ? doc.ia[0] : undefined;
  const readable = !!iaIdentifier;
  return {
    id: 'open_library:' + doc.key, source: 'open_library', sourceId: doc.key,
    title: doc.title, subtitle: doc.subtitle, authors: doc.author_name ?? [],
    language: doc.language?.[0] ?? 'und', languages: doc.language, subjects: doc.subject,
    publishYear: doc.first_publish_year, pageCount: doc.number_of_pages_median,
    coverUrl: doc.cover_i ? 'https://covers.openlibrary.org/b/id/' + doc.cover_i + '-M.jpg' : undefined,
    coverAccent: pickCoverAccent(doc.key), formats: {}, iaIdentifier,
    copyright: {
      tier: readable ? 'public_domain' : 'catalog_external', readableInApp: readable,
      attributionUrl: 'https://openlibrary.org' + doc.key,
      label: readable ? '公版全文' : '正版书目', licenseName: readable ? 'Open Library Public' : 'Catalog only',
      notice: readable ? '公开版本，使用时请遵守原书许可。' : '未确认公开全文授权，仅提供官方书目与合法借阅入口。',
    },
  };
}
export async function searchOpenLibrary(query: SearchQuery, signal?: AbortSignal) {
  const limit = query.limitPerSource ?? 20;
  const url = 'https://openlibrary.org/search.json?q=' + encodeURIComponent(query.query) + '&limit=' + limit +
    '&fields=key,title,subtitle,author_name,first_publish_year,cover_i,ia,ebook_access,language,subject,number_of_pages_median';
  const data = await fetchJson<{ docs: Doc[] }>(url, { signal });
  return data.docs.slice(0, limit).map(mapOpenLibraryDoc);
}
