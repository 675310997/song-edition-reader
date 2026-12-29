import type { BookRecord, SearchQuery } from '../../shared/types';

export async function searchOpenStax(_query: SearchQuery, _signal?: AbortSignal): Promise<BookRecord[]> {
  return [];
}

export async function searchOpenTextbookLibrary(_query: SearchQuery, _signal?: AbortSignal): Promise<BookRecord[]> {
  return [];
}

export async function searchDoab(_query: SearchQuery, _signal?: AbortSignal): Promise<BookRecord[]> {
  return [];
}

export async function searchOapen(_query: SearchQuery, _signal?: AbortSignal): Promise<BookRecord[]> {
  return [];
}

export async function searchPressbooks(_query: SearchQuery, _signal?: AbortSignal): Promise<BookRecord[]> {
  return [];
}

export async function searchGoogleBooks(_query: SearchQuery, _signal?: AbortSignal): Promise<BookRecord[]> {
  return [];
}
