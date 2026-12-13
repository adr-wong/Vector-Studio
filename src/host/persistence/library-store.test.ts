/**
 * src/host/persistence/library-store.test.ts — LibraryStore unit tests (spec 04).
 *
 * Covers the spec-04 store contract: add/search/rename/duplicate/remove,
 * the ticket-025 content overwrite, export/import envelope round-trips and
 * conflict resolution, restart survival over a JSON serialization boundary,
 * and the 'change' notification.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { LibraryStore } from './library-store.js';
import type { LibraryChangeDetail } from './library-store.js';
import { MemoryLibraryBackend } from './library-storage.js';
import { LIBRARY_FILE_FORMAT, LIBRARY_FILE_VERSION } from '../../shared/library.js';
import type { LibraryFile, LibraryItem } from '../../shared/library.js';
import type { Animation, Document, Element } from '../../shared/model.js';

const THUMBNAIL = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E';

function documentContent(): Document {
  return {
    id: 'doc-x',
    width: 800,
    height: 600,
    elements: [
      {
        id: 'e1',
        type: 'rect',
        visible: true,
        locked: false,
        zIndex: 0,
        properties: { x: 10, y: 20, width: 50, height: 40, fill: '#4f46e5' },
      },
    ],
    referenceImages: [],
    metadata: { title: 'Poster', created: 1, modified: 2 },
  };
}

function shapeContent(): { width: number; height: number; elements: Element[] } {
  return {
    width: 120,
    height: 80,
    elements: [
      {
        id: 's1',
        type: 'rect',
        visible: true,
        locked: false,
        zIndex: 0,
        properties: { x: 0, y: 0, width: 120, height: 80, fill: '#4f46e5' },
      },
    ],
  };
}

function animationContent(): { animations: Animation[] } {
  return {
    animations: [
      {
        id: 'a1',
        type: 'rotate',
        from: 0,
        to: 360,
        timing: { durationMs: 800, delayMs: 0, repeat: 1, easing: 'linear' },
      },
    ],
  };
}

/** Hand-built item for assembly into import envelopes. */
function shapeItem(id: string, name: string): LibraryItem {
  return {
    id,
    name,
    kind: 'shape',
    createdAt: 1000,
    updatedAt: 2000,
    thumbnail: THUMBNAIL,
    content: shapeContent(),
  };
}

/** Hand-built (but schema-valid) import envelope. */
function envelope(items: LibraryItem[]): LibraryFile {
  return {
    format: LIBRARY_FILE_FORMAT,
    version: LIBRARY_FILE_VERSION,
    exportedAt: 3456,
    items,
  };
}

async function makeStore(
  seed: readonly LibraryItem[] = [],
): Promise<{ store: LibraryStore; backend: MemoryLibraryBackend }> {
  const backend = new MemoryLibraryBackend(seed);
  const store = new LibraryStore(backend);
  await store.init();
  return { store, backend };
}

/** Subscribe to 'change'; each event pushes its `detail.items` batch. */
function watchChanges(store: LibraryStore): {
  batches: LibraryItem[][];
  stop: () => void;
} {
  const batches: LibraryItem[][] = [];
  const handler = (evt: Event): void => {
    batches.push((evt as CustomEvent<LibraryChangeDetail>).detail.items);
  };
  store.addEventListener('change', handler);
  return { batches, stop: () => store.removeEventListener('change', handler) };
}

/** Backend whose `put` throws on the Nth call (1-based) — partial-import tests. */
class FailingPutBackend extends MemoryLibraryBackend {
  private puts = 0;

  constructor(private readonly failOnCall: number) {
    super();
  }

  override async put(item: LibraryItem): Promise<void> {
    this.puts += 1;
    if (this.puts === this.failOnCall) {
      throw new Error('simulated write failure');
    }
    await super.put(item);
  }
}

/** Identity of an item ignoring its id (import assigns fresh ids). */
function withoutId(item: LibraryItem): Record<string, unknown> {
  return {
    name: item.name,
    kind: item.kind,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    thumbnail: item.thumbnail,
    content: item.content,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('LibraryStore add', () => {
  it('stores a trimmed item with generated id, timestamps and kind; count() reflects it', async () => {
    const { store } = await makeStore();
    expect(store.count()).toBe(0);

    const shape = await store.add({
      kind: 'shape',
      name: '  Badge  ',
      content: shapeContent(),
      thumbnail: THUMBNAIL,
    });
    expect(shape.id).toMatch(/^lib_/);
    expect(shape.name).toBe('Badge');
    expect(shape.kind).toBe('shape');
    expect(shape.createdAt).toBeGreaterThan(0);
    expect(shape.updatedAt).toBe(shape.createdAt);
    expect(shape.thumbnail).toBe(THUMBNAIL);

    const doc = await store.add({
      kind: 'document',
      name: 'Poster',
      content: documentContent(),
      thumbnail: THUMBNAIL,
    });
    expect(doc.kind).toBe('document');

    // Empty name falls back to 'Untitled'.
    const untitled = await store.add({
      kind: 'animation-preset',
      name: '   ',
      content: animationContent(),
      thumbnail: THUMBNAIL,
    });
    expect(untitled.name).toBe('Untitled');

    expect(store.count()).toBe(3);
    expect(store.count('shape')).toBe(1);
    expect(store.count('document')).toBe(1);
    expect(store.count('animation-preset')).toBe(1);
    expect(store.list()).toHaveLength(3);
    expect(store.list('shape')).toHaveLength(1);
    expect(store.get(shape.id)).toBe(shape);
    expect(store.list().map((i) => i.name)).toContain('Badge');
  });

  it('deep-clones content so later caller mutations cannot reach the store', async () => {
    const { store } = await makeStore();
    const content = shapeContent();
    const item = await store.add({
      kind: 'shape',
      name: 'Badge',
      content,
      thumbnail: THUMBNAIL,
    });

    // Mutate the CALLER's object after the add.
    content.width = 9999;
    content.elements[0].properties.fill = '#ff0000';
    content.elements.push({
      id: 'intruder',
      type: 'ellipse',
      visible: true,
      locked: false,
      zIndex: 1,
      properties: { cx: 5, cy: 5 },
    });

    const stored = store.get(item.id);
    if (stored?.kind !== 'shape') throw new Error('expected shape item');
    expect(stored.content).toEqual(shapeContent());
    expect(stored.content.width).toBe(120);
    expect(stored.content.elements).toHaveLength(1);
    expect(stored.content.elements[0].properties.fill).toBe('#4f46e5');
  });
});

describe('LibraryStore search', () => {
  it('matches case-insensitively, supports empty queries and kind filters, and finds a renamed item under its NEW name', async () => {
    const { store } = await makeStore();
    await store.add({
      kind: 'document',
      name: 'Summer Poster',
      content: documentContent(),
      thumbnail: THUMBNAIL,
    });
    await store.add({
      kind: 'shape',
      name: 'poster badge',
      content: shapeContent(),
      thumbnail: THUMBNAIL,
    });
    await store.add({
      kind: 'animation-preset',
      name: 'Fade Loop',
      content: animationContent(),
      thumbnail: THUMBNAIL,
    });

    // Case-insensitive substring.
    expect(store.search('POSTER')).toHaveLength(2);
    expect(store.search('poster')).toHaveLength(2);
    // Kind filter combined with the query.
    expect(store.search('poster', 'shape').map((i) => i.name)).toEqual(['poster badge']);
    expect(store.search('poster', 'document').map((i) => i.name)).toEqual(['Summer Poster']);
    // Whitespace-trimmed / empty query returns everything of the kind.
    expect(store.search('   ')).toHaveLength(3);
    expect(store.search('', 'shape')).toHaveLength(1);
    expect(store.search('zzz')).toHaveLength(0);

    // Spec: "The new name is stored and used in search".
    const target = store.search('summer')[0];
    await store.rename(target.id, 'Winter Poster');
    expect(store.search('winter')).toHaveLength(1);
    expect(store.search('summer')).toHaveLength(0);
    expect(store.get(target.id)?.name).toBe('Winter Poster');
  });
});

describe('LibraryStore rename', () => {
  it('updates name and updatedAt, returns null for unknown ids, defaults empty names to Untitled, and does NOT auto-suffix colliding names', async () => {
    const { store } = await makeStore();
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1000);
    const alpha = await store.add({
      kind: 'shape',
      name: 'Alpha',
      content: shapeContent(),
      thumbnail: THUMBNAIL,
    });
    const beta = await store.add({
      kind: 'shape',
      name: 'Beta',
      content: shapeContent(),
      thumbnail: THUMBNAIL,
    });

    nowSpy.mockReturnValue(5000);
    const renamed = await store.rename(alpha.id, '  Gamma  ');
    nowSpy.mockRestore();

    expect(renamed).not.toBeNull();
    expect(renamed!.name).toBe('Gamma');
    expect(renamed!.updatedAt).toBe(5000);
    expect(renamed!.createdAt).toBe(1000);
    expect(store.get(alpha.id)?.name).toBe('Gamma');
    expect(store.count()).toBe(2);

    // Unknown id → null.
    expect(await store.rename('lib_missing', 'Nope')).toBeNull();

    // Empty name → 'Untitled'.
    const untitled = await store.rename(beta.id, '   ');
    expect(untitled?.name).toBe('Untitled');

    // Documented behavior: manual rename does NOT auto-suffix a collision —
    // duplicate/import are the suffixing paths, rename respects intent.
    const delta = await store.add({
      kind: 'shape',
      name: 'Delta',
      content: shapeContent(),
      thumbnail: THUMBNAIL,
    });
    const clash = await store.rename(delta.id, 'Gamma');
    expect(clash?.name).toBe('Gamma');
    expect(store.list().filter((i) => i.name === 'Gamma')).toHaveLength(2);
    expect(store.list().some((i) => i.name === 'Gamma (2)')).toBe(false);
  });
});

describe('LibraryStore duplicate', () => {
  it('creates a new id with a " (2)" suffix and content that is deep-independent of the original', async () => {
    const { store } = await makeStore();
    const source = await store.add({
      kind: 'shape',
      name: 'Logo',
      content: shapeContent(),
      thumbnail: THUMBNAIL,
    });
    const snapshot = JSON.stringify(store.get(source.id)?.content);

    const copy = await store.duplicate(source.id);
    if (copy === null) throw new Error('expected a duplicate');
    expect(copy.id).not.toBe(source.id);
    expect(copy.name).toBe('Logo (2)');
    expect(copy.createdAt).toBeGreaterThan(0);
    expect(copy.updatedAt).toBe(copy.createdAt);
    expect(store.count()).toBe(2);

    // Mutate the duplicate DEEPLY (push + property change + resize).
    if (copy.kind !== 'shape') throw new Error('expected shape duplicate');
    copy.content.width = 1;
    copy.content.elements[0].properties.fill = '#000000';
    copy.content.elements.push({
      id: 'extra',
      type: 'ellipse',
      visible: true,
      locked: false,
      zIndex: 5,
      properties: { cx: 1, cy: 1 },
    });

    // The original's content is byte-identical to the pre-duplicate snapshot.
    const original = store.get(source.id);
    expect(JSON.stringify(original?.content)).toBe(snapshot);
    expect(original?.name).toBe('Logo');
    if (original?.kind !== 'shape') throw new Error('expected shape item');
    expect(original.content.width).toBe(120);
    expect(original.content.elements).toHaveLength(1);
    expect(original.content.elements[0].properties.fill).toBe('#4f46e5');

    // Unknown id → null.
    expect(await store.duplicate('lib_missing')).toBeNull();
  });
});

describe('LibraryStore remove', () => {
  it('drops the item from list() and count(), returns false for unknown ids, and dispatches change on success only', async () => {
    const { store } = await makeStore();
    const item = await store.add({
      kind: 'document',
      name: 'Poster',
      content: documentContent(),
      thumbnail: THUMBNAIL,
    });
    const { batches, stop } = watchChanges(store);

    expect(await store.remove(item.id)).toBe(true);
    expect(store.get(item.id)).toBeUndefined();
    expect(store.count()).toBe(0);
    expect(store.list()).toHaveLength(0);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(0);

    // Unknown id → false, no second event.
    expect(await store.remove(item.id)).toBe(false);
    expect(batches).toHaveLength(1);
    stop();
  });
});

describe('LibraryStore updateContent', () => {
  it('overwrites content and thumbnail in place (id/name/kind/createdAt kept, updatedAt bumped), deep-clones, fires change, and returns null for unknown ids', async () => {
    const { store, backend } = await makeStore();
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1000);
    const item = await store.add({
      kind: 'document',
      name: 'Poster',
      content: documentContent(),
      thumbnail: THUMBNAIL,
    });
    const { batches, stop } = watchChanges(store);

    const NEW_THUMBNAIL =
      'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22%3E%3Cpath d=%22M0 0%22/%3E%3C/svg%3E';
    const newContent = documentContent();
    newContent.metadata.title = 'Poster v2';
    nowSpy.mockReturnValue(9000);
    const updated = await store.updateContent(item.id, {
      content: newContent,
      thumbnail: NEW_THUMBNAIL,
    });
    nowSpy.mockRestore();

    // Identity kept, content/thumbnail/timestamp replaced.
    expect(updated).not.toBeNull();
    expect(updated!.id).toBe(item.id);
    expect(updated!.name).toBe('Poster');
    expect(updated!.kind).toBe('document');
    expect(updated!.createdAt).toBe(1000);
    expect(updated!.updatedAt).toBe(9000);
    expect(updated!.thumbnail).toBe(NEW_THUMBNAIL);
    expect(store.count()).toBe(1);

    // The overwrite reached the cache AND the backend (restart survival).
    const stored = store.get(item.id);
    if (stored?.kind !== 'document') throw new Error('expected a document item');
    expect(stored.thumbnail).toBe(NEW_THUMBNAIL);
    expect(stored.content.metadata.title).toBe('Poster v2');
    const reloaded = await backend.getAll();
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0].thumbnail).toBe(NEW_THUMBNAIL);

    // ONE change event with the full listing.
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(1);

    // Deep clone: mutating the caller's content never reaches the store.
    newContent.metadata.title = 'Mutated';
    const afterMutation = store.get(item.id);
    if (afterMutation?.kind !== 'document') throw new Error('expected a document item');
    expect(afterMutation.content.metadata.title).toBe('Poster v2');

    // Unknown id → null, no persistence, no event.
    expect(
      await store.updateContent('lib_missing', {
        content: documentContent(),
        thumbnail: THUMBNAIL,
      }),
    ).toBeNull();
    expect(batches).toHaveLength(1);
    stop();
  });
});

describe('LibraryStore persistence across restart', () => {
  it('survives a restart over a JSON serialization boundary with identical names, kinds, thumbnails and content', async () => {
    const { store: storeA, backend: backendA } = await makeStore();
    const doc = await storeA.add({
      kind: 'document',
      name: 'Poster',
      content: documentContent(),
      thumbnail: THUMBNAIL,
    });
    const shape = await storeA.add({
      kind: 'shape',
      name: 'Badge',
      content: shapeContent(),
      thumbnail: THUMBNAIL,
    });
    const anim = await storeA.add({
      kind: 'animation-preset',
      name: 'Spin',
      content: animationContent(),
      thumbnail: THUMBNAIL,
    });
    expect(storeA.count()).toBe(3);

    // Serialization boundary: whatever the backend hands back goes through
    // JSON (what a file write / IndexedDB round-trip does).
    const roundTripped: unknown = JSON.parse(JSON.stringify(await backendA.getAll()));
    expect(Array.isArray(roundTripped)).toBe(true);
    const storeB = new LibraryStore(new MemoryLibraryBackend(roundTripped as LibraryItem[]));
    await storeB.init();

    expect(storeB.count()).toBe(3);
    expect(storeB.count('document')).toBe(1);
    expect(storeB.count('shape')).toBe(1);
    expect(storeB.count('animation-preset')).toBe(1);

    const restoredDoc = storeB.get(doc.id);
    expect(restoredDoc).toBeDefined();
    expect(restoredDoc?.name).toBe('Poster');
    expect(restoredDoc?.kind).toBe('document');
    expect(restoredDoc?.thumbnail).toBe(THUMBNAIL);
    expect(restoredDoc?.content).toEqual(doc.content);

    const restoredShape = storeB.get(shape.id);
    expect(restoredShape?.name).toBe('Badge');
    expect(restoredShape?.kind).toBe('shape');
    expect(restoredShape?.thumbnail).toBe(THUMBNAIL);
    expect(restoredShape?.content).toEqual(shape.content);

    const restoredAnim = storeB.get(anim.id);
    expect(restoredAnim?.name).toBe('Spin');
    expect(restoredAnim?.kind).toBe('animation-preset');
    expect(restoredAnim?.thumbnail).toBe(THUMBNAIL);
    expect(restoredAnim?.content).toEqual(anim.content);

    // Every restored item is plain-JSON serializable (spec-04 evidence).
    for (const item of storeB.list()) {
      const json = JSON.stringify(item);
      expect(JSON.parse(json)).toEqual(item);
    }
  });
});

describe('LibraryStore exportItems', () => {
  it('builds a valid envelope, exports only requested ids in given order, and returns deep clones', async () => {
    const { store } = await makeStore();
    const one = await store.add({
      kind: 'document',
      name: 'One',
      content: documentContent(),
      thumbnail: THUMBNAIL,
    });
    await store.add({
      kind: 'shape',
      name: 'Two',
      content: shapeContent(),
      thumbnail: THUMBNAIL,
    });
    const three = await store.add({
      kind: 'animation-preset',
      name: 'Three',
      content: animationContent(),
      thumbnail: THUMBNAIL,
    });

    const all = await store.exportItems();
    expect(all.format).toBe(LIBRARY_FILE_FORMAT);
    expect(all.version).toBe(LIBRARY_FILE_VERSION);
    expect(all.exportedAt).toBeGreaterThan(0);
    expect(all.items).toHaveLength(3);

    // Subset: only the requested ids, in the GIVEN order, unknown ignored.
    const subset = await store.exportItems([three.id, one.id, 'lib_missing']);
    expect(subset.items.map((i) => i.name)).toEqual(['Three', 'One']);

    // Exported items are clones: mutating the export leaves the store intact.
    const exportedDoc = subset.items[1];
    if (exportedDoc.kind !== 'document') throw new Error('expected document');
    exportedDoc.name = 'Tampered';
    exportedDoc.content.width = 4242;
    exportedDoc.content.elements.pop();

    const storedDoc = store.get(one.id);
    if (storedDoc?.kind !== 'document') throw new Error('expected document');
    expect(storedDoc.name).toBe('One');
    expect(storedDoc.content.width).toBe(800);
    expect(storedDoc.content.elements).toHaveLength(1);
    expect(store.count()).toBe(3);
  });
});

describe('LibraryStore importFile', () => {
  it('round-trips an export into an empty store with identical items and renamed: 0 (backup scenario)', async () => {
    const { store: source } = await makeStore();
    await source.add({
      kind: 'document',
      name: 'Poster',
      content: documentContent(),
      thumbnail: THUMBNAIL,
    });
    await source.add({
      kind: 'shape',
      name: 'Badge',
      content: shapeContent(),
      thumbnail: THUMBNAIL,
    });
    await source.add({
      kind: 'animation-preset',
      name: 'Spin',
      content: animationContent(),
      thumbnail: THUMBNAIL,
    });
    const file: unknown = JSON.parse(JSON.stringify(await source.exportItems()));

    const { store: target } = await makeStore();
    const result = await target.importFile(file);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.renamed).toBe(0);
    expect(result.imported).toHaveLength(3);

    expect(target.count()).toBe(3);
    expect(target.list().map(withoutId)).toEqual(source.list().map(withoutId));
    expect(target.search('Badge')).toHaveLength(1);
    expect(target.search('Spin')[0]?.kind).toBe('animation-preset');
  });

  it('suffixes an incoming name that collides with an existing item (renamed: 1)', async () => {
    const { store } = await makeStore();
    await store.add({
      kind: 'shape',
      name: 'Logo',
      content: shapeContent(),
      thumbnail: THUMBNAIL,
    });

    const result = await store.importFile(envelope([shapeItem('in-1', 'Logo')]));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.renamed).toBe(1);
    expect(store.count()).toBe(2);
    expect(store.search('Logo (2)')).toHaveLength(1);
    expect(store.list().some((i) => i.name === 'Logo')).toBe(true);
  });

  it('suffixes duplicates WITHIN the incoming file too (X and X (2))', async () => {
    const { store } = await makeStore();
    const result = await store.importFile(
      envelope([shapeItem('in-1', 'X'), shapeItem('in-2', 'X')]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.renamed).toBe(1);
    expect(store.count()).toBe(2);
    expect(
      store
        .list()
        .map((i) => i.name)
        .sort(),
    ).toEqual(['X', 'X (2)']);
    // Fresh ids: incoming ids are never reused.
    expect(store.list().every((i) => i.id.startsWith('lib_'))).toBe(true);
  });

  it('rejects invalid input with a non-empty error and leaves the store unchanged', async () => {
    const { store } = await makeStore();
    const keeper = await store.add({
      kind: 'shape',
      name: 'Keeper',
      content: shapeContent(),
      thumbnail: THUMBNAIL,
    });
    const before = store.list().map((i) => i.name);

    const wrongFormat = await store.importFile({
      format: 'something-else',
      version: LIBRARY_FILE_VERSION,
      exportedAt: 1,
      items: [],
    });
    expect(wrongFormat.ok).toBe(false);
    if (wrongFormat.ok) throw new Error('expected failure');
    expect(wrongFormat.error.length).toBeGreaterThan(0);

    const notAnObject = await store.importFile('vector-studio-library');
    expect(notAnObject.ok).toBe(false);
    if (notAnObject.ok) throw new Error('expected failure');
    expect(notAnObject.error.length).toBeGreaterThan(0);

    // Hand-rolled bad item: kind outside the known set. Built as `unknown`
    // on purpose — the validator is what must reject it at runtime.
    const brokenFile: unknown = {
      format: LIBRARY_FILE_FORMAT,
      version: LIBRARY_FILE_VERSION,
      exportedAt: 3456,
      items: [{ ...shapeItem('in-1', 'Broken'), kind: 'component' }],
    };
    const badItem = await store.importFile(brokenFile);
    expect(badItem.ok).toBe(false);
    if (badItem.ok) throw new Error('expected failure');
    expect(badItem.error.length).toBeGreaterThan(0);

    expect(store.count()).toBe(1);
    expect(store.get(keeper.id)?.name).toBe('Keeper');
    expect(store.list().map((i) => i.name)).toEqual(before);
  });

  it('keeps cache and storage aligned when a mid-loop put fails, reporting partial counts', async () => {
    const backend = new FailingPutBackend(2);
    const store = new LibraryStore(backend);
    await store.init();
    const { batches, stop } = watchChanges(store);

    const result = await store.importFile(
      envelope([shapeItem('in-1', 'First'), shapeItem('in-2', 'Second')]),
    );

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    // The message names both counts and the underlying cause.
    expect(result.error).toContain('1 of 2');
    expect(result.error).toContain('simulated write failure');

    // First item: persisted AND cached (never diverged); second: neither.
    expect(store.count()).toBe(1);
    expect(store.list().map((i) => i.name)).toEqual(['First']);
    expect((await backend.getAll()).map((i) => i.name)).toEqual(['First']);

    // The partial state is announced with ONE change event.
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(1);
    expect(batches[0][0].name).toBe('First');
    stop();
  });
});

describe('LibraryStore change events', () => {
  it("dispatches 'change' with detail.items on add/rename/duplicate/remove/import and supports unsubscribe", async () => {
    const { store } = await makeStore();
    const { batches, stop } = watchChanges(store);

    const alpha = await store.add({
      kind: 'shape',
      name: 'Alpha',
      content: shapeContent(),
      thumbnail: THUMBNAIL,
    }); // 1
    await store.rename(alpha.id, 'Beta'); // 2
    await store.duplicate(alpha.id); // 3
    await store.exportItems(); // read-only: no event
    expect(batches).toHaveLength(3);

    const gamma = await store.add({
      kind: 'document',
      name: 'Gamma',
      content: documentContent(),
      thumbnail: THUMBNAIL,
    }); // 4
    await store.remove(gamma.id); // 5
    expect(batches).toHaveLength(5);

    const imported = await store.importFile(envelope([shapeItem('in-1', 'Imported')])); // 6 — ONE event for the whole file
    expect(imported.ok).toBe(true);
    expect(batches).toHaveLength(6);

    // Every batch carries the listing at dispatch time.
    for (const batch of batches) expect(Array.isArray(batch)).toBe(true);
    expect(batches[0]).toHaveLength(1);
    expect(batches[5]).toHaveLength(store.count());
    expect(batches[5].some((i) => i.name === 'Imported')).toBe(true);

    // Unsubscribe stops the notifications.
    stop();
    await store.add({
      kind: 'shape',
      name: 'Delta',
      content: shapeContent(),
      thumbnail: THUMBNAIL,
    });
    expect(batches).toHaveLength(6);
    expect(store.count()).toBe(4);
  });
});

describe('LibraryStore list ordering', () => {
  it('orders by updatedAt desc — the item updated later comes first', async () => {
    const { store } = await makeStore();
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1000);
    await store.add({
      kind: 'shape',
      name: 'First',
      content: shapeContent(),
      thumbnail: THUMBNAIL,
    });
    nowSpy.mockReturnValue(2000);
    await store.add({
      kind: 'shape',
      name: 'Second',
      content: shapeContent(),
      thumbnail: THUMBNAIL,
    });
    nowSpy.mockReturnValue(3000);
    await store.add({
      kind: 'shape',
      name: 'Third',
      content: shapeContent(),
      thumbnail: THUMBNAIL,
    });
    nowSpy.mockRestore();

    expect(store.list().map((i) => i.name)).toEqual(['Third', 'Second', 'First']);

    // A rename bumps updatedAt (real time ≫ the seeded 1000..3000 stamps),
    // moving the item to the front.
    const first = store.search('First')[0];
    await store.rename(first.id, 'First Renamed');
    expect(store.list()[0].name).toBe('First Renamed');
  });
});
