/**
 * Selection group tests (contract §6.1).
 *
 * The selection is NOT part of the document: these tools never persist, so
 * `changed` stays false even when the selection mutates (spec 05 defines
 * `changed` as "whether the document/library was modified").
 *
 * Strict TypeScript. No `any`.
 */

import { describe, expect, it } from 'vitest';

import { MemoryLibraryBackend } from '../../host/persistence/library-storage.js';
import { MemoryStateStore } from '../node-storage.js';
import { VectorStudioSession } from '../session.js';
import { withHarness, type Envelope } from '../test-harness.js';

interface SelectionState {
  ids: string[];
  primary: string | null;
  size: number;
  isEmpty: boolean;
  referenceId: string | null;
}

async function newSession(): Promise<VectorStudioSession> {
  return VectorStudioSession.create({
    persistence: new MemoryStateStore(),
    libraryBackend: new MemoryLibraryBackend(),
  });
}

function seed(session: VectorStudioSession): [string, string] {
  const first = session.graph.addElement('rect');
  const second = session.graph.addElement('ellipse');
  session.persist();
  return [first.id, second.id];
}

/** Selection state as the tools report it (host getters → envelope payload). */
function expectedState(session: VectorStudioSession): SelectionState {
  return {
    ids: [...session.selection.idsSnapshot],
    primary: session.selection.primary ?? null,
    size: session.selection.size,
    isEmpty: session.selection.isEmpty,
    referenceId: session.selection.selectedReferenceId ?? null,
  };
}

describe('selection tools — parity with the host Selection', () => {
  it('vs_selection_set replaces the selection exactly like Selection.set', async () => {
    const session = await newSession();
    const [a, b] = seed(session);
    const uiSession = await newSession();
    const [uiA, uiB] = seed(uiSession);

    uiSession.selection.set([uiA, uiB]);
    await withHarness(session, async (harness) => {
      const envelope = await harness.call<SelectionState>('vs_selection_set', { ids: [a, b] });
      expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
      expect(envelope.changed, 'selection is not the document/library').toBe(false);
      expect(envelope.result?.ids).toHaveLength(2);
    });

    // Ids are per-session (host-generated), so parity is asserted on the
    // SELECTION SEMANTICS: same members, same primary, same emptiness.
    expect([...session.selection.idsSnapshot]).toEqual([a, b]);
    expect(session.selection.primary).toBe(b); // most recent wins
    expect(session.selection.size).toBe(uiSession.selection.size);
    expect(session.selection.isEmpty).toBe(uiSession.selection.isEmpty);
    expect(expectedState(session)).toMatchObject({ size: 2, isEmpty: false });
  });

  it('add / remove / toggle mirror the host methods', async () => {
    const session = await newSession();
    const [a, b] = seed(session);
    const uiSession = await newSession();
    const [uiA, uiB] = seed(uiSession);

    uiSession.selection.set([uiA]);
    uiSession.selection.add(uiB);
    uiSession.selection.remove(uiA);
    uiSession.selection.toggle(uiB);

    await withHarness(session, async (harness) => {
      await harness.call('vs_selection_set', { ids: [a] });
      await harness.call('vs_selection_add', { id: b });
      await harness.call('vs_selection_remove', { id: a });
      await harness.call('vs_selection_toggle', { id: b });
    });

    // set → add → remove → toggle: both sides end EMPTY (toggle drops B).
    expect(session.selection.isEmpty).toBe(true);
    expect(uiSession.selection.isEmpty).toBe(true);
    expect(session.selection.size).toBe(uiSession.selection.size);
    expect(session.selection.idsSnapshot).toEqual(uiSession.selection.idsSnapshot);
  });

  it('vs_selection_select_reference is mutually exclusive with elements', async () => {
    const session = await newSession();
    const [a] = seed(session);
    const reference = session.graph.addReferenceImage({
      src: 'data:image/png;base64,iVBORw0KGgo=',
      width: 10,
      height: 10,
    });
    const uiSession = await newSession();
    const [uiA] = seed(uiSession);
    const uiReference = uiSession.graph.addReferenceImage({
      src: 'data:image/png;base64,iVBORw0KGgo=',
      width: 10,
      height: 10,
    });

    uiSession.selection.select(uiA);
    uiSession.selection.selectReference(uiReference.id);

    await withHarness(session, async (harness) => {
      await harness.call('vs_selection_set', { ids: [a] });
      const envelope = await harness.call<SelectionState>('vs_selection_select_reference', {
        id: reference.id,
      });
      expect(envelope.result).toMatchObject({ ids: [], referenceId: reference.id, size: 0 });
    });

    expect(session.selection.selectedReferenceId).toBe(reference.id);
    expect(uiSession.selection.selectedReferenceId).toBe(uiReference.id);
    // Elements were dropped by the reference selection, but `isEmpty` is false:
    // a reference IS selected (isEmpty means "nothing at all selected").
    expect(session.selection.idsSnapshot).toEqual([]);
    expect(uiSession.selection.idsSnapshot).toEqual([]);
    expect(session.selection.isEmpty).toBe(false);
    expect(uiSession.selection.isEmpty).toBe(false);
  });

  it('vs_selection_get reports the current state with changed: false', async () => {
    const session = await newSession();
    const [a] = seed(session);
    session.selection.select(a);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call<SelectionState>('vs_selection_get');
      expect(envelope).toMatchObject({ ok: true, changed: false });
      expect(envelope.result).toEqual(expectedState(session));
    });
  });

  it('vs_selection_clear empties the selection', async () => {
    const session = await newSession();
    const [a, b] = seed(session);
    session.selection.set([a, b]);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call<SelectionState>('vs_selection_clear');
      expect(envelope.ok).toBe(true);
      expect(envelope.result?.isEmpty).toBe(true);
    });
    expect(session.selection.isEmpty).toBe(true);
  });
});

describe('selection tools — error paths', () => {
  it('an unknown element id is not_found and the selection is untouched', async () => {
    const session = await newSession();
    const [a] = seed(session);
    session.selection.select(a);

    await withHarness(session, async (harness) => {
      const envelope: Envelope = await harness.call('vs_selection_set', { ids: ['el_nope'] });
      expect(envelope.ok).toBe(false);
      expect(envelope.changed).toBe(false);
      expect(envelope.error?.code).toBe('not_found');
    });
    expect(session.selection.idsSnapshot).toEqual([a]);
  });

  it('unknown arguments are rejected by the schema', async () => {
    const session = await newSession();
    await withHarness(session, async (harness) => {
      const response = await harness.client.callTool({
        name: 'vs_selection_add',
        arguments: { id: 'x', extra: true },
      });
      expect(response.isError).toBe(true);
    });
  });

  it('every selection tool is listed by tools/list', async () => {
    const session = await newSession();
    await withHarness(session, async (harness) => {
      const tools = await harness.listTools();
      for (const name of [
        'vs_selection_get',
        'vs_selection_set',
        'vs_selection_add',
        'vs_selection_remove',
        'vs_selection_toggle',
        'vs_selection_select_reference',
        'vs_selection_clear',
      ]) {
        expect(tools).toContain(name);
      }
    });
  });
});
