/**
 * host/ui/path-hits.ts — Pure hit test for the advanced path editing (ticket 050, hito B1).
 *
 * Pure module: no DOM dependency (same contract as the shared geometry
 * modules). Given the editable `PathModel` (A1) and a pointer in DOCUMENT
 * coordinates, it reports what sits under the cursor with a strict
 * precedence — tangent (drag handle) > node (anchor) > segment (path body) —
 * so the hover highlight painted by the canvas always matches what a future
 * pointerdown (B2) will pick.
 *
 * Tolerance mirrors the canvas rule for draft vertices
 * (`DRAW_VERTEX_TOLERANCE_PX` in canvas.ts): 8 screen pixels divided by the
 * current zoom, so the feel is identical at every zoom level. The constant is
 * replicated (not imported) to keep this module free of any host dependency.
 *
 * Segment geometry: a straight side uses the exact orthogonal distance to the
 * segment; a cubic is approximated by sampling its Bézier (24 subdivisions)
 * and keeping the minimum distance to those samples. Arc segments are
 * read-only (path-model.ts: they carry no handles) and their interior is not
 * sampled — hovering an arc body simply reports no segment hit.
 *
 * Strict TypeScript. No `any`.
 */

import type { PathModel, PathSeg } from '../../shared/geometry/path-model.js';
import type { Point } from '../../shared/geometry/points.js';

/* ------------------------------------------------------------------ */
/* Types                                                              */
/* ------------------------------------------------------------------ */

/** Which side of a node a tangent (drag handle) belongs to. */
export type PathTangentSide = 'in' | 'out';

/** What the path hit test found at a document point (B1 routing contract). */
export type PathHit =
  | { kind: 'tangent'; nodeIndex: number; side: PathTangentSide }
  | { kind: 'node'; nodeIndex: number }
  | { kind: 'segment'; segmentIndex: number };

/* ------------------------------------------------------------------ */
/* Constants                                                          */
/* ------------------------------------------------------------------ */

/** Screen-pixel hit tolerance — the same value as canvas.ts's
 * `DRAW_VERTEX_TOLERANCE_PX`, replicated with the same rule (8 px / zoom)
 * so the hover feel stays in sync with the draw-vertex feel. */
export const PATH_HIT_TOLERANCE_PX = 8;

/** Subdivisions used to approximate a cubic when hit testing it. */
const CUBIC_SUBDIVISIONS = 24;

/** Distance under which a handle counts as sitting on its anchor
 * (same epsilon as path-model.ts `HANDLE_EPS`). */
const HANDLE_EPS = 1e-9;

/* ------------------------------------------------------------------ */
/* hitTestPath                                                        */
/* ------------------------------------------------------------------ */

/**
 * Hit test a path model at `pointDoc` (document coords) with a tolerance of
 * `PATH_HIT_TOLERANCE_PX / zoom`.
 *
 * Precedence is strict: an active tangent wins over the node under it, and a
 * node wins over the segment it terminates. `null` means "nothing of the path
 * lies within the tolerance".
 */
export function hitTestPath(model: PathModel, pointDoc: Point, zoom: number): PathHit | null {
  const tol = toleranceDoc(zoom);
  const { nodes, segments, closed } = model;

  // 1) Tangents (drag handles) first. Only ACTIVE handles count: one sitting
  //    on its anchor carries no curve (and is never painted), which also
  //    keeps arc nodes — read-only, handles always on the anchor — out of
  //    this branch.
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (isActiveHandle(node.inHandle, node.anchor) && distance(pointDoc, node.inHandle) <= tol) {
      return { kind: 'tangent', nodeIndex: i, side: 'in' };
    }
    if (isActiveHandle(node.outHandle, node.anchor) && distance(pointDoc, node.outHandle) <= tol) {
      return { kind: 'tangent', nodeIndex: i, side: 'out' };
    }
  }

  // 2) Nodes (anchors).
  for (let i = 0; i < nodes.length; i += 1) {
    if (distance(pointDoc, nodes[i].anchor) <= tol) {
      return { kind: 'node', nodeIndex: i };
    }
  }

  // 3) Segment bodies: the nearest one within the tolerance wins (a straight
  //    side by orthogonal distance, a cubic over its sampled curve).
  let bestIndex = -1;
  let bestDistance = Infinity;
  for (let i = 0; i < segments.length && i + 1 < nodes.length; i += 1) {
    const d = segmentDistance(segments[i], nodes[i].anchor, nodes[i + 1].anchor, pointDoc);
    if (d <= tol && d < bestDistance) {
      bestDistance = d;
      bestIndex = i;
    }
  }
  // The implied closing edge of a closed path (last node → first node) is not
  // stored as a segment but IS hit-testable: it reports its own index,
  // `nodes.length - 1` (== `segments.length` for a well-formed model).
  if (closed && nodes.length >= 2) {
    const d = distanceToSegment(pointDoc, nodes[nodes.length - 1].anchor, nodes[0].anchor);
    if (d <= tol && d < bestDistance) {
      bestDistance = d;
      bestIndex = nodes.length - 1;
    }
  }
  return bestIndex >= 0 ? { kind: 'segment', segmentIndex: bestIndex } : null;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

/** Tolerance in document units: the shared 8 px divided by the zoom (the
 * `nearDrawVertex` rule of canvas.ts). A non-positive or non-finite zoom —
 * only reachable through `setZoom` — would give an infinite (or negative)
 * radius, so it falls back to 1 to keep the result well-defined. */
function toleranceDoc(zoom: number): number {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return PATH_HIT_TOLERANCE_PX / safeZoom;
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** A handle only counts as a tangent target when it sits off its anchor. */
function isActiveHandle(handle: Point, anchor: Point): boolean {
  return distance(handle, anchor) > HANDLE_EPS;
}

/** Exact orthogonal distance from `p` to the segment `a`→`b` (clamped to it). */
function distanceToSegment(p: Point, a: Point, b: Point): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lengthSquared = vx * vx + vy * vy;
  if (lengthSquared === 0) return distance(p, a);
  const projection = ((p.x - a.x) * vx + (p.y - a.y) * vy) / lengthSquared;
  const t = Math.min(1, Math.max(0, projection));
  return distance(p, { x: a.x + t * vx, y: a.y + t * vy });
}

/** Distance from `p` to a stored segment running between anchors `a` and `b`. */
function segmentDistance(seg: PathSeg, a: Point, b: Point, p: Point): number {
  if (seg.kind === 'line') return distanceToSegment(p, a, b);
  // Arcs are read-only and not sampled in B1 (see the file header).
  if (seg.kind === 'arc') return Infinity;

  // Sample the cubic (24 subdivisions → 25 points → 24 chords) and keep the
  // minimum orthogonal distance to those chords.
  let minimum = Infinity;
  let previous = a;
  for (let step = 1; step <= CUBIC_SUBDIVISIONS; step += 1) {
    const current = cubicAt(a, seg.c1, seg.c2, b, step / CUBIC_SUBDIVISIONS);
    const d = distanceToSegment(p, previous, current);
    if (d < minimum) minimum = d;
    previous = current;
  }
  return minimum;
}

/** Point at parameter `t` of the cubic (p0, c1, c2, p3). */
function cubicAt(p0: Point, c1: Point, c2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  const w0 = u * u * u;
  const w1 = 3 * u * u * t;
  const w2 = 3 * u * t * t;
  const w3 = t * t * t;
  return {
    x: w0 * p0.x + w1 * c1.x + w2 * c2.x + w3 * p3.x,
    y: w0 * p0.y + w1 * c1.y + w2 * c2.y + w3 * p3.y,
  };
}
