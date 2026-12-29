import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseGutenbergOpds } from '../src/main/providers/gutenberg';
import { mapOpenLibraryDoc } from '../src/main/providers/openLibrary';
import { searchInternetArchive, resolveArchiveDownload } from '../src/main/providers/internetArchive';
import { cleanWikisourceHtml } from '../src/main/providers/wikisource';
import { parseArxivAtomXml } from '../src/main/providers/arxiv';
import { parseOpds12Xml, parseOpds20Json } from '../src/main/providers/opdsProvider';
import { parseStandardEbooksHtml, parseLocResponse } from '../src/main/providers/classicProviders';
import { parseShugePosts, filterCtextTitles } from '../src/main/providers/chineseProviders';
import {
  parseOpenStaxResponse,
  parseOpenTextbookLibraryResponse,
  parseGoogleBooksResponse,
} from '../src/main/providers/academicProviders';
import { dedupeAndRankBooks } from '../src/main/providers/registry';
import type { BookRecord } from '../src/shared/types';

afterEach(() => {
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

describe('OPDS 1.2 / 2.0 parsers', () => {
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

  it('parseShugePosts attaches readableInApp only for direct shuge.org PDFs and filterCtextTitles ranks matches', () => {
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
        content: { rendered: '<p>影像预览页</p>' },
      },
    ]);
    expect(shuge).toHaveLength(2);
    expect(shuge[0].copyright.readableInApp).toBe(true);
    expect(shuge[0].formats.pdf).toBe('https://files.shuge.org/dao.pdf');
    expect(shuge[1].copyright.readableInApp).toBe(false);

    const ctext = filterCtextTitles(
      { books: [{ title: '論語注疏', urn: 'ctp:lunyu-zs' }, { title: '論語', urn: 'ctp:analects' }] },
      '論語',
    );
    expect(ctext.map(b => b.title)).toEqual(['論語', '論語注疏']);
    expect(ctext[0].ctextUrn).toBe('ctp:analects');
    expect(ctext[0].copyright.readableInApp).toBe(true);
  });

  it('parseOpenStaxResponse, parseOpenTextbookLibraryResponse, and parseGoogleBooksResponse filter cleanly', () => {
    const openstax = parseOpenStaxResponse(
      { items: [{ title: 'Calculus Volume 1', slug: 'calculus-volume-1', book_subjects: [{ subject_name: 'Math' }] }] },
      'calculus',
    );
    expect(openstax).toHaveLength(1);
    expect(openstax[0].id).toBe('openstax:calculus-volume-1');

    const otl = parseOpenTextbookLibraryResponse({
      data: [{
        id: 55,
        title: 'Linear Algebra',
        contributors: [{ first_name: 'Jim', last_name: 'Hefferon' }],
        formats: [{ url: 'https://open.umn.edu/files/la.pdf' }],
        copyright_year: 2020,
      }],
    });
    expect(otl).toHaveLength(1);
    expect(otl[0].copyright.readableInApp).toBe(true);
    expect(otl[0].formats.pdf).toBe('https://open.umn.edu/files/la.pdf');

    const gbooks = parseGoogleBooksResponse({
      items: [
        { id: 'paid1', volumeInfo: { title: 'Paid Only' }, accessInfo: { publicDomain: false, viewability: 'PARTIAL' } },
        { id: 'pd1', volumeInfo: { title: 'Free Classic', infoLink: 'https://books.google.com/pd1' }, accessInfo: { publicDomain: true, viewability: 'ALL_PAGES' } },
      ],
    });
    expect(gbooks).toHaveLength(1);
    expect(gbooks[0].id).toBe('google_books:pd1');
    expect(gbooks[0].copyright.tier).toBe('public_domain');
  });
});