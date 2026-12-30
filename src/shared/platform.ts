import type { FolioApi } from './ipc';

export type RuntimeKind = 'electron' | 'capacitor' | 'web';

export interface PlatformAdapter extends FolioApi {
  readonly runtime: RuntimeKind;
}

export function isCapacitorNativeRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  try {
    return typeof cap?.isNativePlatform === 'function' && cap.isNativePlatform();
  } catch {
    return false;
  }
}

export function detectRuntime(): RuntimeKind {
  if (typeof window !== 'undefined' && window.folio) return 'electron';
  if (isCapacitorNativeRuntime()) return 'capacitor';
  return 'web';
}
