/**
 * Library group parity + error tests (contract §6.4, spec 04/05).
 *
 * Library items carry host-generated ids, timestamps and thumbnails, so parity
 * compares `scrubIds(...)` snapshots (ids renumbered, timestamps zeroed,
 * thumbnails dropped) of the listing after the same operation on both sides.
 *
 * Strict TypeScript. No `any`.
 */

import { describe, expect, it } from 'vitest';

import { MemoryLibraryBackend } from '../../host/persistence/library-storage.js';
import type { LibraryItem } from '../../shared/library.js';
import { MemoryStateStore } from '../node-storage.js';
import { VectorStudioSession } from '../session.js';
import { expectSameDocument, scrubIds, withHarness } from '../test-harness.js';

async function newSession(): Promise<VectorStudioSession> {
  return VectorStudioSession.create({
    persistence: new MemoryStateStore(),
    libraryBackend: new MemoryLibraryBackend(),
  });
}

/** Two shapes, built the way the UI builds them. */
function seed(session: VectorStudioSession): [string, string] {
  const first = session.graph.addElement('rect');
  session.graph.restyleElement(first.id, { x: 10, y: 10, width: 100, height: 60, fill: '#2563eb' });
  const second = session.graph.addElement('ellipse');
  session.graph.restyleElement(second.id, { cx: 200, cy: 90, rx: 40, ry: 25, fill: '#ef4444' });
  session.persist();
  return [first.id, second.id];
}

/**
 * Comparable view of a session's library (ids/timestamps/thumbnails scrubbed).
 *
 * Sorted by name: the listing is "newest `updatedAt` first", and the MCP round
 * trip can straddle a millisecond boundary the direct service call does not —
 * order is not part of what these tests compare.
 */
function snapshot(items: readonly LibraryItem[]): unknown {
  const ordered = [...items].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return scrubIds(
    ordered.map((item) => ({ kind: item.kind, name: item.name, content: item.content })),
  );
}

/** Read the listing through a throwaway MCP connection. */
async function listViaMcp(session: VectorStudioSession): Promise<LibraryItem[]> {
  return withHarness(session, async (harness) => {
    const envelope = await harness.call<{ items: LibraryItem[] }>('vs_library_list');
    expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
    return envelope.result?.items ?? [];
  });
}

describe('library tools — parity with the UI', () => {
  it('vs_library_save_document stores the same item as saveCurrentDocument', async () => {
    const uiSession = await newSession();
    seed(uiSession);
    await uiSession.library.saveCurrentDocument('Poster');

    const mcpSession = await newSession();
    seed(mcpSession);
    await withHarness(mcpSession, async (harness) => {
      const envelope = await harness.call<{ id: string; name: string; kind: string }>(
        'vs_library_save_document',
        { name: 'Poster' },
      );
      expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
      expect(envelope.changed).toBe(true);
      expect(envelope.result).toMatchObject({ name: 'Poster', kind: 'document' });
    });

    expect(snapshot(await listViaMcp(mcpSession))).toEqual(snapshot(uiSession.library.list()));
  });

  it('vs_library_rename and vs_library_duplicate match the host service', async () => {
    const uiSession = await newSession();
    seed(uiSession);
    const uiSaved = await uiSession.library.saveCurrentDocument('Base');
    await uiSession.library.rename(uiSaved.id, 'Renamed');
    await uiSession.library.duplicate(uiSaved.id);

    const mcpSession = await newSession();
    seed(mcpSession);
    await withHarness(mcpSession, async (harness) => {
      const saved = await harness.call<{ id: string }>('vs_library_save_document', {
        name: 'Base',
      });
      const id = saved.result?.id;
      expect(id).toBeTruthy();

      const renamed = await harness.call<{ name: string }>('vs_library_rename', {
        id,
        name: 'Renamed',
      });
      expect(renamed.result?.name).toBe('Renamed');

      const duplicated = await harness.call<{ name: string }>('vs_library_duplicate', { id });
      expect(duplicated.ok, JSON.stringify(duplicated)).toBe(true);
    });

    expect(snapshot(await listViaMcp(mcpSession))).toEqual(snapshot(uiSession.library.list()));
  });

  it('vs_library_delete removes exactly one item (like remove)', async () => {
    const uiSession = await newSession();
    seed(uiSession);
    const uiFirst = await uiSession.library.saveCurrentDocument('One');
    await uiSession.library.saveCurrentDocument('Two');
    await uiSession.library.remove(uiFirst.id);

    const mcpSession = await newSession();
    seed(mcpSession);
    await withHarness(mcpSession, async (harness) => {
      const first = await harness.call<{ id: string }>('vs_library_save_document', { name: 'One' });
      await harness.call('vs_library_save_document', { name: 'Two' });
      const removed = await harness.call('vs_library_delete', { id: first.result?.id });
      expect(removed).toMatchObject({ ok: true, changed: true });
      expect(removed.result).toMatchObject({ removed: true });
    });

    expect(snapshot(await listViaMcp(mcpSession))).toEqual(snapshot(uiSession.library.list()));
    expect(uiSession.library.list()).toHaveLength(1);
  });

  it('vs_library_open loads the saved document like openItem', async () => {
    const uiSession = await newSession();
    seed(uiSession);
    const uiSaved = await uiSession.library.saveCurrentDocument('Snapshot');
    uiSession.graph.clearDocument();
    expect(uiSession.library.openItem(uiSaved.id)).toBe(true);

    const mcpSession = await newSession();
    seed(mcpSession);
    await withHarness(mcpSession, async (harness) => {
      const saved = await harness.call<{ id: string }>('vs_library_save_document', {
        name: 'Snapshot',
      });
      await harness.call('vs_document_clear');
      const opened = await harness.call<{ id: string }>('vs_library_open', {
        id: saved.result?.id,
      });
      expect(opened.ok, JSON.stringify(opened)).toBe(true);
      expect(opened.changed).toBe(true);
      // The payload is the loaded DOCUMENT (its own `doc_…` id), not the
      // `lib_…` item that carried it (contract §2.3 keeps the id spaces apart).
      expect(opened.result?.id).toMatch(/^doc_/);
      expect(opened.result?.id).not.toBe(saved.result?.id);
    });

    expectSameDocument(uiSession.document, mcpSession.document);
    expect(mcpSession.document.elements).toHaveLength(2);
  });

  it('vs_library_insert inserts the item contents like insertItem', async () => {
    const uiSession = await newSession();
    seed(uiSession);
    const uiSaved = await uiSession.library.saveCurrentDocument('Snippet');
    uiSession.graph.clearDocument();
    expect(uiSession.library.insertItem(uiSaved.id).length).toBeGreaterThan(0);

    const mcpSession = await newSession();
    seed(mcpSession);
    await withHarness(mcpSession, async (harness) => {
      const saved = await harness.call<{ id: string }>('vs_library_save_document', {
        name: 'Snippet',
      });
      await harness.call('vs_document_clear');
      const inserted = await harness.call<{ elementIds: string[] }>('vs_library_insert', {
        id: saved.result?.id,
      });
      expect(inserted.ok, JSON.stringify(inserted)).toBe(true);
      expect(inserted.changed).toBe(true);
      expect(inserted.result?.elementIds).toHaveLength(2);
    });

    expectSameDocument(uiSession.document, mcpSession.document);
  });

  it('vs_library_save_selection_as_shape matches saveSelectionAsShape', async () => {
    const uiSession = await newSession();
    const [uiA, uiB] = seed(uiSession);
    uiSession.selection.set([uiA, uiB]);
    await uiSession.library.saveSelectionAsShape('Pair');

    const mcpSession = await newSession();
    const [a, b] = seed(mcpSession);
    await withHarness(mcpSession, async (harness) => {
      await harness.call('vs_selection_set', { ids: [a, b] });
      const envelope = await harness.call<{ kind: string; name: string }>(
        'vs_library_save_selection_as_shape',
        { name: 'Pair' },
      );
      expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
      expect(envelope.changed).toBe(true);
      expect(envelope.result).toMatchObject({ kind: 'shape', name: 'Pair' });
    });

    expect(snapshot(await listViaMcp(mcpSession))).toEqual(snapshot(uiSession.library.list()));
  });

  it('vs_library_save_animation_preset and vs_library_apply_preset match the service', async () => {
    const animation = {
      type: 'translate' as const,
      from: { x: 0, y: 0 },
      to: { x: 20, y: 0 },
      timing: { durationMs: 600, delayMs: 0, repeat: 2, easing: 'linear' as const },
    };

    const uiSession = await newSession();
    const [uiElement] = seed(uiSession);
    uiSession.graph.addAnimation(uiElement, animation);
    const uiPreset = await uiSession.library.saveAnimationPreset('Nudge', uiElement);
    uiSession.graph.addAnimation(uiElement, animation);
    expect(uiSession.library.applyAnimationPreset(uiPreset.id, uiElement)).toBe(true);

    const mcpSession = await newSession();
    const [element] = seed(mcpSession);
    await withHarness(mcpSession, async (harness) => {
      await harness.call('vs_animation_add', { elementId: element, animation });
      const saved = await harness.call<{ id: string }>('vs_library_save_animation_preset', {
        name: 'Nudge',
        elementId: element,
      });
      expect(saved.ok, JSON.stringify(saved)).toBe(true);
      expect(saved.result).toMatchObject({ kind: 'animation-preset', name: 'Nudge' });

      await harness.call('vs_animation_add', { elementId: element, animation });
      const applied = await harness.call<{ applied: number }>('vs_library_apply_preset', {
        presetId: saved.result?.id,
        elementId: element,
      });
      expect(applied.ok, JSON.stringify(applied)).toBe(true);
      expect(applied.changed).toBe(true);
      expect(applied.result?.applied).toBe(1);
    });

    expectSameDocument(uiSession.document, mcpSession.document);
    expect(snapshot(await listViaMcp(mcpSession))).toEqual(snapshot(uiSession.library.list()));
  });

  it('vs_library_export → vs_library_import round-trips the library', async () => {
    const uiSource = await newSession();
    seed(uiSource);
    await uiSource.library.saveCurrentDocument('Alpha');
    await uiSource.library.saveCurrentDocument('Beta');
    const uiFile = await uiSource.library.exportItems();

    const uiTarget = await newSession();
    seed(uiTarget);
    expect(await uiTarget.library.importFile(uiFile)).toMatchObject({ ok: true, renamed: 0 });

    const mcpSource = await newSession();
    seed(mcpSource);
    await withHarness(mcpSource, async (sourceHarness) => {
      await sourceHarness.call('vs_library_save_document', { name: 'Alpha' });
      await sourceHarness.call('vs_library_save_document', { name: 'Beta' });
      const exported = await sourceHarness.call<{ items: unknown[] }>('vs_library_export');
      expect(exported.ok, JSON.stringify(exported)).toBe(true);
      expect(exported.result?.items).toHaveLength(2);

      const mcpTarget = await newSession();
      seed(mcpTarget);
      await withHarness(mcpTarget, async (targetHarness) => {
        const imported = await targetHarness.call('vs_library_import', {
          file: exported.result,
        });
        expect(imported.ok, JSON.stringify(imported)).toBe(true);
        expect(imported.changed).toBe(true);
        expect(imported.result).toMatchObject({ imported: 2, renamed: 0 });

        expect(snapshot(await listViaMcp(mcpTarget))).toEqual(snapshot(uiTarget.library.list()));
      });
    });
  });
});

describe('library tools — error paths', () => {
  it('an unknown library id is not_found', async () => {
    const session = await newSession();
    seed(session);

    await withHarness(session, async (harness) => {
      for (const [tool, args] of [
        ['vs_library_get', { id: 'lib_nope' }],
        ['vs_library_rename', { id: 'lib_nope', name: 'X' }],
        ['vs_library_duplicate', { id: 'lib_nope' }],
        ['vs_library_delete', { id: 'lib_nope' }],
        ['vs_library_open', { id: 'lib_nope' }],
        ['vs_library_insert', { id: 'lib_nope' }],
        ['vs_library_update_document', { id: 'lib_nope' }],
      ] as const) {
        const envelope = await harness.call(tool, { ...args });
        expect(envelope.ok, `${tool} should fail`).toBe(false);
        expect(envelope.changed).toBe(false);
        expect(envelope.error?.code, `${tool} code`).toBe('not_found');
      }
    });
  });

  it('saving an empty selection as a shape is state_conflict', async () => {
    const session = await newSession();
    seed(session);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_library_save_selection_as_shape', { name: 'Empty' });
      expect(envelope).toMatchObject({ ok: false, changed: false });
      expect(envelope.error?.code).toBe('state_conflict');
    });
    expect(session.library.list()).toHaveLength(0);
  });

  it('opening a non-document item is state_conflict', async () => {
    const session = await newSession();
    const [a, b] = seed(session);
    session.selection.set([a, b]);
    const shape = await session.library.saveSelectionAsShape('Pair');

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_library_open', { id: shape.id });
      expect(envelope).toMatchObject({ ok: false, changed: false });
      expect(envelope.error?.code).toBe('state_conflict');
    });
  });

  it('a malformed import file is invalid_input and imports nothing', async () => {
    const session = await newSession();
    seed(session);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_library_import', { file: { format: 'nope' } });
      expect(envelope).toMatchObject({ ok: false, changed: false });
      expect(envelope.error?.code).toBe('invalid_input');
    });
    expect(session.library.list()).toHaveLength(0);
  });

  it('every library tool is listed by tools/list', async () => {
    const session = await newSession();
    await withHarness(session, async (harness) => {
      const tools = await harness.listTools();
      for (const name of [
        'vs_library_list',
        'vs_library_search',
        'vs_library_get',
        'vs_library_save_document',
        'vs_library_update_document',
        'vs_library_open',
        'vs_library_insert',
        'vs_library_rename',
        'vs_library_duplicate',
        'vs_library_delete',
        'vs_library_save_selection_as_shape',
        'vs_library_save_animation_preset',
        'vs_library_apply_preset',
        'vs_library_export',
        'vs_library_import',
      ]) {
        expect(tools).toContain(name);
      }
    });
  });
});
