import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createCacheManager } from '../src/main/store/cacheManager';
import { loadBookContent, clearOnlineMemoryCache } from '../src/main/content/bookLoader';
import { hashBookId } from '../src/main/store/libraryStore';
import type { BookRecord } from '../src/shared/types';

function writeOnlineBookDir(booksDir: string, bookId: string, payloadBytes: number) {
  const hash = hashBookId(bookId);
  const dir = path.join(booksDir, hash);
  mkdirSync(dir, { recursive: true });
  const pad = 'x'.repeat(Math.max(10, payloadBytes));
  writeFileSync(
    path.join(dir, 'content.json'),
    JSON.stringify({ bookId, source: 'gutenberg', schemaVersion: 3, chapters: [], pad }),
    'utf8',
  );
  return dir;
}

describe('createCacheManager', () => {
  let tempDir: string;
  let booksDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'folio-cache-'));
    booksDir = path.join(tempDir, 'books');
    mkdirSync(booksDir, { recursive: true });
  });

  afterEach(() => {
    clearOnlineMemoryCache(booksDir);
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('tracks online cached books and discovers orphan 32-hex cache directories', async () => {
    const manager = createCacheManager(booksDir);
    const dirA = writeOnlineBookDir(booksDir, 'gutenberg:1342', 1024);
    const dirOrphan = writeOnlineBookDir(booksDir, 'gutenberg:205', 2048);

    await manager.touchEntry('gutenberg:1342', 1024, false);
    const stats = await manager.getStats();
    expect(existsSync(dirA)).toBe(true);
    expect(existsSync(dirOrphan)).toBe(true);
    expect(stats.bookCount).toBe(2);
    expect(stats.totalBytes).toBeGreaterThan(3000);
  });

  it('evicts books older than ttlDays during cleanup while keeping fresh books', async () => {
    const manager = createCacheManager(booksDir);
    const expiredDir = writeOnlineBookDir(booksDir, 'gutenberg:1', 512);
    const freshDir = writeOnlineBookDir(booksDir, 'gutenberg:2', 512);

    const oldMs = Date.now() - 10 * 86_400_000;
    const nowMs = Date.now();
    writeFileSync(
      path.join(booksDir, 'cache-index.json'),
      JSON.stringify({
        [hashBookId('gutenberg:1')]: { bookId: 'gutenberg:1', lastAccessedAt: oldMs, sizeBytes: 512, isLocal: false },
        [hashBookId('gutenberg:2')]: { bookId: 'gutenberg:2', lastAccessedAt: nowMs, sizeBytes: 512, isLocal: false },
      }),
      'utf8',
    );

    const stats = await manager.cleanup({ ttlDays: 7, maxSizeMb: 300, memoryOnly: false });
    expect(existsSync(expiredDir)).toBe(false);
    expect(existsSync(freshDir)).toBe(true);
    expect(stats.bookCount).toBe(1);
    expect(stats.evictedCount).toBe(1);
    expect(stats.lastCleanupAt).toBeTruthy();

    // Even when memoryOnly is enabled, startup cleanup still evicts pre-existing expired disk caches.
    const expiredLaterDir = writeOnlineBookDir(booksDir, 'gutenberg:legacy-expired', 512);
    writeFileSync(
      path.join(booksDir, 'cache-index.json'),
      JSON.stringify({
        [hashBookId('gutenberg:legacy-expired')]: { bookId: 'gutenberg:legacy-expired', lastAccessedAt: oldMs, sizeBytes: 512, isLocal: false },
      }),
      'utf8',
    );
    const memStats = await manager.cleanup({ ttlDays: 7, maxSizeMb: 300, memoryOnly: true });
    expect(existsSync(expiredLaterDir)).toBe(false);
    expect(memStats.evictedCount).toBe(1);
  });

  it('evicts least-recently-used books first when exceeding maxSizeMb', async () => {
    const manager = createCacheManager(booksDir);
    const oldestDir = writeOnlineBookDir(booksDir, 'gutenberg:old', 700_000);
    const midDir = writeOnlineBookDir(booksDir, 'gutenberg:mid', 700_000);
    const newestDir = writeOnlineBookDir(booksDir, 'gutenberg:new', 700_000);

    const now = Date.now();
    writeFileSync(
      path.join(booksDir, 'cache-index.json'),
      JSON.stringify({
        [hashBookId('gutenberg:old')]: { bookId: 'gutenberg:old', lastAccessedAt: now - 30_000, sizeBytes: 700_000, isLocal: false },
        [hashBookId('gutenberg:mid')]: { bookId: 'gutenberg:mid', lastAccessedAt: now - 20_000, sizeBytes: 700_000, isLocal: false },
        [hashBookId('gutenberg:new')]: { bookId: 'gutenberg:new', lastAccessedAt: now - 10_000, sizeBytes: 700_000, isLocal: false },
      }),
      'utf8',
    );

    // 1 MB cap fits only 1 of the three ~700 KB entries; oldest & mid must be evicted.
    const stats = await manager.cleanup({ ttlDays: 30, maxSizeMb: 1, memoryOnly: false });
    expect(existsSync(oldestDir)).toBe(false);
    expect(existsSync(midDir)).toBe(false);
    expect(existsSync(newestDir)).toBe(true);
    expect(stats.bookCount).toBe(1);
    expect(stats.evictedCount).toBe(2);
  });

  it('never evicts local: imported books on cleanup or clearOnlineCache', async () => {
    const manager = createCacheManager(booksDir);
    const onlineDir = writeOnlineBookDir(booksDir, 'gutenberg:1342', 1024);

    // Imported original in 16-hex dir + parsed cache in 32-hex dir.
    const localSlug = 'abcdef0123456789';
    const localBookId = `local:${localSlug}`;
    const importDir = path.join(booksDir, localSlug);
    mkdirSync(importDir, { recursive: true });
    writeFileSync(path.join(importDir, 'source.txt'), 'Local user manuscript', 'utf8');

    const localCacheDir = path.join(booksDir, hashBookId(localBookId));
    mkdirSync(localCacheDir, { recursive: true });
    writeFileSync(
      path.join(localCacheDir, 'content.json'),
      JSON.stringify({ bookId: localBookId, source: 'local', schemaVersion: 3, chapters: [] }),
      'utf8',
    );
    await manager.touchEntry(localBookId, 500, true);
    await manager.touchEntry('gutenberg:1342', 1024, false);

    const afterClear = await manager.clearOnlineCache({ ttlDays: 7, maxSizeMb: 300, memoryOnly: false });
    expect(existsSync(onlineDir)).toBe(false);
    expect(existsSync(importDir)).toBe(true);
    expect(existsSync(localCacheDir)).toBe(true);
    expect(afterClear.bookCount).toBe(0);
    expect(afterClear.totalBytes).toBe(0);
  });

  it('writes zero cache files to disk when memoryOnly is enabled in loadBookContent', async () => {
    const localSlug = '1234567890abcdef';
    const importDir = path.join(booksDir, localSlug);
    mkdirSync(importDir, { recursive: true });
    const srcPath = path.join(importDir, 'source.txt');
    writeFileSync(srcPath, 'Chapter 1\nMemory-only reading should never write content.json.', 'utf8');

    const book: BookRecord = {
      id: `local:${localSlug}`,
      source: 'local',
      sourceId: localSlug,
      title: 'Memory Book',
      authors: ['Author'],
      language: 'en',
      coverAccent: '#3E5A5B',
      localPath: srcPath,
      formats: { txt: srcPath },
      copyright: {
        tier: 'local_user',
        readableInApp: true,
        label: '本地导入',
        licenseName: 'Local',
        attributionUrl: '',
        notice: '',
      },
    };

    const manager = createCacheManager(booksDir);
    const first = await loadBookContent(book, booksDir, undefined, {
      cacheSettings: { ttlDays: 7, maxSizeMb: 300, memoryOnly: true },
      cacheManager: manager,
    });
    expect(first.fromCache).toBe(false);
    expect(first.chapters.length).toBeGreaterThan(0);

    // No 32-hex cache folder or cache-index.json should exist on disk.
    expect(readdirSync(booksDir)).toEqual([localSlug]);

    // Second read hits memory cache without writing to disk.
    const second = await loadBookContent(book, booksDir, undefined, {
      cacheSettings: { ttlDays: 7, maxSizeMb: 300, memoryOnly: true },
      cacheManager: manager,
    });
    expect(second.fromCache).toBe(true);
    expect(readdirSync(booksDir)).toEqual([localSlug]);
  });
});
