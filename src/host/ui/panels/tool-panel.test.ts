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

describe('ToolPanel — Align popover icons: correct glyph + ONE standard footprint (T051)', () => {
  /** label → the guide stroke that MUST render on that icon (semantics). */
  const ALIGN_GUIDES: Record<string, string> = {
    'Izq.': 'M2 2v20', // vertical line on the LEFT edge → align left
    Centro: 'M12 2v20', // vertical line in the MIDDLE → horizontal centering
    'Der.': 'M22 22V2', // vertical line on the RIGHT edge → align right
    Arriba: 'M22 2H2', // horizontal line on the TOP edge → align top
    Medio: 'M2 12h20', // horizontal line in the MIDDLE → vertical centering
    Abajo: 'M22 22H2', // horizontal line on the BOTTOM edge → align bottom
  };

  /** The standard footprint (T051): centered 20×20 box of the 24×24 viewBox. */
  const STANDARD_BOX = { x0: 2, y0: 2, x1: 22, y1: 22 };

  let graph: DocumentGraph;
  let selection: Selection;
  let root: HTMLElement;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    const ids = [graph.addElement('rect').id, graph.addElement('rect').id];
    selection = new Selection();
    selection.set(ids);

    const container = document.createElement('div');
    document.body.appendChild(container);
    root = new ToolPanel({ container }, graph, selection).getElement();
  });

  /** The popover's 9 icons: the `Align ▾` trigger + 6 align + 2 distribute. */
  const popoverIcons = (): SVGSVGElement[] =>
    Array.from(root.querySelectorAll('.vs-align-wrap svg'));

  it('renders each align icon with ITS guide stroke and none of the other five', () => {
    for (const [label, guide] of Object.entries(ALIGN_GUIDES)) {
      const svg = button(root, label).querySelector('svg');
      if (!svg) throw new Error(`no svg in button "${label}"`);
      const markup = svg.outerHTML;
      expect(markup, `"${label}" guide`).toContain(`d="${guide}"`);
      for (const [other, otherGuide] of Object.entries(ALIGN_GUIDES)) {
        if (other === label) continue;
        expect(markup, `"${label}" must not carry "${other}"'s guide`).not.toContain(
          `d="${otherGuide}"`,
        );
      }
    }
  });

  it('all 9 popover icons declare the shared 16×16 shell (toolbar standard)', () => {
    const icons = popoverIcons();
    expect(icons).toHaveLength(9); // trigger + 6 align + 2 distribute
    for (const svg of icons) {
      expect(svg.getAttribute('width')).toBe('16');
      expect(svg.getAttribute('height')).toBe('16');
      expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
    }
  });

  it('all 9 popover icons occupy the SAME centered 20×20 box (T051)', () => {
    for (const svg of popoverIcons()) {
      expect(declaredFootprint(svg)).toEqual(STANDARD_BOX);
    }
  });
});

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * jsdom does not implement SVGGraphicsElement.getBBox, so the footprint is
 * computed from the DECLARED coordinates instead (equivalent measurement):
 * every `d` command is walked to absolute space (rects contribute their
 * declared box), and the corner arcs (a/A) and cubics (c/C) of these glyphs
 * are quarter/rounded segments that stay inside the endpoint box — so the
 * result equals the browser's real getBBox (cross-checked with Playwright in
 * the T051 smoke: the 9 real bboxes are identical 20×20).
 */
function declaredFootprint(svg: SVGSVGElement): Box {
  const box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const add = (x: number, y: number): void => {
    box.x0 = Math.min(box.x0, x);
    box.y0 = Math.min(box.y0, y);
    box.x1 = Math.max(box.x1, x);
    box.y1 = Math.max(box.y1, y);
  };

  for (const shape of Array.from(svg.children)) {
    const tag = shape.tagName.toLowerCase();
    if (tag === 'rect') {
      const x = Number(shape.getAttribute('x') ?? 0);
      const y = Number(shape.getAttribute('y') ?? 0);
      add(x, y);
      add(x + Number(shape.getAttribute('width')), y + Number(shape.getAttribute('height')));
    } else if (tag === 'path') {
      const d = shape.getAttribute('d');
      if (d) pathBox(d, add);
    } else {
      throw new Error(`unsupported icon shape "${tag}" (add it to declaredFootprint)`);
    }
  }
  return box;
}

/** Walk one path `d` (M/L/H/V/C/A, abs+rel) feeding every point to `add`. */
function pathBox(d: string, add: (x: number, y: number) => void): void {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  const isLetter = (t: string): boolean => /^[a-z]$/i.test(t);
  let i = 0;
  let x = 0;
  let y = 0;
  let cmd = '';
  const num = (): number => Number(tokens[i++]);

  while (i < tokens.length) {
    if (isLetter(tokens[i])) {
      cmd = tokens[i];
      i += 1;
    }
    if (cmd === '') throw new Error(`icon path without a command: "${d}"`);
    const upper = cmd.toUpperCase();
    const rel = cmd !== upper;
    if (upper === 'Z') {
      add(x, y);
      cmd = '';
    } else if (upper === 'M' || upper === 'L') {
      const nx = num();
      const ny = num();
      x = rel ? x + nx : nx;
      y = rel ? y + ny : ny;
      add(x, y);
      if (upper === 'M') cmd = rel ? 'l' : 'L'; // implicit lineto
    } else if (upper === 'H') {
      x = rel ? x + num() : num();
      add(x, y);
    } else if (upper === 'V') {
      y = rel ? y + num() : num();
      add(x, y);
    } else if (upper === 'C') {
      const c1x = num();
      const c1y = num();
      const c2x = num();
      const c2y = num();
      const nx = num();
      const ny = num();
      add(rel ? x + c1x : c1x, rel ? y + c1y : c1y);
      add(rel ? x + c2x : c2x, rel ? y + c2y : c2y);
      x = rel ? x + nx : nx;
      y = rel ? y + ny : ny;
      add(x, y);
    } else if (upper === 'A') {
      num(); // rx
      num(); // ry
      num(); // x-axis-rotation
      num(); // large-arc-flag
      num(); // sweep-flag
      const nx = num();
      const ny = num();
      add(x, y); // corner arcs stay inside the endpoint box (see docstring)
      x = rel ? x + nx : nx;
      y = rel ? y + ny : ny;
      add(x, y);
    } else {
      throw new Error(`unsupported path command "${cmd}" in "${d}"`);
    }
  }
}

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
