/**
 * host/ui/export.ts — Standalone SVG export.
 *
 * Serializes the internal Document to an SVG string matching the preview, then
 * downloads it as a .svg file. Reference images are excluded by default.
 *
 * Strict TypeScript. No `any`.
 */

import type { DocumentGraph } from '../scene-graph/graph.js';
import type {
  Animation,
  AnimationEasing,
  AnimationTiming,
  Document,
  Element,
} from '../../shared/model.js';
import type { Point } from '../../shared/geometry/points.js';
import { getElementBounds } from '../scene-graph/transform.js';
import { downloadBlob, slugify } from './download.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

/**
 * SMIL `keySplines` control points for each supported easing. `linear` maps to
 * '' so its animate element omits the spline attributes entirely.
 */
const EASING_KEY_SPLINES: Readonly<Record<AnimationEasing, string>> = {
  linear: '',
  ease: '0.25,0.1,0.25,1',
  'ease-in': '0.42,0,1,1',
  'ease-out': '0,0,0.58,1',
  'ease-in-out': '0.42,0,0.58,1',
};

export interface ExportOptions {
  /** Read at export time, never mutated by the exporter. */
  readonly filename?: string;
  /** Read at export time, never mutated by the exporter. */
  readonly includeReferenceImages?: boolean;
}

/**
 * Serialize a Document to a standalone SVG string — the pure, graph-free
 * serializer behind {@link SvgExporter.serialize} (the class delegates here,
 * so both produce byte-identical output for the same document).
 *
 * @param doc - Document to serialize (read-only; never mutated).
 * @param options - `includeReferenceImages` (default `false`: reference
 *   images are workspace tracing aids, excluded by default per spec),
 *   `viewBox` (default `0 0 ${doc.width} ${doc.height}`; `width`/`height`
 *   always stay `doc.width`/`doc.height`), plus the Phase 5 T1 options
 *   `includeAnimations` and `background` below. Defaults reproduce the
 *   historical output byte-for-byte.
 */
export function serializeDocumentToSvg(
  doc: Document,
  options: {
    readonly includeReferenceImages?: boolean;
    readonly viewBox?: string;
    /** Emit SMIL `<animate…>` children; `false` = static base state (default `true`). */
    readonly includeAnimations?: boolean;
    /** Background rect fill; `'none'` omits the rect so alpha survives (default `'#ffffff'`). */
    readonly background?: string | 'none';
  } = {},
): string {
  const includeRefs = options.includeReferenceImages ?? false;
  const viewBox = options.viewBox ?? `0 0 ${doc.width} ${doc.height}`;
  const includeAnimations = options.includeAnimations ?? true;
  const background = options.background ?? '#ffffff';

  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(
    `<svg xmlns="${SVG_NS}" xmlns:xlink="${XLINK_NS}" width="${doc.width}" height="${doc.height}" viewBox="${viewBox}">`,
  );
  lines.push(`  <title>${escapeXml(doc.metadata.title ?? 'Untitled')}</title>`);
  lines.push(`  <desc>Exported by Vector Studio</desc>`);

  // Background. `'none'` omits the rect entirely (alpha-preserving raster
  // exports); any other value becomes the rect's fill.
  if (background !== 'none') {
    lines.push(
      `  <rect x="0" y="0" width="${doc.width}" height="${doc.height}" fill="${escapeAttr(background)}"/>`,
    );
  }

  // Elements in z-order (copy sorted ascending — same comparator semantics
  // as DocumentGraph.getElementsSortedByZ, which the pure function cannot reach).
  const sorted = [...doc.elements].sort((a, b) => a.zIndex - b.zIndex);
  for (const element of sorted) {
    if (!element.visible) continue;
    lines.push(`    ${elementToSvgString(element, includeAnimations)}`);
  }

  // Reference images (excluded by default per spec).
  if (includeRefs) {
    for (const ref of doc.referenceImages) {
      if (!ref.visible) continue;
      lines.push(
        `    <image x="${ref.x}" y="${ref.y}" width="${ref.width}" height="${ref.height}" href="${escapeXml(ref.src)}" opacity="${ref.opacity}"/>`,
      );
    }
  }

  lines.push('</svg>');
  return lines.join('\n');
}

export class SvgExporter {
  private graph: DocumentGraph;

  constructor(graph: DocumentGraph) {
    this.graph = graph;
  }

  /** Serialize the current document to an SVG string. */
  serialize(options: ExportOptions = {}): string {
    return serializeDocumentToSvg(this.graph.getDocument(), options);
  }

  /** Download the serialized SVG as a file. */
  download(options: ExportOptions = {}): string {
    const svg = this.serialize(options);
    const filename =
      options.filename || `${slugify(this.graph.getDocument().metadata.title, 'document')}.svg`;
    downloadBlob(svg, filename, 'image/svg+xml');
    return svg;
  }
}

/**
 * Convert one internal Element to an SVG markup string.
 *
 * @param includeAnimations - `false` skips the SMIL children, leaving the
 *   element in its static base (animation-free) form.
 */
function elementToSvgString(element: Element, includeAnimations: boolean): string {
  const p = element.properties;
  // `line` is always fill-less (preview/canvas force fill:none too), and its
  // geometry branch already emits `fill="none"` — emitting it here as well
  // would duplicate the attribute and produce invalid XML (tickets 007/023).
  const fill = element.type === 'line' ? 'none' : escapeAttr(p.fill ?? 'none');
  const stroke = escapeAttr(p.stroke ?? 'none');
  const strokeWidth = p['stroke-width'] ?? 1;
  const opacity = p.opacity ?? 1;
  // Emitted only when present so animation-free elements without these
  // properties keep their byte-for-byte form.
  const joinAttr = p['stroke-linejoin']
    ? ` stroke-linejoin="${escapeAttr(String(p['stroke-linejoin']))}"`
    : '';
  const capAttr = p['stroke-linecap']
    ? ` stroke-linecap="${escapeAttr(String(p['stroke-linecap']))}"`
    : '';
  const id = escapeAttr(element.id);
  const locked = element.locked ? ' data-locked="true"' : '';
  const vis = element.visible ? '' : ' visibility="hidden"';

  let geom = '';
  let tag: string = element.type;
  let transform = '';

  const rotation = (p.rotation as number | undefined) ?? 0;
  if (rotation) {
    const b = getElementBounds(element);
    transform = ` transform="rotate(${rotation} ${b.centerX} ${b.centerY})"`;
  }

  switch (element.type) {
    case 'rect':
      geom = `x="${p.x ?? 0}" y="${p.y ?? 0}" width="${p.width ?? 0}" height="${p.height ?? 0}"`;
      if (p.rx) geom += ` rx="${p.rx}"`;
      if (p.ry) geom += ` ry="${p.ry}"`;
      break;
    case 'ellipse':
      tag = 'ellipse';
      geom = `cx="${p.cx ?? 0}" cy="${p.cy ?? 0}" rx="${p.rx ?? 0}" ry="${p.ry ?? 0}"`;
      break;
    case 'line':
      geom = `x1="${p.x1 ?? 0}" y1="${p.y1 ?? 0}" x2="${p.x2 ?? 0}" y2="${p.y2 ?? 0}"`;
      break;
    case 'path':
      geom = `d="${escapeAttr(p.d ?? '')}"`;
      break;
    case 'polygon':
      geom = `points="${escapeAttr(p.points ?? '')}"`;
      break;
    case 'text':
      tag = 'text';
      geom = `x="${p.x ?? 0}" y="${p.y ?? 0}" font-family="${escapeAttr(p['font-family'] ?? 'sans-serif')}" font-size="${p['font-size'] ?? 24}"`;
      geom += `>${escapeXml(p.content ?? '')}`;
      break;
    case 'image':
      geom = `x="${p.x ?? 0}" y="${p.y ?? 0}" width="${p.width ?? 0}" height="${p.height ?? 0}" href="${escapeAttr(p.src ?? '')}"`;
      break;
    case 'group':
      tag = 'g';
      // Ticket 052 D3: emit ONE `transform` attribute (XML forbids a
      // duplicate — `rotate(...)` above would clash with the translate).
      // The node renders empty, so its rotation is already baked into the
      // children: only the translate is needed (matches canvas/preview).
      transform = ` transform="translate(${p.x ?? 0},${p.y ?? 0})"`;
      geom = '';
      break;
    default: {
      // Exhaustiveness guard: `element.type` narrows to `never` only when
      // every ElementType is handled above, so a new member fails to compile
      // here instead of falling through to a geometry-less tag (`geom`/`tag`
      // are pre-initialised, so the switch would otherwise fall through
      // quietly). Unreachable today — defense in depth.
      const exhaustive: never = element.type;
      throw new Error(`elementToSvgString: unsupported element type "${String(exhaustive)}"`);
    }
  }

  // SMIL animation children. Empty when nothing is emitted — or when
  // `includeAnimations` is false — so those elements keep their original
  // self-closing form byte-for-byte.
  // COMBINATION RULE (plan/phase-03-animations.md § "Combination rule"): the
  // map runs in `element.animations` list order, so transform animations
  // compose as base · A₁ · … · Aₙ (last entry applied first) — as in preview.
  const animateChildren = includeAnimations
    ? (element.animations ?? [])
        .map((animation) => animationToSvgString(animation, element))
        .join('')
    : '';

  if (element.type === 'text') {
    // Same paint attributes as every other tag (ticket 049): the preview
    // (canvas.ts `elementToSvg`) sets fill/stroke/stroke-width/opacity plus
    // linejoin/linecap on ALL elements, text included.
    const paint = ` fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" opacity="${opacity}"${joinAttr}${capAttr}`;
    if (animateChildren === '') {
      return `<text id="${id}"${locked}${vis}${paint} ${geom}</text>`;
    }
    // geom no longer embeds a closer; animate children go before the single closer.
    return `<text id="${id}"${locked}${vis}${paint} ${geom}${animateChildren}</text>`;
  }
  const openTag = `<${tag} id="${id}"${locked}${vis}${transform} fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" opacity="${opacity}"${joinAttr}${capAttr} ${geom}`;
  if (animateChildren === '') {
    return `${openTag}/>`;
  }
  return `${openTag}>${animateChildren}</${tag}>`;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(text: string): string {
  return escapeXml(text);
}

/**
 * Shared SMIL timing attributes appended to every `<animate>` /
 * `<animateTransform>`: `dur`, `begin`, `repeatCount`, plus spline easing
 * attributes when the easing is not SMIL's default (`linear`).
 *
 * «Ida y vuelta» (`alternate: true`, plan/animation-improvements.md T-A3):
 * `durationMs` is the FULL cycle (out+return), so the 3-point `values` list
 * emitted by {@link valueAttributes} is spaced `keyTimes="0;0.5;1"` — out on
 * the first half of `dur`, back on the second half. `keyTimes` is emitted even
 * for `linear` so the half-cycle split is explicit; with easing the SAME
 * spline is repeated on both segments (`keySplines` of 2 tramos).
 *
 * No `fill` attribute: when the animation stops the element reverts to its
 * base state (the element's own attributes), so the base state renders when
 * the animation is off.
 */
function timingAttributes(timing: AnimationTiming): string {
  // SMIL repeatCount accepts <number> | 'indefinite' only — the model's
  // 'infinite' domain value maps to SMIL's 'indefinite'.
  const repeatCount = timing.repeat === 'infinite' ? 'indefinite' : String(timing.repeat);
  const alternate = timing.alternate === true;
  const keySpline = timing.easing === 'linear' ? null : EASING_KEY_SPLINES[timing.easing];
  const calcMode = keySpline === null ? '' : ' calcMode="spline"';
  const keyTimes =
    keySpline === null && !alternate ? '' : ` keyTimes="${alternate ? '0;0.5;1' : '0;1'}"`;
  const keySplines =
    keySpline === null
      ? ''
      : ` keySplines="${escapeAttr(alternate ? `${keySpline};${keySpline}` : keySpline)}"`;
  const easing = calcMode + keyTimes + keySplines;
  return (
    ` dur="${escapeAttr(`${timing.durationMs}ms`)}"` +
    ` begin="${escapeAttr(`${timing.delayMs}ms`)}"` +
    ` repeatCount="${escapeAttr(repeatCount)}"` +
    `${easing}`
  );
}

/**
 * Interpolation endpoints of one SMIL node, in the shape dictated by
 * `timing.alternate` (the export twin of preview's `setSmilValues`, T-A2):
 *
 * - normal: ` from="A" to="B"` — two keyframes spanning the whole `dur`.
 * - alternate («Ida y vuelta»): ONE ` values="A;B;A"` list — a single node
 *   describes the full out+return cycle (plan §2.3: two nodes with staggered
 *   `begin` cancel out under `additive="sum"`).
 *
 * Leading space included so callers can concatenate it right after the
 * element's own attributes.
 */
function valueAttributes(from: string, to: string, timing: AnimationTiming): string {
  if (timing.alternate === true) {
    return ` values="${escapeAttr(`${from};${to};${from}`)}"`;
  }
  return ` from="${escapeAttr(from)}" to="${escapeAttr(to)}"`;
}

/**
 * Serialize one element animation as SMIL children of its host element.
 *
 * - `opacity` / `color` → a single `<animate>`.
 * - `translate` / `rotate` → a single `<animateTransform>` with
 *   `additive="sum"` (the animation is applied BEFORE the base transform, so
 *   translate deltas are pre-rotated by −baseRotation). A `rotate` pivots at
 *   `animation.center` when set, else the bbox center (T-B1) — the static
 *   `properties.rotation` always keeps the bbox center (documented
 *   asymmetry); list order / combination rule unchanged.
 * - `scale` → exactly three `<animateTransform>` children (T(+c), S, T(−c))
 *   with identical timing, so the anchor center stays fixed every instant.
 *
 * The host element emits these as children, so an element with animations is
 * never self-closing; an element without animations emits none of this.
 *
 * «Ida y vuelta» (`timing.alternate`, plan/animation-improvements.md T-A3):
 * every node above emits a 3-point `values="A;B;A"` list instead of
 * `from`/`to`, with `keyTimes="0;0.5;1"` — `durationMs` is the FULL cycle
 * (out on the first half, back on the second). The scale chain keeps its
 * three nodes byte-identical in timing.
 */
function animationToSvgString(animation: Animation, element: Element): string {
  const timing = timingAttributes(animation.timing);

  switch (animation.type) {
    case 'opacity':
      return (
        `<animate attributeName="opacity"` +
        `${valueAttributes(String(animation.from), String(animation.to), animation.timing)}` +
        `${timing}/>`
      );

    case 'color':
      return (
        `<animate attributeName="${escapeAttr(animation.property)}"` +
        `${valueAttributes(animation.from, animation.to, animation.timing)}` +
        `${timing}/>`
      );

    case 'translate': {
      // `additive="sum"` composes as base ∘ animation, i.e. the animated
      // translation happens in the element's pre-base-rotation frame. With a
      // base rotation of θ degrees the requested document-space delta (x, y)
      // must be pre-rotated by −θ: x' = x·cos θ + y·sin θ,
      // y' = −x·sin θ + y·cos θ.
      const theta = ((element.properties.rotation as number | undefined) ?? 0) * (Math.PI / 180);
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      const preRotate = (p: Point): Point => ({
        x: p.x * cos + p.y * sin,
        y: -p.x * sin + p.y * cos,
      });
      const from = preRotate(animation.from);
      const to = preRotate(animation.to);
      return (
        `<animateTransform attributeName="transform" type="translate"` +
        `${valueAttributes(`${from.x} ${from.y}`, `${to.x} ${to.y}`, animation.timing)}` +
        ` additive="sum"${timing}/>`
      );
    }

    case 'rotate': {
      // Pivot (T-B1): `animation.center` (document coordinates) when set,
      // else the bbox center — the SAME center as the element's base
      // `rotate(θ cx cy)` attribute; the animated angles are relative to
      // the static rotation (they add). The static rotation always keeps
      // the bbox center (documented asymmetry, plan §3 Opción B); the
      // combination rule (list order, `additive="sum"`) is unchanged.
      const b = getElementBounds(element);
      const pivot = animation.center ?? { x: b.centerX, y: b.centerY };
      const center = `${pivot.x} ${pivot.y}`;
      return (
        `<animateTransform attributeName="transform" type="rotate"` +
        `${valueAttributes(`${animation.from} ${center}`, `${animation.to} ${center}`, animation.timing)}` +
        ` additive="sum"${timing}/>`
      );
    }

    case 'scale': {
      // Anchor: the bbox center. For groups the animation lives in the
      // group's local frame, so compensate for `props.x`/`props.y`
      // (getElementBounds returns visual bounds that include them).
      const b = getElementBounds(element);
      const cx =
        element.type === 'group'
          ? b.centerX - ((element.properties.x as number | undefined) ?? 0)
          : b.centerX;
      const cy =
        element.type === 'group'
          ? b.centerY - ((element.properties.y as number | undefined) ?? 0)
          : b.centerY;
      // T(+c) · S · T(−c): scale about (cx, cy), center fixed at every
      // instant. All three must share identical timing to activate together.
      return (
        `<animateTransform attributeName="transform" type="translate"` +
        `${valueAttributes(`${cx} ${cy}`, `${cx} ${cy}`, animation.timing)}` +
        ` additive="sum"${timing}/>` +
        `<animateTransform attributeName="transform" type="scale"` +
        `${valueAttributes(
          `${animation.from.x} ${animation.from.y}`,
          `${animation.to.x} ${animation.to.y}`,
          animation.timing,
        )}` +
        ` additive="sum"${timing}/>` +
        `<animateTransform attributeName="transform" type="translate"` +
        `${valueAttributes(`${-cx} ${-cy}`, `${-cx} ${-cy}`, animation.timing)}` +
        ` additive="sum"${timing}/>`
      );
    }
  }
}
