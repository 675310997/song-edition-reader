import type { CuratedCatalogResponse, CuratedShelf } from '../../shared/types';

export const CURATED_SHELVES: CuratedShelf[] = [];

export function getCuratedCatalog(): CuratedCatalogResponse {
  return {
    spotlightBook: {
      id: 'gutenberg:1342',
      source: 'gutenberg',
      sourceId: '1342',
      title: 'Pride and Prejudice',
      authors: ['Jane Austen'],
      language: 'en',
      publishYear: 1813,
      coverAccent: '#7A3E2D',
      formats: {
        epub: 'https://www.gutenberg.org/cache/epub/1342/pg1342.epub',
        html: 'https://www.gutenberg.org/cache/epub/1342/pg1342-images.html',
        txt: 'https://www.gutenberg.org/cache/epub/1342/pg1342.txt',
      },
      copyright: {
        tier: 'public_domain',
        label: 'Public Domain',
        licenseName: 'Project Gutenberg Public Domain',
        readableInApp: true,
        attributionUrl: 'https://www.gutenberg.org/ebooks/1342',
        notice: 'Public domain edition via Project Gutenberg.',
      },
    },
    shelves: CURATED_SHELVES,
  };
}
