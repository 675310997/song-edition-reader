export const MAX_BEFORE_ACTIVE = 2;
export const MAX_AFTER_ACTIVE = 3;
export const EDGE_PREFETCH_SCREENS = 1.5;

export interface ChapterWindow {
  /** Inclusive first mounted chapter index. */
  start: number;
  /** Inclusive last mounted chapter index (end < start denotes an empty window). */
  end: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function edgeThresholdPx(clientHeight: number): number {
  return Math.max(clientHeight * EDGE_PREFETCH_SCREENS, 900);
}

export function createInitialWindow(anchorIndex: number, totalChapters: number): ChapterWindow {
  if (!Number.isFinite(totalChapters) || totalChapters <= 0) return { start: 0, end: -1 };
  const anchor = clamp(Number.isFinite(anchorIndex) ? Math.trunc(anchorIndex) : 0, 0, totalChapters - 1);
  return { start: anchor, end: Math.min(totalChapters - 1, anchor + 1) };
}

export function shouldAppendNext(
  window: ChapterWindow,
  totalChapters: number,
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
): boolean {
  if (totalChapters <= 0 || window.end >= totalChapters - 1) return false;
  const remaining = scrollHeight - (scrollTop + clientHeight);
  return remaining < edgeThresholdPx(clientHeight);
}

export function shouldPrependPrev(window: ChapterWindow, scrollTop: number, clientHeight: number): boolean {
  if (window.start <= 0) return false;
  return scrollTop < edgeThresholdPx(clientHeight);
}

export function appendNextChapter(window: ChapterWindow, totalChapters: number): ChapterWindow {
  if (totalChapters <= 0) return { start: 0, end: -1 };
  const nextEnd = Math.min(totalChapters - 1, window.end + 1);
  return { start: Math.min(window.start, nextEnd), end: nextEnd };
}

export function prependPrevChapter(window: ChapterWindow): ChapterWindow {
  const nextStart = Math.max(0, window.start - 1);
  return { start: nextStart, end: Math.max(nextStart, window.end) };
}

export function trimWindowAroundActive(
  window: ChapterWindow,
  activeIndex: number,
  totalChapters: number,
): { window: ChapterWindow; trimmedTopCount: number; trimmedBottomCount: number } {
  if (totalChapters <= 0) {
    return { window: { start: 0, end: -1 }, trimmedTopCount: 0, trimmedBottomCount: 0 };
  }
  const active = clamp(activeIndex, 0, totalChapters - 1);
  const minStart = Math.max(0, active - MAX_BEFORE_ACTIVE);
  const maxEnd = Math.min(totalChapters - 1, active + MAX_AFTER_ACTIVE);

  let nextStart = window.start;
  let nextEnd = window.end;
  if (nextStart < minStart) nextStart = minStart;
  if (nextEnd > maxEnd) nextEnd = maxEnd;
  if (nextEnd < nextStart) nextEnd = nextStart;

  return {
    window: { start: nextStart, end: nextEnd },
    trimmedTopCount: Math.max(0, nextStart - window.start),
    trimmedBottomCount: Math.max(0, window.end - nextEnd),
  };
}

export function compensateScrollTop(
  prevScrollTop: number,
  anchorBeforeTop: number,
  anchorAfterTop: number,
): number {
  return Math.max(0, prevScrollTop + (anchorAfterTop - anchorBeforeTop));
}

export function computeActiveChapterAndProgress(
  sections: Array<{ index: number; top: number; height: number }>,
  scrollTop: number,
  clientHeight: number,
  totalChapters: number,
): { chapterIndex: number; scrollFraction: number; percent: number } {
  const percentFor = (chapterIndex: number, scrollFraction: number) =>
    totalChapters <= 0
      ? 0
      : Math.round(clamp((chapterIndex + scrollFraction) / totalChapters, 0, 1) * 100);

  if (!sections.length) {
    return { chapterIndex: 0, scrollFraction: 0, percent: 0 };
  }

  const sorted = [...sections].sort((a, b) => a.top - b.top);
  const last = sorted[sorted.length - 1];
  const lastBottom = last.top + last.height;

  // Flush-to-bottom snap applies ONLY at the true end of the book. Mid-book mounted windows can be
  // shorter than one viewport (short chapters before prefetch appends commit) and must use the probe.
  if (last.index === totalChapters - 1 && last.height > 0 && scrollTop + clientHeight >= lastBottom - 4) {
    return { chapterIndex: last.index, scrollFraction: 1, percent: percentFor(last.index, 1) };
  }

  const probeY = scrollTop + Math.min(clientHeight * 0.25, 160);
  let active = sorted[0];
  for (const sec of sorted) {
    if (sec.top <= probeY) active = sec;
    else break;
  }

  const height = Math.max(1, active.height);
  const scrollFraction = active.height > clientHeight
    ? clamp((scrollTop - active.top) / Math.max(1, active.height - clientHeight), 0, 1)
    : clamp((probeY - active.top) / height, 0, 1);

  return {
    chapterIndex: active.index,
    scrollFraction,
    percent: percentFor(active.index, scrollFraction),
  };
}

export function computeTargetScrollTopForChapter(
  secTop: number,
  secHeight: number,
  clientHeight: number,
  scrollFraction: number,
): number {
  return Math.max(0, secTop + Math.max(0, secHeight - clientHeight) * clamp(scrollFraction, 0, 1));
}
