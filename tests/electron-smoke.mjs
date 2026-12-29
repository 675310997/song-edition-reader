#!/usr/bin/env node
/**
 * Live Electron desktop smoke test for Lumina Folio.
 *
 * Launches the REAL compiled app (dist-electron/main.cjs + dist/index.html) with
 * Chrome DevTools Protocol enabled, drives Discover -> Search -> Reader through
 * the UI, captures three screenshots into test-artifacts/ and fails on any
 * uncaught JS exception / IPC failure. Transient remote cover-image network
 * errors are tolerated.
 *
 * Usage: node tests/electron-smoke.mjs   (Node >= 22: global fetch + WebSocket)
 * Exit 0 only when all 3 screenshots exist, all steps pass and 0 JS exceptions.
 */
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artifactsDir = path.join(repoRoot, 'test-artifacts');
const CDP_PORT = 9333;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const summary = {
  steps: [],
  errors: [],
  ignoredNetworkLogErrors: 0,
  screenshots: {},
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

async function findPageTarget() {
  const start = Date.now();
  while (Date.now() - start < 45_000) {
    if (childExited) throw new Error('Electron exited before DevTools came up. stderr: ' + stderrTail);
    try {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
      const targets = await res.json();
      const target = targets.find((t) => t.type === 'page' && /index\.html/.test(t.url));
      if (target) return target;
    } catch { /* DevTools endpoint not up yet */ }
    await sleep(400);
  }
  throw new Error('No index.html CDP target appeared within 45s. stderr: ' + stderrTail);
}

async function main() {
  mkdirSync(artifactsDir, { recursive: true });
  for (const required of ['dist-electron/main.cjs', 'dist/index.html']) {
    if (!existsSync(path.join(repoRoot, required))) {
      throw new Error(`Missing ${required}; run "npm.cmd run build" first.`);
    }
  }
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
    `--remote-debugging-port=${CDP_PORT}`,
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

  // Step A: Discover view with spotlight.
  let t = Date.now();
  await waitFor(`!!document.querySelector('[data-testid="discover-spotlight-read"]')`, 30_000, 'discover spotlight');
  await sleep(1500); // let fonts and remote covers settle
  await screenshot('discover.png');
  recordStep('A discover', true, Date.now() - t);

  // Step B: federated search for "Pride and Prejudice".
  t = Date.now();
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
  await screenshot('search.png');
  recordStep('B search', true, Date.now() - t);

  // Step C: open the spotlight book in the reader.
  t = Date.now();
  await evaluate(`document.querySelector('[data-testid="nav-discover"]').click(); true`);
  await waitFor(`!!document.querySelector('[data-testid="discover-spotlight-read"]')`, 10_000, 'spotlight again');
  await evaluate(`document.querySelector('[data-testid="discover-spotlight-read"]').click(); true`);
  try {
    await waitFor(`(() => {
      const reader = document.querySelector('[data-testid="reader-view"]');
      const prose = document.querySelector('.folio-prose');
      return !!(reader && prose && prose.textContent.trim().length > 0);
    })()`, 35_000, 'reader content');
    await sleep(800);
    await screenshot('reader.png');
    recordStep('C reader', true, Date.now() - t);
  } catch (err) {
    await screenshot('reader.png').catch(() => {});
    recordStep('C reader', false, Date.now() - t, String(err?.message ?? err) + ' (network may be slow)');
  }
}

async function cleanup() {
  try { ws?.close(); } catch { /* already closed */ }
  if (child && child.exitCode === null && !child.killed) {
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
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

const requiredShots = ['discover.png', 'search.png', 'reader.png'];
const allShots = requiredShots.every((n) => (summary.screenshots[n]?.bytes ?? 0) > 0);
const allSteps = summary.steps.length === 3 && summary.steps.every((s) => s.ok);
summary.exitCode = allShots && allSteps && summary.errors.length === 0 ? 0 : 1;
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.exitCode);