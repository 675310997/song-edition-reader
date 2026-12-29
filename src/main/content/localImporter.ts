import type { BookRecord } from '../../shared/types';

export async function importLocalBookFile(
  _filePath: string,
  _booksDir: string,
): Promise<BookRecord> {
  throw new Error('localImporter stub not yet implemented');
}
