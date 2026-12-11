/**
 * shared/geometry/path-data.test.ts — Unit tests for path-data.ts.
 */

import { describe, it, expect } from 'vitest';
import {
  parsePathData,
  pathBounds,
  scalePathData,
  translatePathData,
  validatePathData,
  type PathBBox,
} from './path-data.js';

describe('parsePathData', () => {
  it('parses a simple absolute path', () => {
    const r = parsePathData('M 50 50 L 100 100 Z');
    expect(r.error).toBeUndefined();
    expect(r.segments.length).toBe(3);
    expect(r.segments[0].cmd).toBe('M');
    expect(r.segments[0].absolute).toBe(true);
    expect(r.segments[0].params).toEqual([50, 50]);
    expect(r.segments[1].cmd).toBe('L');
    expect(r.segments[2].cmd).toBe('Z');
  });

  it('parses relative commands', () => {
    const r = parsePathData('m 10 10 l 20 30');
    expect(r.error).toBeUndefined();
    expect(r.segments[0].cmd).toBe('M');
    expect(r.segments[0].absolute).toBe(false);
    expect(r.segments[1].cmd).toBe('L');
    expect(r.segments[1].absolute).toBe(false);
  });

  it('parses implicit pairs after M', () => {
    const r = parsePathData('M 50 50 100 100 150 50');
    expect(r.error).toBeUndefined();
    expect(r.segments.length).toBe(3);
    expect(r.segments[1].cmd).toBe('L');
    expect(r.segments[1].absolute).toBe(true);
    expect(r.segments[2].cmd).toBe('L');
    expect(r.segments[2].absolute).toBe(true);
  });

  it('parses H and V commands', () => {
    const r = parsePathData('M 0 0 H 100 V 50');
    expect(r.error).toBeUndefined();
    expect(r.segments[1].cmd).toBe('H');
    expect(r.segments[1].params).toEqual([100]);
    expect(r.segments[2].cmd).toBe('V');
    expect(r.segments[2].params).toEqual([50]);
  });

  it('reports error on missing parameters', () => {
    const r = parsePathData('M 50');
    expect(r.error).toBeDefined();
    expect(r.error!.message).toContain('Missing parameter');
  });

  it('reports error on invalid command', () => {
    const r = parsePathData('X 50 50');
    expect(r.error).toBeDefined();
    expect(r.error!.message).toContain('Unexpected character');
  });

  it('handles empty string', () => {
    const r = parsePathData('');
    expect(r.error).toBeUndefined();
    expect(r.segments.length).toBe(0);
  });

  it('parses repeated cubic parameter sets', () => {
    const r = parsePathData('M 0 0 C 0 0 1 1 2 2 3 3 4 4 5 5');
    expect(r.error).toBeUndefined();
    expect(r.segments.length).toBe(3);
    expect(r.segments[1].cmd).toBe('C');
    expect(r.segments[1].params).toEqual([0, 0, 1, 1, 2, 2]);
    expect(r.segments[2].cmd).toBe('C');
    expect(r.segments[2].params).toEqual([3, 3, 4, 4, 5, 5]);
  });
});

describe('pathBounds', () => {
  function expectBBox(
    bbox: PathBBox | null,
    expected: { left: number; top: number; right: number; bottom: number },
  ): void {
    expect(bbox).not.toBeNull();
    if (!bbox) throw new Error('bbox is null');
    expect(bbox.left).toBeCloseTo(expected.left, 4);
    expect(bbox.top).toBeCloseTo(expected.top, 4);
    expect(bbox.right).toBeCloseTo(expected.right, 4);
    expect(bbox.bottom).toBeCloseTo(expected.bottom, 4);
  }

  it('returns null for empty d', () => {
    expect(pathBounds('')).toBeNull();
    expect(pathBounds('   ')).toBeNull();
  });

  it('returns null for invalid d', () => {
    expect(pathBounds('X 50 50')).toBeNull();
  });

  it('computes bbox for a simple line', () => {
    const b = pathBounds('M 10 20 L 100 200');
    expectBBox(b, { left: 10, top: 20, right: 100, bottom: 200 });
  });

  it('computes bbox for H and V', () => {
    const b = pathBounds('M 0 0 H 100 V 50');
    expectBBox(b, { left: 0, top: 0, right: 100, bottom: 50 });
  });

  it('computes bbox for a rectangle path', () => {
    const b = pathBounds('M 10 10 H 110 V 60 H 10 Z');
    expectBBox(b, { left: 10, top: 10, right: 110, bottom: 60 });
  });

  it('handles relative commands', () => {
    const b = pathBounds('M 10 10 l 50 30');
    expectBBox(b, { left: 10, top: 10, right: 60, bottom: 40 });
  });

  it('handles cubic bezier with interior extremes', () => {
    // Curve from (0,0) to (100,0) with control points pulling down: extreme y should be > 0 (bottom)
    const b = pathBounds('M 0 0 C 0 100 100 100 100 0');
    expect(b).not.toBeNull();
    if (!b) throw new Error('bbox is null');
    expect(b.left).toBeCloseTo(0, 4);
    expect(b.right).toBeCloseTo(100, 4);
    expect(b.bottom).toBeGreaterThan(0);
    expect(b.top).toBeCloseTo(0, 4);
  });

  it('handles quadratic bezier', () => {
    const b = pathBounds('M 0 0 Q 50 100 100 0');
    expect(b).not.toBeNull();
    if (!b) throw new Error('bbox is null');
    expect(b.left).toBeCloseTo(0, 4);
    expect(b.right).toBeCloseTo(100, 4);
    expect(b.bottom).toBeGreaterThan(0);
    expect(b.top).toBeCloseTo(0, 4);
  });

  it('handles arc bounds', () => {
    const b = pathBounds('M 0 0 A 50 50 0 0 0 100 0');
    expect(b).not.toBeNull();
    if (!b) throw new Error('bbox is null');
    // Upper arc from (0,0) to (100,0) with radius 50, center at (50,0)
    // In SVG y grows downward, so the arc bottom is at y=50
    expect(b.left).toBeCloseTo(0, 4);
    expect(b.right).toBeCloseTo(100, 4);
    expect(b.bottom).toBeCloseTo(50, 4);
    expect(b.top).toBeCloseTo(0, 4);
  });

  it('treats initial lowercase m first pair as absolute for bounds', () => {
    const b = pathBounds('m 10 10 L 50 50');
    expect(b).not.toBeNull();
    if (!b) throw new Error('bbox is null');
    // m 10 10 is treated as M 10 10 (absolute), so bbox starts at (10,10)
    expect(b.left).toBeCloseTo(10, 4);
    expect(b.top).toBeCloseTo(10, 4);
  });

  it('handles S with reflection', () => {
    const b = pathBounds('M 0 0 C 0 50 50 50 50 0 S 100 -50 100 0');
    expect(b).not.toBeNull();
  });

  it('handles T with reflection', () => {
    const b = pathBounds('M 0 0 Q 50 50 100 0 T 200 0');
    expect(b).not.toBeNull();
  });

  it('computes bbox for repeated coordinate sets', () => {
    const b = pathBounds('M 0 0 L 100 0 100 100 0 100 Z');
    expectBBox(b, { left: 0, top: 0, right: 100, bottom: 100 });
  });
});

describe('translatePathData', () => {
  it('translates absolute coordinates', () => {
    const r = translatePathData('M 10 20 L 100 200', 5, 10);
    expect(r).toBe('M 15 30 L 105 210');
  });

  it('leaves relative coordinates intact', () => {
    const r = translatePathData('m 10 20 l 50 30', 5, 10);
    // Initial m first pair is absolute per SVG spec; l is relative.
    expect(r).toBe('m 15 30 l 50 30');
  });

  it('translates H and V', () => {
    const r = translatePathData('M 0 0 H 100 V 50', 10, 20);
    expect(r).toBe('M 10 20 H 110 V 70');
  });

  it('translates cubic bezier absolute', () => {
    const r = translatePathData('M 0 0 C 0 100 100 100 100 0', 10, 20);
    expect(r).toBe('M 10 20 C 10 120 110 120 110 20');
  });

  it('leaves relative cubic bezier intact', () => {
    const r = translatePathData('m 0 0 c 0 100 100 100 100 0', 10, 20);
    expect(r).toBe('m 10 20 c 0 100 100 100 100 0');
  });

  it('translates arc only the endpoint', () => {
    const r = translatePathData('M 0 0 A 50 50 0 0 1 100 0', 10, 20);
    expect(r).toBe('M 10 20 A 50 50 0 0 1 110 20');
  });

  it('handles implicit pairs after M', () => {
    const r = translatePathData('M 50 50 100 100 150 50', 10, 20);
    expect(r).toBe('M 60 70 L 110 120 L 160 70');
  });

  it('handles implicit pairs after m (relative)', () => {
    const r = translatePathData('m 50 50 100 100', 10, 20);
    // First pair of initial m is absolute; subsequent implicit pairs are relative.
    expect(r).toBe('m 60 70 l 100 100');
  });

  it('returns d unchanged for invalid input', () => {
    const r = translatePathData('X 50 50', 10, 20);
    expect(r).toBe('X 50 50');
  });

  it('returns d unchanged for empty input', () => {
    expect(translatePathData('', 10, 20)).toBe('');
  });

  it('round trip: translate then translate back', () => {
    const d = 'M 10 20 C 30 40 50 60 70 80 L 90 100';
    const moved = translatePathData(d, 100, 200);
    const back = translatePathData(moved, -100, -200);
    // Serialization may differ slightly in formatting, but values should match.
    const parse = (s: string) =>
      s
        .split(/[MLHVCSQTAZmlhvcsqtaz\s]+/)
        .filter(Boolean)
        .map(Number);
    expect(parse(back)).toEqual(parse(d));
  });
});

describe('scalePathData', () => {
  it('scales absolute coordinates around origin', () => {
    const r = scalePathData('M 10 20 L 110 120', 2, 2, 10, 20);
    expect(r).toBe('M 10 20 L 210 220');
  });

  it('scales relative coordinates by the scale factors', () => {
    const r = scalePathData('M 10 20 l 100 100', 2, 0.5, 0, 0);
    expect(r).toBe('M 20 10 l 200 50');
  });

  it('scales absolute and relative H/V', () => {
    expect(scalePathData('M 0 0 H 100 V 50', 2, 2, 0, 0)).toBe('M 0 0 H 200 V 100');
    expect(scalePathData('M 0 0 h 100 v 50', 2, 2, 0, 0)).toBe('M 0 0 h 200 v 100');
  });

  it('round trip: scale then scale back', () => {
    const d = 'M 10 20 C 30 40 50 60 70 80 L 90 100';
    const scaled = scalePathData(d, 2, 3, 0, 0);
    const back = scalePathData(scaled, 0.5, 1 / 3, 0, 0);
    const parse = (s: string) =>
      s
        .split(/[MLHVCSQTAZmlhvcsqtaz\s]+/)
        .filter(Boolean)
        .map(Number);
    expect(parse(back)).toEqual(parse(d));
  });

  it('produces a bounding box equal to the target bbox', () => {
    const r = scalePathData('M 10 20 L 110 20 L 110 80 Z', 2, 0.5, 10, 20);
    const b = pathBounds(r);
    expect(b).not.toBeNull();
    if (!b) throw new Error('bbox is null');
    expect(b.left).toBeCloseTo(10, 4);
    expect(b.top).toBeCloseTo(20, 4);
    expect(b.right).toBeCloseTo(210, 4);
    expect(b.bottom).toBeCloseTo(50, 4);
  });

  it('scales an arc with no rotation under uniform scale', () => {
    const r = scalePathData('M 50 50 A 30 20 0 0 1 100 50', 2, 2, 0, 0);
    expect(r).toBe('M 100 100 A 60 40 0 0 1 200 100');
  });

  it('preserves arc rotation under uniform scale', () => {
    const r = scalePathData('M 0 0 A 30 20 45 0 1 100 0', 2, 2, 0, 0);
    expect(r).toBe('M 0 0 A 60 40 45 0 1 200 0');
  });

  it('approximates rotated arc under non-uniform scale (rx/ry scaled only)', () => {
    const r = scalePathData('M 0 0 A 30 20 45 0 1 100 0', 2, 3, 0, 0);
    expect(r).toBe('M 0 0 A 60 60 45 0 1 200 0');
  });

  it('flips the arc sweep flag on negative scale', () => {
    expect(scalePathData('M 0 0 A 30 20 0 0 1 100 0', -1, 1, 0, 0)).toBe(
      'M 0 0 A 30 20 0 0 0 -100 0',
    );
    expect(scalePathData('M 0 0 A 30 20 0 0 0 100 0', -1, 1, 0, 0)).toBe(
      'M 0 0 A 30 20 0 0 1 -100 0',
    );
  });

  it('returns d unchanged for empty or invalid input', () => {
    expect(scalePathData('', 2, 2, 0, 0)).toBe('');
    expect(scalePathData('X 1 2', 2, 2, 0, 0)).toBe('X 1 2');
  });
});

describe('validatePathData', () => {
  it('accepts a simple absolute path', () => {
    expect(validatePathData('M 50 50 L 100 100 Z')).toEqual({ ok: true });
  });

  it('accepts relative commands', () => {
    expect(validatePathData('m 10 10 l 20 30')).toEqual({ ok: true });
  });

  it('accepts packed arc flags', () => {
    expect(validatePathData('M 0 0 a 1 1 0 00 1 1')).toEqual({ ok: true });
    expect(validatePathData('M 0 0 a1 1 0 00 1 1')).toEqual({ ok: true });
  });

  it('accepts exponents', () => {
    expect(validatePathData('M 0 0 L 1e3 -2.5E2')).toEqual({ ok: true });
  });

  it('accepts numbers adjacent to commands', () => {
    expect(validatePathData('M 0 0 L-10-10')).toEqual({ ok: true });
  });

  it('accepts repeated parameter sets', () => {
    expect(validatePathData('M 0 0 L 1 1 2 2 3 3')).toEqual({ ok: true });
    expect(validatePathData('M 0 0 C 0 0 1 1 2 2 3 3 4 4 5 5')).toEqual({ ok: true });
  });

  it('accepts smooth curve commands', () => {
    expect(validatePathData('M 0 0 C 1 1 2 2 3 3 S 4 4 5 5')).toEqual({ ok: true });
    expect(validatePathData('M 0 0 Q 1 1 2 2 T 3 3')).toEqual({ ok: true });
  });

  it('accepts an absolute arc', () => {
    expect(validatePathData('M 0 0 A 50 50 0 1 0 100 0')).toEqual({ ok: true });
  });

  it('rejects empty paths', () => {
    expect(validatePathData('')).toEqual({ ok: false, index: 0, message: 'La ruta está vacía' });
    expect(validatePathData('   ')).toEqual({ ok: false, index: 0, message: 'La ruta está vacía' });
  });

  it('rejects paths that do not start with a moveto', () => {
    expect(validatePathData('L 10 10')).toEqual({
      ok: false,
      index: 0,
      message: 'Debe empezar por un moveto (M o m)',
    });
  });

  it('reports missing parameters of the first command', () => {
    expect(validatePathData('M 50')).toEqual({
      ok: false,
      index: 4,
      message: 'Comando 1 (M): faltan parámetros',
    });
  });

  it('reports missing parameters of a later command', () => {
    expect(validatePathData('M 10 10 L 20 20 C 1 2')).toEqual({
      ok: false,
      index: 21,
      message: 'Comando 3 (C): faltan parámetros',
    });
  });

  it('reports an invalid arc flag', () => {
    expect(validatePathData('M 0 0 A 1 1 0 2 1 5 5')).toEqual({
      ok: false,
      index: 14,
      message: 'Comando 2 (A): flag debe ser 0 o 1',
    });
  });

  it('reports an unexpected character', () => {
    expect(validatePathData('X 50 50')).toEqual({
      ok: false,
      index: 0,
      message: "Carácter inesperado 'X' en la posición 0",
    });
  });
});
