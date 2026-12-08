/**
 * host/persistence/library-storage.ts — Library persistence backends (spec 04).
 *
 * Defines the {@link LibraryBackend} contract that `LibraryStore` persists
 * through, plus the two implementations shipped in Phase 4:
 *
 * - {@link MemoryLibraryBackend} — in-memory `Map`. It is the FALLBACK for
 *   tests, private-mode browsing, and environments without IndexedDB: fully
 *   deterministic (no timers, no async I/O) and every value that crosses its
 *   boundary is deep-cloned with `structuredClone`, so no shared reference
 *   ever escapes into or out of persisted state.
 * - IndexedDB (`./indexeddb.ts`, constructed by
 *   {@link createDefaultLibraryBackend}) — the REAL persistence per the
 *   spec Phase-0 stack decision: one `vector-studio` database with a `library`
 *   object store, durable across browser sessions.
 *
 * `indexeddb.ts` imports ONLY the {@link LibraryBackend} type from this file
 * (type-only import), so the value import below never forms a runtime cycle.
 *
 * Strict TypeScript. No `any`.
 */

import { IndexedDbLibraryBackend, isIndexedDbAvailable } from './indexeddb.js';
import type { LibraryItem } from '../../shared/library.js';

/**
 * Persistence contract the library store writes through.
 *
 * Implementations must not hand out or accept shared references: reads
 * return fresh structures and writes store what they are given.
 */
export interface LibraryBackend {
  /** All persisted items (fresh structures — no shared references). */
  getAll(): Promise<LibraryItem[]>;
  /** Insert or replace the item with the same `id`. */
  put(item: LibraryItem): Promise<void>;
  /** Remove the item; resolving when the id is absent is NOT an error. */
  delete(id: string): Promise<void>;
}

/**
 * In-memory {@link LibraryBackend} backed by a `Map`.
 *
 * Used as the fallback for tests, private-mode browsing, and any environment
 * where IndexedDB is unavailable: deterministic, timer-free, and fully
 * isolated — `getAll()` returns `structuredClone` deep clones and `put()`
 * stores a deep clone, so neither side can mutate the other's data through a
 * shared reference. The constructor `seed` lets tests rebuild the backend
 * over previously persisted data to simulate a process restart.
 */
export class MemoryLibraryBackend implements LibraryBackend {
  private readonly items = new Map<string, LibraryItem>();

  constructor(seed: readonly LibraryItem[] = []) {
    for (const item of seed) {
      this.items.set(item.id, structuredClone(item));
    }
  }

  /** Deep clones of every persisted item (insertion order). */
  async getAll(): Promise<LibraryItem[]> {
    return [...this.items.values()].map((item) => structuredClone(item));
  }

  /** Store a deep clone of `item` under its `id` (insert or replace). */
  async put(item: LibraryItem): Promise<void> {
    this.items.set(item.id, structuredClone(item));
  }

  /** Remove the item; absent ids resolve without error. */
  async delete(id: string): Promise<void> {
    this.items.delete(id);
  }
}

/**
 * Pick the best backend for the current environment: IndexedDB (the real
 * per-spec Phase-0 storage) when available, otherwise a fresh
 * {@link MemoryLibraryBackend} (tests / private mode / unsupported
 * environments).
 */
export function createDefaultLibraryBackend(): LibraryBackend {
  if (isIndexedDbAvailable()) return new IndexedDbLibraryBackend();
  return new MemoryLibraryBackend();
}
