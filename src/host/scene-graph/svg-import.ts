/**
 * host/scene-graph/svg-import.ts — SVG string → internal Document parser.
 *
 * Extracted from graph.ts in Fase 4.5 C5 (monolith reduction): these are pure
 * module-level functions with no DocumentGraph dependency. `DocumentGraph
 * .insertSvg()` delegates to {@link parseSvgToDocument} and inserts the
 * resulting document. Behavior unchanged.
 *
 * Strict TypeScript. No `any`.
 */

import type { Document, Element, ElementProperties, ElementType } from '../../shared/model.js';
import { generateElementId } from '../../shared/elements.js';
import { DEFAULT_CANVAS_HEIGHT, DEFAULT_CANVAS_WIDTH } from '../../shared/constants.js';
import { scalePathData, translatePathData } from '../../shared/geometry/path-data.js';
import { parsePoints, scalePoints, serializePoints, translatePoints } from '../../shared/geometry/points.js';
import {
  applyMatrixToPoint,
  identityMatrix,
  multiply,
  rotateMatrix,
  scaleMatrix,
  translateMatrix,
  type Matrix,
} from './transform.js';

/* ======================================================================== */
/* SVG -> Document parser                                                   */
/* ======================================================================== */

/**
 * Parse an SVG string into an internal Document. Throws on invalid/missing SVG.
 *
 * Transform support: each element's `transform` attribute is parsed into an
 * affine matrix — tokens `translate(tx [ty])`, `scale(sx [sy])`,
 * `rotate(angle [cx cy])`, `matrix(a b c d e f)`, `skewX(a)`, `skewY(a)` — and
 * accumulated down the DOM tree as `effective = parentMatrix * localMatrix`
 * (parent first). The accumulated matrix is baked into geometry at import
 * time; no transform property is stored on the element:
 *
 * - Pure translation (identity linear part): fully applied — path `d` via
 *   `translatePathData`, polygon `points` via `translatePoints` + serialize,
 *   and tx/ty added to x/y/cx/cy/x1/y1/... for the other types.
 * - Pure scale / diagonal (b≈0, c≈0, no rotation/skew): fully applied — path
 *   via `scalePathData(d, sx, sy, 0, 0)` and polygon via
 *   `scalePoints(..., 0, 0)` about the origin, then the translation component
 *   (e, f); rect/ellipse/line/text/image scale their size/coordinate fields
 *   (width/height/rx/ry, cx/cy, line endpoints, x/y anchors).
 * - General matrix (rotation, skew, or combined):
 *   - polygon: the full affine transform is applied to every point via
 *     `applyMatrixToPoint` (exact — points are free-form).
 *   - path: LIMITATION — only the translation component (e, f) of the matrix
 *     is baked into `d` (via `translatePathData`). rotate/skew/general matrix
 *     components are NOT baked into `d`; the path's shape is not rotated or
 *     skewed on import, only its position shifts by (e, f).
 *   - rect/ellipse/line/text/image: the translation component (e, f) is added
 *     to the anchor coordinates; when the matrix is a pure rotation (b, c
 *     consistent with cos/sin), `props.rotation` is also set to the angle in
 *     degrees (best effort — the renderer rotates about the element center,
 *     which may differ from the SVG transform origin). For any other matrix
 *     only the translation is applied (anchors are not rotated/skewed).
 * - `<g>`: imported as a `group` element, then recursed with `parentId` set
 *   to the group's id. If the group's effective transform is a pure
 *   translation, its (e, f) is stored in the group's `x`/`y` (groups export
 *   as `transform="translate(x,y)"`, so this round-trips); children always
 *   receive the full accumulated matrix on their own geometry.
 *
 * Default fill: a fillable element (rect, ellipse, path, polygon, text —
 * SVG's default fill is black) with no `fill` attribute imports with
 * `fill = '#000000'`. `line`, `image`, and `group` do not get a default fill.
 * An explicit `fill="none"` is preserved as `'none'`.
 *
 * Non-rendered tags (`defs`, `style`, `script`, `title`, `desc`, `metadata`,
 * `clipPath`, `mask`, `filter`, gradients, `pattern`, `marker`, `symbol`)
 * and their subtrees, comments, and unknown tags are skipped. zIndex is
 * assigned in document order (depth-first pre-order).
 */
export function parseSvgToDocument(svgText: string): Document {
  if (!svgText || !svgText.trim()) {
    throw new Error('SVG content is empty');
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(svgText, 'image/svg+xml');

  // Check for parse errors.
  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    throw new Error('Failed to parse SVG (malformed XML)');
  }

  const svg = doc.documentElement;
  if (!svg || svg.tagName.toLowerCase() !== 'svg') {
    throw new Error('No <svg> root element found');
  }

  const width = parseSvgLength(svg.getAttribute('width')) || DEFAULT_CANVAS_WIDTH;
  const height = parseSvgLength(svg.getAttribute('height')) || DEFAULT_CANVAS_HEIGHT;
  const title = svg.getAttribute('title') || 'Imported Document';

  const elements: Element[] = [];
  let zIndex = 0;

  function convertElement(
    node: SVGElement,
    parentId: string | undefined,
    matrix: Matrix,
  ): Element | undefined {
    const tag = node.tagName.toLowerCase();
    let type: ElementType | undefined;
    const props: ElementProperties = {};

    // Common style.
    const fill = node.getAttribute('fill');
    const stroke = node.getAttribute('stroke');
    if (stroke !== null) props.stroke = stroke;
    const sw = node.getAttribute('stroke-width');
    if (sw !== null) props['stroke-width'] = parseFloat(sw);
    const join = node.getAttribute('stroke-linejoin');
    if (join !== null) props['stroke-linejoin'] = join;
    const cap = node.getAttribute('stroke-linecap');
    if (cap !== null) props['stroke-linecap'] = cap;
    const opacity = node.getAttribute('opacity');
    if (opacity !== null) props.opacity = parseFloat(opacity);

    const visible = node.getAttribute('visibility') !== 'hidden';
    const locked = node.getAttribute('data-locked') === 'true';

    switch (tag) {
      case 'rect':
        type = 'rect';
        props.x = parseLengthOrZero(node.getAttribute('x'));
        props.y = parseLengthOrZero(node.getAttribute('y'));
        props.width = parseLengthOrZero(node.getAttribute('width'));
        props.height = parseLengthOrZero(node.getAttribute('height'));
        props.rx = parseLengthOrZero(node.getAttribute('rx'));
        props.ry = parseLengthOrZero(node.getAttribute('ry'));
        break;
      case 'ellipse':
      case 'circle':
        type = 'ellipse';
        props.cx = parseLengthOrZero(node.getAttribute('cx'));
        props.cy = parseLengthOrZero(node.getAttribute('cy'));
        if (tag === 'circle') {
          // `<circle r>` has no rx/ry — map r to both, else the ellipse
          // degenerates to 0×0 and the shape disappears (ticket 024).
          const r = parseLengthOrZero(node.getAttribute('r'));
          props.rx = r;
          props.ry = r;
        } else {
          props.rx = parseLengthOrZero(node.getAttribute('rx'));
          props.ry = parseLengthOrZero(node.getAttribute('ry'));
        }
        break;
      case 'line':
        type = 'line';
        props.x1 = parseLengthOrZero(node.getAttribute('x1'));
        props.y1 = parseLengthOrZero(node.getAttribute('y1'));
        props.x2 = parseLengthOrZero(node.getAttribute('x2'));
        props.y2 = parseLengthOrZero(node.getAttribute('y2'));
        break;
      case 'path':
        type = 'path';
        props.d = node.getAttribute('d') || '';
        break;
      case 'polygon':
        type = 'polygon';
        props.points = node.getAttribute('points') || '';
        break;
      case 'text':
        type = 'text';
        props.x = parseLengthOrZero(node.getAttribute('x'));
        props.y = parseLengthOrZero(node.getAttribute('y'));
        props['font-family'] = node.getAttribute('font-family') || undefined;
        props['font-size'] = parseLengthOrZero(node.getAttribute('font-size'));
        props.content = node.textContent?.trim() || '';
        break;
      case 'image':
        type = 'image';
        props.x = parseLengthOrZero(node.getAttribute('x'));
        props.y = parseLengthOrZero(node.getAttribute('y'));
        props.width = parseLengthOrZero(node.getAttribute('width'));
        props.height = parseLengthOrZero(node.getAttribute('height'));
        props.src = node.getAttribute('href') || node.getAttribute('xlink:href') || '';
        break;
      case 'g':
        type = 'group';
        break;
      default:
        // Ignore unknown tags (defs, style, etc.).
        return undefined;
    }

    // Default fill: SVG paints fillable elements black when no fill is given.
    if (fill !== null) props.fill = fill;
    else if (type && DEFAULT_FILL_TYPES.has(type)) props.fill = '#000000';

    // Bake the accumulated transform matrix into the geometry.
    applyTransformToProps(type, props, matrix);

    const id = node.getAttribute('id') || generateElementId();
    zIndex += 1;
    const element: Element = {
      id,
      type: type ?? 'group',
      visible,
      locked,
      zIndex,
      parentId,
      properties: props,
    };
    return element;
  }

  // Depth-first walk of the SVG tree, accumulating transforms parent-first.
  // (Union type: the imported model `Element` shadows the DOM `Element`.)
  function walkChildren(
    parent: HTMLElement | SVGElement,
    parentMatrix: Matrix,
    parentId?: string,
  ): void {
    for (const child of Array.from(parent.children)) {
      if (!(child instanceof SVGElement)) continue;
      const tag = child.tagName.toLowerCase();
      if (SKIPPED_SVG_TAGS.has(tag)) continue;
      const local = parseTransformAttribute(child.getAttribute('transform'));
      const effective = multiply(parentMatrix, local);
      const el = convertElement(child, parentId, effective);
      if (!el) continue;
      elements.push(el);
      if (el.type === 'group') walkChildren(child, effective, el.id);
    }
  }

  walkChildren(svg, identityMatrix());

  return {
    id: `doc_${generateElementId()}`,
    width,
    height,
    elements,
    referenceImages: [],
    metadata: { title, created: Date.now(), modified: Date.now() },
  };
}

/* ======================================================================== */
/* SVG transform parsing / baking helpers (private to graph.ts)             */
/* ======================================================================== */

/** Tags whose subtrees are non-rendered or non-visual: skip entirely. */
const SKIPPED_SVG_TAGS: ReadonlySet<string> = new Set([
  'defs',
  'style',
  'script',
  'title',
  'desc',
  'metadata',
  'clippath',
  'mask',
  'filter',
  'lineargradient',
  'radialgradient',
  'pattern',
  'marker',
  'symbol',
]);

/** Element types that get the SVG default fill (black) when no fill attribute is present. */
const DEFAULT_FILL_TYPES: ReadonlySet<ElementType> = new Set<ElementType>([
  'rect',
  'ellipse',
  'path',
  'polygon',
  'text',
]);

const MATRIX_EPSILON = 1e-9;

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= MATRIX_EPSILON;
}

/**
 * Parse an SVG `transform` attribute into a single composed affine matrix.
 *
 * Supports `translate(tx [ty])`, `scale(sx [sy])`, `rotate(angle [cx cy])`,
 * `matrix(a b c d e f)`, `skewX(a)`, and `skewY(a)`. Tokens compose
 * left-to-right: `m = m * token` (the token is applied to points first).
 * `rotate(angle cx cy)` is equivalent to
 * `translate(cx,cy) * rotate(angle) * translate(-cx,-cy)`.
 * Unknown or malformed tokens are ignored.
 */
function parseTransformAttribute(value: string | null): Matrix {
  let m = identityMatrix();
  if (!value) return m;
  const tokenRe = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(value)) !== null) {
    const name = match[1];
    const nums = match[2]
      .split(/[\s,]+/)
      .filter((s) => s.length > 0)
      .map(Number);
    if (nums.some((n) => !Number.isFinite(n))) continue;
    let local: Matrix | undefined;
    switch (name) {
      case 'translate':
        local = translateMatrix(nums[0] ?? 0, nums[1] ?? 0);
        break;
      case 'scale':
        local = scaleMatrix(nums[0] ?? 1, nums[1] ?? nums[0] ?? 1);
        break;
      case 'rotate': {
        const angle = nums[0] ?? 0;
        if (nums.length >= 3) {
          local = multiply(
            multiply(translateMatrix(nums[1], nums[2]), rotateMatrix(angle)),
            translateMatrix(-nums[1], -nums[2]),
          );
        } else {
          local = rotateMatrix(angle);
        }
        break;
      }
      case 'matrix':
        if (nums.length >= 6) {
          local = { a: nums[0], b: nums[1], c: nums[2], d: nums[3], e: nums[4], f: nums[5] };
        }
        break;
      case 'skewX':
        local = { a: 1, b: 0, c: Math.tan(((nums[0] ?? 0) * Math.PI) / 180), d: 1, e: 0, f: 0 };
        break;
      case 'skewY':
        local = { a: 1, b: Math.tan(((nums[0] ?? 0) * Math.PI) / 180), c: 0, d: 1, e: 0, f: 0 };
        break;
      default:
        break;
    }
    if (local) m = multiply(m, local);
  }
  return m;
}

/** True when the matrix only translates (identity linear part). */
function isPureTranslationMatrix(m: Matrix): boolean {
  return near(m.a, 1) && near(m.b, 0) && near(m.c, 0) && near(m.d, 1);
}

/** True when the linear part has no rotation/skew (diagonal matrix). */
function isDiagonalMatrix(m: Matrix): boolean {
  return near(m.b, 0) && near(m.c, 0);
}

/** True when the matrix is exactly the identity (a no-op). */
function isIdentityMatrix(m: Matrix): boolean {
  return isPureTranslationMatrix(m) && near(m.e, 0) && near(m.f, 0);
}

/** True when the linear part is a pure rotation (unit scale, b = sin, c = -sin). */
function isPureRotationMatrix(m: Matrix): boolean {
  return near(m.a, m.d) && near(m.b, -m.c) && near(Math.hypot(m.a, m.b), 1);
}

/** Best effort: store a pure-rotation matrix as `props.rotation` (degrees). */
function applyPureRotationToProps(props: ElementProperties, m: Matrix): void {
  if (isPureRotationMatrix(m)) {
    props.rotation = Math.atan2(m.b, m.a) * (180 / Math.PI);
  }
}

/**
 * Bake an accumulated transform matrix into an element's properties.
 *
 * Per-type rules are documented on `parseSvgToDocument`. In particular, for
 * paths only the translation component is baked into `d` when the matrix
 * contains rotation/skew (documented limitation).
 */
function applyTransformToProps(type: ElementType, props: ElementProperties, m: Matrix): void {
  if (isIdentityMatrix(m)) return;

  switch (type) {
    case 'path': {
      const d = props.d;
      if (typeof d !== 'string' || d.length === 0) return;
      if (isPureTranslationMatrix(m)) {
        props.d = translatePathData(d, m.e, m.f);
      } else if (isDiagonalMatrix(m)) {
        let next = d;
        if (!near(m.a, 1) || !near(m.d, 1)) next = scalePathData(next, m.a, m.d, 0, 0);
        if (!near(m.e, 0) || !near(m.f, 0)) next = translatePathData(next, m.e, m.f);
        props.d = next;
      } else {
        // General matrix: only (e, f) is baked into d — see limitation above.
        props.d = translatePathData(d, m.e, m.f);
      }
      return;
    }
    case 'polygon': {
      const points = props.points;
      if (typeof points !== 'string' || points.length === 0) return;
      const parsed = parsePoints(points);
      if (parsed.points.length === 0) return;
      if (isPureTranslationMatrix(m)) {
        props.points = serializePoints(translatePoints(parsed.points, m.e, m.f));
      } else if (isDiagonalMatrix(m) && near(m.e, 0) && near(m.f, 0)) {
        props.points = serializePoints(scalePoints(parsed.points, m.a, m.d, 0, 0));
      } else {
        props.points = serializePoints(parsed.points.map((p) => applyMatrixToPoint(m, p)));
      }
      return;
    }
    case 'group':
      // Groups export as transform="translate(x,y)"; bake a pure translation
      // so export round-trips. Other transforms are not representable.
      if (isPureTranslationMatrix(m)) {
        props.x = m.e;
        props.y = m.f;
      }
      return;
    case 'rect':
      if (isDiagonalMatrix(m)) {
        props.x = m.a * (props.x ?? 0) + m.e;
        props.y = m.d * (props.y ?? 0) + m.f;
        if (props.width !== undefined) props.width = Math.abs(m.a) * props.width;
        if (props.height !== undefined) props.height = Math.abs(m.d) * props.height;
        if (props.rx !== undefined) props.rx = Math.abs(m.a) * props.rx;
        if (props.ry !== undefined) props.ry = Math.abs(m.d) * props.ry;
      } else {
        props.x = (props.x ?? 0) + m.e;
        props.y = (props.y ?? 0) + m.f;
        applyPureRotationToProps(props, m);
      }
      return;
    case 'ellipse':
      if (isDiagonalMatrix(m)) {
        props.cx = m.a * (props.cx ?? 0) + m.e;
        props.cy = m.d * (props.cy ?? 0) + m.f;
        if (props.rx !== undefined) props.rx = Math.abs(m.a) * props.rx;
        if (props.ry !== undefined) props.ry = Math.abs(m.d) * props.ry;
      } else {
        props.cx = (props.cx ?? 0) + m.e;
        props.cy = (props.cy ?? 0) + m.f;
        applyPureRotationToProps(props, m);
      }
      return;
    case 'line':
      if (isDiagonalMatrix(m)) {
        props.x1 = m.a * (props.x1 ?? 0) + m.e;
        props.y1 = m.d * (props.y1 ?? 0) + m.f;
        props.x2 = m.a * (props.x2 ?? 0) + m.e;
        props.y2 = m.d * (props.y2 ?? 0) + m.f;
      } else {
        props.x1 = (props.x1 ?? 0) + m.e;
        props.y1 = (props.y1 ?? 0) + m.f;
        props.x2 = (props.x2 ?? 0) + m.e;
        props.y2 = (props.y2 ?? 0) + m.f;
        applyPureRotationToProps(props, m);
      }
      return;
    case 'text':
    case 'image':
      if (isDiagonalMatrix(m)) {
        props.x = m.a * (props.x ?? 0) + m.e;
        props.y = m.d * (props.y ?? 0) + m.f;
        if (type === 'image') {
          if (props.width !== undefined) props.width = Math.abs(m.a) * props.width;
          if (props.height !== undefined) props.height = Math.abs(m.d) * props.height;
        }
      } else {
        props.x = (props.x ?? 0) + m.e;
        props.y = (props.y ?? 0) + m.f;
        applyPureRotationToProps(props, m);
      }
      return;
  }
}

function parseLengthOrZero(value: string | null): number | undefined {
  if (value === null || value === '') return undefined;
  const num = parseFloat(value);
  return Number.isFinite(num) ? num : undefined;
}

function parseSvgLength(value: string | null): number | undefined {
  if (value === null || value === '') return undefined;
  // Strip units (px, pt, etc.) — best effort.
  const num = parseFloat(value.replace(/[a-z%]+$/i, ''));
  return Number.isFinite(num) ? num : undefined;
}
