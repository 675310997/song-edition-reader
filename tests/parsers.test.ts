import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { parseEpubBuffer } from '../src/main/content/epubParser';
import {
  sanitizeBookHtml,
  parseHtmlToChapters,
  parsePlainTextToChapters,
  parseMarkdownToChapters,
  countWords,
  htmlToPlainText,
  chapterFromHtml,
  splitHtmlSectionByChapterHeadings,
  detectStartChapterIndex,
  cleanBookProseHtml,
} from '../src/main/content/htmlTextParser';
import { importLocalBookFile } from '../src/main/content/localImporter';
import { loadBookContent } from '../src/main/content/bookLoader';
import { getBundledBookContent, getBundledSampleBooks, isBundledPath } from '../src/shared/bundledBooks';

describe('离线示例书', () => {
  it('三本书都可用书号和路径读取，章节纯文本、字数与正文一致', async () => {
    const books = getBundledSampleBooks();
    expect(books.map(book => book.localPath)).toEqual(['bundled://hongloumeng', 'bundled://songci', 'bundled://walden']);
    for (const [i, book] of books.entries()) {
      expect(book.source).toBe('local');
      expect(isBundledPath(book.localPath)).toBe(true);
      expect(book.copyright).toMatchObject({ tier: 'local_user', readableInApp: true, label: '内置典藏' });
      const content = getBundledBookContent(book.id)!;
      expect(content).toMatchObject({ bookId: book.id, fromCache: true, startChapterIndex: 0, format: 'chapters' });
      expect(content.chapters).toHaveLength([3, 4, 3][i]);
      expect(content.chapters).toEqual(getBundledBookContent(book.localPath!)!.chapters);
      expect(content.totalWords).toBe(content.chapters.reduce((n, chapter) => n + chapter.wordCount, 0));
      for (const [index, chapter] of content.chapters.entries()) {
        expect(chapter.index).toBe(index);
        expect(chapter.html).toMatch(/^(?:<p>[^<]+<\/p>)+$/);
        expect(chapter.html).not.toMatch(/\[\d{1,3}\]/);
        expect(chapter.plainText).toBe(htmlToPlainText(chapter.html));
        expect(chapter.wordCount).toBe(countWords(chapter.plainText));
        expect(chapter.wordCount).toBeGreaterThan(250);
      }
      const loaded = await loadBookContent(book, '不可读取\0');
      expect(loaded.chapters).toEqual(content.chapters);
      expect(loaded.fromCache).toBe(true);
    }
    const songci = getBundledBookContent('bundled://songci')!;
    expect(songci.chapters.map(c => c.title.split(' · ')[0])).toEqual(['第一卷', '第一卷', '第二卷', '第二卷']);
    expect(songci.chapters[0].plainText).toContain('明月几时有');
    expect(getBundledBookContent('bundled://missing')).toBeNull();
    await expect(loadBookContent({ ...books[0], localPath: 'bundled://missing' }, '')).rejects.toThrow('未找到内置示例书内容');
  });

  it('修改返回的书目和章节不影响下次读取', () => {
    const [book] = getBundledSampleBooks();
    book.authors.length = 0;
    book.copyright.label = '';
    const content = getBundledBookContent(book.id)!;
    content.authors.push('其他作者');
    content.chapters[0].title = '';
    expect(getBundledSampleBooks()[0]).toMatchObject({ authors: ['曹雪芹'], copyright: { label: '内置典藏' } });
    expect(getBundledBookContent(book.id)!.chapters[0].title).toBe('第一回 甄士隐梦幻识通灵');
  });
});

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** Builds a valid in-memory EPUB: container.xml, OPF manifest+spine, NCX titles,
 *  two chapters (one with XSS payloads) and a relative image. */
async function buildEpubBuffer(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`);
  // Manifest deliberately lists ch2 before ch1: spine order must win.
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bid">urn:uuid:test-1234</dc:identifier>
    <dc:title>Test EPUB Book</dc:title>
    <dc:creator>Jane Tester</dc:creator>
    <dc:language>en</dc:language>
    <dc:description>A generated test book.</dc:description>
  </metadata>
  <manifest>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="pic" href="images/pic.png" media-type="image/png"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`);
  zip.file('OEBPS/toc.ncx', `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="n1"><navLabel><text>Chapter One</text></navLabel><content src="ch1.xhtml"/></navPoint>
    <navPoint id="n2"><navLabel><text>Chapter Two</text></navLabel><content src="ch2.xhtml"/></navPoint>
  </navMap>
</ncx>`);
  zip.file('OEBPS/ch1.xhtml', `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter One</title></head>
<body>
<h1>Chapter One</h1>
<p>Hello world, this is the first chapter.</p>
<script>alert('xss')</script>
<p onclick="evil()">Still safe text here.</p>
<img src="images/pic.png" alt="pic"/>
</body>
</html>`);
  zip.file('OEBPS/ch2.xhtml', `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter Two</title></head>
<body>
<h1>Chapter Two</h1>
<p>Second chapter content arrives here.</p>
</body>
</html>`);
  zip.file('OEBPS/images/pic.png', PNG_1PX);
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('parseEpubBuffer', () => {
  it('parses spine order, NCX chapter titles, word counts and embeds images as data URIs', async () => {
    const chapters = await parseEpubBuffer(await buildEpubBuffer());
    expect(chapters).toHaveLength(2);
    expect(chapters[0].title).toBe('Chapter One');
    expect(chapters[1].title).toBe('Chapter Two');
    expect(chapters.map(c => c.index)).toEqual([0, 1]);
    expect(chapters[0].id).toBe('chapter-0');
    expect(chapters[0].plainText).toContain('Hello world, this is the first chapter.');
    expect(chapters[1].plainText).toContain('Second chapter content arrives here.');
    for (const chapter of chapters) {
      expect(chapter.wordCount).toBeGreaterThan(0);
      expect(chapter.wordCount).toBe(countWords(chapter.plainText));
    }
    expect(chapters[0].html).toContain('src="data:image/png;base64,');
    expect(chapters[0].html).toContain(PNG_1PX.toString('base64'));
  });

  it('removes <script> XSS payloads and onclick attributes from chapter HTML', async () => {
    const [first] = await parseEpubBuffer(await buildEpubBuffer());
    expect(first.html).not.toContain('<script');
    expect(first.html).not.toContain('alert');
    expect(first.html).not.toContain('onclick');
    expect(first.html).not.toContain('evil()');
    expect(first.plainText).not.toContain('alert');
    expect(first.html).toContain('Still safe text here.');
  });

  it('rejects a zip without META-INF/container.xml', async () => {
    const zip = new JSZip();
    zip.file('hello.txt', 'not an epub');
    await expect(parseEpubBuffer(await zip.generateAsync({ type: 'nodebuffer' })))
      .rejects.toThrow('EPUB 缺少文件');
  });

  async function buildStitchedGutenbergEpub(parts: Array<{ name: string; body: string }>): Promise<Buffer> {
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file('META-INF/container.xml', `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`);
    const manifestItems = parts.map((p, i) => `<item id="p${i}" href="${p.name}" media-type="application/xhtml+xml"/>`).join('\n');
    const spineItems = parts.map((_, i) => `<itemref idref="p${i}"/>`).join('\n');
    zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Stitched</dc:title></metadata>
  <manifest>${manifestItems}</manifest>
  <spine>${spineItems}</spine>
</package>`);
    for (const part of parts) {
      zip.file(`OEBPS/${part.name}`, `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body>${part.body}</body></html>`);
    }
    return zip.generateAsync({ type: 'nodebuffer' });
  }

  it('stitches Walden-style multi-file Gutenberg EPUBs on editorial <h2> without duplicating Economy', async () => {
    const epub = await buildStitchedGutenbergEpub([
      {
        name: '205-h-0.htm.html',
        body: '<h2>Contents</h2><p><a href="#e">Economy</a></p><h2>Economy</h2><p>When I wrote the following pages I lived alone in the woods a mile from any neighbor in a house which I had built myself on the shore of Walden Pond in Concord Massachusetts and earned my living by the labor of my hands only.</p>',
      },
      {
        name: '205-h-1.htm.html',
        body: '<p>Continuation of Economy across a Gutenberg split boundary with many additional reflections on shelter and simplicity.</p><h2>Where I Lived, and What I Lived For</h2><p>At a certain season of our life we are accustomed to consider every spot as the possible site of a house.</p><h2>THE FULL PROJECT GUTENBERG LICENSE</h2><p>License text to drop.</p>',
      },
    ]);
    const chapters = await parseEpubBuffer(epub);
    expect(chapters.map(c => c.title)).toEqual(['Economy', 'Where I Lived, and What I Lived For']);
    expect(chapters[0].plainText).toContain('Continuation of Economy');
    expect(chapters.map(c => c.plainText).join(' ')).not.toContain('License text to drop');
    expect(detectStartChapterIndex(chapters, 'Walden')).toBe(0);
  });

  it('stitches Gatsby-style multi-file Gutenberg EPUBs with bare Roman numerals I..IX', async () => {
    const mkChap = (num: string) =>
      `<h2>${num}</h2><p>${Array.from({ length: 45 }, () => 'prose').join(' ')} section ${num}.</p>`;
    const epub = await buildStitchedGutenbergEpub([
      { name: '64317-h-0.htm.html', body: '<h1>The Great Gatsby</h1>' + mkChap('I') + mkChap('II') + mkChap('III') + mkChap('IV') },
      { name: '64317-h-1.htm.html', body: mkChap('V') + mkChap('VI') + mkChap('VII') + mkChap('VIII') + mkChap('IX') },
    ]);
    const chapters = await parseEpubBuffer(epub);
    expect(chapters.map(c => c.title)).toEqual(['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX']);
    expect(detectStartChapterIndex(chapters, 'The Great Gatsby')).toBe(0);
  });

  it('merges short ACT I divider into ACT I · SCENE I and skips Hamlet title/cast front matter', async () => {
    const actProse = Array.from({ length: 45 }, () => 'Elsinore').join(' ');
    const epub = await buildStitchedGutenbergEpub([
      {
        name: '1524-h-0.htm.html',
        body: '<h2>THE TRAGEDY OF HAMLET</h2><p>By William Shakespeare</p><h2>ACT I</h2><h3>SCENE I. Elsinore. A platform before the Castle.</h3><p>' + actProse + '</p>',
      },
      {
        name: '1524-h-1.htm.html',
        body: '<h3>SCENE II. A Room of State in the Castle.</h3><p>' + actProse + '</p>',
      },
    ]);
    const chapters = await parseEpubBuffer(epub);
    expect(chapters.map(c => c.title)).toEqual([
      'ACT I · SCENE I. Elsinore. A platform before the Castle.',
      'SCENE II. A Room of State in the Castle.',
    ]);
    expect(detectStartChapterIndex(chapters, 'Hamlet')).toBe(0);
  });
});

describe('sanitizeBookHtml', () => {
  it('strips scripts, styles, iframes and event handlers', () => {
    const clean = sanitizeBookHtml(
      '<p onclick="x()">hi</p><script>bad()</script><style>a{}</style><iframe src="x"></iframe>',
    );
    expect(clean).toBe('<p>hi</p>');
  });

  it('neutralizes javascript: links but keeps https links and data-URI images', () => {
    expect(sanitizeBookHtml('<a href="javascript:alert(1)">x</a>')).toBe('<a>x</a>');
    expect(sanitizeBookHtml('<a href="https://example.com">x</a>')).toBe('<a href="https://example.com">x</a>');
    const dataUri = 'data:image/png;base64,' + PNG_1PX.toString('base64');
    expect(sanitizeBookHtml(`<img src="${dataUri}">`)).toBe(`<img src="${dataUri}">`);
    expect(sanitizeBookHtml('<img src="https://example.com/a.png">')).toBe('');
  });

  it('removes Gutenberg #pg-header / #pg-footer blocks', () => {
    const clean = sanitizeBookHtml(
      '<div id="pg-header">Project Gutenberg header</div><p>Body</p><div id="pg-footer">footer</div>',
    );
    expect(clean).toBe('<p>Body</p>');
  });

  it('strips everything outside *** START/END OF THE PROJECT GUTENBERG EBOOK *** markers', () => {
    const clean = sanitizeBookHtml(
      'Title: Test\n*** START OF THE PROJECT GUTENBERG EBOOK TEST ***\n<p>Body</p>\n*** END OF THE PROJECT GUTENBERG EBOOK TEST ***\nFooter junk',
    );
    expect(clean.trim()).toBe('<p>Body</p>');
    expect(clean).not.toContain('Footer junk');
    expect(clean).not.toContain('Title: Test');
  });
});

describe('parseHtmlToChapters', () => {
  it('splits English chapters on h1/h2 headings', () => {
    const chapters = parseHtmlToChapters(
      '<h1>Chapter 1</h1><p>First chapter text.</p><h1>Chapter 2</h1><p>Second chapter text.</p>',
    );
    expect(chapters.map(c => c.title)).toEqual(['Chapter 1', 'Chapter 2']);
    expect(chapters[0].plainText).toContain('First chapter text.');
    expect(chapters[1].plainText).toContain('Second chapter text.');
    expect(chapters[0].wordCount).toBeGreaterThan(0);
  });

  it('splits Chinese chapters on 第一回 / 第一章 paragraph headings', () => {
    const chapters = parseHtmlToChapters(
      '<p>第一回 甄士隱夢幻識通靈</p><p>此開卷第一回也。</p><p>第二回 賈夫人仙逝揚州城</p><p>雨村聽了。</p>',
    );
    expect(chapters.map(c => c.title)).toEqual(['第一回 甄士隱夢幻識通靈', '第二回 賈夫人仙逝揚州城']);
    const single = parseHtmlToChapters('<p>第一章 起源</p><p>故事從這裡開始。</p>');
    expect(single).toHaveLength(1);
    expect(single[0].title).toBe('第一章 起源');
  });

  it('strips XSS from chapter output and uses the fallback title', () => {
    const chapters = parseHtmlToChapters(
      '<h1>Chapter 1</h1><p onclick="evil()">Text</p><script>alert(1)</script>',
    );
    expect(chapters[0].html).not.toContain('<script');
    expect(chapters[0].html).not.toContain('onclick');
    const plain = parseHtmlToChapters('<p>Just some text without headings.</p>', '自定义标题');
    expect(plain).toHaveLength(1);
    expect(plain[0].title).toBe('自定义标题');
  });
});

describe('splitHtmlSectionByChapterHeadings', () => {
  it('splits a multi-chapter Gutenberg HTML blob and trims leading <hr> rules', () => {
    const raw = [
      '<hr class="chap">',
      '<h2>CHAPTER I.</h2>',
      '<hr>',
      '<p>Alpha chapter prose begins here.</p>',
      '<hr class="chap">',
      '<h2>CHAPTER II.</h2>',
      '<hr>',
      '<p>Beta chapter prose begins here.</p>',
    ].join('\n');
    const sections = splitHtmlSectionByChapterHeadings(sanitizeBookHtml(raw), 'Fallback');
    expect(sections.map(s => s.title)).toEqual(['CHAPTER I.', 'CHAPTER II.']);
    for (const section of sections) {
      // Leading <hr> before the heading and immediately after it must be trimmed.
      expect(section.html.startsWith('<h2>')).toBe(true);
      expect(section.html).not.toContain('</h2><hr>');
      expect(section.html).not.toMatch(/<hr>\s*<h2>/);
    }
    expect(htmlToPlainText(sections[0].html)).toContain('Alpha chapter prose');
    expect(htmlToPlainText(sections[0].html)).not.toContain('Beta chapter prose');
    expect(htmlToPlainText(sections[1].html)).toContain('Beta chapter prose');
    expect(htmlToPlainText(sections[1].html)).not.toContain('Alpha chapter prose');
  });

  it('keeps substantial prelude prose as a fallback-titled leading section', () => {
    const prelude = '<p>It is a truth universally acknowledged, that a single man in possession of a good fortune, '
      + 'must be in want of a wife. However little known the feelings or views of such a man may be on his first '
      + 'entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families.</p>';
    const raw = prelude + '<h2>CHAPTER I.</h2><p>Alpha.</p><h2>CHAPTER II.</h2><p>Beta.</p>';
    const sections = splitHtmlSectionByChapterHeadings(sanitizeBookHtml(raw), 'Front Matter');
    expect(sections.map(s => s.title)).toEqual(['Front Matter', 'CHAPTER I.', 'CHAPTER II.']);
    expect(htmlToPlainText(sections[0].html)).toContain('truth universally acknowledged');
  });

  it('splits Chinese 第X回 and 第X章 headings', () => {
    const hui = splitHtmlSectionByChapterHeadings(
      sanitizeBookHtml('<h2>第一回 甄士隱夢幻識通靈</h2><p>此開卷第一回也。</p><h2>第二回 賈夫人仙逝揚州城</h2><p>雨村聽了。</p>'),
      '正文',
    );
    expect(hui.map(s => s.title)).toEqual(['第一回 甄士隱夢幻識通靈', '第二回 賈夫人仙逝揚州城']);
    expect(htmlToPlainText(hui[0].html)).toContain('此開卷第一回也。');
    const zhang = splitHtmlSectionByChapterHeadings(
      sanitizeBookHtml('<h2>第一章 起源</h2><p>故事從這裡開始。</p><h2>第二章 轉折</h2><p>風雲突變。</p>'),
      '正文',
    );
    expect(zhang.map(s => s.title)).toEqual(['第一章 起源', '第二章 轉折']);
  });

  it('splits classical 一章/始計第一 headings and bare Roman chapter headings', () => {
    const ddj = splitHtmlSectionByChapterHeadings(
      sanitizeBookHtml('<h3>一章</h3><p>道可道，非常道。</p><h3>二章</h3><p>天下皆知美之為美。</p>'),
      '道德經',
    );
    expect(ddj.map(s => s.title)).toEqual(['一章', '二章']);

    const sunzi = splitHtmlSectionByChapterHeadings(
      sanitizeBookHtml('<h2>始計第一</h2><p>兵者，國之大事。</p><h2>作戰第二</h2><p>凡用兵之法。</p>'),
      '孫子兵法',
    );
    expect(sunzi.map(s => s.title)).toEqual(['始計第一', '作戰第二']);

    const gatsby = splitHtmlSectionByChapterHeadings(
      sanitizeBookHtml('<h2>I.</h2><p>In my younger years.</p><h2>II.</h2><p>About half way.</p>'),
      'Gatsby',
    );
    expect(gatsby.map(s => s.title)).toEqual(['I.', 'II.']);
  });

  it('passes sections with fewer than two matching chapter headings through unchanged', () => {
    const single = '<h2>CHAPTER I.</h2><p>Only one real chapter heading.</p>';
    expect(splitHtmlSectionByChapterHeadings(single, 'Fallback')).toEqual([{ title: 'Fallback', html: single }]);
    // Two headings but only one matches the chapter marker -> still a passthrough.
    const nonMatching = '<h2>Introduction</h2><p>Intro.</p><h2>CHAPTER I.</h2><p>Body.</p>';
    expect(splitHtmlSectionByChapterHeadings(nonMatching, 'Fallback')).toEqual([{ title: 'Fallback', html: nonMatching }]);
    const proseOnly = '<p>No headings at all.</p>';
    expect(splitHtmlSectionByChapterHeadings(proseOnly, 'Fallback')).toEqual([{ title: 'Fallback', html: proseOnly }]);
  });
});

describe('detectStartChapterIndex', () => {
  const EN_PROSE = 'It is a truth universally acknowledged, that a single man in possession of a good fortune, '
    + 'must be in want of a wife. However little known the feelings or views of such a man may be on his first '
    + 'entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is '
    + 'considered the rightful property of some one or other of their daughters.';
  const ZH_PROSE = '子曰：「學而時習之，不亦說乎？有朋自遠方來，不亦樂乎？人不知而不慍，不亦君子乎？」'
    + '曾子曰：「吾日三省吾身：為人謀而不忠乎？與朋友交而不信乎？傳不習乎？」';
  // A TOC wall made almost entirely of links: anchor text is stripped before counting words.
  const TOC_WALL = '<p>' + Array.from({ length: 12 }, (_, i) =>
    `<a href="https://example.com/chapter-${i + 1}">Chapter ${i + 1}: A Very Long Chapter Title That Goes On</a>`,
  ).join('<br>') + '</p>';
  const chapter = (title: string, html: string, index: number) => chapterFromHtml(title, html, index);

  it('skips front matter and link-heavy TOC walls to find the real Chapter I', () => {
    const chapters = [
      chapter('List of Illustrations', '<p>Illustration one. Illustration two.</p>', 0),
      chapter('Preface', '<p>' + EN_PROSE + '</p>', 1),
      chapter('Contents', TOC_WALL, 2),
      chapter('Colophon', '<p>Printed by someone somewhere.</p>', 3),
      chapter('Chapter I', TOC_WALL, 4),
      chapter('Chapter I', '<p>' + EN_PROSE + '</p>', 5),
      chapter('Chapter II', '<p>Second chapter prose.</p>', 6),
    ];
    expect(detectStartChapterIndex(chapters)).toBe(5);
  });

  it('skips Chinese front matter and returns the 第一回 index', () => {
    const chapters = [
      chapter('序言', '<p>' + ZH_PROSE + '</p>', 0),
      chapter('目錄', TOC_WALL, 1),
      chapter('第一回 甄士隱夢幻識通靈', '<p>' + ZH_PROSE + '</p>', 2),
      chapter('第二回 賈夫人仙逝揚州城', '<p>雨村聽了。</p>', 3),
    ];
    expect(detectStartChapterIndex(chapters)).toBe(2);
  });

  it('returns 0 when the book opens straight on substantive prose or Chapter 1', () => {
    expect(detectStartChapterIndex([chapter('開卷', '<p>' + ZH_PROSE + '</p>', 0)])).toBe(0);
    expect(detectStartChapterIndex([
      chapter('Chapter 1', '<p>' + EN_PROSE + '</p>', 0),
      chapter('Chapter 2', '<p>More prose here.</p>', 1),
    ])).toBe(0);
  });

  it('skips title page and empty ACT I divider to start at SCENE I', () => {
    const chapters = [
      chapter('Hamlet', '<p>' + EN_PROSE + '</p>', 0),
      chapter('ACT I', '<p>ACT I</p>', 1),
      chapter('SCENE I. Elsinore.', '<p>' + EN_PROSE + '</p>', 2),
    ];
    expect(detectStartChapterIndex(chapters, 'Hamlet')).toBe(2);
  });

  it('matches Simplified chapter title against Traditional bookTitle (variant=zh-hans)', () => {
    const zhProse = '道可道，非常道，名可名，非常名。无名天地之始，有名万物之母。故常无欲，以观其妙；常有欲，以观其徼。此两者同出而异名。';
    const chapters = [
      chapter('道德经 (王弼本)', '<p>' + zhProse + '</p>', 0),
      chapter('一章', '<p>' + zhProse + '</p>', 1),
    ];
    expect(detectStartChapterIndex(chapters, '道德經 (王弼本)')).toBe(1);
  });

  it('falls back to 0 when no chapter qualifies', () => {
    expect(detectStartChapterIndex([chapter('Preface', '<p>Short.</p>', 0)])).toBe(0);
    expect(detectStartChapterIndex([])).toBe(0);
  });
});

describe('parsePlainTextToChapters', () => {
  it('strips Gutenberg header/footer and splits English Chapter N lines', () => {
    const text = [
      'Title: Test Book',
      '*** START OF THE PROJECT GUTENBERG EBOOK TEST BOOK ***',
      'Chapter 1',
      'First chapter line.',
      'Chapter 2',
      'Second chapter line.',
      '*** END OF THE PROJECT GUTENBERG EBOOK TEST BOOK ***',
      'Footer junk',
    ].join('\n');
    const chapters = parsePlainTextToChapters(text);
    expect(chapters.map(c => c.title)).toEqual(['Chapter 1', 'Chapter 2']);
    expect(chapters[0].plainText).toContain('First chapter line.');
    const all = chapters.map(c => c.plainText).join('\n');
    expect(all).not.toContain('Footer junk');
    expect(all).not.toContain('Title: Test Book');
  });

  it('splits Chinese 第X回 lines', () => {
    const chapters = parsePlainTextToChapters('第一回 標題\n正文內容。\n第二回 標題二\n更多內容。');
    expect(chapters.map(c => c.title)).toEqual(['第一回 標題', '第二回 標題二']);
    expect(chapters[0].plainText).toContain('正文內容。');
  });
});

describe('parseMarkdownToChapters', () => {
  const md = [
    '# Book Title',
    '',
    'Intro paragraph with **bold** and *em*.',
    '',
    '## Section One',
    '',
    '- item one',
    '- item two',
    '',
    '1. first',
    '2. second',
    '',
    '> A quote line',
    '',
    '[Link](https://example.com)',
    '',
    '<script>alert(1)</script>',
  ].join('\n');

  it('splits chapters on headings and renders lists, quotes, links and emphasis', () => {
    const chapters = parseMarkdownToChapters(md);
    expect(chapters.map(c => c.title)).toEqual(['Book Title', 'Section One']);
    expect(chapters[0].html).toContain('<strong>bold</strong>');
    expect(chapters[0].html).toContain('<em>em</em>');
    expect(chapters[1].html).toContain('<ul><li>item one</li><li>item two</li></ul>');
    expect(chapters[1].html).toContain('<ol><li>first</li><li>second</li></ol>');
    expect(chapters[1].html).toContain('<blockquote>A quote line</blockquote>');
    expect(chapters[1].html).toContain('<a href="https://example.com">Link</a>');
  });

  it('escapes raw HTML so script payloads never become live tags', () => {
    const chapters = parseMarkdownToChapters(md);
    for (const chapter of chapters) {
      expect(chapter.html).not.toContain('<script');
      expect(chapter.html).not.toContain('onclick');
    }
    expect(chapters[1].html).toContain('&lt;script&gt;');
    expect(chapters[1].plainText).toContain('<script>alert(1)</script>');
  });
});

describe('cleanBookProseHtml', () => {
  it('removes empty <p> elements (whitespace, &nbsp;, <br>) and collapses consecutive empties', () => {
    const input = '<p>第一段正文。</p><p></p><p>   </p><p>&nbsp;</p><p><br></p><p> \n <br> </p><p>第二段正文。</p>';
    const out = cleanBookProseHtml(input);
    expect(out).toBe('<p>第一段正文。</p><p>第二段正文。</p>');
    expect(cleanBookProseHtml(out)).toBe(out);
  });

  it('splits prose <p> on double <br> runs and collapses 3+ <br> runs to 2', () => {
    const split = cleanBookProseHtml('<p>上半段完整的一句话。</p><p>第一部分。<br><br>第二部分完整。</p>');
    expect(split).toBe('<p>上半段完整的一句话。</p><p>第一部分。</p><p>第二部分完整。</p>');
    const topBr = cleanBookProseHtml('<p>正文。</p><br><br><br><br><p>下一段。</p>');
    expect(topBr).not.toMatch(/<br\s*\/?>(?:\s*)<br\s*\/?>(?:\s*)<br\s*\/?>/i);
    expect(htmlToPlainText(topBr)).toContain('正文。');
    expect(htmlToPlainText(topBr)).toContain('下一段。');
    const bqBr = cleanBookProseHtml('<blockquote>诗行甲<br><br><br>诗行乙</blockquote>');
    expect(bqBr).toBe('<blockquote>诗行甲<br><br>诗行乙</blockquote>');
  });

  it('清除短数字脚注，保留文字注解、年份、独立数字和预格式化文本，重复清理结果相同', () => {
    const raw = '<p>句末。[1]word.[2]词牌[12][999]<sup>[2]</sup><sup><a href="#n">[3]</a></sup>' +
      '<sup class="reference"><a href="#n">1</a></sup><a>[12]</a>原文[注][案]于[1854]年[2024]。</p>' +
      '<p>[1] 选择项 <a href="https://example.org/o[1]">原文</a><sup>[1234]</sup></p><pre>code[1]</pre>';
    const cleaned = cleanBookProseHtml(raw);
    expect(cleaned).toBe('<p>句末。word.词牌原文[注][案]于[1854]年[2024]。</p>' +
      '<p>[1] 选择项 <a href="https://example.org/o[1]">原文</a><sup>[1234]</sup></p><pre>code[1]</pre>');
    expect(cleanBookProseHtml(cleaned)).toBe(cleaned);
    expect(cleanBookProseHtml('<p>断行的中文\n[12]下一句。</p>')).toBe('<p>断行的中文下一句。</p>');
  });

  it('strips [编辑]/[edit] markers and standalone back-link anchors plus MediaWiki crumbs', () => {
    const input = [
      '<h2>论语</h2><span>[</span>编辑<span>]</span>',
      '<p>学而时习之，不亦说乎？<a href="#cite_note-1">[1]</a><sup><a href="#cite_ref-1">↩︎</a></sup></p>',
      '<p><a href="#top">↑</a></p>',
      '<p>[编辑] 有朋自远方来，不亦乐乎？ [edit]</p>',
      '<p>__NOTOC__ [[Category:论语]]君子坦荡荡。</p>',
    ].join('');
    const out = cleanBookProseHtml(input);
    expect(out).not.toContain('编辑');
    expect(out).not.toContain('edit');
    expect(out).not.toContain('↑');
    expect(out).not.toContain('↩');
    expect(out).not.toContain('NOTOC');
    expect(out).not.toContain('Category:');
    expect(out).toContain('学而时习之，不亦说乎？');
    expect(out).toContain('有朋自远方来，不亦乐乎？');
    expect(out).toContain('君子坦荡荡。');
  });

  it('merges hard-wrapped mid-sentence prose lines without merging intentional breaks', () => {
    const zh = cleanBookProseHtml('<p>这是一个被硬换行拆开的句子，\n后半句在这里继续并结束。<br>紧接着的另一句跨行<br>合并到同一段落里。</p>');
    expect(zh).toBe('<p>这是一个被硬换行拆开的句子，后半句在这里继续并结束。<br>紧接着的另一句跨行合并到同一段落里。</p>');
    const en = cleanBookProseHtml('<p>The quick brown fox jumps over\n the lazy dog without stopping here.</p>');
    expect(en).toBe('<p>The quick brown fox jumps over the lazy dog without stopping here.</p>');
    expect(en).not.toContain('\n');
  });

  it('preserves poetry/verse line breaks and <pre>/<blockquote>/<li> lineation', () => {
    const poem = cleanBookProseHtml('<p>床前明月光，\n疑是地上霜。<br>举头望明月，\n低头思故乡。</p>');
    expect(poem).toBe('<p>床前明月光，<br>疑是地上霜。<br>举头望明月，<br>低头思故乡。</p>');
    const couplet = cleanBookProseHtml('<p>海内存知己<br>天涯若比邻</p>');
    expect(couplet).toBe('<p>海内存知己<br>天涯若比邻</p>');
    const shijing = cleanBookProseHtml('<p>关关雎鸠\n在河之洲\n窈窕淑女\n君子好逑</p>');
    expect(shijing).toBe('<p>关关雎鸠<br>在河之洲<br>窈窕淑女<br>君子好逑</p>');
    const pre = '<pre><code>line one\n  line two\n\nline four</code></pre>';
    expect(cleanBookProseHtml(pre)).toBe(pre);
    expect(cleanBookProseHtml('<blockquote><p>引文第一行<br>引文第二行</p></blockquote>')).toBe('<blockquote><p>引文第一行<br>引文第二行</p></blockquote>');
    expect(cleanBookProseHtml('<ul><li>列表第一行\n列表第二行</li></ul>')).toBe('<ul><li>列表第一行\n列表第二行</li></ul>');
  });

  it('wraps loose top-level text runs into <p> while keeping headings and inline markup intact', () => {
    const input = '开篇散句带有<strong>加粗</strong>文字<h2>第二章</h2>第二章第一段正文。\n换行延续内容。';
    const out = cleanBookProseHtml(input);
    expect(out).toBe('<p>开篇散句带有<strong>加粗</strong>文字</p><h2>第二章</h2><p>第二章第一段正文。换行延续内容。</p>');
    expect(cleanBookProseHtml('<div>散落的文字段落</div>')).toBe('<div><p>散落的文字段落</p></div>');
    expect(cleanBookProseHtml('   \n  ')).toBe('');
  });

  it('is applied inside chapterFromHtml after trimLeadingRules and stays idempotent', () => {
    const raw = '<hr><h2>第一章 测试</h2><hr><p></p><p>这是一个被硬换行打断的长句子，\n后半句内容接着在这里写完。</p><p>&nbsp;</p>散落结尾文字';
    const chapter = chapterFromHtml('第一章 测试', raw, 0);
    expect(chapter.html.startsWith('<h2>第一章 测试</h2>')).toBe(true);
    expect(chapter.html).toBe('<h2>第一章 测试</h2><p>这是一个被硬换行打断的长句子，后半句内容接着在这里写完。</p><p>散落结尾文字</p>');
    expect(chapter.wordCount).toBe(countWords(chapter.plainText));
    expect(cleanBookProseHtml(chapter.html)).toBe(chapter.html);
  });
});

describe('importLocalBookFile', () => {
  let tempDir: string;
  let booksDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'folio-import-'));
    booksDir = path.join(tempDir, 'books');
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('imports a .txt file, copying it inside booksDir', async () => {
    const src = path.join(tempDir, 'My_Book.txt');
    writeFileSync(src, 'Chapter 1\nHello from a text book.', 'utf8');
    const record = await importLocalBookFile(src, booksDir);
    expect(record.id).toMatch(/^local:[0-9a-f]{16}$/);
    expect(record.source).toBe('local');
    expect(record.title).toBe('My Book');
    expect(record.copyright.tier).toBe('local_user');
    expect(record.copyright.readableInApp).toBe(true);
    expect(record.formats.txt).toBe(record.localPath);
    expect(record.localPath).toBeDefined();
    expect(path.resolve(record.localPath!).startsWith(path.resolve(booksDir))).toBe(true);
    expect(existsSync(record.localPath!)).toBe(true);
    expect(readFileSync(record.localPath!, 'utf8')).toBe('Chapter 1\nHello from a text book.');
  });

  it('打开缓存中的本地书时使用最新书名和作者', async () => {
    const src = path.join(tempDir, 'original.txt');
    writeFileSync(src, '第一章 开篇\n\n这是一本本地书。', 'utf8');
    const record = await importLocalBookFile(src, booksDir);
    const first = await loadBookContent(record, booksDir);
    const updated = await loadBookContent({ ...record, title: '新书名', authors: ['新作者'] }, booksDir);
    expect(updated).toMatchObject({ fromCache: true, title: '新书名', authors: ['新作者'], chapters: first.chapters });
  });

  it('imports a .md file with md format', async () => {
    const src = path.join(tempDir, 'notes.md');
    writeFileSync(src, '# Heading\n\nSome markdown.', 'utf8');
    const record = await importLocalBookFile(src, booksDir);
    expect(record.title).toBe('notes');
    expect(record.formats.md).toBe(record.localPath);
    expect(existsSync(record.localPath!)).toBe(true);
  });

  it('imports a generated .epub and extracts OPF metadata', async () => {
    const src = path.join(tempDir, 'generated.epub');
    writeFileSync(src, await buildEpubBuffer());
    const record = await importLocalBookFile(src, booksDir);
    expect(record.title).toBe('Test EPUB Book');
    expect(record.authors).toEqual(['Jane Tester']);
    expect(record.language).toBe('en');
    expect(record.description).toBe('A generated test book.');
    expect(record.formats.epub).toBe(record.localPath);
    expect(existsSync(record.localPath!)).toBe(true);
  });

  it('rejects unsupported extensions and missing files', async () => {
    const exe = path.join(tempDir, 'evil.exe');
    writeFileSync(exe, 'MZ');
    await expect(importLocalBookFile(exe, booksDir)).rejects.toThrow(/Unsupported book format/);
    await expect(importLocalBookFile(path.join(tempDir, 'missing.txt'), booksDir))
      .rejects.toThrow(/does not exist/);
  });
});
