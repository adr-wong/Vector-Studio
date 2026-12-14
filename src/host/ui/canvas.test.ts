/**
 * src/host/ui/canvas.test.ts — Ticket 021: a pointer gesture on the canvas is
 * exactly one history entry (element drag, plain selection, released-outside
 * safety net).
 *
 * jsdom does not implement `SVGSVGElement.createSVGPoint()` / `getScreenCTM()`,
 * so minimal identity stubs are installed on the prototype before each test.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest';
import { DocumentGraph } from '../scene-graph/graph.js';
import { Selection } from '../scene-graph/selection.js';
import { getElementBounds } from '../scene-graph/transform.js';
import { parsePoints } from '../../shared/geometry/points.js';
import { parsePathModel } from '../../shared/geometry/path-model.js';
import { translatePathData, validatePathData } from '../../shared/geometry/path-data.js';
import { CanvasRenderer } from './canvas.js';
import { hitTestPath } from './path-hits.js';
import { PATH_CONTEXT_MENU_SELECTOR, type PathMenuAction } from './path-context-menu.js';

type PointerEventCtor = new (type: string, init?: PointerEventInit) => Event;

/** jsdom lacks `PointerEvent`; fall back to a MouseEvent with the same type. */
function pointerEvent(type: string, init: PointerEventInit): Event {
  const ctor = (window as unknown as { PointerEvent?: PointerEventCtor }).PointerEvent;
  if (ctor) return new ctor(type, init);
  return new MouseEvent(type, init);
}

interface StubMatrix {
  inverse(): StubMatrix;
}

interface StubPoint {
  x: number;
  y: number;
  matrixTransform(m: StubMatrix): StubPoint;
}

/** Identity CTM: screen space === SVG user space === document space. */
const identityMatrix: StubMatrix = { inverse: () => identityMatrix };

class IdentityPoint implements StubPoint {
  x = 0;
  y = 0;

  matrixTransform(_m: StubMatrix): StubPoint {
    const p = new IdentityPoint();
    p.x = this.x;
    p.y = this.y;
    return p;
  }
}

beforeAll(() => {
  const proto = window.SVGSVGElement.prototype as unknown as {
    createSVGPoint?: () => StubPoint;
    getScreenCTM?: () => StubMatrix;
  };
  proto.createSVGPoint = () => new IdentityPoint();
  proto.getScreenCTM = () => identityMatrix;
});

describe('CanvasRenderer — one history entry per pointer gesture (ticket 021)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let container: HTMLDivElement;
  let svg: SVGSVGElement;
  let rectId: string;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    // Default rect: x=50, y=50, width=100, height=60.
    rectId = graph.addElement('rect').id;

    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    new CanvasRenderer({ container }, graph, selection);

    const found = container.querySelector('svg');
    expect(found).not.toBeNull();
    svg = found as SVGSVGElement;
  });

  it('pointerdown + several pointermove + pointerup on an element = exactly one entry; one undo restores the start position', () => {
    const before = graph.getHistory().undo;
    const startX = graph.getElement(rectId)!.properties.x!;
    const startY = graph.getElement(rectId)!.properties.y!;

    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 75, clientY: 65, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 90, clientY: 70, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 110, clientY: 80, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 110, clientY: 80, buttons: 0 }),
    );

    // Whole drag coalesced into a single history entry.
    expect(graph.getHistory().undo).toBe(before + 1);

    const el = graph.getElement(rectId)!;
    expect(el.properties.x).toBe(startX + 50); // 60 → 110
    expect(el.properties.y).toBe(startY + 20); // 60 → 80

    // One undo rolls the entire gesture back.
    graph.undo();
    expect(graph.getElement(rectId)!.properties.x).toBe(startX);
    expect(graph.getElement(rectId)!.properties.y).toBe(startY);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('pointerdown + pointerup without moving (plain selection) creates no history entry', () => {
    const before = graph.getHistory().undo;

    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 60, clientY: 60, buttons: 0 }),
    );

    expect(graph.getHistory().undo).toBe(before);
    expect(selection.primary).toBe(rectId); // selection did happen
  });

  it('pointerup dispatched on window (never reaching the svg) closes the gesture via the safety listener', () => {
    const before = graph.getHistory().undo;
    const startX = graph.getElement(rectId)!.properties.x!;

    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 85, clientY: 60, buttons: 1 }),
    );
    // Released over another widget: the svg-level pointerup never fires.
    window.dispatchEvent(pointerEvent('pointerup', { clientX: 85, clientY: 60, buttons: 0 }));

    expect(graph.getHistory().undo).toBe(before + 1);
    expect(graph.getElement(rectId)!.properties.x).toBe(startX + 25);

    graph.undo();
    expect(graph.getElement(rectId)!.properties.x).toBe(startX);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('H8-A: pointerup outside the svg (on window) fully cleans drag state; later moves neither move the element nor add history', () => {
    const before = graph.getHistory().undo;
    const startX = graph.getElement(rectId)!.properties.x!;
    const startY = graph.getElement(rectId)!.properties.y!;

    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 85, clientY: 60, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 100, clientY: 60, buttons: 1 }),
    );
    // Suelta fuera del svg pero dentro de la ventana del navegador.
    window.dispatchEvent(pointerEvent('pointerup', { clientX: 100, clientY: 60, buttons: 0 }));

    const afterUpX = graph.getElement(rectId)!.properties.x!;
    expect(afterUpX).toBe(startX + 40); // 60 → 100
    expect(graph.getElement(rectId)!.properties.y).toBe(startY);
    expect(graph.getHistory().undo).toBe(before + 1);

    // Re-entry over the svg: must be a complete no-op (drag state was reset).
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 130, clientY: 60, buttons: 0 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 160, clientY: 90, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 190, clientY: 90, buttons: 0 }),
    );

    expect(graph.getElement(rectId)!.properties.x).toBe(afterUpX);
    expect(graph.getElement(rectId)!.properties.y).toBe(startY);
    expect(graph.getHistory().undo).toBe(before + 1);
  });

  it('H8-B: pointerup lost outside the browser window; re-entry pointermove with buttons=0 ends the gesture cleanly', () => {
    const before = graph.getHistory().undo;
    const startX = graph.getElement(rectId)!.properties.x!;
    const startY = graph.getElement(rectId)!.properties.y!;

    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 85, clientY: 60, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 100, clientY: 60, buttons: 1 }),
    );
    const lastButtonX = startX + 40; // 60 → 100

    // No pointerup at all (released outside the window). Re-entry: pointermove, buttons=0.
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 150, clientY: 60, buttons: 0 }),
    );

    expect(graph.getHistory().undo).toBe(before + 1);
    expect(graph.getElement(rectId)!.properties.x).toBe(lastButtonX);
    expect(graph.getElement(rectId)!.properties.y).toBe(startY);

    // Later moves (with or without button) add nothing and move nothing.
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 200, clientY: 60, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 250, clientY: 60, buttons: 0 }),
    );

    expect(graph.getHistory().undo).toBe(before + 1);
    expect(graph.getElement(rectId)!.properties.x).toBe(lastButtonX);
    expect(graph.getElement(rectId)!.properties.y).toBe(startY);
  });

  it('H8-C: a new pointerdown closes a stale gesture (lost pointerup) and starts an independent gesture', () => {
    const before = graph.getHistory().undo;
    const startX = graph.getElement(rectId)!.properties.x!;
    const startY = graph.getElement(rectId)!.properties.y!;

    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 85, clientY: 60, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 100, clientY: 60, buttons: 1 }),
    );
    const staleX = startX + 40; // x = 90 (element still under the cursor)

    // New pointerdown with no pointerup in between: closes the stale gesture.
    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 105, clientY: 60, buttons: 1 }),
    );
    expect(graph.getHistory().undo).toBe(before + 1); // stale gesture committed alone
    expect(graph.getElement(rectId)!.properties.x).toBe(staleX);

    // The new gesture is independent: its move + pointerup = its own entry.
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 115, clientY: 60, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 115, clientY: 60, buttons: 0 }),
    );

    expect(graph.getHistory().undo).toBe(before + 2);
    expect(graph.getElement(rectId)!.properties.x).toBe(staleX + 10);

    // Not fused into one entry: undos roll back in order.
    graph.undo();
    expect(graph.getElement(rectId)!.properties.x).toBe(staleX);
    graph.undo();
    expect(graph.getElement(rectId)!.properties.x).toBe(startX);
    expect(graph.getElement(rectId)!.properties.y).toBe(startY);
    expect(graph.getHistory().undo).toBe(before);
  });
});

describe('CanvasRenderer — reference images (Phase 2, work item 2)', () => {
  const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';

  let graph: DocumentGraph;
  let selection: Selection;
  let container: HTMLDivElement;
  let svg: SVGSVGElement;
  let viewport: SVGGElement;

  /** Paint order of viewport children that carry a document id (data-id / data-ref-id). */
  function paintOrder(): string[] {
    return Array.from(viewport.children)
      .map((el) => el.getAttribute('data-id') ?? el.getAttribute('data-ref-id'))
      .filter((v): v is string => v !== null);
  }

  function refAt(x: number, y: number, width = 100, height = 80): string {
    return graph.addReferenceImage({ src: DATA_URL, x, y, width, height }).id;
  }

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    new CanvasRenderer({ container }, graph, selection);

    const found = container.querySelector('svg');
    expect(found).not.toBeNull();
    svg = found as SVGSVGElement;
    const vp = svg.querySelector('.vs-canvas-viewport');
    expect(vp).not.toBeNull();
    viewport = vp as SVGGElement;
  });

  it('renders a visible reference image with position, size, opacity and href', () => {
    const refId = refAt(400, 400, 100, 80);
    graph.updateReferenceImage(refId, { opacity: 0.3 });

    const img = viewport.querySelector(`image[data-ref-id="${refId}"]`);
    expect(img).not.toBeNull();
    expect(img!.getAttribute('x')).toBe('400');
    expect(img!.getAttribute('y')).toBe('400');
    expect(img!.getAttribute('width')).toBe('100');
    expect(img!.getAttribute('height')).toBe('80');
    expect(img!.getAttribute('opacity')).toBe('0.3');
    expect(img!.getAttribute('href')).toBe(DATA_URL);
  });

  it('hidden reference images are not rendered', () => {
    const refId = refAt(400, 400);
    expect(viewport.querySelector(`image[data-ref-id="${refId}"]`)).not.toBeNull();

    graph.setReferenceImageVisibility(refId, false);
    expect(viewport.querySelector(`image[data-ref-id="${refId}"]`)).toBeNull();
  });

  it('interleaves reference images with elements by zIndex (ref between layers)', () => {
    const rectA = graph.addElement('rect'); // z = 0
    const rectB = graph.addElement('rect'); // z = 1 → set to 2
    graph.setElementZIndex(rectB.id, 2);
    const refId = refAt(400, 400);
    graph.updateReferenceImage(refId, { zIndex: 1 }); // between rectA and rectB

    expect(paintOrder()).toEqual([rectA.id, refId, rectB.id]);
  });

  it('on a zIndex tie the reference paints behind the element', () => {
    const rectId = graph.addElement('rect').id; // z = 0
    const refId = refAt(400, 400);
    graph.updateReferenceImage(refId, { zIndex: 0 }); // tie with the rect

    expect(paintOrder()).toEqual([refId, rectId]);
  });

  it('clicking an unlocked reference selects it and clears element selection', () => {
    const rectId = graph.addElement('rect').id;
    const refId = refAt(400, 400);
    selection.select(rectId);

    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 450, clientY: 440, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 450, clientY: 440, buttons: 0 }),
    );

    expect(selection.selectedReferenceId).toBe(refId);
    expect(selection.primary).toBeUndefined();
  });

  it('element wins the hit test when it sits above the reference', () => {
    const rectId = graph.addElement('rect').id; // z = 0
    refAt(50, 50, 100, 60); // default z = −1 → behind the rect

    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 60, clientY: 60, buttons: 0 }),
    );

    expect(selection.primary).toBe(rectId);
    expect(selection.selectedReferenceId).toBeUndefined();
  });

  it('reference wins the hit test when it sits above the element', () => {
    graph.addElement('rect'); // z = 0
    const refId = refAt(50, 50, 100, 60);
    graph.updateReferenceImage(refId, { zIndex: 1 }); // in front of the rect

    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 60, clientY: 60, buttons: 0 }),
    );

    expect(selection.selectedReferenceId).toBe(refId);
    expect(selection.primary).toBeUndefined();
  });

  it('locked references are not selectable; the click passes through to the element behind', () => {
    const rectId = graph.addElement('rect').id; // z = 0, 50,50 → 150,110
    const refId = refAt(50, 50, 100, 60);
    graph.updateReferenceImage(refId, { zIndex: 1 }); // above the rect
    graph.setReferenceImageLocked(refId, true);

    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 60, clientY: 60, buttons: 0 }),
    );

    expect(selection.selectedReferenceId).toBeUndefined();
    expect(selection.primary).toBe(rectId);
  });

  it('locked reference with nothing behind it is not selected', () => {
    const refId = refAt(400, 400);
    graph.setReferenceImageLocked(refId, true);

    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 450, clientY: 440, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 450, clientY: 440, buttons: 0 }),
    );

    expect(selection.isEmpty).toBe(true);
    expect(selection.selectedReferenceId).toBeUndefined();
  });

  it('hidden references are not hit-testable', () => {
    const refId = refAt(400, 400);
    graph.setReferenceImageVisibility(refId, false);

    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 450, clientY: 440, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 450, clientY: 440, buttons: 0 }),
    );

    expect(selection.isEmpty).toBe(true);
  });

  it('clicking empty space clears the reference selection', () => {
    const refId = refAt(400, 400);
    selection.selectReference(refId);

    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 700, clientY: 550, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 700, clientY: 550, buttons: 0 }),
    );

    expect(selection.isEmpty).toBe(true);
    expect(selection.selectedReferenceId).toBeUndefined();
  });

  it('selected reference draws a dashed blue selection box (distinct from elements)', () => {
    refAt(400, 400);
    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 450, clientY: 440, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 450, clientY: 440, buttons: 0 }),
    );

    const outline = viewport.querySelector('.vs-canvas-selection');
    expect(outline).not.toBeNull();
    expect(outline!.getAttribute('stroke')).toBe('#2563eb');
    expect(outline!.getAttribute('stroke-dasharray')).toBe('6,4');
    expect(outline!.getAttribute('x')).toBe('400');
    expect(outline!.getAttribute('y')).toBe('400');
  });

  it('a locked selected reference draws no selection box and no handles', () => {
    const refId = refAt(400, 400);
    selection.selectReference(refId);
    graph.setReferenceImageLocked(refId, true); // triggers a re-render via 'change'

    expect(selection.selectedReferenceId).toBe(refId);
    expect(viewport.querySelector('.vs-canvas-selection')).toBeNull();
    expect(viewport.querySelector('[data-ref-handle]')).toBeNull();

    // Unlocking restores the selection UI for the same selection.
    graph.setReferenceImageLocked(refId, false);
    expect(viewport.querySelector('.vs-canvas-selection')).not.toBeNull();
    expect(viewport.querySelector('[data-ref-handle]')).not.toBeNull();
  });

  it('dragging a reference moves it and produces exactly one history entry', () => {
    const refId = refAt(400, 400, 100, 80);
    const before = graph.getHistory().undo;

    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 450, clientY: 440, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 470, clientY: 450, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 500, clientY: 460, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 500, clientY: 460, buttons: 0 }),
    );

    expect(graph.getHistory().undo).toBe(before + 1);
    const stored = graph.getReferenceImage(refId)!;
    expect(stored.x).toBe(450); // 400 + (500 − 450)
    expect(stored.y).toBe(420); // 400 + (460 − 440)

    // One undo rolls the entire gesture back.
    graph.undo();
    const undone = graph.getReferenceImage(refId)!;
    expect(undone.x).toBe(400);
    expect(undone.y).toBe(400);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('plain click on a reference selects it without creating a history entry', () => {
    const refId = refAt(400, 400);
    const before = graph.getHistory().undo;

    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 450, clientY: 440, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 450, clientY: 440, buttons: 0 }),
    );

    expect(graph.getHistory().undo).toBe(before);
    expect(selection.selectedReferenceId).toBe(refId);
  });

  it('dragging a corner handle scales the reference (free scale, one history entry)', () => {
    const refId = refAt(400, 400, 100, 80);

    // Select the reference first (draws its handles).
    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 450, clientY: 440, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 450, clientY: 440, buttons: 0 }),
    );
    expect(selection.selectedReferenceId).toBe(refId);

    const handle = viewport.querySelector('[data-ref-handle][data-handle-index="7"]'); // bottom-right
    expect(handle).not.toBeNull();

    const before = graph.getHistory().undo;
    handle!.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 500, clientY: 480, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 520, clientY: 500, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 520, clientY: 500, buttons: 0 }),
    );

    expect(graph.getHistory().undo).toBe(before + 1);
    const stored = graph.getReferenceImage(refId)!;
    expect(stored.width).toBe(120); // 100 + 20
    expect(stored.height).toBe(100); // 80 + 20
    expect(stored.x).toBe(400); // free scale from the top-left corner
    expect(stored.y).toBe(400);

    graph.undo();
    expect(graph.getReferenceImage(refId)!.width).toBe(100);
    expect(graph.getReferenceImage(refId)!.height).toBe(80);
  });
});

describe('CanvasRenderer — multi-selection modifiers + indicators (Phase 4.6 A1/A2)', () => {
  const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';

  let graph: DocumentGraph;
  let selection: Selection;
  let container: HTMLDivElement;
  let svg: SVGSVGElement;
  let viewport: SVGGElement;
  let rectA: string; // 50,50 → 150,110
  let rectB: string; // 450,50 → 550,110
  let rectC: string; // 50,300 → 150,360

  /** Plain (unmodified unless init says otherwise) click at document coords. */
  function click(x: number, y: number, init: PointerEventInit = {}): void {
    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, buttons: 1, ...init }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: x, clientY: y, buttons: 0, ...init }),
    );
  }

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    rectA = graph.addElement('rect').id; // 50,50 100×60
    rectB = graph.addElement('rect').id;
    graph.moveElement(rectB, 400, 0); // → 450,50
    rectC = graph.addElement('rect').id;
    graph.moveElement(rectC, 0, 250); // → 50,300

    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    new CanvasRenderer({ container }, graph, selection);

    const found = container.querySelector('svg');
    expect(found).not.toBeNull();
    svg = found as SVGSVGElement;
    const vp = svg.querySelector('.vs-canvas-viewport');
    expect(vp).not.toBeNull();
    viewport = vp as SVGGElement;
  });

  /* A1 — modifier clicks */

  it('plain click (no modifiers) still REPLACES the selection', () => {
    click(60, 60);
    expect(selection.idsSnapshot).toEqual([rectA]);

    click(460, 60); // plain click on B replaces A
    expect(selection.idsSnapshot).toEqual([rectB]);
    expect(selection.primary).toBe(rectB);

    click(60, 320); // plain click on C replaces B
    expect(selection.idsSnapshot).toEqual([rectC]);
  });

  it('shift-click EXTENDS the selection; the last clicked becomes primary', () => {
    click(60, 60); // A
    click(460, 60, { shiftKey: true }); // + B
    expect([...selection.idsSnapshot].sort()).toEqual([rectA, rectB].sort());
    expect(selection.primary).toBe(rectB);

    click(460, 60, { shiftKey: true }); // already selected → no duplicate, primary stable
    expect(selection.size).toBe(2);
    expect(selection.primary).toBe(rectB);

    click(60, 320, { shiftKey: true }); // + C
    expect(selection.size).toBe(3);
    expect(selection.primary).toBe(rectC);
  });

  it('ctrl-click TOGGLES an element out of / into the selection', () => {
    selection.set([rectA, rectB]);
    click(60, 60, { ctrlKey: true }); // toggle A off
    expect(selection.idsSnapshot).toEqual([rectB]);

    click(60, 60, { ctrlKey: true }); // toggle A back on
    expect(selection.size).toBe(2);
    expect(selection.primary).toBe(rectA);
  });

  it('metaKey behaves like ctrlKey (macOS-style toggle)', () => {
    click(60, 60); // A
    click(460, 60, { metaKey: true }); // + B
    expect(selection.size).toBe(2);
    expect(selection.primary).toBe(rectB);

    click(460, 60, { metaKey: true }); // toggle B off
    expect(selection.idsSnapshot).toEqual([rectA]);
  });

  it('clicking EMPTY SPACE with a modifier keeps the selection', () => {
    selection.set([rectA, rectB]);
    click(700, 550, { shiftKey: true });
    expect(selection.size).toBe(2);
    click(700, 550, { ctrlKey: true });
    expect(selection.size).toBe(2);
    click(700, 550, { metaKey: true });
    expect(selection.size).toBe(2);
  });

  it('plain click on empty space still CLEARS the selection', () => {
    selection.set([rectA, rectB]);
    click(700, 550);
    expect(selection.isEmpty).toBe(true);
  });

  it('a modified click never starts a move gesture (no movement, no history entry)', () => {
    click(60, 60); // A selected
    const before = graph.getHistory().undo;
    const startB = graph.getElement(rectB)!.properties.x!;

    click(460, 60, { shiftKey: true }); // extend → A + B
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 500, clientY: 70, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 500, clientY: 70, buttons: 0 }),
    );

    expect(graph.getElement(rectB)!.properties.x).toBe(startB);
    expect(graph.getHistory().undo).toBe(before);
    expect(selection.size).toBe(2);
  });

  it('reference images and locked elements keep their pre-existing behavior', () => {
    // Reference: a modifier-click still replaces the element selection.
    click(60, 60); // A selected
    const refId = graph.addReferenceImage({
      src: DATA_URL,
      x: 400,
      y: 400,
      width: 100,
      height: 80,
    }).id;
    click(450, 440, { shiftKey: true });
    expect(selection.selectedReferenceId).toBe(refId);
    expect(selection.primary).toBeUndefined();

    // Locked element: clicking it clears the selection, modifiers included.
    graph.setElementLock(rectA, true);
    selection.set([rectB]);
    click(60, 60, { ctrlKey: true });
    expect(selection.isEmpty).toBe(true);
  });

  /* A2 — indicators */

  it('every selected element gets an outline; only the primary has handles + the strong color', () => {
    click(60, 60); // A
    click(460, 60, { shiftKey: true }); // + B
    click(60, 320, { shiftKey: true }); // + C (primary)

    const outlines = viewport.querySelectorAll('.vs-canvas-selection');
    expect(outlines).toHaveLength(3);

    // Paint order = selection order (primary last → on top).
    expect(Array.from(outlines).map((o) => o.getAttribute('x'))).toEqual(['50', '450', '50']);
    expect(Array.from(outlines).map((o) => o.getAttribute('y'))).toEqual(['50', '50', '300']);

    // Secondary outlines (A, B) are the lighter color; the primary is distinct.
    expect(outlines[0].getAttribute('stroke')).toBe('#60a5fa');
    expect(outlines[1].getAttribute('stroke')).toBe('#60a5fa');
    expect(outlines[2].getAttribute('stroke')).toBe('#2563eb');
    expect(outlines[2].getAttribute('stroke-dasharray')).toBe('6,4');

    // Handles belong to the primary alone (C: 50,300 100×60).
    const handles = viewport.querySelectorAll('.vs-canvas-handle');
    expect(handles).toHaveLength(8);
    expect(handles[7].getAttribute('data-handle-index')).toBe('7');
    expect(handles[7].getAttribute('x')).toBe('146'); // 50 + 100 − 4
    expect(handles[7].getAttribute('y')).toBe('356'); // 300 + 60 − 4
  });

  it('a single selection looks exactly as before: one outline + eight handles', () => {
    click(60, 60);

    const outlines = viewport.querySelectorAll('.vs-canvas-selection');
    expect(outlines).toHaveLength(1);
    expect(outlines[0].getAttribute('stroke')).toBe('#2563eb');
    expect(outlines[0].getAttribute('x')).toBe('50');
    expect(viewport.querySelectorAll('.vs-canvas-handle')).toHaveLength(8);
  });

  it('resize via the handles affects the PRIMARY only (secondary untouched)', () => {
    click(60, 60);
    click(460, 60, { shiftKey: true }); // primary = B
    const before = graph.getHistory().undo;
    const startA = { ...graph.getElement(rectA)!.properties };

    const handle = viewport.querySelector('[data-handle-index="7"]'); // bottom-right of B
    expect(handle).not.toBeNull();
    handle!.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 550, clientY: 110, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 570, clientY: 130, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 570, clientY: 130, buttons: 0 }),
    );

    const b = graph.getElement(rectB)!;
    expect(b.properties.width).toBe(120); // 100 + 20
    expect(b.properties.height).toBe(80); // 60 + 20
    expect(graph.getElement(rectA)!.properties.x).toBe(startA.x);
    expect(graph.getElement(rectA)!.properties.width).toBe(startA.width);
    expect(graph.getHistory().undo).toBe(before + 1); // one gesture = one entry
    expect(selection.size).toBe(2); // the resize does not alter the selection
  });
});

describe('CanvasRenderer — marquee (rubber-band) selection (Phase 4.6 A3)', () => {
  const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';

  let graph: DocumentGraph;
  let selection: Selection;
  let renderer: CanvasRenderer;
  let container: HTMLDivElement;
  let svg: SVGSVGElement;
  let viewport: SVGGElement;
  let rectA: string; // 50,50 → 150,110 (z 0)
  let rectB: string; // 450,50 → 550,110 (z 1)
  let rectC: string; // 50,300 → 150,360 (z 2)

  /** Drag a rubber-band from (fromX,fromY) to (toX,toY) in document coords.
   * The start point must be EMPTY space (outside every element + hit tol). */
  function marquee(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    init: PointerEventInit = {},
  ): void {
    svg.dispatchEvent(
      pointerEvent('pointerdown', {
        bubbles: true,
        clientX: fromX,
        clientY: fromY,
        buttons: 1,
        ...init,
      }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', {
        bubbles: true,
        clientX: toX,
        clientY: toY,
        buttons: 1,
        ...init,
      }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', {
        bubbles: true,
        clientX: toX,
        clientY: toY,
        buttons: 0,
        ...init,
      }),
    );
  }

  /** The live rubber-band rect, or null when no marquee gesture is active. */
  function band(): Element | null {
    return viewport.querySelector('.vs-canvas-marquee');
  }

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    rectA = graph.addElement('rect').id; // 50,50 100×60
    rectB = graph.addElement('rect').id;
    graph.moveElement(rectB, 400, 0); // → 450,50
    rectC = graph.addElement('rect').id;
    graph.moveElement(rectC, 0, 250); // → 50,300

    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    renderer = new CanvasRenderer({ container }, graph, selection);

    const found = container.querySelector('svg');
    expect(found).not.toBeNull();
    svg = found as SVGSVGElement;
    const vp = svg.querySelector('.vs-canvas-viewport');
    expect(vp).not.toBeNull();
    viewport = vp as SVGGElement;
  });

  it('marquee selects the elements it touches, leaves the ones outside, creates no history entry', () => {
    const before = graph.getHistory().undo;

    // (40,40) is empty space; the band 40,40 → 560,130 covers A and B, misses C.
    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 40, clientY: 40, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 560, clientY: 130, buttons: 1 }),
    );

    // The rubber-band is visible during the drag, in document coordinates.
    const b = band();
    expect(b).not.toBeNull();
    expect(b!.getAttribute('x')).toBe('40');
    expect(b!.getAttribute('y')).toBe('40');
    expect(b!.getAttribute('width')).toBe('520');
    expect(b!.getAttribute('height')).toBe('90');

    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 560, clientY: 130, buttons: 0 }),
    );

    expect([...selection.idsSnapshot].sort()).toEqual([rectA, rectB].sort());
    expect(selection.has(rectC)).toBe(false);
    expect(selection.primary).toBe(rectB); // frontmost touched element (paint order)
    expect(band()).toBeNull(); // band is gone once applied
    expect(graph.getHistory().undo).toBe(before); // selection is not document history
  });

  it('marquee uses TOUCHES semantics: a corner sliver counts, containment is not required', () => {
    // pointerdown (200,120) is empty space; the band 200,120 → 460,100 only
    // clips a 10×10 corner of B (450..550 × 50..110) and touches nothing else.
    marquee(200, 120, 460, 100);

    expect(selection.idsSnapshot).toEqual([rectB]);
    expect(selection.has(rectA)).toBe(false);
    expect(selection.has(rectC)).toBe(false);
  });

  it('shift-marquee ADDS the touched elements to the current selection', () => {
    selection.set([rectC]);

    marquee(40, 40, 560, 130, { shiftKey: true });

    expect([...selection.idsSnapshot].sort()).toEqual([rectA, rectB, rectC].sort());
    expect(selection.primary).toBe(rectB); // C kept its place; A then B appended
  });

  it('ctrl-marquee TOGGLES the touched elements (off when selected, on when not); metaKey behaves the same', () => {
    selection.set([rectA, rectB]);
    marquee(40, 40, 560, 130, { ctrlKey: true }); // touches A + B → both off
    expect(selection.isEmpty).toBe(true);

    selection.set([rectC]);
    marquee(40, 40, 560, 130, { ctrlKey: true }); // touches A + B → both on, C kept
    expect([...selection.idsSnapshot].sort()).toEqual([rectA, rectB, rectC].sort());

    marquee(40, 40, 560, 130, { metaKey: true }); // toggles A + B off again
    expect(selection.idsSnapshot).toEqual([rectC]);
  });

  it('plain marquee REPLACES the selection (elements outside the band are dropped)', () => {
    selection.set([rectC]);

    marquee(40, 40, 560, 130);

    expect([...selection.idsSnapshot].sort()).toEqual([rectA, rectB].sort());
    expect(selection.has(rectC)).toBe(false);
  });

  it('pointerdown on an existing element never starts a marquee (the move gesture wins)', () => {
    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, buttons: 1 }),
    );
    expect(band()).toBeNull();

    // Dragging across B's area must not rubber-band.
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: 500, clientY: 60, buttons: 1 }),
    );
    expect(band()).toBeNull();

    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: 500, clientY: 60, buttons: 0 }),
    );

    // It was a move gesture: A moved, only A is selected (B/C untouched).
    expect(graph.getElement(rectA)!.properties.x).toBe(490); // 50 + (500 − 60)
    expect(selection.idsSnapshot).toEqual([rectA]);
  });

  it('pan (middle/right button) is unaffected: no marquee starts, selection and history untouched', () => {
    selection.set([rectC]);
    const before = graph.getHistory().undo;

    // Right-button pointerdown never reaches the pointerdown selection path.
    svg.dispatchEvent(
      pointerEvent('pointerdown', {
        bubbles: true,
        button: 2,
        clientX: 400,
        clientY: 400,
        buttons: 2,
      }),
    );
    expect(band()).toBeNull();

    // Middle-button drag pans the viewport (its own gesture, buttons 1/2).
    svg.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, button: 1, clientX: 100, clientY: 100 }),
    );
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 150, clientY: 120 }));
    expect(renderer.getPanX()).toBe(50);
    expect(renderer.getPanY()).toBe(20);
    expect(band()).toBeNull();
    expect(selection.idsSnapshot).toEqual([rectC]); // selection untouched by pan
    expect(graph.getHistory().undo).toBe(before); // pan is view-only

    window.dispatchEvent(new MouseEvent('mouseup', { clientX: 150, clientY: 120 }));
  });

  it('locked elements and reference images keep their pre-A3 behavior (never marquee-selected)', () => {
    graph.setElementLock(rectA, true);
    const refId = graph.addReferenceImage({
      src: DATA_URL,
      x: 300,
      y: 60,
      width: 100,
      height: 80,
    }).id;
    selection.selectReference(refId); // a reference image is selected first

    // Band covers the ref (300..400 × 60..140), locked A and B; misses C.
    marquee(40, 40, 560, 150);

    expect(selection.has(rectA)).toBe(false); // locked → skipped
    expect(selection.has(rectB)).toBe(true);
    expect(selection.has(rectC)).toBe(false);
    expect(selection.selectedReferenceId).toBeUndefined(); // refs are never marquee-selected
  });
});

describe('CanvasRenderer — line endpoint handles (plan B1 / T-S2)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let renderer: CanvasRenderer;
  let container: HTMLDivElement;
  let svg: SVGSVGElement;
  let viewport: SVGGElement;
  let lineId: string;

  /** Plain click at document coords (identity CTM → client === doc). */
  function click(x: number, y: number, init: PointerEventInit = {}): void {
    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, buttons: 1, ...init }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: x, clientY: y, buttons: 0, ...init }),
    );
  }

  /** Full endpoint gesture: pointerdown on the handle, one move, pointerup. */
  function dragHandle(
    handle: Element,
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    init: PointerEventInit = {},
  ): void {
    handle.dispatchEvent(
      pointerEvent('pointerdown', {
        bubbles: true,
        clientX: fromX,
        clientY: fromY,
        buttons: 1,
        ...init,
      }),
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', {
        bubbles: true,
        clientX: toX,
        clientY: toY,
        buttons: 1,
        ...init,
      }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: toX, clientY: toY, buttons: 0, ...init }),
    );
  }

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    lineId = graph.addElement('line').id; // default line: (50,50) → (150,110)

    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    renderer = new CanvasRenderer({ container }, graph, selection);

    const found = container.querySelector('svg');
    expect(found).not.toBeNull();
    svg = found as SVGSVGElement;
    const vp = svg.querySelector('.vs-canvas-viewport');
    expect(vp).not.toBeNull();
    viewport = vp as SVGGElement;
  });

  it('a selected line renders exactly 2 endpoint handles + the intact bbox outline (no 8-box)', () => {
    click(100, 80); // line body → select

    const handles = viewport.querySelectorAll('.vs-canvas-handle');
    expect(handles).toHaveLength(2);
    expect(handles[0].getAttribute('data-line-endpoint')).toBe('p1');
    expect(handles[0].getAttribute('x')).toBe('46'); // 50 − 4 (8 px centered)
    expect(handles[0].getAttribute('y')).toBe('46');
    expect(handles[1].getAttribute('data-line-endpoint')).toBe('p2');
    expect(handles[1].getAttribute('x')).toBe('146'); // 150 − 4
    expect(handles[1].getAttribute('y')).toBe('106'); // 110 − 4
    expect(viewport.querySelectorAll('[data-handle-index]')).toHaveLength(0);

    // The bbox outline is kept as-is (body drag / marquee frame).
    const outline = viewport.querySelector('.vs-canvas-selection');
    expect(outline).not.toBeNull();
    expect(outline!.getAttribute('x')).toBe('50');
    expect(outline!.getAttribute('y')).toBe('50');
    expect(outline!.getAttribute('width')).toBe('100');
    expect(outline!.getAttribute('height')).toBe('60');
    expect(outline!.getAttribute('stroke')).toBe('#2563eb');
    expect(outline!.getAttribute('stroke-dasharray')).toBe('6,4');
  });

  it('dragging the p2 handle moves ONLY p2 (p1 fixed); one gesture = exactly one undo entry', () => {
    click(100, 80);
    const before = graph.getHistory().undo;

    const handle = viewport.querySelector('[data-line-endpoint="p2"]');
    expect(handle).not.toBeNull();
    dragHandle(handle!, 150, 110, 200, 140);

    const p = graph.getElement(lineId)!.properties;
    expect(p.x1).toBe(50); // fixed endpoint untouched
    expect(p.y1).toBe(50);
    expect(p.x2).toBe(200); // dragged endpoint follows the pointer exactly
    expect(p.y2).toBe(140);
    expect(graph.getHistory().undo).toBe(before + 1); // one gesture = one entry

    graph.undo();
    expect(graph.getElement(lineId)!.properties.x2).toBe(150);
    expect(graph.getElement(lineId)!.properties.y2).toBe(110);
    expect(graph.getHistory().undo).toBe(before); // single undo rolls back the whole gesture
  });

  it('dragging the p1 handle moves ONLY p1 (p2 fixed); one gesture = one undo entry', () => {
    click(100, 80);
    const before = graph.getHistory().undo;

    const handle = viewport.querySelector('[data-line-endpoint="p1"]');
    expect(handle).not.toBeNull();
    dragHandle(handle!, 50, 50, 80, 90);

    const p = graph.getElement(lineId)!.properties;
    expect(p.x1).toBe(80);
    expect(p.y1).toBe(90);
    expect(p.x2).toBe(150); // opposite endpoint untouched
    expect(p.y2).toBe(110);
    expect(graph.getHistory().undo).toBe(before + 1);
  });

  it('Shift snaps the dragged p2 to a multiple of 45° around the fixed p1, preserving the distance', () => {
    click(100, 80);
    const handle = viewport.querySelector('[data-line-endpoint="p2"]');
    expect(handle).not.toBeNull();
    // Raw pointer (200,120) from origin (50,50) ≈ 25° → snapped to 45°.
    dragHandle(handle!, 150, 110, 200, 120, { shiftKey: true });

    const p = graph.getElement(lineId)!.properties;
    expect(p.x1).toBe(50);
    expect(p.y1).toBe(50);
    const dx = (p.x2 ?? 0) - 50;
    const dy = (p.y2 ?? 0) - 50;
    expect((Math.atan2(dy, dx) * 180) / Math.PI).toBeCloseTo(45, 9);
    expect(Math.hypot(dx, dy)).toBeCloseTo(Math.hypot(150, 70), 6);
  });

  it('Shift snaps around the fixed p2 when dragging p1 (origin = the opposite endpoint)', () => {
    click(100, 80);
    const handle = viewport.querySelector('[data-line-endpoint="p1"]');
    expect(handle).not.toBeNull();
    // Raw pointer (100,50) from origin (150,110) ≈ −130° → snapped to −135°.
    dragHandle(handle!, 50, 50, 100, 50, { shiftKey: true });

    const p = graph.getElement(lineId)!.properties;
    expect(p.x2).toBe(150); // fixed endpoint untouched
    expect(p.y2).toBe(110);
    const dx = (p.x1 ?? 0) - 150;
    const dy = (p.y1 ?? 0) - 110;
    expect((Math.atan2(dy, dx) * 180) / Math.PI).toBeCloseTo(-135, 9);
    expect(Math.hypot(dx, dy)).toBeCloseTo(Math.hypot(50, 60), 6);
  });

  it('the other seven element types keep the byte-identical 8-handle box', () => {
    const OTHER_TYPES = ['rect', 'ellipse', 'path', 'polygon', 'text', 'image', 'group'] as const;
    // Same order as HANDLE_POSITIONS in canvas.ts (dx, dy in {0,1,2}).
    const POS: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [1, 0],
      [2, 0],
      [0, 1],
      [2, 1],
      [0, 2],
      [1, 2],
      [2, 2],
    ];

    for (const type of OTHER_TYPES) {
      const el = graph.addElement(type);
      selection.set([el.id]);
      renderer.refresh();

      const b = getElementBounds(el);
      const handles = viewport.querySelectorAll('.vs-canvas-handle');
      expect(handles, type).toHaveLength(8);
      expect(viewport.querySelectorAll('[data-line-endpoint]'), type).toHaveLength(0);
      handles.forEach((h, i) => {
        const [dx, dy] = POS[i];
        expect(h.getAttribute('data-handle-index'), type).toBe(String(i));
        expect(h.getAttribute('x'), type).toBe(String(b.left + (b.width * dx) / 2 - 4));
        expect(h.getAttribute('y'), type).toBe(String(b.top + (b.height * dy) / 2 - 4));
      });

      const outline = viewport.querySelector('.vs-canvas-selection');
      expect(outline, type).not.toBeNull();
      expect(outline!.getAttribute('stroke'), type).toBe('#2563eb');
    }
  });
});

describe('CanvasRenderer — polygon drawing mode (plan B2 / T-S3)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let renderer: CanvasRenderer;
  let container: HTMLDivElement;
  let svg: SVGSVGElement;
  let viewport: SVGGElement;

  /** Plain click at document coords (identity CTM → client === doc). */
  function click(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: x, clientY: y, buttons: 0 }),
    );
  }

  /** Hover without a button: drives the ghost segment only. */
  function move(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y, buttons: 0 }),
    );
  }

  /** A browser double-click = the two clicks of the pair + the dblclick event. */
  function doubleClick(x: number, y: number): void {
    click(x, y);
    click(x, y);
    svg.dispatchEvent(pointerEvent('dblclick', { bubbles: true, clientX: x, clientY: y }));
  }

  /** The draft polyline's `points` attribute, or null when nothing is painted. */
  function draftPoints(): string | null {
    return viewport.querySelector('.vs-canvas-draw')?.getAttribute('points') ?? null;
  }

  /** The committed polygon's vertices (parsed from the document). */
  function polygonVertices(): Array<{ x: number; y: number }> {
    const poly = graph.getElementsSortedByZ().find((e) => e.type === 'polygon');
    expect(poly).toBeDefined();
    return parsePoints(String(poly!.properties.points ?? '')).points;
  }

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();

    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    renderer = new CanvasRenderer({ container }, graph, selection);

    const found = container.querySelector('svg');
    expect(found).not.toBeNull();
    svg = found as SVGSVGElement;
    const vp = svg.querySelector('.vs-canvas-viewport');
    expect(vp).not.toBeNull();
    viewport = vp as SVGGElement;
  });

  it('starts in select mode; startPolygonDraw enters draw mode with an empty draft and no leftovers', () => {
    expect(renderer.getDrawMode()).toBe('select');
    const before = graph.getHistory().undo;

    renderer.startPolygonDraw();

    expect(renderer.getDrawMode()).toBe('draw-polygon');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(draftPoints()).toBeNull(); // nothing painted before the first click
  });

  it('each click records a vertex: overlay only — no element, no history entry', () => {
    const before = graph.getHistory().undo;
    renderer.startPolygonDraw();

    click(100, 100);
    click(200, 100);
    click(200, 200);

    expect(renderer.getDrawMode()).toBe('draw-polygon');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(draftPoints()).toBe('100,100 200,100 200,200');

    // Ghost segment: last vertex → pointer.
    move(150, 250);
    const ghost = viewport.querySelector('.vs-canvas-draw-ghost');
    expect(ghost).not.toBeNull();
    expect(ghost!.getAttribute('x1')).toBe('200');
    expect(ghost!.getAttribute('y1')).toBe('200');
    expect(ghost!.getAttribute('x2')).toBe('150');
    expect(ghost!.getAttribute('y2')).toBe('250');

    // Leaving the canvas drops the ghost (no stale overlay), the draft stays.
    svg.dispatchEvent(pointerEvent('pointerleave', { bubbles: false }));
    expect(viewport.querySelector('.vs-canvas-draw-ghost')).toBeNull();
    expect(draftPoints()).not.toBeNull();
  });

  it('clicking the first vertex closes the polygon with exactly the clicked vertices, in ONE undo entry', () => {
    renderer.startPolygonDraw();
    click(100, 100);
    click(200, 100);
    click(200, 200);
    const before = graph.getHistory().undo;

    click(100, 100); // back on the first vertex → close

    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(1);
    expect(polygonVertices()).toEqual([
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 200, y: 200 },
    ]);
    // Default properties (spec 02:21) + the new element becomes the selection.
    const poly = graph.getElementsSortedByZ()[0];
    expect(poly.properties.fill).toBe('#2563eb');
    expect(selection.idsSnapshot).toEqual([poly.id]);
    // The whole drawing is exactly ONE history entry, and undo removes it.
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(draftPoints()).toBeNull(); // overlay gone with the mode

    graph.undo();
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('double-click closes the polygon and records the closing vertex exactly once', () => {
    renderer.startPolygonDraw();
    click(100, 100);
    click(200, 100);
    const before = graph.getHistory().undo;

    doubleClick(200, 200); // two clicks at the same spot + dblclick

    expect(renderer.getDrawMode()).toBe('select');
    expect(polygonVertices()).toEqual([
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 200, y: 200 }, // not duplicated by the second click of the pair
    ]);
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(draftPoints()).toBeNull();
  });

  it('a double-click with fewer than 3 vertices cancels the session without leftovers', () => {
    const before = graph.getHistory().undo;
    renderer.startPolygonDraw();

    doubleClick(120, 120); // first action: only one unique vertex

    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(viewport.querySelector('.vs-canvas-draw')).toBeNull();
    expect(viewport.querySelector('.vs-canvas-draw-ghost')).toBeNull();
  });

  it('cancelDraw discards the draft: no element, no history, no overlay, mode back to select', () => {
    const before = graph.getHistory().undo;
    renderer.startPolygonDraw();
    click(60, 60);
    click(160, 60);
    click(160, 160);
    move(200, 200);

    renderer.cancelDraw();

    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(viewport.querySelector('.vs-canvas-draw')).toBeNull();
    expect(viewport.querySelector('.vs-canvas-draw-ghost')).toBeNull();

    // Back in select mode: a click selects (empty space) instead of drawing.
    click(700, 550);
    expect(renderer.getDrawMode()).toBe('select');
    expect(draftPoints()).toBeNull();
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('clicks in draw mode never select, move or marquee existing elements', () => {
    const rectId = graph.addElement('rect').id; // 50,50 100×60
    selection.select(rectId);
    const before = graph.getHistory().undo;

    renderer.startPolygonDraw();
    click(100, 80); // inside the rect body: must NOT re-select or move it
    move(300, 300);

    expect(renderer.getDrawMode()).toBe('draw-polygon');
    expect(selection.idsSnapshot).toEqual([rectId]);
    expect(graph.getElement(rectId)!.properties.x).toBe(50);
    expect(graph.getElement(rectId)!.properties.y).toBe(50);
    expect(viewport.querySelector('.vs-canvas-marquee')).toBeNull();
    expect(graph.getElementsSortedByZ()).toHaveLength(1); // no half element
    expect(graph.getHistory().undo).toBe(before);
    expect(draftPoints()).toBe('100,80');
  });

  it('starting a new session discards the previous draft (no leftovers between sessions)', () => {
    renderer.startPolygonDraw();
    click(10, 10);
    click(20, 20);

    renderer.startPolygonDraw();

    click(300, 300);
    expect(renderer.getDrawMode()).toBe('draw-polygon');
    expect(draftPoints()).toBe('300,300');
  });

  it('clicking the first vertex with fewer than 3 vertices never duplicates it', () => {
    const before = graph.getHistory().undo;
    renderer.startPolygonDraw();
    click(100, 100);
    click(200, 100);

    click(100, 100); // on the first vertex, but too few vertices to close

    expect(renderer.getDrawMode()).toBe('draw-polygon');
    expect(draftPoints()).toBe('100,100 200,100');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('closeDraw() (the Enter path of T-S4) commits the draft without any pointer event', () => {
    renderer.startPolygonDraw();
    click(50, 50);
    click(150, 50);
    click(150, 150);
    const before = graph.getHistory().undo;

    renderer.closeDraw();

    expect(renderer.getDrawMode()).toBe('select');
    expect(polygonVertices()).toEqual([
      { x: 50, y: 50 },
      { x: 150, y: 50 },
      { x: 150, y: 150 },
    ]);
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(viewport.querySelector('.vs-canvas-draw')).toBeNull();
  });
});

describe('CanvasRenderer — draw-mode keyboard + deactivation (plan B2 / T-S4)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let renderer: CanvasRenderer;
  let container: HTMLDivElement;
  let svg: SVGSVGElement;
  let viewport: SVGGElement;

  /** Plain click at document coords (identity CTM → client === doc). */
  function click(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: x, clientY: y, buttons: 0 }),
    );
  }

  /** The draft polyline's `points` attribute, or null when nothing is painted. */
  function draftPoints(): string | null {
    return viewport.querySelector('.vs-canvas-draw')?.getAttribute('points') ?? null;
  }

  /** The committed polygon's vertices (parsed from the document). */
  function polygonVertices(): Array<{ x: number; y: number }> {
    const poly = graph.getElementsSortedByZ().find((e) => e.type === 'polygon');
    expect(poly).toBeDefined();
    return parsePoints(String(poly!.properties.points ?? '')).points;
  }

  /**
   * Dispatch a keydown on `target` (default: the body) so it BUBBLES to the
   * window listener the canvas installs. Returns the event for
   * `defaultPrevented` assertions (the session keys must consume the key).
   */
  function key(k: string, target: EventTarget = document.body): KeyboardEvent {
    const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    target.dispatchEvent(ev);
    return ev;
  }

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();

    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    renderer = new CanvasRenderer({ container }, graph, selection);

    const found = container.querySelector('svg');
    expect(found).not.toBeNull();
    svg = found as SVGSVGElement;
    const vp = svg.querySelector('.vs-canvas-viewport');
    expect(vp).not.toBeNull();
    viewport = vp as SVGGElement;
  });

  it('Enter closes the session: the draft becomes ONE polygon in ONE undo entry', () => {
    renderer.startPolygonDraw();
    click(100, 100);
    click(200, 100);
    click(200, 200);
    const before = graph.getHistory().undo;

    const ev = key('Enter');

    expect(ev.defaultPrevented).toBe(true); // the key is consumed
    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(1);
    expect(polygonVertices()).toEqual([
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 200, y: 200 },
    ]);
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(draftPoints()).toBeNull(); // overlay gone with the mode
  });

  it('Enter with fewer than 3 vertices discards the session like a cancel', () => {
    const before = graph.getHistory().undo;
    renderer.startPolygonDraw();
    click(100, 100);
    click(200, 100);

    key('Enter');

    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(draftPoints()).toBeNull();
  });

  it('Escape cancels the session: no element, no history, no overlay leftovers', () => {
    const before = graph.getHistory().undo;
    renderer.startPolygonDraw();
    click(60, 60);
    click(160, 60);
    click(160, 160);

    const ev = key('Escape');

    expect(ev.defaultPrevented).toBe(true);
    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(viewport.querySelector('.vs-canvas-draw')).toBeNull();
    expect(viewport.querySelector('.vs-canvas-draw-ghost')).toBeNull();

    // Back in select mode our renderer leaves the key alone (state is what
    // matters here: `defaultPrevented` would also see renderers left over
    // from earlier tests of this file, which share the same window).
    key('Escape');
    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('Supr (Delete/Backspace) drops the LAST draft vertex — never the selected element', () => {
    const rectId = graph.addElement('rect').id; // default rect 50,50 100×60
    selection.select(rectId);
    renderer.startPolygonDraw();
    click(10, 10);
    click(20, 20);
    click(30, 30);
    const before = graph.getHistory().undo;

    const del = key('Delete');
    expect(del.defaultPrevented).toBe(true);
    expect(draftPoints()).toBe('10,10 20,20');

    key('Backspace');
    expect(draftPoints()).toBe('10,10');

    // The selection and its element are untouched, and nothing was committed.
    expect(selection.idsSnapshot).toEqual([rectId]);
    expect(graph.getElement(rectId)!.properties.x).toBe(50);
    expect(graph.getElementsSortedByZ()).toHaveLength(1);
    expect(graph.getHistory().undo).toBe(before);
    expect(renderer.getDrawMode()).toBe('draw-polygon');

    // The draft is still a live session: Enter now has <3 vertices → discard.
    key('Enter');
    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(1); // only the rect
    expect(graph.getHistory().undo).toBe(before);
  });

  it('Supr with an empty draft is a no-op and never deletes the selection', () => {
    const rectId = graph.addElement('rect').id;
    selection.select(rectId);
    const before = graph.getHistory().undo;

    renderer.startPolygonDraw();
    key('Delete');

    expect(renderer.getDrawMode()).toBe('draw-polygon');
    expect(draftPoints()).toBeNull();
    expect(selection.idsSnapshot).toEqual([rectId]);
    expect(graph.getElementsSortedByZ()).toHaveLength(1);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('input guard (ticket 017): keys typed in a field never touch the session', () => {
    renderer.startPolygonDraw();
    click(100, 100);
    click(200, 100);
    click(200, 200);
    const before = graph.getHistory().undo;
    const input = document.createElement('input');
    document.body.appendChild(input);

    const evEnter = key('Enter', input);
    const evEsc = key('Escape', input);
    const evDel = key('Delete', input);

    expect(evEnter.defaultPrevented).toBe(false);
    expect(evEsc.defaultPrevented).toBe(false);
    expect(evDel.defaultPrevented).toBe(false);
    expect(renderer.getDrawMode()).toBe('draw-polygon');
    expect(draftPoints()).toBe('100,100 200,100 200,200');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);

    input.remove();
  });

  it('a selection change from outside deactivates the mode without leftovers', () => {
    const before = graph.getHistory().undo;
    renderer.startPolygonDraw();
    click(100, 100);
    click(200, 100);
    click(200, 200);

    // app.ts forwards Selection 'change' → graph 'selectionchange' (toolbar,
    // inspector, library… — in draw mode the canvas never changes it itself).
    graph.dispatchEvent(new CustomEvent('selectionchange'));

    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(viewport.querySelector('.vs-canvas-draw')).toBeNull();
    expect(viewport.querySelector('.vs-canvas-draw-ghost')).toBeNull();
  });

  it('outside a session the session keys are inert: undo/redo/delete stay in app.ts', () => {
    const rectId = graph.addElement('rect').id;
    selection.select(rectId);
    const before = graph.getHistory().undo;

    key('Enter');
    key('Escape');
    key('Delete');

    expect(renderer.getDrawMode()).toBe('select');
    expect(selection.idsSnapshot).toEqual([rectId]);
    expect(graph.getElementsSortedByZ()).toHaveLength(1);
    expect(graph.getHistory().undo).toBe(before);
  });
});

describe('CanvasRenderer — path drawing mode (plan B3 fase 1 / T-S5)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let renderer: CanvasRenderer;
  let container: HTMLDivElement;
  let svg: SVGSVGElement;
  let viewport: SVGGElement;

  /** Plain click at document coords (identity CTM → client === doc). */
  function click(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: x, clientY: y, buttons: 0 }),
    );
  }

  /** A browser double-click = the two clicks of the pair + the dblclick event. */
  function doubleClick(x: number, y: number): void {
    click(x, y);
    click(x, y);
    svg.dispatchEvent(pointerEvent('dblclick', { bubbles: true, clientX: x, clientY: y }));
  }

  /** The draft polyline's `points` attribute, or null when nothing is painted. */
  function draftPoints(): string | null {
    return viewport.querySelector('.vs-canvas-draw')?.getAttribute('points') ?? null;
  }

  /** The committed path's `d` (fails the test when no path element exists). */
  function pathD(): string {
    const path = graph.getElementsSortedByZ().find((e) => e.type === 'path');
    expect(path).toBeDefined();
    return String(path!.properties.d ?? '');
  }

  /**
   * Dispatch a keydown on `target` (default: the body) so it BUBBLES to the
   * window listener the canvas installs. Returns the event for
   * `defaultPrevented` assertions (the session keys must consume the key).
   */
  function key(k: string, target: EventTarget = document.body): KeyboardEvent {
    const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    target.dispatchEvent(ev);
    return ev;
  }

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();

    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    renderer = new CanvasRenderer({ container }, graph, selection);

    const found = container.querySelector('svg');
    expect(found).not.toBeNull();
    svg = found as SVGSVGElement;
    const vp = svg.querySelector('.vs-canvas-viewport');
    expect(vp).not.toBeNull();
    viewport = vp as SVGGElement;
  });

  it('startPathDraw enters draw-path with an empty draft and no leftovers', () => {
    expect(renderer.getDrawMode()).toBe('select');
    const before = graph.getHistory().undo;

    renderer.startPathDraw();

    expect(renderer.getDrawMode()).toBe('draw-path');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(draftPoints()).toBeNull(); // nothing painted before the first click
  });

  it('each click records a node: overlay only — no element, no history entry', () => {
    const before = graph.getHistory().undo;
    renderer.startPathDraw();

    click(100, 100);
    click(200, 100);
    click(200, 200);

    expect(renderer.getDrawMode()).toBe('draw-path');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(draftPoints()).toBe('100,100 200,100 200,200');
  });

  it('Enter closes the path: `d` = M/L/Z from the clicked nodes, selected, ONE undo entry', () => {
    renderer.startPathDraw();
    click(100, 100);
    click(200, 100);
    click(200, 200);
    click(100, 200);
    const before = graph.getHistory().undo;

    const ev = key('Enter');

    expect(ev.defaultPrevented).toBe(true); // the key is consumed
    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(1);
    expect(pathD()).toBe('M 100 100 L 200 100 L 200 200 L 100 200 Z');
    // The generated `d` passes validatePathData (the pre-commit gate).
    expect(validatePathData(pathD()).ok).toBe(true);
    // Default properties (spec 02:21) + the new element becomes the selection.
    const path = graph.getElementsSortedByZ()[0];
    expect(path.type).toBe('path');
    expect(path.properties.fill).toBe('#2563eb');
    expect(selection.idsSnapshot).toEqual([path.id]);
    // The whole drawing is exactly ONE history entry, and undo removes it.
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(draftPoints()).toBeNull(); // overlay gone with the mode

    graph.undo();
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('clicking the first node closes the path with exactly the clicked nodes, in ONE undo entry', () => {
    renderer.startPathDraw();
    click(100, 100);
    click(200, 100);
    click(200, 200);
    const before = graph.getHistory().undo;

    click(100, 100); // back on the first node → close

    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(1);
    expect(pathD()).toBe('M 100 100 L 200 100 L 200 200 Z');
    expect(validatePathData(pathD()).ok).toBe(true);
    expect(selection.idsSnapshot).toEqual([graph.getElementsSortedByZ()[0].id]);
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(draftPoints()).toBeNull();

    graph.undo();
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
  });

  it('double-click closes the path and records the closing node exactly once', () => {
    renderer.startPathDraw();
    click(100, 100);
    click(200, 100);
    const before = graph.getHistory().undo;

    doubleClick(200, 200); // two clicks at the same spot + dblclick

    expect(renderer.getDrawMode()).toBe('select');
    expect(pathD()).toBe('M 100 100 L 200 100 L 200 200 Z'); // not duplicated
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(draftPoints()).toBeNull();
  });

  it('Escape cancels the path session: no element, no history, no overlay leftovers', () => {
    const before = graph.getHistory().undo;
    renderer.startPathDraw();
    click(60, 60);
    click(160, 60);
    click(160, 160);

    const ev = key('Escape');

    expect(ev.defaultPrevented).toBe(true);
    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(viewport.querySelector('.vs-canvas-draw')).toBeNull();
    expect(viewport.querySelector('.vs-canvas-draw-ghost')).toBeNull();
  });

  it('Enter with fewer than 3 nodes discards the session like a cancel', () => {
    const before = graph.getHistory().undo;
    renderer.startPathDraw();
    click(100, 100);
    click(200, 100);

    key('Enter');

    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(draftPoints()).toBeNull();
  });

  it('a session whose generated `d` fails validatePathData commits nothing (gate before commit)', () => {
    const before = graph.getHistory().undo;
    renderer.setZoom(0); // screenToDoc divides by zoom → non-finite doc coords
    renderer.startPathDraw();
    // Non-finite coordinates → the generated `d` contains `Infinity` → the
    // pre-commit validatePathData gate rejects it and the session is
    // discarded exactly like a cancel: no element, no history entry.
    click(100, 100);
    click(200, 100);
    click(200, 200);

    key('Enter');

    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(draftPoints()).toBeNull();
  });
});

describe('CanvasRenderer — ticket 052 D2: a group renders as <g>', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let container: HTMLDivElement;
  let renderer: CanvasRenderer;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    renderer = new CanvasRenderer({ container }, graph, selection);
  });

  it('the group node has tagName "g" (not the unknown <group>)', () => {
    const group = graph.addElement('group');
    renderer.refresh();
    const node = container.querySelector(`[data-id="${group.id}"]`);
    expect(node).not.toBeNull();
    expect(node!.tagName).toBe('g');
  });
});

describe('CanvasRenderer — path node/tangent handles + hover (ticket 050 B1)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let renderer: CanvasRenderer;
  let container: HTMLDivElement;
  let svg: SVGSVGElement;
  let viewport: SVGGElement;
  let pathId: string;

  /** Hover move without a button: drives the path overlay highlight only. */
  function move(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y, buttons: 0 }),
    );
  }

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    // Default path (spec 02:21): `M 50 110 C 50 40 150 40 150 110 Z` →
    // 2 nodes + 1 cubic segment, closed.
    pathId = graph.addElement('path').id;

    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    renderer = new CanvasRenderer({ container }, graph, selection);

    const found = container.querySelector('svg');
    expect(found).not.toBeNull();
    svg = found as SVGSVGElement;
    const vp = svg.querySelector('.vs-canvas-viewport');
    expect(vp).not.toBeNull();
    viewport = vp as SVGGElement;
  });

  it('a selected path keeps the intact 8-box and ADDS 2 node + 2 tangent handles, tagged for B2', () => {
    selection.select(pathId);
    renderer.refresh();

    // Ticket 019: the bbox 8-box is untouched (its own class + attributes).
    expect(viewport.querySelectorAll('.vs-canvas-handle')).toHaveLength(8);
    expect(viewport.querySelectorAll('[data-handle-index]')).toHaveLength(8);

    // One 8 px square per node, centered on its anchor (50,110) and (150,110).
    const nodes = viewport.querySelectorAll('[data-path-node]');
    expect(nodes).toHaveLength(2);
    expect(nodes[0].getAttribute('x')).toBe('46'); // 50 − 4 (8 px centered)
    expect(nodes[0].getAttribute('y')).toBe('106'); // 110 − 4
    expect(nodes[0].getAttribute('width')).toBe('8');
    expect(nodes[1].getAttribute('x')).toBe('146'); // 150 − 4
    expect(nodes[1].getAttribute('y')).toBe('106');
    expect(nodes[1].getAttribute('width')).toBe('8');

    // The single cubic gives exactly two active drag handles: out of node 0
    // (50,40) and in of node 1 (150,40) — smaller 6 px squares.
    const tangents = viewport.querySelectorAll('[data-path-tangent]');
    expect(tangents).toHaveLength(2);
    const out0 = viewport.querySelector('[data-path-tangent="0-out"]');
    expect(out0).not.toBeNull();
    expect(out0!.getAttribute('x')).toBe('47'); // 50 − 3 (6 px centered)
    expect(out0!.getAttribute('y')).toBe('37'); // 40 − 3
    expect(out0!.getAttribute('width')).toBe('6');
    expect(viewport.querySelector('[data-path-tangent="1-in"]')).not.toBeNull();
    // Handles sitting on their anchor are never painted.
    expect(viewport.querySelector('[data-path-tangent="0-in"]')).toBeNull();
    expect(viewport.querySelector('[data-path-tangent="1-out"]')).toBeNull();
    // One connector line per painted tangent, anchor ↔ handle.
    expect(viewport.querySelectorAll('[data-path-tangent-line]')).toHaveLength(2);
  });

  it('non-path primaries gain no path handles (rect keeps 8, line keeps its 2 endpoints)', () => {
    const rectId = graph.addElement('rect').id;
    const lineId = graph.addElement('line').id;

    selection.select(rectId);
    renderer.refresh();
    expect(viewport.querySelectorAll('[data-path-node]')).toHaveLength(0);
    expect(viewport.querySelectorAll('[data-path-tangent]')).toHaveLength(0);
    expect(viewport.querySelectorAll('.vs-canvas-handle')).toHaveLength(8);

    selection.select(lineId);
    renderer.refresh();
    expect(viewport.querySelectorAll('[data-path-node]')).toHaveLength(0);
    expect(viewport.querySelectorAll('[data-path-tangent]')).toHaveLength(0);
    expect(viewport.querySelectorAll('.vs-canvas-handle')).toHaveLength(2); // p1 + p2 only
  });

  it('only the PRIMARY path paints the overlay (a secondary path stays an outline)', () => {
    const rectId = graph.addElement('rect').id;
    selection.set([pathId, rectId]); // primary = rect (last selected)
    renderer.refresh();

    expect(selection.primary).toBe(rectId);
    expect(viewport.querySelectorAll('[data-path-node]')).toHaveLength(0);
    expect(viewport.querySelectorAll('[data-path-tangent]')).toHaveLength(0);
    expect(viewport.querySelectorAll('.vs-canvas-selection')).toHaveLength(2); // both outlined
  });

  it('in draw mode the path handles disappear (the draft owns the canvas)', () => {
    selection.select(pathId);
    renderer.refresh();
    expect(viewport.querySelectorAll('[data-path-node]')).toHaveLength(2);

    renderer.startPathDraw();
    expect(viewport.querySelectorAll('[data-path-node]')).toHaveLength(0);
    expect(viewport.querySelectorAll('[data-path-tangent]')).toHaveLength(0);
    expect(viewport.querySelectorAll('[data-path-hover]')).toHaveLength(0);

    renderer.cancelDraw();
    expect(viewport.querySelectorAll('[data-path-node]')).toHaveLength(2);
    expect(viewport.querySelectorAll('[data-path-tangent]')).toHaveLength(2);
  });

  it('hover over a node highlights it in the DOM — and is purely visual', () => {
    selection.select(pathId);
    renderer.refresh();
    const before = graph.getHistory().undo;

    move(50, 110); // anchor of node 0

    const hovered = viewport.querySelector('[data-path-node="0"][data-path-hover]');
    expect(hovered).not.toBeNull();
    expect(hovered!.getAttribute('width')).toBe('10'); // 8 px + 2 px highlight
    expect(viewport.querySelector('[data-path-node="1"][data-path-hover]')).toBeNull();

    // Visual only: no history entry, no selection change, `d` untouched.
    expect(graph.getHistory().undo).toBe(before);
    expect(selection.idsSnapshot).toEqual([pathId]);
    expect(String(graph.getElement(pathId)!.properties.d)).toBe(
      'M 50 110 C 50 40 150 40 150 110 Z',
    );

    // Moving off the path clears the highlight.
    move(700, 550);
    expect(viewport.querySelectorAll('[data-path-hover]')).toHaveLength(0);
  });

  it('hover over a tangent highlights the drag handle (tangent precedence over the node)', () => {
    selection.select(pathId);
    renderer.refresh();

    move(50, 40); // out handle of node 0 (70 units from its anchor)

    const hovered = viewport.querySelector('[data-path-tangent="0-out"][data-path-hover]');
    expect(hovered).not.toBeNull();
    expect(hovered!.getAttribute('width')).toBe('8'); // 6 px + 2 px highlight
    expect(viewport.querySelector('[data-path-node="0"][data-path-hover]')).toBeNull();
    expect(viewport.querySelector('[data-path-tangent="1-in"][data-path-hover]')).toBeNull();
  });

  it('hover state never survives a selection change to another element', () => {
    selection.select(pathId);
    renderer.refresh();
    move(50, 110);
    expect(viewport.querySelectorAll('[data-path-hover]')).toHaveLength(1);

    const rectId = graph.addElement('rect').id;
    selection.select(rectId);
    renderer.refresh();
    expect(viewport.querySelectorAll('[data-path-hover]')).toHaveLength(0);

    // Selecting the path again must NOT resurrect the stale highlight: the
    // state was dropped (not just hidden by the missing paint pass).
    selection.select(pathId);
    renderer.refresh();
    expect(viewport.querySelectorAll('[data-path-node]')).toHaveLength(2);
    expect(viewport.querySelectorAll('[data-path-hover]')).toHaveLength(0);
  });
});

describe('CanvasRenderer — path node/tangent drag + active node (ticket 050 B2)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let renderer: CanvasRenderer;
  let container: HTMLDivElement;
  let svg: SVGSVGElement;
  let viewport: SVGGElement;
  let pathId: string;

  /** Pointerdown on a specific target (an overlay handle or an element). */
  function down(target: EventTarget, x: number, y: number): void {
    target.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, buttons: 1 }),
    );
  }

  /** Pointermove while the gesture owns the pointer (buttons=1). */
  function move(x: number, y: number, init: PointerEventInit = {}): void {
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y, buttons: 1, ...init }),
    );
  }

  /** Pointerup on the SVG: the press target may already be detached by the
   * re-render the gesture triggered, so the release always goes to the svg
   * (the same split the line-endpoint tests use). */
  function up(x: number, y: number, init: PointerEventInit = {}): void {
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: x, clientY: y, buttons: 0, ...init }),
    );
  }

  /** Plain click (down + up, no movement) on a target at document coords. */
  function click(target: EventTarget, x: number, y: number): void {
    down(target, x, y);
    up(x, y);
  }

  /** Click overlay node `index` (re-queried every time: every render rebuilds
   * the handles, so a stale reference would be detached before the pointerup). */
  function clickNode(index: number, x: number, y: number): void {
    const handle = viewport.querySelector(`[data-path-node="${index}"]`);
    expect(handle).not.toBeNull();
    click(handle!, x, y);
  }

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    // Default path (spec 02:21): `M 50 110 C 50 40 150 40 150 110 Z` →
    // 2 nodes + 1 cubic segment, closed.
    pathId = graph.addElement('path').id;

    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    renderer = new CanvasRenderer({ container }, graph, selection);

    const found = container.querySelector('svg');
    expect(found).not.toBeNull();
    svg = found as SVGSVGElement;
    const vp = svg.querySelector('.vs-canvas-viewport');
    expect(vp).not.toBeNull();
    viewport = vp as SVGGElement;
  });

  it('dragging a node moves the anchor AND its two handles by the same delta: live d, exactly one undo entry', () => {
    selection.select(pathId);
    renderer.refresh();
    const before = graph.getHistory().undo;
    const original = String(graph.getElement(pathId)!.properties.d); // untouched start

    const node = viewport.querySelector('[data-path-node="0"]');
    expect(node).not.toBeNull();
    down(node!, 50, 110); // anchor of node 0

    // LIVE update on the very first pointermove — and still ZERO entries,
    // because the transaction opened at pointerdown is still open.
    move(65, 120);
    expect(String(graph.getElement(pathId)!.properties.d)).toBe(
      'M 65 120 C 65 50 150 40 150 110 Z',
    );
    expect(graph.getHistory().undo).toBe(before);

    move(80, 130);
    up(80, 130);

    // Anchor (50,110) → (80,130) = delta (30,20) applied to the anchor AND
    // both handles (the curve is carried, not deformed).
    expect(String(graph.getElement(pathId)!.properties.d)).toBe(
      'M 80 130 C 80 60 150 40 150 110 Z',
    );
    expect(graph.getHistory().undo).toBe(before + 1); // one gesture = one entry

    // A single undo rolls the whole gesture back.
    graph.undo();
    expect(String(graph.getElement(pathId)!.properties.d)).toBe(original);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('pointerdown + pointerup on a node without moving creates no history entry (ticket 021)', () => {
    selection.select(pathId);
    renderer.refresh();
    const before = graph.getHistory().undo;
    const original = String(graph.getElement(pathId)!.properties.d);

    const node = viewport.querySelector('[data-path-node="0"]');
    expect(node).not.toBeNull();
    down(node!, 50, 110);
    up(50, 110);

    expect(graph.getHistory().undo).toBe(before);
    expect(String(graph.getElement(pathId)!.properties.d)).toBe(original);
  });

  it('Shift snaps the dragged node to 45° around its press-time anchor, preserving the distance', () => {
    selection.select(pathId);
    renderer.refresh();

    const node = viewport.querySelector('[data-path-node="0"]');
    expect(node).not.toBeNull();
    down(node!, 50, 110);
    // Raw pointer (150,160) from the press anchor (50,110) ≈ 26.6° → 45°.
    move(150, 160, { shiftKey: true });
    up(150, 160, { shiftKey: true });

    const model = parsePathModel(String(graph.getElement(pathId)!.properties.d));
    expect(model).not.toBeNull();
    const anchor = model!.nodes[0].anchor;
    const dx = anchor.x - 50;
    const dy = anchor.y - 110;
    expect((Math.atan2(dy, dx) * 180) / Math.PI).toBeCloseTo(45, 9);
    // The `d` serializer rounds to 4 decimals, so the distance comes back
    // with that same quantization error (1e-4 scale).
    expect(Math.hypot(dx, dy)).toBeCloseTo(Math.hypot(100, 50), 3);
    // Concrete coordinates (snapAngle(50,110 → 150,160) at 45°, 4-decimal d).
    expect(anchor.x).toBeCloseTo(129.0569, 3);
    expect(anchor.y).toBeCloseTo(189.0569, 3);
    // The handles ride along with the same delta.
    expect(model!.nodes[0].outHandle.x).toBeCloseTo(129.0569, 3);
    expect(model!.nodes[0].outHandle.y).toBeCloseTo(119.0569, 3);
  });

  it('dragging a tangent moves only that handle; a smooth node stays collinear with its opposite length preserved', () => {
    // 3-node path whose middle node is SMOOTH: in (150,40), out (150,160) —
    // collinear, lengths 70 vs 50.
    const smoothD = 'M 50 110 C 50 40 150 40 150 110 C 150 160 250 180 250 110';
    graph.setElementGeometry(pathId, { d: smoothD });
    selection.select(pathId);
    renderer.refresh();
    const before = graph.getHistory().undo;

    const tangent = viewport.querySelector('[data-path-tangent="1-out"]');
    expect(tangent).not.toBeNull();
    down(tangent!, 150, 160);
    move(200, 160);
    up(200, 160);

    const d = String(graph.getElement(pathId)!.properties.d);
    // The cubic really changed (c1 of segment 1 = the dragged handle) AND the
    // incoming control of the same node was re-aligned by the smooth rule.
    expect(d).toBe('M 50 110 C 50 40 100.5025 60.5025 150 110 C 200 160 250 180 250 110');
    expect(graph.getHistory().undo).toBe(before + 1);

    const model = parsePathModel(d);
    expect(model).not.toBeNull();
    const node = model!.nodes[1];
    const vin = { x: node.inHandle.x - node.anchor.x, y: node.inHandle.y - node.anchor.y };
    const vout = { x: node.outHandle.x - node.anchor.x, y: node.outHandle.y - node.anchor.y };
    // Collinear: cross product ≈ 0.
    expect(Math.abs(vin.x * vout.y - vin.y * vout.x)).toBeLessThan(1e-6);
    // Smooth keeps the opposite length (70) while the dragged side follows.
    expect(Math.hypot(vin.x, vin.y)).toBeCloseTo(70, 4);
    expect(vout.x).toBeCloseTo(50, 6);
    expect(vout.y).toBeCloseTo(50, 6);
    // The anchor itself never moves while a tangent is dragged.
    expect(node.anchor.x).toBeCloseTo(150, 9);
    expect(node.anchor.y).toBeCloseTo(110, 9);
  });

  it('dragging a tangent of a symmetric node keeps both handle lengths equal', () => {
    // Middle node SYMMETRIC: in (150,40), out (150,180) — collinear, both 70.
    const symmetricD = 'M 50 110 C 50 40 150 40 150 110 C 150 180 250 180 250 110';
    graph.setElementGeometry(pathId, { d: symmetricD });
    selection.select(pathId);
    renderer.refresh();

    const tangent = viewport.querySelector('[data-path-tangent="1-out"]');
    expect(tangent).not.toBeNull();
    down(tangent!, 150, 180);
    move(200, 130);
    up(200, 130);

    const d = String(graph.getElement(pathId)!.properties.d);
    expect(d).toBe('M 50 110 C 50 40 100 90 150 110 C 200 130 250 180 250 110');

    const model = parsePathModel(d);
    expect(model).not.toBeNull();
    const node = model!.nodes[1];
    const vin = { x: node.inHandle.x - node.anchor.x, y: node.inHandle.y - node.anchor.y };
    const vout = { x: node.outHandle.x - node.anchor.x, y: node.outHandle.y - node.anchor.y };
    expect(Math.hypot(vin.x, vin.y)).toBeCloseTo(Math.hypot(vout.x, vout.y), 4); // equal lengths
    expect(Math.abs(vin.x * vout.y - vin.y * vout.x)).toBeLessThan(1e-6); // mirrored
  });

  it('a node adjacent to an arc refuses the drag: `d` untouched, no history entry', () => {
    // Node 0 and node 1 touch the arc (read-only in B1/B2).
    const arcD = 'M 50 110 A 50 50 0 0 1 150 110 C 150 40 250 40 250 110';
    graph.setElementGeometry(pathId, { d: arcD });
    selection.select(pathId);
    renderer.refresh();
    const before = graph.getHistory().undo;
    const original = String(graph.getElement(pathId)!.properties.d);
    expect(validatePathData(original).ok).toBe(true);

    const node = viewport.querySelector('[data-path-node="0"]');
    expect(node).not.toBeNull();
    down(node!, 50, 110);
    move(90, 150); // well past the drag threshold — still rejected
    up(90, 150);

    expect(String(graph.getElement(pathId)!.properties.d)).toBe(original);
    expect(graph.getHistory().undo).toBe(before); // rejected gesture = 0 entries
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(0); // it was a drag, not a click
  });

  it('a click on a node marks it active; a click on another node switches it (visual state only)', () => {
    selection.select(pathId);
    renderer.refresh();
    const before = graph.getHistory().undo;

    clickNode(0, 50, 110);
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    expect(viewport.querySelector('[data-path-node="0"][data-path-active]')).not.toBeNull();

    clickNode(1, 150, 110);
    expect(viewport.querySelector('[data-path-node="0"][data-path-active]')).toBeNull();
    expect(viewport.querySelector('[data-path-node="1"][data-path-active]')).not.toBeNull();
    // Only nodes are marked: tangents never become active.
    expect(viewport.querySelectorAll('[data-path-tangent][data-path-active]')).toHaveLength(0);

    // Purely visual: no history entry, `d` and selection untouched.
    expect(graph.getHistory().undo).toBe(before);
    expect(String(graph.getElement(pathId)!.properties.d)).toBe(
      'M 50 110 C 50 40 150 40 150 110 Z',
    );
    expect(selection.idsSnapshot).toEqual([pathId]);
  });

  it('the active node is dropped by a click on the body, on empty space, on another element and by a selection change', () => {
    const rectId = graph.addElement('rect').id;
    // Park the rect far away: it must only be clicked on purpose (a default
    // rect at (50,50,100,60) would sit in front of the path body and win the
    // hit test).
    graph.moveElement(rectId, 550, 450);
    selection.select(pathId);
    renderer.refresh();

    // 1. Click on the BODY of the path (its implied closing edge runs through
    //    y = 110) → the active node is dropped.
    clickNode(0, 50, 110);
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    const pathEl = viewport.querySelector('path');
    expect(pathEl).not.toBeNull();
    click(pathEl!, 100, 110);
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(0);

    // 2. Click on EMPTY space (a plain click keeps its old selection-clearing
    //    behavior, so the selection is restored below).
    clickNode(0, 50, 110);
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    click(svg, 400, 300); // clear of the path (44..156 × 34..116) and the rect
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(0);
    selection.select(pathId);
    renderer.refresh();

    // 3. Click on ANOTHER element (the rect parked at (600,500)-(700,560)).
    clickNode(0, 50, 110);
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    const rectEl = viewport.querySelector(`[data-id="${rectId}"]`);
    expect(rectEl).not.toBeNull();
    click(rectEl!, 650, 530);
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(0);

    // 4. SELECTION CHANGE away from the path drops the state for good —
    //    re-selecting the path must NOT resurrect it.
    selection.select(pathId);
    renderer.refresh();
    clickNode(0, 50, 110);
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    selection.select(rectId);
    renderer.refresh();
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(0);
    selection.select(pathId);
    renderer.refresh();
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(0);

    // 5. The selectionchange forward from app.ts drops it even when the
    //    primary path stays the same: a later repaint must not resurrect it.
    clickNode(0, 50, 110);
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    graph.dispatchEvent(new CustomEvent('selectionchange'));
    renderer.refresh();
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(0);
  });
});

describe('CanvasRenderer — active path node shortcuts (ticket 050 B3)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let renderer: CanvasRenderer;
  let container: HTMLDivElement;
  let svg: SVGSVGElement;
  let viewport: SVGGElement;
  let pathId: string;
  /** Disposer of the app.ts stand-in installed by `installAppKeyHandler`. */
  let disposeAppKeyHandler: (() => void) | null = null;

  /** Pointerdown on a specific target (an overlay handle or an element). */
  function down(target: EventTarget, x: number, y: number): void {
    target.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, buttons: 1 }),
    );
  }

  /** Pointerup on the SVG (the press target may be detached by a re-render). */
  function up(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: x, clientY: y, buttons: 0 }),
    );
  }

  /** Plain click (down + up, no movement) on a target at document coords. */
  function click(target: EventTarget, x: number, y: number): void {
    down(target, x, y);
    up(x, y);
  }

  /** Click overlay node `index` (re-queried: every render rebuilds the handles). */
  function clickNode(index: number, x: number, y: number): void {
    const handle = viewport.querySelector(`[data-path-node="${index}"]`);
    expect(handle).not.toBeNull();
    click(handle!, x, y);
  }

  /**
   * Dispatch a keydown on `target` (default: the body) so it runs through the
   * window listeners the canvas and app.ts install. Returns the event for
   * `defaultPrevented` assertions.
   */
  function key(
    k: string,
    target: EventTarget = document.body,
    init: KeyboardEventInit = {},
  ): KeyboardEvent {
    const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(ev);
    return ev;
  }

  /**
   * Replicate app.ts's global keydown (undo/redo/delete with the input and
   * draw-mode guards, ticket 017) on window — registered AFTER the renderer,
   * exactly like the composition root does (canvas at app.ts:84, keydown at
   * app.ts:353). `seen` counts every invocation (proof of which phase the
   * key reached) and `deletes` counts runs of the element-delete branch.
   */
  function installAppKeyHandler(): { seen: number; deletes: number } {
    const state = { seen: 0, deletes: 0 };
    const handler = (e: KeyboardEvent): void => {
      state.seen += 1;
      const target = e.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        if (e.key === 'Backspace' || e.key === 'Delete') {
          if (renderer.getDrawMode() !== 'select') return;
          const ids = selection.idsSnapshot;
          if (ids.length > 0) {
            // Whole-selection delete: one transaction → one undo (app.ts).
            graph.beginTransaction();
            for (const id of ids) {
              graph.removeElement(id);
            }
            graph.commitTransaction();
            selection.clear();
            state.deletes += 1;
          }
        }
      }
    };
    window.addEventListener('keydown', handler);
    disposeAppKeyHandler = () => window.removeEventListener('keydown', handler);
    return state;
  }

  /** The path's current `d` (fails the test when the element is gone). */
  function pathD(): string {
    const path = graph.getElement(pathId);
    expect(path).toBeDefined();
    return String(path!.properties.d ?? '');
  }

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    // 4-node OPEN path: every allowed delete stays above the minimum count.
    pathId = graph.addElement('path').id;
    graph.setElementGeometry(pathId, { d: 'M 50 110 L 150 40 L 250 110 L 150 180' });

    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    renderer = new CanvasRenderer({ container }, graph, selection);

    const found = container.querySelector('svg');
    expect(found).not.toBeNull();
    svg = found as SVGSVGElement;
    const vp = svg.querySelector('.vs-canvas-viewport');
    expect(vp).not.toBeNull();
    viewport = vp as SVGGElement;

    // The whole file shares ONE window and every renderer's listeners stay
    // registered: an earlier block can leave a renderer holding an active
    // node (or a live draw session), and that leftover would swallow this
    // test's keys before this renderer sees them. One Escape drops every
    // foreign active node and cancels every foreign draw session — each
    // renderer clears ITS OWN state on the key — while this fresh renderer
    // has none and stays untouched.
    key('Escape');
  });

  afterEach(() => {
    disposeAppKeyHandler?.();
    disposeAppKeyHandler = null;
  });

  it('without an active node Supr keeps app.ts byte-identical: the ELEMENT is deleted', () => {
    const app = installAppKeyHandler();
    selection.select(pathId);
    renderer.refresh();
    const before = graph.getHistory().undo;
    const original = pathD();

    // Plain Supr: app.ts's delete branch sits behind ctrl/meta (ticket 017),
    // so today nothing happens — and the canvas must not swallow the key
    // either (the app handler still SEES it).
    const plain = key('Delete');
    expect(app.seen).toBe(1);
    expect(plain.defaultPrevented).toBe(false);
    expect(pathD()).toBe(original);
    expect(graph.getElement(pathId)).toBeDefined();
    expect(graph.getHistory().undo).toBe(before);

    // Ctrl+Supr deletes the WHOLE selection in one transaction — the
    // behavior that must survive B3 untouched when no node is active.
    const ctrl = key('Delete', document.body, { ctrlKey: true });
    expect(ctrl.defaultPrevented).toBe(false);
    expect(app.deletes).toBe(1);
    expect(graph.getElement(pathId)).toBeUndefined();
    expect(selection.idsSnapshot).toEqual([]);
    expect(graph.getHistory().undo).toBe(before + 1);
  });

  it('Delete with an active node removes THAT node in ONE undo entry, never app.ts', () => {
    const app = installAppKeyHandler();
    selection.select(pathId);
    renderer.refresh();
    clickNode(1, 150, 40); // anchor of node 1 → active
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    const before = graph.getHistory().undo;

    // Ctrl+Supr is the combination app.ts uses to delete the ELEMENT: the
    // capture listener must eat it and delete only the node.
    const ev = key('Delete', document.body, { ctrlKey: true });

    expect(ev.defaultPrevented).toBe(true);
    expect(app.seen).toBe(0); // never reached the bubble phase (app.ts)
    expect(app.deletes).toBe(0);
    expect(pathD()).toBe('M 50 110 L 250 110 L 150 180'); // node 1 gone
    expect(validatePathData(pathD()).ok).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 1); // exactly ONE entry
    expect(graph.getElement(pathId)).toBeDefined(); // the element SURVIVES
    expect(selection.idsSnapshot).toEqual([pathId]); // ... and stays selected
    // The active node advanced to the sanitized index (1 = the node that
    // took the deleted slot, anchor (250,110)).
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    expect(viewport.querySelector('[data-path-node="1"][data-path-active]')).not.toBeNull();

    // One undo rolls the whole delete back.
    graph.undo();
    expect(pathD()).toBe('M 50 110 L 150 40 L 250 110 L 150 180');
    expect(graph.getHistory().undo).toBe(before);
  });

  it('a rejected deleteNode still consumes Supr: identical `d`, zero entries, element intact', () => {
    const app = installAppKeyHandler();
    // Closed path at the minimum node count (2 < 3): deleteNode rejects
    // every index (min-size gate).
    graph.setElementGeometry(pathId, { d: 'M 50 110 C 50 40 150 40 150 110 Z' });
    selection.select(pathId);
    renderer.refresh();
    clickNode(0, 50, 110);
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    const before = graph.getHistory().undo;
    const original = pathD();

    const ev = key('Delete', document.body, { ctrlKey: true });

    expect(ev.defaultPrevented).toBe(true); // swallowed → app.ts never sees it
    expect(app.seen).toBe(0);
    expect(app.deletes).toBe(0);
    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(before); // ZERO entries
    expect(graph.getElement(pathId)).toBeDefined();
    expect(selection.idsSnapshot).toEqual([pathId]);
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1); // stays active
  });

  it('input guard (ticket 017): Supr and Escape typed in a field touch nothing', () => {
    selection.select(pathId);
    renderer.refresh();
    clickNode(0, 50, 110);
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    const before = graph.getHistory().undo;
    const original = pathD();
    const input = document.createElement('input');
    document.body.appendChild(input);

    const evDel = key('Delete', input, { ctrlKey: true });
    const evEsc = key('Escape', input);

    expect(evDel.defaultPrevented).toBe(false);
    expect(evEsc.defaultPrevented).toBe(false);
    expect(pathD()).toBe(original); // the node is NOT deleted
    expect(graph.getHistory().undo).toBe(before);
    expect(graph.getElement(pathId)).toBeDefined(); // the element is NOT deleted
    expect(selection.idsSnapshot).toEqual([pathId]);
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);

    input.remove();
  });

  it('Escape drops the active node: visual state only (no document, history or selection change)', () => {
    selection.select(pathId);
    renderer.refresh();
    clickNode(2, 250, 110); // anchor of node 2 → active
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    const before = graph.getHistory().undo;
    const original = pathD();

    const ev = key('Escape');

    expect(ev.defaultPrevented).toBe(true); // handled by the canvas
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(0); // paint gone
    expect(viewport.querySelector('[data-path-node="2"]')).not.toBeNull(); // overlay stays
    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(before);
    expect(selection.idsSnapshot).toEqual([pathId]);

    // With no active node Escape keeps doing nothing new (the draw-session
    // Escape is covered by the existing T-S4 tests, untouched).
    const idle = key('Escape');
    expect(idle.defaultPrevented).toBe(false);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('Backspace deletes the active node too: the same single-entry operation', () => {
    selection.select(pathId);
    renderer.refresh();
    clickNode(0, 50, 110);
    const before = graph.getHistory().undo;

    const ev = key('Backspace');

    expect(ev.defaultPrevented).toBe(true);
    expect(pathD()).toBe('M 150 40 L 250 110 L 150 180'); // node 0 + its edge dropped
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(graph.getElement(pathId)).toBeDefined();
    expect(selection.idsSnapshot).toEqual([pathId]);
  });
});

describe('CanvasRenderer — Figma-style curves while drawing (ticket 050 C1 / T-S6)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let renderer: CanvasRenderer;
  let container: HTMLDivElement;
  let svg: SVGSVGElement;
  let viewport: SVGGElement;

  /** Pointerdown on the SVG — a press that may become a curve drag. */
  function down(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, buttons: 1 }),
    );
  }

  /** Pointermove while the press owns the pointer (buttons=1). */
  function move(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y, buttons: 1 }),
    );
  }

  /** Hover without a button: drives the ghost segment only. */
  function hover(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y, buttons: 0 }),
    );
  }

  /** Pointerup on the SVG. */
  function up(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: x, clientY: y, buttons: 0 }),
    );
  }

  /** Plain click = press + release at the same point (no movement). */
  function click(x: number, y: number): void {
    down(x, y);
    up(x, y);
  }

  /** The draft overlay's `d` — a curved draft paints as a path (T-S6). */
  function draftD(): string | null {
    return viewport.querySelector('.vs-canvas-draw')?.getAttribute('d') ?? null;
  }

  /** The draft overlay's `points` — a straight draft paints as a polyline. */
  function draftPoints(): string | null {
    return viewport.querySelector('.vs-canvas-draw')?.getAttribute('points') ?? null;
  }

  /** The `d` of the path at `index` in paint order; fails when absent. */
  function pathDAt(index: number): string {
    const paths = graph.getElementsSortedByZ().filter((e) => e.type === 'path');
    expect(paths.length).toBeGreaterThan(index);
    return String(paths[index].properties.d ?? '');
  }

  /** Keydown on the body so it reaches the canvas window listeners (T-S4). */
  function key(k: string): KeyboardEvent {
    const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    document.body.dispatchEvent(ev);
    return ev;
  }

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();

    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    renderer = new CanvasRenderer({ container }, graph, selection);

    const found = container.querySelector('svg');
    expect(found).not.toBeNull();
    svg = found as SVGSVGElement;
    const vp = svg.querySelector('.vs-canvas-viewport');
    expect(vp).not.toBeNull();
    viewport = vp as SVGGElement;
  });

  it('press + drag records a curved node: exact C in the final d, inherited C next, flat side stays L, ONE undo', () => {
    const before = graph.getHistory().undo;
    renderer.startPathDraw();
    click(100, 100); // node 0 — plain click
    down(200, 100); // node 1 recorded AT the press point
    move(210, 110); // past the 3 px threshold → symmetric tangent (10,10)

    // Live preview (the ghost shows the curve + the stretching tirador): the
    // draft is painted as a real path carrying the in-progress cubic.
    expect(draftD()).toBe('M 100 100 C 100 100 190 90 200 100');
    expect(draftPoints()).toBeNull(); // no polyline while the draft has a curve
    // The ghost stretches from the vertex to the cursor — during the drag it
    // IS the out tirador (outHandle = anchor + delta = cursor).
    const ghost = viewport.querySelector('.vs-canvas-draw-ghost');
    expect(ghost).not.toBeNull();
    expect(ghost!.getAttribute('x1')).toBe('200');
    expect(ghost!.getAttribute('y1')).toBe('100');
    expect(ghost!.getAttribute('x2')).toBe('210');
    expect(ghost!.getAttribute('y2')).toBe('110');
    // The mirrored in tirador is drawn with its grip at inHandle (190,90).
    const lines = viewport.querySelectorAll('.vs-canvas-draw-tangent-line');
    expect(lines).toHaveLength(2);
    expect(lines[0].getAttribute('x1')).toBe('200');
    expect(lines[0].getAttribute('y1')).toBe('100');
    expect(lines[0].getAttribute('x2')).toBe('190');
    expect(lines[0].getAttribute('y2')).toBe('90');
    const grips = viewport.querySelectorAll('.vs-canvas-draw-tangent-handle');
    expect(grips).toHaveLength(2);
    expect(grips[0].getAttribute('x')).toBe('187'); // 190 − 3 (6 px centered)
    expect(grips[0].getAttribute('y')).toBe('87');
    // The draft never touches the document or the history.
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);

    up(210, 110);
    click(300, 100); // node 2 — plain click AFTER the curved one
    click(400, 100); // node 3 — plain click
    key('Enter');

    // The segment born from the curved node inherits its out handle → `C`
    // (the serializer normalizes the smooth continuation to `C`, the same
    // geometry an `S` would describe); the far side stays a straight `L`.
    expect(pathDAt(0)).toBe(
      'M 100 100 C 100 100 190 90 200 100 C 210 110 300 100 300 100 L 400 100 Z',
    );
    expect(validatePathData(pathDAt(0)).ok).toBe(true);
    expect(graph.getElementsSortedByZ()).toHaveLength(1);
    expect(graph.getHistory().undo).toBe(before + 1); // the whole drawing = ONE entry
    expect(draftD()).toBeNull(); // overlay gone with the mode

    graph.undo();
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('the first tangent repaints even when the cursor sits where a previous hover already left it', () => {
    renderer.startPathDraw();
    click(100, 100);
    hover(210, 110); // ghost cursor parked at (210,110)
    down(200, 100); // node 1 recorded at the press point
    move(210, 110); // SAME document point as the parked cursor

    // No cursor change happened, but the curve did — it must still paint.
    expect(draftD()).toBe('M 100 100 C 100 100 190 90 200 100');
    up(210, 110);
    renderer.cancelDraw();
  });

  it('dragging the FIRST vertex creates no curve (no incoming segment; the session stays straight)', () => {
    const before = graph.getHistory().undo;
    renderer.startPathDraw();
    down(100, 100); // first vertex of the session
    move(140, 140); // dragged well past the threshold — nothing to bend
    up(140, 140);
    click(200, 100);
    click(200, 200);
    key('Enter');

    expect(pathDAt(0)).toBe('M 100 100 L 200 100 L 200 200 Z');
    expect(graph.getHistory().undo).toBe(before + 1);
  });

  it('Escape after a curve gesture cancels the session: 0 elements, 0 entries, no overlay leftovers', () => {
    const before = graph.getHistory().undo;
    renderer.startPathDraw();
    click(100, 100);
    down(200, 100);
    move(210, 110); // the curved node really is in the draft...
    expect(draftD()).not.toBeNull();

    key('Escape');
    up(210, 110); // the button is released after the cancel

    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(viewport.querySelector('.vs-canvas-draw')).toBeNull();
    expect(viewport.querySelector('.vs-canvas-draw-ghost')).toBeNull();
    expect(viewport.querySelector('.vs-canvas-draw-tangent-line')).toBeNull();
    expect(viewport.querySelector('.vs-canvas-draw-tangent-handle')).toBeNull();

    // The press-drag state went with it: a fresh session starts clean and
    // straight (plain clicks stay byte-identical to the T-S5 behavior).
    renderer.startPathDraw();
    click(10, 10);
    expect(draftPoints()).toBe('10,10');
    renderer.cancelDraw();
    expect(graph.getHistory().undo).toBe(before);
  });

  it('a session of plain clicks after a curved one still serializes to the exact straight M/L/Z', () => {
    renderer.startPathDraw();
    click(100, 100);
    down(200, 100);
    move(210, 110);
    up(210, 110);
    click(300, 100);
    key('Enter');
    expect(pathDAt(0)).toContain('C'); // session 1 really carried a curve

    renderer.startPathDraw();
    click(100, 100);
    click(200, 100);
    click(200, 200);
    key('Enter');

    // Byte-identical to what T-S5 produced before curves existed.
    expect(pathDAt(1)).toBe('M 100 100 L 200 100 L 200 200 Z');
    expect(validatePathData(pathDAt(1)).ok).toBe(true);
    expect(renderer.getDrawMode()).toBe('select');
  });
});

describe('CanvasRenderer — dragging a straight segment into a curve (ticket 050 C1 / T-S6)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let renderer: CanvasRenderer;
  let container: HTMLDivElement;
  let svg: SVGSVGElement;
  let viewport: SVGGElement;
  let pathId: string;

  /** Pointerdown on the SVG — the press may land on a path segment. */
  function down(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, buttons: 1 }),
    );
  }

  /** Pointermove while the press owns the pointer (buttons=1). */
  function move(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y, buttons: 1 }),
    );
  }

  /** Pointerup on the SVG. */
  function up(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: x, clientY: y, buttons: 0 }),
    );
  }

  /** The path's current `d` (fails the test when the element is gone). */
  function pathD(): string {
    const path = graph.getElement(pathId);
    expect(path).toBeDefined();
    return String(path!.properties.d ?? '');
  }

  /** The path as the canvas paints it right now (the T-S6 preview). */
  function paintedD(): string | null {
    return viewport.querySelector(`path[data-id="${pathId}"]`)?.getAttribute('d') ?? null;
  }

  /** Keydown on the body so it reaches the canvas window listeners. */
  function key(k: string): KeyboardEvent {
    const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    document.body.dispatchEvent(ev);
    return ev;
  }

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    // Open path whose FIRST segment is a straight stored `L` (the second one
    // stays straight too, so both rejections can be told apart from it).
    pathId = graph.addElement('path').id;
    graph.setElementGeometry(pathId, { d: 'M 50 110 L 150 110 L 250 110' });

    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    renderer = new CanvasRenderer({ container }, graph, selection);

    const found = container.querySelector('svg');
    expect(found).not.toBeNull();
    svg = found as SVGSVGElement;
    const vp = svg.querySelector('.vs-canvas-viewport');
    expect(vp).not.toBeNull();
    viewport = vp as SVGGElement;

    selection.select(pathId);
    renderer.refresh();
  });

  it('dragging the straight segment makes B(0.5) follow the cursor exactly: 1 undo entry, handles mirror the controls', () => {
    const before = graph.getHistory().undo;
    const original = pathD();

    down(100, 110); // press on the segment (its midpoint)
    move(107.5, 114.5); // past the 3 px threshold

    // Live preview: the canvas paints the curve while the document still
    // holds the straight `d` (the write happens at pointerup) and the open
    // transaction means ZERO entries so far.
    expect(paintedD()).toBe('M 50 110 C 60 116 160 116 150 110 L 250 110');
    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(before);
    // The invariant is visible in the overlay: node 0 writes outHandle = c1.
    expect(viewport.querySelector('[data-path-tangent="0-out"]')).not.toBeNull();

    up(107.5, 114.5);

    const d = pathD();
    expect(d).toBe('M 50 110 C 60 116 160 116 150 110 L 250 110');
    expect(validatePathData(d).ok).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 1); // one gesture = one entry

    const model = parsePathModel(d);
    expect(model).not.toBeNull();
    const segment = model!.segments[0];
    if (segment.kind !== 'cubic') throw new Error('the straight segment did not become cubic');
    // B(0.5) = (A + 3·c1 + 3·c2 + B)/8 lands EXACTLY on the cursor, because
    // v = (cursor − midpoint)·(4/3) compensates the 3/4 the cubic halves lose.
    const a = model!.nodes[0].anchor;
    const b = model!.nodes[1].anchor;
    const mid = {
      x: (a.x + 3 * segment.c1.x + 3 * segment.c2.x + b.x) / 8,
      y: (a.y + 3 * segment.c1.y + 3 * segment.c2.y + b.y) / 8,
    };
    expect(Math.hypot(mid.x - 107.5, mid.y - 114.5)).toBeLessThan(1e-6);
    // The endpoints keep their type (corner) and mirror the controls.
    expect(model!.nodes[0].type).toBe('corner');
    expect(model!.nodes[1].type).toBe('corner');
    expect(model!.nodes[0].outHandle).toEqual({ x: 60, y: 116 });
    expect(model!.nodes[1].inHandle).toEqual({ x: 160, y: 116 });
    // The other side of the path is untouched.
    expect(model!.segments[1].kind).toBe('line');

    // A single undo rolls the whole drag back.
    graph.undo();
    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('a press without moving — and one below the 3 px threshold — create ZERO entries and leave `d` untouched', () => {
    const before = graph.getHistory().undo;
    const original = pathD();

    down(100, 110);
    up(100, 110);
    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(before);

    down(100, 110);
    move(101.5, 110); // 1.5 px — still a click
    up(101.5, 110);
    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('Escape during the segment drag restores the press-time `d` and closes with ZERO entries (no leftovers)', () => {
    const beforeUndo = graph.getHistory().undo;
    const beforeRedo = graph.getHistory().redo;
    const original = pathD();

    down(100, 110);
    move(107.5, 114.5);
    expect(paintedD()).toContain('C'); // the preview really was on screen
    const ev = key('Escape');

    expect(ev.defaultPrevented).toBe(true); // the gesture consumed the key
    expect(pathD()).toBe(original); // byte-identical document
    expect(graph.getHistory().undo).toBe(beforeUndo);
    expect(graph.getHistory().redo).toBe(beforeRedo); // zero entries in BOTH stacks

    // The gesture is gone: releasing afterwards changes nothing...
    up(107.5, 114.5);
    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(beforeUndo);

    // ...and the next press starts a fresh drag (no stale state survived).
    down(100, 110);
    move(107.5, 114.5);
    up(107.5, 114.5);
    expect(pathD()).not.toBe(original);
    expect(graph.getHistory().undo).toBe(beforeUndo + 1);
  });

  it('a press on an ARC segment (read-only) starts no gesture: byte-identical `d`, ZERO entries', () => {
    graph.setElementGeometry(pathId, { d: 'M 50 110 A 50 50 0 0 1 150 110 L 250 110' });
    renderer.refresh();
    const before = graph.getHistory().undo;
    const original = pathD();

    down(100, 60); // top of the semicircular arc (B1 never samples arcs)
    up(100, 60);

    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(before);
  });

  it("dragging over an arc falls through to today's body move: the path translates, NO curve ever appears", () => {
    graph.setElementGeometry(pathId, { d: 'M 50 110 A 50 50 0 0 1 150 110 L 250 110' });
    renderer.refresh();
    const original = pathD();
    const before = graph.getHistory().undo;

    down(100, 60);
    move(110, 70); // past the threshold — still no segment gesture
    up(110, 70);

    // Exactly the pre-C1 body gesture (translatePathData is what
    // moveElement applies), and the arc was never converted.
    expect(pathD()).toBe(translatePathData(original, 10, 10));
    expect(pathD().includes('C')).toBe(false);
    expect(graph.getHistory().undo).toBe(before + 1);
  });

  it('dragging an existing CUBIC segment never re-converts it (B2 owns curves): only the body move runs', () => {
    graph.setElementGeometry(pathId, { d: 'M 50 110 C 50 40 150 40 150 110' });
    renderer.refresh();
    const original = pathD();
    const before = graph.getHistory().undo;

    down(100, 57.5); // ON the cubic (its t = 0.5 point)
    move(110, 67.5);
    up(110, 67.5);

    // The controls were NOT re-derived toward the cursor: the press fell
    // through to the unchanged body gesture (pure translation).
    expect(pathD()).toBe(translatePathData(original, 10, 10));
    expect(graph.getHistory().undo).toBe(before + 1);
  });

  it("another element in front of the segment keeps today's front-to-back hit: it moves, the path does not", () => {
    const rectId = graph.addElement('rect').id; // z above the path, covering the press point
    renderer.refresh();
    const original = pathD();
    const before = graph.getHistory().undo;

    down(100, 110); // on the path's straight segment, but UNDER the rect
    move(110, 120);
    up(110, 120);

    expect(pathD()).toBe(original); // the segment gesture never started
    expect(graph.getElement(rectId)!.properties.x).toBe(60); // today's body move won
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(selection.primary).toBe(rectId); // plain click still selects the front element
  });
});

describe('CanvasRenderer — open path finish with Shift+Enter (ticket 050 C3)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let renderer: CanvasRenderer;
  let container: HTMLDivElement;
  let svg: SVGSVGElement;
  let viewport: SVGGElement;

  /** Plain click at document coords (identity CTM → client === doc). */
  function click(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: x, clientY: y, buttons: 0 }),
    );
  }

  /** Press without release — arms the C1 curve gesture on the recorded node. */
  function down(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, buttons: 1 }),
    );
  }

  /** Pointermove while the press owns the pointer (buttons=1). */
  function move(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y, buttons: 1 }),
    );
  }

  /** Pointerup on the SVG. */
  function up(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: x, clientY: y, buttons: 0 }),
    );
  }

  /**
   * Session keydown (T-S4) with optional modifiers — C3 needs `shiftKey` on
   * Enter/Escape. Returns the event for `defaultPrevented` assertions (the
   * session keys must consume the key).
   */
  function key(k: string, init: KeyboardEventInit = {}): KeyboardEvent {
    const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
    document.body.dispatchEvent(ev);
    return ev;
  }

  /** The draft overlay (`points` for a straight draft, `d` once curved), or null. */
  function draftOverlay(): SVGElement | null {
    return viewport.querySelector('.vs-canvas-draw');
  }

  /** The `d` of the path at `index` in paint order; fails when absent. */
  function pathDAt(index: number): string {
    const paths = graph.getElementsSortedByZ().filter((e) => e.type === 'path');
    expect(paths.length).toBeGreaterThan(index);
    return String(paths[index].properties.d ?? '');
  }

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();

    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    renderer = new CanvasRenderer({ container }, graph, selection);

    const found = container.querySelector('svg');
    expect(found).not.toBeNull();
    svg = found as SVGSVGElement;
    const vp = svg.querySelector('.vs-canvas-viewport');
    expect(vp).not.toBeNull();
    viewport = vp as SVGGElement;
  });

  it('Shift+Enter finishes the session OPEN: exact `d` without Z, ONE undo, selected, no leftovers', () => {
    const before = graph.getHistory().undo;
    renderer.startPathDraw();
    click(100, 100);
    click(200, 100);
    click(200, 200);
    click(100, 200);

    const ev = key('Enter', { shiftKey: true });

    expect(ev.defaultPrevented).toBe(true); // the key is consumed
    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(1);
    // Byte-exact OPEN `d`: the same nodes/segments the closed test asserts,
    // without the final ` Z`.
    expect(pathDAt(0)).toBe('M 100 100 L 200 100 L 200 200 L 100 200');
    expect(pathDAt(0).endsWith(' Z')).toBe(false);
    expect(validatePathData(pathDAt(0)).ok).toBe(true);
    // Selected + exactly ONE undo entry.
    const path = graph.getElementsSortedByZ()[0];
    expect(path.type).toBe('path');
    expect(selection.idsSnapshot).toEqual([path.id]);
    expect(graph.getHistory().undo).toBe(before + 1);
    // No leftovers: the draft overlay and the ghost are gone with the mode.
    expect(draftOverlay()).toBeNull();
    expect(viewport.querySelector('.vs-canvas-draw-ghost')).toBeNull();

    graph.undo();
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('Enter still closes with Z right after a Shift+Enter session (open + closed coexist)', () => {
    renderer.startPathDraw();
    click(100, 100);
    click(200, 100);
    click(200, 200);
    key('Enter', { shiftKey: true });
    expect(pathDAt(0)).toBe('M 100 100 L 200 100 L 200 200'); // open, no Z

    // A fresh session closed with the PLAIN Enter keeps the historical `Z`
    // (byte-identical to the pre-C3 behavior).
    renderer.startPathDraw();
    click(300, 300);
    click(400, 300);
    click(400, 400);
    key('Enter');

    expect(pathDAt(1)).toBe('M 300 300 L 400 300 L 400 400 Z');
    expect(renderer.getDrawMode()).toBe('select');
    expect(draftOverlay()).toBeNull();
  });

  it('Escape cancels an open (unfinished) session: 0 elements, 0 entries, no leftovers', () => {
    const before = graph.getHistory().undo;
    renderer.startPathDraw();
    click(60, 60);
    click(160, 60);
    click(160, 160);

    // Shift held does not change Escape: it still cancels cleanly.
    const ev = key('Escape', { shiftKey: true });

    expect(ev.defaultPrevented).toBe(true);
    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(draftOverlay()).toBeNull();
    expect(viewport.querySelector('.vs-canvas-draw-ghost')).toBeNull();
  });

  it('a curved draft (C1) + Shift+Enter commits the OPEN `d` with C and no Z, ONE undo', () => {
    const before = graph.getHistory().undo;
    renderer.startPathDraw();
    click(100, 100); // node 0 — plain click
    down(200, 100); // node 1 recorded AT the press point
    move(210, 110); // past the 3 px threshold → symmetric tangent (10,10)
    up(210, 110);
    click(300, 100); // node 2 — inherits the curve (C)
    click(400, 100); // node 3 — straight side (L)

    key('Enter', { shiftKey: true });

    // Exactly what the closed C1 test asserts, minus the final ` Z`.
    expect(pathDAt(0)).toBe(
      'M 100 100 C 100 100 190 90 200 100 C 210 110 300 100 300 100 L 400 100',
    );
    expect(pathDAt(0)).toContain('C');
    expect(pathDAt(0).endsWith(' Z')).toBe(false);
    expect(validatePathData(pathDAt(0)).ok).toBe(true);
    expect(graph.getElementsSortedByZ()).toHaveLength(1);
    expect(selection.idsSnapshot).toEqual([graph.getElementsSortedByZ()[0].id]);
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(draftOverlay()).toBeNull();
  });

  it('the polygon ignores Shift+Enter: its `points` is byte-identical to plain Enter (decision: the key does not apply)', () => {
    const before = graph.getHistory().undo;
    renderer.startPolygonDraw();
    click(100, 100);
    click(200, 100);
    click(200, 200);

    const ev = key('Enter', { shiftKey: true });

    expect(ev.defaultPrevented).toBe(true);
    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getElementsSortedByZ()).toHaveLength(1);
    const polygon = graph.getElementsSortedByZ()[0];
    expect(polygon.type).toBe('polygon');
    // A polygon has no open/closed concept: its vertex list IS the closed
    // shape, so the C3 flag is meaningless here — same vertices as today.
    expect(parsePoints(String(polygon.properties.points ?? '')).points).toEqual([
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 200, y: 200 },
    ]);
    expect(selection.idsSnapshot).toEqual([polygon.id]);
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(draftOverlay()).toBeNull();
  });

  it('the open path is selected, paints its B1 node handles, and hitTestPath offers no closing edge', () => {
    renderer.startPathDraw();
    click(100, 100);
    click(200, 100);
    click(200, 200);
    click(100, 200);
    key('Enter', { shiftKey: true });

    // Selectable: it IS the selection, and its B1 overlay paints one square
    // per node on top of the intact ticket-019 8-box.
    const path = graph.getElementsSortedByZ()[0];
    expect(selection.primary).toBe(path.id);
    expect(viewport.querySelectorAll('[data-path-node]')).toHaveLength(4);
    expect(viewport.querySelectorAll('.vs-canvas-handle')).toHaveLength(8);

    // B1 hit test against the committed OPEN model: a point on the IMPLIED
    // closing edge (100,200)→(100,100) reports nothing — that edge does not
    // exist — while a real stored segment still hits.
    const model = parsePathModel(String(path.properties.d ?? ''));
    expect(model).not.toBeNull();
    expect(model!.closed).toBe(false);
    expect(hitTestPath(model!, { x: 100, y: 150 }, 1)).toBeNull();
    expect(hitTestPath(model!, { x: 150, y: 100 }, 1)).toEqual({
      kind: 'segment',
      segmentIndex: 0,
    });

    // Same geometry with `closed: true` (B1's rule) DOES offer that edge as
    // segment `nodes.length − 1` (3): the whole difference is the flag.
    expect(hitTestPath({ ...model!, closed: true }, { x: 100, y: 150 }, 1)).toEqual({
      kind: 'segment',
      segmentIndex: 3,
    });
  });
});

describe('CanvasRenderer — path context menu (ticket 050 D1a)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let renderer: CanvasRenderer;
  let container: HTMLDivElement;
  let svg: SVGSVGElement;
  let viewport: SVGGElement;
  let pathId: string;

  /** The mounted menu panel (or null when nothing is open). */
  function menu(): HTMLDivElement | null {
    return document.querySelector<HTMLDivElement>(PATH_CONTEXT_MENU_SELECTOR);
  }

  /** The mounted panel — fails the test when the menu is not there. */
  function requireMenu(): HTMLDivElement {
    const panel = menu();
    if (panel === null) throw new Error('the path context menu is not mounted');
    return panel;
  }

  /** One menu item by its `data-action` contract (submenu children included). */
  function item(action: PathMenuAction): HTMLButtonElement | null {
    const panel = menu();
    if (panel === null) return null;
    return panel.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
  }

  /** The item — fails the test when it is missing. */
  function requireItem(action: PathMenuAction): HTMLButtonElement {
    const button = item(action);
    if (button === null) throw new Error(`the menu has no ${action} item`);
    return button;
  }

  /** Click a menu item like a user (the menu closes itself first). */
  function clickItem(action: PathMenuAction): void {
    const button = item(action);
    expect(button).not.toBeNull();
    if (button === null) return;
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }

  /** Right BUTTON down — the press the pan listener sees. */
  function rightDown(target: EventTarget, x: number, y: number): void {
    target.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        button: 2,
        buttons: 2,
      }),
    );
  }

  /** The `contextmenu` event itself — returned for `defaultPrevented`. */
  function context(target: EventTarget, x: number, y: number): MouseEvent {
    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      button: 2,
    });
    target.dispatchEvent(event);
    return event;
  }

  /** A complete right click (down + contextmenu), as the browser delivers it. */
  function rightClick(target: EventTarget, x: number, y: number): MouseEvent {
    rightDown(target, x, y);
    return context(target, x, y);
  }

  /** The B1 overlay square of node `index` (re-queried: renders rebuild it). */
  function nodeHandle(index: number): SVGElement {
    const handle = viewport.querySelector(`[data-path-node="${index}"]`);
    if (handle === null) throw new Error(`the overlay has no node handle ${index}`);
    return handle;
  }

  /** A right-drag move over the canvas (button 2 held): the pan's input. */
  function rightDragMove(x: number, y: number): void {
    window.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y, buttons: 2 }),
    );
  }

  /** Release the right button (parks the pan of every live renderer). */
  function releaseRightButton(): void {
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  }

  /** A keydown through the window listeners (B3 pattern). */
  function key(k: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    return event;
  }

  /** The path's current `d` (fails the test when the element is gone). */
  function pathD(): string {
    const path = graph.getElement(pathId);
    if (path === undefined) throw new Error('the path element is gone');
    return String(path.properties.d ?? '');
  }

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    // 4-node OPEN path: every allowed op stays above the minimum node count.
    pathId = graph.addElement('path').id;
    graph.setElementGeometry(pathId, { d: 'M 50 110 L 150 40 L 250 110 L 150 180' });

    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    renderer = new CanvasRenderer({ container }, graph, selection);

    const found = container.querySelector('svg');
    expect(found).not.toBeNull();
    svg = found as SVGSVGElement;
    const vp = svg.querySelector('.vs-canvas-viewport');
    expect(vp).not.toBeNull();
    viewport = vp as SVGGElement;

    // One Escape drops every leftover of the previous blocks (an open menu
    // and the active node of an older renderer — same trick as the B3 block).
    key('Escape');
  });

  it('right click on a node opens the NODE menu (SVG/shortcut tooltips) and never starts the pan', () => {
    selection.select(pathId);
    renderer.refresh();
    const before = graph.getHistory().undo;

    const event = rightClick(nodeHandle(1), 150, 40); // anchor of node 1

    // Native menu suppressed, panel mounted over the NODE category.
    expect(event.defaultPrevented).toBe(true);
    expect(requireMenu().getAttribute('data-path-menu')).toBe('node');
    expect(item('delete-node')).not.toBeNull();
    expect(item('add-node')).not.toBeNull();
    expect(item('break-tangent')).not.toBeNull();
    expect(item('realign-tangent')).not.toBeNull();
    expect(item('convert-smooth')).not.toBeNull(); // inside the "Convertir a ▸" flyout
    // Segment rows never appear on a node, the path category always does.
    expect(item('insert-point')).toBeNull();
    expect(item('split-segment')).toBeNull();
    expect(item('toggle-closed')).not.toBeNull();
    expect(item('reverse-path')).not.toBeNull();

    // Tooltips: the SVG command + the documented shortcut (ticket 050).
    expect(requireItem('delete-node').title).toContain('Eliminar nodo (Supr)');
    expect(requireItem('convert-smooth').title).toContain('C en el d');
    expect(requireItem('toggle-closed').title).toContain('Z');
    const hint = requireMenu().querySelector('.vs-menu-hint');
    expect(hint).not.toBeNull();
    expect(hint?.textContent).toContain('Escape');

    // The press never armed the pan: a right-drag over the node moves nothing.
    rightDragMove(350, 40);
    expect(renderer.getPanX()).toBe(0);
    expect(renderer.getPanY()).toBe(0);
    // Opening the menu is not a document change.
    expect(graph.getHistory().undo).toBe(before);
    expect(selection.idsSnapshot).toEqual([pathId]);
    releaseRightButton();
  });

  it('right click on a TANGENT handle opens the NODE menu of its node (never a segment menu)', () => {
    // Curved fixture: node 0 carries an active OUT handle at (50,40).
    graph.setElementGeometry(pathId, {
      d: 'M 50 110 C 50 40 150 40 150 110 C 250 40 350 40 350 110',
    });
    selection.select(pathId);
    renderer.refresh();
    const before = graph.getHistory().undo;
    const handle = viewport.querySelector('[data-path-tangent="0-out"]');
    expect(handle).not.toBeNull();
    if (handle === null) return;

    const event = rightClick(handle, 50, 40);

    expect(event.defaultPrevented).toBe(true);
    expect(requireMenu().getAttribute('data-path-menu')).toBe('node');
    expect(item('delete-node')).not.toBeNull();
    expect(item('insert-point')).toBeNull();
    // The tirador counts as its node: node 0 became the active one.
    expect(viewport.querySelector('[data-path-node="0"][data-path-active]')).not.toBeNull();
    rightDragMove(150, 40);
    expect(renderer.getPanX()).toBe(0);
    expect(graph.getHistory().undo).toBe(before);
    key('Escape');
    expect(menu()).toBeNull();
    releaseRightButton();
  });

  it('right click on a SEGMENT opens the segment menu and its insert lands exactly on the click point', () => {
    selection.select(pathId);
    renderer.refresh();
    const before = graph.getHistory().undo;

    // (100,75) sits exactly ON segment 0: (50,110) → (150,40).
    const event = rightClick(svg, 100, 75);
    expect(event.defaultPrevented).toBe(true);
    expect(requireMenu().getAttribute('data-path-menu')).toBe('segment');
    expect(item('insert-point')).not.toBeNull();
    expect(item('split-segment')).not.toBeNull();
    expect(requireItem('split-segment').title).toContain('(D)');
    // Node rows never appear on a segment.
    expect(item('delete-node')).toBeNull();
    expect(item('add-node')).toBeNull();
    expect(item('toggle-closed')).not.toBeNull(); // path category always present

    clickItem('insert-point');

    // The node lands EXACTLY on the right-click point (the doc point the menu
    // captured), the path stays valid and the whole op costs ONE entry.
    expect(pathD()).toBe('M 50 110 L 100 75 L 150 40 L 250 110 L 150 180');
    expect(validatePathData(pathD()).ok).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(menu()).toBeNull(); // closed after acting
    expect(selection.idsSnapshot).toEqual([pathId]);
  });

  it('right click on EMPTY space opens no menu and keeps the pan exactly as before', () => {
    selection.select(pathId);
    renderer.refresh();

    const event = rightClick(svg, 400, 300); // clear of the path (44..156 × 34..186)

    expect(menu()).toBeNull();
    expect(event.defaultPrevented).toBe(false); // native menu untouched, like today
    rightDragMove(460, 300);
    expect(renderer.getPanX()).toBe(60);
    expect(renderer.getPanY()).toBe(0);
    releaseRightButton();
  });

  it('right click on another element type (rect body) opens no menu and pans', () => {
    const rectId = graph.addElement('rect').id;
    graph.moveElement(rectId, 550, 450); // → (600,500)-(700,560), in front of the path
    selection.select(pathId);
    renderer.refresh();

    const event = rightClick(svg, 650, 530);

    expect(menu()).toBeNull();
    expect(event.defaultPrevented).toBe(false);
    rightDragMove(700, 530);
    expect(renderer.getPanX()).toBe(50);
    releaseRightButton();
  });

  it('in draw mode a right click keeps today behavior: no menu, pan armed', () => {
    selection.select(pathId);
    renderer.refresh();
    renderer.startPathDraw();

    rightClick(svg, 50, 110);

    expect(menu()).toBeNull();
    rightDragMove(90, 110);
    expect(renderer.getPanX()).toBe(40);
    releaseRightButton();
    renderer.cancelDraw();
  });

  it('right click on an UNSELECTED path selects it first (click-through) and the menu acts on it', () => {
    expect(selection.isEmpty).toBe(true);
    const before = graph.getHistory().undo;

    // No overlay yet (nothing is selected): the hit is pure geometry.
    const event = rightClick(svg, 50, 110); // anchor of node 0

    expect(event.defaultPrevented).toBe(true);
    expect(selection.idsSnapshot).toEqual([pathId]); // click-through selection
    expect(requireMenu().getAttribute('data-path-menu')).toBe('node');

    clickItem('delete-node');
    expect(pathD()).toBe('M 150 40 L 250 110 L 150 180');
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(menu()).toBeNull();
  });

  it('"Convertir a suave" writes a new `d` with exactly ONE undo entry', () => {
    // 3-node path with a real corner at node 1 (both tangents active and
    // skewed): converting it must realign the handles, hence a new `d`.
    graph.setElementGeometry(pathId, {
      d: 'M 50 110 C 50 40 150 40 150 110 C 250 40 350 40 350 110',
    });
    selection.select(pathId);
    renderer.refresh();
    const before = graph.getHistory().undo;
    const original = pathD();

    rightClick(nodeHandle(1), 150, 110);
    // The flyout opens on click, exactly like a user would.
    const parent = requireMenu().querySelector('.vs-menu-item--submenu');
    expect(parent).not.toBeNull();
    parent?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    clickItem('convert-smooth');

    const d = pathD();
    expect(d).not.toBe(original);
    expect(validatePathData(d).ok).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 1); // ONE discrete operation
    expect(menu()).toBeNull();

    graph.undo();
    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('"Eliminar nodo" removes the node in ONE undo entry and sanitizes the active node', () => {
    selection.select(pathId);
    renderer.refresh();
    rightClick(nodeHandle(1), 150, 40);
    // The pressed node became the ACTIVE one (B3 state the menu acts on).
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    const before = graph.getHistory().undo;

    clickItem('delete-node');

    expect(pathD()).toBe('M 50 110 L 250 110 L 150 180');
    expect(validatePathData(pathD()).ok).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(menu()).toBeNull();
    expect(graph.getElement(pathId)).toBeDefined();
    expect(selection.idsSnapshot).toEqual([pathId]);
    // Sanitized index: the node that took the slot (index 1, anchor (250,110)).
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    expect(viewport.querySelector('[data-path-node="1"][data-path-active]')).not.toBeNull();

    graph.undo();
    expect(pathD()).toBe('M 50 110 L 150 40 L 250 110 L 150 180');
  });

  it('"Cerrar path" appends the Z in one undo entry and its label flips to "Abrir path"', () => {
    selection.select(pathId);
    renderer.refresh();
    const before = graph.getHistory().undo;
    expect(pathD().endsWith('Z')).toBe(false);

    rightClick(svg, 100, 75);
    expect(requireItem('toggle-closed').textContent).toBe('Cerrar path');
    clickItem('toggle-closed');

    expect(pathD()).toBe('M 50 110 L 150 40 L 250 110 L 150 180 Z');
    expect(validatePathData(pathD()).ok).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(menu()).toBeNull();

    // Dynamic label + tooltip on the next open (the path is closed now).
    rightClick(svg, 100, 75);
    expect(requireItem('toggle-closed').textContent).toBe('Abrir path');
    expect(requireItem('toggle-closed').title).toContain('retira el cierre');
    key('Escape');
    expect(menu()).toBeNull();
  });

  it('"Revertir dirección" inverts the `d` in one undo entry and mirrors the active node', () => {
    selection.select(pathId);
    renderer.refresh();
    rightClick(nodeHandle(0), 50, 110);
    const before = graph.getHistory().undo;

    clickItem('reverse-path');

    expect(pathD()).toBe('M 150 180 L 250 110 L 150 40 L 50 110');
    expect(validatePathData(pathD()).ok).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(menu()).toBeNull();
    // Active node mirrored: 0 → len − 1 − 0 = 3.
    expect(viewport.querySelector('[data-path-node="3"][data-path-active]')).not.toBeNull();

    graph.undo();
    expect(pathD()).toBe('M 50 110 L 150 40 L 250 110 L 150 180');
  });

  it('Escape, an outside pointer, a scroll and a selection change all UNMOUNT the menu', () => {
    selection.select(pathId);
    renderer.refresh();

    // Escape (the B3 capture handler drops the active node but does NOT stop
    // the event → the menu keeps its own close behavior).
    rightClick(nodeHandle(0), 50, 110);
    expect(menu()).not.toBeNull();
    key('Escape');
    expect(menu()).toBeNull();
    expect(document.querySelectorAll(PATH_CONTEXT_MENU_SELECTOR)).toHaveLength(0);

    // Pointer outside the panel.
    rightClick(nodeHandle(0), 50, 110);
    expect(menu()).not.toBeNull();
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(menu()).toBeNull();

    // Scroll of an ancestor (the listener sits in the CAPTURE phase).
    rightClick(nodeHandle(0), 50, 110);
    expect(menu()).not.toBeNull();
    document.body.dispatchEvent(new Event('scroll'));
    expect(menu()).toBeNull();

    // Selection change (app.ts forwards it as a graph event).
    rightClick(nodeHandle(0), 50, 110);
    expect(menu()).not.toBeNull();
    const rectId = graph.addElement('rect').id;
    selection.select(rectId);
    graph.dispatchEvent(new CustomEvent('selectionchange'));
    expect(menu()).toBeNull();
    // ... and no orphan panel was ever left in the document.
    expect(document.querySelectorAll(PATH_CONTEXT_MENU_SELECTOR)).toHaveLength(0);
  });

  it('a rejected path-op (minimum node count) costs ZERO history entries', () => {
    // Closed path at the minimum node count: deleteNode rejects every index.
    graph.setElementGeometry(pathId, { d: 'M 50 110 C 50 40 150 40 150 110 Z' });
    selection.select(pathId);
    renderer.refresh();
    rightClick(nodeHandle(0), 50, 110);
    const before = graph.getHistory().undo;
    const original = pathD();

    clickItem('delete-node');

    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(before); // ZERO entries, no mutation
    expect(menu()).toBeNull(); // the menu still closed itself
    expect(graph.getElement(pathId)).toBeDefined();
    expect(selection.idsSnapshot).toEqual([pathId]);
  });
});

describe('CanvasRenderer — path shortcuts (ticket 050 D1b)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let renderer: CanvasRenderer;
  let container: HTMLDivElement;
  let svg: SVGSVGElement;
  let viewport: SVGGElement;
  let pathId: string;

  /** The mounted menu panel (or null when nothing is open). */
  function menu(): HTMLDivElement | null {
    return document.querySelector<HTMLDivElement>(PATH_CONTEXT_MENU_SELECTOR);
  }

  /** The B1 overlay square of node `index` (re-queried: renders rebuild it). */
  function nodeHandle(index: number): SVGElement {
    const handle = viewport.querySelector(`[data-path-node="${index}"]`);
    if (handle === null) throw new Error(`the overlay has no node handle ${index}`);
    return handle;
  }

  /** A complete right click (button down + `contextmenu`), as the browser delivers it. */
  function rightClick(target: EventTarget, x: number, y: number): void {
    target.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        button: 2,
        buttons: 2,
      }),
    );
    target.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        button: 2,
      }),
    );
  }

  /** Pointermove without a button: drives the B1 hover only. */
  function move(x: number, y: number): void {
    svg.dispatchEvent(
      pointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y, buttons: 0 }),
    );
  }

  /** Pointerdown on `target` + pointerup on the svg (the press target may be
   * detached by the re-render the press triggers). */
  function click(target: EventTarget, x: number, y: number): void {
    target.dispatchEvent(
      pointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, buttons: 1 }),
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { bubbles: true, clientX: x, clientY: y, buttons: 0 }),
    );
  }

  /** Click overlay node `index` (re-queried: every render rebuilds the handles). */
  function clickNode(index: number, x: number, y: number): void {
    click(nodeHandle(index), x, y);
  }

  /** A keydown through the window listeners (B3/D1b pattern). */
  function key(k: string, target: EventTarget = document.body): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  }

  /** The path's current `d` (fails the test when the element is gone). */
  function pathD(): string {
    const path = graph.getElement(pathId);
    if (path === undefined) throw new Error('the path element is gone');
    return String(path.properties.d ?? '');
  }

  /**
   * Neutralize the state every OLDER renderer still listening on `window`
   * may hold — this file shares ONE window and previous blocks' canvases are
   * never unmounted: `pointerleave` drops their path HOVER, and a plain click
   * far outside the page clears their SELECTION and active node (the
   * empty-space branch, which also repaints them and thereby drops the hover
   * for good). Without it an older renderer would apply — and CONSUME — this
   * block's `D`, `O` and `R` on its own document before this renderer ever
   * sees the key. This block's fresh renderer starts empty, so the sweep is a
   * no-op for it.
   */
  function sweepOldRenderers(): void {
    for (const canvas of document.querySelectorAll('svg')) {
      canvas.dispatchEvent(new Event('pointerleave'));
      canvas.dispatchEvent(
        pointerEvent('pointerdown', {
          bubbles: true,
          clientX: -10000,
          clientY: -10000,
          buttons: 1,
        }),
      );
      canvas.dispatchEvent(
        pointerEvent('pointerup', { bubbles: true, clientX: -10000, clientY: -10000, buttons: 0 }),
      );
    }
  }

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    // 4-node OPEN path (the B3 fixture): straight sides keep every expected
    // `d` below byte-stable and every op above the minimum node count.
    pathId = graph.addElement('path').id;
    graph.setElementGeometry(pathId, { d: 'M 50 110 L 150 40 L 250 110 L 150 180' });

    selection = new Selection();
    container = document.createElement('div');
    document.body.appendChild(container);
    renderer = new CanvasRenderer({ container }, graph, selection);

    const found = container.querySelector('svg');
    expect(found).not.toBeNull();
    svg = found as SVGSVGElement;
    const vp = svg.querySelector('.vs-canvas-viewport');
    expect(vp).not.toBeNull();
    viewport = vp as SVGGElement;

    // Leftovers of every previous block (the B3 Escape trick, extended for
    // D1b: an older renderer must never steal this block's keys).
    key('Escape');
    sweepOldRenderers();
  });

  it('1 / 2 / 3 convert the ACTIVE node: new `d`, ONE undo each, same active index; an identical `d` costs ZERO', () => {
    // Curved fixture with a real CORNER at node 1 (in/out not collinear):
    // converting it must realign the handles, hence a new `d`.
    const original = 'M 50 110 C 50 40 150 40 150 110 C 250 40 350 40 350 110';
    graph.setElementGeometry(pathId, { d: original });
    selection.select(pathId);
    renderer.refresh();
    clickNode(1, 150, 110); // anchor of node 1 → active
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    const before = graph.getHistory().undo;

    // 2 → smooth: the handles realign → new `d`, exactly ONE entry.
    const smooth = key('2');
    expect(smooth.defaultPrevented).toBe(true);
    const afterSmooth = pathD();
    expect(afterSmooth).not.toBe(original);
    expect(validatePathData(afterSmooth).ok).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 1);
    // The active node keeps its index: a conversion never moves nodes.
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    expect(viewport.querySelector('[data-path-node="1"][data-path-active]')).not.toBeNull();

    // 3 → symmetric: the handle lengths equalize → another new `d`, +1 entry.
    const symmetric = key('3');
    expect(symmetric.defaultPrevented).toBe(true);
    const afterSymmetric = pathD();
    expect(afterSymmetric).not.toBe(afterSmooth);
    expect(validatePathData(afterSymmetric).ok).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 2);
    expect(viewport.querySelector('[data-path-node="1"][data-path-active]')).not.toBeNull();

    // 1 → corner: the handles KEEP their positions, so the serialized `d` is
    // byte-identical → the operation still applies (the key is consumed) but
    // pushes ZERO entries: `commitTransaction` only records a change.
    const corner = key('1');
    expect(corner.defaultPrevented).toBe(true);
    expect(pathD()).toBe(afterSymmetric);
    expect(graph.getHistory().undo).toBe(before + 2);

    // ONE undo per conversion rolls the whole chain back.
    graph.undo();
    expect(pathD()).toBe(afterSmooth);
    graph.undo();
    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('A adds a node at the midpoint of the segment after the active one: ONE undo, active index kept', () => {
    selection.select(pathId);
    renderer.refresh();
    clickNode(1, 150, 40); // anchor of node 1 → active
    const before = graph.getHistory().undo;

    const ev = key('A');

    expect(ev.defaultPrevented).toBe(true);
    expect(pathD()).toBe('M 50 110 L 150 40 L 200 75 L 250 110 L 150 180');
    expect(validatePathData(pathD()).ok).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 1);
    // The active node keeps ITS index: the new node was inserted AFTER it.
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    expect(viewport.querySelector('[data-path-node="1"][data-path-active]')).not.toBeNull();

    graph.undo();
    expect(pathD()).toBe('M 50 110 L 150 40 L 250 110 L 150 180');
    expect(graph.getHistory().undo).toBe(before);
  });

  it('A on the LAST node of an open path (no following segment) costs ZERO entries and is not consumed', () => {
    selection.select(pathId);
    renderer.refresh();
    clickNode(3, 150, 180); // last node of the OPEN path → active
    const before = graph.getHistory().undo;
    const original = pathD();

    const ev = key('A');

    expect(ev.defaultPrevented).toBe(false); // nothing applied → the key passes through
    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(before);
    expect(viewport.querySelector('[data-path-node="3"][data-path-active]')).not.toBeNull();
  });

  it('D splits the hovered segment in two: ONE undo, and no active node is required', () => {
    selection.select(pathId);
    renderer.refresh();
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(0);
    move(100, 75); // ON segment 0: (50,110) → (150,40)
    const before = graph.getHistory().undo;

    const ev = key('D');

    expect(ev.defaultPrevented).toBe(true);
    expect(pathD()).toBe('M 50 110 L 100 75 L 150 40 L 250 110 L 150 180');
    expect(validatePathData(pathD()).ok).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(0); // still none

    graph.undo();
    expect(pathD()).toBe('M 50 110 L 150 40 L 250 110 L 150 180');
    expect(graph.getHistory().undo).toBe(before);
  });

  it('D drops the active node after a split (documented decision: the old index names no obvious node)', () => {
    selection.select(pathId);
    renderer.refresh();
    clickNode(1, 150, 40); // active node 1
    move(100, 75); // ... and the hover on segment 0 (a pointermove never drops the active node)
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    const before = graph.getHistory().undo;

    const ev = key('D');

    expect(ev.defaultPrevented).toBe(true);
    expect(pathD()).toBe('M 50 110 L 100 75 L 150 40 L 250 110 L 150 180');
    expect(graph.getHistory().undo).toBe(before + 1);
    // The split shifted every index at/after the inserted node, so the purely
    // visual active state is CLEARED instead of guessed.
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(0);
    expect(viewport.querySelectorAll('[data-path-node]')).toHaveLength(5);
  });

  it('D over the implied `Z` edge leaves the key alone: ZERO entries, not consumed', () => {
    graph.setElementGeometry(pathId, { d: 'M 50 110 L 150 40 L 250 110 L 150 180 Z' });
    selection.select(pathId);
    renderer.refresh();
    move(100, 145); // ON the closing edge (150,180) → (50,110), clear of every node
    const before = graph.getHistory().undo;
    const original = pathD();

    const ev = key('D');

    expect(ev.defaultPrevented).toBe(false); // not editable → the key keeps going
    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('D over an ARC segment leaves the key alone: ZERO entries, not consumed', () => {
    selection.select(pathId);
    renderer.refresh();
    move(100, 75); // hover segment 0 while it is still a straight line
    // The document then rewrites that very segment into an arc (the `d`
    // inspector does exactly that). B1 never reports an arc body — arcs are
    // not sampled by `hitTestPath` — so a stale hover is the only way the
    // read-only guard below is reachable: `insertNodeAtT` refuses arcs.
    graph.setElementGeometry(pathId, {
      d: 'M 50 110 A 70 70 0 0 1 150 40 L 250 110 L 150 180',
    });
    const before = graph.getHistory().undo;
    const original = pathD();

    const ev = key('D');

    expect(ev.defaultPrevented).toBe(false);
    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('O closes and reopens the path: ONE undo per toggle, no active node needed', () => {
    selection.select(pathId);
    renderer.refresh();
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(0);
    const before = graph.getHistory().undo;

    const close = key('O');
    expect(close.defaultPrevented).toBe(true);
    expect(pathD()).toBe('M 50 110 L 150 40 L 250 110 L 150 180 Z');
    expect(validatePathData(pathD()).ok).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 1);

    const open = key('O');
    expect(open.defaultPrevented).toBe(true);
    expect(pathD()).toBe('M 50 110 L 150 40 L 250 110 L 150 180');
    expect(graph.getHistory().undo).toBe(before + 2);

    graph.undo();
    expect(pathD()).toBe('M 50 110 L 150 40 L 250 110 L 150 180 Z');
    expect(graph.getHistory().undo).toBe(before + 1);
  });

  it('R reverses the path in ONE undo and mirrors the active node to len − 1 − index', () => {
    selection.select(pathId);
    renderer.refresh();
    clickNode(0, 50, 110); // active node 0 → must mirror to 3
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    const before = graph.getHistory().undo;

    const ev = key('R');

    expect(ev.defaultPrevented).toBe(true);
    expect(pathD()).toBe('M 150 180 L 250 110 L 150 40 L 50 110');
    expect(validatePathData(pathD()).ok).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    expect(viewport.querySelector('[data-path-node="3"][data-path-active]')).not.toBeNull();

    graph.undo();
    expect(pathD()).toBe('M 50 110 L 150 40 L 250 110 L 150 180');
    expect(graph.getHistory().undo).toBe(before);
  });

  it('input guard (ticket 017): the shortcut keys typed in a field never act and are never consumed', () => {
    selection.select(pathId);
    renderer.refresh();
    clickNode(1, 150, 40);
    const before = graph.getHistory().undo;
    const original = pathD();
    const input = document.createElement('input');
    document.body.appendChild(input);

    for (const k of ['1', '2', '3', 'A', 'D', 'O', 'R']) {
      const ev = key(k, input);
      expect(ev.defaultPrevented).toBe(false); // the field keeps typing them
    }

    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(before);
    expect(viewport.querySelector('[data-path-node="1"][data-path-active]')).not.toBeNull();

    input.remove();
  });

  it('while the path menu is open every shortcut is inert: no action, no entry, menu and active node kept', () => {
    selection.select(pathId);
    renderer.refresh();
    rightClick(nodeHandle(1), 150, 40); // opens the menu AND activates node 1
    expect(menu()).not.toBeNull();
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1);
    move(100, 75); // ... and hovers segment 0 (a pointermove never closes the menu)
    const before = graph.getHistory().undo;
    const original = pathD();

    for (const k of ['1', '2', '3', 'A', 'D', 'O', 'R']) {
      const ev = key(k);
      expect(ev.defaultPrevented).toBe(false); // the menu owns the keyboard
    }

    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(before);
    expect(menu()).not.toBeNull(); // untouched by the shortcuts
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(1); // ... and so is the active node

    // B3's Escape is NOT part of that guard: it still drops the active node
    // (without stopping the event, so the menu keeps closing itself).
    const escape = key('Escape');
    expect(escape.defaultPrevented).toBe(true);
    expect(menu()).toBeNull();
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(0);
  });

  it('without an active node the conversion keys do nothing and are not consumed', () => {
    selection.select(pathId);
    renderer.refresh();
    expect(viewport.querySelectorAll('[data-path-active]')).toHaveLength(0);
    const before = graph.getHistory().undo;
    const original = pathD();

    const digit = key('1');
    const letter = key('A');

    expect(digit.defaultPrevented).toBe(false);
    expect(letter.defaultPrevented).toBe(false);
    expect(pathD()).toBe(original);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('in draw mode the path shortcuts stay inert and the T-S4 session keys keep working', () => {
    selection.select(pathId);
    renderer.refresh();
    const before = graph.getHistory().undo;
    const original = pathD();
    renderer.startPathDraw();

    for (const k of ['1', '2', '3', 'A', 'D', 'O', 'R']) {
      expect(key(k).defaultPrevented).toBe(false); // the session owns the keyboard
    }
    expect(graph.getHistory().undo).toBe(before);
    expect(pathD()).toBe(original);

    // T-S4 unchanged: Escape still cancels the session.
    const escape = key('Escape');
    expect(escape.defaultPrevented).toBe(true);
    expect(renderer.getDrawMode()).toBe('select');
    expect(graph.getHistory().undo).toBe(before);
  });
});
