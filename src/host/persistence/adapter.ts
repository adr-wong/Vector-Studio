/**
 * host/persistence/adapter.ts — Unified persistence facade.
 *
 * Combines LocalStorage (document + settings) behind a single interface. Future
 * IndexedDB storage can be added here without changing callers.
 *
 * Strict TypeScript. No `any`.
 */

import type { Document } from '../../shared/model.js';
import type { Settings } from './storage.js';
import {
  isLocalStorageAvailable,
  loadDocument as lsLoadDocument,
  saveDocument as lsSaveDocument,
  loadSettings as lsLoadSettings,
  saveSettings as lsSaveSettings,
} from './storage.js';

export interface PersistenceAdapter {
  /** Whether persistence is available in this environment. */
  isAvailable(): boolean;
  /** Save the working document (autosave). */
  saveDocument(doc: Document): boolean;
  /** Load the last working document, or null. */
  loadDocument(): Document | null;
  /** Save UI settings. */
  saveSettings(settings: Settings): boolean;
  /** Load UI settings. */
  loadSettings(): Settings;
}

export class LocalStorageAdapter implements PersistenceAdapter {
  isAvailable(): boolean {
    return isLocalStorageAvailable();
  }
  saveDocument(doc: Document): boolean {
    return lsSaveDocument(doc);
  }
  loadDocument(): Document | null {
    return lsLoadDocument();
  }
  saveSettings(settings: Settings): boolean {
    return lsSaveSettings(settings);
  }
  loadSettings(): Settings {
    return lsLoadSettings();
  }
}
