import React, { useEffect, useState } from 'react';
import { SOURCE_META } from '../../shared/constants';
import type { BookRecord } from '../../shared/types';

export type BookCoverSize = 'sm' | 'md' | 'lg' | 'hero';

interface BookCoverProps {
  book: BookRecord;
  size?: BookCoverSize;
  className?: string;
}

const SIZE_CLASSES: Record<BookCoverSize, string> = {
  sm: 'w-12 h-[68px] rounded-[3px]',
  md: 'w-full aspect-[2/3] rounded-[4px]',
  lg: 'w-44 h-[256px] rounded-[5px]',
  hero: 'w-52 h-[304px] rounded-[6px]',
};

const TYPOGRAPHY_CLASSES: Record<
  BookCoverSize,
  {
    outerPad: string;
    innerPad: string;
    title: string;
    author: string;
    monogram: string;
    showAuthor: boolean;
    showOrnament: boolean;
    showDoubleFrame: boolean;
    titleClamp: string;
  }
> = {
  sm: {
    outerPad: 'p-1',
    innerPad: 'p-1',
    title: 'text-[9px] leading-[1.15]',
    author: 'text-[7px]',
    monogram: 'text-[7px] tracking-widest',
    showAuthor: false,
    showOrnament: false,
    showDoubleFrame: false,
    titleClamp: 'line-clamp-3',
  },
  md: {
    outerPad: 'p-2.5',
    innerPad: 'px-2.5 py-3',
    title: 'text-[14px] leading-[1.32]',
    author: 'text-[10.5px] leading-[1.3]',
    monogram: 'text-[9.5px] tracking-[0.22em]',
    showAuthor: true,
    showOrnament: true,
    showDoubleFrame: true,
    titleClamp: 'line-clamp-4',
  },
  lg: {
    outerPad: 'p-3',
    innerPad: 'px-3 py-4',
    title: 'text-[17px] leading-[1.34]',
    author: 'text-[11.5px] leading-[1.3]',
    monogram: 'text-[10px] tracking-[0.24em]',
    showAuthor: true,
    showOrnament: true,
    showDoubleFrame: true,
    titleClamp: 'line-clamp-4',
  },
  hero: {
    outerPad: 'p-3.5',
    innerPad: 'px-4 py-5',
    title: 'text-[21px] leading-[1.32]',
    author: 'text-[12.5px] leading-[1.35]',
    monogram: 'text-[10.5px] tracking-[0.26em]',
    showAuthor: true,
    showOrnament: true,
    showDoubleFrame: true,
    titleClamp: 'line-clamp-4',
  },
};

export const BookCover: React.FC<BookCoverProps> = ({ book, size = 'md', className = '' }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);

  useEffect(() => {
    setImgFailed(false);
    setImgLoaded(false);
  }, [book.coverUrl]);

  const attemptImage = Boolean(book.coverUrl) && !imgFailed;
  const sourceMeta = SOURCE_META[book.source];
  const primaryAuthor = book.authors[0] ?? '';
  const typo = TYPOGRAPHY_CLASSES[size];
  const accent = book.coverAccent || sourceMeta?.accent || '#6E4F2A';

  return (
    <div
      className={`relative overflow-hidden select-none shrink-0 ${SIZE_CLASSES[size]} ${className}`}
      style={{
        boxShadow: 'var(--folio-book-shadow)',
        backgroundColor: accent,
      }}
    >
      {/* Always render cloth-bound typographic jacket underneath so slow/loading covers never look blank */}
      <div
        className={`relative w-full h-full folio-cloth-texture flex flex-col ${typo.outerPad}`}
        style={{ backgroundColor: accent }}
      >
        {/* Embossed double frame */}
        <div
          className={`relative w-full h-full flex flex-col justify-between text-center rounded-[2px] ${typo.innerPad}`}
          style={{
            border: '1px solid rgba(247, 238, 218, 0.36)',
            boxShadow: typo.showDoubleFrame
              ? 'inset 0 0 0 3px transparent, inset 0 0 0 4px rgba(247, 238, 218, 0.20)'
              : undefined,
          }}
        >
          {/* Source monogram header */}
          <div className="flex flex-col items-center gap-1">
            <span
              className={`font-folio-sans font-medium uppercase ${typo.monogram}`}
              style={{ color: 'rgba(248, 240, 224, 0.72)' }}
            >
              {sourceMeta?.shortCode ?? 'LF'}
            </span>
            {typo.showOrnament && (
              <div className="flex items-center justify-center gap-1.5 w-10">
                <span
                  className="h-px flex-1"
                  style={{ backgroundColor: 'rgba(248, 240, 224, 0.34)' }}
                />
                <span
                  className="w-1 h-1 rotate-45 inline-block"
                  style={{ backgroundColor: 'rgba(248, 240, 224, 0.56)' }}
                />
                <span
                  className="h-px flex-1"
                  style={{ backgroundColor: 'rgba(248, 240, 224, 0.34)' }}
                />
              </div>
            )}
          </div>

          {/* Serif title block */}
          <div className="flex-1 flex flex-col justify-center px-0.5 py-1.5 min-h-0">
            <h4
              className={`font-folio-serif font-semibold tracking-wide break-words ${typo.title} ${typo.titleClamp}`}
              style={{
                color: '#F7EFE1',
                textShadow: '0 1px 2px rgba(0,0,0,0.28)',
              }}
            >
              {book.title}
            </h4>
          </div>

          {/* Author footer */}
          {typo.showAuthor && (
            <div className="flex flex-col items-center gap-1.5">
              <span
                className="w-8 h-px"
                style={{ backgroundColor: 'rgba(248, 240, 224, 0.38)' }}
              />
              <span
                className={`font-folio-serif line-clamp-1 px-1 ${typo.author}`}
                style={{ color: 'rgba(246, 237, 220, 0.82)' }}
              >
                {primaryAuthor || sourceMeta?.nameEn || 'Lumina Folio'}
              </span>
            </div>
          )}
        </div>

        {/* Crisp spine highlight ridge */}
        <div
          className="pointer-events-none absolute top-0 bottom-0 left-[5%] w-px"
          style={{ backgroundColor: 'rgba(0,0,0,0.24)' }}
        />
        <div
          className="pointer-events-none absolute top-0 bottom-0 left-[calc(5%+1px)] w-px"
          style={{ backgroundColor: 'rgba(255,255,255,0.12)' }}
        />
      </div>

      {/* Crossfade remote cover art on top once loaded */}
      {attemptImage && (
        <div
          className={`absolute inset-0 transition-opacity duration-300 ${imgLoaded ? 'opacity-100' : 'opacity-0'}`}
        >
          <img
            src={book.coverUrl}
            alt={book.title}
            loading="lazy"
            decoding="async"
            onError={() => setImgFailed(true)}
            onLoad={(e) => {
              const target = e.currentTarget;
              if (target.naturalWidth < 24 || target.naturalHeight < 24) {
                setImgFailed(true);
              } else {
                setImgLoaded(true);
              }
            }}
            className="w-full h-full object-cover block"
          />
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'linear-gradient(90deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0.02) 3%, rgba(0,0,0,0.18) 6%, transparent 13%)',
            }}
          />
          <div
            className="pointer-events-none absolute inset-0 rounded-[inherit]"
            style={{
              boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.14)',
            }}
          />
        </div>
      )}
    </div>
  );
};
