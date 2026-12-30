import type { ChapterContent } from '../../shared/types';
import { normalizeChineseQuery } from '../providers/chineseProviders';

const entities: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–',
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', hellip: '…', copy: '©',
};
function decode(text: string) {
  return text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (full, key: string) => {
    if (!key.startsWith('#')) return entities[key] ?? full;
    const n = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
}
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const allowed = new Set('p div section article aside h1 h2 h3 h4 h5 h6 br hr b strong i em u s del sub sup small span blockquote pre code ol ul li dl dt dd table thead tbody tr td th figure figcaption ruby rt rp a img'.split(' '));
function stripWrappers(raw: string) {
  return raw.replace(/^.*\*{3}\s*START OF (?:THE|THIS) PROJECT GUTENBERG (?:EBOOK|ETEXT).*?\*{3}/is, '')
    .replace(/\*{3}\s*END OF (?:THE|THIS) PROJECT GUTENBERG (?:EBOOK|ETEXT)[\s\S]*$/i, '');
}
export function sanitizeBookHtml(html: string): string {
  const visible = html.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(head|script|style|iframe|object|form|button|svg|math|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  // 先处理起止标记，避免嵌套的页脚标签只删掉结束标记、留下整段许可说明。
  const body = stripWrappers(visible)
    .replace(/<(section|div|header|footer|pre|p)\b[^>]*\bid\s*=\s*["']?pg-(?:header|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  // 从白名单重建标签，不把原始属性拼回正文。
  return body.replace(/<\/?[a-z][^>]*>|<[^>]*>|</gi, tag => {
    if (tag === '<') return '&lt;';
    const match = /^<(\/?)([a-z0-9]+)(?=[\s/>])/i.exec(tag);
    const name = match?.[2].toLowerCase();
    if (!name || !allowed.has(name)) return '';
    if (match?.[1]) return '</' + name + '>';
    if (name === 'img' || name === 'a') {
      const attr = name === 'img' ? 'src' : 'href';
      const m = new RegExp('\\s' + attr + '\\s*=\\s*(?:"([^"]*)"|\\x27([^\\x27]*)\\x27|([^\\s>]+))', 'i').exec(tag);
      const url = decode(m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
      if (name === 'img') return url.length <= 2796300 && /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/]+=*$/i.test(url)
        ? '<img src="' + url + '">' : '';
      const anchor = /^https?:\/\/[^\s\\]+$/i.test(url) ? '<a href="' + escape(url) + '">' : '<a>';
      // EPUB 的自闭合定位锚点不能把后面的正文变成链接。
      return /\/\s*>$/.test(tag) ? anchor + '</a>' : anchor;
    }
    return '<' + name + '>';
  });
}
export function htmlToPlainText(html: string) {
  return decode(sanitizeBookHtml(html).replace(/<(?:br|hr|\/(?:p|div|li|h[1-6]|pre|section|tr|blockquote))>/gi, '\n')
    .replace(/<[^>]*>/g, '')).replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n\n').trim();
}
export function countWords(text: string) {
  return text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}]+(?:['’\-][\p{Script=Latin}\p{N}]+)*/gu)?.length ?? 0;
}

function proseWords(html: string): number {
  return countWords(htmlToPlainText(html.replace(/<(a|h[1-6])\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')));
}

function trimLeadingRules(html: string): string {
  const rules = /^(?:\s*<hr\b[^>]*>)+\s*/i;
  const clean = html.trim().replace(rules, '');
  const heading = /^<h([1-3])\b[^>]*>[\s\S]*?<\/h\1>/i.exec(clean)?.[0];
  return heading ? heading + clean.slice(heading.length).replace(rules, '') : clean;
}

export function chapterFromHtml(title: string, body: string, index: number): ChapterContent {
  const html = trimLeadingRules(body);
  const plainText = htmlToPlainText(html);
  return { id: 'chapter-' + index, index, title, html, plainText, wordCount: countWords(plainText) };
}

const chapterMarker = /(?:^|\n)\s*(?:(?:chapter|letter|book|part|act|scene|canto|section)\s+(?:[ivxlcdm]+|\d+)\b|第[一二三四五六七八九十百千万零〇兩两0-9]+[章回卷节節篇]|卷[一二三四五六七八九十百0-9]+|[一二三四五六七八九十百零〇兩两0-9]+章(?:\s|$)|[\u4e00-\u9fff]{1,6}第[一二三四五六七八九十百0-9]+$|[IVXLC]{1,7}\.?$)[\s\S]*/i;

interface Section { title: string; html: string }
const boilerplate = /(?:THE FULL|START OF THE|END OF THE) PROJECT GUTENBERG/i;
function splitHeadings(sanitizedHtml: string, fallbackTitle: string, editorial: boolean, stitched: boolean): Section[] {
  const headings: Array<{ title: string; offset: number }> = [];
  let start = 0;
  let end = sanitizedHtml.length;
  let frontPages = false;
  for (const match of sanitizedHtml.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi)) {
    // 插图说明可能与章名共用一个标题，章号也可能紧贴 CHAPTER。
    const text = htmlToPlainText(match[2]).replace(/\b(chapter)(?=[ivxlcdm]+\b)/gi, '$1 ').trim();
    const label = text.replace(/\s+/g, ' ');
    if (boilerplate.test(label)) {
      if (/START OF THE PROJECT GUTENBERG/i.test(label)) {
        start = match.index! + match[0].length;
        headings.length = 0;
        continue;
      }
      end = match.index!;
      break;
    }
    if (stitched && /^(?:preface|list of illustrations|(?:table of )?contents)\b/i.test(label) &&
      (!headings.length || (editorial && /^(?:table of )?contents\b/i.test(label)))) {
      frontPages = true;
      if (editorial) headings.length = 0;
      continue;
    }
    if (editorial && (match[1] !== '2' || /^(?:the project gutenberg ebook of\b|by\s+)/i.test(label))) continue;
    const matched = editorial ? label : chapterMarker.exec(text)?.[0].trim().replace(/\s+/g, ' ');
    if (matched) headings.push({ title: matched, offset: match.index! });
  }
  const whole = { title: fallbackTitle, html: sanitizedHtml.slice(start, end) };
  if (headings.length < (editorial ? 1 : 2)) return [whole];

  const sections: Section[] = [];
  const prelude = sanitizedHtml.slice(start, headings[0].offset);
  if (!frontPages && proseWords(prelude) >= 25) sections.push({ title: fallbackTitle, html: trimLeadingRules(prelude) });
  for (const [i, { title, offset }] of headings.entries()) {
    const next = headings[i + 1];
    const html = sanitizedHtml.slice(offset, next?.offset ?? end);
    // 短小的幕名随第一场保留，短篇正文和诗歌仍按原章号独立成章。
    if (next && /^act\b/i.test(title) && /^scene\b/i.test(next.title) && proseWords(html) < 15) {
      next.title = title + ' · ' + next.title;
      next.offset = offset;
      continue;
    }
    if (editorial && next) {
      const words = proseWords(html);
      if (!words) continue;
      if (words < 15 && title === title.toUpperCase() && /[A-Z]/.test(title)) {
        next.offset = offset;
        continue;
      }
    }
    sections.push({ title, html: trimLeadingRules(html) });
  }
  return sections.length ? sections : [whole];
}

export function splitHtmlSectionByChapterHeadings(sanitizedHtml: string, fallbackTitle: string, stitched = false) {
  return splitHeadings(sanitizedHtml, fallbackTitle, false, stitched);
}

export function splitHtmlSectionByEditorialHeadings(sanitizedHtml: string, fallbackTitle: string) {
  return splitHeadings(sanitizedHtml, fallbackTitle, true, true);
}

const firstChapter = /^(?:chapter\s+(?:1|i|one)\b|第0*[一1][章回卷节節篇]|一章$|[\u4e00-\u9fff]{1,6}第一$|學而第一|(?:letter|book|part|act|scene)\s+(?:1|i)\b|I\.?$)/i;
const frontMatter = /^(?:cover|title\s*page|frontispiece|half[- ]?title|preface|foreword|introduction|contents|illustrations|copyright|dedication|acknowledgments?|note|transcriber['’]?s?\s+note|序|序言|自序|前言|凡例|目錄|目录|題辭|题辞|版權|版权|扉頁|扉页)[.。]?$/i;
const frontMatterPhrase = /^(?:the tragedy of|(?:the )?project gutenberg|(?:table of )?contents|list of illustrations|dramatis person(?:æ|ae)|preface|colophon|copyright|title page|cover|transcriber['’]s note)(?=$|[\s\p{P}\p{S}])/iu;

export function detectStartChapterIndex(chapters: ChapterContent[], bookTitle?: string): number {
  const normBook = normalizeChineseQuery(bookTitle ?? '');
  for (const [i, chapter] of chapters.entries()) {
    const title = chapter.title.trim().replace(/\s+/g, ' ');
    if (frontMatter.test(title) || frontMatterPhrase.test(title) || boilerplate.test(title)) continue;
    if (normBook && normalizeChineseQuery(title) === normBook) continue;
    const words = proseWords(chapter.html);
    if (words >= 40 || (words >= 30 && firstChapter.test(title))) return i;
  }
  return 0;
}

const heading = /^(?:(?:chapter|act)\s+(?:[ivxlcdm\d]+|one|two|three|four|five|six|seven|eight|nine|ten)\b|第[一二三四五六七八九十百千万零〇两0-9]+[章回卷节篇])/i;

function readHtmlAttr(tag: string, name: string): string {
  const m = new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\\x27([^\\x27]*)\\x27|([^\\s>]+))', 'i').exec(tag);
  return decode(m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
}

/** Balanced top-level <section> extractor (nested sections stay inside their parent's inner HTML). */
function topLevelSections(html: string): Array<{ attrs: string; inner: string }> {
  const tagRe = /<\/?section\b[^>]*>/gi;
  const out: Array<{ attrs: string; inner: string }> = [];
  let depth = 0;
  let attrs = '';
  let startInner = 0;
  for (const m of html.matchAll(tagRe)) {
    const raw = m[0];
    const pos = m.index ?? 0;
    if (/^<\s*\//.test(raw)) {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0) out.push({ attrs, inner: html.slice(startInner, pos) });
      }
    } else if (!/\/\s*>$/.test(raw)) {
      if (depth === 0) {
        attrs = raw;
        startInner = pos + raw.length;
      }
      depth += 1;
    }
  }
  return out;
}

function stripBalancedTags(html: string, tag: string): string {
  const re = new RegExp(`<\\/?${tag}\\b[^>]*>`, 'gi');
  let out = '';
  let cursor = 0;
  let depth = 0;
  let blockStart = 0;
  for (const m of html.matchAll(re)) {
    const raw = m[0];
    const pos = m.index ?? 0;
    if (!/^<\s*\//.test(raw) && !/\/\s*>$/.test(raw)) {
      if (depth === 0) blockStart = pos;
      depth += 1;
    } else if (/^<\s*\//.test(raw) && depth > 0) {
      depth -= 1;
      if (depth === 0) {
        out += html.slice(cursor, blockStart);
        cursor = pos + raw.length;
      }
    }
  }
  return out + html.slice(cursor);
}

export function isStandardEbooksSinglePage(rawHtml: string): boolean {
  return (
    /<section\b[^>]*\bepub:type\s*=\s*["'][^"']*\bbodymatter\b/i.test(rawHtml) ||
    (/<section\b[^>]*\bid\s*=\s*["']chapter-/i.test(rawHtml) && /standardebooks|id=["']colophon["']|epub:type\s*=\s*["'][^"']*bodymatter/i.test(rawHtml))
  );
}

/**
 * Standard Ebooks `/text/single-page` cleanup:
 * Drops site header/nav/footer and #titlepage / #toc / #imprint / #colophon / #uncopyright back/front matter,
 * keeps semantic bodymatter <section> chapters, and strips ornamental SVGs while preserving clean prose.
 */
export function parseStandardEbooksSinglePage(rawHtml: string, fallbackTitle = '正文'): ChapterContent[] {
  const stripped = String(rawHtml ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(head|style|script|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const mainMatch = /<main\b[^>]*>([\s\S]*?)<\/main\s*>/i.exec(stripped);
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(stripped);
  const scope = mainMatch ? mainMatch[1] : bodyMatch ? bodyMatch[1] : stripped;

  const excludedRe = /(?:^|[\s_-])(titlepage|halftitlepage|imprint|toc|colophon|uncopyright|copyright-page|landmarks|cover)(?:$|[\s_-])/i;
  const isExcluded = (attrs: string) => {
    const id = readHtmlAttr(attrs, 'id');
    const type = readHtmlAttr(attrs, 'epub:type').toLowerCase();
    if (id && excludedRe.test(id)) return true;
    if (/\bcolophon\b|\bimprint\b|\bcopyright-page\b|\btoc\b|\btitlepage\b|\blandmarks\b/.test(type)) return true;
    return false;
  };

  const sections = topLevelSections(scope);
  let chosen = sections.filter((s) => {
    if (isExcluded(s.attrs)) return false;
    const type = readHtmlAttr(s.attrs, 'epub:type').toLowerCase();
    const id = readHtmlAttr(s.attrs, 'id');
    if (/\bbodymatter\b/.test(type)) return true;
    if (/^chapter[-_]/i.test(id)) return true;
    return false;
  });
  if (!chosen.length) {
    chosen = sections.filter((s) => {
      if (isExcluded(s.attrs)) return false;
      const type = readHtmlAttr(s.attrs, 'epub:type').toLowerCase();
      if (/\bbackmatter\b|\bfrontmatter\b/.test(type)) return false;
      return htmlToPlainText(s.inner).length >= 200;
    });
  }

  const cleanInner = (inner: string) => {
    let s = inner;
    s = stripBalancedTags(s, 'nav');
    s = stripBalancedTags(s, 'footer');
    s = s.replace(/<header\b[^>]*\brole\s*=\s*["']presentation["'][^>]*>[\s\S]*?<\/header\s*>/gi, '');
    s = s.replace(/<header\b[^>]*>[\s\S]*?<\/header\s*>/gi, (block) => (/<h[1-3]\b/i.test(block) ? block.replace(/<\/?header\b[^>]*>/gi, '') : ''));
    s = s.replace(/<img\b[^>]*>/gi, '');
    return s;
  };

  const draft: Array<{ title: string; html: string }> = [];
  for (const section of chosen) {
    const cleaned = cleanInner(section.inner);
    const headingMatch = /<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1\s*>/i.exec(cleaned);
    const headingTitle = headingMatch ? htmlToPlainText(headingMatch[2]).trim() : '';
    const id = readHtmlAttr(section.attrs, 'id').replace(/[-_]+/g, ' ').trim();
    const title = headingTitle || (id && !/^\d+$/.test(id) ? id : `${fallbackTitle} · ${draft.length + 1}`);
    const html = sanitizeBookHtml(cleaned);
    if (htmlToPlainText(html).trim()) draft.push({ title, html });
  }

  if (draft.length) {
    return draft.map(({ title, html }, index) => chapterFromHtml(title, html, index));
  }

  // Fallback: still strip site chrome + non-body sections rather than feeding raw chrome into the reader.
  const looseClean = stripBalancedTags(stripBalancedTags(stripBalancedTags(scope, 'nav'), 'header'), 'footer')
    .replace(/<section\b[^>]*\bid\s*=\s*["'](?:titlepage|toc|imprint|colophon|uncopyright)["'][^>]*>[\s\S]*?<\/section\s*>/gi, '');
  return parseGenericHtmlToChapters(looseClean, fallbackTitle);
}

export function parseHtmlToChapters(rawHtml: string, fallbackTitle = '正文'): ChapterContent[] {
  if (isStandardEbooksSinglePage(rawHtml)) {
    return parseStandardEbooksSinglePage(rawHtml, fallbackTitle);
  }
  return parseGenericHtmlToChapters(rawHtml, fallbackTitle);
}

function parseGenericHtmlToChapters(rawHtml: string, fallbackTitle = '正文'): ChapterContent[] {
  const clean = sanitizeBookHtml(rawHtml);
  const sections = splitHtmlSectionByChapterHeadings(clean, fallbackTitle);
  if (sections.length > 1 || sections[0].title !== fallbackTitle) {
    return sections.map(({ title, html }, index) => chapterFromHtml(title, html, index));
  }
  const chapters: ChapterContent[] = [];
  let title = fallbackTitle;
  let parts: string[] = [];
  let words = 0;
  function flush() {
    const chapter = chapterFromHtml(title, parts.join(''), chapters.length);
    parts = [];
    words = 0;
    if (chapter.plainText) chapters.push(chapter);
  }
  for (const block of sections[0].html.split(/(?=<h[12]>|<p>)|(?<=<\/p>)/)) {
    const label = /^<h[12]>([\s\S]*?)<\/h[12]>/.exec(block)?.[1];
    const text = htmlToPlainText(block);
    if (label || (text.length <= 120 && heading.test(text))) {
      flush();
      title = label ? htmlToPlainText(label) : text;
    } else if (words >= 3500) {
      flush();
      title = fallbackTitle + ' · ' + (chapters.length + 1);
    }
    parts.push(block);
    words += countWords(text);
  }
  flush();
  return chapters;
}
export function parsePlainTextToChapters(rawText: string, fallbackTitle?: string) {
  const lines = stripWrappers(rawText).replace(/\r\n?/g, '\n').trim().split('\n');
  const html = lines.map(line => {
    const s = line.trim();
    if (!s) return '</p><p>';
    return heading.test(s) && s.length <= 120 ? '</p><h2>' + escape(s) + '</h2><p>' : escape(s) + '\n';
  }).join('');
  return parseHtmlToChapters(('<p>' + html + '</p>').replace(/<p>\s*<\/p>/g, ''), fallbackTitle);
}
function inline(text: string) {
  return escape(text).replace(/\*\*(.+?)\*\*|__(.+?)__/g, '<strong>$1$2</strong>')
    .replace(/\*([^*]+)\*|_([^_]+)_/g, '<em>$1$2</em>')
    .replace(/\x60([^\x60]+)\x60/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, '<a href="$2">$1</a>');
}
export function parseMarkdownToChapters(rawMd: string, fallbackTitle?: string) {
  const out: string[] = [];
  let code = false;
  let list = '';
  function switchList(next: string) {
    if (list === next) return;
    if (list) out.push('</' + list + '>');
    if (next) out.push('<' + next + '>');
    list = next;
  }
  for (const line of rawMd.split(/\r?\n/)) {
    if (/^\s*(?:\x60{3}|~~~)/.test(line)) {
      switchList('');
      out.push(code ? '</code></pre>' : '<pre><code>');
      code = !code;
      continue;
    }
    if (code) { out.push(escape(line) + '\n'); continue; }
    const item = /^\s*([-+*]|\d+\.)\s+(.+)/.exec(line);
    switchList(item ? (item[1].endsWith('.') ? 'ol' : 'ul') : '');
    const h = /^(#{1,6})\s+(.+)/.exec(line);
    if (item) out.push('<li>' + inline(item[2]) + '</li>');
    else if (h) out.push('<h' + h[1].length + '>' + inline(h[2]) + '</h' + h[1].length + '>');
    else if (/^>\s?/.test(line)) out.push('<blockquote>' + inline(line.slice(1).trim()) + '</blockquote>');
    else if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) out.push('<hr>');
    else if (line.trim()) out.push('<p>' + inline(line) + '</p>');
  }
  switchList('');
  if (code) out.push('</code></pre>');
  return parseHtmlToChapters(out.join(''), fallbackTitle);
}
