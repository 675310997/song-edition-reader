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

const CJK_WORD_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const HAN_CHAR = /\p{Script=Han}/gu;

function plainFragmentText(fragment: string): string {
  return decode(fragment.replace(/<[^>]*>/g, '')).replace(/\u00a0/g, ' ').trim();
}

function codePoints(text: string): string[] {
  return Array.from(text);
}

function joinWrappedHtml(left: string, right: string): string {
  const a = codePoints(plainFragmentText(left));
  const b = codePoints(plainFragmentText(right));
  const last = a[a.length - 1] ?? '';
  const first = b[0] ?? '';
  if (!last || !first) return left.trim() + right.trim();
  const tightAfter = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}「『“‘（《【〈〔［｛—–-]/u;
  const tightBefore = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}」』”’）》，。！？；：、》】〉〕］｝,.!?;:%]/u;
  const joiner = tightAfter.test(last) || tightBefore.test(first) ? '' : ' ';
  return left.trimEnd() + joiner + right.trimStart();
}

/** Short classical poem/couplet lines (or short <br> verse stanzas) keep their line breaks. */
function looksLikeVerseLines(lines: Array<{ html: string; prevSep: 'none' | 'nl' | 'br' }>): boolean {
  if (lines.length < 2) return false;
  const texts = lines.map(l => plainFragmentText(l.html)).filter(Boolean);
  if (texts.length < 2) return false;
  const cjkLines = texts.filter(t => CJK_WORD_CHAR.test(t)).length;
  if (cjkLines < Math.ceil(texts.length * 0.8)) {
    // Short Latin verse stanzas separated by explicit <br> keep their lineation.
    const allBr = lines.slice(1).every(l => l.prevSep === 'br');
    const lens = texts.map(t => t.length);
    const avg = lens.reduce((a, b) => a + b, 0) / lens.length;
    return allBr && lines.length >= 3 && avg <= 42 && Math.max(...lens) <= 64;
  }
  const lens = texts.map(t => (t.match(HAN_CHAR) ?? []).length || t.length);
  const maxLen = Math.max(...lens);
  const minLen = Math.min(...lens);
  const punctuated = texts.filter(t => /[，。！？；：、][」』”’"]*$/u.test(t) || /[，。！？；：][,.!?;:]?$/u.test(t)).length;
  const brSeparated = lines.slice(1).every(l => l.prevSep === 'br');
  if (maxLen <= 11 && maxLen - minLen <= 2 && (texts.length >= 4 || brSeparated) && punctuated >= Math.ceil(texts.length * 0.75)) return true;
  // Unpunctuated uniform meter (e.g. 诗经四言 or 五言/七言联句).
  if (minLen >= 3 && maxLen <= 9 && maxLen - minLen <= 1) {
    if (texts.length >= 3 || lines.slice(1).every(l => l.prevSep === 'br')) return true;
  }
  return false;
}

const NOISE_LINE_RE = /^[\s\u00a0[\]［］()（）·•|↑↩\uFE0E\uFE0F]*$/u;

/** Cleans one plain-prose chunk (already split on paragraph breaks) into <p> inner HTML. */
function cleanProseChunkInner(chunk: string, preserveBreaks: boolean): string {
  const sepRe = /(?:\s*<br\s*\/?>\s*)|\r?\n/gi;
  const pieces: string[] = [];
  const exactSeps: Array<'none' | 'nl' | 'br'> = ['none'];
  let cursor = 0;
  for (const m of chunk.matchAll(sepRe)) {
    const idx = m.index ?? 0;
    pieces.push(chunk.slice(cursor, idx));
    exactSeps.push(m[0].includes('<') ? 'br' : 'nl');
    cursor = idx + m[0].length;
  }
  pieces.push(chunk.slice(cursor));
  const lines: Array<{ html: string; prevSep: 'none' | 'nl' | 'br' }> = [];
  for (let i = 0; i < pieces.length; i += 1) {
    const html = pieces[i].trim();
    if (!html) continue;
    const text = plainFragmentText(html);
    // Drop orphan back-link / bracket-only lines and pure non-breaking-space lines.
    if (!text && !/<img\b/i.test(html)) continue;
    if (/[↑↩]/u.test(text) && NOISE_LINE_RE.test(text)) continue;
    if (NOISE_LINE_RE.test(text) && text.length > 0 && !/[0-9]/.test(text)) continue;
    lines.push({ html, prevSep: i === 0 ? 'none' : (exactSeps[i] ?? 'nl') });
  }
  if (!lines.length) return '';
  if (preserveBreaks || looksLikeVerseLines(lines)) {
    return lines.map(l => l.html).join('<br>');
  }
  const clauseEnd = /[。！？!?…，,；;：:、—…][」』”’"]*$/u;
  let out = lines[0].html;
  let prevText = plainFragmentText(lines[0].html);
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    const curText = plainFragmentText(line.html);
    if (!curText) {
      out += line.html;
      continue;
    }
    // Raw source newlines collapse to spaces in HTML anyway — always rejoin them in prose.
    // Explicit <br> is kept only when it follows sentence/clause-ending punctuation.
    const merge = line.prevSep === 'nl' || !clauseEnd.test(prevText);
    if (merge) out = joinWrappedHtml(out, line.html);
    else out = out + '<br>' + line.html;
    prevText = plainFragmentText(out);
  }
  return out;
}

function stripInlineReferences(html: string): string {
  if (!html.includes('[')) return html;
  return html.replace(/<[^>]*>|([\p{L}\p{N}\p{P}])(?:\[\d{1,3}\])+/gu, (match, before) => before ?? match);
}

function stripProseNoise(raw: string): string {
  let s = raw;
  // 只清除短数字脚注，保留年份、文字批注和链接地址中的方括号。
  s = s.replace(/<sup\b[^>]*>\s*(?:<a\b[^>]*>\s*)?(?:\[\d{1,3}\]|\d{1,3})\s*(?:<\/a\s*>\s*)?<\/sup\s*>/gi, '');
  s = s.replace(/<a\b[^>]*>\s*\[\d{1,3}\]\s*<\/a\s*>/gi, '');
  // [编辑] / [編輯] / [edit] including spans/brackets split across tags.
  s = s.replace(/[\[［]\s*(?:<[^>]+>\s*)*(?:编辑|編輯|edit)(?:\s*<[^>]+>)*\s*[\]］]/gi, '');
  // Footnote back-link anchors (<a>↑</a>) and nested <sup>/<span> wrappers containing only back arrows.
  s = s.replace(/<a\b[^>]*>(?:(?!<\/a\s*>)[\s\S])*?[↑↩][\s\S]*?<\/a\s*>/gi, (whole) => {
    const text = plainFragmentText(whole);
    return /^[\s\u00a0[\]［］(（]*[↑↩][\uFE0E\uFE0F]?[\s\u00a0[\]［］)）]*$/u.test(text) ? '' : whole;
  });
  for (let i = 0; i < 3; i += 1) {
    s = s.replace(/<(sup|span|sub)\b[^>]*>\s*(?:<[^>]+>\s*)*[↑↩][\uFE0E\uFE0F]?(?:\s*<[^>]+>)*\s*<\/\1\s*>/gi, '');
    s = s.replace(/<(sup|span|sub)>\s*<\/\1\s*>/gi, '');
  }
  // Standalone backlink arrows between tags or on their own line.
  s = s.replace(/>\s*[↑↩][\uFE0E\uFE0F]?\s*</g, '><');
  s = s.replace(/(^|\n)\s*[↑↩][\uFE0E\uFE0F]?\s*(?=\n|$)/g, '$1');
  // MediaWiki behavior switches and leftover category links.
  s = s.replace(/__(?:NOTOC|TOC|FORCETOC|NOEDITSECTION|INDEX|NOINDEX|NEWSECTIONLINK|NONEWSECTIONLINK)__/gi, '');
  s = s.replace(/\[\[(?:Category|分类|分類):[^\]]*\]\]/gi, '');
  return stripInlineReferences(s);
}

function protectedBlockRanges(html: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  const tagRe = /<(\/?)(blockquote|li)\b[^>]*>/gi;
  const stack: Array<{ tag: string; start: number }> = [];
  for (const m of html.matchAll(tagRe)) {
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    const pos = m.index ?? 0;
    if (!closing) stack.push({ tag, start: pos });
    else {
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i].tag === tag) {
          const open = stack.splice(i, 1)[0];
          ranges.push({ start: open.start, end: pos + m[0].length });
          break;
        }
      }
    }
  }
  return ranges;
}

const BLOCK_TAGS = new Set('p div section article aside main h1 h2 h3 h4 h5 h6 br hr b strong i em u s del sub sup small span blockquote pre code ol ul li dl dt dd table thead tbody tfoot tr td th figure figcaption ruby rt rp a img'.split(' '));
const WRAPPABLE_CONTAINERS = new Set(['div', 'section', 'article', 'aside', 'main', 'figure']);
const TEXT_OR_SPECIAL_CONTAINERS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'ul', 'ol', 'dl', 'li', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'figcaption', 'tfoot']);
const VOID_BLOCK_TAGS = new Set(['hr']);

/**
 * Unified Song-Edition prose cleanup (100% isomorphic — pure string processing, no DOM/node APIs):
 * removes empty paragraphs, [编辑]/back-link/MediaWiki crumbs, merges hard-wrapped prose lines while
 * keeping poetry/<pre>/<blockquote>/<li> lineation, and wraps loose top-level text into <p>.
 */
export function cleanBookProseHtml(html: string): string {
  if (!html) return '';
  const preBlocks: string[] = [];
  let s = html.replace(/<pre\b[^>]*>[\s\S]*?<\/pre\s*>/gi, (block) => {
    preBlocks.push(block);
    return `\uE000${preBlocks.length - 1}\uE001`;
  });

  s = stripProseNoise(s);

  // Collapse empty <p> (whitespace, &nbsp;, or <br> only) and excessive standalone <br> runs.
  for (let pass = 0; pass < 4; pass += 1) {
    const next = s.replace(/<p\b[^>]*>(?:\s|&nbsp;|\u00a0|<br\s*\/?>)*<\/p\s*>/gi, '');
    if (next === s) break;
    s = next;
  }

  const protectedRanges = protectedBlockRanges(s);
  s = s.replace(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi, (full, inner: string, offset: number) => {
    const inProtected = protectedRanges.some(r => offset > r.start && offset < r.end);
    const trimmed = inner.replace(/^(?:\s|<br\s*\/?>)+|(?:\s|<br\s*\/?>)+$/gi, '');
    if (!trimmed) return '';
    if (inProtected) {
      const preserved = cleanProseChunkInner(trimmed, true);
      return preserved ? `<p>${preserved}</p>` : '';
    }
    // Double <br> runs split a prose <p> into separate paragraphs.
    const chunks = trimmed.split(/(?:\s*<br\s*\/?>){2,}/gi);
    const out: string[] = [];
    for (const chunk of chunks) {
      const body = cleanProseChunkInner(chunk, false);
      if (body && (plainFragmentText(body) || /<img\b/i.test(body))) out.push(`<p>${body}</p>`);
    }
    return out.join('');
  });

  // Wrap loose text runs at top level (or directly inside flow containers like <div>/<section>) into <p>.
  const out: string[] = [];
  const openBlocks: string[] = [];
  let pending = '';
  let pendingInline: string[] = [];

  const canWrapNow = () => openBlocks.every(t => WRAPPABLE_CONTAINERS.has(t));
  const flushPending = () => {
    let buf = pending;
    pending = '';
    for (let i = pendingInline.length - 1; i >= 0; i -= 1) buf += `</${pendingInline[i]}>`;
    pendingInline = [];
    buf = buf.replace(/^(?:\s|&nbsp;|\u00a0|<br\s*\/?>)+|(?:\s|&nbsp;|\u00a0|<br\s*\/?>)+$/gi, '');
    if (!buf) return;
    for (const piece of buf.split(/(?:\s*<br\s*\/?>){2,}/gi)) {
      const cleaned = cleanProseChunkInner(piece, false);
      if (cleaned && (plainFragmentText(cleaned) || /<img\b/i.test(cleaned))) out.push(`<p>${cleaned}</p>`);
    }
  };

  const emitTextOutsidePre = (text: string) => {
    const parts = text.split(/(\uE000\d+\uE001)/g);
    for (const part of parts) {
      if (!part) continue;
      if (/^\uE000\d+\uE001$/.test(part)) {
        flushPending();
        out.push(part);
      } else if (canWrapNow()) {
        pending += part;
      } else {
        out.push(part);
      }
    }
  };

  const tokenRe = /(<\/?[a-z][a-z0-9]*\b[^>]*>|<br\s*\/?>|\uE000\d+\uE001)|([^<]+|<)/gi;
  for (const m of s.matchAll(tokenRe)) {
    const tagToken = m[1];
    const textToken = m[2];
    if (textToken !== undefined) {
      emitTextOutsidePre(textToken);
      continue;
    }
    if (!tagToken) continue;
    if (/^\uE000/.test(tagToken)) {
      flushPending();
      out.push(tagToken);
      continue;
    }
    const tagMatch = /^<(\/?)([a-z0-9]+)/i.exec(tagToken);
    if (!tagMatch) { emitTextOutsidePre(tagToken); continue; }
    const closing = tagMatch[1] === '/';
    const name = tagMatch[2].toLowerCase();
    const isInlineTag = !TEXT_OR_SPECIAL_CONTAINERS.has(name) && !WRAPPABLE_CONTAINERS.has(name) && name !== 'hr';

    if (canWrapNow() && isInlineTag) {
      pending += tagToken;
      if (!closing && name !== 'img' && !/\/\s*>$/.test(tagToken)) pendingInline.push(name);
      else if (closing) {
        const idx = pendingInline.lastIndexOf(name);
        if (idx >= 0) pendingInline.splice(idx, 1);
      }
      continue;
    }

    // Block or container boundary: flush loose text first.
    flushPending();
    if (closing) {
      for (let i = openBlocks.length - 1; i >= 0; i -= 1) {
        if (openBlocks[i] === name) {
          openBlocks.splice(i, 1);
          break;
        }
      }
    } else if (BLOCK_TAGS.has(name) && !isInlineTag) {
      if (!VOID_BLOCK_TAGS.has(name) && !/\/\s*>$/.test(tagToken)) openBlocks.push(name);
    }
    out.push(tagToken);
  }
  flushPending();
  // 合并断行后，原本位于下一行的脚注也可能紧贴正文。
  s = stripInlineReferences(out.join(''));

  // Final tidy: 3+ <br> -> 2 <br>, drop stray <br> hugging block boundaries and trailing empty paragraphs.
  s = s.replace(/(?:\s*<br\s*\/?>){3,}\s*/gi, '<br><br>');
  s = s.replace(/(?:<br\s*\/?>\s*)+(?=<\/(?:p|div|section|blockquote|li|h[1-6])>|<(?:p|h[1-6]|hr|ul|ol|blockquote|pre|table)\b)/gi, '');
  s = s.replace(/(<\/(?:p|h[1-6]|blockquote|li|div|section)>)\s*(?:<br\s*\/?>\s*)+/gi, '$1');
  s = s.replace(/(<(?:p|h[1-6]|blockquote|li)\b[^>]*>)\s*(?:<br\s*\/?>\s*)+/gi, '$1');
  for (let pass = 0; pass < 3; pass += 1) {
    s = s.replace(/<p>(?:\s|&nbsp;|\u00a0|<br\s*\/?>)*<\/p>/gi, '');
  }

  s = s.replace(/\uE000(\d+)\uE001/g, (_, idx: string) => preBlocks[Number(idx)] ?? '');
  return s.trim();
}

export function chapterFromHtml(title: string, body: string, index: number): ChapterContent {
  const html = cleanBookProseHtml(trimLeadingRules(body));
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
