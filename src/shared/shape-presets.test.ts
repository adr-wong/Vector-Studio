/**
 * src/shared/shape-presets.test.ts — Shape preset catalog tests (spec 04).
 *
 * Structural checks (counts, ids, categories) plus DOMParser-based markup
 * validation for every preset's standalone `<svg>` string.
 */

import { describe, it, expect } from 'vitest';
import { SHAPE_PRESETS, SHAPE_PRESET_CATEGORIES } from './shape-presets.js';

const REQUIRED_CATEGORIES = ['stars', 'arrows', 'callouts', 'badges'] as const;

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
    expect(SHAPE_PRESET_CATEGORIES).toEqual(['stars', 'arrows', 'callouts', 'badges']);
    expect(new Set(SHAPE_PRESET_CATEGORIES).size).toBe(
      SHAPE_PRESET_CATEGORIES.length,
    );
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
