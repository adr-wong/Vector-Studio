/**
 * src/host/persistence/indexeddb.test.ts — IndexedDB backend: availability
 * probe, default-backend fallback and failure path (spec 04).
 *
 * jsdom implements NO IndexedDB, so real CRUD + restart survival cannot be
 * exercised here — that gets verified later in a real browser (Playwright).
 * What is unit-testable without a fake IDBFactory: `isIndexedDbAvailable()`
 * returning false without throwing, `createDefaultLibraryBackend()` falling
 * back to the memory backend, and `IndexedDbLibraryBackend` rejecting every
 * method with a descriptive Error when the injected factory cannot open the
 * database.
 */

import { describe, it, expect } from 'vitest';
import {
  IndexedDbLibraryBackend,
  isIndexedDbAvailable,
} from './indexeddb.js';
import {
  createDefaultLibraryBackend,
  MemoryLibraryBackend,
} from './library-storage.js';
import type { LibraryItem } from '../../shared/library.js';

const THUMBNAIL =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E';

function shapeItem(): LibraryItem {
  return {
    id: 'lib_test_1',
    name: 'Badge',
    kind: 'shape',
    createdAt: 1,
    updatedAt: 2,
    thumbnail: THUMBNAIL,
    content: { width: 10, height: 10, elements: [] },
  };
}

/** Minimal factory whose `open` always fails (no full fake IDB required). */
function failingFactory(message: string): IDBFactory {
  return {
    open(): never {
      throw new Error(message);
    },
  } as unknown as IDBFactory;
}

describe('isIndexedDbAvailable', () => {
  it('returns false without throwing in jsdom (no indexedDB present)', () => {
    expect(() => isIndexedDbAvailable()).not.toThrow();
    expect(isIndexedDbAvailable()).toBe(false);
  });
});

describe('createDefaultLibraryBackend', () => {
  it('falls back to MemoryLibraryBackend when IndexedDB is unavailable', async () => {
    const backend = createDefaultLibraryBackend();
    expect(backend).toBeInstanceOf(MemoryLibraryBackend);
    // Still a fully working backend: round-trips an item.
    await backend.put(shapeItem());
    const items = await backend.getAll();
    expect(items).toHaveLength(1);
    expect(items[0].name).toBe('Badge');
  });
});

describe('IndexedDbLibraryBackend failure path', () => {
  it('rejects every method with a descriptive Error when the factory cannot open', async () => {
    const backend = new IndexedDbLibraryBackend(failingFactory('factory boom'));

    await expect(backend.getAll()).rejects.toThrow(
      'IndexedDB open failed: factory boom',
    );
    await expect(backend.put(shapeItem())).rejects.toThrow(
      'IndexedDB open failed: factory boom',
    );
    await expect(backend.delete('lib_missing')).rejects.toThrow(
      'IndexedDB open failed: factory boom',
    );
  });
});
