/**
 * shared/geometry/points.ts — Polygon points parsing, serialization, and translation.
 *
 * Pure module: no DOM dependency. Reusable by host, worker, and MCP layers.
 * Parses the SVG `points` attribute ("x1,y1 x2,y2 ...") into {x, y} pairs.
 *
 * Strict TypeScript. No `any`.
 */

/* ------------------------------------------------------------------ */
/* Types                                                              */
/* ------------------------------------------------------------------ */

/** A 2D point. */
export interface Point {
  x: number;
  y: number;
}

/** Result of parsing a points string. */
export interface PointsParseResult {
  points: Point[];
  /** If parsing stopped early due to an invalid token, this is set. */
  error?: { index: number; message: string };
}

/* ------------------------------------------------------------------ */
/* parsePoints                                                        */
/* ------------------------------------------------------------------ */

/**
 * Parse an SVG points attribute string into an array of Point.
 * - Tokens are separated by whitespace and/or commas.
 * - Pairs are formed from consecutive tokens (x, y).
 * - A trailing odd value is discarded.
 * - Stops at the first non-numeric token.
 */
export function parsePoints(s: string): PointsParseResult {
  const tokens: number[] = [];

  let i = 0;
  const len = s.length;

  while (i < len) {
    while (i < len && isWsComma(s[i])) {
      i += 1;
    }
    if (i >= len) break;

    const num = readNumber(s, i);
    if (num.error) {
      // Stop at first invalid token; discard trailing odd value if any.
      return { points: pairsToPoints(tokens) };
    }
    tokens.push(num.value);
    i = num.nextIndex;
  }

  return { points: pairsToPoints(tokens) };
}

/** Convert a flat list of numbers into {x, y} pairs, discarding a trailing odd value. */
function pairsToPoints(nums: number[]): Point[] {
  const points: Point[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    points.push({ x: nums[i], y: nums[i + 1] });
  }
  return points;
}

function isWsComma(ch: string): boolean {
  return ch === ' ' || ch === ',' || ch === '\t' || ch === '\n' || ch === '\r';
}

function readNumber(
  s: string,
  i: number,
): { value: number; nextIndex: number; error?: { index: number; message: string } } {
  let pos = i;
  const len = s.length;

  if (pos < len && (s[pos] === '+' || s[pos] === '-')) {
    pos += 1;
  }

  let hasDigits = false;
  let hasDot = false;

  while (pos < len && s[pos] >= '0' && s[pos] <= '9') {
    hasDigits = true;
    pos += 1;
  }

  if (pos < len && s[pos] === '.') {
    hasDot = true;
    pos += 1;
    while (pos < len && s[pos] >= '0' && s[pos] <= '9') {
      hasDigits = true;
      pos += 1;
    }
  }

  if (pos < len && (s[pos] === 'e' || s[pos] === 'E')) {
    const expStart = pos;
    pos += 1;
    if (pos < len && (s[pos] === '+' || s[pos] === '-')) {
      pos += 1;
    }
    let expDigits = false;
    while (pos < len && s[pos] >= '0' && s[pos] <= '9') {
      expDigits = true;
      pos += 1;
    }
    if (!expDigits) {
      return {
        value: 0,
        nextIndex: expStart,
        error: { index: expStart, message: `Invalid exponent at position ${expStart}` },
      };
    }
  }

  if (!hasDigits && !hasDot) {
    return {
      value: 0,
      nextIndex: i,
      error: { index: i, message: `Invalid number at position ${i}` },
    };
  }

  const str = s.slice(i, pos);
  const value = Number(str);
  if (!Number.isFinite(value)) {
    return {
      value: 0,
      nextIndex: pos,
      error: { index: i, message: `Non-finite number '${str}' at position ${i}` },
    };
  }

  return { value, nextIndex: pos };
}

/* ------------------------------------------------------------------ */
/* serializePoints                                                    */
/* ------------------------------------------------------------------ */

/** Serialize an array of points into an SVG points attribute string. */
export function serializePoints(pts: readonly Point[]): string {
  return pts.map((p) => `${formatNumber(p.x)} ${formatNumber(p.y)}`).join(' ');
}

/** Format a number with up to 4 decimals, no trailing zeros. */
function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  const rounded = Math.round(n * 10000) / 10000;
  return rounded
    .toFixed(4)
    .replace(/(\.\d*?[1-9])0+$/, '$1')
    .replace(/\.0+$/, '');
}

/* ------------------------------------------------------------------ */
/* translatePoints                                                    */
/* ------------------------------------------------------------------ */

/** Translate every point by dx/dy, returning a new array. */
export function translatePoints(pts: readonly Point[], dx: number, dy: number): Point[] {
  return pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}

/**
 * Scale points by (sx, sy) around origin (ox, oy).
 * p' = { x: ox + (x - ox) * sx, y: oy + (y - oy) * sy }
 * Non-mutating; returns a new array.
 */
export function scalePoints(
  pts: readonly Point[],
  sx: number,
  sy: number,
  ox: number,
  oy: number,
): Point[] {
  return pts.map((p) => ({
    x: ox + (p.x - ox) * sx,
    y: oy + (p.y - oy) * sy,
  }));
}

/** Compute the bounding box of an array of points. */
export function pointsBounds(
  pts: readonly Point[],
): { left: number; top: number; right: number; bottom: number } | null {
  if (pts.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const p of pts) {
    if (p.x < left) left = p.x;
    if (p.x > right) right = p.x;
    if (p.y < top) top = p.y;
    if (p.y > bottom) bottom = p.y;
  }
  return { left, top, right, bottom };
}
