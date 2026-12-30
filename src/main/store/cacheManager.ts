import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { DEFAULT_CACHE_SETTINGS } from '../../shared/constants';
import type { CacheSettings, CacheStats } from '../../shared/types';
import { hashBookId } from './libraryStore';

interface Entry {
  bookId: string;
  lastAccessedAt: number;
  sizeBytes: number;
  isLocal: boolean;
}
type Index = Record<string, Entry>;
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

async function diskBytes(dir: string): Promise<number> {
  let size = 0;
  for (const item of await fs.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, item.name);
    if (item.isDirectory()) size += await diskBytes(file);
    else if (item.isFile()) size += (await fs.lstat(file)).size;
  }
  return size;
}

export function createCacheManager(booksDir: string) {
  const root = path.resolve(booksDir);
  const file = path.join(root, 'cache-index.json');
  let lastCleanupAt: string | undefined;
  let evictedCount = 0;
  // 每次从最新索引开始读改写，避免并行加载或清理时丢掉其他书的记录。
  let queue = Promise.resolve();
  function serial<T>(work: () => Promise<T>) {
    const result = queue.then(work);
    queue = result.then(() => undefined, () => undefined);
    return result;
  }
  async function readIndex(): Promise<Index> {
    try {
      const data = JSON.parse(await fs.readFile(file, 'utf8'));
      if (data && typeof data === 'object' && !Array.isArray(data)) return data;
    } catch (error) {
      if (!missing(error) && !(error instanceof SyntaxError)) throw error;
    }
    return {};
  }
  async function save(index: Index) {
    await fs.mkdir(root, { recursive: true });
    const temp = file + '.' + randomUUID() + '.tmp';
    await fs.writeFile(temp, JSON.stringify(index), { flag: 'wx' });
    await fs.rename(temp, file);
  }
  async function scan(previous: Index) {
    const index: Index = {};
    const dirs = await fs.readdir(root, { withFileTypes: true }).catch(error => {
      if (missing(error)) return [];
      throw error;
    });
    // 导入原件在 16 位目录，旧版本的本地 PDF 缓存可能只有 book.pdf，没有元数据。
    const imports = new Map<string, string>();
    for (const dir of dirs) {
      if (!dir.isDirectory() || !/^[a-f0-9]{16}$/i.test(dir.name)) continue;
      const id = 'local:' + dir.name;
      imports.set(hashBookId(id), id);
    }
    for (const { name } of dirs.filter(dir => dir.isDirectory() && /^[a-f0-9]{32}$/i.test(dir.name))) {
      const dir = path.join(root, name);
      const old = previous[name];
      try {
        const stat = await fs.lstat(dir);
        if (!stat.isDirectory()) continue;
        const files = await fs.readdir(dir, { withFileTypes: true });
        if (files.some(f => /^source\./i.test(f.name) || f.isSymbolicLink())) continue;
        const content = files.some(f => f.name === 'content.json' && f.isFile());
        if (!old && !content && !files.some(f => f.name === 'book.pdf' && f.isFile())) continue;
        let bookId = imports.get(name) ?? (typeof old?.bookId === 'string' ? old.bookId : '');
        if (!bookId && content) {
          try {
            const data = JSON.parse(await fs.readFile(path.join(dir, 'content.json'), 'utf8'));
            if (typeof data?.bookId === 'string') bookId = data.bookId;
            if (data?.source === 'local') bookId = 'local:' + name;
          } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
        }
        const isLocal = old?.isLocal === true || bookId.startsWith('local:');
        const time = typeof old?.lastAccessedAt === 'string' ? Date.parse(old.lastAccessedAt) : old?.lastAccessedAt;
        index[name] = {
          bookId: bookId || 'orphan:' + name, isLocal,
          lastAccessedAt: Number.isFinite(time) ? time : stat.mtimeMs,
          sizeBytes: isLocal ? old?.sizeBytes ?? 0 : await diskBytes(dir),
        };
      } catch (error) { if (!missing(error)) throw error; }
    }
    return index;
  }

  async function measure(action: 'stats' | 'cleanup' | 'clear', settings = DEFAULT_CACHE_SETTINGS): Promise<CacheStats> {
    const previous = await readIndex();
    const index = await scan(previous);
    const books = Object.entries(index).filter(([, entry]) => !entry.isLocal);
    let totalBytes = books.reduce((sum, [, entry]) => sum + entry.sizeBytes, 0);
    let bookCount = books.length;
    if (action !== 'stats') {
      const cutoff = Date.now() - settings.ttlDays * 86400000;
      const limit = settings.maxSizeMb * 1024 * 1024;
      // 时间从旧到新排列，先处理所有过期项，再按同一顺序释放超额空间。
      books.sort((a, b) => a[1].lastAccessedAt - b[1].lastAccessedAt);
      for (const [name, entry] of books) {
        if (action !== 'clear' && entry.lastAccessedAt >= cutoff && totalBytes <= limit) break;
        const dir = path.resolve(root, name);
        if (path.relative(root, dir) !== name || entry.bookId.startsWith('local:')) continue;
        try {
          if (!(await fs.lstat(dir)).isDirectory()) continue;
          const realRoot = await fs.realpath(root);
          if (path.relative(realRoot, await fs.realpath(dir)) !== name) continue;
          await fs.rm(dir, { recursive: true });
        } catch (error) { if (!missing(error)) throw error; }
        delete index[name];
        totalBytes -= entry.sizeBytes;
        bookCount--;
      }
      evictedCount = books.length - bookCount;
      lastCleanupAt = new Date().toISOString();
    }
    if ((!settings.memoryOnly || action === 'clear' || (action === 'cleanup' && evictedCount > 0)) &&
      JSON.stringify(previous) !== JSON.stringify(index)) {
      await save(index);
    }
    return { totalBytes, bookCount, evictedCount, lastCleanupAt, memoryOnly: settings.memoryOnly };
  }

  return {
    touchEntry(bookId: string, sizeBytes: number, isLocal: boolean) {
      return serial(async () => {
        const index = await readIndex();
        index[hashBookId(bookId)] = {
          bookId, sizeBytes, isLocal: isLocal || bookId.startsWith('local:'), lastAccessedAt: Date.now(),
        };
        await save(index);
      });
    },
    getStats: (settings?: CacheSettings) => serial(() => measure('stats', settings)),
    cleanup: (settings?: CacheSettings) => serial(() => measure('cleanup', settings)),
    clearOnlineCache: (settings?: CacheSettings) => serial(() => measure('clear', settings)),
  };
}
