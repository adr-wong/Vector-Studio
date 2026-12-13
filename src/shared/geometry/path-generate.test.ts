/**
 * src/shared/geometry/path-generate.test.ts — plan B3 fase 1 / T-S5:
 * the `d` generator for the click-by-click path tool.
 */

import { describe, it, expect } from 'vitest';
import { buildPathData } from './path-generate.js';
import { validatePathData } from './path-data.js';
import type { Point } from './points.js';

describe('buildPathData (plan B3 / T-S5)', () => {
  it('serializes points to `M x y L x y ... Z` with straight segments only', () => {
    const pts: Point[] = [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 200, y: 200 },
      { x: 100, y: 200 },
    ];
    expect(buildPathData(pts)).toBe('M 100 100 L 200 100 L 200 200 L 100 200 Z');
  });

  it('a single point becomes a lone moveto closed with Z', () => {
    expect(buildPathData([{ x: 10.5, y: 20.25 }])).toBe('M 10.5 20.25 Z');
  });

  it('an empty list yields an empty string (nothing to draw)', () => {
    expect(buildPathData([])).toBe('');
  });

  it('numbers keep the serializePoints style (up to 4 decimals, no trailing zeros)', () => {
    const d = buildPathData([
      { x: 1.23456, y: 2 },
      { x: 3, y: 4.5 },
    ]);
    expect(d).toBe('M 1.2346 2 L 3 4.5 Z');
  });

  it('every non-empty result passes validatePathData (the pre-commit gate)', () => {
    const samples: Point[][] = [
      [{ x: 0, y: 0 }],
      [
        { x: 50, y: 50 },
        { x: 150, y: 50 },
        { x: 150, y: 150 },
      ],
      [
        { x: 100, y: 100 },
        { x: 200, y: 100 },
        { x: 200, y: 200 },
        { x: 100, y: 200 },
      ],
      [
        { x: -12.5, y: 300 },
        { x: 799.9999, y: -0.0001 },
        { x: 400, y: 300 },
      ],
    ];
    for (const pts of samples) {
      const d = buildPathData(pts);
      expect(validatePathData(d).ok, `d = "${d}"`).toBe(true);
    }
  });
});
