import type { BookRecord, ChapterContent, SearchQuery } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';
import { fetchText } from '../net/httpClient';
import { normalizeChineseQuery } from './chineseProviders';

// 100% 同构模块：仅使用标准 fetch（经 httpClient）与纯 JS 处理，Electron 与 Capacitor 通用。
const REPO_RAW = 'https://raw.githubusercontent.com/chinese-poetry/chinese-poetry/master/';
const REPO_CDN = 'https://cdn.jsdelivr.net/gh/chinese-poetry/chinese-poetry@master/';
const REPO_HOME = 'https://github.com/chinese-poetry/chinese-poetry';
const CACHE_TTL_MS = 30 * 60 * 1000;

export interface PoemEntry {
  title: string;
  author: string;
  lines: string[];
  group?: string;
  rhythmic?: string;
  passage?: boolean;
}

export interface PoetryCollectionMeta {
  id: string;
  title: string;
  paths: string[];
  aliases: string[];
  authors: string[];
  defaultAuthor?: string;
  subjects: string[];
  description: string;
  corpus?: boolean;
}

const huajianjiPaths = [
  ...Array.from({ length: 9 }, (_, i) => `五代诗词/huajianji/huajianji-${i + 1}-juan.json`),
  '五代诗词/huajianji/huajianji-x-juan.json',
];

// 所有路径均经真实 HTTP 验证（chinese-poetry/chinese-poetry@master）。
export const POETRY_COLLECTIONS: PoetryCollectionMeta[] = [
  {
    id: 'tang-300', title: '唐诗三百首', paths: ['全唐诗/唐诗三百首.json'],
    aliases: ['唐诗', '唐詩', '三百首', '全唐诗', '全唐詩'], authors: [],
    subjects: ['唐诗', '古典诗词'], description: '蘅塘退士编选，流传最广的唐诗经典选本。',
    corpus: true,
  },
  {
    id: 'song-300', title: '宋词三百首', paths: ['宋词/宋词三百首.json'],
    aliases: ['宋词', '宋詞', '三百首', '词选', '詞選'], authors: [],
    subjects: ['宋词', '古典诗词'], description: '上彊村民朱孝臧编选，宋代词作精华选本。',
    corpus: true,
  },
  {
    id: 'shijing', title: '诗经', paths: ['诗经/shijing.json'],
    aliases: ['诗经', '詩經', '诗三百', '國風', '国风', '风雅颂', '四书五经'], authors: [],
    subjects: ['诗经', '四书五经', '先秦'], description: '中国最早的诗歌总集，分国风、小雅、大雅、颂，共三百零五篇。',
    corpus: true,
  },
  {
    id: 'chuci', title: '楚辞', paths: ['楚辞/chuci.json'],
    aliases: ['楚辞', '楚辭', '离骚', '離騷', '楚辞章句'], authors: ['屈原', '宋玉'],
    subjects: ['楚辞', '先秦', '古典诗歌'], description: '以屈原作品为主体的楚地诗歌总集。',
    corpus: true,
  },
  {
    id: 'caocao', title: '曹操诗集', paths: ['曹操诗集/caocao.json'],
    aliases: ['曹操', '曹操诗集', '魏武', '建安风骨'], authors: ['曹操'], defaultAuthor: '曹操',
    subjects: ['建安文学', '古诗'], description: '东汉末年曹操乐府与五言诗汇编。',
    corpus: true,
  },
  {
    id: 'nalan', title: '纳兰性德诗集', paths: ['纳兰性德/纳兰性德诗集.json'],
    aliases: ['纳兰性德', '纳兰', '纳兰词', '饮水词', '侧帽集'], authors: ['纳兰性德'], defaultAuthor: '纳兰性德',
    subjects: ['清词', '词集'], description: '清代词人纳兰性德词作精选汇编。',
    corpus: true,
  },
  {
    id: 'shuimo-tang', title: '水墨唐诗', paths: ['水墨唐诗/shuimotangshi.json'],
    aliases: ['水墨唐诗', '山水诗', '田园诗'], authors: [],
    subjects: ['唐诗', '山水田园'], description: '水墨唐诗精选，附白话赏析与诗境导读。',
    corpus: true,
  },
  {
    id: 'nantang', title: '南唐词', paths: ['五代诗词/nantang/poetrys.json'],
    aliases: ['南唐词', '南唐', '五代词', '五代诗词'], authors: ['李煜', '李璟'], defaultAuthor: '',
    subjects: ['五代词', '词集'], description: '南唐后主李煜、中主李璟等南唐词人作品汇编。',
    corpus: true,
  },
  {
    id: 'huajianji', title: '花间集', paths: huajianjiPaths,
    aliases: ['花间集', '花間集', '花间词', '晚唐词', '五代词'], authors: ['温庭筠', '韦庄', '温庭筠、韦庄等'],
    subjects: ['词集', '晚唐五代'], description: '后蜀赵崇祚编，收录温庭筠、韦庄等十八家词作，分十卷。',
  },
  {
    id: 'yuanqu', title: '元曲', paths: ['元曲/yuanqu.json'],
    aliases: ['元曲', '元杂剧', '散曲', '戏曲'], authors: ['关汉卿', '马致远', '白朴', '郑光祖'],
    subjects: ['元曲', '古典戏曲'], description: '元代散曲与杂剧曲文选辑汇编。',
  },
  {
    id: 'lunyu', title: '论语', paths: ['论语/lunyu.json'],
    aliases: ['论语', '論語', '四书', '四書', '四书五经'], authors: ['孔子'],
    subjects: ['四书五经', '儒家经典'], description: '孔子及其弟子言行录，共二十篇。',
  },
  {
    id: 'mengzi', title: '孟子', paths: ['四书五经/mengzi.json'],
    aliases: ['孟子', '四书', '四書', '四书五经', '孟轲'], authors: ['孟子'],
    subjects: ['四书五经', '儒家经典'], description: '《孟子》七篇十四卷（梁惠王至尽心）全文。',
  },
  {
    id: 'daxue', title: '大学', paths: ['四书五经/daxue.json'],
    aliases: ['大学', '大學', '四书', '四書', '四书五经'], authors: ['曾子'],
    subjects: ['四书五经', '儒家经典'], description: '四书之一《大学》全文。',
  },
  {
    id: 'zhongyong', title: '中庸', paths: ['四书五经/zhongyong.json'],
    aliases: ['中庸', '四书', '四書', '四书五经'], authors: ['子思'],
    subjects: ['四书五经', '儒家经典'], description: '四书之一《中庸》全文。',
  },
  {
    id: 'guwenguanzhi', title: '古文观止', paths: ['蒙学/guwenguanzhi.json'],
    aliases: ['古文观止', '古文觀止', '散文', '古文'], authors: ['吴楚材', '吴调侯'],
    subjects: ['散文', '古文选本'], description: '清代吴楚材、吴调侯编选历代散文名篇选本。',
  },
  {
    id: 'qianjiashi', title: '千家诗', paths: ['蒙学/qianjiashi.json'],
    aliases: ['千家诗', '千家詩', '唐宋诗', '蒙学'], authors: ['谢枋得', '王相'],
    subjects: ['蒙学', '唐宋诗'], description: '旧题南宋谢枋得选、明代王相注的唐宋诗蒙学选本。',
  },
  {
    id: 'sanzijing', title: '三字经', paths: ['蒙学/sanzijing-new.json'],
    aliases: ['三字经', '三字經', '蒙学'], authors: ['王应麟'],
    subjects: ['蒙学'], description: '传统三字韵语蒙学读本。',
  },
  {
    id: 'baijiaxing', title: '百家姓', paths: ['蒙学/baijiaxing.json'],
    aliases: ['百家姓', '蒙学'], authors: [],
    subjects: ['蒙学'], description: '传统姓氏韵文蒙学读物。',
  },
  {
    id: 'qianziwen', title: '千字文', paths: ['蒙学/qianziwen.json'],
    aliases: ['千字文', '蒙学'], authors: ['周兴嗣'],
    subjects: ['蒙学'], description: '南朝周兴嗣撰四言韵语千字蒙学经典。',
  },
  {
    id: 'dizigui', title: '弟子规', paths: ['蒙学/dizigui.json'],
    aliases: ['弟子规', '弟子規', '蒙学'], authors: ['李毓秀'],
    subjects: ['蒙学'], description: '清代李毓秀撰三字句行为规范蒙学读物。',
  },
  {
    id: 'shenglvqimeng', title: '声律启蒙', paths: ['蒙学/shenglvqimeng.json'],
    aliases: ['声律启蒙', '聲律啓蒙', '声律啟蒙', '对韵', '蒙学'], authors: ['车万育'],
    subjects: ['蒙学', '声律对仗'], description: '清代车万育撰声律对仗蒙学读物。',
  },
  {
    id: 'youxueqionglin', title: '幼学琼林', paths: ['蒙学/youxueqionglin.json'],
    aliases: ['幼学琼林', '幼學瓊林', '蒙学'], authors: ['程登吉'],
    subjects: ['蒙学'], description: '明代程登吉撰、清代增补的百科式蒙学读物。',
  },
  {
    id: 'zengguangxianwen', title: '增广贤文', paths: ['蒙学/zengguangxianwen.json'],
    aliases: ['增广贤文', '增廣賢文', '昔时贤文', '蒙学'], authors: [],
    subjects: ['蒙学'], description: '汇集历代格言谚语的传统蒙学读物。',
  },
  {
    id: 'zhuzijiaxun', title: '朱子家训', paths: ['蒙学/zhuzijiaxun.json'],
    aliases: ['朱子家训', '朱子家訓', '治家格言', '蒙学'], authors: ['朱柏庐'],
    subjects: ['蒙学', '家训'], description: '明末清初朱柏庐撰《治家格言》。',
  },
  {
    id: 'youmengying', title: '幽梦影', paths: ['幽梦影/youmengying.json'],
    aliases: ['幽梦影', '幽夢影', '张潮'], authors: ['张潮'], defaultAuthor: '张潮',
    subjects: ['清言小品', '随笔'], description: '清代张潮撰格言式小品文集。',
  },
];

/* ------------------------------------------------------------------ */
/* JSON fetching + in-memory cache (30 min TTL, single-flight per path) */
/* ------------------------------------------------------------------ */

function encodeRepoPath(path: string): string {
  return path.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

function rawUrl(path: string): string {
  return REPO_RAW + encodeRepoPath(path);
}

function cdnUrl(path: string): string {
  return REPO_CDN + encodeRepoPath(path);
}

const jsonCache = new Map<string, { data: unknown; expires: number }>();
const jsonInflight = new Map<string, Promise<unknown>>();
const entriesCache = new Map<string, { rows: CachedPoemRow[]; expires: number }>();
const entriesInflight = new Map<string, Promise<CachedPoemRow[]>>();

interface CachedPoemRow {
  entry: PoemEntry;
  col: PoetryCollectionMeta;
  normAuthor: string;
  normText: string;
}

export function clearChinesePoetryCache(): void {
  jsonCache.clear();
  jsonInflight.clear();
  entriesCache.clear();
  entriesInflight.clear();
}

async function fetchPoetryJson(path: string, signal?: AbortSignal, timeoutMs = 15000): Promise<unknown> {
  const hit = jsonCache.get(path);
  if (hit && hit.expires > Date.now()) return hit.data;
  const inflight = jsonInflight.get(path);
  if (inflight) return inflight;

  const task = (async () => {
    const urls = [rawUrl(path), cdnUrl(path)];
    let lastErr: unknown;
    for (const url of urls) {
      try {
        const text = await fetchText(url, { signal, timeoutMs, cache: false });
        const parsed = JSON.parse(text) as unknown;
        jsonCache.set(path, { data: parsed, expires: Date.now() + CACHE_TTL_MS });
        if (jsonCache.size > 64) {
          const firstKey = jsonCache.keys().next().value;
          if (firstKey) jsonCache.delete(firstKey);
        }
        return parsed;
      } catch (err) {
        signal?.throwIfAborted();
        lastErr = err;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('诗词数据下载失败');
  })().finally(() => {
    jsonInflight.delete(path);
  });

  jsonInflight.set(path, task);
  return task;
}

/* ------------------------------------------------------------------ */
/* Pure normalizer for every chinese-poetry JSON schema family          */
/* ------------------------------------------------------------------ */

function asCleanString(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function extractLines(node: Record<string, any>): string[] | null {
  if (Array.isArray(node.paragraphs)) return toLines(node.paragraphs);
  if (Array.isArray(node.para)) return toLines(node.para);
  if (Array.isArray(node.content) && node.content.every((x) => typeof x === 'string')) return toLines(node.content);
  if (typeof node.content === 'string' && node.content.trim()) return toLines([node.content]);
  return null;
}

function toLines(raw: unknown[]): string[] {
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    for (const seg of item.split(/\r?\n/)) {
      const s = seg.trim();
      if (s) out.push(s);
    }
  }
  return out;
}

export function parsePoetryEntries(data: unknown, defaultAuthor = ''): PoemEntry[] {
  const out: PoemEntry[] = [];

  function walk(node: unknown, parentGroup: string, inheritedAuthor: string, depth: number): void {
    if (node == null) return;
    if (Array.isArray(node)) {
      for (const child of node) walk(child, parentGroup, inheritedAuthor, depth);
      return;
    }
    if (typeof node !== 'object') return;
    const n = node as Record<string, any>;
    const ownAuthor = asCleanString(n.author) || inheritedAuthor || defaultAuthor;
    const lines = extractLines(n);

    if (lines) {
      if (!lines.length) return;
      const titleRaw = asCleanString(n.title);
      const rhythmic = asCleanString(n.rhythmic);
      const chapterRaw = asCleanString(n.chapter);
      const sectionRaw = asCleanString(n.section);
      const chapterSection = [chapterRaw, sectionRaw].filter(Boolean).join(' · ');
      const group = chapterSection || parentGroup || undefined;

      if (titleRaw) {
        out.push({ title: titleRaw, author: ownAuthor, lines, group, rhythmic: rhythmic || undefined });
      } else if (rhythmic) {
        out.push({ title: rhythmic, author: ownAuthor, lines, group, rhythmic });
      } else if (chapterRaw) {
        if (ownAuthor) {
          // e.g. qianjiashi / guwenguanzhi leaves: { chapter: poemTitle, author, paragraphs }
          out.push({ title: chapterRaw, author: ownAuthor, lines, group: parentGroup || undefined });
        } else {
          // e.g. lunyu / mengzi / dizigui: { chapter: chapterName, paragraphs }
          out.push({ title: '', author: '', lines, group: chapterRaw, passage: true });
        }
      } else {
        out.push({ title: '', author: ownAuthor, lines, group, passage: !rhythmic });
      }
      return;
    }

    if (Array.isArray(n.content)) {
      const nextGroup = depth === 0
        ? parentGroup
        : asCleanString(n.title) || asCleanString(n.type) || asCleanString(n.chapter) || parentGroup;
      walk(n.content, nextGroup, ownAuthor, depth + 1);
    }
  }

  walk(data, '', '', 0);
  return out;
}

function loadCollectionRows(col: PoetryCollectionMeta, signal?: AbortSignal, timeoutMs = 15000): Promise<CachedPoemRow[]> {
  const hit = entriesCache.get(col.id);
  if (hit && hit.expires > Date.now()) return Promise.resolve(hit.rows);
  const inflight = entriesInflight.get(col.id);
  if (inflight) return inflight;

  const task = (async () => {
    const docs = await Promise.all(col.paths.map((p) => fetchPoetryJson(p, signal, timeoutMs)));
    const entries = docs.flatMap((doc) => parsePoetryEntries(doc, col.defaultAuthor ?? ''));
    const rows: CachedPoemRow[] = entries.map((entry) => ({
      entry,
      col,
      normAuthor: normalizeChineseQuery(entry.author || ''),
      normText: normalizeChineseQuery(`${entry.title}${entry.rhythmic && entry.rhythmic !== entry.title ? entry.rhythmic : ''}${entry.lines.join('')}`),
    }));
    entriesCache.set(col.id, { rows, expires: Date.now() + CACHE_TTL_MS });
    return rows;
  })().finally(() => {
    entriesInflight.delete(col.id);
  });

  entriesInflight.set(col.id, task);
  return task;
}

const SEARCH_CORPUS = POETRY_COLLECTIONS.filter((col) => col.corpus);

/* ------------------------------------------------------------------ */
/* Chapter builder: semantic <section> / <h3> / <p> formatting          */
/* ------------------------------------------------------------------ */

const WORD_CJK_RE = /[぀-ヿ㐀-䶿一-鿿豈-﫿]/g;
const LATIN_WORD_RE = /[A-Za-z0-9]+(?:'[A-Za-z]+)?/g;

function countWords(text: string): number {
  const cjk = text.match(WORD_CJK_RE)?.length ?? 0;
  const latin = text.replace(WORD_CJK_RE, ' ').match(LATIN_WORD_RE)?.length ?? 0;
  return cjk + latin;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface EntryBucket {
  groupLabel: string;
  entries: PoemEntry[];
}

export function buildPoetryChapters(
  entries: PoemEntry[],
  book: { id: string; title: string },
): ChapterContent[] {
  const usable = entries.filter((e) => e && Array.isArray(e.lines) && e.lines.length > 0);
  const buckets: EntryBucket[] = [];
  let current: PoemEntry[] = [];
  let currentGroup: string | undefined;
  let currentChars = 0;
  let currentHasGroup = false;

  const flush = () => {
    if (!current.length) return;
    buckets.push({ groupLabel: currentHasGroup ? (currentGroup ?? '') : '', entries: current });
    current = [];
    currentGroup = undefined;
    currentChars = 0;
    currentHasGroup = false;
  };

  for (const entry of usable) {
    const g = entry.group?.trim() || '';
    const chars = entry.lines.join('').length + entry.title.length;
    const isNamedGroup = Boolean(g);
    if (current.length > 0) {
      const groupChanged = isNamedGroup && g !== currentGroup;
      const groupTransition = isNamedGroup !== currentHasGroup && currentHasGroup && Boolean(currentGroup);
      if (groupChanged || groupTransition || current.length >= 20 || (currentChars + chars > 1800 && current.length >= 4)) {
        flush();
      }
    }
    currentGroup = g || currentGroup;
    if (isNamedGroup) currentHasGroup = true;
    current.push(entry);
    currentChars += chars;
  }
  flush();

  const chapters: ChapterContent[] = [];
  let cursor = 0;
  for (const bucket of buckets) {
    const start = cursor + 1;
    cursor += bucket.entries.length;
    const end = cursor;

    const passages: string[] = [];
    const plainLines: string[] = [];
    for (const e of bucket.entries) {
      const showTitle = Boolean(e.title);
      const meta = [
        e.rhythmic && e.rhythmic !== e.title ? e.rhythmic : '',
        e.author,
      ].filter(Boolean).join(' · ');

      let block = '<section>';
      if (showTitle) block += `<h3>${escapeHtml(e.title)}</h3>`;
      if (meta) block += `<p>${escapeHtml(meta)}</p>`;
      for (const line of e.lines) block += `<p>${escapeHtml(line)}</p>`;
      block += '</section>';
      passages.push(block);

      if (showTitle) plainLines.push(e.title);
      if (meta) plainLines.push(meta);
      plainLines.push(...e.lines);
    }

    const title = bucket.groupLabel
      ? bucket.groupLabel
      : start === end && bucket.entries[0].title
        ? bucket.entries[0].title
        : `${book.title}（${start}–${end}）`;
    const plainText = plainLines.join('\n').trim();
    if (!plainText) continue;
    const index = chapters.length;
    chapters.push({
      id: `${book.id}:${index}`,
      index,
      title,
      html: passages.join(''),
      plainText,
      wordCount: countWords(plainText),
    });
  }
  return chapters;
}

/* ------------------------------------------------------------------ */
/* Search over anthology catalog + poet virtual collections + lines    */
/* ------------------------------------------------------------------ */

function collectionBook(col: PoetryCollectionMeta, openingQuote?: string, descriptionExtra?: string): BookRecord {
  const id = `chinese_poetry:${col.id}`;
  return {
    id,
    source: 'chinese_poetry',
    sourceId: col.id,
    title: col.title,
    authors: col.authors.length ? col.authors : [],
    language: 'zh',
    description: descriptionExtra ? `${col.description}（${descriptionExtra}）` : col.description,
    subjects: col.subjects,
    openingQuote,
    coverAccent: pickCoverAccent(id),
    formats: {},
    copyright: {
      tier: 'public_domain',
      readableInApp: true,
      label: '公版全文',
      licenseName: 'Public Domain Poems · chinese-poetry',
      attributionUrl: REPO_HOME,
      notice: '源自开源 chinese-poetry 中华诗词数据集，古代诗词原作属公有领域，可在应用内阅读。',
    },
  };
}

function poetBook(author: string, entries: PoemEntry[]): BookRecord {
  const id = `chinese_poetry:poet:${author}`;
  const first = entries[0];
  const quote = first
    ? `${first.title && first.title !== first.lines[0] ? `${first.title} · ` : ''}${first.lines[0]}`.slice(0, 90)
    : undefined;
  return {
    id,
    source: 'chinese_poetry',
    sourceId: `poet:${encodeURIComponent(author)}`,
    title: `${author}诗词选`,
    authors: [author],
    language: 'zh',
    description: `汇编 ${author} 作品 ${entries.length} 篇，选自唐诗三百首、宋词三百首、诗经、楚辞等公开选本。`,
    subjects: ['诗词精选', author],
    openingQuote: quote,
    coverAccent: pickCoverAccent(id),
    formats: {},
    copyright: {
      tier: 'public_domain',
      readableInApp: true,
      label: '公版全文',
      licenseName: 'Public Domain Poems · chinese-poetry',
      attributionUrl: REPO_HOME,
      notice: '古代诗人公版作品精选汇编，可在应用内阅读。',
    },
  };
}

export function filterPoetryCatalog(
  collections: PoetryCollectionMeta[],
  query: string,
  limit = 20,
): BookRecord[] {
  const nq = normalizeChineseQuery(query ?? '');
  if (!nq) return [];
  const scored: Array<{ col: PoetryCollectionMeta; score: number }> = [];
  for (const col of collections) {
    const nt = normalizeChineseQuery(col.title);
    const aliasNorms = col.aliases.map(normalizeChineseQuery).filter(Boolean);
    let score = 0;
    if (nt === nq) score = 100;
    else if (aliasNorms.includes(nq)) score = 85;
    else if (nt.startsWith(nq)) score = 75;
    else if (nt.includes(nq)) score = 65;
    else if (aliasNorms.some((a) => a.includes(nq))) score = 45;
    else if (col.authors.some((a) => normalizeChineseQuery(a) === nq)) score = 40;
    if (score > 0) scored.push({ col, score });
  }
  scored.sort((a, b) => b.score - a.score || a.col.title.length - b.col.title.length);
  return scored.slice(0, Math.max(1, limit)).map(({ col }) => collectionBook(col));
}

export async function searchChinesePoetry(query: SearchQuery, signal?: AbortSignal): Promise<BookRecord[]> {
  const q = query.query?.trim() ?? '';
  if (!q) return [];
  const nq = normalizeChineseQuery(q);
  if (!nq) return [];
  const limit = Math.max(1, Math.min(query.limitPerSource ?? 20, 60));
  const timeoutMs = Math.max(query.timeoutMs ?? 12000, 12000);

  // 1) Static collection matches (instant, zero network dependency for name queries).
  const results = new Map<string, { book: BookRecord; score: number }>();
  const staticMatches = filterPoetryCatalog(POETRY_COLLECTIONS, q, 100);
  for (const book of staticMatches) {
    const col = POETRY_COLLECTIONS.find((c) => c.id === book.sourceId)!;
    const nt = normalizeChineseQuery(col.title);
    const aliasNorms = col.aliases.map(normalizeChineseQuery);
    const score = nt === nq ? 110 : aliasNorms.includes(nq) ? 92 : nt.startsWith(nq) ? 82 : nt.includes(nq) ? 72 : 50;
    results.set(book.id, { book, score });
  }

  // 2) Load lightweight poetry corpora (cached 30 min) to match poets and poem lines.
  const settled = await Promise.allSettled(SEARCH_CORPUS.map((col) => loadCollectionRows(col, signal, timeoutMs)));
  const loadedRows: CachedPoemRow[] = [];
  let loadedCount = 0;
  for (const r of settled) {
    if (r.status === 'fulfilled') {
      loadedCount += 1;
      loadedRows.push(...r.value);
    }
  }

  if (loadedCount === 0) {
    if (results.size > 0) return [...results.values()].sort((a, b) => b.score - a.score).slice(0, limit).map((r) => r.book);
    throw new Error('中华诗词数据暂时无法连接，请稍后重试');
  }

  // Poet grouping (skip giant anonymous bucket unless explicitly searched).
  const poets = new Map<string, { author: string; norm: string; rows: CachedPoemRow[] }>();
  const contentColHits = new Map<string, { count: number; quote?: string }>();

  for (const row of loadedRows) {
    const { entry, col, normAuthor, normText } = row;
    if (normAuthor) {
      const isPoetHit = normAuthor === nq || (nq.length >= 2 && normAuthor.includes(nq));
      if (isPoetHit) {
        const isAnon = /^(佚名|无名氏|無名氏)$/.test(entry.author) && nq !== '佚名' && nq !== '无名氏';
        if (!isAnon) {
          let group = poets.get(entry.author);
          if (!group) {
            group = { author: entry.author, norm: normAuthor, rows: [] };
            poets.set(entry.author, group);
          }
          if (group.rows.length < 400) group.rows.push(row);
          // Also surface source anthologies containing this poet's poems.
          const book = collectionBook(col);
          const prev = results.get(book.id);
          if (!prev || prev.score < 62) results.set(book.id, { book, score: Math.max(prev?.score ?? 0, 62) });
        }
      }
    }

    if (nq.length >= 2 && normText.includes(nq)) {
      const key = col.id;
      const hit = contentColHits.get(key);
      const poemLabel = entry.title ? `${entry.title}：` : '';
      const quote = `${poemLabel}${entry.lines[0] ?? ''}`.slice(0, 90);
      if (hit) hit.count += 1;
      else contentColHits.set(key, { count: 1, quote });
    }
  }

  // Attach content-match quotes/scores to anthology results.
  for (const [colId, hit] of contentColHits) {
    const col = POETRY_COLLECTIONS.find((c) => c.id === colId);
    if (!col) continue;
    const book = collectionBook(col, hit.quote, `含匹配作品 ${hit.count} 篇`);
    const prev = results.get(book.id);
    results.set(book.id, { book, score: Math.max(prev?.score ?? 0, prev ? 68 : 38) });
  }

  // Poet virtual anthology records (李白, 杜甫, 苏轼 ...).
  const poetGroups = [...poets.values()].sort((a, b) => {
    const aExact = a.norm === nq ? 1 : 0;
    const bExact = b.norm === nq ? 1 : 0;
    return bExact - aExact || b.rows.length - a.rows.length;
  }).slice(0, 4);

  for (const pg of poetGroups) {
    const entries = pg.rows.map((r) => r.entry);
    const book = poetBook(pg.author, entries);
    const score = pg.norm === nq ? 105 : 88;
    results.set(book.id, { book, score });
  }

  return [...results.values()]
    .sort((a, b) => b.score - a.score || a.book.title.length - b.book.title.length)
    .slice(0, limit)
    .map((r) => r.book);
}

/* ------------------------------------------------------------------ */
/* Chapter loading                                                     */
/* ------------------------------------------------------------------ */

export async function fetchPoetryChapters(book: BookRecord, signal?: AbortSignal): Promise<ChapterContent[]> {
  const sourceId = book.sourceId || book.id.replace(/^chinese_poetry:/, '');

  if (sourceId.startsWith('poet:')) {
    const rawAuthor = sourceId.slice('poet:'.length);
    let authorName = rawAuthor;
    try {
      authorName = decodeURIComponent(rawAuthor);
    } catch {
      /* rawAuthor is plain text */
    }
    const targetNorm = normalizeChineseQuery(authorName);
    const settled = await Promise.allSettled(SEARCH_CORPUS.map((col) => loadCollectionRows(col, signal)));
    const matched: PoemEntry[] = [];
    const relaxed: PoemEntry[] = [];
    for (const s of settled) {
      if (s.status !== 'fulfilled') continue;
      for (const row of s.value) {
        if (!row.normAuthor) continue;
        if (row.normAuthor === targetNorm) matched.push(row.entry);
        else if (targetNorm.length >= 2 && row.normAuthor.includes(targetNorm)) relaxed.push(row.entry);
      }
    }
    const entries = matched.length ? matched : relaxed;
    if (!entries.length) throw new Error(`未在公开诗集中找到「${authorName}」的收录作品`);
    const chapters = buildPoetryChapters(entries, book);
    if (!chapters.length) throw new Error('未能构建诗人作品集章节');
    return chapters;
  }

  const col = POETRY_COLLECTIONS.find((c) =>
    c.id === sourceId || `chinese_poetry:${c.id}` === book.id || c.id === book.sourceId,
  );
  if (col) {
    const rows = await loadCollectionRows(col, signal);
    const chapters = buildPoetryChapters(rows.map((r) => r.entry), book);
    if (!chapters.length) throw new Error(`未能解析「${col.title}」诗词内容`);
    return chapters;
  }

  // Fallback for ad-hoc repo JSON paths or formats.json.
  const pathCandidate = sourceId.endsWith('.json') ? sourceId : '';
  if (pathCandidate) {
    const data = await fetchPoetryJson(pathCandidate, signal);
    const entries = parsePoetryEntries(data, book.authors[0] ?? '');
    const chapters = buildPoetryChapters(entries, book);
    if (!chapters.length) throw new Error('未能从该 JSON 中解析出诗词条目');
    return chapters;
  }

  throw new Error('未知的中华诗词选本标识');
}
