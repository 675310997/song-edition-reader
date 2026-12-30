import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import type { CustomOpdsFeed, CustomRuleSource } from '../shared/types';
import { isCapacitorNative, readMobileText } from './capacitorHttp';

export interface MobileSources {
  customOpdsFeeds: CustomOpdsFeed[];
  customRuleSources: CustomRuleSource[];
}

export function sliceUtf16Safe(text: string, maxChars = 256 * 1024): string[] {
  if (!Number.isSafeInteger(maxChars) || maxChars < 1) throw new RangeError('分块大小必须为正整数');
  const parts: string[] = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + maxChars, text.length);
    const high = text.charCodeAt(end - 1);
    const low = text.charCodeAt(end);
    if (high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff) {
      end += end === start + 1 ? 1 : -1;
    }
    parts.push(text.slice(start, end));
    start = end;
  }
  return parts;
}

function parse(text: string): MobileSources {
  const data = JSON.parse(text);
  if (data?.version !== 1 || !Array.isArray(data.customOpdsFeeds) || !Array.isArray(data.customRuleSources)) {
    throw new SyntaxError('书源文件格式错误');
  }
  return { customOpdsFeeds: data.customOpdsFeeds, customRuleSources: data.customRuleSources };
}

const storeName = 'custom_sources';
async function indexedSources(json?: string): Promise<string | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('lumina-folio-custom-sources', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<string | undefined>((resolve, reject) => {
      const tx = db.transaction(storeName, json === undefined ? 'readonly' : 'readwrite');
      const store = tx.objectStore(storeName);
      const request = json === undefined ? store.get('v1') : store.put(json, 'v1');
      // 请求成功后仍可能因配额不足而回滚，必须等待事务提交。
      tx.oncomplete = () => resolve(json === undefined ? request.result : undefined);
      tx.onabort = () => reject(tx.error ?? new Error('浏览器书源存储失败'));
    });
  } finally {
    db.close();
  }
}

const directory = Directory.Data;
const primary = 'folio-sources/custom-sources.json';
const backup = 'folio-sources/custom-sources.bak.json';
const temp = 'folio-sources/custom-sources.tmp.json';
const copyOptions = (from: string, to: string) => ({ from, to, directory, toDirectory: directory });

function missing(error: unknown) {
  const e = error as { code?: string; message?: string };
  if (e?.code) return e.code === 'OS-PLUG-FILE-0008' || e.code === 'ENOENT';
  return /does not exist|no such file|file not found|^not found$/i.test(e?.message ?? String(error));
}

async function readSources(path: string): Promise<MobileSources | undefined> {
  for (let i = 0; ; i++) {
    let text: string;
    try {
      text = await readMobileText(path, directory);
    } catch (error) {
      const { code, message } = error as { code?: string; message?: string };
      if (/\b(EBUSY|EAGAIN|EPERM|EMFILE)\b/.test([code, message].join(' '))) {
        if (i >= 4) throw error;
        await new Promise(resolve => setTimeout(resolve, 25 * (i + 1)));
        continue;
      }
      if (missing(error)) return undefined;
      throw error;
    }
    return parse(text);
  }
}

function destinationExists(error: unknown) {
  const e = error as { code?: string; message?: string };
  return e?.code === 'EEXIST' || /already exists|destination exists|EEXIST/i.test(e?.message ?? String(error));
}

async function backupFile(from: string) {
  try {
    const { size } = await Filesystem.stat({ path: from, directory });
    const copy = () => Filesystem.copy(copyOptions(from, backup));
    try { await copy(); } catch (error) {
      if (!destinationExists(error)) throw error;
      // 只有原件仍然完好时，才允许旧插件先移除过期备份再复制。
      await Filesystem.deleteFile({ path: backup, directory });
      await copy();
    }
    if (!size || (await Filesystem.stat({ path: backup, directory })).size !== size) {
      throw new Error('书源备份大小不符');
    }
  } catch (error) {
    throw new Error('书源备份失败，已保留原件', { cause: error });
  }
}

export function createCustomSourceStorage() {
  const browser = !isCapacitorNative() && typeof indexedDB !== 'undefined';
  let validPrimary = false;
  let recovered = false;
  let onlyTemp = false;

  async function load(): Promise<MobileSources | undefined> {
    if (browser) {
      const value = await indexedSources();
      return value === undefined ? undefined : parse(value);
    }
    try {
      let corrupt: SyntaxError | undefined;
      const data = await readSources(primary).catch(error => {
        if (!(error instanceof SyntaxError)) throw error;
        corrupt = error;
        return undefined;
      });
      if (data) {
        validPrimary = true;
        return data;
      }
      const saved = await readSources(backup);
      if (saved) {
        recovered = true;
        return saved;
      }
      if (corrupt) throw corrupt;
      // 仅主文件和备份均不存在时，才允许使用未完成替换的临时文件。
      const pending = await readSources(temp);
      onlyTemp = !!pending;
      return pending;
    } catch (error) {
      throw new Error('无法读取自定义书源及备份，请检查 folio-sources 目录', { cause: error });
    }
  }

  async function save(data: MobileSources) {
    const json = JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), ...data });
    if (browser) {
      await indexedSources(json);
      return;
    }
    const chunks = sliceUtf16Safe(json);
    const options = { path: temp, directory, encoding: Encoding.UTF8 };
    // 唯一可用的临时文件在下一次分块写入前也必须有备份。
    if (onlyTemp) {
      await backupFile(temp);
      onlyTemp = false;
      recovered = true;
    }
    let replacing = false;
    try {
      await Filesystem.writeFile({ ...options, recursive: true, data: chunks[0] });
      for (let i = 1; i < chunks.length; i++) {
        await Filesystem.appendFile({ ...options, data: chunks[i] });
      }
      if (validPrimary) await backupFile(primary);
      const safeBackup = validPrimary || recovered;
      const replace = () => Filesystem.rename(copyOptions(temp, primary));
      replacing = true;
      try {
        await replace();
      } catch (error) {
        if (!safeBackup || !destinationExists(error)) throw error;
        await Filesystem.deleteFile({ path: primary, directory });
        try { await replace(); } catch (retryError) {
          await Filesystem.copy(copyOptions(backup, primary)).catch(() => {});
          throw retryError;
        }
      }
      validPrimary = true;
      recovered = false;
    } catch (error) {
      if (replacing) {
        // Android 在 renameTo 前可能已删除目标。主文件缺失或状态不明时保留完整临时文件。
        try { await Filesystem.stat({ path: primary, directory }); } catch (statError) {
          if (missing(statError)) {
            recovered = validPrimary || recovered;
            validPrimary = false;
            onlyTemp = !recovered;
          }
          throw error;
        }
      }
      await Filesystem.deleteFile({ path: temp, directory }).catch(() => {});
      throw error;
    }
  }
  return { load, save };
}
