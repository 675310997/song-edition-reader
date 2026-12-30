import { useId, useState } from 'react';
import type { BookRecord } from '../../shared/types';

const peacockUrl = 'https://www.gutenberg.org/cache/epub/1342/pg1342.cover.medium.jpg';
const peacockCover = new URL('../assets/pg1342.cover.medium.jpg', import.meta.url).href;

interface CoverPalette {
  name: string;
  bg: string;
  ink: string;
  frame: string;
  slipBg: string;
  slipInk: string;
}

const PALETTES: CoverPalette[] = [
  { name: '宣纸素笺', bg: '#EAE3D2', ink: '#2B2620', frame: '#A39680', slipBg: '#F8F3E8', slipInk: '#2B2620' },
  { name: '石青竹韵', bg: '#2F4F4F', ink: '#F3EEE3', frame: '#C9C3AF', slipBg: '#F5EFE2', slipInk: '#21302E' },
  { name: '黛蓝线装', bg: '#2B3E55', ink: '#F3EEE3', frame: '#C7C2B3', slipBg: '#F5EFE2', slipInk: '#1E2B3E' },
  { name: '赭石古卷', bg: '#6A4331', ink: '#F3EEE3', frame: '#D9C6A5', slipBg: '#F6EFE0', slipInk: '#4A2E20' },
  { name: '松烟墨绿', bg: '#2E4A3E', ink: '#F3EEE3', frame: '#C7CBB8', slipBg: '#F5EFE2', slipInk: '#20362B' },
  { name: '藕荷藏书', bg: '#594252', ink: '#F3EEE3', frame: '#D7C4D2', slipBg: '#F7F0EC', slipInk: '#3E2B39' },
  { name: '朱砂暗红', bg: '#7A3C2C', ink: '#F3EEE3', frame: '#E3C8B8', slipBg: '#F8EFE4', slipInk: '#512218' },
];

const ACCENT_TO_PALETTE: Record<string, number> = {
  '#EAE3D2': 0,
  '#334E52': 1,
  '#2F4F4F': 1,
  '#2B3E55': 2,
  '#6A4331': 3,
  '#7A3C2C': 6,
  '#2E4A3E': 4,
  '#594252': 5,
  '#3D3A36': 4,
};

function paletteIndexFor(book: BookRecord): number {
  const accent = book.coverAccent?.toUpperCase();
  if (accent && accent in ACCENT_TO_PALETTE) return ACCENT_TO_PALETTE[accent];
  const seed = Array.from(`${book.id}|${book.coverAccent ?? ''}`).reduce(
    (n, c) => (n * 31 + c.charCodeAt(0)) >>> 0,
    7,
  );
  return seed % PALETTES.length;
}

export function clothColor(book: BookRecord): string {
  return PALETTES[paletteIndexFor(book)].bg;
}

export function isCjk(book: BookRecord): boolean {
  return /^(zh|ja|ko)/i.test(book.language)
    || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(book.title);
}

export function titleParts(title: string): [string, string] {
  const match = title.match(/^(.+?)\s*[(（]([^()（）]+)[)）]$/);
  return match ? [match[1], match[2]] : [title, ''];
}

const sizes = {
  sm: 'w-12',
  md: 'w-full',
  lg: 'w-44',
  hero: 'w-[clamp(158px,15vw,208px)]',
};
export type BookCoverSize = keyof typeof sizes;

function CoverArt({ url, eager }: { url: string; eager: boolean }) {
  const [ready, setReady] = useState(false);
  return (
    <img
      src={url === peacockUrl ? peacockCover : url}
      alt=""
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      className="absolute inset-0 w-full h-full object-cover transition-opacity duration-500"
      style={{ opacity: ready ? 1 : 0 }}
      onError={() => setReady(false)}
      onLoad={({ currentTarget: image }) => setReady(image.naturalWidth >= 24 && image.naturalHeight >= 24)}
    />
  );
}

export function BookCover({ book, size = 'md', className = '' }: {
  book: BookRecord;
  size?: BookCoverSize;
  className?: string;
}) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const palette = PALETTES[paletteIndexFor(book)];
  const cjk = isCjk(book);
  const [title, edition] = titleParts(book.title);
  const author = book.authors[0] || '';
  const isLightBg = palette.bg === '#EAE3D2';
  const grainColor = isLightBg ? '#5C5040' : '#FFFFFF';
  const frameOpacity = isLightBg ? 0.55 : 0.5;

  return (
    <span
      className={`relative block aspect-[3/4] rounded-lg overflow-hidden select-none flex-shrink-0 shadow-[var(--folio-book-shadow)] ${sizes[size]} ${className}`}
      style={{ aspectRatio: '3 / 4', containerType: 'inline-size', backgroundColor: palette.bg }}
      aria-hidden="true"
      data-cover-palette={palette.name}
    >
      {/* Archival inline SVG backdrop: paper grain, 乌丝栏 frame, corner frets, thread binding & vermilion seal */}
      <svg viewBox="0 0 240 320" className="absolute inset-0 w-full h-full" preserveAspectRatio="none">
        <defs>
          <linearGradient id={`bg-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity={isLightBg ? 0.24 : 0.07} />
            <stop offset="55%" stopColor={palette.bg} stopOpacity="0" />
            <stop offset="100%" stopColor="#000000" stopOpacity={isLightBg ? 0.06 : 0.22} />
          </linearGradient>
          <pattern id={`grain-${uid}`} width="12" height="7" patternUnits="userSpaceOnUse">
            <line x1="0" y1="1" x2="12" y2="1" stroke={grainColor} strokeWidth="0.45" strokeOpacity="0.075" />
            <line x1="2" y1="4.5" x2="9" y2="4.5" stroke={grainColor} strokeWidth="0.35" strokeOpacity="0.05" />
          </pattern>
        </defs>

        <rect x="0" y="0" width="240" height="320" fill={`url(#bg-${uid})`} />
        <rect x="0" y="0" width="240" height="320" fill={`url(#grain-${uid})`} />

        {/* Spine hinge crease */}
        <line x1="10" y1="0" x2="10" y2="320" stroke="#000000" strokeOpacity="0.16" strokeWidth="2" />
        <line x1="12.5" y1="0" x2="12.5" y2="320" stroke="#FFFFFF" strokeOpacity="0.1" strokeWidth="1" />

        {/* Double-hairline archival frame (乌丝栏) */}
        <g fill="none" stroke={palette.frame} opacity={frameOpacity}>
          <rect x="22" y="20" width="196" height="280" strokeWidth="1.15" />
          <rect x="26.5" y="24.5" width="187" height="271" strokeWidth="0.55" />
        </g>

        {/* Corner frets (角花) */}
        <g fill="none" stroke={palette.frame} strokeWidth="1" opacity={frameOpacity + 0.12}>
          <path d="M30 42 V32 H40 M30 37 H35 V32" />
          <path d="M210 42 V32 H200 M210 37 H205 V32" />
          <path d="M30 278 V288 H40 M30 283 H35 V288" />
          <path d="M210 278 V288 H200 M210 283 H205 V288" />
        </g>

        {/* Traditional thread-binding stitching along right edge for CJK books */}
        {cjk && (
          <g>
            <line x1="203" y1="26" x2="203" y2="294" stroke={palette.frame} strokeOpacity="0.28" strokeWidth="0.7" />
            {[54, 114, 206, 266].map(cy => (
              <g key={cy}>
                <line x1="203" y1={cy - 7} x2="203" y2={cy + 7} stroke={palette.ink} strokeOpacity="0.85" strokeWidth="1.35" strokeLinecap="round" />
                <path
                  d={`M199 ${cy - 6} Q214 ${cy} 199 ${cy + 6}`}
                  fill="none"
                  stroke={palette.ink}
                  strokeOpacity="0.9"
                  strokeWidth="1.3"
                  strokeLinecap="round"
                />
                <circle cx="203" cy={cy} r="1.7" fill={palette.ink} />
              </g>
            ))}
          </g>
        )}

        {/* Subtle carved vermilion seal square (kept clear of right-edge thread stitches) */}
        <g transform={cjk ? 'translate(162, 258)' : 'translate(109, 33)'} opacity="0.92">
          <rect x="0" y="0" width="22" height="22" rx="1.8" fill="#B5322A" />
          <rect x="2.4" y="2.4" width="17.2" height="17.2" rx="0.8" fill="none" stroke="#FAF3E6" strokeWidth="0.85" strokeOpacity="0.85" />
          {cjk ? (
            <g stroke="#FAF3E6" strokeWidth="1.25" strokeLinecap="square" opacity="0.88">
              <path d="M6 7 H16 M11 7 V17 M6 12 H16 M7.5 17 H14.5" fill="none" />
            </g>
          ) : (
            <path d="M7 15 L11 6.5 L15 15 M8.4 12 H13.6" fill="none" stroke="#FAF3E6" strokeWidth="1.2" />
          )}
        </g>
      </svg>

      {/* Typography overlay above SVG backdrop */}
      {cjk ? (
        <>
          <div
            className="absolute flex flex-col items-center"
            style={{
              left: '14.5%',
              top: size === 'sm' ? '11%' : '9.5%',
              width: size === 'sm' ? '32%' : '21%',
              height: edition ? '62%' : '58%',
              backgroundColor: palette.slipBg,
              color: palette.slipInk,
              padding: '3px',
              boxShadow: '0 2px 6px rgba(20,16,10,0.22), 0 0 0 1px rgba(60,45,25,0.18)',
              borderRadius: '1.5px',
            }}
          >
            <div
              className="relative w-full h-full flex flex-col items-center justify-start"
              style={{
                border: '0.8px solid rgba(72,56,34,0.42)',
                paddingTop: '12%',
                paddingBottom: '10%',
              }}
            >
              <span
                className="font-folio-serif font-semibold"
                style={{
                  writingMode: 'vertical-rl',
                  letterSpacing: '0.1em',
                  lineHeight: 1.18,
                  fontSize: size === 'sm'
                    ? 'clamp(8px, 13cqw, 13px)'
                    : `clamp(11px, ${title.length > 6 ? '6.6cqw' : '8.2cqw'}, 23px)`,
                  maxHeight: '82%',
                  overflow: 'hidden',
                }}
              >
                {title}
              </span>
              <span
                className="mt-auto rounded-full"
                style={{
                  width: 'clamp(3px, 2.4cqw, 6px)',
                  height: 'clamp(3px, 2.4cqw, 6px)',
                  backgroundColor: '#B5322A',
                }}
              />
            </div>
          </div>

          {edition && size !== 'sm' && (
            <span
              className="absolute font-folio-kai"
              style={{
                left: '41%',
                top: '11%',
                writingMode: 'vertical-rl',
                color: palette.ink,
                opacity: 0.86,
                letterSpacing: '0.08em',
                fontSize: 'clamp(8px, 4.8cqw, 12px)',
                maxHeight: '48%',
                overflow: 'hidden',
              }}
            >
              {edition}
            </span>
          )}

          {author && size !== 'sm' && (
            <span
              className="absolute font-folio-kai truncate"
              style={{
                left: '13%',
                width: '66%',
                bottom: '7.5%',
                color: palette.ink,
                opacity: 0.88,
                fontSize: 'clamp(8px, 5.4cqw, 13px)',
                letterSpacing: '0.04em',
              }}
            >
              {author}
            </span>
          )}
        </>
      ) : (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center text-center"
          style={{
            color: palette.ink,
            padding: '25% 12% 11% 12%',
          }}
        >
          <span
            className="font-display font-semibold line-clamp-5 break-words"
            style={{
              fontSize: book.title.length > 36 ? 'clamp(11px, 8.6cqw, 22px)' : 'clamp(12px, 11cqw, 28px)',
              lineHeight: 1.16,
              letterSpacing: '0.01em',
            }}
          >
            {book.title}
          </span>
          <span className="my-[7%] h-px w-1/3 opacity-50" style={{ backgroundColor: palette.ink }} />
          {author && size !== 'sm' && (
            <span
              className="font-folio-kai line-clamp-2 opacity-85 break-words px-1"
              style={{ fontSize: 'clamp(8px, 5.5cqw, 13px)', maxWidth: '82%', marginTop: '2%' }}
            >
              {author}
            </span>
          )}
        </div>
      )}

      {book.coverUrl && <CoverArt key={book.coverUrl} url={book.coverUrl} eager={size === 'hero' || size === 'lg'} />}
    </span>
  );
}
