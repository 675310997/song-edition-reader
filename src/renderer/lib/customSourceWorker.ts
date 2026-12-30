import { parseCustomSourceImportAsync } from '../../shared/customSourceParser';
import type { CustomSourceImportResult } from '../../shared/types';

export interface CustomSourceWorkerRequest {
  id: string;
  rawText: string;
  defaultGroup?: string;
  sourceUrl?: string;
  knownByteLength?: number;
  maxBytes?: number;
}

export interface CustomSourceParseProgress {
  processed: number;
  total: number;
  validCount: number;
  errorCount: number;
}

export type CustomSourceWorkerResponse =
  | ({ id: string; type: 'progress' } & CustomSourceParseProgress)
  | { id: string; type: 'result'; result: CustomSourceImportResult }
  | { id: string; type: 'error'; message: string };

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<CustomSourceWorkerRequest>) => void) | null;
  postMessage: (message: CustomSourceWorkerResponse) => void;
}

if (typeof self !== 'undefined') {
  const scope = self as unknown as Partial<WorkerScopeLike>;
  if (typeof scope.postMessage === 'function') {
    const workerScope = scope as WorkerScopeLike;
    workerScope.onmessage = (event: MessageEvent<CustomSourceWorkerRequest>) => {
      const data = event.data;
      if (!data || typeof data.id !== 'string') return;
      const { id, rawText, defaultGroup, sourceUrl, knownByteLength, maxBytes } = data;
      void parseCustomSourceImportAsync(rawText, {
        defaultGroup,
        sourceUrl,
        knownByteLength,
        maxBytes,
        onProgress: (p) => {
          workerScope.postMessage({ id, type: 'progress', ...p });
        },
      }).then(
        (result) => {
          workerScope.postMessage({ id, type: 'result', result });
        },
        (err: unknown) => {
          workerScope.postMessage({
            id,
            type: 'error',
            message: err instanceof Error ? err.message : String(err),
          });
        },
      );
    };
  }
}
