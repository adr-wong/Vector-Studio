/**
 * src/host/scene-graph/graph.test.ts — DocumentGraph: document lifecycle, mutations,
 * undo/redo, import/export (spec 02 function table).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { DocumentGraph } from './graph.js';
import { getElementBounds } from './transform.js';
import { createElement } from '../../shared/elements.js';
import { pathBounds } from '../../shared/geometry/path-data.js';
import { SvgExporter } from '../ui/export.js';
import type { Document } from '../../shared/model.js';

describe('DocumentGraph — document lifecycle (create document)', () => {
  it('createDocument yields a blank editable document of defined canvas size', () => {
    const g = new DocumentGraph();
    const doc = g.createDocument({ width: 400, height: 300, title: 'Test' });
    expect(doc.width).toBe(400);
    expect(doc.height).toBe(300);
    expect(doc.metadata.title).toBe('Test');
    expect(doc.elements).toEqual([]);
    expect(g.getDocument()).toBe(doc);
  });

  it('default document uses DEFAULT_CANVAS_WIDTH/HEIGHT', () => {
    const g = new DocumentGraph();
    const doc = g.createDocument();
    expect(doc.width).toBe(800);
    expect(doc.height).toBe(600);
  });
});

describe('DocumentGraph — add element', () => {
  let g: DocumentGraph;
  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
  });

  it('add rect appears with default properties at front z', () => {
    const el = g.addElement('rect');
    expect(el.type).toBe('rect');
    expect(el.visible).toBe(true);
    expect(el.zIndex).toBe(0);
    expect(g.getElement(el.id)).toBe(el);
  });

  it('add ellipse', () => {
    const el = g.addElement('ellipse');
    expect(el.type).toBe('ellipse');
    expect(el.properties.cx).toBe(100);
  });

  it('add line', () => {
    const el = g.addElement('line');
    expect(el.type).toBe('line');
  });

  it('add path', () => {
    const el = g.addElement('path');
    expect(el.type).toBe('path');
    expect(String(el.properties.d)).toContain('M');
  });

  it('add polygon', () => {
    const el = g.addElement('polygon');
    expect(el.type).toBe('polygon');
    expect(String(el.properties.points)).toContain(',');
  });

  it('add text', () => {
    const el = g.addElement('text');
    expect(el.type).toBe('text');
    expect(el.properties.content).toBe('Text');
  });

  it('each added element increments zIndex (front-most last)', () => {
    const a = g.addElement('rect');
    const b = g.addElement('rect');
    const c = g.addElement('rect');
    expect(a.zIndex).toBe(0);
    expect(b.zIndex).toBe(1);
    expect(c.zIndex).toBe(2);
  });
});

describe('DocumentGraph — move element', () => {
  let g: DocumentGraph;
  let id: string;
  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
    id = g.addElement('rect').id;
  });

  it('moves element by dx/dy', () => {
    const before = g.getElement(id)!;
    expect(before.properties.x).toBe(50);
    expect(before.properties.y).toBe(50);
    const ok = g.moveElement(id, 30, 20);
    expect(ok).toBe(true);
    const after = g.getElement(id)!;
    expect(after.properties.x).toBe(80);
    expect(after.properties.y).toBe(70);
  });

  it('refuses to move a locked element', () => {
    g.setElementLock(id, true);
    const ok = g.moveElement(id, 10, 10);
    expect(ok).toBe(false);
    const el = g.getElement(id)!;
    expect(el.properties.x).toBe(50);
  });

  it('returns false for unknown id', () => {
    expect(g.moveElement('nope', 1, 1)).toBe(false);
  });

  it('setElementPosition moves to absolute x/y', () => {
    g.setElementPosition(id, 100, 200);
    const el = g.getElement(id)!;
    expect(el.properties.x).toBe(100);
    expect(el.properties.y).toBe(200);
  });
});

describe('DocumentGraph — resize / rotate element', () => {
  let g: DocumentGraph;
  let id: string;
  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
    id = g.addElement('rect').id;
  });

  it('resize updates width/height', () => {
    const ok = g.resizeElement(id, 200, 120);
    expect(ok).toBe(true);
    const el = g.getElement(id)!;
    expect(el.properties.width).toBe(200);
    expect(el.properties.height).toBe(120);
  });

  it('resize refuses locked / unknown', () => {
    g.setElementLock(id, true);
    expect(g.resizeElement(id, 10, 10)).toBe(false);
    expect(g.resizeElement('nope', 10, 10)).toBe(false);
  });

  it('rotate stores rotation degrees', () => {
    const ok = g.rotateElement(id, 45);
    expect(ok).toBe(true);
    expect((g.getElement(id)!.properties as { rotation?: number }).rotation).toBe(45);
  });
});

describe('DocumentGraph — set line endpoint (B1)', () => {
  let g: DocumentGraph;
  let id: string;
  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
    id = g.addElement('line').id; // default line (50,50) → (150,110)
  });

  it('moves only p1 and leaves p2 intact', () => {
    expect(g.setLineEndpoint(id, 'p1', 10, 20)).toBe(true);
    const p = g.getElement(id)!.properties;
    expect(p.x1).toBe(10);
    expect(p.y1).toBe(20);
    expect(p.x2).toBe(150);
    expect(p.y2).toBe(110);
  });

  it('moves only p2 and leaves p1 intact', () => {
    expect(g.setLineEndpoint(id, 'p2', 300, 40)).toBe(true);
    const p = g.getElement(id)!.properties;
    expect(p.x1).toBe(50);
    expect(p.y1).toBe(50);
    expect(p.x2).toBe(300);
    expect(p.y2).toBe(40);
  });

  it('refuses a locked line, an unknown id, and a non-line element', () => {
    const rectId = g.addElement('rect').id;
    expect(g.setLineEndpoint('nope', 'p1', 0, 0)).toBe(false);
    expect(g.setLineEndpoint(rectId, 'p1', 0, 0)).toBe(false);
    g.setElementLock(id, true);
    expect(g.setLineEndpoint(id, 'p1', 0, 0)).toBe(false);
    const p = g.getElement(id)!.properties;
    expect(p.x1).toBe(50);
    expect(p.y1).toBe(50);
  });

  it('pushes one undo entry that restores the previous endpoints', () => {
    const before = g.getHistory().undo;
    expect(g.setLineEndpoint(id, 'p2', 200, 200)).toBe(true);
    expect(g.getHistory().undo).toBe(before + 1);
    g.undo();
    const p = g.getElement(id)!.properties;
    expect(p.x2).toBe(150);
    expect(p.y2).toBe(110);
  });
});

describe('DocumentGraph — path/polygon resize & scale', () => {
  let g: DocumentGraph;
  let pathId: string;
  let polygonId: string;

  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
    pathId = g.addElement('path').id;
    polygonId = g.addElement('polygon').id;
  });

  it('resizeElement on a path updates d; getElementBounds matches target', () => {
    // Give the path a simple rect-like d with known bounds.
    g.setElementGeometry(pathId, { d: 'M 10 20 L 110 20 L 110 70 L 10 70 Z' });
    expect(g.resizeElement(pathId, 200, 150)).toBe(true);
    const el = g.getElement(pathId)!;
    expect(el.type).toBe('path');
    expect(String(el.properties.d)).not.toBe('M 10 20 L 110 20 L 110 70 L 10 70 Z');
    const b = getElementBounds(el);
    expect(b.width).toBeCloseTo(200, 4);
    expect(b.height).toBeCloseTo(150, 4);
    expect(b.left).toBeCloseTo(10, 4);
    expect(b.top).toBeCloseTo(20, 4);
  });

  it('resizeElement on a polygon updates points; getElementBounds matches target', () => {
    g.setElementGeometry(polygonId, { points: '10,20 110,20 110,70 10,70' });
    expect(g.resizeElement(polygonId, 50, 25)).toBe(true);
    const el = g.getElement(polygonId)!;
    expect(el.type).toBe('polygon');
    const b = getElementBounds(el);
    expect(b.width).toBeCloseTo(50, 4);
    expect(b.height).toBeCloseTo(25, 4);
    expect(b.left).toBeCloseTo(10, 4);
    expect(b.top).toBeCloseTo(20, 4);
  });

  it('scaleElement on path: scale by 2 around (0,0) doubles bbox dims', () => {
    g.setElementGeometry(pathId, { d: 'M 10 20 L 110 20 L 110 70 L 10 70 Z' });
    const before = getElementBounds(g.getElement(pathId)!);
    expect(g.scaleElement(pathId, 2, 2, 0, 0)).toBe(true);
    const after = getElementBounds(g.getElement(pathId)!);
    expect(after.width).toBeCloseTo(before.width * 2, 4);
    expect(after.height).toBeCloseTo(before.height * 2, 4);
    expect(after.left).toBeCloseTo(before.left * 2, 4);
    expect(after.top).toBeCloseTo(before.top * 2, 4);
  });

  it('scaleElement refuses locked / unknown', () => {
    g.setElementLock(pathId, true);
    expect(g.scaleElement(pathId, 2, 2, 0, 0)).toBe(false);
    expect(g.scaleElement('nope', 2, 2, 0, 0)).toBe(false);
  });
});

describe('DocumentGraph — transactions (gesture coalescing)', () => {
  let g: DocumentGraph;
  let id: string;
  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
    id = g.addElement('rect').id;
    g.setElementPosition(id, 50, 50);
  });

  it('begin → several mutations → commit pushes exactly one history entry; one undo restores pre-gesture', () => {
    const before = g.getHistory().undo;
    const preX = g.getElement(id)!.properties.x;
    const preY = g.getElement(id)!.properties.y;
    const preW = g.getElement(id)!.properties.width;

    g.beginTransaction();
    g.moveElement(id, 10, 0);
    g.moveElement(id, 10, 0);
    g.resizeElement(id, 200, 120);
    g.moveElement(id, 0, 5);
    g.commitTransaction();

    expect(g.getHistory().undo).toBe(before + 1);
    // Mutations applied.
    expect(g.getElement(id)!.properties.x).toBe(preX! + 20);
    expect(g.getElement(id)!.properties.y).toBe(preY! + 5);
    expect(g.getElement(id)!.properties.width).toBe(200);

    // One undo restores pre-gesture state completely.
    g.undo();
    expect(g.getElement(id)!.properties.x).toBe(preX);
    expect(g.getElement(id)!.properties.y).toBe(preY);
    expect(g.getElement(id)!.properties.width).toBe(preW);
    expect(g.getHistory().undo).toBe(before); // commit +1, undo −1
  });

  it('transaction with no changes: begin → commit → history unchanged', () => {
    const before = g.getHistory().undo;
    g.beginTransaction();
    g.commitTransaction();
    expect(g.getHistory().undo).toBe(before);
  });

  it('transaction whose mutations are no-ops does not push history', () => {
    const before = g.getHistory().undo;
    g.beginTransaction();
    g.moveElement(id, 0, 0); // no effective change
    g.commitTransaction();
    expect(g.getHistory().undo).toBe(before);
  });

  it('nested transactions: begin, begin, mutations, commit, commit → still one entry', () => {
    const before = g.getHistory().undo;
    const preX = g.getElement(id)!.properties.x;

    g.beginTransaction();
    g.beginTransaction();
    g.moveElement(id, 30, 0);
    g.resizeElement(id, 150, 90);
    g.commitTransaction();
    // Still open (depth 1): no history push yet.
    expect(g.getHistory().undo).toBe(before);
    g.commitTransaction();

    expect(g.getHistory().undo).toBe(before + 1);
    g.undo();
    expect(g.getElement(id)!.properties.x).toBe(preX);
    expect(g.getElement(id)!.properties.width).toBe(100);
  });

  it('commitTransaction with depth 0 is a safe no-op', () => {
    const before = g.getHistory().undo;
    g.commitTransaction();
    expect(g.getHistory().undo).toBe(before);
  });
});

describe('DocumentGraph — edit properties (restyle)', () => {
  let g: DocumentGraph;
  let id: string;
  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
    id = g.addElement('rect').id;
  });

  it('restyle applies fill, stroke, opacity live', () => {
    const ok = g.restyleElement(id, {
      fill: '#ff0000',
      stroke: '#00ff00',
      'stroke-width': 5,
      opacity: 0.5,
    });
    expect(ok).toBe(true);
    const el = g.getElement(id)!;
    expect(el.properties.fill).toBe('#ff0000');
    expect(el.properties.stroke).toBe('#00ff00');
    expect(el.properties['stroke-width']).toBe(5);
    expect(el.properties.opacity).toBe(0.5);
  });

  it('setElementOpacity clamps to [0,1]', () => {
    g.setElementOpacity(id, 1.5);
    expect(g.getElement(id)!.properties.opacity).toBe(1);
    g.setElementOpacity(id, -0.5);
    expect(g.getElement(id)!.properties.opacity).toBe(0);
  });

  it('setElementFont applies to text only', () => {
    const textId = g.addElement('text').id;
    const ok = g.setElementFont(textId, { family: 'monospace', size: 32 });
    expect(ok).toBe(true);
    const t = g.getElement(textId)!;
    expect(t.properties['font-family']).toBe('monospace');
    expect(t.properties['font-size']).toBe(32);
    // font on a rect returns false
    expect(g.setElementFont(id, { family: 'monospace' })).toBe(false);
  });

  it('setElementContent applies to text only', () => {
    const textId = g.addElement('text').id;
    expect(g.setElementContent(textId, 'Hello')).toBe(true);
    expect(g.getElement(textId)!.properties.content).toBe('Hello');
    expect(g.setElementContent(id, 'Hello')).toBe(false);
  });
});

describe('DocumentGraph — coordinates (setElementPosition)', () => {
  let g: DocumentGraph;
  let id: string;
  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
    id = g.addElement('rect').id;
  });

  it('sets absolute position preserving size', () => {
    g.setElementPosition(id, 250, 300);
    const el = g.getElement(id)!;
    expect(el.properties.x).toBe(250);
    expect(el.properties.y).toBe(300);
    expect(el.properties.width).toBe(100);
    expect(el.properties.height).toBe(60);
  });
});

describe('DocumentGraph — z-order / reorder', () => {
  let g: DocumentGraph;
  let ids: string[];
  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
    ids = [g.addElement('rect').id, g.addElement('rect').id, g.addElement('rect').id];
  });

  it('bringToFront puts element at top z', () => {
    g.bringToFront(ids[0]);
    const sorted = g.getElementsSortedByZ();
    expect(sorted[sorted.length - 1].id).toBe(ids[0]);
  });

  it('sendToBack puts element at bottom z', () => {
    g.sendToBack(ids[2]);
    const sorted = g.getElementsSortedByZ();
    expect(sorted[0].id).toBe(ids[2]);
  });

  it('setElementZIndex sets explicit z', () => {
    g.setElementZIndex(ids[1], 99);
    expect(g.getElement(ids[1])!.zIndex).toBe(99);
  });
});

describe('DocumentGraph — moveElementZ (T-L3)', () => {
  const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';
  let g: DocumentGraph;
  let ids: string[];
  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
    ids = [g.addElement('rect').id, g.addElement('rect').id, g.addElement('rect').id]; // z 0,1,2
  });

  /** Current z of the three elements, in creation order. */
  const zs = (): number[] => ids.map((id) => g.getElement(id)!.zIndex);

  it("'up' swaps with the neighbour above (real order change)", () => {
    expect(g.moveElementZ(ids[1], 'up')).toBe(true);
    expect(zs()).toEqual([0, 2, 1]);
    expect(g.getElementsSortedByZ().map((e) => e.id)).toEqual([ids[0], ids[2], ids[1]]);
  });

  it("'down' swaps with the neighbour below", () => {
    expect(g.moveElementZ(ids[1], 'down')).toBe(true);
    expect(zs()).toEqual([1, 0, 2]);
    expect(g.getElementsSortedByZ().map((e) => e.id)).toEqual([ids[1], ids[0], ids[2]]);
  });

  it('extremes are no-ops: false, no mutation, no history entry', () => {
    const before = g.getHistory().undo;
    expect(g.moveElementZ(ids[2], 'up')).toBe(false); // frontmost can't rise
    expect(g.moveElementZ(ids[0], 'down')).toBe(false); // backmost can't sink
    expect(zs()).toEqual([0, 1, 2]);
    expect(g.getHistory().undo).toBe(before);
  });

  it('one move = exactly ONE undo entry (both z values restore together)', () => {
    const before = g.getHistory().undo;
    expect(g.moveElementZ(ids[1], 'up')).toBe(true);
    expect(g.getHistory().undo).toBe(before + 1);
    g.undo();
    expect(zs()).toEqual([0, 1, 2]);
  });

  it('a locked element cannot be moved (false, no mutation, no history)', () => {
    g.setElementLock(ids[1], true);
    const before = g.getHistory().undo;
    expect(g.moveElementZ(ids[1], 'up')).toBe(false);
    expect(g.moveElementZ(ids[1], 'down')).toBe(false);
    expect(zs()).toEqual([0, 1, 2]);
    expect(g.getHistory().undo).toBe(before);
  });

  it('swaps by sort order, not ±1 — robust to zIndex gaps', () => {
    g.setElementZIndex(ids[1], 5);
    g.setElementZIndex(ids[2], 10);
    expect(g.moveElementZ(ids[1], 'up')).toBe(true);
    expect(zs()).toEqual([0, 10, 5]); // neighbour's exact z — no arithmetic
  });

  it('swaps with an interleaved reference image (shared z space, one step)', () => {
    g.setElementZIndex(ids[1], 5); // a(0) … b(5) … c(10)
    g.setElementZIndex(ids[2], 10);
    const ref = g.addReferenceImage({ src: DATA_URL, width: 10, height: 10 }); // z = min−1 = −1
    g.updateReferenceImage(ref.id, { zIndex: 7 }); // sits between b(5) and c(10)
    const before = g.getHistory().undo;

    expect(g.moveElementZ(ids[1], 'up')).toBe(true); // b steps onto the ref's slot
    expect(g.getElement(ids[1])!.zIndex).toBe(7);
    expect(g.getReferenceImage(ref.id)!.zIndex).toBe(5);
    expect(g.getHistory().undo).toBe(before + 1); // cross-kind swap = 1 undo
  });

  it('unknown id → false', () => {
    expect(g.moveElementZ('el_does_not_exist', 'up')).toBe(false);
  });
});

describe('DocumentGraph — align / distribute', () => {
  let g: DocumentGraph;
  let ids: string[];
  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
    ids = [g.addElement('rect').id, g.addElement('rect').id, g.addElement('rect').id];
    // Space them out so alignment/distribution is meaningful.
    g.setElementPosition(ids[0], 0, 0);
    g.setElementPosition(ids[1], 100, 50);
    g.setElementPosition(ids[2], 200, 100);
  });

  it('align left snaps left edges', () => {
    g.alignElements(ids, 'left');
    for (const id of ids) {
      const el = g.getElement(id)!;
      expect(el.properties.x).toBe(0);
    }
  });

  it('align center snaps horizontal centers', () => {
    g.alignElements(ids, 'center');
    const xs = ids.map((i) => g.getElement(i)!.properties.x ?? 0);
    const centers = xs.map((x) => x + 25);
    expect(centers[0]).toBeCloseTo(centers[1], 0);
    expect(centers[1]).toBeCloseTo(centers[2], 0);
  });

  it('align top snaps top edges', () => {
    g.alignElements(ids, 'top');
    for (const id of ids) {
      expect(g.getElement(id)!.properties.y).toBe(0);
    }
  });

  it('align right/center/bottom/middle anchor on the right edge / center (UNEQUAL sizes)', () => {
    // Regression: every mode used to shift by `target - left/top`, which
    // displaced right/center-aligned elements when sizes differ.
    g.resizeElement(ids[0], 40, 20);
    g.resizeElement(ids[1], 100, 60);
    g.resizeElement(ids[2], 160, 100);

    g.alignElements(ids, 'right');
    const rights = ids.map((id) => getElementBounds(g.getElement(id)!).right);
    expect(rights[0]).toBe(rights[1]);
    expect(rights[1]).toBe(rights[2]);

    g.alignElements(ids, 'center');
    const centersX = ids.map((id) => getElementBounds(g.getElement(id)!).centerX);
    expect(centersX[0]).toBeCloseTo(centersX[1], 5);
    expect(centersX[1]).toBeCloseTo(centersX[2], 5);

    g.alignElements(ids, 'bottom');
    const bottoms = ids.map((id) => getElementBounds(g.getElement(id)!).bottom);
    expect(bottoms[0]).toBe(bottoms[1]);
    expect(bottoms[1]).toBe(bottoms[2]);

    g.alignElements(ids, 'middle');
    const centersY = ids.map((id) => getElementBounds(g.getElement(id)!).centerY);
    expect(centersY[0]).toBeCloseTo(centersY[1], 5);
    expect(centersY[1]).toBeCloseTo(centersY[2], 5);
  });

  it('distribute horizontal spaces centers evenly', () => {
    g.distributeElements(ids, 'horizontal');
    const centers = ids.map((i) => {
      const el = g.getElement(i)!;
      return (el.properties.x ?? 0) + 25;
    });
    const step = centers[1] - centers[0];
    expect(centers[2] - centers[1]).toBeCloseTo(step, 0);
  });

  it('align/distribute with <2 elements returns false', () => {
    expect(g.alignElements([ids[0]], 'left')).toBe(false);
    expect(g.distributeElements([ids[0], ids[1]], 'horizontal')).toBe(false);
  });

  /* --- Ticket T029: distribute scope ('selection' default | 'page') --- */

  it('explicit "selection" scope is identical to omitting it (T029)', () => {
    const run = (scope?: 'selection' | 'page'): number[] => {
      g.setElementPosition(ids[0], 0, 0);
      g.setElementPosition(ids[1], 60, 50);
      g.setElementPosition(ids[2], 300, 100);
      g.distributeElements(ids, 'horizontal', scope);
      return ids.map((id) => g.getElement(id)!.properties.x ?? 0);
    };
    // Uneven spacing (centers 50 / 110 / 350) so selection-scope moves them.
    expect(run('selection')).toEqual(run(undefined));
    expect(run('selection')).toEqual([0, 150, 300]);
  });

  it('scope "page" spreads the centers across the whole document (T029)', () => {
    // Default page is 800×600; default rect is 100×60 → inset 50 / 30.
    g.distributeElements(ids, 'horizontal', 'page');
    const xs = ids.map((id) => g.getElement(id)!.properties.x ?? 0);
    expect(xs).toEqual([0, 350, 700]); // centers 50 / 400 / 750, inside 800

    g.distributeElements(ids, 'vertical', 'page');
    const ys = ids.map((id) => g.getElement(id)!.properties.y ?? 0);
    expect(ys).toEqual([0, 270, 540]); // centers 30 / 300 / 570, inside 600
  });

  it('scope "page" differs from the default selection scope (T029)', () => {
    g.distributeElements(ids, 'horizontal');
    const selectionScope = ids.map((id) => g.getElement(id)!.properties.x ?? 0);

    g.setElementPosition(ids[0], 0, 0);
    g.setElementPosition(ids[1], 100, 50);
    g.setElementPosition(ids[2], 200, 100);
    g.distributeElements(ids, 'horizontal', 'page');
    const pageScope = ids.map((id) => g.getElement(id)!.properties.x ?? 0);

    // Selection: already-even centers stay put. Page: spread over 800pt.
    expect(selectionScope).toEqual([0, 100, 200]);
    expect(pageScope).toEqual([0, 350, 700]);
    expect(pageScope).not.toEqual(selectionScope);
  });

  it('scope "page" insets by the LARGEST element so it stays fully on the page (T029)', () => {
    g.resizeElement(ids[0], 40, 20);
    g.resizeElement(ids[1], 100, 60);
    g.resizeElement(ids[2], 160, 100);
    g.setElementPosition(ids[0], 0, 0); // center 20
    g.setElementPosition(ids[1], 100, 0); // center 150
    g.setElementPosition(ids[2], 300, 0); // center 380

    g.distributeElements(ids, 'horizontal', 'page');

    // Inset = max width / 2 = 80 → anchors 80..720 (step 320).
    const boxes = ids.map((id) => getElementBounds(g.getElement(id)!));
    expect(boxes.map((b) => b.centerX)).toEqual([80, 400, 720]);
    expect(boxes[0].left).toBeGreaterThanOrEqual(0);
    expect(boxes[2].right).toBe(800); // the widest rect ends exactly at the edge
  });
});

describe('DocumentGraph — group / ungroup', () => {
  let g: DocumentGraph;
  let ids: string[];
  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
    ids = [g.addElement('rect').id, g.addElement('rect').id];
    g.setElementPosition(ids[0], 0, 0);
    g.setElementPosition(ids[1], 60, 40);
  });

  it('group combines selected into a group and parents children', () => {
    const groupId = g.groupElements(ids);
    expect(groupId).toBeDefined();
    const group = g.getElement(groupId!);
    expect(group?.type).toBe('group');
    for (const id of ids) {
      expect(g.getElement(id)!.parentId).toBe(groupId);
    }
  });

  it('ungroup restores individuals and clears parentId', () => {
    const groupId = g.groupElements(ids)!;
    const children = g.ungroupElement(groupId);
    expect(children.sort()).toEqual(ids.slice().sort());
    expect(g.getElement(groupId)).toBeUndefined();
    for (const id of ids) {
      expect(g.getElement(id)!.parentId).toBeUndefined();
    }
  });

  it('group with no ids returns undefined', () => {
    expect(g.groupElements([])).toBeUndefined();
  });

  it('ungroup a non-group returns []', () => {
    expect(g.ungroupElement(ids[0])).toEqual([]);
  });
});

describe('DocumentGraph — duplicate', () => {
  let g: DocumentGraph;
  let id: string;
  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
    id = g.addElement('rect').id;
    g.setElementPosition(id, 10, 20);
  });

  it('creates identical copy offset, topmost z, becomes the duplicate', () => {
    const copy = g.duplicateElement(id);
    expect(copy).toBeDefined();
    expect(copy!.id).not.toBe(id);
    expect(copy!.type).toBe('rect');
    expect(copy!.properties.x).toBe(10 + 20);
    expect(copy!.properties.y).toBe(20 + 20);
    expect(copy!.properties.width).toBe(100);
    expect(copy!.properties.height).toBe(60);
    const all = g.getDocument().elements;
    expect(all.length).toBe(2);
    expect(copy!.zIndex).toBeGreaterThan(g.getElement(id)!.zIndex);
  });
});

describe('DocumentGraph — delete', () => {
  let g: DocumentGraph;
  let id: string;
  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
    id = g.addElement('rect').id;
  });

  it('removes element', () => {
    const removed = g.removeElement(id);
    expect(removed?.id).toBe(id);
    expect(g.getElement(id)).toBeUndefined();
    expect(g.getDocument().elements.length).toBe(0);
  });

  it('returns undefined for unknown id', () => {
    expect(g.removeElement('nope')).toBeUndefined();
  });

  it('clears parentId of children when deleting a group', () => {
    const g2 = new DocumentGraph();
    g2.createDocument();
    const a = g2.addElement('rect').id;
    const b = g2.addElement('rect').id;
    g2.setElementPosition(a, 0, 0);
    g2.setElementPosition(b, 60, 40);
    const groupId = g2.groupElements([a, b])!;
    g2.removeElement(groupId);
    expect(g2.getElement(a)!.parentId).toBeUndefined();
    expect(g2.getElement(b)!.parentId).toBeUndefined();
  });
});

describe('DocumentGraph — undo / redo (every mutation)', () => {
  let g: DocumentGraph;
  let id: string;
  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
    id = g.addElement('rect').id;
  });

  it('undo/redo a move', () => {
    expect(g.canUndo).toBe(true); // add-element snapshot
    g.moveElement(id, 100, 100);
    expect(g.getElement(id)!.properties.x).toBe(150);
    const undone = g.undo();
    expect(undone).not.toBeNull();
    expect(g.getElement(id)!.properties.x).toBe(50);
    const redone = g.redo();
    expect(redone).not.toBeNull();
    expect(g.getElement(id)!.properties.x).toBe(150);
  });

  it('undo/redo a restyle', () => {
    g.restyleElement(id, { fill: '#ff0000' });
    expect(g.getElement(id)!.properties.fill).toBe('#ff0000');
    g.undo();
    expect(g.getElement(id)!.properties.fill).toBe('#2563eb');
    g.redo();
    expect(g.getElement(id)!.properties.fill).toBe('#ff0000');
  });

  it('undo/redo add and remove', () => {
    const id2 = g.addElement('rect').id;
    expect(g.getElement(id2)).toBeDefined();
    g.undo();
    expect(g.getElement(id2)).toBeUndefined();
    g.redo();
    expect(g.getElement(id2)).toBeDefined();
  });

  it('undo clears redo stack on new mutation', () => {
    g.moveElement(id, 10, 10);
    g.undo();
    expect(g.getElement(id)!.properties.x).toBe(50);
    g.moveElement(id, 5, 5);
    expect(g.redo()).toBeNull(); // nothing to redo after new mutation
    expect(g.getElement(id)!.properties.x).toBe(55);
  });

  it('undo/redo covers delete', () => {
    g.removeElement(id);
    expect(g.getElement(id)).toBeUndefined();
    g.undo();
    expect(g.getElement(id)).toBeDefined();
    g.redo();
    expect(g.getElement(id)).toBeUndefined();
  });

  it('undo/redo covers duplicate', () => {
    const beforeCount = g.getDocument().elements.length;
    const copy = g.duplicateElement(id);
    expect(g.getDocument().elements.length).toBe(beforeCount + 1);
    g.undo();
    expect(g.getDocument().elements.length).toBe(beforeCount);
    expect(g.getElement(copy!.id)).toBeUndefined();
    g.redo();
    expect(g.getElement(copy!.id)).toBeDefined();
  });

  it('canUndo / canRedo reflect stack state', () => {
    expect(g.canUndo).toBe(true);
    expect(g.canRedo).toBe(false);
    g.undo();
    expect(g.canRedo).toBe(true);
  });
});

describe('DocumentGraph — setElementGeometry', () => {
  let g: DocumentGraph;
  let pathId: string;
  let polygonId: string;
  let rectId: string;
  const validD = 'M 10 10 C 20 40 80 40 100 10';
  const validPoints = '10,10 90,10 50,80';

  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
    pathId = g.addElement('path').id;
    polygonId = g.addElement('polygon').id;
    rectId = g.addElement('rect').id;
  });

  it('valid d on a path returns true, updates d, pushes exactly one history entry', () => {
    const before = g.getHistory().undo;
    const prevD = String(g.getElement(pathId)!.properties.d);
    expect(g.setElementGeometry(pathId, { d: validD })).toBe(true);
    expect(g.getElement(pathId)!.properties.d).toBe(validD);
    expect(g.getHistory().undo).toBe(before + 1);
    // A single undo restores the previous d.
    g.undo();
    expect(g.getElement(pathId)!.properties.d).toBe(prevD);
  });

  it('invalid d returns false, leaves d and history unchanged', () => {
    const prevD = g.getElement(pathId)!.properties.d;
    const depth = g.getHistory().undo;
    expect(g.setElementGeometry(pathId, { d: 'M 50' })).toBe(false);
    expect(g.getElement(pathId)!.properties.d).toBe(prevD);
    expect(g.getHistory().undo).toBe(depth);
    expect(g.setElementGeometry(pathId, { d: 'X 1 2' })).toBe(false);
    expect(g.getElement(pathId)!.properties.d).toBe(prevD);
    expect(g.getHistory().undo).toBe(depth);
  });

  it('same d as current value returns false with no new history entry', () => {
    const current = String(g.getElement(pathId)!.properties.d);
    const depth = g.getHistory().undo;
    expect(g.setElementGeometry(pathId, { d: current })).toBe(false);
    expect(g.getHistory().undo).toBe(depth);
  });

  it('locked element returns false', () => {
    g.setElementLock(pathId, true);
    const depth = g.getHistory().undo;
    expect(g.setElementGeometry(pathId, { d: validD })).toBe(false);
    expect(g.getHistory().undo).toBe(depth);
    expect(g.getElement(pathId)!.properties.d).not.toBe(validD);
  });

  it('d on a rect (wrong type) returns false and leaves rect unchanged', () => {
    const rect = g.getElement(rectId)!;
    const snapshot = { ...rect.properties };
    const depth = g.getHistory().undo;
    expect(g.setElementGeometry(rectId, { d: validD })).toBe(false);
    expect(g.getElement(rectId)!.properties).toEqual(snapshot);
    expect(g.getHistory().undo).toBe(depth);
  });

  it('points on a path (wrong type) returns false', () => {
    const prevD = g.getElement(pathId)!.properties.d;
    const depth = g.getHistory().undo;
    expect(g.setElementGeometry(pathId, { points: validPoints })).toBe(false);
    expect(g.getElement(pathId)!.properties.d).toBe(prevD);
    expect(g.getElement(pathId)!.properties.points).toBeUndefined();
    expect(g.getHistory().undo).toBe(depth);
  });

  it('valid points on a polygon returns true, updates points, one history entry', () => {
    const before = g.getHistory().undo;
    const prevPoints = String(g.getElement(polygonId)!.properties.points);
    expect(g.setElementGeometry(polygonId, { points: validPoints })).toBe(true);
    expect(g.getElement(polygonId)!.properties.points).toBe(validPoints);
    expect(g.getHistory().undo).toBe(before + 1);
    g.undo();
    expect(g.getElement(polygonId)!.properties.points).toBe(prevPoints);
  });

  it('empty or unparseable points returns false, points and history unchanged', () => {
    const prevPoints = g.getElement(polygonId)!.properties.points;
    const depth = g.getHistory().undo;
    expect(g.setElementGeometry(polygonId, { points: '' })).toBe(false);
    expect(g.getElement(polygonId)!.properties.points).toBe(prevPoints);
    expect(g.getHistory().undo).toBe(depth);
    expect(g.setElementGeometry(polygonId, { points: 'abc' })).toBe(false);
    expect(g.getElement(polygonId)!.properties.points).toBe(prevPoints);
    expect(g.getHistory().undo).toBe(depth);
  });
});

describe('DocumentGraph — import SVG (valid / invalid)', () => {
  it('imports a valid SVG into editable elements', () => {
    const g = new DocumentGraph();
    const svg = `
      <svg width="200" height="150" xmlns="http://www.w3.org/2000/svg">
        <rect id="r1" x="10" y="10" width="40" height="30" fill="red" stroke="black" stroke-width="2"/>
        <circle id="c1" cx="100" cy="75" r="20" fill="blue"/>
        <line id="l1" x1="0" y1="0" x2="50" y2="50" stroke="green" stroke-width="3"/>
        <text id="t1" x="5" y="20" font-family="sans-serif" font-size="16">Hi</text>
      </svg>`;
    const doc = g.importSvg(svg);
    expect(doc.elements.length).toBeGreaterThanOrEqual(3);
    const rect = doc.elements.find((e) => e.id === 'r1');
    expect(rect?.type).toBe('rect');
    expect(rect?.properties.x).toBe(10);
    expect(rect?.properties.fill).toBe('red');
  });

  it('rejects invalid SVG with a clear message', () => {
    const g = new DocumentGraph();
    expect(() => g.importSvg('not svg at all')).toThrow(/Invalid SVG/);
    expect(() => g.importSvg('')).toThrow(/Invalid SVG/);
    expect(() => g.importSvg('<svg></svg>')).not.toThrow();
  });

  it('import replaces current document contents', () => {
    const g = new DocumentGraph();
    g.createDocument();
    g.addElement('rect');
    expect(g.getDocument().elements.length).toBe(1);
    g.importSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect id="a" x="1" y="1" width="2" height="2"/></svg>',
    );
    expect(g.getDocument().elements.length).toBe(1);
    expect(g.getElement('a')).toBeDefined();
  });

  // --- Ticket 020: transform baking, <g> recursion, default fill ---

  it('020: translate on path is baked into d (no transform property)', () => {
    const g = new DocumentGraph();
    const doc = g.importSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><path id="p" transform="translate(100 50)" d="M 0 0 H 50 V 50 Z"/></svg>',
    );
    const path = doc.elements.find((e) => e.id === 'p')!;
    expect(path.type).toBe('path');
    const b = getElementBounds(path);
    expect(b.left).toBeCloseTo(100, 5);
    expect(b.top).toBeCloseTo(50, 5);
    expect(String(path.properties.d)).toContain('100');
  });

  it('020: translate on polygon is baked into points', () => {
    const g = new DocumentGraph();
    const doc = g.importSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><polygon id="poly" transform="translate(5 7)" points="0,0 10,0 10,10"/></svg>',
    );
    const poly = doc.elements.find((e) => e.id === 'poly')!;
    expect(poly.type).toBe('polygon');
    const b = getElementBounds(poly);
    expect(b.left).toBeCloseTo(5, 5);
    expect(b.top).toBeCloseTo(7, 5);
    expect(b.right).toBeCloseTo(15, 5);
    expect(b.bottom).toBeCloseTo(17, 5);
  });

  it('020: children of <g> import with accumulated transform and parentId', () => {
    const g = new DocumentGraph();
    const doc = g.importSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><g id="grp" transform="translate(10 20)"><rect id="r" x="0" y="0" width="10" height="10"/></g></svg>',
    );
    const group = doc.elements.find((e) => e.id === 'grp');
    expect(group?.type).toBe('group');
    expect(group?.properties.x).toBeCloseTo(10, 5);
    expect(group?.properties.y).toBeCloseTo(20, 5);
    const rect = doc.elements.find((e) => e.id === 'r')!;
    expect(rect.parentId).toBe('grp');
    expect(rect.properties.x).toBeCloseTo(10, 5);
    expect(rect.properties.y).toBeCloseTo(20, 5);
  });

  it('020: nested <g> transforms accumulate', () => {
    const g = new DocumentGraph();
    const doc = g.importSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><g transform="translate(10 0)"><g transform="translate(5 0)"><rect id="r" x="0" y="0" width="1" height="1"/></g></g></svg>',
    );
    const rect = doc.elements.find((e) => e.id === 'r')!;
    expect(rect.properties.x).toBeCloseTo(15, 5);
  });

  it('020: element without fill imports with SVG default black fill', () => {
    const g = new DocumentGraph();
    const doc = g.importSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><path id="p" d="M 10 10 H 90 V 60 Z"/></svg>',
    );
    const path = doc.elements.find((e) => e.id === 'p')!;
    expect(path.properties.fill).toBe('#000000');
  });

  it('020: explicit fill="none" is preserved', () => {
    const g = new DocumentGraph();
    const doc = g.importSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><path id="p" fill="none" d="M 10 10 H 90 V 60 Z"/></svg>',
    );
    const path = doc.elements.find((e) => e.id === 'p')!;
    expect(path.properties.fill).toBe('none');
  });

  it('020: line does not get the default black fill', () => {
    const g = new DocumentGraph();
    const doc = g.importSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><line id="l" x1="0" y1="0" x2="10" y2="10"/></svg>',
    );
    const line = doc.elements.find((e) => e.id === 'l')!;
    expect(line.properties.fill).not.toBe('#000000');
    expect(line.properties.fill === undefined || line.properties.fill === 'none').toBe(true);
  });

  it('020: scale transform scales rect size and position about origin', () => {
    const g = new DocumentGraph();
    const doc = g.importSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect id="r" transform="scale(2)" x="10" y="10" width="50" height="20"/></svg>',
    );
    const rect = doc.elements.find((e) => e.id === 'r')!;
    expect(rect.properties.width).toBe(100);
    expect(rect.properties.height).toBe(40);
    expect(rect.properties.x).toBe(20);
    expect(rect.properties.y).toBe(20);
  });

  it('020: import → export → re-import preserves visual result', () => {
    const g = new DocumentGraph();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150">
      <path id="p" d="M 10 10 H 90 V 60 Z"/>
      <rect id="r" transform="translate(30 40)" x="0" y="0" width="20" height="10"/>
    </svg>`;
    const original = g.importSvg(svg);
    expect(original.elements.length).toBe(2);

    const exported = new SvgExporter(g).serialize();
    const g2 = new DocumentGraph();
    const reimported = g2.importSvg(exported);

    // Exporter emits an extra full-canvas white background rect (+1 element).
    expect(reimported.elements.length).toBe(original.elements.length + 1);
    expect(reimported.elements.find((e) => e.id === 'p')).toBeDefined();
    expect(reimported.elements.find((e) => e.id === 'r')).toBeDefined();

    const p1 = original.elements.find((e) => e.id === 'p')!;
    const p2 = reimported.elements.find((e) => e.id === 'p')!;
    const d2 = String(p2.properties.d);
    expect(pathBounds(d2)).not.toBeNull();
    const b1 = getElementBounds(p1);
    const b2 = getElementBounds(p2);
    expect(Math.abs(b2.left - b1.left)).toBeLessThan(0.01);
    expect(Math.abs(b2.top - b1.top)).toBeLessThan(0.01);
    expect(Math.abs(b2.right - b1.right)).toBeLessThan(0.01);
    expect(Math.abs(b2.bottom - b1.bottom)).toBeLessThan(0.01);

    const r1 = original.elements.find((e) => e.id === 'r')!;
    const r2 = reimported.elements.find((e) => e.id === 'r')!;
    expect(r2.properties.x).toBeCloseTo(r1.properties.x ?? 0, 5);
    expect(r2.properties.y).toBeCloseTo(r1.properties.y ?? 0, 5);
  });

  it('020: rotate on path applies translation only (documented limitation)', () => {
    const g = new DocumentGraph();
    const doc = g.importSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><path id="p" transform="translate(10 10) rotate(45)" d="M 0 0 H 10 V 10 Z"/></svg>',
    );
    const path = doc.elements.find((e) => e.id === 'p')!;
    const b = getElementBounds(path);
    // Only the translation component is baked into d (documented limitation).
    expect(b.left).toBeCloseTo(10, 5);
    expect(b.top).toBeCloseTo(10, 5);
    expect(b.width).toBeCloseTo(10, 5);
    expect(b.height).toBeCloseTo(10, 5);
  });
});

describe('DocumentGraph — export serialization shape', () => {
  it('serializes document to SVG string with elements', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const el = g.addElement('rect');
    g.setElementPosition(el.id, 10, 10);
    // SvgExporter serialization is tested via exporter; here just confirm document serializable.
    const doc = g.getDocument();
    expect(doc.elements.length).toBe(1);
    expect(doc.elements[0].type).toBe('rect');
  });
});

/* ------------------------------------------------------------------ */
/* Phase 4 — insertElements / insertSvg (library → document)           */
/* ------------------------------------------------------------------ */

describe('insertElements / insertSvg (Phase 4)', () => {
  it('insertElements assigns FRESH ids and preserves types/properties, returning ids in order', () => {
    const g = new DocumentGraph();
    g.createDocument();

    const first = createElement('rect', 'src-rect');
    first.properties.x = 10;
    first.properties.y = 20;
    first.properties.fill = '#ff0000';
    const second = createElement('text', 'src-text');
    second.properties.content = 'Layer label';

    const ids = g.insertElements([first, second]);

    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe('src-rect');
    expect(ids[1]).not.toBe('src-text');
    expect(ids[0]).not.toBe(ids[1]);
    // Returned ids are the document's, in insertion order.
    expect(ids).toEqual(g.getDocument().elements.map((e) => e.id));

    const storedFirst = g.getElement(ids[0])!;
    expect(storedFirst.id).toBe(ids[0]);
    expect(storedFirst.type).toBe('rect');
    expect(storedFirst.properties).toEqual(first.properties);
    expect(storedFirst.visible).toBe(first.visible);
    expect(storedFirst.locked).toBe(first.locked);

    const storedSecond = g.getElement(ids[1])!;
    expect(storedSecond.type).toBe('text');
    expect(storedSecond.properties).toEqual(second.properties);
  });

  it('insertElements neither mutates the input nor shares references with the document', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const source = createElement('path', 'src-path');
    const inputBefore = JSON.stringify(source);

    const [id] = g.insertElements([source]);

    // The caller's object is untouched.
    expect(JSON.stringify(source)).toBe(inputBefore);

    // Mutating the caller's element after insert leaves the document unchanged.
    const docBefore = JSON.stringify(g.getDocument());
    source.properties.d = 'M 0 0 L 999 999';
    source.properties.fill = '#00ff00';
    source.zIndex = 99;
    expect(JSON.stringify(g.getDocument())).toBe(docBefore);
    expect(g.getElement(id)!.properties.fill).not.toBe('#00ff00');
    expect(g.getElement(id)!.zIndex).not.toBe(99);
  });

  it('insertElements remaps parentId through the new ids and clears parents outside the set', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const group = createElement('group', 'grp');
    const child = createElement('rect', 'child');
    child.parentId = 'grp';

    const [newGroupId, newChildId] = g.insertElements([group, child]);

    expect(newGroupId).not.toBe('grp');
    expect(g.getElement(newChildId)!.parentId).toBe(newGroupId);

    // A parent outside the inserted set clears to undefined.
    const orphan = createElement('ellipse', 'orphan');
    orphan.parentId = 'does-not-exist';
    const [orphanId] = g.insertElements([orphan]);
    expect(g.getElement(orphanId)!.parentId).toBeUndefined();
  });

  it('insertElements stacks inserted z above every existing element, preserving input order', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const a = g.addElement('rect'); // z 0
    const b = g.addElement('rect'); // z 1

    const ids = g.insertElements([
      createElement('ellipse', 'z-first'),
      createElement('text', 'z-second'),
    ]);

    expect(g.getElement(ids[0])!.zIndex).toBe(2);
    expect(g.getElement(ids[1])!.zIndex).toBe(3);
    // Existing elements untouched.
    expect(g.getElement(a.id)!.zIndex).toBe(0);
    expect(g.getElement(b.id)!.zIndex).toBe(1);

    // Empty document: insertion starts at 0.
    const blank = new DocumentGraph();
    blank.createDocument();
    const blankIds = blank.insertElements([
      createElement('rect', 'b1'),
      createElement('rect', 'b2'),
    ]);
    expect(blank.getElement(blankIds[0])!.zIndex).toBe(0);
    expect(blank.getElement(blankIds[1])!.zIndex).toBe(1);
  });

  it('insertElements pushes ONE history entry; a single undo restores the pre-insert document', () => {
    const g = new DocumentGraph();
    g.createDocument();
    g.addElement('rect');
    const beforeIds = g.getDocument().elements.map((e) => e.id);
    const beforeDepth = g.getHistory().undo;

    const ids = g.insertElements([createElement('path', 'p1'), createElement('ellipse', 'e1')]);

    expect(g.getHistory().undo).toBe(beforeDepth + 1);
    expect(g.getDocument().elements.length).toBe(beforeIds.length + 2);

    g.undo();
    expect(g.getDocument().elements.map((e) => e.id)).toEqual(beforeIds);

    g.redo();
    expect(g.getDocument().elements.map((e) => e.id)).toEqual([...beforeIds, ...ids]);
  });

  it('insertElements gives every animation a FRESH id, keeping everything else deep-equal', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const source = createElement('rect', 'anim-src');
    source.animations = [
      {
        id: 'anim_old',
        type: 'opacity',
        from: 0.25,
        to: 1,
        timing: { durationMs: 500, delayMs: 100, repeat: 2, easing: 'ease-in-out' },
      },
    ];
    const original = source.animations[0];

    const [id] = g.insertElements([source]);

    const insertedAnimations = g.getElement(id)!.animations ?? [];
    expect(insertedAnimations).toHaveLength(1);
    const inserted = insertedAnimations[0];
    expect(inserted.id).not.toBe('anim_old');
    expect(inserted.id).not.toBe(original.id);
    // Everything except the id is byte-for-byte identical.
    expect(inserted).toEqual({ ...original, id: inserted.id });
  });

  it('empty input returns [] with NO history entry and NO change event', () => {
    const g = new DocumentGraph();
    g.createDocument();
    g.addElement('rect');
    const beforeDepth = g.getHistory().undo;
    let changes = 0;
    const listener = (): void => {
      changes += 1;
    };
    g.addEventListener('change', listener);

    expect(g.insertElements([])).toEqual([]);
    expect(g.getHistory().undo).toBe(beforeDepth);
    expect(changes).toBe(0);

    g.removeEventListener('change', listener);
  });

  it('insertSvg parses SVG markup and adds its elements WITHOUT replacing the document', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const existing = g.addElement('rect');

    const ids = g.insertSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect x="10" y="10" width="20" height="20" fill="#ff0000"/></svg>',
    );

    expect(ids).toHaveLength(1);
    const rect = g.getElement(ids[0])!;
    expect(rect.type).toBe('rect');
    expect(rect.properties.x).toBe(10);
    expect(rect.properties.y).toBe(10);
    expect(rect.properties.width).toBe(20);
    expect(rect.properties.height).toBe(20);
    expect(rect.properties.fill).toBe('#ff0000');
    // Not a replace: the pre-existing element survives alongside the insert.
    expect(g.getElement(existing.id)).toBeDefined();
    expect(g.getDocument().elements.length).toBe(2);
  });

  it('insertSvg rejects invalid SVG with the same Invalid SVG error as importSvg', () => {
    const g = new DocumentGraph();
    expect(() => g.insertSvg('<svg')).toThrow(/^Invalid SVG/);
    expect(() => g.insertSvg('not svg')).toThrow(/^Invalid SVG/);
    // Document untouched by the failed inserts.
    expect(g.getDocument().elements).toEqual([]);
  });

  it('insertSvg of the SAME svg twice yields different ids (no collision)', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect x="10" y="10" width="20" height="20" fill="#ff0000"/></svg>';

    const first = g.insertSvg(svg);
    const second = g.insertSvg(svg);

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(second[0]).not.toBe(first[0]);
    expect(g.getDocument().elements.length).toBe(2);
  });
});

describe('DocumentGraph — setElementName (renombre, plan capas/nombres T-L1)', () => {
  let g: DocumentGraph;
  let id: string;
  beforeEach(() => {
    g = new DocumentGraph();
    g.createDocument();
    id = g.addElement('rect').id;
  });

  // Control characters built by code point so the source stays ASCII.
  const BEL = String.fromCharCode(7);
  const LF = String.fromCharCode(10);

  it('renames an element, trimming the raw input', () => {
    expect(g.setElementName(id, '  Cuadrado azul  ')).toBe(true);
    expect(g.getElement(id)!.name).toBe('Cuadrado azul');
  });

  it('a blank name clears the stored field (deleted, not empty string)', () => {
    g.setElementName(id, 'temporal');
    expect(g.getElement(id)!.name).toBe('temporal');
    expect(g.setElementName(id, '   ')).toBe(true);
    expect('name' in g.getElement(id)!).toBe(false);
  });

  it('rejects a name over 64 chars: no mutation, no undo entry', () => {
    const undoBefore = g.getHistory().undo;
    expect(g.setElementName(id, 'x'.repeat(65))).toBe(false);
    expect('name' in g.getElement(id)!).toBe(false);
    expect(g.getHistory().undo).toBe(undoBefore);
  });

  it('rejects control characters (no mutation, no undo entry)', () => {
    const undoBefore = g.getHistory().undo;
    expect(g.setElementName(id, 'linea' + LF + 'salto')).toBe(false);
    expect(g.setElementName(id, 'bel' + BEL)).toBe(false);
    expect('name' in g.getElement(id)!).toBe(false);
    expect(g.getHistory().undo).toBe(undoBefore);
  });

  it('returns false for an unknown id', () => {
    expect(g.setElementName('nope', 'algo')).toBe(false);
  });

  it('refuses to rename a locked element (restyleElement convention)', () => {
    g.setElementLock(id, true);
    expect(g.setElementName(id, 'secreto')).toBe(false);
    expect('name' in g.getElement(id)!).toBe(false);
  });

  it('one undo per rename: undo walks back to the previous name, then to unnamed', () => {
    g.setElementName(id, 'antes');
    const undoBefore = g.getHistory().undo;
    g.setElementName(id, 'despues');
    expect(g.getHistory().undo).toBe(undoBefore + 1);
    g.undo();
    expect(g.getElement(id)!.name).toBe('antes');
    g.undo();
    expect('name' in g.getElement(id)!).toBe(false);
  });

  it('clearing an already-unnamed element is a valid no-op (no undo entry)', () => {
    const undoBefore = g.getHistory().undo;
    expect(g.setElementName(id, '')).toBe(true);
    expect('name' in g.getElement(id)!).toBe(false);
    expect(g.getHistory().undo).toBe(undoBefore);
  });

  it('retrocompat: a save without `name` loads byte-identically and can be renamed', () => {
    // Shape of a pre-plan localStorage save: no `name` field anywhere.
    const legacyJson = JSON.stringify({
      id: 'doc_legacy',
      width: 800,
      height: 600,
      elements: [
        {
          id: 'legacy-rect',
          type: 'rect',
          visible: true,
          locked: false,
          zIndex: 0,
          properties: { x: 1, y: 2, width: 3, height: 4 },
        },
      ],
      referenceImages: [],
      metadata: { title: 'Legacy', created: 1, modified: 2 },
    });
    const g2 = new DocumentGraph(JSON.parse(legacyJson) as Document);
    const el = g2.getElement('legacy-rect')!;
    expect('name' in el).toBe(false);
    expect(JSON.stringify(g2.getDocument())).toBe(legacyJson); // loads identical
    expect(g2.setElementName('legacy-rect', 'renombrado')).toBe(true);
    expect(g2.getElement('legacy-rect')!.name).toBe('renombrado');
  });

  it('the name survives a save/load round trip (localStorage shape)', () => {
    g.setElementName(id, 'persistido');
    const reloaded = JSON.parse(JSON.stringify(g.getDocument())) as Document;
    const g2 = new DocumentGraph(reloaded);
    expect(g2.getElement(id)!.name).toBe('persistido');
  });
});
