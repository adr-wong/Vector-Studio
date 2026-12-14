/**
 * src/shared/shape-presets.test.ts — Shape preset catalog tests (spec 04).
 *
 * Structural checks (counts, ids, categories) plus DOMParser-based markup
 * validation for every preset's standalone `<svg>` string.
 */

import { describe, it, expect } from 'vitest';
import { PATH_PRESET_CATEGORY, SHAPE_PRESETS, SHAPE_PRESET_CATEGORIES } from './shape-presets.js';
import { parsePathData, validatePathData } from './geometry/path-data.js';
import { DocumentGraph } from '../host/scene-graph/graph.js';
import { getElementBounds } from '../host/scene-graph/transform.js';

const REQUIRED_CATEGORIES = ['stars', 'arrows', 'callouts', 'badges', 'path'] as const;

const DRAWABLE_TAGS = ['path', 'polygon', 'rect', 'ellipse', 'circle', 'line'];

describe('SHAPE_PRESETS catalog', () => {
  it('contains at least 14 presets', () => {
    expect(SHAPE_PRESETS.length).toBeGreaterThanOrEqual(14);
  });

  it('has unique, non-empty ids', () => {
    const ids = SHAPE_PRESETS.map((preset) => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id.length).toBeGreaterThan(0);
    }
  });

  it('every preset has non-empty name, category and svg', () => {
    for (const preset of SHAPE_PRESETS) {
      expect(preset.name.length).toBeGreaterThan(0);
      expect(preset.category.length).toBeGreaterThan(0);
      expect(preset.svg.length).toBeGreaterThan(0);
    }
  });

  it('every svg starts with "<svg" and declares the xmlns', () => {
    for (const preset of SHAPE_PRESETS) {
      expect(preset.svg.startsWith('<svg')).toBe(true);
      expect(preset.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    }
  });

  it('every category is within the expected set', () => {
    for (const preset of SHAPE_PRESETS) {
      expect(REQUIRED_CATEGORIES).toContain(preset.category);
    }
  });

  it('has at least 3 presets per required category', () => {
    for (const category of REQUIRED_CATEGORIES) {
      const count = SHAPE_PRESETS.filter((p) => p.category === category).length;
      expect(count).toBeGreaterThanOrEqual(3);
    }
  });

  it('exposes unique categories in catalog order', () => {
    expect(SHAPE_PRESET_CATEGORIES).toEqual(['stars', 'arrows', 'callouts', 'badges', 'path']);
    expect(new Set(SHAPE_PRESET_CATEGORIES).size).toBe(SHAPE_PRESET_CATEGORIES.length);
  });
});

describe('SHAPE_PRESETS svg markup', () => {
  const parser = new DOMParser();

  for (const preset of SHAPE_PRESETS) {
    it(`parses ${preset.id} into a well-formed svg root`, () => {
      const doc = parser.parseFromString(preset.svg, 'image/svg+xml');
      expect(doc.getElementsByTagName('parsererror').length).toBe(0);
      const root = doc.documentElement;
      expect(root).not.toBeNull();
      expect(root.tagName).toBe('svg');
      expect(root.getAttribute('width')).not.toBeNull();
      expect(root.getAttribute('height')).not.toBeNull();
      expect(root.getAttribute('viewBox')).not.toBeNull();
    });

    it(`draws ${preset.id} with at least one shape primitive`, () => {
      const doc = parser.parseFromString(preset.svg, 'image/svg+xml');
      const root = doc.documentElement;
      let drawableCount = 0;
      for (const tag of DRAWABLE_TAGS) {
        drawableCount += root.getElementsByTagName(tag).length;
      }
      expect(drawableCount).toBeGreaterThanOrEqual(1);
    });

    it(`contains no <script in ${preset.id}`, () => {
      const doc = parser.parseFromString(preset.svg, 'image/svg+xml');
      const serialized = new XMLSerializer().serializeToString(doc);
      expect(serialized).not.toContain('<script');
    });

    it(`round-trips ${preset.id} through documentElement`, () => {
      const doc = parser.parseFromString(preset.svg, 'image/svg+xml');
      expect(doc.documentElement).not.toBeNull();
      expect(doc.documentElement.tagName).toBe('svg');
    });
  }
});

/* ------------------------------------------------------------------ */
/* D2 (ticket 050): editable path templates — rect redondeado,        */
/* estrella, corazón y flecha como PATH (solo M/L/Q/C/Z, sin arcos).  */
/* ------------------------------------------------------------------ */

describe('SHAPE_PRESETS path templates (ticket 050 D2)', () => {
  const PATH_TEMPLATE_IDS = ['path-rounded-rect', 'path-star', 'path-heart', 'path-arrow'];
  /** The advanced path editor only edits M/L/Q/C/Z (A arcs are read-only). */
  const EDITABLE_COMMANDS = new Set(['M', 'L', 'Q', 'C', 'Z']);

  /** The `d` of a preset's first `<path>` (the same string the grid shows). */
  function presetPathData(id: string): string {
    const preset = SHAPE_PRESETS.find((entry) => entry.id === id);
    if (preset === undefined) throw new Error(`Missing preset: ${id}`);
    const doc = new DOMParser().parseFromString(preset.svg, 'image/svg+xml');
    const d = doc.documentElement.querySelector('path')?.getAttribute('d');
    if (d === null || d === undefined) throw new Error(`Preset ${id} has no <path d>`);
    return d;
  }

  it('adds a "path" category with exactly the 4 templates and legible names', () => {
    expect(SHAPE_PRESET_CATEGORIES).toContain(PATH_PRESET_CATEGORY);
    const templates = SHAPE_PRESETS.filter((preset) => preset.category === PATH_PRESET_CATEGORY);
    expect(templates.map((preset) => preset.id)).toEqual(PATH_TEMPLATE_IDS);
    expect(templates.map((preset) => preset.name)).toEqual([
      'Rounded Rectangle',
      'Star',
      'Heart',
      'Arrow',
    ]);
  });

  for (const id of PATH_TEMPLATE_IDS) {
    it(`${id} carries a valid, arc-free d (validatePathData)`, () => {
      const d = presetPathData(id);
      expect(validatePathData(d).ok).toBe(true);

      const result = parsePathData(d);
      expect(result.error).toBeUndefined();
      expect(result.segments.length).toBeGreaterThan(0);
      for (const segment of result.segments) {
        expect(EDITABLE_COMMANDS.has(segment.cmd)).toBe(true);
      }
      expect(result.segments.some((segment) => segment.cmd === 'A')).toBe(false);
    });
  }
});

/* ------------------------------------------------------------------ */
/* Insertion fidelity (ticket 024): the canvas result must match the  */
/* thumbnail the grid cell shows for every preset.                    */
/* ------------------------------------------------------------------ */

describe('SHAPE_PRESETS insertion fidelity (ticket 024)', () => {
  const parser = new DOMParser();

  for (const preset of SHAPE_PRESETS) {
    it(`inserts ${preset.id} matching its grid thumbnail`, () => {
      const markup = parser.parseFromString(preset.svg, 'image/svg+xml');
      const prims = Array.from(
        markup.documentElement.querySelectorAll('path, polygon, rect, circle, ellipse, line'),
      );

      const graph = new DocumentGraph();
      graph.createDocument({ title: preset.id });
      const ids = graph.insertSvg(preset.svg);
      const els = graph.getDocument().elements;

      // 1. Every markup primitive survives the import (nothing dropped).
      expect(prims.length).toBeGreaterThanOrEqual(1);
      expect(ids.length).toBe(prims.length);
      expect(els.length).toBe(prims.length);

      // 2. No degenerate geometry — `<circle r>` must not become a 0×0
      //    ellipse (the defect that made badges/thought-bubbles vanish).
      // 3. Content stays inside the 120×120 viewBox (visible bounds).
      for (const el of els) {
        const b = getElementBounds(el);
        expect(Number.isFinite(b.width) && Number.isFinite(b.height)).toBe(true);
        expect(b.width).toBeGreaterThanOrEqual(1);
        expect(b.height).toBeGreaterThanOrEqual(1);
        expect(b.left).toBeGreaterThanOrEqual(-0.001);
        expect(b.top).toBeGreaterThanOrEqual(-0.001);
        expect(b.right).toBeLessThanOrEqual(120.001);
        expect(b.bottom).toBeLessThanOrEqual(120.001);
      }

      // 4. Stroke shaping (round joins/caps are part of the icon style)
      //    survives the round-trip into element properties.
      const markupJoins = markup.documentElement.querySelectorAll('[stroke-linejoin]').length;
      const markupCaps = markup.documentElement.querySelectorAll('[stroke-linecap]').length;
      const elJoins = els.filter((e) => e.properties['stroke-linejoin']).length;
      const elCaps = els.filter((e) => e.properties['stroke-linecap']).length;
      expect(elJoins).toBe(markupJoins);
      expect(elCaps).toBe(markupCaps);
    });
  }
});
