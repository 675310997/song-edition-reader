import type { BookRecord, SearchQuery } from '../../shared/types';

export async function searchStandardEbooks(_query: SearchQuery, _signal?: AbortSignal): Promise<BookRecord[]> {
  return [];
}

export async function searchManyBooks(_query: SearchQuery, _signal?: AbortSignal): Promise<BookRecord[]> {
  return [];
}

export async function searchFeedbooks(_query: SearchQuery, _signal?: AbortSignal): Promise<BookRecord[]> {
  return [];
}

export async function searchLibraryOfCongress(_query: SearchQuery, _signal?: AbortSignal): Promise<BookRecord[]> {
  return [];
}
