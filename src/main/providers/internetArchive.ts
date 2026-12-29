import type { BookRecord, SearchQuery } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';
import { fetchJson } from '../net/httpClient';

type Field = string | string[];
interface Doc {
  identifier: string; title: string; creator?: Field; language?: Field; year?: string;
  downloads?: number; description?: Field; subject?: Field;
}
const list = (field?: Field) => field ? [field].flat() : [];
const root = 'https://archive.org';
export async function searchInternetArchive(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const terms = query.query.match(/[\p{L}\p{N}\p{M}]+/gu);
  if (!terms) return [];
  const q = 'mediatype:texts AND NOT access-restricted-item:true AND (' + terms.map(t => '"' + t + '"').join(' AND ') + ')';
  const url = root + '/advancedsearch.php?q=' + encodeURIComponent(q) +
    '&fl[]=identifier,title,creator,language,year,downloads,description,subject,format&sort[]=downloads+desc&rows=' +
    (query.limitPerSource ?? 20) + '&output=json';
  const data = await fetchJson<{ response: { docs: Doc[] } }>(url, { signal });
  return data.response.docs.map(doc => {
    const id = encodeURIComponent(doc.identifier);
    const languages = list(doc.language);
    return {
      id: 'internet_archive:' + doc.identifier, source: 'internet_archive', sourceId: doc.identifier,
      iaIdentifier: doc.identifier, title: doc.title, authors: list(doc.creator), languages,
      language: languages[0] ?? 'und', publishYear: Number(doc.year) || undefined,
      downloads: doc.downloads, description: list(doc.description).join(' ').replace(/<[^>]*>/g, ''),
      subjects: list(doc.subject), coverAccent: pickCoverAccent(id), coverUrl: root + '/services/img/' + id,
      formats: {}, copyright: {
        tier: 'open_access', readableInApp: true, label: '开放阅读', licenseName: 'Internet Archive',
        attributionUrl: root + '/details/' + id, notice: '仅访问非受限公开文件，转载与再利用请核对原始授权。',
      },
    };
  });
}

interface Metadata {
  metadata?: { 'access-restricted-item'?: string | boolean };
  files?: { name: string; private?: string | boolean; format?: string }[];
  is_dark?: boolean;
}
export async function resolveArchiveDownload(identifier: string, signal?: AbortSignal) {
  if (!/^[\w-][\w.-]*$/.test(identifier)) return null;
  const id = encodeURIComponent(identifier);
  const data = await fetchJson<Metadata>(root + '/metadata/' + id, { signal, cache: false });
  if (data.is_dark || String(data.metadata?.['access-restricted-item']).toLowerCase() === 'true') return null;
  const files = data.files?.filter(f => f.name && !/^(true|1)$/i.test(String(f.private)) &&
    !/metadata|thumbnail/i.test(f.format ?? '') && !/(?:^|[_./-])(?:thumb(?:nail)?|meta(?:data)?)[_.-]/i.test(f.name));
  for (const [format, pattern] of [
    ['epub', /\.epub$/i], ['txt', /_djvu\.txt$/i], ['txt', /\.txt$/i],
    ['html', /\.html?$/i], ['pdf', /\.pdf$/i],
  ] as const) {
    const fileName = files?.find(f => pattern.test(f.name))?.name;
    if (fileName) return { format, fileName, url: root + '/download/' + id + '/' + encodeURIComponent(fileName) };
  }
  return null;
}
