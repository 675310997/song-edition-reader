import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import type { ChapterContent } from '../../shared/types';
import {
  chapterFromHtml, htmlToPlainText, sanitizeBookHtml,
  splitHtmlSectionByChapterHeadings, splitHtmlSectionByEditorialHeadings,
} from './htmlTextParser';

const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false });
const array = <T>(v: T | T[] | undefined): T[] => v == null ? [] : Array.isArray(v) ? v : [v];

function posixDirname(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx <= 0 ? '' : filePath.slice(0, idx);
}

function posixExtname(filePath: string): string {
  const slash = filePath.lastIndexOf('/');
  const dot = filePath.lastIndexOf('.');
  return dot > slash + 1 ? filePath.slice(dot) : '';
}

function normalizePosixJoin(baseDir: string, rel: string): string {
  const parts = (baseDir ? baseDir + '/' + rel : rel).split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!out.length || out[out.length - 1] === '..') out.push('..');
      else out.pop();
    } else {
      out.push(part);
    }
  }
  return out.join('/');
}

function resolveRef(base: string, ref: string): string {
  try {
    const name = decodeURIComponent(ref.split(/[?#]/)[0]);
    if (!name || /[:\\\0]/.test(name) || name.startsWith('/')) return '';
    const resolved = normalizePosixJoin(posixDirname(base), name);
    return !resolved || resolved === '..' || resolved.startsWith('../') ? '' : resolved;
  } catch { return ''; }
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

interface Item { '@_id': string; '@_href': string; '@_properties'?: string; '@_media-type'?: string }
interface Point { content?: { '@_src': string }; navLabel?: { text: string }; navPoint?: Point[] }

export async function parseEpubBuffer(buffer: ArrayBuffer | Uint8Array): Promise<ChapterContent[]> {
  const zip = await JSZip.loadAsync(buffer);
  function file(path: string) {
    const entry = path && zip.file(path);
    return entry && (!entry.unsafeOriginalName || entry.unsafeOriginalName === path) ? entry : null;
  }
  async function read(path: string) {
    const entry = file(path);
    if (!entry) throw new Error('EPUB 缺少文件 ' + path);
    return entry.async('string');
  }
  const container = parser.parse(await read('META-INF/container.xml')).container;
  const opf = resolveRef('', array<any>(container?.rootfiles?.rootfile)[0]?.['@_full-path']);
  const pkg = parser.parse(await read(opf)).package;
  const manifest = new Map<string, string>();
  const titles = new Map<string, string>();
  let nav = '', ncx = '';
  for (const item of array<Item>(pkg.manifest.item)) {
    const path = resolveRef(opf, item['@_href']);
    manifest.set(item['@_id'], path);
    if (item['@_properties']?.split(/\s+/).includes('nav')) nav = path;
    if (item['@_media-type'] === 'application/x-dtbncx+xml' || /\.ncx$/i.test(path)) ncx = path;
  }
  function remember(path: string, title: string) {
    if (path && title && !titles.has(path)) titles.set(path, title);
  }
  function visit(points: Point[]) {
    for (const point of array(points)) {
      remember(resolveRef(ncx, point.content?.['@_src'] ?? ''), String(point.navLabel?.text ?? ''));
      if (point.navPoint) visit(point.navPoint);
    }
  }
  if (file(nav)) {
    const raw = await read(nav);
    const toc = raw.match(/<nav\b[^>]*\btype=["']toc["'][^>]*>[\s\S]*?<\/nav>/i)?.[0] ?? raw;
    for (const m of toc.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi))
      remember(resolveRef(nav, m[1]), htmlToPlainText(m[2]));
  }
  if (file(ncx)) {
    try { visit(parser.parse(await read(ncx)).ncx.navMap.navPoint); } catch { /* 目录损坏时保留正文标题 */ }
  }
  const documents: Array<{ title: string; html: string; group?: string }> = [];
  for (const ref of array<any>(pkg.spine.itemref)) {
    const path = manifest.get(ref['@_idref']);
    if (!path || path === nav || !file(path)) continue;
    const raw = await read(path);
    let html = '';
    let offset = 0;
    for (const m of raw.matchAll(/<img\b[^>]*?\ssrc\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
      html += raw.slice(offset, m.index);
      offset = m.index! + m[0].length;
      const imgPath = resolveRef(path, m[1]);
      const image = file(imgPath);
      const type = posixExtname(imgPath).slice(1).toLowerCase().replace(/^jpg$/, 'jpeg');
      if (!image || !/^(png|jpeg|gif|webp|avif)$/.test(type)) continue;
      const max = 2 * 1024 * 1024;
      const info = image as typeof image & { _data?: { uncompressedSize?: number } };
      if ((info._data?.uncompressedSize ?? 0) > max) continue;
      const bytes = await image.async('uint8array');
      if (bytes.byteLength <= max) html += '<img src="data:image/' + type + ';base64,' + uint8ToBase64(bytes) + '">';
    }
    html = sanitizeBookHtml(html + raw.slice(offset));
    const title = titles.get(path) || htmlToPlainText(html.match(/<h[1-4]>([\s\S]*?)<\/h[1-4]>/i)?.[1] ?? '') ||
      htmlToPlainText(raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
    // Gutenberg 会在段落间按文件大小分页，同一章可能横跨两个相邻文件。
    const group = /^(.+-h)-\d+\.html?\.html$/i.exec(path)?.[1];
    documents.push({ title, html, group });
  }
  const chapters: ChapterContent[] = [];
  for (let i = 0; i < documents.length;) {
    const first = documents[i];
    const parts = [first];
    i++;
    while (first.group && documents[i]?.group === first.group) parts.push(documents[i++]);
    const stitched = parts.map(part => part.html).join('\n');
    let sections = splitHtmlSectionByChapterHeadings(stitched, first.title, parts.length > 1);
    // 只有文章标题、没有章号时，仍然在拼好的全文上切分，绝不退回物理分页。
    if (parts.length > 1 && sections.length === 1 && sections[0].title === first.title) {
      sections = splitHtmlSectionByEditorialHeadings(stitched, first.title);
    }
    for (const section of sections) {
      const title = section.title || '第 ' + (chapters.length + 1) + ' 章';
      const chapter = chapterFromHtml(title, section.html, chapters.length);
      if (chapter.plainText) chapters.push(chapter);
    }
  }
  return chapters;
}
