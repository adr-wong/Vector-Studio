/**
 * src/host/ui/panels/tool-panel.test.ts — Phase 4.6:
 * - A4: the panel's Delete and Duplicate actions operate on the WHOLE
 *   selection (not only the primary), each as exactly ONE history entry.
 * - B1/B2: the arrange section exposes the full align (6) + distribute (2)
 *   graph API as buttons enabled only with ≥2 elements selected, each action
 *   producing exactly ONE undo entry.
 *
 * Strict TypeScript. No `any`.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { DocumentGraph } from '../../scene-graph/graph.js';
import { Selection } from '../../scene-graph/selection.js';
import { ToolPanel } from './tool-panel.js';

/** Find a panel button by its visible label. */
function button(root: HTMLElement, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find((b) => b.textContent === label);
  if (!found) throw new Error(`button "${label}" not found`);
  return found;
}

describe('ToolPanel — whole-selection delete/duplicate (Phase 4.6 A4)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let root: HTMLElement;
  let rectA: string;
  let rectB: string;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    rectA = graph.addElement('rect').id;
    rectB = graph.addElement('rect').id;

    // Selected BEFORE the panel exists so both action buttons are enabled.
    selection = new Selection();
    selection.set([rectA, rectB]);

    const container = document.createElement('div');
    document.body.appendChild(container);
    root = new ToolPanel({ container }, graph, selection).getElement();
  });

  it('Delete removes EVERY selected element in one undo entry', () => {
    const before = graph.getHistory().undo;

    button(root, 'Delete').click();

    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(selection.isEmpty).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 1);

    graph.undo();
    expect(graph.getElementsSortedByZ()).toHaveLength(2);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('Duplicate copies EVERY selected element in one undo entry and selects the copies', () => {
    const before = graph.getHistory().undo;

    button(root, 'Duplicate').click();

    expect(graph.getElementsSortedByZ()).toHaveLength(4);
    expect(graph.getHistory().undo).toBe(before + 1);

    // The copies (not the originals) are the new selection.
    expect(selection.size).toBe(2);
    const selected = new Set(selection.idsSnapshot);
    expect(selected.has(rectA)).toBe(false);
    expect(selected.has(rectB)).toBe(false);

    graph.undo();
    expect(graph.getElementsSortedByZ()).toHaveLength(2);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('with a single element selected the actions behave exactly as before', () => {
    selection.set([rectA]);
    const before = graph.getHistory().undo;

    button(root, 'Duplicate').click();
    expect(graph.getElementsSortedByZ()).toHaveLength(3);
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(selection.size).toBe(1);
    expect(selection.primary).not.toBe(rectA);

    button(root, 'Delete').click();
    expect(graph.getElementsSortedByZ()).toHaveLength(2);
    expect(selection.isEmpty).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 2);
  });
});

describe('ToolPanel — arrange section: align / distribute (Phase 4.6 B1+B2)', () => {
  /** The full B2 surface: 6 align modes + 2 distribute axes. */
  const ALIGN_LABELS = ['Izq.', 'Centro', 'Der.', 'Arriba', 'Medio', 'Abajo'];
  const DISTRIBUTE_LABELS = ['Distribuir horizontal', 'Distribuir vertical'];
  const ARRANGE_LABELS = [...ALIGN_LABELS, ...DISTRIBUTE_LABELS];

  let graph: DocumentGraph;
  let selection: Selection;
  let root: HTMLElement;
  let ids: string[];

  /** Re-dispatch the app's selection → graph forward (see app.ts wiring). */
  const notifySelection = (): void => {
    graph.dispatchEvent(new CustomEvent('selectionchange'));
  };

  const arrangeButtons = (): HTMLButtonElement[] => ARRANGE_LABELS.map((l) => button(root, l));

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    ids = [graph.addElement('rect').id, graph.addElement('rect').id, graph.addElement('rect').id];
    // Space them out (default rect is 100×60) so align/distribute is meaningful.
    graph.setElementPosition(ids[0], 0, 0);
    graph.setElementPosition(ids[1], 100, 50);
    graph.setElementPosition(ids[2], 200, 100);

    selection = new Selection();
    selection.set([ids[0], ids[1], ids[2]]);

    const container = document.createElement('div');
    document.body.appendChild(container);
    root = new ToolPanel({ container }, graph, selection).getElement();
  });

  it('presents all 8 buttons (6 align + 2 distribute)', () => {
    const all = Array.from(root.querySelectorAll('button'));
    for (const label of ARRANGE_LABELS) {
      const matches = all.filter((b) => b.textContent === label);
      expect(matches, `button "${label}"`).toHaveLength(1);
    }
    expect(ARRANGE_LABELS).toHaveLength(8);
  });

  it('disabled with 0 or 1 selected (and with a reference-only selection), enabled with ≥2', () => {
    const btns = arrangeButtons();

    // 3 selected in beforeEach → enabled.
    expect(btns.every((b) => !b.disabled)).toBe(true);

    selection.set([]);
    notifySelection();
    expect(btns.every((b) => b.disabled)).toBe(true);

    selection.set([ids[0]]);
    notifySelection();
    expect(btns.every((b) => b.disabled)).toBe(true);

    // Reference image only: no elements → disabled.
    selection.selectReference('ref_1');
    notifySelection();
    expect(btns.every((b) => b.disabled)).toBe(true);

    selection.set([ids[0], ids[1]]);
    notifySelection();
    expect(btns.every((b) => !b.disabled)).toBe(true);
  });

  it('each align button executes its mode as exactly ONE undo entry that undo restores', () => {
    selection.set([ids[0], ids[1]]);
    notifySelection();

    const x = (id: string): number => (graph.getElement(id)?.properties.x as number) ?? 0;
    const y = (id: string): number => (graph.getElement(id)?.properties.y as number) ?? 0;

    // label → assertion over the two selected rects (100 wide, 60 tall).
    const expectations: Array<{ label: string; verify: () => void }> = [
      { label: 'Izq.', verify: () => [x(ids[0]), x(ids[1])].forEach((v) => expect(v).toBe(0)) },
      {
        label: 'Der.',
        verify: () => [x(ids[0]) + 100, x(ids[1]) + 100].forEach((v) => expect(v).toBe(200)),
      },
      {
        label: 'Centro',
        verify: () => expect(x(ids[0]) + 50).toBe(x(ids[1]) + 50),
      },
      { label: 'Arriba', verify: () => [y(ids[0]), y(ids[1])].forEach((v) => expect(v).toBe(0)) },
      {
        label: 'Abajo',
        verify: () => [y(ids[0]) + 60, y(ids[1]) + 60].forEach((v) => expect(v).toBe(110)),
      },
      { label: 'Medio', verify: () => expect(y(ids[0]) + 30).toBe(y(ids[1]) + 30) },
    ];

    for (const { label, verify } of expectations) {
      // Reset geometry (these resets push their own history entries — captured below).
      graph.setElementPosition(ids[0], 0, 0);
      graph.setElementPosition(ids[1], 100, 50);
      const before = graph.getHistory().undo;

      button(root, label).click();

      verify();
      expect(graph.getHistory().undo, `undo entries after "${label}"`).toBe(before + 1);

      graph.undo();
      expect(x(ids[0]), `undo restores "${label}"`).toBe(0);
      expect(x(ids[1]), `undo restores "${label}"`).toBe(100);
      expect(y(ids[0]), `undo restores "${label}"`).toBe(0);
      expect(y(ids[1]), `undo restores "${label}"`).toBe(50);
      expect(graph.getHistory().undo).toBe(before);
    }
  });

  it('Distribuir horizontal spaces the 3 selected rects evenly in ONE undo entry', () => {
    graph.setElementPosition(ids[0], 0, 0);
    graph.setElementPosition(ids[1], 100, 0);
    graph.setElementPosition(ids[2], 400, 0);
    selection.set(ids);
    notifySelection();
    const before = graph.getHistory().undo;

    button(root, 'Distribuir horizontal').click();

    const centers = ids.map((id) => (graph.getElement(id)?.properties.x as number) + 50);
    expect(centers[1] - centers[0]).toBeCloseTo(centers[2] - centers[1], 5);
    expect(graph.getHistory().undo).toBe(before + 1);

    graph.undo();
    expect(graph.getElement(ids[1])?.properties.x).toBe(100);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('Distribuir vertical spaces the 3 selected rects evenly in ONE undo entry', () => {
    graph.setElementPosition(ids[0], 0, 0);
    graph.setElementPosition(ids[1], 0, 100);
    graph.setElementPosition(ids[2], 0, 400);
    selection.set(ids);
    notifySelection();
    const before = graph.getHistory().undo;

    button(root, 'Distribuir vertical').click();

    const centers = ids.map((id) => (graph.getElement(id)?.properties.y as number) + 30);
    expect(centers[1] - centers[0]).toBeCloseTo(centers[2] - centers[1], 5);
    expect(graph.getHistory().undo).toBe(before + 1);

    graph.undo();
    expect(graph.getElement(ids[1])?.properties.y).toBe(100);
    expect(graph.getHistory().undo).toBe(before);
  });
});

describe('ToolPanel — distribute scope: selection vs page (ticket T029)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let root: HTMLElement;
  let ids: string[];

  /** Re-dispatch the app's selection → graph forward (see app.ts wiring). */
  const notifySelection = (): void => {
    graph.dispatchEvent(new CustomEvent('selectionchange'));
  };

  const x = (id: string): number => graph.getElement(id)?.properties.x ?? 0;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument(); // default page: 800×600
    ids = [graph.addElement('rect').id, graph.addElement('rect').id, graph.addElement('rect').id];
    // Default rect is 100×60; evenly spaced centers → selection scope is a no-op.
    graph.setElementPosition(ids[0], 0, 0);
    graph.setElementPosition(ids[1], 100, 50);
    graph.setElementPosition(ids[2], 200, 100);

    selection = new Selection();
    selection.set(ids);

    const container = document.createElement('div');
    document.body.appendChild(container);
    root = new ToolPanel({ container }, graph, selection).getElement();
  });

  it('offers a Selección/Página toggle defaulting to Selección (aria-pressed)', () => {
    const sel = button(root, 'Selección');
    const page = button(root, 'Página');

    expect(sel.getAttribute('aria-pressed')).toBe('true');
    expect(page.getAttribute('aria-pressed')).toBe('false');

    page.click();
    expect(sel.getAttribute('aria-pressed')).toBe('false');
    expect(page.getAttribute('aria-pressed')).toBe('true');

    sel.click();
    expect(sel.getAttribute('aria-pressed')).toBe('true');
    expect(page.getAttribute('aria-pressed')).toBe('false');
  });

  it('the default (Selección) scope keeps the selection-space behavior', () => {
    button(root, 'Distribuir horizontal').click();

    // Centers 50/150/250 are already even inside the selection → unchanged.
    expect(ids.map((id) => x(id) + 50)).toEqual([50, 150, 250]);
  });

  it('switching the scope to Página distributes across the whole page', () => {
    button(root, 'Página').click();
    button(root, 'Distribuir horizontal').click();

    // 800pt page, 100-wide rects → inset 50 → centers 50/400/750.
    expect(ids.map((id) => x(id))).toEqual([0, 350, 700]);
  });

  it('the scope toggle itself is not gated by the selection (only Distribuir is)', () => {
    selection.set([]);
    notifySelection();

    expect(button(root, 'Distribuir horizontal').disabled).toBe(true);
    expect(button(root, 'Distribuir vertical').disabled).toBe(true);
    expect(button(root, 'Selección').disabled).toBe(false);
    expect(button(root, 'Página').disabled).toBe(false);
  });
});

describe('ToolPanel — Polygon button draw-mode hook (plan B2 / T-S3)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let container: HTMLDivElement;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  it('without the hook the Polygon button inserts the default hexagon and selects it (spec 02:21)', () => {
    const root = new ToolPanel({ container }, graph, selection).getElement();
    const before = graph.getHistory().undo;

    button(root, 'Polygon').click();

    const els = graph.getElementsSortedByZ();
    expect(els).toHaveLength(1);
    expect(els[0].type).toBe('polygon');
    expect(els[0].properties.points).toBe('75,50 125,50 150,95 125,140 75,140 50,95');
    expect(selection.idsSnapshot).toEqual([els[0].id]);
    expect(graph.getHistory().undo).toBe(before + 1);
  });

  it('with the hook the Polygon button starts the drawing session and inserts nothing', () => {
    let calls = 0;
    const root = new ToolPanel(
      {
        container,
        onStartPolygonDraw: () => {
          calls += 1;
        },
      },
      graph,
      selection,
    ).getElement();
    const before = graph.getHistory().undo;

    button(root, 'Polygon').click();

    expect(calls).toBe(1);
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(selection.isEmpty).toBe(true);
  });

  it('the hook is scoped to Polygon: the other add buttons keep inserting defaults', () => {
    let calls = 0;
    const root = new ToolPanel(
      {
        container,
        onStartPolygonDraw: () => {
          calls += 1;
        },
      },
      graph,
      selection,
    ).getElement();

    button(root, 'Rectangle').click();

    expect(calls).toBe(0);
    expect(graph.getElementsSortedByZ().map((e) => e.type)).toEqual(['rect']);
  });
});

describe('ToolPanel — path draw hook (plan B3 fase 1 / T-S5)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let container: HTMLDivElement;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  it('without the hook the Path button inserts the default path and selects it (spec 02:21)', () => {
    const root = new ToolPanel({ container }, graph, selection).getElement();
    const before = graph.getHistory().undo;

    button(root, 'Path').click();

    const els = graph.getElementsSortedByZ();
    expect(els).toHaveLength(1);
    expect(els[0].type).toBe('path');
    expect(els[0].properties.d).toBe('M 50 110 C 50 40 150 40 150 110 Z');
    expect(selection.idsSnapshot).toEqual([els[0].id]);
    expect(graph.getHistory().undo).toBe(before + 1);
  });

  it('with the hook the Path button starts the drawing session and inserts nothing', () => {
    let calls = 0;
    const root = new ToolPanel(
      {
        container,
        onStartPathDraw: () => {
          calls += 1;
        },
      },
      graph,
      selection,
    ).getElement();
    const before = graph.getHistory().undo;

    button(root, 'Path').click();

    expect(calls).toBe(1);
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(selection.isEmpty).toBe(true);
  });

  it('the hook is scoped to Path: the other add buttons keep inserting defaults', () => {
    let calls = 0;
    const root = new ToolPanel(
      {
        container,
        onStartPathDraw: () => {
          calls += 1;
        },
      },
      graph,
      selection,
    ).getElement();

    button(root, 'Rectangle').click();

    expect(calls).toBe(0);
    expect(graph.getElementsSortedByZ().map((e) => e.type)).toEqual(['rect']);
  });

  it('every add button fires onToolChange BEFORE its own action (switching tools)', () => {
    const order: string[] = [];
    const root = new ToolPanel(
      {
        container,
        onToolChange: () => order.push('tool-change'),
        onStartPathDraw: () => order.push('path-draw'),
      },
      graph,
      selection,
    ).getElement();

    // Path: the deactivation comes first, then the draw session starts.
    button(root, 'Path').click();
    expect(order).toEqual(['tool-change', 'path-draw']);
    expect(graph.getElementsSortedByZ()).toHaveLength(0);

    // Any other tool: deactivation + the default insertion (spec 02:21).
    order.length = 0;
    button(root, 'Rectangle').click();
    expect(order).toEqual(['tool-change']);
    expect(graph.getElementsSortedByZ().map((e) => e.type)).toEqual(['rect']);
  });
});

describe('ToolPanel — tool-change hook (plan B2 / T-S4)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let container: HTMLDivElement;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  it('every add button fires onToolChange BEFORE its own action (switching tools)', () => {
    const order: string[] = [];
    const root = new ToolPanel(
      {
        container,
        onToolChange: () => order.push('tool-change'),
        onStartPolygonDraw: () => order.push('polygon-draw'),
      },
      graph,
      selection,
    ).getElement();

    // Polygon: the deactivation comes first, then the draw session starts.
    button(root, 'Polygon').click();
    expect(order).toEqual(['tool-change', 'polygon-draw']);
    expect(graph.getElementsSortedByZ()).toHaveLength(0);

    // Any other tool: deactivation + the default insertion (spec 02:21).
    order.length = 0;
    button(root, 'Rectangle').click();
    expect(order).toEqual(['tool-change']);
    expect(graph.getElementsSortedByZ().map((e) => e.type)).toEqual(['rect']);
  });
});
