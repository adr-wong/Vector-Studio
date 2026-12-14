/**
 * src/host/ui/export.test.ts — SVG export serialization (spec 02: Export).
 */

import { describe, it, expect } from 'vitest';
import { SvgExporter, serializeDocumentToSvg } from './export.js';
import { DocumentGraph } from '../scene-graph/graph.js';
import { getElementBounds } from '../scene-graph/transform.js';
import { createElement } from '../../shared/elements.js';
import type {
  AnimationDraft,
  AnimationEasing,
  AnimationTiming,
  AnimationType,
  Document,
} from '../../shared/model.js';

describe('SvgExporter', () => {
  it('serializes a document with one rect to standalone SVG', () => {
    const g = new DocumentGraph();
    g.createDocument({ width: 200, height: 150, title: 'My Doc' });
    const el = g.addElement('rect');
    g.setElementPosition(el.id, 10, 10);
    g.restyleElement(el.id, { fill: '#ff0000', opacity: 0.8 });

    const exporter = new SvgExporter(g);
    const svg = exporter.serialize();

    expect(svg).toContain('<svg');
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('width="200" height="150"');
    expect(svg).toContain('viewBox="0 0 200 150"');
    expect(svg).toContain('<title>My Doc</title>');
    expect(svg).toContain('id="');
    expect(svg).toContain('fill="#ff0000"');
    expect(svg).toContain('opacity="0.8"');
    expect(svg).toContain('x="10" y="10"');
    expect(svg).toContain('</svg>');
  });

  it('excludes reference images by default', () => {
    const g = new DocumentGraph();
    g.createDocument();
    // Add a reference image directly to the document.
    const doc = g.getDocument();
    doc.referenceImages.push({
      id: 'ref1',
      src: 'data:image/png;base64,abc',
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      opacity: 0.5,
      visible: true,
      locked: false,
      zIndex: 0,
    });

    const exporter = new SvgExporter(g);
    const svg = exporter.serialize();
    expect(svg).not.toContain('ref1');
    expect(svg).not.toContain('data:image/png');
  });

  it('includes reference images only when opted in', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const doc = g.getDocument();
    doc.referenceImages.push({
      id: 'ref1',
      src: 'data:image/png;base64,abc',
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      opacity: 0.5,
      visible: true,
      locked: false,
      zIndex: 0,
    });

    const exporter = new SvgExporter(g);
    const svg = exporter.serialize({ includeReferenceImages: true });
    expect(svg).toContain('<image');
    expect(svg).toContain('data:image/png');
    expect(svg).toContain('opacity="0.5"');
  });

  it('excludes hidden reference images even when includeReferenceImages is true', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const doc = g.getDocument();
    doc.referenceImages.push({
      id: 'ref-hidden',
      src: 'data:image/png;base64,hidden',
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      opacity: 0.5,
      visible: false,
      locked: false,
      zIndex: 0,
    });

    const exporter = new SvgExporter(g);
    const svg = exporter.serialize({ includeReferenceImages: true });
    expect(svg).not.toContain('ref-hidden');
    expect(svg).not.toContain('data:image/png');
    expect(svg).not.toContain('<image');
  });

  it('excludes all reference images by default when multiple are present', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const doc = g.getDocument();
    doc.referenceImages.push(
      {
        id: 'ref-a',
        src: 'data:image/png;base64,aaaa',
        x: 0,
        y: 0,
        width: 50,
        height: 50,
        opacity: 1,
        visible: true,
        locked: false,
        zIndex: 0,
      },
      {
        id: 'ref-b',
        src: 'data:image/jpeg;base64,bbbb',
        x: 10,
        y: 10,
        width: 60,
        height: 60,
        opacity: 0.7,
        visible: true,
        locked: false,
        zIndex: 1,
      },
      {
        id: 'ref-c',
        src: 'data:image/png;base64,cccc',
        x: 20,
        y: 20,
        width: 70,
        height: 70,
        opacity: 0.3,
        visible: true,
        locked: false,
        zIndex: 2,
      },
    );
    const rect = g.addElement('rect');

    const exporter = new SvgExporter(g);
    const svg = exporter.serialize();
    expect(svg).toContain(`id="${rect.id}"`);
    expect(svg).not.toContain('<image');
    expect(svg).not.toContain('data:image');
    for (const id of ['ref-a', 'ref-b', 'ref-c']) {
      expect(svg).not.toContain(id);
    }
  });

  it('download returns the SVG string and creates a blob URL', () => {
    globalThis.URL.createObjectURL = () => 'blob:mock-url';
    globalThis.URL.revokeObjectURL = () => undefined;

    const g = new DocumentGraph();
    g.createDocument({ title: 'Export Test' });
    g.addElement('rect');

    const exporter = new SvgExporter(g);
    const svg = exporter.download({ filename: 'test.svg' });

    expect(typeof svg).toBe('string');
    expect(svg).toContain('<svg');
  });

  it('sanitizes filename', () => {
    globalThis.URL.createObjectURL = () => 'blob:mock-url';
    globalThis.URL.revokeObjectURL = () => undefined;

    const g = new DocumentGraph();
    g.createDocument({ title: 'My Strange/Name!.svg' });
    const exporter = new SvgExporter(g);
    const svg = exporter.download({ filename: undefined as unknown as string });
    expect(typeof svg).toBe('string');
  });
});

/* ------------------------------------------------------------------ */
/* SMIL animations (phase-03: opacity end-to-end first)                */
/* ------------------------------------------------------------------ */

function opacityDraft(timing: AnimationTiming): AnimationDraft {
  return { type: 'opacity', from: 0.2, to: 1, timing };
}

function elementLine(svg: string, elementId: string): string {
  return svg.split('\n').find((line) => line.includes(`id="${elementId}"`)) ?? '';
}

describe('SvgExporter — SMIL opacity animations', () => {
  it('emits the exact <animate> element for an opacity animation', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const el = g.addElement('rect');
    expect(
      g.addAnimation(
        el.id,
        opacityDraft({ durationMs: 1000, delayMs: 500, repeat: 3, easing: 'linear' }),
      ),
    ).not.toBeNull();

    const svg = new SvgExporter(g).serialize();
    expect(svg).toContain(
      '<animate attributeName="opacity" from="0.2" to="1" dur="1000ms" begin="500ms" repeatCount="3"/>',
    );
    // Animated host element switches to the non-self-closing form.
    expect(elementLine(svg, el.id)).toMatch(/<\/rect>$/);
  });

  it('emits repeatCount="indefinite" for an infinite repeat', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const el = g.addElement('rect');
    expect(
      g.addAnimation(
        el.id,
        opacityDraft({ durationMs: 800, delayMs: 0, repeat: 'infinite', easing: 'linear' }),
      ),
    ).not.toBeNull();

    const svg = new SvgExporter(g).serialize();
    expect(svg).toContain('repeatCount="indefinite"');
  });

  it('emits spline keySplines for ease-in-out and omits them for linear', () => {
    const g1 = new DocumentGraph();
    g1.createDocument();
    const eased = g1.addElement('rect');
    expect(
      g1.addAnimation(
        eased.id,
        opacityDraft({ durationMs: 600, delayMs: 0, repeat: 1, easing: 'ease-in-out' }),
      ),
    ).not.toBeNull();
    expect(new SvgExporter(g1).serialize()).toContain(
      'calcMode="spline" keyTimes="0;1" keySplines="0.42,0,0.58,1"',
    );

    const g2 = new DocumentGraph();
    g2.createDocument();
    const linear = g2.addElement('rect');
    expect(
      g2.addAnimation(
        linear.id,
        opacityDraft({ durationMs: 600, delayMs: 0, repeat: 1, easing: 'linear' }),
      ),
    ).not.toBeNull();
    const linearSvg = new SvgExporter(g2).serialize();
    expect(linearSvg).not.toContain('calcMode=');
    expect(linearSvg).not.toContain('keySplines');
  });

  it('keeps the element base state attributes alongside <animate> and emits no fill', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const el = g.addElement('rect');
    g.restyleElement(el.id, { opacity: 1 });
    expect(
      g.addAnimation(
        el.id,
        opacityDraft({ durationMs: 500, delayMs: 100, repeat: 2, easing: 'ease' }),
      ),
    ).not.toBeNull();

    const svg = new SvgExporter(g).serialize();
    const line = elementLine(svg, el.id);
    expect(line).toContain('opacity="1"');
    expect(line).toContain(
      '<animate attributeName="opacity" from="0.2" to="1" dur="500ms" begin="100ms" repeatCount="2" calcMode="spline" keyTimes="0;1" keySplines="0.25,0.1,0.25,1"/>',
    );
    // No SMIL `fill` attribute on the animate element (base state must show
    // once the animation ends or is disabled).
    expect(svg).not.toMatch(/<animate[^>]*\sfill="/);
  });

  it('serializes elements without animations (self-closing rect byte-identically; text with a single closer — corrected format)', () => {
    const g = new DocumentGraph();
    g.createDocument({ width: 200, height: 150, title: 'My Doc' });
    const rect = g.addElement('rect');
    g.setElementPosition(rect.id, 10, 10);
    g.restyleElement(rect.id, { fill: '#ff0000', opacity: 0.8 });
    const text = g.addElement('text');
    g.restyleElement(text.id, { content: 'Hi & <bye>' });

    const svg = new SvgExporter(g).serialize();
    expect(svg).toContain(
      `<rect id="${rect.id}" fill="#ff0000" stroke="#312e81" stroke-width="2" opacity="0.8" x="10" y="10" width="100" height="60"/>`,
    );
    expect(svg).toContain(
      `<text id="${text.id}" fill="#000000" stroke="none" stroke-width="1" opacity="1" x="50" y="50" font-family="sans-serif" font-size="24">Hi &amp; &lt;bye&gt;</text>`,
    );
    expect(svg).not.toContain('<animate');
  });

  it('emits fill/stroke/stroke-width/opacity on <text> (ticket 049)', () => {
    const g = new DocumentGraph();
    g.createDocument({ width: 200, height: 150, title: 'Text Style' });
    const text = g.addElement('text');
    g.restyleElement(text.id, {
      content: 'Styled',
      fill: '#ff00ff',
      stroke: '#00ff00',
      'stroke-width': 3,
      opacity: 0.4,
      'stroke-linejoin': 'round',
      'stroke-linecap': 'square',
    });

    const line = elementLine(new SvgExporter(g).serialize(), text.id);
    expect(line).toContain('fill="#ff00ff"');
    expect(line).toContain('stroke="#00ff00"');
    expect(line).toContain('stroke-width="3"');
    expect(line).toContain('opacity="0.4"');
    expect(line).toContain('stroke-linejoin="round"');
    expect(line).toContain('stroke-linecap="square"');
    // Still well-formed XML with the content intact.
    const doc = new DOMParser().parseFromString(new SvgExporter(g).serialize(), 'image/svg+xml');
    expect(doc.getElementsByTagName('parsererror').length).toBe(0);
    expect(doc.getElementsByTagName('text')[0]?.textContent).toBe('Styled');
  });

  it('exports a legacy document whose elements have no animations field', () => {
    const now = Date.now();
    const legacy: Document = {
      id: 'doc_legacy',
      width: 400,
      height: 300,
      elements: [createElement('rect', 'legacy-rect')],
      referenceImages: [],
      metadata: { title: 'Legacy', created: now, modified: now },
    };
    const g = new DocumentGraph(legacy);
    expect('animations' in g.getElement('legacy-rect')!).toBe(false);

    const svg = new SvgExporter(g).serialize();
    expect(svg).toContain('<rect id="legacy-rect"');
    expect(svg).toContain('</svg>');
    expect(svg).not.toContain('<animate');
  });

  it('places animate children inside a non-self-closing <text> after its content', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const text = g.addElement('text');
    g.restyleElement(text.id, { content: 'Hi' });
    expect(
      g.addAnimation(
        text.id,
        opacityDraft({ durationMs: 1000, delayMs: 0, repeat: 1, easing: 'linear' }),
      ),
    ).not.toBeNull();

    const svg = new SvgExporter(g).serialize();
    const line = elementLine(svg, text.id);
    expect(line).toContain('>Hi<animate attributeName="opacity"');
    expect(line.endsWith('</text>')).toBe(true);
    expect(line).not.toContain('</text></text>');
  });

  it('concatenates multiple animations in list order inside the host tag', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const el = g.addElement('rect');
    expect(
      g.addAnimation(el.id, {
        type: 'translate',
        from: { x: 0, y: 0 },
        to: { x: 10, y: 10 },
        timing: { durationMs: 400, delayMs: 0, repeat: 1, easing: 'linear' },
      }),
    ).not.toBeNull();
    expect(
      g.addAnimation(el.id, {
        type: 'rotate',
        from: 0,
        to: 45,
        timing: { durationMs: 400, delayMs: 0, repeat: 1, easing: 'linear' },
      }),
    ).not.toBeNull();

    const line = elementLine(new SvgExporter(g).serialize(), el.id);
    const translateAt = line.indexOf('type="translate"');
    const rotateAt = line.indexOf('type="rotate"');
    expect(translateAt).toBeGreaterThan(-1);
    expect(rotateAt).toBeGreaterThan(translateAt);
    expect(line).toMatch(/<\/rect>$/);
  });
});

/* ------------------------------------------------------------------ */
/* SMIL animations — all five types end-to-end                          */
/* ------------------------------------------------------------------ */

function timing(overrides: Partial<AnimationTiming> = {}): AnimationTiming {
  return { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'linear', ...overrides };
}

describe('SvgExporter — SMIL translate animations', () => {
  it('emits a single additive translate <animateTransform> (non-rotated element)', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const el = g.addElement('rect');
    g.setElementPosition(el.id, 10, 10);
    expect(
      g.addAnimation(el.id, {
        type: 'translate',
        from: { x: 0, y: 0 },
        to: { x: 100, y: 0 },
        timing: timing({ durationMs: 2000, delayMs: 100, repeat: 2 }),
      }),
    ).not.toBeNull();

    const svg = new SvgExporter(g).serialize();
    expect(svg).toContain(
      '<animateTransform attributeName="transform" type="translate" from="0 0" to="100 0" additive="sum" dur="2000ms" begin="100ms" repeatCount="2"/>',
    );
    // Animated host switches to the non-self-closing form.
    expect(elementLine(svg, el.id)).toMatch(/<\/rect>$/);
  });

  it('pre-rotates translate deltas by -rotation (rotation: 90)', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const el = g.addElement('rect');
    g.setElementPosition(el.id, 10, 10);
    g.restyleElement(el.id, { rotation: 90 });
    expect(
      g.addAnimation(el.id, {
        type: 'translate',
        from: { x: 100, y: 0 },
        to: { x: 0, y: 100 },
        timing: timing({ durationMs: 600 }),
      }),
    ).not.toBeNull();

    const svg = new SvgExporter(g).serialize();
    const line = elementLine(svg, el.id);
    // Base rotation about the bbox center (60, 40) — deltas are pre-rotated by -90°.
    expect(line).toContain('transform="rotate(90 60 40)"');

    const rad = (90 * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rotated = (x: number, y: number): string => `${x * cos + y * sin} ${-x * sin + y * cos}`;
    expect(line).toContain(
      `type="translate" from="${rotated(100, 0)}" to="${rotated(0, 100)}" additive="sum"`,
    );
    // Proof the deltas really changed: -90° maps (100, 0) → (≈0, -100)
    // and (0, 100) → (100, ≈0).
    expect(rotated(100, 0)).not.toBe('100 0');
    const [fromX, fromY] = rotated(100, 0).split(' ').map(Number);
    expect(fromX).toBeCloseTo(0, 10);
    expect(fromY).toBeCloseTo(-100, 10);
    const [toX, toY] = rotated(0, 100).split(' ').map(Number);
    expect(toX).toBeCloseTo(100, 10);
    expect(toY).toBeCloseTo(0, 10);
  });
});

describe('SvgExporter — SMIL rotate animations', () => {
  it('emits a rotate <animateTransform> about the real bbox center', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const el = g.addElement('rect');
    g.setElementPosition(el.id, 10, 10); // bounds (10,10)-(110,70) → center (60,40)
    expect(
      g.addAnimation(el.id, {
        type: 'rotate',
        from: 0,
        to: 90,
        timing: timing({ durationMs: 1200, delayMs: 300, repeat: 4, easing: 'ease-in' }),
      }),
    ).not.toBeNull();

    const svg = new SvgExporter(g).serialize();
    expect(svg).toContain(
      '<animateTransform attributeName="transform" type="rotate" from="0 60 40" to="90 60 40" additive="sum" dur="1200ms" begin="300ms" repeatCount="4" calcMode="spline" keyTimes="0;1" keySplines="0.42,0,1,1"/>',
    );
    expect(elementLine(svg, el.id)).toMatch(/<\/rect>$/);
  });

  it('emits the explicit rotation pivot in from/to; without it the markup stays byte-identical (T-B1)', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const el = g.addElement('rect');
    g.setElementPosition(el.id, 10, 10); // bounds (10,10)-(110,70) → center (60,40)
    g.restyleElement(el.id, { rotation: 45 }); // static rotation stays at the bbox center
    expect(
      g.addAnimation(el.id, {
        type: 'rotate',
        from: 0,
        to: 90,
        center: { x: 10, y: 10 }, // top-left corner — NOT the bbox center
        timing: timing({ durationMs: 1200, delayMs: 300, repeat: 4, easing: 'ease-in' }),
      }),
    ).not.toBeNull();

    const svg = new SvgExporter(g).serialize();
    // Static transform untouched (documented asymmetry, plan §3 Opción B).
    expect(svg).toContain('transform="rotate(45 60 40)"');
    expect(svg).toContain(
      '<animateTransform attributeName="transform" type="rotate" from="0 10 10" to="90 10 10" additive="sum" dur="1200ms" begin="300ms" repeatCount="4" calcMode="spline" keyTimes="0;1" keySplines="0.42,0,1,1"/>',
    );
    // The bbox-center anchor of the test above must NOT leak in.
    expect(svg).not.toContain('from="0 60 40"');
  });
});

describe('SvgExporter — SMIL scale animations', () => {
  it('emits exactly three animateTransform children in order (T(+c), S, T(-c)) with identical timing', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const el = g.addElement('rect');
    g.setElementPosition(el.id, 10, 10); // center (60,40)
    expect(
      g.addAnimation(el.id, {
        type: 'scale',
        from: { x: 1, y: 1 },
        to: { x: 2, y: 2 },
        timing: timing({ durationMs: 500, delayMs: 100, repeat: 3, easing: 'ease-out' }),
      }),
    ).not.toBeNull();

    const line = elementLine(new SvgExporter(g).serialize(), el.id);
    const shared =
      ' dur="500ms" begin="100ms" repeatCount="3" calcMode="spline" keyTimes="0;1" keySplines="0,0,0.58,1"';
    const first = `<animateTransform attributeName="transform" type="translate" from="60 40" to="60 40" additive="sum"${shared}/>`;
    const second = `<animateTransform attributeName="transform" type="scale" from="1 1" to="2 2" additive="sum"${shared}/>`;
    const third = `<animateTransform attributeName="transform" type="translate" from="-60 -40" to="-60 -40" additive="sum"${shared}/>`;

    expect((line.match(/<animateTransform/g) ?? []).length).toBe(3);
    const atFirst = line.indexOf(first);
    const atSecond = line.indexOf(second);
    const atThird = line.indexOf(third);
    expect(atFirst).toBeGreaterThan(-1);
    expect(atSecond).toBe(atFirst + first.length);
    expect(atThird).toBe(atSecond + second.length);
    expect(line.endsWith(`${third}</rect>`)).toBe(true);
  });

  it('anchors a group scale at the children bbox center in local coords (excluding props.x/props.y)', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const a = g.addElement('rect');
    g.setElementPosition(a.id, 10, 10); // (10,10)-(110,70)
    const b = g.addElement('rect');
    g.setElementPosition(b.id, 110, 70); // (110,70)-(210,130)
    const groupId = g.groupElements([a.id, b.id]);
    expect(groupId).toBeDefined();
    const group = g.getElement(groupId!);

    // getElementBounds reports VISUAL bounds: it includes the group's own
    // translate (props.x = 10, props.y = 10) → center (110, 70).
    const visual = getElementBounds(group);
    expect(visual.centerX).toBe(110);
    expect(visual.centerY).toBe(70);

    expect(
      g.addAnimation(group.id, {
        type: 'scale',
        from: { x: 1, y: 1 },
        to: { x: 2, y: 2 },
        timing: timing({ durationMs: 800 }),
      }),
    ).not.toBeNull();

    const line = elementLine(new SvgExporter(g).serialize(), group.id);
    // Local anchor = visual center - (props.x, props.y) = (100, 60).
    expect(line).toContain(
      '<animateTransform attributeName="transform" type="translate" from="100 60" to="100 60" additive="sum" dur="800ms" begin="0ms" repeatCount="1"/>',
    );
    expect(line).toContain(
      '<animateTransform attributeName="transform" type="translate" from="-100 -60" to="-100 -60" additive="sum" dur="800ms" begin="0ms" repeatCount="1"/>',
    );
  });
});

describe('SvgExporter — SMIL color animations', () => {
  it('emits an <animate> targeting the fill attribute', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const el = g.addElement('rect');
    expect(
      g.addAnimation(el.id, {
        type: 'color',
        property: 'fill',
        from: '#ff0000',
        to: '#00ff00',
        timing: timing({ durationMs: 700, delayMs: 50 }),
      }),
    ).not.toBeNull();

    const svg = new SvgExporter(g).serialize();
    expect(svg).toContain(
      '<animate attributeName="fill" from="#ff0000" to="#00ff00" dur="700ms" begin="50ms" repeatCount="1"/>',
    );
    expect(svg).not.toMatch(/<animate[^>]*\sfill="/);
  });

  it('emits an <animate> targeting the stroke attribute', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const el = g.addElement('rect');
    expect(
      g.addAnimation(el.id, {
        type: 'color',
        property: 'stroke',
        from: '#000000',
        to: '#0000ff',
        timing: timing({ durationMs: 900, repeat: 'infinite', easing: 'ease-in-out' }),
      }),
    ).not.toBeNull();

    const svg = new SvgExporter(g).serialize();
    expect(svg).toContain(
      '<animate attributeName="stroke" from="#000000" to="#0000ff" dur="900ms" begin="0ms" repeatCount="indefinite" calcMode="spline" keyTimes="0;1" keySplines="0.42,0,0.58,1"/>',
    );
  });
});

/* ------------------------------------------------------------------ */
/* Combination rule — multiple animations on one element                */
/* ------------------------------------------------------------------ */

describe('SvgExporter — combination rule: multiple animations on one element', () => {
  // Exact expected SMIL substrings. Default rect: (50,50)-(150,110) → center (100,80).
  // Every animation below uses the same timing (timing() default), so the only
  // thing that differs between cases is the LIST ORDER of the elements.
  const T =
    '<animateTransform attributeName="transform" type="translate" from="0 0" to="100 0"' +
    ' additive="sum" dur="1000ms" begin="0ms" repeatCount="1"/>';
  const R =
    '<animateTransform attributeName="transform" type="rotate" from="0 100 80" to="90 100 80"' +
    ' additive="sum" dur="1000ms" begin="0ms" repeatCount="1"/>';
  const O =
    '<animate attributeName="opacity" from="0" to="1" dur="1000ms" begin="0ms" repeatCount="1"/>';
  // The scale recipe's fixed 3-node chain: T(+c), S, T(−c) — ONE list slot.
  const CHAIN = [
    '<animateTransform attributeName="transform" type="translate" from="100 80" to="100 80"' +
      ' additive="sum" dur="1000ms" begin="0ms" repeatCount="1"/>',
    '<animateTransform attributeName="transform" type="scale" from="1 1" to="2 2"' +
      ' additive="sum" dur="1000ms" begin="0ms" repeatCount="1"/>',
    '<animateTransform attributeName="transform" type="translate" from="-100 -80" to="-100 -80"' +
      ' additive="sum" dur="1000ms" begin="0ms" repeatCount="1"/>',
  ];

  /** Add drafts in list order; every one must be accepted. */
  function addAll(g: DocumentGraph, elementId: string, drafts: AnimationDraft[]): void {
    for (const draft of drafts) {
      expect(g.addAnimation(elementId, draft)).not.toBeNull();
    }
  }

  function translateDraft(): AnimationDraft {
    return {
      type: 'translate',
      from: { x: 0, y: 0 },
      to: { x: 100, y: 0 },
      timing: timing(),
    };
  }

  function rotateDraft(): AnimationDraft {
    return { type: 'rotate', from: 0, to: 90, timing: timing() };
  }

  it('[translate, rotate] emits the translate node BEFORE the rotate node (product T·R)', () => {
    const g = new DocumentGraph();
    g.createDocument({ width: 400, height: 300, title: 'Combination Doc' });
    const el = g.addElement('rect');
    addAll(g, el.id, [translateDraft(), rotateDraft()]);

    const line = elementLine(new SvgExporter(g).serialize(), el.id);
    // Substring order: the whole translate node precedes the whole rotate node.
    expect(line).toContain(T + R);
    expect(line).not.toContain(R + T);
    expect((line.match(/<animateTransform/g) ?? []).length).toBe(2);
  });

  it('[rotate, translate] FLIPS the emission order — rotate first (product R·T)', () => {
    const g = new DocumentGraph();
    g.createDocument({ width: 400, height: 300, title: 'Combination Doc' });
    const el = g.addElement('rect');
    addAll(g, el.id, [rotateDraft(), translateDraft()]);

    const line = elementLine(new SvgExporter(g).serialize(), el.id);
    expect(line).toContain(R + T);
    expect(line).not.toContain(T + R);
    expect((line.match(/<animateTransform/g) ?? []).length).toBe(2);
  });

  it('[translate, rotate+pivot] keeps list order; the pivot only moves the rotate anchor (T-B1)', () => {
    const g = new DocumentGraph();
    g.createDocument({ width: 400, height: 300, title: 'Combination Doc' });
    const el = g.addElement('rect');
    addAll(g, el.id, [
      translateDraft(),
      { type: 'rotate', from: 0, to: 90, center: { x: 50, y: 50 }, timing: timing() },
    ]);

    const line = elementLine(new SvgExporter(g).serialize(), el.id);
    // Same node as R but anchored at the pivot: timing, `additive="sum"`
    // and the emission order are unchanged (T first, then the rotate).
    const RPIVOT =
      '<animateTransform attributeName="transform" type="rotate" from="0 50 50" to="90 50 50" additive="sum" dur="1000ms" begin="0ms" repeatCount="1"/>';
    expect(line).toContain(T + RPIVOT);
    expect(line).not.toContain(RPIVOT + T);
    expect((line.match(/<animateTransform/g) ?? []).length).toBe(2);
  });

  it('[opacity, translate] emits both — independent attributes, no interference', () => {
    const g = new DocumentGraph();
    g.createDocument({ width: 400, height: 300, title: 'Combination Doc' });
    const el = g.addElement('rect');
    addAll(g, el.id, [{ type: 'opacity', from: 0, to: 1, timing: timing() }, translateDraft()]);

    const line = elementLine(new SvgExporter(g).serialize(), el.id);
    // A non-transform <animate> and a transform <animateTransform>, both present.
    expect(line).toContain(O + T);
    expect(line).toContain('attributeName="opacity"');
    expect(line).toContain('type="translate"');
    // No rotate/scale leaked in.
    expect(line).not.toContain('type="rotate"');
    expect(line).not.toContain('type="scale"');
  });

  it('a scale + translate list keeps the scale 3-node chain contiguous in its list slot', () => {
    const g = new DocumentGraph();
    g.createDocument({ width: 400, height: 300, title: 'Combination Doc' });
    const el = g.addElement('rect');
    addAll(g, el.id, [
      translateDraft(),
      { type: 'scale', from: { x: 1, y: 1 }, to: { x: 2, y: 2 }, timing: timing() },
    ]);

    const line = elementLine(new SvgExporter(g).serialize(), el.id);
    // translate slot first, then the chain as ONE unbroken slot of three nodes.
    expect(line).toContain(T + CHAIN.join(''));
    expect((line.match(/<animateTransform/g) ?? []).length).toBe(4);
    // Nothing sits between the three chain nodes.
    expect(line.indexOf(CHAIN[1])).toBe(line.indexOf(CHAIN[0]) + CHAIN[0].length);
    expect(line.indexOf(CHAIN[2])).toBe(line.indexOf(CHAIN[1]) + CHAIN[1].length);
  });
});

/* ------------------------------------------------------------------ */
/* Phase 3 sample-export verification — well-formedness regression      */
/* ------------------------------------------------------------------ */

/**
 * Build the Phase 3 verification document: all five animation types plus
 * both transform-combination orders, serialized by the real SvgExporter.
 * The text element locks the historical `</text></text>` closer bug.
 *
 * Node budget: 3 `<animate>` (opacity fade, colour fill, text fade) and
 * 10 `<animateTransform>` (plain translate 1 + rotated translate 1 +
 * rotate 1 + scale chain 3 + [translate, rotate] 2 + [rotate, translate] 2).
 */
function buildPhase3SampleGraph(): DocumentGraph {
  const g = new DocumentGraph();
  g.createDocument({ width: 400, height: 400, title: 'Phase 3 Sample' });

  const accept = (id: string, draft: AnimationDraft): void => {
    expect(g.addAnimation(id, draft)).not.toBeNull();
  };

  // 1. Opacity fade — infinite repeat, ease-in-out.
  const fade = g.addElement('rect', 'fade');
  g.setElementPosition(fade.id, 20, 20);
  accept(fade.id, {
    type: 'opacity',
    from: 0.2,
    to: 1,
    timing: timing({ durationMs: 1200, repeat: 'infinite', easing: 'ease-in-out' }),
  });

  // 2. Colour fill transition — finite repeat 3.
  const colorFill = g.addElement('rect', 'color-fill');
  g.setElementPosition(colorFill.id, 150, 20);
  g.restyleElement(colorFill.id, { fill: '#ff6600' });
  accept(colorFill.id, {
    type: 'color',
    property: 'fill',
    from: '#ff6600',
    to: '#3366ff',
    timing: timing({ durationMs: 800, delayMs: 100, repeat: 3 }),
  });

  // 3. Translate on a non-rotated rect (plain canvas delta).
  const plain = g.addElement('rect', 'translate-plain');
  g.setElementPosition(plain.id, 20, 110);
  accept(plain.id, {
    type: 'translate',
    from: { x: 0, y: 0 },
    to: { x: 60, y: 0 },
    timing: timing({ durationMs: 1500, repeat: 2, easing: 'ease' }),
  });

  // 4. Translate on a ROTATED element (rotation 90 → R(−θ) compensation;
  //    the scientific-notation deltas this produces are expected).
  const rotated = g.addElement('rect', 'translate-rotated');
  g.setElementPosition(rotated.id, 150, 110);
  g.restyleElement(rotated.id, { rotation: 90 });
  accept(rotated.id, {
    type: 'translate',
    from: { x: 40, y: 0 },
    to: { x: 0, y: 40 },
    timing: timing({ durationMs: 1500, delayMs: 200, repeat: 2 }),
  });

  // 5. Rotate around the bbox center.
  const spin = g.addElement('rect', 'spin');
  g.setElementPosition(spin.id, 280, 110);
  accept(spin.id, {
    type: 'rotate',
    from: 0,
    to: 360,
    timing: timing({ durationMs: 2400, repeat: 'infinite', easing: 'ease-in-out' }),
  });

  // 6. Scale via the fixed 3-node chain (T(+c), S, T(−c)).
  const scale = g.addElement('rect', 'scale-up');
  g.setElementPosition(scale.id, 20, 200);
  accept(scale.id, {
    type: 'scale',
    from: { x: 1, y: 1 },
    to: { x: 2, y: 2 },
    timing: timing({ durationMs: 600, repeat: 3, easing: 'ease-out' }),
  });

  // 7. [translate, rotate] — combination list order A.
  const comboA = g.addElement('rect', 'combo-tr');
  g.setElementPosition(comboA.id, 150, 200);
  accept(comboA.id, {
    type: 'translate',
    from: { x: 0, y: 0 },
    to: { x: 40, y: 40 },
    timing: timing({ durationMs: 700, repeat: 2 }),
  });
  accept(comboA.id, {
    type: 'rotate',
    from: 0,
    to: 90,
    timing: timing({ durationMs: 700, repeat: 2 }),
  });

  // 8. [rotate, translate] — combination list order B (the spiral case).
  const comboB = g.addElement('rect', 'combo-rt');
  g.setElementPosition(comboB.id, 280, 200);
  accept(comboB.id, {
    type: 'rotate',
    from: 0,
    to: -90,
    timing: timing({ durationMs: 700, repeat: 2 }),
  });
  accept(comboB.id, {
    type: 'translate',
    from: { x: 0, y: 0 },
    to: { x: -40, y: 40 },
    timing: timing({ durationMs: 700, repeat: 2 }),
  });

  // 9. Text element — animated, to lock the single `</text>` closer fix.
  const label = g.addElement('text', 'label');
  g.setElementPosition(label.id, 20, 320);
  g.restyleElement(label.id, { content: 'Phase 3 sample' });
  accept(label.id, {
    type: 'opacity',
    from: 0.4,
    to: 1,
    timing: timing({ durationMs: 900, repeat: 'infinite', easing: 'ease-in-out' }),
  });

  return g;
}

describe('SvgExporter — Phase 3 sample export (well-formed SMIL document)', () => {
  it('serializes every animation type as well-formed XML with exact node counts', () => {
    const svg = new SvgExporter(buildPhase3SampleGraph()).serialize();

    // Well-formed XML: jsdom's XML parser reports failures as <parsererror>.
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(doc.getElementsByTagName('parsererror').length).toBe(0);

    // Exact node counts: 3 <animate> and 10 <animateTransform>.
    expect(doc.getElementsByTagName('animate').length).toBe(3);
    expect(doc.getElementsByTagName('animateTransform').length).toBe(10);
    // String-level counts agree (a `<animate ` match never crosses into
    // `<animateTransform`, and the tag lookups never cross-match either).
    expect((svg.match(/<animate /g) ?? []).length).toBe(3);
    expect((svg.match(/<animateTransform/g) ?? []).length).toBe(10);

    // All five animation types are represented.
    const attributeNames = Array.from(doc.getElementsByTagName('animate')).map((n) =>
      n.getAttribute('attributeName'),
    );
    expect(attributeNames.filter((a) => a === 'opacity').length).toBe(2); // fade + text
    expect(attributeNames.filter((a) => a === 'fill').length).toBe(1); // colour transition
    const transformTypes = Array.from(doc.getElementsByTagName('animateTransform')).map((n) =>
      n.getAttribute('type'),
    );
    expect(transformTypes.filter((t) => t === 'translate').length).toBe(6); // plain, rotated, chain×2, combo×2
    expect(transformTypes.filter((t) => t === 'rotate').length).toBe(3); // spin + both combos
    expect(transformTypes.filter((t) => t === 'scale').length).toBe(1); // 3-node chain

    // 8 sample rects + the exporter's background rect; exactly one text.
    expect(doc.getElementsByTagName('rect').length).toBe(9);
    expect(doc.getElementsByTagName('text').length).toBe(1);
  });

  it('keeps combination list order A (translate→rotate) vs B (rotate→translate) and R(−θ) deltas', () => {
    const svg = new SvgExporter(buildPhase3SampleGraph()).serialize();
    expect(
      new DOMParser().parseFromString(svg, 'image/svg+xml').getElementsByTagName('parsererror')
        .length,
    ).toBe(0);

    // List order A: translate node emitted before the rotate node.
    const a = elementLine(svg, 'combo-tr');
    expect(a.indexOf('type="translate"')).toBeLessThan(a.indexOf('type="rotate"'));

    // List order B (spiral): rotate node emitted before the translate node.
    const b = elementLine(svg, 'combo-rt');
    expect(b.indexOf('type="rotate"')).toBeLessThan(b.indexOf('type="translate"'));

    // Rotated host: base rotation attribute + deltas pre-rotated by −90°
    // (scientific notation in the deltas is expected and valid).
    const r = elementLine(svg, 'translate-rotated');
    expect(r).toContain('transform="rotate(90 ');
    const from = /type="translate" from="([^"]+)"/.exec(r)?.[1] ?? '';
    expect(from).toMatch(/e-/);
    const [fromX, fromY] = from.split(' ').map(Number);
    expect(fromX).toBeCloseTo(0, 10); // 40·cos(90°)
    expect(fromY).toBeCloseTo(-40, 10); // −40·sin(90°)
  });

  it('emits a single </text> closer around content + animate children', () => {
    const svg = new SvgExporter(buildPhase3SampleGraph()).serialize();
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(doc.getElementsByTagName('parsererror').length).toBe(0);

    const line = elementLine(svg, 'label');
    expect(line).toContain('>Phase 3 sample<animate');
    expect(line.endsWith('</text>')).toBe(true);
    expect(line).not.toContain('</text></text>');
    expect(svg.match(/<\/text>/g) ?? []).toHaveLength(1);

    // Parsed text content survives round-trip.
    const text = doc.getElementsByTagName('text')[0];
    expect(text.textContent).toBe('Phase 3 sample');
  });
});

/* ------------------------------------------------------------------ */
/* Phase 4 — serializeDocumentToSvg (pure, graph-free serializer)      */
/* ------------------------------------------------------------------ */

describe('serializeDocumentToSvg (Phase 4)', () => {
  /** A few elements in non-trivial z order, mirroring the fixtures above. */
  function buildGraph(): DocumentGraph {
    const g = new DocumentGraph();
    g.createDocument({ width: 200, height: 150, title: 'Pure Doc' });
    const rect = g.addElement('rect');
    g.setElementPosition(rect.id, 10, 10);
    g.restyleElement(rect.id, { fill: '#ff0000', opacity: 0.8 });
    const text = g.addElement('text');
    g.restyleElement(text.id, { content: 'Pure & <safe>' });
    const ellipse = g.addElement('ellipse');
    g.restyleElement(ellipse.id, { opacity: 0.4 });
    return g;
  }

  it('SvgExporter.serialize() delegates: output is byte-identical to serializeDocumentToSvg(doc)', () => {
    const g = buildGraph();

    expect(new SvgExporter(g).serialize()).toBe(serializeDocumentToSvg(g.getDocument()));
    expect(new SvgExporter(g).serialize({ includeReferenceImages: true })).toBe(
      serializeDocumentToSvg(g.getDocument(), { includeReferenceImages: true }),
    );
  });

  it('viewBox override changes only the viewBox; width/height stay doc.width/doc.height', () => {
    const g = buildGraph();
    const doc = g.getDocument();

    const overridden = serializeDocumentToSvg(doc, { viewBox: '10 20 100 50' });
    expect(overridden).toContain('viewBox="10 20 100 50"');
    expect(overridden).toContain('width="200" height="150" viewBox="10 20 100 50"');

    const fallback = serializeDocumentToSvg(doc);
    expect(fallback).toContain('width="200" height="150" viewBox="0 0 200 150"');
  });

  it('includeReferenceImages behaves as before on the pure function', () => {
    const g = buildGraph();
    const doc = g.getDocument();
    doc.referenceImages.push({
      id: 'ref1',
      src: 'data:image/png;base64,abc',
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      opacity: 0.5,
      visible: true,
      locked: false,
      zIndex: 0,
    });

    const withoutRefs = serializeDocumentToSvg(doc);
    expect(withoutRefs).not.toContain('<image');
    expect(withoutRefs).not.toContain('data:image/png');

    const withRefs = serializeDocumentToSvg(doc, { includeReferenceImages: true });
    expect(withRefs).toContain('<image');
    expect(withRefs).toContain('data:image/png');
    expect(withRefs).toContain('opacity="0.5"');
    // The class path agrees with the pure function on the same option.
    expect(new SvgExporter(g).serialize({ includeReferenceImages: true })).toBe(withRefs);
  });
});

/* ------------------------------------------------------------------ */
/* Phase 5 T1 — serializer options: includeAnimations + background      */
/* ------------------------------------------------------------------ */

describe('serializeDocumentToSvg (Phase 5 T1 options)', () => {
  /** One animated rect + one animated text: both SMIL host forms. */
  function buildAnimatedGraph(): DocumentGraph {
    const g = new DocumentGraph();
    g.createDocument({ width: 200, height: 150, title: 'T1 Doc' });
    const rect = g.addElement('rect', 'anim-rect');
    g.setElementPosition(rect.id, 10, 10);
    expect(
      g.addAnimation(
        rect.id,
        opacityDraft({ durationMs: 1000, delayMs: 0, repeat: 1, easing: 'linear' }),
      ),
    ).not.toBeNull();
    const text = g.addElement('text', 'anim-text');
    g.restyleElement(text.id, { content: 'Hi' });
    expect(
      g.addAnimation(
        text.id,
        opacityDraft({ durationMs: 500, delayMs: 100, repeat: 2, easing: 'ease' }),
      ),
    ).not.toBeNull();
    return g;
  }

  it('includeAnimations: false omits every SMIL child (static base state)', () => {
    const g = buildAnimatedGraph();
    const svg = serializeDocumentToSvg(g.getDocument(), { includeAnimations: false });

    expect(svg).not.toContain('<animate');
    expect(svg).not.toContain('<animateTransform');
    // Hosts revert to their animation-free byte form: self-closing rect with
    // its base-state attributes and a single-closer text.
    expect(elementLine(svg, 'anim-rect')).toMatch(/\/>$/);
    expect(elementLine(svg, 'anim-rect')).toContain('opacity="1"');
    const textLine = elementLine(svg, 'anim-text');
    expect(textLine.endsWith('</text>')).toBe(true);
    expect(svg.match(/<\/text>/g) ?? []).toHaveLength(1);
    // Still well-formed XML.
    expect(
      new DOMParser().parseFromString(svg, 'image/svg+xml').getElementsByTagName('parsererror')
        .length,
    ).toBe(0);
  });

  it('includeAnimations: true (or omitted) keeps the SMIL children', () => {
    const g = buildAnimatedGraph();
    const doc = g.getDocument();
    const omitted = serializeDocumentToSvg(doc);
    const explicit = serializeDocumentToSvg(doc, { includeAnimations: true });

    for (const svg of [omitted, explicit]) {
      expect(svg).toContain('<animate attributeName="opacity"');
      expect(svg).toContain('</rect>'); // animated host is non-self-closing
      expect((svg.match(/<animate/g) ?? []).length).toBe(2); // rect + text fade
    }
    expect(explicit).toBe(omitted);
  });

  it("background: 'none' omits the background rect (alpha survives)", () => {
    const g = buildAnimatedGraph();
    const svg = serializeDocumentToSvg(g.getDocument(), { background: 'none' });

    expect(svg).not.toContain('fill="#ffffff"');
    expect(svg).not.toContain('<rect x="0" y="0"');
    // Only the document's own rect element remains — no exporter background.
    const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(parsed.getElementsByTagName('parsererror').length).toBe(0);
    expect(parsed.getElementsByTagName('rect').length).toBe(1);
    // Document content is otherwise unchanged.
    expect(svg).toContain('<title>T1 Doc</title>');
    expect(svg).toContain('</svg>');
  });

  it("background: '#ff0000' paints the background rect with that fill", () => {
    const g = buildAnimatedGraph();
    const svg = serializeDocumentToSvg(g.getDocument(), { background: '#ff0000' });

    expect(svg).toContain('<rect x="0" y="0" width="200" height="150" fill="#ff0000"/>');
    expect(svg).not.toContain('fill="#ffffff"');
    const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(parsed.getElementsByTagName('parsererror').length).toBe(0);
    expect(parsed.getElementsByTagName('rect').length).toBe(2); // background + element
  });

  it('raster static input {includeAnimations:false, background:none} is static and alpha-safe', () => {
    const g = buildAnimatedGraph();
    const svg = serializeDocumentToSvg(g.getDocument(), {
      includeAnimations: false,
      background: 'none',
    });

    expect(svg).not.toContain('<animate');
    expect(svg).not.toContain('fill="#ffffff"');
    expect(svg).not.toContain('<rect x="0" y="0"');
    expect(svg).toContain('</svg>');
  });

  it('defaults are no-ops: explicit default options equal the no-options output byte-for-byte', () => {
    const g = buildAnimatedGraph();
    const baseline = serializeDocumentToSvg(g.getDocument());

    expect(serializeDocumentToSvg(g.getDocument(), {})).toBe(baseline);
    expect(
      serializeDocumentToSvg(g.getDocument(), { includeAnimations: true, background: '#ffffff' }),
    ).toBe(baseline);
    expect(new SvgExporter(g).serialize()).toBe(baseline);
    // The historical white background line stays part of the byte-locked default.
    expect(baseline).toContain('<rect x="0" y="0" width="200" height="150" fill="#ffffff"/>');
  });
});

/* ------------------------------------------------------------------ */
/* «Ida y vuelta» (alternate) SMIL — plan/animation-improvements.md T-A3 */
/* ------------------------------------------------------------------ */

describe('SvgExporter — «Ida y vuelta» (alternate) SMIL — plan/animation-improvements.md T-A3', () => {
  const TYPES: AnimationType[] = ['opacity', 'color', 'translate', 'rotate', 'scale'];

  /**
   * One draft per animation type. Default rect → bbox center (100, 80).
   * `durationMs: 2000` is the FULL cycle (1s out + 1s back) per the human
   * decision of 2026-12-12 (plan § "Semántica de duración").
   * `alternate: undefined` omits the field (legacy docs); `false` is explicit.
   */
  function draftFor(
    type: AnimationType,
    easing: AnimationEasing,
    alternate?: boolean,
  ): AnimationDraft {
    const timing: AnimationTiming = {
      durationMs: 2000,
      delayMs: 0,
      repeat: 'infinite',
      easing,
      ...(alternate === undefined ? {} : { alternate }),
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

  /** Serialize one animation; return the host element's markup line. */
  function lineFor(type: AnimationType, easing: AnimationEasing, alternate?: boolean): string {
    const g = new DocumentGraph();
    g.createDocument({ width: 400, height: 300, title: 'Alternate Doc' });
    const el = g.addElement('rect');
    expect(g.addAnimation(el.id, draftFor(type, easing, alternate))).not.toBeNull();
    return elementLine(new SvgExporter(g).serialize(), el.id);
  }

  /** The line's SMIL nodes, in markup order (all self-closing `<animate…/>`). */
  function smilNodes(line: string): string[] {
    return line.match(/<animate(?:Transform)?\b[^>]*\/>/g) ?? [];
  }

  /** The 3-point `values="A;B;A"` list expected per type (center 100, 80). */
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
      const nodes = smilNodes(lineFor(type, 'linear', true));
      const target = type === 'scale' ? nodes[1] : nodes[0];
      expect(target).toBeDefined();
      // 3-point values list instead of the from/to pair.
      expect(target).not.toContain(' from="');
      expect(target).not.toContain(' to="');
      expect(target).toContain(`values="${EXPECTED_VALUES[type]}"`);
      // Half-cycle split: out 0→0.5, back 0.5→1 (durationMs = FULL cycle).
      expect(target).toContain('keyTimes="0;0.5;1"');
      // linear → SMIL default pacing, no spline attrs.
      expect(target).not.toContain('calcMode=');
      expect(target).not.toContain('keySplines=');
      // Timing semantics unchanged: dur is the whole cycle.
      expect(target).toContain('dur="2000ms"');
      expect(target).toContain('begin="0ms"');
      expect(target).toContain('repeatCount="indefinite"');
      expect(target).not.toMatch(/\sfill="/); // no SMIL `fill` (base state rule)
    },
  );

  it.each(TYPES)(
    'alternate + spline: %s emits calcMode="spline" with the SAME keySpline on both segments',
    (type) => {
      const nodes = smilNodes(lineFor(type, 'ease-in-out', true));
      const target = type === 'scale' ? nodes[1] : nodes[0];
      expect(target).toBeDefined();
      expect(target).not.toContain(' from="');
      expect(target).not.toContain(' to="');
      expect(target).toContain(`values="${EXPECTED_VALUES[type]}"`);
      expect(target).toContain('calcMode="spline"');
      expect(target).toContain('keyTimes="0;0.5;1"');
      // Two segments (out + back), each with the easing's spline.
      expect(target).toContain('keySplines="0.42,0,0.58,1;0.42,0,0.58,1"');
      expect(target).toContain('dur="2000ms"');
      expect(target).toContain('repeatCount="indefinite"');
    },
  );

  it('the columpio case: rotate 0→180 alternate/infinite exports ONE node with exact markup', () => {
    const nodes = smilNodes(lineFor('rotate', 'linear', true));
    expect(nodes).toHaveLength(1);
    // Byte-identical markup: a single node — the two-node `begin`-stagger
    // hack (plan §2.2) is never emitted.
    expect(nodes[0]).toBe(
      '<animateTransform attributeName="transform" type="rotate" ' +
        'values="0 100 80;180 100 80;0 100 80" additive="sum" dur="2000ms" begin="0ms" ' +
        'repeatCount="indefinite" keyTimes="0;0.5;1"/>',
    );
  });

  it('opacity alternate + spline renders exact markup (values + duplicated keySplines)', () => {
    const nodes = smilNodes(lineFor('opacity', 'ease-in-out', true));
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toBe(
      '<animate attributeName="opacity" values="0.2;1;0.2" dur="2000ms" begin="0ms" ' +
        'repeatCount="indefinite" calcMode="spline" keyTimes="0;0.5;1" ' +
        'keySplines="0.42,0,0.58,1;0.42,0,0.58,1"/>',
    );
  });

  it('a scale chain keeps its 3 nodes identical in timing with alternate (values on each)', () => {
    const nodes = smilNodes(lineFor('scale', 'ease-in-out', true));
    expect(nodes).toHaveLength(3);
    // The SAME timing block (incl. duplicated keySplines) on every node.
    const timing =
      ' dur="2000ms" begin="0ms" repeatCount="indefinite" calcMode="spline" ' +
      'keyTimes="0;0.5;1" keySplines="0.42,0,0.58,1;0.42,0,0.58,1"';
    expect(nodes).toEqual([
      `<animateTransform attributeName="transform" type="translate" values="100 80;100 80;100 80" additive="sum"${timing}/>`,
      `<animateTransform attributeName="transform" type="scale" values="1 1;2 2;1 1" additive="sum"${timing}/>`,
      `<animateTransform attributeName="transform" type="translate" values="-100 -80;-100 -80;-100 -80" additive="sum"${timing}/>`,
    ]);
  });

  /** Easing per type for the historical (non-alternate) baseline. */
  const PLAIN_EASING: Record<AnimationType, AnimationEasing> = {
    opacity: 'linear',
    color: 'ease-in-out',
    translate: 'linear',
    rotate: 'linear',
    scale: 'ease-out',
  };

  /**
   * Exact historical markup per type (`from`/`to` shape, `keyTimes="0;1"`) —
   * the exporter's output with `alternate` absent must stay byte-identical.
   */
  const EXPECTED_PLAIN: Record<AnimationType, string[]> = {
    opacity: [
      '<animate attributeName="opacity" from="0.2" to="1" dur="2000ms" begin="0ms" repeatCount="indefinite"/>',
    ],
    color: [
      '<animate attributeName="fill" from="#ff0000" to="#0000ff" dur="2000ms" begin="0ms" repeatCount="indefinite" calcMode="spline" keyTimes="0;1" keySplines="0.42,0,0.58,1"/>',
    ],
    translate: [
      '<animateTransform attributeName="transform" type="translate" from="0 0" to="100 0" additive="sum" dur="2000ms" begin="0ms" repeatCount="indefinite"/>',
    ],
    rotate: [
      '<animateTransform attributeName="transform" type="rotate" from="0 100 80" to="180 100 80" additive="sum" dur="2000ms" begin="0ms" repeatCount="indefinite"/>',
    ],
    scale: [
      '<animateTransform attributeName="transform" type="translate" from="100 80" to="100 80" additive="sum" dur="2000ms" begin="0ms" repeatCount="indefinite" calcMode="spline" keyTimes="0;1" keySplines="0,0,0.58,1"/>',
      '<animateTransform attributeName="transform" type="scale" from="1 1" to="2 2" additive="sum" dur="2000ms" begin="0ms" repeatCount="indefinite" calcMode="spline" keyTimes="0;1" keySplines="0,0,0.58,1"/>',
      '<animateTransform attributeName="transform" type="translate" from="-100 -80" to="-100 -80" additive="sum" dur="2000ms" begin="0ms" repeatCount="indefinite" calcMode="spline" keyTimes="0;1" keySplines="0,0,0.58,1"/>',
    ],
  };

  it.each(TYPES)(
    'without «Ida y vuelta» (%s): exported markup is byte-identical (absent or false)',
    (type) => {
      for (const alternate of [undefined, false]) {
        const nodes = smilNodes(lineFor(type, PLAIN_EASING[type], alternate));
        expect(nodes).toEqual(EXPECTED_PLAIN[type]);
        expect(nodes.join('')).not.toContain('values=');
      }
    },
  );
});

describe('SvgExporter — ticket 052 D3: a rotated group exports ONE transform attribute', () => {
  it('the <g> tag has a single transform and the SVG parses as XML (no duplicate attribute)', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const a = g.addElement('rect');
    g.setElementPosition(a.id, 10, 10);
    const b = g.addElement('rect');
    g.setElementPosition(b.id, 110, 10);
    const groupId = g.groupElements([a.id, b.id])!;
    expect(g.rotateElement(groupId, 45)).toBe(true);

    const svg = new SvgExporter(g).serialize();
    const line = elementLine(svg, groupId);

    expect(line).toContain('<g ');
    // The empty <g> only needs the translate — the rotation is baked into
    // the children, and a second `transform` would be an XML duplicate.
    expect(line).toContain('transform="translate(10,10)"');
    expect(line.match(/\btransform="/g)).toHaveLength(1);

    const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(parsed.getElementsByTagName('parsererror').length).toBe(0);
  });
});
