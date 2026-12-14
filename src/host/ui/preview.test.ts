/**
 * src/host/ui/preview.test.ts — Ticket 008 / spec 02: the preview pane never
 * renders reference images (clean output view); hidden elements stay excluded
 * and the preview tracks element changes.
 *
 * Spec 03 (phase-03): SMIL `<animate>` / `<animateTransform>` rendering for
 * all five animation types (opacity, color, translate, rotate, scale), and
 * the play/stop/restart toolbar on the preview pane.
 *
 * Strict TypeScript. No `any`.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { DocumentGraph } from '../scene-graph/graph.js';
import { Preview } from './preview.js';
import { createElement } from '../../shared/elements.js';
import { getElementBounds } from '../scene-graph/transform.js';
import type {
  AnimationDraft,
  AnimationEasing,
  AnimationTiming,
  AnimationType,
  Document,
} from '../../shared/model.js';

const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';

describe('Preview — reference images excluded (ticket 008)', () => {
  let graph: DocumentGraph;
  let container: HTMLElement;
  let preview: Preview;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument({ width: 400, height: 300, title: 'Preview Doc' });
    container = document.createElement('div');
    document.body.appendChild(container);
    preview = new Preview({ container }, graph);
  });

  function svgMarkup(): string {
    return (preview.getElement() as unknown as Element).outerHTML;
  }

  it('renders a visible reference image NOT at all, while rendering the rect', () => {
    const rect = graph.addElement('rect');
    graph.setElementPosition(rect.id, 10, 10);
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 100, height: 50 });
    expect(ref.visible).toBe(true);

    const markup = svgMarkup();

    expect(markup).toContain(`<rect data-id="${rect.id}"`);
    expect(markup).not.toContain('data:image');
    expect(markup).not.toContain(ref.id);
    expect(markup).not.toContain('<image');
  });

  it('excludes multiple reference images', () => {
    const rect = graph.addElement('rect');
    const a = graph.addReferenceImage({ src: 'data:image/png;base64,AAAA', width: 10, height: 10 });
    const b = graph.addReferenceImage({ src: 'data:image/png;base64,BBBB', width: 20, height: 20 });
    const c = graph.addReferenceImage({ src: 'data:image/png;base64,CCCC', width: 30, height: 30 });

    const markup = svgMarkup();

    expect(markup).toContain(`<rect data-id="${rect.id}"`);
    expect(markup).not.toContain('data:image');
    for (const ref of [a, b, c]) {
      expect(markup).not.toContain(ref.id);
      expect(markup).not.toContain(ref.src);
    }
    expect(markup).not.toContain('<image');
  });

  it('excludes a hidden reference image too (refs never render, visible or not)', () => {
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    graph.setReferenceImageVisibility(ref.id, false);

    const markup = svgMarkup();
    expect(markup).not.toContain('data:image');
    expect(markup).not.toContain(ref.id);
    expect(markup).not.toContain('<image');
  });

  it('still excludes hidden elements', () => {
    const visible = graph.addElement('rect');
    const hidden = graph.addElement('ellipse');
    graph.setElementVisibility(hidden.id, false);

    const markup = svgMarkup();
    expect(markup).toContain(`<rect data-id="${visible.id}"`);
    expect(markup).not.toContain(hidden.id);
  });

  it('re-renders when elements change (smoke)', () => {
    const first = graph.addElement('rect');
    expect(svgMarkup()).toContain(`<rect data-id="${first.id}"`);

    const second = graph.addElement('ellipse');
    expect(svgMarkup()).toContain(`<ellipse data-id="${second.id}"`);

    graph.removeElement(first.id);
    expect(svgMarkup()).not.toContain(first.id);
    expect(svgMarkup()).toContain(`<ellipse data-id="${second.id}"`);
  });
});

describe('Preview — SMIL opacity animations (spec 03, phase-03)', () => {
  let graph: DocumentGraph;
  let container: HTMLElement;
  let preview: Preview;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument({ width: 400, height: 300, title: 'SMIL Doc' });
    container = document.createElement('div');
    document.body.appendChild(container);
    preview = new Preview({ container }, graph);
  });

  function svgRoot(): Element {
    return preview.getElement() as unknown as Element;
  }

  function animateFor(elementId: string): Element | null {
    return svgRoot().querySelector(`[data-id="${elementId}"] animate`);
  }

  it('renders an opacity animation as an <animate> child with exact SMIL attrs', () => {
    const rect = graph.addElement('rect');
    const added = graph.addAnimation(rect.id, {
      type: 'opacity',
      from: 0.2,
      to: 1,
      timing: { durationMs: 1000, delayMs: 500, repeat: 3, easing: 'ease-in-out' },
    });
    expect(added).not.toBeNull();

    const anim = animateFor(rect.id);
    expect(anim).not.toBeNull();
    expect(anim!.getAttribute('attributeName')).toBe('opacity');
    expect(anim!.getAttribute('from')).toBe('0.2');
    expect(anim!.getAttribute('to')).toBe('1');
    expect(anim!.getAttribute('dur')).toBe('1000ms');
    expect(anim!.getAttribute('begin')).toBe('500ms');
    expect(anim!.getAttribute('repeatCount')).toBe('3');
    // Easing: ease-in-out → spline keyframes.
    expect(anim!.getAttribute('calcMode')).toBe('spline');
    expect(anim!.getAttribute('keyTimes')).toBe('0;1');
    expect(anim!.getAttribute('keySplines')).toBe('0.42,0,0.58,1');
    // No fill: the element reverts to its base state after the animation ends.
    expect(anim!.hasAttribute('fill')).toBe(false);
    // The <animate> is a child; the element keeps its own base attributes.
    const rectNode = svgRoot().querySelector(`[data-id="${rect.id}"]`);
    expect(rectNode).not.toBeNull();
    expect(rectNode!.getAttribute('opacity')).toBe('1');
  });

  it("maps repeat 'infinite' to SMIL repeatCount='indefinite'", () => {
    const rect = graph.addElement('rect');
    graph.addAnimation(rect.id, {
      type: 'opacity',
      from: 0,
      to: 1,
      timing: { durationMs: 400, delayMs: 0, repeat: 'infinite', easing: 'ease' },
    });

    const anim = animateFor(rect.id);
    expect(anim).not.toBeNull();
    expect(anim!.getAttribute('repeatCount')).toBe('indefinite');
    expect(anim!.getAttribute('dur')).toBe('400ms');
    expect(anim!.getAttribute('begin')).toBe('0ms');
    expect(anim!.getAttribute('keySplines')).toBe('0.25,0.1,0.25,1');
  });

  it('omits spline attrs for easing "linear" (SMIL default)', () => {
    const rect = graph.addElement('rect');
    graph.addAnimation(rect.id, {
      type: 'opacity',
      from: 0.5,
      to: 1,
      timing: { durationMs: 250, delayMs: 100, repeat: 1, easing: 'linear' },
    });

    const anim = animateFor(rect.id);
    expect(anim).not.toBeNull();
    expect(anim!.getAttribute('attributeName')).toBe('opacity');
    expect(anim!.hasAttribute('calcMode')).toBe(false);
    expect(anim!.hasAttribute('keyTimes')).toBe(false);
    expect(anim!.hasAttribute('keySplines')).toBe(false);
  });

  it('an element without animations renders no <animate> and keeps base attrs', () => {
    const rect = graph.addElement('rect');
    graph.setElementPosition(rect.id, 10, 10);

    const rectNode = svgRoot().querySelector(`[data-id="${rect.id}"]`);
    expect(rectNode).not.toBeNull();
    expect(rectNode!.querySelectorAll('animate')).toHaveLength(0);
    expect(rectNode!.getAttribute('x')).toBe('10');
    expect(rectNode!.getAttribute('y')).toBe('10');
    expect(rectNode!.getAttribute('opacity')).toBe('1');
    expect(svgMarkupOfRoot()).not.toContain('<animate');
  });

  it('a legacy document with no animations field renders no <animate>', () => {
    const now = Date.now();
    const legacy: Document = {
      id: 'doc_legacy',
      width: 400,
      height: 300,
      elements: [createElement('rect', 'legacy-rect')],
      referenceImages: [],
      metadata: { title: 'Legacy', created: now, modified: now },
    };
    graph.setDocument(legacy);

    expect('animations' in graph.getElement('legacy-rect')!).toBe(false);
    const rectNode = svgRoot().querySelector('[data-id="legacy-rect"]');
    expect(rectNode).not.toBeNull();
    expect(rectNode!.querySelectorAll('animate')).toHaveLength(0);
    expect(svgMarkupOfRoot()).not.toContain('<animate');
  });

  it('still excludes reference images while animated elements render (ticket 008)', () => {
    const rect = graph.addElement('rect');
    graph.addAnimation(rect.id, {
      type: 'opacity',
      from: 0,
      to: 1,
      timing: { durationMs: 300, delayMs: 0, repeat: 2, easing: 'ease-out' },
    });
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 100, height: 50 });

    const markup = svgMarkupOfRoot();
    expect(animateFor(rect.id)).not.toBeNull();
    expect(markup).not.toContain(ref.id);
    expect(markup).not.toContain('data:image');
    expect(markup).not.toContain('<image');
  });

  function svgMarkupOfRoot(): string {
    return svgRoot().outerHTML;
  }
});

describe('Preview — SMIL translate / rotate / scale / color animations (spec 03, phase-03)', () => {
  let graph: DocumentGraph;
  let container: HTMLElement;
  let preview: Preview;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument({ width: 400, height: 300, title: 'SMIL Transforms Doc' });
    container = document.createElement('div');
    document.body.appendChild(container);
    preview = new Preview({ container }, graph);
  });

  function svgRoot(): Element {
    return preview.getElement() as unknown as Element;
  }

  function elementNode(elementId: string): Element | null {
    return svgRoot().querySelector(`[data-id="${elementId}"]`);
  }

  /** The element's SMIL children, in document (markup) order. */
  function smilChildren(elementId: string): Element[] {
    const node = elementNode(elementId);
    if (!node) return [];
    return Array.from(node.children).filter(
      (child) => child.tagName === 'animate' || child.tagName === 'animateTransform',
    );
  }

  it('renders a translate animation as ONE <animateTransform> with additive="sum" (non-rotated)', () => {
    const rect = graph.addElement('rect');
    graph.addAnimation(rect.id, {
      type: 'translate',
      from: { x: 0, y: 0 },
      to: { x: 100, y: 0 },
      timing: { durationMs: 600, delayMs: 0, repeat: 1, easing: 'linear' },
    });

    const nodes = smilChildren(rect.id);
    expect(nodes).toHaveLength(1);
    // Exact markup, in the emitted attribute order.
    expect(nodes[0].outerHTML).toBe(
      '<animateTransform attributeName="transform" type="translate" from="0 0" to="100 0" ' +
        'additive="sum" dur="600ms" begin="0ms" repeatCount="1"></animateTransform>',
    );
    // No easing attrs for linear (SMIL default), no fill.
    expect(nodes[0].hasAttribute('calcMode')).toBe(false);
    expect(nodes[0].hasAttribute('fill')).toBe(false);
    // A non-rotated element gets no base transform attribute.
    expect(elementNode(rect.id)!.hasAttribute('transform')).toBe(false);
  });

  it('pre-rotates translate deltas by −θ on a rotated element (rotation: 90)', () => {
    const rect = graph.addElement('rect');
    graph.rotateElement(rect.id, 90);
    graph.addAnimation(rect.id, {
      type: 'translate',
      from: { x: 0, y: 0 },
      to: { x: 100, y: 0 },
      timing: { durationMs: 800, delayMs: 100, repeat: 2, easing: 'linear' },
    });

    // Base transform unchanged: rotate(90 100 80) around the bbox center.
    expect(elementNode(rect.id)!.getAttribute('transform')).toBe('rotate(90 100 80)');

    // Canvas delta (100, 0) pre-rotated by −90°: x' = x·cosθ + y·sinθ,
    // y' = −x·sinθ + y·cosθ (computed in the test, same formula as the code).
    const rad = (90 * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const delta = (x: number, y: number): string => `${x * cos + y * sin} ${-x * sin + y * cos}`;

    const nodes = smilChildren(rect.id);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].getAttribute('type')).toBe('translate');
    expect(nodes[0].getAttribute('from')).toBe(delta(0, 0));
    expect(nodes[0].getAttribute('to')).toBe(delta(100, 0));
    expect(nodes[0].outerHTML).toBe(
      `<animateTransform attributeName="transform" type="translate" from="${delta(0, 0)}" ` +
        `to="${delta(100, 0)}" additive="sum" dur="800ms" begin="100ms" repeatCount="2">` +
        '</animateTransform>',
    );

    // Concrete numbers: (100, 0) → ≈(0, −100): canvas-up for a 90° rotation.
    const [toX, toY] = nodes[0].getAttribute('to')!.split(' ').map(Number);
    expect(toX).toBeCloseTo(0, 10);
    expect(toY).toBeCloseTo(-100, 10);
    expect(delta(0, 0)).toBe('0 0');
  });

  it('renders a rotate animation around the real bbox center with additive="sum"', () => {
    const rect = graph.addElement('rect'); // default geometry → center (100, 80)
    graph.addAnimation(rect.id, {
      type: 'rotate',
      from: 0,
      to: 90,
      timing: { durationMs: 1200, delayMs: 0, repeat: 2, easing: 'ease-out' },
    });

    const nodes = smilChildren(rect.id);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].outerHTML).toBe(
      '<animateTransform attributeName="transform" type="rotate" from="0 100 80" to="90 100 80" ' +
        'additive="sum" dur="1200ms" begin="0ms" repeatCount="2" calcMode="spline" ' +
        'keyTimes="0;1" keySplines="0,0,0.58,1"></animateTransform>',
    );
    expect(nodes[0].hasAttribute('fill')).toBe(false);
  });

  it('rotate anchors at the SAME center the base rotate() attribute uses', () => {
    const rect = graph.addElement('rect');
    graph.rotateElement(rect.id, 45);
    graph.addAnimation(rect.id, {
      type: 'rotate',
      from: 0,
      to: 180,
      timing: { durationMs: 500, delayMs: 0, repeat: 1, easing: 'linear' },
    });

    const node = elementNode(rect.id)!;
    expect(node.getAttribute('transform')).toBe('rotate(45 100 80)');
    const [t] = smilChildren(rect.id);
    expect(t.getAttribute('from')).toBe('0 100 80');
    expect(t.getAttribute('to')).toBe('180 100 80');
    expect(t.getAttribute('additive')).toBe('sum');
  });

  it('rotate with an explicit pivot anchors the animation there; base rotate() keeps the bbox center (T-B1)', () => {
    const rect = graph.addElement('rect'); // default geometry → center (100, 80)
    graph.rotateElement(rect.id, 45);
    graph.addAnimation(rect.id, {
      type: 'rotate',
      from: 0,
      to: 90,
      center: { x: 50, y: 50 }, // top-left corner — NOT the bbox center
      timing: { durationMs: 1200, delayMs: 0, repeat: 2, easing: 'ease-out' },
    });

    const node = elementNode(rect.id)!;
    // The STATIC rotation is untouched: still the bbox center (asymmetry
    // documented in appendSmilAnimations — only the pivot of the animation
    // changed, plan §3 Opción B).
    expect(node.getAttribute('transform')).toBe('rotate(45 100 80)');
    const nodes = smilChildren(rect.id);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].outerHTML).toBe(
      '<animateTransform attributeName="transform" type="rotate" from="0 50 50" to="90 50 50" ' +
        'additive="sum" dur="1200ms" begin="0ms" repeatCount="2" calcMode="spline" ' +
        'keyTimes="0;1" keySplines="0,0,0.58,1"></animateTransform>',
    );
  });

  it('renders a scale animation as EXACTLY THREE animateTransform with identical timing', () => {
    const rect = graph.addElement('rect'); // bbox center (100, 80)
    graph.addAnimation(rect.id, {
      type: 'scale',
      from: { x: 1, y: 1 },
      to: { x: 2, y: 2 },
      timing: { durationMs: 900, delayMs: 0, repeat: 1, easing: 'ease-in' },
    });

    const nodes = smilChildren(rect.id);
    expect(nodes).toHaveLength(3);
    const timing =
      'dur="900ms" begin="0ms" repeatCount="1" calcMode="spline" keyTimes="0;1" keySplines="0.42,0,1,1"';
    expect(nodes.map((n) => n.outerHTML)).toEqual([
      `<animateTransform attributeName="transform" type="translate" from="100 80" to="100 80" additive="sum" ${timing}></animateTransform>`,
      `<animateTransform attributeName="transform" type="scale" from="1 1" to="2 2" additive="sum" ${timing}></animateTransform>`,
      `<animateTransform attributeName="transform" type="translate" from="-100 -80" to="-100 -80" additive="sum" ${timing}></animateTransform>`,
    ]);
    // Constant ±center translates (from === to), scale in the middle.
    expect(nodes[0].getAttribute('from')).toBe(nodes[0].getAttribute('to'));
    expect(nodes[2].getAttribute('from')).toBe(nodes[2].getAttribute('to'));
    expect(nodes[0].getAttribute('type')).toBe('translate');
    expect(nodes[1].getAttribute('type')).toBe('scale');
    expect(nodes[2].getAttribute('type')).toBe('translate');
    // Identical timing attributes on all three.
    for (const attr of ['dur', 'begin', 'repeatCount', 'calcMode', 'keyTimes', 'keySplines']) {
      expect(nodes[1].getAttribute(attr)).toBe(nodes[0].getAttribute(attr));
      expect(nodes[2].getAttribute(attr)).toBe(nodes[0].getAttribute(attr));
    }
  });

  it('getElementBounds returns VISUAL bounds for groups (includes props.x/props.y)', () => {
    const group = graph.addElement('group');
    graph.restyleElement(group.id, { x: 10, y: 20, width: 100, height: 60 });

    const b = getElementBounds(graph.getElement(group.id)!);
    // Visual/document bounds: x/y offsets ARE included.
    expect(b.x).toBe(10);
    expect(b.y).toBe(20);
    expect(b.centerX).toBe(60);
    expect(b.centerY).toBe(50);
  });

  it('anchors a group scale at the children bbox center in LOCAL coords (minus x/y)', () => {
    const group = graph.addElement('group');
    graph.restyleElement(group.id, { x: 10, y: 20, width: 100, height: 60 });
    graph.addAnimation(group.id, {
      type: 'scale',
      from: { x: 1, y: 1 },
      to: { x: 1.5, y: 1.5 },
      timing: { durationMs: 400, delayMs: 0, repeat: 1, easing: 'linear' },
    });

    // Base transform keeps the group's translate.
    expect(elementNode(group.id)!.getAttribute('transform')).toBe('translate(10,20)');

    const nodes = smilChildren(group.id);
    expect(nodes).toHaveLength(3);
    // Visual center (60, 50) minus (x, y) = (10, 20) → local (50, 30).
    expect(nodes[0].getAttribute('from')).toBe('50 30');
    expect(nodes[0].getAttribute('to')).toBe('50 30');
    expect(nodes[1].getAttribute('type')).toBe('scale');
    expect(nodes[1].getAttribute('from')).toBe('1 1');
    expect(nodes[1].getAttribute('to')).toBe('1.5 1.5');
    expect(nodes[2].getAttribute('from')).toBe('-50 -30');
    expect(nodes[2].getAttribute('to')).toBe('-50 -30');
  });

  it('renders a color animation on fill with exact SMIL attrs', () => {
    const rect = graph.addElement('rect');
    graph.addAnimation(rect.id, {
      type: 'color',
      property: 'fill',
      from: '#ff0000',
      to: '#0000ff',
      timing: { durationMs: 500, delayMs: 0, repeat: 'infinite', easing: 'linear' },
    });

    const nodes = smilChildren(rect.id);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].outerHTML).toBe(
      '<animate attributeName="fill" from="#ff0000" to="#0000ff" dur="500ms" begin="0ms" ' +
        'repeatCount="indefinite"></animate>',
    );
    // Base paint stays the document value (animation only drives the SMIL node).
    expect(elementNode(rect.id)!.getAttribute('fill')).toBe('#2563eb');
  });

  it('renders a color animation on stroke (easing → spline attrs)', () => {
    const rect = graph.addElement('rect');
    graph.addAnimation(rect.id, {
      type: 'color',
      property: 'stroke',
      from: '#00ff00',
      to: '#0000ff',
      timing: { durationMs: 300, delayMs: 150, repeat: 4, easing: 'ease' },
    });

    const nodes = smilChildren(rect.id);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].outerHTML).toBe(
      '<animate attributeName="stroke" from="#00ff00" to="#0000ff" dur="300ms" begin="150ms" ' +
        'repeatCount="4" calcMode="spline" keyTimes="0;1" ' +
        'keySplines="0.25,0.1,0.25,1"></animate>',
    );
    expect(elementNode(rect.id)!.getAttribute('stroke')).toBe('#312e81');
    expect(nodes[0].hasAttribute('fill')).toBe(false);
  });

  it('concatenates multiple transform-type animations in list order (none dropped)', () => {
    const rect = graph.addElement('rect');
    graph.addAnimation(rect.id, {
      type: 'translate',
      from: { x: 0, y: 0 },
      to: { x: 10, y: 10 },
      timing: { durationMs: 100, delayMs: 0, repeat: 1, easing: 'linear' },
    });
    graph.addAnimation(rect.id, {
      type: 'scale',
      from: { x: 1, y: 1 },
      to: { x: 2, y: 2 },
      timing: { durationMs: 200, delayMs: 0, repeat: 1, easing: 'linear' },
    });
    graph.addAnimation(rect.id, {
      type: 'rotate',
      from: 0,
      to: 45,
      timing: { durationMs: 300, delayMs: 0, repeat: 1, easing: 'linear' },
    });
    graph.addAnimation(rect.id, {
      type: 'opacity',
      from: 0,
      to: 1,
      timing: { durationMs: 400, delayMs: 0, repeat: 1, easing: 'linear' },
    });

    const nodes = smilChildren(rect.id);
    // translate (1) + scale (3) + rotate (1) + opacity (1), in add order.
    expect(nodes.map((n) => n.getAttribute('type') ?? n.tagName)).toEqual([
      'translate',
      'translate',
      'scale',
      'translate',
      'rotate',
      'animate',
    ]);
  });

  it('an element with only non-transform animations emits no <animateTransform>', () => {
    const rect = graph.addElement('rect');
    graph.addAnimation(rect.id, {
      type: 'opacity',
      from: 0,
      to: 1,
      timing: { durationMs: 250, delayMs: 0, repeat: 1, easing: 'linear' },
    });

    const nodes = smilChildren(rect.id);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].tagName).toBe('animate');
    expect(elementNode(rect.id)!.querySelectorAll('animateTransform')).toHaveLength(0);
  });
});

describe('Preview — combination rule: multiple animations on one element (spec 03, phase-03)', () => {
  let graph: DocumentGraph;
  let container: HTMLElement;
  let preview: Preview;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument({ width: 400, height: 300, title: 'Combination Doc' });
    container = document.createElement('div');
    document.body.appendChild(container);
    preview = new Preview({ container }, graph);
  });

  function elementNode(elementId: string): Element | null {
    return (preview.getElement() as unknown as Element).querySelector(`[data-id="${elementId}"]`);
  }

  /** The element's SMIL children, in document (markup) order. */
  function smilChildren(elementId: string): Element[] {
    const node = elementNode(elementId);
    if (!node) return [];
    return Array.from(node.children).filter(
      (child) => child.tagName === 'animate' || child.tagName === 'animateTransform',
    );
  }

  // Exact expected markup. Default rect: (50,50)-(150,110) → center (100, 80).
  // All animations below use the same timing so only list order differs.
  const T =
    '<animateTransform attributeName="transform" type="translate" from="0 0" to="100 0" ' +
    'additive="sum" dur="1000ms" begin="0ms" repeatCount="1"></animateTransform>';
  const R =
    '<animateTransform attributeName="transform" type="rotate" from="0 100 80" to="90 100 80" ' +
    'additive="sum" dur="1000ms" begin="0ms" repeatCount="1"></animateTransform>';
  const O =
    '<animate attributeName="opacity" from="0" to="1" dur="1000ms" begin="0ms" ' +
    'repeatCount="1"></animate>';
  const S_T_PLUS =
    '<animateTransform attributeName="transform" type="translate" from="100 80" to="100 80" ' +
    'additive="sum" dur="1000ms" begin="0ms" repeatCount="1"></animateTransform>';
  const S_MID =
    '<animateTransform attributeName="transform" type="scale" from="1 1" to="2 2" ' +
    'additive="sum" dur="1000ms" begin="0ms" repeatCount="1"></animateTransform>';
  const S_T_MINUS =
    '<animateTransform attributeName="transform" type="translate" from="-100 -80" to="-100 -80" ' +
    'additive="sum" dur="1000ms" begin="0ms" repeatCount="1"></animateTransform>';

  /** Add drafts in the given order; every one must be accepted. */
  function addAnimations(elementId: string, drafts: AnimationDraft[]): void {
    for (const draft of drafts) {
      expect(graph.addAnimation(elementId, draft)).not.toBeNull();
    }
  }

  it('[translate, rotate] emits translate BEFORE rotate (product T·R → straight line while spinning)', () => {
    const rect = graph.addElement('rect');
    addAnimations(rect.id, [
      {
        type: 'translate',
        from: { x: 0, y: 0 },
        to: { x: 100, y: 0 },
        timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'linear' },
      },
      {
        type: 'rotate',
        from: 0,
        to: 90,
        timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'linear' },
      },
    ]);

    // Exact markup of each node, in child-node (list) order.
    expect(smilChildren(rect.id).map((n) => n.outerHTML)).toEqual([T, R]);
    expect(smilChildren(rect.id)).toHaveLength(2);
  });

  it('[rotate, translate] FLIPS the emitted order — rotate first (product R·T → spiral)', () => {
    const rect = graph.addElement('rect');
    addAnimations(rect.id, [
      {
        type: 'rotate',
        from: 0,
        to: 90,
        timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'linear' },
      },
      {
        type: 'translate',
        from: { x: 0, y: 0 },
        to: { x: 100, y: 0 },
        timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'linear' },
      },
    ]);

    expect(smilChildren(rect.id).map((n) => n.outerHTML)).toEqual([R, T]);
    // The order really flipped (not just both present).
    expect(smilChildren(rect.id)).toHaveLength(2);
  });

  it('[translate, rotate+pivot] keeps list order; the pivot only moves the rotate anchor (T-B1)', () => {
    const rect = graph.addElement('rect');
    addAnimations(rect.id, [
      {
        type: 'translate',
        from: { x: 0, y: 0 },
        to: { x: 100, y: 0 },
        timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'linear' },
      },
      {
        type: 'rotate',
        from: 0,
        to: 90,
        center: { x: 50, y: 50 },
        timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'linear' },
      },
    ]);

    // Exact markup, in list order: translate first (T·R), rotate second
    // with the custom pivot. Only the rotate anchor differs from R above —
    // timing, `additive="sum"` and the emission order are unchanged.
    expect(smilChildren(rect.id).map((n) => n.outerHTML)).toEqual([
      T,
      '<animateTransform attributeName="transform" type="rotate" from="0 50 50" to="90 50 50" ' +
        'additive="sum" dur="1000ms" begin="0ms" repeatCount="1"></animateTransform>',
    ]);
    expect(smilChildren(rect.id)).toHaveLength(2);
  });

  it('[opacity, translate] emits both — independent attributes, no interference', () => {
    const rect = graph.addElement('rect');
    addAnimations(rect.id, [
      {
        type: 'opacity',
        from: 0,
        to: 1,
        timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'linear' },
      },
      {
        type: 'translate',
        from: { x: 0, y: 0 },
        to: { x: 100, y: 0 },
        timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'linear' },
      },
    ]);

    const nodes = smilChildren(rect.id);
    expect(nodes.map((n) => n.outerHTML)).toEqual([O, T]);
    // One <animate> on a non-transform attribute, one <animateTransform>.
    expect(nodes.filter((n) => n.tagName === 'animate')).toHaveLength(1);
    expect(nodes.filter((n) => n.tagName === 'animateTransform')).toHaveLength(1);
    expect(nodes[0].getAttribute('attributeName')).toBe('opacity');
    expect(nodes[1].getAttribute('attributeName')).toBe('transform');
  });

  it('a scale + translate list keeps the scale 3-node chain contiguous in its list slot', () => {
    const rect = graph.addElement('rect');
    addAnimations(rect.id, [
      {
        type: 'translate',
        from: { x: 0, y: 0 },
        to: { x: 100, y: 0 },
        timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'linear' },
      },
      {
        type: 'scale',
        from: { x: 1, y: 1 },
        to: { x: 2, y: 2 },
        timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'linear' },
      },
    ]);

    // 1 translate slot + the scale chain as ONE contiguous slot of 3 nodes.
    expect(smilChildren(rect.id).map((n) => n.outerHTML)).toEqual([T, S_T_PLUS, S_MID, S_T_MINUS]);
    expect(smilChildren(rect.id)).toHaveLength(4);
    // No other node slipped inside the chain (contiguity is exact).
    expect(smilChildren(rect.id)[1].outerHTML).toBe(S_T_PLUS);
  });
});

describe('Preview — playback toolbar (spec 03, phase-03)', () => {
  let graph: DocumentGraph;
  let container: HTMLElement;
  let preview: Preview;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument({ width: 400, height: 300, title: 'Toolbar Doc' });
    container = document.createElement('div');
    document.body.appendChild(container);
    preview = new Preview({ container }, graph);
  });

  it('has a toolbar with exactly 3 buttons, prepended above the <svg>', () => {
    const toolbar = container.querySelector('[data-testid="preview-toolbar"]');
    expect(toolbar).not.toBeNull();
    expect(container.firstElementChild).toBe(toolbar);
    expect(toolbar!.nextElementSibling).toBe(preview.getElement());

    const buttons = toolbar!.querySelectorAll('button');
    expect(buttons).toHaveLength(3);
    expect(Array.from(buttons).map((b) => b.textContent)).toEqual([
      '▶ Reproducir',
      '■ Detener',
      '↺ Reiniciar',
    ]);
  });

  it('clicking each button does not throw in jsdom (SMIL APIs missing)', () => {
    const buttons = container.querySelectorAll('button');
    expect(buttons).toHaveLength(3);
    for (const btn of Array.from(buttons)) {
      expect(() => btn.click()).not.toThrow();
    }
  });

  it('wires play → unpause, stop → pause, restart → setCurrentTime(0) + unpause', () => {
    // jsdom lacks the SMIL DOM APIs; stub them on the svg instance to prove
    // the toolbar handlers call them when available.
    const svg = preview.getElement() as unknown as SVGSVGElement;
    const calls: string[] = [];
    svg.pauseAnimations = () => {
      calls.push('pause');
    };
    svg.unpauseAnimations = () => {
      calls.push('unpause');
    };
    svg.setCurrentTime = (seconds: number) => {
      calls.push(`setTime:${seconds}`);
    };

    const [playBtn, stopBtn, restartBtn] = Array.from(container.querySelectorAll('button'));

    playBtn.click();
    expect(calls).toEqual(['unpause']);

    stopBtn.click();
    expect(calls).toEqual(['unpause', 'pause']);

    // Restart while paused: rewind, then resume.
    restartBtn.click();
    expect(calls).toEqual(['unpause', 'pause', 'setTime:0', 'unpause']);

    // Restart while playing: rewind only (no pause state to resume from).
    restartBtn.click();
    expect(calls).toEqual(['unpause', 'pause', 'setTime:0', 'unpause', 'setTime:0']);
  });
});

describe('Preview — «Ida y vuelta» (alternate) SMIL — plan/animation-improvements.md T-A2', () => {
  let graph: DocumentGraph;
  let container: HTMLElement;
  let preview: Preview;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument({ width: 400, height: 300, title: 'Alternate Doc' });
    container = document.createElement('div');
    document.body.appendChild(container);
    preview = new Preview({ container }, graph);
  });

  function elementNode(elementId: string): Element | null {
    return (preview.getElement() as unknown as Element).querySelector(`[data-id="${elementId}"]`);
  }

  /** The element's SMIL children, in document (markup) order. */
  function smilChildren(elementId: string): Element[] {
    const node = elementNode(elementId);
    if (!node) return [];
    return Array.from(node.children).filter(
      (child) => child.tagName === 'animate' || child.tagName === 'animateTransform',
    );
  }

  const TYPES: AnimationType[] = ['opacity', 'color', 'translate', 'rotate', 'scale'];

  /**
   * One draft per animation type. Default rect → bbox center (100, 80).
   * `durationMs: 2000` is the FULL cycle (1s out + 1s back) per the human
   * decision of 2026-12-12 (plan § "Semántica de duración").
   */
  function draftFor(
    type: AnimationType,
    easing: AnimationEasing,
    alternate: boolean,
  ): AnimationDraft {
    const timing: AnimationTiming = {
      durationMs: 2000,
      delayMs: 0,
      repeat: 'infinite',
      easing,
      ...(alternate ? { alternate: true } : {}),
    };
    switch (type) {
      case 'opacity':
        return { type: 'opacity', from: 0.2, to: 1, timing };
      case 'color':
        return { type: 'color', property: 'fill', from: '#ff0000', to: '#0000ff', timing };
      case 'translate':
        return { type: 'translate', from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, timing };
      case 'rotate':
        return { type: 'rotate', from: 0, to: 180, timing };
      case 'scale':
        return { type: 'scale', from: { x: 1, y: 1 }, to: { x: 2, y: 2 }, timing };
    }
  }

  /** The 3-point `values="A;B;A"` list expected per type (center 100,80). */
  const EXPECTED_VALUES: Record<AnimationType, string> = {
    opacity: '0.2;1;0.2',
    color: '#ff0000;#0000ff;#ff0000',
    translate: '0 0;100 0;0 0',
    rotate: '0 100 80;180 100 80;0 100 80',
    scale: '1 1;2 2;1 1', // the middle node of the 3-node chain
  };

  it.each(TYPES)(
    'alternate + linear: %s emits values="A;B;A" with keyTimes="0;0.5;1" and no from/to',
    (type) => {
      const rect = graph.addElement('rect');
      expect(graph.addAnimation(rect.id, draftFor(type, 'linear', true))).not.toBeNull();

      const nodes = smilChildren(rect.id);
      const target = type === 'scale' ? nodes[1] : nodes[0];
      expect(target).toBeDefined();
      // 3-point values list instead of the from/to pair.
      expect(target.hasAttribute('from')).toBe(false);
      expect(target.hasAttribute('to')).toBe(false);
      expect(target.getAttribute('values')).toBe(EXPECTED_VALUES[type]);
      // Half-cycle split: out 0→0.5, back 0.5→1 (durationMs = FULL cycle).
      expect(target.getAttribute('keyTimes')).toBe('0;0.5;1');
      // linear → SMIL default pacing, no spline attrs.
      expect(target.hasAttribute('calcMode')).toBe(false);
      expect(target.hasAttribute('keySplines')).toBe(false);
      // Timing semantics unchanged: dur is the whole cycle.
      expect(target.getAttribute('dur')).toBe('2000ms');
      expect(target.getAttribute('begin')).toBe('0ms');
      expect(target.getAttribute('repeatCount')).toBe('indefinite');
      expect(target.hasAttribute('fill')).toBe(false);
    },
  );

  it.each(TYPES)(
    'alternate + spline: %s emits calcMode="spline" with the SAME keySpline on both segments',
    (type) => {
      const rect = graph.addElement('rect');
      expect(graph.addAnimation(rect.id, draftFor(type, 'ease-in-out', true))).not.toBeNull();

      const nodes = smilChildren(rect.id);
      const target = type === 'scale' ? nodes[1] : nodes[0];
      expect(target).toBeDefined();
      expect(target.hasAttribute('from')).toBe(false);
      expect(target.hasAttribute('to')).toBe(false);
      expect(target.getAttribute('values')).toBe(EXPECTED_VALUES[type]);
      expect(target.getAttribute('calcMode')).toBe('spline');
      expect(target.getAttribute('keyTimes')).toBe('0;0.5;1');
      // Two segments (out + back), each with the easing's spline.
      expect(target.getAttribute('keySplines')).toBe('0.42,0,0.58,1;0.42,0,0.58,1');
      expect(target.getAttribute('dur')).toBe('2000ms');
      expect(target.getAttribute('repeatCount')).toBe('indefinite');
    },
  );

  it('the columpio case: rotate 0→180 alternate/infinite renders ONE node with exact markup', () => {
    const rect = graph.addElement('rect'); // center (100, 80)
    graph.addAnimation(rect.id, draftFor('rotate', 'linear', true));

    const nodes = smilChildren(rect.id);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].outerHTML).toBe(
      '<animateTransform attributeName="transform" type="rotate" ' +
        'values="0 100 80;180 100 80;0 100 80" additive="sum" dur="2000ms" begin="0ms" ' +
        'repeatCount="indefinite" keyTimes="0;0.5;1"></animateTransform>',
    );
    // Single node: the two-node `begin`-stagger hack (§2.2) is never emitted.
    expect(elementNode(rect.id)!.querySelectorAll('animateTransform')).toHaveLength(1);
  });

  it('opacity alternate + spline renders exact markup (values + duplicated keySplines)', () => {
    const rect = graph.addElement('rect');
    graph.addAnimation(rect.id, draftFor('opacity', 'ease-in-out', true));

    const nodes = smilChildren(rect.id);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].outerHTML).toBe(
      '<animate attributeName="opacity" values="0.2;1;0.2" dur="2000ms" begin="0ms" ' +
        'repeatCount="indefinite" calcMode="spline" keyTimes="0;0.5;1" ' +
        'keySplines="0.42,0,0.58,1;0.42,0,0.58,1"></animate>',
    );
  });

  it('a scale chain keeps its 3 nodes identical in timing with alternate (values on each)', () => {
    const rect = graph.addElement('rect'); // bbox center (100, 80)
    graph.addAnimation(rect.id, draftFor('scale', 'ease-in-out', true));

    const nodes = smilChildren(rect.id);
    expect(nodes).toHaveLength(3);
    const timing =
      'dur="2000ms" begin="0ms" repeatCount="indefinite" calcMode="spline" ' +
      'keyTimes="0;0.5;1" keySplines="0.42,0,0.58,1;0.42,0,0.58,1"';
    expect(nodes.map((n) => n.outerHTML)).toEqual([
      `<animateTransform attributeName="transform" type="translate" values="100 80;100 80;100 80" additive="sum" ${timing}></animateTransform>`,
      `<animateTransform attributeName="transform" type="scale" values="1 1;2 2;1 1" additive="sum" ${timing}></animateTransform>`,
      `<animateTransform attributeName="transform" type="translate" values="-100 -80;-100 -80;-100 -80" additive="sum" ${timing}></animateTransform>`,
    ]);
    // Identical timing attributes across the whole chain (including keyTimes).
    for (const attr of ['dur', 'begin', 'repeatCount', 'calcMode', 'keyTimes', 'keySplines']) {
      expect(nodes[1].getAttribute(attr)).toBe(nodes[0].getAttribute(attr));
      expect(nodes[2].getAttribute(attr)).toBe(nodes[0].getAttribute(attr));
    }
  });

  it('without alternate the same drafts keep the from/to shape and keyTimes="0;1" (no regression)', () => {
    for (const type of TYPES) {
      const rect = graph.addElement('rect');
      expect(graph.addAnimation(rect.id, draftFor(type, 'linear', false))).not.toBeNull();
      const nodes = smilChildren(rect.id);
      const target = type === 'scale' ? nodes[1] : nodes[0];
      expect(target.hasAttribute('values')).toBe(false);
      expect(target.hasAttribute('from')).toBe(true);
      expect(target.hasAttribute('to')).toBe(true);
      expect(target.hasAttribute('keyTimes')).toBe(false); // linear → no timing extras
      graph.removeElement(rect.id);
    }
  });
});

describe('Preview — ticket 052 D2: a group renders as <g>', () => {
  let graph: DocumentGraph;
  let preview: Preview;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    const container = document.createElement('div');
    document.body.appendChild(container);
    preview = new Preview({ container }, graph);
  });

  it('the group node has tagName "g" (not the unknown <group>)', () => {
    const group = graph.addElement('group');
    const svg = preview.getElement() as unknown as Element;
    const node = svg.querySelector(`[data-id="${group.id}"]`);
    expect(node).not.toBeNull();
    expect(node!.tagName).toBe('g');
  });
});
