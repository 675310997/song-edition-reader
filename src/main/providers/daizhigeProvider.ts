import type { BookRecord, SearchQuery } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';
import { fetchJson, fetchText } from '../net/httpClient';
import { normalizeChineseQuery } from './chineseProviders';

// 100% 同构模块（Electron 主进程与 Capacitor WebView 均可直接打包运行，无 node:* 依赖）。
const REPO_OWNER = 'daizhige-org/daizhigev20';
const REPO_BRANCH = 'data';
const DZG_TREE_URL = `https://api.github.com/repos/${REPO_OWNER}/git/trees/${REPO_BRANCH}?recursive=1`;
const RAW_BASE = `https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_BRANCH}/`;
const CDN_BASE = `https://cdn.jsdelivr.net/gh/${REPO_OWNER}@${REPO_BRANCH}/`;
const CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_GROUP_FILES = 60;
const MAX_GROUP_FILE_FETCH = 60;

// 公版古籍十部类（排除「现代作品」与根目录说明文档，确保版权合规）。
const DZG_CLASSICAL_ROOTS = new Set([
  '儒藏', '道藏', '佛藏', '史藏', '子藏', '集藏', '医藏', '易藏', '艺藏', '诗藏', '四庫全書',
]);

// 分回/分卷拆分的文件命名（例如 第001回.md / 001.md / 卷首.md），同一目录 >=5 个时合并为一本书。
const CHAPTER_FILE_RE = /^(?:第[0-9零〇一二三四五六七八九十百千]{1,7}[回章卷節节篇]|[0-9]{1,4}|卷[0-9零〇一二三四五六七八九十百]{1,5}|卷首|序言?|前言|凡例|附录|附錄)\.md$/i;

export interface DaizhigeCatalogItem {
  key: string;
  title: string;
  category: string;
  subjects: string[];
  paths: string[];
  normTitle: string;
  normSubjects: string;
}

function encodeRepoPath(path: string): string {
  return path.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

export function daizhigeRawUrl(path: string): string {
  return RAW_BASE + encodeRepoPath(path);
}

export function daizhigeCdnUrl(path: string): string {
  return CDN_BASE + encodeRepoPath(path);
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' });
}

export function buildDaizhigeCatalog(treeJson: unknown): DaizhigeCatalogItem[] {
  const nodes: unknown[] = Array.isArray(treeJson)
    ? treeJson
    : Array.isArray((treeJson as { tree?: unknown } | null)?.tree)
      ? ((treeJson as { tree: unknown[] }).tree)
      : [];
  const paths: string[] = [];
  for (const node of nodes) {
    const p = typeof node === 'string' ? node : (node as { path?: unknown } | null)?.path;
    const type = typeof node === 'object' && node !== null ? (node as { type?: unknown }).type : undefined;
    if (typeof p !== 'string' || !p.toLowerCase().endsWith('.md')) continue;
    if (type && type !== 'blob') continue;
    const parts = p.split('/');
    if (parts.length < 2 || !DZG_CLASSICAL_ROOTS.has(parts[0])) continue;
    paths.push(parts.map((s) => s.trim()).join('/'));
  }
  paths.sort(naturalCompare);

  // Group chapter-sliced files in the same leaf directory into one book record.
  const byDir = new Map<string, string[]>();
  for (const p of paths) {
    const dir = p.slice(0, p.lastIndexOf('/'));
    const arr = byDir.get(dir);
    if (arr) arr.push(p);
    else byDir.set(dir, [p]);
  }
  const groupedDirs = new Map<string, string[]>();
  const consumed = new Set<string>();
  for (const [dir, files] of byDir) {
    const chapterFiles = files.filter((f) => CHAPTER_FILE_RE.test(f.slice(f.lastIndexOf('/') + 1)));
    const nonChapterFiles = files.length - chapterFiles.length;
    if (chapterFiles.length >= 5 && nonChapterFiles <= chapterFiles.length) {
      groupedDirs.set(dir, files);
      for (const f of files) consumed.add(f);
    }
  }

  const items: DaizhigeCatalogItem[] = [];
  for (const [dir, files] of groupedDirs) {
    const dirParts = dir.split('/');
    const title = dirParts[dirParts.length - 1];
    items.push({
      key: dir,
      title,
      category: dirParts[0],
      subjects: dirParts,
      paths: files,
      normTitle: normalizeChineseQuery(title),
      normSubjects: normalizeChineseQuery(dirParts.join('')),
    });
  }
  for (const p of paths) {
    if (consumed.has(p)) continue;
    const slash = p.lastIndexOf('/');
    const dir = p.slice(0, slash);
    const fileName = p.slice(slash + 1).replace(/\.md$/i, '').trim();
    if (!fileName) continue;
    const subjects = dir.split('/');
    items.push({
      key: p,
      title: fileName,
      category: subjects[0],
      subjects,
      paths: [p],
      normTitle: normalizeChineseQuery(fileName),
      normSubjects: normalizeChineseQuery(subjects.join('')),
    });
  }
  return items;
}

function toDaizhigeBook(item: DaizhigeCatalogItem): BookRecord {
  const id = `daizhige:${item.key}`;
  const primaryPath = item.paths[0];
  return {
    id,
    source: 'daizhige',
    sourceId: item.key,
    title: item.title,
    authors: [],
    language: 'zh',
    description: `殆知阁公版古籍 · ${item.subjects.join(' / ')}${item.paths.length > 1 ? `（收录 ${item.paths.length} 篇/卷）` : ''}`,
    subjects: item.subjects,
    coverAccent: pickCoverAccent(id),
    formats: { md: daizhigeRawUrl(primaryPath) },
    copyright: {
      tier: 'public_domain',
      readableInApp: true,
      label: '公版全文',
      licenseName: 'Public Domain · 殆知阁古籍',
      attributionUrl: `https://github.com/${REPO_OWNER}/blob/${REPO_BRANCH}/${encodeRepoPath(primaryPath)}`,
      notice: '殆知阁开放公版古籍文本（原始文献属公有领域），应用内 Markdown 直读；整理与校勘说明详见原仓库。',
    },
  };
}

let catalogCache: { items: DaizhigeCatalogItem[]; expires: number } | null = null;
let catalogInflight: Promise<DaizhigeCatalogItem[]> | null = null;

export function clearDaizhigeCache(): void {
  catalogCache = null;
  catalogInflight = null;
}

async function loadDaizhigeCatalog(signal?: AbortSignal, timeoutMs?: number): Promise<DaizhigeCatalogItem[]> {
  if (catalogCache && catalogCache.expires > Date.now()) return catalogCache.items;
  if (catalogInflight) return catalogInflight;
  catalogInflight = (async () => {
    try {
      const data = await fetchJson<unknown>(DZG_TREE_URL, {
        signal,
        timeoutMs: timeoutMs ?? 20000,
        cache: false,
        headers: { Accept: 'application/vnd.github+json' },
      });
      const items = buildDaizhigeCatalog(data);
      if (!items.length) throw new Error('殆知阁目录为空或返回格式异常');
      catalogCache = { items, expires: Date.now() + CACHE_TTL_MS };
      return items;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/HTTP (403|429)/.test(msg)) {
        throw new Error('殆知阁目录触发 GitHub API 访问频率限制，请稍后再试');
      }
      throw err;
    } finally {
      catalogInflight = null;
    }
  })();
  return catalogInflight;
}

export function filterDaizhigeCatalog(
  items: DaizhigeCatalogItem[],
  query: string,
  limit = 20,
): BookRecord[] {
  const nq = normalizeChineseQuery(query ?? '');
  if (!nq) return [];
  const scored: Array<{ item: DaizhigeCatalogItem; score: number }> = [];
  for (const item of items) {
    const nt = item.normTitle;
    let score = 0;
    if (nt === nq) score = 100;
    else if (nt.startsWith(nq)) score = 80;
    else if (nt.includes(nq)) score = 60;
    else if (nq.length >= 2 && nt.length >= 2 && nq.includes(nt)) score = 45;
    else if (item.normSubjects.includes(nq)) score = 20;
    if (score > 0) scored.push({ item, score });
  }
  scored.sort((a, b) =>
    b.score - a.score ||
    a.item.title.length - b.item.title.length ||
    a.item.paths.length - b.item.paths.length ||
    naturalCompare(a.item.key, b.item.key),
  );
  return scored.slice(0, Math.max(1, limit)).map(({ item }) => toDaizhigeBook(item));
}

export async function searchDaizhige(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const limit = Math.max(1, Math.min(query.limitPerSource ?? 20, 100));
  const catalog = await loadDaizhigeCatalog(signal, query.timeoutMs ? Math.max(query.timeoutMs, 20000) : 20000);
  return filterDaizhigeCatalog(catalog, q, limit);
}

function isChapterHeadingLine(text: string): boolean {
  const t = text.trim();
  if (t.length < 1 || t.length > 32) return false;
  if (/[。！？；，、…]$/.test(t) && !/^第.+[章回卷節节篇]/.test(t)) return false;
  if (/^第[0-9零〇一二三四五六七八九十百千万两兩]{1,8}[回章卷節节篇部集]/.test(t)) return true;
  if (/^卷[0-9零〇一二三四五六七八九十百]{1,6}$/.test(t)) return true;
  if (/^[\p{Script=Han}]{1,10}第[0-9零〇一二三四五六七八九十百]+$/u.test(t)) return true;
  if (/^[\p{Script=Han}]{1,10}[上中下]$/u.test(t) && !/^(?:中|上|下)$/.test(t)) return true;
  if (/^(?:序|自序|序說|序说|凡例|跋|後記|后记|附錄|附录|卷首)$/.test(t)) return true;
  return false;
}

function stripFrontmatter(markdown: string): string {
  const text = String(markdown ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const trimmedStart = text.replace(/^[ \t\n]+/, '');
  if (trimmedStart.startsWith('---')) {
    const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(trimmedStart);
    if (m) return trimmedStart.slice(m[0].length);
  }
  return text;
}

/**
 * Cleans Daizhige Markdown: strips YAML frontmatter, drops TOC index runs, removes ideographic indent,
 * and promotes standalone classical chapter titles into Markdown `##` headings.
 */
export function cleanDaizhigeMarkdown(rawMarkdown: string, bookTitle?: string): string {
  const cleaned = stripFrontmatter(rawMarkdown)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, '');

  const lines: Array<{ text: string; blankBefore: boolean }> = [];
  let sawBlank = true;
  for (const rawLine of cleaned.split('\n')) {
    const t = rawLine.replace(/[ \t]+$/g, '').replace(/^[　]+/, '').trim();
    if (!t) {
      sawBlank = true;
      continue;
    }
    lines.push({ text: t, blankBefore: sawBlank });
    sawBlank = false;
  }

  // Drop traditional multi-line TOC runs: >=4 consecutive non-blank-separated chapter-like lines with no prose.
  const dropped = new Set<number>();
  let i = 0;
  while (i < lines.length) {
    if (!isChapterHeadingLine(lines[i].text)) {
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < lines.length && !lines[j].blankBefore && isChapterHeadingLine(lines[j].text)) j += 1;
    if (j - i >= 4) {
      for (let k = i; k < j; k += 1) dropped.add(k);
    }
    i = j;
  }

  const out: string[] = [];
  const normBook = bookTitle ? normalizeChineseQuery(bookTitle) : '';
  let firstBody = true;
  for (let idx = 0; idx < lines.length; idx += 1) {
    if (dropped.has(idx)) continue;
    const text = lines[idx].text;
    if (/^#{1,6}\s+/.test(text)) {
      out.push(`## ${text.replace(/^#{1,6}\s+/, '').trim()}`);
    } else if (firstBody && normBook && normalizeChineseQuery(text) === normBook) {
      // Skip the bare book-title line at the top of the file (bookLoader already supplies book.title).
    } else if (isChapterHeadingLine(text)) {
      out.push(`## ${text}`);
    } else {
      out.push(text);
    }
    firstBody = false;
  }
  return out.join('\n\n').trim();
}

function decodeUrlToRepoPath(url: string): string | null {
  try {
    const u = new URL(url);
    const prefixes = [
      `/daizhige-org/daizhigev20/${REPO_BRANCH}/`,
      `/${REPO_OWNER}@${REPO_BRANCH}/`,
    ];
    for (const prefix of prefixes) {
      if (u.pathname.startsWith(prefix)) {
        const rest = u.pathname.slice(prefix.length);
        return decodeURIComponent(rest);
      }
    }
  } catch {
    /* ignore invalid URL */
  }
  return null;
}

async function fetchMarkdownWithMirrors(relPath: string, preferredUrl: string | undefined, signal?: AbortSignal): Promise<string> {
  const rawUrl = daizhigeRawUrl(relPath);
  const cdnUrl = daizhigeCdnUrl(relPath);
  const urls: string[] = [];
  if (preferredUrl && preferredUrl.includes('cdn.jsdelivr.net')) urls.push(preferredUrl, rawUrl, cdnUrl);
  else if (preferredUrl && preferredUrl.startsWith('https://raw.githubusercontent.com')) urls.push(preferredUrl, cdnUrl, rawUrl);
  else urls.push(rawUrl, cdnUrl);
  if (preferredUrl && !urls.includes(preferredUrl)) urls.push(preferredUrl);

  let lastErr: unknown;
  for (const url of urls) {
    try {
      return await fetchText(url, { signal, timeoutMs: 20000, cache: false });
    } catch (err) {
      signal?.throwIfAborted();
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('殆知阁原文下载失败');
}

export async function fetchDaizhigeMarkdown(book: BookRecord, signal?: AbortSignal): Promise<string> {
  const rawSourceId = book.sourceId || (book.id.startsWith('daizhige:') ? book.id.slice('daizhige:'.length) : '');
  let relPaths: string[] = [];

  if (rawSourceId.toLowerCase().endsWith('.md')) {
    relPaths = [rawSourceId];
  } else {
    try {
      const catalog = await loadDaizhigeCatalog(signal);
      const found = catalog.find((item) => item.key === rawSourceId || item.key === book.sourceId);
      if (found) relPaths = found.paths.slice(0, MAX_GROUP_FILES);
    } catch {
      // Fall back to formats.md or direct path below.
    }
    if (!relPaths.length && book.formats.md) {
      const decoded = decodeUrlToRepoPath(book.formats.md);
      if (decoded) relPaths = [decoded];
    }
    if (!relPaths.length && rawSourceId) {
      relPaths = [rawSourceId.toLowerCase().endsWith('.md') ? rawSourceId : `${rawSourceId}.md`];
    }
  }

  if (!relPaths.length) {
    if (book.formats.md) {
      const raw = await fetchMarkdownWithMirrors('', book.formats.md, signal);
      return cleanDaizhigeMarkdown(raw, book.title);
    }
    throw new Error('缺少殆知阁书籍路径');
  }

  if (relPaths.length === 1) {
    const preferred = book.formats.md && decodeUrlToRepoPath(book.formats.md) === relPaths[0] ? book.formats.md : undefined;
    const raw = await fetchMarkdownWithMirrors(relPaths[0], preferred, signal);
    return cleanDaizhigeMarkdown(raw, book.title);
  }

  // Grouped multi-file book (分回/分卷目录): fetch chapters in small parallel batches, each as a ## chapter.
  const targetFiles = relPaths.slice(0, MAX_GROUP_FILE_FETCH);
  const sections: string[] = [];
  const batchSize = 4;
  for (let i = 0; i < targetFiles.length; i += batchSize) {
    const batch = targetFiles.slice(i, i + batchSize);
    const fetched = await Promise.all(batch.map(async (p) => {
      try {
        const raw = await fetchMarkdownWithMirrors(p, undefined, signal);
        return { path: p, text: raw };
      } catch {
        return null;
      }
    }));
    for (const item of fetched) {
      if (!item) continue;
      const chapterName = item.path.slice(item.path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
      const body = cleanDaizhigeMarkdown(item.text, chapterName);
      if (!body) continue;
      const bodyWithoutDuplicateHeading = body.replace(new RegExp(`^## ${chapterName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n+`), '');
      sections.push(`## ${chapterName}\n\n${bodyWithoutDuplicateHeading}`);
    }
  }
  const combined = sections.join('\n\n');
  if (!combined.trim()) throw new Error('殆知阁分卷内容下载失败');
  return combined;
}
