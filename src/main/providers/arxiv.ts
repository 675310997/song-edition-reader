import type { BookRecord, SearchQuery } from '../../shared/types';

export async function searchArxiv(
  _query: SearchQuery,
  _signal?: AbortSignal,
): Promise<BookRecord[]> {
  return [];
}
