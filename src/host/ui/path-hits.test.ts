/**
 * src/host/ui/path-hits.test.ts — ticket 050 hito B1: pure hit test of the
 * path overlay. No DOM: only `PathModel` values and document-space points.
 */

import { describe, it, expect } from 'vitest';
import type { PathModel } from '../../shared/geometry/path-model.js';
import { hitTestPath, PATH_HIT_TOLERANCE_PX } from './path-hits.js';

/* ------------------------------------------------------------------ */
/* Fixtures                                                           */
/* ------------------------------------------------------------------ */

/** Open straight side (0,0) → (100,0): every handle sits on its anchor. */
const openLine: PathModel = {
  nodes: [
    { anchor: { x: 0, y: 0 }, inHandle: { x: 0, y: 0 }, outHandle: { x: 0, y: 0 }, type: 'corner' },
    {
      anchor: { x: 100, y: 0 },
      inHandle: { x: 100, y: 0 },
      outHandle: { x: 100, y: 0 },
      type: 'corner',
    },
  ],
  segments: [{ kind: 'line' }],
  closed: false,
};

/** Open cubic `M 0 0 C 0 100 100 100 100 0` (midpoint of the curve: 50,75). */
const curved: PathModel = {
  nodes: [
    {
      anchor: { x: 0, y: 0 },
      inHandle: { x: 0, y: 0 },
      outHandle: { x: 0, y: 100 },
      type: 'corner',
    },
    {
      anchor: { x: 100, y: 0 },
      inHandle: { x: 100, y: 100 },
      outHandle: { x: 100, y: 0 },
      type: 'corner',
    },
  ],
  segments: [{ kind: 'cubic', c1: { x: 0, y: 100 }, c2: { x: 100, y: 100 } }],
  closed: false,
};

/** Cubic whose drag handles sit only 5 units from their anchors (degenerate
 * geometry on purpose: it puts a tangent, a node and a segment all inside the
 * 8 px tolerance of ONE point, which is what the precedence test needs). */
const tightHandles: PathModel = {
  nodes: [
    { anchor: { x: 0, y: 0 }, inHandle: { x: 0, y: 0 }, outHandle: { x: 5, y: 0 }, type: 'corner' },
    {
      anchor: { x: 100, y: 0 },
      inHandle: { x: 95, y: 0 },
      outHandle: { x: 100, y: 0 },
      type: 'corner',
    },
  ],
  segments: [{ kind: 'cubic', c1: { x: 5, y: 0 }, c2: { x: 95, y: 0 } }],
  closed: false,
};

/** Closed triangle: two stored segments (indices 0 and 1) + the implied
 * closing edge node2 → node0 (index `nodes.length - 1` = 2). */
const triangle: PathModel = {
  nodes: [
    { anchor: { x: 0, y: 0 }, inHandle: { x: 0, y: 0 }, outHandle: { x: 0, y: 0 }, type: 'corner' },
    {
      anchor: { x: 100, y: 0 },
      inHandle: { x: 100, y: 0 },
      outHandle: { x: 100, y: 0 },
      type: 'corner',
    },
    {
      anchor: { x: 50, y: 80 },
      inHandle: { x: 50, y: 80 },
      outHandle: { x: 50, y: 80 },
      type: 'corner',
    },
  ],
  segments: [{ kind: 'line' }, { kind: 'line' }],
  closed: true,
};

/** Read-only arc `M 0 0 A 50 50 0 0 1 100 0` (a semicircle through 50,-50):
 * both handles stay on their anchors, so no tangent ever exists here. */
const arcPath: PathModel = {
  nodes: [
    { anchor: { x: 0, y: 0 }, inHandle: { x: 0, y: 0 }, outHandle: { x: 0, y: 0 }, type: 'corner' },
    {
      anchor: { x: 100, y: 0 },
      inHandle: { x: 100, y: 0 },
      outHandle: { x: 100, y: 0 },
      type: 'corner',
    },
  ],
  segments: [{ kind: 'arc', rx: 50, ry: 50, rotation: 0, largeArc: 0, sweep: 1 }],
  closed: false,
};

/* ------------------------------------------------------------------ */
/* Tests                                                              */
/* ------------------------------------------------------------------ */

describe('hitTestPath — precedence (ticket 050 B1)', () => {
  it('tangent beats node AND segment (strict precedence)', () => {
    // (5,0) is the out handle of node 0 (dist 0), the node anchor is 5 units
    // away and the cubic runs through the point: the tangent must win.
    expect(hitTestPath(tightHandles, { x: 5, y: 0 }, 1)).toEqual({
      kind: 'tangent',
      nodeIndex: 0,
      side: 'out',
    });
    expect(hitTestPath(tightHandles, { x: 95, y: 0 }, 1)).toEqual({
      kind: 'tangent',
      nodeIndex: 1,
      side: 'in',
    });
  });

  it('node beats segment when both are in reach', () => {
    // The anchor of node 0 is also the endpoint of segment 0 → the node wins.
    expect(hitTestPath(openLine, { x: 0, y: 0 }, 1)).toEqual({ kind: 'node', nodeIndex: 0 });
    expect(hitTestPath(openLine, { x: 100, y: 0 }, 1)).toEqual({ kind: 'node', nodeIndex: 1 });
  });

  it('a point on the body (far from every node/tangent) reports the segment', () => {
    expect(hitTestPath(openLine, { x: 50, y: 0 }, 1)).toEqual({
      kind: 'segment',
      segmentIndex: 0,
    });
    expect(hitTestPath(tightHandles, { x: 50, y: 3 }, 1)).toEqual({
      kind: 'segment',
      segmentIndex: 0,
    });
  });
});

describe('hitTestPath — tolerance scales with the zoom', () => {
  it('the same point hits at zoom 1 (tol 8) and misses at zoom 4 (tol 2)', () => {
    const point = { x: 50, y: 6 }; // 6 document units above the line
    expect(PATH_HIT_TOLERANCE_PX).toBe(8);
    expect(hitTestPath(openLine, point, 1)).toEqual({ kind: 'segment', segmentIndex: 0 });
    expect(hitTestPath(openLine, point, 4)).toBeNull();
    // A point inside the tighter tolerance still hits at the high zoom.
    expect(hitTestPath(openLine, { x: 50, y: 1.5 }, 4)).toEqual({
      kind: 'segment',
      segmentIndex: 0,
    });
    // Boundary: exactly 8 units away counts at zoom 1, 8.1 does not.
    expect(hitTestPath(openLine, { x: 50, y: 8 }, 1)).toEqual({
      kind: 'segment',
      segmentIndex: 0,
    });
    expect(hitTestPath(openLine, { x: 50, y: 8.1 }, 1)).toBeNull();
  });
});

describe('hitTestPath — segment bodies', () => {
  it('a cubic is hit by sampling its curve (24 subdivisions)', () => {
    // Exact midpoint of `M 0 0 C 0 100 100 100 100 0`.
    expect(hitTestPath(curved, { x: 50, y: 75 }, 1)).toEqual({
      kind: 'segment',
      segmentIndex: 0,
    });
    expect(hitTestPath(curved, { x: 50, y: 80 }, 1)).toEqual({
      kind: 'segment',
      segmentIndex: 0,
    }); // 5 units off the curve, inside the tolerance
    expect(hitTestPath(curved, { x: 50, y: 95 }, 1)).toBeNull(); // ~20 units off
  });

  it('the implied closing edge is hit-testable and reports nodes.length - 1', () => {
    // Midpoint of the closing edge node2 → node0: both stored segments are
    // ~40 units away, so only the closing edge can answer.
    expect(hitTestPath(triangle, { x: 25, y: 40 }, 1)).toEqual({
      kind: 'segment',
      segmentIndex: 2,
    });
    // Stored segments keep their own indices.
    expect(hitTestPath(triangle, { x: 50, y: 0 }, 1)).toEqual({
      kind: 'segment',
      segmentIndex: 0,
    });
    expect(hitTestPath(triangle, { x: 75, y: 40 }, 1)).toEqual({
      kind: 'segment',
      segmentIndex: 1,
    });
  });
});

describe('hitTestPath — arcs are read-only', () => {
  it('an arc node never yields a tangent hit (its handles sit on the anchor)', () => {
    expect(hitTestPath(arcPath, { x: 0, y: 0 }, 1)).toEqual({ kind: 'node', nodeIndex: 0 });
    expect(hitTestPath(arcPath, { x: 5, y: 0 }, 1)).toEqual({ kind: 'node', nodeIndex: 0 });
    // Sweep through both anchors: the answer is never a tangent.
    for (let x = 0; x <= 100; x += 5) {
      const hit = hitTestPath(arcPath, { x, y: 0 }, 1);
      expect(hit?.kind === 'tangent').toBe(false);
    }
  });

  it('the arc interior is not sampled in B1: no segment hit either', () => {
    // (50,-50) lies ON the semicircle, yet arcs carry no editable geometry.
    expect(hitTestPath(arcPath, { x: 50, y: -50 }, 1)).toBeNull();
  });
});

describe('hitTestPath — misses', () => {
  it('points outside the model report null', () => {
    expect(hitTestPath(openLine, { x: 500, y: 500 }, 1)).toBeNull();
    expect(hitTestPath(openLine, { x: 50, y: 100 }, 4)).toBeNull();
    expect(hitTestPath(triangle, { x: 500, y: 500 }, 1)).toBeNull();
    expect(hitTestPath(curved, { x: 50, y: 400 }, 1)).toBeNull();
  });

  it('an empty model reports null for any point and zoom', () => {
    const empty: PathModel = { nodes: [], segments: [], closed: false };
    expect(hitTestPath(empty, { x: 0, y: 0 }, 1)).toBeNull();
    expect(hitTestPath(empty, { x: 10, y: 10 }, 0.5)).toBeNull();
  });
});
