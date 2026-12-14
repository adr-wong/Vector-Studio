/**
 * host/scene-graph/graph.ts — DocumentGraph: in-memory document tree + undo/redo history.
 *
 * Owns the Document, applies every mutation, and maintains an undo/redo ledger of
 * document snapshots. Emits a 'change' event (via EventTarget) after each mutation so
 * the UI can re-render live.
 *
 * Strict TypeScript. No `any`.
 */

import type {
  Animation,
  AnimationDraft,
  AnimationPatch,
  Document,
  Element,
  ElementProperties,
  ElementType,
  HistoryEntry,
  MutationKind,
  ReferenceImage,
} from '../../shared/model.js';
import { createElement, generateElementId } from '../../shared/elements.js';
import {
  DEFAULT_CANVAS_HEIGHT,
  DEFAULT_CANVAS_WIDTH,
  DEFAULT_DOCUMENT_TITLE,
  DUPLICATE_OFFSET,
} from '../../shared/constants.js';
import {
  getElementBounds,
  moveElementProperties,
  resizeElementProperties,
  restyleElementProperties,
  scaleElementProperties,
} from './transform.js';
import { parseSvgToDocument } from './svg-import.js';
import {
  hasAncestorInSet,
  rotateLeafDescendants,
  scaleDescendants,
  translateDescendants,
} from './group-transform.js';
import { translatePathData, validatePathData } from '../../shared/geometry/path-data.js';
import { validateAnimation } from '../../shared/animation.js';
import { translatePoints, serializePoints, parsePoints } from '../../shared/geometry/points.js';
import { validateElementName } from '../../shared/element-name.js';

/**
 * Cheap "did the reference images change?" check used on every mutation.
 *
 * Avoids `JSON.stringify` on reference images: their `src` is a multi-MB
 * base64 data URL, and this comparison runs on every pointermove during a
 * drag as well as on every element-only mutation. Only metadata fields are
 * compared, plus `src.length` (O(1)) as a cheap guard. A src-only change
 * with identical length and identical metadata cannot occur mid-session:
 * `updateReferenceImage` does not accept a `src` patch (the only API that
 * can change it), and adding a ref changes the array length.
 */
function referenceImagesChanged(
  a: readonly ReferenceImage[],
  b: readonly ReferenceImage[],
): boolean {
  if (a.length !== b.length) return true;
  for (let i = 0; i < a.length; i++) {
    const ra = a[i];
    const rb = b[i];
    if (
      ra.id !== rb.id ||
      ra.x !== rb.x ||
      ra.y !== rb.y ||
      ra.width !== rb.width ||
      ra.height !== rb.height ||
      ra.opacity !== rb.opacity ||
      ra.visible !== rb.visible ||
      ra.locked !== rb.locked ||
      ra.zIndex !== rb.zIndex ||
      ra.src.length !== rb.src.length
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Ticket 052: does a restyle patch carry box/rotation keys that a group must
 * propagate to its descendants? Any other style (fill, opacity, …) keeps the
 * exact pre-ticket behavior.
 */
function groupTouchesTransform(styles: ElementProperties): boolean {
  return (
    styles.x !== undefined ||
    styles.y !== undefined ||
    styles.width !== undefined ||
    styles.height !== undefined ||
    styles.rotation !== undefined
  );
}

/**
 * Scope of a distribute operation (ticket T029):
 * - `'selection'` (default): repartes within the selected elements (the
 *   outermost selected centers — Phase 4.6 behavior, unchanged).
 * - `'page'`: repartes across the whole document (page) bounds.
 */
export type DistributeScope = 'selection' | 'page';

export class DocumentGraph extends EventTarget {
  private document: Document;
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private maxHistory = 200;

  private transactionDepth = 0;
  private transactionSnapshot: Document | null = null;
  private transactionChanged = false;

  constructor(initialDocument?: Document) {
    super();
    this.document = initialDocument ?? this.createBlankDocument();
  }

  /* ------------------------------------------------------------------ */
  /* Read access                                                        */
  /* ------------------------------------------------------------------ */

  /** Current document (read-only reference; callers should not mutate directly). */
  getDocument(): Document {
    return this.document;
  }

  /** Element by id, or undefined. */
  getElement(id: string): Element | undefined {
    return this.document.elements.find((e) => e.id === id);
  }

  /** Elements sorted by zIndex (ascending = back to front). */
  getElementsSortedByZ(): Element[] {
    return [...this.document.elements].sort((a, b) => a.zIndex - b.zIndex);
  }

  /** Children of a group (elements whose parentId === groupId). */
  getGroupChildren(groupId: string): Element[] {
    return this.document.elements.filter((e) => e.parentId === groupId);
  }

  /** Current history depth info. */
  getHistory(): { undo: number; redo: number } {
    return { undo: this.undoStack.length, redo: this.redoStack.length };
  }

  /** Whether undo is available. */
  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  /** Whether redo is available. */
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /* ------------------------------------------------------------------ */
  /* Document lifecycle                                                 */
  /* ------------------------------------------------------------------ */

  /** Create a brand-new blank document, replacing current (pushes to history). */
  createDocument({
    width = DEFAULT_CANVAS_WIDTH,
    height = DEFAULT_CANVAS_HEIGHT,
    title = DEFAULT_DOCUMENT_TITLE,
  }: { width?: number; height?: number; title?: string } = {}): Document {
    const now = Date.now();
    const doc: Document = {
      id: `doc_${generateElementId()}`,
      width,
      height,
      elements: [],
      referenceImages: [],
      metadata: { title, created: now, modified: now },
    };
    this.pushSnapshot(structuredClone(this.document));
    this.document = doc;
    this.dispatchChange();
    return this.document;
  }

  /** Replace the current document wholesale (used by import / restore). No history push. */
  setDocument(doc: Document): void {
    this.document = doc;
    this.undoStack = [];
    this.redoStack = [];
    this.dispatchChange();
  }

  private createBlankDocument(): Document {
    const now = Date.now();
    return {
      id: `doc_${generateElementId()}`,
      width: DEFAULT_CANVAS_WIDTH,
      height: DEFAULT_CANVAS_HEIGHT,
      elements: [],
      referenceImages: [],
      metadata: { title: DEFAULT_DOCUMENT_TITLE, created: now, modified: now },
    };
  }

  /* ------------------------------------------------------------------ */
  /* History / undo-redo                                                */
  /* ------------------------------------------------------------------ */

  /** Push a pre-mutation snapshot onto the undo stack and clear the redo stack. */
  private pushSnapshot(doc: Document): void {
    const entry: HistoryEntry = {
      id: `hist_${generateElementId()}`,
      timestamp: Date.now(),
      // Correctness over perf: `structuredClone` deep-copies reference-image
      // data URLs so undo/redo restores the exact `src` (undo must not hand
      // back a mutated string). That means up to `maxHistory` copies of each
      // multi-MB data URL can be retained — an accepted memory tradeoff; the
      // per-mutation stringify hot path (see referenceImagesChanged) is the
      // one that matters for interaction latency.
      document: structuredClone(doc),
    };
    this.undoStack.push(entry);
    if (this.undoStack.length > this.maxHistory) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  /** Undo the last mutation. Returns the restored document or null if none. */
  undo(): Document | null {
    if (this.undoStack.length === 0) return null;
    const current = structuredClone(this.document);
    const previous = this.undoStack.pop()!;
    this.redoStack.push({
      id: `hist_${generateElementId()}`,
      timestamp: Date.now(),
      document: current,
    });
    this.document = previous.document;
    this.dispatchChange();
    return this.document;
  }

  /** Redo the last undone mutation. Returns the restored document or null. */
  redo(): Document | null {
    if (this.redoStack.length === 0) return null;
    const current = structuredClone(this.document);
    const next = this.redoStack.pop()!;
    this.undoStack.push({
      id: `hist_${generateElementId()}`,
      timestamp: Date.now(),
      document: current,
    });
    this.document = next.document;
    this.dispatchChange();
    return this.document;
  }

  private dispatchChange(): void {
    this.dispatchEvent(new CustomEvent('change', { detail: { document: this.document } }));
  }

  /* ------------------------------------------------------------------ */
  /* Transactions (gesture coalescing)                                   */
  /* ------------------------------------------------------------------ */

  /** Begin a gesture: capture pre-state once; suppress intermediate history pushes. */
  beginTransaction(): void {
    if (this.transactionDepth === 0) {
      this.transactionSnapshot = structuredClone(this.document);
      this.transactionChanged = false;
    }
    this.transactionDepth += 1;
  }

  /** End a gesture: if anything changed, push the pre-state as ONE history entry. */
  commitTransaction(): void {
    if (this.transactionDepth === 0) return;
    this.transactionDepth -= 1;
    if (this.transactionDepth > 0) return;
    if (this.transactionChanged && this.transactionSnapshot) {
      this.pushSnapshot(this.transactionSnapshot);
    }
    this.transactionSnapshot = null;
    this.transactionChanged = false;
  }

  /* ------------------------------------------------------------------ */
  /* Mutations (each pushes a snapshot)                                 */
  /* ------------------------------------------------------------------ */

  private snapshotAndApply(_kind: MutationKind, mutate: (doc: Document) => void): boolean {
    const next = structuredClone(this.document);
    mutate(next);
    // Skip history entry if nothing effectively changed (ignores metadata.modified).
    const changed =
      JSON.stringify(next.elements) !== JSON.stringify(this.document.elements) ||
      referenceImagesChanged(this.document.referenceImages, next.referenceImages);
    if (!changed) return false;
    if (this.transactionDepth > 0) {
      next.metadata.modified = Date.now();
      this.document = next;
      this.transactionChanged = true;
      this.dispatchChange();
      return true;
    }
    this.pushSnapshot(structuredClone(this.document));
    next.metadata.modified = Date.now();
    this.document = next;
    this.dispatchChange();
    return true;
  }

  /** Add an element to the document (appended at front / highest z). */
  addElement(type: ElementType, id?: string): Element {
    const element = createElement(type, id);
    const sorted = this.getElementsSortedByZ();
    const topZ = sorted.length > 0 ? sorted[sorted.length - 1].zIndex + 1 : 0;
    element.zIndex = topZ;

    this.snapshotAndApply('add-element', (doc) => {
      doc.elements.push(element);
    });
    return element;
  }

  /**
   * Insert elements into the current document WITHOUT replacing it (spec 04:
   * "insert item into current document — its contents are added to the active
   * document"). Returns the NEW element ids in insertion order.
   *
   * - The input is deep-cloned (`structuredClone`): the caller's array and
   *   objects never share references with the stored document, so the same
   *   library item can be inserted repeatedly without aliasing.
   * - Ids are ALWAYS regenerated (`generateElementId`) — including a fresh id
   *   for every entry of each element's `animations`. `parentId` is remapped
   *   through the old→new id map; a parent outside the inserted set clears to
   *   `undefined`.
   * - zIndex is assigned sequentially above the current maximum (0 upward on
   *   an empty document), preserving the input's relative order. Existing
   *   elements are untouched.
   * - Reference images of a saved document are NOT inserted: they are
   *   workspace tracing aids, not artwork (export also excludes them by
   *   default).
   * - ONE undo step: a single `undo()` restores the exact pre-insert
   *   document. An empty input is a no-op — no history entry, no 'change'
   *   event.
   */
  insertElements(elements: readonly Element[]): string[] {
    const cloned: Element[] = structuredClone([...elements]);
    if (cloned.length === 0) return [];

    // Fresh id per element; the map also drives parentId remapping.
    const idMap = new Map<string, string>();
    const newIds: string[] = [];
    for (const el of cloned) {
      const newId = generateElementId();
      idMap.set(el.id, newId);
      newIds.push(newId);
    }

    // zIndex: sequentially above the current maximum, input order preserved.
    const maxZ =
      this.document.elements.length > 0
        ? Math.max(...this.document.elements.map((e) => e.zIndex))
        : -1;

    cloned.forEach((el, index) => {
      el.id = newIds[index];
      if (el.parentId !== undefined) {
        // Remap through the inserted set; parents outside it clear to undefined.
        el.parentId = idMap.get(el.parentId);
      }
      if (el.animations) {
        for (const animation of el.animations) {
          animation.id = `anim_${generateElementId()}`;
        }
      }
      el.zIndex = maxZ + 1 + index;
    });

    this.snapshotAndApply('import-svg', (doc) => {
      doc.elements.push(...cloned);
    });
    return newIds;
  }

  /** Remove an element by id. Returns the removed element or undefined. */
  removeElement(id: string): Element | undefined {
    const removed = this.getElement(id);
    if (!removed) return undefined;

    this.snapshotAndApply('remove-element', (doc) => {
      doc.elements = doc.elements.filter((e) => e.id !== id);
      // Unparent any children of a removed group.
      for (const child of doc.elements) {
        if (child.parentId === id) child.parentId = undefined;
      }
    });
    return removed;
  }

  /** Clear the document: remove all elements and reference images. Undoable. */
  clearDocument(): void {
    this.snapshotAndApply('clear-document', (doc) => {
      doc.elements = [];
      doc.referenceImages = [];
    });
  }

  /** Move an element by dx/dy (document coordinates). */
  moveElement(id: string, dx: number, dy: number): boolean {
    const element = this.getElement(id);
    if (!element || element.locked) return false;

    this.snapshotAndApply('move-element', (doc) => {
      const target = doc.elements.find((e) => e.id === id)!;
      target.properties = moveElementProperties(target, dx, dy);
      // Ticket 052 D1: the render is flat, so the group's translate must be
      // propagated to the descendants (absolute geometry kept).
      if (target.type === 'group') translateDescendants(doc, id, dx, dy);
    });
    return true;
  }

  /** Move an element to an absolute x/y (top-left anchor where applicable). */
  setElementPosition(id: string, x: number, y: number): boolean {
    const element = this.getElement(id);
    if (!element || element.locked) return false;

    this.snapshotAndApply('set-coordinates', (doc) => {
      const target = doc.elements.find((e) => e.id === id)!;
      let props = { ...target.properties };
      const before = getElementBounds(target);
      switch (target.type) {
        case 'rect':
          props.x = x;
          props.y = y;
          break;
        case 'ellipse':
          props.cx = x + (target.properties.rx ?? 0);
          props.cy = y + (target.properties.ry ?? 0);
          break;
        case 'line': {
          const dx = x - (target.properties.x1 ?? 0);
          const dy = y - (target.properties.y1 ?? 0);
          props.x1 = x;
          props.y1 = y;
          props.x2 = (target.properties.x2 ?? 0) + dx;
          props.y2 = (target.properties.y2 ?? 0) + dy;
          break;
        }
        case 'text':
        case 'image':
        case 'group':
          props.x = x;
          props.y = y;
          break;
        case 'path':
        case 'polygon': {
          const dx = x - before.left;
          const dy = y - before.top;
          props = moveElementProperties(target, dx, dy);
          break;
        }
      }
      if (target.type === 'rect') {
        props.width = before.width;
        props.height = before.height;
      }
      if (target.type === 'image') {
        props.width = before.width;
        props.height = before.height;
      }
      if (target.type === 'group') {
        props.width = before.width;
        props.height = before.height;
      }
      target.properties = props;
      // Ticket 052 D1: move the descendants by the same box delta.
      if (target.type === 'group') {
        translateDescendants(doc, id, x - before.left, y - before.top);
      }
    });
    return true;
  }

  /** Resize an element to width/height. */
  resizeElement(id: string, width: number, height: number): boolean {
    const element = this.getElement(id);
    if (!element || element.locked) return false;

    this.snapshotAndApply('resize-element', (doc) => {
      const target = doc.elements.find((e) => e.id === id)!;
      if (target.type === 'group') {
        // Ticket 052 D1: fix the box as requested (today's behavior) and
        // scale the descendants around the CURRENT top-left by (w/w0, h/h0).
        const before = getElementBounds(target);
        const w1 = Math.max(width, 1);
        const h1 = Math.max(height, 1);
        const sx = w1 / Math.max(before.width, 1);
        const sy = h1 / Math.max(before.height, 1);
        target.properties = resizeElementProperties(target, w1, h1);
        scaleDescendants(doc, id, sx, sy, before.left, before.top);
      } else {
        target.properties = resizeElementProperties(target, width, height);
      }
    });
    return true;
  }

  /** Scale an element's geometry by (sx, sy) around origin (ox, oy). */
  scaleElement(id: string, sx: number, sy: number, ox: number, oy: number): boolean {
    const element = this.getElement(id);
    if (!element || element.locked) return false;

    this.snapshotAndApply('resize-element', (doc) => {
      const target = doc.elements.find((e) => e.id === id)!;
      if (target.type === 'group') {
        // Ticket 052 D1: scaleElementProperties is a no-op for groups, so the
        // box itself must scale around (ox, oy) here, plus the descendants.
        if (sx === 1 && sy === 1) return;
        const b = getElementBounds(target);
        const props = { ...target.properties };
        props.x = ox + (b.left - ox) * sx;
        props.y = oy + (b.top - oy) * sy;
        props.width = b.width * sx;
        props.height = b.height * sy;
        target.properties = props;
        scaleDescendants(doc, id, sx, sy, ox, oy);
      } else {
        target.properties = scaleElementProperties(target, sx, sy, ox, oy);
      }
    });
    return true;
  }

  /** Rotate an element by degrees. */
  rotateElement(id: string, degrees: number): boolean {
    const element = this.getElement(id);
    if (!element || element.locked) return false;

    this.snapshotAndApply('rotate-element', (doc) => {
      const target = doc.elements.find((e) => e.id === id)!;
      // Ticket 052 D1: the group's rotation is absolute; the DELTA is what
      // the descendants must absorb (rotate each leaf's bounds center around
      // the group center, add the delta to its own rotation prop).
      const prevRotation = target.properties.rotation ?? 0;
      const delta = degrees - prevRotation;
      target.properties = restyleElementProperties(target, { rotation: degrees });
      if (target.type === 'group' && delta !== 0) {
        const b = getElementBounds(target);
        rotateLeafDescendants(doc, id, delta, b.centerX, b.centerY);
      }
    });
    return true;
  }

  /** Restyle selected element(s) with property overrides. */
  restyleElement(id: string, styles: ElementProperties): boolean {
    const element = this.getElement(id);
    if (!element || element.locked) return false;

    this.snapshotAndApply('restyle-element', (doc) => {
      const target = doc.elements.find((e) => e.id === id)!;
      if (target.type === 'group' && groupTouchesTransform(styles)) {
        // Ticket 052 D1 (MCP vs_element_update door): derive the translation /
        // scale / rotation deltas from the box before → after and propagate
        // them to the descendants. Styles without these keys behave exactly
        // as before.
        const before = getElementBounds(target);
        const prevRotation = target.properties.rotation ?? 0;
        target.properties = restyleElementProperties(target, styles);
        const after = getElementBounds(target);
        translateDescendants(doc, id, after.left - before.left, after.top - before.top);
        const sx = styles.width !== undefined ? after.width / Math.max(before.width, 1) : 1;
        const sy = styles.height !== undefined ? after.height / Math.max(before.height, 1) : 1;
        scaleDescendants(doc, id, sx, sy, after.left, after.top);
        const deltaRotation = (target.properties.rotation ?? 0) - prevRotation;
        if (deltaRotation !== 0) {
          rotateLeafDescendants(doc, id, deltaRotation, after.centerX, after.centerY);
        }
      } else {
        target.properties = restyleElementProperties(target, styles);
      }
    });
    return true;
  }

  /** Set opacity on an element. */
  setElementOpacity(id: string, opacity: number): boolean {
    return this.restyleElement(id, { opacity: Math.min(1, Math.max(0, opacity)) });
  }

  /** Set font properties on a text element. */
  setElementFont(id: string, font: { family?: string; size?: number }): boolean {
    const element = this.getElement(id);
    if (!element || element.type !== 'text') return false;
    const styles: ElementProperties = {};
    if (font.family !== undefined) styles['font-family'] = font.family;
    if (font.size !== undefined) styles['font-size'] = font.size;
    return this.restyleElement(id, styles);
  }

  /** Set text content. */
  setElementContent(id: string, content: string): boolean {
    const element = this.getElement(id);
    if (!element || element.type !== 'text') return false;
    return this.restyleElement(id, { content });
  }

  /** Set geometry (d or points) of a path or polygon element. Validates the value. */
  setElementGeometry(id: string, geometry: { d?: string; points?: string }): boolean {
    const element = this.getElement(id);
    if (!element || element.locked) return false;

    if (geometry.d !== undefined) {
      if (element.type !== 'path') return false;
      if (!validatePathData(geometry.d).ok) return false;
    }
    if (geometry.points !== undefined) {
      if (element.type !== 'polygon') return false;
      if (parsePoints(geometry.points).points.length < 1) return false;
    }

    return this.snapshotAndApply('set-geometry', (doc) => {
      const target = doc.elements.find((e) => e.id === id)!;
      const props = { ...target.properties };
      if (geometry.d !== undefined) props.d = geometry.d;
      if (geometry.points !== undefined) props.points = geometry.points;
      target.properties = props;
    });
  }

  /**
   * Move a single line endpoint to an absolute document position (B1).
   * The opposite endpoint is left exactly where it is. Returns false for a
   * missing, locked, or non-line element. One undo entry per call (coalesced
   * into the surrounding transaction when a gesture is open).
   */
  setLineEndpoint(id: string, endpoint: 'p1' | 'p2', x: number, y: number): boolean {
    const element = this.getElement(id);
    if (!element || element.locked || element.type !== 'line') return false;

    return this.snapshotAndApply('set-geometry', (doc) => {
      const target = doc.elements.find((e) => e.id === id)!;
      const props = { ...target.properties };
      if (endpoint === 'p1') {
        props.x1 = x;
        props.y1 = y;
      } else {
        props.x2 = x;
        props.y2 = y;
      }
      target.properties = props;
    });
  }

  /** Set element visibility. */
  setElementVisibility(id: string, visible: boolean): boolean {
    const element = this.getElement(id);
    if (!element) return false;
    this.snapshotAndApply('set-visibility', (doc) => {
      const target = doc.elements.find((e) => e.id === id)!;
      target.visible = visible;
    });
    return true;
  }

  /** Set element locked state. */
  setElementLock(id: string, locked: boolean): boolean {
    const element = this.getElement(id);
    if (!element) return false;
    this.snapshotAndApply('set-lock', (doc) => {
      const target = doc.elements.find((e) => e.id === id)!;
      target.locked = locked;
    });
    return true;
  }

  /**
   * Set (or clear) an element's optional display name (plan
   * layers-and-naming T-L1). The raw input is normalized by
   * `validateElementName`: trimmed, and blank ⇒ the `name` field is
   * DELETED (never stored as ''). Returns false for a missing or LOCKED
   * element — the same convention as `restyleElement` — or when validation
   * fails (over-length / control characters), leaving the document
   * untouched. An effective rename pushes ONE undo entry via
   * `snapshotAndApply`; a no-op rename (same value / clearing an already
   * unnamed element) pushes none.
   */
  setElementName(id: string, name: string): boolean {
    const element = this.getElement(id);
    if (!element || element.locked) return false;

    const validation = validateElementName(name);
    if (!validation.ok) return false;
    const nextName: string | undefined = validation.name;

    this.snapshotAndApply('rename-element', (doc) => {
      const target = doc.elements.find((e) => e.id === id)!;
      if (nextName === undefined) delete target.name;
      else target.name = nextName;
    });
    return true;
  }

  /** Set z-index (reorder). Higher = front. */
  setElementZIndex(id: string, zIndex: number): boolean {
    const element = this.getElement(id);
    if (!element) return false;

    this.snapshotAndApply('set-zindex', (doc) => {
      const target = doc.elements.find((e) => e.id === id)!;
      target.zIndex = zIndex;
    });
    return true;
  }

  /** Bring element to front (max z + 1). */
  bringToFront(id: string): boolean {
    const sorted = this.getElementsSortedByZ();
    const topZ = sorted.length > 0 ? sorted[sorted.length - 1].zIndex : 0;
    return this.setElementZIndex(id, topZ + 1);
  }

  /** Send element to back (min z - 1). */
  sendToBack(id: string): boolean {
    const sorted = this.getElementsSortedByZ();
    const bottomZ = sorted.length > 0 ? sorted[0].zIndex : 0;
    return this.setElementZIndex(id, bottomZ - 1);
  }

  /**
   * Move an element one z-step `'up'` (toward the front) or `'down'` (toward
   * the back) — plan/layers-and-naming.md T-L3.
   *
   * The neighbour comes from the SHARED z ordering of elements AND reference
   * images (both occupy the same conceptual z space — §1.3), so the swap
   * always lands exactly one step away in the interleaved layers list. The
   * ordering is by SORT, never by ±1 arithmetic → robust to zIndex gaps
   * (§6). Without reference images this is exactly the `getElementsSortedByZ`
   * neighbour.
   *
   * Guards: missing or LOCKED element → `false` (T-L1 convention, same as
   * `setElementName`); already at the extreme → `false` (no mutation, no
   * history); equal zIndex (degenerate tie) → `false`. Both z values are
   * written inside ONE transaction → a successful move pushes exactly ONE
   * undo entry. A locked NEIGHBOUR keeps the usual z behaviour: z mutations
   * were never lock-guarded (`setElementZIndex` / `bringToFront` don't).
   */
  moveElementZ(id: string, direction: 'up' | 'down'): boolean {
    const element = this.getElement(id);
    if (!element || element.locked) return false;

    const self = { id, kind: 'element' as const, zIndex: element.zIndex };
    const neighbour = this.zNeighbour(self, direction);
    if (!neighbour) return false;
    return this.swapZOrder(self, neighbour);
  }

  /** A slot of the shared (elements + refs) z ordering. */
  private zSlot(
    id: string,
    kind: 'element' | 'ref',
    zIndex: number,
  ): {
    id: string;
    kind: 'element' | 'ref';
    zIndex: number;
  } {
    return { id, kind, zIndex };
  }

  /**
   * Neighbour of `self` in the shared z ordering of elements + reference
   * images (ascending = back → front); `null` when `self` sits at that
   * extreme. Sorted by zIndex so gaps never matter (§6).
   */
  private zNeighbour(
    self: { id: string },
    direction: 'up' | 'down',
  ): { id: string; kind: 'element' | 'ref'; zIndex: number } | null {
    const slots = [
      ...this.getElementsSortedByZ().map((el) => this.zSlot(el.id, 'element', el.zIndex)),
      ...this.getReferenceImagesSortedByZ().map((ref) => this.zSlot(ref.id, 'ref', ref.zIndex)),
    ];
    slots.sort((a, b) => a.zIndex - b.zIndex); // stable → ties keep input order
    const index = slots.findIndex((slot) => slot.id === self.id);
    if (index === -1) return null;
    const neighbour = direction === 'up' ? slots[index + 1] : slots[index - 1];
    return neighbour ?? null;
  }

  /**
   * Swap the zIndex values of two slots (element/ref in any combination)
   * as ONE history entry: the two writes run inside a transaction, so the
   * interleaved layers panel moves a row exactly one step with 1 undo.
   */
  private swapZOrder(
    a: { id: string; kind: 'element' | 'ref'; zIndex: number },
    b: { id: string; kind: 'element' | 'ref'; zIndex: number },
  ): boolean {
    if (a.zIndex === b.zIndex) return false; // tie → swapping changes nothing
    this.beginTransaction();
    let changed = false;
    try {
      changed = this.writeZ(a, b.zIndex);
      changed = this.writeZ(b, a.zIndex) || changed;
    } finally {
      this.commitTransaction();
    }
    return changed;
  }

  /** Write one slot's zIndex through the public API for its kind. */
  private writeZ(
    slot: { id: string; kind: 'element' | 'ref'; zIndex: number },
    zIndex: number,
  ): boolean {
    if (slot.kind === 'element') return this.setElementZIndex(slot.id, zIndex);
    this.updateReferenceImage(slot.id, { zIndex });
    return true;
  }

  /** Group selected element ids under a new group element. */
  groupElements(ids: readonly string[], groupId?: string): string | undefined {
    if (ids.length === 0) return undefined;
    const elements = ids.map((id) => this.getElement(id)).filter((e): e is Element => !!e);
    if (elements.length === 0) return undefined;

    const group = createElement('group', groupId);
    const bounds = this.computeGroupBounds(elements);
    group.properties = {
      ...group.properties,
      x: bounds.left,
      y: bounds.top,
      width: bounds.width,
      height: bounds.height,
    };
    const topZ =
      this.getElementsSortedByZ().length > 0
        ? this.getElementsSortedByZ()[this.getElementsSortedByZ().length - 1].zIndex + 1
        : 1;
    group.zIndex = topZ;

    this.snapshotAndApply('group-elements', (doc) => {
      doc.elements.push(group);
      for (const id of ids) {
        const el = doc.elements.find((e) => e.id === id);
        if (el) el.parentId = group.id;
      }
    });
    return group.id;
  }

  /** Ungroup a group: children keep their geometry, parentId cleared. */
  ungroupElement(groupId: string): string[] {
    const group = this.getElement(groupId);
    if (!group || group.type !== 'group') return [];

    const children = this.getGroupChildren(groupId).map((e) => e.id);

    this.snapshotAndApply('ungroup-elements', (doc) => {
      doc.elements = doc.elements.filter((e) => e.id !== groupId);
      for (const child of doc.elements) {
        if (child.parentId === groupId) child.parentId = undefined;
      }
    });
    return children;
  }

  /** Duplicate an element: identical copy offset by DUPLICATE_OFFSET, becomes topmost. */
  duplicateElement(id: string): Element | undefined {
    const element = this.getElement(id);
    if (!element) return undefined;

    const props = { ...element.properties };
    // Offset geometry where applicable.
    switch (element.type) {
      case 'rect':
        props.x = (props.x ?? 0) + DUPLICATE_OFFSET;
        props.y = (props.y ?? 0) + DUPLICATE_OFFSET;
        break;
      case 'ellipse':
        props.cx = (props.cx ?? 0) + DUPLICATE_OFFSET;
        props.cy = (props.cy ?? 0) + DUPLICATE_OFFSET;
        break;
      case 'line':
        props.x1 = (props.x1 ?? 0) + DUPLICATE_OFFSET;
        props.y1 = (props.y1 ?? 0) + DUPLICATE_OFFSET;
        props.x2 = (props.x2 ?? 0) + DUPLICATE_OFFSET;
        props.y2 = (props.y2 ?? 0) + DUPLICATE_OFFSET;
        break;
      case 'text':
      case 'image':
      case 'group':
        props.x = (props.x ?? 0) + DUPLICATE_OFFSET;
        props.y = (props.y ?? 0) + DUPLICATE_OFFSET;
        break;
      case 'path':
      case 'polygon': {
        const moved = moveElementProperties(element, DUPLICATE_OFFSET, DUPLICATE_OFFSET);
        props.d = moved.d;
        props.points = moved.points;
        break;
      }
    }

    const copy = {
      ...element,
      id: generateElementId(),
      properties: props,
      zIndex: 0,
      parentId: undefined,
    };

    this.snapshotAndApply('duplicate-element', (doc) => {
      const sorted = this.getElementsSortedByZ();
      const topZ = sorted.length > 0 ? sorted[sorted.length - 1].zIndex : 0;
      copy.zIndex = topZ + 1;
      doc.elements.push({ ...copy } as Element);
    });
    return copy;
  }

  /** Align elements to a common edge/center. */
  alignElements(
    ids: readonly string[],
    alignment: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom',
  ): boolean {
    const elements = ids.map((id) => this.getElement(id)).filter((e): e is Element => !!e);
    if (elements.length < 2) return false;

    const boxes = elements.map((e) => getElementBounds(e));
    let targetX: number | undefined;
    let targetY: number | undefined;

    switch (alignment) {
      case 'left': {
        const minLeft = Math.min(...boxes.map((b) => b.left));
        targetX = minLeft;
        break;
      }
      case 'right': {
        const maxRight = Math.max(...boxes.map((b) => b.right));
        targetX = maxRight;
        break;
      }
      case 'center': {
        const minLeft = Math.min(...boxes.map((b) => b.left));
        const maxRight = Math.max(...boxes.map((b) => b.right));
        targetX = minLeft + (maxRight - minLeft) / 2;
        break;
      }
      case 'top': {
        const minTop = Math.min(...boxes.map((b) => b.top));
        targetY = minTop;
        break;
      }
      case 'bottom': {
        const maxBottom = Math.max(...boxes.map((b) => b.bottom));
        targetY = maxBottom;
        break;
      }
      case 'middle': {
        const minTop = Math.min(...boxes.map((b) => b.top));
        const maxBottom = Math.max(...boxes.map((b) => b.bottom));
        targetY = minTop + (maxBottom - minTop) / 2;
        break;
      }
    }

    this.snapshotAndApply('reorder-element', (doc) => {
      const selected = new Set(elements.map((e) => e.id));
      for (let i = 0; i < elements.length; i++) {
        const el = doc.elements.find((e) => e.id === elements[i].id);
        if (!el) continue;
        // Ticket 052 D1: a selected child of a selected group travels WITH
        // the ancestor — skip it or the marquee would displace it twice.
        if (hasAncestorInSet(doc, el, selected)) continue;
        const props = { ...el.properties };
        const before = boxes[i];
        if (targetX !== undefined) {
          // Anchor on the edge the mode actually aligns: 'right' aligns RIGHT
          // edges and 'center' aligns CENTERS — using `left` for every mode
          // displaced right/center-aligned elements (Phase 4.6 B1 finding).
          const anchorX =
            alignment === 'right'
              ? before.right
              : alignment === 'center'
                ? before.centerX
                : before.left;
          const shift = targetX - anchorX;
          switch (el.type) {
            case 'rect':
            case 'text':
            case 'image':
              props.x = (props.x ?? 0) + shift;
              break;
            case 'group':
              props.x = (props.x ?? 0) + shift;
              translateDescendants(doc, el.id, shift, 0);
              break;
            case 'ellipse':
              props.cx = (props.cx ?? 0) + shift;
              break;
            case 'line':
              props.x1 = (props.x1 ?? 0) + shift;
              props.x2 = (props.x2 ?? 0) + shift;
              break;
            case 'path':
            case 'polygon': {
              if (props.d) props.d = translatePathData(props.d, shift, 0);
              if (props.points)
                props.points = serializePoints(
                  translatePoints(parsePoints(props.points).points, shift, 0),
                );
              break;
            }
          }
        }
        if (targetY !== undefined) {
          // Same anchoring rule as horizontal: 'bottom' aligns BOTTOM edges,
          // 'middle' aligns CENTERS (not top edges).
          const anchorY =
            alignment === 'bottom'
              ? before.bottom
              : alignment === 'middle'
                ? before.centerY
                : before.top;
          const shift = targetY - anchorY;
          switch (el.type) {
            case 'rect':
            case 'text':
            case 'image':
              props.y = (props.y ?? 0) + shift;
              break;
            case 'group':
              props.y = (props.y ?? 0) + shift;
              translateDescendants(doc, el.id, 0, shift);
              break;
            case 'ellipse':
              props.cy = (props.cy ?? 0) + shift;
              break;
            case 'line':
              props.y1 = (props.y1 ?? 0) + shift;
              props.y2 = (props.y2 ?? 0) + shift;
              break;
            case 'path':
            case 'polygon': {
              if (props.d) props.d = translatePathData(props.d, 0, shift);
              if (props.points)
                props.points = serializePoints(
                  translatePoints(parsePoints(props.points).points, 0, shift),
                );
              break;
            }
          }
        }
        el.properties = props;
      }
    });
    return true;
  }

  /**
   * Distribute elements evenly along an axis.
   *
   * `scope` (ticket T029) picks the area the reparto spans:
   * - `'selection'` (default): the outermost selected CENTERS — the Phase
   *   4.6 behavior, unchanged.
   * - `'page'`: the whole document (0..width/height), inset by half the
   *   largest selected element along the axis so the extreme elements stay
   *   fully inside the page.
   */
  distributeElements(
    ids: string[],
    axis: 'horizontal' | 'vertical',
    scope: DistributeScope = 'selection',
  ): boolean {
    const elements = ids.map((id) => this.getElement(id)).filter((e): e is Element => !!e);
    if (elements.length < 3) return false;

    const boxes = elements.map((e) => getElementBounds(e));
    // Anchor span of the reparto: first → last target CENTER.
    const horizontal = axis === 'horizontal';
    let anchorStart: number;
    let anchorEnd: number;
    if (scope === 'page') {
      const pageSpan = horizontal ? this.document.width : this.document.height;
      const inset = Math.min(
        Math.max(...boxes.map((b) => (horizontal ? b.width : b.height))) / 2,
        pageSpan / 2,
      );
      anchorStart = inset;
      anchorEnd = pageSpan - inset;
    } else {
      const centers = boxes.map((b) => (horizontal ? b.centerX : b.centerY));
      anchorStart = Math.min(...centers);
      anchorEnd = Math.max(...centers);
    }
    const step = (anchorEnd - anchorStart) / (boxes.length - 1);

    this.snapshotAndApply('reorder-element', (doc) => {
      const selected = new Set(elements.map((e) => e.id));
      if (axis === 'horizontal') {
        // Sort by center X, distribute centers evenly across the anchor span.
        const indexed = boxes.map((b, i) => ({ index: i, cx: b.centerX }));
        indexed.sort((a, b) => a.cx - b.cx);
        for (let i = 0; i < indexed.length; i++) {
          const targetCx = anchorStart + step * i;
          const el = doc.elements.find((e) => e.id === elements[indexed[i].index].id);
          if (!el) continue;
          // Ticket 052 D1: travels with its selected ancestor (no double move).
          if (hasAncestorInSet(doc, el, selected)) continue;
          const props = { ...el.properties };
          const shift = targetCx - boxes[indexed[i].index].centerX;
          switch (el.type) {
            case 'rect':
            case 'text':
            case 'image':
              props.x = (props.x ?? 0) + shift;
              break;
            case 'group':
              props.x = (props.x ?? 0) + shift;
              translateDescendants(doc, el.id, shift, 0);
              break;
            case 'ellipse':
              props.cx = (props.cx ?? 0) + shift;
              break;
            case 'line':
              props.x1 = (props.x1 ?? 0) + shift;
              props.x2 = (props.x2 ?? 0) + shift;
              break;
            case 'path':
            case 'polygon': {
              if (props.d) props.d = translatePathData(props.d, shift, 0);
              if (props.points)
                props.points = serializePoints(
                  translatePoints(parsePoints(props.points).points, shift, 0),
                );
              break;
            }
          }
          el.properties = props;
        }
      } else {
        const indexed = boxes.map((b, i) => ({ index: i, cy: b.centerY }));
        indexed.sort((a, b) => a.cy - b.cy);
        for (let i = 0; i < indexed.length; i++) {
          const targetCy = anchorStart + step * i;
          const el = doc.elements.find((e) => e.id === elements[indexed[i].index].id);
          if (!el) continue;
          // Ticket 052 D1: travels with its selected ancestor (no double move).
          if (hasAncestorInSet(doc, el, selected)) continue;
          const props = { ...el.properties };
          const shift = targetCy - boxes[indexed[i].index].centerY;
          switch (el.type) {
            case 'rect':
            case 'text':
            case 'image':
              props.y = (props.y ?? 0) + shift;
              break;
            case 'group':
              props.y = (props.y ?? 0) + shift;
              translateDescendants(doc, el.id, 0, shift);
              break;
            case 'ellipse':
              props.cy = (props.cy ?? 0) + shift;
              break;
            case 'line':
              props.y1 = (props.y1 ?? 0) + shift;
              props.y2 = (props.y2 ?? 0) + shift;
              break;
            case 'path':
            case 'polygon': {
              if (props.d) props.d = translatePathData(props.d, 0, shift);
              if (props.points)
                props.points = serializePoints(
                  translatePoints(parsePoints(props.points).points, 0, shift),
                );
              break;
            }
          }
          el.properties = props;
        }
      }
    });
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* Reference images (tracing aids — separate from Element[])           */
  /* ------------------------------------------------------------------ */

  /**
   * Add a reference image (data URL) as a tracing aid. Pushes ONE history
   * entry and dispatches a change.
   *
   * Defaults: position centered on the canvas (clamped to 0,0 when the image
   * is larger than the canvas), opacity 0.5 (dim so traced lines stand out),
   * visible, unlocked, and zIndex = min(element zIndex) − 1 (or −1 with no
   * elements) so a new reference always sits BEHIND all existing elements.
   *
   * Z-order note: reference images share a conceptual zIndex space with
   * elements — the canvas will later interleave them by comparing
   * `ref.zIndex` against `element.zIndex`. This API only stores the value;
   * use `updateReferenceImage` for arbitrary z (between layers),
   * `sendReferenceImageBehindElements` / `bringReferenceImageToFront` for
   * the common cases.
   *
   * Throws on invalid input (src must be a `data:image/` URL, width/height
   * finite > 0).
   */
  addReferenceImage(input: {
    src: string;
    width: number;
    height: number;
    x?: number;
    y?: number;
    opacity?: number;
  }): ReferenceImage {
    if (typeof input.src !== 'string' || !input.src.startsWith('data:image/')) {
      throw new Error('Reference image src must be a data:image/ URL');
    }
    if (!Number.isFinite(input.width) || input.width <= 0) {
      throw new Error('Reference image width must be a finite number > 0');
    }
    if (!Number.isFinite(input.height) || input.height <= 0) {
      throw new Error('Reference image height must be a finite number > 0');
    }
    if (input.x !== undefined && !Number.isFinite(input.x)) {
      throw new Error('Reference image x must be a finite number');
    }
    if (input.y !== undefined && !Number.isFinite(input.y)) {
      throw new Error('Reference image y must be a finite number');
    }
    if (input.opacity !== undefined && !Number.isFinite(input.opacity)) {
      throw new Error('Reference image opacity must be a finite number');
    }

    const x = input.x ?? Math.max(0, (this.document.width - input.width) / 2);
    const y = input.y ?? Math.max(0, (this.document.height - input.height) / 2);
    const opacity = input.opacity !== undefined ? Math.min(1, Math.max(0, input.opacity)) : 0.5;
    const ref: ReferenceImage = {
      id: generateElementId(),
      src: input.src,
      x,
      y,
      width: input.width,
      height: input.height,
      opacity,
      visible: true,
      locked: false,
      zIndex: this.minElementZIndex() - 1,
    };

    this.snapshotAndApply('set-reference-image', (doc) => {
      doc.referenceImages.push(ref);
    });
    return ref;
  }

  /** Reference image by id, or undefined. */
  getReferenceImage(id: string): ReferenceImage | undefined {
    return this.document.referenceImages.find((r) => r.id === id);
  }

  /** Reference images sorted by zIndex (ascending = back to front). */
  getReferenceImagesSortedByZ(): ReferenceImage[] {
    return [...this.document.referenceImages].sort((a, b) => a.zIndex - b.zIndex);
  }

  /**
   * Update transform / opacity / z fields of a reference image. One history
   * entry per call (gestures can wrap calls in beginTransaction/commitTransaction).
   * `opacity` is clamped to 0..1; `width`/`height` must stay finite > 0.
   * Throws if the id is not found or a numeric field is invalid.
   *
   * On a locked reference the geometry fields (`x`, `y`, `width`, `height`)
   * are ignored (no mutation, no history entry — mirrors element mutations,
   * which early-return when locked); `opacity` and `zIndex` still apply.
   *
   * An arbitrary `zIndex` places a reference between element layers; the
   * behind/front helpers cover the common cases.
   */
  updateReferenceImage(
    id: string,
    patch: Partial<Pick<ReferenceImage, 'x' | 'y' | 'width' | 'height' | 'opacity' | 'zIndex'>>,
  ): ReferenceImage {
    if (!this.getReferenceImage(id)) throw new Error('Reference image not found');
    if (patch.x !== undefined && !Number.isFinite(patch.x)) {
      throw new Error('Reference image x must be a finite number');
    }
    if (patch.y !== undefined && !Number.isFinite(patch.y)) {
      throw new Error('Reference image y must be a finite number');
    }
    if (patch.width !== undefined && (!Number.isFinite(patch.width) || patch.width <= 0)) {
      throw new Error('Reference image width must be a finite number > 0');
    }
    if (patch.height !== undefined && (!Number.isFinite(patch.height) || patch.height <= 0)) {
      throw new Error('Reference image height must be a finite number > 0');
    }
    if (patch.opacity !== undefined && !Number.isFinite(patch.opacity)) {
      throw new Error('Reference image opacity must be a finite number');
    }
    if (patch.zIndex !== undefined && !Number.isFinite(patch.zIndex)) {
      throw new Error('Reference image zIndex must be a finite number');
    }

    this.snapshotAndApply('set-reference-image', (doc) => {
      const target = doc.referenceImages.find((r) => r.id === id)!;
      // Locked refs reject geometry changes — mirrors element mutations, which
      // early-return (no throw, no history entry) when `element.locked`.
      // Opacity and zIndex stay editable while locked: the panel needs them
      // (and the z-order helpers rely on zIndex).
      if (!target.locked) {
        if (patch.x !== undefined) target.x = patch.x;
        if (patch.y !== undefined) target.y = patch.y;
        if (patch.width !== undefined) target.width = patch.width;
        if (patch.height !== undefined) target.height = patch.height;
      }
      if (patch.opacity !== undefined) target.opacity = Math.min(1, Math.max(0, patch.opacity));
      if (patch.zIndex !== undefined) target.zIndex = patch.zIndex;
    });
    return this.getReferenceImage(id)!;
  }

  /** Set reference image visibility (hidden refs are skipped by canvas/export). */
  setReferenceImageVisibility(id: string, visible: boolean): void {
    if (!this.getReferenceImage(id)) throw new Error('Reference image not found');
    this.snapshotAndApply('set-reference-image', (doc) => {
      const target = doc.referenceImages.find((r) => r.id === id)!;
      target.visible = visible;
    });
  }

  /** Set reference image locked state (locked refs are not selectable/movable). */
  setReferenceImageLocked(id: string, locked: boolean): void {
    if (!this.getReferenceImage(id)) throw new Error('Reference image not found');
    this.snapshotAndApply('set-reference-image', (doc) => {
      const target = doc.referenceImages.find((r) => r.id === id)!;
      target.locked = locked;
    });
  }

  /**
   * Remove a reference image by id. Undoable. Unknown id is a no-op
   * (matches removeElement behavior).
   */
  removeReferenceImage(id: string): void {
    if (!this.getReferenceImage(id)) return;
    this.snapshotAndApply('set-reference-image', (doc) => {
      doc.referenceImages = doc.referenceImages.filter((r) => r.id !== id);
    });
  }

  /** Remove all reference images (undoable; also covered by clearDocument). */
  clearReferenceImages(): void {
    this.snapshotAndApply('set-reference-image', (doc) => {
      doc.referenceImages = [];
    });
  }

  /** Send a reference image behind every element: zIndex = min(element z) − 1 (−1 with no elements). */
  sendReferenceImageBehindElements(id: string): void {
    if (!this.getReferenceImage(id)) throw new Error('Reference image not found');
    this.updateReferenceImage(id, { zIndex: this.minElementZIndex() - 1 });
  }

  /** Bring a reference image in front of every element: zIndex = max(element z) + 1 (1 with no elements). */
  bringReferenceImageToFront(id: string): void {
    if (!this.getReferenceImage(id)) throw new Error('Reference image not found');
    const maxZ =
      this.document.elements.length > 0
        ? Math.max(...this.document.elements.map((e) => e.zIndex))
        : 0;
    this.updateReferenceImage(id, { zIndex: maxZ + 1 });
  }

  /**
   * Move a reference image one z-step `'up'` / `'down'` — the counterpart of
   * `moveElementZ` (plan/layers-and-naming.md T-L3), built on
   * `updateReferenceImage`'s arbitrary-zIndex capability.
   *
   * The neighbour comes from the SHARED ordering of references AND elements
   * (§1.3: both share one conceptual z space) → a reference can be lifted
   * past the shape just traced (the human use case) or sink behind one, and
   * a lone reference is still movable. Sort-based → robust to zIndex gaps;
   * ONE undo entry per successful move (both z values swapped in a single
   * transaction).
   *
   * Returns `false` for an unknown id (does not throw, unlike the other
   * reference helpers) or when already at the extreme / tied — no mutation,
   * no history. Locked refs MAY move: `updateReferenceImage` keeps `zIndex`
   * editable while locked, so a locked neighbour moves the same way.
   */
  moveReferenceImageZ(id: string, direction: 'up' | 'down'): boolean {
    const ref = this.getReferenceImage(id);
    if (!ref) return false;

    const self = this.zSlot(id, 'ref', ref.zIndex);
    const neighbour = this.zNeighbour(self, direction);
    if (!neighbour) return false;
    return this.swapZOrder(self, neighbour);
  }

  /** Lowest element zIndex in the document (0 when there are no elements). */
  private minElementZIndex(): number {
    if (this.document.elements.length === 0) return 0;
    return Math.min(...this.document.elements.map((e) => e.zIndex));
  }

  /* ------------------------------------------------------------------ */
  /* Animations (Phase 3 — additive element metadata)                   */
  /* ------------------------------------------------------------------ */

  /**
   * Animations attached to an element. Returns a defensive copy, and `[]`
   * when the element is missing or has no `animations` field (documents
   * persisted before Phase 3) — never `undefined`, never throws.
   *
   * Animation mutations never touch `element.properties`: animations are
   * purely additive metadata, and `properties` alone define the static state.
   */
  getAnimations(elementId: string): Animation[] {
    const element = this.getElement(elementId);
    if (!element || !element.animations) return [];
    return [...element.animations];
  }

  /**
   * Append an animation to an element. The draft is validated first: an
   * invalid draft, a missing element, or a locked element returns `null`
   * with NO mutation and NO history entry. On success the animation gets a
   * unique id and ONE history entry is pushed.
   */
  addAnimation(elementId: string, draft: AnimationDraft): Animation | null {
    const element = this.getElement(elementId);
    if (!element || element.locked) return null;
    if (validateAnimation(draft).length > 0) return null;

    const usedIds = new Set((element.animations ?? []).map((a) => a.id));
    let id = `anim_${generateElementId()}`;
    while (usedIds.has(id)) id = `anim_${generateElementId()}`;
    const animation: Animation = { ...draft, id };

    this.snapshotAndApply('add-animation', (doc) => {
      const target = doc.elements.find((e) => e.id === elementId)!;
      target.animations = [...(target.animations ?? []), animation];
    });
    return animation;
  }

  /**
   * Merge `patch` into an existing animation. The merged result is
   * re-validated before applying: a patch that produces an invalid
   * animation returns `null` with NO mutation and NO history entry. Missing
   * element/animation or a locked element also returns `null`. A patch with
   * no effective change returns the existing animation WITHOUT a history
   * entry; an effective change pushes ONE history entry.
   */
  updateAnimation(elementId: string, animationId: string, patch: AnimationPatch): Animation | null {
    const element = this.getElement(elementId);
    if (!element || element.locked) return null;
    const existing = element.animations?.find((a) => a.id === animationId);
    if (!existing) return null;

    const merged = { ...existing, ...patch } as Animation;
    if (validateAnimation(merged).length > 0) return null;

    // No effective change → return as-is, no history entry.
    if (JSON.stringify(existing) === JSON.stringify(merged)) return existing;

    this.snapshotAndApply('update-animation', (doc) => {
      const target = doc.elements.find((e) => e.id === elementId)!;
      target.animations = (target.animations ?? []).map((a) => (a.id === animationId ? merged : a));
    });
    return this.getAnimations(elementId).find((a) => a.id === animationId) ?? null;
  }

  /**
   * Remove an animation by id. Returns `true` only when an animation was
   * actually removed; missing element, locked element, or unknown animation
   * id returns `false` with NO history entry. An effective removal pushes
   * ONE history entry.
   *
   * Removal never touches `element.properties` — animations are purely
   * additive metadata, so dropping one inherently restores the static state.
   */
  removeAnimation(elementId: string, animationId: string): boolean {
    const element = this.getElement(elementId);
    if (!element || element.locked || !element.animations) return false;
    if (!element.animations.some((a) => a.id === animationId)) return false;

    return this.snapshotAndApply('remove-animation', (doc) => {
      const target = doc.elements.find((e) => e.id === elementId)!;
      target.animations = (target.animations ?? []).filter((a) => a.id !== animationId);
    });
  }

  /* ------------------------------------------------------------------ */
  /* SVG import                                                         */
  /* ------------------------------------------------------------------ */

  /** Import an SVG string into the document, replacing current contents. Throws on invalid SVG. */
  importSvg(svgText: string): Document {
    let doc: Document;
    try {
      doc = parseSvgToDocument(svgText);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid SVG file';
      throw new Error(`Invalid SVG: ${message}`);
    }
    this.pushSnapshot(structuredClone(this.document));
    this.document = doc;
    this.dispatchChange();
    return this.document;
  }

  /**
   * Insert an SVG string's contents into the current document WITHOUT
   * replacing it. Returns the NEW element ids in insertion order.
   *
   * Used by the built-in shape presets — plain SVG markup strings from
   * `shared/shape-presets.ts`. Parses via the module-private
   * `parseSvgToDocument` and delegates to {@link insertElements}, so ids are
   * always regenerated and the whole insert is ONE undo step. Invalid SVG
   * throws the same `Invalid SVG: ...` error as {@link importSvg}.
   */
  insertSvg(svgText: string): string[] {
    let doc: Document;
    try {
      doc = parseSvgToDocument(svgText);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid SVG file';
      throw new Error(`Invalid SVG: ${message}`);
    }
    return this.insertElements(doc.elements);
  }

  private computeGroupBounds(elements: Element[]): {
    left: number;
    top: number;
    width: number;
    height: number;
  } {
    let minLeft = Infinity;
    let minTop = Infinity;
    let maxRight = -Infinity;
    let maxBottom = -Infinity;
    for (const el of elements) {
      const b = getElementBounds(el);
      minLeft = Math.min(minLeft, b.left);
      minTop = Math.min(minTop, b.top);
      maxRight = Math.max(maxRight, b.right);
      maxBottom = Math.max(maxBottom, b.bottom);
    }
    if (minLeft === Infinity) return { left: 0, top: 0, width: 100, height: 60 };
    return {
      left: minLeft,
      top: minTop,
      width: maxRight - minLeft,
      height: maxBottom - minTop,
    };
  }
}
