#!/usr/bin/env node
/**
 * Pure-local Song Edition Electron smoke test — Lumina Folio (宋韵书阁).
 *
 * Launches the real compiled Electron app (dist-electron/main.cjs + dist/index.html)
 * with an isolated temporary userData directory and runs 6 offline journeys:
 *   1. song-bookshelf-home.png         Home bookshelf (3 bundled books, search, capsules, no online nav)
 *   2. song-categories.png             Pure-local category browser (status / tags / formats with counts)
 *   3. song-reader-immersive.png       红楼梦（节选） continuous scroll default -> song-continuous-scroll.png -> song-reader-panel.png
 *   4. song-reader-zh-vertical.png     宋词名篇选 Vertical-RTL + volume TOC -> song-reader-paginated.png
 *   5. song-settings-local.png         Pure-local Settings -> song-cache.png (TTL/LRU preserved)
 *      + song-custom-sources-empty.png / song-custom-sources-imported.png (custom sources 3-way import)
 *   6. Mobile 390x844 portrait         10 mobile screenshots, 0px overflow everywhere, errors: []
 *
 * Offline enforcement: all external http(s) URLs are blocked at the CDP network layer
 * and counted — any attempted external request fails the run.
 *
 * Usage: node tests/electron-smoke.mjs   (Node >= 22: global fetch + WebSocket)
 */
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, statSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artifactsDir = path.join(repoRoot, 'test-artifacts');
const DEFAULT_CDP_PORT = 9333;
let cdpPort = DEFAULT_CDP_PORT;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const summary = {
  cdpPort: null,
  steps: [],
  errors: [],
  externalRequests: [],
  ignoredNetworkLogErrors: 0,
  screenshots: {},
  totalDurationMs: 0,
  exitCode: 1,
};

function recordStep(name, ok, durationMs, detail) {
  const step = { name, ok, durationMs };
  if (detail) step.detail = detail;
  summary.steps.push(step);
  console.log(`[smoke] ${name}: ${ok ? 'OK' : 'FAIL'} (${durationMs}ms)${detail ? ' — ' + detail : ''}`);
}

let child = null;
let ws = null;
let tempUserDataDir = null;
let childExited = false;
let stderrTail = '';

const pending = new Map();
let nextId = 1;

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error('CDP timeout: ' + method));
      }
    }, 30_000);
    pending.set(id, {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

function handleCdpEvent(msg) {
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    summary.errors.push({
      kind: 'exception',
      text: d.exception?.description ?? d.text,
      url: d.url,
    });
  } else if (msg.method === 'Log.entryAdded') {
    const entry = msg.params.entry;
    if (entry.level !== 'error') return;
    if (entry.source === 'network' || /Failed to load resource/i.test(entry.text)) {
      summary.ignoredNetworkLogErrors += 1;
    } else {
      summary.errors.push({ kind: 'log', text: entry.text, url: entry.url });
    }
  } else if (msg.method === 'Network.requestWillBeSent') {
    const url = msg.params?.request?.url ?? '';
    if (/^https?:\/\//i.test(url) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(url)) {
      summary.externalRequests.push(url);
    }
  }
}

async function evaluate(expression) {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) {
    throw new Error('Evaluate failed: ' + (res.exceptionDetails.exception?.description ?? res.exceptionDetails.text));
  }
  return res.result?.value;
}

async function waitFor(expression, timeoutMs, label) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await evaluate(expression)) return Date.now() - start;
    await sleep(200);
  }
  throw new Error(`Timeout after ${timeoutMs}ms waiting for ${label}`);
}

async function screenshot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(artifactsDir, name);
  writeFileSync(file, Buffer.from(data, 'base64'));
  summary.screenshots[name] = { path: file, bytes: statSync(file).size };
  console.log(`[smoke] screenshot ${name} (${summary.screenshots[name].bytes} bytes)`);
}

function canListen(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, '127.0.0.1');
  });
}
async function pickCdpPort() {
  if (await canListen(DEFAULT_CDP_PORT)) return DEFAULT_CDP_PORT;
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

async function findPageTarget() {
  const start = Date.now();
  while (Date.now() - start < 45_000) {
    if (childExited) throw new Error('Electron exited before DevTools came up. stderr: ' + stderrTail);
    try {
      const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const targets = await res.json();
      const target = targets.find((t) => t.type === 'page' && /index\.html/.test(t.url));
      if (target) return target;
    } catch { /* DevTools endpoint not up yet */ }
    await sleep(400);
  }
  throw new Error('No index.html CDP target appeared within 45s. stderr: ' + stderrTail);
}

async function runStep(name, fn) {
  const t = Date.now();
  try {
    const detail = await fn();
    recordStep(name, true, Date.now() - t, detail);
  } catch (err) {
    recordStep(name, false, Date.now() - t, String(err?.message ?? err));
    await screenshot('song-smoke-failure.png').catch(() => {});
    throw err;
  }
}

const zeroOnlineUiExpr = `(() => {
  return !document.querySelector('[data-testid="nav-discover"]')
    && !document.querySelector('[data-testid="nav-search"]')
    && !document.querySelector('[data-testid^="source-toggle-"]')
    && !document.querySelector('[data-testid="opds-url-input"]')
    && !document.querySelector('[data-testid="sources-health-check-btn"]');
})()`;

const clickBookCoverExpr = (title) => `(() => {
  const cards = Array.from(document.querySelectorAll('[data-testid="book-card"]'));
  const card = cards.find(c => (c.textContent || '').includes(${JSON.stringify(title)}));
  if (!card) return false;
  const btn = card.querySelector('button[aria-label]') || card.querySelector('button');
  if (!btn) return false;
  btn.click();
  return true;
})()`;

const centerTapExpr = `(() => {
  const x = Math.round(window.innerWidth / 2);
  const y = Math.round(window.innerHeight / 2);
  const target = document.elementFromPoint(x, y) || document.querySelector('.folio-prose') || document.querySelector('[data-testid="reader-view"]');
  if (!target) return false;
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  return true;
})()`;

async function setReaderQuickPanel(desiredVisible) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const isVisible = await evaluate(`!!document.querySelector('[data-testid="reader-quick-panel"]')`);
    if (isVisible === desiredVisible) return;
    await evaluate(centerTapExpr);
    await sleep(260);
  }
  const finalState = await evaluate(`!!document.querySelector('[data-testid="reader-quick-panel"]')`);
  if (finalState !== desiredVisible) {
    throw new Error(`Reader quick panel visibility did not reach ${desiredVisible}`);
  }
}

const mobileOverflowExpr = `(() => {
  const innerWidth = window.innerWidth;
  const scrollWidth = document.documentElement.scrollWidth;
  const overflow = scrollWidth - innerWidth;
  const offenders = [];
  if (overflow > 0) {
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > innerWidth + 0.5) {
        const cs = getComputedStyle(el);
        if (cs.position === 'fixed' && el.getAttribute('data-testid') === 'reader-toc-backdrop') continue;
        offenders.push({ tag: el.tagName, testid: el.getAttribute('data-testid'), cls: String(el.className || '').slice(0, 52), right: Math.round(r.right) });
        if (offenders.length >= 8) break;
      }
    }
  }
  return { innerWidth, scrollWidth, overflow, offenders };
})()`;

async function assertMobileNoOverflow(label) {
  const box = await evaluate(mobileOverflowExpr);
  if (box.overflow !== 0) {
    throw new Error(`${label} has ${box.overflow}px horizontal overflow: ${JSON.stringify(box.offenders)}`);
  }
  return box;
}

// Step 1: Home opens directly on pure-local Bookshelf with 3 bundled books & zero online nav.
async function stepBookshelfHome() {
  await send('Emulation.setDeviceMetricsOverride', { width: 1360, height: 880, deviceScaleFactor: 1, mobile: false });
  await waitFor(
    `!!document.querySelector('[data-testid="bookshelf-view"]') && document.querySelectorAll('[data-testid="bookshelf-grid"] [data-testid="book-card"]').length >= 3`,
    25_000, 'bookshelf home with built-in sample books',
  );
  await waitFor(zeroOnlineUiExpr, 5_000, 'zero online nav/source elements');
  await evaluate(`document.fonts?.ready ? document.fonts.ready.then(() => true) : true`);
  await sleep(500);

  const info = await evaluate(`(() => {
    const text = document.querySelector('[data-testid="bookshelf-view"]').textContent;
    return {
      cards: document.querySelectorAll('[data-testid="bookshelf-grid"] [data-testid="book-card"]').length,
      hasSearch: !!document.querySelector('[data-testid="bookshelf-search-input"]'),
      hasImport: !!document.querySelector('[data-testid="bookshelf-import-btn"]'),
      hasPills: !!document.querySelector('[data-testid="bookshelf-category-pills"]'),
      hasHongloumeng: text.includes('红楼梦（节选）'),
      hasSongci: text.includes('宋词名篇选'),
      hasWalden: text.includes('Walden'),
    };
  })()`);
  if (!info.hasSearch || !info.hasImport || !info.hasPills || !info.hasHongloumeng || !info.hasSongci || !info.hasWalden) {
    throw new Error('Bookshelf home missing required elements: ' + JSON.stringify(info));
  }
  await screenshot('song-bookshelf-home.png');
  return `${info.cards} built-in books in 3:4 cover grid, search + capsules present, zero online nav`;
}

// Step 2: Pure-local Categories view (status / tag / format capsules with live counts).
async function stepCategories() {
  await evaluate(`document.querySelector('[data-testid="nav-categories"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="categories-view"]')`, 10_000, 'categories view');
  await sleep(350);
  const ok = await evaluate(`(() => {
    const root = document.querySelector('[data-testid="categories-view"]');
    const t = root.textContent || '';
    return t.includes('阅读状态') && t.includes('书籍标签') && t.includes('文件格式')
      && t.includes('内置典藏') && t.includes('Markdown') && !!root.querySelector('[data-testid="categories-import-btn"]');
  })()`);
  if (!ok) throw new Error('Categories view missing status/tag/format sections');
  if (!(await evaluate(zeroOnlineUiExpr))) throw new Error('Online UI elements detected on categories page');
  await screenshot('song-categories.png');
  return 'categories view shows status/tag/format capsules with live local counts';
}

// Step 3: 红楼梦（节选） -> immersive default -> center tap -> Tomato quick bottom panel.
async function stepReaderImmersiveAndPanel() {
  await evaluate(`document.querySelector('[data-testid="nav-bookshelf"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="bookshelf-grid"]')`, 10_000, 'back on bookshelf');
  await sleep(200);
  if (!(await evaluate(clickBookCoverExpr('红楼梦（节选）')))) {
    throw new Error('红楼梦（节选） card cover not found');
  }
  await waitFor(`(() => {
    const p = document.querySelector('[data-testid="reader-view"] .folio-prose');
    return !!p && p.textContent.trim().length > 30;
  })()`, 20_000, '红楼梦 immersive prose loaded');

  const immersive = await evaluate(`(() => {
    const header = document.querySelector('[data-testid="reader-view"] header');
    const hr = header ? header.getBoundingClientRect() : null;
    return {
      dockPresent: !!document.querySelector('[data-testid="reader-bottom-dock"]'),
      statsPresent: !!document.querySelector('[data-testid="reader-panel-stats"]'),
      headerHeight: hr ? Math.round(hr.height) : 0,
    };
  })()`);
  if (immersive.dockPresent || immersive.statsPresent || immersive.headerHeight > 40) {
    throw new Error('Reader is not in default immersive mode: ' + JSON.stringify(immersive));
  }
  await sleep(350);
  await screenshot('song-reader-immersive.png');

  // 3b. Continuous multi-chapter native vertical scroll assertions (layout === 'scroll').
  await waitFor(`(() => {
    const vp = document.querySelector('[data-testid="reader-viewport"]');
    return !!vp && !!vp.querySelector('[data-testid="reader-continuous-stream"]')
      && !!vp.querySelector('section[data-chapter-index="0"]')
      && !!vp.querySelector('section[data-chapter-index="1"]');
  })()`, 10_000, 'continuous scroll stream active with initial window [0, 1]');

  const streamInit = await evaluate(`(() => {
    const vp = document.querySelector('[data-testid="reader-viewport"]');
    const cs = getComputedStyle(vp);
    return {
      overflowY: cs.overflowY,
      scrollSnapType: cs.scrollSnapType || cs.getPropertyValue('scroll-snap-type'),
      hasStream: !!vp.querySelector('[data-testid="reader-continuous-stream"]'),
      hasCh0: !!vp.querySelector('section[data-chapter-index="0"]'),
      hasCh1: !!vp.querySelector('section[data-chapter-index="1"]'),
      ch2PreMountedBeforeScroll: !!vp.querySelector('section[data-chapter-index="2"]'),
    };
  })()`);
  if (
    streamInit.overflowY !== 'auto' || streamInit.scrollSnapType !== 'none'
    || !streamInit.hasStream || !streamInit.hasCh0 || !streamInit.hasCh1 || streamInit.ch2PreMountedBeforeScroll
  ) {
    throw new Error('Initial continuous scroll stream assertions failed: ' + JSON.stringify(streamInit));
  }

  // Smooth native scroll past Chapter 1 into Chapter 2 WITHOUT clicking Next Chapter.
  const ch2Title = await evaluate(`(() => {
    const vp = document.querySelector('[data-testid="reader-viewport"]');
    const sec1 = vp.querySelector('section[data-chapter-index="1"]');
    const target = sec1.querySelector('.folio-chapter-divider h2') || sec1.querySelector('h1, h2');
    return (target?.textContent || '').trim();
  })()`);
  if (!ch2Title) throw new Error('Chapter 2 heading not found in pre-mounted section 1');

  await send('Page.bringToFront').catch(() => {});
  await evaluate(`(() => {
    const vp = document.querySelector('[data-testid="reader-viewport"]');
    const sec1 = vp.querySelector('section[data-chapter-index="1"]');
    const sec1Top = sec1.getBoundingClientRect().top - vp.getBoundingClientRect().top + vp.scrollTop;
    vp.scrollTo({ top: Math.round(sec1Top + 160), behavior: 'smooth' });
    return true;
  })()`);
  await waitFor(`(() => {
    const vp = document.querySelector('[data-testid="reader-viewport"]');
    const headerText = document.querySelector('[data-testid="reader-header"]')?.textContent || '';
    return headerText.includes(${JSON.stringify(ch2Title)}) && !!vp.querySelector('section[data-chapter-index="2"]');
  })()`, 12_000, 'header shows Chapter 2 title & Chapter 3 auto-appended on passive scroll');

  // Wait >200ms then tap left 1/3 and right 1/3 -> scrollTop must stay completely unchanged (0px jump).
  await sleep(320);
  const inertTapResult = await evaluate(`(async () => {
    const vp = document.querySelector('[data-testid="reader-viewport"]');
    const before = vp.scrollTop;
    const tapAt = (ratioX) => {
      const rect = vp.getBoundingClientRect();
      const x = Math.round(rect.left + rect.width * ratioX);
      const y = Math.round(rect.top + rect.height * 0.5);
      const el = document.elementFromPoint(x, y) || vp;
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
    };
    tapAt(0.15);
    await new Promise(r => setTimeout(r, 90));
    const afterLeft = vp.scrollTop;
    tapAt(0.85);
    await new Promise(r => setTimeout(r, 90));
    const afterRight = vp.scrollTop;
    return {
      before, afterLeft, afterRight,
      panelOpenedBySideTap: !!document.querySelector('[data-testid="reader-quick-panel"]'),
    };
  })()`);
  if (inertTapResult.afterLeft !== inertTapResult.before || inertTapResult.afterRight !== inertTapResult.before) {
    throw new Error('Left/right tap in continuous scroll mode caused scrollTop jump: ' + JSON.stringify(inertTapResult));
  }

  // Frame a chapter boundary cleanly (previous chapter tail + hairline divider + next chapter h2).
  await evaluate(`(() => {
    const vp = document.querySelector('[data-testid="reader-viewport"]');
    const divider = vp.querySelector('section[data-chapter-index="2"] .folio-chapter-divider')
      || vp.querySelector('section[data-chapter-index="1"] .folio-chapter-divider');
    if (divider) {
      const divTop = divider.getBoundingClientRect().top - vp.getBoundingClientRect().top + vp.scrollTop;
      vp.scrollTop = Math.max(0, Math.round(divTop - 115));
    }
    return true;
  })()`);
  await sleep(260);

  // Tap center 1/3 -> Tomato quick panel opens cleanly (0 color dots in dock).
  await evaluate(centerTapExpr);
  await waitFor(`!!document.querySelector('[data-testid="reader-quick-panel"]') && !!document.querySelector('[data-testid="reader-bottom-dock"]')`, 5_000, 'center tap opens Tomato quick panel');
  await sleep(280);
  const contPanelCheck = await evaluate(`(() => {
    const dock = document.querySelector('[data-testid="reader-bottom-dock"]');
    const btns = Array.from(dock.querySelectorAll('button'));
    const ids = btns.map(b => b.getAttribute('data-testid')).sort();
    return {
      exactThree: JSON.stringify(ids) === JSON.stringify(['reader-dock-daynight', 'reader-dock-settings', 'reader-dock-toc']),
      btnCount: btns.length,
      untaggedBtns: dock.querySelectorAll('button:not([data-testid])').length,
      hlDots: dock.querySelectorAll('[class*="hl-dot"]').length,
    };
  })()`);
  if (!contPanelCheck.exactThree || contPanelCheck.btnCount !== 3 || contPanelCheck.untaggedBtns !== 0 || contPanelCheck.hlDots !== 0) {
    throw new Error('Continuous scroll Tomato panel dock has color dots or wrong entries: ' + JSON.stringify(contPanelCheck));
  }
  await screenshot('song-continuous-scroll.png');

  await setReaderQuickPanel(true);
  await waitFor(
    `!!document.querySelector('[data-testid="reader-panel-stats"]') && !!document.querySelector('[data-testid="reader-chapter-slider-row"]') && !!document.querySelector('[data-testid="reader-listen-btn"]') && !!document.querySelector('[data-testid="reader-bottom-dock"]')`,
    5_000, 'expanded Tomato quick panel elements',
  );
  const panelCheck = await evaluate(`(() => {
    const dock = document.querySelector('[data-testid="reader-bottom-dock"]');
    const btns = Array.from(dock.querySelectorAll('button'));
    const ids = btns.map(b => b.getAttribute('data-testid')).sort();
    const listenText = (document.querySelector('[data-testid="reader-listen-btn"]')?.textContent || '').trim();
    return {
      btnCount: btns.length,
      untaggedBtns: dock.querySelectorAll('button:not([data-testid])').length,
      exactThree: JSON.stringify(ids) === JSON.stringify(['reader-dock-daynight', 'reader-dock-settings', 'reader-dock-toc']),
      listenText,
      daynightText: (document.querySelector('[data-testid="reader-dock-daynight"]')?.textContent || '').trim(),
    };
  })()`);
  if (!panelCheck.exactThree || panelCheck.btnCount !== 3 || panelCheck.untaggedBtns !== 0 || !panelCheck.listenText.includes('听')) {
    throw new Error('Bottom dock is not clean 3-entry (color dots present?) or listen button wrong: ' + JSON.stringify(panelCheck));
  }
  await sleep(350);
  await screenshot('song-reader-panel.png');
  return `immersive h=${immersive.headerHeight}px default; center tap reveals clean Tomato panel (${panelCheck.daynightText}, zero color dots)`;
}

// Step 4: 宋词名篇选 -> 竖排 via reader-more-btn + volume TOC -> paginated 平移.
async function stepSongciVerticalAndPaginated() {
  await setReaderQuickPanel(false);
  await evaluate(`document.querySelector('[data-testid="reader-back-btn"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="bookshelf-view"]')`, 10_000, 'bookshelf after back');
  await sleep(200);
  if (!(await evaluate(clickBookCoverExpr('宋词名篇选')))) {
    throw new Error('宋词名篇选 card cover not found');
  }
  await waitFor(`!!document.querySelector('[data-testid="reader-view"] .folio-prose')`, 20_000, '宋词名篇选 loaded');

  await setReaderQuickPanel(true);
  await waitFor(`(() => { const b = document.querySelector('[data-testid="reader-more-btn"]'); return b && b.getClientRects().length > 0; })()`, 5_000, 'reader-more-btn visible');
  await evaluate(`document.querySelector('[data-testid="reader-more-btn"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="reader-more-menu"] [data-testid="reader-layout-vertical"]')`, 5_000, 'more menu vertical toggle');
  await evaluate(`document.querySelector('[data-testid="reader-more-menu"] [data-testid="reader-layout-vertical"]').click(); true`);
  await waitFor(`(() => {
    const el = document.querySelector('.folio-vertical-rtl');
    return !!el && /[\\u4e00-\\u9fff]/.test(el.textContent || '');
  })()`, 10_000, 'Vertical-RTL layout with Chinese text');

  // Verify volume-grouped TOC (第一卷 / 第二卷) in the 3-tab book drawer.
  await evaluate(`(() => {
    if (!document.querySelector('[data-testid="reader-book-drawer"]')) {
      document.querySelector('[data-testid="reader-dock-toc"]')?.click();
    }
    return true;
  })()`);
  await waitFor(`!!document.querySelector('[data-testid="reader-booktab-toc-panel"]')`, 5_000, 'TOC panel open');
  await sleep(250);
  const tocCheck = await evaluate(`(() => {
    const drawer = document.querySelector('[data-testid="reader-book-drawer"]');
    const t = drawer?.textContent || '';
    const volHeaders = Array.from(drawer.querySelectorAll('button[aria-expanded]')).map(b => (b.textContent || '').trim());
    return { hasV1: t.includes('第一卷'), hasV2: t.includes('第二卷'), volHeaders, tabs: ['reader-booktab-detail', 'reader-booktab-toc', 'reader-booktab-notes'].every(id => !!drawer.querySelector('[data-testid="' + id + '"]')) };
  })()`);
  if (!tocCheck.hasV1 || !tocCheck.hasV2 || !tocCheck.tabs) {
    throw new Error('Volume-grouped TOC or 3-tab book drawer missing: ' + JSON.stringify(tocCheck));
  }

  // Close drawer cleanly and return to immersive vertical view for screenshot.
  await evaluate(`document.querySelector('[data-testid="reader-toc-backdrop"]')?.click(); true`);
  await waitFor(`!document.querySelector('[data-testid="reader-book-drawer"]')`, 5_000, 'book drawer closed');
  await setReaderQuickPanel(false);
  await evaluate(`(() => {
    const p = document.querySelector('.folio-vertical-rtl .folio-prose p');
    if (p) p.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return true;
  })()`);
  await sleep(450);
  await screenshot('song-reader-zh-vertical.png');

  // Switch to paginated 平移 and capture screenshot.
  await setReaderQuickPanel(true);
  await evaluate(`document.querySelector('[data-testid="reader-dock-settings"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="reader-paging-segment"]')`, 5_000, '5-row settings drawer paging segment');
  await evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('[data-testid="reader-paging-segment"] button'));
    const target = btns.find(b => (b.textContent || '').includes('平移'));
    if (target) target.click();
    return true;
  })()`);
  await waitFor(`!!document.querySelector('.folio-paginated')`, 5_000, 'paginated layout active');
  await evaluate(`document.querySelector('[data-testid="reader-typography-backdrop"]')?.click(); true`);
  await waitFor(`!document.querySelector('[data-testid="reader-settings-drawer"]')`, 5_000, 'settings drawer closed');
  await setReaderQuickPanel(false);
  await sleep(450);
  await screenshot('song-reader-paginated.png');

  return `Vertical-RTL + volume TOC (${tocCheck.volHeaders.slice(0, 4).join(', ')}) + paginated 平移 verified`;
}

// Step 5: Settings (阅读与导入 / 自定义书源 / 存储与缓存) + custom-source import -> scope toggle -> clean reset.
async function stepSettingsLocal() {
  const errorsBeforeCustomSources = summary.errors.length;
  await evaluate(`document.querySelector('[data-testid="reader-back-btn"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="bookshelf-view"]')`, 10_000, 'bookshelf before settings');
  const outOfBoxScope = await evaluate(`!!document.querySelector('[data-testid="search-scope-toggle"]')`);
  if (outOfBoxScope) throw new Error('search-scope-toggle must NOT exist out of the box');

  await evaluate(`document.querySelector('[data-testid="nav-settings"]').click(); true`);
  await waitFor(`(() => {
    const dlg = document.querySelector('[data-testid="settings-modal"]');
    return !!dlg && dlg.open
      && !!document.querySelector('[data-testid="settings-tab-general"]')
      && !!document.querySelector('[data-testid="settings-tab-custom_sources"]')
      && !!document.querySelector('[data-testid="settings-tab-cache"]')
      && !!document.querySelector('[data-testid="restore-samples-btn"]');
  })()`, 10_000, 'three-tab settings modal');

  const cleanCheck = await evaluate(`(() => {
    const dlg = document.querySelector('[data-testid="settings-modal"]');
    const tabs = Array.from(dlg.querySelectorAll('header [data-testid^="settings-tab-"]')).map(b => b.textContent.trim());
    return {
      tabs,
      zeroSources: document.querySelectorAll('[data-testid^="source-toggle-"]').length === 0,
      zeroOpds: !dlg.querySelector('[data-testid="opds-url-input"]'),
      zeroHealth: !dlg.querySelector('[data-testid="sources-health-check-btn"]'),
      hasRestore: !!dlg.querySelector('[data-testid="restore-samples-btn"]'),
      noScopeToggle: !document.querySelector('[data-testid="search-scope-toggle"]'),
    };
  })()`);
  if (
    JSON.stringify(cleanCheck.tabs) !== JSON.stringify(['阅读与导入', '自定义书源', '存储与缓存'])
    || !cleanCheck.zeroSources || !cleanCheck.zeroOpds || !cleanCheck.zeroHealth || !cleanCheck.hasRestore || !cleanCheck.noScopeToggle
  ) {
    throw new Error('Settings modal failed pure-local assertions: ' + JSON.stringify(cleanCheck));
  }
  await sleep(300);
  await screenshot('song-settings-local.png');

  // 5a. Custom sources tab — default EMPTY, 1-line disclaimer, zero built-in sources / toggles.
  await evaluate(`document.querySelector('[data-testid="settings-tab-custom_sources"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="custom-sources-panel"]') && !!document.querySelector('[data-testid="custom-sources-empty"]')`, 5_000, 'custom sources empty state');
  const emptyCheck = await evaluate(`(() => {
    const panel = document.querySelector('[data-testid="custom-sources-panel"]');
    const t = panel.textContent || '';
    const forbidden = ['古腾堡', 'Project Gutenberg', 'Standard Ebooks', '维基文库', 'Wikisource', '书格'];
    return {
      hasDisclaimer: t.includes('仅提供通用格式解析，不内置任何第三方书源，用户自行导入的外部书源由用户自担合规责任。'),
      hasEmptyText: t.includes('尚未导入自定义书源。支持标准 OPDS 1.2/2.0 与通用声明式 JSON 规则。'),
      zeroSourceToggles: document.querySelectorAll('[data-testid^="source-toggle-"]').length === 0,
      zeroRuleToggles: document.querySelectorAll('[data-testid^="rule-toggle-"], [data-testid^="opds-toggle-"]').length === 0,
      noBuiltins: forbidden.every(name => !t.includes(name)),
      internalOverflow: panel.scrollWidth - panel.clientWidth,
    };
  })()`);
  if (!emptyCheck.hasDisclaimer || !emptyCheck.hasEmptyText || !emptyCheck.zeroSourceToggles || !emptyCheck.zeroRuleToggles || !emptyCheck.noBuiltins || emptyCheck.internalOverflow > 0) {
    throw new Error('Custom sources empty panel assertions failed: ' + JSON.stringify(emptyCheck));
  }
  await sleep(300);
  await screenshot('song-custom-sources-empty.png');

  // 5a-2. All three import tabs must use the dynamic 256 MB limit and never mention the stale legacy limit.
  const limitCopyCheck = await evaluate(`(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const panel = document.querySelector('[data-testid="custom-sources-panel"]');
    const results = {};
    for (const tab of ['url', 'file', 'paste']) {
      panel.querySelector('[data-testid="custom-import-tab-' + tab + '"]').click();
      await sleep(90);
      const t = panel.textContent || '';
      results[tab] = { has2MB: t.includes('2 MB'), has256MB: t.includes('256 MB') };
    }
    const ta = panel.querySelector('[data-testid="custom-json-textarea"]');
    return { results, textareaHasMaxLength: !!ta && ta.hasAttribute('maxlength') };
  })()`);
  if (
    limitCopyCheck.results.url.has2MB || limitCopyCheck.results.file.has2MB || limitCopyCheck.results.paste.has2MB
    || !limitCopyCheck.results.url.has256MB || !limitCopyCheck.results.file.has256MB
    || limitCopyCheck.textareaHasMaxLength
  ) {
    throw new Error('Custom sources import limit copy / textarea maxLength invalid: ' + JSON.stringify(limitCopyCheck));
  }

  // 5a-3. Paginated preview (50/page) + search + cross-page select-all + error capping in real Electron async parse.
  await evaluate(`(() => {
    const items = Array.from({ length: 120 }, (_, i) => ({
      type: 'opds', name: '分页书源 ' + i, url: 'https://example.org/opds/' + i, group: i % 2 === 0 ? '偶数组' : '奇数组',
    }));
    const el = document.querySelector('[data-testid="custom-json-textarea"]');
    const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    set.call(el, JSON.stringify(items));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(60);
  await evaluate(`document.querySelector('[data-testid="custom-json-parse-btn"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="custom-import-preview"]') && !!document.querySelector('[data-testid="custom-preview-pagination"]')`, 15_000, 'async worker preview with pagination (120 items)');
  const pagCheck = await evaluate(`(() => {
    const pv = document.querySelector('[data-testid="custom-import-preview"]');
    return {
      rendered: pv.querySelectorAll('[data-testid="custom-import-item-checkbox"]').length,
      pageText: (pv.querySelector('[data-testid="custom-preview-pagination"]')?.textContent || '').replace(/\\s+/g, ' '),
      hasSearch: !!pv.querySelector('[data-testid="custom-preview-search"]'),
      hasSelectAll: !!pv.querySelector('[data-testid="custom-import-select-all"]'),
      internalOverflow: pv.scrollWidth - pv.clientWidth,
    };
  })()`);
  if (pagCheck.rendered !== 50 || !pagCheck.pageText.includes('1 / 3') || !pagCheck.hasSearch || !pagCheck.hasSelectAll || pagCheck.internalOverflow > 0) {
    throw new Error('Preview pagination assertions failed: ' + JSON.stringify(pagCheck));
  }
  // Cross-page select-all: unselect all 120, reselect all 120, turn to page 2, verify count label persists.
  await evaluate(`(() => {
    const pv = document.querySelector('[data-testid="custom-import-preview"]');
    const all = pv.querySelector('[data-testid="custom-import-select-all"]');
    all.click();
    all.click();
    pv.querySelector('[data-testid="custom-preview-pagination-next"]').click();
    return true;
  })()`);
  await waitFor(`(document.querySelector('[data-testid="custom-preview-pagination"]')?.textContent || '').includes('2 / 3')`, 5_000, 'preview page 2 active');
  const crossPageCount = await evaluate(`(document.querySelector('[data-testid="custom-import-preview"]')?.textContent || '').includes('已选 120 / 120 项')`);
  if (!crossPageCount) throw new Error('Cross-page select-all lost selection count on page 2');

  // Preview search filter -> secondary select-filtered action appears and preserves other selections.
  await evaluate(`(() => {
    const el = document.querySelector('[data-testid="custom-preview-search"]');
    const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    set.call(el, '奇数组');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await waitFor(`!!document.querySelector('[data-testid="custom-import-select-filtered"]')`, 5_000, 'select-filtered button appears for active filter');
  await evaluate(`(() => { document.querySelector('[data-testid="custom-import-select-filtered"]').click(); return true; })()`);
  await waitFor(`(document.querySelector('[data-testid="custom-import-select-filtered"]')?.textContent || '').includes('选择当前筛选结果 (60)')`, 5_000, 'filtered deselect updates label');
  const filteredState = await evaluate(`({
    label: document.querySelector('[data-testid="custom-import-select-filtered"]')?.textContent || '',
    pvText: document.querySelector('[data-testid="custom-import-preview"]')?.textContent || '',
  })`);
  if (!filteredState.pvText.includes('已选 60 / 120 项')) {
    throw new Error('Filtered deselect should preserve the other 60 items: ' + JSON.stringify(filteredState));
  }
  await evaluate(`(() => { document.querySelector('[data-testid="custom-import-select-filtered"]').click(); return true; })()`);
  await waitFor(`(document.querySelector('[data-testid="custom-import-select-filtered"]')?.textContent || '').includes('取消当前筛选 (60)') && (document.querySelector('[data-testid="custom-import-preview"]')?.textContent || '').includes('已选 120 / 120 项')`, 5_000, 'filtered reselect restores all 120');
  // Cancel preview cleanly (does not import these 120 synthetic feeds).
  await evaluate(`document.querySelector('[data-testid="custom-import-cancel-btn"]').click(); true`);
  await waitFor(`!document.querySelector('[data-testid="custom-import-preview"]') && !!document.querySelector('[data-testid="custom-sources-empty"]')`, 5_000, 'preview canceled back to clean empty state');

  // 5a-4. Large paste (>= 200,000 chars) -> summary buffer (textarea stays small) -> background parse -> preview.
  const largePasteCheck = await evaluate(`(() => {
    const bigItems = Array.from({ length: 5000 }, (_, i) => ({
      type: 'opds', name: '大文本书源 ' + i, url: 'https://example.org/large/' + i,
    }));
    const raw = JSON.stringify(bigItems);
    const dt = new DataTransfer();
    dt.setData('text/plain', raw);
    const ta = document.querySelector('[data-testid="custom-json-textarea"]');
    const evt = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    const notPrevented = ta.dispatchEvent(evt);
    return { charLength: raw.length, defaultPrevented: !notPrevented };
  })()`);
  if (largePasteCheck.charLength < 200_000 || !largePasteCheck.defaultPrevented) {
    throw new Error('Large paste event was not intercepted: ' + JSON.stringify(largePasteCheck));
  }
  await waitFor(`!!document.querySelector('[data-testid="custom-large-paste-summary"]')`, 5_000, 'large paste summary box shown');
  const stagedBox = await evaluate(`(() => ({
    taValueLen: (document.querySelector('[data-testid="custom-json-textarea"]')?.value || '').length,
    hasClear: !!document.querySelector('[data-testid="custom-large-paste-clear-btn"]'),
    summaryLen: (document.querySelector('[data-testid="custom-large-paste-summary"]')?.textContent || '').length,
  }))()`);
  if (stagedBox.taValueLen > 1000 || !stagedBox.hasClear || stagedBox.summaryLen === 0) {
    throw new Error('Large paste leaked into textarea or summary missing: ' + JSON.stringify(stagedBox));
  }
  await evaluate(`document.querySelector('[data-testid="custom-json-parse-btn"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="custom-import-preview"]')`, 20_000, 'large paste parsed asynchronously into preview');
  const largePreviewCount = await evaluate(`(document.querySelector('[data-testid="custom-import-preview"]')?.textContent || '').includes('已选 5000 / 5000 项')`);
  if (!largePreviewCount) throw new Error('Large paste preview missing expected 5,000 selected items');
  await evaluate(`(() => {
    document.querySelector('[data-testid="custom-import-cancel-btn"]').click();
    document.querySelector('[data-testid="custom-large-paste-clear-btn"]')?.click();
    return true;
  })()`);
  await waitFor(`!document.querySelector('[data-testid="custom-import-preview"]') && !document.querySelector('[data-testid="custom-large-paste-summary"]')`, 5_000, 'large paste preview and summary cleared');

  // 5b. Paste a neutral synthetic Legado-style JSON rule (example.org only) -> preview -> import.
  const syntheticRule = [{
    bookSourceName: '松烟示例规则',
    bookSourceUrl: 'https://example.org',
    bookSourceGroup: '示例分组',
    enabled: true,
    searchUrl: 'https://example.org/search?q={{key}}',
    ruleSearch: {
      bookList: '.book-list',
      name: '.book-title',
      bookUrl: 'a.book-link',
      author: '.book-author',
    },
    ruleToc: {
      chapterList: '.chapter-list li',
      chapterName: 'a',
      chapterUrl: 'a',
    },
    ruleContent: {
      content: '#chapter-content',
    },
  }];
  await evaluate(`document.querySelector('[data-testid="custom-import-tab-paste"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="custom-json-textarea"]')`, 5_000, 'paste textarea visible');
  await evaluate(`(() => {
    const el = document.querySelector('[data-testid="custom-json-textarea"]');
    const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    set.call(el, ${JSON.stringify(JSON.stringify(syntheticRule))});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(80);
  await evaluate(`document.querySelector('[data-testid="custom-json-parse-btn"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="custom-import-preview"]') && !!document.querySelector('[data-testid="custom-import-overwrite"]')`, 15_000, 'import preview shown via async worker parse');
  await waitFor(`!document.querySelector('[data-testid="custom-json-parse-btn"]')?.disabled`, 5_000, 'parse trigger re-enabled after parse');

  const previewCheck = await evaluate(`(() => {
    const pv = document.querySelector('[data-testid="custom-import-preview"]');
    const itemBoxes = Array.from(pv.querySelectorAll('[data-testid="custom-import-item-checkbox"]'));
    const overwrite = pv.querySelector('[data-testid="custom-import-overwrite"]');
    const groupInput = pv.querySelector('[data-testid="custom-import-group-input"]');
    const panel = document.querySelector('[data-testid="custom-sources-panel"]');
    return {
      itemCount: itemBoxes.length,
      allChecked: itemBoxes.length > 0 && itemBoxes.every(b => b.checked),
      overwriteChecked: !!overwrite && overwrite.checked === true,
      hasGroupInput: !!groupInput && groupInput.placeholder === '统一分组（可选）',
      hasName: (pv.textContent || '').includes('松烟示例规则'),
      hasBadge: (pv.textContent || '').includes('JSON'),
      hasHost: (pv.textContent || '').includes('example.org'),
      internalOverflow: panel.scrollWidth - panel.clientWidth,
    };
  })()`);
  if (!previewCheck.allChecked || !previewCheck.overwriteChecked || !previewCheck.hasGroupInput || !previewCheck.hasName || !previewCheck.hasBadge || !previewCheck.hasHost || previewCheck.internalOverflow > 0) {
    throw new Error('Import preview assertions failed: ' + JSON.stringify(previewCheck));
  }

  await evaluate(`document.querySelector('[data-testid="custom-import-confirm-btn"]').click(); true`);
  await waitFor(`(() => {
    const panel = document.querySelector('[data-testid="custom-sources-panel"]');
    if (!panel || document.querySelector('[data-testid="custom-import-preview"]')) return false;
    const sw = panel.querySelector('[data-testid^="rule-toggle-"]');
    const t = panel.textContent || '';
    return !!sw && sw.getAttribute('aria-checked') === 'true' && t.includes('松烟示例规则') && t.includes('示例分组');
  })()`, 8_000, 'imported rule row with group & toggle');
  const persistedRule = await evaluate(`window.folio.settingsGet().then(s => (s.customRuleSources || []).map(r => ({ name: r.name, group: r.group, enabled: r.enabled, baseUrl: r.baseUrl })))`);
  if (!Array.isArray(persistedRule) || persistedRule.length !== 1 || persistedRule[0].group !== '示例分组' || persistedRule[0].baseUrl !== 'https://example.org') {
    throw new Error('Imported rule was not persisted cleanly: ' + JSON.stringify(persistedRule));
  }
  await sleep(300);
  await screenshot('song-custom-sources-imported.png');

  // Keep song-cache.png intact on the cache tab.
  await evaluate(`document.querySelector('[data-testid="settings-tab-cache"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="cache-memory-only-toggle"]') && !!document.querySelector('[data-testid="cache-clear-btn"]')`, 5_000, 'cache tab controls');
  await sleep(300);
  await screenshot('song-cache.png');

  await evaluate(`document.querySelector('[data-testid="settings-modal"] header button[aria-label]').click(); true`);
  await waitFor(`!document.querySelector('[data-testid="settings-modal"]')`, 5_000, 'settings modal closed');

  // 5c. With an enabled imported source, Bookshelf now shows 本地书架 | 已导入书源.
  await waitFor(`(() => {
    const el = document.querySelector('[data-testid="search-scope-toggle"]');
    return !!el && el.textContent.includes('本地书架') && el.textContent.includes('已导入书源');
  })()`, 5_000, 'conditional search scope toggle appears on bookshelf');
  await evaluate(`document.querySelector('[data-testid="search-scope-custom"]').click(); true`);
  await waitFor(`document.querySelector('[data-testid="search-scope-custom"]')?.getAttribute('aria-pressed') === 'true' && !!document.querySelector('[data-testid="custom-search-view"]')`, 5_000, 'custom scope switch');
  await evaluate(`document.querySelector('[data-testid="search-scope-local"]').click(); true`);
  await waitFor(`document.querySelector('[data-testid="search-scope-local"]')?.getAttribute('aria-pressed') === 'true' && !!document.querySelector('[data-testid="bookshelf-category-pills"]')`, 5_000, 'back to local scope');

  // 5d. Reopen settings -> delete imported rule -> verify completely clean state before Step 6.
  await evaluate(`document.querySelector('[data-testid="nav-settings"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="settings-modal"]')?.open`, 5_000, 'settings reopened');
  await evaluate(`document.querySelector('[data-testid="settings-tab-custom_sources"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="custom-sources-panel"] [data-testid^="custom-delete-"]')`, 5_000, 'imported rule delete button');
  await evaluate(`document.querySelector('[data-testid="custom-sources-panel"] [data-testid^="custom-delete-"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="custom-sources-empty"]') && !document.querySelector('[data-testid^="rule-toggle-"]')`, 5_000, 'rule deleted back to empty');
  await waitFor(`window.folio.settingsGet().then(s => (s.customRuleSources || []).length === 0 && (s.customOpdsFeeds || []).length === 0)`, 5_000, 'persisted sources cleared');

  await evaluate(`document.querySelector('[data-testid="settings-modal"] header button[aria-label]').click(); true`);
  await waitFor(`!document.querySelector('[data-testid="settings-modal"]')`, 5_000, 'settings closed after cleanup');
  await waitFor(`!document.querySelector('[data-testid="search-scope-toggle"]') && !!document.querySelector('[data-testid="bookshelf-grid"]') && document.querySelectorAll('[data-testid="bookshelf-grid"] [data-testid="book-card"]').length >= 3`, 5_000, 'scope toggle gone & local shelf restored');
  await evaluate(`(() => {
    document.querySelectorAll('button[aria-label="关闭提示"]').forEach(b => b.click());
    return true;
  })()`);
  await sleep(200);

  if (summary.errors.length !== errorsBeforeCustomSources) {
    throw new Error('Console/CSP/runtime errors during custom source Worker flow: ' + JSON.stringify(summary.errors.slice(errorsBeforeCustomSources)));
  }
  const panel2MBLeftover = await evaluate(`!document.querySelector('[data-testid="custom-sources-panel"]')?.textContent?.includes('2 MB') ?? true`);
  if (!panel2MBLeftover) throw new Error('Stale legacy size-limit copy remains on custom sources screen');

  return `3 tabs [${cleanCheck.tabs.join(', ')}]; async worker parse + 50/page pagination + filtered select + 200k-char paste summary verified; zero legacy size copy, zero CSP/console errors; empty→import→scope-toggle→delete→empty clean`;
}

// Step 6: Mobile portrait 390x844 — all journeys with strict 0px horizontal overflow.
async function stepMobilePortrait() {
  await evaluate(`(() => {
    document.querySelector('[data-testid="mobile-nav-bookshelf"]')?.click();
    return true;
  })()`);
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  });
  try {
    await sleep(500);
    await waitFor(`(() => {
      const nav = document.querySelector('[data-testid="mobile-bottom-nav"]');
      return nav && getComputedStyle(nav).display !== 'none' && !!document.querySelector('[data-testid="bookshelf-view"]');
    })()`, 10_000, 'mobile bottom tab bar + bookshelf visible');

    const navCheck = await evaluate(`(() => {
      const nav = document.querySelector('[data-testid="mobile-bottom-nav"]');
      const btns = Array.from(nav.querySelectorAll('button'));
      return {
        count: btns.length,
        cols: getComputedStyle(nav).gridTemplateColumns.split(' ').filter(Boolean).length,
        minHeight: Math.min(...btns.map(b => b.getBoundingClientRect().height)),
      };
    })()`);
    if (navCheck.count !== 4 || navCheck.cols !== 4 || navCheck.minHeight < 52) {
      throw new Error('Mobile bottom nav must be grid-cols-4 with >=52px touch height: ' + JSON.stringify(navCheck));
    }

    // 6a. Mobile bookshelf (2-column cover grid).
    const twoCols = await evaluate(`(() => {
      const cards = Array.from(document.querySelectorAll('[data-testid="bookshelf-grid"] [data-testid="book-card"]'));
      if (cards.length < 2) return false;
      const a = cards[0].getBoundingClientRect();
      const b = cards[1].getBoundingClientRect();
      return Math.abs(a.top - b.top) < 4 && b.left > a.left + 20;
    })()`);
    if (!twoCols) throw new Error('Mobile bookshelf must show a 2-column cover grid');
    await assertMobileNoOverflow('mobile bookshelf');
    await sleep(250);
    await screenshot('song-mobile-bookshelf.png');

    // 6b. Mobile categories.
    await evaluate(`document.querySelector('[data-testid="mobile-nav-categories"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="categories-view"]')`, 5_000, 'mobile categories view');
    await sleep(300);
    await assertMobileNoOverflow('mobile categories');
    await screenshot('song-mobile-categories.png');

    // 6c. Mobile Book Dossier & Tag Editor: add + remove custom tag via ··· button.
    await evaluate(`document.querySelector('[data-testid="mobile-nav-bookshelf"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="bookshelf-grid"]')`, 5_000, 'bookshelf before detail modal');
    await sleep(200);
    const moreClicked = await evaluate(`(() => {
      const cards = Array.from(document.querySelectorAll('[data-testid="book-card"]'));
      const card = cards.find(c => (c.textContent || '').includes('红楼梦（节选）')) || cards[0];
      const btn = card?.querySelector('[data-testid="book-card-more"]');
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    if (!moreClicked) throw new Error('book-card-more button not found on shelf card');
    await waitFor(`!!document.querySelector('[data-testid="book-detail-modal"]') && !!document.querySelector('[data-testid="book-tag-editor"]')`, 5_000, 'book detail modal + tag editor');
    await sleep(250);

    const customTag = '松烟试读';
    await evaluate(`(() => {
      const el = document.querySelector('[data-testid="book-tag-input"]');
      const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      set.call(el, ${JSON.stringify(customTag)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(150);
    await evaluate(`document.querySelector('[data-testid="book-tag-add-btn"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="book-tag-editor"] button[aria-label="移除标签 ${customTag}"]')`, 8_000, 'custom tag added');
    await sleep(250);
    await assertMobileNoOverflow('mobile book detail');
    await screenshot('song-mobile-book-detail.png');

    await evaluate(`document.querySelector('[data-testid="book-tag-editor"] button[aria-label="移除标签 ${customTag}"]').click(); true`);
    await waitFor(`!document.querySelector('[data-testid="book-tag-editor"] button[aria-label="移除标签 ${customTag}"]')`, 8_000, 'custom tag removed');
    await evaluate(`document.querySelector('[data-testid="book-detail-close"]').click(); true`);
    await waitFor(`!document.querySelector('[data-testid="book-detail-modal"]')`, 5_000, 'book detail closed');

    // 6d. Open 宋词名篇选 on mobile -> reset layout to horizontal scroll via 5-row drawer -> immersive shot.
    if (!(await evaluate(clickBookCoverExpr('宋词名篇选')))) throw new Error('Mobile: 宋词名篇选 card not found');
    await waitFor(`!!document.querySelector('[data-testid="reader-view"] .folio-prose')`, 15_000, 'mobile reader prose');
    await setReaderQuickPanel(true);
    await evaluate(`document.querySelector('[data-testid="reader-dock-settings"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="reader-paging-segment"]')`, 5_000, 'mobile settings drawer');
    await evaluate(`(() => {
      const btns = Array.from(document.querySelectorAll('[data-testid="reader-paging-segment"] button'));
      const target = btns.find(b => (b.textContent || '').includes('上下'));
      if (target) target.click();
      return true;
    })()`);
    await waitFor(`!document.querySelector('.folio-vertical-rtl, .folio-paginated')`, 5_000, 'horizontal scroll layout active');
    await evaluate(`document.querySelector('[data-testid="reader-typography-backdrop"]')?.click(); true`);
    await waitFor(`!document.querySelector('[data-testid="reader-settings-drawer"]')`, 5_000, 'drawer closed');

    await setReaderQuickPanel(false);
    const readerBox = await evaluate(`(() => {
      const reader = document.querySelector('[data-testid="reader-view"]');
      const header = reader.querySelector('header');
      const scrollEl = document.querySelector('.folio-prose')?.closest('article')?.parentElement;
      return {
        headerHeight: header.getBoundingClientRect().height,
        bottomDock: !!document.querySelector('[data-testid="reader-bottom-dock"]'),
        paddingLeft: scrollEl ? parseFloat(getComputedStyle(scrollEl).paddingLeft) : 0,
      };
    })()`);
    if (readerBox.bottomDock || readerBox.headerHeight > 40 || readerBox.paddingLeft < 19 || readerBox.paddingLeft > 25) {
      throw new Error('Mobile immersive reader metrics unexpected: ' + JSON.stringify(readerBox));
    }
    await assertMobileNoOverflow('mobile immersive reader');
    await sleep(250);
    await screenshot('song-mobile-reader.png');

    // 6e. Expanded Tomato quick bottom panel — ZERO color dots.
    await setReaderQuickPanel(true);
    const dockClean = await evaluate(`(() => {
      const dock = document.querySelector('[data-testid="reader-bottom-dock"]');
      if (!dock) return false;
      return dock.querySelectorAll('button').length === 3 && dock.querySelectorAll('button:not([data-testid])').length === 0
        && !!document.querySelector('[data-testid="reader-panel-stats"]')
        && !!document.querySelector('[data-testid="reader-chapter-slider-row"]')
        && !!document.querySelector('[data-testid="reader-listen-btn"]');
    })()`);
    if (!dockClean) throw new Error('Mobile expanded bottom panel missing Tomato rows or has color dots');
    await assertMobileNoOverflow('mobile reader panel');
    await sleep(250);
    await screenshot('song-mobile-reader-panel.png');

    // 6f. 5-row Settings Drawer + OLED theme showcase.
    await evaluate(`document.querySelector('[data-testid="reader-dock-settings"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="reader-settings-drawer"]')`, 5_000, 'mobile 5-row settings drawer');
    const swatchCount = await evaluate(`document.querySelectorAll('[data-testid="reader-settings-drawer"] [data-testid^="reader-theme-"]').length`);
    if (swatchCount !== 8) throw new Error(`Expected 8 circular swatches in settings drawer, got ${swatchCount}`);
    await assertMobileNoOverflow('mobile reader settings drawer');
    await sleep(250);
    await screenshot('song-mobile-reader-settings.png');

    await evaluate(`document.querySelector('[data-testid="reader-settings-drawer"] [data-testid="reader-theme-oled"]').click(); true`);
    await waitFor(`document.documentElement.dataset.theme === 'oled'`, 5_000, 'OLED theme applied');
    await evaluate(`document.querySelector('[data-testid="reader-typography-backdrop"]')?.click(); true`);
    await waitFor(`!document.querySelector('[data-testid="reader-settings-drawer"]')`, 5_000, 'drawer closed after OLED');
    await assertMobileNoOverflow('mobile OLED theme');
    await sleep(250);
    await screenshot('song-theme-oled.png');

    // Restore paper theme.
    await evaluate(`document.querySelector('[data-testid="reader-dock-settings"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="reader-settings-drawer"]')`, 5_000, 'drawer reopened for paper');
    await evaluate(`document.querySelector('[data-testid="reader-settings-drawer"] [data-testid="reader-theme-paper"]').click(); true`);
    await waitFor(`document.documentElement.dataset.theme === 'paper'`, 5_000, 'paper theme restored');
    await evaluate(`document.querySelector('[data-testid="reader-typography-backdrop"]')?.click(); true`);
    await waitFor(`!document.querySelector('[data-testid="reader-settings-drawer"]')`, 5_000, 'drawer closed after paper');

    // 6g. Volume-folded TOC in 3-tab book drawer.
    await evaluate(`(() => {
      if (!document.querySelector('[data-testid="reader-book-drawer"]')) {
        document.querySelector('[data-testid="reader-dock-toc"]').click();
      }
      return true;
    })()`);
    await waitFor(`!!document.querySelector('[data-testid="reader-book-drawer"]') && !!document.querySelector('[data-testid="reader-booktab-toc-panel"]')`, 5_000, 'mobile book drawer TOC');
    await sleep(300);
    const mobileTocText = await evaluate(`document.querySelector('[data-testid="reader-book-drawer"]').textContent`);
    if (!mobileTocText.includes('第一卷') || !mobileTocText.includes('第二卷')) {
      throw new Error('Mobile TOC drawer missing volume groups 第一卷 / 第二卷');
    }
    await assertMobileNoOverflow('mobile book TOC');
    await screenshot('song-mobile-book-toc.png');

    // 6h. Offline full-text search inside loaded book.
    const searchTerm = await evaluate(`(() => {
      const raw = (document.querySelector('.folio-prose')?.textContent || '').replace(/\\s+/g, '');
      const s = raw.slice(6, 8);
      return s.length >= 2 ? s : '明月';
    })()`);
    await evaluate(`document.querySelector('[data-testid="reader-fullsearch-btn"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="reader-fullsearch-page"]')`, 5_000, 'full-text search page');
    await evaluate(`((term) => {
      const el = document.querySelector('[data-testid="reader-fullsearch-input"]');
      const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      set.call(el, term);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.closest('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    })(${JSON.stringify(searchTerm)})`);
    await waitFor(`document.querySelectorAll('[data-testid="reader-fullsearch-page"] mark').length >= 1`, 5_000, 'offline full-text search matches');
    await assertMobileNoOverflow('mobile full-text search');
    await sleep(250);
    await screenshot('song-mobile-fullsearch.png');

    // Close search + drawer + reader cleanly.
    await evaluate(`document.querySelector('[data-testid="reader-fullsearch-back"]').click(); true`);
    await waitFor(`!document.querySelector('[data-testid="reader-fullsearch-page"]')`, 5_000, 'full-text search closed');
    await evaluate(`document.querySelector('[data-testid="reader-toc-backdrop"]')?.click(); true`);
    await waitFor(`!document.querySelector('[data-testid="reader-book-drawer"]')`, 5_000, 'book drawer closed');
    await evaluate(`document.querySelector('[data-testid="reader-back-btn"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="bookshelf-view"]') && getComputedStyle(document.querySelector('[data-testid="mobile-bottom-nav"]')).display !== 'none'`, 5_000, 'back on mobile shelf');
    await assertMobileNoOverflow('mobile shelf after reading');

    // 6i. Pure-local mobile Settings sheet.
    await evaluate(`document.querySelector('[data-testid="mobile-nav-settings"]').click(); true`);
    await waitFor(`(() => {
      const dlg = document.querySelector('[data-testid="settings-modal"]');
      return !!dlg && dlg.open && !!document.querySelector('[data-testid="settings-tab-general"]') && !!document.querySelector('[data-testid="settings-tab-cache"]');
    })()`, 5_000, 'mobile settings sheet');
    await sleep(350);
    await assertMobileNoOverflow('mobile settings sheet');
    const sheetBox = await evaluate(`(() => {
      const dlg = document.querySelector('[data-testid="settings-modal"]');
      const r = dlg.getBoundingClientRect();
      return { left: r.left, right: r.right, innerWidth: window.innerWidth, sourceToggles: dlg.querySelectorAll('[data-testid^="source-toggle-"]').length, opds: !!dlg.querySelector('[data-testid="opds-url-input"]') };
    })()`);
    if (sheetBox.left < -0.5 || sheetBox.right > sheetBox.innerWidth + 0.5 || sheetBox.sourceToggles > 0 || sheetBox.opds) {
      throw new Error('Mobile settings sheet geometry or online elements invalid: ' + JSON.stringify(sheetBox));
    }
    await screenshot('song-mobile-settings.png');

    // Mobile custom sources tab must also hold 0px horizontal overflow at 390x844.
    await evaluate(`document.querySelector('[data-testid="settings-tab-custom_sources"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="custom-sources-panel"]')`, 5_000, 'mobile custom sources tab');
    await sleep(250);
    await assertMobileNoOverflow('mobile custom sources settings');
    const mobileCs = await evaluate(`(() => {
      const panel = document.querySelector('[data-testid="custom-sources-panel"]');
      return { overflow: panel.scrollWidth - panel.clientWidth, empty: !!document.querySelector('[data-testid="custom-sources-empty"]') };
    })()`);
    if (mobileCs.overflow !== 0 || !mobileCs.empty) throw new Error('Mobile custom sources overflow/empty state invalid: ' + JSON.stringify(mobileCs));
    await evaluate(`document.querySelector('[data-testid="custom-import-tab-paste"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="custom-json-textarea"]')`, 5_000, 'mobile paste tab');
    await sleep(200);
    await assertMobileNoOverflow('mobile custom sources paste');
    const mobile2MB = await evaluate(`(document.querySelector('[data-testid="custom-sources-panel"]')?.textContent || '').includes('2 MB')`);
    if (mobile2MB) throw new Error('Mobile custom sources still contains legacy size-limit text');

    // Mobile paginated preview + search filter hold 0px horizontal overflow at 390x844.
    await evaluate(`(() => {
      const items = Array.from({ length: 75 }, (_, i) => ({
        type: 'opds', name: '移动书源 ' + i, url: 'https://example.org/m/' + i, group: i % 2 ? '乙' : '甲',
      }));
      const el = document.querySelector('[data-testid="custom-json-textarea"]');
      const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      set.call(el, JSON.stringify(items));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(60);
    await evaluate(`document.querySelector('[data-testid="custom-json-parse-btn"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="custom-import-preview"]') && !!document.querySelector('[data-testid="custom-preview-pagination"]')`, 15_000, 'mobile async preview with pagination');
    await assertMobileNoOverflow('mobile custom sources preview');
    await evaluate(`(() => {
      const el = document.querySelector('[data-testid="custom-preview-search"]');
      const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      set.call(el, '甲');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await waitFor(`!!document.querySelector('[data-testid="custom-import-select-filtered"]')`, 5_000, 'mobile select-filtered button');
    await assertMobileNoOverflow('mobile custom sources preview filter');
    await evaluate(`document.querySelector('[data-testid="custom-import-cancel-btn"]').click(); true`);
    await waitFor(`!document.querySelector('[data-testid="custom-import-preview"]') && !!document.querySelector('[data-testid="custom-sources-empty"]')`, 5_000, 'mobile preview canceled cleanly');

    await evaluate(`document.querySelector('[data-testid="settings-modal"] header button[aria-label]').click(); true`);
    await waitFor(`!document.querySelector('[data-testid="settings-modal"]')`, 5_000, 'mobile settings closed');

    return `390x844 portrait: 4-tab nav (>=${Math.round(navCheck.minHeight)}px), all 10 views overflow=0px, tag add/remove + volumes + full-text search + OLED verified`;
  } finally {
    await send('Emulation.clearDeviceMetricsOverride').catch(() => {});
  }
}

async function main() {
  const started = Date.now();
  mkdirSync(artifactsDir, { recursive: true });
  for (const required of ['dist-electron/main.cjs', 'dist/index.html']) {
    if (!existsSync(path.join(repoRoot, required))) {
      throw new Error(`Missing ${required}; run "npm.cmd run build" first.`);
    }
  }
  cdpPort = await pickCdpPort();
  summary.cdpPort = cdpPort;
  tempUserDataDir = mkdtempSync(path.join(tmpdir(), 'folio-song-local-'));

  const winElectron = path.join(repoRoot, 'node_modules', 'electron', 'dist', 'electron.exe');
  const binElectron = path.join(repoRoot, 'node_modules', '.bin', 'electron');
  const electronBin = process.platform === 'win32'
    ? winElectron
    : existsSync(binElectron) ? binElectron : 'electron';

  const childEnv = { ...process.env, FOLIO_DISABLE_PREWARM: '1' };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  child = spawn(electronBin, [
    '.',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${tempUserDataDir}`,
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
  ], {
    cwd: repoRoot,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.on('exit', () => { childExited = true; });
  child.stderr.on('data', (d) => { stderrTail = (stderrTail + d.toString()).slice(-4000); });
  child.stdout.on('data', () => {});

  const target = await findPageTarget();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('WebSocket connect failed')), { once: true });
  });
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString());
    if (msg.id != null && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    } else {
      handleCdpEvent(msg);
    }
  });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Network.enable');
  // Enforce 100% offline rendering: block all external http(s) traffic at CDP network layer.
  await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*'] });

  await runStep('1 song-bookshelf-home', stepBookshelfHome);
  await runStep('2 song-categories', stepCategories);
  await runStep('3 song-reader-immersive+panel', stepReaderImmersiveAndPanel);
  await runStep('4 song-reader-vertical+paginated', stepSongciVerticalAndPaginated);
  await runStep('5 song-settings-local+cache', stepSettingsLocal);
  await runStep('6 song-mobile-portrait', stepMobilePortrait);

  await sleep(400);
  if (summary.externalRequests.length > 0) {
    throw new Error('Renderer attempted external HTTP(S) requests in offline mode: ' + JSON.stringify(summary.externalRequests.slice(0, 10)));
  }
  summary.totalDurationMs = Date.now() - started;
}

async function cleanup() {
  try { ws?.close(); } catch { /* already closed */ }
  if (child && child.exitCode === null && !child.killed) {
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {
        try { child.kill(); } catch { /* already gone */ }
      }
    } else {
      child.kill('SIGTERM');
    }
  }
  if (tempUserDataDir) {
    for (let i = 0; i < 10; i += 1) {
      try {
        rmSync(tempUserDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
        break;
      } catch {
        await sleep(300);
      }
    }
  }
}

try {
  await main();
} catch (err) {
  summary.errors.push({ kind: 'fatal', text: String(err?.stack ?? err) });
} finally {
  await cleanup();
}

const requiredShots = [
  'song-bookshelf-home.png',
  'song-categories.png',
  'song-reader-immersive.png',
  'song-continuous-scroll.png',
  'song-reader-panel.png',
  'song-reader-zh-vertical.png',
  'song-reader-paginated.png',
  'song-settings-local.png',
  'song-custom-sources-empty.png',
  'song-custom-sources-imported.png',
  'song-cache.png',
  'song-mobile-bookshelf.png',
  'song-mobile-categories.png',
  'song-mobile-book-detail.png',
  'song-mobile-reader.png',
  'song-mobile-reader-panel.png',
  'song-mobile-reader-settings.png',
  'song-theme-oled.png',
  'song-mobile-book-toc.png',
  'song-mobile-fullsearch.png',
  'song-mobile-settings.png',
];
const allShots = requiredShots.every((n) => (summary.screenshots[n]?.bytes ?? 0) > 0);
const allSteps = summary.steps.length === 6 && summary.steps.every((s) => s.ok);
summary.exitCode = allShots && allSteps && summary.errors.length === 0 && summary.externalRequests.length === 0 ? 0 : 1;
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.exitCode);
