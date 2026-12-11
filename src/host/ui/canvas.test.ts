/**
 * src/host/ui/canvas.test.ts — Ticket 021: a pointer gesture on the canvas is
 * exactly one history entry (element drag, plain selection, released-outside
 * safety net).
 *
 * jsdom does not implement `SVGSVGElement.createSVGPoint()` / `getScreenCTM()`,
 * so minimal identity stubs are installed on the prototype before each test.
 */

import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { DocumentGraph } from '../scene-graph/graph.js';
import { Selection } from '../scene-graph/selection.js';
import { CanvasRenderer } from './canvas.js';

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
