import type { BookRecord, SearchQuery } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';
import { fetchJson } from '../net/httpClient';

type Field = string | string[];
interface LicenseFields {
  licenseurl?: Field;
  'possible-copyright-status'?: Field;
  collection?: Field;
}
interface Doc extends LicenseFields {
  identifier: string; title: string; creator?: Field; language?: Field; year?: string;
  downloads?: number; description?: Field; subject?: Field;
}
const list = (field?: Field) => field ? [field].flat() : [];
const root = 'https://archive.org';
const OPEN_COLLECTIONS = new Set([
  'gutenberg', 'americana', 'toronto', 'biodiversity',
  'library_of_congress', 'harvard', 'europeanlibraries',
]);
const PD_COLLECTIONS = new Set([
  'gutenberg', 'americana', 'toronto', 'biodiversity',
  'library_of_congress', 'harvard', 'europeanlibraries',
]);

function classifyArchiveLicense(meta?: LicenseFields): 'public_domain' | 'open_access' | null {
  if (!meta) return null;
  const licenses = list(meta.licenseurl).map(s => s.toLowerCase());
  const status = list(meta['possible-copyright-status']).join(' ');
  const collections = list(meta.collection).map(s => s.toLowerCase());
  if (
    licenses.some(u => u.includes('publicdomain')) ||
    /not[_ ]in[_ ]copyright|public\s*domain/i.test(status) ||
    collections.some(c => PD_COLLECTIONS.has(c))
  ) {
    return 'public_domain';
  }
  if (licenses.some(u => /creativecommons\.org\/(?:publicdomain|licenses)\//i.test(u))) {
    return 'open_access';
  }
  return null;
}

export function hasOpenArchiveLicense(meta?: LicenseFields): boolean {
  return classifyArchiveLicense(meta) !== null;
}

export async function searchInternetArchive(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const terms = query.query.match(/[\p{L}\p{N}\p{M}]+/gu);
  if (!terms) return [];
  const termsClause = terms.map(t => '"' + t + '"').join(' AND ');
  const collectionFilter = [...OPEN_COLLECTIONS].join(' OR ');
  const licenseFilter =
    '(licenseurl:*publicdomain* OR licenseurl:*creativecommons* OR possible-copyright-status:"NOT_IN_COPYRIGHT" OR collection:(' +
    collectionFilter + '))';
  const q = 'mediatype:texts AND NOT access-restricted-item:true AND ' + licenseFilter + ' AND (' + termsClause + ')';
  const url = root + '/advancedsearch.php?q=' + encodeURIComponent(q) +
    '&fl[]=identifier,title,creator,language,year,downloads,description,subject,format,licenseurl,possible-copyright-status,collection&rows=' +
    (query.limitPerSource ?? 20) + '&output=json';
  const data = await fetchJson<{ response: { docs: Doc[] } }>(url, { signal });
  return data.response.docs.map(doc => {
    const id = encodeURIComponent(doc.identifier);
    const languages = list(doc.language);
    const tier = classifyArchiveLicense(doc);
    const readable = tier !== null;
    const licenseUrl = list(doc.licenseurl)[0];
    return {
      id: 'internet_archive:' + doc.identifier, source: 'internet_archive', sourceId: doc.identifier,
      iaIdentifier: readable ? doc.identifier : undefined, title: doc.title, authors: list(doc.creator), languages,
      language: languages[0] ?? 'und', publishYear: Number(doc.year) || undefined,
      downloads: doc.downloads, description: list(doc.description).join(' ').replace(/<[^>]*>/g, ''),
      subjects: list(doc.subject), coverAccent: pickCoverAccent(id), coverUrl: root + '/services/img/' + id,
      formats: {}, copyright: readable ? {
        tier, readableInApp: true, label: tier === 'public_domain' ? '公版全文' : '开源全文',
        licenseName: licenseUrl || (tier === 'public_domain' ? 'Internet Archive Public Domain' : 'Creative Commons / Open Access'),
        attributionUrl: root + '/details/' + id,
        notice: '仅访问具备公版或开放许可且非受限的文件，转载与再利用请核对原始授权。',
      } : {
        tier: 'catalog_external', readableInApp: false, label: '正版书目',
        licenseName: 'Unverified / External Listing',
        attributionUrl: root + '/details/' + id,
        notice: '未确认公版或开放许可授权，仅提供互联网档案馆官方详情页跳转。',
      },
    };
  });
}

interface Metadata {
  metadata?: LicenseFields & { 'access-restricted-item'?: string | boolean };
  files?: { name: string; private?: string | boolean; format?: string }[];
  is_dark?: boolean;
}
export async function resolveArchiveDownload(
  identifier: string,
  signal?: AbortSignal,
  opts?: { verifiedPublicDomain?: boolean },
) {
  if (!/^[\w-][\w.-]*$/.test(identifier)) return null;
  const id = encodeURIComponent(identifier);
  const data = await fetchJson<Metadata>(root + '/metadata/' + id, { signal, cache: false });
  if (data.is_dark || String(data.metadata?.['access-restricted-item']).toLowerCase() === 'true') return null;
  if (!opts?.verifiedPublicDomain && !hasOpenArchiveLicense(data.metadata)) return null;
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
