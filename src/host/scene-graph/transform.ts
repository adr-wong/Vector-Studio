/**
 * host/scene-graph/transform.ts — Move / resize / rotate math using plain 2D affine
 * matrices. Pure functions operating on numbers. No `any`, no DOM dependency.
 */

import type { Element, ElementProperties } from '../../shared/model.js';
import { DEFAULT_FONT_SIZE } from '../../shared/constants.js';
import { pathBounds, scalePathData, translatePathData } from '../../shared/geometry/path-data.js';
import {
  parsePoints,
  pointsBounds,
  scalePoints,
  serializePoints,
  translatePoints,
} from '../../shared/geometry/points.js';

/** A 2D affine matrix stored as [a c e; b d f; 0 0 1]. */
export interface Matrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

/** A 2D point. */
export interface Point {
  x: number;
  y: number;
}

export interface DecomposedTransform {
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  rotate: number; // degrees
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  centerX: number;
  centerY: number;
}

const IDENTITY: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

/** Identity matrix. */
export function identityMatrix(): Matrix {
  return { ...IDENTITY };
}

/** Multiply two affine matrices (m1 after m2). */
export function multiply(m1: Matrix, m2: Matrix): Matrix {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    e: m1.a * m2.e + m1.c * m2.f + m1.e,
    f: m1.b * m2.e + m1.d * m2.f + m1.f,
  };
}

/** Translation matrix. */
export function translateMatrix(tx: number, ty: number): Matrix {
  return { a: 1, b: 0, c: 0, d: 1, e: tx, f: ty };
}

/** Rotation matrix (degrees). */
export function rotateMatrix(degrees: number): Matrix {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
}

/** Scale matrix. */
export function scaleMatrix(sx: number, sy: number): Matrix {
  return { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 };
}

/** Apply a matrix to a point. */
export function applyMatrixToPoint(m: Matrix, p: Point): Point {
  return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
}

/** Apply a 2D translation to a point, returning a new point. */
export function translatePoint(x: number, y: number, dx: number, dy: number): Point {
  return { x: x + dx, y: y + dy };
}

/** Build a matrix for translate(scale(rotate(...))) around a center point. */
export function buildTransformMatrix({
  tx = 0,
  ty = 0,
  sx = 1,
  sy = 1,
  rotate = 0,
  cx = 0,
  cy = 0,
}: {
  tx?: number;
  ty?: number;
  sx?: number;
  sy?: number;
  rotate?: number; // degrees
  cx?: number;
  cy?: number;
}): Matrix {
  // Move to origin, apply rotate+scale, move back, then translate.
  const toOrigin = translateMatrix(-cx, -cy);
  const rot = rotateMatrix(rotate);
  const sc = scaleMatrix(sx, sy);
  const back = translateMatrix(cx, cy);
  const final = translateMatrix(tx, ty);
  let m = multiply(sc, toOrigin); // scale * toOrigin
  m = multiply(rot, m); // rot * scale * toOrigin
  m = multiply(back, m); // back * rot * scale * toOrigin
  m = multiply(final, m); // final * back * rot * scale * toOrigin
  return m;
}

/** Decompose a matrix into translate/scale/rotate (best-effort, uniform scale). */
export function decomposeMatrix(m: Matrix): DecomposedTransform {
  const { a, b, c, d, e, f } = m;
  const rotate = Math.atan2(b, a) * (180 / Math.PI);
  const sx = Math.sqrt(a * a + b * b);
  const sy = Math.sqrt(c * c + d * d);
  const det = a * d - b * c;
  const sxSigned = det < 0 ? -sx : sx;
  return { tx: e, ty: f, sx: sxSigned, sy, rotate };
}

/** Compute the axis-aligned bounding box of an element's geometry in document coords. */
export function getElementBounds(element: Element): BoundingBox {
  const p = element.properties;
  let left = 0;
  let top = 0;
  let right = 0;
  let bottom = 0;

  switch (element.type) {
    case 'rect': {
      const x = p.x ?? 0;
      const y = p.y ?? 0;
      const w = p.width ?? 0;
      const h = p.height ?? 0;
      left = x;
      top = y;
      right = x + w;
      bottom = y + h;
      break;
    }
    case 'ellipse': {
      const cx = p.cx ?? 0;
      const cy = p.cy ?? 0;
      const rx = p.rx ?? 0;
      const ry = p.ry ?? 0;
      left = cx - rx;
      top = cy - ry;
      right = cx + rx;
      bottom = cy + ry;
      break;
    }
    case 'line': {
      const x1 = p.x1 ?? 0;
      const y1 = p.y1 ?? 0;
      const x2 = p.x2 ?? 0;
      const y2 = p.y2 ?? 0;
      left = Math.min(x1, x2);
      top = Math.min(y1, y2);
      right = Math.max(x1, x2);
      bottom = Math.max(y1, y2);
      break;
    }
    case 'polygon': {
      const points = p.points;
      if (typeof points === 'string' && points.length > 0) {
        const parsed = parsePoints(points);
        const b = parsed.points.length > 0 ? pointsBounds(parsed.points) : null;
        if (b) {
          left = b.left;
          top = b.top;
          right = b.right;
          bottom = b.bottom;
          break;
        }
      }
      left = 0;
      top = 0;
      right = 100;
      bottom = 60;
      break;
    }
    case 'path': {
      const d = p.d;
      if (typeof d === 'string' && d.length > 0) {
        const b = pathBounds(d);
        if (b) {
          left = b.left;
          top = b.top;
          right = b.right;
          bottom = b.bottom;
          break;
        }
      }
      left = 0;
      top = 0;
      right = 100;
      bottom = 60;
      break;
    }
    case 'text': {
      const x = p.x ?? 0;
      const y = p.y ?? 0;
      const fontSize = p['font-size'] ?? DEFAULT_FONT_SIZE;
      const content = p.content ?? '';
      const approxWidth = Math.max(fontSize * 0.6 * content.length, fontSize);
      left = x;
      top = y - fontSize;
      right = x + approxWidth;
      bottom = y + fontSize * 0.2;
      break;
    }
    case 'image': {
      const x = p.x ?? 0;
      const y = p.y ?? 0;
      const w = p.width ?? 0;
      const h = p.height ?? 0;
      left = x;
      top = y;
      right = x + w;
      bottom = y + h;
      break;
    }
    case 'group': {
      left = p.x ?? 0;
      top = p.y ?? 0;
      right = (p.x ?? 0) + (p.width ?? 100);
      bottom = (p.y ?? 0) + (p.height ?? 60);
      break;
    }
  }

  const width = right - left;
  const height = bottom - top;
  return {
    x: left,
    y: top,
    width,
    height,
    left,
    top,
    right,
    bottom,
    centerX: (left + right) / 2,
    centerY: (top + bottom) / 2,
  };
}

/** Move an element's geometry by dx/dy, mutating its properties. Returns the new properties. */
export function moveElementProperties(element: Element, dx: number, dy: number): ElementProperties {
  const p = { ...element.properties };
  const bounds = getElementBounds(element);

  switch (element.type) {
    case 'rect':
      p.x = (p.x ?? 0) + dx;
      p.y = (p.y ?? 0) + dy;
      break;
    case 'ellipse':
      p.cx = (p.cx ?? 0) + dx;
      p.cy = (p.cy ?? 0) + dy;
      break;
    case 'line':
      p.x1 = (p.x1 ?? 0) + dx;
      p.y1 = (p.y1 ?? 0) + dy;
      p.x2 = (p.x2 ?? 0) + dx;
      p.y2 = (p.y2 ?? 0) + dy;
      break;
    case 'path': {
      const d = p.d;
      if (typeof d === 'string' && d.length > 0) {
        p.d = translatePathData(d, dx, dy);
      }
      break;
    }
    case 'polygon': {
      const points = p.points;
      if (typeof points === 'string' && points.length > 0) {
        const parsed = parsePoints(points);
        if (parsed.points.length > 0) {
          const translated = translatePoints(parsed.points, dx, dy);
          p.points = serializePoints(translated);
        }
      }
      break;
    }
    case 'text':
      p.x = (p.x ?? 0) + dx;
      p.y = (p.y ?? 0) + dy;
      break;
    case 'image':
      p.x = (p.x ?? 0) + dx;
      p.y = (p.y ?? 0) + dy;
      break;
    case 'group':
      p.x = (p.x ?? 0) + dx;
      p.y = (p.y ?? 0) + dy;
      break;
  }

  if (element.type === 'rect') {
    p.width = bounds.width;
    p.height = bounds.height;
  }
  if (element.type === 'image') {
    p.width = bounds.width;
    p.height = bounds.height;
  }
  if (element.type === 'group') {
    p.width = bounds.width;
    p.height = bounds.height;
  }

  return p;
}

/**
 * Scale an element's geometry by (sx, sy) around origin (ox, oy).
 * Only path and polygon geometry is scaled; other types return a copy unchanged.
 */
export function scaleElementProperties(
  element: Element,
  sx: number,
  sy: number,
  ox: number,
  oy: number,
): ElementProperties {
  const p = { ...element.properties };
  switch (element.type) {
    case 'path': {
      const d = p.d;
      if (typeof d === 'string' && d.length > 0) {
        p.d = scalePathData(d, sx, sy, ox, oy);
      }
      break;
    }
    case 'polygon': {
      const points = p.points;
      if (typeof points === 'string' && points.length > 0) {
        const parsed = parsePoints(points);
        if (parsed.points.length > 0) {
          p.points = serializePoints(scalePoints(parsed.points, sx, sy, ox, oy));
        }
      }
      break;
    }
  }
  return p;
}

/** Resize an element to a new width/height (or rx/ry for ellipse). */
export function resizeElementProperties(
  element: Element,
  width: number,
  height: number,
): ElementProperties {
  const p = { ...element.properties };
  width = Math.max(width, 1);
  height = Math.max(height, 1);

  switch (element.type) {
    case 'rect':
      p.width = width;
      p.height = height;
      break;
    case 'ellipse':
      p.rx = width / 2;
      p.ry = height / 2;
      break;
    case 'line': {
      const x1 = p.x1 ?? 0;
      const y1 = p.y1 ?? 0;
      // Preserve orientation instead of anchoring blindly on (x1, y1): the
      // bbox width/height are absolute (min/max normalized), so a signed
      // delta keeps an inverted line inverted, and an axis with zero extent
      // (horizontal/vertical) stays put instead of gaining the 1 px clamp.
      const dx = (p.x2 ?? 0) - x1;
      const dy = (p.y2 ?? 0) - y1;
      p.x2 = x1 + (dx === 0 ? 0 : Math.sign(dx) * width);
      p.y2 = y1 + (dy === 0 ? 0 : Math.sign(dy) * height);
      break;
    }
    case 'image':
      p.width = width;
      p.height = height;
      break;
    case 'group':
      p.width = width;
      p.height = height;
      break;
    case 'path':
    case 'polygon': {
      const b = getElementBounds(element);
      const sx = b.width > 0 ? width / b.width : 1;
      const sy = b.height > 0 ? height / b.height : 1;
      // Scale around the bbox top-left so position is preserved.
      return scaleElementProperties(element, sx, sy, b.left, b.top);
    }
    default:
      if (p.width !== undefined && p.height !== undefined) {
        p.width = width;
        p.height = height;
      }
      break;
  }
  return p;
}

/** Rotate an element's transform by degrees around its center. */
export function rotateElementProperties(element: Element, degrees: number): ElementProperties {
  const p = { ...element.properties };
  p.rotation = degrees;
  return p;
}

/** Restyle: merge arbitrary style properties into an element. */
export function restyleElementProperties(
  element: Element,
  styles: ElementProperties,
): ElementProperties {
  return { ...element.properties, ...styles };
}
