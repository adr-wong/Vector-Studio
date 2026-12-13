/**
 * Element group parity + envelope tests (contract §5, spec 05).
 *
 * Every parity case runs the SAME operation twice — once the UI way (the exact
 * `DocumentGraph` call the panel makes) and once through the MCP tool — on two
 * identically seeded sessions, then deep-compares the normalized documents.
 *
 * Strict TypeScript. No `any`.
 */

import { describe, expect, it } from 'vitest';

import type { DocumentGraph } from '../../host/scene-graph/graph.js';
import { getElementBounds } from '../../host/scene-graph/transform.js';
import { MemoryLibraryBackend } from '../../host/persistence/library-storage.js';
import { MemoryStateStore } from '../node-storage.js';
import { VectorStudioSession } from '../session.js';
import { expectSameDocument, withHarness } from '../test-harness.js';

interface Seed {
  rect: string;
  ellipse: string;
  text: string;
  path: string;
  line: string;
  polygon: string;
}

async function newSession(): Promise<VectorStudioSession> {
  return VectorStudioSession.create({
    persistence: new MemoryStateStore(),
    libraryBackend: new MemoryLibraryBackend(),
  });
}

/** Six elements covering every addable type, built the way the UI builds them. */
function seed(session: VectorStudioSession): Seed {
  const graph = session.graph;
  const rect = graph.addElement('rect');
  graph.restyleElement(rect.id, { x: 10, y: 10, width: 100, height: 60, fill: '#2563eb' });
  const ellipse = graph.addElement('ellipse');
  graph.restyleElement(ellipse.id, { cx: 200, cy: 90, rx: 40, ry: 25, fill: '#ef4444' });
  const text = graph.addElement('text');
  graph.restyleElement(text.id, { x: 30, y: 200, content: 'Hola', 'font-size': 18 });
  const path = graph.addElement('path');
  graph.restyleElement(path.id, { d: 'M 10 10 L 90 10 L 90 90 Z', fill: '#16a34a' });
  const line = graph.addElement('line');
  graph.restyleElement(line.id, { x1: 5, y1: 5, x2: 60, y2: 60, stroke: '#0f172a' });
  const polygon = graph.addElement('polygon');
  graph.restyleElement(polygon.id, { points: '10,10 50,10 30,40', fill: '#f59e0b' });
  session.persist();
  return {
    rect: rect.id,
    ellipse: ellipse.id,
    text: text.id,
    path: path.id,
    line: line.id,
    polygon: polygon.id,
  };
}

interface ParityCase {
  readonly name: string;
  /** The UI-side operation (the same host calls the panels make). */
  readonly ui: (graph: DocumentGraph, seed: Seed) => void;
  /** The MCP-side call, with ids taken from the MCP session's own seed. */
  readonly mcp: (seed: Seed) => { readonly tool: string; readonly args: Record<string, unknown> };
}

async function runParity(testCase: ParityCase): Promise<void> {
  const uiSession = await newSession();
  const uiSeed = seed(uiSession);
  testCase.ui(uiSession.graph, uiSeed);

  const mcpSession = await newSession();
  const mcpSeed = seed(mcpSession);
  const call = testCase.mcp(mcpSeed);
  await withHarness(mcpSession, async (harness) => {
    const envelope = await harness.call(call.tool, call.args);
    expect(envelope.ok, `${testCase.name} failed: ${JSON.stringify(envelope)}`).toBe(true);
    expect(envelope.changed, `${testCase.name} should report changed: true`).toBe(true);
  });

  expectSameDocument(uiSession.document, mcpSession.document);
}

describe('element tools — parity with the UI', () => {
  const cases: ParityCase[] = [
    {
      name: 'vs_element_add',
      ui: (graph) => {
        const element = graph.addElement('rect');
        graph.restyleElement(element.id, {
          x: 40,
          y: 40,
          width: 200,
          height: 120,
          fill: '#ef4444',
        });
      },
      mcp: () => ({
        tool: 'vs_element_add',
        args: {
          type: 'rect',
          id: 'el_added',
          properties: { x: 40, y: 40, width: 200, height: 120, fill: '#ef4444' },
        },
      }),
    },
    {
      name: 'vs_element_update',
      ui: (graph, s) => {
        graph.restyleElement(s.rect, { fill: '#000000', 'stroke-width': 5 });
      },
      mcp: (s) => ({
        tool: 'vs_element_update',
        args: { id: s.rect, properties: { fill: '#000000', 'stroke-width': 5 } },
      }),
    },
    {
      name: 'vs_element_move',
      ui: (graph, s) => {
        graph.moveElement(s.rect, 15, -7);
      },
      mcp: (s) => ({ tool: 'vs_element_move', args: { id: s.rect, dx: 15, dy: -7 } }),
    },
    {
      name: 'vs_element_set_position',
      ui: (graph, s) => {
        graph.setElementPosition(s.rect, 120, 45);
      },
      mcp: (s) => ({ tool: 'vs_element_set_position', args: { id: s.rect, x: 120, y: 45 } }),
    },
    {
      name: 'vs_element_resize',
      ui: (graph, s) => {
        graph.resizeElement(s.rect, 300, 90);
      },
      mcp: (s) => ({ tool: 'vs_element_resize', args: { id: s.rect, width: 300, height: 90 } }),
    },
    {
      // NOTE: the host's `scaleElement` only rewrites path/polygon geometry
      // (the UI scales rects through its resize handles → `resizeElement`),
      // so parity means the SAME limitation: a rect does not scale here.
      name: 'vs_element_scale',
      ui: (graph, s) => {
        const bounds = getElementBounds(graph.getElement(s.path)!);
        graph.scaleElement(s.path, 1.5, 2, bounds.centerX, bounds.centerY);
      },
      mcp: (s) => ({ tool: 'vs_element_scale', args: { id: s.path, sx: 1.5, sy: 2 } }),
    },
    {
      name: 'vs_element_rotate',
      ui: (graph, s) => {
        graph.rotateElement(s.rect, 30);
      },
      mcp: (s) => ({ tool: 'vs_element_rotate', args: { id: s.rect, degrees: 30 } }),
    },
    {
      name: 'vs_element_set_opacity',
      ui: (graph, s) => {
        graph.setElementOpacity(s.ellipse, 0.25);
      },
      mcp: (s) => ({ tool: 'vs_element_set_opacity', args: { id: s.ellipse, opacity: 0.25 } }),
    },
    {
      name: 'vs_element_set_font',
      ui: (graph, s) => {
        graph.setElementFont(s.text, { family: 'serif', size: 42 });
      },
      mcp: (s) => ({
        tool: 'vs_element_set_font',
        args: { id: s.text, family: 'serif', size: 42 },
      }),
    },
    {
      name: 'vs_element_set_content',
      ui: (graph, s) => {
        graph.setElementContent(s.text, 'Adiós');
      },
      mcp: (s) => ({ tool: 'vs_element_set_content', args: { id: s.text, content: 'Adiós' } }),
    },
    {
      name: 'vs_element_set_geometry',
      ui: (graph, s) => {
        graph.setElementGeometry(s.path, { d: 'M 5 5 L 50 5 L 50 50 Z' });
      },
      mcp: (s) => ({
        tool: 'vs_element_set_geometry',
        args: { id: s.path, d: 'M 5 5 L 50 5 L 50 50 Z' },
      }),
    },
    {
      name: 'vs_element_set_line_endpoint',
      ui: (graph, s) => {
        graph.setLineEndpoint(s.line, 'p2', 200, 150);
      },
      mcp: (s) => ({
        tool: 'vs_element_set_line_endpoint',
        args: { id: s.line, endpoint: 'p2', x: 200, y: 150 },
      }),
    },
    {
      name: 'vs_element_set_visibility',
      ui: (graph, s) => {
        graph.setElementVisibility(s.rect, false);
      },
      mcp: (s) => ({ tool: 'vs_element_set_visibility', args: { id: s.rect, visible: false } }),
    },
    {
      name: 'vs_element_set_locked',
      ui: (graph, s) => {
        graph.setElementLock(s.rect, true);
      },
      mcp: (s) => ({ tool: 'vs_element_set_locked', args: { id: s.rect, locked: true } }),
    },
    {
      name: 'vs_element_set_name',
      ui: (graph, s) => {
        graph.setElementName(s.rect, 'Hero shape');
      },
      mcp: (s) => ({ tool: 'vs_element_set_name', args: { id: s.rect, name: 'Hero shape' } }),
    },
    {
      name: 'vs_element_set_z_index',
      ui: (graph, s) => {
        graph.setElementZIndex(s.rect, 42);
      },
      mcp: (s) => ({ tool: 'vs_element_set_z_index', args: { id: s.rect, zIndex: 42 } }),
    },
    {
      name: 'vs_element_bring_to_front',
      ui: (graph, s) => {
        graph.bringToFront(s.path);
      },
      mcp: (s) => ({ tool: 'vs_element_bring_to_front', args: { id: s.path } }),
    },
    {
      name: 'vs_element_send_to_back',
      ui: (graph, s) => {
        graph.sendToBack(s.ellipse);
      },
      mcp: (s) => ({ tool: 'vs_element_send_to_back', args: { id: s.ellipse } }),
    },
    {
      name: 'vs_element_move_z',
      ui: (graph, s) => {
        graph.moveElementZ(s.rect, 'up');
      },
      mcp: (s) => ({ tool: 'vs_element_move_z', args: { id: s.rect, direction: 'up' } }),
    },
    {
      name: 'vs_element_duplicate',
      ui: (graph, s) => {
        graph.duplicateElement(s.rect);
      },
      mcp: (s) => ({ tool: 'vs_element_duplicate', args: { id: s.rect } }),
    },
    {
      name: 'vs_element_remove',
      ui: (graph, s) => {
        graph.removeElement(s.ellipse);
      },
      mcp: (s) => ({ tool: 'vs_element_remove', args: { id: s.ellipse } }),
    },
    {
      name: 'vs_element_group',
      ui: (graph, s) => {
        graph.groupElements([s.rect, s.ellipse]);
      },
      mcp: (s) => ({ tool: 'vs_element_group', args: { ids: [s.rect, s.ellipse] } }),
    },
    {
      name: 'vs_element_align',
      ui: (graph, s) => {
        graph.alignElements([s.rect, s.ellipse, s.text], 'left');
      },
      mcp: (s) => ({
        tool: 'vs_element_align',
        args: { ids: [s.rect, s.ellipse, s.text], alignment: 'left' },
      }),
    },
    {
      name: 'vs_element_distribute',
      ui: (graph, s) => {
        graph.distributeElements([s.rect, s.ellipse, s.text], 'horizontal');
      },
      mcp: (s) => ({
        tool: 'vs_element_distribute',
        args: { ids: [s.rect, s.ellipse, s.text], axis: 'horizontal' },
      }),
    },
  ];

  for (const testCase of cases) {
    it(`${testCase.name} produces the same document as the UI`, async () => {
      await runParity(testCase);
    });
  }

  it('vs_element_ungroup produces the same document as the UI', async () => {
    const uiSession = await newSession();
    const uiSeed = seed(uiSession);
    const uiGroup = uiSession.graph.groupElements([uiSeed.rect, uiSeed.ellipse]);
    expect(uiGroup).toBeDefined();
    uiSession.graph.ungroupElement(uiGroup!);

    const mcpSession = await newSession();
    const mcpSeed = seed(mcpSession);
    await withHarness(mcpSession, async (harness) => {
      const grouped = await harness.call<{ groupId: string }>('vs_element_group', {
        ids: [mcpSeed.rect, mcpSeed.ellipse],
      });
      expect(grouped.ok, JSON.stringify(grouped)).toBe(true);
      const groupId = grouped.result?.groupId;
      expect(groupId).toBeDefined();

      const envelope = await harness.call('vs_element_ungroup', { id: groupId });
      expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
      expect(envelope.changed).toBe(true);
    });

    expectSameDocument(uiSession.document, mcpSession.document);
  });
});

describe('element tools — envelope, errors and read paths', () => {
  it('vs_element_get returns the element with changed: false', async () => {
    const session = await newSession();
    const ids = seed(session);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call<{ id: string; type: string }>('vs_element_get', {
        id: ids.rect,
      });
      expect(envelope).toMatchObject({ ok: true, changed: false });
      expect(envelope.result).toMatchObject({ id: ids.rect, type: 'rect' });
      expect(envelope.result).toEqual(structuredClone(session.graph.getElement(ids.rect)));
    });
  });

  it('vs_element_list returns z-ordered summaries with bounds', async () => {
    const session = await newSession();
    const ids = seed(session);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call<{
        elements: { id: string; bounds: unknown }[];
        count: number;
      }>('vs_element_list');
      expect(envelope.ok).toBe(true);
      expect(envelope.result?.count).toBe(6);
      const first = envelope.result?.elements[0];
      expect(first?.id).toBe(ids.rect); // z-order: first added is backmost
      expect(first?.bounds).toEqual({
        x: 10,
        y: 10,
        width: 100,
        height: 60,
      });
    });
  });

  it('vs_element_bounds matches the host bounding box (single and union)', async () => {
    const session = await newSession();
    const ids = seed(session);
    const single = getElementBounds(session.graph.getElement(ids.rect)!);
    const unionBox = [ids.rect, ids.ellipse].reduce(
      (box, id) => {
        const other = getElementBounds(session.graph.getElement(id)!);
        return {
          x: Math.min(box.x, other.x),
          y: Math.min(box.y, other.y),
          right: Math.max(box.right, other.right),
          bottom: Math.max(box.bottom, other.bottom),
        };
      },
      { ...single },
    );

    await withHarness(session, async (harness) => {
      const one = await harness.call<{ x: number; y: number; width: number; height: number }>(
        'vs_element_bounds',
        { id: ids.rect },
      );
      expect(one.result).toMatchObject({
        x: single.x,
        y: single.y,
        width: single.width,
        height: single.height,
      });

      const many = await harness.call<{ width: number; height: number }>('vs_element_bounds', {
        ids: [ids.rect, ids.ellipse],
      });
      expect(many.result).toMatchObject({
        width: unionBox.right - unionBox.x,
        height: unionBox.bottom - unionBox.y,
      });
    });
  });

  it('an unknown element id is not_found and changes nothing', async () => {
    const session = await newSession();
    seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_element_move', { id: 'el_nope', dx: 1, dy: 1 });
      expect(envelope.ok).toBe(false);
      expect(envelope.changed).toBe(false);
      expect(envelope.error).toMatchObject({
        code: 'not_found',
        subject: { type: 'element', id: 'el_nope' },
      });
      expect(envelope.error?.message).toContain('el_nope');
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('a locked element is an accepted no-op with reason "locked"', async () => {
    const session = await newSession();
    const ids = seed(session);
    session.graph.setElementLock(ids.rect, true);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_element_move', { id: ids.rect, dx: 10, dy: 10 });
      expect(envelope).toMatchObject({ ok: true, changed: false, reason: 'locked' });

      const rename = await harness.call('vs_element_set_name', { id: ids.rect, name: 'X' });
      expect(rename).toMatchObject({ ok: true, changed: false, reason: 'locked' });
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('vs_element_scale mirrors the host: rects do not scale (paths do)', async () => {
    // `scaleElementProperties` only rewrites path/polygon geometry — a latent
    // host limitation the parity suite must reproduce, not paper over.
    const session = await newSession();
    const ids = seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const rectScale = await harness.call('vs_element_scale', { id: ids.rect, sx: 2, sy: 2 });
      expect(rectScale).toMatchObject({ ok: true, changed: false });

      const pathScale = await harness.call('vs_element_scale', { id: ids.path, sx: 2, sy: 2 });
      expect(pathScale).toMatchObject({ ok: true, changed: true });
    });
    expect(JSON.stringify(session.document)).not.toBe(before);
  });

  it('invalid geometry is rejected before any mutation', async () => {
    const session = await newSession();
    const ids = seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const wrongType = await harness.call('vs_element_update', {
        id: ids.rect,
        properties: { d: 'M 0 0 L 10 10' },
      });
      expect(wrongType).toMatchObject({ ok: false, changed: false });
      expect(wrongType.error?.code).toBe('invalid_input');

      const broken = await harness.call('vs_element_set_geometry', {
        id: ids.path,
        d: 'M 10',
      });
      expect(broken).toMatchObject({ ok: false, changed: false });
      expect(broken.error?.code).toBe('invalid_input');
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('wrong element type for a typed tool is invalid_input', async () => {
    const session = await newSession();
    const ids = seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_element_set_content', {
        id: ids.rect,
        content: 'nope',
      });
      expect(envelope).toMatchObject({ ok: false, changed: false });
      expect(envelope.error?.code).toBe('invalid_input');
      expect(envelope.error?.message).toContain('not a text element');
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('align needs ≥ 2 elements (state_conflict)', async () => {
    const session = await newSession();
    const ids = seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_element_align', {
        ids: [ids.rect],
        alignment: 'left',
      });
      expect(envelope).toMatchObject({ ok: false, changed: false });
      expect(envelope.error?.code).toBe('state_conflict');
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('a duplicate client id is state_conflict', async () => {
    const session = await newSession();
    const ids = seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_element_add', { type: 'rect', id: ids.rect });
      expect(envelope).toMatchObject({ ok: false, changed: false });
      expect(envelope.error?.code).toBe('state_conflict');
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('unknown arguments are rejected by the schema (strictObject)', async () => {
    const session = await newSession();
    const ids = seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const response = await harness.client.callTool({
        name: 'vs_element_move',
        arguments: { id: ids.rect, dx: 1, dy: 1, dz: 3 },
      });
      expect(response.isError).toBe(true);
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('every element tool is listed by tools/list', async () => {
    const session = await newSession();
    await withHarness(session, async (harness) => {
      const tools = await harness.listTools();
      for (const name of [
        'vs_element_add',
        'vs_element_get',
        'vs_element_list',
        'vs_element_bounds',
        'vs_element_update',
        'vs_element_move',
        'vs_element_set_position',
        'vs_element_resize',
        'vs_element_scale',
        'vs_element_rotate',
        'vs_element_set_opacity',
        'vs_element_set_font',
        'vs_element_set_content',
        'vs_element_set_geometry',
        'vs_element_set_line_endpoint',
        'vs_element_set_visibility',
        'vs_element_set_locked',
        'vs_element_set_name',
        'vs_element_set_z_index',
        'vs_element_bring_to_front',
        'vs_element_send_to_back',
        'vs_element_move_z',
        'vs_element_remove',
        'vs_element_duplicate',
        'vs_element_group',
        'vs_element_ungroup',
        'vs_element_align',
        'vs_element_distribute',
      ]) {
        expect(tools).toContain(name);
      }
      // Exact totals are the inventory test's job (it owns the contract count).
      expect(tools.length).toBeGreaterThanOrEqual(38);
    });
  });
});
