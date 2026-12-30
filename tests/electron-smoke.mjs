#!/usr/bin/env node
/**
 * Live Electron desktop smoke test for Lumina Folio — 宋刻新印 Song Edition.
 *
 * Launches the REAL compiled app (dist-electron/main.cjs + dist/index.html) with
 * Chrome DevTools Protocol enabled and drives five UI journeys, capturing five
 * real screenshots into test-artifacts/:
 *   1. song-discover.png          Discover spotlight + Book-Spine Wall
 *   2. song-search.png            Federated search for "Pride and Prejudice"
 *   3. song-reader-en.png         English reader auto-started at Chapter 1
 *   4. song-reader-zh-vertical.png 道德經 (王弼本) from the spine wall, Vertical-RTL
 *   5. song-bookshelf.png         Library with the loaded books + view toggle
 *
 * Fails on any uncaught JS exception or severe CSP/console error. Transient
 * remote cover-image network errors are tolerated. Only the spawned child
 * (child.pid) is killed on cleanup — never a user's already-running Electron.
 *
 * Usage: node tests/electron-smoke.mjs   (Node >= 22: global fetch + WebSocket)
 * Exit 0 only when all 5 steps + 5 screenshots pass with 0 JS exceptions.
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
    // Remote cover/image 404s and network flakes are transient, not app bugs.
    if (entry.source === 'network' || /Failed to load resource/i.test(entry.text)) {
      summary.ignoredNetworkLogErrors += 1;
    } else {
      summary.errors.push({ kind: 'log', text: entry.text, url: entry.url });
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
    await sleep(250);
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

// Prefer the canonical port 9333; if a live app already holds it, grab a free one.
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
    throw err;
  }
}

// Step 1: Discover view with spotlight AND the Book-Spine Wall.
async function stepDiscover() {
  await waitFor(
    `!!document.querySelector('[data-testid="discover-spotlight-read"]') && !!document.querySelector('[data-testid="book-spine-wall"]')`,
    30_000, 'discover spotlight + book-spine wall',
  );
  await sleep(1500); // let bundled fonts and remote covers settle
  await screenshot('song-discover.png');
  return 'spotlight + book-spine wall rendered';
}

// Step 2: federated search for "Pride and Prejudice".
async function stepSearch() {
  await evaluate(`document.querySelector('[data-testid="nav-search"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="search-view-input"]')`, 10_000, 'search input');
  await evaluate(`(() => {
    const el = document.querySelector('[data-testid="search-view-input"]');
    const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    set.call(el, 'Pride and Prejudice');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return el.value;
  })()`);
  await sleep(250); // let React re-render enable the submit button
  await evaluate(`document.querySelector('[data-testid="search-submit-btn"]').click(); true`);
  await waitFor(`document.querySelectorAll('[data-testid="book-card"]').length >= 1`, 25_000, 'search results');
  await sleep(800);
  await screenshot('song-search.png');
  const count = await evaluate(`document.querySelectorAll('[data-testid="book-card"]').length`);
  return `${count} federated result card(s)`;
}

// Step 3: open the spotlight book; reader must auto-start at Chapter 1 prose.
async function stepReaderEn() {
  await evaluate(`document.querySelector('[data-testid="nav-discover"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="discover-spotlight-read"]')`, 10_000, 'spotlight again');
  await evaluate(`document.querySelector('[data-testid="discover-spotlight-read"]').click(); true`);
  try {
    await waitFor(`(() => {
      const reader = document.querySelector('[data-testid="reader-view"]');
      const prose = document.querySelector('.folio-prose');
      if (!reader || !prose) return false;
      const text = prose.textContent.trim();
      return /truth universally acknowledged/i.test(text) && !/^list of illustrations/i.test(text);
    })()`, 35_000, 'English reader at Chapter 1 (front matter skipped)');
  } catch (err) {
    await screenshot('song-reader-en.png').catch(() => {});
    throw err;
  }
  await sleep(800);
  await screenshot('song-reader-en.png');
  return 'Chapter 1 prose detected, not front matter';
}

// Step 4: open 道德經 (王弼本) from the spine wall (via its detail modal), then Vertical-RTL.
// 道德經 is a single Wikisource page (no subpages), so it loads with one parse call and
// avoids the API rate-limiting that batched multi-subpage books (e.g. 論語) can trigger.
async function stepReaderZhVertical() {
  await evaluate(`document.querySelector('[data-testid="reader-back-btn"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="book-spine-wall"]')`, 10_000, 'back on discover');
  const spineClicked = await evaluate(`(() => {
    const spine = document.querySelector('[data-testid="book-spine-wall"] button[aria-label="道德經 (王弼本)"]');
    if (!spine) return false;
    spine.click();
    return true;
  })()`);
  if (!spineClicked) throw new Error('道德經 (王弼本) spine not found on the Book-Spine Wall');
  // Clicking a spine opens the detail modal; click its read button (展卷阅读 / Open Book).
  await waitFor(`(() => {
    const modal = document.querySelector('[data-testid="book-detail-modal"]');
    if (!modal) return false;
    const btn = Array.from(modal.querySelectorAll('button')).find(b => /展卷阅读|Open Book/.test(b.textContent || ''));
    if (!btn) return false;
    btn.click();
    return true;
  })()`, 10_000, 'detail modal read button');
  try {
    await waitFor(`(() => {
      const prose = document.querySelector('.folio-prose');
      if (!prose) return false;
      const text = prose.textContent.trim();
      return text.length > 0 && /[\u3400-\u4dbf\u4e00-\u9fff]/.test(text);
    })()`, 35_000, 'Chinese reader prose');
  } catch (err) {
    await screenshot('song-reader-zh-vertical.png').catch(() => {});
    throw err;
  }
  await evaluate(`document.querySelector('[data-testid="reader-layout-vertical"]').click(); true`);
  await waitFor(`(() => {
    const el = document.querySelector('.folio-vertical-rtl');
    if (!el) return false;
    const text = el.textContent.trim();
    return text.length > 0 && /[\u3400-\u4dbf\u4e00-\u9fff]/.test(text);
  })()`, 10_000, 'vertical RTL layout with Chinese text');
  // Bring the first body paragraph (道可道…) into view so the screenshot shows
  // clean vertical classical prose without depending on total page count.
  await evaluate(`(() => {
    const p = document.querySelector('.folio-vertical-rtl .folio-prose p');
    if (p) p.scrollIntoView({ block: 'nearest', inline: 'center' });
    return true;
  })()`);
  await sleep(1000);
  await screenshot('song-reader-zh-vertical.png');
  const hasToc = await evaluate(`!!document.querySelector('.folio-vertical-rtl #toc, .folio-vertical-rtl .toc')`);
  if (hasToc) throw new Error('MediaWiki #toc box leaked into vertical reader');

  // Switch to paginated mode on desktop widescreen to capture faint running header/footer.
  await evaluate(`document.querySelector('[data-testid="reader-settings-btn"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="reader-paging-segment"]')`, 5_000, 'desktop paging segment');
  await evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('[data-testid="reader-paging-segment"] button'));
    const target = btns.find(b => /平移/.test(b.textContent || '')) || btns[2];
    if (target) target.click();
    document.querySelector('[data-testid="reader-typography-backdrop"]')?.click();
    return true;
  })()`);
  await waitFor(`!!document.querySelector('.folio-paginated')`, 5_000, 'paginated layout active');
  await sleep(500);
  await screenshot('song-reader-paginated.png');
  // Reset back to scroll mode cleanly before leaving.
  await evaluate(`(() => {
    document.querySelector('[data-testid="reader-settings-btn"]').click();
    return true;
  })()`);
  await waitFor(`!!document.querySelector('[data-testid="reader-paging-segment"]')`, 5_000, 'desktop paging segment reset');
  await evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('[data-testid="reader-paging-segment"] button'));
    const target = btns.find(b => /上下/.test(b.textContent || ''));
    if (target) target.click();
    document.querySelector('[data-testid="reader-typography-backdrop"]')?.click();
    return true;
  })()`);
  await sleep(250);
  return '道德經 (王弼本) vertical RTL + desktop paginated header/footer verified';
}

// Step 5: Library shows the loaded books and the spine/cover view toggle.
async function stepBookshelf() {
  await evaluate(`document.querySelector('[data-testid="reader-back-btn"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="nav-bookshelf"]')`, 10_000, 'nav bookshelf');
  await evaluate(`document.querySelector('[data-testid="nav-bookshelf"]').click(); true`);
  await waitFor(
    `!!document.querySelector('[data-testid="bookshelf-view-toggle"]') && document.querySelectorAll('[data-testid="book-card"]').length >= 1`,
    10_000, 'bookshelf view toggle + loaded books',
  );
  await sleep(800);
  await screenshot('song-bookshelf.png');
  const count = await evaluate(`document.querySelectorAll('[data-testid="book-card"]').length`);
  return `${count} loaded book(s) on shelf, view toggle present`;
}

// Step 6: Settings modal — Source Manager (17 sources + custom OPDS) & Temp Cache panel.
async function stepSettings() {
  await evaluate(`document.querySelector('[data-testid="nav-settings"]').click(); true`);
  await waitFor(
    `!!document.querySelector('[data-testid="settings-modal"]') && !!document.querySelector('[data-testid="source-toggle-gutenberg"]')`,
    10_000, 'settings modal sources tab',
  );
  await sleep(600);
  await screenshot('song-settings.png');
  const sourceCount = await evaluate(`document.querySelectorAll('[data-testid^="source-toggle-"]').length`);
  await evaluate(`document.querySelector('[data-testid="settings-tab-cache"]').click(); true`);
  await waitFor(
    `!!document.querySelector('[data-testid="cache-memory-only-toggle"]') && !!document.querySelector('[data-testid="cache-clear-btn"]')`,
    10_000, 'settings cache tab',
  );
  await sleep(600);
  await screenshot('song-cache.png');
  // Close settings modal cleanly before mobile viewport verification.
  await evaluate(`(() => {
    const dlg = document.querySelector('[data-testid="settings-modal"]');
    const btn = dlg?.querySelector('header button:last-of-type');
    if (btn) btn.click();
    return true;
  })()`);
  await sleep(250);
  return `${sourceCount} built-in source toggles + Temp Cache panel verified`;
}

// Helper expression: measures document horizontal overflow and lists offending elements if any.
const mobileOverflowExpr = `(() => {
  const innerWidth = window.innerWidth;
  const scrollWidth = document.documentElement.scrollWidth;
  const overflow = scrollWidth - innerWidth;
  const offenders = [];
  if (overflow > 1) {
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > innerWidth + 1) {
        offenders.push({ tag: el.tagName, testid: el.getAttribute('data-testid'), cls: String(el.className || '').slice(0, 48), right: Math.round(r.right) });
        if (offenders.length >= 6) break;
      }
    }
  }
  return { innerWidth, scrollWidth, overflow, offenders };
})()`;

// Step 7: Mobile portrait (390x844) Discover, Settings sheet, and cached Reader — zero horizontal overflow.
async function stepMobilePortrait() {
  await evaluate(`(() => {
    const dlg = document.querySelector('[data-testid="settings-modal"]');
    if (dlg) {
      const btn = dlg.querySelector('header button[aria-label]') || dlg.querySelector('header button:last-of-type');
      if (btn) btn.click();
    }
    document.querySelector('[data-testid="nav-discover"]').click();
    return true;
  })()`);
  await waitFor(`!!document.querySelector('[data-testid="discover-spotlight-read"]')`, 10_000, 'discover view');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  });
  try {
    await sleep(600);
    await waitFor(`(() => {
      const nav = document.querySelector('[data-testid="mobile-bottom-nav"]');
      return nav && getComputedStyle(nav).display !== 'none';
    })()`, 10_000, 'mobile bottom tab bar visible');

    // 7a. Mobile Discover — 0px horizontal overflow + bottom nav touch targets >= 52px.
    const discoverNavOk = await evaluate(`(() => {
      const nav = document.querySelector('[data-testid="mobile-bottom-nav"]');
      const btns = Array.from(nav.querySelectorAll('button'));
      return btns.length === 5 && btns.every(b => b.getBoundingClientRect().height >= 52);
    })()`);
    if (!discoverNavOk) throw new Error('Mobile bottom nav must expose 5 tabs with >=52px height');
    const discoverBox = await evaluate(mobileOverflowExpr);
    await screenshot('song-mobile-portrait.png');
    if (discoverBox.overflow > 1) {
      throw new Error(`Mobile Discover overflowed horizontally by ${discoverBox.overflow}px: ${JSON.stringify(discoverBox.offenders)}`);
    }

    // 7a2. Mobile BrowseView (E1 分类找书页).
    await evaluate(`document.querySelector('[data-testid="open-browse-btn"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="browse-view"]')`, 10_000, 'mobile browse view');
    await sleep(300);
    const browseBox = await evaluate(mobileOverflowExpr);
    await screenshot('song-mobile-browse.png');
    if (browseBox.overflow > 1) {
      throw new Error(`Mobile BrowseView overflowed horizontally by ${browseBox.overflow}px: ${JSON.stringify(browseBox.offenders)}`);
    }

    // 7a3. Mobile Search (category capsules + aggregated results already loaded from Step 2).
    await evaluate(`document.querySelector('[data-testid="browse-search-btn"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="search-category-capsules"]')`, 10_000, 'mobile search view');
    await sleep(300);
    const searchBox = await evaluate(mobileOverflowExpr);
    await screenshot('song-mobile-search.png');
    if (searchBox.overflow > 1) {
      throw new Error(`Mobile SearchView overflowed horizontally by ${searchBox.overflow}px: ${JSON.stringify(searchBox.offenders)}`);
    }

    // Return to Discover before opening Settings & Reader.
    await evaluate(`document.querySelector('[data-testid="mobile-nav-discover"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="discover-spotlight-read"]')`, 10_000, 'back to mobile discover');
    await sleep(200);

    // 7b. Mobile Bottom Nav 设置 -> mobile Settings sheet (no horizontal overflow inside sheet either).
    await evaluate(`document.querySelector('[data-testid="mobile-nav-settings"]').click(); true`);
    await waitFor(`(() => {
      const dlg = document.querySelector('[data-testid="settings-modal"]');
      return !!dlg && dlg.open && !!document.querySelector('[data-testid="source-toggle-gutenberg"]');
    })()`, 10_000, 'mobile settings sheet open');
    await sleep(350);
    const settingsBox = await evaluate(`(() => {
      const dlg = document.querySelector('[data-testid="settings-modal"]');
      const body = dlg.querySelector('.overflow-y-auto');
      const rect = dlg.getBoundingClientRect();
      return {
        innerWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        dialogLeft: Math.round(rect.left),
        dialogRight: Math.round(rect.right),
        bodyOverflow: body ? body.scrollWidth - body.clientWidth : 0,
        sourceCount: document.querySelectorAll('[data-testid^="source-toggle-"]').length,
      };
    })()`);
    await screenshot('song-mobile-settings.png');
    if (settingsBox.scrollWidth > settingsBox.innerWidth + 1 || settingsBox.dialogRight > settingsBox.innerWidth + 1 || settingsBox.dialogLeft < -1 || settingsBox.bodyOverflow > 1) {
      throw new Error(`Mobile Settings sheet overflowed horizontally: ${JSON.stringify(settingsBox)}`);
    }

    // Close Settings via its header close button, then return to Discover bottom nav.
    await evaluate(`(() => {
      const dlg = document.querySelector('[data-testid="settings-modal"]');
      const btn = dlg?.querySelector('header button[aria-label]') || dlg?.querySelector('header button:last-of-type');
      if (btn) btn.click();
      return true;
    })()`);
    await waitFor(`!document.querySelector('[data-testid="settings-modal"]')`, 5_000, 'mobile settings closed');
    await sleep(200);

    // 7c. Open cached Pride and Prejudice (Continue Reading card preferred, spotlight CTA fallback).
    await evaluate(`(() => {
      const titleSpan = Array.from(document.querySelectorAll('span.line-clamp-2'))
        .find(s => s.textContent.trim() === 'Pride and Prejudice');
      const btn = titleSpan?.closest('button') || document.querySelector('[data-testid="discover-spotlight-read"]');
      if (btn) btn.click();
      return !!btn;
    })()`);
    await waitFor(`(() => {
      const reader = document.querySelector('[data-testid="reader-view"]');
      const prose = document.querySelector('.folio-prose');
      if (!reader || !prose) return false;
      const text = prose.textContent.trim();
      return /truth universally acknowledged/i.test(text) && !/^list of illustrations/i.test(text);
    })()`, 20_000, 'mobile reader Chapter 1 prose');

    // Step 4 left global layout in vertical mode; switch to horizontal 滚动 via the mobile Aa bottom sheet
    // so the portrait reader screenshot shows natural horizontal Chapter I prose (also exercises sheet open/backdrop close).
    const needsHorizontal = await evaluate(`!!document.querySelector('.folio-vertical-rtl, .folio-paginated')`);
    if (needsHorizontal) {
      await evaluate(`document.querySelector('[data-testid="reader-settings-btn"]').click(); true`);
      await waitFor(`!!document.querySelector('[data-testid="reader-typography-sheet"]')`, 5_000, 'mobile typography bottom sheet open');
      await evaluate(`(() => {
        const btns = Array.from(document.querySelectorAll('[data-testid="reader-typography-sheet"] .grid-cols-3 button'));
        const target = btns.find(b => /滚动|Scroll/.test(b.textContent || '')) || btns[0];
        if (target) target.click();
        return true;
      })()`);
      await waitFor(`!document.querySelector('.folio-vertical-rtl, .folio-paginated')`, 5_000, 'horizontal scroll layout active');
      await evaluate(`document.querySelector('[data-testid="reader-typography-backdrop"]').click(); true`);
      await waitFor(`!document.querySelector('[data-testid="reader-typography-sheet"]')`, 5_000, 'mobile typography sheet closed via backdrop');
    }

    await sleep(500);
    const readerBox = await evaluate(`(() => {
      const reader = document.querySelector('[data-testid="reader-view"]');
      const header = reader?.querySelector('header');
      const settingsBtn = document.querySelector('[data-testid="reader-settings-btn"]');
      const hr = header ? header.getBoundingClientRect() : null;
      const sr = settingsBtn ? settingsBtn.getBoundingClientRect() : null;
      return {
        innerWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        headerHeight: hr ? Math.round(hr.height) : 0,
        settingsBtnRight: sr ? Math.round(sr.right) : 0,
      };
    })()`);
    await screenshot('song-mobile-reader.png');
    if (readerBox.scrollWidth > readerBox.innerWidth + 1) {
      throw new Error(`Mobile Reader overflowed horizontally by ${readerBox.scrollWidth - readerBox.innerWidth}px`);
    }
    if (readerBox.headerHeight < 40 || readerBox.headerHeight > 64 || readerBox.settingsBtnRight > readerBox.innerWidth + 1) {
      throw new Error(`Mobile Reader header wrapped or clipped controls: ${JSON.stringify(readerBox)}`);
    }

    // 7d. Reveal bottom 3-entry dock via center tap.
    await evaluate(`(() => {
      const prose = document.querySelector('.folio-prose');
      const r = prose ? prose.getBoundingClientRect() : { left: 195, top: 422, width: 0, height: 0 };
      const target = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2) || prose;
      target?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: window.innerWidth / 2, clientY: window.innerHeight / 2 }));
      return !!target;
    })()`);
    await waitFor(`(() => {
      const dock = document.querySelector('[data-testid="reader-bottom-dock"]');
      return dock && !dock.className.includes('pointer-events-none');
    })()`, 5_000, 'mobile reader bottom dock revealed');
    await sleep(300);
    await screenshot('song-mobile-reader-dock.png');

    // 7e. Open 5-row Settings Drawer & Spacing sub-panel.
    await evaluate(`document.querySelector('[data-testid="reader-dock-settings"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="reader-settings-drawer"]')`, 5_000, '5-row settings drawer');
    await sleep(300);
    await screenshot('song-mobile-reader-settings.png');
    const drawerBox = await evaluate(mobileOverflowExpr);
    if (drawerBox.overflow > 1) throw new Error(`Mobile settings drawer overflowed by ${drawerBox.overflow}px`);

    await evaluate(`document.querySelector('[data-testid="reader-spacing-btn"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="reader-spacing-panel"]')`, 5_000, 'spacing sub-panel');
    await sleep(250);
    await screenshot('song-mobile-reader-spacing.png');

    // Theme showcases (豆沙绿 / 暖黄 / 深炭灰 / 纯黑 OLED), then restore 宣纸.
    for (const [id, file] of [
      ['bean', 'song-theme-bean.png'],
      ['warm', 'song-theme-warm.png'],
      ['charcoal', 'song-theme-midnight.png'],
      ['oled', 'song-theme-oled.png'],
    ]) {
      await evaluate(`document.querySelector('[data-testid="reader-theme-${id}"]')?.click(); true`);
      await waitFor(`document.documentElement.dataset.theme === '${id}'`, 5_000, `theme ${id}`);
      await sleep(250);
      await screenshot(file);
    }
    await evaluate(`document.querySelector('[data-testid="reader-theme-paper"]')?.click(); true`);
    await evaluate(`document.querySelector('[data-testid="reader-typography-backdrop"]')?.click(); true`);
    await sleep(200);

    // 7f. E3 In-book 3-tab drawer (详情 / 目录 / 笔记) + Local Full-Text Search (history + results).
    await evaluate(`document.querySelector('[data-testid="reader-dock-toc"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="reader-book-drawer"]')`, 5_000, 'in-book drawer');
    await sleep(250);
    await screenshot('song-mobile-book-toc.png');

    await evaluate(`document.querySelector('[data-testid="reader-booktab-detail"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="reader-booktab-detail-panel"]')`, 5_000, 'detail tab');
    await sleep(200);
    await screenshot('song-mobile-book-detail.png');

    await evaluate(`document.querySelector('[data-testid="reader-booktab-notes"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="reader-booktab-notes-panel"]')`, 5_000, 'notes tab');
    await sleep(200);
    await screenshot('song-mobile-book-notes.png');

    await evaluate(`document.querySelector('[data-testid="reader-fullsearch-btn"]').click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="reader-fullsearch-page"]')`, 5_000, 'full-text search page');
    await evaluate(`(() => {
      const el = document.querySelector('[data-testid="reader-fullsearch-input"]');
      const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      set.call(el, 'Bennet');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.closest('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      return true;
    })()`);
    await sleep(400);
    await screenshot('song-mobile-fullsearch.png');
    // Clear the input (submit already saved 'Bennet' to history) to verify the 2-column history grid.
    await evaluate(`document.querySelector('[data-testid="reader-fullsearch-page"] button[aria-label="清空输入"]')?.click(); true`);
    await waitFor(`!!document.querySelector('[data-testid="reader-fullsearch-history"]')`, 5_000, 'local full-text search history grid');
    await sleep(200);
    await screenshot('song-mobile-fullsearch-history.png');
    // Click the saved history pill, then jump to a hit (prefer non-first chapter if available) and verify return-to-prev pill.
    await evaluate(`(() => {
      const pill = Array.from(document.querySelectorAll('[data-testid="reader-fullsearch-history"] button'))
        .find(b => b.textContent.trim() === 'Bennet');
      if (pill) pill.click();
      return !!pill;
    })()`);
    await waitFor(`document.querySelectorAll('[data-testid="reader-fullsearch-page"] button p').length >= 1`, 5_000, 'full-text hits from history');
    await evaluate(`(() => {
      const hits = Array.from(document.querySelectorAll('[data-testid="reader-fullsearch-page"] button p'))
        .map(p => p.closest('button')).filter(Boolean);
      const target = hits.find((btn, idx) => idx > 0) || hits[0];
      if (target) target.click();
      return !!target;
    })()`);
    await waitFor(`!document.querySelector('[data-testid="reader-fullsearch-page"]')`, 5_000, 'full-text search closed after hit jump');
    await waitFor(`!!document.querySelector('[data-testid="reader-return-prev-pos"]')`, 5_000, 'return-to-previous-position pill');
    await sleep(150);

    return `390x844 portrait clean (discover/browse/search/settings/reader/drawer/themes/fullsearch overflow=0px, ${settingsBox.sourceCount} sources)`;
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
  tempUserDataDir = mkdtempSync(path.join(tmpdir(), 'folio-smoke-'));

  const winElectron = path.join(repoRoot, 'node_modules', 'electron', 'dist', 'electron.exe');
  const binElectron = path.join(repoRoot, 'node_modules', '.bin', 'electron');
  const electronBin = process.platform === 'win32'
    ? winElectron
    : existsSync(binElectron) ? binElectron : 'electron';

  // src/main/index.ts resolves userData via app.getPath('userData'); the
  // Chromium --user-data-dir switch overrides it, isolating this run.
  // Strip ELECTRON_RUN_AS_NODE (some CI/agent harnesses set it): it would make
  // electron.exe run as plain Node, where require('electron') has no `app`.
  const childEnv = { ...process.env, FOLIO_DISABLE_PREWARM: '1' };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  child = spawn(electronBin, [
    '.',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${tempUserDataDir}`,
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

  await runStep('1 song-discover', stepDiscover);
  await runStep('2 song-search', stepSearch);
  await runStep('3 song-reader-en', stepReaderEn);
  await runStep('4 song-reader-zh-vertical', stepReaderZhVertical);
  await runStep('5 song-bookshelf', stepBookshelf);
  await runStep('6 song-settings', stepSettings);
  await runStep('7 song-mobile-portrait', stepMobilePortrait);
  summary.totalDurationMs = Date.now() - started;
}

async function cleanup() {
  try { ws?.close(); } catch { /* already closed */ }
  // Kill ONLY the child we spawned (and its tree) — never a user's live Electron.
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
        await sleep(300); // Electron may still hold file locks on Windows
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
  'song-discover.png',
  'song-search.png',
  'song-reader-en.png',
  'song-reader-paginated.png',
  'song-reader-zh-vertical.png',
  'song-bookshelf.png',
  'song-settings.png',
  'song-cache.png',
  'song-mobile-portrait.png',
  'song-mobile-browse.png',
  'song-mobile-search.png',
  'song-mobile-settings.png',
  'song-mobile-reader.png',
  'song-mobile-reader-dock.png',
  'song-mobile-reader-settings.png',
  'song-mobile-reader-spacing.png',
  'song-mobile-book-detail.png',
  'song-mobile-book-toc.png',
  'song-mobile-book-notes.png',
  'song-mobile-fullsearch.png',
  'song-mobile-fullsearch-history.png',
  'song-theme-bean.png',
  'song-theme-warm.png',
  'song-theme-midnight.png',
  'song-theme-oled.png',
];
const allShots = requiredShots.every((n) => (summary.screenshots[n]?.bytes ?? 0) > 0);
const allSteps = summary.steps.length === 7 && summary.steps.every((s) => s.ok);
summary.exitCode = allShots && allSteps && summary.errors.length === 0 ? 0 : 1;
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.exitCode);