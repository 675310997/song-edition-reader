import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { DEFAULT_READER_SETTINGS } from '../src/shared/constants';
import { formatImportByteSize, utf8ByteLength } from '../src/shared/customSourceParser';
import type { CustomOpdsFeed, CustomRuleSource, ReaderSettings } from '../src/shared/types';
import {
  applyFilteredSelection,
  clampPage,
  CUSTOM_IMPORT_ERRORS_PAGE_SIZE,
  CUSTOM_SOURCES_PAGE_SIZE,
  filterSourceRows,
  isAbortError,
  LARGE_PASTE_THRESHOLD_CHARS,
  paginateItems,
  selectAllKeys,
  sliceErrors,
  startAsyncCustomSourceParse,
  toggleSelectionSet,
} from '../src/renderer/lib/customSourceParseClient';

// ---------------------------------------------------------------------------
// Lightweight React hook bridge so AppProvider + SettingsModal run unmodified in Node.
// ---------------------------------------------------------------------------
const hookRt = vi.hoisted(() => ({ current: null as Record<string, (...args: any[]) => any> | null }));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const names = ['useState', 'useRef', 'useMemo', 'useCallback', 'useEffect', 'useLayoutEffect', 'useContext'];
  const hooks: Record<string, (...args: any[]) => any> = {};
  for (const n of names) hooks[n] = (...args: any[]) => hookRt.current![n](...args);
  return { ...actual, ...hooks, default: { ...actual, ...hooks } };
});

vi.mock('lucide-react', () => {
  const names = [
    'BookOpen', 'Download', 'FileUp', 'Link2', 'Loader2', 'RotateCcw', 'Trash2', 'X',
    'Copy', 'Minus', 'Palette', 'Search', 'Square',
  ];
  const out: Record<string, () => null> = {};
  for (const n of names) out[n] = () => null;
  return out;
});

const apiMocks = vi.hoisted(() => ({
  settingsGet: vi.fn(),
  settingsUpdate: vi.fn(),
  libraryList: vi.fn(),
  annotationsList: vi.fn(),
  getStats: vi.fn(),
  searchStart: vi.fn(),
  searchCancel: vi.fn(),
  onSearchChunk: vi.fn(),
  onBookLoadProgress: vi.fn(),
  onCustomSourceImportProgress: vi.fn(),
  fetchCustomSourceUrl: vi.fn(),
  cancelCustomSourceFetch: vi.fn(),
  pickCustomSourceJsonFile: vi.fn(),
  checkSourceHealth: vi.fn(),
  opdsTestFeed: vi.fn(),
  testCustomRule: vi.fn(),
  cacheGetStats: vi.fn(),
  libraryAdd: vi.fn(),
  libraryRemove: vi.fn(),
}));

vi.mock('../src/renderer/lib/api', () => ({
  api: apiMocks,
  isNativeMobileRuntime: () => false,
  isElectronRuntime: () => false,
  getBookFormatLabel: () => 'EPUB',
}));

import { AppProvider, useAppStore, type AppContextValue } from '../src/renderer/store/useAppStore';
import { SettingsModal } from '../src/renderer/components/SettingsModal';

interface NormNode {
  type: any;
  key: string | null;
  props: Record<string, any>;
  children: NormNode[];
}

interface HookSlot {
  value?: any;
  ref?: { current: any };
  deps?: unknown[];
  set?: (next: any) => void;
  isEffect?: boolean;
  cleanup?: (() => void) | void;
}

interface InstanceRecord {
  path: string;
  name: string;
  hooks: HookSlot[];
  hookIndex: number;
  lastRenderedEpoch: number;
  memoProps?: Record<string, any>;
  memoOutput?: NormNode[];
  subtreePaths?: string[];
}

function depsEqual(a?: unknown[], b?: unknown[]): boolean {
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  return a.every((v, i) => Object.is(v, b[i]));
}

function shallowEqualProps(a: Record<string, any>, b: Record<string, any>): boolean {
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  return ak.every(k => Object.is(a[k], b[k]));
}

class HookHarness {
  instances = new Map<string, InstanceRecord>();
  pendingEffects: Array<{ slot: HookSlot; fn: () => void | (() => void); ownerPath: string }> = [];
  alivePaths = new Set<string>();
  dirty = true;
  renderEpoch = 0;
  tree: NormNode[] = [];
  currentInstance: InstanceRecord | null = null;
  rootElement: () => any;
  bridge: Record<string, (...args: any[]) => any>;

  constructor(rootElement: () => any) {
    this.rootElement = rootElement;
    this.bridge = {
      useState: this.useState.bind(this),
      useRef: this.useRef.bind(this),
      useMemo: this.useMemo.bind(this),
      useCallback: this.useCallback.bind(this),
      useEffect: (fn: any, deps?: unknown[]) => this.useEffectImpl(fn, deps),
      useLayoutEffect: (fn: any, deps?: unknown[]) => this.useEffectImpl(fn, deps),
      useContext: this.useContext.bind(this),
    };
  }

  private inst(): InstanceRecord {
    if (!this.currentInstance) throw new Error('Hook used outside harness component render');
    return this.currentInstance;
  }

  private useState(init: any): [any, (next: any) => void] {
    const inst = this.inst();
    const i = inst.hookIndex++;
    if (!inst.hooks[i]) {
      const slot: HookSlot = { value: typeof init === 'function' ? init() : init };
      slot.set = (next: any) => {
        const v = typeof next === 'function' ? next(slot.value) : next;
        if (!Object.is(slot.value, v)) {
          slot.value = v;
          this.dirty = true;
        }
      };
      inst.hooks[i] = slot;
    }
    const slot = inst.hooks[i];
    return [slot.value, slot.set!];
  }

  private useRef(init: any): { current: any } {
    const inst = this.inst();
    const i = inst.hookIndex++;
    if (!inst.hooks[i]) inst.hooks[i] = { ref: { current: init } };
    return inst.hooks[i].ref!;
  }

  private useMemo<T>(fn: () => T, deps?: unknown[]): T {
    const inst = this.inst();
    const i = inst.hookIndex++;
    const prev = inst.hooks[i];
    if (!prev || !depsEqual(prev.deps, deps)) {
      const slot: HookSlot = { value: fn(), deps: deps ? [...deps] : undefined };
      inst.hooks[i] = slot;
      return slot.value;
    }
    return prev.value;
  }

  private useCallback<T>(fn: T, deps?: unknown[]): T {
    return this.useMemo(() => fn, deps);
  }

  private useEffectImpl(fn: () => void | (() => void), deps?: unknown[]): void {
    const inst = this.inst();
    const i = inst.hookIndex++;
    const prev = inst.hooks[i];
    if (!prev || deps === undefined || !depsEqual(prev.deps, deps)) {
      const slot: HookSlot = { isEffect: true, deps: deps ? [...deps] : undefined, cleanup: prev?.cleanup };
      inst.hooks[i] = slot;
      this.pendingEffects.push({ slot, fn, ownerPath: inst.path });
    }
  }

  private useContext(ctx: any): any {
    return ctx._currentValue;
  }

  private getInstance(path: string, name: string): InstanceRecord {
    let inst = this.instances.get(path);
    if (!inst) {
      inst = { path, name, hooks: [], hookIndex: 0, lastRenderedEpoch: 0 };
      this.instances.set(path, inst);
    }
    return inst;
  }

  private childPath(parent: string, child: any, index: number): string {
    const seg = child != null && typeof child === 'object' && child.key != null
      ? `k:${String(child.key)}`
      : `i:${index}`;
    return `${parent}/${seg}`;
  }

  private runFunction(fn: (...args: any[]) => any, props: any, path: string, nameHint?: string): NormNode[] {
    const inst = this.getInstance(path, nameHint || fn.name || 'Component');
    inst.name = nameHint || fn.name || inst.name;
    inst.lastRenderedEpoch = this.renderEpoch;
    this.alivePaths.add(inst.path);
    const prev = this.currentInstance;
    this.currentInstance = inst;
    inst.hookIndex = 0;
    let out: any;
    try {
      out = fn(props);
    } finally {
      this.currentInstance = prev;
    }
    return this.renderNode(out, `${path}/out`);
  }

  private renderNode(node: any, path: string): NormNode[] {
    if (node == null || typeof node === 'boolean') return [];
    if (Array.isArray(node)) {
      return node.flatMap((child, i) => this.renderNode(child, this.childPath(path, child, i)));
    }
    if (typeof node !== 'object') return [];
    const t = node.type;
    if (t === Symbol.for('react.fragment')) {
      return this.renderNode(node.props?.children, `${path}/frag`);
    }
    if (typeof t === 'object' && t !== null) {
      const sym = t.$$typeof;
      if (sym === Symbol.for('react.context') || sym === Symbol.for('react.provider')) {
        const ctx = t._context ?? t;
        const prevValue = ctx._currentValue;
        ctx._currentValue = node.props.value;
        try {
          return this.renderNode(node.props.children, `${path}/ctx`);
        } finally {
          ctx._currentValue = prevValue;
        }
      }
      if (sym === Symbol.for('react.memo')) {
        const inner = t.type;
        const inst = this.getInstance(path, inner.name || 'Memo');
        this.alivePaths.add(inst.path);
        if (inst.memoOutput && inst.memoProps && shallowEqualProps(inst.memoProps, node.props)) {
          for (const p of inst.subtreePaths ?? []) this.alivePaths.add(p);
          return inst.memoOutput;
        }
        const prev = this.currentInstance;
        this.currentInstance = inst;
        inst.hookIndex = 0;
        inst.name = inner.name || inst.name;
        inst.lastRenderedEpoch = this.renderEpoch;
        let out: any;
        try {
          out = inner(node.props);
        } finally {
          this.currentInstance = prev;
        }
        const norm = this.renderNode(out, `${path}/out`);
        inst.memoOutput = norm;
        inst.memoProps = { ...node.props };
        inst.subtreePaths = Array.from(this.alivePaths).filter(p => p !== inst.path && p.startsWith(`${path}/out`));
        return norm;
      }
      if (sym === Symbol.for('react.forward_ref')) {
        return this.runFunction((p: any) => t.render(p, null), node.props, path, 'ForwardRef');
      }
    }
    if (typeof t === 'function') return this.runFunction(t, node.props, path);
    return [{
      type: t,
      key: node.key ?? null,
      props: node.props ?? {},
      children: this.renderNode(node.props?.children, `${path}/children`),
    }];
  }

  flush(): void {
    let passes = 0;
    do {
      this.dirty = false;
      this.pendingEffects = [];
      this.alivePaths = new Set();
      this.renderEpoch += 1;
      this.tree = this.renderNode(this.rootElement(), 'root');
      const alive = this.alivePaths;
      for (const [p, inst] of Array.from(this.instances)) {
        if (!alive.has(p)) {
          for (const slot of inst.hooks) {
            if (slot?.isEffect && typeof slot.cleanup === 'function') {
              try { slot.cleanup(); } catch { /* ignore */ }
              slot.cleanup = undefined;
            }
          }
          this.instances.delete(p);
        }
      }
      const jobs = this.pendingEffects.splice(0);
      for (const { slot, fn, ownerPath } of jobs) {
        const owner = this.instances.get(ownerPath);
        if (!owner || !owner.hooks.includes(slot)) continue;
        if (typeof slot.cleanup === 'function') {
          try { slot.cleanup(); } catch { /* ignore */ }
        }
        slot.cleanup = undefined;
        const cleanup = fn();
        if (typeof cleanup === 'function') slot.cleanup = cleanup;
      }
      passes += 1;
    } while (this.dirty && passes < 25);
  }

  async settle(ms = 50): Promise<void> {
    const start = Date.now();
    do {
      this.flush();
      await new Promise(resolve => setTimeout(resolve, 10));
    } while (Date.now() - start < ms);
    this.flush();
  }

  unmount(): void {
    for (const inst of this.instances.values()) {
      for (const slot of inst.hooks) {
        if (slot?.isEffect && typeof slot.cleanup === 'function') {
          try { slot.cleanup(); } catch { /* ignore */ }
        }
      }
    }
    this.instances.clear();
  }
}

function walkNodes(nodes: readonly NormNode[]): NormNode[] {
  const out: NormNode[] = [];
  const visit = (n: NormNode) => {
    out.push(n);
    n.children.forEach(visit);
  };
  nodes.forEach(visit);
  return out;
}

function allByTestId(tree: NormNode[], id: string): NormNode[] {
  return walkNodes(tree).filter(n => n.props['data-testid'] === id);
}

function byTestId(tree: NormNode[], id: string): NormNode {
  const found = allByTestId(tree, id);
  if (!found.length) throw new Error(`Expected to find data-testid="${id}" in rendered tree`);
  return found[0];
}

function maybeByTestId(tree: NormNode[], id: string): NormNode | undefined {
  return allByTestId(tree, id)[0];
}

function textOf(node: any): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (typeof node === 'object') return textOf(node.props?.children);
  return '';
}

function textByTestId(tree: NormNode[], id: string): string {
  return textOf(byTestId(tree, id).props.children);
}

const activeHarnesses: HookHarness[] = [];

function createSettingsBackend(initial?: Partial<ReaderSettings>) {
  let persisted: ReaderSettings = {
    ...DEFAULT_READER_SETTINGS,
    customOpdsFeeds: [],
    customRuleSources: [],
    cache: { ...DEFAULT_READER_SETTINGS.cache! },
    ...initial,
  };
  apiMocks.settingsGet.mockImplementation(async () => structuredClone(persisted));
  apiMocks.settingsUpdate.mockImplementation(async (patch: Partial<ReaderSettings>) => {
    persisted = { ...persisted, ...patch };
    return structuredClone(persisted);
  });
  apiMocks.libraryList.mockResolvedValue([]);
  apiMocks.annotationsList.mockResolvedValue([]);
  apiMocks.getStats.mockResolvedValue({
    totalBooks: 0, finishedBooks: 0, totalAnnotations: 0, totalMinutesRead: 0, streakDays: 0, lastReadDate: '',
  });
  apiMocks.onBookLoadProgress.mockImplementation(() => () => {});
  apiMocks.onSearchChunk.mockImplementation(() => () => {});
  apiMocks.searchCancel.mockResolvedValue(undefined);
  apiMocks.searchStart.mockResolvedValue({ searchId: 'search-test-1' });
  apiMocks.cancelCustomSourceFetch.mockResolvedValue(undefined);
  apiMocks.checkSourceHealth.mockResolvedValue([]);
  apiMocks.opdsTestFeed.mockResolvedValue({ ok: true, latencyMs: 50 });
  apiMocks.testCustomRule.mockResolvedValue({ ok: true, kind: 'rule', latencyMs: 50 });
  apiMocks.cacheGetStats.mockResolvedValue({ totalBytes: 0, bookCount: 0, evictedCount: 0, memoryOnly: false });

  const progressListeners = new Set<(event: any) => void>();
  apiMocks.onCustomSourceImportProgress.mockImplementation((cb: (event: any) => void) => {
    progressListeners.add(cb);
    return () => { progressListeners.delete(cb); };
  });

  return {
    getPersisted: () => persisted,
    emitImportProgress: (event: any) => {
      for (const cb of progressListeners) cb(event);
    },
    progressListenerCount: () => progressListeners.size,
  };
}

function renderSettingsApp() {
  let store: AppContextValue | null = null;
  function StoreProbe() {
    store = useAppStore();
    return null;
  }
  function ModalGate() {
    const { settingsModalOpen } = useAppStore();
    return settingsModalOpen ? createElement(SettingsModal) : null;
  }
  const harness = new HookHarness(() => createElement(
    AppProvider,
    null,
    createElement(StoreProbe),
    createElement(ModalGate),
  ));
  activeHarnesses.push(harness);
  hookRt.current = harness.bridge;
  harness.flush();
  const getStore = (): AppContextValue => {
    if (!store) throw new Error('Store probe did not render');
    return store;
  };
  return {
    harness,
    getStore,
    openCustomSources: async () => {
      await harness.settle(30);
      getStore().openSettings('custom_sources');
      await harness.settle(20);
      expect(byTestId(harness.tree, 'custom-sources-panel')).toBeTruthy();
    },
  };
}

function managedRowNodes(tree: NormNode[]): NormNode[] {
  return walkNodes(tree).filter(n => typeof n.props['data-testid'] === 'string' && n.props['data-testid'].startsWith('custom-source-row-'));
}

beforeEach(() => {
  vi.stubGlobal('window', {
    setTimeout: (...args: any[]) => (setTimeout as any)(...args),
    clearTimeout: (id: any) => clearTimeout(id),
  });
});

afterEach(() => {
  while (activeHarnesses.length) activeHarnesses.pop()!.unmount();
  hookRt.current = null;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// 1. Pure pagination / filtering / selection / error helpers
// ---------------------------------------------------------------------------
describe('pure custom source list helpers', () => {
  const makeRows = (count: number) => Array.from({ length: count }, (_, i) => ({
    key: `r:${i}`,
    id: `id-${i}`,
    name: `书源 ${i}`,
    group: i % 3 === 0 ? '经典' : i % 3 === 1 ? '科幻' : undefined,
    host: i % 2 === 0 ? 'alpha.example.org' : 'beta.example.com',
    url: `https://${i % 2 === 0 ? 'alpha.example.org' : 'beta.example.com'}/${i}`,
  }));

  it('paginates 3,500 rows at 50 per page and clamps out-of-range pages', () => {
    expect(CUSTOM_SOURCES_PAGE_SIZE).toBe(50);
    const rows = makeRows(3500);
    const p1 = paginateItems(rows, 1);
    expect(p1).toMatchObject({ page: 1, totalPages: 70, startIndex: 0, endIndex: 50 });
    expect(p1.items).toHaveLength(50);

    const p70 = paginateItems(rows, 70);
    expect(p70.items[0].id).toBe('id-3450');
    expect(p70.endIndex).toBe(3500);

    expect(clampPage(999, 3500)).toBe(70);
    expect(clampPage(0, 3500)).toBe(1);
    expect(clampPage(-5, 3500)).toBe(1);
    expect(clampPage(4, 3500, 100)).toBe(4);
    expect(paginateItems(rows, 999)).toMatchObject({ page: 70, totalPages: 70, startIndex: 3450 });
  });

  it('clamps page cleanly after deleting the last item on the final page and on empty search results', () => {
    const rows = makeRows(105); // 50 + 50 + 5 => page 3 has 5 rows
    const finalPage = paginateItems(rows, 3);
    expect(finalPage.page).toBe(3);
    expect(finalPage.items).toHaveLength(5);

    const finalPageKeys = new Set(finalPage.items.map(r => r.key));
    const remaining = rows.filter(r => !finalPageKeys.has(r.key));
    const afterDelete = paginateItems(remaining, 3);
    expect(afterDelete.totalPages).toBe(2);
    expect(afterDelete.page).toBe(2);
    expect(afterDelete.items).toHaveLength(50);

    // Removing a single trailing item that empties page 2 (101 -> 50 items)
    const almostTwoPages = makeRows(51);
    const pageTwo = paginateItems(almostTwoPages, 2);
    expect(pageTwo.items).toHaveLength(1);
    const afterRemovingLast = paginateItems(almostTwoPages.slice(0, 50), pageTwo.page);
    expect(afterRemovingLast).toMatchObject({ page: 1, totalPages: 1 });

    const emptyResult = paginateItems([], 10);
    expect(emptyResult).toMatchObject({ page: 1, totalPages: 1, startIndex: 0, endIndex: 0 });
    expect(emptyResult.items).toEqual([]);
    expect(clampPage(10, 0)).toBe(1);
  });

  it('filters rows by name, group, host, and url case-insensitively', () => {
    const rows = makeRows(9);
    expect(filterSourceRows(rows, 'ALPHA', null).length).toBe(5); // i = 0, 2, 4, 6, 8
    expect(filterSourceRows(rows, 'beta.example.com').length).toBe(4);
    expect(filterSourceRows(rows, '书源 1', null).map(r => r.id)).toEqual(['id-1']);
    expect(filterSourceRows(rows, '科幻').length).toBe(3); // i = 1, 4, 7
    expect(filterSourceRows(rows, '', '经典').length).toBe(3); // i = 0, 3, 6
    expect(filterSourceRows(rows, '', '')).toHaveLength(3); // ungrouped i = 2, 5, 8
    expect(filterSourceRows(rows, '', null)).toHaveLength(9);
    expect(filterSourceRows(rows, '  书源  ', '科幻').map(r => r.id)).toEqual(['id-1', 'id-4', 'id-7']);
    expect(filterSourceRows(rows, 'alpha', '科幻').map(r => r.id)).toEqual(['id-4']);
  });

  it('supports cross-page full select-all vs filtered selection preserving other selections', () => {
    const allKeys = Array.from({ length: 3500 }, (_, i) => `k:${i}`);
    const allSelected = selectAllKeys(allKeys, true);
    expect(allSelected.size).toBe(3500);
    expect(allSelected.has('k:3400')).toBe(true); // last page selected too

    // Uncheck one item on page 3 (index 100 -> group 科幻, outside group 经典)
    const page3Keys = paginateItems(allKeys, 3).items.map(String);
    let selected = toggleSelectionSet(allSelected, page3Keys[0]);
    expect(selected.size).toBe(3499);
    expect(allSelected.size).toBe(3500); // immutable

    // Filter to group 经典 and toggle all filtered items off, preserving other selections (3400 % 3 === 1 -> 科幻)
    const filteredKeys = filterSourceRows(makeRows(3500), '', '经典').map(r => `k:${r.id.slice(3)}`);
    expect(filteredKeys).toContain('k:0');
    expect(filteredKeys).not.toContain('k:3400');
    selected = applyFilteredSelection(selected, filteredKeys, false);
    for (const k of filteredKeys) expect(selected.has(k)).toBe(false);
    expect(selected.has('k:3400')).toBe(true);
    expect(selected.has(page3Keys[0])).toBe(false);

    // Toggle filtered back on -> only the individually unchecked non-filter item stays unselected
    selected = applyFilteredSelection(selected, filteredKeys, true);
    expect(selected.size).toBe(3499);
    expect(selected.has(page3Keys[0])).toBe(false);
    expect(selectAllKeys(allKeys, false).size).toBe(0);
  });

  it('sliceErrors caps displayed errors at 20 with accurate total and remaining counts', () => {
    expect(CUSTOM_IMPORT_ERRORS_PAGE_SIZE).toBe(20);
    const errors = Array.from({ length: 2500 }, (_, i) => `错误 ${i + 1}`);
    const capped = sliceErrors(errors);
    expect(capped.visible).toHaveLength(20);
    expect(capped.visible[0]).toBe('错误 1');
    expect(capped.total).toBe(2500);
    expect(capped.remaining).toBe(2480);

    const few = sliceErrors(['a', 'b', 'c']);
    expect(few).toEqual({ visible: ['a', 'b', 'c'], total: 3, remaining: 0 });

    expect(sliceErrors(errors, 0)).toEqual({ visible: [], total: 2500, remaining: 2500 });
    expect(sliceErrors(errors, 50).visible).toHaveLength(50);
  });
});

// ---------------------------------------------------------------------------
// 2. Async Worker parse client (Worker protocol + fallback + cancellation)
// ---------------------------------------------------------------------------
function makeOpdsPayload(count: number): string {
  return JSON.stringify(Array.from({ length: count }, (_, i) => ({
    type: 'opds',
    name: `Feed ${i}`,
    url: `https://example.org/opds/${i}`,
  })));
}

describe('startAsyncCustomSourceParse', () => {
  it('parses 3,000+ items via async fallback with batched progress events', async () => {
    expect(typeof (globalThis as any).Worker).toBe('undefined');
    const progress: Array<{ processed: number; total: number; validCount: number; errorCount: number }> = [];
    const job = startAsyncCustomSourceParse(makeOpdsPayload(3200), {
      onProgress: p => progress.push(p),
    });
    const result = await job.promise;
    expect(result.opdsFeeds).toHaveLength(3200);
    expect(result.errors).toEqual([]);
    expect(progress.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < progress.length; i += 1) {
      expect(progress[i].processed).toBeGreaterThan(progress[i - 1].processed);
    }
    expect(progress.at(-1)).toEqual({ processed: 3200, total: 3200, validCount: 3200, errorCount: 0 });
  });

  it('cancellation aborts fallback parsing and discards late progress/results', async () => {
    const progress: number[] = [];
    let canceled = false;
    const job = startAsyncCustomSourceParse(makeOpdsPayload(3000), {
      onProgress: (p) => {
        progress.push(p.processed);
        if (!canceled && p.processed >= 500) {
          canceled = true;
          job.cancel();
        }
      },
    });
    const err = await job.promise.then(() => null, (e: unknown) => e);
    expect(err).not.toBeNull();
    expect(isAbortError(err)).toBe(true);

    const countAtCancel = progress.length;
    await new Promise(resolve => setTimeout(resolve, 80));
    expect(progress.length).toBe(countAtCancel);
    expect(progress.at(-1)!).toBeLessThan(3000);
  });

  it('uses Worker messaging when available, resolves result, and terminates worker', async () => {
    const instances: FakeWorker[] = [];
    class FakeWorker {
      onmessage: ((ev: any) => void) | null = null;
      onerror: ((ev: any) => void) | null = null;
      onmessageerror: ((ev: any) => void) | null = null;
      posted: any[] = [];
      terminated = false;
      constructor(..._args: any[]) { instances.push(this); }
      postMessage(msg: any) { this.posted.push(msg); }
      terminate() { this.terminated = true; }
    }
    vi.stubGlobal('Worker', FakeWorker);

    const progress: any[] = [];
    const job = startAsyncCustomSourceParse(makeOpdsPayload(10), { onProgress: p => progress.push(p) });
    expect(instances).toHaveLength(1);
    const w = instances[0];
    expect(w.posted).toHaveLength(1);
    expect(w.posted[0].rawText).toBe(makeOpdsPayload(10));
    const id = w.posted[0].id;

    w.onmessage!({ data: { id, type: 'progress', processed: 5, total: 10, validCount: 5, errorCount: 0 } });
    expect(progress).toEqual([{ processed: 5, total: 10, validCount: 5, errorCount: 0 }]);

    const expected = { opdsFeeds: [], ruleSources: [], errors: [] };
    w.onmessage!({ data: { id, type: 'result', result: expected } });
    await expect(job.promise).resolves.toBe(expected);
    expect(w.terminated).toBe(true);
  });

  it('cancel() terminates worker immediately and ignores stale late messages', async () => {
    const instances: FakeWorkerLike[] = [];
    interface FakeWorkerLike {
      onmessage: ((ev: any) => void) | null;
      postMessage: (msg: any) => void;
      terminate: () => void;
      terminated: boolean;
      posted: any[];
    }
    class FakeWorkerImpl implements FakeWorkerLike {
      onmessage: ((ev: any) => void) | null = null;
      onerror: any = null;
      onmessageerror: any = null;
      terminated = false;
      posted: any[] = [];
      constructor() { instances.push(this); }
      postMessage(m: any) { this.posted.push(m); }
      terminate() { this.terminated = true; }
    }
    vi.stubGlobal('Worker', FakeWorkerImpl);

    const lateProgress: any[] = [];
    const job = startAsyncCustomSourceParse(makeOpdsPayload(500), { onProgress: p => lateProgress.push(p) });
    const w = instances[0];
    const id = w.posted[0].id;
    job.cancel();
    expect(w.terminated).toBe(true);
    expect(w.onmessage).toBeNull();

    // Simulate any lingering reference trying to deliver results after cancel
    w.postMessage({ id, type: 'result', result: { opdsFeeds: [1], ruleSources: [], errors: [] } });
    const err = await job.promise.then(() => null, (e: unknown) => e);
    expect(isAbortError(err)).toBe(true);
    expect(lateProgress).toEqual([]);
  });

  it('falls back automatically when Worker construction throws or Worker script errors at startup', async () => {
    class ThrowingWorker {
      constructor() { throw new Error('SecurityError: blocked by CSP'); }
    }
    vi.stubGlobal('Worker', ThrowingWorker);
    const r1 = await startAsyncCustomSourceParse(makeOpdsPayload(300)).promise;
    expect(r1.opdsFeeds).toHaveLength(300);

    let workerInst: any = null;
    class FailingWorker {
      onmessage: any = null;
      onerror: any = null;
      onmessageerror: any = null;
      constructor() { workerInst = this; }
      postMessage() {}
      terminate() {}
    }
    vi.stubGlobal('Worker', FailingWorker);
    const job2 = startAsyncCustomSourceParse(makeOpdsPayload(280));
    // Simulate async blob script load failure -> must fall back to async parser
    workerInst.onerror({ preventDefault() {} });
    const r2 = await job2.promise;
    expect(r2.opdsFeeds).toHaveLength(280);
  });
});

// ---------------------------------------------------------------------------
// 3. Store + SettingsModal integration (real AppProvider & SettingsModal)
// ---------------------------------------------------------------------------
function sampleOpdsArray(count: number, groups?: number) {
  return Array.from({ length: count }, (_, i) => ({
    type: 'opds',
    name: `书源 ${i}`,
    url: `https://example.org/opds/${i}`,
    ...(groups ? { group: `分组 ${i % groups}` } : {}),
  }));
}

async function pasteAndParse(harness: HookHarness, jsonText: string) {
  byTestId(harness.tree, 'custom-import-tab-paste').props.onClick();
  await harness.settle(20);
  const textarea = byTestId(harness.tree, 'custom-json-textarea');
  expect('maxLength' in textarea.props).toBe(false);
  textarea.props.onChange({ target: { value: jsonText } });
  await harness.settle(10);
  byTestId(harness.tree, 'custom-json-parse-btn').props.onClick();
  await harness.settle(60);
  return byTestId(harness.tree, 'custom-import-preview');
}

describe('SettingsModal + useAppStore custom source flows', () => {
  it('rolls back on settingsUpdate rejection, rethrows when rethrow:true, keeps preview and never toasts success', async () => {
    const backend = createSettingsBackend();
    const { harness, getStore, openCustomSources } = renderSettingsApp();
    await openCustomSources();

    // Store-level contract: rethrow true rejects with original error and rolls back state.
    apiMocks.settingsUpdate.mockRejectedValueOnce(new Error('持久化写入失败'));
    const err = await getStore().updateSettings({ fontSize: 22 }, { rethrow: true }).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('持久化写入失败');
    await harness.settle(20);
    expect(getStore().settings.fontSize).toBe(DEFAULT_READER_SETTINGS.fontSize);

    // Default (no rethrow) resolves cleanly, rolls back, and shows error toast.
    apiMocks.settingsUpdate.mockRejectedValueOnce(new Error('普通保存失败'));
    await expect(getStore().updateSettings({ fontSize: 23 })).resolves.toBeUndefined();
    await harness.settle(20);
    expect(getStore().settings.fontSize).toBe(DEFAULT_READER_SETTINGS.fontSize);
    expect(getStore().toasts.some(t => t.tone === 'error' && t.message.includes('设置未能保存'))).toBe(true);

    // Queue stays healthy after failures (subsequent write succeeds).
    await getStore().updateSettings({ fontSize: 21 });
    await harness.settle(20);
    expect(getStore().settings.fontSize).toBe(21);

    // UI import flow: preview -> save fails -> preview/selection/inputs intact -> retry succeeds.
    await pasteAndParse(harness, JSON.stringify(sampleOpdsArray(3)));

    const boxes = allByTestId(harness.tree, 'custom-import-item-checkbox');
    expect(boxes).toHaveLength(3);
    boxes[1].props.onChange();
    await harness.settle(10);
    expect(textByTestId(harness.tree, 'custom-import-preview')).toContain('已选 2 / 3 项');

    byTestId(harness.tree, 'custom-import-group-input').props.onChange({ target: { value: '保留分组' } });
    await harness.settle(10);

    const successCountBefore = getStore().toasts.filter(t => t.tone === 'success').length;
    for (const toast of getStore().toasts) getStore().dismissToast(toast.id);
    await harness.settle(10);
    apiMocks.settingsUpdate.mockRejectedValueOnce(new Error('磁盘写入失败'));
    byTestId(harness.tree, 'custom-import-confirm-btn').props.onClick();
    await harness.settle(40);

    expect(byTestId(harness.tree, 'custom-import-preview')).toBeTruthy();
    expect(textByTestId(harness.tree, 'custom-import-preview')).toContain('已选 2 / 3 项');
    expect(byTestId(harness.tree, 'custom-import-group-input').props.value).toBe('保留分组');
    expect(allByTestId(harness.tree, 'custom-import-item-checkbox').filter(b => b.props.checked)).toHaveLength(2);

    expect(getStore().settings.customOpdsFeeds).toEqual([]);
    expect(backend.getPersisted().customOpdsFeeds).toEqual([]);
    expect(getStore().toasts.filter(t => t.tone === 'error')).toHaveLength(1);
    expect(getStore().toasts.some(t => t.tone === 'error' && t.message.includes('磁盘写入失败'))).toBe(true);
    expect(getStore().toasts.filter(t => t.tone === 'success')).toHaveLength(successCountBefore);
    // Footer role="alert" displays the surfaced error message.
    expect(textOf(walkNodes(harness.tree).find(n => n.props.role === 'alert')?.props.children)).toContain('磁盘写入失败');

    byTestId(harness.tree, 'custom-import-confirm-btn').props.onClick();
    await harness.settle(50);
    expect(maybeByTestId(harness.tree, 'custom-import-preview')).toBeUndefined();
    expect(getStore().settings.customOpdsFeeds).toHaveLength(2);
    expect(getStore().toasts.filter(t => t.tone === 'success').length).toBeGreaterThan(successCountBefore);
  });

  it('sends lean searchStart without full custom source arrays across IPC', async () => {
    const rule: CustomRuleSource = {
      id: 'rule-1', name: '规则1', baseUrl: 'https://example.org', enabled: true,
      search: { url: 'https://example.org/s?q={{query}}', list: '.a', title: '.b', bookUrl: '.c' },
      toc: { list: '.toc', title: '.t', url: '.u' },
      content: { body: '.content' },
    };
    createSettingsBackend({ customRuleSources: [rule], customOpdsFeeds: [] });
    const { harness, getStore } = renderSettingsApp();
    await harness.settle(30);
    expect(getStore().hasImportedSources).toBe(true);

    await getStore().startCustomSearch('测试查询');
    expect(apiMocks.searchStart).toHaveBeenCalledTimes(1);
    const payload = apiMocks.searchStart.mock.calls[0][0];
    expect(payload).toEqual({ query: '测试查询', sources: ['opds', 'custom_rule'] });
    expect('customOpdsFeeds' in payload).toBe(false);
    expect('customRuleSources' in payload).toBe(false);
  });

  it('paginates preview at 50/page, select-all spans all pages, memoized rows skip sibling re-renders', async () => {
    createSettingsBackend();
    const { harness, openCustomSources } = renderSettingsApp();
    await openCustomSources();
    await pasteAndParse(harness, JSON.stringify(sampleOpdsArray(120, 2)));

    expect(allByTestId(harness.tree, 'custom-import-item-checkbox')).toHaveLength(50);
    expect(textByTestId(harness.tree, 'custom-preview-pagination')).toContain('第 1 / 3 页');

    byTestId(harness.tree, 'custom-import-select-all').props.onChange({ target: { checked: false } });
    await harness.settle(10);
    expect(textByTestId(harness.tree, 'custom-import-preview')).toContain('已选 0 / 120 项');

    byTestId(harness.tree, 'custom-import-select-all').props.onChange({ target: { checked: true } });
    await harness.settle(10);
    expect(textByTestId(harness.tree, 'custom-import-preview')).toContain('已选 120 / 120 项');

    byTestId(harness.tree, 'custom-preview-pagination-next').props.onClick();
    await harness.settle(10);
    expect(textByTestId(harness.tree, 'custom-preview-pagination')).toContain('第 2 / 3 页');

    const epochBefore = harness.renderEpoch + 1;
    const page2Boxes = allByTestId(harness.tree, 'custom-import-item-checkbox');
    page2Boxes[3].props.onChange();
    harness.flush();

    const previewRowInstances = Array.from(harness.instances.values())
      .filter(inst => inst.name.startsWith('PreviewRowItem'));
    expect(previewRowInstances).toHaveLength(50);
    const reRenderedPreviewRows = previewRowInstances.filter(inst => inst.lastRenderedEpoch >= epochBefore);
    expect(reRenderedPreviewRows).toHaveLength(1);
    expect(textByTestId(harness.tree, 'custom-import-preview')).toContain('已选 119 / 120 项');

    // Index 53 (toggled above) belongs to 分组 1; selections/deselections outside 分组 0 must be preserved.
    byTestId(harness.tree, 'custom-preview-search').props.onChange({ target: { value: '分组 0' } });
    await harness.settle(10);
    allByTestId(harness.tree, 'custom-import-item-checkbox')[0].props.onChange();
    await harness.settle(10);
    expect(textOf(byTestId(harness.tree, 'custom-import-select-filtered').props.children)).toBe('选择当前筛选结果 (60)');
    byTestId(harness.tree, 'custom-import-select-filtered').props.onClick();
    await harness.settle(10);
    expect(textOf(byTestId(harness.tree, 'custom-import-select-filtered').props.children)).toBe('取消当前筛选 (60)');
    byTestId(harness.tree, 'custom-import-select-filtered').props.onClick();
    await harness.settle(10);
    expect(textOf(byTestId(harness.tree, 'custom-import-select-filtered').props.children)).toBe('选择当前筛选结果 (60)');
    // 59 selected in 分组 1 (one unchecked outside filter) and 0 in 分组 0
    expect(textByTestId(harness.tree, 'custom-import-preview')).toContain('已选 59 / 120 项');

    byTestId(harness.tree, 'custom-preview-search').props.onChange({ target: { value: '完全不存在的书源xyz' } });
    await harness.settle(10);
    expect(allByTestId(harness.tree, 'custom-import-item-checkbox')).toHaveLength(0);
    expect(maybeByTestId(harness.tree, 'custom-preview-pagination')).toBeUndefined();
  });

  it('caps preview errors to 20 per page with total count and error pagination', async () => {
    createSettingsBackend();
    const { harness, openCustomSources } = renderSettingsApp();
    await openCustomSources();

    const mixed: any[] = [...sampleOpdsArray(2)];
    for (let i = 0; i < 45; i += 1) mixed.push({ name: `坏条目 ${i}` });
    await pasteAndParse(harness, JSON.stringify(mixed));

    const errList = byTestId(harness.tree, 'custom-import-errors');
    expect(errList.type).toBe('ul');
    expect(errList.children.length).toBe(20);
    expect(textOf(byTestId(harness.tree, 'custom-import-preview').props.children)).toContain('共 45 条错误');

    byTestId(harness.tree, 'custom-import-errors-next').props.onClick();
    await harness.settle(10);
    expect(byTestId(harness.tree, 'custom-import-errors').children.length).toBe(20);
    byTestId(harness.tree, 'custom-import-errors-next').props.onClick();
    await harness.settle(10);
    expect(byTestId(harness.tree, 'custom-import-errors').children.length).toBe(5);
  });

  it('handles large paste via summary buffer without stuffing textarea, parses and clears cleanly', async () => {
    createSettingsBackend();
    const { harness, openCustomSources } = renderSettingsApp();
    await openCustomSources();
    byTestId(harness.tree, 'custom-import-tab-paste').props.onClick();
    await harness.settle(20);

    let smallPrevented = false;
    byTestId(harness.tree, 'custom-json-textarea').props.onPaste({
      clipboardData: { getData: () => 'https://example.org/small' },
      preventDefault: () => { smallPrevented = true; },
    });
    expect(smallPrevented).toBe(false);

    const largeRules = sampleOpdsArray(8000);
    const bigText = JSON.stringify(largeRules);
    expect(bigText.length).toBeGreaterThanOrEqual(LARGE_PASTE_THRESHOLD_CHARS);

    let prevented = false;
    byTestId(harness.tree, 'custom-json-textarea').props.onPaste({
      clipboardData: { getData: () => bigText },
      preventDefault: () => { prevented = true; },
    });
    await harness.settle(20);
    expect(prevented).toBe(true);
    expect(byTestId(harness.tree, 'custom-json-textarea').props.value).toBe('');

    const summary = textByTestId(harness.tree, 'custom-large-paste-summary');
    expect(summary).toContain(formatImportByteSize(utf8ByteLength(bigText)));
    expect(summary).toContain(bigText.length.toLocaleString());
    expect(byTestId(harness.tree, 'custom-large-paste-clear-btn')).toBeTruthy();

    byTestId(harness.tree, 'custom-json-parse-btn').props.onClick();
    await harness.settle(400);
    expect(textByTestId(harness.tree, 'custom-import-preview')).toContain('已选 8000 / 8000 项');
    expect(allByTestId(harness.tree, 'custom-import-item-checkbox')).toHaveLength(50);

    byTestId(harness.tree, 'custom-large-paste-clear-btn').props.onClick();
    await harness.settle(10);
    expect(maybeByTestId(harness.tree, 'custom-large-paste-summary')).toBeUndefined();
  }, 15_000);

  it('paginates managed list at 50/page, switches group pills to select above 12 groups, and clamps on delete', async () => {
    const feeds: CustomOpdsFeed[] = sampleOpdsArray(51, 15).map((item, i) => ({
      id: `opds-feed-${i}`,
      name: item.name,
      url: item.url,
      group: item.group,
      enabled: true,
    }));
    createSettingsBackend({ customOpdsFeeds: feeds });
    const { harness, getStore, openCustomSources } = renderSettingsApp();
    await openCustomSources();

    expect(maybeByTestId(harness.tree, 'custom-group-select')).toBeTruthy();
    expect(maybeByTestId(harness.tree, 'custom-group-pills')).toBeUndefined();
    expect(maybeByTestId(harness.tree, 'custom-managed-search')).toBeTruthy();
    expect(managedRowNodes(harness.tree)).toHaveLength(50);
    expect(textByTestId(harness.tree, 'custom-managed-pagination')).toContain('第 1 / 2 页');

    // Filter by group via <select>: index 15 corresponds to 分组 14 (index 0 is 全部).
    byTestId(harness.tree, 'custom-group-select').props.onChange({ target: { value: '15' } });
    await harness.settle(10);
    expect(managedRowNodes(harness.tree)).toHaveLength(3);
    expect(maybeByTestId(harness.tree, 'custom-managed-pagination')).toBeUndefined();

    // Reset group filter + search by non-matching query -> clean empty-filter message and page 1
    byTestId(harness.tree, 'custom-group-select').props.onChange({ target: { value: '0' } });
    byTestId(harness.tree, 'custom-managed-search').props.onChange({ target: { value: '不存在的书源qqq' } });
    await harness.settle(10);
    expect(managedRowNodes(harness.tree)).toHaveLength(0);
    expect(maybeByTestId(harness.tree, 'custom-managed-pagination')).toBeUndefined();

    // Reset search, go to last page (page 2 with 1 item), delete it -> page clamps to 1.
    byTestId(harness.tree, 'custom-managed-search').props.onChange({ target: { value: '' } });
    await harness.settle(10);
    byTestId(harness.tree, 'custom-managed-pagination-next').props.onClick();
    await harness.settle(10);
    expect(textByTestId(harness.tree, 'custom-managed-pagination')).toContain('第 2 / 2 页');
    expect(managedRowNodes(harness.tree)).toHaveLength(1);

    byTestId(harness.tree, 'custom-delete-opds-feed-50').props.onClick();
    await harness.settle(40);
    expect(getStore().settings.customOpdsFeeds).toHaveLength(50);
    expect(managedRowNodes(harness.tree)).toHaveLength(50);
    expect(maybeByTestId(harness.tree, 'custom-managed-pagination')).toBeUndefined();

    // Filter to a single group via search -> <= 12 groups still shows pills when group count small? groupNames stays 15.
    // Toggle group via pills check when group count is reduced by deleting down: verify select stays consistent.
    expect(byTestId(harness.tree, 'custom-group-select').props.value).toBe('0');
  });

  it('renders custom-group-pills when group count is 2..12 and filters by group', async () => {
    const feeds: CustomOpdsFeed[] = sampleOpdsArray(60, 5).map((item, i) => ({
      id: `pill-feed-${i}`,
      name: item.name,
      url: item.url,
      group: item.group,
      enabled: true,
    }));
    createSettingsBackend({ customOpdsFeeds: feeds });
    const { harness, openCustomSources } = renderSettingsApp();
    await openCustomSources();

    expect(maybeByTestId(harness.tree, 'custom-group-pills')).toBeTruthy();
    expect(maybeByTestId(harness.tree, 'custom-group-select')).toBeUndefined();
    expect(managedRowNodes(harness.tree)).toHaveLength(50);

    // Click 分组 1 pill
    const pills = byTestId(harness.tree, 'custom-group-pills').children;
    const targetPill = pills.find(p => textOf(p.props.children) === '分组 1');
    expect(targetPill).toBeTruthy();
    targetPill!.props.onClick();
    await harness.settle(10);
    expect(managedRowNodes(harness.tree)).toHaveLength(12); // 5 groups across 60 -> 12 each
  });

  it('tracks URL download progress via onCustomSourceImportProgress and cancels active job cleanly', async () => {
    createSettingsBackend();
    let resolveFetch: ((value: any) => void) | null = null;
    apiMocks.fetchCustomSourceUrl.mockImplementation(() => new Promise((resolve) => { resolveFetch = resolve; }));
    const { harness, openCustomSources } = renderSettingsApp();
    await openCustomSources();

    byTestId(harness.tree, 'custom-url-input').props.onChange({ target: { value: 'https://example.org/rules.json' } });
    await harness.settle(10);
    byTestId(harness.tree, 'custom-url-fetch-btn').props.onClick();
    await harness.settle(20);

    expect(apiMocks.fetchCustomSourceUrl).toHaveBeenCalledTimes(1);
    const jobId = apiMocks.fetchCustomSourceUrl.mock.calls[0][1]?.jobId as string;
    expect(typeof jobId).toBe('string');
    expect(byTestId(harness.tree, 'custom-import-progress')).toBeTruthy();
    expect(byTestId(harness.tree, 'custom-url-fetch-btn').props.disabled).toBe(true);

    const cb = apiMocks.onCustomSourceImportProgress.mock.calls[0][0] as (e: any) => void;
    cb({ jobId, stage: 'downloading', loadedBytes: 12.4 * 1024 * 1024, totalBytes: 48 * 1024 * 1024 });
    await harness.settle(10);
    expect(textByTestId(harness.tree, 'custom-import-progress')).toContain('下载中');
    expect(textByTestId(harness.tree, 'custom-import-progress')).toContain('(26%)');

    byTestId(harness.tree, 'custom-import-cancel-active-btn').props.onClick();
    await harness.settle(20);
    expect(apiMocks.cancelCustomSourceFetch).toHaveBeenCalledWith(jobId);
    expect(maybeByTestId(harness.tree, 'custom-import-progress')).toBeUndefined();
    expect(byTestId(harness.tree, 'custom-url-fetch-btn').props.disabled).toBe(false);

    resolveFetch!({ opdsFeeds: [{ id: 'late', name: '迟到书源', url: 'https://example.org/late', enabled: true }], ruleSources: [], errors: [] });
    await harness.settle(30);
    expect(maybeByTestId(harness.tree, 'custom-import-preview')).toBeUndefined();
  });

  it('cleans up in-flight work and progress subscriptions on modal close/unmount', async () => {
    const backend = createSettingsBackend();
    apiMocks.fetchCustomSourceUrl.mockImplementation(() => new Promise(() => {}));
    const { harness, getStore, openCustomSources } = renderSettingsApp();
    await openCustomSources();
    expect(backend.progressListenerCount()).toBeGreaterThan(0);

    byTestId(harness.tree, 'custom-url-input').props.onChange({ target: { value: 'https://example.org/a.json' } });
    await harness.settle(10);
    byTestId(harness.tree, 'custom-url-fetch-btn').props.onClick();
    await harness.settle(20);
    const jobId = apiMocks.fetchCustomSourceUrl.mock.calls[0][1]?.jobId as string;

    getStore().closeSettings();
    await harness.settle(30);
    expect(maybeByTestId(harness.tree, 'settings-modal')).toBeUndefined();
    expect(apiMocks.cancelCustomSourceFetch).toHaveBeenCalledWith(jobId);
    expect(backend.progressListenerCount()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 4. Wave 3 audit regression fixes (P1 #2/#3/#4, P2 #5/#10/#11)
// ---------------------------------------------------------------------------
describe('Wave 3 custom source audit regressions', () => {
  it('P1 #3: 35s custom search timeout calls api.searchCancel(searchId) before cleaning up', async () => {
    const feed: CustomOpdsFeed = {
      id: 'timeout-feed', name: '超时源', url: 'https://example.org/opds/timeout', enabled: true,
    };
    createSettingsBackend({ customOpdsFeeds: [feed], customRuleSources: [] });

    const originalWindowSetTimeout = window.setTimeout;
    const originalWindowClearTimeout = window.clearTimeout;
    const timeoutToken = { marker: 'custom-search-35s' };
    let capturedTimeout: (() => void) | null = null;
    window.setTimeout = ((fn: (...args: any[]) => void, ms?: number, ...rest: any[]) => {
      if (ms === 70_000) {
        capturedTimeout = () => fn(...rest);
        return timeoutToken as any;
      }
      return originalWindowSetTimeout(fn, ms, ...rest);
    }) as any;
    window.clearTimeout = ((id: any) => {
      if (id === timeoutToken) return;
      originalWindowClearTimeout(id);
    }) as any;

    apiMocks.searchStart.mockResolvedValueOnce({ searchId: 'search-timeout-abc' });
    const { harness, getStore } = renderSettingsApp();
    await harness.settle(30);

    await getStore().startCustomSearch('超时测试');
    await harness.settle(10);
    expect(apiMocks.searchStart).toHaveBeenCalledTimes(1);
    expect(apiMocks.searchCancel).not.toHaveBeenCalled();
    expect(getStore().isCustomSearching).toBe(true);

    const fireTimeout = capturedTimeout as unknown as (() => void) | null;
    expect(typeof fireTimeout).toBe('function');
    fireTimeout!();
    await harness.settle(20);

    expect(apiMocks.searchCancel).toHaveBeenCalledTimes(1);
    expect(apiMocks.searchCancel).toHaveBeenCalledWith('search-timeout-abc');
    expect(getStore().isCustomSearching).toBe(false);
    expect(getStore().customSearchError).toContain('检索超时');
  });

  it('P1 #4: lightweight settingsUpdate replies omitting custom source arrays preserve existing arrays', async () => {
    const feeds: CustomOpdsFeed[] = [
      { id: 'op-a', name: 'Feed A', url: 'https://example.org/a', enabled: true },
      { id: 'op-b', name: 'Feed B', url: 'https://example.org/b', enabled: true },
    ];
    const rules: CustomRuleSource[] = [{
      id: 'rule-a', name: 'Rule A', baseUrl: 'https://example.org', enabled: true,
      search: { url: 'https://example.org/s?q={{query}}', list: '.a', title: '.b', bookUrl: '.c' },
      toc: { list: '.toc', title: '.t', url: '.u' },
      content: { body: '.content' },
    }];
    createSettingsBackend({ customOpdsFeeds: feeds, customRuleSources: rules });
    const { harness, getStore } = renderSettingsApp();
    await harness.settle(30);

    // Simulate backend returning only lightweight settings without customOpdsFeeds / customRuleSources.
    apiMocks.settingsUpdate.mockImplementation(async (patch: Partial<ReaderSettings>) => {
      const full = { ...DEFAULT_READER_SETTINGS, ...patch };
      const { customOpdsFeeds: _feeds, customRuleSources: _rules, ...light } = full;
      return light as ReaderSettings;
    });

    await getStore().updateSettings({ fontSize: 21 });
    await harness.settle(20);
    expect(getStore().settings.fontSize).toBe(21);
    expect(getStore().settings.customOpdsFeeds?.map(f => f.id)).toEqual(['op-a', 'op-b']);
    expect(getStore().settings.customRuleSources?.map(r => r.id)).toEqual(['rule-a']);

    // Even when updating customOpdsFeeds itself, a reply omitting both arrays advances confirmed state accurately.
    const nextFeeds = [...feeds, { id: 'op-c', name: 'Feed C', url: 'https://example.org/c', enabled: true }];
    await getStore().updateSettings({ customOpdsFeeds: nextFeeds });
    await harness.settle(20);
    expect(getStore().settings.customOpdsFeeds?.map(f => f.id)).toEqual(['op-a', 'op-b', 'op-c']);
    expect(getStore().settings.customRuleSources?.map(r => r.id)).toEqual(['rule-a']);

    // Later lightweight updates must not revert confirmed feeds to pre-update values.
    await getStore().updateSettings({ fontSize: 22 });
    await harness.settle(20);
    expect(getStore().settings.fontSize).toBe(22);
    expect(getStore().settings.customOpdsFeeds?.map(f => f.id)).toEqual(['op-a', 'op-b', 'op-c']);
    expect(getStore().settings.customRuleSources?.map(r => r.id)).toEqual(['rule-a']);
  });

  it('P2 #5: overlapping failed import + failed toggle roll back cleanly to confirmed settings', async () => {
    const initialFeed: CustomOpdsFeed = {
      id: 'base-feed', name: '原有书源', url: 'https://example.org/base', enabled: true,
    };
    const backend = createSettingsBackend({ customOpdsFeeds: [initialFeed], customRuleSources: [] });
    const { harness, getStore, openCustomSources } = renderSettingsApp();
    await openCustomSources();
    expect(managedRowNodes(harness.tree)).toHaveLength(1);

    let rejectImport!: (err: Error) => void;
    apiMocks.settingsUpdate
      .mockImplementationOnce(() => new Promise<ReaderSettings>((_resolve, reject) => { rejectImport = reject; }))
      .mockRejectedValueOnce(new Error('切换状态保存失败'));

    const importedFeed: CustomOpdsFeed = {
      id: 'new-feed', name: '未保存新书源', url: 'https://example.org/new', enabled: true,
    };
    const importWrite = getStore().updateSettings(
      { customOpdsFeeds: [initialFeed, importedFeed] },
      { rethrow: true },
    );
    const toggleWrite = getStore().updateSettings({
      customOpdsFeeds: [initialFeed, importedFeed].map(f => (f.id === 'base-feed' ? { ...f, enabled: false } : f)),
    });
    const importOutcome = importWrite.then(() => null, (e: unknown) => e);

    await harness.settle(20);
    // Both optimistic patches are queued & visible in UI while first IPC write is still pending.
    expect(apiMocks.settingsUpdate).toHaveBeenCalledTimes(1);
    expect(getStore().settings.customOpdsFeeds).toHaveLength(2);
    expect(managedRowNodes(harness.tree)).toHaveLength(2);

    rejectImport(new Error('书源导入写入失败'));
    const importErr = await importOutcome;
    await toggleWrite;
    await harness.settle(30);

    expect(importErr).toBeInstanceOf(Error);
    expect((importErr as Error).message).toBe('书源导入写入失败');
    expect(getStore().settings.customOpdsFeeds).toHaveLength(1);
    expect(getStore().settings.customOpdsFeeds?.[0]).toMatchObject({ id: 'base-feed', enabled: true });
    expect(backend.getPersisted().customOpdsFeeds).toHaveLength(1);
    expect(managedRowNodes(harness.tree)).toHaveLength(1);
    expect(maybeByTestId(harness.tree, 'custom-source-row-new-feed')).toBeUndefined();
    expect(getStore().toasts.some(t => t.tone === 'error')).toBe(true);
  });

  it('P2 #11: textarea onChange diverts >= 200,000 chars to largePaste summary and clears pasteText', async () => {
    createSettingsBackend();
    const { harness, openCustomSources } = renderSettingsApp();
    await openCustomSources();
    byTestId(harness.tree, 'custom-import-tab-paste').props.onClick();
    await harness.settle(20);

    byTestId(harness.tree, 'custom-json-textarea').props.onChange({ target: { value: 'https://example.org/feed' } });
    await harness.settle(10);
    expect(byTestId(harness.tree, 'custom-json-textarea').props.value).toBe('https://example.org/feed');

    const bigText = JSON.stringify(sampleOpdsArray(7000));
    expect(bigText.length).toBeGreaterThanOrEqual(LARGE_PASTE_THRESHOLD_CHARS);
    expect(bigText.length).toBeGreaterThanOrEqual(200_000);
    byTestId(harness.tree, 'custom-json-textarea').props.onChange({ target: { value: bigText } });
    await harness.settle(20);

    expect(byTestId(harness.tree, 'custom-json-textarea').props.value).toBe('');
    expect(byTestId(harness.tree, 'custom-large-paste-summary')).toBeTruthy();
    const summary = textByTestId(harness.tree, 'custom-large-paste-summary');
    expect(summary).toContain(bigText.length.toLocaleString());
    expect(summary).toContain(formatImportByteSize(utf8ByteLength(bigText)));

    // Controlled textarea remains usable after clearing staged large paste.
    byTestId(harness.tree, 'custom-large-paste-clear-btn').props.onClick();
    await harness.settle(10);
    byTestId(harness.tree, 'custom-json-textarea').props.onChange({ target: { value: 'small again' } });
    await harness.settle(10);
    expect(byTestId(harness.tree, 'custom-json-textarea').props.value).toBe('small again');
  });

  it('P2 #10: batch check tests only current page with concurrency 4 and halts on cancel/unmount', async () => {
    const feeds: CustomOpdsFeed[] = Array.from({ length: 120 }, (_, i) => ({
      id: `batch-${i}`,
      name: `批量书源 ${i}`,
      url: `https://batch.example.org/opds/${i}`,
      enabled: true,
    }));
    createSettingsBackend({ customOpdsFeeds: feeds });

    let inFlight = 0;
    let maxInFlight = 0;
    const startedUrls: string[] = [];
    const pendingResolvers: Array<() => void> = [];
    apiMocks.opdsTestFeed.mockImplementation((url: string) => {
      startedUrls.push(url);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise<{ ok: boolean; latencyMs: number }>((resolve) => {
        pendingResolvers.push(() => {
          inFlight -= 1;
          resolve({ ok: true, latencyMs: 30 });
        });
      });
    });

    const { harness, getStore, openCustomSources } = renderSettingsApp();
    await openCustomSources();

    // <= 50 filtered rows keeps the full-page label; > 50 switches to 校验本页.
    byTestId(harness.tree, 'custom-managed-search').props.onChange({ target: { value: '批量书源 119' } });
    await harness.settle(10);
    expect(textByTestId(harness.tree, 'custom-sources-batch-check-btn')).toContain('一键测速校验');
    byTestId(harness.tree, 'custom-managed-search').props.onChange({ target: { value: '' } });
    await harness.settle(10);

    const batchBtn = byTestId(harness.tree, 'custom-sources-batch-check-btn');
    expect(textOf(batchBtn.props.children)).toContain('校验本页');

    batchBtn.props.onClick();
    await harness.settle(10);
    expect(startedUrls).toHaveLength(4);
    expect(maxInFlight).toBe(4);

    // Completing first 4 starts next 4 on page 1 (indices 4..7), never page 2.
    pendingResolvers.splice(0).forEach(fn => fn());
    await harness.settle(20);
    expect(startedUrls).toHaveLength(8);
    for (const u of startedUrls) {
      const idx = Number(u.split('/').pop());
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(50);
    }

    // Clicking while checking stops immediately and prevents queued checks from starting.
    byTestId(harness.tree, 'custom-sources-batch-check-btn').props.onClick();
    await harness.settle(10);
    expect(textByTestId(harness.tree, 'custom-sources-batch-check-btn')).toContain('校验本页');
    const callsAtCancel = startedUrls.length;
    pendingResolvers.splice(0).forEach(fn => fn());
    await harness.settle(30);
    expect(startedUrls).toHaveLength(callsAtCancel);

    // Page 2 checks page 2 rows only, and closing the modal aborts and halts queued checks.
    byTestId(harness.tree, 'custom-managed-pagination-next').props.onClick();
    await harness.settle(10);
    startedUrls.length = 0;
    apiMocks.opdsTestFeed.mockClear();

    byTestId(harness.tree, 'custom-sources-batch-check-btn').props.onClick();
    await harness.settle(10);
    expect(startedUrls).toHaveLength(4);
    for (const u of startedUrls) {
      const idx = Number(u.split('/').pop());
      expect(idx).toBeGreaterThanOrEqual(50);
      expect(idx).toBeLessThan(100);
    }

    const callsAtClose = startedUrls.length;
    getStore().closeSettings();
    await harness.settle(20);
    expect(maybeByTestId(harness.tree, 'settings-modal')).toBeUndefined();

    pendingResolvers.splice(0).forEach(fn => fn());
    await harness.settle(30);
    expect(startedUrls).toHaveLength(callsAtClose);
    expect(apiMocks.testCustomRule).not.toHaveBeenCalled();
  });

  it('P1 #2: customSourcesLoadError surfaces one startup toast and a clear warning banner in Custom Sources', async () => {
    const loadError = '无法读取自定义书源及备份，请检查 custom-sources.json 和 .bak 文件';
    createSettingsBackend({
      customOpdsFeeds: [],
      customRuleSources: [],
      customSourcesLoadError: loadError,
    });
    const { harness, getStore, openCustomSources } = renderSettingsApp();
    await harness.settle(40);

    const sourceErrorToasts = getStore().toasts.filter(t => t.tone === 'error' && t.message.includes('书源'));
    expect(sourceErrorToasts).toHaveLength(1);
    expect(sourceErrorToasts[0].message).toContain(loadError);
    expect(sourceErrorToasts[0].message).toContain('保护');

    await openCustomSources();
    const banner = byTestId(harness.tree, 'custom-sources-load-error');
    const bannerText = textOf(banner.props.children);
    expect(bannerText).toContain('无法读取');
    expect(bannerText).toContain('保护');
    expect(bannerText).toContain('覆盖');
    expect(bannerText).toContain(loadError);

    // Banner stands on its own above the list/empty state and is never hidden by the empty-state box.
    const empty = byTestId(harness.tree, 'custom-sources-empty');
    expect(walkNodes(empty.children).some(n => n.props['data-testid'] === 'custom-sources-load-error')).toBe(false);

    // Persists across tab switches.
    getStore().openSettings('general');
    await harness.settle(20);
    expect(maybeByTestId(harness.tree, 'custom-sources-load-error')).toBeUndefined();
    getStore().openSettings('custom_sources');
    await harness.settle(20);
    expect(byTestId(harness.tree, 'custom-sources-load-error')).toBeTruthy();
  });
});
