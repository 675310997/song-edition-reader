import { App } from '@capacitor/app';
import { KeepAwake } from '@capacitor-community/keep-awake';
import type { PluginListenerHandle } from '@capacitor/core';
import { isCapacitorNative } from './capacitorHttp';

export function syncNativeSystemBars(bgHex: string, isLight: boolean): void {
  if (typeof window === 'undefined' || !/^#[0-9a-fA-F]{6}$/.test(bgHex)) return;
  try {
    (window as { FolioSystemBar?: { setBarStyle?: (bg: string, light: boolean) => void } })
      .FolioSystemBar?.setBarStyle?.(bgHex, isLight);
  } catch {
    // 桌面、浏览器和旧版原生外壳都可以独立切换页面主题。
  }
}

let wakeSeq = 0;
let wakeQueue: Promise<void> = Promise.resolve();

function scheduleWakeLock(action: () => Promise<void>): Promise<void> {
  if (!isCapacitorNative()) return Promise.resolve();
  const seq = ++wakeSeq;
  const run = wakeQueue.then(async () => {
    if (seq !== wakeSeq) return;
    try {
      await action();
    } catch {
      // 设备不支持或插件异常时保持安全降级。
    }
  });
  wakeQueue = run;
  return run;
}

export function keepScreenAwake(): Promise<void> {
  return scheduleWakeLock(() => KeepAwake.keepAwake());
}

export function allowScreenSleep(): Promise<void> {
  return scheduleWakeLock(() => KeepAwake.allowSleep());
}

type RegisterListener = (subscribed: () => boolean) => Promise<PluginListenerHandle>;

function subscribeNative(...registrations: RegisterListener[]): () => void {
  if (!isCapacitorNative()) return () => {};
  let subscribed = true;
  const handles: PluginListenerHandle[] = [];

  // 页面可能在原生注册完成前就卸载，迟到的监听器也要立即移除。
  registrations.forEach(async (register) => {
    try {
      const handle = await register(() => subscribed);
      if (subscribed) handles.push(handle);
      else await handle.remove();
    } catch {
      // 单个事件不可用时，其余监听器仍能独立工作。
    }
  });
  return () => {
    if (!subscribed) return;
    subscribed = false;
    for (const handle of handles) void handle.remove().catch(() => {});
  };
}

export function subscribeAndroidBackButton(handler: () => boolean): () => void {
  return subscribeNative((subscribed) => App.addListener('backButton', ({ canGoBack }) => {
    if (!subscribed() || handler()) return;
    if (canGoBack) window.history.back();
    else void App.minimizeApp().catch(() => App.exitApp()).catch(() => {});
  }));
}

export function subscribeAppBackground(handler: () => void): () => void {
  let lastTrigger = -Infinity;
  function trigger() {
    const now = Date.now();
    if (now - lastTrigger < 400) return;
    lastTrigger = now;
    handler();
  }
  return subscribeNative(
    (subscribed) => App.addListener('appStateChange', ({ isActive }) => {
      if (subscribed() && !isActive) trigger();
    }),
    (subscribed) => App.addListener('pause', () => {
      if (subscribed()) trigger();
    }),
  );
}
