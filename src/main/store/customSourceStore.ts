import { randomUUID } from 'node:crypto';
import { copyFileSync, promises as fs, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CustomOpdsFeed, CustomRuleSource } from '../../shared/types';

export interface CustomSources {
  customOpdsFeeds: CustomOpdsFeed[];
  customRuleSources: CustomRuleSource[];
}

function retryable(error: unknown, attempt: number) {
  return attempt < 4 && ['EPERM', 'EBUSY', 'EACCES', 'EAGAIN', 'EMFILE'].includes((error as NodeJS.ErrnoException).code ?? '');
}

function retrySync<T>(run: () => T): T {
  for (let i = 0; ; i++) {
    try { return run(); } catch (error) {
      if (!retryable(error, i)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (i + 1));
    }
  }
}

function replaceSync(from: string, to: string) {
  retrySync(() => renameSync(from, to));
}

async function replace(from: string, to: string) {
  for (let i = 0; ; i++) {
    try { return await fs.rename(from, to); } catch (error) {
      if (!retryable(error, i)) throw error;
      await new Promise(resolve => setTimeout(resolve, 20 * (i + 1)));
    }
  }
}

export function createCustomSourceStore(userDataDir: string, validate?: (sources: CustomSources) => boolean) {
  const file = path.join(userDataDir, 'custom-sources.json');
  const backup = file + '.bak';
  let data: CustomSources = { customOpdsFeeds: [], customRuleSources: [] };
  let exists = false;
  let validPrimary = false;
  let loadError: Error | undefined;
  let queue = Promise.resolve();
  let pending = 0;

  function read(filename: string): CustomSources {
    const parsed = JSON.parse(retrySync(() => readFileSync(filename, 'utf8')));
    if (parsed?.version !== 1 || !Array.isArray(parsed.customOpdsFeeds) || !Array.isArray(parsed.customRuleSources) ||
        (validate && !validate(parsed))) throw new SyntaxError('书源文件格式错误');
    return { customOpdsFeeds: parsed.customOpdsFeeds, customRuleSources: parsed.customRuleSources };
  }

  try {
    data = read(file);
    exists = validPrimary = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      exists = true;
      if (error instanceof SyntaxError) {
        try { data = read(backup); } catch {
          loadError = new Error('无法读取自定义书源及备份，请检查 custom-sources.json 和 .bak 文件', { cause: error });
        }
      } else {
        loadError = new Error('无法读取自定义书源，请检查 custom-sources.json 的访问权限或占用情况', { cause: error });
      }
    }
  }

  function saveRejected(rejected: CustomSources) {
    if (!rejected.customOpdsFeeds.length && !rejected.customRuleSources.length) return;
    const target = path.join(userDataDir, 'custom-sources.rejected.json');
    const temp = target + '.' + randomUUID() + '.tmp';
    try {
      writeFileSync(temp, JSON.stringify(rejected), { flag: 'wx', flush: true });
      replaceSync(temp, target);
    } catch (error) {
      try { unlinkSync(temp); } catch {}
      // 交由迁移入口保留旧设置，避免隔离失败后丢失被拒绝的条目。
      throw error;
    }
  }

  function load() {
    if (loadError) throw loadError;
    return { exists, data };
  }

  function prepare(patch: Partial<CustomSources>) {
    const next = { ...load().data, ...patch };
    const temp = file + '.' + randomUUID() + '.tmp';
    const json = JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), ...next });
    return { next, temp, json };
  }

  function saveSync(patch: Partial<CustomSources>) {
    if (pending) throw new Error('正在异步保存书源，请稍后再试');
    const { next, temp, json } = prepare(patch);
    try {
      writeFileSync(temp, json, { flag: 'wx', flush: true });
      // 备份也先写临时文件，读自备份时绝不用损坏的主文件覆盖它。
      if (validPrimary) {
        try {
          copyFileSync(file, temp + '.bak');
          replaceSync(temp + '.bak', backup);
        } catch { try { unlinkSync(temp + '.bak'); } catch {} }
      }
      replaceSync(temp, file);
      data = next;
      exists = validPrimary = true;
    } catch (error) {
      try { unlinkSync(temp); } catch {}
      throw error;
    }
  }

  function saveAsync(patch: Partial<CustomSources>) {
    pending++;
    const work = queue.then(async () => {
      // 在队列内合并，避免两个同时提交的局部设置互相覆盖。
      const { next, temp, json } = prepare(patch);
      try {
        await fs.writeFile(temp, json, { flag: 'wx', flush: true });
        if (validPrimary) {
          try {
            await fs.copyFile(file, temp + '.bak');
            await replace(temp + '.bak', backup);
          } catch { await fs.unlink(temp + '.bak').catch(() => {}); }
        }
        await replace(temp, file);
        data = next;
        exists = validPrimary = true;
      } catch (error) {
        await fs.unlink(temp).catch(() => {});
        throw error;
      }
    }).finally(() => { pending--; });
    queue = work.catch(() => {});
    return work;
  }

  return { load, loadError, exists: () => exists, saveRejected, saveSync, saveAsync };
}
