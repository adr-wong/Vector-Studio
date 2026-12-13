/**
 * host/persistence/storage.ts — LocalStorage adapter.
 *
 * Persists the working document and user settings to LocalStorage. Thin wrapper
 * around localStorage with JSON serialization and graceful degradation when
 * LocalStorage is unavailable (e.g. private mode).
 *
 * Strict TypeScript. No `any`.
 */

import type { Document } from '../../shared/model.js';

/**
 * LocalStorage keys. EXPORTED for the MCP server's file-backed mirror
 * (src/mcp/node-storage.ts) so both media share one literal source of truth —
 * the mirror must write the exact keys the UI reads.
 */
export const DOCUMENT_KEY = 'vector-studio:document';
export const SETTINGS_KEY = 'vector-studio:settings';

/** Active tab of the main area (canvas vs. preview) — UI redesign T1. */
export type MainTab = 'canvas' | 'preview';

/**
 * Active tab of the right dock — UI redesign T1.
 *
 * `layers` (layers & naming T-L2) is additive: the union only widens, so
 * saves written before the layers plan keep loading unchanged (default
 * stays `'attributes'`).
 */
export type DockTab = 'layers' | 'attributes' | 'references' | 'library';

export interface Settings {
  zoom: number;
  panX: number;
  panY: number;
  /** Additive (redesign): absent in pre-redesign saves → default 'canvas'. */
  mainTab?: MainTab;
  /** Additive (redesign): absent in pre-redesign saves → default 'attributes'. */
  dockTab?: DockTab;
  /** Additive (redesign): absent in pre-redesign saves → default true. */
  dockExpanded?: boolean;
}

/** Default settings — exported for the MCP mirror's merge-on-read. */
export const DEFAULT_SETTINGS: Settings = {
  zoom: 1,
  panX: 0,
  panY: 0,
  mainTab: 'canvas',
  dockTab: 'attributes',
  dockExpanded: true,
};

/**
 * Parse a persisted document payload (shared by LocalStorage and the MCP file
 * mirror): `null` when absent, corrupt, or missing the `elements` array — the
 * UI's graceful-degradation contract, never a throw.
 */
export function parseStoredDocument(raw: string | null): Document | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.elements) return null;
    return parsed as Document;
  } catch {
    return null;
  }
}

/** Merge a persisted settings payload over {@link DEFAULT_SETTINGS} (shared with the MCP mirror). */
export function mergeStoredSettings(raw: string | null): Settings {
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** Test whether LocalStorage is available in this environment. */
export function isLocalStorageAvailable(): boolean {
  try {
    const key = '__vs_ls_test__';
    const storage = window.localStorage;
    storage.setItem(key, '1');
    storage.getItem(key);
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** Save a document to LocalStorage. Returns false if storage unavailable. */
export function saveDocument(doc: Document): boolean {
  if (!isLocalStorageAvailable()) return false;
  try {
    window.localStorage.setItem(DOCUMENT_KEY, JSON.stringify(doc));
    return true;
  } catch {
    return false;
  }
}

/** Load the last document from LocalStorage, or null if none / unreadable. */
export function loadDocument(): Document | null {
  if (!isLocalStorageAvailable()) return null;
  return parseStoredDocument(window.localStorage.getItem(DOCUMENT_KEY));
}

/** Save settings to LocalStorage. */
export function saveSettings(settings: Settings): boolean {
  if (!isLocalStorageAvailable()) return false;
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

/** Load settings from LocalStorage. */
export function loadSettings(): Settings {
  if (!isLocalStorageAvailable()) return { ...DEFAULT_SETTINGS };
  return mergeStoredSettings(window.localStorage.getItem(SETTINGS_KEY));
}
