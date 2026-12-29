import type { BookRecord, ChapterContent, SearchQuery } from '../../shared/types';

export async function searchWikisource(
  _query: SearchQuery,
  _signal?: AbortSignal,
): Promise<BookRecord[]> {
  return [];
}

export async function fetchWikisourceChapters(
  _book: BookRecord,
  _signal?: AbortSignal,
): Promise<ChapterContent[]> {
  return [];
}
