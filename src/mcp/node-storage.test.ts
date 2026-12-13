/**
 * Tests for the file-backed persistence the MCP session uses (spec 05:
 * "reflected in the same storage the UI uses" — same keys, same schemas).
 *
 * Strict TypeScript. No `any`.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Document } from '../shared/model.js';
import type { LibraryItem } from '../shared/library.js';
import { DOCUMENT_KEY, SETTINGS_KEY } from '../host/persistence/storage.js';
import {
  FileLibraryBackend,
  FileStateStore,
  MemoryStateStore,
  defaultDataDir,
} from './node-storage.js';

let dataDir = '';

function makeDoc(id: string): Document {
  return {
    id,
    width: 640,
    height: 480,
    elements: [],
    referenceImages: [],
    metadata: { title: 'T', created: 1, modified: 2 },
  };
}

function makeItem(id: string, name: string): LibraryItem {
  return {
    id,
    name,
    kind: 'document',
    createdAt: 1,
    updatedAt: 2,
    thumbnail: 'data:image/svg+xml,<svg/>',
    content: makeDoc(`doc_${id}`),
  };
}

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'vs-mcp-storage-'));
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

describe('FileStateStore', () => {
  it('persists the document under the UI LocalStorage key', () => {
    const store = new FileStateStore(dataDir);
    expect(store.saveDocument(makeDoc('doc_a'))).toBe(true);

    const raw = JSON.parse(readFileSync(store.path, 'utf8')) as Record<string, unknown>;
    expect(Object.keys(raw)).toEqual([DOCUMENT_KEY]);
    expect(DOCUMENT_KEY).toBe('vector-studio:document');
    expect(store.loadDocument()?.id).toBe('doc_a');
  });

  it('round-trips settings and merges the UI defaults', () => {
    const store = new FileStateStore(dataDir);
    expect(store.loadSettings()).toMatchObject({ zoom: 1, dockTab: 'attributes' });

    expect(store.saveSettings({ zoom: 2, panX: 5, panY: -3 })).toBe(true);
    expect(store.loadSettings()).toMatchObject({ zoom: 2, panX: 5, panY: -3, mainTab: 'canvas' });
    expect(SETTINGS_KEY).toBe('vector-studio:settings');
  });

  it('keeps both keys in one file (document + settings)', () => {
    const store = new FileStateStore(dataDir);
    store.saveDocument(makeDoc('doc_a'));
    store.saveSettings({ zoom: 3, panX: 0, panY: 0 });

    const raw = JSON.parse(readFileSync(store.path, 'utf8')) as Record<string, unknown>;
    expect(Object.keys(raw).sort()).toEqual([DOCUMENT_KEY, SETTINGS_KEY].sort());
    expect(store.loadDocument()?.id).toBe('doc_a');
    expect(store.loadSettings().zoom).toBe(3);
  });

  it('degrades to null on a corrupt file (LocalStorage contract) and recovers on save', () => {
    const store = new FileStateStore(dataDir);
    writeFileSync(store.path, '{ not json', 'utf8');
    expect(store.loadDocument()).toBeNull();
    expect(store.loadSettings()).toMatchObject({ zoom: 1 });

    expect(store.saveDocument(makeDoc('doc_new'))).toBe(true);
    expect(store.loadDocument()?.id).toBe('doc_new');
  });

  it('ignores a document payload without elements', () => {
    const store = new FileStateStore(dataDir);
    writeFileSync(store.path, JSON.stringify({ [DOCUMENT_KEY]: { id: 'x' } }), 'utf8');
    expect(store.loadDocument()).toBeNull();
  });
});

describe('FileLibraryBackend', () => {
  it('starts empty, persists items and deletes them', async () => {
    const backend = new FileLibraryBackend(dataDir);
    expect(await backend.getAll()).toEqual([]);

    await backend.put(makeItem('lib_1', 'One'));
    await backend.put(makeItem('lib_2', 'Two'));
    expect((await backend.getAll()).map((item) => item.id)).toEqual(['lib_1', 'lib_2']);

    // Same structures the IndexedDB backend stores.
    const raw = JSON.parse(readFileSync(backend.path, 'utf8')) as LibraryItem[];
    expect(raw).toHaveLength(2);
    expect(raw[0]).toMatchObject({ id: 'lib_1', kind: 'document', name: 'One' });

    await backend.delete('lib_1');
    expect((await backend.getAll()).map((item) => item.id)).toEqual(['lib_2']);
    await backend.delete('absent-id'); // not an error
    expect(await backend.getAll()).toHaveLength(1);
  });

  it('replaces an item with the same id instead of duplicating it', async () => {
    const backend = new FileLibraryBackend(dataDir);
    await backend.put(makeItem('lib_1', 'One'));
    await backend.put({ ...makeItem('lib_1', 'Renamed'), updatedAt: 9 });

    const items = await backend.getAll();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 'lib_1', name: 'Renamed', updatedAt: 9 });
  });

  it('throws a clear error on a corrupt library file and does NOT overwrite it', async () => {
    const backend = new FileLibraryBackend(dataDir);
    writeFileSync(backend.path, '[ broken', 'utf8');

    await expect(backend.getAll()).rejects.toThrow(/corrupt and was NOT overwritten/);
    await expect(backend.put(makeItem('lib_1', 'X'))).rejects.toThrow(/corrupt/);
    expect(readFileSync(backend.path, 'utf8')).toBe('[ broken');
  });

  it('throws on a non-array library file', async () => {
    const backend = new FileLibraryBackend(dataDir);
    writeFileSync(backend.path, JSON.stringify({ items: [] }), 'utf8');
    await expect(backend.getAll()).rejects.toThrow(/unexpected shape/);
  });
});

describe('MemoryStateStore', () => {
  it('round-trips deep copies (no shared references)', () => {
    const store = new MemoryStateStore();
    const doc = makeDoc('doc_mem');
    store.saveDocument(doc);

    doc.width = 1; // mutate the caller's object
    expect(store.loadDocument()?.width).toBe(640);

    const loaded = store.loadDocument()!;
    loaded.height = 7;
    expect(store.loadDocument()?.height).toBe(480);
  });

  it('returns null / defaults when nothing was stored', () => {
    const store = new MemoryStateStore();
    expect(store.loadDocument()).toBeNull();
    expect(store.loadSettings()).toMatchObject({ zoom: 1 });
  });
});

describe('defaultDataDir', () => {
  it('prefers VECTOR_STUDIO_DATA_DIR and falls back to ~/.vector-studio', () => {
    const previous = process.env.VECTOR_STUDIO_DATA_DIR;
    try {
      process.env.VECTOR_STUDIO_DATA_DIR = '/tmp/custom-vs-dir';
      expect(defaultDataDir()).toBe('/tmp/custom-vs-dir');
      process.env.VECTOR_STUDIO_DATA_DIR = '   ';
      expect(defaultDataDir()).toContain('.vector-studio');
    } finally {
      if (previous === undefined) delete process.env.VECTOR_STUDIO_DATA_DIR;
      else process.env.VECTOR_STUDIO_DATA_DIR = previous;
    }
  });
});
