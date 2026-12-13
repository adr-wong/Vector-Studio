/**
 * src/shared/geometry/snap-angle.test.ts — angle snapping (B1 Shift-drag).
 */

import { describe, it, expect } from 'vitest';
import { snapAngle } from './snap-angle.js';

describe('snapAngle', () => {
  it('snaps a shallow diagonal onto the horizontal (0°), keeping the distance', () => {
    const r = snapAngle({ x: 0, y: 0 }, { x: 10, y: 3 });
    expect(r.y).toBeCloseTo(0, 10);
    expect(r.x).toBeCloseTo(Math.hypot(10, 3), 10);
  });

  it('snaps onto 45° (an already-aligned point is unchanged)', () => {
    const r = snapAngle({ x: 50, y: 50 }, { x: 60, y: 60 });
    expect(r.x).toBeCloseTo(60, 10);
    expect(r.y).toBeCloseTo(60, 10);
  });

  it('snaps a steep diagonal onto the vertical (90°)', () => {
    const r = snapAngle({ x: 0, y: 0 }, { x: 3, y: 10 });
    expect(r.x).toBeCloseTo(0, 10);
    expect(r.y).toBeCloseTo(Math.hypot(3, 10), 10);
  });

  it('snaps in the negative quadrant onto 180°', () => {
    const r = snapAngle({ x: 0, y: 0 }, { x: -10, y: 1 });
    expect(r.x).toBeCloseTo(-Math.hypot(10, 1), 10);
    expect(r.y).toBeCloseTo(0, 10);
  });

  it('preserves the distance from the origin for any direction', () => {
    const origin = { x: 12, y: -7 };
    const point = { x: 40, y: 25 };
    const r = snapAngle(origin, point);
    const before = Math.hypot(point.x - origin.x, point.y - origin.y);
    const after = Math.hypot(r.x - origin.x, r.y - origin.y);
    expect(after).toBeCloseTo(before, 10);
  });

  it('honors a custom step', () => {
    // 20° at step 30 → 30°; at the default 45 it would snap to 45°.
    const r = snapAngle({ x: 0, y: 0 }, { x: 100 * Math.cos(0.349), y: 100 * Math.sin(0.349) }, 30);
    expect(r.x).toBeCloseTo(100 * Math.cos(Math.PI / 6), 6);
    expect(r.y).toBeCloseTo(100 * Math.sin(Math.PI / 6), 6);
  });

  it('returns the point unchanged when origin and point coincide', () => {
    const r = snapAngle({ x: 5, y: 5 }, { x: 5, y: 5 });
    expect(r.x).toBe(5);
    expect(r.y).toBe(5);
    expect(Number.isFinite(r.x) && Number.isFinite(r.y)).toBe(true);
  });

  it('returns the point unchanged for a non-positive or non-finite step', () => {
    const point = { x: 10, y: 3 };
    expect(snapAngle({ x: 0, y: 0 }, point, 0)).toEqual(point);
    expect(snapAngle({ x: 0, y: 0 }, point, -45)).toEqual(point);
  });

  it('is pure: inputs are not mutated', () => {
    const origin = { x: 1, y: 2 };
    const point = { x: 30, y: 4 };
    snapAngle(origin, point);
    expect(origin).toEqual({ x: 1, y: 2 });
    expect(point).toEqual({ x: 30, y: 4 });
  });
});
