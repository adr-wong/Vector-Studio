/**
 * host/persistence/indexeddb.ts — IndexedDB backend for the library (spec 04).
 *
 * Durable per-browser persistence for library items: one database
 * (`vector-studio`, version 1) with a single `library` object store keyed by
 * `id`. The database is opened lazily and the open promise is cached so every
 * CRUD call shares one connection; request/transaction callbacks are
 * promisified and every IDB failure rejects with a descriptive `Error`
 * (never silently swallowed).
 *
 * The `IDBFactory` is injectable (defaults to `globalThis.indexedDB`) so the
 * failure path stays testable in jsdom, which implements no IndexedDB.
 *
 * Imports `LibraryBackend` / `LibraryItem` TYPE-ONLY from this module's
 * siblings — no runtime import of `library-storage.ts`, so no import cycle.
 *
 * Strict TypeScript. No `any`.
 */

import type { LibraryItem } from '../../shared/library.js';
import type { LibraryBackend } from './library-storage.js';

/** Application database name (Phase-0 stack decision: one DB, many stores). */
const DB_NAME = 'vector-studio';

/** Schema version — bump only when the object store layout changes. */
const DB_VERSION = 1;

/** Object store holding {@link LibraryItem} records (keyPath `id`). */
const STORE_NAME = 'library';

/** Render a caught failure as text without asserting `any`. */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Wrap a caught failure into a descriptive `Error` naming the operation. */
function fail(operation: string, error: unknown): Error {
  return new Error(`IndexedDB ${operation}: ${errorText(error)}`);
}

/**
 * Whether IndexedDB is usable in this environment. Safe everywhere: reads
 * `globalThis.indexedDB` (no bare identifier, so no ReferenceError) inside
 * try/catch.
 */
export function isIndexedDbAvailable(): boolean {
  try {
    return typeof globalThis.indexedDB !== 'undefined';
  } catch {
    return false;
  }
}

/**
 * {@link LibraryBackend} over IndexedDB.
 *
 * CRUD semantics: `getAll()` resolves deep-cloned items; `put(item)`
 * resolves only once the readwrite transaction completes; `delete(id)`
 * resolves even when the key is absent. Every failure (open, request,
 * transaction abort) rejects with a descriptive `Error`.
 */
export class IndexedDbLibraryBackend implements LibraryBackend {
  /** Cached lazy open — the first CRUD call opens the DB, later calls reuse it. */
  private dbPromise?: Promise<IDBDatabase>;

  constructor(private readonly factory: IDBFactory = globalThis.indexedDB) {}

  /** All persisted items, deep-cloned. */
  async getAll(): Promise<LibraryItem[]> {
    const items = await this.readRequest<LibraryItem[]>((store) =>
      store.getAll() as IDBRequest<LibraryItem[]>,
    );
    return structuredClone(items);
  }

  /** Insert or replace `item`; resolves when the transaction completes. */
  async put(item: LibraryItem): Promise<void> {
    // Clone up front so a non-cloneable value fails with a descriptive
    // error here rather than deep inside the transaction machinery.
    const stored = structuredClone(item);
    await this.writeTransaction((store) => {
      store.put(stored);
    });
  }

  /** Remove `id`; resolves even when the key is absent. */
  async delete(id: string): Promise<void> {
    await this.writeTransaction((store) => {
      store.delete(id);
    });
  }

  /**
   * Open (once) and cache the database connection. `onupgradeneeded`
   * creates the `library` store on first run; any open failure rejects with
   * a descriptive `Error`.
   */
  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise === undefined) {
      this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        let request: IDBOpenDBRequest;
        try {
          request = this.factory.open(DB_NAME, DB_VERSION);
        } catch (error) {
          reject(fail('open failed', error));
          return;
        }
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () =>
          reject(fail('open failed', request.error ?? 'unknown error'));
        request.onblocked = () =>
          reject(
            new Error(
              `IndexedDB open blocked: database "${DB_NAME}" is locked by another connection`,
            ),
          );
      });
    }
    return this.dbPromise;
  }

  /** Run a read-only request in a fresh transaction; resolve with its result. */
  private async readRequest<T>(
    body: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const db = await this.openDb();
    return new Promise<T>((resolve, reject) => {
      let tx: IDBTransaction;
      let req: IDBRequest<T>;
      try {
        tx = db.transaction(STORE_NAME, 'readonly');
        req = body(tx.objectStore(STORE_NAME));
      } catch (error) {
        reject(fail('request failed', error));
        return;
      }
      req.onsuccess = () => resolve(req.result);
      req.onerror = () =>
        reject(fail('request failed', req.error ?? 'unknown error'));
      tx.onabort = () =>
        reject(fail('transaction aborted', tx.error ?? 'unknown error'));
    });
  }

  /** Run `body` in a readwrite transaction; resolve only when it completes. */
  private async writeTransaction(
    body: (store: IDBObjectStore) => void,
  ): Promise<void> {
    const db = await this.openDb();
    return new Promise<void>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(STORE_NAME, 'readwrite');
        body(tx.objectStore(STORE_NAME));
      } catch (error) {
        reject(fail('transaction failed', error));
        return;
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(fail('transaction failed', tx.error ?? 'unknown error'));
      tx.onabort = () =>
        reject(fail('transaction aborted', tx.error ?? 'unknown error'));
    });
  }
}
