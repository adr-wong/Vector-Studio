/**
 * shared/geometry/path-model.ts — Editable node/segment model for SVG paths.
 *
 * Pure module: no DOM dependency. Reusable by host, worker, and MCP layers.
 * `parsePathModel` turns a single-subpath `d` into absolute nodes (anchor +
 * in/out handles + corner/smooth/symmetric type) plus line/cubic/arc segments;
 * `serializePathModel` renders the model back to `d`. Arcs keep their raw
 * parameters so `A` round-trips unchanged. Editing operations (insert/delete
 * node, split, reverse, ...) arrive in a later task — this module only owns the
 * model shape and the `d` ⇄ model conversion.
 *
 * Invariants (any editing operation must preserve them):
 * - `segments.length === nodes.length - 1`: `segments[i]` joins `nodes[i]` to
 *   `nodes[i + 1]`. The `Z` closing edge is implied by `closed`, not stored.
 * - Cubic `c1` mirrors `nodes[i].outHandle` and `c2` mirrors
 *   `nodes[i + 1].inHandle` (handles are the editing surface, c1/c2 the
 *   rendering data — keep both sides in sync).
 * - A handle equals its anchor when that side carries no curve.
 *
 * Unsupported input → `null`: empty/invalid `d`, several subpaths (an
 * intermediate `M`), or drawing commands after `Z`.
 *
 * Strict TypeScript. No `any`.
 */

import { parsePathData, validatePathData } from './path-data.js';
import type { Point } from './points.js';

/* ------------------------------------------------------------------ */
/* Types                                                              */
/* ------------------------------------------------------------------ */

/** Continuity class of a node, inferred from its handle geometry. */
export type PathNodeType = 'corner' | 'smooth' | 'symmetric';

/** A path node: anchor plus absolute in/out handles and its continuity type. */
export interface PathNode {
  /** Anchor point (absolute coordinates). */
  anchor: Point;
  /** Incoming handle; equals `anchor` when the incoming segment is straight. */
  inHandle: Point;
  /** Outgoing handle; equals `anchor` when the outgoing segment is straight. */
  outHandle: Point;
  /** Continuity class inferred from the handles. */
  type: PathNodeType;
}

/** Straight segment (`L`). */
export interface LineSeg {
  kind: 'line';
}

/** Cubic segment (`C`) with absolute control points. */
export interface CubicSeg {
  kind: 'cubic';
  c1: Point;
  c2: Point;
}

/** Arc segment (`A`) holding the raw SVG parameters (round-trip fidelity). */
export interface ArcSeg {
  kind: 'arc';
  rx: number;
  ry: number;
  /** x-axis-rotation in degrees, exactly as written in `d`. */
  rotation: number;
  largeArc: 0 | 1;
  sweep: 0 | 1;
}

/** A segment between two consecutive nodes. */
export type PathSeg = LineSeg | CubicSeg | ArcSeg;

/** Editable model of a single-subpath SVG path. */
export interface PathModel {
  /** Nodes in path order; `segments[i]` joins `nodes[i]` to `nodes[i + 1]`. */
  nodes: PathNode[];
  /** Segments between consecutive nodes (length is `nodes.length - 1`). */
  segments: PathSeg[];
  /** Presence of `Z` — the closing edge back to `nodes[0]` is implied. */
  closed: boolean;
}

/* ------------------------------------------------------------------ */
/* Constants                                                          */
/* ------------------------------------------------------------------ */

/** Distance under which a handle counts as sitting on its anchor. */
const HANDLE_EPS = 1e-9;
/** Tolerance for the collinearity/length tests behind smooth/symmetric. */
const SMOOTH_EPS = 1e-3;
const SERIALIZE_PRECISION = 4;

/* ------------------------------------------------------------------ */
/* Number formatting                                                  */
/* ------------------------------------------------------------------ */

/** Format a number with up to 4 decimals, no trailing zeros (points.ts style). */
function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  const rounded = Math.round(n * 10 ** SERIALIZE_PRECISION) / 10 ** SERIALIZE_PRECISION;
  return rounded
    .toFixed(SERIALIZE_PRECISION)
    .replace(/(\.\d*?[1-9])0+$/, '$1')
    .replace(/\.0+$/, '');
}

/** Format a point as `x y` (the `serializePoints` single-point style). */
function formatPoint(p: Point): string {
  return `${formatNumber(p.x)} ${formatNumber(p.y)}`;
}

function isSamePoint(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) <= HANDLE_EPS && Math.abs(a.y - b.y) <= HANDLE_EPS;
}

/* ------------------------------------------------------------------ */
/* parsePathModel                                                     */
/* ------------------------------------------------------------------ */

/**
 * Parse a path `d` into an editable model, or `null` when `validatePathData`
 * rejects it or it is not representable (several subpaths, drawing after `Z`).
 *
 * Everything is normalized to absolute coordinates: H/V become straight
 * segments, implicit moveto repetition becomes L, and S/Q/T become the exactly
 * equivalent cubic (same geometry, same parameterization — S reflects the
 * previous control point, Q/T are degree-elevated with c = p + 2/3·(q − p)).
 * Arc segments keep their raw parameters.
 */
export function parsePathModel(d: string): PathModel | null {
  if (!d.trim()) return null;
  if (!validatePathData(d).ok) return null;

  const parsed = parsePathData(d);
  if (parsed.error || parsed.segments.length === 0) return null;

  const cmds = parsed.segments;
  // One subpath only: a second (intermediate) M has no representation here.
  if (cmds.filter((seg) => seg.cmd === 'M').length > 1) return null;

  const nodes: PathNode[] = [];
  const segments: PathSeg[] = [];
  let cx = 0;
  let cy = 0;
  let closed = false;
  // Previous curve control, needed to reflect S/T handles (SVG rules).
  let lastKind: 'cubic' | 'quad' | 'other' = 'other';
  let lastCtrlX = 0;
  let lastCtrlY = 0;

  // `nodes` is never empty here: validatePathData guarantees an initial M.
  const pushLine = (x: number, y: number): void => {
    segments.push({ kind: 'line' });
    nodes.push(createNode(x, y));
    cx = x;
    cy = y;
  };

  const pushCubic = (c1: Point, c2: Point, x: number, y: number): void => {
    nodes[nodes.length - 1].outHandle = { x: c1.x, y: c1.y };
    segments.push({ kind: 'cubic', c1: { x: c1.x, y: c1.y }, c2: { x: c2.x, y: c2.y } });
    const node = createNode(x, y);
    node.inHandle = { x: c2.x, y: c2.y };
    nodes.push(node);
    cx = x;
    cy = y;
  };

  for (const seg of cmds) {
    const { cmd, absolute, params } = seg;

    if (cmd === 'Z') {
      closed = true;
      lastKind = 'other';
      continue;
    }
    // Drawing after Z would leave the linear chain — not representable.
    if (closed) return null;

    if (cmd === 'M') {
      // The single moveto is always the first command; its pair is absolute
      // even when written lowercase (SVG initial-m rule).
      cx = params[0];
      cy = params[1];
      nodes.push(createNode(cx, cy));
      lastKind = 'other';
      continue;
    }

    const ax = (v: number): number => (absolute ? v : cx + v);
    const ay = (v: number): number => (absolute ? v : cy + v);

    switch (cmd) {
      case 'L':
        pushLine(ax(params[0]), ay(params[1]));
        lastKind = 'other';
        break;
      case 'H':
        pushLine(ax(params[0]), cy);
        lastKind = 'other';
        break;
      case 'V':
        pushLine(cx, ay(params[0]));
        lastKind = 'other';
        break;
      case 'C': {
        const c1 = { x: ax(params[0]), y: ay(params[1]) };
        const c2 = { x: ax(params[2]), y: ay(params[3]) };
        pushCubic(c1, c2, ax(params[4]), ay(params[5]));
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
        pushCubic(c1, c2, ax(params[2]), ay(params[3]));
        lastKind = 'cubic';
        lastCtrlX = c2.x;
        lastCtrlY = c2.y;
        break;
      }
      case 'Q': {
        const q = { x: ax(params[0]), y: ay(params[1]) };
        const end = { x: ax(params[2]), y: ay(params[3]) };
        const { c1, c2 } = quadToCubic({ x: cx, y: cy }, q, end);
        pushCubic(c1, c2, end.x, end.y);
        lastKind = 'quad';
        lastCtrlX = q.x;
        lastCtrlY = q.y;
        break;
      }
      case 'T': {
        const q =
          lastKind === 'quad' ? { x: 2 * cx - lastCtrlX, y: 2 * cy - lastCtrlY } : { x: cx, y: cy };
        const end = { x: ax(params[0]), y: ay(params[1]) };
        const { c1, c2 } = quadToCubic({ x: cx, y: cy }, q, end);
        pushCubic(c1, c2, end.x, end.y);
        lastKind = 'quad';
        lastCtrlX = q.x;
        lastCtrlY = q.y;
        break;
      }
      case 'A': {
        // rx ry rotation largeArc sweep x y — only x/y are relative.
        const end = { x: ax(params[5]), y: ay(params[6]) };
        segments.push({
          kind: 'arc',
          rx: params[0],
          ry: params[1],
          rotation: params[2],
          largeArc: params[3] === 1 ? 1 : 0,
          sweep: params[4] === 1 ? 1 : 0,
        });
        nodes.push(createNode(end.x, end.y));
        cx = end.x;
        cy = end.y;
        lastKind = 'other';
        break;
      }
      default:
        // Unreachable: the grammar has no command beyond M L H V C S Q T A Z.
        return null;
    }
  }

  for (const node of nodes) {
    node.type = classifyNode(node);
  }

  return { nodes, segments, closed };
}

function createNode(x: number, y: number): PathNode {
  return {
    anchor: { x, y },
    inHandle: { x, y },
    outHandle: { x, y },
    type: 'corner',
  };
}

/** Degree-elevate a quadratic (p0, q, p2) to the exactly equivalent cubic. */
function quadToCubic(p0: Point, q: Point, p2: Point): { c1: Point; c2: Point } {
  return {
    c1: { x: p0.x + (2 / 3) * (q.x - p0.x), y: p0.y + (2 / 3) * (q.y - p0.y) },
    c2: { x: p2.x + (2 / 3) * (q.x - p2.x), y: p2.y + (2 / 3) * (q.y - p2.y) },
  };
}

/**
 * Classify a node from its handles: no handle on a side → corner; handles on
 * the same side of the anchor → cusp → corner; collinear but mirrored with
 * different lengths → smooth; collinear and mirrored with equal lengths →
 * symmetric.
 */
function classifyNode(node: PathNode): PathNodeType {
  const { anchor, inHandle, outHandle } = node;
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

/* ------------------------------------------------------------------ */
/* serializePathModel                                                 */
/* ------------------------------------------------------------------ */

/**
 * Serialize a model back to `d`: `M x y` + `L`/`C`/`A` segments + a final `Z`
 * only when `closed`. Numbers use the `serializePoints` format (up to 4
 * decimals, no trailing zeros); arcs emit their raw parameters; a cubic whose
 * both controls sit on its anchors degrades to `L`. Callers must gate the
 * result with `validatePathData` before committing it to the document.
 */
export function serializePathModel(model: PathModel): string {
  const { nodes, segments, closed } = model;
  if (nodes.length === 0) return '';

  let d = `M ${formatPoint(nodes[0].anchor)}`;
  // The `i + 1 < nodes.length` guard only trips on a malformed model; a
  // well-formed one (segments.length === nodes.length - 1) never reaches it.
  for (let i = 0; i < segments.length && i + 1 < nodes.length; i += 1) {
    const seg = segments[i];
    const start = nodes[i].anchor;
    const end = nodes[i + 1].anchor;
    if (seg.kind === 'arc') {
      d += ` A ${formatNumber(seg.rx)} ${formatNumber(seg.ry)} ${formatNumber(seg.rotation)} ${seg.largeArc} ${seg.sweep} ${formatPoint(end)}`;
    } else if (seg.kind === 'cubic' && !(isSamePoint(seg.c1, start) && isSamePoint(seg.c2, end))) {
      d += ` C ${formatPoint(seg.c1)} ${formatPoint(seg.c2)} ${formatPoint(end)}`;
    } else {
      d += ` L ${formatPoint(end)}`;
    }
  }
  return closed ? `${d} Z` : d;
}
