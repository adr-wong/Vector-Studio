/**
 * src/shared/geometry/path-model.test.ts — ticket 050 hito A1:
 * the editable node/segment model: `d` → model → `d` round-trip,
 * `validatePathData` on the output, and geometric equivalence between the
 * original and the re-serialized path (sampled with a local evaluator:
 * de Casteljau for curves, lerp for straight segments).
 */

import { describe, it, expect } from 'vitest';
import { parsePathModel, serializePathModel, type PathModel } from './path-model.js';
import { parsePathData, validatePathData } from './path-data.js';
import type { Point } from './points.js';

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

const TOL = 1e-6;
const SAMPLES = 8; // samples per segment (t = 0, 1/8, ..., 1)

function parseOrThrow(d: string): PathModel {
  const model = parsePathModel(d);
  if (!model) throw new Error(`parsePathModel("${d}") returned null`);
  return model;
}

function roundTrip(d: string): string {
  return serializePathModel(parseOrThrow(d));
}

/** An absolute primitive of a path, produced independently of PathModel. */
type Prim =
  | { kind: 'line'; p0: Point; p1: Point }
  | { kind: 'quad'; p0: Point; q: Point; p1: Point }
  | { kind: 'cubic'; p0: Point; c1: Point; c2: Point; p1: Point }
  | {
      kind: 'arc';
      p0: Point;
      p1: Point;
      rx: number;
      ry: number;
      rotation: number;
      largeArc: number;
      sweep: number;
    };

type ArcPrim = Extract<Prim, { kind: 'arc' }>;

/**
 * Normalize a `d` into absolute primitives for sampling: H/V become lines,
 * relative commands are resolved, S/T reflect the previous control point, and
 * Z becomes the closing line back to the subpath start.
 */
function toPrims(d: string): Prim[] {
  const parsed = parsePathData(d);
  if (parsed.error) throw new Error(`toPrims: ${parsed.error.message}`);

  const prims: Prim[] = [];
  let cx = 0;
  let cy = 0;
  let subX = 0;
  let subY = 0;
  let lastKind: 'cubic' | 'quad' | 'other' = 'other';
  let lastCtrlX = 0;
  let lastCtrlY = 0;
  let first = true;

  for (const seg of parsed.segments) {
    const isFirst = first;
    first = false;
    const { cmd, absolute, params } = seg;
    const ax = (v: number): number => (absolute ? v : cx + v);
    const ay = (v: number): number => (absolute ? v : cy + v);

    if (cmd === 'M') {
      // The initial moveto pair is absolute even when written lowercase.
      cx = isFirst ? params[0] : ax(params[0]);
      cy = isFirst ? params[1] : ay(params[1]);
      subX = cx;
      subY = cy;
      lastKind = 'other';
      continue;
    }

    switch (cmd) {
      case 'L': {
        const ex = ax(params[0]);
        const ey = ay(params[1]);
        prims.push({ kind: 'line', p0: { x: cx, y: cy }, p1: { x: ex, y: ey } });
        cx = ex;
        cy = ey;
        lastKind = 'other';
        break;
      }
      case 'H': {
        const ex = ax(params[0]);
        prims.push({ kind: 'line', p0: { x: cx, y: cy }, p1: { x: ex, y: cy } });
        cx = ex;
        lastKind = 'other';
        break;
      }
      case 'V': {
        const ey = ay(params[0]);
        prims.push({ kind: 'line', p0: { x: cx, y: cy }, p1: { x: cx, y: ey } });
        cy = ey;
        lastKind = 'other';
        break;
      }
      case 'C': {
        const c1 = { x: ax(params[0]), y: ay(params[1]) };
        const c2 = { x: ax(params[2]), y: ay(params[3]) };
        const ex = ax(params[4]);
        const ey = ay(params[5]);
        prims.push({ kind: 'cubic', p0: { x: cx, y: cy }, c1, c2, p1: { x: ex, y: ey } });
        cx = ex;
        cy = ey;
        lastKind = 'cubic';
        lastCtrlX = c2.x;
        lastCtrlY = c2.y;
        break;
      }
      case 'S': {
        const c1 =
          lastKind === 'cubic'
            ? { x: 2 * cx - lastCtrlX, y: 2 * cy - lastCtrlY }
            : { x: cx, y: cy };
        const c2 = { x: ax(params[0]), y: ay(params[1]) };
        const ex = ax(params[2]);
        const ey = ay(params[3]);
        prims.push({ kind: 'cubic', p0: { x: cx, y: cy }, c1, c2, p1: { x: ex, y: ey } });
        cx = ex;
        cy = ey;
        lastKind = 'cubic';
        lastCtrlX = c2.x;
        lastCtrlY = c2.y;
        break;
      }
      case 'Q': {
        const q = { x: ax(params[0]), y: ay(params[1]) };
        const ex = ax(params[2]);
        const ey = ay(params[3]);
        prims.push({ kind: 'quad', p0: { x: cx, y: cy }, q, p1: { x: ex, y: ey } });
        cx = ex;
        cy = ey;
        lastKind = 'quad';
        lastCtrlX = q.x;
        lastCtrlY = q.y;
        break;
      }
      case 'T': {
        const q =
          lastKind === 'quad' ? { x: 2 * cx - lastCtrlX, y: 2 * cy - lastCtrlY } : { x: cx, y: cy };
        const ex = ax(params[0]);
        const ey = ay(params[1]);
        prims.push({ kind: 'quad', p0: { x: cx, y: cy }, q, p1: { x: ex, y: ey } });
        cx = ex;
        cy = ey;
        lastKind = 'quad';
        lastCtrlX = q.x;
        lastCtrlY = q.y;
        break;
      }
      case 'A': {
        const ex = ax(params[5]);
        const ey = ay(params[6]);
        prims.push({
          kind: 'arc',
          p0: { x: cx, y: cy },
          p1: { x: ex, y: ey },
          rx: params[0],
          ry: params[1],
          rotation: params[2],
          largeArc: params[3],
          sweep: params[4],
        });
        cx = ex;
        cy = ey;
        lastKind = 'other';
        break;
      }
      case 'Z': {
        prims.push({ kind: 'line', p0: { x: cx, y: cy }, p1: { x: subX, y: subY } });
        cx = subX;
        cy = subY;
        lastKind = 'other';
        break;
      }
      default:
        break; // 'M' is handled above; no other command exists.
    }
  }
  return prims;
}

function lerp(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** De Casteljau evaluation: 2 points = lerp (line), 3 = quad, 4 = cubic. */
function casteljau(points: readonly Point[], t: number): Point {
  let layer: Point[] = points.map((p) => ({ x: p.x, y: p.y }));
  while (layer.length > 1) {
    const next: Point[] = [];
    for (let i = 0; i + 1 < layer.length; i += 1) next.push(lerp(layer[i], layer[i + 1], t));
    layer = next;
  }
  return layer[0];
}

function samplePrim(prim: Prim, t: number): Point {
  switch (prim.kind) {
    case 'line':
      return casteljau([prim.p0, prim.p1], t);
    case 'quad':
      return casteljau([prim.p0, prim.q, prim.p1], t);
    case 'cubic':
      return casteljau([prim.p0, prim.c1, prim.c2, prim.p1], t);
    default:
      throw new Error('arc primitives are compared by parameters, not sampled');
  }
}

function asArc(prim: Prim, label: string): ArcPrim {
  if (prim.kind !== 'arc') throw new Error(`${label}: expected an arc, got "${prim.kind}"`);
  return prim;
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Both paths must have the same segment structure and, at every sampled
 * parameter, the same point (arcs are compared by raw parameters + endpoints
 * because `A` is stored verbatim).
 */
function expectGeometricEquivalence(original: string, reserialized: string): void {
  const a = toPrims(original);
  const b = toPrims(reserialized);
  expect(b.length, `segment count of "${reserialized}"`).toBe(a.length);

  for (let i = 0; i < a.length; i += 1) {
    const pa = a[i];
    const pb = b[i];
    if (pa.kind === 'arc' || pb.kind === 'arc') {
      const aa = asArc(pa, `original segment ${i}`);
      const ab = asArc(pb, `serialized segment ${i}`);
      expect(ab.rx, `segment ${i} rx`).toBe(aa.rx);
      expect(ab.ry, `segment ${i} ry`).toBe(aa.ry);
      expect(ab.rotation, `segment ${i} rotation`).toBe(aa.rotation);
      expect(ab.largeArc, `segment ${i} largeArc`).toBe(aa.largeArc);
      expect(ab.sweep, `segment ${i} sweep`).toBe(aa.sweep);
      expect(distance(ab.p0, aa.p0), `segment ${i} start`).toBeLessThan(TOL);
      expect(distance(ab.p1, aa.p1), `segment ${i} end`).toBeLessThan(TOL);
      continue;
    }
    for (let k = 0; k <= SAMPLES; k += 1) {
      const t = k / SAMPLES;
      const da = samplePrim(pa, t);
      const db = samplePrim(pb, t);
      expect(distance(da, db), `segment ${i} of "${reserialized}" at t=${t}`).toBeLessThan(TOL);
    }
  }
}

/** Every case of the round-trip corpus (see below). */
const ROUND_TRIP_CASES: string[] = [
  // straight and closed
  'M 10 10 L 100 10 L 100 60 Z',
  // cubic curve
  'M 0 0 C 10 20 30 40 50 0',
  // quadratic → exactly equivalent cubic
  'M 0 0 Q 30 60 60 0',
  // smooth cubic (first control reflected)
  'M 0 0 C 10 20 30 40 50 0 S 70 -20 90 0',
  // quadratic chain Q then T (control reflected)
  'M 0 0 Q 30 60 60 0 T 90 0',
  // H/V → straight segments
  'M 10 10 H 100 V 60 H 10 Z',
  // relative commands (the initial m pair stays absolute)
  'm 10 10 l 20 0 c 5 10 15 10 20 0',
  // implicit moveto repetition → L
  'M 50 50 100 100 150 50',
  // arcs: without rotation, with rotation, and relative
  'M 10 10 A 25 25 0 0 1 60 10',
  'M 10 10 A 30 20 45 1 0 70 50',
  'm 10 10 a 25 15 30 0 1 50 0',
  // open path without Z, and a lone moveto
  'M 0 0 L 50 50 L 100 0',
  'M 10 10',
];

/* ------------------------------------------------------------------ */
/* Tests                                                              */
/* ------------------------------------------------------------------ */

describe('parsePathModel (ticket 050 A1)', () => {
  it('returns null for empty or invalid d', () => {
    const invalid = ['', '   ', 'L 10 10', 'X 1 2', 'M 10', 'M 10 10 L 20', 'M 10 10 X 20 20'];
    for (const d of invalid) {
      expect(parsePathModel(d), `"${d}"`).toBeNull();
    }
  });

  it('returns null for multiple subpaths (intermediate M, unsupported)', () => {
    expect(parsePathModel('M 0 0 L 10 10 M 20 20 L 30 30')).toBeNull();
    expect(parsePathModel('M 0 0 L 10 10 Z M 20 20 L 30 30')).toBeNull();
  });

  it('returns null when drawing follows Z (would break the linear chain)', () => {
    expect(parsePathModel('M 0 0 L 10 10 Z L 20 20')).toBeNull();
  });

  it('a lone moveto becomes a single open node', () => {
    const model = parseOrThrow('M 10 10');
    expect(model.nodes.length).toBe(1);
    expect(model.nodes[0].anchor).toEqual({ x: 10, y: 10 });
    expect(model.segments.length).toBe(0);
    expect(model.closed).toBe(false);
    expect(serializePathModel(model)).toBe('M 10 10');
  });

  it('derives handles and corner/symmetric/smooth node types', () => {
    const model = parseOrThrow(
      'M 0 0 C 10 20 30 40 50 0 C 70 -40 90 -20 100 0 C 105 10 130 0 150 0',
    );
    expect(model.nodes.map((n) => n.type)).toEqual(['corner', 'symmetric', 'smooth', 'corner']);
    expect(model.nodes[0].inHandle).toEqual({ x: 0, y: 0 });
    expect(model.nodes[1].inHandle).toEqual({ x: 30, y: 40 });
    expect(model.nodes[1].outHandle).toEqual({ x: 70, y: -40 });
  });

  it('stores Z as a flag and keeps segments.length === nodes.length - 1', () => {
    const closed = parseOrThrow('M 10 10 L 100 10 L 100 60 Z');
    expect(closed.closed).toBe(true);
    expect(closed.segments.length).toBe(closed.nodes.length - 1);
    expect(closed.segments.map((s) => s.kind)).toEqual(['line', 'line']);

    const open = parseOrThrow('M 0 0 L 50 50 L 100 0');
    expect(open.closed).toBe(false);
    expect(open.segments.map((s) => s.kind)).toEqual(['line', 'line']);
  });
});

describe('serializePathModel (ticket 050 A1)', () => {
  it('normalizes H/V, relative and implicit commands to absolute M/L/C', () => {
    expect(roundTrip('M 10 10 H 100 V 60 H 10 Z')).toBe('M 10 10 L 100 10 L 100 60 L 10 60 Z');
    expect(roundTrip('m 10 10 l 20 0 c 5 10 15 10 20 0')).toBe(
      'M 10 10 L 30 10 C 35 20 45 20 50 10',
    );
    expect(roundTrip('M 50 50 100 100 150 50')).toBe('M 50 50 L 100 100 L 150 50');
    expect(roundTrip('M 0 0 Q 30 60 60 0')).toBe('M 0 0 C 20 40 40 40 60 0');
    expect(roundTrip('M 0 0 C 10 20 30 40 50 0 S 70 -20 90 0')).toBe(
      'M 0 0 C 10 20 30 40 50 0 C 70 -40 70 -20 90 0',
    );
    expect(roundTrip('M 0 0 Q 30 60 60 0 T 90 0')).toBe(
      'M 0 0 C 20 40 40 40 60 0 C 80 -40 90 -40 90 0',
    );
  });

  it('re-emits arc segments with their raw parameters', () => {
    expect(roundTrip('M 10 10 A 25 25 0 0 1 60 10')).toBe('M 10 10 A 25 25 0 0 1 60 10');
    expect(roundTrip('M 10 10 A 30 20 45 1 0 70 50')).toBe('M 10 10 A 30 20 45 1 0 70 50');
    expect(roundTrip('m 10 10 a 25 15 30 0 1 50 0')).toBe('M 10 10 A 25 15 30 0 1 60 10');
  });

  it('appends Z only when the model is closed', () => {
    expect(roundTrip('M 0 0 L 50 50 L 100 0')).toBe('M 0 0 L 50 50 L 100 0');
    expect(roundTrip('M 0 0 L 50 50 L 100 0 Z')).toBe('M 0 0 L 50 50 L 100 0 Z');
    expect(parseOrThrow('M 0 0 L 50 50 L 100 0 Z').closed).toBe(true);
  });

  it('degrades a cubic whose controls sit on its anchors to L', () => {
    // Not part of the round-trip corpus: collapsing to L keeps the traced
    // shape but changes the parameterization, which sampling would expose.
    expect(roundTrip('M 0 0 C 0 0 10 10 10 10')).toBe('M 0 0 L 10 10');
  });
});

describe('round-trip d → model → d (ticket 050 A1)', () => {
  for (const d of ROUND_TRIP_CASES) {
    it(`"${d}" passes validatePathData and is geometrically equivalent`, () => {
      const out = roundTrip(d);
      expect(validatePathData(out).ok, `validatePathData("${out}")`).toBe(true);
      expectGeometricEquivalence(d, out);
    });
  }

  it('serialization is idempotent: serialize(parse(serialize(parse(d))))', () => {
    for (const d of ROUND_TRIP_CASES) {
      const once = roundTrip(d);
      expect(roundTrip(once), `"${d}"`).toBe(once);
    }
  });
});
