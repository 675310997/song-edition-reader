import { afterEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseGutenbergOpds, parseGutendexJson, searchGutenberg } from '../src/main/providers/gutenberg';
import { mapOpenLibraryDoc } from '../src/main/providers/openLibrary';
import { searchInternetArchive, resolveArchiveDownload } from '../src/main/providers/internetArchive';
import { cleanWikisourceHtml, searchWikisource, fetchWikisourceChapters } from '../src/main/providers/wikisource';
import { parseArxivAtomXml } from '../src/main/providers/arxiv';
import { parseOpds12Xml, parseOpds20Json, searchOpdsFeed, testOpdsFeed } from '../src/main/providers/opdsProvider';
import { parseStandardEbooksHtml, searchStandardEbooks, parseLocResponse } from '../src/main/providers/classicProviders';
import { parseShugePosts, filterCtextTitles, normalizeChineseQuery, toSimplifiedChinese } from '../src/main/providers/chineseProviders';
import {
  parseOpenStaxResponse,
  parseOpenTextbookLibraryResponse,
  searchOpenTextbookLibrary,
  searchOpenStax,
  searchPressbooks,
  parsePressbooksOpds,
  parseGoogleBooksResponse,
  OPENSTAX_URL,
  clearOpenStaxCache,
  clearPressbooksCache,
} from '../src/main/providers/academicProviders';
import { cancelSearch, dedupeAndRankBooks, runFederatedSearch, SOURCE_TIMEOUT_MS, toSourceAlternative } from '../src/main/providers/registry';
import {
  buildDaizhigeCatalog,
  filterDaizhigeCatalog,
  searchDaizhige,
  fetchDaizhigeMarkdown,
  cleanDaizhigeMarkdown,
  clearDaizhigeCache,
} from '../src/main/providers/daizhigeProvider';
import {
  parsePoetryEntries,
  buildPoetryChapters,
  searchChinesePoetry,
  fetchPoetryChapters,
  clearChinesePoetryCache,
} from '../src/main/providers/poetryProvider';
import {
  parseFreeProgrammingBooksMarkdown,
  filterFreeProgrammingBooks,
  searchFreeProgrammingBooks,
  clearFreeProgrammingBooksCache,
} from '../src/main/providers/freeProgBooksProvider';
import { checkSourceHealth } from '../src/main/providers/healthCheck';
import { loadBookContent } from '../src/main/content/bookLoader';
import { parseHtmlToChapters, parseStandardEbooksSinglePage, parseMarkdownToChapters, detectStartChapterIndex } from '../src/main/content/htmlTextParser';
import { DEFAULT_ENABLED_SOURCES, getSourcesForCategory, SOURCE_CATEGORIES, SOURCE_META, ONLINE_SEARCH_SOURCES } from '../src/shared/constants';
import { IPC_CHANNELS } from '../src/shared/ipc';
import type { BookRecord, SearchStreamEvent } from '../src/shared/types';

afterEach(() => {
  clearDaizhigeCache();
  clearChinesePoetryCache();
  clearFreeProgrammingBooksCache();
  clearOpenStaxCache();
  clearPressbooksCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Minimal fetch Response shape consumed by src/main/net/httpClient.ts. */
function jsonResponse(data: unknown) {
  const text = JSON.stringify(data);
  return {
    ok: true,
    status: 200,
    text: async () => text,
    json: async () => data,
    body: { cancel: async () => undefined },
  };
}

function stubFetchJson(data: unknown) {
  const fetchMock = vi.fn(async (_url: string) => jsonResponse(data));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const book = (over: Partial<BookRecord>): BookRecord => ({
  id: 'gutenberg:1',
  source: 'gutenberg',
  sourceId: '1',
  title: 'Book',
  authors: [],
  language: 'en',
  coverAccent: '#123456',
  formats: {},
  copyright: {
    tier: 'public_domain',
    readableInApp: true,
    label: '公版全文',
    licenseName: 'Test',
    attributionUrl: 'https://example.com',
    notice: '',
  },
  ...over,
});

describe('parseGutenbergOpds', () => {
  const feed = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/terms/">
  <title>Project Gutenberg</title>
  <entry>
    <id>https://www.gutenberg.org/ebooks/author/68</id>
    <title>Authors</title>
    <content type="text">Browse by author</content>
  </entry>
  <entry>
    <id>https://www.gutenberg.org/browse/subjects</id>
    <title>Subjects</title>
  </entry>
  <entry>
    <id>https://www.gutenberg.org/ebooks/1342</id>
    <title type="text">Pride and Prejudice</title>
    <content type="text">Jane Austen</content>
    <dc:language>en</dc:language>
  </entry>
  <entry>
    <id>https://www.gutenberg.org/ebooks/84</id>
    <title>Frankenstein; Or, The Modern Prometheus</title>
    <content>Mary Wollstonecraft Shelley</content>
    <language>en</language>
  </entry>
</feed>`;

  it('skips facet entries and extracts numeric IDs, titles and authors from <content>', () => {
    const books = parseGutenbergOpds(feed);
    expect(books).toHaveLength(2);
    expect(books.map(b => b.id)).toEqual(['gutenberg:1342', 'gutenberg:84']);
    const pride = books[0];
    expect(pride.source).toBe('gutenberg');
    expect(pride.sourceId).toBe('1342');
    expect(pride.title).toBe('Pride and Prejudice');
    expect(pride.authors).toEqual(['Jane Austen']);
    expect(pride.language).toBe('en');
  });

  it('builds cover, epub/html/txt URLs and a public_domain license', () => {
    const [pride] = parseGutenbergOpds(feed);
    const base = 'https://www.gutenberg.org/cache/epub/1342/pg1342';
    expect(pride.coverUrl).toBe(base + '.cover.medium.jpg');
    expect(pride.formats).toEqual({
      epub: base + '.epub',
      html: base + '-images.html',
      txt: base + '.txt',
    });
    expect(pride.copyright.tier).toBe('public_domain');
    expect(pride.copyright.readableInApp).toBe(true);
    expect(pride.copyright.licenseName).toBe('Project Gutenberg');
    expect(pride.copyright.attributionUrl).toBe('https://www.gutenberg.org/ebooks/1342');
  });

  it('honors language filter and limitPerSource', () => {
    expect(parseGutenbergOpds(feed, { language: 'zh' })).toHaveLength(0);
    expect(parseGutenbergOpds(feed, { language: 'en' })).toHaveLength(2);
    expect(parseGutenbergOpds(feed, { language: 'all' })).toHaveLength(2);
    expect(parseGutenbergOpds(feed, { limitPerSource: 1 })).toHaveLength(1);
  });

  it('handles a single (non-array) entry and empty feeds', () => {
    const single = `<feed xmlns="http://www.w3.org/2005/Atom"><entry>
      <id>https://www.gutenberg.org/ebooks/11</id><title>Alice's Adventures in Wonderland</title>
      <content>Lewis Carroll</content></entry></feed>`;
    const books = parseGutenbergOpds(single);
    expect(books).toHaveLength(1);
    expect(books[0].authors).toEqual(['Lewis Carroll']);
    expect(parseGutenbergOpds('<feed xmlns="http://www.w3.org/2005/Atom"></feed>')).toEqual([]);
  });
});

describe('mapOpenLibraryDoc', () => {
  it('maps ebook_access=public with ia[0] to a readable public_domain record', () => {
    const record = mapOpenLibraryDoc({
      key: '/works/OL123W',
      title: 'Pride and Prejudice',
      author_name: ['Jane Austen'],
      first_publish_year: 1813,
      cover_i: 12345,
      ia: ['prideandprejudice00aust', 'secondarycopy'],
      ebook_access: 'public',
      language: ['eng'],
      subject: ['Fiction'],
      number_of_pages_median: 279,
    });
    expect(record.id).toBe('open_library:/works/OL123W');
    expect(record.iaIdentifier).toBe('prideandprejudice00aust');
    expect(record.copyright.tier).toBe('public_domain');
    expect(record.copyright.readableInApp).toBe(true);
    expect(record.copyright.label).toBe('公版全文');
    expect(record.coverUrl).toBe('https://covers.openlibrary.org/b/id/12345-M.jpg');
    expect(record.authors).toEqual(['Jane Austen']);
    expect(record.publishYear).toBe(1813);
    expect(record.pageCount).toBe(279);
    expect(record.language).toBe('eng');
    expect(record.copyright.attributionUrl).toBe('https://openlibrary.org/works/OL123W');
  });

  it('maps borrow-only docs to catalog_external with a legal notice', () => {
    const record = mapOpenLibraryDoc({
      key: '/works/OL999W',
      title: 'Modern Copyrighted Novel',
      author_name: ['Living Author'],
      ia: ['restrictedscan'],
      ebook_access: 'borrow',
    });
    expect(record.copyright.tier).toBe('catalog_external');
    expect(record.copyright.readableInApp).toBe(false);
    expect(record.iaIdentifier).toBeUndefined();
    expect(record.copyright.label).toBe('正版书目');
    expect(record.copyright.notice).toContain('未确认公开全文授权');
    expect(record.copyright.notice).toContain('合法借阅');
  });

  it('maps restricted / no-ebook docs to catalog_external even without ia', () => {
    for (const access of ['restricted', 'no_ebook', undefined]) {
      const record = mapOpenLibraryDoc({ key: '/works/OL1W', title: 'Some Book', ebook_access: access });
      expect(record.copyright.tier).toBe('catalog_external');
      expect(record.copyright.readableInApp).toBe(false);
      expect(record.iaIdentifier).toBeUndefined();
      expect(record.coverUrl).toBeUndefined();
    }
  });
});

describe('searchInternetArchive', () => {
  it('queries only unrestricted open-license texts and maps licensed records', async () => {
    const fetchMock = stubFetchJson({
      response: {
        docs: [{
          identifier: 'prideprejudice00aust',
          title: 'Pride and Prejudice',
          creator: 'Jane Austen',
          language: 'eng',
          year: '1813',
          downloads: 500,
          description: '<p>Classic <b>novel</b></p>',
          subject: ['Fiction'],
          licenseurl: 'http://creativecommons.org/publicdomain/mark/1.0/',
        }],
      },
    });
    const books = await searchInternetArchive({ query: 'Pride and Prejudice' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = decodeURIComponent(String(fetchMock.mock.calls[0][0]));
    expect(url).toContain('NOT access-restricted-item:true');
    expect(url).toContain('mediatype:texts');
    expect(url).toContain('licenseurl:*publicdomain*');
    expect(url).not.toContain('sort[]=downloads+desc');
    expect(url).toContain('"Pride" AND "and" AND "Prejudice"');
    expect(books).toHaveLength(1);
    const [record] = books;
    expect(record.id).toBe('internet_archive:prideprejudice00aust');
    expect(record.iaIdentifier).toBe('prideprejudice00aust');
    expect(record.copyright.tier).toBe('public_domain');
    expect(record.copyright.readableInApp).toBe(true);
    expect(record.authors).toEqual(['Jane Austen']);
    expect(record.language).toBe('eng');
    expect(record.publishYear).toBe(1813);
    expect(record.description).toBe('Classic novel');
    expect(record.coverUrl).toBe('https://archive.org/services/img/prideprejudice00aust');
  });

  it('classifies unlicensed IA uploads as catalog_external and non-readable', async () => {
    stubFetchJson({
      response: {
        docs: [{
          identifier: 'modern-in-copyright-upload',
          title: 'Modern Book',
          creator: 'Contemporary Author',
        }],
      },
    });
    const [record] = await searchInternetArchive({ query: 'Modern Book' });
    expect(record.copyright.tier).toBe('catalog_external');
    expect(record.copyright.readableInApp).toBe(false);
    expect(record.iaIdentifier).toBeUndefined();
  });

  it('returns [] without fetching when the query has no word characters', async () => {
    const fetchMock = stubFetchJson({ response: { docs: [] } });
    expect(await searchInternetArchive({ query: '!!! ???' })).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('resolveArchiveDownload', () => {
  const metadata = (files: Array<{ name: string; private?: string; format?: string }>, extra: Record<string, unknown> = {}) => ({
    metadata: { licenseurl: 'https://creativecommons.org/publicdomain/mark/1.0/' },
    files,
    ...extra,
  });

  it('returns null when metadata lacks open/public-domain license unless verifiedPublicDomain', async () => {
    stubFetchJson({
      metadata: {},
      files: [{ name: 'book.epub', format: 'EPUB' }],
    });
    expect(await resolveArchiveDownload('unlicenseditem')).toBeNull();
    expect((await resolveArchiveDownload('unlicenseditem', undefined, { verifiedPublicDomain: true }))?.fileName).toBe('book.epub');
  });

  it('prefers .epub over .txt/.html/.pdf and skips private files', async () => {
    const fetchMock = stubFetchJson(metadata([
      { name: 'secret.epub', private: 'true', format: 'EPUB' },
      { name: 'book.pdf', format: 'PDF' },
      { name: 'book.html', format: 'HTML' },
      { name: 'book_djvu.txt', format: 'DjVuTXT' },
      { name: 'book.txt', format: 'Text' },
      { name: 'book.epub', format: 'EPUB' },
    ]));
    const result = await resolveArchiveDownload('epubpriority');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('https://archive.org/metadata/epubpriority');
    expect(result).toEqual({
      format: 'epub',
      fileName: 'book.epub',
      url: 'https://archive.org/download/epubpriority/book.epub',
    });
  });

  it('prefers _djvu.txt over plain .txt, then html, then pdf', async () => {
    stubFetchJson(metadata([
      { name: 'scan.pdf' }, { name: 'scan.html' }, { name: 'scan.txt' }, { name: 'scan_djvu.txt' },
    ]));
    expect((await resolveArchiveDownload('djvutext'))?.fileName).toBe('scan_djvu.txt');

    vi.unstubAllGlobals();
    stubFetchJson(metadata([{ name: 'plain.pdf' }, { name: 'plain.html' }, { name: 'plain.txt' }]));
    const txt = await resolveArchiveDownload('plaintxt');
    expect(txt?.format).toBe('txt');
    expect(txt?.fileName).toBe('plain.txt');

    vi.unstubAllGlobals();
    stubFetchJson(metadata([{ name: 'only.pdf' }, { name: 'only.html' }]));
    expect((await resolveArchiveDownload('htmlonly'))?.format).toBe('html');

    vi.unstubAllGlobals();
    stubFetchJson(metadata([{ name: 'only.pdf' }]));
    expect((await resolveArchiveDownload('pdfonly'))?.format).toBe('pdf');
  });

  it('returns null for dark items, restricted items, all-private files and invalid identifiers', async () => {
    stubFetchJson(metadata([{ name: 'book.epub' }], { is_dark: true }));
    expect(await resolveArchiveDownload('darkitem')).toBeNull();

    vi.unstubAllGlobals();
    stubFetchJson(metadata([{ name: 'book.epub' }], { metadata: { 'access-restricted-item': 'true' } }));
    expect(await resolveArchiveDownload('restricteditem')).toBeNull();

    vi.unstubAllGlobals();
    stubFetchJson(metadata([{ name: 'book.epub', private: 'true' }, { name: 'book.pdf', private: '1' }]));
    expect(await resolveArchiveDownload('allprivate')).toBeNull();

    vi.unstubAllGlobals();
    const fetchMock = stubFetchJson(metadata([]));
    expect(await resolveArchiveDownload('../evil')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ignores metadata and thumbnail files', async () => {
    stubFetchJson(metadata([
      { name: 'item_meta.xml', format: 'Metadata' },
      { name: 'item_thumb.jpg', format: 'Thumbnail' },
      { name: 'book.epub', format: 'EPUB' },
    ]));
    expect((await resolveArchiveDownload('cleanfiles'))?.fileName).toBe('book.epub');
  });
});

describe('cleanWikisourceHtml', () => {
  it('strips dangerous tags, event handlers, javascript: URIs and wiki chrome', () => {
    const raw = `<!-- a comment -->
<div class="headertemplate">Header notes</div>
<script>alert('xss')</script>
<style>.x{color:red}</style>
<iframe src="https://evil.example">fallback</iframe>
<p onclick="steal()">Safe <b>text</b></p>
<span class="mw-editsection">[edit]</span>
<span class="noprint">hidden</span>
<a href="javascript:alert(1)">bad link</a>
<a href="https://zh.wikisource.org/wiki/X">good link</a>`;
    const clean = cleanWikisourceHtml(raw);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('alert');
    expect(clean).not.toContain('<style');
    expect(clean).not.toContain('<iframe');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('javascript:');
    expect(clean).not.toContain('mw-editsection');
    expect(clean).not.toContain('[edit]');
    expect(clean).not.toContain('noprint');
    expect(clean).not.toContain('headertemplate');
    expect(clean).not.toContain('Header notes');
    expect(clean).not.toContain('a comment');
    expect(clean).toContain('Safe <b>text</b>');
    expect(clean).toContain('<a href="https://zh.wikisource.org/wiki/X">good link</a>');
    expect(clean).toContain('href="#"');
  });

  it('rewrites protocol-relative // URLs to https://', () => {
    const clean = cleanWikisourceHtml(
      '<img src="//upload.wikimedia.org/x.png"><a href="//zh.wikisource.org/wiki/Y">link</a>',
    );
    expect(clean).toContain('src="https://upload.wikimedia.org/x.png"');
    expect(clean).toContain('href="https://zh.wikisource.org/wiki/Y"');
    expect(clean).not.toContain('"//');
  });

  it('removes nested scripts and data: URIs while keeping safe markup', () => {
    const clean = cleanWikisourceHtml(
      '<div><script>bad()</script><p>ok</p></div><a href="data:text/html,evil">x</a>',
    );
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('bad()');
    expect(clean).toContain('<p>ok</p>');
    expect(clean).not.toContain('data:text/html');
  });

  it('strips MediaWiki #toc / .toc inline navigation boxes', () => {
    const raw = '<div id="toc" class="toc"><div class="toctitle"><h2>目錄</h2></div><ul><li>1 一章</li><li>2 二章</li></ul></div><p>道可道，非常道。</p>';
    const clean = cleanWikisourceHtml(raw);
    expect(clean).not.toContain('目錄');
    expect(clean).not.toContain('id="toc"');
    expect(clean).toContain('道可道，非常道。');
  });
});

describe('parseArxivAtomXml', () => {
  const entry = (id: string, title: string) => `
  <entry>
    <id>http://arxiv.org/abs/${id}</id>
    <title>${title}</title>
    <summary>We study transformers.</summary>
    <published>2023-01-01T00:00:00Z</published>
    <author><name>Alice Zhang</name></author>
    <author><name>Bob Li</name></author>
    <category term="cs.CL"/>
    <category term="cs.AI"/>
  </entry>`;
  const feed = (entries: string) =>
    `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom">${entries}</feed>`;

  it('parses a single <entry> object shape into an open_access PDF record', () => {
    const books = parseArxivAtomXml(feed(entry('2301.00001v2', 'Attention Is All You Need (Again)')));
    expect(books).toHaveLength(1);
    const [record] = books;
    expect(record.id).toBe('arxiv:2301.00001');
    expect(record.sourceId).toBe('2301.00001');
    expect(record.title).toBe('Attention Is All You Need (Again)');
    expect(record.formats.pdf).toBe('https://arxiv.org/pdf/2301.00001.pdf');
    expect(record.copyright.tier).toBe('open_access');
    expect(record.copyright.readableInApp).toBe(true);
    expect(record.copyright.attributionUrl).toBe('https://arxiv.org/abs/2301.00001');
    expect(record.authors).toEqual(['Alice Zhang', 'Bob Li']);
    expect(record.language).toBe('en');
    expect(record.publishYear).toBe(2023);
    expect(record.description).toBe('We study transformers.');
    expect(record.subjects).toContain('cs.CL');
    expect(record.subjects).toContain('cs.AI');
  });

  it('parses an array of entries and respects the limit', () => {
    const xml = feed(entry('2301.00002v1', 'Paper Two') + entry('2302.00003', 'Paper Three'));
    const books = parseArxivAtomXml(xml);
    expect(books.map(b => b.sourceId)).toEqual(['2301.00002', '2302.00003']);
    expect(parseArxivAtomXml(xml, 1)).toHaveLength(1);
  });

  it('returns [] for empty XML and skips entries without a title', () => {
    expect(parseArxivAtomXml('')).toEqual([]);
    expect(parseArxivAtomXml('   ')).toEqual([]);
    const noTitle = feed('<entry><id>http://arxiv.org/abs/2301.99999v1</id></entry>');
    expect(parseArxivAtomXml(noTitle)).toEqual([]);
  });
});

it('四类书源按主力和更多分组，推荐列表只启用八个内置源', () => {
  const sources = SOURCE_CATEGORIES.flatMap(({ id }) => {
    const primary = getSourcesForCategory(id, 'primary');
    const more = getSourcesForCategory(id, 'more');
    expect(getSourcesForCategory(id)).toEqual([...primary, ...more]);
    for (const source of [...primary, ...more]) {
      expect(SOURCE_META[source].category).toBe(id);
      expect(SOURCE_META[source].groupTier).toBe(primary.includes(source) ? 'primary' : 'more');
    }
    return [...primary, ...more];
  });
  expect(sources.sort()).toEqual([...ONLINE_SEARCH_SOURCES, 'opds', 'custom_rule'].sort());
  expect(getSourcesForCategory('custom_opds')).toEqual(['opds', 'custom_rule']);
  expect(getSourcesForCategory('academic', 'more')).toEqual(['doab', 'oapen', 'google_books']);
  expect(DEFAULT_ENABLED_SOURCES).toEqual([]);
  expect(ONLINE_SEARCH_SOURCES.filter(id => SOURCE_META[id].defaultEnabled).length).toBeGreaterThan(0);
  for (const id of ['doab', 'oapen', 'loc', 'google_books']) expect(DEFAULT_ENABLED_SOURCES).not.toContain(id);
});

describe('dedupeAndRankBooks', () => {
  const catalogCopyright = {
    tier: 'catalog_external' as const,
    readableInApp: false,
    label: '正版书目',
    licenseName: 'Catalog only',
    attributionUrl: 'https://openlibrary.org',
    notice: '未确认公开全文授权',
  };

  it('deduplicates same title+author across sources, preferring the readable entry and merging metadata', () => {
    const ol = book({
      id: 'open_library:/works/OL1W', source: 'open_library', sourceId: '/works/OL1W',
      title: 'Pride and Prejudice', authors: ['Jane Austen'],
      coverUrl: 'https://covers.openlibrary.org/b/id/1-M.jpg', publishYear: 1813,
      description: 'A much longer description about Elizabeth and Darcy.',
      subjects: ['Fiction'], downloads: 10, copyright: catalogCopyright,
    });
    const pg = book({
      id: 'gutenberg:1342', sourceId: '1342', title: 'PRIDE AND PREJUDICE', authors: ['Jane Austen'],
      description: 'Short.', subjects: ['Classic'], downloads: 3,
    });
    const merged = dedupeAndRankBooks([ol, pg], 'Pride and Prejudice');
    expect(merged).toHaveLength(1);
    const [record] = merged;
    expect(record.source).toBe('gutenberg');
    expect(record.copyright.readableInApp).toBe(true);
    expect(record.coverUrl).toBe('https://covers.openlibrary.org/b/id/1-M.jpg');
    expect(record.publishYear).toBe(1813);
    expect(record.description).toBe('A much longer description about Elizabeth and Darcy.');
    expect(record.subjects).toEqual(expect.arrayContaining(['Fiction', 'Classic']));
    expect(record.downloads).toBe(10);
  });

  it('简繁同书只显示一张卡片，逐次合并仍保留独立的原书记录', () => {
    const base = { title: '紅樓夢', authors: ['曹雪芹'], language: 'zh' };
    const web = book({ ...base, id: 'ctext:1', source: 'ctext', copyright: catalogCopyright, downloads: 500 });
    const scan = book({ ...base, id: 'shuge:1', source: 'shuge', formats: { pdf: 'scan.pdf' }, downloads: 200 });
    const text = book({ ...base, id: 'wikisource:1', source: 'wikisource', title: '红楼梦',
      formats: { wikisource: 'wiki' }, wikisourceTitle: '紅樓夢', downloads: 5 });
    const other = book({ ...text, id: 'wikisource:2', sourceId: '2', downloads: 8 });
    const first = dedupeAndRankBooks([web, scan, text], '红楼梦');
    expect(first).toHaveLength(1);
    expect(first[0].id).toBe(text.id);
    const [merged] = dedupeAndRankBooks([...first, other, text], '紅樓夢');
    expect(merged.id).toBe(other.id);
    expect(merged.alternatives?.map(a => a.book)).toEqual([other, text, scan, web]);
    expect(merged.alternatives?.map(a => a.readableInApp)).toEqual([true, true, true, false]);
    expect(toSourceAlternative(merged).book).not.toHaveProperty('alternatives');
    expect(dedupeAndRankBooks([merged], { query: '红楼梦', freeFullTextOnly: true })[0]
      .alternatives?.map(a => a.id)).toEqual([other.id, text.id, scan.id]);
  });

  it('首位作者也做简繁匹配，同名但作者不同的书仍分开', () => {
    const records = [
      book({ title: '诗集', authors: ['苏轼'] }),
      book({ title: '詩集', authors: ['蘇轼', '編者'], id: 'wikisource:1', source: 'wikisource' }),
      book({ title: '诗集', authors: ['李白'], id: 'gutenberg:2', sourceId: '2' }),
    ];
    const merged = dedupeAndRankBooks(records, '詩集');
    expect(merged).toHaveLength(2);
    expect(merged.find(b => b.authors[0] === '苏轼')?.alternatives).toHaveLength(2);
  });

  it('优先直读，其次按书名相关性和下载量排序', () => {
    const records = [
      book({ title: 'Dune', authors: ['A'], copyright: catalogCopyright, downloads: 999 }),
      book({ title: 'A guide', description: 'Dune', downloads: 500 }),
      book({ title: 'In Dune', downloads: 20 }), book({ title: 'Dune II', downloads: 2 }),
      book({ title: 'Dune III', downloads: 4 }), book({ title: 'Dune', authors: ['B'] }),
    ];
    expect(dedupeAndRankBooks(records, 'Dune').map(b => b.title))
      .toEqual(['Dune', 'Dune III', 'Dune II', 'In Dune', 'A guide', 'Dune']);
  });

  it('过滤空标题、乱码和无关项，允许作者、简介、主题与任一有效查询词匹配', () => {
    const records = [
      book({ title: '  ' }), book({ title: '紅樓夢\uFFFD\uFFFD\uFFFD' }), book({ title: 'A novel' }),
      book({ title: '甲', authors: ['曹雪芹'] }), book({ title: '乙', description: '紅樓夢' }),
      book({ title: '丙', subjects: ['古詩'] }), book({ title: 'Dreams' }),
    ];
    expect(dedupeAndRankBooks(records, 'a 曹雪芹 红楼梦 诗 dream').map(b => b.title))
      .toEqual(['甲', '乙', '丙', 'Dreams']);
    expect(dedupeAndRankBooks(records, '   ')).toHaveLength(5);
    expect(dedupeAndRankBooks([records[2]], 'dream')).toHaveLength(1);
  });

  it('保留诗句 openingQuote 与反向书名包含的合法古籍/诗词结果', () => {
    const poem = book({ source: 'chinese_poetry', sourceId: 'lb', title: '静夜思', openingQuote: '床前明月光，疑是地上霜。' });
    const hlm = book({ source: 'daizhige', sourceId: 'hlm', title: '红楼梦', authors: ['曹雪芹'] });
    const filler1 = book({ source: 'gutenberg', sourceId: '1', title: 'Unrelated Alpha' });
    const filler2 = book({ source: 'gutenberg', sourceId: '2', title: 'Unrelated Beta' });
    const filler3 = book({ source: 'gutenberg', sourceId: '3', title: 'Unrelated Gamma' });
    expect(dedupeAndRankBooks([poem, filler1, filler2, filler3], '床前明月光').map(b => b.title)).toEqual(['静夜思']);
    expect(dedupeAndRankBooks([hlm, filler1, filler2, filler3], '红楼梦脂评').map(b => b.title)).toEqual(['红楼梦']);
  });

  it('ranks exact title matches first, then prefix, then substring', () => {
    const exact = book({ id: 'gutenberg:1342', sourceId: '1342', title: 'Pride and Prejudice', authors: ['Jane Austen'] });
    const prefix = book({ id: 'gutenberg:2', sourceId: '2', title: 'Pride and Prejudice and Zombies', authors: ['Seth Grahame-Smith'] });
    const substring = book({ id: 'gutenberg:3', sourceId: '3', title: 'Notes on Pride and Prejudice', authors: ['Critic'] });
    const ranked = dedupeAndRankBooks([substring, prefix, exact], 'Pride and Prejudice');
    expect(ranked.map(b => b.id)).toEqual(['gutenberg:1342', 'gutenberg:2', 'gutenberg:3']);
  });

  it('respects freeFullTextOnly and language filters', () => {
    const readable = book({ id: 'gutenberg:1', title: 'Free Book' });
    const openAccess = book({
      id: 'arxiv:2301.00001', source: 'arxiv', sourceId: '2301.00001', title: 'Open Paper',
      copyright: { ...readable.copyright, tier: 'open_access', licenseName: 'arXiv Open Access' },
    });
    const external = book({ id: 'open_library:/works/OL2W', source: 'open_library', sourceId: '/works/OL2W', title: 'Paid Book', copyright: catalogCopyright });
    const free = dedupeAndRankBooks([readable, openAccess, external], { query: '', freeFullTextOnly: true });
    expect(free.map(b => b.id)).toEqual(['gutenberg:1', 'arxiv:2301.00001']);

    const zh = book({ id: 'wikisource:zh:論語', source: 'wikisource', sourceId: 'zh:論語', title: '論語', language: 'zh' });
    const en = book({ id: 'gutenberg:4', sourceId: '4', title: 'English Book', language: 'en' });
    const und = book({ id: 'gutenberg:5', sourceId: '5', title: 'Unknown Lang', language: 'und' });
    const chi = book({ id: 'internet_archive:x', source: 'internet_archive', sourceId: 'x', title: 'Chinese Scan', language: 'und', languages: ['chi'] });
    const zhOnly = dedupeAndRankBooks([zh, en, und, chi], { query: '', language: 'zh' });
    expect(zhOnly.map(b => b.id).sort()).toEqual(['internet_archive:x', 'wikisource:zh:論語', 'gutenberg:5'].sort());
    const enOnly = dedupeAndRankBooks([zh, en], { query: '', language: 'en' });
    expect(enOnly.map(b => b.id)).toEqual(['gutenberg:4']);
  });

  it('prefers readable entries over catalog-only ones at equal rank', () => {
    const external = book({
      id: 'open_library:/works/OL3W', source: 'open_library', sourceId: '/works/OL3W',
      title: 'Dune', authors: ['A'], downloads: 100, copyright: catalogCopyright,
    });
    const readable = book({ id: 'gutenberg:9', sourceId: '9', title: 'Dune', authors: ['B'], downloads: 1 });
    const ranked = dedupeAndRankBooks([external, readable], 'Dune');
    expect(ranked.map(b => b.copyright.readableInApp)).toEqual([true, false]);
  });
});

describe('自定义 OPDS 搜索与目录回退', () => {
  const feed = (url: string) => ({ id: 'custom', name: '目录', url, enabled: true });
  const publication = (title: string) => ({ metadata: { title, identifier: title } });
  const entry = (title: string, href: string, content = '') => `<entry>
    <id>${href}</id><title>${title}</title><content type="text">${content}</content>
    <link rel="subsection" type="application/atom+xml;profile=opds-catalog" href="${href}"/>
    <link rel="http://opds-spec.org/image/thumbnail" type="image/png" href="data:image/png;base64,AA"/>
  </entry>`;
  const xml = (body: string) => httpTextResponse('<feed>' + body + '</feed>');

  it.each(['Poetry', ''])('联邦搜索在 1200 毫秒内保留首页命中，慢翻页不拖垮整源 %s', async query => {
    const url = 'https://slow.example.org/' + (query || 'browse');
    const fetch = vi.fn(async (target: string, init: RequestInit) => {
      if (target === url) return jsonResponse({
        publications: [publication('Poetry is Everywhere')], links: [{ rel: 'next', href: '?page=2' }],
      });
      return new Promise<never>((_, reject) => {
        init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
      });
    });
    vi.stubGlobal('fetch', fetch);
    const emit = vi.fn();
    await runFederatedSearch('slow-page', {
      sources: ['opds'], customOpdsFeeds: [feed(url)], query, timeoutMs: 1200,
    }, emit);
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      done: true, status: expect.objectContaining({ state: 'done', count: 1 }),
      merged: [expect.objectContaining({ title: 'Poetry is Everywhere' })],
    }));
    expect(fetch).toHaveBeenCalledTimes(query ? 1 : 2);
  });

  it('首页已有五项匹配时直接返回', async () => {
    const fetch = stubFetchJson({
      publications: Array.from({ length: 5 }, (_, i) => publication('Poetry ' + i)),
      links: [{ rel: 'next', href: '/second' }],
    });
    expect(await searchOpdsFeed(feed('https://hits.example.org/'), { query: 'Poetry' })).toHaveLength(5);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('按 next 翻页、跨页去重、遇到环停止，空搜索按目录顺序返回', async () => {
    const url = 'https://pages.example.org/feed';
    const fetch = vi.fn(async (target: string) => jsonResponse(target === url ? {
      links: [{ rel: ['next'], href: '?page=2' }], publications: [publication('History')],
    } : {
      links: [{ rel: 'next', href: '/feed#top' }],
      publications: [publication('History'), publication('Poetry is Everywhere')],
    }));
    vi.stubGlobal('fetch', fetch);
    const result = await searchOpdsFeed(feed(url), { query: 'Poetry' });
    expect(result.map(b => b.title)).toEqual(['Poetry is Everywhere']);
    const all = await searchOpdsFeed(feed(url), { query: '' });
    expect(all.map(b => b.title)).toEqual(['History', 'Poetry is Everywhere']);
    expect(fetch.mock.calls.map(([u]) => u)).toEqual([url, url + '?page=2']);
  });

  it.each([
    ['pages', 1, 'missing', 5], ['books', 30, 'missing', 4],
    ['limit', 1, 'Book', 2], ['empty', 1, '', 2],
  ] as const)('遵守分页、条目和匹配上限 %s', async (name, size, query, expected) => {
    const url = 'https://caps.example.org/' + name;
    let page = 0;
    vi.stubGlobal('fetch', async () => {
      page++;
      return jsonResponse({
        links: [{ rel: 'next', href: '?page=' + (page + 1) }],
        publications: Array.from({ length: size }, (_, i) =>
          publication((page - 1) * size + i >= 100 ? 'missing' : 'Book ' + page + '-' + i)),
      });
    });
    const result = await searchOpdsFeed(feed(url), { query, limitPerSource: 2 });
    expect(result).toHaveLength(query === 'missing' ? 0 : 2);
    expect(page).toBe(expected);
  });

  it.each(['404', 'empty', 'self'])('描述文件无效时只请求一次，再翻页匹配 %s', async mode => {
    const url = 'https://descriptor.example.org/' + mode + '/';
    const fetch = vi.fn(async (target: string) => {
      if (target === url) return xml('<link rel="search" href="osd.xml"/><link rel="next" href="next"/>');
      if (target === url + 'next') return xml('<entry><title>Poetry</title></entry>');
      if (mode === '404') return httpTextResponse('', 404);
      return httpTextResponse(mode === 'empty' ? '<OpenSearchDescription/>' :
        '<OpenSearchDescription><Url template="osd.xml"/></OpenSearchDescription>');
    });
    vi.stubGlobal('fetch', fetch);
    expect(await searchOpdsFeed(feed(url), { query: 'poetry' })).toHaveLength(1);
    expect(fetch.mock.calls.map(([u]) => u)).toEqual([url, url + 'osd.xml', url + 'next']);
  });

  it.each(['direct', 'descriptor'])('从 %s 使用相对搜索模板，保留服务端匹配结果', async mode => {
    const url = 'https://search.example.org/' + mode + '/';
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (target: string) => {
      calls.push(target);
      if (target === url) return xml('<link rel="search" href="' +
        (mode === 'direct' ? 'api{?query,page}' : 'api/osd.xml') + '"/>');
      if (target.endsWith('.xml')) return httpTextResponse('<OpenSearchDescription><Url template="../api?query={searchTerms}"/></OpenSearchDescription>');
      return xml('<entry><title>Related result</title></entry>');
    });
    expect(await searchOpdsFeed(feed(url), { query: 'a & b' })).toHaveLength(1);
    expect(calls.at(-1)).toBe(url + 'api?query=a%20%26%20b');
    expect(calls).toHaveLength(mode === 'direct' ? 2 : 3);
  });

  it.each([
    ['wolne', '?q={searchTerms}&author={atom:author}', '?q=A%20B'],
    ['standard', '?query={searchTerms}&per-page={count}&page={startPage}', '?query=A%20B&per-page=20&page=1'],
    ['rfc', '{?page,query}', '?query=A%20B'],
    ['optional', '?n={count?}&s={startIndex?}{&page,searchTerms,b}&lang={foo?}#x={bar}', '?n=20&s=1&searchTerms=A%20B#x='],
  ])('通过 OpenSearch 描述文件展开搜索参数 %s', async (name, template, expected) => {
    const url = 'https://opensearch.example.org/' + name + '/';
    const fetch = vi.fn(async (target: string) => {
      if (target === url) return xml('<link rel="search" href="osd.xml"/>');
      if (target === url + 'osd.xml') return httpTextResponse(
        '<OpenSearchDescription><Url type="application/atom+xml" template="find' +
        template.replaceAll('&', '&amp;') + '"/></OpenSearchDescription>');
      return xml('<entry><title>Remote</title></entry>');
    });
    vi.stubGlobal('fetch', fetch);
    expect(await searchOpdsFeed(feed(url), { query: 'A B' })).toHaveLength(1);
    expect(fetch.mock.calls.map(([u]) => u)).toEqual([url, url + 'osd.xml', url + 'find' + expected]);
  });

  it('根目录混有仅书目信息的条目时，仍跟进同名栏目和没有 rel 的目录链接', async () => {
    const url = 'https://sections.example.org/';
    const fetch = vi.fn(async (target: string) => {
      if (target !== url) return xml('<entry><title>Poetry ' + target.slice(url.length) + '</title></entry>');
      return xml('<entry><title>Introduction</title></entry>' +
        entry('Dernières parutions', '/one', 'DERNIÈRES PARUTIONS') +
        entry('Classiques', '/two', 'Sélection').replace('rel="subsection"', '') +
        '<entry><title>Romans</title><content>ROMANS</content><link href="/three"/></entry>');
    });
    vi.stubGlobal('fetch', fetch);
    expect((await testOpdsFeed(url)).bookCount).toBe(1);
    expect((await searchOpdsFeed(feed(url), { query: 'Poetry' })).map(b => b.title))
      .toEqual(['Poetry one', 'Poetry two', 'Poetry three']);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('单书详情只合并可通过桌面端校验的下载地址', async () => {
    const url = 'https://details.example.org/';
    vi.stubGlobal('fetch', async (target: string) => target === url
      ? xml(entry('Pride', '/ebooks/1342.opds', 'Jane Austen'))
      : xml('<entry><title>Pride</title><link rel="download" href="http://details.example.org/a.epub"/>' +
        '<link rel="download" href="https://details.example.org:8443/a.pdf"/></entry>'));
    const [item] = await searchOpdsFeed(feed(url), { query: 'Pride' });
    expect(item.formats).toEqual({ epub: url + 'a.epub' });
    expect(item.copyright.readableInApp).toBe(true);
  });

  it('忽略缩略图，优先浏览热门与最新，合并单书多种格式，跳过嵌套目录', async () => {
    const base = 'https://catalog.example.org';
    const root = base + '/navigation';
    const calls: string[] = [];
    const pride = entry('Pride and Prejudice', '/ebooks/1342.opds', 'Jane Austen');
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url);
      switch (url.slice(base.length)) {
        case '/navigation': return xml('<title>Library</title>' + entry('Random', '/random/') +
          entry('Popular', '/search?sort=downloads', 'Best books.') + entry('Latest', '/latest/'));
        case '/search?sort=downloads': return xml(pride + entry('Other', '/book/2.xml', 'John Doe'));
        case '/latest/': return xml(pride + '<entry><title>Pride and Prejudice II</title></entry>');
        case '/random/': return xml(entry('Deeper', '/deeper/'));
        case '/ebooks/1342.opds': return xml('<link rel="alternate" type="text/html" href="/ebooks/1342"/>' +
          ['epub', 'html', 'txt'].map(ext => `<entry><title>Pride and Prejudice</title>
            <link rel="http://opds-spec.org/acquisition" href="/read.${ext}"/></entry>`).join(''));
        default: return httpTextResponse('', 404);
      }
    });
    expect(await testOpdsFeed(root)).toMatchObject({ ok: true, version: '1.2', title: 'Library', bookCount: 0 });
    const books = await searchOpdsFeed(feed(root), { query: 'Pride prejudice' });
    expect(books.map(b => b.title)).toEqual(['Pride and Prejudice', 'Pride and Prejudice II']);
    expect(books[0]).toMatchObject({
      authors: ['Jane Austen'], sourceId: '/ebooks/1342.opds',
      copyright: { readableInApp: true, attributionUrl: base + '/ebooks/1342' },
      formats: { epub: base + '/read.epub', html: base + '/read.html', txt: base + '/read.txt' },
    });
    expect(books[0]).not.toHaveProperty('subsectionHref');
    expect(calls.map(u => u.slice(base.length))).toEqual([
      '/navigation', '/search?sort=downloads', '/latest/', '/random/', '/ebooks/1342.opds',
    ]);
  });

  it('按作者匹配，详情失败时保留书目，最多同时取三本、总共六本', async () => {
    let active = 0, peak = 0, details = 0;
    const url = 'https://indirect.example.org/list';
    vi.stubGlobal('fetch', async (target: string) => {
      if (target === url) return xml(Array.from({ length: 8 }, (_, i) =>
        entry('Book ' + i, '/book/' + i + '.xml', 'Jane Austen')).join(''));
      details++;
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      throw new Error('timeout');
    });
    const books = await searchOpdsFeed(feed(url), { query: 'Austen' });
    expect(books).toHaveLength(8);
    expect(books.every(b => !b.copyright.readableInApp && b.authors[0] === 'Jane Austen')).toBe(true);
    expect({ peak, details }).toEqual({ peak: 3, details: 6 });
  });

  it('只跟进一层 JSON 导航和分组，限制六个分区并跳过重复和不安全的地址', async () => {
    const url = 'https://groups.example.org/';
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (target: string) => {
      calls.push(target);
      if (target !== url) return jsonResponse({ publications: [publication(target)], navigation: [{ href: 'nested' }] });
      return jsonResponse({
        metadata: { title: 'Sections' },
        links: [{ rel: 'next', href: 'http://127.0.0.1/p' }, { rel: 'search', href: 'https://{query}.example.org/' }],
        navigation: ['/', '/random', '/popular', '/popular', 'https://u:p@example.org/', 'http://[::1]/',
          'http://192.168.2.1/', '/a', '/b', '/c', '/d', '/e'].map(href => ({ href })),
        groups: [{ links: [{ rel: ['self'], href: '/latest', type: 'application/opds+json' }] }],
      });
    });
    expect(await testOpdsFeed(url)).toMatchObject({ ok: true, version: '2.0', title: 'Sections', bookCount: 0 });
    const books = await searchOpdsFeed(feed(url), { query: 'example' });
    expect(books).toHaveLength(6);
    expect(calls.map(u => u.slice(url.length))).toEqual(['', 'popular', 'latest', 'a', 'b', 'c', 'd']);
  });

  it('仅在目录和条目声明的正式地址一致时跟进，空的 content 属性不算作者', async () => {
    const url = 'https://mobile.example.org/root';
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (target: string) => {
      calls.push(target);
      if (target !== url) return xml('<entry><title>Book</title></entry>');
      return xml('<id>http://main.example.org/root</id>' +
        entry('Popular', '/one.xml').replace('<id>/one.xml', '<id>https://main.example.org/one.xml') +
        entry('Latest', '/two.xml').replace('<id>/two.xml', '<id>https://other.example.org/two.xml'));
    });
    expect((await testOpdsFeed(url)).bookCount).toBe(0);
    expect(await searchOpdsFeed(feed(url), { query: '' })).toHaveLength(1);
    expect(calls).toEqual([url, 'https://main.example.org/one.xml', 'https://mobile.example.org/two.xml']);
  });

  it('只请求安全的详情地址，详情超时或链接不安全时保留原书目', async () => {
    const url = 'https://guard.example.org/root';
    const fetch = vi.fn(async (target: string) => {
      if (target !== url) throw new Error('不应跟进内网或带凭据的链接');
      return xml(entry('Book 1', 'http://127.0.0.1/1.xml', 'Jane') +
        entry('Book 2', 'https://name:pw@example.org/2.xml', 'Jane') +
        '<entry><title>Book 3</title><author><name>Jane</name></author>' +
        '<link rel="subsection" href="http://[::1]/3.xml"/></entry>');
    });
    vi.stubGlobal('fetch', fetch);
    const books = await searchOpdsFeed(feed(url), { query: 'Jane' });
    expect(books.map(b => b.title)).toEqual(['Book 1', 'Book 2', 'Book 3']);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('剩余时间不足 450 毫秒时不再翻页', async () => {
    let now = 10000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const fetch = vi.fn(async () => {
      now += 1800;
      return jsonResponse({ publications: [publication('First')], links: [{ rel: 'next', href: '/second' }] });
    });
    vi.stubGlobal('fetch', fetch);
    const result = await searchOpdsFeed(feed('https://budget.example.org/'), { query: '', timeoutMs: 2600 });
    expect(result).toHaveLength(1);
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe('OPDS 1.2 / 2.0 parsers', () => {
  it.each([
    ['http://books.example.org:80/a.epub', 'https://books.example.org/a.epub'],
    ['http://cdn.example.org/a.epub', undefined],
    ['https://books.example.org:8443/a.epub', undefined],
    ['http://books.example.org:8080/a.epub', undefined],
    ['https://user:pw@books.example.org/a.epub', undefined],
  ])('XML 和 JSON 下载地址按同一规则升级或丢弃 %s', (href, expected) => {
    const base = 'https://books.example.org/';
    const xml = '<entry><title>Book</title><link rel="download" href="' + href + '"/></entry>';
    const json = { publications: [{ metadata: { title: 'Book' }, links: [{ rel: 'download', href }] }] };
    for (const [item] of [parseOpds12Xml(xml, base), parseOpds20Json(json, base)]) {
      expect(item.formats).toEqual(expected ? { epub: expected } : {});
      expect(item.copyright.readableInApp).toBe(!!expected);
    }
  });

  it('parseOpds12Xml skips navigation entries and extracts EPUB acquisition + cover links', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Custom Feed</title>
  <entry>
    <id>urn:nav:1</id>
    <title>Browse Subjects</title>
    <link rel="subsection" type="application/atom+xml;profile=opds-catalog" href="/subjects.xml"/>
  </entry>
  <entry>
    <id>urn:book:42</id>
    <title>Meditations</title>
    <author><name>Marcus Aurelius</name></author>
    <summary>Stoic reflections.</summary>
    <link rel="http://opds-spec.org/image" type="image/jpeg" href="/covers/42.jpg"/>
    <link rel="http://opds-spec.org/acquisition/open-access" type="application/epub+zip" href="/books/42.epub"/>
  </entry>
</feed>`;
    const books = parseOpds12Xml(xml, 'https://catalog.example.org/opds.xml', 'My OPDS');
    expect(books).toHaveLength(1);
    expect(books[0].title).toBe('Meditations');
    expect(books[0].authors).toEqual(['Marcus Aurelius']);
    expect(books[0].coverUrl).toBe('https://catalog.example.org/covers/42.jpg');
    expect(books[0].formats.epub).toBe('https://catalog.example.org/books/42.epub');
    expect(books[0].copyright.readableInApp).toBe(true);
  });

  it('parseOpds20Json parses publications and groups with images and acquisition links', () => {
    const feed = {
      metadata: { title: 'OPDS 2 Feed' },
      publications: [
        {
          metadata: { title: 'Republic', identifier: 'urn:rep', author: { name: 'Plato' }, language: 'en', published: '2020-01-01' },
          images: [{ href: '/img/rep.png' }],
          links: [{ rel: 'http://opds-spec.org/acquisition', type: 'application/epub+zip', href: '/dl/rep.epub' }],
        },
      ],
      groups: [
        {
          publications: [
            {
              metadata: { title: 'Poetics', identifier: 'urn:poe', author: 'Aristotle', language: ['en'] },
              links: [{ rel: 'http://opds-spec.org/acquisition', type: 'application/pdf', href: '/dl/poe.pdf' }],
            },
          ],
        },
      ],
    };
    const books = parseOpds20Json(feed, 'https://opds2.example.org/feed.json', 'OPDS2');
    expect(books.map(b => b.title)).toEqual(['Republic', 'Poetics']);
    expect(books[0].coverUrl).toBe('https://opds2.example.org/img/rep.png');
    expect(books[0].formats.epub).toBe('https://opds2.example.org/dl/rep.epub');
    expect(books[1].formats.pdf).toBe('https://opds2.example.org/dl/poe.pdf');
  });
});

describe('Classic, Chinese & Academic open source parsers', () => {
  it('parseStandardEbooksHtml and parseLocResponse map official catalog entries safely', () => {
    const seHtml = `<ul><li typeof="schema:Book" about="/ebooks/jane-austen/pride-and-prejudice">
      <p><a href="/ebooks/jane-austen/pride-and-prejudice"><span property="schema:name">Pride and Prejudice</span></a></p>
      <p class="author">Jane Austen</p>
      <img src="/images/covers/pride.jpg" />
    </li></ul>`;
    const se = parseStandardEbooksHtml(seHtml);
    expect(se).toHaveLength(1);
    expect(se[0].id).toBe('standard_ebooks:jane-austen/pride-and-prejudice');
    expect(se[0].copyright.attributionUrl).toBe('https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice');

    const loc = parseLocResponse({
      results: [{
        title: 'Walden',
        url: 'http://www.loc.gov/item/01000001/',
        contributor: ['Thoreau, Henry David'],
        language: ['english'],
        date: '1854',
        image_url: ['http://tile.loc.gov/img.jpg#h=200'],
      }],
    });
    expect(loc).toHaveLength(1);
    expect(loc[0].source).toBe('loc');
    expect(loc[0].language).toBe('en');
    expect(loc[0].coverUrl).toBe('https://tile.loc.gov/img.jpg');
    expect(loc[0].publishYear).toBe(1854);
  });

  it('parseShugePosts attaches readableInApp only for direct shuge.org PDFs and filterCtextTitles supports Simplified/Traditional matching with readableInApp=false', () => {
    const shuge = parseShugePosts([
      {
        id: 101,
        title: { rendered: '道德經 &#8211; 宋刻本' },
        link: 'https://new.shuge.org/view/dao_de_jing/',
        content: { rendered: '<p><a href="https://files.shuge.org/dao.pdf">PDF</a></p>' },
        _embedded: { 'wp:featuredmedia': [{ source_url: 'https://new.shuge.org/cover.jpg' }] },
      },
      {
        id: 102,
        title: { rendered: '世說新語' },
        link: 'https://new.shuge.org/view/shishuo/',
        content: { rendered: '<p><a href="https://s.shuge.org/xyz">短链下载</a></p>' },
      },
    ]);
    expect(shuge).toHaveLength(2);
    expect(shuge[0].copyright.readableInApp).toBe(true);
    expect(shuge[0].formats.pdf).toBe('https://files.shuge.org/dao.pdf');
    expect(shuge[1].copyright.readableInApp).toBe(false);
    expect(shuge[1].formats).toEqual({});
    expect(shuge[1].copyright.attributionUrl).toBe('https://new.shuge.org/view/shishuo/');

    expect(normalizeChineseQuery('红楼梦')).toBe(normalizeChineseQuery('紅樓夢'));
    expect(normalizeChineseQuery('道德经')).toBe(normalizeChineseQuery('道德經'));
    expect(normalizeChineseQuery('论语')).toBe(normalizeChineseQuery('論語'));

    const ctextCatalog = {
      books: [
        { title: '論語注疏', urn: 'ctp:lunyu-zs' },
        { title: '論語', urn: 'ctp:analects' },
        { title: '紅樓夢', urn: 'ctp:hongloumeng' },
        { title: '道德經', urn: 'ctp:dao-de-jing' },
      ],
    };
    const ctextLunyu = filterCtextTitles(ctextCatalog, '论语');
    expect(ctextLunyu.map(b => b.title)).toEqual(['論語', '論語注疏']);
    expect(ctextLunyu[0].ctextUrn).toBe('ctp:analects');
    expect(ctextLunyu[0].copyright.readableInApp).toBe(false);
    expect(ctextLunyu[0].copyright.attributionUrl).toBe('https://ctext.org/analects');

    expect(filterCtextTitles(ctextCatalog, '红楼梦').map(b => b.title)).toEqual(['紅樓夢']);
    expect(filterCtextTitles(ctextCatalog, '道德经').map(b => b.title)).toEqual(['道德經']);
  });

  it('parseOpenStaxResponse, OTL (?q=), Pressbooks OPDS 2.0, Google Books, and per-source timeouts work cleanly', async () => {
    const openstax = parseOpenStaxResponse(
      { items: [{ title: 'Calculus Volume 1', slug: 'calculus-volume-1', book_subjects: [{ subject_name: 'Math' }] }] },
      'calculus',
    );
    expect(openstax).toHaveLength(1);
    expect(openstax[0].id).toBe('openstax:calculus-volume-1');

    const otl = parseOpenTextbookLibraryResponse({
      data: [
        {
          id: 55,
          title: 'Linear Algebra',
          contributors: [{ first_name: 'Jim', last_name: 'Hefferon' }],
          formats: [{ url: 'https://open.umn.edu/files/la.pdf' }],
          copyright_year: 2020,
        },
        {
          id: 56,
          title: 'Biology Web Only',
          url: 'https://open.umn.edu/opentextbooks/textbooks/56',
          formats: [{ url: 'https://example.edu/biology-web' }],
        },
      ],
    });
    expect(otl).toHaveLength(2);
    expect(otl[0].copyright.readableInApp).toBe(true);
    expect(otl[0].formats.pdf).toBe('https://open.umn.edu/files/la.pdf');
    expect(otl[1].copyright.readableInApp).toBe(false);
    expect(otl[1].formats).toEqual({});

    const fetchMock = stubFetchJson({ data: [] });
    await searchOpenTextbookLibrary({ query: 'biology' });
    expect(String(fetchMock.mock.calls[0][0])).toContain('?q=biology');
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('?term=');

    const pb = parsePressbooksOpds(
      {
        publications: [
          {
            metadata: { title: 'Poetry is Everywhere', identifier: 'pb-1', author: { name: 'Jane Poet' }, language: 'en' },
            links: [
              { rel: 'http://opds-spec.org/acquisition', type: 'application/epub+zip', href: 'https://example.pressbooks.pub/open/download?type=epub' },
            ],
          },
          {
            metadata: { title: 'Organic Chemistry', identifier: 'pb-2', language: 'en' },
            links: [],
          },
        ],
      },
      'poetry',
    );
    expect(pb).toHaveLength(1);
    expect(pb[0].source).toBe('pressbooks');
    expect(pb[0].copyright.readableInApp).toBe(true);
    expect(pb[0].formats.epub).toBe('https://example.pressbooks.pub/open/download?type=epub');

    const gbooks = parseGoogleBooksResponse({
      items: [
        { id: 'paid1', volumeInfo: { title: 'Paid Only' }, accessInfo: { publicDomain: false, viewability: 'PARTIAL' } },
        { id: 'pd1', volumeInfo: { title: 'Free Classic', infoLink: 'https://books.google.com/pd1' }, accessInfo: { publicDomain: true, viewability: 'ALL_PAGES' } },
      ],
    });
    expect(gbooks).toHaveLength(1);
    expect(gbooks[0].id).toBe('google_books:pd1');
    expect(gbooks[0].copyright.tier).toBe('public_domain');

    expect(SOURCE_TIMEOUT_MS.gutenberg).toBeLessThanOrEqual(9000);
    expect(SOURCE_TIMEOUT_MS.gutenberg).toBeLessThan(SOURCE_TIMEOUT_MS.loc);
    expect(SOURCE_TIMEOUT_MS.shuge).toBeGreaterThanOrEqual(9000);
    expect(SOURCE_TIMEOUT_MS.loc).toBeGreaterThanOrEqual(10000);
    expect(SOURCE_TIMEOUT_MS.open_textbook_library).toBeGreaterThanOrEqual(9000);
    expect(SOURCE_TIMEOUT_MS.pressbooks).toBeGreaterThanOrEqual(9000);
    expect(SOURCE_TIMEOUT_MS.opds).toBeGreaterThanOrEqual(9000);
  });
});

/* ------------------------------------------------------------------ */
/* Golden Book Sources Upgrade tests                                    */
/* ------------------------------------------------------------------ */

function httpTextResponse(body: string, status = 200, contentType = 'text/plain'): Response {
  return new Response(body, { status, headers: { 'Content-Type': contentType } });
}

describe('Gutenberg OPDS primary + Gutendex fallback', () => {
  it('parseGutendexJson produces identical canonical gutenberg.org BookRecords and skips copyrighted/duplicate items', () => {
    const data = {
      count: 3,
      results: [
        {
          id: 1342,
          title: 'Pride and Prejudice',
          authors: [{ name: 'Austen, Jane' }],
          languages: ['en'],
          copyright: false,
          download_count: 12345,
          subjects: ['Fiction'],
        },
        {
          id: 99999,
          title: 'Still Copyrighted',
          authors: [{ name: 'Modern, Author' }],
          languages: ['en'],
          copyright: true,
        },
        {
          id: '1342',
          title: 'Duplicate ID',
          authors: [{ name: 'Austen, Jane' }],
          languages: ['en'],
        },
      ],
    };
    const books = parseGutendexJson(data);
    expect(books).toHaveLength(1);
    const [b] = books;
    expect(b.id).toBe('gutenberg:1342');
    expect(b.source).toBe('gutenberg');
    expect(b.authors).toEqual(['Jane Austen']);
    expect(b.language).toBe('en');
    expect(b.downloads).toBe(12345);
    expect(b.formats).toEqual({
      epub: 'https://www.gutenberg.org/cache/epub/1342/pg1342.epub',
      html: 'https://www.gutenberg.org/cache/epub/1342/pg1342-images.html',
      txt: 'https://www.gutenberg.org/cache/epub/1342/pg1342.txt',
    });
    expect(b.copyright.readableInApp).toBe(true);
    expect(b.copyright.tier).toBe('public_domain');
    expect(b.copyright.label).toBe('公版全文');
    expect(b.copyright.attributionUrl).toBe('https://www.gutenberg.org/ebooks/1342');

    expect(parseGutendexJson(data, { language: 'fr' })).toHaveLength(0);
    expect(parseGutendexJson({ results: [{ id: 84, title: 'Frankenstein', authors: [{ name: 'Shelley, Mary' }], languages: ['en'] }] }, { limitPerSource: 1 })).toHaveLength(1);
  });

  it('uses official Gutenberg OPDS search first without calling Gutendex', async () => {
    const opds = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry>
      <id>https://www.gutenberg.org/ebooks/1342.opds</id><title>Pride and Prejudice</title><content type="text">Jane Austen</content>
      </entry></feed>`;
    const fetchMock = vi.fn(async (_url: unknown) => httpTextResponse(opds, 200, 'application/atom+xml'));
    vi.stubGlobal('fetch', fetchMock);
    const books = await searchGutenberg({ query: 'pride primary opds check', timeoutMs: 5000 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('https://www.gutenberg.org/ebooks/search.opds/?query=');
    expect(books).toHaveLength(1);
    expect(books[0].id).toBe('gutenberg:1342');
  });

  it('falls back to Gutendex when OPDS returns non-2xx, network error, or non-feed content', async () => {
    const gutendexPayload = {
      count: 1,
      results: [{ id: 1342, title: 'Pride and Prejudice', authors: [{ name: 'Austen, Jane' }], languages: ['en'], copyright: false }],
    };
    for (const opdsBehavior of [
      () => httpTextResponse('Bad Gateway', 502),
      () => Promise.reject(new TypeError('network socket closed')),
      () => httpTextResponse('<html><body>Rate limit page</body></html>', 200),
    ]) {
      const urls: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
        const u = String(input);
        urls.push(u);
        if (u.includes('gutendex.com')) return httpTextResponse(JSON.stringify(gutendexPayload), 200, 'application/json');
        return opdsBehavior();
      }));
      const books = await searchGutenberg({ query: 'gutendex fallback case', timeoutMs: 5000 });
      expect(urls.some(u => u.includes('gutenberg.org/ebooks/search.opds/'))).toBe(true);
      expect(urls.some(u => u.includes('gutendex.com/books/?search='))).toBe(true);
      expect(books).toHaveLength(1);
      expect(books[0].formats.epub).toBe('https://www.gutenberg.org/cache/epub/1342/pg1342.epub');
      expect(books[0].copyright.readableInApp).toBe(true);
      vi.unstubAllGlobals();
    }
  });
});

describe('Standard Ebooks single-page HTML full text & clean chapter splitting', () => {
  it('attaches official /text/single-page as formats.html with 精排全文 and readableInApp', async () => {
    const html = `<ul><li typeof="schema:Book" about="/ebooks/henry-david-thoreau/walden">
      <p><a href="/ebooks/henry-david-thoreau/walden"><span property="schema:name">Walden</span></a></p>
      <p class="author"><a href="/ebooks/henry-david-thoreau"><span property="schema:name">Henry David Thoreau</span></a></p>
      <img src="/images/covers/walden.jpg" />
    </li></ul>`;
    const parsed = parseStandardEbooksHtml(html);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].formats.html).toBe('https://standardebooks.org/ebooks/henry-david-thoreau/walden/text/single-page');
    expect(parsed[0].copyright.attributionUrl).toBe('https://standardebooks.org/ebooks/henry-david-thoreau/walden');
    expect(parsed[0].copyright.readableInApp).toBe(true);
    expect(parsed[0].copyright.label).toBe('精排全文');

    const fetchMock = vi.fn(async (_url: unknown) => httpTextResponse(html, 200, 'application/xhtml+xml'));
    vi.stubGlobal('fetch', fetchMock);
    const searched = await searchStandardEbooks({ query: 'walden onsite search test' });
    expect(String(fetchMock.mock.calls[0][0])).toContain('https://standardebooks.org/ebooks?query=walden%20onsite%20search%20test');
    expect(searched[0].formats.html).toContain('/text/single-page');
  });

  it('never treats 401 (OPDS/paywall auth) as empty results', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => httpTextResponse('Unauthorized', 401)));
    await expect(searchStandardEbooks({ query: 'walden auth check' })).rejects.toThrow(/401/);
  });

  it('strips SE chrome (#titlepage, #toc, #imprint, #colophon, #uncopyright, nav/header) and splits bodymatter chapters cleanly', () => {
    const prose1 = Array.from({ length: 60 }, (_, i) => `simple living sentence ${i}`).join(' ');
    const prose2 = Array.from({ length: 60 }, (_, i) => `woods and pond sentence ${i}`).join(' ');
    const raw = `<html><head><style>section { color: red; }</style></head>
      <body epub:type="bodymatter">
      <header><nav><ul><li><a href="/">Standard Ebooks</a></li><li><a href="/ebooks/x">Back to ebook</a></li></ul></nav></header>
      <main>
        <section id="titlepage" epub:type="frontmatter titlepage"><h1>Walden</h1><p>By <b>Henry David Thoreau</b>.</p></section>
        <nav id="toc" epub:type="toc"><h2 id="toc-title">Table of Contents</h2><ul><li>Economy</li><li>Conclusion</li></ul></nav>
        <section id="imprint" epub:type="frontmatter imprint"><h2>Imprint</h2><p>This ebook was produced by volunteers.</p></section>
        <section id="chapter-1" epub:type="bodymatter chapter"><header role="presentation"><p>Ornamental SVG divider</p></header><h2>Economy</h2><p>${prose1}</p></section>
        <section id="chapter-2" epub:type="bodymatter chapter z3998:non-fiction"><h2>Where I Lived, and What I Lived For</h2><p>${prose2}</p></section>
        <section id="colophon" epub:type="backmatter colophon"><header><h2>Colophon</h2></header><p>Standard Ebooks colophon logo text</p></section>
        <section id="uncopyright" epub:type="backmatter copyright-page"><p>Uncopyright dedication text</p></section>
      </main></body></html>`;

    const chapters = parseHtmlToChapters(raw, 'Walden');
    expect(chapters.map(c => c.title)).toEqual(['Economy', 'Where I Lived, and What I Lived For']);
    const allText = chapters.map(c => c.plainText).join('\n');
    for (const junk of ['Table of Contents', 'Imprint', 'produced by volunteers', 'Colophon', 'colophon logo', 'Uncopyright', 'By Henry David Thoreau', 'Ornamental SVG', 'Standard Ebooks']) {
      expect(allText).not.toContain(junk);
    }
    expect(chapters[0].plainText).toContain('simple living sentence 0');
    expect(chapters[1].plainText).toContain('woods and pond sentence 59');
    expect(chapters[0].wordCount).toBeGreaterThan(50);
    expect(detectStartChapterIndex(chapters, 'Walden')).toBe(0);

    const direct = parseStandardEbooksSinglePage(raw, 'Walden');
    expect(direct.map(c => c.title)).toEqual(['Economy', 'Where I Lived, and What I Lived For']);
  });
});

describe('Wikisource variant=zh-hans and Simplified display', () => {
  it('appends variant=zh-hans to search, prefixsearch and parse URLs and shows Simplified titles/snippets/text', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const u = String(input);
      urls.push(u);
      if (u.includes('list=search')) {
        return httpTextResponse(JSON.stringify({
          query: { search: [{ ns: 0, title: '論語', snippet: '<span class="searchmatch">論語</span> 為政學而' }] },
        }), 200, 'application/json');
      }
      if (u.includes('list=prefixsearch')) {
        return httpTextResponse(JSON.stringify({
          query: { prefixsearch: [
            { ns: 0, title: '論語/學而第一' },
            { ns: 0, title: '論語/為政第二' },
          ] },
        }), 200, 'application/json');
      }
      if (u.includes('action=parse')) {
        const page = decodeURIComponent(u.split('page=')[1].split('&')[0]);
        return httpTextResponse(JSON.stringify({
          parse: {
            title: page,
            displaytitle: `<span lang="zh-Hans"><span class="mw-page-title-main">${toSimplifiedChinese(page)}</span></span>`,
            text: { '*': `<div class="mw-parser-output"><p>子曰：“${page.includes('為政') ? '为政以德，譬如北辰' : '学而时习之，不亦说乎'}。”</p></div>` },
          },
        }), 200, 'application/json');
      }
      throw new Error('unexpected URL ' + u);
    }));

    const books = await searchWikisource({ query: '論語', language: 'zh' });
    expect(books).toHaveLength(1);
    expect(books[0].title).toBe('论语');
    expect(books[0].description).toContain('论语');
    expect(books[0].description).toContain('为政学而');
    expect(books[0].description).not.toContain('論語');
    expect(books[0].wikisourceTitle).toBe('論語');
    expect(books[0].copyright.readableInApp).toBe(true);

    const chapters = await fetchWikisourceChapters(books[0]);
    expect(chapters.map(c => c.title)).toEqual(['学而第一', '为政第二']);
    expect(chapters.map(c => c.plainText).join('')).toContain('为政以德');
    expect(urls.length).toBeGreaterThanOrEqual(4);
    for (const u of urls) {
      expect(u).toContain('zh.wikisource.org');
      expect(u).toContain('variant=zh-hans');
    }
    expect(urls.some(u => u.includes('action=query'))).toBe(true);
    expect(urls.some(u => u.includes('action=parse'))).toBe(true);
  });

  it('does not add variant=zh-hans for non-Chinese languages and toSimplifiedChinese handles more chars cleanly', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      urls.push(String(input));
      return httpTextResponse(JSON.stringify({ query: { search: [{ ns: 0, title: 'Hamlet', snippet: 'Shakespeare' }] } }), 200, 'application/json');
    }));
    await searchWikisource({ query: 'Hamlet', language: 'en' });
    expect(urls).toHaveLength(1);
    expect(urls[0]).not.toContain('variant=zh-hans');
    expect(toSimplifiedChinese('論語 四庫全書 為政 顔氏 鄉關')).toBe('论语 四库全书 为政 颜氏 乡关');
  });
});

describe('OpenStax book_state=live, OTL direct formats, and Pressbooks EPUB-only', () => {
  it('searchOpenStax requests book_state=live and links to official webview_rex_link without PDF downloads', async () => {
    expect(OPENSTAX_URL).toBe('https://openstax.org/apps/cms/api/v2/pages/?type=books.Book&book_state=live&fields=title,slug,book_subjects,webview_rex_link,cover_url&limit=150');
    const fetchMock = vi.fn(async (_url: unknown) => httpTextResponse(JSON.stringify({
      items: [{
        title: 'Calculus Volume 1',
        meta: { slug: 'calculus-volume-1' },
        book_subjects: [{ subject_name: 'Math' }],
        webview_rex_link: 'https://openstax.org/books/calculus-volume-1/pages/1-introduction',
      }],
    }), 200, 'application/json'));
    vi.stubGlobal('fetch', fetchMock);
    const books = await searchOpenStax({ query: 'calculus' });
    expect(String(fetchMock.mock.calls[0][0])).toContain('book_state=live');
    expect(books).toHaveLength(1);
    expect(books[0].sourceId).toBe('calculus-volume-1');
    expect(books[0].copyright.readableInApp).toBe(false);
    expect(books[0].copyright.attributionUrl).toBe('https://openstax.org/books/calculus-volume-1/pages/1-introduction');
    expect(books[0].formats.pdf).toBeUndefined();
  });

  it('Pressbooks OPDS 2.0 keeps EPUB/HTML/TXT and strips 500-prone PDF links, linking to official web pages', () => {
    const pb = parsePressbooksOpds({
      publications: [
        {
          metadata: { title: 'Fluid Mechanics EPUB', identifier: 'urn:pb:1', language: 'en' },
          links: [
            { rel: 'self', type: 'text/html', href: 'https://open.oregonstate.education/fluid/' },
            { rel: 'http://opds-spec.org/acquisition', type: 'application/epub+zip', href: 'https://open.oregonstate.education/fluid/open/download?type=epub' },
            { rel: 'http://opds-spec.org/acquisition', type: 'application/pdf', href: 'https://open.oregonstate.education/fluid/open/download?type=pdf' },
          ],
        },
        {
          metadata: { title: 'Fluid Mechanics PDF Only', identifier: 'urn:pb:2', language: 'en' },
          links: [
            { rel: 'self', type: 'text/html', href: 'https://example.pressbooks.pub/pdfonly/' },
            { rel: 'http://opds-spec.org/acquisition', type: 'application/pdf', href: 'https://example.pressbooks.pub/pdfonly/open/download?type=pdf' },
          ],
        },
      ],
    }, 'fluid');
    expect(pb).toHaveLength(2);
    expect(pb[0].formats.epub).toContain('type=epub');
    expect(pb[0].formats.pdf).toBeUndefined();
    expect('pdf' in pb[0].formats).toBe(false);
    expect(pb[0].copyright.readableInApp).toBe(true);
    expect(pb[0].copyright.attributionUrl).toBe('https://open.oregonstate.education/fluid/');

    expect(pb[1].formats.pdf).toBeUndefined();
    expect(pb[1].formats.epub).toBeUndefined();
    expect(pb[1].copyright.readableInApp).toBe(false);
    expect(pb[1].copyright.attributionUrl).toBe('https://example.pressbooks.pub/pdfonly/');
  });

  it('searchPressbooks uses https://pressbooks.directory/opds and caches merged pages for 30 minutes', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const u = String(input);
      urls.push(u);
      return httpTextResponse(JSON.stringify({
        metadata: { title: 'Pressbooks' },
        publications: [{
          metadata: { title: 'Poetry is Everywhere ' + u, identifier: 'urn:pb:' + (u.includes('page=') ? u.split('page=')[1] : '1'), language: 'en' },
          links: [
            { rel: 'self', type: 'text/html', href: 'https://pb.example/book/' },
            { rel: 'http://opds-spec.org/acquisition', type: 'application/epub+zip', href: 'https://pb.example/book.epub' },
          ],
        }],
      }), 200, 'application/json');
    }));
    const first = await searchPressbooks({ query: 'poetry is everywhere' });
    expect(urls.some(u => u === 'https://pressbooks.directory/opds')).toBe(true);
    expect(first.length).toBeGreaterThan(0);
    expect(first.every(b => b.copyright.readableInApp && b.formats.epub && !b.formats.pdf)).toBe(true);
    const countAfterFirst = urls.length;
    await searchPressbooks({ query: 'poetry' });
    expect(urls.length).toBe(countAfterFirst); // served from memory cache
  });
});

describe('Daizhige catalog search, mirror fallback, and bookLoader integration', () => {
  const tree = {
    truncated: false,
    tree: [
      { path: 'README.md', type: 'blob' },
      { path: '现代作品/现代小说.md', type: 'blob' },
      { path: '儒藏/四书/中庸.md', type: 'blob' },
      { path: '儒藏/四书/論語.md', type: 'blob' },
      { path: '子藏/道家/道德經.md', type: 'blob' },
      ...Array.from({ length: 8 }, (_, i) => ({
        path: `集藏/小说/某小说/第${String(i + 1).padStart(3, '0')}回.md`,
        type: 'blob',
      })),
    ],
  };

  it('builds classical-only catalog, groups chapter-split books, and matches Simplified & Traditional queries', () => {
    const catalog = buildDaizhigeCatalog(tree);
    expect(catalog.some(i => i.title === 'README')).toBe(false);
    expect(catalog.some(i => i.title === '现代小说')).toBe(false);
    const grouped = catalog.find(i => i.key === '集藏/小说/某小说');
    expect(grouped?.paths).toHaveLength(8);
    const groupedBook = filterDaizhigeCatalog(catalog, '某小说')[0];
    expect(groupedBook.formats.md).toContain('raw.githubusercontent.com/daizhige-org/daizhigev20/data/');
    expect(groupedBook.copyright.readableInApp).toBe(true);
    expect(groupedBook.copyright.tier).toBe('public_domain');

    const zy = filterDaizhigeCatalog(catalog, '中庸')[0];
    expect(zy.title).toBe('中庸');
    expect(zy.id).toBe('daizhige:儒藏/四书/中庸.md');
    expect(zy.formats.md).toContain('raw.githubusercontent.com/daizhige-org/daizhigev20/data/');
    expect(zy.copyright.label).toBe('公版全文');

    expect(filterDaizhigeCatalog(catalog, '論語')[0].title).toBe('論語');
    expect(filterDaizhigeCatalog(catalog, '论语')[0].title).toBe('論語');
    expect(filterDaizhigeCatalog(catalog, '道德經')[0].title).toBe('道德經');
    expect(filterDaizhigeCatalog(catalog, '道德经')[0].title).toBe('道德經');
  });

  it('cleans YAML frontmatter + TOC and promotes chapter titles for clean Markdown chapters', () => {
    const md = [
      '---', 'title:', '  zh-hans: 论语', 'authors:', '  - name: 孔丘', '---',
      '论语', '',
      '　　学而第一  ', '　　为政第二  ', '　　八佾第三  ', '　　里仁第四  ', '',
      '　　学而第一', '',
      '　　子曰：“学而时习之，不亦说乎？”  ', '',
      '　　为政第二  ', '　　子曰：“为政以德，譬如北辰。”  ',
    ].join('\n');
    const clean = cleanDaizhigeMarkdown(md, '论语');
    expect(clean).not.toContain('zh-hans');
    expect(clean).not.toContain('孔丘');
    const chapters = parseMarkdownToChapters(clean, '论语');
    expect(chapters.map(c => c.title)).toEqual(['学而第一', '为政第二']);
    expect(chapters[0].plainText).toContain('学而时习之');
    expect(chapters[1].plainText).toContain('为政以德');
  });

  it('fetchDaizhigeMarkdown falls back from raw.githubusercontent.com to jsDelivr mirror', async () => {
    const urls: string[] = [];
    const md = '---\ntitle:\n  zh-hans: 中庸\n---\n\n中庸\n\n　　天命之谓性，率性之谓道，修道之谓教。';
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const u = String(input);
      urls.push(u);
      if (u.includes('raw.githubusercontent.com')) return httpTextResponse('Forbidden', 403);
      if (u.includes('cdn.jsdelivr.net')) return httpTextResponse(md, 200);
      throw new Error('unexpected host');
    }));
    const book = filterDaizhigeCatalog(buildDaizhigeCatalog(tree), '中庸')[0];
    const result = await fetchDaizhigeMarkdown(book);
    expect(urls.some(u => u.includes('raw.githubusercontent.com'))).toBe(true);
    expect(urls.some(u => u.includes('cdn.jsdelivr.net/gh/daizhige-org/daizhigev20@data/'))).toBe(true);
    expect(result).toContain('天命之谓性');
    expect(result).not.toContain('zh-hans');
  });

  it('searchDaizhige and loadBookContent parse 中庸 cleanly and use the temp cache', async () => {
    const md = '---\ntitle:\n  zh-hans: 中庸\n---\n\n中庸\n\n' +
      '　　天命之谓性，率性之谓道，修道之谓教。'.repeat(40) + '\n\n' +
      '　　君子中庸，小人反中庸。'.repeat(40);
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const u = String(input);
      if (u.includes('api.github.com/repos/daizhige-org/daizhigev20/git/trees/')) {
        return httpTextResponse(JSON.stringify(tree), 200, 'application/json');
      }
      if (u.includes('daizhige') || u.includes('%E4%B8%AD%E5%BA%B8')) {
        return httpTextResponse(md, 200);
      }
      throw new Error('unexpected request ' + u);
    }));

    const found = await searchDaizhige({ query: '中庸' });
    expect(found.length).toBeGreaterThan(0);
    expect(found[0].title).toBe('中庸');
    expect(found[0].formats.md).toBeTruthy();

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'folio-dzg-test-'));
    try {
      const first = await loadBookContent(found[0], tmpDir, undefined, {
        cacheSettings: { ttlDays: 7, maxSizeMb: 300, memoryOnly: false },
      });
      expect(first.source).toBe('daizhige');
      expect(first.format).toBe('chapters');
      expect(first.chapters.length).toBeGreaterThan(0);
      expect(first.chapters[0].plainText).toContain('天命之谓性');
      expect(first.chapters.map(c => c.plainText).join('')).not.toContain('zh-hans');
      expect(first.fromCache).toBe(false);

      const second = await loadBookContent(found[0], tmpDir, undefined, {
        cacheSettings: { ttlDays: 7, maxSizeMb: 300, memoryOnly: false },
      });
      expect(second.fromCache).toBe(true);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Chinese Poetry catalog, S/T poet/line search, and semantic chapter builder', () => {
  const fixtures: Record<string, unknown> = {
    '全唐诗/唐诗三百首.json': [
      { title: '靜夜思', author: '李白', paragraphs: ['床前明月光，疑是地上霜。', '舉頭望明月，低頭思故鄉。'] },
      { title: '望廬山瀑布', author: '李白', paragraphs: ['日照香爐生紫煙，遙看瀑布掛前川。'] },
      { title: '春望', author: '杜甫', paragraphs: ['國破山河在，城春草木深。'] },
    ],
    '宋词/宋词三百首.json': [
      { author: '苏轼', rhythmic: '水調歌頭', paragraphs: ['明月幾時有，把酒問青天。'] },
      { author: '李清照', rhythmic: '如夢令', paragraphs: ['常記溪亭日暮，沉醉不知歸路。'] },
    ],
    '诗经/shijing.json': [
      { title: '关雎', chapter: '国风', section: '周南', content: ['关关雎鸠，在河之洲。', '窈窕淑女，君子好逑。'] },
      { title: '葛覃', chapter: '国风', section: '周南', content: ['葛之覃兮，施于中谷。'] },
    ],
    '楚辞/chuci.json': [{ title: '离骚', section: '离骚', author: '屈原', content: ['路漫漫其修远兮，吾将上下而求索。'] }],
    '曹操诗集/caocao.json': [{ title: '短歌行', paragraphs: ['对酒当歌，人生几何？'] }],
    '纳兰性德/纳兰性德诗集.json': [{ title: '长相思', para: ['山一程，水一程。'], author: '纳兰性德' }],
    '水墨唐诗/shuimotangshi.json': [{ title: '山居秋暝', paragraphs: ['空山新雨后，天气晚来秋。'], author: '王维' }],
    '五代诗词/nantang/poetrys.json': [{ rhythmic: '虞美人', paragraphs: ['春花秋月何时了，往事知多少。'], author: '李煜' }],
  };

  function stubPoetryFetch() {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const u = String(input);
      urls.push(u);
      const decoded = decodeURIComponent(u);
      for (const [p, data] of Object.entries(fixtures)) {
        if (decoded.endsWith(p)) {
          return httpTextResponse(JSON.stringify(data), 200, 'application/json');
        }
      }
      return httpTextResponse('[]', 200, 'application/json');
    }));
    return urls;
  }

  it('normalizes diverse JSON schemas and builds semantic <section>/<h3>/<p> chapters', () => {
    const song = parsePoetryEntries(fixtures['宋词/宋词三百首.json']);
    expect(song.length).toBe(2);
    const songChapters = buildPoetryChapters(song, { id: 'chinese_poetry:song-300', title: '宋词三百首' });
    expect(songChapters.length).toBe(1);
    expect(songChapters[0].html).toContain('<section><h3>水調歌頭</h3>');
    expect(songChapters[0].html).toContain('<p>明月幾時有，把酒問青天。</p>');
    expect(songChapters[0].html).not.toContain('undefined');

    const shijing = parsePoetryEntries(fixtures['诗经/shijing.json']);
    const sjChapters = buildPoetryChapters(shijing, { id: 'chinese_poetry:shijing', title: '诗经' });
    expect(sjChapters).toHaveLength(1);
    expect(sjChapters[0].title).toBe('国风 · 周南');
    expect(sjChapters[0].html).toContain('<h3>关雎</h3>');
    expect(sjChapters[0].plainText).toContain('关关雎鸠');
    expect(sjChapters[0].wordCount).toBeGreaterThan(0);

    const singleObj = parsePoetryEntries({ chapter: '中庸', paragraphs: ['天命之谓性，率性之谓道。', '率性之谓道。'] });
    expect(singleObj).toHaveLength(1);
    const singleCh = buildPoetryChapters(singleObj, { id: 'b1', title: '中庸' });
    expect(singleCh[0].title).toBe('中庸');
    expect(singleCh[0].html).toContain('<section><p>天命之谓性，率性之谓道。</p>');

    const escaped = buildPoetryChapters([{ title: '<b>x</b>', author: 'a&b', lines: ['<script>bad()</script>'] }], { id: 't', title: 't' });
    expect(escaped[0].html).not.toContain('<script>');
    expect(escaped[0].html).toContain('&lt;b&gt;x&lt;/b&gt;');
  });

  it('searches by collection (唐诗 / 唐詩), poet (李白 / 杜甫 / 苏轼), and poem line in Simplified & Traditional', async () => {
    stubPoetryFetch();

    const tang = await searchChinesePoetry({ query: '唐诗' });
    expect(tang[0].title).toBe('唐诗三百首');
    expect(tang[0].source).toBe('chinese_poetry');
    expect(tang[0].copyright.readableInApp).toBe(true);

    const tangTrad = await searchChinesePoetry({ query: '唐詩' });
    expect(tangTrad.some(b => b.title === '唐诗三百首')).toBe(true);

    const libai = await searchChinesePoetry({ query: '李白' });
    const poetCard = libai.find(b => b.sourceId.startsWith('poet:'));
    expect(poetCard).toBeTruthy();
    expect(poetCard!.authors).toContain('李白');
    expect(poetCard!.copyright.readableInApp).toBe(true);
    expect(libai.some(b => b.title === '唐诗三百首')).toBe(true);

    const libaiChapters = await fetchPoetryChapters(poetCard!);
    expect(libaiChapters.length).toBeGreaterThan(0);
    const poetText = libaiChapters.map(c => c.plainText).join('\n');
    expect(poetText).toContain('床前明月光');
    expect(poetText).not.toContain('國破山河在');
    expect(libaiChapters[0].html).toContain('<section>');
    expect(libaiChapters[0].html).toContain('<h3>');

    const byLineSimp = await searchChinesePoetry({ query: '明月几时有' });
    expect(byLineSimp.some(b => b.title === '宋词三百首')).toBe(true);
    const byLineTrad = await searchChinesePoetry({ query: '關關雎鳩' });
    expect(byLineTrad.some(b => b.title === '诗经')).toBe(true);

    const suShi = await searchChinesePoetry({ query: '蘇軾' });
    expect(suShi.some(b => b.authors.includes('苏轼'))).toBe(true);

    const tangBook = tang.find(b => b.sourceId === 'tang-300')!;
    const tangChapters = await fetchPoetryChapters(tangBook);
    expect(tangChapters.map(c => c.plainText).join('')).toContain('床前明月光');
  });
});

describe('Free Programming Books Markdown parser & search', () => {
  const zhMd = [
    '# 免费的编程中文书籍索引', '', '## 目录', '* [Python](#python)', '* [Rust](#rust)', '',
    '## Python', '- [Python 入门指南](https://example.com/python-intro) - 张三', '- [A Byte of Python 中文版](https://example.com/byte-zh)',
    '- [![](badge.svg)](https://example.com/badge)',
    '', '## Rust', '* [Rust 程序设计语言](https://example.com/rust-book) - Rust 社区',
  ].join('\n');

  const enMd = [
    '## BY PROGRAMMING LANGUAGE', '### Python', '* [Automate the Boring Stuff](https://automatetheboringstuff.com) - Al Sweigart (HTML, PDF)',
    '### Rust', '* [Easy Rust](https://dhghomon.github.io/easy_rust/) - David McLeod (HTML)',
    '### Index', '* [Python](#python)',
  ].join('\n');

  it('parses headings and [Title](url) entries, skipping TOC anchor links and badges', () => {
    const books = parseFreeProgrammingBooksMarkdown(zhMd, { language: 'zh' });
    expect(books).toHaveLength(3);
    const py = books.find(b => b.title === 'Python 入门指南')!;
    expect(py.source).toBe('free_programming_books');
    expect(py.authors).toEqual(['张三']);
    expect(py.subjects).toEqual(['Python']);
    expect(py.formats).toEqual({});
    expect(py.copyright).toMatchObject({
      tier: 'open_access',
      readableInApp: false,
      label: '开源书目',
      attributionUrl: 'https://example.com/python-intro',
    });

    const en = parseFreeProgrammingBooksMarkdown(enMd, { language: 'en' });
    expect(en).toHaveLength(2);
    expect(en[0].subjects).toEqual(['Python']);
  });

  it('searches by keyword/language with 30-minute in-memory cache and mirror fallback', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const u = String(input);
      urls.push(u);
      if (u.includes('justjavac/free-programming-books-zh_CN') && u.includes('raw.githubusercontent.com')) {
        return httpTextResponse('Not Found', 404); // force mirror fallback for zh_CN raw
      }
      if (u.includes('justjavac/free-programming-books-zh_CN')) {
        return httpTextResponse(zhMd, 200, 'text/markdown');
      }
      if (u.includes('free-programming-books-langs.md')) {
        return httpTextResponse(enMd, 200, 'text/markdown');
      }
      return httpTextResponse(enMd, 200, 'text/markdown');
    }));

    const py = await searchFreeProgrammingBooks({ query: 'Python' });
    expect(py.length).toBeGreaterThan(0);
    expect(py.every(b => b.copyright.label === '开源书目' && !b.copyright.readableInApp)).toBe(true);
    const rust = await searchFreeProgrammingBooks({ query: 'Rust' });
    expect(rust.some(b => b.title.includes('Rust'))).toBe(true);

    const callsAfterLoad = urls.length;
    expect(urls.some(u => u.includes('cdn.jsdelivr.net') && u.includes('justjavac'))).toBe(true);
    await searchFreeProgrammingBooks({ query: '算法' });
    expect(urls.length).toBe(callsAfterLoad); // 30 min cache hit

    expect(filterFreeProgrammingBooks(py, '不存在的书名xyz')).toEqual([]);
  });
});

describe('Source health check engine', () => {
  it('is wired into IPC channels, SOURCE_META, and ONLINE_SEARCH_SOURCES consistently', () => {
    expect(IPC_CHANNELS.SOURCES_HEALTH_CHECK).toBeTruthy();
    for (const s of ['daizhige', 'chinese_poetry', 'free_programming_books'] as const) {
      expect(ONLINE_SEARCH_SOURCES).toContain(s);
      expect(SOURCE_META[s]).toBeTruthy();
      expect(SOURCE_TIMEOUT_MS[s]).toBeGreaterThan(0);
    }
    expect(SOURCE_META.daizhige.category).toBe('chinese');
    expect(SOURCE_META.chinese_poetry.category).toBe('chinese');
    expect(SOURCE_META.free_programming_books.category).toBe('academic');
    expect(SOURCE_META.standard_ebooks).toBeTruthy();
    expect(SOURCE_META.pressbooks).toBeTruthy();
    expect(SOURCE_TIMEOUT_MS.loc).toBeGreaterThanOrEqual(11000);
  });

  it('marks a 2xx probe taking >4500ms as slow with exact latencyMs', async () => {
    const t0 = 1_000_000;
    vi.spyOn(Date, 'now').mockReturnValueOnce(t0).mockReturnValue(t0 + 5000);
    vi.stubGlobal('fetch', vi.fn(async () => httpTextResponse('{"items":[]}', 200, 'application/json')));
    const results = await checkSourceHealth({ sources: ['openstax'] });
    expect(results).toHaveLength(1);
    expect(results[0].state).toBe('slow');
    expect(results[0].latencyMs).toBe(5000);
    expect(results[0].label).toBe(SOURCE_META.openstax.nameZh);
    expect(results[0].message).toContain('4.5');
  });

  it('returns ok, limited (401/403/429), and error states with valid latencyMs and Chinese messages, never throwing', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const u = String(input);
      if (u.includes('doabooks.org')) return httpTextResponse('Forbidden', 403);
      if (u.includes('googleapis.com')) return httpTextResponse('Too Many', 429);
      if (u.includes('standardebooks.org')) return httpTextResponse('Unauthorized', 401);
      if (u.includes('pressbooks.directory')) throw new TypeError('socket hang up');
      return httpTextResponse('ok', 200);
    }));

    const results = await checkSourceHealth({
      sources: ['gutenberg', 'doab', 'google_books', 'standard_ebooks', 'pressbooks', 'local'],
    });
    const bySource = (s: string) => results.find(r => r.source === s)!;
    expect(bySource('gutenberg').state).toBe('ok');
    expect(bySource('doab').state).toBe('limited');
    expect(bySource('doab').message).toContain('403');
    expect(bySource('google_books').state).toBe('limited');
    expect(bySource('google_books').message).toContain('API Key');
    expect(bySource('standard_ebooks').state).toBe('limited');
    expect(bySource('pressbooks').state).toBe('error');

    for (const r of results) {
      expect(Number.isFinite(r.latencyMs)).toBe(true);
      expect(r.latencyMs).toBeGreaterThanOrEqual(0);
      expect(r.message.length).toBeGreaterThan(0);
      expect(Number.isNaN(Date.parse(r.checkedAt))).toBe(false);
    }
    expect(bySource('local').state).toBe('ok');
  });

  it('probes enabled custom OPDS feeds and disabled feeds are skipped', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      urls.push(String(input));
      return httpTextResponse('{}', 200, 'application/json');
    }));
    const results = await checkSourceHealth({
      sources: [],
      customOpdsFeeds: [
        { id: 'f1', name: '自建书源 A', url: 'https://feeds.example.com/opds', enabled: true },
        { id: 'f2', name: '已关闭书源', url: 'https://disabled.example.com/opds', enabled: false },
      ],
    });
    expect(results).toHaveLength(1);
    expect(results[0].label).toBe('自建书源 A');
    expect(results[0].source).toBe('opds');
    expect(results[0].state).toBe('ok');
    expect(urls).toEqual(['https://feeds.example.com/opds']);
  });
});

describe('多书源队列', () => {
  const customRuleSources = Array.from({ length: 30 }, (_, i) => ({
    id: 'synthetic-' + i, name: '样例' + i, baseUrl: 'https://example.org', enabled: true,
    search: { url: 'https://example.org/' + i + '?q={{query}}', list: '.item', title: 'a@text', bookUrl: 'a@href' },
    toc: { list: '.chap', title: '.name', url: 'a@href' }, content: { body: '.content' },
  }));

  it('最多并行十个请求，立即返回第一个命中并合并最后一批', async () => {
    let active = 0;
    let peak = 0;
    const fetch = vi.fn(async (url: string) => {
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, 2));
      active--;
      const name = new URL(url).pathname.slice(1);
      return new Response('<div class="item"><a href="/book/' + name + '">样例' + name + '</a></div>');
    });
    vi.stubGlobal('fetch', fetch);
    const events: SearchStreamEvent[] = [];
    await runFederatedSearch('pool', { query: '样例', sources: ['custom_rule'], customRuleSources }, e => events.push(e));
    expect(peak).toBe(10);
    expect(fetch).toHaveBeenCalledTimes(30);
    expect(events[0].merged).toHaveLength(1);
    expect(events.length).toBeLessThan(10);
    expect(events.at(-1)?.merged).toHaveLength(30);
    expect(events.filter(e => e.done)).toHaveLength(1);
  });

  it('总时限到达时中止请求、停止出队，只发送一次保留命中的结束事件', async () => {
    vi.useFakeTimers();
    const events: SearchStreamEvent[] = [];
    const signals: AbortSignal[] = [];
    const fetch = vi.fn((url: string, { signal }: RequestInit) => {
      if (new URL(url).pathname === '/0') {
        return Promise.resolve(new Response('<div class="item"><a href="/book">限时样例</a></div>'));
      }
      signals.push(signal!);
      return new Promise<Response>(() => {});
    });
    vi.stubGlobal('fetch', fetch);
    const work = runFederatedSearch('deadline', {
      query: '限时样例', timeoutMs: 8000, sources: ['custom_rule'], customRuleSources,
    }, e => events.push(e));
    try {
      await vi.advanceTimersByTimeAsync(15_999);
      expect(events.some(e => e.done)).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(21);
      await vi.advanceTimersByTimeAsync(1);
      expect(events.filter(e => e.done)).toHaveLength(1);
      expect(events.at(-1)?.merged.map(b => b.title)).toEqual(['限时样例']);
      expect(signals.every(signal => signal.aborted)).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(21);
      await work;
    } finally {
      cancelSearch('deadline');
      vi.useRealTimers();
    }
  });

  it('取消后排队的二十个书源不会启动', async () => {
    const fetch = vi.fn((_url: string, { signal }: RequestInit) => new Promise((_resolve, reject) => {
      signal!.addEventListener('abort', () => reject(signal!.reason), { once: true });
    }));
    vi.stubGlobal('fetch', fetch);
    const onEvent = vi.fn();
    const work = runFederatedSearch('stop-pool', { query: '取消', sources: ['custom_rule'], customRuleSources }, onEvent);
    expect(fetch).toHaveBeenCalledTimes(10);
    cancelSearch('stop-pool');
    await work;
    expect(fetch).toHaveBeenCalledTimes(10);
    expect(onEvent).not.toHaveBeenCalled();
  });
});
