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
import { buildPathData } from '../../shared/geometry/path-generate.js';
import { validatePathData } from '../../shared/geometry/path-data.js';
import {
  parsePathModel,
  serializePathModel,
  type PathModel,
  type PathNodeType,
} from '../../shared/geometry/path-model.js';
import { deleteNode } from '../../shared/geometry/path-ops.js';
import { getElementBounds } from '../scene-graph/transform.js';
import { hitTestPath, type PathHit, type PathTangentSide } from './path-hits.js';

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

/** A path node/tangent drag gesture (ticket 050 B2), captured at pointerdown
 * and owned by `CanvasRenderer.dragPath`. `start` is the press position in
 * document coords (feeds the click/drag threshold); `anchor` (node) is the
 * anchor at press time and doubles as the Shift snap origin; `nodeType`
 * (tangent) freezes the continuity class at press time so a mid-drag
 * reclassification can never switch the opposite-handle rule halfway; `moved`
 * flips to true once the threshold is exceeded — until then the gesture is
 * still a click. Mutually exclusive with dragHandleIndex / dragLineEndpoint /
 * dragRefId: a gesture sets at most one of them. */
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

/** Interaction mode (plan B2 / T-S3 + B3 fase 1 / T-S5): the default
 * selector, or a click-by-click drawing session entered from the Polygon or
 * the Path button. Both sessions share the same engine; only the geometry
 * committed on close differs (polygon `points` vs path `d` M/L/Z). */
export type CanvasDrawMode = 'select' | 'draw-polygon' | 'draw-path';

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
  /** Vertices recorded so far in the current drawing session (document coords). */
  private drawPoints: Point[] = [];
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
    this.drawPoints = [];
    this.drawCursor = null;
    this.render();
  }

  /**
   * Close the current drawing session (double-click or click on the first
   * vertex; Enter drives it from T-S4's keyboard listener).
   *
   * With ≥3 vertices the drawing is created inside ONE transaction —
   * `addElement` + `setElementGeometry` coalesced → exactly one undo entry —
   * and becomes the selection. Polygon mode commits `points`; path mode
   * generates the `d` from the nodes and runs `validatePathData` BEFORE
   * committing (an invalid value discards the session like a cancel — the
   * document is never touched with a broken `d`). With fewer vertices the
   * session is discarded exactly like `cancelDraw`: no element, no history
   * entry, no leftovers.
   */
  closeDraw(): void {
    const mode = this.drawMode;
    const vertices = this.drawPoints;
    this.resetDrawState();

    if (vertices.length >= 3) {
      if (mode === 'draw-path') {
        // T-S5: generate the straight-segment `d` and validate it before
        // opening the transaction — a value that fails validatePathData
        // never reaches the document.
        const d = buildPathData(vertices);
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
        const points = serializePoints(vertices);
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

  /** Drop all draft state and return to select mode (shared by close/cancel). */
  private resetDrawState(): void {
    this.drawMode = 'select';
    this.drawPoints = [];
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
   *    `Supr`/`Backspace` = drop the LAST draft vertex — never the selected
   *    element (app.ts skips its delete branch in draw mode).
   * 3. **With an active path node** (B3, capture phase — see below) `Supr`/
   *    `Backspace` deletes that NODE and `Escape` drops it; the key never
   *    reaches app.ts, so the element is never deleted by accident.
   * 4. **Outside a session with no active node** neither listener does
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
    // With no active node the handler returns without touching the event,
    // so app.ts's behavior stays byte-identical.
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
      this.closeDraw();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      // Supr = borrar el ÚLTIMO borrador (nunca la selección); consume la
      // tecla aunque el draft esté vacío.
      e.preventDefault();
      if (this.drawPoints.length > 0) {
        this.drawPoints.pop();
        this.render();
      }
      return;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Active path node shortcuts (ticket 050 B3)                          */
  /* ------------------------------------------------------------------ */

  /**
   * `Supr`/`Backspace` and `Escape` while a path node is ACTIVE (ticket 050
   * B3), dispatched on `window` in the CAPTURE phase — see the registration
   * in `bindKeyboardEvents` for why capture is what guarantees precedence
   * over app.ts's element delete:
   *
   * - **Delete/Backspace** deletes the active NODE and is consumed in EVERY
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
   * (it owns these keys — T-S4), and only then the active node. With no
   * active node — or a stale one whose element is no longer the primary
   * selection — the event is left completely untouched.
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
    // 3. No active node → app.ts keeps the key byte-identically.
    const active = this.pathActiveNode;
    if (active === null) return;
    // Belt and braces: the active node only ever describes the CURRENT
    // primary path (`selectionchange` and `render` drop it otherwise), so a
    // stale index can never edit another element — and since the selection
    // really moved, app.ts must keep the key (it deletes the new selection).
    if (active.elementId !== this.selection.primary) return;

    if (e.key === 'Delete' || e.key === 'Backspace') {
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
      // Same rule: while a gesture is in course the key is left alone (the
      // gesture owns the pointer, not the keyboard).
      if (this.inGesture) return;
      e.preventDefault();
      // Purely visual state: no document, no history, no selection change.
      this.pathActiveNode = null;
      this.render();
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
        const svgEl = this.elementToSvg(item.element);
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
        const isPrimary = id === primary;
        // B1 (Opción 1): a primary line gets its two endpoint handles instead
        // of the 8-box; every other type keeps the unchanged options below.
        const line =
          isPrimary && element.type === 'line'
            ? {
                x1: element.properties.x1 ?? 0,
                y1: element.properties.y1 ?? 0,
                x2: element.properties.x2 ?? 0,
                y2: element.properties.y2 ?? 0,
              }
            : undefined;
        this.drawSelectionBox(getElementBounds(element), {
          color: isPrimary ? PRIMARY_SELECTION_COLOR : SECONDARY_SELECTION_COLOR,
          handles: isPrimary,
          line,
        });
        // Ticket 050 B1: the primary path stacks its node/tangent handles ON
        // TOP of the unchanged 8-box (ticket 019 keeps painting it exactly as
        // before — this only ADDS). While a draw session is active the draft
        // owns the canvas, so no path handles are painted outside select mode.
        if (isPrimary && element.type === 'path' && this.drawMode === 'select') {
          this.drawPathHandles(element, PRIMARY_SELECTION_COLOR);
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

    // B2 (T-S3) + B3 (T-S5): drawing draft (polygon or path) — same rules as the marquee above
    // (viewport coords, painted last, pointer-events none): the polyline is
    // the vertices recorded so far and the ghost segment stretches from the
    // last vertex to the pointer.
    if (this.drawMode !== 'select' && this.drawPoints.length > 0) {
      const draft = document.createElementNS(SVG_NS, 'polyline');
      draft.setAttribute('points', this.drawPoints.map((p) => `${p.x},${p.y}`).join(' '));
      draft.setAttribute('fill', 'none');
      draft.setAttribute('stroke', PRIMARY_SELECTION_COLOR);
      draft.setAttribute('stroke-width', '1');
      draft.setAttribute('stroke-dasharray', '4,3');
      draft.setAttribute('pointer-events', 'none');
      draft.classList.add(CLASSES.draw);
      this.viewport.appendChild(draft);

      const last = this.drawPoints[this.drawPoints.length - 1];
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
    if (this.drawMode !== 'select') {
      this.onDrawClick(x, y);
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

    // Path node/tangent overlay (ticket 050 B2): with a path as the PRIMARY
    // selection, a press that lands on one of its overlay handles starts a
    // node/tangent gesture. ROUTING ORDER (documented, ticket 050):
    //   1. the 8-box above — a press whose target literally carries
    //      `data-handle-index` (ticket 019) starts the resize and never
    //      reaches this branch;
    //   2. THIS overlay branch — `hitTestPath` over the primary path in
    //      document coords, so it beats the body move (4) and the marquee
    //      (the empty-space branch of 4) exactly as the ticket demands;
    //   3. the line endpoint handle (B1) — mutually exclusive by element
    //      type, it is a no-op for a path;
    //   4. the unchanged body hit test below.
    // Segments only HOVER (B1): a press on the path body falls through to the
    // plain body-move gesture, unchanged.
    const primaryPathId = this.selection.primary;
    if (primaryPathId != null && this.tryStartPathGesture(primaryPathId, x, y)) return;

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
   * Start a path node/tangent gesture (ticket 050 B2) when the document point
   * `(x, y)` lands on an overlay handle of the PRIMARY path — `hitTestPath`
   * reports a `node` or a `tangent` with the same tolerance and precedence the
   * hover uses, so what B1 highlights is exactly what B2 grabs. Returns true
   * when the gesture owns the press; false (non-path primary, locked element,
   * unparseable `d`, miss, or a SEGMENT press) leaves the caller's routing
   * untouched — segments only hover and keep today's body-move gesture.
   *
   * Like every other gesture the transaction is opened here and committed by
   * `endGesture`, so a press that never moves writes nothing and costs zero
   * undo entries (the transaction only pushes when something changed).
   */
  private tryStartPathGesture(primaryId: string, x: number, y: number): boolean {
    const element = this.graph.getElement(primaryId);
    if (!element || element.type !== 'path' || element.locked) return false;
    const model = parsePathModel(String(element.properties.d ?? ''));
    if (!model) return false;
    const hit = hitTestPath(model, { x, y }, this.zoom);
    if (hit === null || hit.kind === 'segment') return false;
    const node = model.nodes[hit.nodeIndex];
    if (!node) return false;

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

  private onPointerMove(e: PointerEvent): void {
    // B2 (T-S3) + B3 (T-S5): while drawing, the pointer only drives the ghost segment
    // (hover, any button state) — no gesture and no document mutation.
    if (this.drawMode !== 'select') {
      const { x, y } = this.screenToDoc(e.clientX, e.clientY);
      if (!this.drawCursor || this.drawCursor.x !== x || this.drawCursor.y !== y) {
        this.drawCursor = { x, y };
        if (this.drawPoints.length > 0) this.render();
      }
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

    // Path node/tangent mode (ticket 050 B2): the grabbed anchor follows the
    // pointer — with Shift snapped around the anchor captured at pointerdown,
    // same rule as the line endpoint below — or only the grabbed tangent
    // handle does, re-aligning the opposite one per the node's continuity
    // class. Each applied change serializes the model and passes the
    // validatePathData gate inside the transaction opened at pointerdown →
    // one undo entry per gesture. Arc-adjacent nodes are rejected outright
    // (arcs are read-only): no `d` change, no history entry.
    if (this.dragPath !== null) {
      this.movePathGesture(x, y, e.shiftKey);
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
    if (gesture === null) return;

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

  /** One click in draw mode: close when it lands on the first vertex, else append. */
  private onDrawClick(x: number, y: number): void {
    const first = this.drawPoints[0];
    if (first && this.nearDrawVertex(x, y, first)) {
      // ≥3 vertices → this click closes the drawing; with fewer the click is
      // ignored, so a duplicate of the first vertex is never appended.
      if (this.drawPoints.length >= 3) this.closeDraw();
      return;
    }
    this.drawPoints.push({ x, y });
    this.render();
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
    const last = this.drawPoints[this.drawPoints.length - 1];
    if (last && this.drawPoints.length >= 2 && this.nearDrawVertex(x, y, last)) {
      this.drawPoints.pop();
    }
    this.closeDraw();
  }

  /** Terminate the full gesture: commit the open transaction and reset all
   * drag state to idle (idempotent). An active marquee is discarded without
   * being applied (stale-gesture cleanup matches the other gestures; a
   * normal release applies it in onPointerUp / the window safety net first). */
  private endGesture(): void {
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
    this.marquee = null;
  }

  private getElementDocPos(id: string): { x: number; y: number } | null {
    const el = this.graph.getElement(id);
    if (!el) return null;
    const b = getElementBounds(el);
    return { x: b.left, y: b.top };
  }
}
