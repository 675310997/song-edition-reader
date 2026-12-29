import type { BookRecord, CustomOpdsFeed, OpdsTestResult, SearchQuery } from '../../shared/types';

export function parseOpds12Xml(_xml: string, _baseUrl: string, _feedName?: string): BookRecord[] {
  return [];
}

export function parseOpds20Json(_data: unknown, _baseUrl: string, _feedName?: string): BookRecord[] {
  return [];
}

export async function searchOpdsFeed(
  _feed: CustomOpdsFeed,
  _query: SearchQuery,
  _signal?: AbortSignal,
): Promise<BookRecord[]> {
  return [];
}

export async function testOpdsFeed(
  url: string,
  _signal?: AbortSignal,
): Promise<OpdsTestResult> {
  return { ok: false, latencyMs: 0, error: `Stub: ${url}` };
}
