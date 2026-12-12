/**
 * host/ui/pdf-export.ts — Hand-rolled vector PDF 1.4 writer (Phase 5 T3).
 *
 * Serializes a Document to PDF **bytes** with no external dependencies: a
 * minimal object structure (Catalog, Pages, Page, content stream, standard-14
 * Helvetica font, ExtGState per opacity, image XObjects) plus a byte-exact
 * xref table, trailer, startxref and %%EOF.
 *
 * Content-stream mapping (plan/phase-05-work-breakdown.md § "Vector PDF"):
 * - path `d` (via `parsePathData`) → `m` / `l` / `c` / `re` / `h`
 * - arcs `A` → cubic Béziers reusing the exported `arcToCenter`
 * - fill / stroke → `f` / `S` / `B`; colors → `rg` / `RG`; width → `w`
 * - element `rotation` + group `translate(x,y)` → `q` / `cm` / `Q`
 * - opacity → ExtGState `/ca` `/CA` + `gs`
 * - text → `BT` / `ET` / `Tj` with standard-14 Helvetica (vector text)
 *
 * Coordinates stay in SVG space (y down): the whole stream runs inside a
 * `1 0 0 -1 0 H cm` flip, so **1px = 1pt** and `MediaBox [0 0 W H]` maps the
 * document size 1:1 (text and images pre-compensate the flip so they render
 * upright).
 *
 * Reference images (default OFF, `includeReferenceImages`): JPEG data URLs
 * pass through as `DCTDecode` XObjects (dimensions read from the SOF marker);
 * other formats decode via a thin canvas function → raw pixels → `FlateDecode`
 * (`CompressionStream`) + `SMask` for alpha. Animations are not represented —
 * static base state only.
 *
 * DOCUMENTED LIMITATIONS (checklist C):
 * - No font embedding: `font-family` substitutes Helvetica; text outside
 *   Latin-1/WinAnsi renders as `?`.
 * - `rect` `rx`/`ry` corners render square (design table maps rects to `re`).
 * - `image` *elements* are not embedded — only reference images are (so a
 *   document without refs contains zero `/Subtype /Image`, per spec 09).
 *
 * Strict TypeScript. No `any`.
 */

import type { Document, Element, ElementProperties, ReferenceImage } from '../../shared/model.js';
import type { Point } from '../../shared/geometry/points.js';
import { parsePoints } from '../../shared/geometry/points.js';
import { arcToCenter, parsePathData } from '../../shared/geometry/path-data.js';
import { DEFAULT_FONT_SIZE } from '../../shared/constants.js';
import { getElementBounds } from '../scene-graph/transform.js';

/* ------------------------------------------------------------------ */
/* Public types                                                        */
/* ------------------------------------------------------------------ */

/** Raw decoded raster handed to the PDF writer for non-JPEG references. */
export interface DecodedImage {
  /** Pixel width. */
  width: number;
  /** Pixel height. */
  height: number;
  /** DeviceRGB samples, row-major: `width * height * 3` bytes. */
  rgb: Uint8Array;
  /** Optional alpha channel: `width * height` bytes (1 per pixel). */
  alpha?: Uint8Array;
}

/** Decoder for non-JPEG reference images (default: {@link decodeImageViaCanvas}). */
export type PdfImageDecoder = (dataUrl: string) => Promise<DecodedImage>;

export interface PdfExportOptions {
  /** Embed visible reference images as XObjects (default `false`). */
  readonly includeReferenceImages?: boolean;
  /** Page background fill; `'none'` omits it (default `'#ffffff'`, as in the SVG serializer). */
  readonly background?: string | 'none';
  /** Injectable decoder for non-JPEG references (browser canvas decode by default). */
  readonly imageDecoder?: PdfImageDecoder;
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

interface Rgb {
  r: number;
  g: number;
  b: number;
}

const BLACK: Rgb = { r: 0, g: 0, b: 0 };

/** Format a number for content streams: ≤4 decimals, no trailing zeros. */
function fmt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n * 1e4) / 1e4;
  let s = rounded
    .toFixed(4)
    .replace(/(\.\d*?[1-9])0+$/, '$1')
    .replace(/\.0+$/, '');
  if (s === '-0') s = '0';
  return s;
}

/** Parse an SVG color to PDF rgb components in 0..1; `none`/`transparent` → null. */
function parseColor(value: string): Rgb | null {
  const v = value.trim().toLowerCase();
  if (v === 'none' || v === 'transparent') return null;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(v);
  if (short) {
    return {
      r: parseInt(short[1] + short[1], 16) / 255,
      g: parseInt(short[2] + short[2], 16) / 255,
      b: parseInt(short[3] + short[3], 16) / 255,
    };
  }
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(v);
  if (long) {
    return {
      r: parseInt(long[1], 16) / 255,
      g: parseInt(long[2], 16) / 255,
      b: parseInt(long[3], 16) / 255,
    };
  }
  // Unknown/absent color → SVG's initial paint value (black).
  return { ...BLACK };
}

/** `r g b` operands for `rg` / `RG`. */
function rgb(c: Rgb): string {
  return `${fmt(c.r)} ${fmt(c.g)} ${fmt(c.b)}`;
}

/** Escape a string for a PDF literal `(...)` operand. */
function pdfEscape(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

/** ExtGState registry: one `/GSn` object per distinct opacity < 1. */
interface ExtGStateRegistry {
  /** Name for `opacity`, created on first use. */
  name(opacity: number): string;
  /** Registered entries in creation order (drives object numbering). */
  entries(): { name: string; opacity: number }[];
}

function createExtGStateRegistry(): ExtGStateRegistry {
  const byOpacity = new Map<number, string>();
  return {
    name(opacity: number): string {
      const existing = byOpacity.get(opacity);
      if (existing !== undefined) return existing;
      const name = `GS${byOpacity.size + 1}`;
      byOpacity.set(opacity, name);
      return name;
    },
    entries(): { name: string; opacity: number }[] {
      return [...byOpacity].map(([opacity, name]) => ({ name, opacity }));
    },
  };
}

/* ------------------------------------------------------------------ */
/* Path → PDF operators                                                */
/* ------------------------------------------------------------------ */

/**
 * Convert a parsed SVG `d` to PDF construction operators (one per line).
 * Returns `null` for empty/invalid paths (mirrors the browser ignoring an
 * invalid `d` attribute entirely).
 */
function pathToPdf(d: string): string[] | null {
  const parsed = parsePathData(d);
  if (parsed.error || parsed.segments.length === 0) return null;
  // A path must start with a moveto (enforced at creation by validatePathData).
  if (parsed.segments[0].cmd !== 'M') return null;

  const out: string[] = [];
  let cx = 0;
  let cy = 0;
  let lx = 0; // last control point (absolute)
  let ly = 0;
  let ctrl: 'cubic' | 'quad' | null = null;
  let sx = 0; // subpath start
  let sy = 0;
  // SVG: the first moveto's coordinates are absolute even when written `m`.
  let firstSegment = true;

  for (const seg of parsed.segments) {
    const p = seg.params;
    const abs = seg.absolute || firstSegment;
    firstSegment = false;

    switch (seg.cmd) {
      case 'M': {
        const x = abs ? p[0] : cx + p[0];
        const y = abs ? p[1] : cy + p[1];
        out.push(`${fmt(x)} ${fmt(y)} m`);
        cx = x;
        cy = y;
        sx = x;
        sy = y;
        ctrl = null;
        break;
      }
      case 'L': {
        const x = abs ? p[0] : cx + p[0];
        const y = abs ? p[1] : cy + p[1];
        out.push(`${fmt(x)} ${fmt(y)} l`);
        cx = x;
        cy = y;
        ctrl = null;
        break;
      }
      case 'H': {
        const x = abs ? p[0] : cx + p[0];
        out.push(`${fmt(x)} ${fmt(cy)} l`);
        cx = x;
        ctrl = null;
        break;
      }
      case 'V': {
        const y = abs ? p[0] : cy + p[0];
        out.push(`${fmt(cx)} ${fmt(y)} l`);
        cy = y;
        ctrl = null;
        break;
      }
      case 'C': {
        const x1 = abs ? p[0] : cx + p[0];
        const y1 = abs ? p[1] : cy + p[1];
        const x2 = abs ? p[2] : cx + p[2];
        const y2 = abs ? p[3] : cy + p[3];
        const x = abs ? p[4] : cx + p[4];
        const y = abs ? p[5] : cy + p[5];
        out.push(`${fmt(x1)} ${fmt(y1)} ${fmt(x2)} ${fmt(y2)} ${fmt(x)} ${fmt(y)} c`);
        lx = x2;
        ly = y2;
        ctrl = 'cubic';
        cx = x;
        cy = y;
        break;
      }
      case 'S': {
        const x1 = ctrl === 'cubic' ? 2 * cx - lx : cx;
        const y1 = ctrl === 'cubic' ? 2 * cy - ly : cy;
        const x2 = abs ? p[0] : cx + p[0];
        const y2 = abs ? p[1] : cy + p[1];
        const x = abs ? p[2] : cx + p[2];
        const y = abs ? p[3] : cy + p[3];
        out.push(`${fmt(x1)} ${fmt(y1)} ${fmt(x2)} ${fmt(y2)} ${fmt(x)} ${fmt(y)} c`);
        lx = x2;
        ly = y2;
        ctrl = 'cubic';
        cx = x;
        cy = y;
        break;
      }
      case 'Q': {
        const qx = abs ? p[0] : cx + p[0];
        const qy = abs ? p[1] : cy + p[1];
        const x = abs ? p[2] : cx + p[2];
        const y = abs ? p[3] : cy + p[3];
        pushQuadratic(out, cx, cy, qx, qy, x, y);
        lx = qx;
        ly = qy;
        ctrl = 'quad';
        cx = x;
        cy = y;
        break;
      }
      case 'T': {
        const qx = ctrl === 'quad' ? 2 * cx - lx : cx;
        const qy = ctrl === 'quad' ? 2 * cy - ly : cy;
        const x = abs ? p[0] : cx + p[0];
        const y = abs ? p[1] : cy + p[1];
        pushQuadratic(out, cx, cy, qx, qy, x, y);
        lx = qx;
        ly = qy;
        ctrl = 'quad';
        cx = x;
        cy = y;
        break;
      }
      case 'A': {
        const rx = Math.abs(p[0]);
        const ry = Math.abs(p[1]);
        const rotationDeg = p[2];
        const largeArc = p[3] !== 0 ? 1 : 0;
        const sweepFlag = p[4] !== 0 ? 1 : 0;
        const x = abs ? p[5] : cx + p[5];
        const y = abs ? p[6] : cy + p[6];
        emitArc(out, cx, cy, rx, ry, rotationDeg, largeArc, sweepFlag, x, y);
        cx = x;
        cy = y;
        ctrl = null;
        break;
      }
      case 'Z': {
        out.push('h');
        cx = sx;
        cy = sy;
        ctrl = null;
        break;
      }
    }
  }

  return out;
}

/** Emit a quadratic segment as an equivalent cubic `c`. */
function pushQuadratic(
  out: string[],
  x0: number,
  y0: number,
  qx: number,
  qy: number,
  x: number,
  y: number,
): void {
  const c1x = x0 + (2 / 3) * (qx - x0);
  const c1y = y0 + (2 / 3) * (qy - y0);
  const c2x = x + (2 / 3) * (qx - x);
  const c2y = y + (2 / 3) * (qy - y);
  out.push(`${fmt(c1x)} ${fmt(c1y)} ${fmt(c2x)} ${fmt(c2y)} ${fmt(x)} ${fmt(y)} c`);
}

/**
 * Emit an SVG elliptical arc as cubic Béziers (≤90° each), reusing the
 * shared `arcToCenter` center parameterization. Degenerate cases fall back
 * to a straight line (rx/ry = 0) or are omitted (identical endpoints), per
 * the SVG path grammar.
 */
function emitArc(
  out: string[],
  x1: number,
  y1: number,
  rx: number,
  ry: number,
  rotationDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  x2: number,
  y2: number,
): void {
  if (x1 === x2 && y1 === y2) return; // SVG F.6.5: arc segment omitted.
  if (rx === 0 || ry === 0) {
    out.push(`${fmt(x2)} ${fmt(y2)} l`);
    return;
  }
  const phi = (rotationDeg * Math.PI) / 180;
  const center = arcToCenter(x1, y1, rx, ry, phi, largeArcFlag, sweepFlag, x2, y2);
  if (!center) {
    out.push(`${fmt(x2)} ${fmt(y2)} l`);
    return;
  }

  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const pointAt = (t: number): Point => ({
    x: center.cx + rx * Math.cos(t) * cosPhi - ry * Math.sin(t) * sinPhi,
    y: center.cy + rx * Math.cos(t) * sinPhi + ry * Math.sin(t) * cosPhi,
  });
  const derivAt = (t: number): Point => ({
    x: -rx * Math.sin(t) * cosPhi - ry * Math.cos(t) * sinPhi,
    y: -rx * Math.sin(t) * sinPhi + ry * Math.cos(t) * cosPhi,
  });

  const steps = Math.max(1, Math.ceil(Math.abs(center.sweep) / (Math.PI / 2)));
  const step = center.sweep / steps;
  const k = (4 / 3) * Math.tan(step / 4);
  for (let i = 0; i < steps; i += 1) {
    const t0 = center.startAngle + i * step;
    const t1 = t0 + step;
    const p0 = pointAt(t0);
    const d0 = derivAt(t0);
    const p1 = pointAt(t1);
    const d1 = derivAt(t1);
    out.push(
      `${fmt(p0.x + k * d0.x)} ${fmt(p0.y + k * d0.y)} ` +
        `${fmt(p1.x - k * d1.x)} ${fmt(p1.y - k * d1.y)} ${fmt(p1.x)} ${fmt(p1.y)} c`,
    );
  }
}

/** Ellipse as four cubic Béziers (kappa approximation), closed with `h`. */
function ellipsePath(cx: number, cy: number, rx: number, ry: number): string[] {
  const k = 0.5522847498307936;
  const kx = k * rx;
  const ky = k * ry;
  return [
    `${fmt(cx + rx)} ${fmt(cy)} m`,
    `${fmt(cx + rx)} ${fmt(cy - ky)} ${fmt(cx + kx)} ${fmt(cy - ry)} ${fmt(cx)} ${fmt(cy - ry)} c`,
    `${fmt(cx - kx)} ${fmt(cy - ry)} ${fmt(cx - rx)} ${fmt(cy - ky)} ${fmt(cx - rx)} ${fmt(cy)} c`,
    `${fmt(cx - rx)} ${fmt(cy + ky)} ${fmt(cx - kx)} ${fmt(cy + ry)} ${fmt(cx)} ${fmt(cy + ry)} c`,
    `${fmt(cx + kx)} ${fmt(cy + ry)} ${fmt(cx + rx)} ${fmt(cy + ky)} ${fmt(cx + rx)} ${fmt(cy)} c`,
    'h',
  ];
}

/* ------------------------------------------------------------------ */
/* Element emission                                                    */
/* ------------------------------------------------------------------ */

/** Construction operators for the element's geometry, or null if none. */
function elementGeometry(element: Element): string[] | null {
  const p = element.properties;
  switch (element.type) {
    case 'rect':
      return [`${fmt(p.x ?? 0)} ${fmt(p.y ?? 0)} ${fmt(p.width ?? 0)} ${fmt(p.height ?? 0)} re`];
    case 'ellipse': {
      const rx = p.rx ?? 0;
      const ry = p.ry ?? 0;
      if (rx <= 0 || ry <= 0) {
        return [
          `${fmt((p.cx ?? 0) - rx)} ${fmt((p.cy ?? 0) - ry)} ${fmt(rx * 2)} ${fmt(ry * 2)} re`,
        ];
      }
      return ellipsePath(p.cx ?? 0, p.cy ?? 0, rx, ry);
    }
    case 'line':
      return [`${fmt(p.x1 ?? 0)} ${fmt(p.y1 ?? 0)} m`, `${fmt(p.x2 ?? 0)} ${fmt(p.y2 ?? 0)} l`];
    case 'path': {
      const d = p.d ?? '';
      if (!d.trim()) return null;
      return pathToPdf(d);
    }
    case 'polygon': {
      const points = p.points ?? '';
      if (!points.trim()) return null;
      const parsed = parsePoints(points);
      if (parsed.points.length === 0) return null;
      return polyline(parsed.points, true);
    }
    case 'image':
    case 'text':
    case 'group':
      // Handled by the caller (image elements are out of scope for T3).
      return null;
  }
}

function polyline(points: readonly Point[], close: boolean): string[] {
  const out = [`${fmt(points[0].x)} ${fmt(points[0].y)} m`];
  for (let i = 1; i < points.length; i += 1) {
    out.push(`${fmt(points[i].x)} ${fmt(points[i].y)} l`);
  }
  if (close) out.push('h');
  return out;
}

/** Paint operator for the fill/stroke combination (SVG semantics). */
function paintOperator(fill: Rgb | null, stroke: Rgb | null): string {
  if (fill && stroke) return 'B';
  if (fill) return 'f';
  if (stroke) return 'S';
  return 'n';
}

/** Text block: Helvetica via `Tj`; the Tm flips y so text renders upright
 * under the page-level flip, using SVG-space coordinates directly. */
function emitText(p: ElementProperties): string[] {
  const color = parseColor(p.fill ?? 'none') ?? BLACK;
  const size = p['font-size'] ?? DEFAULT_FONT_SIZE;
  const x = p.x ?? 0;
  const y = p.y ?? 0;
  return [
    `${rgb(color)} rg`,
    'BT',
    `/F1 ${fmt(size)} Tf`,
    `1 0 0 -1 ${fmt(x)} ${fmt(y)} Tm`,
    `(${pdfEscape(p.content ?? '')}) Tj`,
    'ET',
  ];
}

/** `cm` operands for `rotate(degrees)` about (cx, cy) in SVG space. */
function rotationMatrix(cx: number, cy: number, degrees: number): string {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const e = cx - cos * cx + sin * cy;
  const f = cy - sin * cx - cos * cy;
  return `${fmt(cos)} ${fmt(sin)} ${fmt(-sin)} ${fmt(cos)} ${fmt(e)} ${fmt(f)}`;
}

/**
 * Emit one element as an isolated `q … Q` block (graphics state — including
 * ExtGState opacity — never leaks between elements).
 */
function emitElement(element: Element, gs: ExtGStateRegistry): string[] {
  // `image` elements are out of scope: only *reference* images are embedded
  // (default OFF), so a document without refs has zero `/Subtype /Image`.
  if (element.type === 'image') return [];

  const p = element.properties;
  const lines: string[] = ['q'];

  const rotation = p.rotation ?? 0;
  if (rotation !== 0) {
    const b = getElementBounds(element);
    lines.push(`${rotationMatrix(b.centerX, b.centerY, rotation)} cm`);
  }
  if (element.type === 'group') {
    lines.push(`1 0 0 1 ${fmt(p.x ?? 0)} ${fmt(p.y ?? 0)} cm`);
  }

  const opacity = p.opacity ?? 1;
  if (opacity < 1) lines.push(`/${gs.name(opacity)} gs`);

  if (element.type === 'text') {
    lines.push(...emitText(p));
    lines.push('Q');
    return lines;
  }
  if (element.type === 'group') {
    lines.push('Q');
    return lines;
  }

  const fill = element.type === 'line' ? null : parseColor(p.fill ?? 'none');
  const stroke = parseColor(p.stroke ?? 'none');
  const geometry = elementGeometry(element);
  if (!geometry) {
    lines.push('Q');
    return lines;
  }

  if (fill) lines.push(`${rgb(fill)} rg`);
  if (stroke) {
    lines.push(`${rgb(stroke)} RG`);
    lines.push(`${fmt(p['stroke-width'] ?? 1)} w`);
  }
  lines.push(...geometry);
  lines.push(paintOperator(fill, stroke));
  lines.push('Q');
  return lines;
}

/* ------------------------------------------------------------------ */
/* Reference images                                                    */
/* ------------------------------------------------------------------ */

interface ParsedDataUrl {
  mime: string;
  /** Raw bytes for `;base64` payloads; null for percent-encoded ones. */
  bytes: Uint8Array | null;
}

function parseDataUrl(src: string): ParsedDataUrl | null {
  if (!src.startsWith('data:')) return null;
  const comma = src.indexOf(',');
  if (comma < 0) return null;
  const header = src.slice(5, comma);
  const isBase64 = header.endsWith(';base64');
  const mime = (
    isBase64 ? header.slice(0, header.length - ';base64'.length) : header
  ).toLowerCase();
  if (!isBase64) return { mime, bytes: null };
  return { mime, bytes: base64ToBytes(src.slice(comma + 1)) };
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/** Read the pixel dimensions from a JPEG's SOF marker; null if unreadable. */
function readJpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (!isJpeg(bytes)) return null;
  let i = 2;
  while (i + 8 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = bytes[i + 1];
    if (marker === 0xff || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS: no size found.
    const isSof =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      if (width > 0 && height > 0) return { width, height };
      return null;
    }
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (length < 2) return null;
    i += 2 + length;
  }
  return null;
}

interface PreparedImage {
  /** XObject name (`Im1`, `Im2`, …). */
  name: string;
  /** Placement box in SVG space (x, y = top-left). */
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  source:
    | { kind: 'jpeg'; width: number; height: number; bytes: Uint8Array }
    | { kind: 'raw'; image: DecodedImage };
  /** Object numbers, assigned during assembly. */
  colorObject: number;
  smaskObject?: number;
}

/** True when the decoded image carries a non-opaque alpha channel. */
function needsAlpha(image: DecodedImage): boolean {
  if (!image.alpha) return false;
  for (const a of image.alpha) if (a < 255) return true;
  return false;
}

/**
 * Prepare visible reference images: JPEGs pass through as `DCTDecode`
 * streams (dimensions from the SOF marker); everything else goes through
 * the injected decoder (browser canvas by default).
 */
async function prepareReferenceImages(
  refs: readonly ReferenceImage[],
  decoder: PdfImageDecoder,
): Promise<PreparedImage[]> {
  const prepared: PreparedImage[] = [];
  let index = 0;
  for (const ref of refs) {
    if (!ref.visible) continue;
    index += 1;
    const name = `Im${index}`;
    const base = {
      name,
      x: ref.x,
      y: ref.y,
      width: ref.width,
      height: ref.height,
      opacity: ref.opacity,
    };

    const parsed = parseDataUrl(ref.src);
    const bytes = parsed?.bytes ?? null;
    if (bytes && isJpeg(bytes)) {
      const size = readJpegSize(bytes);
      if (size) {
        prepared.push({
          ...base,
          source: { kind: 'jpeg', width: size.width, height: size.height, bytes },
          colorObject: 0,
        });
        continue;
      }
      // JPEG without a readable SOF → fall through to the canvas decoder.
    }

    const image = await decoder(ref.src);
    if (!image.width || !image.height) {
      throw new Error(`pdf-export: reference image "${ref.id}" decoded to an empty raster`);
    }
    prepared.push({ ...base, source: { kind: 'raw', image }, colorObject: 0 });
  }
  return prepared;
}

/** `q /cm /Do /Q` block placing the image's unit square in SVG space. */
function imageDrawLines(image: PreparedImage, gs: ExtGStateRegistry): string[] {
  const lines = ['q'];
  if (image.opacity < 1) lines.push(`/${gs.name(image.opacity)} gs`);
  lines.push(`${fmt(image.width)} 0 0 ${fmt(image.height)} ${fmt(image.x)} ${fmt(image.y)} cm`);
  lines.push(`/${image.name} Do`);
  lines.push('Q');
  return lines;
}

/* ------------------------------------------------------------------ */
/* Browser-only raster decode (thin function)                          */
/* ------------------------------------------------------------------ */

/**
 * Decode any `data:` image URL to raw RGB(+alpha) via canvas 2D.
 * Browser-only: jsdom has no 2d context, so unit tests inject their own
 * {@link PdfImageDecoder} instead of calling this.
 */
export async function decodeImageViaCanvas(dataUrl: string): Promise<DecodedImage> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  if (width <= 0 || height <= 0) {
    throw new Error('pdf-export: reference image has no intrinsic size');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('pdf-export: Canvas 2D context unavailable — cannot decode reference image');
  }
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, width, height);
  const rgb = new Uint8Array(width * height * 3);
  const alpha = new Uint8Array(width * height);
  let hasAlpha = false;
  for (let i = 0, j = 0; i < data.length; i += 4, j += 1) {
    rgb[j * 3] = data[i];
    rgb[j * 3 + 1] = data[i + 1];
    rgb[j * 3 + 2] = data[i + 2];
    alpha[j] = data[i + 3];
    if (data[i + 3] !== 255) hasAlpha = true;
  }
  return { width, height, rgb, alpha: hasAlpha ? alpha : undefined };
}

/** Deflate via the native `CompressionStream`; raw fallback if unavailable. */
async function compress(bytes: Uint8Array): Promise<{ bytes: Uint8Array; filter: string }> {
  if (typeof CompressionStream === 'undefined') {
    return { bytes, filter: '' };
  }
  const codec = new CompressionStream('deflate');
  const writer = codec.writable.getWriter();
  const reader = codec.readable.getReader();
  const chunks: Uint8Array[] = [];
  const drain = (async (): Promise<void> => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
  })();
  await writer.write(new Uint8Array(bytes)); // copy: writer wants Uint8Array<ArrayBuffer>
  await writer.close();
  await drain;
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return { bytes: out, filter: '/Filter /FlateDecode' };
}

/* ------------------------------------------------------------------ */
/* Assembly: objects, xref, trailer                                    */
/* ------------------------------------------------------------------ */

/** A chunk of the file: every char of a string becomes exactly one byte. */
type PdfChunk = string | Uint8Array;

function chunkLength(chunk: PdfChunk): number {
  return typeof chunk === 'string' ? chunk.length : chunk.byteLength;
}

function imageDict(
  width: number,
  height: number,
  colorSpace: string,
  filter: string,
  smaskRef: string,
  length: number,
): string {
  return (
    `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height}` +
    ` /ColorSpace ${colorSpace} /BitsPerComponent 8` +
    `${filter ? ` ${filter}` : ''}${smaskRef ? ` ${smaskRef}` : ''}` +
    ` /Length ${length} >>`
  );
}

async function assemblePdf(
  doc: Document,
  content: string,
  gs: ExtGStateRegistry,
  images: readonly PreparedImage[],
): Promise<Uint8Array> {
  const gsEntries = gs.entries();

  // Object numbering: 1 Catalog, 2 Pages, 3 Page, 4 Contents, 5 Font,
  // 6… ExtGState (creation order), then image XObjects (color + SMask).
  let next = 6 + gsEntries.length;
  for (const image of images) {
    image.colorObject = next;
    next += 1;
    if (image.source.kind === 'raw' && needsAlpha(image.source.image)) {
      image.smaskObject = next;
      next += 1;
    }
  }
  const totalObjects = next; // objects are numbered 1 … next - 1

  const bodies: (PdfChunk[] | undefined)[] = new Array(totalObjects);
  bodies[1] = ['<< /Type /Catalog /Pages 2 0 R >>'];
  bodies[2] = ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>'];

  const resources = ['/Font << /F1 5 0 R >>'];
  if (gsEntries.length > 0) {
    const pairs = gsEntries.map((entry, i) => `/${entry.name} ${6 + i} 0 R`);
    resources.push(`/ExtGState << ${pairs.join(' ')} >>`);
  }
  if (images.length > 0) {
    const pairs = images.map((image) => `/${image.name} ${image.colorObject} 0 R`);
    resources.push(`/XObject << ${pairs.join(' ')} >>`);
  }
  bodies[3] = [
    `<< /Type /Page /Parent 2 0 R` +
      ` /MediaBox [0 0 ${fmt(doc.width)} ${fmt(doc.height)}]` +
      ` /Resources << ${resources.join(' ')} >> /Contents 4 0 R >>`,
  ];
  bodies[4] = [`<< /Length ${content.length} >>\nstream\n`, content, '\nendstream'];
  bodies[5] = ['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  gsEntries.forEach((entry, i) => {
    bodies[6 + i] = [`<< /Type /ExtGState /ca ${fmt(entry.opacity)} /CA ${fmt(entry.opacity)} >>`];
  });

  for (const image of images) {
    if (image.source.kind === 'jpeg') {
      const { width, height, bytes } = image.source;
      bodies[image.colorObject] = [
        imageDict(width, height, '/DeviceRGB', '/Filter /DCTDecode', '', bytes.length),
        '\nstream\n',
        bytes,
        '\nendstream',
      ];
      continue;
    }

    const decoded = image.source.image;
    const color = await compress(decoded.rgb);
    let smaskRef = '';
    if (image.smaskObject !== undefined && decoded.alpha) {
      const mask = await compress(decoded.alpha);
      bodies[image.smaskObject] = [
        imageDict(decoded.width, decoded.height, '/DeviceGray', mask.filter, '', mask.bytes.length),
        '\nstream\n',
        mask.bytes,
        '\nendstream',
      ];
      smaskRef = `/SMask ${image.smaskObject} 0 R`;
    }
    bodies[image.colorObject] = [
      imageDict(
        decoded.width,
        decoded.height,
        '/DeviceRGB',
        color.filter,
        smaskRef,
        color.bytes.length,
      ),
      '\nstream\n',
      color.bytes,
      '\nendstream',
    ];
  }

  // Byte assembly with exact offsets for the xref table.
  const parts: PdfChunk[] = [];
  const offsets = new Array<number>(totalObjects);
  let offset = 0;
  const append = (chunk: PdfChunk): void => {
    parts.push(chunk);
    offset += chunkLength(chunk);
  };

  append('%PDF-1.4\n%âãÏÓ\n');
  for (let num = 1; num < totalObjects; num += 1) {
    const body = bodies[num];
    if (!body) throw new Error(`pdf-export: internal error — missing object ${num}`);
    offsets[num] = offset;
    const open = `${num} 0 obj\n`;
    const close = '\nendobj\n';
    append(open);
    for (const chunk of body) append(chunk);
    append(close);
  }

  const xrefStart = offset;
  let xref = `xref\n0 ${totalObjects}\n0000000000 65535 f\r\n`;
  for (let num = 1; num < totalObjects; num += 1) {
    xref += `${String(offsets[num]).padStart(10, '0')} 00000 n\r\n`;
  }
  xref += `trailer\n<< /Size ${totalObjects} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  parts.push(xref);

  return concatLatin1(parts);
}

/** Concatenate chunks; each string char becomes exactly one byte (latin1). */
function concatLatin1(parts: readonly PdfChunk[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += chunkLength(part);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of parts) {
    if (typeof part === 'string') {
      for (let i = 0; i < part.length; i += 1) {
        const code = part.charCodeAt(i);
        out[pos] = code <= 0xff ? code : 0x3f; // '?' — outside WinAnsi (documented)
        pos += 1;
      }
    } else {
      out.set(part, pos);
      pos += part.byteLength;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

/**
 * Serialize a Document to a vector PDF 1.4 file (1px = 1pt, MediaBox =
 * document size). Async because non-JPEG reference images decode through
 * canvas and pixel streams deflate via `CompressionStream`.
 *
 * - `includeReferenceImages` (default `false`): embed visible references;
 *   OFF → zero `/Subtype /Image` XObjects.
 * - `background` (default `'#ffffff'`, `'none'` omits): same criterion as
 *   `serializeDocumentToSvg`.
 * - Animations are not represented (static base state only).
 */
export async function serializeDocumentToPdf(
  doc: Document,
  options: PdfExportOptions = {},
): Promise<Uint8Array> {
  const includeRefs = options.includeReferenceImages ?? false;
  const background = options.background ?? '#ffffff';
  const decoder = options.imageDecoder ?? decodeImageViaCanvas;

  const gs = createExtGStateRegistry();
  const lines: string[] = [];
  // Page-level flip: the stream is authored in SVG space (y down).
  lines.push('q');
  lines.push(`1 0 0 -1 0 ${fmt(doc.height)} cm`);

  if (background !== 'none') {
    const color = parseColor(background);
    lines.push('q');
    if (color) lines.push(`${rgb(color)} rg`);
    lines.push(`0 0 ${fmt(doc.width)} ${fmt(doc.height)} re`);
    lines.push(color ? 'f' : 'n');
    lines.push('Q');
  }

  const sorted = [...doc.elements].sort((a, b) => a.zIndex - b.zIndex);
  for (const element of sorted) {
    if (!element.visible) continue;
    lines.push(...emitElement(element, gs));
  }

  let images: PreparedImage[] = [];
  if (includeRefs) {
    images = await prepareReferenceImages(doc.referenceImages, decoder);
    for (const image of images) lines.push(...imageDrawLines(image, gs));
  }

  lines.push('Q');

  return assemblePdf(doc, lines.join('\n'), gs, images);
}
