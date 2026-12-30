import { parseCustomSourceImportAsync } from '../../shared/customSourceParser';
import type { CustomSourceImportResult } from '../../shared/types';
import CustomSourceWorker from './customSourceWorker?worker&inline';
import type { CustomSourceParseProgress, CustomSourceWorkerRequest, CustomSourceWorkerResponse } from './customSourceWorker';

export const CUSTOM_SOURCES_PAGE_SIZE = 50;
export const CUSTOM_IMPORT_ERRORS_PAGE_SIZE = 20;
export const LARGE_PASTE_THRESHOLD_CHARS = 200_000;

export interface AsyncCustomSourceParseOptions {
  defaultGroup?: string;
  sourceUrl?: string;
  knownByteLength?: number;
  maxBytes?: number;
  onProgress?: (p: CustomSourceParseProgress) => void;
}

export interface AsyncCustomSourceParseJob {
  promise: Promise<CustomSourceImportResult>;
  cancel: () => void;
}

export function createCustomSourceAbortError(): Error {
  return new DOMException('Aborted', 'AbortError');
}

export function isAbortError(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { name?: unknown }).name === 'AbortError';
}

let parseJobSeq = 0;

export function startAsyncCustomSourceParse(
  rawText: string,
  opts: AsyncCustomSourceParseOptions = {},
): AsyncCustomSourceParseJob {
  const { defaultGroup, sourceUrl, knownByteLength, maxBytes, onProgress } = opts;
  const id = `custom-parse-${Date.now()}-${++parseJobSeq}`;
  const controller = new AbortController();

  let worker: Worker | null = null;
  let settled = false;
  let canceled = false;
  let fallbackStarted = false;
  let resolvePromise!: (result: CustomSourceImportResult) => void;
  let rejectPromise!: (reason: unknown) => void;

  const promise = new Promise<CustomSourceImportResult>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });

  const emitProgress = (p: CustomSourceParseProgress) => {
    if (settled || canceled || !onProgress) return;
    try {
      onProgress(p);
    } catch {
      // UI progress callbacks must never break parsing.
    }
  };

  const disposeWorker = () => {
    const current = worker;
    worker = null;
    if (current) {
      current.onmessage = null;
      current.onerror = null;
      current.onmessageerror = null;
      try {
        current.terminate();
      } catch {
        // already terminated
      }
    }
  };

  const finishResolve = (result: CustomSourceImportResult) => {
    if (settled || canceled) return;
    settled = true;
    disposeWorker();
    resolvePromise(result);
  };

  const finishReject = (err: unknown) => {
    if (settled) return;
    settled = true;
    disposeWorker();
    rejectPromise(err);
  };

  const runFallback = () => {
    if (fallbackStarted || settled || canceled) return;
    fallbackStarted = true;
    disposeWorker();
    void parseCustomSourceImportAsync(rawText, {
      defaultGroup,
      sourceUrl,
      knownByteLength,
      maxBytes,
      signal: controller.signal,
      onProgress: emitProgress,
    }).then(
      (result) => {
        if (!settled && !canceled) finishResolve(result);
      },
      (err: unknown) => {
        if (!settled && !canceled) finishReject(err);
      },
    );
  };

  if (typeof Worker !== 'undefined' && typeof CustomSourceWorker === 'function') {
    try {
      const instance = new CustomSourceWorker();
      worker = instance;
      instance.onmessage = (event: MessageEvent<CustomSourceWorkerResponse>) => {
        if (settled || canceled) return;
        const msg = event.data;
        if (!msg || msg.id !== id) return;
        if (msg.type === 'progress') {
          emitProgress({
            processed: msg.processed,
            total: msg.total,
            validCount: msg.validCount,
            errorCount: msg.errorCount,
          });
        } else if (msg.type === 'result') {
          finishResolve(msg.result);
        } else if (msg.type === 'error') {
          finishReject(new Error(msg.message || '导入失败'));
        }
      };
      instance.onerror = (event: ErrorEvent) => {
        event?.preventDefault?.();
        if (settled || canceled) return;
        // Worker failed to load (CSP / file:// / blob restriction) — fall back to async main-thread batches.
        runFallback();
      };
      instance.onmessageerror = () => {
        if (settled || canceled) return;
        runFallback();
      };
      const request: CustomSourceWorkerRequest = { id, rawText, defaultGroup, sourceUrl, knownByteLength, maxBytes };
      instance.postMessage(request);
    } catch {
      runFallback();
    }
  } else {
    runFallback();
  }

  const cancel = () => {
    if (canceled || settled) return;
    canceled = true;
    settled = true;
    disposeWorker();
    const reason = createCustomSourceAbortError();
    controller.abort(reason);
    rejectPromise(reason);
  };

  return { promise, cancel };
}

function normalizePageSize(pageSize?: number): number {
  if (pageSize == null || !Number.isFinite(pageSize) || pageSize <= 0) return CUSTOM_SOURCES_PAGE_SIZE;
  return Math.max(1, Math.floor(pageSize));
}

/** Returns a 1-based page number clamped to [1, totalPages] (totalPages is at least 1). */
export function clampPage(page: number, totalItems: number, pageSize?: number): number {
  const size = normalizePageSize(pageSize);
  const total = Number.isFinite(totalItems) && totalItems > 0 ? totalItems : 0;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const target = Number.isFinite(page) ? Math.floor(page) : 1;
  return Math.min(Math.max(1, target), totalPages);
}

/** 1-based pagination; startIndex/endIndex are slice bounds such that items === source.slice(startIndex, endIndex). */
export function paginateItems<T>(
  items: readonly T[],
  page: number,
  pageSize?: number,
): { page: number; totalPages: number; items: T[]; startIndex: number; endIndex: number } {
  const size = normalizePageSize(pageSize);
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const current = clampPage(page, total, size);
  const startIndex = (current - 1) * size;
  const endIndex = Math.min(startIndex + size, total);
  return { page: current, totalPages, items: items.slice(startIndex, endIndex), startIndex, endIndex };
}

/** `groupFilter` === null/undefined means all groups; '' matches ungrouped rows. */
export function filterSourceRows<T extends { name: string; group?: string; host?: string; url?: string }>(
  rows: readonly T[],
  query: string,
  groupFilter?: string | null,
): T[] {
  const q = (query ?? '').trim().toLowerCase();
  const filterGroup = groupFilter !== null && groupFilter !== undefined;
  return rows.filter((row) => {
    if (filterGroup && (row.group?.trim() || '') !== groupFilter) return false;
    if (!q) return true;
    if (row.name.toLowerCase().includes(q)) return true;
    if (row.group && row.group.toLowerCase().includes(q)) return true;
    if (row.host && row.host.toLowerCase().includes(q)) return true;
    if (row.url && row.url.toLowerCase().includes(q)) return true;
    return false;
  });
}

export function toggleSelectionSet(selected: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(selected);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

export function selectAllKeys(allKeys: readonly string[], checked: boolean): Set<string> {
  return checked ? new Set(allKeys) : new Set<string>();
}

export function applyFilteredSelection(
  selected: ReadonlySet<string>,
  filteredKeys: readonly string[],
  checked: boolean,
): Set<string> {
  const next = new Set(selected);
  for (const key of filteredKeys) {
    if (checked) next.add(key);
    else next.delete(key);
  }
  return next;
}

export function sliceErrors(
  errors: readonly string[],
  limit: number = CUSTOM_IMPORT_ERRORS_PAGE_SIZE,
): { visible: string[]; total: number; remaining: number } {
  const max = Number.isFinite(limit) && limit >= 0 ? Math.floor(limit) : CUSTOM_IMPORT_ERRORS_PAGE_SIZE;
  const visible = errors.slice(0, max);
  return { visible, total: errors.length, remaining: Math.max(0, errors.length - visible.length) };
}
