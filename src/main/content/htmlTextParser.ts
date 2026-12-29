import type { ChapterContent } from '../../shared/types';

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
  const body = html.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(head|script|style|iframe|object|form|button|svg|math|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(section|div|header|footer|pre|p)\b[^>]*\bid\s*=\s*["']?pg-(?:header|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  // 从白名单重建标签，不把原始属性拼回正文。
  return stripWrappers(body).replace(/<\/?[a-z][^>]*>|<[^>]*>|</gi, tag => {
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
      return /^https?:\/\/[^\s\\]+$/i.test(url) ? '<a href="' + escape(url) + '">' : '<a>';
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
const heading = /^(?:(?:chapter|act)\s+(?:[ivxlcdm\d]+|one|two|three|four|five|six|seven|eight|nine|ten)\b|第[一二三四五六七八九十百千万零〇两0-9]+[章回卷节篇])/i;
export function parseHtmlToChapters(rawHtml: string, fallbackTitle = '正文'): ChapterContent[] {
  const clean = sanitizeBookHtml(rawHtml);
  const chapters: ChapterContent[] = [];
  let title = fallbackTitle;
  let parts: string[] = [];
  let words = 0;
  function flush() {
    const html = parts.join('').trim();
    parts = [];
    words = 0;
    const plainText = htmlToPlainText(html);
    if (!plainText) return;
    const index = chapters.length;
    chapters.push({ id: 'chapter-' + index, index, title, html, plainText, wordCount: countWords(plainText) });
  }
  for (const block of clean.split(/(?=<h[12]>|<p>)|(?<=<\/p>)/)) {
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
