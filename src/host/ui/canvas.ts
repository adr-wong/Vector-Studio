/**
 * host/ui/canvas.ts — SVG canvas renderer with selection indicators and pointer interaction.
 *
 * Renders the DocumentGraph's document as inline SVG, paints selection boxes around
 * selected elements, and handles pointer-driven selection + move. Zoom/pan are view-only
 * (document coordinates never change).
 *
 * Strict TypeScript. No `any`.
 */

import type { DocumentGraph } from '../scene-graph/graph.js';
import type { Selection } from '../scene-graph/selection.js';
import type { Element, ReferenceImage } from '../../shared/model.js';
import { snapAngle } from '../../shared/geometry/snap-angle.js';
import { serializePoints, type Point } from '../../shared/geometry/points.js';
import { validatePathData } from '../../shared/geometry/path-data.js';
import {
  parsePathModel,
  serializePathModel,
  type PathModel,
  type PathNode,
  type PathNodeType,
} from '../../shared/geometry/path-model.js';
import {
  breakTangent,
  convertNode,
  deleteNode,
  insertNodeAtT,
  insertNodeOnSegment,
  realignTangent,
  reversePath,
  setClosed,
} from '../../shared/geometry/path-ops.js';
import { getElementBounds } from '../scene-graph/transform.js';
import { hitTestPath, type PathHit, type PathTangentSide } from './path-hits.js';
import {
  PathContextMenu,
  type PathContextMenuTarget,
  type PathMenuAction,
} from './path-context-menu.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** CSS class names used by the canvas. */
const CLASSES = {
  wrapper: 'vs-canvas-wrapper',
  svg: 'vs-canvas-svg',
  viewport: 'vs-canvas-viewport',
  selection: 'vs-canvas-selection',
  handle: 'vs-canvas-handle',
  element: 'vs-canvas-element',
  reference: 'vs-canvas-reference',
  marquee: 'vs-canvas-marquee',
  draw: 'vs-canvas-draw',
  drawGhost: 'vs-canvas-draw-ghost',
  drawTangentLine: 'vs-canvas-draw-tangent-line',
  drawTangentHandle: 'vs-canvas-draw-tangent-handle',
  pathHandle: 'vs-canvas-path-handle',
  pathTangentLine: 'vs-canvas-path-tangent-line',
};

/** An entry of the interleaved paint order (elements + reference images). */
type PaintItem =
  | { kind: 'element'; z: number; element: Element }
  | { kind: 'ref'; z: number; ref: ReferenceImage };

/** What the geometric hit test found at a document point. */
type HitTarget = { kind: 'element'; element: Element } | { kind: 'ref'; ref: ReferenceImage };

/** Modifier semantics of a marquee gesture (Phase 4.6 A3): how the touched
 * elements combine with the selection captured at pointerdown. */
type MarqueeMode = 'replace' | 'add' | 'toggle';

/** Hover target of the path overlay (ticket 050 B1): the hit reported by
 * `hitTestPath` plus the path element it was computed against — the id keeps
 * a stale target from ever highlighting another element. */
type PathHover = { elementId: string; hit: PathHit } | null;

/** Structural equality of two hover targets (drives the repaint-on-change rule). */
function samePathHover(a: PathHover, b: PathHover): boolean {
  if (a === null || b === null) return a === b;
  if (a.elementId !== b.elementId || a.hit.kind !== b.hit.kind) return false;
  if (a.hit.kind === 'tangent' && b.hit.kind === 'tangent') {
    return a.hit.nodeIndex === b.hit.nodeIndex && a.hit.side === b.hit.side;
  }
  if (a.hit.kind === 'node' && b.hit.kind === 'node') return a.hit.nodeIndex === b.hit.nodeIndex;
  if (a.hit.kind === 'segment' && b.hit.kind === 'segment') {
    return a.hit.segmentIndex === b.hit.segmentIndex;
  }
  return false;
}

/** A path gesture (ticket 050 B2 + C1/T-S6), captured at pointerdown and
 * owned by `CanvasRenderer.dragPath`. `start` is the press position in
 * document coords (feeds the click/drag threshold); `anchor` (node) is the
 * anchor at press time and doubles as the Shift snap origin; `nodeType`
 * (tangent) freezes the continuity class at press time so a mid-drag
 * reclassification can never switch the opposite-handle rule halfway;
 * `moved` flips to true once the threshold is exceeded — until then the
 * gesture is still a click. Mutually exclusive with dragHandleIndex /
 * dragLineEndpoint / dragRefId: a gesture sets at most one of them.
 *
 * `segment` (C1 / T-S6) drags a STRAIGHT stored segment into a curve:
 * `originalD` is the press-time `d` (the Escape restore source and the base
 * the preview is rebuilt from on every move) and `preview` holds the
 * converted `PathModel` once the threshold is exceeded, `null` before — the
 * document is only written by `endGesture` (pointerup) inside the transaction
 * opened at pointerdown, so the drag costs ONE undo entry and Escape drops
 * it with ZERO. */
type PathDragGesture =
  | {
      kind: 'node';
      elementId: string;
      nodeIndex: number;
      start: Point;
      anchor: Point;
      moved: boolean;
    }
  | {
      kind: 'tangent';
      elementId: string;
      nodeIndex: number;
      side: PathTangentSide;
      start: Point;
      nodeType: PathNodeType;
      moved: boolean;
    }
  | {
      kind: 'segment';
      elementId: string;
      segmentIndex: number;
      start: Point;
      originalD: string;
      preview: PathModel | null;
      moved: boolean;
    };

/** Press-drag gesture over the vertex just placed in a `draw-path` session
 * (C1 / T-S6): `start` is the press point (the vertex sits exactly there)
 * and feeds the click/drag threshold; `nodeIndex` is the vertex it may turn
 * into a curved node; `moved` flips once the threshold is exceeded (the B2
 * rule). Purely a draft-state gesture: it never touches the document or the
 * history — the curve lives in `drawDraft` until the session is closed.
 * Cleared by `endGesture` (pointerup / stale-press cleanup) and by
 * `resetDrawState` (close/cancel). */
type DrawCurveGesture = {
  start: Point;
  nodeIndex: number;
  moved: boolean;
};

/** Whether either segment touching node `index` is an arc (ticket 050 B2).
 * Arcs keep their raw parameters for round-trip fidelity, so their nodes are
 * read-only: moving one would silently rewrite an arc endpoint. */
function isArcAdjacent(model: PathModel, index: number): boolean {
  return (
    (index > 0 && model.segments[index - 1].kind === 'arc') ||
    (index < model.segments.length && model.segments[index].kind === 'arc')
  );
}

/** Re-sync the cubic rendering data of the segments touching node `index`
 * with its handles — the path-model invariant: `c1` mirrors the start node's
 * `outHandle`, `c2` the end node's `inHandle` (handles are the editing
 * surface, c1/c2 the rendering data). The implied closing edge of a closed
 * path and arcs carry no control points → untouched. */
function syncCubicControls(model: PathModel, index: number): void {
  const node = model.nodes[index];
  if (!node) return;
  if (index < model.segments.length) {
    const next = model.segments[index];
    if (next.kind === 'cubic') next.c1 = { x: node.outHandle.x, y: node.outHandle.y };
  }
  if (index > 0) {
    const previous = model.segments[index - 1];
    if (previous.kind === 'cubic') previous.c2 = { x: node.inHandle.x, y: node.inHandle.y };
  }
}

/** Turn a raw path hit into the context-menu target (ticket 050 D1a): a
 * TANGENT handle counts as its NODE (the ticket requirement), a segment keeps
 * its index — which may point at the implied `Z` edge of a closed path
 * (`nodes.length - 1`, past the stored segments). `docPoint` is the right
 * click itself, in document coordinates. Pure. */
function toPathContextTarget(
  elementId: string,
  hit: PathHit,
  docPoint: Point,
): PathContextMenuTarget {
  return hit.kind === 'segment'
    ? { kind: 'segment', elementId, index: hit.segmentIndex, docPoint }
    : { kind: 'node', elementId, index: hit.nodeIndex, docPoint };
}

/**
 * Apply one menu action to `model` through the path-ops family (ticket 050
 * D1a) — pure, always a NEW model or `null` when the operation is rejected
 * (minimum node count, adjacent arc, implied `Z` edge, missing segment).
 * The `null` never reaches the document: the caller pushes ZERO history
 * entries, exactly like the B3 keyboard shortcut. An action whose kind does
 * not match the target (unreachable through the menu) returns `null`.
 */
function nextPathModel(
  action: PathMenuAction,
  model: PathModel,
  target: PathContextMenuTarget,
): PathModel | null {
  const nodeIndex = target.kind === 'node' ? target.index : null;
  const segmentIndex = target.kind === 'segment' ? target.index : null;

  switch (action) {
    case 'convert-corner':
      return nodeIndex === null ? null : convertNode(model, nodeIndex, 'corner');
    case 'convert-smooth':
      return nodeIndex === null ? null : convertNode(model, nodeIndex, 'smooth');
    case 'convert-symmetric':
      return nodeIndex === null ? null : convertNode(model, nodeIndex, 'symmetric');
    case 'break-tangent':
      return nodeIndex === null ? null : breakTangent(model, nodeIndex);
    case 'realign-tangent':
      return nodeIndex === null ? null : realignTangent(model, nodeIndex);
    case 'add-node':
      // Midpoint of the segment LEAVING the node (`insertNodeAtT`, t = 0.5);
      // the last node of an open path has none → `null` → zero entries.
      return nodeIndex === null ? null : insertNodeAtT(model, nodeIndex, 0.5);
    case 'delete-node':
      return nodeIndex === null ? null : deleteNode(model, nodeIndex);
    case 'insert-point':
      // The exact point of the right click (D1a contract).
      return segmentIndex === null
        ? null
        : insertNodeOnSegment(model, segmentIndex, target.docPoint);
    case 'split-segment':
      return segmentIndex === null ? null : insertNodeAtT(model, segmentIndex, 0.5);
    case 'toggle-closed':
      return setClosed(model, !model.closed);
    case 'reverse-path':
      return reversePath(model);
  }
}

/** Keys of the D1b path shortcuts (ticket 050): the UNMODIFIED keystrokes
 * the D1a menu tooltips document — `1/2/3` plus the letters `A`, `D`, `O`
 * and `R`. Stored lowercase because that is the `KeyboardEvent.key` value a
 * plain letter press produces; the normalizer below matches the letters
 * case-insensitively, so Shift/CapsLock layouts hit the same physical key. */
type PathShortcutKey = '1' | '2' | '3' | 'a' | 'd' | 'o' | 'r';

/** Normalize a raw `KeyboardEvent.key` to a D1b path shortcut key, or `null`
 * when it is not one of the seven (the caller then leaves the event alone). */
function toPathShortcut(key: string): PathShortcutKey | null {
  switch (key.toLowerCase()) {
    case '1':
      return '1';
    case '2':
      return '2';
    case '3':
      return '3';
    case 'a':
      return 'a';
    case 'd':
      return 'd';
    case 'o':
      return 'o';
    case 'r':
      return 'r';
    default:
      return null;
  }
}

/** Interaction mode (plan B2 / T-S3 + B3 fase 1 / T-S5): the default
 * selector, or a click-by-click drawing session entered from the Polygon or
 * the Path button. Both sessions share the same engine; only the geometry
 * committed on close differs (polygon `points` vs path `d` M/L/Z). */
export type CanvasDrawMode = 'select' | 'draw-polygon' | 'draw-path';

/** A fresh draft vertex: handles sitting on the anchor, class `corner` —
 * the path-model rules `parsePathModel` would infer for a straight side. */
function createDraftNode(x: number, y: number): PathNode {
  return { anchor: { x, y }, inHandle: { x, y }, outHandle: { x, y }, type: 'corner' };
}

/** An empty draft: no nodes, no segments, open (the `Z` only exists once
 * `closeDraw` serializes the session as closed). */
function createDrawDraft(): PathModel {
  return { nodes: [], segments: [], closed: false };
}

/** Whether a handle sits on its anchor (the path-model `HANDLE_EPS`,
 * replicated here so canvas.ts does not depend on a model-internal
 * constant — same rule as `PATH_HANDLE_EPS` below). */
function isDegenerateHandle(handle: Point, anchor: Point): boolean {
  return Math.hypot(handle.x - anchor.x, handle.y - anchor.y) <= PATH_HANDLE_EPS;
}

/** Screen-pixel tolerance for hitting a draft vertex (the first vertex, to
 * close). Converted to document units by dividing by the current zoom, so the
 * feel is identical at every zoom level. */
const DRAW_VERTEX_TOLERANCE_PX = 8;

/** Screen-pixel distance a press on a path overlay handle must travel to
 * count as a drag (ticket 050 B2). Below it the press is a CLICK: it never
 * mutates the document and, on a node, that node becomes the active one on
 * pointerup. Converted to document units by dividing by the zoom, exactly
 * like every other canvas tolerance. */
const PATH_DRAG_THRESHOLD_PX = 3;

/** Distance under which a tangent handle counts as sitting on its anchor
 * (the `HANDLE_EPS` of path-model.ts / path-hits.ts, replicated here so
 * canvas.ts does not depend on a model-internal constant). */
const PATH_HANDLE_EPS = 1e-9;

/** Minimal axis-aligned bounds used for selection boxes and hit tests. */
interface Bounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Handle positions around a selection box. */
const HANDLE_POSITIONS = [
  { dx: 0, dy: 0, cursor: 'nw-resize' }, // top-left
  { dx: 1, dy: 0, cursor: 'n-resize' }, // top-center
  { dx: 2, dy: 0, cursor: 'ne-resize' }, // top-right
  { dx: 0, dy: 1, cursor: 'w-resize' }, // middle-left
  { dx: 2, dy: 1, cursor: 'e-resize' }, // middle-right
  { dx: 0, dy: 2, cursor: 'sw-resize' }, // bottom-left
  { dx: 1, dy: 2, cursor: 's-resize' }, // bottom-center
  { dx: 2, dy: 2, cursor: 'se-resize' }, // bottom-right
];

/** Outline color of the primary (last-selected) element / reference image. */
const PRIMARY_SELECTION_COLOR = '#2563eb';
/** Outline color of secondary elements of a multi-selection (lighter, no handles). */
const SECONDARY_SELECTION_COLOR = '#60a5fa';

export interface CanvasRendererOptions {
  container: HTMLElement;
  width?: number;
  height?: number;
}

export class CanvasRenderer {
  private readonly container: HTMLElement;
  private readonly wrapper: HTMLElement;
  private readonly svg: SVGSVGElement;
  private readonly viewport: SVGGElement; // group that holds pan/zoom transform

  private graph: DocumentGraph;
  private selection: Selection;

  private zoom = 1;
  private panX = 0;
  private panY = 0;

  private isDragging = false;
  private dragStart: { x: number; y: number } | null = null;
  private dragElementId: string | null = null;
  private dragRefId: string | null = null;
  private dragStartDoc: { x: number; y: number } | null = null;

  private dragHandleIndex: number | null = null;
  private dragStartBounds: {
    left: number;
    top: number;
    width: number;
    height: number;
  } | null = null;
  /** Endpoint handle being dragged on a line (B1): 'p1' | 'p2', or null when
   * idle. Mutually exclusive with dragHandleIndex (the 8-box resize) and with
   * dragRefId — a gesture sets at most one of them. */
  private dragLineEndpoint: 'p1' | 'p2' | null = null;
  private inGesture = false;

  /** Active marquee (rubber-band) gesture in document coords, or null when
   * idle. Only ever set from the empty-space branch of onPointerDown, so it
   * cannot overlap the pan (button 1/2), resize (handle) or move (element/ref)
   * gestures. */
  private marquee: {
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    mode: MarqueeMode;
  } | null = null;

  /** Current interaction mode (B2 / T-S3 + B3 / T-S5). While a draw session
   * (`draw-polygon` / `draw-path`) is active every
   * left click is routed to the draft: no selection, no marquee, no element
   * gestures — the document is only touched when the drawing is closed. */
  private drawMode: CanvasDrawMode = 'select';
  /** Draft of the current drawing session (C1 / T-S6): a `PathModel` whose
   * nodes are the recorded vertices and whose segments carry the curve data
   * a press-drag recorded (`draw-path` only — a polygon draft is all lines).
   * A plain click appends a `corner` node with a straight incoming side, so
   * a flat session serializes to the exact same `M/L/Z` as before. */
  private drawDraft: PathModel = createDrawDraft();
  /** Press-drag over the vertex just placed in a `draw-path` session (C1 /
   * T-S6), or null when idle: started by the draw branch of onPointerDown,
   * driven by `updateDrawCurve` on pointermove, dropped by `endGesture` and
   * by `resetDrawState`. Draft-state only — no document, no history. */
  private drawCurveGesture: DrawCurveGesture | null = null;
  /** Last pointer position while drawing: the far end of the ghost segment.
   * null when the pointer is outside the canvas (no stale overlay). */
  private drawCursor: Point | null = null;
  /** Hover target over the PRIMARY path's overlay (ticket 050 B1): node /
   * tangent / segment under the pointer, or null when the pointer is off the
   * path. Recomputed on every idle pointermove in select mode and dropped as
   * soon as the pointer leaves the path or the canvas, or the selection moves
   * to another element. Purely visual: it never mutates the document, the
   * history or the selection. */
  private pathHover: PathHover = null;

  /** Path gesture in progress (ticket 050 B2): the node or tangent handle
   * grabbed on the PRIMARY path's overlay, or null when idle. Started by the
   * overlay branch of onPointerDown (between the 8-box check and the body hit
   * test), driven by onPointerMove and closed by endGesture. Mutually
   * exclusive with dragHandleIndex / dragLineEndpoint / dragRefId — a gesture
   * sets at most one of them. */
  private dragPath: PathDragGesture | null = null;

  /** Active path node (ticket 050 B2 → B3 shortcuts + D1 menu): the node whose
   * press never passed the drag threshold, or null when idle. Purely visual
   * UI state (same contract as pathHover): it never mutates the document, the
   * history or the selection, it only changes what `drawPathHandles` paints
   * (`data-path-active`), and it is dropped when the selection moves to
   * another element or a press lands outside the overlay. */
  private pathActiveNode: { elementId: string; nodeIndex: number } | null = null;

  /** Right-click menu over a path node/segment (ticket 050 D1a): mounted by
   * `onContextMenu` at the cursor and closed on every trigger (action,
   * Escape, outside pointer, scroll, selection change) — the panel and its
   * listeners live ONLY while it is open, so nothing is left behind. */
  private readonly pathMenu = new PathContextMenu();

  private onElementSelect: ((id: string) => void) | null = null;

  constructor(options: CanvasRendererOptions, graph: DocumentGraph, selection: Selection) {
    this.container = options.container;
    this.graph = graph;
    this.selection = selection;

    this.wrapper = document.createElement('div');
    this.wrapper.className = CLASSES.wrapper;
    this.wrapper.style.cssText = `
      position: relative;
      width: 100%;
      height: 100%;
      box-sizing: border-box;
      overflow: hidden;
      background: var(--vs-canvas-bg);
      border: none;
      border-radius: 0;
      touch-action: none;
    `;

    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('class', CLASSES.svg);
    this.svg.setAttribute('width', '100%');
    this.svg.setAttribute('height', '100%');
    this.svg.setAttribute('viewBox', `0 0 ${options.width ?? 800} ${options.height ?? 600}`);
    this.svg.style.cssText = 'display: block; cursor: crosshair;';

    this.viewport = document.createElementNS(SVG_NS, 'g');
    this.viewport.setAttribute('class', CLASSES.viewport);
    this.svg.appendChild(this.viewport);
    this.wrapper.appendChild(this.svg);
    this.container.appendChild(this.wrapper);

    this.bindPointerEvents();
    // T-S4: session keyboard (Enter/Esc/Supr) with the input guard.
    this.bindKeyboardEvents();

    // React to document changes.
    this.graph.addEventListener('change', () => this.render());
    // React to selection changes (re-forwarded from app.ts via graph.selectionchange).
    // T-S4: while a draw session is active any selection change comes from
    // OUTSIDE it (toolbar / inspector / library — in draw mode the canvas
    // itself never changes the selection) → deactivate the mode without
    // leftovers instead of just repainting.
    this.graph.addEventListener('selectionchange', () => {
      // Ticket 050 B2: any selection change drops the active path node — it
      // only ever describes the path that was selected when it was clicked.
      this.pathActiveNode = null;
      // Ticket 050 D1a: the menu always acts on the selection it was opened
      // for, so a selection change closes it (no stale menu over another
      // element, no orphan panel in the DOM).
      this.pathMenu.close();
      if (this.drawMode !== 'select') {
        this.cancelDraw();
        return;
      }
      this.render();
    });
    // Initial render.
    this.render();
  }

  /* ------------------------------------------------------------------ */
  /* Public API                                                         */
  /* ------------------------------------------------------------------ */

  /** Set the zoom factor (view-only). */
  setZoom(zoom: number): void {
    this.zoom = zoom;
    this.updateViewportTransform();
  }

  /** Set pan offset (view-only). */
  setPan(x: number, y: number): void {
    this.panX = x;
    this.panY = y;
    this.updateViewportTransform();
  }

  /**
   * Fit the whole page into the visible area with a margin (UI visual T-V5).
   * The viewBox already maps the document with preserveAspectRatio="meet"
   * (scale `cover`), so the needed zoom is `fit / cover` and the pan centers
   * the page: pageCenter → viewBoxCenter → screen center.
   */
  fitToPage(margin = 24): void {
    const doc = this.graph.getDocument();
    const rect = this.svg.getBoundingClientRect();
    const cw = rect.width;
    const ch = rect.height;
    if (cw <= 0 || ch <= 0) return; // pane oculto (mainTab preview) → no-op
    const fit = Math.min((cw - 2 * margin) / doc.width, (ch - 2 * margin) / doc.height);
    const cover = Math.min(cw / doc.width, ch / doc.height);
    if (fit <= 0 || cover <= 0) return;
    this.zoom = Math.min(5, Math.max(0.1, fit / cover)); // mismos límites que zoomBy
    this.panX = (doc.width / 2) * (1 - this.zoom);
    this.panY = (doc.height / 2) * (1 - this.zoom);
    this.updateViewportTransform();
  }

  /** Current zoom factor (view-only). */
  getZoom(): number {
    return this.zoom;
  }

  /** Current pan X (view-only). */
  getPanX(): number {
    return this.panX;
  }

  /** Current pan Y (view-only). */
  getPanY(): number {
    return this.panY;
  }

  /** Zoom/pan by delta (used by wheel + drag). */
  zoomBy(delta: number, centerX: number, centerY: number): void {
    const newZoom = Math.min(5, Math.max(0.1, this.zoom + delta));
    if (newZoom === this.zoom) return;
    // Adjust pan so the point under the cursor stays put.
    const cx = centerX / this.zoom - this.panX / this.zoom;
    const cy = centerY / this.zoom - this.panY / this.zoom;
    this.zoom = newZoom;
    this.panX = (centerX / newZoom - cx) * newZoom;
    this.panY = (centerY / newZoom - cy) * newZoom;
    this.updateViewportTransform();
  }

  /** Pan by delta pixels. */
  panBy(dx: number, dy: number): void {
    this.panX += dx;
    this.panY += dy;
    this.updateViewportTransform();
  }

  /** Apply the current zoom/pan as a transform on the viewport group. */
  private updateViewportTransform(): void {
    this.viewport.setAttribute(
      'transform',
      `translate(${this.panX},${this.panY}) scale(${this.zoom})`,
    );
  }

  /** Register a callback invoked when an element is selected. */
  onSelect(callback: (id: string) => void): void {
    this.onElementSelect = callback;
  }

  /** Get the container element (for layout). */
  getElement(): HTMLElement {
    return this.wrapper;
  }

  /**
   * Re-run the existing render path (UI redesign T3): called when the Canvas
   * pane becomes visible again after a tab switch, so the content, `viewBox`
   * and selection indicators are rebuilt against the now-measured area. No
   * geometry/CTM math runs here — `getScreenCTM()` is only read by the
   * pointer handlers, which fire while the pane is visible.
   */
  refresh(): void {
    this.render();
  }

  /* ------------------------------------------------------------------ */
  /* Drawing mode (plan B2 / T-S3 + B3 fase 1 / T-S5)                   */
  /* ------------------------------------------------------------------ */

  /** Current interaction mode: `'select'` (default) or an active drawing
   * session (`'draw-polygon'` / `'draw-path'`). */
  getDrawMode(): CanvasDrawMode {
    return this.drawMode;
  }

  /**
   * Enter the click-by-click polygon drawing mode (Polygon toolbar button,
   * T-S3). Any draft left by a previous session is discarded first, so a new
   * session always starts empty. No document change, no history entry.
   */
  startPolygonDraw(): void {
    this.startDraw('draw-polygon');
  }

  /**
   * Enter the click-by-click path drawing mode (Path toolbar button,
   * T-S5 / plan B3 fase 1): the same engine as the polygon — clicks record
   * nodes, close/cancel behave identically — but the commit serializes the
   * nodes as a straight-segment `d` (`M/L/Z`) instead of `points`.
   */
  startPathDraw(): void {
    this.startDraw('draw-path');
  }

  /** Shared session entry (T-S3/T-S5): discard any previous draft first, so
   * a new session always starts empty. No document change, no history entry. */
  private startDraw(mode: 'draw-polygon' | 'draw-path'): void {
    this.drawMode = mode;
    this.drawDraft = createDrawDraft();
    this.drawCurveGesture = null;
    this.drawCursor = null;
    this.render();
  }

  /**
   * Close the current drawing session (double-click or click on the first
   * vertex; Enter drives it from T-S4's keyboard listener).
   *
   * With ≥3 vertices the drawing is created inside ONE transaction —
   * `addElement` + `setElementGeometry` coalesced → exactly one undo entry —
   * and becomes the selection. Polygon mode commits the vertex list as
   * `points`; path mode serializes the draft `PathModel` closed (`M/L/Z`
   * when every side is straight — byte-identical to the old point-list
   * generator, same number formatter — and `M/C/L/Z` once a press-drag
   * recorded a curve, C1/T-S6) and runs `validatePathData` BEFORE
   * committing (an invalid value discards the session like a cancel — the
   * document is never touched with a broken `d`). With fewer vertices the
   * session is discarded exactly like `cancelDraw`: no element, no history
   * entry, no leftovers.
   *
   * `open` (ticket 050 C3, driven by Shift+Enter) finishes a PATH session
   * WITHOUT the final `Z`: `serializePathModel` only appends it when
   * `closed` is true, so the resulting `d` is the open polyline. The flag
   * only ever reaches the path branch — a polygon has no open/closed concept
   * (its `points` is inherently closed), so it keeps committing exactly as
   * before, and every other caller uses the default (`open = false`) → the
   * plain-Enter `d` stays byte-identical.
   */
  closeDraw(open = false): void {
    const mode = this.drawMode;
    const draft = this.drawDraft;
    this.resetDrawState();

    if (draft.nodes.length >= 3) {
      if (mode === 'draw-path') {
        // T-S5/T-S6: generate the `d` from the draft nodes + segments and
        // validate it before opening the transaction — a value that fails
        // validatePathData never reaches the document. The captured `draft`
        // stays valid after the reset (it was replaced, not mutated).
        // C3: `closed: !open` — Shift+Enter commits the OPEN path (no `Z`),
        // a plain Enter the closed one, byte-identical to before.
        const d = serializePathModel({
          nodes: draft.nodes,
          segments: draft.segments,
          closed: !open,
        });
        if (validatePathData(d).ok) {
          this.graph.beginTransaction();
          const element = this.graph.addElement('path');
          // Always succeeds here: `d` passed validatePathData and the
          // element is a path (graph.setElementGeometry re-validates the
          // same way before applying).
          this.graph.setElementGeometry(element.id, { d });
          this.graph.commitTransaction();
          this.selection.select(element.id);
        }
      } else {
        const points = serializePoints(draft.nodes.map((node) => node.anchor));
        this.graph.beginTransaction();
        const element = this.graph.addElement('polygon');
        // Always succeeds here: a polygon with ≥3 finite vertices serializes to
        // a string that passes the graph's parsePoints validation.
        this.graph.setElementGeometry(element.id, { points });
        this.graph.commitTransaction();
        this.selection.select(element.id);
      }
    }
    this.render();
  }

  /**
   * Cancel the drawing session without committing: draft discarded, mode back
   * to `'select'`, no element and no history entry (nothing was ever written
   * to the document).
   */
  cancelDraw(): void {
    this.resetDrawState();
    this.render();
  }

  /** Drop all draft state and return to select mode (shared by close/cancel):
   * the draft `PathModel`, the press-drag curve gesture and the ghost cursor
   * all go away together, so a cancelled session leaves zero leftovers. */
  private resetDrawState(): void {
    this.drawMode = 'select';
    this.drawDraft = createDrawDraft();
    this.drawCurveGesture = null;
    this.drawCursor = null;
  }

  /**
   * Session keyboard (plan B2 / T-S4) + active-node shortcuts (ticket 050 B3).
   * Priority order (plan §6 + ticket 050):
   *
   * 1. **Input guard** (ticket 017 precedent, `app.ts` keydown): keys typed
   *    inside an input/textarea/select/contentEditable are never stolen.
   * 2. **While a draw session is active** the session keys are consumed
   *    BEFORE the global shortcuts: `Escape` = cancel, `Enter` = close,
   *    `Shift+Enter` = finish a `draw-path` session OPEN — no final `Z`
   *    (C3; ignored by the polygon, see `closeDraw`), `Supr`/`Backspace` =
   *    drop the LAST draft vertex — never the selected element (app.ts skips
   *    its delete branch in draw mode).
   * 3. **During a segment drag** (C1 / T-S6) `Escape` cancels the gesture —
   *    the press-time `d` stands and zero history entries are pushed.
   * 4. **With an active path node** (B3, capture phase — see below) `Supr`/
   *    `Backspace` deletes that NODE and `Escape` drops it; the key never
   *    reaches app.ts, so the element is never deleted by accident.
   * 5. **The D1b path shortcuts** (`1/2/3/A/D/O/R`, same capture listener)
   *    run only in select mode, only against the PRIMARY path and only while
   *    the path menu is closed; each key is consumed exactly when its
   *    operation really applies — the full reference lives in
   *    `onPathNodeKeyDown`.
   * 6. **Outside a session with no active node** neither listener does
   *    anything: undo/redo/delete keep living in app.ts exactly as before.
   */
  private bindKeyboardEvents(): void {
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    // Ticket 050 B3: the active-node shortcuts run in the CAPTURE phase on
    // purpose. app.ts's global keydown (undo/redo/delete, ticket 017)
    // bubbles, and although this canvas is constructed BEFORE app.ts
    // registers its handler (so the session listener above already runs
    // first), two listeners on the SAME node both run unless one calls
    // stopImmediatePropagation — registration order alone cannot guarantee
    // precedence. Capture runs before every bubble listener of every node,
    // and `onPathNodeKeyDown` calls `stopPropagation` when it acts, which
    // halts the whole bubble phase (verified: a window-capture
    // stopPropagation keeps window's own bubble listeners from running).
    // The same listener runs the D1b shortcuts, which only ever stop the
    // event when their operation really applies; otherwise it returns
    // without touching it, so app.ts's behavior stays byte-identical.
    window.addEventListener('keydown', (e) => this.onPathNodeKeyDown(e), true);
  }

  /** Handle one keydown for the active drawing session (see the priority above). */
  private onKeyDown(e: KeyboardEvent): void {
    const target = e.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLElement && target.isContentEditable)
    ) {
      return;
    }
    if (this.drawMode === 'select') return;

    if (e.key === 'Escape') {
      e.preventDefault();
      this.cancelDraw();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      // C3 (ticket 050): Shift+Enter finishes a draw-path session OPEN — the
      // committed `d` carries no final `Z`. A plain Enter keeps closing it
      // byte-identically, and the polygon ignores the modifier entirely (its
      // `points` is inherently closed — see closeDraw). Discoverability: the
      // canvas/tool-panel paint NO on-screen shortcut hint today, so this
      // comment is the documentation for now — the full shortcut reference
      // lands in ticket 050 D1.
      this.closeDraw(e.shiftKey);
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      // Supr = borrar el ÚLTIMO borrador (nunca la selección); consume la
      // tecla aunque el draft esté vacío. The vertex takes its incoming
      // segment with it (C1/T-S6), so the draft keeps `segments = nodes − 1`.
      e.preventDefault();
      const draft = this.drawDraft;
      if (draft.nodes.length > 0) {
        const hadIncoming = draft.nodes.length >= 2;
        draft.nodes.pop();
        if (hadIncoming) draft.segments.pop();
        this.render();
      }
      return;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Path keyboard: B3 active-node keys + D1b shortcuts                  */
  /* ------------------------------------------------------------------ */

  /**
   * The path overlay's keyboard, dispatched on `window` in the CAPTURE phase
   * — see the registration in `bindKeyboardEvents` for why capture is what
   * guarantees precedence over app.ts's element delete.
   *
   * COMPLETE path shortcut reference (the 7 the D1a menu tooltips promise —
   * the single place that lists them all):
   *
   * - `1` — convert the ACTIVE node to `corner`;
   * - `2` — convert the ACTIVE node to `smooth`;
   * - `3` — convert the ACTIVE node to `symmetric`;
   * - `A` — add a node at the midpoint of the segment LEAVING the active
   *   node (last node of an open path / arc → no-op);
   * - `D` — split in two the SEGMENT under the cursor (hover, no active
   *   node needed; the implied `Z` edge / an arc → no-op);
   * - `O` — close / open the path (toggle the `Z`);
   * - `R` — reverse the path direction (the active node mirrors to
   *   `len − 1 − index`).
   *
   * Plus the B3 keys this same listener owns:
   *
   * - **Delete/Backspace** deletes the ACTIVE node and is consumed in EVERY
   *   case: with an active node the key must never fall through to app.ts's
   *   element delete — not even when the operation is rejected (minimum node
   *   count / adjacent arc) or when a live gesture owns the model. Those
   *   paths swallow the key without mutating anything (documented decision:
   *   a rejected or deferred delete costs zero history entries and can
   *   never take the whole element with it).
   * - **Escape** drops the active node while no gesture is in course. It is
   *   `preventDefault`ed but NOT stopped: dialogs and menus keep their own
   *   Escape behavior (only the active node goes away).
   *
   * Priority mirrors `onKeyDown`: input guard first, then the draw session
   * (it owns these keys — T-S4), then the segment drag's Escape, then B3's
   * Delete/Escape (unchanged), then the D1b guard (the open menu owns the
   * keyboard) and only then the seven shortcuts. With no active node — or a
   * stale one whose element is no longer the primary selection — the B3 keys
   * are left completely untouched.
   *
   * D1b consumption rule: a shortcut key is consumed (`preventDefault` +
   * `stopPropagation`, so the bubble phase — app.ts — never sees it) ONLY
   * when its operation really applies: the primary is a parseable, unlocked
   * path, no live gesture owns the model, no menu is open and path-ops
   * returned a model. Every precondition that fails returns WITHOUT touching
   * the event, so app.ts, the dialogs, the menus and the browser keep the
   * key byte-identically. Two special cases of that rule: a model that
   * serializes to the SAME `d` still counts as applied (consumed, ZERO
   * entries — `commitTransaction` only records an effective change), and
   * Ctrl/Cmd/Alt combos are never treated as shortcuts (Ctrl+R = reload,
   * Ctrl+O = open, Ctrl+A = select all … must keep reaching the browser).
   */
  private onPathNodeKeyDown(e: KeyboardEvent): void {
    // 1. Input guard (ticket 017 precedent): keys typed in a field are
    //    never stolen, so the text keeps editing normally.
    const target = e.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLElement && target.isContentEditable)
    ) {
      return;
    }
    // 2. A draw session owns these keys (the bubble listener above handles
    //    them); path handles are never painted outside select mode anyway.
    if (this.drawMode !== 'select') return;
    // 3. Segment drag (C1 / T-S6): THIS gesture listens for Escape —
    //    cancelling must not require releasing the pointer first (the B2
    //    node/tangent rule below deliberately leaves the key alone, but the
    //    segment drag has nothing to lose by honouring it). The preview
    //    never reached the document, so the press-time `d` stands and the
    //    transaction closes with zero entries (see cancelSegmentGesture).
    if (this.dragPath !== null && this.dragPath.kind === 'segment' && e.key === 'Escape') {
      e.preventDefault();
      this.cancelSegmentGesture();
      return;
    }
    // Active node of the CURRENT primary path (B3 state): null when idle,
    // and re-verified against the primary below — `selectionchange`/`render`
    // drop the stale ones, this belt-and-braces check never trusts them.
    const active = this.pathActiveNode;

    if (e.key === 'Delete' || e.key === 'Backspace') {
      // 4. No (or stale) active node → app.ts keeps the key byte-identically.
      if (active === null || active.elementId !== this.selection.primary) return;
      // Consume BEFORE any further check: app.ts's element delete lives in
      // the bubble phase and must never see this key.
      e.preventDefault();
      e.stopPropagation();
      // A live gesture owns the model (open transaction, `nodeIndex` frozen
      // at pointerdown): mutating mid-gesture would desync it, so the key is
      // swallowed instead of falling through to the element delete.
      if (this.inGesture) return;
      this.deleteActivePathNode(active);
      return;
    }

    if (e.key === 'Escape') {
      // 5. No (or stale) active node → the event is left completely untouched.
      if (active === null || active.elementId !== this.selection.primary) return;
      // Same rule: while a gesture is in course the key is left alone (the
      // gesture owns the pointer, not the keyboard).
      if (this.inGesture) return;
      e.preventDefault();
      // Purely visual state: no document, no history, no selection change.
      this.pathActiveNode = null;
      this.render();
      return;
    }

    // 6. D1b guard: while the path menu is open IT owns the keyboard — the
    //    shortcuts below would race its own actions — so they do not act and
    //    the event stays untouched (the menu's Escape listener keeps closing
    //    it, exactly as before: B3's Escape above already returned).
    if (this.pathMenu.isOpen()) return;

    // 7. D1b shortcuts (the 7 of the block comment above). Modified
    //    combinations are NOT shortcuts — Ctrl/Cmd+R (reload), Ctrl/Cmd+O
    //    (open), Ctrl+A (select all)… must keep reaching the browser — and
    //    any other key is left exactly where it was.
    const shortcut = toPathShortcut(e.key);
    if (shortcut === null || e.ctrlKey || e.metaKey || e.altKey) return;

    // Every shortcut acts on the PRIMARY path: the active node and the
    // hovered segment always belong to it (both states are dropped the moment
    // the selection moves elsewhere — see `render`).
    const primary = this.selection.primary;
    const element = primary == null ? undefined : this.graph.getElement(primary);
    if (element === undefined || element.type !== 'path' || element.locked) return;
    const model = parsePathModel(String(element.properties.d ?? ''));
    if (model === null) return;
    // A live gesture owns the model (open transaction + indices frozen at
    // pointerdown): mutating mid-gesture would desync it, so the key is left
    // alone (the same B3 rule the Delete/Escape branches apply).
    if (this.inGesture) return;

    const hover = this.pathHover;
    const hoverSegment =
      hover !== null && hover.elementId === element.id && hover.hit.kind === 'segment'
        ? hover.hit.segmentIndex
        : null;

    if (this.runPathShortcut(shortcut, element, model, active, hoverSegment)) {
      // Consumed ONLY when the operation really applies (see the block
      // comment): stopping the propagation keeps the key out of the bubble
      // phase, exactly like B3's Delete.
      e.preventDefault();
      e.stopPropagation();
    }
  }

  /**
   * Delete the active path node as ONE discrete operation (ticket 050 B3):
   * `deleteNode` → `serializePathModel` → `validatePathData` gate →
   * `setElementGeometry({d})` wrapped in begin/commit — the same discrete
   * transaction pattern as `closeDraw`, so the delete costs exactly ONE undo
   * entry (a refused write pushes nothing: `commitTransaction` only records
   * a change).
   *
   * `deleteNode` returning `null` (minimum node count, adjacent arc) or any
   * gate failing mutate NOTHING — the caller already consumed the key, so
   * the rejection is silent for the document, history and selection.
   *
   * On success the active node moves to the SANITIZED index (the node that
   * took the deleted slot, clamped to the new last node) and the rest of the
   * selection is untouched; a refused write leaves the active node pointing
   * at the unchanged model.
   */
  private deleteActivePathNode(active: { elementId: string; nodeIndex: number }): void {
    const element = this.graph.getElement(active.elementId);
    if (!element || element.type !== 'path') return;
    const model = parsePathModel(String(element.properties.d ?? ''));
    if (!model) return;
    const next = deleteNode(model, active.nodeIndex);
    if (next === null) return; // rejected: minimum size / adjacent arc
    const d = serializePathModel(next);
    if (!validatePathData(d).ok) return; // never commit an invalid `d`

    this.graph.beginTransaction();
    const applied = this.graph.setElementGeometry(element.id, { d });
    this.graph.commitTransaction();
    if (!applied) return; // locked or effectively unchanged → the model stands

    // Sanitized index: the node that took the deleted slot (or the new last
    // node). `deleteNode` keeps ≥ 2 (open) / ≥ 3 (closed) nodes, so the
    // clamped index always exists; clear the state if that ever stops
    // holding.
    const nodeIndex = Math.min(active.nodeIndex, next.nodes.length - 1);
    this.pathActiveNode =
      nodeIndex >= 0 && nodeIndex < next.nodes.length ? { elementId: element.id, nodeIndex } : null;
    // Repaint AFTER the state update: the `change` event fired inside
    // setElementGeometry already painted with the OLD active index.
    this.render();
  }

  /* ------------------------------------------------------------------ */
  /* Path editing shortcuts (ticket 050 D1b)                             */
  /* ------------------------------------------------------------------ */

  /**
   * Run one D1b path shortcut (the reference lives in the `onPathNodeKeyDown`
   * block comment) against the PRIMARY path and report whether it APPLIES —
   * the caller consumes the key exactly then.
   *
   * Preconditions (a failure returns `false` → the event is left untouched):
   * `1/2/3/A` need the ACTIVE node of THIS element (a stale index pointing
   * at another element never counts); `D` needs a segment hover, and an
   * implied `Z` edge or an arc reaches `false` through `insertNodeAtT`'s
   * `null`; `O`/`R` apply to every parseable, unlocked path with no active
   * node required — `setClosed`/`reversePath` never reject, so only the
   * gates of `applyPathShortcut` can stop them. The caller has already
   * rejected the input guard, other modes, an open menu and a live gesture.
   *
   * Active-node bookkeeping (purely visual, like every B3/D1a rule):
   * `1/2/3` and `A` KEEP the same index (the conversion never moves nodes and
   * `A` inserts AFTER the active one), `O` leaves it untouched, `R` mirrors it
   * to `len − 1 − index`, and `D` DROPS it — documented decision: the split
   * shifts every index at/after the inserted node, so the old index no longer
   * names an obvious node and the visual state is cleared instead of guessed
   * (the next click on a node re-activates it).
   */
  private runPathShortcut(
    key: PathShortcutKey,
    element: Element,
    model: PathModel,
    active: { elementId: string; nodeIndex: number } | null,
    hoverSegment: number | null,
  ): boolean {
    // The node target the active-node shortcuts act on: never a stale index.
    const target: Pick<PathContextMenuTarget, 'kind' | 'elementId' | 'index'> | null =
      active !== null && active.elementId === element.id
        ? { kind: 'node', elementId: element.id, index: active.nodeIndex }
        : null;

    if (key === '1' || key === '2' || key === '3') {
      if (target === null) return false;
      const to: PathNodeType = key === '1' ? 'corner' : key === '2' ? 'smooth' : 'symmetric';
      const action: PathMenuAction =
        key === '1' ? 'convert-corner' : key === '2' ? 'convert-smooth' : 'convert-symmetric';
      return this.applyPathShortcut(element, convertNode(model, target.index, to), (next) => {
        this.sanitizeActiveNodeAfterAction(action, target, next);
      });
    }

    if (key === 'a') {
      // Midpoint of the segment LEAVING the active node: the last node of an
      // open path has none and an arc is read-only → `null` → not applied.
      if (target === null) return false;
      return this.applyPathShortcut(element, insertNodeAtT(model, target.index, 0.5), (next) =>
        this.sanitizeActiveNodeAfterAction('add-node', target, next),
      );
    }

    if (key === 'd') {
      // The segment under the cursor: the implied `Z` edge (an index past the
      // stored segments) and an arc come back `null` from `insertNodeAtT` →
      // not applied → the key keeps going.
      if (hoverSegment === null) return false;
      return this.applyPathShortcut(element, insertNodeAtT(model, hoverSegment, 0.5), () => {
        // Documented D1b decision (see the block comment): a split shifts
        // every node index at/after the inserted one, so drop the purely
        // visual active state instead of guessing a new index.
        this.pathActiveNode = null;
      });
    }

    if (key === 'o') {
      // `setClosed` never rejects: toggling the `Z` always applies here, and
      // it never moves a node, so the active index stays as it is.
      return this.applyPathShortcut(element, setClosed(model, !model.closed), (next) => {
        if (target !== null) this.sanitizeActiveNodeAfterAction('toggle-closed', target, next);
      });
    }

    // key === 'r': `reversePath` never rejects either; mirror the active node
    // (no active node → nothing to mirror, the write still happens).
    return this.applyPathShortcut(element, reversePath(model), (next) => {
      if (target !== null) this.sanitizeActiveNodeAfterAction('reverse-path', target, next);
    });
  }

  /**
   * Commit one D1b shortcut result as ONE discrete operation (ticket 050
   * D1b): the `deleteActivePathNode` / `runPathMenuAction` pattern —
   * `serializePathModel` → `validatePathData` gate → begin/commit around
   * `setElementGeometry({d})` → `sanitize` the active node → repaint.
   *
   * Returns whether the shortcut APPLIES, which is exactly when the caller
   * consumes the key:
   *
   * - `next === null` (no following segment, arc, implied `Z` edge) or a
   *   failed `validatePathData` gate → ZERO entries, nothing mutated, the
   *   key is NOT consumed;
   * - a model that serializes to the SAME `d` → the operation applies (the
   *   key IS consumed) but ZERO entries are pushed, because
   *   `commitTransaction` only records an effective change;
   * - an effective write → exactly ONE undo entry.
   *
   * `sanitize` only runs after an effective write: the active node only has
   * to be re-indexed when the model really changed.
   */
  private applyPathShortcut(
    element: Element,
    next: PathModel | null,
    sanitize: (next: PathModel) => void,
  ): boolean {
    if (next === null) return false; // rejected by path-ops → zero entries
    const d = serializePathModel(next);
    if (!validatePathData(d).ok) return false; // never commit an invalid `d`

    this.graph.beginTransaction();
    const applied = this.graph.setElementGeometry(element.id, { d });
    this.graph.commitTransaction();
    if (!applied) return true; // locked or effectively unchanged → 0 entries
    sanitize(next);
    // Repaint AFTER the state update (same rule as deleteActivePathNode).
    this.render();
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* Path context menu (ticket 050 D1a)                                 */
  /* ------------------------------------------------------------------ */

  /**
   * What a right click at `(clientX, clientY)` lands on for D1a: a NODE (a
   * tangent handle counts as its node) or a SEGMENT of a path, or `null`
   * when the press must keep today's behavior (pan + native menu).
   *
   * Routing: the PRIMARY path's overlay wins first — its handles paint on top
   * of everything, so what B1 highlights is what D1a opens on. Any other path
   * only counts when it is the FRONTMOST element at the point (the same rule
   * the segment drag C1 uses), so an element painting over a path still owns
   * its own right click. Pure: no document, history or selection change.
   */
  private findPathContextTarget(clientX: number, clientY: number): PathContextMenuTarget | null {
    if (this.drawMode !== 'select') return null;
    const { x, y } = this.screenToDoc(clientX, clientY);
    const docPoint = { x, y };

    const primaryId = this.selection.primary;
    if (primaryId != null) {
      const found = this.hitTestPrimaryPath(primaryId, x, y);
      if (found !== null) return toPathContextTarget(primaryId, found.hit, docPoint);
    }

    const front = this.findHitTarget(x, y);
    if (front === null || front.kind !== 'element' || front.element.type !== 'path') return null;
    if (front.element.locked) return null;
    const model = parsePathModel(String(front.element.properties.d ?? ''));
    if (!model) return null;
    const hit = hitTestPath(model, docPoint, this.zoom);
    if (hit === null) return null;
    return toPathContextTarget(front.element.id, hit, docPoint);
  }

  /**
   * `contextmenu` handler (ticket 050 D1a): with a node/segment under the
   * cursor the native menu is suppressed and the path menu opens AT THE
   * CURSOR (viewport-clamped by the menu itself); anything else — body,
   * empty space, other element types, an active draw session — returns
   * without touching the event, so the browser menu and the right-button pan
   * keep today's behavior byte-identically.
   *
   * Click-through first: a path that was not selected gets selected BEFORE
   * the menu opens (the menu, the inspector and every action target it), and
   * the pressed node becomes the ACTIVE one (B3 visual state — the menu acts
   * on it, and so do B3's `Supr`/`Escape` while it is open; the D1b shortcuts
   * stay inert until the menu closes, see `onPathNodeKeyDown`).
   */
  private onContextMenu(e: MouseEvent): void {
    if (this.drawMode !== 'select') return;
    const target = this.findPathContextTarget(e.clientX, e.clientY);
    if (target === null) return;
    const element = this.graph.getElement(target.elementId);
    if (!element || element.type !== 'path') return;
    const model = parsePathModel(String(element.properties.d ?? ''));
    if (model === null) return;

    e.preventDefault(); // no native context menu over the path overlay

    if (this.selection.primary !== target.elementId) this.selection.select(target.elementId);
    this.pathActiveNode =
      target.kind === 'node' ? { elementId: target.elementId, nodeIndex: target.index } : null;
    this.render();

    this.pathMenu.open({
      clientX: e.clientX,
      clientY: e.clientY,
      target,
      model,
      onAction: (action) => this.runPathMenuAction(action, target),
    });
  }

  /**
   * Execute one menu action as ONE discrete operation (ticket 050 D1a): the
   * `deleteActivePathNode` pattern of B3 — path-ops on the parsed model →
   * `serializePathModel` → `validatePathData` gate → `begin/commit` around
   * `setElementGeometry({d})`.
   *
   * A `null` from path-ops (minimum node count, adjacent arc, implied `Z`
   * edge, no following segment) or a failed gate mutates NOTHING and pushes
   * ZERO history entries; a successful write costs exactly ONE. On success
   * the active node is sanitized, the menu already closed itself, the
   * inspector follows the `d` through the graph's `change` event, and the
   * overlay repaints explicitly below.
   */
  private runPathMenuAction(action: PathMenuAction, target: PathContextMenuTarget): void {
    const element = this.graph.getElement(target.elementId);
    if (!element || element.type !== 'path' || element.locked) return;
    const model = parsePathModel(String(element.properties.d ?? ''));
    if (!model) return;
    const next = nextPathModel(action, model, target);
    if (next === null) return; // rejected → zero entries, no mutation
    const d = serializePathModel(next);
    if (!validatePathData(d).ok) return; // never commit an invalid `d`

    this.graph.beginTransaction();
    const applied = this.graph.setElementGeometry(element.id, { d });
    this.graph.commitTransaction();
    if (!applied) return; // locked or effectively unchanged → the model stands

    this.sanitizeActiveNodeAfterAction(action, target, next);
    // Repaint AFTER the state update (same rule as deleteActivePathNode).
    this.render();
  }

  /**
   * Keep the active path node (B3 visual state) describing the SAME node
   * after a menu action (D1a) or a path shortcut (D1b) — never a stale
   * index. Only the target's identity and coordinates matter, so the
   * `docPoint` of the menu's click is deliberately not part of the contract:
   *
   * - **delete**: the B3 rule (the node that took the deleted slot, clamped
   *   to the new last node) when the deleted node IS the active one, a
   *   one-step shift when an earlier node went away;
   * - **insertions** (add / insert point / split): indices at or after the
   *   inserted node move one step forward;
   * - **reverse**: the active node mirrors to `len - 1 - index`;
   * - everything else (conversions, close/open) leaves it untouched.
   *
   * Purely visual: no document, no history, no selection change.
   */
  private sanitizeActiveNodeAfterAction(
    action: PathMenuAction,
    target: Pick<PathContextMenuTarget, 'kind' | 'elementId' | 'index'>,
    next: PathModel,
  ): void {
    const active = this.pathActiveNode;
    if (active === null || active.elementId !== target.elementId) return;
    let index = active.nodeIndex;

    if (target.kind === 'node') {
      if (action === 'delete-node') {
        index =
          index === target.index
            ? Math.min(target.index, next.nodes.length - 1) // B3 rule
            : index > target.index
              ? index - 1
              : index;
      } else if (action === 'add-node' && index >= target.index + 1) {
        index += 1;
      }
    } else if (
      (action === 'insert-point' || action === 'split-segment') &&
      index >= target.index + 1
    ) {
      index += 1;
    }

    if (action === 'reverse-path') index = next.nodes.length - 1 - index;
    this.pathActiveNode =
      index >= 0 && index < next.nodes.length
        ? { elementId: target.elementId, nodeIndex: index }
        : null;
  }

  /* ------------------------------------------------------------------ */
  /* Rendering                                                          */
  /* ------------------------------------------------------------------ */

  /**
   * Build the interleaved paint order: visible elements + visible reference
   * images sorted by zIndex ascending (back to front). On a zIndex tie the
   * reference paints first, so it sits behind same-z elements by default.
   * Array.prototype.sort is stable, preserving back-to-front order within
   * each kind.
   */
  private buildPaintList(): PaintItem[] {
    const items: PaintItem[] = [];
    for (const element of this.graph.getElementsSortedByZ()) {
      if (!element.visible) continue;
      items.push({ kind: 'element', z: element.zIndex, element });
    }
    for (const ref of this.graph.getReferenceImagesSortedByZ()) {
      if (!ref.visible) continue;
      items.push({ kind: 'ref', z: ref.zIndex, ref });
    }
    items.sort((a, b) => {
      if (a.z !== b.z) return a.z - b.z;
      if (a.kind === 'ref' && b.kind === 'element') return -1;
      if (a.kind === 'element' && b.kind === 'ref') return 1;
      return 0;
    });
    return items;
  }

  private render(): void {
    const doc = this.graph.getDocument();
    const selectedIds = new Set(this.selection.idsSnapshot);

    // Ticket 050 B1: a hover target only belongs to the CURRENT primary path —
    // dropping it here keeps a stale highlight from following a selection
    // change into another element (visual state only, no history entry).
    if (this.pathHover !== null && this.pathHover.elementId !== this.selection.primary) {
      this.pathHover = null;
    }
    // Ticket 050 B2: the active path node belongs to the CURRENT primary path
    // too (same rule as the hover above): a selection change drops it instead
    // of leaving a stale index painted on another element.
    if (this.pathActiveNode !== null && this.pathActiveNode.elementId !== this.selection.primary) {
      this.pathActiveNode = null;
    }

    // Clear viewport but keep the group.
    while (this.viewport.firstChild) {
      this.viewport.removeChild(this.viewport.firstChild);
    }

    // Set viewBox to document size.
    this.svg.setAttribute('viewBox', `0 0 ${doc.width} ${doc.height}`);

    // Background rect (canvas area).
    const bg = document.createElementNS(SVG_NS, 'rect');
    bg.setAttribute('x', '0');
    bg.setAttribute('y', '0');
    bg.setAttribute('width', String(doc.width));
    bg.setAttribute('height', String(doc.height));
    bg.setAttribute('fill', '#ffffff');
    bg.setAttribute('pointer-events', 'none');
    bg.classList.add('vs-page');
    bg.setAttribute('vector-effect', 'non-scaling-stroke');
    this.viewport.appendChild(bg);

    // Render elements and reference images interleaved in z-order (back to front).
    for (const item of this.buildPaintList()) {
      if (item.kind === 'element') {
        const svgEl = this.elementToSvg(this.paintedElement(item.element));
        if (svgEl) {
          if (selectedIds.has(item.element.id)) {
            svgEl.classList.add(CLASSES.element);
            svgEl.classList.add('selected');
          }
          this.viewport.appendChild(svgEl);
        }
      } else {
        this.viewport.appendChild(this.refToSvg(item.ref));
      }
    }

    // Selection indicators. Element and reference selection are mutually
    // exclusive: a reference draws its own single box, while an element
    // selection draws one box per selected element (Phase 4.6 A2) — the
    // primary (last-selected, drives the property inspector) in the strong
    // color with handles, every secondary in the lighter color without them.
    const selectedRefId = this.selection.selectedReferenceId;
    if (selectedRefId !== undefined) {
      const ref = this.graph.getReferenceImage(selectedRefId);
      // A locked reference draws no selection UI: its hit test is skipped, so
      // dragging would fall through to whatever sits behind it (see onPointerDown).
      if (ref && ref.visible && !ref.locked) {
        this.drawSelectionBox(
          { left: ref.x, top: ref.y, width: ref.width, height: ref.height },
          { color: '#2563eb', refHandle: true },
        );
      }
    } else {
      const primary = this.selection.primary;
      // idsSnapshot is insertion-ordered with the primary last, so the primary
      // box is painted last (on top of the secondary outlines).
      for (const id of this.selection.idsSnapshot) {
        const element = this.graph.getElement(id);
        if (!element) continue;
        // C1/T-S6: a live segment-drag preview paints through the same
        // substitution, so the box and the path handles follow the curve.
        const painted = this.paintedElement(element);
        const isPrimary = id === primary;
        // B1 (Opción 1): a primary line gets its two endpoint handles instead
        // of the 8-box; every other type keeps the unchanged options below.
        const line =
          isPrimary && painted.type === 'line'
            ? {
                x1: painted.properties.x1 ?? 0,
                y1: painted.properties.y1 ?? 0,
                x2: painted.properties.x2 ?? 0,
                y2: painted.properties.y2 ?? 0,
              }
            : undefined;
        this.drawSelectionBox(getElementBounds(painted), {
          color: isPrimary ? PRIMARY_SELECTION_COLOR : SECONDARY_SELECTION_COLOR,
          handles: isPrimary,
          line,
        });
        // Ticket 050 B1: the primary path stacks its node/tangent handles ON
        // TOP of the unchanged 8-box (ticket 019 keeps painting it exactly as
        // before — this only ADDS). While a draw session is active the draft
        // owns the canvas, so no path handles are painted outside select mode.
        if (isPrimary && painted.type === 'path' && this.drawMode === 'select') {
          this.drawPathHandles(painted, PRIMARY_SELECTION_COLOR);
        }
      }
    }

    // Marquee rubber-band (Phase 4.6 A3): painted last so it sits above the
    // selection indicators; pointer-events none so it can never become a hit
    // target (it lives in the viewport, so it pans/zooms with the document).
    if (this.marquee) {
      const m = this.marquee;
      const rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('x', String(Math.min(m.startX, m.currentX)));
      rect.setAttribute('y', String(Math.min(m.startY, m.currentY)));
      rect.setAttribute('width', String(Math.abs(m.currentX - m.startX)));
      rect.setAttribute('height', String(Math.abs(m.currentY - m.startY)));
      rect.setAttribute('fill', 'rgba(79,70,229,0.08)');
      rect.setAttribute('stroke', PRIMARY_SELECTION_COLOR);
      rect.setAttribute('stroke-width', '1');
      rect.setAttribute('stroke-dasharray', '4,3');
      rect.setAttribute('pointer-events', 'none');
      rect.classList.add(CLASSES.marquee);
      this.viewport.appendChild(rect);
    }

    // B2 (T-S3) + B3 (T-S5) + C1 (T-S6): drawing draft (polygon or path) —
    // same rules as the marquee above (viewport coords, painted last,
    // pointer-events none): the recorded vertices, the ghost segment
    // stretching from the last vertex to the pointer, and — once a press-drag
    // recorded a curve — the draft painted as a real `path` plus the
    // stretchable tangent of every curved node.
    if (this.drawMode !== 'select' && this.drawDraft.nodes.length > 0) {
      // T-S6: a straight-only draft keeps the historical polyline (byte-
      // identical overlay); with a curve in play the same class carries a
      // `path` so the curve and its controls are actually visible.
      const curved = this.drawDraft.segments.some((segment) => segment.kind === 'cubic');
      const draftEl: SVGElement = document.createElementNS(SVG_NS, curved ? 'path' : 'polyline');
      if (curved) {
        draftEl.setAttribute('d', serializePathModel(this.drawDraft));
      } else {
        draftEl.setAttribute(
          'points',
          this.drawDraft.nodes.map((node) => `${node.anchor.x},${node.anchor.y}`).join(' '),
        );
      }
      draftEl.setAttribute('fill', 'none');
      draftEl.setAttribute('stroke', PRIMARY_SELECTION_COLOR);
      draftEl.setAttribute('stroke-width', '1');
      draftEl.setAttribute('stroke-dasharray', '4,3');
      draftEl.setAttribute('pointer-events', 'none');
      draftEl.classList.add(CLASSES.draw);
      this.viewport.appendChild(draftEl);

      // T-S6: the tirador of every curved draft node — connector line +
      // small square per ACTIVE handle. Handles sitting on their anchor are
      // never painted, so an all-straight draft renders exactly as before.
      // During the press-drag the out handle coincides with the ghost below
      // (the drag vector IS the cursor offset), the in one mirrors it.
      for (const node of this.drawDraft.nodes) {
        for (const handle of [node.inHandle, node.outHandle]) {
          if (isDegenerateHandle(handle, node.anchor)) continue;
          const line = document.createElementNS(SVG_NS, 'line');
          line.setAttribute('x1', String(node.anchor.x));
          line.setAttribute('y1', String(node.anchor.y));
          line.setAttribute('x2', String(handle.x));
          line.setAttribute('y2', String(handle.y));
          line.setAttribute('stroke', PRIMARY_SELECTION_COLOR);
          line.setAttribute('stroke-width', '1');
          line.setAttribute('pointer-events', 'none');
          line.classList.add(CLASSES.drawTangentLine);
          this.viewport.appendChild(line);

          const grip = document.createElementNS(SVG_NS, 'rect');
          grip.setAttribute('x', String(handle.x - 3));
          grip.setAttribute('y', String(handle.y - 3));
          grip.setAttribute('width', '6');
          grip.setAttribute('height', '6');
          grip.setAttribute('fill', PRIMARY_SELECTION_COLOR);
          grip.setAttribute('stroke', '#ffffff');
          grip.setAttribute('stroke-width', '1');
          grip.setAttribute('pointer-events', 'none');
          grip.classList.add(CLASSES.drawTangentHandle);
          this.viewport.appendChild(grip);
        }
      }

      const last = this.drawDraft.nodes[this.drawDraft.nodes.length - 1].anchor;
      const cursor = this.drawCursor;
      if (cursor && (cursor.x !== last.x || cursor.y !== last.y)) {
        const ghost = document.createElementNS(SVG_NS, 'line');
        ghost.setAttribute('x1', String(last.x));
        ghost.setAttribute('y1', String(last.y));
        ghost.setAttribute('x2', String(cursor.x));
        ghost.setAttribute('y2', String(cursor.y));
        ghost.setAttribute('stroke', SECONDARY_SELECTION_COLOR);
        ghost.setAttribute('stroke-width', '1');
        ghost.setAttribute('stroke-dasharray', '4,3');
        ghost.setAttribute('pointer-events', 'none');
        ghost.classList.add(CLASSES.drawGhost);
        this.viewport.appendChild(ghost);
      }
    }
  }

  /** Convert a ReferenceImage to an SVG <image> element. */
  private refToSvg(ref: ReferenceImage): SVGImageElement {
    const el = document.createElementNS(SVG_NS, 'image');
    el.setAttribute('data-ref-id', ref.id);
    el.setAttribute('x', String(ref.x));
    el.setAttribute('y', String(ref.y));
    el.setAttribute('width', String(ref.width));
    el.setAttribute('height', String(ref.height));
    el.setAttributeNS('http://www.w3.org/1999/xlink', 'href', ref.src);
    el.setAttribute('href', ref.src);
    el.setAttribute('opacity', String(ref.opacity));
    if (ref.locked) el.setAttribute('data-locked', 'true');
    el.style.cursor = ref.locked ? 'not-allowed' : 'pointer';
    el.classList.add(CLASSES.reference);
    return el;
  }

  /** Convert an internal Element to an SVG element. */
  private elementToSvg(element: Element): SVGElement | null {
    const { type, properties } = element;
    const p = properties;
    // Ticket 052 D2: `group` must create the real SVG <g> — createElementNS
    // with 'group' would emit an unknown <group> element (export.ts already
    // maps it).
    const tag =
      type === 'path' ? 'path' : type === 'polygon' ? 'polygon' : type === 'group' ? 'g' : type;
    const el = document.createElementNS(SVG_NS, tag);
    el.setAttribute('data-id', element.id);
    el.style.cursor = element.locked ? 'not-allowed' : 'pointer';

    const fill = p.fill ?? 'none';
    const stroke = p.stroke ?? 'none';
    const strokeWidth = p['stroke-width'] ?? 1;
    const opacity = p.opacity ?? 1;

    el.setAttribute('fill', fill);
    el.setAttribute('stroke', stroke);
    el.setAttribute('stroke-width', String(strokeWidth));
    el.setAttribute('opacity', String(opacity));
    if (p['stroke-linejoin']) el.setAttribute('stroke-linejoin', String(p['stroke-linejoin']));
    if (p['stroke-linecap']) el.setAttribute('stroke-linecap', String(p['stroke-linecap']));
    if (element.locked) el.setAttribute('data-locked', 'true');

    // Transform (rotation).
    const rotation = (p.rotation as number | undefined) ?? 0;
    if (rotation) {
      const b = getElementBounds(element);
      el.setAttribute('transform', `rotate(${rotation} ${b.centerX} ${b.centerY})`);
    }

    switch (type) {
      case 'rect':
        el.setAttribute('x', String(p.x ?? 0));
        el.setAttribute('y', String(p.y ?? 0));
        el.setAttribute('width', String(p.width ?? 0));
        el.setAttribute('height', String(p.height ?? 0));
        if (p.rx) el.setAttribute('rx', String(p.rx));
        if (p.ry) el.setAttribute('ry', String(p.ry));
        break;
      case 'ellipse':
        el.setAttribute('cx', String(p.cx ?? 0));
        el.setAttribute('cy', String(p.cy ?? 0));
        el.setAttribute('rx', String(p.rx ?? 0));
        el.setAttribute('ry', String(p.ry ?? 0));
        break;
      case 'line':
        el.setAttribute('x1', String(p.x1 ?? 0));
        el.setAttribute('y1', String(p.y1 ?? 0));
        el.setAttribute('x2', String(p.x2 ?? 0));
        el.setAttribute('y2', String(p.y2 ?? 0));
        el.setAttribute('fill', 'none');
        break;
      case 'path':
        el.setAttribute('d', String(p.d ?? ''));
        break;
      case 'polygon':
        el.setAttribute('points', String(p.points ?? ''));
        break;
      case 'text':
        el.setAttribute('x', String(p.x ?? 0));
        el.setAttribute('y', String(p.y ?? 0));
        el.setAttribute('font-family', String(p['font-family'] ?? 'sans-serif'));
        el.setAttribute('font-size', String(p['font-size'] ?? 24));
        el.textContent = p.content ?? '';
        break;
      case 'image':
        el.setAttribute('x', String(p.x ?? 0));
        el.setAttribute('y', String(p.y ?? 0));
        el.setAttribute('width', String(p.width ?? 0));
        el.setAttribute('height', String(p.height ?? 0));
        if (p.src) el.setAttributeNS('http://www.w3.org/1999/xlink', 'href', p.src);
        el.setAttribute('href', p.src ?? '');
        break;
      case 'group':
        // Group transform applied via translate on the <g>.
        el.setAttribute('transform', `translate(${p.x ?? 0},${p.y ?? 0})`);
        break;
    }

    return el;
  }

  /**
   * Draw a selection box + handles around the given bounds.
   *
   * `handles: false` draws the outline only: secondary elements of a
   * multi-selection get no handles, since resize targets the primary alone
   * (Phase 4.6 A2 — resizing a multi-selection is out of scope).
   */
  private drawSelectionBox(
    b: Bounds,
    options: {
      color: string;
      refHandle?: boolean;
      handles?: boolean;
      /** Line endpoints (B1): when present the 8-box is replaced by exactly
       * two endpoint handles; the bbox outline above is drawn unchanged. */
      line?: { x1: number; y1: number; x2: number; y2: number };
    },
  ): void {
    const size = 8;
    const refHandle = options.refHandle === true;
    const withHandles = options.handles !== false;

    // Outline rect.
    const outline = document.createElementNS(SVG_NS, 'rect');
    outline.setAttribute('x', String(b.left));
    outline.setAttribute('y', String(b.top));
    outline.setAttribute('width', String(b.width));
    outline.setAttribute('height', String(b.height));
    outline.setAttribute('fill', 'none');
    outline.setAttribute('stroke', options.color);
    outline.setAttribute('stroke-width', '2');
    outline.setAttribute('stroke-dasharray', '6,4');
    outline.setAttribute('pointer-events', 'none');
    outline.classList.add(CLASSES.selection);
    this.viewport.appendChild(outline);

    // Handles.
    if (!withHandles) return;

    // Line (B1 Opción 1): exactly two 8 px handles centered on (x1,y1) and
    // (x2,y2), tagged with data-line-endpoint so the pointer handlers can
    // start an endpoint gesture. The 8-box below stays byte-identical for
    // the other seven types.
    if (options.line) {
      const endpoints = [
        { key: 'p1', x: options.line.x1, y: options.line.y1 },
        { key: 'p2', x: options.line.x2, y: options.line.y2 },
      ];
      for (const ep of endpoints) {
        const handle = document.createElementNS(SVG_NS, 'rect');
        handle.setAttribute('x', String(ep.x - size / 2));
        handle.setAttribute('y', String(ep.y - size / 2));
        handle.setAttribute('width', String(size));
        handle.setAttribute('height', String(size));
        handle.setAttribute('fill', options.color);
        handle.setAttribute('stroke', '#ffffff');
        handle.setAttribute('stroke-width', '1');
        handle.setAttribute('cursor', 'move');
        handle.style.cursor = 'move';
        handle.setAttribute('data-line-endpoint', ep.key);
        handle.classList.add(CLASSES.handle);
        this.viewport.appendChild(handle);
      }
      return;
    }

    HANDLE_POSITIONS.forEach((pos, i) => {
      const hx = b.left + (b.width * pos.dx) / 2 - size / 2;
      const hy = b.top + (b.height * pos.dy) / 2 - size / 2;
      const handle = document.createElementNS(SVG_NS, 'rect');
      handle.setAttribute('x', String(hx));
      handle.setAttribute('y', String(hy));
      handle.setAttribute('width', String(size));
      handle.setAttribute('height', String(size));
      handle.setAttribute('fill', options.color);
      handle.setAttribute('stroke', '#ffffff');
      handle.setAttribute('stroke-width', '1');
      handle.setAttribute('cursor', pos.cursor);
      handle.style.cursor = pos.cursor;
      handle.setAttribute('data-handle-index', String(i));
      if (refHandle) handle.setAttribute('data-ref-handle', 'true');
      handle.classList.add(CLASSES.handle);
      this.viewport.appendChild(handle);
    });
  }

  /**
   * Paint the node/tangent handles of a selected path's model (ticket 050,
   * hito B1), stacked ON TOP of the unchanged 8-handle bbox box (ticket 019
   * keeps painting it byte-identical — this method only ADDS):
   *
   * - one 8 px square per node, centered on its anchor (`data-path-node`);
   * - for a node adjacent to at least one CUBIC segment, its active in/out
   *   drag handles as smaller 6 px squares (`data-path-tangent="<i>-<side>"`)
   *   joined to the anchor by a thin line — a handle sitting on its anchor
   *   carries no curve and is never painted;
   * - arc segments are read-only: their nodes paint the square only, never
   *   drag handles.
   *
   * The hovered target (see `pathHover`) grows by 2 px and is tagged with
   * `data-path-hover` — purely visual. The ACTIVE node (see `pathActiveNode`,
   * ticket 050 B2: the node of the last click that never became a drag) paints
   * inverted — white body, colored outline — and is tagged with
   * `data-path-active`, also purely visual. The `data-*` attributes are the
   * routing contract for B2's pointerdown; `onPointerDown` routes them after
   * the 8-box check (a press on them never carries `data-handle-index`).
   */
  private drawPathHandles(element: Element, color: string): void {
    const model = parsePathModel(String(element.properties.d ?? ''));
    if (!model) return; // unparseable `d` → no overlay (the 8-box stays)
    const hover =
      this.pathHover !== null && this.pathHover.elementId === element.id
        ? this.pathHover.hit
        : null;
    const active =
      this.pathActiveNode !== null && this.pathActiveNode.elementId === element.id
        ? this.pathActiveNode.nodeIndex
        : -1;

    const nodeSize = 8; // same as the bbox handles (screen px)
    const tangentSize = 6; // drag handles are deliberately smaller
    const eps = 1e-9; // handle "on its anchor" (path-model HANDLE_EPS)

    model.nodes.forEach((node, i) => {
      // Only a node next to a cubic carries drag handles; arcs and straight
      // sides keep their anchor-coincident handles (never painted anyway).
      const adjacentCubic =
        (i > 0 && model.segments[i - 1].kind === 'cubic') ||
        (i < model.segments.length && model.segments[i].kind === 'cubic');
      const sides: PathTangentSide[] = [];
      if (adjacentCubic) {
        if (Math.hypot(node.inHandle.x - node.anchor.x, node.inHandle.y - node.anchor.y) > eps) {
          sides.push('in');
        }
        if (Math.hypot(node.outHandle.x - node.anchor.x, node.outHandle.y - node.anchor.y) > eps) {
          sides.push('out');
        }
      }

      // Connector lines first, so the squares sit on top of them.
      for (const side of sides) {
        const handle = side === 'in' ? node.inHandle : node.outHandle;
        const line = document.createElementNS(SVG_NS, 'line');
        line.setAttribute('x1', String(node.anchor.x));
        line.setAttribute('y1', String(node.anchor.y));
        line.setAttribute('x2', String(handle.x));
        line.setAttribute('y2', String(handle.y));
        line.setAttribute('stroke', color);
        line.setAttribute('stroke-width', '1');
        line.setAttribute('pointer-events', 'none');
        line.setAttribute('data-path-tangent-line', `${i}-${side}`);
        line.classList.add(CLASSES.pathTangentLine);
        this.viewport.appendChild(line);
      }

      for (const side of sides) {
        const handle = side === 'in' ? node.inHandle : node.outHandle;
        const hovered =
          hover !== null &&
          hover.kind === 'tangent' &&
          hover.nodeIndex === i &&
          hover.side === side;
        this.appendPathHandle(
          handle.x,
          handle.y,
          hovered ? tangentSize + 2 : tangentSize,
          color,
          hovered,
          { 'data-path-tangent': `${i}-${side}` },
        );
      }

      const nodeHovered = hover !== null && hover.kind === 'node' && hover.nodeIndex === i;
      this.appendPathHandle(
        node.anchor.x,
        node.anchor.y,
        nodeHovered ? nodeSize + 2 : nodeSize,
        color,
        nodeHovered,
        { 'data-path-node': String(i) },
        active === i,
      );
    });
  }

  /**
   * One square handle of the path overlay: white outline like the bbox
   * handles, tagged with the `data-path-node` / `data-path-tangent` attribute
   * B2 routes on, plus `data-path-hover` when it is the hovered one and
   * `data-path-active` (+ inverted colors) when it is the active node
   * (ticket 050 B2) — all visual only: this method never touches the
   * document.
   */
  private appendPathHandle(
    x: number,
    y: number,
    size: number,
    color: string,
    hovered: boolean,
    attrs: Record<string, string>,
    active = false,
  ): void {
    const handle = document.createElementNS(SVG_NS, 'rect');
    handle.setAttribute('x', String(x - size / 2));
    handle.setAttribute('y', String(y - size / 2));
    handle.setAttribute('width', String(size));
    handle.setAttribute('height', String(size));
    handle.setAttribute('fill', color);
    handle.setAttribute('stroke', '#ffffff');
    handle.setAttribute('stroke-width', '1');
    handle.setAttribute('cursor', 'move');
    handle.style.cursor = 'move';
    for (const [name, value] of Object.entries(attrs)) {
      handle.setAttribute(name, value);
    }
    if (hovered) handle.setAttribute('data-path-hover', 'true');
    if (active) {
      handle.setAttribute('data-path-active', 'true');
      handle.setAttribute('fill', '#ffffff');
      handle.setAttribute('stroke', color);
    }
    handle.classList.add(CLASSES.pathHandle);
    this.viewport.appendChild(handle);
  }

  /**
   * The element as the canvas PAINTS it (C1 / T-S6): while a segment drag
   * previews a curve, the in-memory model replaces the document `d` for the
   * path SHAPE, its selection box and its node/tangent overlay — full live
   * feedback while the document (and the history) only change at pointerup,
   * so a cancelled gesture never leaves a trace. Everywhere else — including
   * every other element type and every gesture — it returns the element
   * untouched, keeping all existing rendering byte-identical.
   */
  private paintedElement(element: Element): Element {
    const gesture = this.dragPath;
    if (gesture === null || gesture.kind !== 'segment') return element;
    if (gesture.elementId !== element.id || gesture.preview === null) return element;
    return {
      ...element,
      properties: { ...element.properties, d: serializePathModel(gesture.preview) },
    };
  }

  /* ------------------------------------------------------------------ */
  /* Pointer interaction                                                */
  /* ------------------------------------------------------------------ */

  private bindPointerEvents(): void {
    const svg = this.svg;

    svg.addEventListener('pointerdown', (e) => this.onPointerDown(e as PointerEvent));
    svg.addEventListener('pointermove', (e) => this.onPointerMove(e as PointerEvent));
    svg.addEventListener('pointerup', (e) => this.onPointerUp(e as PointerEvent));
    svg.addEventListener('pointercancel', (e) => this.onPointerUp(e as PointerEvent));

    // B2 (T-S3): a double-click closes the draft (the second click of the
    // pair already recorded the closing vertex — see onDrawDoubleClick).
    svg.addEventListener('dblclick', (e) => this.onDrawDoubleClick(e));
    // B2 (T-S3): leaving the canvas drops the ghost segment, so no stale
    // overlay is left pointing at a pointer that is no longer there.
    // B1 (ticket 050): it also drops the path hover for the same reason.
    svg.addEventListener('pointerleave', () => {
      if (this.drawMode !== 'select' && this.drawCursor) {
        this.drawCursor = null;
        this.render();
      }
      if (this.pathHover !== null) {
        this.pathHover = null;
        this.render();
      }
    });

    // Safety net: if the pointer is released outside the SVG the svg-level
    // handlers never fire, which would leave the gesture transaction open forever.
    // endGesture is idempotent, so this is a no-op when the svg handler already ran.
    // applyMarquee is likewise a no-op unless a marquee is active, so releasing
    // a resize/move gesture outside the svg behaves exactly as before.
    window.addEventListener('pointerup', () => {
      this.applyMarquee();
      this.endGesture();
    });
    window.addEventListener('pointercancel', () => this.endGesture());

    // Wheel: zoom under cursor (view-only, document coordinates unchanged).
    svg.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const delta = -e.deltaY * 0.001;
        const rect = this.svg.getBoundingClientRect();
        this.zoomBy(delta, e.clientX - rect.left, e.clientY - rect.top);
      },
      { passive: false },
    );

    // Pan with right-click / space+drag.
    let isPanning = false;
    let panStart: { x: number; y: number } | null = null;
    svg.addEventListener('mousedown', (e) => {
      if (e.button === 1 || e.button === 2) {
        // Ticket 050 D1a: a RIGHT press that lands on a path node/segment is
        // the context menu's press — it must never start the pan (the
        // `contextmenu` listener below owns it). Every other right press
        // (body, empty space, other element types, draw mode) keeps the pan
        // byte-identically. The hit test is pure: no document, history or
        // selection change happens on this path.
        if (e.button === 2 && this.findPathContextTarget(e.clientX, e.clientY) !== null) return;
        isPanning = true;
        panStart = { x: e.clientX, y: e.clientY };
        svg.style.cursor = 'grabbing';
      }
    });
    window.addEventListener('mousemove', (e) => {
      if (!isPanning || !panStart) return;
      this.panBy(e.clientX - panStart.x, e.clientY - panStart.y);
      panStart = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener('mouseup', () => {
      isPanning = false;
      panStart = null;
      svg.style.cursor = 'crosshair';
    });

    // Ticket 050 D1a: a right click over a path node/segment opens the menu
    // at the cursor (native menu suppressed); every other right click is
    // left untouched, so the browser menu and the pan above behave as before.
    svg.addEventListener('contextmenu', (e) => this.onContextMenu(e));
  }

  private screenToDoc(x: number, y: number): { x: number; y: number } {
    const svg = this.svg;
    const pt = svg.createSVGPoint();
    pt.x = x;
    pt.y = y;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x, y };
    // getScreenCTM maps SVG viewBox/user space → screen. It does NOT include
    // the viewport group's translate(panX,panY) scale(zoom) transform (that lives
    // on a child <g>), so undo it here to obtain true document coordinates.
    const svgP = pt.matrixTransform(ctm.inverse());
    return {
      x: (svgP.x - this.panX) / this.zoom,
      y: (svgP.y - this.panY) / this.zoom,
    };
  }

  /**
   * Geometric hit test, front-to-back over the interleaved paint order:
   * the first hit wins, so an element above a ref wins and a ref above an
   * element wins. Hidden items are not in the paint list; locked reference
   * images are skipped (not selectable — the click passes through to what
   * is behind). Locked elements remain hits (existing behavior: clicking one
   * clears the selection).
   */
  private findHitTarget(x: number, y: number): HitTarget | null {
    const items = this.buildPaintList();
    // Add a small hit tolerance.
    const tol = 6;
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      const b =
        item.kind === 'element'
          ? getElementBounds(item.element)
          : { left: item.ref.x, top: item.ref.y, width: item.ref.width, height: item.ref.height };
      if (
        x >= b.left - tol &&
        x <= b.left + b.width + tol &&
        y >= b.top - tol &&
        y <= b.top + b.height + tol
      ) {
        if (item.kind === 'ref' && item.ref.locked) continue;
        return item.kind === 'element'
          ? { kind: 'element', element: item.element }
          : { kind: 'ref', ref: item.ref };
      }
    }
    return null;
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    // Close any stale gesture left over from a lost pointerup (e.g. released
    // outside the browser window). No-op in the normal flow.
    this.endGesture();
    const { x, y } = this.screenToDoc(e.clientX, e.clientY);

    // B2 (T-S3) + B3 (T-S5): in draw mode a left click only records a vertex (or closes
    // the drawing when it lands on the first one): no selection change, no
    // marquee, no move/resize — the click never touches the document.
    // C1 (T-S6): a press that RECORDED a vertex may still become a curve
    // drag (path mode only — a polygon has no tangents), so the draft keeps
    // owning the press until its pointerup (see updateDrawCurve).
    if (this.drawMode !== 'select') {
      const appended = this.onDrawClick(x, y);
      if (appended && this.drawMode === 'draw-path') {
        this.drawCurveGesture = {
          start: { x, y },
          nodeIndex: this.drawDraft.nodes.length - 1,
          moved: false,
        };
      }
      return;
    }

    // Handle drag: resize the selected element or reference image.
    const target = e.target as HTMLElement | null;
    const handleAttr = target ? target.getAttribute('data-handle-index') : null;
    const handleIndex = handleAttr !== null ? Number(handleAttr) : null;
    if (handleIndex !== null && Number.isFinite(handleIndex)) {
      const isRefHandle = target?.getAttribute('data-ref-handle') === 'true';
      if (isRefHandle) {
        const refId = this.selection.selectedReferenceId;
        const ref = refId !== undefined ? this.graph.getReferenceImage(refId) : undefined;
        if (ref && !ref.locked) {
          if (!this.inGesture) {
            this.graph.beginTransaction();
          }
          this.inGesture = true;
          this.isDragging = true;
          this.dragHandleIndex = handleIndex;
          this.dragRefId = ref.id;
          this.dragStart = { x, y };
          this.dragStartBounds = {
            left: ref.x,
            top: ref.y,
            width: ref.width,
            height: ref.height,
          };
          this.render();
          return;
        }
      } else if (this.selection.primary != null) {
        const element = this.graph.getElement(this.selection.primary);
        if (element && !element.locked) {
          const b = getElementBounds(element);
          if (!this.inGesture) {
            this.graph.beginTransaction();
          }
          this.inGesture = true;
          this.isDragging = true;
          this.dragHandleIndex = handleIndex;
          this.dragElementId = this.selection.primary;
          this.dragStart = { x, y };
          this.dragStartBounds = {
            left: b.left,
            top: b.top,
            width: b.width,
            height: b.height,
          };
          this.render();
          return;
        }
      }
    }

    // Path node/tangent overlay (ticket 050 B2) + segment drag (C1 / T-S6):
    // with a path as the PRIMARY selection, a press that lands on one of its
    // overlay handles starts a node/tangent gesture, and a press that lands
    // on a STRAIGHT stored segment starts the segment→curve drag.
    // ROUTING ORDER (documented, ticket 050 + 050 C1):
    //   1. the 8-box above — a press whose target literally carries
    //      `data-handle-index` (ticket 019) starts the resize and never
    //      reaches this branch;
    //   2. THIS overlay branch — `hitTestPath` over the primary path in
    //      document coords, so it beats the body move (4) and the marquee
    //      (the empty-space branch of 4) exactly as the ticket demands;
    //   2b. the segment branch — same hit, but only a stored `L` converts
    //      (the implied Z edge / an arc / an existing cubic are rejected and
    //      keep today's body-move behavior), and only when the path really
    //      is the frontmost element at the point;
    //   3. the line endpoint handle (B1) — mutually exclusive by element
    //      type, it is a no-op for a path;
    //   4. the unchanged body hit test below.
    // Arc bodies and the implied closing edge are not convertible and only
    // HOVER (B1): those presses fall through to the plain body-move gesture,
    // unchanged.
    const primaryPathId = this.selection.primary;
    if (primaryPathId != null && this.tryStartPathGesture(primaryPathId, x, y)) return;
    // Only a PLAIN press may become a segment drag: a modified click keeps
    // today's selection semantics (shift extends / ctrl toggles — those
    // never started a body MOVE either, see the modifier branch below).
    if (
      primaryPathId != null &&
      !e.shiftKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      this.tryStartSegmentGesture(primaryPathId, x, y)
    ) {
      return;
    }

    // Line endpoint handle (B1): start an endpoint gesture — only the
    // dragged endpoint will move (setLineEndpoint in onPointerMove), the
    // opposite one stays fixed. Must run BEFORE the hit test below, since
    // the handle sits on the line's bbox corner and would otherwise start a
    // plain body-move gesture.
    const endpointAttr = target ? target.getAttribute('data-line-endpoint') : null;
    if (endpointAttr === 'p1' || endpointAttr === 'p2') {
      const primaryId = this.selection.primary;
      const element = primaryId != null ? this.graph.getElement(primaryId) : undefined;
      if (primaryId != null && element && element.type === 'line' && !element.locked) {
        if (!this.inGesture) {
          this.graph.beginTransaction();
        }
        this.inGesture = true;
        this.isDragging = true;
        this.dragLineEndpoint = endpointAttr;
        this.dragElementId = primaryId;
        this.render();
        return;
      }
    }

    const hit = this.findHitTarget(x, y);

    if (hit?.kind === 'ref') {
      // Unlocked visible reference: select + prepare move gesture.
      // Ticket 050 B2: a press outside the path overlay drops the active node.
      this.pathActiveNode = null;
      this.selection.selectReference(hit.ref.id);
      if (!this.inGesture) {
        this.graph.beginTransaction();
      }
      this.inGesture = true;
      this.isDragging = true;
      this.dragRefId = hit.ref.id;
      this.dragStart = { x, y };
    } else if (hit?.kind === 'element') {
      // Ticket 050 B2: pressing the body (of this path or of any other
      // element, locked included) drops the active node — only a press that
      // lands on a NODE keeps/promotes it (see tryStartPathGesture).
      this.pathActiveNode = null;
      if (!hit.element.locked) {
        // Modifier-click (Phase 4.6 A1): shift extends the selection,
        // ctrl/meta toggles. A plain click keeps the replace-selection path
        // below byte-for-byte. A modified click only updates the selection:
        // it never starts the move gesture, so a multi-selection is never
        // half-dragged (resize/move stay single-element — see drawSelectionBox).
        if (e.shiftKey) {
          this.selection.add(hit.element.id);
        } else if (e.ctrlKey || e.metaKey) {
          this.selection.toggle(hit.element.id);
        } else {
          this.selection.select(hit.element.id);
          if (!this.inGesture) {
            this.graph.beginTransaction();
          }
          this.inGesture = true;
          this.isDragging = true;
          this.dragElementId = hit.element.id;
          this.dragStart = { x, y };
          this.dragStartDoc = this.getElementDocPos(hit.element.id);
          this.onElementSelect?.(hit.element.id);
        }
      } else {
        // Locked elements keep their existing behavior: clicking one clears
        // the selection, modifiers included.
        this.selection.clear();
      }
    } else {
      // Empty space: a click with a modifier keeps the selection (standard
      // editor semantics); only a plain click clears it. Both behaviors stay
      // exactly where they were — the drag that may follow is a marquee
      // (rubber-band, Phase 4.6 A3) which is APPLIED on pointerup.
      //
      // This branch is already disjoint from the other gestures: pan is bound
      // to button 1/2 in its own listeners (onPointerDown returns for
      // e.button !== 0), and handles / elements / reference images all return
      // earlier. So a marquee can only ever start on a left-button press over
      // empty space — no gesture-state restructuring needed.
      // Ticket 050 B2: empty space drops the active path node too.
      this.pathActiveNode = null;
      if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
        this.selection.clear();
      }
      this.marquee = {
        startX: x,
        startY: y,
        currentX: x,
        currentY: y,
        mode: e.shiftKey ? 'add' : e.ctrlKey || e.metaKey ? 'toggle' : 'replace',
      };
    }
    this.render();
  }

  /**
   * Ticket 050 B1: what the primary path's overlay reports at a document
   * point, or null when a draw session is active, nothing is selected, the
   * primary is not a path, its `d` does not parse, or the point misses the
   * path. Parsing + hit testing are pure; the result only feeds the visual
   * highlight — never the document, the history or the selection.
   */
  private computePathHover(x: number, y: number): PathHover {
    if (this.drawMode !== 'select') return null;
    const primaryId = this.selection.primary;
    if (primaryId == null) return null;
    const element = this.graph.getElement(primaryId);
    if (!element || element.type !== 'path') return null;
    const model = parsePathModel(String(element.properties.d ?? ''));
    if (!model) return null;
    const hit = hitTestPath(model, { x, y }, this.zoom);
    return hit === null ? null : { elementId: primaryId, hit };
  }

  /**
   * Shared prologue of the path gestures (B2 + C1/T-S6): the gates and the
   * hit test every press on the PRIMARY path runs — element type + lock, `d`
   * parse, `hitTestPath` — or `null` when the press cannot concern the path
   * at all. Pure: the result feeds the gesture routing, never the document.
   */
  private hitTestPrimaryPath(
    primaryId: string,
    x: number,
    y: number,
  ): { element: Element; model: PathModel; hit: PathHit } | null {
    const element = this.graph.getElement(primaryId);
    if (!element || element.type !== 'path' || element.locked) return null;
    const model = parsePathModel(String(element.properties.d ?? ''));
    if (!model) return null;
    const hit = hitTestPath(model, { x, y }, this.zoom);
    if (hit === null) return null;
    return { element, model, hit };
  }

  /**
   * Start a path node/tangent gesture (ticket 050 B2) when the document point
   * `(x, y)` lands on an overlay handle of the PRIMARY path — `hitTestPath`
   * reports a `node` or a `tangent` with the same tolerance and precedence the
   * hover uses, so what B1 highlights is exactly what B2 grabs. Returns true
   * when the gesture owns the press; false (non-path primary, locked element,
   * unparseable `d`, miss, or a SEGMENT press) leaves the caller's routing
   * untouched — segments fall through to `tryStartSegmentGesture` (C1) and,
   * when that rejects them too, to today's body-move gesture.
   *
   * Like every other gesture the transaction is opened here and committed by
   * `endGesture`, so a press that never moves writes nothing and costs zero
   * undo entries (the transaction only pushes when something changed).
   */
  private tryStartPathGesture(primaryId: string, x: number, y: number): boolean {
    const found = this.hitTestPrimaryPath(primaryId, x, y);
    if (found === null || found.hit.kind === 'segment') return false;
    const node = found.model.nodes[found.hit.nodeIndex];
    if (!node) return false;
    const hit = found.hit;

    if (!this.inGesture) {
      this.graph.beginTransaction();
    }
    this.inGesture = true;
    this.isDragging = true;
    this.pathHover = null; // no stale highlight while the gesture owns the pointer
    this.dragPath =
      hit.kind === 'node'
        ? {
            kind: 'node',
            elementId: primaryId,
            nodeIndex: hit.nodeIndex,
            start: { x, y },
            anchor: { x: node.anchor.x, y: node.anchor.y },
            moved: false,
          }
        : {
            kind: 'tangent',
            elementId: primaryId,
            nodeIndex: hit.nodeIndex,
            side: hit.side,
            start: { x, y },
            nodeType: node.type,
            moved: false,
          };
    this.render();
    return true;
  }

  /**
   * Start the segment→curve drag (ticket 050 C1 / T-S6) when the document
   * point `(x, y)` lands on a STRAIGHT stored segment of the PRIMARY path.
   * Returns true when the gesture owns the press; every rejection below
   * leaves the caller's routing untouched, so the press keeps today's
   * behavior (body move / marquee):
   *
   * - the implied `Z` closing edge — it stores no segment (the model keeps
   *   it straight), so `segmentIndex` points past the segment list;
   * - an ARC segment — read-only raw parameters, nothing to bend (B1 never
   *   reports one either: arc bodies are not sampled);
   * - an already-CUBIC segment — it is already a curve; B2 edits those
   *   through its nodes/tiradores, this gesture must not re-derive them;
   * - another element painting IN FRONT of the path — the body is not an
   *   overlay (unlike the node/tangent handles, which paint on top of
   *   everything), so the front-to-back hit test of step 4 still decides.
   *
   * The transaction opens here (B2 pattern) and `endGesture` writes the
   * preview at pointerup: a press that never moves costs ZERO undo entries
   * and a moved one costs exactly ONE.
   */
  private tryStartSegmentGesture(primaryId: string, x: number, y: number): boolean {
    const found = this.hitTestPrimaryPath(primaryId, x, y);
    if (found === null || found.hit.kind !== 'segment') return false;
    const segment = found.model.segments[found.hit.segmentIndex];
    if (!segment || segment.kind !== 'line') return false;
    const front = this.findHitTarget(x, y);
    if (front === null || front.kind !== 'element' || front.element.id !== primaryId) return false;

    if (!this.inGesture) {
      this.graph.beginTransaction();
    }
    this.inGesture = true;
    this.isDragging = true;
    this.pathHover = null; // no stale highlight while the gesture owns the pointer
    this.pathActiveNode = null; // a segment press is not a node press (today: the body branch cleared it)
    // A plain press on the body SELECTS the element (the body branch of
    // onPointerDown, step 4): keep that observable behavior — a multi-
    // selection collapses to this path exactly as it did before C1.
    this.selection.select(primaryId);
    this.dragPath = {
      kind: 'segment',
      elementId: primaryId,
      segmentIndex: found.hit.segmentIndex,
      start: { x, y },
      originalD: String(found.element.properties.d ?? ''),
      preview: null,
      moved: false,
    };
    this.render();
    return true;
  }

  private onPointerMove(e: PointerEvent): void {
    // B2 (T-S3) + B3 (T-S5): while drawing, the pointer only drives the ghost segment
    // (hover, any button state) — no gesture and no document mutation.
    // C1 (T-S6): with button 1 held it may also stretch the tangent of the
    // vertex the press just recorded (draw-path only, see updateDrawCurve).
    if (this.drawMode !== 'select') {
      const { x, y } = this.screenToDoc(e.clientX, e.clientY);
      const curved = this.updateDrawCurve(x, y, e.buttons);
      const cursorMoved = !this.drawCursor || this.drawCursor.x !== x || this.drawCursor.y !== y;
      if (cursorMoved) this.drawCursor = { x, y };
      // Repaint on a cursor change (the ghost) OR on a curve change: the
      // first tangent can be applied while the cursor sits exactly where a
      // previous hover already left drawCursor, and then no cursor change
      // would ever repaint it.
      if ((cursorMoved || curved) && this.drawDraft.nodes.length > 0) this.render();
      return;
    }
    if (!this.isDragging && this.marquee === null) {
      // Ticket 050 B1: hover over the primary path's overlay — recomputed only
      // while NO gesture owns the pointer, and repainted only when the target
      // actually changed. Visual state alone: no document mutation, no history
      // entry, no selection change.
      const { x, y } = this.screenToDoc(e.clientX, e.clientY);
      const previous = this.pathHover;
      this.pathHover = this.computePathHover(x, y);
      if (!samePathHover(previous, this.pathHover)) this.render();
      return;
    }
    // pointerup may never arrive if the button was released outside the
    // browser window; re-entry only produces pointermove with buttons=0.
    if ((e.buttons & 1) === 0) {
      this.endGesture();
      return;
    }
    const { x, y } = this.screenToDoc(e.clientX, e.clientY);

    // Marquee mode: rubber-band over empty space (Phase 4.6 A3). Just tracks
    // the current corner and repaints; the selection is applied on pointerup.
    if (this.marquee !== null) {
      this.marquee.currentX = x;
      this.marquee.currentY = y;
      this.render();
      return;
    }

    // Path gestures (ticket 050 B2 + C1/T-S6): the grabbed node/tangent
    // follows the pointer — with Shift snapped around the anchor captured at
    // pointerdown, same rule as the line endpoint below — or only the grabbed
    // tangent handle does, re-aligning the opposite one per the node's
    // continuity class — or the straight SEGMENT bends into a curve whose
    // midpoint tracks the cursor (segment drag, no snapping). Each applied
    // change serializes the model and passes the validatePathData gate
    // inside the transaction opened at pointerdown → one undo entry per
    // gesture. Arc-adjacent nodes and non-straight segments are rejected
    // outright (read-only): no `d` change, no history entry.
    if (this.dragPath !== null) {
      if (this.dragPath.kind === 'segment') {
        this.moveSegmentGesture(x, y);
      } else {
        this.movePathGesture(x, y, e.shiftKey);
      }
      return;
    }

    // Endpoint mode (B1): dragging one of a line's two endpoint handles moves
    // ONLY that endpoint — the opposite endpoint is read as the snap origin
    // and never written. Without Shift the pointer position is written as-is
    // (no 1 px clamp, no orientation normalization); with Shift snapAngle
    // rotates the fixed-endpoint → pointer vector onto the nearest multiple
    // of 45°, preserving its distance. All mutations run inside the gesture
    // transaction opened at pointerdown → one undo entry per gesture.
    if (this.dragLineEndpoint !== null && this.dragElementId) {
      const element = this.graph.getElement(this.dragElementId);
      if (element && element.type === 'line') {
        const p = element.properties;
        const origin =
          this.dragLineEndpoint === 'p1'
            ? { x: p.x2 ?? 0, y: p.y2 ?? 0 }
            : { x: p.x1 ?? 0, y: p.y1 ?? 0 };
        const target = e.shiftKey ? snapAngle(origin, { x, y }) : { x, y };
        this.graph.setLineEndpoint(this.dragElementId, this.dragLineEndpoint, target.x, target.y);
      }
      return;
    }

    // Resize mode: a reference-image handle is being dragged (free scale).
    if (this.dragHandleIndex !== null && this.dragRefId && this.dragStart && this.dragStartBounds) {
      const pos = HANDLE_POSITIONS[this.dragHandleIndex];
      const deltaX = x - this.dragStart.x;
      const deltaY = y - this.dragStart.y;

      const { left, top, width, height } = this.dragStartBounds;
      const newWidth = Math.max(width + deltaX * (pos.dx - 1), 1);
      const newHeight = Math.max(height + deltaY * (pos.dy - 1), 1);
      const newLeft = pos.dx === 0 ? left + deltaX : left;
      const newTop = pos.dy === 0 ? top + deltaY : top;

      this.graph.updateReferenceImage(this.dragRefId, {
        x: newLeft,
        y: newTop,
        width: newWidth,
        height: newHeight,
      });

      this.dragStart = { x, y };
      this.dragStartBounds = {
        left: newLeft,
        top: newTop,
        width: newWidth,
        height: newHeight,
      };
      return;
    }

    // Resize mode: a handle is being dragged.
    if (
      this.dragHandleIndex !== null &&
      this.dragElementId &&
      this.dragStart &&
      this.dragStartBounds
    ) {
      const pos = HANDLE_POSITIONS[this.dragHandleIndex];
      const deltaX = x - this.dragStart.x;
      const deltaY = y - this.dragStart.y;

      const { left, top, width, height } = this.dragStartBounds;
      const newWidth = Math.max(width + deltaX * (pos.dx - 1), 1);
      const newHeight = Math.max(height + deltaY * (pos.dy - 1), 1);

      const newLeft = pos.dx === 0 ? left + deltaX : left;
      const newTop = pos.dy === 0 ? top + deltaY : top;

      const element = this.graph.getElement(this.dragElementId);
      const isPathOrPolygon = element?.type === 'path' || element?.type === 'polygon';

      if (isPathOrPolygon) {
        // Scale around the fixed corner/edge opposite the dragged handle — one graph call, no moveElement.
        const sx = width > 0 ? newWidth / width : 1;
        const sy = height > 0 ? newHeight / height : 1;
        const ox = pos.dx === 0 ? left + width : left; // fixed x edge
        const oy = pos.dy === 0 ? top + height : top; // fixed y edge
        this.graph.scaleElement(this.dragElementId, sx, sy, ox, oy);
      } else {
        this.graph.resizeElement(this.dragElementId, newWidth, newHeight);
        const isEllipse = element?.type === 'ellipse';
        let moveX = newLeft - left;
        let moveY = newTop - top;
        if (isEllipse) {
          moveX = pos.dx === 0 || pos.dx === 2 ? deltaX / 2 : 0;
          moveY = pos.dy === 0 || pos.dy === 2 ? deltaY / 2 : 0;
        }
        if (moveX !== 0 || moveY !== 0) {
          this.graph.moveElement(this.dragElementId, moveX, moveY);
        }
      }

      this.dragStart = { x, y };
      this.dragStartBounds = {
        left: newLeft,
        top: newTop,
        width: newWidth,
        height: newHeight,
      };
      return;
    }

    // Move mode: drag the selected reference image.
    if (this.dragRefId) {
      if (!this.dragStart) return;
      const dx = x - this.dragStart.x;
      const dy = y - this.dragStart.y;
      const ref = this.graph.getReferenceImage(this.dragRefId);
      if (ref) {
        this.graph.updateReferenceImage(this.dragRefId, { x: ref.x + dx, y: ref.y + dy });
      }
      this.dragStart = { x, y };
      return;
    }

    // Move mode: drag the selected element.
    if (!this.dragStart || !this.dragElementId || !this.dragStartDoc) return;
    const dx = x - this.dragStart.x;
    const dy = y - this.dragStart.y;
    this.graph.moveElement(this.dragElementId, dx, dy);
    this.dragStart = { x, y };
  }

  private onPointerUp(_e: PointerEvent): void {
    this.applyMarquee();
    // Ticket 050 B2: a press that never passed the drag threshold was a click
    // → promote the pressed node to active before the gesture is torn down.
    this.finishPathGesture();
    this.endGesture();
  }

  /**
   * Apply a finished marquee gesture (Phase 4.6 A3): every visible, unlocked
   * element whose bounds the rubber-band TOUCHES ("touches" = intersects, no
   * containment requirement) joins the selection with the modifier semantics
   * captured at pointerdown — shift adds, ctrl/meta toggles, plain replaces.
   *
   * Reference images are never marquee-selected (a press on a ref starts the
   * ref-move gesture instead of a marquee) and locked elements are skipped,
   * so both keep their pre-A3 behavior. No history entry: selection is not
   * part of the document history.
   *
   * No-op when no marquee is active, so every shared gesture-end path (svg
   * pointerup, window safety net) stays safe for the other gestures.
   */
  private applyMarquee(): void {
    const m = this.marquee;
    if (!m) return;
    this.marquee = null;

    const left = Math.min(m.startX, m.currentX);
    const right = Math.max(m.startX, m.currentX);
    const top = Math.min(m.startY, m.currentY);
    const bottom = Math.max(m.startY, m.currentY);

    const touched: string[] = [];
    for (const element of this.graph.getElementsSortedByZ()) {
      if (!element.visible || element.locked) continue;
      const b = getElementBounds(element);
      const touches =
        b.left <= right && b.left + b.width >= left && b.top <= bottom && b.top + b.height >= top;
      if (touches) touched.push(element.id);
    }

    if (m.mode === 'replace') {
      this.selection.set(touched);
    } else if (m.mode === 'add') {
      for (const id of touched) this.selection.add(id);
    } else {
      for (const id of touched) this.selection.toggle(id);
    }
    this.render();
  }

  /* ------------------------------------------------------------------ */
  /* Path node/tangent gestures (ticket 050 B2)                         */
  /* ------------------------------------------------------------------ */

  /**
   * Close the path gesture from the svg-level pointerup (ticket 050 B2): a
   * press on a NODE that never passed the drag threshold was a CLICK, so that
   * node becomes the active one (state for the B3 shortcuts and the D1 menu);
   * a drag and a tangent press leave the active node untouched. Visual state
   * only — no document, no history, no selection. The safety paths (release
   * on window, buttons=0 re-entry, next pointerdown) close the gesture
   * through `endGesture` alone, so a pointer that got lost never promotes a
   * node the user did not really click.
   */
  private finishPathGesture(): void {
    const gesture = this.dragPath;
    if (gesture === null || gesture.kind !== 'node' || gesture.moved) return;
    this.pathActiveNode = { elementId: gesture.elementId, nodeIndex: gesture.nodeIndex };
    this.render();
  }

  /**
   * Drive the active path gesture to the document point `(x, y)` (ticket 050
   * B2). Below the click/drag threshold NOTHING happens: the press is still a
   * click (no mutation, candidate for the active node). Above it the model is
   * edited in memory, serialized and written with `setElementGeometry({d})`
   * inside the transaction opened at pointerdown — so the whole gesture
   * collapses into ONE undo entry, and a press that never moves writes
   * nothing at all (zero entries: `commitTransaction` only pushes when
   * something actually changed).
   *
   * The `d` written here is the only path from the gesture to the document:
   * `serializePathModel` → `validatePathData` gate → graph (which validates
   * again), so an invalid value can never reach the document — and since the
   * inspector's textarea listens to the document, it follows live.
   */
  private movePathGesture(x: number, y: number, shiftKey: boolean): void {
    const gesture = this.dragPath;
    // The segment drag (C1/T-S6) is dispatched to moveSegmentGesture; this
    // handler owns the node/tangent pair only.
    if (gesture === null || gesture.kind === 'segment') return;

    if (!gesture.moved) {
      const threshold = PATH_DRAG_THRESHOLD_PX / this.zoom;
      if (Math.hypot(x - gesture.start.x, y - gesture.start.y) < threshold) return;
      gesture.moved = true;
    }

    const element = this.graph.getElement(gesture.elementId);
    if (!element || element.type !== 'path' || element.locked) return;
    const model = parsePathModel(String(element.properties.d ?? ''));
    if (!model) return;
    const node = model.nodes[gesture.nodeIndex];
    if (!node) return;

    if (gesture.kind === 'node') {
      // Arc-adjacent nodes refuse the drag: moving the anchor would rewrite
      // the arc's endpoint (arcs keep their raw parameters for round-trip
      // fidelity). Rejected → no `d` change, no history entry.
      if (isArcAdjacent(model, gesture.nodeIndex)) return;
      // Shift snaps the POINTER around the anchor captured at pointerdown —
      // identical rule to the line endpoint and the polygon vertex: distance
      // preserved, direction on a multiple of 45°. Never applied to tangents.
      const target = shiftKey ? snapAngle(gesture.anchor, { x, y }) : { x, y };
      const dx = target.x - node.anchor.x;
      const dy = target.y - node.anchor.y;
      if (dx === 0 && dy === 0) return;
      // The anchor AND both handles move by the same delta: the node drags its
      // handles along, the curve keeps its shape (only the tangent LENGTHS and
      // directions relative to the rest of the path stay put).
      node.anchor = { x: target.x, y: target.y };
      node.inHandle = { x: node.inHandle.x + dx, y: node.inHandle.y + dy };
      node.outHandle = { x: node.outHandle.x + dx, y: node.outHandle.y + dy };
      syncCubicControls(model, gesture.nodeIndex);
      this.commitPathModel(gesture.elementId, model);
      return;
    }

    // Tangent: ONLY the grabbed handle moves (never snapped — the 45° rule
    // belongs to anchors). The opposite handle follows the continuity class
    // frozen at pointerdown: corner = free, smooth = re-aligned collinear
    // keeping its own length, symmetric = mirrored with equal length.
    // An arc never reaches this branch: hitTestPath only reports ACTIVE
    // handles and an arc node keeps both of its handles on its anchor (B1),
    // so the dragged side is always a cubic — nothing here can write an arc.
    const dragged = { x, y };
    const anchor = node.anchor;
    if (gesture.side === 'out') {
      node.outHandle = dragged;
    } else {
      node.inHandle = dragged;
    }
    syncCubicControls(model, gesture.nodeIndex); // the dragged side's control point

    if (gesture.nodeType !== 'corner') {
      const vx = dragged.x - anchor.x;
      const vy = dragged.y - anchor.y;
      const length = Math.hypot(vx, vy);
      if (length > PATH_HANDLE_EPS) {
        const opposite = gesture.side === 'out' ? node.inHandle : node.outHandle;
        const oppositeLength =
          gesture.nodeType === 'symmetric'
            ? length
            : Math.hypot(opposite.x - anchor.x, opposite.y - anchor.y);
        const realigned = {
          x: anchor.x - (vx / length) * oppositeLength,
          y: anchor.y - (vy / length) * oppositeLength,
        };
        if (gesture.side === 'out') {
          node.inHandle = realigned;
        } else {
          node.outHandle = realigned;
        }
        syncCubicControls(model, gesture.nodeIndex);
      }
    }
    this.commitPathModel(gesture.elementId, model);
  }

  /**
   * Drive the segment drag (C1 / T-S6) to the document point `(x, y)`.
   * Below the click/drag threshold NOTHING happens: the press is still a
   * click (no mutation, zero history entries — the B2 rule). Above it the
   * STRAIGHT segment is converted to a cubic whose MIDPOINT lands EXACTLY
   * on the cursor:
   *
   *   with fixed endpoints A, B and displacement `v`,
   *   `c1 = A + v`, `c2 = B + v` give `B(0.5) = (A + 3c1 + 3c2 + B)/8 =
   *   (A + B)/2 + (3/4)v = midpoint + (3/4)v`, so `v = (cursor −
   *   midpoint)·(4/3)` makes `B(0.5) = cursor` — the factor 4/3 is what
   *   compensates the 3/4 the cubic halves lose.
   *
   * The endpoints never move and keep their `type` (corner for a straight
   * side — its opposite handle still sits on the anchor); only the handles
   * the invariant demands are written: node i gets `outHandle = c1`, node
   * i+1 gets `inHandle = c2` (c1/c2 are the rendering data, handles the
   * editing surface — see path-model.ts).
   *
   * The result is a PREVIEW held by the gesture: the document is only
   * written by `endGesture` at pointerup (inside the transaction opened at
   * pointerdown), so the drag costs ONE undo entry and Escape can still
   * drop it with ZERO. Nothing in the document fires a 'change' event, so
   * the preview repaints explicitly here.
   */
  private moveSegmentGesture(x: number, y: number): void {
    const gesture = this.dragPath;
    if (gesture === null || gesture.kind !== 'segment') return;

    if (!gesture.moved) {
      const threshold = PATH_DRAG_THRESHOLD_PX / this.zoom;
      if (Math.hypot(x - gesture.start.x, y - gesture.start.y) < threshold) return;
      gesture.moved = true;
    }

    const element = this.graph.getElement(gesture.elementId);
    if (!element || element.type !== 'path' || element.locked) return;
    // Rebuilt from the press-time `d` on every move: the preview never
    // depends on a previous frame, so the formula above is exact at any
    // cursor position (and a locked/deleted element simply stops it).
    const model = parsePathModel(gesture.originalD);
    if (!model) return;
    const segment = model.segments[gesture.segmentIndex];
    const start = model.nodes[gesture.segmentIndex];
    const end = model.nodes[gesture.segmentIndex + 1];
    if (!segment || segment.kind !== 'line' || !start || !end) return;

    const a = start.anchor;
    const b = end.anchor;
    const midpoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const v = { x: ((x - midpoint.x) * 4) / 3, y: ((y - midpoint.y) * 4) / 3 };
    const c1 = { x: a.x + v.x, y: a.y + v.y };
    const c2 = { x: b.x + v.x, y: b.y + v.y };

    model.segments[gesture.segmentIndex] = { kind: 'cubic', c1, c2 };
    start.outHandle = { x: c1.x, y: c1.y }; // invariant: c1 mirrors the start node's out handle
    end.inHandle = { x: c2.x, y: c2.y }; // invariant: c2 mirrors the end node's in handle
    // `type` intentionally untouched: the endpoints keep the class they had
    // (corner — the side that stayed straight still has its handle on the
    // anchor, and classifyNode only looks at the handles anyway).
    gesture.preview = model;
    this.render();
  }

  /**
   * Cancel the segment drag on Escape (C1 / T-S6): the preview is dropped
   * WITHOUT being applied, the press-time `d` is written back (normally a
   * no-op — the preview lives in memory and the document never changed;
   * belt and braces for anything else that may have touched the element
   * mid-gesture) and the gesture closes with ZERO history entries
   * (`transactionChanged` never flipped). The overlay repaints explicitly:
   * nothing in the document fired a 'change' event.
   */
  private cancelSegmentGesture(): void {
    const gesture = this.dragPath;
    if (gesture !== null && gesture.kind === 'segment') {
      this.graph.setElementGeometry(gesture.elementId, { d: gesture.originalD });
      this.dragPath = null; // drop the preview BEFORE endGesture: it must not apply
    }
    this.endGesture();
    this.render();
  }

  /**
   * Write an edited path model back into the document (ticket 050 B2):
   * `serializePathModel` → `validatePathData` gate → `setElementGeometry({d})`
   * inside the open gesture transaction. A model that fails either step never
   * reaches the document, so a drag can never leave an invalid `d` behind
   * (`setElementGeometry` re-validates as a second line of defense).
   */
  private commitPathModel(elementId: string, model: PathModel): void {
    const d = serializePathModel(model);
    if (!validatePathData(d).ok) return;
    this.graph.setElementGeometry(elementId, { d });
  }

  /* ------------------------------------------------------------------ */
  /* Drawing mode (plan B2 / T-S3 + B3 fase 1 / T-S5)                   */
  /* ------------------------------------------------------------------ */

  /** Document-space distance test against a draft vertex (screen tolerance / zoom). */
  private nearDrawVertex(x: number, y: number, v: Point): boolean {
    const tol = DRAW_VERTEX_TOLERANCE_PX / this.zoom;
    return Math.hypot(x - v.x, y - v.y) <= tol;
  }

  /**
   * Turn the vertex recorded by the current press into a curved node
   * (C1 / T-S6, Figma-style): once the pointer travels
   * `PATH_DRAG_THRESHOLD_PX` (the B2 click/drag rule), the drag vector
   * `delta = cursor − anchor` defines a SYMMETRIC tangent —
   * `outHandle = anchor + delta`, `inHandle = anchor − delta` — and the
   * segment ENTERING the node becomes a cubic: `c1` is the previous node's
   * `outHandle` (its anchor when that node is a plain corner) and `c2` the
   * new `inHandle`. Returns whether the draft actually changed, so the
   * caller repaints on `true` even when the cursor itself did not move.
   *
   * The FIRST vertex has no incoming segment (and the implied `Z` closing
   * edge always stays straight), so dragging it is a no-op. A press that
   * never passes the threshold is a plain click: the vertex stays a
   * `corner` with a straight side and the session serializes to `M/L/Z`
   * byte-identically to before (all existing T-S5 tests).
   */
  private updateDrawCurve(x: number, y: number, buttons: number): boolean {
    const gesture = this.drawCurveGesture;
    if (gesture === null) return false;
    // The pointerup was lost (released outside the window): hover moves
    // (buttons=0) must stop editing the draft instead of stretching a
    // tangent forever.
    if ((buttons & 1) === 0) {
      this.drawCurveGesture = null;
      return false;
    }
    if (!gesture.moved) {
      const threshold = PATH_DRAG_THRESHOLD_PX / this.zoom;
      if (Math.hypot(x - gesture.start.x, y - gesture.start.y) < threshold) return false;
      gesture.moved = true;
    }

    const draft = this.drawDraft;
    const index = gesture.nodeIndex;
    const node = draft.nodes[index];
    const previous = draft.nodes[index - 1];
    const incoming = draft.segments[index - 1]; // the side ENTERING this vertex
    if (!node || !previous || !incoming) return false;

    const anchor = node.anchor;
    const delta = { x: x - anchor.x, y: y - anchor.y };
    node.outHandle = { x: anchor.x + delta.x, y: anchor.y + delta.y };
    node.inHandle = { x: anchor.x - delta.x, y: anchor.y - delta.y };
    // Mirrored, equal-length handles around the anchor → `symmetric` under
    // the path-model classification (what parsePathModel would infer later).
    node.type = 'symmetric';
    // The in-progress segment turns cubic; `c1` inherits the previous node's
    // out handle (its anchor when that node is a corner).
    draft.segments[index - 1] = {
      kind: 'cubic',
      c1: { x: previous.outHandle.x, y: previous.outHandle.y },
      c2: { x: node.inHandle.x, y: node.inHandle.y },
    };
    return true;
  }

  /**
   * One click in draw mode: close when it lands on the first vertex, else
   * append a vertex. Returns whether a vertex was RECORDED — the draw-path
   * caller uses it to arm the press-drag curve gesture (C1/T-S6) on exactly
   * that vertex; a closing (or ignored) click returns false and arms nothing.
   */
  private onDrawClick(x: number, y: number): boolean {
    const draft = this.drawDraft;
    const first = draft.nodes[0];
    if (first && this.nearDrawVertex(x, y, first.anchor)) {
      // ≥3 vertices → this click closes the drawing; with fewer the click is
      // ignored, so a duplicate of the first vertex is never appended.
      if (draft.nodes.length >= 3) this.closeDraw();
      return false;
    }
    const previous = draft.nodes[draft.nodes.length - 1];
    draft.nodes.push(createDraftNode(x, y));
    if (previous) {
      // T-S6 inheritance: a curved previous node hands its OUT handle over
      // as `c1`, so the new incoming side is born a cubic and serializes as
      // `C`. Our serializer normalizes every continuation to `C` instead of
      // emitting `S` — and that is geometrically identical for the symmetric
      // tangent a press-drag creates (in = anchor − delta, out =
      // anchor + delta): the reflected control point of the previous `c2`
      // about the anchor IS the out handle, i.e. exactly the `c1` an `S`
      // would write. A plain corner hands its anchor over and the side stays
      // a straight `L`.
      draft.segments.push(
        isDegenerateHandle(previous.outHandle, previous.anchor)
          ? { kind: 'line' }
          : {
              kind: 'cubic',
              c1: { x: previous.outHandle.x, y: previous.outHandle.y },
              c2: { x, y },
            },
      );
    }
    this.render();
    return true;
  }

  /**
   * Double-click closes the draft. The second click of the pair already
   * appended the closing vertex, so it is dropped first — but only when the
   * last vertex really sits where the double-click happened (near the first
   * vertex those clicks are ignored instead). Fewer than 3 vertices after
   * that → closeDraw() discards the session exactly like a cancel.
   */
  private onDrawDoubleClick(e: MouseEvent): void {
    if (this.drawMode === 'select') return;
    const { x, y } = this.screenToDoc(e.clientX, e.clientY);
    const draft = this.drawDraft;
    const last = draft.nodes[draft.nodes.length - 1];
    if (last && draft.nodes.length >= 2 && this.nearDrawVertex(x, y, last.anchor)) {
      // The vertex takes its incoming segment with it (C1/T-S6): the guard
      // above guarantees one exists (≥2 nodes), keeping `segments = nodes − 1`.
      draft.nodes.pop();
      draft.segments.pop();
    }
    this.closeDraw();
  }

  /** Terminate the full gesture: write a finished segment-drag preview (C1 /
   * T-S6 — pointerup, the window safety net or a stale-press cleanup), then
   * commit the open transaction and reset all drag state to idle (idempotent).
   * A preview applied here lands inside the transaction opened at
   * pointerdown, so the whole drag collapses into ONE undo entry — and a
   * gesture whose preview was dropped by `cancelSegmentGesture` (Escape) has
   * nothing to write, so its commit pushes ZERO. An active marquee is
   * discarded without being applied (stale-gesture cleanup matches the other
   * gestures; a normal release applies it in onPointerUp / the window safety
   * net first). The draft press-drag gesture of a draw session ends here too. */
  private endGesture(): void {
    const gesture = this.dragPath;
    if (gesture !== null && gesture.kind === 'segment' && gesture.preview !== null) {
      this.commitPathModel(gesture.elementId, gesture.preview);
    }
    if (this.inGesture) {
      this.graph.commitTransaction();
      this.inGesture = false;
    }
    this.isDragging = false;
    this.dragStart = null;
    this.dragElementId = null;
    this.dragRefId = null;
    this.dragStartDoc = null;
    this.dragHandleIndex = null;
    this.dragStartBounds = null;
    this.dragLineEndpoint = null;
    this.dragPath = null;
    this.drawCurveGesture = null;
    this.marquee = null;
  }

  private getElementDocPos(id: string): { x: number; y: number } | null {
    const el = this.graph.getElement(id);
    if (!el) return null;
    const b = getElementBounds(el);
    return { x: b.left, y: b.top };
  }
}
