import type { BookRecord, ChapterContent, SearchQuery } from '../../shared/types';

export async function searchShuge(_query: SearchQuery, _signal?: AbortSignal): Promise<BookRecord[]> {
  return [];
}

export async function searchCtext(_query: SearchQuery, _signal?: AbortSignal): Promise<BookRecord[]> {
  return [];
}

export async function fetchCtextChapters(_book: BookRecord, _signal?: AbortSignal): Promise<ChapterContent[]> {
  return [];
}
