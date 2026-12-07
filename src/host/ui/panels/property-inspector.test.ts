/**
 * src/host/ui/panels/property-inspector.test.ts — Ticket 021: one history entry
 * per inspector interaction (input burst + change/blur), the outside-pointerdown
 * capture listener, and the discrete-mutation regression.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DocumentGraph } from '../../scene-graph/graph.js';
import { Selection } from '../../scene-graph/selection.js';
import { PropertyInspector } from './property-inspector.js';

type PointerEventCtor = new (type: string, init?: PointerEventInit) => Event;

/**
 * jsdom (v24) does not implement `PointerEvent`; fall back to a `MouseEvent`
 * carrying the same type string so the `pointerdown` listeners still run.
 */
function pointerEvent(type: string, init: PointerEventInit): Event {
  const ctor = (window as unknown as { PointerEvent?: PointerEventCtor }).PointerEvent;
  if (ctor) return new ctor(type, init);
  return new MouseEvent(type, init);
}

describe('PropertyInspector — one history entry per interaction (ticket 021)', () => {
  const ORIGINAL_OPACITY = 0.75;

  let graph: DocumentGraph;
  let selection: Selection;
  let container: HTMLDivElement;
  let rectId: string;
  let opacityInput: HTMLInputElement;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    rectId = graph.addElement('rect').id;
    graph.setElementOpacity(rectId, ORIGINAL_OPACITY);

    selection = new Selection();

    // The inspector resolves `#vs-prop-empty` via document.getElementById, so
    // the container must be attached to the document.
    container = document.createElement('div');
    document.body.appendChild(container);
    new PropertyInspector({ container }, graph, selection);

    // Mirror app.ts: forward selection changes onto the graph.
    selection.select(rectId);
    graph.dispatchEvent(new CustomEvent('selectionchange'));

    const range = container.querySelector('input[type="range"]');
    expect(range).not.toBeNull();
    opacityInput = range as HTMLInputElement;
  });

  afterEach(() => {
    container.remove();
  });

  it('20 consecutive input events + one change produce exactly one entry; one undo restores the original opacity', () => {
    const before = graph.getHistory().undo;

    for (let i = 1; i <= 20; i++) {
      opacityInput.value = (i / 100).toFixed(2);
      opacityInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    // The burst alone must not have pushed anything yet (transaction still open).
    expect(graph.getHistory().undo).toBe(before);

    opacityInput.dispatchEvent(new Event('change', { bubbles: true }));
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(graph.getElement(rectId)!.properties.opacity).toBe(0.2);

    // A single undo rolls the whole burst back.
    graph.undo();
    expect(graph.getElement(rectId)!.properties.opacity).toBe(ORIGINAL_OPACITY);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('two separate interactions (burst + change each) produce exactly two entries; two undos restore the initial value', () => {
    const before = graph.getHistory().undo;

    // Interaction 1.
    opacityInput.value = '0.10';
    opacityInput.dispatchEvent(new Event('input', { bubbles: true }));
    opacityInput.value = '0.20';
    opacityInput.dispatchEvent(new Event('input', { bubbles: true }));
    opacityInput.dispatchEvent(new Event('change', { bubbles: true }));
    expect(graph.getHistory().undo).toBe(before + 1);

    // Interaction 2.
    opacityInput.value = '0.30';
    opacityInput.dispatchEvent(new Event('input', { bubbles: true }));
    opacityInput.value = '0.40';
    opacityInput.dispatchEvent(new Event('input', { bubbles: true }));
    opacityInput.dispatchEvent(new Event('change', { bubbles: true }));
    expect(graph.getHistory().undo).toBe(before + 2);
    expect(graph.getElement(rectId)!.properties.opacity).toBe(0.4);

    graph.undo();
    expect(graph.getElement(rectId)!.properties.opacity).toBe(0.2);
    graph.undo();
    expect(graph.getElement(rectId)!.properties.opacity).toBe(ORIGINAL_OPACITY);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('input without change followed by blur produces exactly one entry', () => {
    const before = graph.getHistory().undo;

    opacityInput.value = '0.55';
    opacityInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(graph.getHistory().undo).toBe(before); // still open

    opacityInput.dispatchEvent(new Event('blur'));
    expect(graph.getHistory().undo).toBe(before + 1);

    graph.undo();
    expect(graph.getElement(rectId)!.properties.opacity).toBe(ORIGINAL_OPACITY);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('pointerdown outside the input closes the open transaction; the next burst starts a new entry', () => {
    const before = graph.getHistory().undo;

    // Burst A left open: no change, no blur.
    opacityInput.value = '0.10';
    opacityInput.dispatchEvent(new Event('input', { bubbles: true }));
    opacityInput.value = '0.20';
    opacityInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(graph.getHistory().undo).toBe(before);

    // Capture listener on `document`: target is not the open input → commit.
    document.dispatchEvent(pointerEvent('pointerdown', { bubbles: true }));
    expect(graph.getHistory().undo).toBe(before + 1);

    // Burst B must open a *new* transaction → a second, independent entry.
    opacityInput.value = '0.30';
    opacityInput.dispatchEvent(new Event('input', { bubbles: true }));
    opacityInput.value = '0.40';
    opacityInput.dispatchEvent(new Event('input', { bubbles: true }));
    opacityInput.dispatchEvent(new Event('change', { bubbles: true }));
    expect(graph.getHistory().undo).toBe(before + 2);

    graph.undo();
    expect(graph.getElement(rectId)!.properties.opacity).toBe(0.2);
    graph.undo();
    expect(graph.getElement(rectId)!.properties.opacity).toBe(ORIGINAL_OPACITY);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('discrete mutations still push one entry each (addElement / removeElement)', () => {
    const before = graph.getHistory().undo;

    const added = graph.addElement('rect');
    expect(graph.getHistory().undo).toBe(before + 1);

    graph.removeElement(added.id);
    expect(graph.getHistory().undo).toBe(before + 2);

    // Undo of the remove restores the element; undo of the add removes it again.
    graph.undo();
    expect(graph.getElement(added.id)).toBeDefined();
    graph.undo();
    expect(graph.getElement(added.id)).toBeUndefined();
  });
});
