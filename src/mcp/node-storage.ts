/**
 * mcp/node-storage.ts — file-backed persistence for the headless MCP session.
 *
 * Decision D2 (plan/phase-06-work-breakdown.md): the UI stores the working
 * document/settings in browser LocalStorage and the library in IndexedDB; a
 * Node server cannot reach either medium, so the MCP server persists the SAME
 * data through the SAME interfaces (`PersistenceAdapter`, `LibraryBackend`)
 * in files — schema-identical and key-identical, therefore interchangeable:
 *
 * - `state.json`   → `{ "vector-studio:document": Document, "vector-studio:settings": Settings }`
 *                    (the exact keys/values `host/persistence/storage.ts`
 *                    writes; parsing/merging reuse its exported helpers).
 * - `library.json` → `LibraryItem[]` (the exact structures
 *                    `IndexedDbLibraryBackend` stores in the `library` store).
 *
 * Data dir: `VECTOR_STUDIO_DATA_DIR` (env) or `~/.vector-studio`.
 *
 * Failure policy (mirrors the UI): a corrupt `state.json` degrades to "no
 * stored state" (LocalStorage's contract); a corrupt `library.json` THROWS
 * with a clear message instead of silently discarding the user's library.
 *
 * Strict TypeScript. No `any`.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import type { Document } from '../shared/model.js';
import type { LibraryItem } from '../shared/library.js';
import type { PersistenceAdapter } from '../host/persistence/adapter.js';
import type { LibraryBackend } from '../host/persistence/library-storage.js';
import {
  DOCUMENT_KEY,
  SETTINGS_KEY,
  mergeStoredSettings,
  parseStoredDocument,
} from '../host/persistence/storage.js';
import type { Settings } from '../host/persistence/storage.js';

/** State file name inside the data dir (LocalStorage mirror). */
const STATE_FILE = 'state.json';
/** Library file name inside the data dir (IndexedDB mirror). */
const LIBRARY_FILE = 'library.json';

/** Resolve the MCP data directory: `VECTOR_STUDIO_DATA_DIR` or `~/.vector-studio`. */
export function defaultDataDir(): string {
  const fromEnv = process.env.VECTOR_STUDIO_DATA_DIR;
  if (fromEnv !== undefined && fromEnv.trim() !== '') return fromEnv;
  return join(homedir(), '.vector-studio');
}

/** In-memory shape of `state.json`: LocalStorage key → stored value. */
type StateFile = Record<string, unknown>;

/**
 * `PersistenceAdapter` over `state.json`.
 *
 * Reads are lazy (every call re-reads the file) so a second process sharing
 * the data dir sees fresh state; writes are read-modify-write of ONE key and
 * atomic (`tmp` + `rename`), so a crash never leaves a half-written file.
 */
export class FileStateStore implements PersistenceAdapter {
  private readonly filePath: string;

  constructor(dataDir: string = defaultDataDir()) {
    this.filePath = join(dataDir, STATE_FILE);
  }

  /** Absolute path of the state file (evidence/tests). */
  get path(): string {
    return this.filePath;
  }

  /** The file layer is always available; I/O errors surface as `false` writes. */
  isAvailable(): boolean {
    return true;
  }

  /** Persist the working document under the UI's `vector-studio:document` key. */
  saveDocument(doc: Document): boolean {
    return this.writeKey(DOCUMENT_KEY, doc);
  }

  /** Last working document, or `null` when absent/corrupt (UI contract). */
  loadDocument(): Document | null {
    return parseStoredDocument(this.readString(DOCUMENT_KEY));
  }

  /** Persist UI settings under `vector-studio:settings`. */
  saveSettings(settings: Settings): boolean {
    return this.writeKey(SETTINGS_KEY, settings);
  }

  /** Stored settings merged over the defaults (UI contract). */
  loadSettings(): Settings {
    return mergeStoredSettings(this.readString(SETTINGS_KEY));
  }

  /**
   * Raw payload for a key in the shape `parseStoredDocument` /
   * `mergeStoredSettings` expect: a JSON text. Values are normally stored as
   * objects (human-readable file); a hand-written string value passes through
   * unchanged. Absent/null ⇒ `null`.
   */
  private readString(key: string): string | null {
    const value = this.readAll()[key];
    if (value === undefined || value === null) return null;
    if (typeof value === 'string') return value;
    return JSON.stringify(value);
  }

  /** Whole state file; absent/corrupt ⇒ `{}` (LocalStorage-style degradation). */
  private readAll(): StateFile {
    if (!existsSync(this.filePath)) return {};
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.filePath, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      return parsed as StateFile;
    } catch {
      return {};
    }
  }

  /** Set one key atomically. Returns false on any I/O failure (adapter contract). */
  private writeKey(key: string, value: unknown): boolean {
    try {
      const state = this.readAll();
      state[key] = value;
      const dir = join(this.filePath, '..');
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      const tmp = `${this.filePath}.${process.pid}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
      renameSync(tmp, this.filePath);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * In-memory {@link PersistenceAdapter} — the test/determinism counterpart of
 * `MemoryLibraryBackend` (host/persistence/library-storage.ts): no files, no
 * timers, so tool tests can assert exactly what was persisted.
 */
export class MemoryStateStore implements PersistenceAdapter {
  private document: Document | null = null;
  private settings: Settings | null = null;

  isAvailable(): boolean {
    return true;
  }

  saveDocument(doc: Document): boolean {
    this.document = structuredClone(doc);
    return true;
  }

  loadDocument(): Document | null {
    return this.document === null ? null : structuredClone(this.document);
  }

  saveSettings(settings: Settings): boolean {
    this.settings = structuredClone(settings);
    return true;
  }

  loadSettings(): Settings {
    return this.settings === null ? mergeStoredSettings(null) : structuredClone(this.settings);
  }
}

/**
 * `LibraryBackend` over `library.json` — the same `LibraryItem[]` structures
 * the IndexedDB backend persists, so the file can be inspected/diffed and the
 * items round-trip through the existing library export/import format.
 *
 * Reads load the file fresh (a sibling process's writes are visible); each
 * mutation is a read-modify-write + atomic rename. A corrupt file THROWS:
 * silently starting empty would destroy the user's library on the next save.
 */
export class FileLibraryBackend implements LibraryBackend {
  private readonly filePath: string;

  constructor(dataDir: string = defaultDataDir()) {
    this.filePath = join(dataDir, LIBRARY_FILE);
  }

  /** Absolute path of the library file (evidence/tests). */
  get path(): string {
    return this.filePath;
  }

  /** All persisted items (fresh deep copies). */
  async getAll(): Promise<LibraryItem[]> {
    return this.readItems();
  }

  /** Insert or replace the item with the same `id`. */
  async put(item: LibraryItem): Promise<void> {
    const items = this.readItems();
    const index = items.findIndex((existing) => existing.id === item.id);
    if (index >= 0) items[index] = structuredClone(item);
    else items.push(structuredClone(item));
    this.writeItems(items);
  }

  /** Remove the item; an absent id is not an error. */
  async delete(id: string): Promise<void> {
    const items = this.readItems();
    const next = items.filter((item) => item.id !== id);
    if (next.length !== items.length) this.writeItems(next);
  }

  /** Parsed `library.json`, or `[]` when the file does not exist yet. */
  private readItems(): LibraryItem[] {
    if (!existsSync(this.filePath)) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.filePath, 'utf8'));
    } catch (err) {
      throw new Error(
        `Library file is corrupt and was NOT overwritten: ${this.filePath} (${err instanceof Error ? err.message : String(err)}). ` +
          'Fix or remove the file to continue.',
      );
    }
    if (!Array.isArray(parsed)) {
      throw new Error(
        `Library file has an unexpected shape (expected a JSON array): ${this.filePath}. Fix or remove the file to continue.`,
      );
    }
    return parsed as LibraryItem[];
  }

  /** Atomic write of the whole item list. */
  private writeItems(items: LibraryItem[]): void {
    const dir = join(this.filePath, '..');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(items, null, 2)}\n`, 'utf8');
    renameSync(tmp, this.filePath);
  }
}
