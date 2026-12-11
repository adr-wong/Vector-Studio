/**
 * src/shared/elements.test.ts — Element registry tests (spec 02: Add element).
 */

import { describe, it, expect } from 'vitest';
import {
  createElement,
  mergeProperties,
  ADDABLE_ELEMENT_TYPES,
  ELEMENT_DEFAULTS,
} from './elements.js';
import type { ElementType } from './model.js';
import { parsePathData, pathBounds } from './geometry/path-data.js';
import { parsePoints, pointsBounds } from './geometry/points.js';

describe('elements registry', () => {
  it('lists all addable element types from spec 02', () => {
    expect(ADDABLE_ELEMENT_TYPES).toEqual(['rect', 'ellipse', 'line', 'path', 'polygon', 'text']);
  });

  it('creates a rect with default properties and is selected-ready', () => {
    const el = createElement('rect');
    expect(el.type).toBe('rect');
    expect(el.visible).toBe(true);
    expect(el.locked).toBe(false);
    expect(el.properties.x).toBe(50);
    expect(el.properties.y).toBe(50);
    expect(el.properties.width).toBe(100);
    expect(el.properties.height).toBe(60);
    expect(el.properties.fill).toBe('#4f46e5');
    expect(el.id).toMatch(/^el_/);
  });

  it('creates an ellipse with default properties', () => {
    const el = createElement('ellipse');
    expect(el.type).toBe('ellipse');
    expect(el.properties.cx).toBe(100);
    expect(el.properties.cy).toBe(80);
    expect(el.properties.rx).toBe(50);
    expect(el.properties.ry).toBe(35);
  });

  it('creates a line with default properties', () => {
    const el = createElement('line');
    expect(el.type).toBe('line');
    expect(el.properties.x1).toBe(50);
    expect(el.properties.y1).toBe(50);
    expect(el.properties.x2).toBe(150);
    expect(el.properties.y2).toBe(110);
    expect(el.properties.fill).toBe('none');
  });

  it('creates a path with default d', () => {
    const el = createElement('path');
    expect(el.type).toBe('path');
    expect(String(el.properties.d)).toContain('M');
  });

  it('creates a polygon with default points', () => {
    const el = createElement('polygon');
    expect(el.type).toBe('polygon');
    expect(String(el.properties.points)).toContain(',');
  });

  it('path default d is the curve, not the old triangle', () => {
    const d = createElement('path').properties.d ?? '';
    expect(d).toBe('M 50 110 C 50 40 150 40 150 110 Z');
    expect(parsePathData(d).error).toBeUndefined();
    const bounds = pathBounds(d);
    expect(bounds).not.toBeNull();
    if (bounds) {
      expect(bounds.right - bounds.left).toBeGreaterThan(0);
      expect(bounds.bottom - bounds.top).toBeGreaterThan(0);
    }
  });

  it('polygon default points is a hexagon with positive bbox', () => {
    const points = createElement('polygon').properties.points ?? '';
    expect(points).toBe('75,50 125,50 150,95 125,140 75,140 50,95');
    const parsed = parsePoints(points);
    expect(parsed.points.length).toBe(6);
    const bounds = pointsBounds(parsed.points);
    expect(bounds).not.toBeNull();
    if (bounds) {
      expect(bounds.right - bounds.left).toBeGreaterThan(0);
      expect(bounds.bottom - bounds.top).toBeGreaterThan(0);
    }
  });

  it('creates text with default font and content', () => {
    const el = createElement('text');
    expect(el.type).toBe('text');
    expect(el.properties['font-family']).toBe('sans-serif');
    expect(el.properties['font-size']).toBe(24);
    expect(el.properties.content).toBe('Text');
  });

  it('creates a group element', () => {
    const el = createElement('group');
    expect(el.type).toBe('group');
    expect(el.properties.fill).toBe('none');
  });

  it('accepts a custom id', () => {
    const el = createElement('rect', 'my-rect');
    expect(el.id).toBe('my-rect');
  });

  it('mergeProperties fills defaults and applies overrides', () => {
    const merged = mergeProperties('rect', { x: 10, fill: '#ff0000' });
    expect(merged.x).toBe(10);
    expect(merged.fill).toBe('#ff0000');
    // defaults preserved for keys not overridden
    expect(merged.y).toBe(50);
    expect(merged.width).toBe(100);
  });

  it('covers every ElementType in defaults registry', () => {
    const types: ElementType[] = [
      'rect',
      'ellipse',
      'line',
      'path',
      'polygon',
      'text',
      'image',
      'group',
    ];
    for (const t of types) {
      expect(ELEMENT_DEFAULTS[t]).toBeDefined();
    }
  });
});
