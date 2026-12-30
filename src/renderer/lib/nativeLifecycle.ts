import { isNativeMobileRuntime } from './api';

type NativeLifecycleModule = typeof import('../../mobile/nativeLifecycle');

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
