import type { ReaderTheme } from '../../shared/types';
import { isNativeMobileRuntime } from './api';

type NativeLifecycleModule = typeof import('../../mobile/nativeLifecycle');

const SYSTEM_BAR_STYLES: Record<ReaderTheme, { bg: string; isLight: boolean }> = {
  purewhite: { bg: '#FFFFFF', isLight: true },
  paper: { bg: '#F3EEE3', isLight: true },
  bean: { bg: '#DCECD8', isLight: true },
  mistblue: { bg: '#DCE6F2', isLight: true },
  warm: { bg: '#F4E8CE', isLight: true },
  sepia: { bg: '#F4ECD8', isLight: true },
  sage: { bg: '#E6ECE4', isLight: true },
  oled: { bg: '#000000', isLight: false },
  charcoal: { bg: '#1A1C20', isLight: false },
  softink: { bg: '#26282C', isLight: false },
  midnight: { bg: '#141619', isLight: false },
};

export function syncNativeSystemBars(theme: ReaderTheme): void {
  const style = SYSTEM_BAR_STYLES[theme] ?? SYSTEM_BAR_STYLES.paper;
  try {
    if (typeof document !== 'undefined') {
      let meta = document.querySelector('meta[name="theme-color"]');
      if (!meta) {
        meta = document.createElement('meta');
        meta.setAttribute('name', 'theme-color');
        document.head?.appendChild(meta);
      }
      meta.setAttribute('content', style.bg);
    }
    if (typeof window !== 'undefined') {
      (
        window as {
          FolioSystemBar?: { setBarStyle?: (bg: string, light: boolean) => void };
        }
      ).FolioSystemBar?.setBarStyle?.(style.bg, style.isLight);
    }
  } catch {
    // Electron / Web environments have no native bar bridge — safe no-op.
  }
}

let modulePromise: Promise<NativeLifecycleModule | null> | null = null;

function loadNativeLifecycle(): Promise<NativeLifecycleModule | null> {
  if (!isNativeMobileRuntime()) return Promise.resolve(null);
  if (!modulePromise) {
    modulePromise = import('../../mobile/nativeLifecycle').catch(() => {
      modulePromise = null;
      return null;
    });
  }
  return modulePromise;
}

let wakeSeq = 0;

export async function keepScreenAwake(): Promise<void> {
  if (!isNativeMobileRuntime()) return;
  const seq = ++wakeSeq;
  try {
    const mod = await loadNativeLifecycle();
    if (seq !== wakeSeq) return;
    await mod?.keepScreenAwake();
  } catch {
    // Native bridge errors must never crash the renderer.
  }
}

export async function allowScreenSleep(): Promise<void> {
  if (!isNativeMobileRuntime()) return;
  const seq = ++wakeSeq;
  try {
    const mod = await loadNativeLifecycle();
    if (seq !== wakeSeq) return;
    await mod?.allowScreenSleep();
  } catch {
    // Native bridge errors must never crash the renderer.
  }
}

export function subscribeAndroidBackButton(handler: () => boolean): () => void {
  if (!isNativeMobileRuntime()) return () => {};
  let disposed = false;
  let unsubscribe: (() => void) | null = null;

  void loadNativeLifecycle()
    .then((mod) => {
      if (!mod || disposed) return;
      try {
        unsubscribe = mod.subscribeAndroidBackButton(handler);
        if (disposed && unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
      } catch {
        // Ignore native subscription failures.
      }
    })
    .catch(() => {});

  return () => {
    if (disposed) return;
    disposed = true;
    if (unsubscribe) {
      try {
        unsubscribe();
      } catch {
        // Ignore native unsubscribe failures.
      }
      unsubscribe = null;
    }
  };
}

export function subscribeAppBackground(handler: () => void): () => void {
  if (!isNativeMobileRuntime()) return () => {};
  let disposed = false;
  let unsubscribe: (() => void) | null = null;

  void loadNativeLifecycle()
    .then((mod) => {
      if (!mod || disposed) return;
      try {
        unsubscribe = mod.subscribeAppBackground(handler);
        if (disposed && unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
      } catch {
        // Ignore native subscription failures.
      }
    })
    .catch(() => {});

  return () => {
    if (disposed) return;
    disposed = true;
    if (unsubscribe) {
      try {
        unsubscribe();
      } catch {
        // Ignore native unsubscribe failures.
      }
      unsubscribe = null;
    }
  };
}
