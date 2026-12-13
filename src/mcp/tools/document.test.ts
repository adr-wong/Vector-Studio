/**
 * Document group parity + envelope tests (contract §4, spec 05).
 *
 * Each parity case runs the SAME operation twice — once the UI way (the exact
 * `DocumentGraph` call the panel makes) and once through the MCP tool — on two
 * identically seeded sessions, then deep-compares the normalized documents.
 *
 * Strict TypeScript. No `any`.
 */

import { describe, expect, it } from 'vitest';

import { MemoryLibraryBackend } from '../../host/persistence/library-storage.js';
import { MemoryStateStore } from '../node-storage.js';
import { VectorStudioSession } from '../session.js';
import { expectSameDocument, withHarness } from '../test-harness.js';

const SAMPLE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80">' +
  '<rect x="5" y="5" width="40" height="30" fill="#ff0000"/>' +
  '<circle cx="90" cy="40" r="20" fill="#00ff00"/>' +
  '</svg>';

async function newSession(): Promise<VectorStudioSession> {
  return VectorStudioSession.create({
    persistence: new MemoryStateStore(),
    libraryBackend: new MemoryLibraryBackend(),
  });
}

/** Two shapes + one text, built the way the UI builds them. */
function seed(session: VectorStudioSession): void {
  const graph = session.graph;
  const rect = graph.addElement('rect');
  graph.restyleElement(rect.id, { x: 10, y: 10, width: 100, height: 60, fill: '#2563eb' });
  const other = graph.addElement('ellipse');
  graph.restyleElement(other.id, { cx: 200, cy: 90, rx: 40, ry: 25, fill: '#ef4444' });
  const text = graph.addElement('text');
  graph.restyleElement(text.id, { x: 30, y: 200, content: 'Hola', 'font-size': 18 });
  session.persist();
}

interface ParityCase {
  readonly name: string;
  /** Optional mutation BOTH sides perform before the operation under test. */
  readonly prep?: (session: VectorStudioSession) => void;
  /** The UI-side operation (the same host calls the panels make). */
  readonly ui: (session: VectorStudioSession) => void;
  /** The MCP-side operation. */
  readonly mcp: { readonly tool: string; readonly args: Record<string, unknown> };
}

async function runParity(testCase: ParityCase): Promise<void> {
  const uiSession = await newSession();
  seed(uiSession);
  testCase.prep?.(uiSession);
  testCase.ui(uiSession);

  const mcpSession = await newSession();
  seed(mcpSession);
  testCase.prep?.(mcpSession);
  await withHarness(mcpSession, async (harness) => {
    const envelope = await harness.call(testCase.mcp.tool, testCase.mcp.args);
    expect(envelope.ok, `${testCase.name} failed: ${JSON.stringify(envelope)}`).toBe(true);
    expect(envelope.changed, `${testCase.name} should report changed: true`).toBe(true);
  });

  expectSameDocument(uiSession.document, mcpSession.document);
}

describe('document tools — parity with the UI', () => {
  const cases: ParityCase[] = [
    {
      name: 'vs_document_create',
      ui: (s) => {
        s.createDocument({ width: 320, height: 240, title: 'Badge' });
        s.persist();
      },
      mcp: { tool: 'vs_document_create', args: { width: 320, height: 240, title: 'Badge' } },
    },
    {
      name: 'vs_document_clear',
      ui: (s) => {
        s.graph.clearDocument();
        s.persist();
      },
      mcp: { tool: 'vs_document_clear', args: {} },
    },
    {
      name: 'vs_document_import_svg (insert)',
      ui: (s) => {
        s.graph.insertSvg(SAMPLE_SVG);
        s.persist();
      },
      mcp: { tool: 'vs_document_import_svg', args: { svg: SAMPLE_SVG, mode: 'insert' } },
    },
    {
      name: 'vs_document_import_svg (replace)',
      ui: (s) => {
        s.graph.importSvg(SAMPLE_SVG);
        s.persist();
      },
      mcp: { tool: 'vs_document_import_svg', args: { svg: SAMPLE_SVG, mode: 'replace' } },
    },
    {
      name: 'vs_document_undo',
      prep: (s) => {
        s.graph.addElement('rect');
      },
      ui: (s) => {
        s.graph.undo();
        s.persist();
      },
      mcp: { tool: 'vs_document_undo', args: {} },
    },
    {
      name: 'vs_document_redo',
      prep: (s) => {
        s.graph.addElement('rect');
        s.graph.undo();
      },
      ui: (s) => {
        s.graph.redo();
        s.persist();
      },
      mcp: { tool: 'vs_document_redo', args: {} },
    },
    {
      name: 'vs_document_replace',
      ui: (s) => {
        s.graph.setDocument({
          id: 'doc_replaced',
          width: 64,
          height: 48,
          elements: [],
          referenceImages: [],
          metadata: { title: 'Restored', created: 1, modified: 1 },
        });
        s.persist();
      },
      mcp: {
        tool: 'vs_document_replace',
        args: {
          document: {
            id: 'doc_replaced',
            width: 64,
            height: 48,
            elements: [],
            referenceImages: [],
            metadata: { title: 'Restored', created: 1, modified: 1 },
          },
        },
      },
    },
  ];

  for (const testCase of cases) {
    it(`${testCase.name} produces the same document as the UI`, async () => {
      await runParity(testCase);
    });
  }
});

describe('document tools — envelope and error paths', () => {
  it('vs_document_get returns the working document with changed: false', async () => {
    const session = await newSession();
    seed(session);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call<{ id: string }>('vs_document_get');
      expect(envelope).toMatchObject({ ok: true, changed: false });
      expect(envelope.result).toEqual(JSON.parse(JSON.stringify(session.document)));
      expect(envelope.result?.id).toBe(session.document.id);
    });
  });

  it('vs_document_history mirrors the graph counters', async () => {
    const session = await newSession();
    seed(session);
    session.graph.addElement('rect');
    session.graph.undo();

    await withHarness(session, async (harness) => {
      const envelope = await harness.call<{ undo: number; redo: number }>('vs_document_history');
      expect(envelope.ok).toBe(true);
      expect(envelope.result).toEqual({
        ...session.graph.getHistory(),
        canUndo: true,
        canRedo: true,
        transactionOpen: false,
      });
    });
  });

  it('undo with an empty history is state_conflict and changes nothing', async () => {
    // No seed: a fresh session has no history at all.
    const session = await newSession();
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_document_undo');
      expect(envelope.ok).toBe(false);
      expect(envelope.changed).toBe(false);
      expect(envelope.error?.code).toBe('state_conflict');
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('invalid SVG is rejected before any mutation', async () => {
    const session = await newSession();
    seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_document_import_svg', {
        svg: '<svg><rect',
        mode: 'insert',
      });
      expect(envelope.ok).toBe(false);
      expect(envelope.changed).toBe(false);
      expect(envelope.error?.code).toBe('invalid_input');
      expect(envelope.error?.message).toContain('Invalid SVG');
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('a malformed replace payload never touches the document', async () => {
    const session = await newSession();
    seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_document_replace', {
        document: { width: -5, elements: 'nope' },
      });
      expect(envelope.ok).toBe(false);
      expect(envelope.changed).toBe(false);
      expect(envelope.error?.code).toBe('invalid_input');
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('unknown arguments are rejected by the schema (strictObject)', async () => {
    const session = await newSession();
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const response = await harness.client.callTool({
        name: 'vs_document_create',
        arguments: { width: 10, height: 10, nope: true },
      });
      expect(response.isError).toBe(true);
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('transactions collapse several calls into ONE undo entry', async () => {
    const session = await newSession();
    const undoBefore = session.graph.getHistory().undo;

    await withHarness(session, async (harness) => {
      expect((await harness.call('vs_document_begin_transaction')).result).toMatchObject({
        open: true,
      });
      await harness.call('vs_element_add', { type: 'rect', id: 'el_t1' });
      await harness.call('vs_element_add', { type: 'rect', id: 'el_t2' });
      expect((await harness.call('vs_document_commit_transaction')).result).toMatchObject({
        open: true,
      });
      expect((await harness.call('vs_document_commit_transaction')).result).toMatchObject({
        open: false,
      });
    });

    expect(session.graph.getHistory().undo).toBe(undoBefore + 1);
    expect(session.document.elements).toHaveLength(2);
  });

  it('every document tool is listed by tools/list', async () => {
    const session = await newSession();
    await withHarness(session, async (harness) => {
      const tools = await harness.listTools();
      for (const name of [
        'vs_document_create',
        'vs_document_get',
        'vs_document_replace',
        'vs_document_clear',
        'vs_document_import_svg',
        'vs_document_undo',
        'vs_document_redo',
        'vs_document_history',
        'vs_document_begin_transaction',
        'vs_document_commit_transaction',
      ]) {
        expect(tools).toContain(name);
      }
    });
  });
});
