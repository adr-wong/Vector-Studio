/**
 * shared/geometry/path-ops.ts — Pure editing operations over `PathModel`.
 *
 * Pure module: no DOM dependency. Reusable by host, worker, and MCP layers.
 * Implements the node/segment operations of the advanced path editing
 * (ticket 050 hito A2): split a segment (by parameter or by the closest
 * point to a click), delete a node reconnecting its neighbours, convert a
 * node's continuity class (corner/smooth/symmetric, with the documented
 * break/realign shortcuts), toggle the `Z` flag, and reverse the trace.
 *
 * Contract: every operation is pure — it never mutates the received model and
 * returns a NEW model, or `null` when the operation is rejected: an
 * out-of-range/non-integer index, `t` outside (0, 1), a click whose closest
 * point is not strictly interior, an adjacent arc segment (arcs keep raw
 * parameters and carry no handles: there is nothing to split or realign
 * through them), or a deletion below the minimum node count (2 open / 3
 * closed). The caller serializes the result with `serializePathModel` and
 * gates the `d` with `validatePathData` before committing it.
 *
 * Invariants preserved (see path-model.ts): `segments.length === nodes.length - 1`,
 * cubic `c1`/`c2` mirror the neighbouring node handles (moving a handle moves
 * the control point with it), straight sides keep their handle on the anchor,
 * and the implied `Z` closing edge stays straight (it stores no segment —
 * which also means it cannot be split: these operations only address stored
 * segments). Input models are assumed well-formed: the output of
 * `parsePathModel` or of a previous operation here.
 *
 * Strict TypeScript. No `any`.
 */

import type { PathModel, PathNode, PathNodeType, PathSeg } from './path-model.js';
import type { Point } from './points.js';

/* ------------------------------------------------------------------ */
/* Constants                                                          */
/* ------------------------------------------------------------------ */

/** Distance under which a handle counts as sitting on its anchor (path-model). */
const HANDLE_EPS = 1e-9;
/** Collinearity/length tolerance behind corner/smooth/symmetric (path-model). */
const SMOOTH_EPS = 1e-3;
/** Relative slack under which two forward tangents count as cancelling. */
const CANCEL_EPS = 1e-9;
/** Coarse samples of a cubic before the local refinement of a click. */
const COARSE_SAMPLES = 16;
/** t-window stop for the ternary refinement of `insertNodeOnSegment`. */
const REFINE_EPS = 1e-12;
/** A split closer than this to an endpoint would duplicate the endpoint node. */
const MIN_SPLIT_T = 1e-6;

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

function clonePoint(p: Point): Point {
  return { x: p.x, y: p.y };
}

function cloneNode(node: PathNode): PathNode {
  return {
    anchor: clonePoint(node.anchor),
    inHandle: clonePoint(node.inHandle),
    outHandle: clonePoint(node.outHandle),
    type: node.type,
  };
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

/** Deep copy of a model: operations build on this, never on the input. */
function cloneModel(model: PathModel): PathModel {
  return {
    nodes: model.nodes.map(cloneNode),
    segments: model.segments.map(cloneSeg),
    closed: model.closed,
  };
}

function isSamePoint(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) <= HANDLE_EPS && Math.abs(a.y - b.y) <= HANDLE_EPS;
}

function lerpPoint(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function distanceSquared(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

/**
 * Classify a node from its handles. Mirrors `classifyNode` in path-model.ts
 * (A1 keeps it module-private; duplicating it here — same constants — avoids
 * editing A1's file and keeps `type` consistent with `parsePathModel`).
 */
function classifyHandles(anchor: Point, inHandle: Point, outHandle: Point): PathNodeType {
  if (isSamePoint(inHandle, anchor) || isSamePoint(outHandle, anchor)) return 'corner';

  const vinX = inHandle.x - anchor.x;
  const vinY = inHandle.y - anchor.y;
  const voutX = outHandle.x - anchor.x;
  const voutY = outHandle.y - anchor.y;
  if (vinX * voutX + vinY * voutY >= 0) return 'corner';

  const lenIn = Math.hypot(vinX, vinY);
  const lenOut = Math.hypot(voutX, voutY);
  const cross = vinX * voutY - vinY * voutX;
  if (Math.abs(cross) > SMOOTH_EPS * Math.max(1, lenIn * lenOut)) return 'corner';

  return Math.abs(lenIn - lenOut) <= SMOOTH_EPS * Math.max(1, lenIn, lenOut)
    ? 'symmetric'
    : 'smooth';
}

/** `type` is inferred from the handles (path-model.ts) — call after moving them. */
function reclassify(node: PathNode): void {
  node.type = classifyHandles(node.anchor, node.inHandle, node.outHandle);
}

/* ------------------------------------------------------------------ */
/* insertNodeAtT                                                      */
/* ------------------------------------------------------------------ */

/**
 * Split `segments[segmentIndex]` at the parameter `t` ∈ (0, 1), inserting a
 * node at the exact split point while keeping the traced geometry identical:
 * a line splits at `lerp(p0, p1, t)`; a cubic through a de Casteljau split —
 * the two halves retrace `B(t·u)` and `B(t + v·(1−t))`, the same curve with
 * the same parameterization. Arc segments are read-only → `null`.
 *
 * `null`: index out of range or not an integer, `t` outside (0, 1) (`t` of 0
 * or 1 would duplicate an anchor; NaN fails both comparisons), or an arc.
 */
export function insertNodeAtT(model: PathModel, segmentIndex: number, t: number): PathModel | null {
  const { nodes, segments } = model;
  if (!Number.isInteger(segmentIndex) || segmentIndex < 0 || segmentIndex >= segments.length) {
    return null;
  }
  if (!(t > 0 && t < 1)) return null;

  const seg = segments[segmentIndex];
  // Splitting an arc would need an evaluator for its raw parameters; the
  // model carries none (handles only describe cubics) → read-only.
  if (seg.kind === 'arc') return null;

  const next = cloneModel(model);
  const start = nodes[segmentIndex].anchor;
  const end = nodes[segmentIndex + 1].anchor;

  if (seg.kind === 'line') {
    const anchor = lerpPoint(start, end, t);
    // Both new halves are straight, so the new node carries no curve on
    // either side: handles on the anchor, class `corner`.
    const newNode: PathNode = {
      anchor: clonePoint(anchor),
      inHandle: clonePoint(anchor),
      outHandle: clonePoint(anchor),
      type: 'corner',
    };
    next.nodes.splice(segmentIndex + 1, 0, newNode);
    next.segments.splice(segmentIndex, 1, { kind: 'line' }, { kind: 'line' });
    return next;
  }

  // Cubic: de Casteljau subdivision — `a..f` are the classic split points.
  const a = lerpPoint(start, seg.c1, t);
  const b = lerpPoint(seg.c1, seg.c2, t);
  const c = lerpPoint(seg.c2, end, t);
  const d = lerpPoint(a, b, t);
  const e = lerpPoint(b, c, t);
  const f = lerpPoint(d, e, t);

  const newNode: PathNode = {
    anchor: clonePoint(f),
    inHandle: clonePoint(d), // mirrors the left half's c2
    outHandle: clonePoint(e), // mirrors the right half's c1
    type: classifyHandles(f, d, e),
  };
  // Keep the handle ⇄ control mirrors in sync: the neighbours' handles move
  // onto the split controls (a and c), which shortens them — so their
  // continuity class may change too (symmetric → smooth at t ≠ 0.5).
  next.nodes[segmentIndex].outHandle = clonePoint(a);
  next.nodes[segmentIndex + 1].inHandle = clonePoint(c);
  reclassify(next.nodes[segmentIndex]);
  reclassify(next.nodes[segmentIndex + 1]);
  next.nodes.splice(segmentIndex + 1, 0, newNode);
  next.segments.splice(
    segmentIndex,
    1,
    { kind: 'cubic', c1: clonePoint(a), c2: clonePoint(d) },
    { kind: 'cubic', c1: clonePoint(e), c2: clonePoint(c) },
  );
  return next;
}

/* ------------------------------------------------------------------ */
/* insertNodeOnSegment                                                */
/* ------------------------------------------------------------------ */

/** Point of a cubic at `t` (de Casteljau). */
function cubicPointAt(p0: Point, c1: Point, c2: Point, p1: Point, t: number): Point {
  const a = lerpPoint(p0, c1, t);
  const b = lerpPoint(c1, c2, t);
  const c = lerpPoint(c2, p1, t);
  return lerpPoint(lerpPoint(a, b, t), lerpPoint(b, c, t), t);
}

/**
 * Parameter of the cubic point closest to `click`: a coarse sample picks the
 * right lobe of the (possibly multi-modal) distance function, then a ternary
 * search on it — unimodal inside that window — refines `t`. The result lies
 * in [0, 1]; the caller rejects it when it is not strictly interior.
 */
function closestTOnCubic(p0: Point, c1: Point, c2: Point, p1: Point, click: Point): number {
  let best = 0;
  let bestDist = Infinity;
  for (let k = 0; k <= COARSE_SAMPLES; k += 1) {
    const t = k / COARSE_SAMPLES;
    const d = distanceSquared(cubicPointAt(p0, c1, c2, p1, t), click);
    if (d < bestDist) {
      bestDist = d;
      best = t;
    }
  }

  const step = 1 / COARSE_SAMPLES;
  let lo = Math.max(0, best - step);
  let hi = Math.min(1, best + step);
  while (hi - lo > REFINE_EPS) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (
      distanceSquared(cubicPointAt(p0, c1, c2, p1, m1), click) <=
      distanceSquared(cubicPointAt(p0, c1, c2, p1, m2), click)
    ) {
      hi = m2;
    } else {
      lo = m1;
    }
  }
  return (lo + hi) / 2;
}

/**
 * Insert a node at the point of the segment closest to `clickPoint`: the
 * orthogonal projection onto a line, a coarse sample plus a local ternary
 * refinement on a cubic. The node always lands ON the curve — never on the
 * raw click — so the traced geometry stays identical.
 *
 * `null`: index out of range, non-finite click, arc segment, or a closest
 * point that is not strictly interior to the segment (at/near an endpoint the
 * node hit-test owns that spot; splitting there would duplicate it).
 */
export function insertNodeOnSegment(
  model: PathModel,
  segmentIndex: number,
  clickPoint: Point,
): PathModel | null {
  const { nodes, segments } = model;
  if (!Number.isInteger(segmentIndex) || segmentIndex < 0 || segmentIndex >= segments.length) {
    return null;
  }
  if (!Number.isFinite(clickPoint.x) || !Number.isFinite(clickPoint.y)) return null;

  const seg = segments[segmentIndex];
  if (seg.kind === 'arc') return null;

  const start = nodes[segmentIndex].anchor;
  const end = nodes[segmentIndex + 1].anchor;

  let t: number;
  if (seg.kind === 'line') {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const denom = dx * dx + dy * dy;
    // Orthogonal projection as a parameter (a degenerate line splits halfway).
    t = denom === 0 ? 0.5 : ((clickPoint.x - start.x) * dx + (clickPoint.y - start.y) * dy) / denom;
  } else {
    t = closestTOnCubic(start, seg.c1, seg.c2, end, clickPoint);
  }

  if (t <= MIN_SPLIT_T || t >= 1 - MIN_SPLIT_T) return null;
  return insertNodeAtT(model, segmentIndex, t);
}

/* ------------------------------------------------------------------ */
/* deleteNode                                                         */
/* ------------------------------------------------------------------ */

/**
 * Delete `nodes[nodeIndex]` and reconnect its two incident edges into ONE
 * segment: line + line → line; if either side is a cubic → cubic with `c1`
 * inherited from the previous segment when it was a cubic (otherwise the far
 * anchor) and `c2` from the next segment when it was a cubic (otherwise the
 * far anchor). A single cubic cannot retrace a straight side followed by a
 * curve exactly, so that blend is a documented approximation.
 *
 * An open-path endpoint has a single incident edge: the node and that edge
 * are dropped together, and the surviving neighbour loses that side (handle
 * back on its anchor, class re-inferred).
 *
 * `null`: index out of range, an adjacent arc (arcs cannot be merged — their
 * raw parameters cannot express the blend), fewer than 2 remaining nodes on
 * an open path / 3 on a closed one, or a merge that would have to become the
 * implied closing edge of a closed path as a cubic (that edge is always
 * straight, so the geometry would change — i.e. deleting an endpoint of a
 * closed path that sits next to a curve).
 */
export function deleteNode(model: PathModel, nodeIndex: number): PathModel | null {
  const { nodes, segments, closed } = model;
  const count = nodes.length;
  if (!Number.isInteger(nodeIndex) || nodeIndex < 0 || nodeIndex >= count) return null;
  // Minimum size: an open path keeps ≥ 2 nodes, a closed one ≥ 3 (a "closed"
  // path of 2 nodes would just trace the same edge back and forth).
  if (count - 1 < (closed ? 3 : 2)) return null;

  const hasPrevStored = nodeIndex > 0; // stored segment entering the node
  const hasNextStored = nodeIndex < count - 1; // stored segment leaving the node
  const implicitPrev = closed && nodeIndex === 0; // implied closing edge enters node 0
  const implicitNext = closed && nodeIndex === count - 1; // ... and leaves the last node

  // Arcs are read-only: no reconnection can flow through one.
  if (hasPrevStored && segments[nodeIndex - 1].kind === 'arc') return null;
  if (hasNextStored && segments[nodeIndex].kind === 'arc') return null;

  const hasIncoming = hasPrevStored || implicitPrev;
  const hasOutgoing = hasNextStored || implicitNext;
  const next = cloneModel(model);

  if (hasIncoming && hasOutgoing) {
    // The merged edge spans the far anchor of the incoming side to the far
    // anchor of the outgoing side (on a closed path the implied closing edge
    // supplies the missing side of node 0 / the last node).
    const startNode = next.nodes[hasPrevStored ? nodeIndex - 1 : count - 1];
    const endNode = next.nodes[hasNextStored ? nodeIndex + 1 : 0];
    const incoming = hasPrevStored ? next.segments[nodeIndex - 1] : null;
    const outgoing = hasNextStored ? next.segments[nodeIndex] : null;

    let merged: PathSeg;
    if (incoming?.kind !== 'cubic' && outgoing?.kind !== 'cubic') {
      merged = { kind: 'line' };
    } else {
      const c1 =
        incoming?.kind === 'cubic' ? clonePoint(incoming.c1) : clonePoint(startNode.anchor);
      const c2 = outgoing?.kind === 'cubic' ? clonePoint(outgoing.c2) : clonePoint(endNode.anchor);
      merged = { kind: 'cubic', c1, c2 };
    }

    // The implied closing edge is always straight. Deleting an endpoint of a
    // closed path folds both incident edges into that closing edge, so a
    // cubic merge would silently change the traced geometry → reject it.
    if ((implicitPrev || implicitNext) && merged.kind !== 'line') return null;

    if (implicitPrev) {
      // node 0 of a closed path: the merged edge becomes the new closing edge
      // (never stored), so only the old first segment goes away. No handle
      // moves: the merge had to be a straight line, so the sides that changed
      // already carry degenerate handles.
      next.nodes.splice(0, 1);
      next.segments.splice(0, 1);
    } else if (implicitNext) {
      // last node of a closed path: the symmetric case.
      next.nodes.splice(count - 1, 1);
      next.segments.splice(count - 2, 1);
    } else {
      // Interior node: the merged edge replaces both stored segments. For a
      // well-formed input the neighbour handles keep their values (a line side
      // already sits on its anchor, a cubic side keeps its own control), so
      // this only normalizes a stray handle.
      if (merged.kind === 'cubic') {
        startNode.outHandle = clonePoint(merged.c1);
        endNode.inHandle = clonePoint(merged.c2);
      } else {
        startNode.outHandle = clonePoint(startNode.anchor);
        endNode.inHandle = clonePoint(endNode.anchor);
      }
      next.nodes.splice(nodeIndex, 1);
      next.segments.splice(nodeIndex - 1, 2, merged);
    }
    return next;
  }

  // Open-path endpoint — exactly one incident side exists here (an interior
  // node or a closed-path end would have both): drop the node with its only
  // segment and pull the surviving neighbour's handle back onto its anchor.
  if (nodeIndex === 0) {
    next.nodes.splice(0, 1);
    next.segments.splice(0, 1);
    const neighbour = next.nodes[0];
    neighbour.inHandle = clonePoint(neighbour.anchor);
    reclassify(neighbour);
  } else {
    next.nodes.splice(count - 1, 1);
    next.segments.splice(count - 2, 1);
    const neighbour = next.nodes[next.nodes.length - 1];
    neighbour.outHandle = clonePoint(neighbour.anchor);
    reclassify(neighbour);
  }
  return next;
}

/* ------------------------------------------------------------------ */
/* convertNode                                                        */
/* ------------------------------------------------------------------ */

/**
 * Convert the continuity class of `nodes[nodeIndex]`:
 * - `corner`: the handles keep their positions (they just stop being tied).
 * - `smooth`: in/out become collinear and opposite around the anchor, along
 *   the normalized sum of the forward tangents (in→anchor and anchor→out),
 *   preserving each side's length; when the two cancel (a cusp) the direction
 *   of the active outgoing side is kept. A handle sitting on its anchor (a
 *   straight side) stays there.
 * - `symmetric`: as `smooth`, but the movable sides take the arithmetic mean
 *   of their current lengths (degenerate/missing sides never grow a handle,
 *   so they are excluded from the mean and stay on the anchor).
 *
 * On the ends of an open path the side without a segment stays degenerate
 * (== anchor). When a stored cubic follows the new handles, its `c1`/`c2`
 * move with them, so the rendered curve matches the handles.
 *
 * `null`: index out of range, or an adjacent arc — an arc carries raw
 * parameters instead of handles, so there is no tangent to realign.
 */
export function convertNode(
  model: PathModel,
  nodeIndex: number,
  to: PathNodeType,
): PathModel | null {
  const { nodes, segments, closed } = model;
  if (!Number.isInteger(nodeIndex) || nodeIndex < 0 || nodeIndex >= nodes.length) return null;

  const count = nodes.length;
  // Sides that exist: on a closed path every node has both (one may be the
  // implied closing edge — straight, and it stores no segment).
  const hasIn = nodeIndex > 0 || closed;
  const hasOut = nodeIndex < count - 1 || closed;
  const inSeg = nodeIndex > 0 ? segments[nodeIndex - 1] : null;
  const outSeg = nodeIndex < count - 1 ? segments[nodeIndex] : null;

  // Arcs store raw parameters instead of handles: nothing to realign.
  if (inSeg?.kind === 'arc' || outSeg?.kind === 'arc') return null;

  const next = cloneModel(model);
  const node = next.nodes[nodeIndex];
  const anchor = node.anchor;

  if (to === 'corner') {
    // The handles keep their positions; only the continuity class changes.
    node.type = 'corner';
    return next;
  }

  // Forward tangents of the sides that exist (a side without a segment, or a
  // handle sitting on its anchor, contributes the zero vector).
  const fwdIn = hasIn
    ? { x: anchor.x - node.inHandle.x, y: anchor.y - node.inHandle.y }
    : { x: 0, y: 0 };
  const fwdOut = hasOut
    ? { x: node.outHandle.x - anchor.x, y: node.outHandle.y - anchor.y }
    : { x: 0, y: 0 };
  const magIn = Math.hypot(fwdIn.x, fwdIn.y);
  const magOut = Math.hypot(fwdOut.x, fwdOut.y);
  const magTotal = magIn + magOut;
  const sumX = fwdIn.x + fwdOut.x;
  const sumY = fwdIn.y + fwdOut.y;
  const magSum = Math.hypot(sumX, sumY);

  // Direction of the new tangent: the normalized sum of the forward tangents.
  let dir: Point | null = null;
  if (magTotal > 0) {
    if (magSum <= CANCEL_EPS * magTotal) {
      // The tangents cancel (a cusp): keep the direction of the active
      // outgoing side (magOut > 0 here — cancellation with magOut = 0 would
      // need magIn = 0 too, which magTotal > 0 excludes).
      if (magOut > 0) dir = { x: fwdOut.x / magOut, y: fwdOut.y / magOut };
    } else {
      dir = { x: sumX / magSum, y: sumY / magSum };
    }
  }

  const lenIn = hasIn ? distance(node.inHandle, anchor) : 0;
  const lenOut = hasOut ? distance(node.outHandle, anchor) : 0;
  const degIn = !hasIn || isSamePoint(node.inHandle, anchor);
  const degOut = !hasOut || isSamePoint(node.outHandle, anchor);

  // Symmetric: the movable sides share the mean of their current lengths.
  let meanLen = 0;
  if (to === 'symmetric') {
    let sum = 0;
    let active = 0;
    if (!degIn) {
      sum += lenIn;
      active += 1;
    }
    if (!degOut) {
      sum += lenOut;
      active += 1;
    }
    if (active > 0) meanLen = sum / active;
  }

  const targetIn = degIn ? 0 : to === 'symmetric' ? meanLen : lenIn;
  const targetOut = degOut ? 0 : to === 'symmetric' ? meanLen : lenOut;

  if (dir !== null) {
    node.inHandle = degIn
      ? clonePoint(anchor)
      : { x: anchor.x - dir.x * targetIn, y: anchor.y - dir.y * targetIn };
    node.outHandle = degOut
      ? clonePoint(anchor)
      : { x: anchor.x + dir.x * targetOut, y: anchor.y + dir.y * targetOut };
  } else {
    // No tangent to align (every existing side is degenerate): only the sides
    // without a segment are pinned to the anchor.
    node.inHandle = clonePoint(anchor);
    node.outHandle = clonePoint(anchor);
  }
  node.type = to;

  // The rendering controls follow the handles (path-model invariant).
  if (nodeIndex > 0) {
    const seg = next.segments[nodeIndex - 1];
    if (seg.kind === 'cubic') seg.c2 = clonePoint(node.inHandle);
  }
  if (nodeIndex < count - 1) {
    const seg = next.segments[nodeIndex];
    if (seg.kind === 'cubic') seg.c1 = clonePoint(node.outHandle);
  }
  return next;
}

/* ------------------------------------------------------------------ */
/* breakTangent / realignTangent                                      */
/* ------------------------------------------------------------------ */

/**
 * Break the tangent at a node: documented shortcut for
 * `convertNode(model, nodeIndex, 'corner')` — the in/out handles become
 * independent while keeping their positions (and inherit its `null` gates).
 */
export function breakTangent(model: PathModel, nodeIndex: number): PathModel | null {
  return convertNode(model, nodeIndex, 'corner');
}

/**
 * Realign the tangent at a node: documented shortcut for
 * `convertNode(model, nodeIndex, 'smooth')` — the in/out handles become
 * collinear and opposite (and inherit its `null` gates).
 */
export function realignTangent(model: PathModel, nodeIndex: number): PathModel | null {
  return convertNode(model, nodeIndex, 'smooth');
}

/* ------------------------------------------------------------------ */
/* setClosed                                                          */
/* ------------------------------------------------------------------ */

/**
 * Open or close the path: adds/retires the implied `Z`. Nodes and segments
 * are never touched — the closing edge joins two existing anchors, so the
 * traced shape (and its bounding box) never changes. There is no rejection
 * condition today; the `null` union keeps the operation family uniform for
 * the caller's single gate.
 */
export function setClosed(model: PathModel, closed: boolean): PathModel | null {
  const next = cloneModel(model);
  next.closed = closed;
  return next;
}

/* ------------------------------------------------------------------ */
/* reversePath                                                        */
/* ------------------------------------------------------------------ */

/** One segment traversed backwards: controls swap, the arc sweep flips. */
function reverseSeg(seg: PathSeg): PathSeg {
  switch (seg.kind) {
    case 'line':
      return { kind: 'line' };
    case 'cubic':
      // Travelling backwards: the old exit control becomes the new entry one.
      return { kind: 'cubic', c1: clonePoint(seg.c2), c2: clonePoint(seg.c1) };
    case 'arc':
      // Same ellipse, opposite direction: `sweep` flips (0 ↔ 1) while rx, ry,
      // rotation and largeArc stay — the endpoints (owned by the nodes) swap.
      return {
        kind: 'arc',
        rx: seg.rx,
        ry: seg.ry,
        rotation: seg.rotation,
        largeArc: seg.largeArc,
        sweep: seg.sweep === 1 ? 0 : 1,
      };
  }
}

/**
 * Reverse the trace direction: nodes come back in opposite order with their
 * in/out handles swapped, segments come back in opposite order with `c1`/`c2`
 * swapped (line → line, arc → arc with `sweep` flipped). The traced geometry
 * is identical, traversed the other way. There is no rejection condition
 * today; see `setClosed` on the `null` union.
 */
export function reversePath(model: PathModel): PathModel | null {
  const { nodes, segments, closed } = model;

  const nextNodes: PathNode[] = [];
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const src = nodes[i];
    nextNodes.push({
      anchor: clonePoint(src.anchor),
      inHandle: clonePoint(src.outHandle), // in ↔ out swap
      outHandle: clonePoint(src.inHandle),
      type: src.type, // the class is symmetric under the swap
    });
  }

  // The segment order reverses along with the nodes: `segments[j]` must keep
  // joining `nodes[j]` → `nodes[j + 1]` of the reversed model.
  return { nodes: nextNodes, segments: segments.map(reverseSeg).reverse(), closed };
}
