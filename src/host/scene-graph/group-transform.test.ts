/**
 * src/host/scene-graph/group-transform.test.ts — ticket 052 D1: group
 * mutations propagate to their descendants. The model is flat (children keep
 * absolute geometry, the `<g>` renders empty), so each group operation must
 * translate/scale/rotate the descendants itself — inside the SAME
 * `snapshotAndApply`, i.e. exactly ONE undo step.
 *
 * Strict TypeScript. No `any`.
 */

import { describe, it, expect } from 'vitest';
import { DocumentGraph } from './graph.js';
import { getElementBounds } from './transform.js';
import type { BoundingBox } from './transform.js';
import type { ElementProperties } from '../../shared/model.js';

interface Fixture {
  g: DocumentGraph;
  groupId: string;
  rectId: string;
  ellipseId: string;
  lineId: string;
  pathId: string;
  polygonId: string;
  textId: string;
  imageId: string;
  nestedId: string;
  nestedRectId: string;
  /** Every descendant of the outer group: all leaf types + the nested group. */
  descendantIds: string[];
  /** Two standalone rects OUTSIDE the group (align/distribute partners). */
  outerRectIds: string[];
}

/**
 * Group of every element type (plus a nested group), all children absolute.
 * Outer group bounds: (0,0) 165×140, center (82.5, 70).
 */
function makeFixture(): Fixture {
  const g = new DocumentGraph();
  g.createDocument();

  const rect = g.addElement('rect');
  g.restyleElement(rect.id, { x: 10, y: 10, width: 50, height: 30 });
  const ellipse = g.addElement('ellipse');
  g.restyleElement(ellipse.id, { cx: 100, cy: 40, rx: 20, ry: 10 });
  const line = g.addElement('line');
  g.restyleElement(line.id, { x1: 5, y1: 90, x2: 55, y2: 140 });
  const path = g.addElement('path');
  g.restyleElement(path.id, { d: 'M 0 0 L 20 10' });
  const polygon = g.addElement('polygon');
  g.restyleElement(polygon.id, { points: '0,0 30,0 30,20' });
  const text = g.addElement('text');
  g.restyleElement(text.id, { x: 20, y: 80, 'font-size': 24, content: 'Hi' });
  const image = g.addElement('image');
  g.restyleElement(image.id, {
    x: 5,
    y: 5,
    width: 40,
    height: 40,
    src: 'data:image/png;base64,AAAA',
  });
  const nestedRect = g.addElement('rect');
  g.restyleElement(nestedRect.id, { x: 155, y: 15, width: 10, height: 10 });
  const nestedId = g.groupElements([nestedRect.id])!;

  const groupId = g.groupElements([
    rect.id,
    ellipse.id,
    line.id,
    path.id,
    polygon.id,
    text.id,
    image.id,
    nestedId,
  ])!;

  const outerA = g.addElement('rect');
  g.restyleElement(outerA.id, { x: -50, y: 200, width: 100, height: 60 });
  const outerB = g.addElement('rect');
  g.restyleElement(outerB.id, { x: 600, y: 300, width: 100, height: 60 });

  return {
    g,
    groupId,
    rectId: rect.id,
    ellipseId: ellipse.id,
    lineId: line.id,
    pathId: path.id,
    polygonId: polygon.id,
    textId: text.id,
    imageId: image.id,
    nestedId,
    nestedRectId: nestedRect.id,
    descendantIds: [
      rect.id,
      ellipse.id,
      line.id,
      path.id,
      polygon.id,
      text.id,
      image.id,
      nestedId,
      nestedRect.id,
    ],
    outerRectIds: [outerA.id, outerB.id],
  };
}

function boundsOf(g: DocumentGraph, id: string): BoundingBox {
  return getElementBounds(g.getElement(id)!);
}

function propsOf(g: DocumentGraph, id: string): ElementProperties {
  return g.getElement(id)!.properties;
}

function snapshotBounds(g: DocumentGraph, ids: readonly string[]): Map<string, BoundingBox> {
  return new Map(ids.map((id) => [id, boundsOf(g, id)]));
}

/** Assert `b` is `before` translated by (dx, dy) with the size untouched. */
function expectMoved(b: BoundingBox, before: BoundingBox, dx: number, dy: number): void {
  expect(b.left).toBeCloseTo(before.left + dx, 9);
  expect(b.top).toBeCloseTo(before.top + dy, 9);
  expect(b.width).toBeCloseTo(before.width, 9);
  expect(b.height).toBeCloseTo(before.height, 9);
}

/** Rotate a point around a pivot (degrees, clockwise in SVG space). */
function rotatePoint(
  p: { x: number; y: number },
  cx: number,
  cy: number,
  degrees: number,
): { x: number; y: number } {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = p.x - cx;
  const dy = p.y - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

describe('group-transform — moveElement propagates to every descendant', () => {
  it('translates all types + the nested group by (dx, dy); the box keeps its size', () => {
    const f = makeFixture();
    const before = snapshotBounds(f.g, f.descendantIds);
    const groupBefore = boundsOf(f.g, f.groupId);

    expect(f.g.moveElement(f.groupId, 50, 30)).toBe(true);

    for (const id of f.descendantIds) {
      expectMoved(boundsOf(f.g, id), before.get(id)!, 50, 30);
    }
    expectMoved(boundsOf(f.g, f.groupId), groupBefore, 50, 30);

    // Spot-check concrete per-type properties.
    expect(propsOf(f.g, f.rectId).x).toBe(60);
    expect(propsOf(f.g, f.ellipseId).cx).toBe(150);
    expect(propsOf(f.g, f.lineId).x2).toBe(105);
    expect(propsOf(f.g, f.textId).x).toBe(70);
    expect(propsOf(f.g, f.imageId).x).toBe(55);
    expect(propsOf(f.g, f.nestedId).x).toBe(205);
    expect(propsOf(f.g, f.nestedRectId).x).toBe(205);
  });

  it('propagation ignores the children locked flag (the GROUP lock gates the op)', () => {
    const f = makeFixture();
    f.g.setElementLock(f.rectId, true);
    const before = boundsOf(f.g, f.rectId);

    expect(f.g.moveElement(f.groupId, 10, 10)).toBe(true);
    expectMoved(boundsOf(f.g, f.rectId), before, 10, 10);

    f.g.setElementLock(f.groupId, true);
    expect(f.g.moveElement(f.groupId, 10, 10)).toBe(false);
  });

  it('setElementPosition translates the descendants by the box delta', () => {
    const f = makeFixture();
    const before = snapshotBounds(f.g, f.descendantIds);
    const groupBefore = boundsOf(f.g, f.groupId);

    expect(f.g.setElementPosition(f.groupId, 300, 200)).toBe(true);

    const dx = 300 - groupBefore.left;
    const dy = 200 - groupBefore.top;
    expect(dx).toBe(300);
    expect(dy).toBe(200);
    for (const id of f.descendantIds) {
      expectMoved(boundsOf(f.g, id), before.get(id)!, dx, dy);
    }
    const groupAfter = boundsOf(f.g, f.groupId);
    expect(groupAfter.left).toBe(300);
    expect(groupAfter.top).toBe(200);
    expect(groupAfter.width).toBe(groupBefore.width);
    expect(groupAfter.height).toBe(groupBefore.height);
  });
});

describe('group-transform — resizeElement / scaleElement propagate', () => {
  it('resizeElement scales the descendants around the current top-left; the box is the requested size', () => {
    const f = makeFixture();
    const before = snapshotBounds(f.g, f.descendantIds);
    const box = boundsOf(f.g, f.groupId);
    const w = box.width * 2;
    const h = box.height * 2;

    expect(f.g.resizeElement(f.groupId, w, h)).toBe(true);

    const groupAfter = boundsOf(f.g, f.groupId);
    expect(groupAfter.width).toBe(w);
    expect(groupAfter.height).toBe(h);
    expect(groupAfter.left).toBe(box.left);
    expect(groupAfter.top).toBe(box.top);

    for (const id of f.descendantIds) {
      const b0 = before.get(id)!;
      const b = boundsOf(f.g, id);
      expect(b.left, id).toBeCloseTo(box.left + (b0.left - box.left) * 2, 9);
      expect(b.top, id).toBeCloseTo(box.top + (b0.top - box.top) * 2, 9);
      expect(b.width, id).toBeCloseTo(b0.width * 2, 9);
      expect(b.height, id).toBeCloseTo(b0.height * 2, 9);
    }
    // Uniform scale ⇒ the text font-size scales exactly.
    expect(propsOf(f.g, f.textId)['font-size']).toBe(48);
    expect(propsOf(f.g, f.nestedRectId).width).toBe(20);
  });

  it('scaleElement scales the group box AND the descendants around (ox, oy)', () => {
    const f = makeFixture();
    const before = snapshotBounds(f.g, f.descendantIds);
    const box = boundsOf(f.g, f.groupId);
    const sx = 2;
    const sy = 3;
    const ox = 5;
    const oy = 5;

    expect(f.g.scaleElement(f.groupId, sx, sy, ox, oy)).toBe(true);

    // The box itself scales too (today scaleElement is a no-op for groups).
    const groupProps = propsOf(f.g, f.groupId);
    expect(groupProps.x).toBeCloseTo(ox + (box.left - ox) * sx, 9);
    expect(groupProps.y).toBeCloseTo(oy + (box.top - oy) * sy, 9);
    expect(groupProps.width).toBeCloseTo(box.width * sx, 9);
    expect(groupProps.height).toBeCloseTo(box.height * sy, 9);

    for (const id of f.descendantIds) {
      if (id === f.textId) continue; // font-size uses min(sx, sy) — asserted below
      const b0 = before.get(id)!;
      const b = boundsOf(f.g, id);
      expect(b.left, id).toBeCloseTo(ox + (b0.left - ox) * sx, 9);
      expect(b.top, id).toBeCloseTo(oy + (b0.top - oy) * sy, 9);
      expect(b.width, id).toBeCloseTo(b0.width * sx, 9);
      expect(b.height, id).toBeCloseTo(b0.height * sy, 9);
    }

    // Text: x/y scale around the origin, font-size by min(sx, sy).
    const text = propsOf(f.g, f.textId);
    expect(text.x).toBeCloseTo(ox + (20 - ox) * sx, 9);
    expect(text.y).toBeCloseTo(oy + (80 - oy) * sy, 9);
    expect(text['font-size']).toBe(24 * Math.min(sx, sy));
  });
});

describe('group-transform — rotateElement propagates to the leaves', () => {
  it('rotates every leaf center around the group center and adds delta to its rotation', () => {
    const f = makeFixture();
    const groupBox = boundsOf(f.g, f.groupId);
    const leafIds = f.descendantIds.filter((id) => id !== f.nestedId);
    const before = snapshotBounds(f.g, leafIds);
    const nestedBefore = boundsOf(f.g, f.nestedId);

    expect(f.g.rotateElement(f.groupId, 45)).toBe(true);

    expect(propsOf(f.g, f.groupId).rotation).toBe(45);
    const groupBoxAfter = boundsOf(f.g, f.groupId);
    expect(groupBoxAfter.left).toBe(groupBox.left);
    expect(groupBoxAfter.top).toBe(groupBox.top);
    expect(groupBoxAfter.width).toBe(groupBox.width);
    expect(groupBoxAfter.height).toBe(groupBox.height);

    for (const id of leafIds) {
      const b0 = before.get(id)!;
      const expected = rotatePoint(
        { x: b0.centerX, y: b0.centerY },
        groupBox.centerX,
        groupBox.centerY,
        45,
      );
      const b = boundsOf(f.g, id);
      // path/polygon round their serialized coordinates to 4 decimals.
      const digits = id === f.pathId || id === f.polygonId ? 4 : 9;
      expect(b.centerX, id).toBeCloseTo(expected.x, digits);
      expect(b.centerY, id).toBeCloseTo(expected.y, digits);
      expect(propsOf(f.g, id).rotation ?? 0, id).toBe(45);
    }

    // Intermediate group nodes stay empty: no rotation, box untouched.
    expect(propsOf(f.g, f.nestedId).rotation).toBeUndefined();
    const nestedAfter = boundsOf(f.g, f.nestedId);
    expect(nestedAfter.left).toBe(nestedBefore.left);
    expect(nestedAfter.top).toBe(nestedBefore.top);
    expect(nestedAfter.width).toBe(nestedBefore.width);
    expect(nestedAfter.height).toBe(nestedBefore.height);
  });

  it('repeating the same angle is a no-op; a new angle accumulates on top', () => {
    const f = makeFixture();
    expect(f.g.rotateElement(f.groupId, 45)).toBe(true);

    const snapshot = JSON.stringify(f.g.getDocument().elements);
    const undoBefore = f.g.getHistory().undo;
    expect(f.g.rotateElement(f.groupId, 45)).toBe(true);
    expect(JSON.stringify(f.g.getDocument().elements)).toBe(snapshot);
    expect(f.g.getHistory().undo).toBe(undoBefore); // no-op ⇒ no history entry

    // 90 after 45 ⇒ delta 45 more, rotations end at 90.
    const rectBefore = boundsOf(f.g, f.rectId);
    expect(f.g.rotateElement(f.groupId, 90)).toBe(true);
    expect(propsOf(f.g, f.rectId).rotation).toBe(90);
    const groupBox = boundsOf(f.g, f.groupId);
    const expected = rotatePoint(
      { x: rectBefore.centerX, y: rectBefore.centerY },
      groupBox.centerX,
      groupBox.centerY,
      45,
    );
    const rectAfter = boundsOf(f.g, f.rectId);
    expect(rectAfter.centerX).toBeCloseTo(expected.x, 9);
    expect(rectAfter.centerY).toBeCloseTo(expected.y, 9);
  });
});

describe('group-transform — alignElements / distributeElements propagate', () => {
  it('alignElements moves the group box AND every descendant by the same shift', () => {
    const f = makeFixture();
    const before = snapshotBounds(f.g, f.descendantIds);
    const groupBefore = boundsOf(f.g, f.groupId);

    expect(f.g.alignElements([f.groupId, ...f.outerRectIds], 'right')).toBe(true);

    const groupAfter = boundsOf(f.g, f.groupId);
    const shift = groupAfter.right - groupBefore.right;
    expect(shift).toBeGreaterThan(0); // outerB (right 700) pulls the group
    for (const id of f.descendantIds) {
      expectMoved(boundsOf(f.g, id), before.get(id)!, shift, 0);
    }
    expect(groupAfter.right).toBeCloseTo(700, 9);
  });

  it('alignElements: a selected child of a selected group travels WITH it (no double move)', () => {
    const f = makeFixture();
    const rectBefore = boundsOf(f.g, f.rectId);
    const groupBefore = boundsOf(f.g, f.groupId);

    expect(f.g.alignElements([f.groupId, f.rectId, ...f.outerRectIds], 'right')).toBe(true);

    const groupAfter = boundsOf(f.g, f.groupId);
    const shift = groupAfter.right - groupBefore.right;
    expect(shift).toBeGreaterThan(0);
    // Exactly the ancestor's shift — NOT its own (which would reach 700).
    const rectAfter = boundsOf(f.g, f.rectId);
    expect(rectAfter.left).toBeCloseTo(rectBefore.left + shift, 9);
    expect(rectAfter.right).toBeCloseTo(rectBefore.right + shift, 9);
    expect(rectAfter.right).not.toBeCloseTo(700, 6);
  });

  it('distributeElements moves the group descendants with the group', () => {
    const f = makeFixture();
    const before = snapshotBounds(f.g, f.descendantIds);
    const groupBefore = boundsOf(f.g, f.groupId);

    expect(f.g.distributeElements([f.groupId, ...f.outerRectIds], 'horizontal')).toBe(true);

    const groupAfter = boundsOf(f.g, f.groupId);
    const shift = groupAfter.centerX - groupBefore.centerX;
    expect(shift).toBeGreaterThan(0); // group sits between the two outer rects
    for (const id of f.descendantIds) {
      expectMoved(boundsOf(f.g, id), before.get(id)!, shift, 0);
    }
  });

  it('distributeElements: a selected child of a selected group travels WITH it (no double move)', () => {
    const f = makeFixture();
    const rectBefore = boundsOf(f.g, f.rectId);
    const groupBefore = boundsOf(f.g, f.groupId);

    expect(f.g.distributeElements([f.groupId, f.rectId, ...f.outerRectIds], 'horizontal')).toBe(
      true,
    );

    const groupAfter = boundsOf(f.g, f.groupId);
    const groupShift = groupAfter.centerX - groupBefore.centerX;
    expect(groupShift).toBeGreaterThan(0);
    // The child's OWN shift differs from the group's — it must take only the
    // ancestor's, otherwise it detaches (or moves twice).
    const rectAfter = boundsOf(f.g, f.rectId);
    expect(rectAfter.centerX).toBeCloseTo(rectBefore.centerX + groupShift, 9);
    expect(rectAfter.left).toBeCloseTo(rectBefore.left + groupShift, 9);
  });
});

describe('group-transform — restyleElement propagates box/rotation keys', () => {
  it('x/width on the group derives delta + scale and propagates to the descendants', () => {
    const f = makeFixture();
    const before = snapshotBounds(f.g, f.descendantIds);
    const box = boundsOf(f.g, f.groupId);
    const newX = box.left + 25;
    const newW = box.width * 2;

    expect(f.g.restyleElement(f.groupId, { x: newX, width: newW })).toBe(true);

    const groupProps = propsOf(f.g, f.groupId);
    expect(groupProps.x).toBe(newX);
    expect(groupProps.width).toBe(newW);
    expect(groupProps.y).toBe(box.top); // untouched keys stay put
    expect(groupProps.height).toBe(box.height);

    for (const id of f.descendantIds) {
      const b0 = before.get(id)!;
      const b = boundsOf(f.g, id);
      if (id === f.textId) {
        // Non-uniform (sx=2, sy=1): x follows the box, font-size keeps min=1.
        expect(b.left, id).toBeCloseTo(newX + (b0.left - box.left) * 2, 9);
        expect(b.top, id).toBeCloseTo(b0.top, 9);
        expect(propsOf(f.g, id)['font-size']).toBe(24);
        continue;
      }
      expect(b.left, id).toBeCloseTo(newX + (b0.left - box.left) * 2, 9);
      expect(b.top, id).toBeCloseTo(b0.top, 9);
      expect(b.width, id).toBeCloseTo(b0.width * 2, 9);
      expect(b.height, id).toBeCloseTo(b0.height, 9);
    }
  });

  it('a restyle without box/rotation keys leaves the descendants untouched', () => {
    const f = makeFixture();
    const before = JSON.stringify(f.descendantIds.map((id) => f.g.getElement(id)!.properties));

    expect(f.g.restyleElement(f.groupId, { fill: '#ff0000', opacity: 0.5 })).toBe(true);

    expect(JSON.stringify(f.descendantIds.map((id) => f.g.getElement(id)!.properties))).toBe(
      before,
    );
    expect(propsOf(f.g, f.groupId).fill).toBe('#ff0000');
  });
});

describe('group-transform — each propagation is ONE undo step', () => {
  const ops: Array<readonly [string, (f: Fixture) => void]> = [
    ['moveElement', (f) => void f.g.moveElement(f.groupId, 50, 30)],
    ['setElementPosition', (f) => void f.g.setElementPosition(f.groupId, 300, 200)],
    [
      'resizeElement',
      (f) => {
        const b = boundsOf(f.g, f.groupId);
        void f.g.resizeElement(f.groupId, b.width * 2, b.height * 2);
      },
    ],
    ['scaleElement', (f) => void f.g.scaleElement(f.groupId, 2, 3, 5, 5)],
    ['rotateElement', (f) => void f.g.rotateElement(f.groupId, 45)],
    ['alignElements', (f) => void f.g.alignElements([f.groupId, ...f.outerRectIds], 'right')],
    [
      'distributeElements',
      (f) => void f.g.distributeElements([f.groupId, ...f.outerRectIds], 'horizontal'),
    ],
    ['restyleElement', (f) => void f.g.restyleElement(f.groupId, { x: 40, width: 300 })],
  ];

  for (const [name, run] of ops) {
    it(`${name}: pushes exactly one entry; one undo restores group AND children`, () => {
      const f = makeFixture();
      const before = JSON.stringify(f.g.getDocument().elements);
      const undoBefore = f.g.getHistory().undo;

      run(f);

      expect(f.g.getHistory().undo).toBe(undoBefore + 1);
      f.g.undo();
      expect(JSON.stringify(f.g.getDocument().elements)).toBe(before);
    });
  }
});
