/**
 * shared/geometry/snap-angle.ts — Angle snapping for pointer gestures.
 *
 * Pure module: no DOM dependency. Reusable by host, worker, and MCP layers.
 * Given an origin (the fixed endpoint of a drag) and the raw pointer point,
 * returns the point rotated onto the nearest multiple of `step` degrees while
 * keeping its distance from the origin — 0/45/90° by default (Shift-drag).
 *
 * Strict TypeScript. No `any`.
 */

import type { Point } from './points.js';

/**
 * Snap `point` around `origin` to the nearest multiple of `step` degrees.
 *
 * The distance `origin → point` is preserved exactly; only the angle changes.
 * Inputs are never mutated. A degenerate case (point == origin) or a
 * non-positive/non-finite `step` returns the point unchanged — snapping must
 * never produce NaN coordinates in the document.
 */
export function snapAngle(origin: Point, point: Point, step = 45): Point {
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  const distance = Math.hypot(dx, dy);
  if (distance === 0 || !Number.isFinite(step) || step <= 0) {
    return { x: point.x, y: point.y };
  }

  const stepRad = (step * Math.PI) / 180;
  const angle = Math.atan2(dy, dx);
  const snapped = Math.round(angle / stepRad) * stepRad;
  return {
    x: origin.x + distance * Math.cos(snapped),
    y: origin.y + distance * Math.sin(snapped),
  };
}
