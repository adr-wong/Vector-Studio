/**
 * Reference-image group parity + error tests (contract §6.2, spec 05).
 *
 * Strict TypeScript. No `any`.
 */

import { describe, expect, it } from 'vitest';

import type { ReferenceImage } from '../../shared/model.js';
import { MemoryLibraryBackend } from '../../host/persistence/library-storage.js';
import { MemoryStateStore } from '../node-storage.js';
import { VectorStudioSession } from '../session.js';
import { expectSameDocument, withHarness } from '../test-harness.js';

const SRC = 'data:image/png;base64,iVBORw0KGgo=';

async function newSession(): Promise<VectorStudioSession> {
  return VectorStudioSession.create({
    persistence: new MemoryStateStore(),
    libraryBackend: new MemoryLibraryBackend(),
  });
}

/** One reference image, built the way the UI builds it. */
function seed(session: VectorStudioSession): string {
  const reference = session.graph.addReferenceImage({
    src: SRC,
    width: 320,
    height: 240,
    x: 20,
    y: 30,
    opacity: 0.5,
  });
  session.persist();
  return reference.id;
}

interface ParityCase {
  readonly name: string;
  readonly ui: (session: VectorStudioSession, id: string) => void;
  readonly mcp: (id: string) => { readonly tool: string; readonly args: Record<string, unknown> };
}

async function runParity(testCase: ParityCase): Promise<void> {
  const uiSession = await newSession();
  testCase.ui(uiSession, seed(uiSession));

  const mcpSession = await newSession();
  const id = seed(mcpSession);
  const call = testCase.mcp(id);
  await withHarness(mcpSession, async (harness) => {
    const envelope = await harness.call(call.tool, call.args);
    expect(envelope.ok, `${testCase.name} failed: ${JSON.stringify(envelope)}`).toBe(true);
  });

  expectSameDocument(uiSession.document, mcpSession.document);
}

describe('reference tools — parity with the UI', () => {
  const cases: ParityCase[] = [
    {
      name: 'vs_reference_add',
      ui: (s) => {
        s.graph.addReferenceImage({ src: SRC, width: 100, height: 80, x: 5, y: 5, opacity: 0.75 });
        s.persist();
      },
      mcp: () => ({
        tool: 'vs_reference_add',
        args: { src: SRC, width: 100, height: 80, x: 5, y: 5, opacity: 0.75 },
      }),
    },
    {
      name: 'vs_reference_update',
      ui: (s, id) => {
        s.graph.updateReferenceImage(id, { x: 40, y: 50, width: 200, height: 150, opacity: 0.9 });
        s.persist();
      },
      mcp: (id) => ({
        tool: 'vs_reference_update',
        args: { id, x: 40, y: 50, width: 200, height: 150, opacity: 0.9 },
      }),
    },
    {
      name: 'vs_reference_set_visibility',
      ui: (s, id) => {
        s.graph.setReferenceImageVisibility(id, false);
        s.persist();
      },
      mcp: (id) => ({ tool: 'vs_reference_set_visibility', args: { id, visible: false } }),
    },
    {
      name: 'vs_reference_set_locked',
      ui: (s, id) => {
        s.graph.setReferenceImageLocked(id, true);
        s.persist();
      },
      mcp: (id) => ({ tool: 'vs_reference_set_locked', args: { id, locked: true } }),
    },
    {
      name: 'vs_reference_send_behind',
      ui: (s, id) => {
        s.graph.sendReferenceImageBehindElements(id);
        s.persist();
      },
      mcp: (id) => ({ tool: 'vs_reference_send_behind', args: { id } }),
    },
    {
      name: 'vs_reference_bring_front',
      ui: (s, id) => {
        s.graph.bringReferenceImageToFront(id);
        s.persist();
      },
      mcp: (id) => ({ tool: 'vs_reference_bring_front', args: { id } }),
    },
    {
      name: 'vs_reference_move_z',
      ui: (s, id) => {
        s.graph.moveReferenceImageZ(id, 'up');
        s.persist();
      },
      mcp: (id) => ({ tool: 'vs_reference_move_z', args: { id, direction: 'up' } }),
    },
    {
      name: 'vs_reference_remove',
      ui: (s, id) => {
        s.graph.removeReferenceImage(id);
        s.persist();
      },
      mcp: (id) => ({ tool: 'vs_reference_remove', args: { id } }),
    },
  ];

  for (const testCase of cases) {
    it(`${testCase.name} produces the same document as the UI`, async () => {
      await runParity(testCase);
    });
  }

  it('vs_reference_clear removes every reference like the UI', async () => {
    const uiSession = await newSession();
    seed(uiSession);
    uiSession.graph.addReferenceImage({ src: SRC, width: 10, height: 10 });
    uiSession.graph.clearReferenceImages();
    uiSession.persist();

    const mcpSession = await newSession();
    seed(mcpSession);
    mcpSession.graph.addReferenceImage({ src: SRC, width: 10, height: 10 });
    await withHarness(mcpSession, async (harness) => {
      const envelope = await harness.call<{ removed: number }>('vs_reference_clear');
      expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
      expect(envelope.changed).toBe(true);
      expect(envelope.result?.removed).toBe(2);
    });

    expectSameDocument(uiSession.document, mcpSession.document);
    expect(mcpSession.document.referenceImages).toHaveLength(0);
  });
});

describe('reference tools — read paths and error paths', () => {
  it('vs_reference_list and vs_reference_get mirror the host getters', async () => {
    const session = await newSession();
    const id = seed(session);

    await withHarness(session, async (harness) => {
      const list = await harness.call<{ references: ReferenceImage[]; count: number }>(
        'vs_reference_list',
      );
      expect(list).toMatchObject({ ok: true, changed: false });
      expect(list.result?.count).toBe(1);
      expect(list.result?.references[0]).toEqual(
        structuredClone(session.graph.getReferenceImage(id)),
      );

      const one = await harness.call<ReferenceImage>('vs_reference_get', { id });
      expect(one.result).toEqual(structuredClone(session.graph.getReferenceImage(id)));
    });
  });

  it('a non-data-URL src is invalid_input and changes nothing', async () => {
    const session = await newSession();
    seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_reference_add', {
        src: 'https://example.com/tracing.png',
        width: 10,
        height: 10,
      });
      expect(envelope.ok).toBe(false);
      expect(envelope.changed).toBe(false);
      expect(envelope.error?.code).toBe('invalid_input');
      expect(envelope.error?.message).toContain('data:image/');
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('an unknown reference id is not_found and changes nothing', async () => {
    const session = await newSession();
    seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_reference_update', { id: 'ref_nope', x: 1 });
      expect(envelope.ok).toBe(false);
      expect(envelope.changed).toBe(false);
      expect(envelope.error?.code).toBe('not_found');
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('a locked reference ignores geometry patches (host parity)', async () => {
    const session = await newSession();
    const id = seed(session);
    session.graph.setReferenceImageLocked(id, true);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call<ReferenceImage>('vs_reference_update', {
        id,
        x: 999,
        y: 999,
      });
      expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
      // Geometry is skipped while locked → no document change at all.
      expect(envelope.changed).toBe(false);
      expect(envelope.result?.x).toBe(20);
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('every reference tool is listed by tools/list', async () => {
    const session = await newSession();
    await withHarness(session, async (harness) => {
      const tools = await harness.listTools();
      for (const name of [
        'vs_reference_list',
        'vs_reference_get',
        'vs_reference_add',
        'vs_reference_update',
        'vs_reference_set_visibility',
        'vs_reference_set_locked',
        'vs_reference_remove',
        'vs_reference_clear',
        'vs_reference_send_behind',
        'vs_reference_bring_front',
        'vs_reference_move_z',
      ]) {
        expect(tools).toContain(name);
      }
    });
  });
});
