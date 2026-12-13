/**
 * src/host/scene-graph/reference-images.test.ts — DocumentGraph reference-image
 * operations: add/update/lock/hide/remove, z-order helpers, undo/redo.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { DocumentGraph } from './graph.js';
import type { Document, ReferenceImage } from '../../shared/model.js';

const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';

function makeGraph(): DocumentGraph {
  const g = new DocumentGraph();
  g.createDocument();
  return g;
}

function makeDocWithRef(ref: ReferenceImage): Document {
  const now = Date.now();
  return {
    id: 'doc_test',
    width: 800,
    height: 600,
    elements: [],
    referenceImages: [ref],
    metadata: { title: 'T', created: now, modified: now },
  };
}

describe('DocumentGraph — addReferenceImage', () => {
  let g: DocumentGraph;
  beforeEach(() => {
    g = makeGraph();
  });

  it('happy path: stores data URL as-is with defaults (opacity 0.5, visible, unlocked)', () => {
    const ref = g.addReferenceImage({ src: DATA_URL, width: 200, height: 100 });
    expect(ref.src).toBe(DATA_URL);
    expect(ref.opacity).toBe(0.5);
    expect(ref.visible).toBe(true);
    expect(ref.locked).toBe(false);
    expect(g.getReferenceImage(ref.id)).toEqual(ref);
    expect(g.getDocument().referenceImages).toHaveLength(1);
  });

  it('default position centers the image on the canvas', () => {
    // Canvas 800x600, image 200x100 → x = (800-200)/2 = 300, y = (600-100)/2 = 250.
    const ref = g.addReferenceImage({ src: DATA_URL, width: 200, height: 100 });
    expect(ref.x).toBe(300);
    expect(ref.y).toBe(250);
  });

  it('default position clamps to 0,0 when the image is larger than the canvas', () => {
    const ref = g.addReferenceImage({ src: DATA_URL, width: 1000, height: 800 });
    expect(ref.x).toBe(0);
    expect(ref.y).toBe(0);
  });

  it('respects explicit x/y/opacity (opacity clamped to 0..1)', () => {
    const ref = g.addReferenceImage({
      src: DATA_URL,
      width: 10,
      height: 10,
      x: 5,
      y: 7,
      opacity: 2,
    });
    expect(ref.x).toBe(5);
    expect(ref.y).toBe(7);
    expect(ref.opacity).toBe(1);
  });

  it('new reference sits behind existing elements (zIndex = min element z − 1)', () => {
    g.addElement('rect'); // z = 0
    g.addElement('rect'); // z = 1
    const ref = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    expect(ref.zIndex).toBe(-1);
    const elZ = g.getDocument().elements.map((e) => e.zIndex);
    expect(ref.zIndex).toBeLessThan(Math.min(...elZ));
  });

  it('new reference on an empty document gets zIndex −1 (behind future elements starting at 0)', () => {
    const ref = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    expect(ref.zIndex).toBe(-1);
  });

  it('pushes exactly one history entry', () => {
    const before = g.getHistory().undo;
    g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    expect(g.getHistory().undo).toBe(before + 1);
  });

  it('rejects empty src', () => {
    expect(() => g.addReferenceImage({ src: '', width: 10, height: 10 })).toThrow();
    expect(g.getDocument().referenceImages).toHaveLength(0);
  });

  it('rejects non-data URL src', () => {
    expect(() =>
      g.addReferenceImage({ src: 'http://example.com/a.png', width: 10, height: 10 }),
    ).toThrow();
    expect(() => g.addReferenceImage({ src: 'blob:abc', width: 10, height: 10 })).toThrow();
    expect(g.getDocument().referenceImages).toHaveLength(0);
  });

  it('rejects width 0 / negative / NaN', () => {
    expect(() => g.addReferenceImage({ src: DATA_URL, width: 0, height: 10 })).toThrow();
    expect(() => g.addReferenceImage({ src: DATA_URL, width: -5, height: 10 })).toThrow();
    expect(() => g.addReferenceImage({ src: DATA_URL, width: Number.NaN, height: 10 })).toThrow();
    expect(() => g.addReferenceImage({ src: DATA_URL, width: 10, height: Number.NaN })).toThrow();
    expect(() => g.addReferenceImage({ src: DATA_URL, width: 10, height: 0 })).toThrow();
    expect(g.getDocument().referenceImages).toHaveLength(0);
  });

  it('rejects non-finite x/y/opacity', () => {
    expect(() =>
      g.addReferenceImage({ src: DATA_URL, width: 10, height: 10, x: Number.NaN }),
    ).toThrow();
    expect(() =>
      g.addReferenceImage({ src: DATA_URL, width: 10, height: 10, y: Infinity }),
    ).toThrow();
    expect(() =>
      g.addReferenceImage({ src: DATA_URL, width: 10, height: 10, opacity: Number.NaN }),
    ).toThrow();
  });
});

describe('DocumentGraph — updateReferenceImage', () => {
  let g: DocumentGraph;
  let ref: ReferenceImage;
  beforeEach(() => {
    g = makeGraph();
    ref = g.addReferenceImage({ src: DATA_URL, width: 200, height: 100, x: 10, y: 20 });
  });

  it('updates x/y/width/height', () => {
    const updated = g.updateReferenceImage(ref.id, { x: 50, y: 60, width: 300, height: 150 });
    expect(updated.x).toBe(50);
    expect(updated.y).toBe(60);
    expect(updated.width).toBe(300);
    expect(updated.height).toBe(150);
    const stored = g.getReferenceImage(ref.id)!;
    expect(stored.x).toBe(50);
    expect(stored.width).toBe(300);
  });

  it('clamps opacity to 0..1', () => {
    expect(g.updateReferenceImage(ref.id, { opacity: 2 }).opacity).toBe(1);
    expect(g.updateReferenceImage(ref.id, { opacity: -1 }).opacity).toBe(0);
    expect(g.updateReferenceImage(ref.id, { opacity: 0.25 }).opacity).toBe(0.25);
  });

  it('rejects invalid numeric fields (width ≤ 0, non-finite)', () => {
    expect(() => g.updateReferenceImage(ref.id, { width: 0 })).toThrow();
    expect(() => g.updateReferenceImage(ref.id, { height: -3 })).toThrow();
    expect(() => g.updateReferenceImage(ref.id, { x: Number.NaN })).toThrow();
    expect(() => g.updateReferenceImage(ref.id, { opacity: Number.NaN })).toThrow();
    expect(() => g.updateReferenceImage(ref.id, { zIndex: Infinity })).toThrow();
    const stored = g.getReferenceImage(ref.id)!;
    expect(stored.width).toBe(200);
    expect(stored.x).toBe(10);
  });

  it('throws for unknown id', () => {
    expect(() => g.updateReferenceImage('nope', { x: 1 })).toThrow('Reference image not found');
  });

  it('pushes one history entry; a no-op patch pushes none', () => {
    const before = g.getHistory().undo;
    g.updateReferenceImage(ref.id, { x: 99 });
    expect(g.getHistory().undo).toBe(before + 1);
    g.updateReferenceImage(ref.id, { x: 99 });
    expect(g.getHistory().undo).toBe(before + 1);
  });

  it('locked ref: geometry patches are ignored (no mutation, no history); opacity/zIndex still apply', () => {
    g.setReferenceImageLocked(ref.id, true);
    const before = g.getHistory().undo;

    g.updateReferenceImage(ref.id, { x: 500, y: 600, width: 999, height: 888 });
    const stored = g.getReferenceImage(ref.id)!;
    expect(stored.x).toBe(10);
    expect(stored.y).toBe(20);
    expect(stored.width).toBe(200);
    expect(stored.height).toBe(100);
    expect(g.getHistory().undo).toBe(before);

    // Opacity and zIndex remain editable while locked (panel + z-order helpers).
    g.updateReferenceImage(ref.id, { opacity: 0.25, zIndex: 7 });
    const after = g.getReferenceImage(ref.id)!;
    expect(after.opacity).toBe(0.25);
    expect(after.zIndex).toBe(7);
    expect(g.getHistory().undo).toBe(before + 1);
  });
});

describe('DocumentGraph — reference visibility / lock', () => {
  let g: DocumentGraph;
  let ref: ReferenceImage;
  beforeEach(() => {
    g = makeGraph();
    ref = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
  });

  it('setReferenceImageLocked toggles locked', () => {
    g.setReferenceImageLocked(ref.id, true);
    expect(g.getReferenceImage(ref.id)!.locked).toBe(true);
    g.setReferenceImageLocked(ref.id, false);
    expect(g.getReferenceImage(ref.id)!.locked).toBe(false);
  });

  it('setReferenceImageVisibility toggles visible', () => {
    g.setReferenceImageVisibility(ref.id, false);
    expect(g.getReferenceImage(ref.id)!.visible).toBe(false);
    g.setReferenceImageVisibility(ref.id, true);
    expect(g.getReferenceImage(ref.id)!.visible).toBe(true);
  });

  it('throws for unknown id', () => {
    expect(() => g.setReferenceImageLocked('nope', true)).toThrow('Reference image not found');
    expect(() => g.setReferenceImageVisibility('nope', false)).toThrow('Reference image not found');
  });

  it('toggling to the same value pushes no history entry', () => {
    const before = g.getHistory().undo;
    g.setReferenceImageVisibility(ref.id, true);
    g.setReferenceImageLocked(ref.id, false);
    expect(g.getHistory().undo).toBe(before);
  });
});

describe('DocumentGraph — removeReferenceImage / clearReferenceImages', () => {
  let g: DocumentGraph;
  let ref: ReferenceImage;
  beforeEach(() => {
    g = makeGraph();
    ref = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
  });

  it('remove deletes the reference from the document', () => {
    g.removeReferenceImage(ref.id);
    expect(g.getReferenceImage(ref.id)).toBeUndefined();
    expect(g.getDocument().referenceImages).toHaveLength(0);
  });

  it('undo restores a removed reference; redo removes it again', () => {
    g.removeReferenceImage(ref.id);
    expect(g.getReferenceImage(ref.id)).toBeUndefined();
    g.undo();
    expect(g.getReferenceImage(ref.id)).toBeDefined();
    expect(g.getReferenceImage(ref.id)!.src).toBe(DATA_URL);
    g.redo();
    expect(g.getReferenceImage(ref.id)).toBeUndefined();
  });

  it('unknown id is a no-op (matches removeElement)', () => {
    const before = g.getHistory().undo;
    g.removeReferenceImage('nope');
    expect(g.getHistory().undo).toBe(before);
    expect(g.getDocument().referenceImages).toHaveLength(1);
  });

  it('clearReferenceImages removes all refs and is undoable', () => {
    g.addReferenceImage({ src: DATA_URL, width: 5, height: 5 });
    expect(g.getDocument().referenceImages).toHaveLength(2);
    g.clearReferenceImages();
    expect(g.getDocument().referenceImages).toHaveLength(0);
    g.undo();
    expect(g.getDocument().referenceImages).toHaveLength(2);
  });
});

describe('DocumentGraph — reference undo / redo', () => {
  let g: DocumentGraph;
  let ref: ReferenceImage;
  beforeEach(() => {
    g = makeGraph();
    ref = g.addReferenceImage({ src: DATA_URL, width: 200, height: 100, x: 10, y: 20 });
  });

  it('undo/redo add', () => {
    expect(g.getReferenceImage(ref.id)).toBeDefined();
    g.undo();
    expect(g.getReferenceImage(ref.id)).toBeUndefined();
    g.redo();
    expect(g.getReferenceImage(ref.id)).toBeDefined();
    expect(g.getReferenceImage(ref.id)!.x).toBe(10);
  });

  it('undo/redo update', () => {
    g.updateReferenceImage(ref.id, { x: 500, y: 400, opacity: 0.9 });
    expect(g.getReferenceImage(ref.id)!.x).toBe(500);
    g.undo();
    expect(g.getReferenceImage(ref.id)!.x).toBe(10);
    expect(g.getReferenceImage(ref.id)!.opacity).toBe(0.5);
    g.redo();
    expect(g.getReferenceImage(ref.id)!.x).toBe(500);
    expect(g.getReferenceImage(ref.id)!.opacity).toBe(0.9);
  });

  it('undo/redo lock', () => {
    g.setReferenceImageLocked(ref.id, true);
    expect(g.getReferenceImage(ref.id)!.locked).toBe(true);
    g.undo();
    expect(g.getReferenceImage(ref.id)!.locked).toBe(false);
    g.redo();
    expect(g.getReferenceImage(ref.id)!.locked).toBe(true);
  });

  it('undo/redo hide', () => {
    g.setReferenceImageVisibility(ref.id, false);
    expect(g.getReferenceImage(ref.id)!.visible).toBe(false);
    g.undo();
    expect(g.getReferenceImage(ref.id)!.visible).toBe(true);
    g.redo();
    expect(g.getReferenceImage(ref.id)!.visible).toBe(false);
  });

  it('undo/redo remove', () => {
    g.removeReferenceImage(ref.id);
    expect(g.getReferenceImage(ref.id)).toBeUndefined();
    g.undo();
    expect(g.getReferenceImage(ref.id)).toBeDefined();
    g.redo();
    expect(g.getReferenceImage(ref.id)).toBeUndefined();
  });

  it('reference mutations do not disturb element state on undo', () => {
    const el = g.addElement('rect');
    g.setElementPosition(el.id, 123, 45);
    g.updateReferenceImage(ref.id, { x: 777 });
    g.undo(); // undo reference update only
    expect(g.getReferenceImage(ref.id)!.x).toBe(10);
    expect(g.getElement(el.id)!.properties.x).toBe(123);
  });
});

describe('DocumentGraph — clearDocument / setDocument with references', () => {
  it('clearDocument removes reference images (undoable)', () => {
    const g = makeGraph();
    g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    g.addElement('rect');
    g.clearDocument();
    expect(g.getDocument().referenceImages).toHaveLength(0);
    expect(g.getDocument().elements).toHaveLength(0);
    g.undo();
    expect(g.getDocument().referenceImages).toHaveLength(1);
    expect(g.getDocument().elements).toHaveLength(1);
  });

  it('setDocument keeps reference images of a loaded document', () => {
    const g = new DocumentGraph();
    const ref: ReferenceImage = {
      id: 'ref_loaded',
      src: DATA_URL,
      x: 1,
      y: 2,
      width: 3,
      height: 4,
      opacity: 0.4,
      visible: true,
      locked: false,
      zIndex: -1,
    };
    g.setDocument(makeDocWithRef(ref));
    expect(g.getReferenceImage('ref_loaded')).toEqual(ref);
    expect(g.getReferenceImagesSortedByZ()).toHaveLength(1);
  });
});

describe('DocumentGraph — reference z-order helpers', () => {
  let g: DocumentGraph;
  beforeEach(() => {
    g = makeGraph();
  });

  it('new refs stay behind existing elements; sendReferenceImageBehindElements re-sends behind', () => {
    const elA = g.addElement('rect'); // z = 0
    const elB = g.addElement('rect'); // z = 1
    const ref = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    expect(ref.zIndex).toBe(-1);

    // Move it between layers, then send it back behind all elements.
    g.updateReferenceImage(ref.id, { zIndex: 0 });
    g.sendReferenceImageBehindElements(ref.id);
    expect(g.getReferenceImage(ref.id)!.zIndex).toBe(-1);
    const elZ = [elA.zIndex, elB.zIndex];
    expect(g.getReferenceImage(ref.id)!.zIndex).toBeLessThan(Math.min(...elZ));
  });

  it('sendReferenceImageBehindElements on empty document yields −1', () => {
    const ref = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    g.updateReferenceImage(ref.id, { zIndex: 42 });
    g.sendReferenceImageBehindElements(ref.id);
    expect(g.getReferenceImage(ref.id)!.zIndex).toBe(-1);
  });

  it('bringReferenceImageToFront places the ref above every element', () => {
    g.addElement('rect'); // z = 0
    g.addElement('rect'); // z = 1
    const ref = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    g.bringReferenceImageToFront(ref.id);
    const maxElZ = Math.max(...g.getDocument().elements.map((e) => e.zIndex));
    expect(g.getReferenceImage(ref.id)!.zIndex).toBe(maxElZ + 1);
    expect(g.getReferenceImage(ref.id)!.zIndex).toBeGreaterThan(maxElZ);
  });

  it('arbitrary zIndex via updateReferenceImage allows between-layer placement', () => {
    g.addElement('rect'); // z = 0
    g.addElement('rect'); // z = 1
    const ref = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    g.updateReferenceImage(ref.id, { zIndex: 0 }); // between z0 and z1 elements
    expect(g.getReferenceImage(ref.id)!.zIndex).toBe(0);
  });

  it('helpers throw for unknown id', () => {
    expect(() => g.sendReferenceImageBehindElements('nope')).toThrow('Reference image not found');
    expect(() => g.bringReferenceImageToFront('nope')).toThrow('Reference image not found');
  });
});

describe('DocumentGraph — moveReferenceImageZ (T-L3)', () => {
  let g: DocumentGraph;
  beforeEach(() => {
    g = makeGraph();
  });

  it("'up' lifts the ref one step past the shape above it (shared z space)", () => {
    g.addElement('rect'); // z = 0
    g.addElement('rect'); // z = 1
    const ref = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 }); // z = −1

    expect(g.moveReferenceImageZ(ref.id, 'up')).toBe(true);
    expect(g.getReferenceImage(ref.id)!.zIndex).toBe(0); // onto the neighbour's slot
    expect(g.getDocument().elements.map((e) => e.zIndex)).toEqual([-1, 1]);
    // The ref now sits BETWEEN the two shapes (spec 02:38).
    const zAll = [
      ...g.getDocument().elements.map((e) => e.zIndex),
      g.getReferenceImage(ref.id)!.zIndex,
    ].sort((a, b) => a - b);
    expect(zAll).toEqual([-1, 0, 1]);
  });

  it("'down' sinks the ref one step toward the back", () => {
    g.addElement('rect'); // z = 0
    g.addElement('rect'); // z = 1
    const ref = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 }); // z = −1
    g.updateReferenceImage(ref.id, { zIndex: 5 }); // in front of everything

    expect(g.moveReferenceImageZ(ref.id, 'down')).toBe(true);
    expect(g.getReferenceImage(ref.id)!.zIndex).toBe(1); // neighbour's slot
    expect(g.getDocument().elements.map((e) => e.zIndex)).toEqual([0, 5]);
  });

  it('two references swap with each other', () => {
    const a = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 }); // z = −1
    const b = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 }); // z = −1 (tie)
    g.updateReferenceImage(b.id, { zIndex: -2 });

    expect(g.moveReferenceImageZ(b.id, 'up')).toBe(true);
    expect(g.getReferenceImage(b.id)!.zIndex).toBe(-1);
    expect(g.getReferenceImage(a.id)!.zIndex).toBe(-2);
  });

  it('extremes are no-ops: false, no mutation, no history entry', () => {
    g.addElement('rect'); // z = 0
    g.addElement('rect'); // z = 1
    const front = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    g.updateReferenceImage(front.id, { zIndex: 10 }); // top of the ordering
    const back = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 }); // z = −1 (bottom)

    const before = g.getHistory().undo;
    expect(g.moveReferenceImageZ(front.id, 'up')).toBe(false);
    expect(g.moveReferenceImageZ(back.id, 'down')).toBe(false);
    expect(g.getReferenceImage(front.id)!.zIndex).toBe(10);
    expect(g.getReferenceImage(back.id)!.zIndex).toBe(-1);
    expect(g.getHistory().undo).toBe(before);
  });

  it('one move = exactly ONE undo entry (both z values restore together)', () => {
    g.addElement('rect'); // z = 0
    const ref = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 }); // z = −1
    const before = g.getHistory().undo;

    expect(g.moveReferenceImageZ(ref.id, 'up')).toBe(true);
    expect(g.getHistory().undo).toBe(before + 1);
    g.undo();
    expect(g.getReferenceImage(ref.id)!.zIndex).toBe(-1);
    expect(g.getDocument().elements[0].zIndex).toBe(0);
  });

  it('a locked ref still moves (zIndex stays editable while locked)', () => {
    g.addElement('rect'); // z = 0
    const ref = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 }); // z = −1
    g.setReferenceImageLocked(ref.id, true);

    expect(g.moveReferenceImageZ(ref.id, 'up')).toBe(true);
    expect(g.getReferenceImage(ref.id)!.zIndex).toBe(0);
  });

  it('unknown id → false (does not throw, unlike the other ref helpers)', () => {
    expect(g.moveReferenceImageZ('ref_missing', 'up')).toBe(false);
  });
});

describe('DocumentGraph — reference reads', () => {
  it('getReferenceImage returns undefined for unknown id', () => {
    const g = makeGraph();
    expect(g.getReferenceImage('nope')).toBeUndefined();
  });

  it('getReferenceImagesSortedByZ sorts ascending (back to front)', () => {
    const g = makeGraph();
    const a = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    const b = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    const c = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    g.updateReferenceImage(a.id, { zIndex: 5 });
    g.updateReferenceImage(b.id, { zIndex: -3 });
    g.updateReferenceImage(c.id, { zIndex: 0 });
    const sorted = g.getReferenceImagesSortedByZ();
    expect(sorted.map((r) => r.id)).toEqual([b.id, c.id, a.id]);
    expect(sorted.map((r) => r.zIndex)).toEqual([-3, 0, 5]);
  });

  it('getReferenceImagesSortedByZ returns a copy (mutating it does not affect the document)', () => {
    const g = makeGraph();
    g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    const sorted = g.getReferenceImagesSortedByZ();
    sorted.pop();
    expect(g.getDocument().referenceImages).toHaveLength(1);
  });
});
