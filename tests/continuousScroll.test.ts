import { describe, expect, it } from 'vitest';
import {
  EDGE_PREFETCH_SCREENS,
  MAX_AFTER_ACTIVE,
  MAX_BEFORE_ACTIVE,
  appendNextChapter,
  compensateScrollTop,
  computeActiveChapterAndProgress,
  computeTargetScrollTopForChapter,
  createInitialWindow,
  prependPrevChapter,
  shouldAppendNext,
  shouldPrependPrev,
  trimWindowAroundActive,
  type ChapterWindow,
} from '../src/renderer/lib/continuousScroll';

describe('continuousScroll constants & initial window', () => {
  it('exports the windowing constants', () => {
    expect(MAX_BEFORE_ACTIVE).toBe(2);
    expect(MAX_AFTER_ACTIVE).toBe(3);
    expect(EDGE_PREFETCH_SCREENS).toBe(1.5);
  });

  it('createInitialWindow handles a 1-chapter book', () => {
    expect(createInitialWindow(0, 1)).toEqual({ start: 0, end: 0 });
  });

  it('createInitialWindow handles the start, middle, and end of a book', () => {
    expect(createInitialWindow(0, 10)).toEqual({ start: 0, end: 1 });
    expect(createInitialWindow(4, 10)).toEqual({ start: 4, end: 5 });
    expect(createInitialWindow(8, 10)).toEqual({ start: 8, end: 9 });
    expect(createInitialWindow(9, 10)).toEqual({ start: 9, end: 9 });
  });

  it('createInitialWindow clamps out-of-range anchors and handles empty books', () => {
    expect(createInitialWindow(-5, 10)).toEqual({ start: 0, end: 1 });
    expect(createInitialWindow(99, 10)).toEqual({ start: 9, end: 9 });
    expect(createInitialWindow(0, 0)).toEqual({ start: 0, end: -1 });
  });
});

describe('shouldAppendNext / appendNextChapter', () => {
  const win: ChapterWindow = { start: 2, end: 3 };

  it('triggers when remaining distance drops below 1.5 screens (and 900px minimum)', () => {
    const clientHeight = 800;
    const threshold = clientHeight * EDGE_PREFETCH_SCREENS; // 1200
    const scrollHeight = 5000;
    const justAboveThresholdTop = scrollHeight - clientHeight - threshold; // remaining === 1200

    expect(shouldAppendNext(win, 20, justAboveThresholdTop, scrollHeight, clientHeight)).toBe(false);
    expect(shouldAppendNext(win, 20, justAboveThresholdTop + 1, scrollHeight, clientHeight)).toBe(true);

    // On tall screens the 900px floor wins when clientHeight * 1.5 < 900
    const smallClient = 400; // 1.5 * 400 = 600 -> floor 900 applies
    const floorTop = scrollHeight - smallClient - 900;
    expect(shouldAppendNext(win, 20, floorTop, scrollHeight, smallClient)).toBe(false);
    expect(shouldAppendNext(win, 20, floorTop + 1, scrollHeight, smallClient)).toBe(true);
  });

  it('appendNextChapter appends inclusively and is idempotent at the last chapter', () => {
    const next = appendNextChapter({ start: 2, end: 3 }, 10);
    expect(next).toEqual({ start: 2, end: 4 });
    expect(appendNextChapter(next, 10)).toEqual({ start: 2, end: 5 });

    const atEnd = { start: 8, end: 9 };
    expect(shouldAppendNext(atEnd, 10, 99999, 100000, 800)).toBe(false);
    const once = appendNextChapter(atEnd, 10);
    const twice = appendNextChapter(once, 10);
    expect(once).toEqual({ start: 8, end: 9 });
    expect(twice).toEqual({ start: 8, end: 9 });
    expect(twice.end).toBe(9);
  });
});

describe('shouldPrependPrev / prependPrevChapter', () => {
  it('triggers when scrollTop drops below 1.5 screens (and 900px minimum)', () => {
    const clientHeight = 800;
    const threshold = clientHeight * EDGE_PREFETCH_SCREENS; // 1200
    const win: ChapterWindow = { start: 3, end: 5 };
    expect(shouldPrependPrev(win, threshold, clientHeight)).toBe(false);
    expect(shouldPrependPrev(win, threshold - 1, clientHeight)).toBe(true);

    const smallClient = 400; // floor 900
    expect(shouldPrependPrev(win, 900, smallClient)).toBe(false);
    expect(shouldPrependPrev(win, 899, smallClient)).toBe(true);
  });

  it('never prepends when start === 0 and is idempotent at 0', () => {
    expect(shouldPrependPrev({ start: 0, end: 2 }, 0, 800)).toBe(false);
    expect(prependPrevChapter({ start: 3, end: 5 })).toEqual({ start: 2, end: 5 });
    const zero = prependPrevChapter({ start: 0, end: 3 });
    expect(zero).toEqual({ start: 0, end: 3 });
    expect(prependPrevChapter(zero)).toEqual({ start: 0, end: 3 });
  });
});

describe('compensateScrollTop', () => {
  it('compensates prepending above the viewport (positive delta)', () => {
    // Anchor was 220px from viewport top before prepend; prepended chapter pushes it down by 1250px.
    const beforeTop = 220;
    const afterTop = beforeTop + 1250;
    const next = compensateScrollTop(480, beforeTop, afterTop);
    expect(next).toBe(480 + 1250);
    // Anchor's screen position after scrolling to next scrollTop: afterTop - (next - prev) === beforeTop
    expect(afterTop - (next - 480)).toBe(beforeTop);
  });

  it('compensates top-trimming above the viewport (negative delta)', () => {
    const beforeTop = 300;
    const afterTop = beforeTop - 1400; // content above removed -> anchor moved up by 1400px
    const next = compensateScrollTop(2000, beforeTop, afterTop);
    expect(next).toBe(600);
    expect(afterTop - (next - 2000)).toBe(beforeTop);
  });

  it('clamps negative results at 0 and leaves unchanged position intact for 0 delta', () => {
    expect(compensateScrollTop(120, 300, -900)).toBe(0);
    expect(compensateScrollTop(750, 200, 200)).toBe(750);
  });
});

describe('trimWindowAroundActive', () => {
  it('enforces MAX_BEFORE_ACTIVE (2) and MAX_AFTER_ACTIVE (3) bounds and counts trims', () => {
    const result = trimWindowAroundActive({ start: 0, end: 12 }, 6, 30);
    expect(result.window).toEqual({
      start: 6 - MAX_BEFORE_ACTIVE,
      end: 6 + MAX_AFTER_ACTIVE,
    });
    expect(result.window).toEqual({ start: 4, end: 9 });
    expect(result.trimmedTopCount).toBe(4);
    expect(result.trimmedBottomCount).toBe(3);
  });

  it('never trims the active chapter or immediate neighbors near book edges', () => {
    const nearStart = trimWindowAroundActive({ start: 0, end: 8 }, 0, 20);
    expect(nearStart.window.start).toBe(0);
    expect(nearStart.window.end).toBe(MAX_AFTER_ACTIVE);
    expect(nearStart.trimmedTopCount).toBe(0);
    expect(nearStart.trimmedBottomCount).toBe(8 - MAX_AFTER_ACTIVE); // 5 removed (indices 4..8)
    expect(nearStart.window.start).toBeLessThanOrEqual(0);
    expect(nearStart.window.end).toBeGreaterThanOrEqual(0);

    const activeOne = trimWindowAroundActive({ start: 0, end: 6 }, 1, 20);
    expect(activeOne.window).toEqual({ start: 0, end: 4 });
    // Immediate neighbor chapter 0 is still present even though MAX_BEFORE_ACTIVE=2 allows it.
    expect(activeOne.window.start).toBe(0);

    const nearEnd = trimWindowAroundActive({ start: 2, end: 15 }, 14, 16);
    expect(nearEnd.window).toEqual({ start: 12, end: 15 });
    expect(nearEnd.trimmedBottomCount).toBe(0);
    expect(nearEnd.window.end).toBe(15);
  });

  it('is idempotent when already within bounds and never excludes activeIndex', () => {
    const within: ChapterWindow = { start: 3, end: 8 };
    const res = trimWindowAroundActive(within, 5, 20);
    expect(res).toEqual({ window: { start: 3, end: 8 }, trimmedTopCount: 0, trimmedBottomCount: 0 });
    for (const active of [0, 1, 2, 7, 18, 19]) {
      for (const w of [{ start: 0, end: 19 }, { start: 18, end: 19 }, { start: 0, end: 1 }]) {
        const res = trimWindowAroundActive(w, active, 20);
        const r = res.window;
        expect(r.start).toBeGreaterThanOrEqual(Math.max(0, active - MAX_BEFORE_ACTIVE));
        expect(r.start).toBeLessThanOrEqual(r.end);
        if (w.start <= active && active <= w.end) {
          expect(r.start).toBeGreaterThanOrEqual(Math.max(w.start, Math.max(0, active - MAX_BEFORE_ACTIVE)));
          expect(r.end).toBeLessThanOrEqual(Math.min(w.end, Math.min(19, active + MAX_AFTER_ACTIVE)));
          expect(r.start).toBeLessThanOrEqual(active);
          expect(r.end).toBeGreaterThanOrEqual(active);
        }
      }
    }
  });

  it('regression (P2 #1): bounds runaway windows cleanly while keeping active chapter and immediate neighbors', () => {
    for (const active of [0, 1, 2, 11, 27, 28, 29]) {
      const grown: ChapterWindow = { start: 0, end: 29 };
      const res = trimWindowAroundActive(grown, active, 30);
      const w = res.window;
      expect(w).toEqual({
        start: Math.max(0, active - MAX_BEFORE_ACTIVE),
        end: Math.min(29, active + MAX_AFTER_ACTIVE),
      });
      expect(w.end - w.start + 1).toBeLessThanOrEqual(MAX_BEFORE_ACTIVE + MAX_AFTER_ACTIVE + 1);
      // Active and immediate neighbors inside the book are always preserved.
      expect(w.start).toBeLessThanOrEqual(active);
      expect(w.end).toBeGreaterThanOrEqual(active);
      expect(w.start).toBeLessThanOrEqual(Math.max(0, active - 1));
      expect(w.end).toBeGreaterThanOrEqual(Math.min(29, active + 1));
      expect(res.trimmedTopCount).toBe(w.start - grown.start);
      expect(res.trimmedBottomCount).toBe(grown.end - w.end);
      // Idempotent on repeat trim -> cannot oscillate.
      expect(trimWindowAroundActive(w, active, 30)).toEqual({
        window: w, trimmedTopCount: 0, trimmedBottomCount: 0,
      });
    }
  });
});

describe('computeActiveChapterAndProgress & computeTargetScrollTopForChapter', () => {
  const clientHeight = 800;
  const totalChapters = 3;
  const sections = [
    { index: 0, top: 0, height: 1600 },
    { index: 1, top: 1660, height: 1500 },
    { index: 2, top: 3220, height: 1500 },
  ];

  it('transitions active chapter 0 -> 1 -> 2 as the reading probe crosses section tops', () => {
    const start = computeActiveChapterAndProgress(sections, 0, clientHeight, totalChapters);
    expect(start.chapterIndex).toBe(0);
    expect(start.scrollFraction).toBe(0);
    expect(start.percent).toBe(0);

    // Scroll so probeY (scrollTop + min(800*0.25,160) = scrollTop + 160) enters section 1 (top 1660)
    const intoCh1 = computeActiveChapterAndProgress(sections, 1660 - 159 + 20, clientHeight, totalChapters);
    expect(intoCh1.chapterIndex).toBe(1);
    expect(intoCh1.percent).toBeGreaterThanOrEqual(33);

    const intoCh2 = computeActiveChapterAndProgress(sections, 3220 - 160 + 30, clientHeight, totalChapters);
    expect(intoCh2.chapterIndex).toBe(2);
    expect(intoCh2.percent).toBeGreaterThanOrEqual(67);
  });

  it('snaps to the last mounted chapter with scrollFraction 1 and percent 100 ONLY at end of book', () => {
    const lastBottom = sections[2].top + sections[2].height; // 4720
    const flushTop = lastBottom - clientHeight - 2; // within 4px of bottom
    const res = computeActiveChapterAndProgress(sections, flushTop, clientHeight, totalChapters);
    expect(res.chapterIndex).toBe(2);
    expect(res.scrollFraction).toBe(1);
    expect(res.percent).toBe(100);
  });

  it('does NOT snap to last mounted chapter mid-book even when mounted bottom is above viewport bottom (P1 #3)', () => {
    const shortSections = [
      { index: 9, top: 0, height: 180 },
      { index: 10, top: 220, height: 180 },
      { index: 11, top: 440, height: 180 },
      { index: 12, top: 660, height: 180 },
      { index: 13, top: 880, height: 180 }, // lastBottom = 1060, mid-book (index 13 of 30)
    ];
    const clientH = 800;
    const total = 30;

    // Mounted window bottom (1060) is above viewport bottom (1120) -> must still use reading probe, not snap to 13.
    const flushMid = computeActiveChapterAndProgress(shortSections, 320, clientH, total);
    expect(flushMid.chapterIndex).toBe(11); // probeY = 320 + 160 = 480 -> inside index 11 [440, 620)
    expect(flushMid.chapterIndex).not.toBe(13);
    expect(flushMid.scrollFraction).toBeCloseTo(40 / 180, 6);
    expect(flushMid.scrollFraction).toBeLessThan(1);

    // Jump to top of short chapter 9 with only [9, 10] mounted: probe lands on 9, never forced to 10 @ fraction 1.
    const jumpedShort = computeActiveChapterAndProgress(shortSections.slice(0, 2), 0, clientH, total);
    expect(jumpedShort.chapterIndex).toBe(9);
    expect(jumpedShort.scrollFraction).toBeCloseTo(160 / 180, 6);

    // Same mounted window DOES snap to scrollFraction 1 when its last index IS the final chapter of the book.
    const endOfBook = computeActiveChapterAndProgress(shortSections, 320, clientH, 14);
    expect(endOfBook.chapterIndex).toBe(13);
    expect(endOfBook.scrollFraction).toBe(1);
    expect(endOfBook.percent).toBe(100);
  });

  it('handles short chapters (height <= clientHeight) using the probe line', () => {
    const shortSections = [
      { index: 4, top: 0, height: 300 },
      { index: 5, top: 360, height: 300 },
      { index: 6, top: 720, height: 300 },
      { index: 7, top: 1080, height: 300 },
    ];
    const res = computeActiveChapterAndProgress(shortSections, 0, clientHeight, 10);
    expect(res.chapterIndex).toBe(4);
    // probeY = 160 -> (160 - 0) / 300
    expect(res.scrollFraction).toBeCloseTo(160 / 300, 6);
  });

  it('restores exact scroll offset via computeTargetScrollTopForChapter (round-trip)', () => {
    for (const sec of sections) {
      for (const f of [0, 0.15, 0.37, 0.5, 0.82, 1]) {
        const targetTop = computeTargetScrollTopForChapter(sec.top, sec.height, clientHeight, f);
        const back = computeActiveChapterAndProgress(sections, targetTop, clientHeight, totalChapters);
        expect(back.chapterIndex).toBe(sec.index);
        expect(back.scrollFraction).toBeCloseTo(f, 6);
      }
    }
  });

  it('handles empty sections, negative target fractions, and non-positive totalChapters safely', () => {
    expect(computeActiveChapterAndProgress([], 500, clientHeight, 10)).toEqual({
      chapterIndex: 0,
      scrollFraction: 0,
      percent: 0,
    });
    expect(computeTargetScrollTopForChapter(200, 1500, clientHeight, -3)).toBe(200);
    expect(computeTargetScrollTopForChapter(200, 500, clientHeight, 0.5)).toBe(200);
    expect(computeActiveChapterAndProgress(sections, 0, clientHeight, 0).percent).toBe(0);
  });
});
