/**
 * host/ui/preview.ts — Preview pane: renders the document as a clean SVG (no selection
 * indicators), staying in sync with the DocumentGraph.
 *
 * Strict TypeScript. No `any`.
 */

import type { DocumentGraph } from '../scene-graph/graph.js';
import type { AnimationEasing, AnimationTiming, Element } from '../../shared/model.js';
import type { Point } from '../../shared/geometry/points.js';
import { getElementBounds } from '../scene-graph/transform.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Standard SMIL `keySplines` values per easing (CSS cubic-bezier equivalents),
 * used with `calcMode="spline"` (`keyTimes="0;1"`, or `keyTimes="0;0.5;1"`
 * with two copies of the same spline when `alternate`). `linear` is omitted
 * entirely.
 */
const EASING_KEY_SPLINES: Record<Exclude<AnimationEasing, 'linear'>, string> = {
  ease: '0.25,0.1,0.25,1',
  'ease-in': '0.42,0,1,1',
  'ease-out': '0,0,0.58,1',
  'ease-in-out': '0.42,0,0.58,1',
};

/**
 * Apply the shared SMIL timing attributes used by EVERY `<animate>` /
 * `<animateTransform>`: `dur`, `begin`, `repeatCount`, plus spline easing
 * (`linear` is SMIL's default → omitted).
 *
 * NEVER sets `fill`: the animation must revert to the element's base state
 * after it ends (spec 03 — "base state still renders when animation is off").
 *
 * `repeatCount` accepts <number> | 'indefinite' only — the model's 'infinite'
 * domain value maps to SMIL's 'indefinite'.
 *
 * «Ida y vuelta» (`alternate: true`, plan/animation-improvements.md T-A2):
 * `durationMs` is the FULL cycle (out+return), so the 3-point `values` list
 * emitted by `setSmilValues` is spaced `keyTimes="0;0.5;1"` — out on the
 * first half of `dur`, back on the second half. `keyTimes` is emitted even
 * for `linear` so the half-cycle split is explicit; with easing the SAME
 * spline is repeated on both segments (`keySplines` of 2 tramos).
 */
function setSmilTiming(node: SVGElement, timing: AnimationTiming): void {
  node.setAttribute('dur', `${timing.durationMs}ms`);
  node.setAttribute('begin', `${timing.delayMs}ms`);
  node.setAttribute(
    'repeatCount',
    timing.repeat === 'infinite' ? 'indefinite' : String(timing.repeat),
  );
  const alternate = timing.alternate === true;
  // Easing: 'linear' is SMIL's default → omit; otherwise spline keyframes.
  const splineEasing = timing.easing === 'linear' ? null : timing.easing;
  if (splineEasing) node.setAttribute('calcMode', 'spline');
  // keyTimes: required by both the 2-point (0;1) and alternate (0;0.5;1) shapes.
  if (splineEasing || alternate) {
    node.setAttribute('keyTimes', alternate ? '0;0.5;1' : '0;1');
  }
  if (splineEasing) {
    const keySpline = EASING_KEY_SPLINES[splineEasing];
    node.setAttribute('keySplines', alternate ? `${keySpline};${keySpline}` : keySpline);
  }
}

/**
 * Write the interpolation endpoints of an SMIL node, in the shape dictated by
 * `timing.alternate`:
 *
 * - normal: `from` / `to` — two keyframes spanning the whole `dur`.
 * - alternate («Ida y vuelta»): ONE `values="A;B;A"` list — a single node
 *   describes the full out+return cycle (plan/animation-improvements.md §2.3:
 *   two nodes with staggered `begin` cancel out under `additive="sum"`).
 */
function setSmilValues(node: SVGElement, from: string, to: string, timing: AnimationTiming): void {
  if (timing.alternate === true) {
    node.setAttribute('values', `${from};${to};${from}`);
    return;
  }
  node.setAttribute('from', from);
  node.setAttribute('to', to);
}

/**
 * Build an `<animateTransform>` that sums onto the element's base transform.
 *
 * `type="matrix"` is silently ignored by Chromium (empirically verified via
 * Playwright on 2026-12-07), so only the primitive types `translate`, `rotate`
 * and `scale` are used, always with `additive="sum"`.
 *
 * Attribute order (asserted verbatim by preview.test.ts):
 * `attributeName, type, from, to, additive` (or `attributeName, type, values,
 * additive` when `timing.alternate`) + the shared timing attributes.
 */
function makeAnimateTransform(
  type: 'translate' | 'rotate' | 'scale',
  from: string,
  to: string,
  timing: AnimationTiming,
): SVGElement {
  const node = document.createElementNS(SVG_NS, 'animateTransform');
  node.setAttribute('attributeName', 'transform');
  node.setAttribute('type', type);
  setSmilValues(node, from, to, timing);
  node.setAttribute('additive', 'sum');
  setSmilTiming(node, timing);
  return node;
}

/**
 * Pre-rotate a canvas-space delta by −θ so a `additive="sum"` translate stays
 * canvas-accurate on a rotated element: SMIL applies the animated transform
 * BEFORE the base transform (verified empirically in Chromium), so without
 * compensation the element would move along its own rotated axes.
 *
 * `x' = x·cosθ + y·sinθ`, `y' = −x·sinθ + y·cosθ` (θ in degrees; θ = 0 is
 * the identity and short-circuits).
 */
function rotateByMinusTheta(p: Point, degrees: number): Point {
  if (degrees === 0) return p;
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { x: p.x * cos + p.y * sin, y: -p.x * sin + p.y * cos };
}

/**
 * Anchor for scale animations, expressed in the element's own coordinate
 * frame (the frame the base transform operates in):
 *
 * - normal elements: the bbox center returned by `getElementBounds` (their
 *   geometry already lives in document coordinates — no base translate).
 * - groups: `getElementBounds` returns VISUAL bounds — for a group it reads
 *   `left = props.x`, `right = props.x + props.width`, i.e. it INCLUDES the
 *   `props.x/props.y` offset that the group's base `translate(x,y)` already
 *   applies. The scale chain must anchor the children's bbox center in the
 *   group's LOCAL coordinates, so (x, y) is subtracted here.
 */
function scaleAnchor(element: Element): Point {
  const b = getElementBounds(element);
  if (element.type !== 'group') return { x: b.centerX, y: b.centerY };
  const p = element.properties;
  return { x: b.centerX - (p.x ?? 0), y: b.centerY - (p.y ?? 0) };
}

export interface PreviewOptions {
  container: HTMLElement;
}

export class Preview {
  private readonly container: HTMLElement;
  private readonly svg: SVGSVGElement;
  private readonly viewport: SVGGElement;
  private readonly toolbar: HTMLDivElement;

  private graph: DocumentGraph;
  private animationsPaused = false;

  constructor(options: PreviewOptions, graph: DocumentGraph) {
    this.container = options.container;
    this.graph = graph;

    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('width', '100%');
    this.svg.setAttribute('height', '100%');
    this.svg.style.cssText =
      'display: block; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px;';
    this.viewport = document.createElementNS(SVG_NS, 'g');
    this.svg.appendChild(this.viewport);

    // Playback toolbar, prepended above the <svg> inside the preview's own
    // container (app.ts is untouched). Buttons are no-ops where the host does
    // not implement the SMIL DOM APIs (jsdom), so clicks never throw.
    this.toolbar = document.createElement('div');
    this.toolbar.style.cssText = 'display: flex; gap: 6px; padding: 4px 0 6px;';
    this.toolbar.setAttribute('data-testid', 'preview-toolbar');
    this.toolbar.appendChild(
      this.makeToolbarButton('▶ Reproducir', () => {
        if (typeof this.svg.unpauseAnimations === 'function') this.svg.unpauseAnimations();
        this.animationsPaused = false;
      }),
    );
    this.toolbar.appendChild(
      this.makeToolbarButton('■ Detener', () => {
        if (typeof this.svg.pauseAnimations === 'function') this.svg.pauseAnimations();
        this.animationsPaused = true;
      }),
    );
    this.toolbar.appendChild(
      this.makeToolbarButton('↺ Reiniciar', () => {
        if (typeof this.svg.setCurrentTime === 'function') this.svg.setCurrentTime(0);
        if (this.animationsPaused) {
          if (typeof this.svg.unpauseAnimations === 'function') this.svg.unpauseAnimations();
          this.animationsPaused = false;
        }
      }),
    );
    this.container.appendChild(this.svg);
    this.container.insertBefore(this.toolbar, this.svg);

    this.graph.addEventListener('change', () => this.render());
    this.render();
  }

  private makeToolbarButton(label: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.style.cssText =
      'padding: 4px 10px; font-size: 12px; font-family: inherit; border: 1px solid #94a3b8; ' +
      'border-radius: 6px; background: #ffffff; color: #0f172a; cursor: pointer;';
    btn.addEventListener('click', onClick);
    return btn;
  }

  /** Resize the preview to fit the container. */
  setSize(width: number, height: number): void {
    this.svg.setAttribute('width', String(width));
    this.svg.setAttribute('height', String(height));
  }

  /**
   * Re-fit the preview after its pane becomes visible (UI redesign T3).
   * While the pane is hidden (`display:none`) the `<svg>` lays out at 0×0;
   * re-asserting the percentage sizing makes it re-lay out against the
   * container's measured box, and a re-render refreshes the document
   * `viewBox`/content onto that area. Percentage sizing is kept (not
   * `setSize`'s explicit pixels) so later resizes keep fitting on their own.
   */
  fit(): void {
    this.svg.setAttribute('width', '100%');
    this.svg.setAttribute('height', '100%');
    this.render();
  }

  private render(): void {
    const doc = this.graph.getDocument();
    while (this.viewport.firstChild) {
      this.viewport.removeChild(this.viewport.firstChild);
    }
    this.svg.setAttribute('viewBox', `0 0 ${doc.width} ${doc.height}`);

    const bg = document.createElementNS(SVG_NS, 'rect');
    bg.setAttribute('x', '0');
    bg.setAttribute('y', '0');
    bg.setAttribute('width', String(doc.width));
    bg.setAttribute('height', String(doc.height));
    bg.setAttribute('fill', '#ffffff');
    this.viewport.appendChild(bg);

    // Ticket 008 / spec 02: reference images (doc.referenceImages) are
    // intentionally excluded from the preview — the preview is the clean,
    // exportable output view; refs are tracing aids that only live on the
    // editing canvas and are excluded from exports by default.
    for (const element of this.graph.getElementsSortedByZ()) {
      if (!element.visible) continue;
      const svgEl = this.elementToSvg(element);
      if (svgEl) this.viewport.appendChild(svgEl);
    }
  }

  private elementToSvg(element: Element): SVGElement | null {
    // Ticket 052 D2: `group` must create the real SVG <g> — createElementNS
    // with 'group' would emit an unknown <group> element (export.ts already
    // maps it).
    const tag =
      element.type === 'path'
        ? 'path'
        : element.type === 'polygon'
          ? 'polygon'
          : element.type === 'group'
            ? 'g'
            : element.type;
    const el = document.createElementNS(SVG_NS, tag);
    const p = element.properties;
    el.setAttribute('data-id', element.id);

    el.setAttribute('fill', String(p.fill ?? 'none'));
    el.setAttribute('stroke', String(p.stroke ?? 'none'));
    el.setAttribute('stroke-width', String(p['stroke-width'] ?? 1));
    el.setAttribute('opacity', String(p.opacity ?? 1));
    if (p['stroke-linejoin']) el.setAttribute('stroke-linejoin', String(p['stroke-linejoin']));
    if (p['stroke-linecap']) el.setAttribute('stroke-linecap', String(p['stroke-linecap']));

    const rotation = (p.rotation as number | undefined) ?? 0;
    if (rotation) {
      const b = getElementBounds(element);
      el.setAttribute('transform', `rotate(${rotation} ${b.centerX} ${b.centerY})`);
    }

    switch (element.type) {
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
        el.setAttribute('href', p.src ?? '');
        break;
      case 'group':
        el.setAttribute('transform', `translate(${p.x ?? 0},${p.y ?? 0})`);
        break;
    }

    this.appendSmilAnimations(el, element);
    return el;
  }

  /**
   * Append SMIL animation children for the element's animations, in list
   * order (multiple transform-type animations concatenate — none are dropped).
   *
   * COMBINATION RULE (plan/phase-03-animations.md § "Combination rule
   * (multiple animations on one element)"): emitting in `element.animations`
   * list order makes transform animations compose as the matrix product
   * `base · A₁ · … · Aₙ` (last list entry applied first to the point).
   *
   * All five animation types are rendered (spec 03 / phase-03):
   *
   * - `opacity`  → `<animate attributeName="opacity" …>`
   * - `color`    → `<animate attributeName="fill" | "stroke" …>`
   * - `translate`→ ONE `<animateTransform type="translate" additive="sum">`
   *                with the deltas pre-rotated by −θ (see rotateByMinusTheta)
   * - `rotate`   → ONE `<animateTransform type="rotate" additive="sum">`
   *                around `animation.center` (document coordinates) when the
   *                pivot is set, else the same center as the base `rotate()`
   *                attribute (bbox center). COMBINATION RULE with the pivot
   *                (plan/animation-improvements.md T-B1): list order and
   *                `additive="sum"` are unchanged — the pivot only moves the
   *                anchor OF THE ANIMATED rotation; the static
   *                `properties.rotation` keeps anchoring at the bbox center
   *                (documented asymmetry, plan §3 Opción B).
   * - `scale`    → THREE `<animateTransform additive="sum">` in markup order
   *                T(+c) · S · T(−c) so the anchor stays fixed at every
   *                instant; all three share identical timing attributes so
   *                they enter/leave the active interval simultaneously.
   *
   * «Ida y vuelta» (`timing.alternate`, plan/animation-improvements.md T-A2):
   * every node above emits a 3-point `values="A;B;A"` list instead of
   * `from`/`to`, with `keyTimes="0;0.5;1"` — `durationMs` is the FULL cycle
   * (out on the first half, back on the second). The scale chain keeps its
   * three nodes byte-identical in timing.
   *
   * No `fill` attribute is set on any of them: once the animation ends the
   * element reverts to its base state (spec 03 — "base state still renders
   * when animation is off"). Base attributes are written before this call and
   * stay untouched.
   *
   * Known v1 behavior: the preview rebuilds the whole viewport on every graph
   * 'change', which recreates the `<animate>` nodes and restarts SMIL from
   * t=0. Preserving playback time across edits is intentionally out of scope
   * for v1.
   */
  private appendSmilAnimations(el: SVGElement, element: Element): void {
    for (const animation of element.animations ?? []) {
      switch (animation.type) {
        case 'opacity': {
          const anim = document.createElementNS(SVG_NS, 'animate');
          anim.setAttribute('attributeName', 'opacity');
          setSmilValues(anim, String(animation.from), String(animation.to), animation.timing);
          setSmilTiming(anim, animation.timing);
          el.appendChild(anim);
          break;
        }
        case 'color': {
          const anim = document.createElementNS(SVG_NS, 'animate');
          anim.setAttribute('attributeName', animation.property); // 'fill' | 'stroke'
          setSmilValues(anim, animation.from, animation.to, animation.timing);
          setSmilTiming(anim, animation.timing);
          el.appendChild(anim);
          break;
        }
        case 'translate': {
          // `additive="sum"` applies the animated translate BEFORE the base
          // transform, so on a rotated element the delta would travel along
          // the element's own axes — pre-rotate it by −θ to stay
          // canvas-accurate (θ = (p.rotation ?? 0); θ = 0 is the identity).
          const theta = element.properties.rotation ?? 0;
          const from = rotateByMinusTheta(animation.from, theta);
          const to = rotateByMinusTheta(animation.to, theta);
          el.appendChild(
            makeAnimateTransform(
              'translate',
              `${from.x} ${from.y}`,
              `${to.x} ${to.y}`,
              animation.timing,
            ),
          );
          break;
        }
        case 'rotate': {
          // Pivot (T-B1): `animation.center` (document coordinates) when
          // set, else the bbox center — the SAME center the base `rotate()`
          // attribute uses. The static rotation is unaffected (asymmetry
          // documented in appendSmilAnimations).
          const b = getElementBounds(element);
          const pivot = animation.center ?? { x: b.centerX, y: b.centerY };
          const center = `${pivot.x} ${pivot.y}`;
          el.appendChild(
            makeAnimateTransform(
              'rotate',
              `${animation.from} ${center}`,
              `${animation.to} ${center}`,
              animation.timing,
            ),
          );
          break;
        }
        case 'scale': {
          // THREE chained transforms, markup order (i),(ii),(iii) — it yields
          // T(+c) · S · T(−c): the anchor stays fixed at EVERY instant. All
          // three share identical timing attributes so the chain is always
          // wholly active (a partial chain would anchor wrongly).
          const anchor = scaleAnchor(element);
          const plus = `${anchor.x} ${anchor.y}`;
          const minus = `${-anchor.x} ${-anchor.y}`;
          el.appendChild(makeAnimateTransform('translate', plus, plus, animation.timing));
          el.appendChild(
            makeAnimateTransform(
              'scale',
              `${animation.from.x} ${animation.from.y}`,
              `${animation.to.x} ${animation.to.y}`,
              animation.timing,
            ),
          );
          el.appendChild(makeAnimateTransform('translate', minus, minus, animation.timing));
          break;
        }
      }
    }
  }

  /** Get the preview's root element for layout. */
  getElement(): HTMLElement {
    return this.svg as unknown as HTMLElement;
  }
}
