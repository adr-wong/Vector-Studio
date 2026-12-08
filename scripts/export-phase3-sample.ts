/**
 * scripts/export-phase3-sample.ts — Phase 3 sample-export verification case.
 *
 * Builds a 400×400 document covering every SMIL animation type through the
 * REAL exporter (`SvgExporter.serialize` — never `download()`, which needs a
 * DOM) and writes the resulting SVG to /tmp/opencode/phase3-sample.svg for
 * external-browser validation (spec 03 exit criterion: "Exported sample
 * animations validated in an external browser").
 *
 * Coverage (9 elements):
 *   1. opacity fade — infinite repeat, ease-in-out        → 1 <animate>
 *   2. colour fill transition — finite repeat 3           → 1 <animate>
 *   3. translate on a non-rotated rect (canvas delta)     → 1 <animateTransform>
 *   4. translate on a ROTATED element (rotation 90, R(−θ) compensation —
 *      the scientific-notation deltas are expected/valid) → 1 <animateTransform>
 *   5. rotate around center                              → 1 <animateTransform>
 *   6. scale via the 3-node chain (T(+c), S, T(−c))      → 3 <animateTransform>
 *   7. [translate, rotate] combination (list order A)    → 2 <animateTransform>
 *   8. [rotate, translate] combination (list order B — the spiral case)
 *                                                        → 2 <animateTransform>
 *   9. text element (locks the `</text>` single-closer fix)
 *                                                        → 1 <animate>
 *
 * Totals: 9 elements, 3 <animate>, 10 <animateTransform> (13 animation nodes).
 *
 * Run from the repo root:  npx vite-node scripts/export-phase3-sample.ts
 * No DOM is required: only `serialize()` is called.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { DocumentGraph } from '../src/host/scene-graph/graph.js';
import { SvgExporter } from '../src/host/ui/export.js';
import type { AnimationDraft, AnimationTiming } from '../src/shared/model.js';

const OUTPUT_DIR = '/tmp/opencode';
const OUTPUT_PATH = `${OUTPUT_DIR}/phase3-sample.svg`;

/** Shared timing defaults; every draft overrides what it needs. */
function timing(overrides: Partial<AnimationTiming> = {}): AnimationTiming {
  return { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'linear', ...overrides };
}

/** Append an animation, failing loudly if the graph rejects the draft. */
function accept(g: DocumentGraph, elementId: string, draft: AnimationDraft): void {
  if (g.addAnimation(elementId, draft) === null) {
    throw new Error(`addAnimation rejected draft (type=${draft.type}) on element "${elementId}"`);
  }
}

function buildSampleGraph(): DocumentGraph {
  const g = new DocumentGraph();
  g.createDocument({ width: 400, height: 400, title: 'Phase 3 Sample' });

  // 1. Opacity fade — infinite repeat, ease-in-out.
  const fade = g.addElement('rect', 'fade');
  g.setElementPosition(fade.id, 20, 20);
  accept(g, fade.id, {
    type: 'opacity',
    from: 0.2,
    to: 1,
    timing: timing({ durationMs: 1200, repeat: 'infinite', easing: 'ease-in-out' }),
  });

  // 2. Colour fill transition — finite repeat 3.
  const colorFill = g.addElement('rect', 'color-fill');
  g.setElementPosition(colorFill.id, 150, 20);
  g.restyleElement(colorFill.id, { fill: '#ff6600' });
  accept(g, colorFill.id, {
    type: 'color',
    property: 'fill',
    from: '#ff6600',
    to: '#3366ff',
    timing: timing({ durationMs: 800, delayMs: 100, repeat: 3 }),
  });

  // 3. Translate on a non-rotated rect (plain canvas delta).
  const plain = g.addElement('rect', 'translate-plain');
  g.setElementPosition(plain.id, 20, 110);
  accept(g, plain.id, {
    type: 'translate',
    from: { x: 0, y: 0 },
    to: { x: 60, y: 0 },
    timing: timing({ durationMs: 1500, repeat: 2, easing: 'ease' }),
  });

  // 4. Translate on a ROTATED element (rotation 90 → R(−θ) compensation;
  //    the scientific-notation deltas this produces are expected and valid).
  const rotated = g.addElement('rect', 'translate-rotated');
  g.setElementPosition(rotated.id, 150, 110);
  g.restyleElement(rotated.id, { rotation: 90 });
  accept(g, rotated.id, {
    type: 'translate',
    from: { x: 40, y: 0 },
    to: { x: 0, y: 40 },
    timing: timing({ durationMs: 1500, delayMs: 200, repeat: 2 }),
  });

  // 5. Rotate around the bbox center.
  const spin = g.addElement('rect', 'spin');
  g.setElementPosition(spin.id, 280, 110);
  accept(g, spin.id, {
    type: 'rotate',
    from: 0,
    to: 360,
    timing: timing({ durationMs: 2400, repeat: 'infinite', easing: 'ease-in-out' }),
  });

  // 6. Scale via the fixed 3-node chain (T(+c), S, T(−c)).
  const scale = g.addElement('rect', 'scale-up');
  g.setElementPosition(scale.id, 20, 200);
  accept(g, scale.id, {
    type: 'scale',
    from: { x: 1, y: 1 },
    to: { x: 2, y: 2 },
    timing: timing({ durationMs: 600, repeat: 3, easing: 'ease-out' }),
  });

  // 7. [translate, rotate] combination — list order A.
  const comboA = g.addElement('rect', 'combo-tr');
  g.setElementPosition(comboA.id, 150, 200);
  accept(g, comboA.id, {
    type: 'translate',
    from: { x: 0, y: 0 },
    to: { x: 40, y: 40 },
    timing: timing({ durationMs: 700, repeat: 2 }),
  });
  accept(g, comboA.id, {
    type: 'rotate',
    from: 0,
    to: 90,
    timing: timing({ durationMs: 700, repeat: 2 }),
  });

  // 8. [rotate, translate] combination — list order B (the spiral case).
  const comboB = g.addElement('rect', 'combo-rt');
  g.setElementPosition(comboB.id, 280, 200);
  accept(g, comboB.id, {
    type: 'rotate',
    from: 0,
    to: -90,
    timing: timing({ durationMs: 700, repeat: 2 }),
  });
  accept(g, comboB.id, {
    type: 'translate',
    from: { x: 0, y: 0 },
    to: { x: -40, y: 40 },
    timing: timing({ durationMs: 700, repeat: 2 }),
  });

  // 9. Text element — animated, to exercise the single `</text>` closer.
  const label = g.addElement('text', 'label');
  g.setElementPosition(label.id, 20, 320);
  g.restyleElement(label.id, { content: 'Phase 3 sample' });
  accept(g, label.id, {
    type: 'opacity',
    from: 0.4,
    to: 1,
    timing: timing({ durationMs: 900, repeat: 'infinite', easing: 'ease-in-out' }),
  });

  return g;
}

function main(): void {
  const graph = buildSampleGraph();
  const svg = new SvgExporter(graph).serialize();

  const animateCount = (svg.match(/<animate /g) ?? []).length;
  const animateTransformCount = (svg.match(/<animateTransform/g) ?? []).length;

  mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(OUTPUT_PATH, svg, 'utf8');

  console.log(`Sample written to: ${OUTPUT_PATH}`);
  console.log(`Elements: ${graph.getDocument().elements.length}`);
  console.log(`<animate> nodes: ${animateCount}`);
  console.log(`<animateTransform> nodes: ${animateTransformCount}`);
  console.log(`Animation nodes total: ${animateCount + animateTransformCount}`);
}

main();
