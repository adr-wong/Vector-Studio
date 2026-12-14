/**
 * host/scene-graph/group-transform.ts — propagation helpers for ticket 052.
 *
 * The document model is FLAT: children live in `doc.elements` with absolute
 * geometry and `parentId` is only a logical link, so a group's `translate`
 * never moves anything by itself (the `<g>` renders empty). Every group
 * mutation in `DocumentGraph` calls into these helpers INSIDE the same
 * `snapshotAndApply` callback, so each operation stays ONE undo step while
 * the descendants' absolute geometry follows the group.
 *
 * Pure functions over the `doc` clone being mutated — they never read
 * `DocumentGraph.this.document` (stale inside the callback). Propagation
 * ignores the descendants' `locked` flag, matching groupElements /
 * ungroupElement / alignElements (the operation is gated by the GROUP lock).
 *
 * Strict TypeScript. No `any`.
 */

import type { Document, Element, ElementProperties } from '../../shared/model.js';
import { DEFAULT_FONT_SIZE } from '../../shared/constants.js';
import { getElementBounds, moveElementProperties, scaleElementProperties } from './transform.js';

/**
 * Every descendant of `groupId` (recursive: nested groups included), in
 * document order. Cycle-safe via a visited set (a malformed parentId loop
 * stops instead of hanging).
 */
export function collectDescendants(doc: Document, groupId: string): Element[] {
  const out: Element[] = [];
  const visited = new Set<string>([groupId]);
  const pending: string[] = [groupId];
  while (pending.length > 0) {
    const parentId = pending.pop()!;
    for (const el of doc.elements) {
      if (el.parentId === parentId && !visited.has(el.id)) {
        visited.add(el.id);
        out.push(el);
        pending.push(el.id);
      }
    }
  }
  return out;
}

/** Translate every descendant by (dx, dy). An identity delta is a no-op. */
export function translateDescendants(doc: Document, groupId: string, dx: number, dy: number): void {
  if (dx === 0 && dy === 0) return;
  for (const el of collectDescendants(doc, groupId)) {
    el.properties = moveElementProperties(el, dx, dy);
  }
}

/**
 * Scale ONE descendant's properties by (sx, sy) around origin (ox, oy),
 * per type. path/polygon reuse `scaleElementProperties` (already scales the
 * geometry around the origin); text also scales `font-size` by
 * `Math.min(sx, sy)` so a non-uniform scale never overflows the box
 * (uniform scale is exact).
 */
export function scaleDescendantProperties(
  element: Element,
  sx: number,
  sy: number,
  ox: number,
  oy: number,
): ElementProperties {
  const p = { ...element.properties };
  switch (element.type) {
    case 'rect':
    case 'image':
      p.x = ox + ((p.x ?? 0) - ox) * sx;
      p.y = oy + ((p.y ?? 0) - oy) * sy;
      p.width = (p.width ?? 0) * sx;
      p.height = (p.height ?? 0) * sy;
      break;
    case 'ellipse':
      p.cx = ox + ((p.cx ?? 0) - ox) * sx;
      p.cy = oy + ((p.cy ?? 0) - oy) * sy;
      p.rx = (p.rx ?? 0) * sx;
      p.ry = (p.ry ?? 0) * sy;
      break;
    case 'line':
      p.x1 = ox + ((p.x1 ?? 0) - ox) * sx;
      p.y1 = oy + ((p.y1 ?? 0) - oy) * sy;
      p.x2 = ox + ((p.x2 ?? 0) - ox) * sx;
      p.y2 = oy + ((p.y2 ?? 0) - oy) * sy;
      break;
    case 'text':
      p.x = ox + ((p.x ?? 0) - ox) * sx;
      p.y = oy + ((p.y ?? 0) - oy) * sy;
      p['font-size'] = (p['font-size'] ?? DEFAULT_FONT_SIZE) * Math.min(sx, sy);
      break;
    case 'path':
    case 'polygon':
      return scaleElementProperties(element, sx, sy, ox, oy);
    case 'group': {
      // Bounds-based so the `?? 100 / ?? 60` group defaults scale too.
      const b = getElementBounds(element);
      p.x = ox + (b.left - ox) * sx;
      p.y = oy + (b.top - oy) * sy;
      p.width = b.width * sx;
      p.height = b.height * sy;
      break;
    }
  }
  return p;
}

/** Scale every descendant around (ox, oy). An identity scale is a no-op. */
export function scaleDescendants(
  doc: Document,
  groupId: string,
  sx: number,
  sy: number,
  ox: number,
  oy: number,
): void {
  if (sx === 1 && sy === 1) return;
  for (const el of collectDescendants(doc, groupId)) {
    el.properties = scaleDescendantProperties(el, sx, sy, ox, oy);
  }
}

/**
 * Rotate every LEAF descendant's bounds center around (cx, cy) by `delta`
 * degrees: translate it by the resulting center delta and add `delta` to its
 * `rotation` prop (rotation stays absolute, so repeating the same angle is a
 * no-op). Intermediate group nodes are skipped — they render empty and their
 * boxes are not recalculated here (bounds refresh is ticket 052 scope-out).
 */
export function rotateLeafDescendants(
  doc: Document,
  groupId: string,
  delta: number,
  cx: number,
  cy: number,
): void {
  if (delta === 0) return;
  const rad = (delta * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  for (const el of collectDescendants(doc, groupId)) {
    if (el.type === 'group') continue;
    const b = getElementBounds(el);
    const dx0 = b.centerX - cx;
    const dy0 = b.centerY - cy;
    const rotatedX = cx + dx0 * cos - dy0 * sin;
    const rotatedY = cy + dx0 * sin + dy0 * cos;
    el.properties = moveElementProperties(el, rotatedX - b.centerX, rotatedY - b.centerY);
    el.properties.rotation = (el.properties.rotation ?? 0) + delta;
  }
}

/**
 * True when any ancestor of `element` (walking `parentId` up the document)
 * is itself part of `ids`: such an element travels WITH its ancestor and
 * must not be transformed a second time (a marquee selects group + children).
 */
export function hasAncestorInSet(
  doc: Document,
  element: Element,
  ids: ReadonlySet<string>,
): boolean {
  let parentId = element.parentId;
  const seen = new Set<string>();
  while (parentId !== undefined && !seen.has(parentId)) {
    if (ids.has(parentId)) return true;
    seen.add(parentId);
    parentId = doc.elements.find((e) => e.id === parentId)?.parentId;
  }
  return false;
}
