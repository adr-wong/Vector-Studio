/**
 * Session tests: the single working document, autosave into the UI's storage
 * key, restart adoption, transactions and the library binding (contract §4).
 *
 * Strict TypeScript. No `any`.
 */

import { describe, expect, it } from 'vitest';

import { MemoryLibraryBackend } from '../host/persistence/library-storage.js';
import { MemoryStateStore } from './node-storage.js';
import { ToolError } from './response.js';
import { VectorStudioSession } from './session.js';

function newSession(persistence = new MemoryStateStore()): Promise<VectorStudioSession> {
  return VectorStudioSession.create({
    persistence,
    libraryBackend: new MemoryLibraryBackend(),
  });
}

describe('VectorStudioSession', () => {
  it('starts with one blank working document (UI default canvas)', async () => {
    const session = await newSession();
    const doc = session.document;

    expect(doc.width).toBe(800);
    expect(doc.height).toBe(600);
    expect(doc.elements).toEqual([]);
    expect(doc.referenceImages).toEqual([]);
    expect(session.graph).toBeDefined();
  });

  it('createDocument swaps the working document and keeps it in history', async () => {
    const session = await newSession();
    const first = session.document.id;

    const created = session.createDocument({ width: 320, height: 240, title: 'Badge' });
    expect(created.id).not.toBe(first);
    expect(session.document).toMatchObject({ width: 320, height: 240 });
    expect(session.document.metadata.title).toBe('Badge');

    const restored = session.graph.undo();
    expect(restored?.id).toBe(first);
  });

  it('autosaves the working document under the UI storage key', async () => {
    const persistence = new MemoryStateStore();
    const session = await newSession(persistence);

    const created = session.createDocument({ width: 100, height: 50 });
    session.persist();

    expect(persistence.loadDocument()?.id).toBe(created.id);
    expect(persistence.loadDocument()?.width).toBe(100);
  });

  it('adopts the persisted working document on restart (same rule as the UI)', async () => {
    const persistence = new MemoryStateStore();
    const first = await newSession(persistence);
    const created = first.createDocument({ width: 500, height: 400 });
    first.graph.addElement('rect');
    first.persist();

    const second = await newSession(persistence);
    expect(second.document.id).toBe(created.id);
    expect(second.document.elements).toHaveLength(1);
    expect(second.document.width).toBe(500);
  });

  it('setDocument swaps wholesale and clears the selection', async () => {
    const session = await newSession();
    const element = session.graph.addElement('rect');
    session.selection.select(element.id);
    expect(session.selection.isEmpty).toBe(false);

    session.setDocument({
      id: 'doc_imported',
      width: 10,
      height: 10,
      elements: [],
      referenceImages: [],
      metadata: { title: 'Imported', created: 1, modified: 1 },
    });

    expect(session.document.id).toBe('doc_imported');
    expect(session.selection.isEmpty).toBe(true);
    expect(session.graph.canUndo).toBe(false); // setDocument clears history
  });

  it('tracks agent transaction depth (contract §4)', async () => {
    const session = await newSession();
    expect(session.transactionOpen).toBe(false);

    session.beginTransaction();
    session.beginTransaction();
    expect(session.transactionOpen).toBe(true);
    expect(session.commitTransaction()).toBe(true);
    expect(session.transactionOpen).toBe(true);
    expect(session.commitTransaction()).toBe(true);
    expect(session.transactionOpen).toBe(false);

    // Committing with none open is a silent no-op (graph semantics mirrored).
    expect(session.commitTransaction()).toBe(false);
    expect(session.transactionOpen).toBe(false);
  });

  it('reports a failed autosave as `internal` with changed: true', async () => {
    const failing = {
      isAvailable: () => true,
      saveDocument: () => false,
      loadDocument: () => null,
      saveSettings: () => false,
      loadSettings: () => ({ zoom: 1, panX: 0, panY: 0 }),
    };
    const session = await VectorStudioSession.create({
      persistence: failing,
      libraryBackend: new MemoryLibraryBackend(),
    });

    try {
      session.persist();
      expect.unreachable('persist should throw');
    } catch (err) {
      expect(err).toBeInstanceOf(ToolError);
      const toolError = err as ToolError;
      expect(toolError.code).toBe('internal');
      expect(toolError.changed).toBe(true);
      expect(toolError.message).toContain('storage layer refused');
    }
  });

  it('exposes a library service bound to the working document', async () => {
    const session = await newSession();
    expect(session.library.list()).toEqual([]);
    expect(session.library.defaultDocumentName()).toBe('Untitled');
  });
});
