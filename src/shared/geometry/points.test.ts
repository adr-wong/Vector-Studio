/**
 * shared/geometry/points.test.ts — Unit tests for points.ts.
 */

import { describe, it, expect } from 'vitest';
import {
  parsePoints,
  scalePoints,
  serializePoints,
  translatePoints,
  pointsBounds,
} from './points.js';

describe('parsePoints', () => {
  it('parses space-separated pairs', () => {
    const r = parsePoints('50,50 150,50 100,120');
    expect(r.error).toBeUndefined();
    expect(r.points).toEqual([
      { x: 50, y: 50 },
      { x: 150, y: 50 },
      { x: 100, y: 120 },
    ]);
  });

  it('parses comma-separated pairs', () => {
    const r = parsePoints('50,50,150,50,100,120');
    expect(r.error).toBeUndefined();
    expect(r.points).toEqual([
      { x: 50, y: 50 },
      { x: 150, y: 50 },
      { x: 100, y: 120 },
    ]);
  });

  it('parses mixed separators', () => {
    const r = parsePoints('50 50, 150 50, 100 120');
    expect(r.error).toBeUndefined();
    expect(r.points).toEqual([
      { x: 50, y: 50 },
      { x: 150, y: 50 },
      { x: 100, y: 120 },
    ]);
  });

  it('discards trailing odd value', () => {
    const r = parsePoints('50,50 150,50 100');
    expect(r.error).toBeUndefined();
    expect(r.points).toEqual([
      { x: 50, y: 50 },
      { x: 150, y: 50 },
    ]);
  });

  it('stops at first invalid token', () => {
    const r = parsePoints('50,50 abc 100,120');
    expect(r.error).toBeUndefined();
    expect(r.points).toEqual([{ x: 50, y: 50 }]);
  });

  it('returns empty array for empty string', () => {
    const r = parsePoints('');
    expect(r.points).toEqual([]);
  });
});

describe('serializePoints', () => {
  it('serializes points to string', () => {
    const pts = [
      { x: 50, y: 50 },
      { x: 150, y: 50 },
      { x: 100, y: 120 },
    ];
    const s = serializePoints(pts);
    expect(s).toContain('50 50');
    expect(s).toContain('150 50');
    expect(s).toContain('100 120');
  });

  it('handles empty array', () => {
    expect(serializePoints([])).toBe('');
  });
});

describe('translatePoints', () => {
  it('translates all points by dx/dy', () => {
    const pts = [
      { x: 50, y: 50 },
      { x: 150, y: 50 },
    ];
    const result = translatePoints(pts, 10, 20);
    expect(result).toEqual([
      { x: 60, y: 70 },
      { x: 160, y: 70 },
    ]);
  });

  it('does not mutate the input array', () => {
    const pts = [{ x: 50, y: 50 }];
    translatePoints(pts, 10, 20);
    expect(pts[0].x).toBe(50);
    expect(pts[0].y).toBe(50);
  });
});

describe('scalePoints', () => {
  it('scales all points around the origin', () => {
    const pts = [
      { x: 50, y: 50 },
      { x: 150, y: 50 },
    ];
    const result = scalePoints(pts, 2, 2, 0, 0);
    expect(result).toEqual([
      { x: 100, y: 100 },
      { x: 300, y: 100 },
    ]);
  });

  it('scales around a non-zero origin', () => {
    const pts = [
      { x: 50, y: 50 },
      { x: 150, y: 50 },
    ];
    const result = scalePoints(pts, 2, 2, 50, 50);
    expect(result).toEqual([
      { x: 50, y: 50 },
      { x: 250, y: 50 },
    ]);
  });

  it('does not mutate the input array', () => {
    const pts = [{ x: 50, y: 50 }];
    scalePoints(pts, 2, 3, 0, 0);
    expect(pts[0].x).toBe(50);
    expect(pts[0].y).toBe(50);
  });

  it('scales x and y independently (non-uniform)', () => {
    const pts = [{ x: 50, y: 50 }];
    const result = scalePoints(pts, 2, 0.5, 0, 0);
    expect(result).toEqual([{ x: 100, y: 25 }]);
  });
});

describe('pointsBounds', () => {
  it('computes bounding box', () => {
    const pts = [
      { x: 50, y: 50 },
      { x: 150, y: 50 },
      { x: 100, y: 120 },
    ];
    const b = pointsBounds(pts);
    expect(b).toEqual({ left: 50, top: 50, right: 150, bottom: 120 });
  });

  it('returns null for empty array', () => {
    expect(pointsBounds([])).toBeNull();
  });
});
