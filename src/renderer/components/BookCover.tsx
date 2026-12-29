import { useState } from 'react';
import type { BookRecord } from '../../shared/types';

// 预存古腾堡的孔雀封面，离线启动也能看到原版；书目换图后仍以新网址为准。
const peacockUrl = 'https://www.gutenberg.org/cache/epub/1342/pg1342.cover.medium.jpg';
const peacockCover = new URL('../assets/pg1342.cover.medium.jpg', import.meta.url).href;

const pigments = ['#334E52', '#2B3E55', '#6A4331', '#7A3C2C', '#2E4A3E', '#3D3A36', '#594252'];

export function clothColor(book: BookRecord) {
  const color = book.coverAccent?.toUpperCase();
  if (pigments.includes(color)) return color;
  const seed = Array.from(book.id).reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0);
  return pigments[seed % pigments.length];
}

export function isCjk(book: BookRecord) {
  return /^(zh|ja|ko)/i.test(book.language) || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(book.title);
}

export function titleParts(title: string) {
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
    <img src={url === peacockUrl ? peacockCover : url} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async"
      className="absolute inset-0 w-full h-full object-cover transition-opacity duration-500"
      style={{ opacity: ready ? 1 : 0 }} onError={() => setReady(false)}
      onLoad={({ currentTarget: image }) => setReady(image.naturalWidth >= 24 && image.naturalHeight >= 24)} />
  );
}

export function BookCover({ book, size = 'md', className = '' }: {
  book: BookRecord; size?: BookCoverSize; className?: string;
}) {
  const cjk = isCjk(book);
  const [title, edition] = titleParts(book.title);
  return (
    <span className={`folio-cover folio-cloth ${sizes[size]} ${className}`} aria-hidden="true"
      style={{ backgroundColor: clothColor(book) }}>
      {cjk ? (
        <>
          <span className="folio-binding">
            {[8, 36, 64, 92].map(top => <i key={top} style={{ top: `${top}%` }} />)}
          </span>
          <span className="folio-cover-slip">
            <span className="truncate" style={{ fontSize: `${Math.max(8, Math.min(17, 78 / title.length))}cqw` }}>{title}</span>
            <i />
          </span>
          {edition && <span className="folio-edition">{edition}</span>}
          {size !== 'sm' && <span className="absolute bottom-[8%] left-[12%] max-w-[72%] truncate font-folio-kai text-[13px]">{book.authors[0]}</span>}
        </>
      ) : (
        <span className="folio-latin-cover">
          <span className="font-display font-semibold line-clamp-5" style={{ fontSize: book.title.length > 35 ? '12cqw' : '16cqw' }}>
            {book.title}
          </span>
          <span className="my-[12%] h-px w-1/3 bg-current opacity-55" />
          {size !== 'sm' && <span className="line-clamp-2 opacity-80 text-[12px]">{book.authors[0]}</span>}
        </span>
      )}
      {book.coverUrl && <CoverArt key={book.coverUrl} url={book.coverUrl} eager={size === 'hero' || size === 'lg'} />}
    </span>
  );
}
