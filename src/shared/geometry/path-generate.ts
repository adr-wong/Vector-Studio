/**
 * shared/geometry/path-generate.ts — Build an SVG path `d` from a point list.
 *
 * Pure module: no DOM dependency. Reusable by host, worker, and MCP layers.
 * Straight segments only (`M`/`L`/`Z`) — the click-by-click path MVP of the
 * shape-editing plan (B3 fase 1 / T-S5). Curves (T-S6) are out of scope.
 *
 * Strict TypeScript. No `any`.
 */

import { serializePoints, type Point } from './points.js';

/**
 * Serialize a list of points into a closed path of straight segments:
 * `M x y L x y ... Z`. The first point is the moveto, every other point a
 * lineto, and the trailing `Z` closes the subpath back to the start.
 *
 * Numbers reuse `serializePoints` formatting (up to 4 decimals, no trailing
 * zeros), so the generated `d` matches the polygon `points` style. An empty
 * list yields `''` — callers must gate the result with `validatePathData`
 * before committing it to the document.
 */
export function buildPathData(points: readonly Point[]): string {
  if (points.length === 0) return '';
  let d = `M ${serializePoints([points[0]])}`;
  for (let i = 1; i < points.length; i++) {
    d += ` L ${serializePoints([points[i]])}`;
  }
  return `${d} Z`;
}
