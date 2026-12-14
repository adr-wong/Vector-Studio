/**
 * src/shared/geometry/path-ops.test.ts — ticket 050 hito A2:
 * the pure editing operations over `PathModel`. Geometric identity is checked
 * by sampling with a local evaluator (lerp / de Casteljau for the curves, the
 * parametric ellipse equation for arcs, tol 1e-6); plus the reconnection
 * rules on delete, the corner/smooth/symmetric conversion, the `null` gates,
 * input purity (deep compare against a copy) and the pre-commit gate
 * `serializePathModel` → `validatePathData` on every result.
 */

import { describe, it, expect } from 'vitest';
import {
  breakTangent,
  convertNode,
  deleteNode,
  insertNodeAtT,
  insertNodeOnSegment,
  realignTangent,
  reversePath,
  setClosed,
} from './path-ops.js';
import {
  parsePathModel,
  serializePathModel,
  type ArcSeg,
  type PathModel,
  type PathNode,
  type PathSeg,
} from './path-model.js';
import { arcToCenter, validatePathData } from './path-data.js';
import type { Point } from './points.js';

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

const TOL = 1e-6;
const SAMPLES = 8; // samples per segment (t = 0, 1/8, ..., 1)

/** Open path whose middle node is a genuine corner (handles off the tangent). */
const CORNER_PATH = 'M 0 0 C 10 20 30 40 50 0 C 70 20 90 -20 100 0';

function parseOrThrow(d: string): PathModel {
  const model = parsePathModel(d);
  if (!model) throw new Error(`parsePathModel("${d}") returned null`);
  return model;
}

/** Unwrap an operation result, failing the test when it was rejected. */
function expectModel(result: PathModel | null, label: string): PathModel {
  if (!result) throw new Error(`${label}: expected a model, got null`);
  return result;
}

/** The pre-commit gate every serialized result must pass. */
function expectValid(model: PathModel): void {
  const d = serializePathModel(model);
  expect(validatePathData(d).ok, `validatePathData("${d}")`).toBe(true);
}

function clonePoint(p: Point): Point {
  return { x: p.x, y: p.y };
}

function cloneSeg(seg: PathSeg): PathSeg {
  switch (seg.kind) {
    case 'line':
      return { kind: 'line' };
    case 'cubic':
      return { kind: 'cubic', c1: clonePoint(seg.c1), c2: clonePoint(seg.c2) };
    case 'arc':
      return {
        kind: 'arc',
        rx: seg.rx,
        ry: seg.ry,
        rotation: seg.rotation,
        largeArc: seg.largeArc,
        sweep: seg.sweep,
      };
  }
}

/** Independent deep copy, to detect any mutation of the input model. */
function cloneModel(model: PathModel): PathModel {
  return {
    nodes: model.nodes.map((n: PathNode) => ({
      anchor: clonePoint(n.anchor),
      inHandle: clonePoint(n.inHandle),
      outHandle: clonePoint(n.outHandle),
      type: n.type,
    })),
    segments: model.segments.map(cloneSeg),
    closed: model.closed,
  };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function lerp(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** De Casteljau evaluation: 2 points = lerp (line), 4 = cubic. */
function casteljau(points: readonly Point[], t: number): Point {
  let layer: Point[] = points.map((p) => ({ x: p.x, y: p.y }));
  while (layer.length > 1) {
    const next: Point[] = [];
    for (let i = 0; i + 1 < layer.length; i += 1) next.push(lerp(layer[i], layer[i + 1], t));
    layer = next;
  }
  return layer[0];
}

/**
 * Parametric point of an arc segment — independent of `PathModel`, built on
 * path-data's `arcToCenter`. Mirrors the SVG radius inflation (F.6.5) that
 * `arcToCenter` applies internally, so the evaluation matches the rendered
 * ellipse even when the raw radii cannot span the endpoints.
 */
function arcPoint(p0: Point, seg: ArcSeg, p1: Point, t: number): Point {
  const rot = (seg.rotation * Math.PI) / 180;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const hx = (p0.x - p1.x) / 2;
  const hy = (p0.y - p1.y) / 2;
  const x1p = cosR * hx + sinR * hy;
  const y1p = -sinR * hx + cosR * hy;
  const lambda = (x1p * x1p) / (seg.rx * seg.rx) + (y1p * y1p) / (seg.ry * seg.ry);
  const inflate = lambda > 1 ? Math.sqrt(lambda) : 1;
  const rx = seg.rx * inflate;
  const ry = seg.ry * inflate;

  const center = arcToCenter(p0.x, p0.y, rx, ry, rot, seg.largeArc, seg.sweep, p1.x, p1.y);
  if (!center) throw new Error('arcToCenter returned null');
  const angle = center.startAngle + center.sweep * t;
  return {
    x: center.cx + rx * Math.cos(angle) * cosR - ry * Math.sin(angle) * sinR,
    y: center.cy + rx * Math.cos(angle) * sinR + ry * Math.sin(angle) * cosR,
  };
}

/** Point at parameter `t` of `model.segments[segIndex]` (arcs included). */
function segPointAt(model: PathModel, segIndex: number, t: number): Point {
  const seg = model.segments[segIndex];
  const p0 = model.nodes[segIndex].anchor;
  const p1 = model.nodes[segIndex + 1].anchor;
  if (seg.kind === 'line') return casteljau([p0, p1], t);
  if (seg.kind === 'cubic') return casteljau([p0, seg.c1, seg.c2, p1], t);
  return arcPoint(p0, seg, p1, t);
}

/**
 * Recover the split parameter `t0` of a split model: a cubic split stores
 * `a = p0 + t0·(c1 − p0)` as the left control point; a straight split puts
 * the new anchor on the chord.
 */
function recoverT(before: PathModel, after: PathModel, segIndex: number): number {
  const orig = before.segments[segIndex];
  const left = after.segments[segIndex];
  const p0 = before.nodes[segIndex].anchor;
  const p1 = before.nodes[segIndex + 1].anchor;
  const anchor = after.nodes[segIndex + 1].anchor;

  if (orig.kind === 'cubic' && left.kind === 'cubic') {
    const dx = orig.c1.x - p0.x;
    const dy = orig.c1.y - p0.y;
    const denom = dx * dx + dy * dy;
    if (denom > 0) return ((left.c1.x - p0.x) * dx + (left.c1.y - p0.y) * dy) / denom;
  }
  const ex = p1.x - p0.x;
  const ey = p1.y - p0.y;
  const denom = ex * ex + ey * ey;
  if (denom === 0) return 0.5;
  return ((anchor.x - p0.x) * ex + (anchor.y - p0.y) * ey) / denom;
}

/**
 * Assert that splitting original segment `segIndex` at `t0` keeps the traced
 * geometry: the new node sits on the original curve, the handle ⇄ control
 * mirrors hold, and every sampled point of every original segment shows up
 * at the corresponding point of the result (the split segment is sampled
 * through the parameter correspondence `u = t/t0`, `v = (t−t0)/(1−t0)`).
 */
function expectSplitIdentity(
  before: PathModel,
  after: PathModel,
  segIndex: number,
  t0: number,
): void {
  expect(after.nodes.length, 'node count').toBe(before.nodes.length + 1);
  expect(after.segments.length, 'segment count').toBe(before.segments.length + 1);
  expect(after.closed, 'closed flag').toBe(before.closed);

  const left = after.segments[segIndex];
  const right = after.segments[segIndex + 1];
  const newNode = after.nodes[segIndex + 1];
  expect(distance(newNode.anchor, segPointAt(before, segIndex, t0)), 'split point').toBeLessThan(
    TOL,
  );

  if (left.kind === 'line') {
    // both halves straight → the new node carries no curve on either side
    expect(newNode.inHandle).toEqual(newNode.anchor);
    expect(newNode.outHandle).toEqual(newNode.anchor);
    expect(newNode.type).toBe('corner');
  } else if (left.kind === 'cubic') {
    expect(after.nodes[segIndex].outHandle, 'left c1 mirror').toEqual(left.c1);
    expect(newNode.inHandle, 'left c2 mirror').toEqual(left.c2);
  }
  if (right.kind === 'cubic') {
    expect(newNode.outHandle, 'right c1 mirror').toEqual(right.c1);
    expect(after.nodes[segIndex + 2].inHandle, 'right c2 mirror').toEqual(right.c2);
  }

  for (let i = 0; i < before.segments.length; i += 1) {
    for (let k = 0; k <= SAMPLES; k += 1) {
      const t = k / SAMPLES;
      const expected = segPointAt(before, i, t);
      let actual: Point;
      if (i < segIndex) {
        actual = segPointAt(after, i, t);
      } else if (i > segIndex) {
        actual = segPointAt(after, i + 1, t);
      } else if (t <= t0) {
        actual = segPointAt(after, i, t / t0);
      } else {
        actual = segPointAt(after, i + 1, (t - t0) / (1 - t0));
      }
      expect(distance(actual, expected), `segment ${i} at t=${t}`).toBeLessThan(TOL);
    }
  }
}

/* ------------------------------------------------------------------ */
/* insertNodeAtT                                                      */
/* ------------------------------------------------------------------ */

describe('insertNodeAtT (ticket 050 A2)', () => {
  it('splits a line at the parameter, keeping the geometry exact', () => {
    const before = parseOrThrow('M 0 0 L 100 0 L 100 50');
    const after = expectModel(insertNodeAtT(before, 0, 0.25), 'line split');

    expect(after.nodes.map((n) => n.anchor)).toEqual([
      { x: 0, y: 0 },
      { x: 25, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 50 },
    ]);
    expect(after.segments.map((s) => s.kind)).toEqual(['line', 'line', 'line']);
    expectSplitIdentity(before, after, 0, 0.25);
    expectValid(after);
  });

  it('splits a cubic with de Casteljau, keeping the geometry exact', () => {
    const before = parseOrThrow('M 0 0 C 10 20 30 40 50 0 L 100 50');
    const after = expectModel(insertNodeAtT(before, 0, 0.25), 'cubic split');

    expect(after.segments.map((s) => s.kind)).toEqual(['cubic', 'cubic', 'line']);
    // the halves are collinear at the split point; their lengths differ at
    // t = 0.25, so the new node classifies as `smooth`
    expect(after.nodes[1].type).toBe('smooth');
    expectSplitIdentity(before, after, 0, 0.25);
    expectValid(after);
  });

  it('rejects arcs (read-only)', () => {
    const arc = parseOrThrow('M 10 10 A 30 20 0 1 0 70 50 L 120 50');
    expect(insertNodeAtT(arc, 0, 0.5)).toBeNull();
  });

  it('does not mutate the input model', () => {
    const model = parseOrThrow('M 0 0 C 10 20 30 40 50 0 L 100 50');
    const snapshot = cloneModel(model);
    const result = insertNodeAtT(model, 0, 0.5);
    expect(result).not.toBeNull();
    if (result) expectValid(result);
    expect(model).toEqual(snapshot);
  });
});

/* ------------------------------------------------------------------ */
/* insertNodeOnSegment                                                */
/* ------------------------------------------------------------------ */

describe('insertNodeOnSegment (ticket 050 A2)', () => {
  it('lands a line click on the orthogonal projection, not on the raw click', () => {
    const before = parseOrThrow('M 0 0 L 100 0 L 100 50');
    const click = { x: 25, y: 40 };
    const after = expectModel(insertNodeOnSegment(before, 0, click), 'line click');
    const anchor = after.nodes[1].anchor;

    expect(distance(anchor, { x: 25, y: 0 })).toBeLessThan(TOL);
    expect(anchor).not.toEqual(click);
    expectSplitIdentity(before, after, 0, recoverT(before, after, 0));
    expectValid(after);
  });

  it('lands a cubic click on the curve, locally closest to it', () => {
    const before = parseOrThrow('M 0 0 C 10 60 90 60 100 0');
    const click = { x: 50, y: 60 }; // straight above the apex of the symmetric cubic
    const after = expectModel(insertNodeOnSegment(before, 0, click), 'cubic click');
    const anchor = after.nodes[1].anchor;

    // the apex of this cubic is (50, 45): the node sits on the curve
    expect(Math.abs(anchor.x - 50), 'anchor x').toBeLessThan(TOL);
    expect(Math.abs(anchor.y - 45), 'anchor y').toBeLessThan(TOL);
    // at the midpoint the two halves carry the same length → `symmetric`
    expect(after.nodes[1].type).toBe('symmetric');

    // no coarse sample of the original curve beats it in distance to the click
    let best = Infinity;
    for (let k = 0; k <= 32; k += 1) {
      best = Math.min(best, distance(segPointAt(before, 0, k / 32), click));
    }
    expect(distance(anchor, click), 'closest point').toBeLessThanOrEqual(best + TOL);

    expectSplitIdentity(before, after, 0, recoverT(before, after, 0));
    expectValid(after);
  });

  it('rejects arcs, non-finite clicks and clicks projecting outside the segment', () => {
    const line = parseOrThrow('M 0 0 L 100 0 L 100 50');
    const arc = parseOrThrow('M 10 10 A 30 20 0 1 0 70 50 L 120 50');
    expect(insertNodeOnSegment(arc, 0, { x: 40, y: 40 })).toBeNull();
    expect(insertNodeOnSegment(line, 0, { x: Number.NaN, y: 0 })).toBeNull();
    // projections past either end have no strictly interior closest point
    expect(insertNodeOnSegment(line, 0, { x: -50, y: 10 })).toBeNull();
    expect(insertNodeOnSegment(line, 0, { x: 150, y: 10 })).toBeNull();
  });

  it('does not mutate the input model', () => {
    const model = parseOrThrow('M 0 0 C 10 60 90 60 100 0');
    const snapshot = cloneModel(model);
    const result = insertNodeOnSegment(model, 0, { x: 50, y: 60 });
    expect(result).not.toBeNull();
    if (result) expectValid(result);
    expect(model).toEqual(snapshot);
  });
});

/* ------------------------------------------------------------------ */
/* deleteNode                                                         */
/* ------------------------------------------------------------------ */

describe('deleteNode (ticket 050 A2)', () => {
  it('reconnects line + line into a single line', () => {
    const before = parseOrThrow('M 0 0 L 50 50 L 100 0');
    const after = expectModel(deleteNode(before, 1), 'line reconnection');

    expect(after.nodes.map((n) => n.anchor)).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
    expect(after.segments.map((s) => s.kind)).toEqual(['line']);
    expect(after.closed).toBe(false);
    expectValid(after);
  });

  it('reconnects cubic + cubic inheriting c1 from the previous and c2 from the next', () => {
    const before = parseOrThrow('M 0 0 C 10 20 30 40 50 0 C 70 -40 90 -20 100 0');
    const after = expectModel(deleteNode(before, 1), 'cubic reconnection');
    const seg = after.segments[0];
    if (seg.kind !== 'cubic') throw new Error('expected a single cubic segment');

    expect(seg.c1).toEqual({ x: 10, y: 20 }); // c1 of the previous segment
    expect(seg.c2).toEqual({ x: 90, y: -20 }); // c2 of the next segment
    expect(after.nodes[0].outHandle).toEqual({ x: 10, y: 20 });
    expect(after.nodes[1].inHandle).toEqual({ x: 90, y: -20 });
    expectValid(after);
  });

  it('reconnects a line into a cubic using the far anchor as c1', () => {
    const before = parseOrThrow('M 0 0 L 50 0 C 60 10 80 10 100 0');
    const after = expectModel(deleteNode(before, 1), 'mixed reconnection');
    const seg = after.segments[0];
    if (seg.kind !== 'cubic') throw new Error('expected a cubic segment');

    expect(seg.c1).toEqual({ x: 0, y: 0 }); // previous side was a line → its far anchor
    expect(seg.c2).toEqual({ x: 80, y: 10 }); // next side was a cubic → its c2
    expect(after.nodes[0].outHandle).toEqual({ x: 0, y: 0 });
    expectValid(after);
  });

  it('drops an open-path endpoint with its only segment', () => {
    const before = parseOrThrow('M 0 0 C 10 20 30 40 50 0 C 70 -40 90 -20 100 0');
    const after = expectModel(deleteNode(before, 0), 'open start endpoint');

    expect(after.nodes.length).toBe(2);
    expect(after.segments).toEqual(before.segments.slice(1)); // untouched
    expect(after.nodes[0].anchor).toEqual({ x: 50, y: 0 });
    expect(after.nodes[0].inHandle).toEqual({ x: 50, y: 0 }); // incoming side gone
    expect(after.nodes[0].outHandle).toEqual({ x: 70, y: -40 }); // outgoing side kept
    expect(after.nodes[0].type).toBe('corner'); // class re-inferred
    expect(after.nodes[1].anchor).toEqual(before.nodes[2].anchor);
    expectValid(after);
  });

  it('rejects arcs, minimum sizes and cubic merges into the closing edge', () => {
    // arcs are read-only: any adjacent arc rejects the deletion
    const arcPath = parseOrThrow('M 10 10 A 30 20 0 1 0 70 50 L 120 50');
    expect(deleteNode(arcPath, 0)).toBeNull();
    expect(deleteNode(arcPath, 1)).toBeNull();

    // minimum sizes: < 2 nodes open, < 3 closed
    expect(deleteNode(parseOrThrow('M 0 0 L 100 0'), 0)).toBeNull();
    expect(deleteNode(parseOrThrow('M 10 10 L 100 10 L 100 60 Z'), 1)).toBeNull();

    // Deleting an endpoint of a closed path folds the merged edge into the
    // implied (always straight) closing edge → a cubic merge is rejected,
    // while a straight-sided endpoint still goes through.
    const closed = parseOrThrow('M 0 0 C 10 20 30 40 50 0 L 100 0 L 100 60 Z');
    expect(deleteNode(closed, 0)).toBeNull();
    const polygonVertex = expectModel(deleteNode(closed, 3), 'closed endpoint');
    expect(polygonVertex.nodes.length).toBe(3);
    expect(polygonVertex.closed).toBe(true);
    expectValid(polygonVertex);
  });

  it('does not mutate the input model', () => {
    const model = parseOrThrow('M 0 0 C 10 20 30 40 50 0 C 70 -40 90 -20 100 0');
    const snapshot = cloneModel(model);
    const result = deleteNode(model, 1);
    expect(result).not.toBeNull();
    if (result) expectValid(result);
    expect(model).toEqual(snapshot);
  });
});

/* ------------------------------------------------------------------ */
/* convertNode                                                        */
/* ------------------------------------------------------------------ */

describe('convertNode (ticket 050 A2)', () => {
  it('smooth makes the handles collinear along the summed tangent, keeping lengths', () => {
    const before = parseOrThrow(CORNER_PATH);
    const after = expectModel(convertNode(before, 1, 'smooth'), 'smooth');
    const node = after.nodes[1];
    const anchor = { x: 50, y: 0 };

    const vin = { x: node.inHandle.x - anchor.x, y: node.inHandle.y - anchor.y };
    const vout = { x: node.outHandle.x - anchor.x, y: node.outHandle.y - anchor.y };
    const lenIn = Math.hypot(vin.x, vin.y);
    const lenOut = Math.hypot(vout.x, vout.y);

    // collinear and opposite (cross ≈ 0 relative to the handle lengths)
    expect(Math.abs(vin.x * vout.y - vin.y * vout.x), 'cross').toBeLessThan(
      1e-9 * Math.max(1, lenIn * lenOut),
    );
    expect(vin.x * vout.x + vin.y * vout.y, 'opposite sides').toBeLessThan(0);
    // individual lengths preserved
    expect(lenIn, 'in length').toBeCloseTo(Math.hypot(-20, 40), 9);
    expect(lenOut, 'out length').toBeCloseTo(Math.hypot(20, 20), 9);
    // direction = normalized sum of the forward tangents (in→anchor, anchor→out)
    const sumX = -vin.x + vout.x;
    const sumY = -vin.y + vout.y;
    const mag = Math.hypot(sumX, sumY);
    expect(node.outHandle.x, 'out x').toBeCloseTo(anchor.x + (sumX / mag) * lenOut, 6);
    expect(node.outHandle.y, 'out y').toBeCloseTo(anchor.y + (sumY / mag) * lenOut, 6);
    expect(node.inHandle.x, 'in x').toBeCloseTo(anchor.x - (sumX / mag) * lenIn, 6);
    expect(node.inHandle.y, 'in y').toBeCloseTo(anchor.y - (sumY / mag) * lenIn, 6);

    // the rendering controls follow the handles
    const prev = after.segments[0];
    const next = after.segments[1];
    if (prev.kind !== 'cubic' || next.kind !== 'cubic') throw new Error('expected cubics');
    expect(prev.c2).toEqual(node.inHandle);
    expect(next.c1).toEqual(node.outHandle);
    expect(node.type).toBe('smooth');
    expectValid(after);
  });

  it('symmetric makes the handles collinear and of equal length (the mean)', () => {
    const before = parseOrThrow(CORNER_PATH);
    const after = expectModel(convertNode(before, 1, 'symmetric'), 'symmetric');
    const node = after.nodes[1];
    const anchor = { x: 50, y: 0 };

    const lenIn = distance(node.inHandle, anchor);
    const lenOut = distance(node.outHandle, anchor);
    const vin = { x: node.inHandle.x - anchor.x, y: node.inHandle.y - anchor.y };
    const vout = { x: node.outHandle.x - anchor.x, y: node.outHandle.y - anchor.y };

    expect(Math.abs(vin.x * vout.y - vin.y * vout.x), 'cross').toBeLessThan(
      1e-9 * Math.max(1, lenIn * lenOut),
    );
    expect(Math.abs(lenIn - lenOut), 'equal lengths').toBeLessThan(1e-9);
    const mean = (Math.hypot(-20, 40) + Math.hypot(20, 20)) / 2;
    expect(lenIn, 'mean length').toBeCloseTo(mean, 9);
    expect(node.type).toBe('symmetric');

    const prev = after.segments[0];
    const next = after.segments[1];
    if (prev.kind !== 'cubic' || next.kind !== 'cubic') throw new Error('expected cubics');
    expect(prev.c2).toEqual(node.inHandle);
    expect(next.c1).toEqual(node.outHandle);
    expectValid(after);
  });

  it('corner keeps the handle positions and the rendering data', () => {
    const before = parseOrThrow(CORNER_PATH);
    const after = expectModel(convertNode(before, 1, 'corner'), 'corner');

    expect(after.nodes[1].inHandle).toEqual(before.nodes[1].inHandle);
    expect(after.nodes[1].outHandle).toEqual(before.nodes[1].outHandle);
    expect(after.nodes[1].type).toBe('corner');
    expect(after.segments).toEqual(before.segments);
    expect(after.nodes[0]).toEqual(before.nodes[0]);
    expect(after.nodes[2]).toEqual(before.nodes[2]);
    expectValid(after);
  });

  it('rejects any conversion next to an arc', () => {
    const arcPath = parseOrThrow('M 10 10 A 30 20 0 1 0 70 50 L 120 50');
    expect(convertNode(arcPath, 0, 'smooth')).toBeNull();
    expect(convertNode(arcPath, 1, 'smooth')).toBeNull();
    expect(convertNode(arcPath, 1, 'symmetric')).toBeNull();
    expect(convertNode(arcPath, 1, 'corner')).toBeNull();
    expect(breakTangent(arcPath, 1)).toBeNull();
    expect(realignTangent(arcPath, 1)).toBeNull();
  });

  it('keeps the side without a segment degenerate at the ends of an open path', () => {
    const before = parseOrThrow(CORNER_PATH); // open: both ends have a single cubic side

    const first = expectModel(convertNode(before, 0, 'smooth'), 'start node');
    expect(first.nodes[0].inHandle).toEqual(first.nodes[0].anchor); // no incoming segment
    expect(distance(first.nodes[0].outHandle, before.nodes[0].outHandle), 'out kept').toBeLessThan(
      1e-9,
    );
    expect(first.nodes[0].type).toBe('smooth'); // the class is the requested intent
    const firstSeg = first.segments[0];
    if (firstSeg.kind !== 'cubic') throw new Error('expected a cubic');
    expect(firstSeg.c1).toEqual(first.nodes[0].outHandle);
    expectValid(first);

    const last = expectModel(convertNode(before, 2, 'symmetric'), 'end node');
    expect(last.nodes[2].outHandle).toEqual(last.nodes[2].anchor); // no outgoing segment
    expect(distance(last.nodes[2].inHandle, before.nodes[2].inHandle), 'in kept').toBeLessThan(
      1e-9,
    );
    const lastSeg = last.segments[1];
    if (lastSeg.kind !== 'cubic') throw new Error('expected a cubic');
    expect(lastSeg.c2).toEqual(last.nodes[2].inHandle);
    expectValid(last);
  });

  it('keeps the outgoing direction when the forward tangents cancel (cusp)', () => {
    // both handles sit on the same side of the anchor → the tangents cancel
    const model = parseOrThrow('M -50 0 C -30 0 10 0 0 0 C 10 0 30 0 50 0');
    const after = expectModel(convertNode(model, 1, 'smooth'), 'cusp');

    expect(after.nodes[1].inHandle).toEqual({ x: -10, y: 0 }); // mirrored onto the other side
    expect(after.nodes[1].outHandle).toEqual({ x: 10, y: 0 }); // active out direction kept
    const prev = after.segments[0];
    if (prev.kind !== 'cubic') throw new Error('expected a cubic');
    expect(prev.c2).toEqual({ x: -10, y: 0 }); // controls follow the handles
    expect(after.nodes[1].type).toBe('smooth');
    expectValid(after);
  });

  it('does not mutate the input model', () => {
    const model = parseOrThrow(CORNER_PATH);
    const snapshot = cloneModel(model);
    const result = convertNode(model, 1, 'symmetric');
    expect(result).not.toBeNull();
    if (result) expectValid(result);
    expect(model).toEqual(snapshot);
  });
});

/* ------------------------------------------------------------------ */
/* breakTangent / realignTangent                                      */
/* ------------------------------------------------------------------ */

describe('breakTangent / realignTangent (ticket 050 A2)', () => {
  it('breakTangent is convertNode(..., "corner") keeping the handles', () => {
    const before = parseOrThrow('M 0 0 C 10 20 30 40 50 0 C 70 -40 90 -20 100 0');
    const after = expectModel(breakTangent(before, 1), 'break');

    expect(after.nodes[1].type).toBe('corner');
    expect(after.nodes[1].inHandle).toEqual(before.nodes[1].inHandle);
    expect(after.nodes[1].outHandle).toEqual(before.nodes[1].outHandle);
    expect(after.segments).toEqual(before.segments);
    expectValid(after);
  });

  it('realignTangent is convertNode(..., "smooth") collinearizing the handles', () => {
    const before = parseOrThrow(CORNER_PATH);
    const after = expectModel(realignTangent(before, 1), 'realign');
    const node = after.nodes[1];

    const vin = { x: node.inHandle.x - node.anchor.x, y: node.inHandle.y - node.anchor.y };
    const vout = { x: node.outHandle.x - node.anchor.x, y: node.outHandle.y - node.anchor.y };
    expect(Math.abs(vin.x * vout.y - vin.y * vout.x), 'cross').toBeLessThan(
      1e-9 * Math.max(1, Math.hypot(vin.x, vin.y) * Math.hypot(vout.x, vout.y)),
    );
    expect(node.type).toBe('smooth');
    expectValid(after);
  });

  it('does not mutate the input model', () => {
    const broken = parseOrThrow('M 0 0 C 10 20 30 40 50 0 C 70 -40 90 -20 100 0');
    const brokenSnapshot = cloneModel(broken);
    const breakResult = breakTangent(broken, 1);
    expect(breakResult).not.toBeNull();
    if (breakResult) expectValid(breakResult);
    expect(broken).toEqual(brokenSnapshot);

    const aligned = parseOrThrow(CORNER_PATH);
    const alignedSnapshot = cloneModel(aligned);
    const realignResult = realignTangent(aligned, 1);
    expect(realignResult).not.toBeNull();
    if (realignResult) expectValid(realignResult);
    expect(aligned).toEqual(alignedSnapshot);
  });
});

/* ------------------------------------------------------------------ */
/* setClosed                                                          */
/* ------------------------------------------------------------------ */

describe('setClosed (ticket 050 A2)', () => {
  it('toggles the implied Z without touching nodes or segments', () => {
    const open = parseOrThrow('M 0 0 C 10 20 30 40 50 0 L 100 0');
    const closed = expectModel(setClosed(open, true), 'close');

    expect(closed.closed).toBe(true);
    expect(closed.nodes).toEqual(open.nodes); // untouched → same anchors → same bbox
    expect(closed.segments).toEqual(open.segments);
    expect(serializePathModel(closed)).toBe(`${serializePathModel(open)} Z`);
    expectValid(closed);

    const reopened = expectModel(setClosed(closed, false), 'reopen');
    expect(reopened.closed).toBe(false);
    expect(reopened.nodes).toEqual(closed.nodes);
    expect(reopened.segments).toEqual(closed.segments);
    expect(serializePathModel(reopened)).toBe(serializePathModel(open));
    expectValid(reopened);
  });

  it('does not mutate the input model', () => {
    const model = parseOrThrow('M 0 0 L 100 0 L 100 50');
    const snapshot = cloneModel(model);
    const result = setClosed(model, true);
    expect(result).not.toBeNull();
    if (result) expectValid(result);
    expect(model).toEqual(snapshot);
  });
});

/* ------------------------------------------------------------------ */
/* reversePath                                                        */
/* ------------------------------------------------------------------ */

describe('reversePath (ticket 050 A2)', () => {
  it('reverses nodes, handles and segments without changing the geometry', () => {
    const before = parseOrThrow('M 0 0 C 10 20 30 40 50 0 L 100 50');
    const after = expectModel(reversePath(before), 'reverse');
    const n = before.nodes.length;
    const m = before.segments.length;

    expect(after.closed).toBe(false);
    expect(after.nodes.length).toBe(n);
    expect(after.segments.length).toBe(m);

    // anchors in opposite order, in ↔ out swapped, class preserved
    for (let j = 0; j < n; j += 1) {
      expect(after.nodes[j].anchor).toEqual(before.nodes[n - 1 - j].anchor);
      expect(after.nodes[j].inHandle).toEqual(before.nodes[n - 1 - j].outHandle);
      expect(after.nodes[j].outHandle).toEqual(before.nodes[n - 1 - j].inHandle);
      expect(after.nodes[j].type).toBe(before.nodes[n - 1 - j].type);
    }

    // segments in opposite order, c1 ↔ c2 on cubics
    expect(after.segments.map((s) => s.kind)).toEqual(['line', 'cubic']);
    for (let j = 0; j < m; j += 1) {
      const src = before.segments[m - 1 - j];
      const dst = after.segments[j];
      if (src.kind === 'cubic' && dst.kind === 'cubic') {
        expect(dst.c1).toEqual(src.c2);
        expect(dst.c2).toEqual(src.c1);
      } else {
        expect(dst.kind).toBe(src.kind);
      }
    }

    // sampled geometry identical: after[j](u) === before[m − 1 − j](1 − u)
    for (let j = 0; j < m; j += 1) {
      for (let k = 0; k <= SAMPLES; k += 1) {
        const u = k / SAMPLES;
        expect(
          distance(segPointAt(after, j, u), segPointAt(before, m - 1 - j, 1 - u)),
          `segment ${j} at u=${u}`,
        ).toBeLessThan(TOL);
      }
    }
    expectValid(after);
  });

  it('reverses an arc by flipping the sweep, keeping the raw parameters', () => {
    const before = parseOrThrow('M 10 10 A 30 20 45 1 0 70 50 L 120 50');
    const after = expectModel(reversePath(before), 'reverse arc');
    const orig = before.segments[0];
    const arc = after.segments[after.segments.length - 1];
    if (orig.kind !== 'arc') throw new Error('fixture: the first segment must be an arc');
    if (arc.kind !== 'arc') throw new Error('the reversed arc must sit on the last segment');

    expect(arc.sweep, 'sweep flipped').toBe(orig.sweep === 1 ? 0 : 1);
    expect(arc.rx).toBe(orig.rx);
    expect(arc.ry).toBe(orig.ry);
    expect(arc.rotation).toBe(orig.rotation);
    expect(arc.largeArc).toBe(orig.largeArc);

    // the endpoints swap with the nodes, handles included
    const lastNode = after.nodes[after.nodes.length - 1];
    const secondLast = after.nodes[after.nodes.length - 2];
    expect(lastNode.anchor).toEqual(before.nodes[0].anchor);
    expect(secondLast.anchor).toEqual(before.nodes[1].anchor);
    expect(lastNode.inHandle).toEqual(before.nodes[0].outHandle);
    expect(lastNode.outHandle).toEqual(before.nodes[0].inHandle);

    // identical sampling — arcs evaluated with their own parametric equation
    const m = before.segments.length;
    for (let j = 0; j < m; j += 1) {
      for (let k = 0; k <= SAMPLES; k += 1) {
        const u = k / SAMPLES;
        expect(
          distance(segPointAt(after, j, u), segPointAt(before, m - 1 - j, 1 - u)),
          `segment ${j} at u=${u}`,
        ).toBeLessThan(TOL);
      }
    }
    expectValid(after);
  });

  it('does not mutate the input model', () => {
    const model = parseOrThrow('M 10 10 A 30 20 45 1 0 70 50 L 120 50');
    const snapshot = cloneModel(model);
    const result = reversePath(model);
    expect(result).not.toBeNull();
    if (result) expectValid(result);
    expect(model).toEqual(snapshot);
  });
});

/* ------------------------------------------------------------------ */
/* null gates                                                          */
/* ------------------------------------------------------------------ */

describe('null gates (ticket 050 A2)', () => {
  const INDEX_OPS: { name: string; call: (model: PathModel, index: number) => PathModel | null }[] =
    [
      { name: 'insertNodeAtT', call: (model, index) => insertNodeAtT(model, index, 0.5) },
      {
        name: 'insertNodeOnSegment',
        call: (model, index) => insertNodeOnSegment(model, index, { x: 25, y: 40 }),
      },
      { name: 'deleteNode', call: (model, index) => deleteNode(model, index) },
      { name: 'convertNode', call: (model, index) => convertNode(model, index, 'smooth') },
      { name: 'breakTangent', call: (model, index) => breakTangent(model, index) },
      { name: 'realignTangent', call: (model, index) => realignTangent(model, index) },
    ];

  for (const op of INDEX_OPS) {
    it(`${op.name} rejects out-of-range and non-integer indices`, () => {
      // 3 nodes / 2 segments: -1 and 3 fall outside both ranges, 0.5 and NaN
      // are not integers at all.
      const model = parseOrThrow('M 0 0 L 100 0 L 100 50');
      for (const index of [-1, 3, 0.5, Number.NaN]) {
        expect(op.call(model, index), `${op.name}(${index})`).toBeNull();
      }
    });
  }

  it('insertNodeAtT rejects t outside (0, 1)', () => {
    const model = parseOrThrow('M 0 0 L 100 0 L 100 50');
    for (const t of [0, 1, -0.5, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(insertNodeAtT(model, 0, t), `t=${t}`).toBeNull();
    }
    const ok = expectModel(insertNodeAtT(model, 0, 0.5), 't = 0.5');
    expectValid(ok);
  });
});
