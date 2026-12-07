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

    svg.dispatchEvent(pointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, buttons: 1 }));
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 75, clientY: 65, buttons: 1 }));
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 90, clientY: 70, buttons: 1 }));
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 110, clientY: 80, buttons: 1 }));
    svg.dispatchEvent(pointerEvent('pointerup', { bubbles: true, clientX: 110, clientY: 80, buttons: 0 }));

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

    svg.dispatchEvent(pointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, buttons: 1 }));
    svg.dispatchEvent(pointerEvent('pointerup', { bubbles: true, clientX: 60, clientY: 60, buttons: 0 }));

    expect(graph.getHistory().undo).toBe(before);
    expect(selection.primary).toBe(rectId); // selection did happen
  });

  it('pointerup dispatched on window (never reaching the svg) closes the gesture via the safety listener', () => {
    const before = graph.getHistory().undo;
    const startX = graph.getElement(rectId)!.properties.x!;

    svg.dispatchEvent(pointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, buttons: 1 }));
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 85, clientY: 60, buttons: 1 }));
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

    svg.dispatchEvent(pointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, buttons: 1 }));
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 85, clientY: 60, buttons: 1 }));
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 100, clientY: 60, buttons: 1 }));
    // Suelta fuera del svg pero dentro de la ventana del navegador.
    window.dispatchEvent(pointerEvent('pointerup', { clientX: 100, clientY: 60, buttons: 0 }));

    const afterUpX = graph.getElement(rectId)!.properties.x!;
    expect(afterUpX).toBe(startX + 40); // 60 → 100
    expect(graph.getElement(rectId)!.properties.y).toBe(startY);
    expect(graph.getHistory().undo).toBe(before + 1);

    // Re-entry over the svg: must be a complete no-op (drag state was reset).
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 130, clientY: 60, buttons: 0 }));
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 160, clientY: 90, buttons: 1 }));
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 190, clientY: 90, buttons: 0 }));

    expect(graph.getElement(rectId)!.properties.x).toBe(afterUpX);
    expect(graph.getElement(rectId)!.properties.y).toBe(startY);
    expect(graph.getHistory().undo).toBe(before + 1);
  });

  it('H8-B: pointerup lost outside the browser window; re-entry pointermove with buttons=0 ends the gesture cleanly', () => {
    const before = graph.getHistory().undo;
    const startX = graph.getElement(rectId)!.properties.x!;
    const startY = graph.getElement(rectId)!.properties.y!;

    svg.dispatchEvent(pointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, buttons: 1 }));
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 85, clientY: 60, buttons: 1 }));
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 100, clientY: 60, buttons: 1 }));
    const lastButtonX = startX + 40; // 60 → 100

    // No pointerup at all (released outside the window). Re-entry: pointermove, buttons=0.
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 150, clientY: 60, buttons: 0 }));

    expect(graph.getHistory().undo).toBe(before + 1);
    expect(graph.getElement(rectId)!.properties.x).toBe(lastButtonX);
    expect(graph.getElement(rectId)!.properties.y).toBe(startY);

    // Later moves (with or without button) add nothing and move nothing.
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 200, clientY: 60, buttons: 1 }));
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 250, clientY: 60, buttons: 0 }));

    expect(graph.getHistory().undo).toBe(before + 1);
    expect(graph.getElement(rectId)!.properties.x).toBe(lastButtonX);
    expect(graph.getElement(rectId)!.properties.y).toBe(startY);
  });

  it('H8-C: a new pointerdown closes a stale gesture (lost pointerup) and starts an independent gesture', () => {
    const before = graph.getHistory().undo;
    const startX = graph.getElement(rectId)!.properties.x!;
    const startY = graph.getElement(rectId)!.properties.y!;

    svg.dispatchEvent(pointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, buttons: 1 }));
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 85, clientY: 60, buttons: 1 }));
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 100, clientY: 60, buttons: 1 }));
    const staleX = startX + 40; // x = 90 (element still under the cursor)

    // New pointerdown with no pointerup in between: closes the stale gesture.
    svg.dispatchEvent(pointerEvent('pointerdown', { bubbles: true, clientX: 105, clientY: 60, buttons: 1 }));
    expect(graph.getHistory().undo).toBe(before + 1); // stale gesture committed alone
    expect(graph.getElement(rectId)!.properties.x).toBe(staleX);

    // The new gesture is independent: its move + pointerup = its own entry.
    svg.dispatchEvent(pointerEvent('pointermove', { bubbles: true, clientX: 115, clientY: 60, buttons: 1 }));
    svg.dispatchEvent(pointerEvent('pointerup', { bubbles: true, clientX: 115, clientY: 60, buttons: 0 }));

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
