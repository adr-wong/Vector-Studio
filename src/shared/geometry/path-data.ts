/**
 * shared/geometry/path-data.ts — Path data parsing, bounding box, and translation.
 *
 * Pure module: no DOM dependency. Reusable by host, worker, and MCP layers.
 * Implements the SVG path data grammar for M, L, H, V, C, S, Q, T, A, Z
 * (absolute and relative).
 *
 * Strict TypeScript. No `any`.
 */

/* ------------------------------------------------------------------ */
/* Types                                                              */
/* ------------------------------------------------------------------ */

/** A parsed path segment. */
export interface PathSegment {
  /** Command letter, always uppercase for internal comparison. */
  cmd: string;
  /** Whether the command is absolute (uppercase) or relative (lowercase). */
  absolute: boolean;
  /** Numeric parameters as they appear in the `d` string. */
  params: number[];
  /** Index in the original string where this segment starts (for error reporting). */
  index: number;
}

/** Machine-readable error codes for path parsing failures. */
export type PathErrorCode =
  'missing-params' | 'invalid-number' | 'invalid-flag' | 'unexpected-char';

/** Structured parse error. */
export interface PathParseError {
  index: number;
  message: string;
  code: PathErrorCode;
  /** 1-based ordinal of the command currently being read. */
  command?: number;
  /** Uppercase command letter of the command currently being read. */
  cmd?: string;
}

/** Result of parsing a path `d` attribute. */
export interface PathParseResult {
  segments: PathSegment[];
  /** If present, parsing stopped at this index with this message. */
  error?: PathParseError;
}

/** Bounding box result. */
export interface PathBBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/* ------------------------------------------------------------------ */
/* Constants                                                          */
/* ------------------------------------------------------------------ */

const COMMAND_RE = /[MLHVCSQTAZmlhvcsqtaz]/;
const ARC_PARAMS = 7;
const SERIALIZE_PRECISION = 4;

/* ------------------------------------------------------------------ */
/* Number formatting                                                  */
/* ------------------------------------------------------------------ */

/** Format a number with up to SERIALIZE_PRECISION decimals, no trailing zeros. */
function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  const rounded = Math.round(n * 10 ** SERIALIZE_PRECISION) / 10 ** SERIALIZE_PRECISION;
  return rounded
    .toFixed(SERIALIZE_PRECISION)
    .replace(/(\.\d*?[1-9])0+$/, '$1')
    .replace(/\.0+$/, '');
}

/* ------------------------------------------------------------------ */
/* Parser                                                             */
/* ------------------------------------------------------------------ */

/**
 * Parse an SVG path `d` string into segments.
 *
 * Supports the full grammar: all commands (absolute/relative), implicit
 * repetition of parameter sets, packed arc flags, exponents, and numbers
 * adjacent to commands. Each segment holds exactly one parameter set.
 */
export function parsePathData(d: string): PathParseResult {
  const segments: PathSegment[] = [];
  let i = 0;
  const len = d.length;

  while (i < len) {
    while (i < len && isWsComma(d[i])) {
      i += 1;
    }
    if (i >= len) break;

    const startIndex = i;
    const ch = d[i];

    if (COMMAND_RE.test(ch)) {
      const cmd = ch.toUpperCase();
      const absolute = ch === cmd;
      i += 1;

      const expected = expectedParamCount(cmd);
      if (expected === 0) {
        // Z/z takes no parameters and never repeats.
        segments.push({ cmd, absolute, params: [], index: startIndex });
        continue;
      }

      const first = readParams(d, i, expected, cmd, segments.length + 1);
      i = first.nextIndex;
      if (first.error) {
        return { segments, error: first.error };
      }
      segments.push({ cmd, absolute, params: first.values, index: startIndex });

      // Implicit repetition: another full parameter set follows as a new segment.
      let repCmd = cmd;
      for (;;) {
        let j = i;
        while (j < len && isWsComma(d[j])) {
          j += 1;
        }
        if (j >= len) break;
        const nextCh = d[j];
        if (COMMAND_RE.test(nextCh)) break;
        if (!isNumberStart(nextCh)) {
          return {
            segments,
            error: {
              index: j,
              message: `Unexpected character '${nextCh}' at position ${j}`,
              code: 'unexpected-char',
            },
          };
        }
        // Repeated coordinate pairs after M/m become L/l.
        if (repCmd === 'M') repCmd = 'L';
        const rep = readParams(d, j, expected, repCmd, segments.length + 1);
        i = rep.nextIndex;
        if (rep.error) {
          return { segments, error: rep.error };
        }
        segments.push({ cmd: repCmd, absolute, params: rep.values, index: j });
      }
      continue;
    }

    return {
      segments,
      error: {
        index: startIndex,
        message: `Unexpected character '${ch}' at position ${startIndex}`,
        code: 'unexpected-char',
      },
    };
  }

  return { segments };
}

function isWsComma(ch: string): boolean {
  return ch === ' ' || ch === ',' || ch === '\t' || ch === '\n' || ch === '\r';
}

function isNumberStart(ch: string): boolean {
  return (ch >= '0' && ch <= '9') || ch === '+' || ch === '-' || ch === '.';
}

function readParams(
  d: string,
  i: number,
  expected: number,
  cmd: string,
  commandOrdinal: number,
): { values: number[]; nextIndex: number; error?: PathParseError } {
  const values: number[] = [];
  let pos = i;

  for (let k = 0; k < expected; k += 1) {
    while (pos < d.length && isWsComma(d[pos])) {
      pos += 1;
    }
    if (pos >= d.length) {
      return {
        values,
        nextIndex: pos,
        error: {
          index: pos,
          message: `Missing parameter ${k + 1} of ${expected}`,
          code: 'missing-params',
          command: commandOrdinal,
          cmd,
        },
      };
    }

    // Arc flags (large-arc, sweep) are single characters '0' or '1'.
    if (cmd === 'A' && (k === 3 || k === 4)) {
      const flagChar = d[pos];
      if (flagChar !== '0' && flagChar !== '1') {
        return {
          values,
          nextIndex: pos,
          error: {
            index: pos,
            message: `Invalid arc flag '${flagChar}' at position ${pos}`,
            code: 'invalid-flag',
            command: commandOrdinal,
            cmd,
          },
        };
      }
      values.push(flagChar === '1' ? 1 : 0);
      pos += 1;
      continue;
    }

    const num = readNumber(d, pos);
    if (num.error) {
      return {
        values,
        nextIndex: num.nextIndex,
        error: {
          index: num.error.index,
          message: num.error.message,
          code: 'invalid-number',
          command: commandOrdinal,
          cmd,
        },
      };
    }
    values.push(num.value);
    pos = num.nextIndex;
  }

  return { values, nextIndex: pos };
}

function readNumber(
  d: string,
  i: number,
): { value: number; nextIndex: number; error?: { index: number; message: string } } {
  let pos = i;
  const len = d.length;

  if (pos < len && (d[pos] === '+' || d[pos] === '-')) {
    pos += 1;
  }

  let hasDigits = false;
  let hasDot = false;

  while (pos < len && d[pos] >= '0' && d[pos] <= '9') {
    hasDigits = true;
    pos += 1;
  }

  if (pos < len && d[pos] === '.') {
    hasDot = true;
    pos += 1;
    while (pos < len && d[pos] >= '0' && d[pos] <= '9') {
      hasDigits = true;
      pos += 1;
    }
  }

  if (pos < len && (d[pos] === 'e' || d[pos] === 'E')) {
    const expStart = pos;
    pos += 1;
    if (pos < len && (d[pos] === '+' || d[pos] === '-')) {
      pos += 1;
    }
    let expDigits = false;
    while (pos < len && d[pos] >= '0' && d[pos] <= '9') {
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

  const str = d.slice(i, pos);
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

function expectedParamCount(cmd: string): number {
  switch (cmd) {
    case 'M':
    case 'L':
      return 2;
    case 'H':
    case 'V':
      return 1;
    case 'C':
      return 6;
    case 'S':
      return 4; // implied first control point
    case 'Q':
      return 4;
    case 'T':
      return 2; // implied control point
    case 'A':
      return ARC_PARAMS;
    case 'Z':
      return 0;
    default:
      return 0;
  }
}

/* ------------------------------------------------------------------ */
/* Helpers for pathBounds                                             */
/* ------------------------------------------------------------------ */

function updateBBox(bbox: PathBBox, x: number, y: number): void {
  if (x < bbox.left) bbox.left = x;
  if (x > bbox.right) bbox.right = x;
  if (y < bbox.top) bbox.top = y;
  if (y > bbox.bottom) bbox.bottom = y;
}

/** Extreme t values of a cubic Bezier derivative in (0, 1). */
function cubicExtremes(p0: number, p1: number, p2: number, p3: number): number[] {
  // B'(t) = 3*(p3 - 3*p2 + 3*p1 - p0)*t^2 + 6*(p2 - 2*p1 + p0)*t + 3*(p1 - p0)
  const A = 3 * (p3 - 3 * p2 + 3 * p1 - p0);
  const B = 6 * (p2 - 2 * p1 + p0);
  const C = 3 * (p1 - p0);
  const roots: number[] = [];

  if (Math.abs(A) < 1e-12) {
    if (Math.abs(B) > 1e-12) {
      const t = -C / B;
      if (t > 0 && t < 1) roots.push(t);
    }
  } else {
    const disc = B * B - 4 * A * C;
    if (disc >= 0) {
      const sqrtDisc = Math.sqrt(disc);
      for (const t of [(-B - sqrtDisc) / (2 * A), (-B + sqrtDisc) / (2 * A)]) {
        if (t > 0 && t < 1) roots.push(t);
      }
    }
  }
  return roots;
}

/** Extreme t values of a quadratic Bezier derivative in (0, 1). */
function quadExtremes(p0: number, p1: number, p2: number): number[] {
  const denom = p2 - 2 * p1 + p0;
  if (Math.abs(denom) < 1e-12) return [];
  const t = (p0 - p1) / denom;
  if (t > 0 && t < 1) return [t];
  return [];
}

function cubicPoint(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const omt = 1 - t;
  return omt * omt * omt * p0 + 3 * omt * omt * t * p1 + 3 * omt * t * t * p2 + t * t * t * p3;
}

function quadPoint(p0: number, p1: number, p2: number, t: number): number {
  const omt = 1 - t;
  return omt * omt * p0 + 2 * omt * t * p1 + t * t * p2;
}

/* ------------------------------------------------------------------ */
/* Arc bounding box                                                   */
/* ------------------------------------------------------------------ */

export function arcToCenter(
  x1: number,
  y1: number,
  rx: number,
  ry: number,
  xAxisRotation: number,
  largeArcFlag: number,
  sweepFlag: number,
  x2: number,
  y2: number,
): { cx: number; cy: number; startAngle: number; endAngle: number; sweep: number } | null {
  const dx = x1 - x2;
  const dy = y1 - y2;
  const cosRot = Math.cos(xAxisRotation);
  const sinRot = Math.sin(xAxisRotation);
  const x1p = cosRot * (dx / 2) + sinRot * (dy / 2);
  const y1p = -sinRot * (dx / 2) + cosRot * (dy / 2);

  let rxAdj = Math.abs(rx);
  let ryAdj = Math.abs(ry);
  const lambda = (x1p * x1p) / (rxAdj * rxAdj) + (y1p * y1p) / (ryAdj * ryAdj);
  if (lambda > 1) {
    const sqrtLambda = Math.sqrt(lambda);
    rxAdj *= sqrtLambda;
    ryAdj *= sqrtLambda;
  }

  const sign = largeArcFlag === sweepFlag ? -1 : 1;
  const numerator =
    rxAdj * rxAdj * ryAdj * ryAdj - rxAdj * rxAdj * y1p * y1p - ryAdj * ryAdj * x1p * x1p;
  const denominator = rxAdj * rxAdj * y1p * y1p + ryAdj * ryAdj * x1p * x1p;
  const coef = denominator === 0 ? 0 : numerator / denominator;
  const coefSqrt = Math.sqrt(Math.max(0, coef));
  const cxp = (sign * coefSqrt * (rxAdj * y1p)) / ryAdj;
  const cyp = (sign * coefSqrt * -(ryAdj * x1p)) / rxAdj;

  const cx = cosRot * cxp - sinRot * cyp + (x1 + x2) / 2;
  const cy = sinRot * cxp + cosRot * cyp + (y1 + y2) / 2;

  const vec1x = (x1p - cxp) / rxAdj;
  const vec1y = (y1p - cyp) / ryAdj;
  const vec2x = (-x1p - cxp) / rxAdj;
  const vec2y = (-y1p - cyp) / ryAdj;

  const angle1 = Math.atan2(vec1y, vec1x);
  let angle2 = Math.atan2(vec2y, vec2x);

  if (sweepFlag === 0 && angle2 > angle1) angle2 -= 2 * Math.PI;
  if (sweepFlag === 1 && angle2 < angle1) angle2 += 2 * Math.PI;

  const sweep = angle2 - angle1;
  return { cx, cy, startAngle: angle1, endAngle: angle2, sweep };
}

function addArcBounds(
  bbox: PathBBox,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotation: number,
  startAngle: number,
  sweep: number,
): void {
  const endAngle = startAngle + sweep;
  const absSweep = Math.abs(sweep);
  const checkAngles: number[] = [];

  const norm = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);

  const cardinalAngles = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
  const sNorm = norm(startAngle);
  const eNorm = norm(endAngle);

  for (const ca of cardinalAngles) {
    const caNorm = norm(ca);
    let inSweep = false;
    if (sweep > 0) {
      if (sNorm <= eNorm) {
        inSweep = caNorm >= sNorm && caNorm <= eNorm;
      } else {
        inSweep = caNorm >= sNorm || caNorm <= eNorm;
      }
    } else {
      if (sNorm >= eNorm) {
        inSweep = caNorm <= sNorm && caNorm >= eNorm;
      } else {
        inSweep = caNorm <= sNorm || caNorm >= eNorm;
      }
    }
    if (inSweep) checkAngles.push(caNorm);
  }

  checkAngles.push(sNorm);
  checkAngles.push(eNorm);

  const steps = Math.ceil(absSweep / (Math.PI / 4)) + 1;
  for (let s = 1; s <= steps; s += 1) {
    checkAngles.push(norm(startAngle + sweep * (s / steps)));
  }

  for (const angle of checkAngles) {
    const x =
      cx + rx * Math.cos(angle) * Math.cos(rotation) - ry * Math.sin(angle) * Math.sin(rotation);
    const y =
      cy + rx * Math.cos(angle) * Math.sin(rotation) + ry * Math.sin(angle) * Math.cos(rotation);
    updateBBox(bbox, x, y);
  }
}

/* ------------------------------------------------------------------ */
/* pathBounds                                                         */
/* ------------------------------------------------------------------ */

export function pathBounds(d: string): PathBBox | null {
  if (!d || !d.trim()) return null;

  const result = parsePathData(d);
  if (result.error || result.segments.length === 0) return null;

  const bbox: PathBBox = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };

  let cx = 0;
  let cy = 0;
  let subpathStartX = 0;
  let subpathStartY = 0;
  let lastCtrlX = 0;
  let lastCtrlY = 0;
  let hasCtrl = false;

  for (const seg of result.segments) {
    const { cmd, absolute, params } = seg;

    switch (cmd) {
      case 'M': {
        for (let k = 0; k < params.length; k += 2) {
          const x = absolute ? params[k] : cx + params[k];
          const y = absolute ? params[k + 1] : cy + params[k + 1];
          updateBBox(bbox, x, y);
          cx = x;
          cy = y;
          if (k === 0) {
            subpathStartX = cx;
            subpathStartY = cy;
          }
        }
        hasCtrl = false;
        break;
      }
      case 'L': {
        for (let k = 0; k < params.length; k += 2) {
          const x = absolute ? params[k] : cx + params[k];
          const y = absolute ? params[k + 1] : cy + params[k + 1];
          updateBBox(bbox, x, y);
          cx = x;
          cy = y;
        }
        hasCtrl = false;
        break;
      }
      case 'H': {
        for (const x of params) {
          const nx = absolute ? x : cx + x;
          updateBBox(bbox, nx, cy);
          cx = nx;
        }
        hasCtrl = false;
        break;
      }
      case 'V': {
        for (const y of params) {
          const ny = absolute ? y : cy + y;
          updateBBox(bbox, cx, ny);
          cy = ny;
        }
        hasCtrl = false;
        break;
      }
      case 'C': {
        for (let k = 0; k < params.length; k += 6) {
          const x1 = absolute ? params[k] : cx + params[k];
          const y1 = absolute ? params[k + 1] : cy + params[k + 1];
          const x2 = absolute ? params[k + 2] : cx + params[k + 2];
          const y2 = absolute ? params[k + 3] : cy + params[k + 3];
          const x = absolute ? params[k + 4] : cx + params[k + 4];
          const y = absolute ? params[k + 5] : cy + params[k + 5];

          updateBBox(bbox, cx, cy);
          updateBBox(bbox, x, y);

          for (const t of cubicExtremes(cx, x1, x2, x)) {
            updateBBox(bbox, cubicPoint(cx, x1, x2, x, t), cubicPoint(cy, y1, y2, y, t));
          }
          for (const t of cubicExtremes(cy, y1, y2, y)) {
            updateBBox(bbox, cubicPoint(cx, x1, x2, x, t), cubicPoint(cy, y1, y2, y, t));
          }

          cx = x;
          cy = y;
          lastCtrlX = x2;
          lastCtrlY = y2;
          hasCtrl = true;
        }
        break;
      }
      case 'S': {
        for (let k = 0; k < params.length; k += 4) {
          const x1 = hasCtrl ? 2 * cx - lastCtrlX : cx;
          const y1 = hasCtrl ? 2 * cy - lastCtrlY : cy;
          const x2 = absolute ? params[k] : cx + params[k];
          const y2 = absolute ? params[k + 1] : cy + params[k + 1];
          const x = absolute ? params[k + 2] : cx + params[k + 2];
          const y = absolute ? params[k + 3] : cy + params[k + 3];

          updateBBox(bbox, cx, cy);
          updateBBox(bbox, x, y);

          for (const t of cubicExtremes(cx, x1, x2, x)) {
            updateBBox(bbox, cubicPoint(cx, x1, x2, x, t), cubicPoint(cy, y1, y2, y, t));
          }
          for (const t of cubicExtremes(cy, y1, y2, y)) {
            updateBBox(bbox, cubicPoint(cx, x1, x2, x, t), cubicPoint(cy, y1, y2, y, t));
          }

          cx = x;
          cy = y;
          lastCtrlX = x2;
          lastCtrlY = y2;
          hasCtrl = true;
        }
        break;
      }
      case 'Q': {
        for (let k = 0; k < params.length; k += 4) {
          const x1 = absolute ? params[k] : cx + params[k];
          const y1 = absolute ? params[k + 1] : cy + params[k + 1];
          const x = absolute ? params[k + 2] : cx + params[k + 2];
          const y = absolute ? params[k + 3] : cy + params[k + 3];

          updateBBox(bbox, cx, cy);
          updateBBox(bbox, x, y);

          for (const t of quadExtremes(cx, x1, x)) {
            updateBBox(bbox, quadPoint(cx, x1, x, t), cy);
          }
          for (const t of quadExtremes(cy, y1, y)) {
            updateBBox(bbox, cx, quadPoint(cy, y1, y, t));
          }

          cx = x;
          cy = y;
          lastCtrlX = x1;
          lastCtrlY = y1;
          hasCtrl = true;
        }
        break;
      }
      case 'T': {
        for (let k = 0; k < params.length; k += 2) {
          const x1 = hasCtrl ? 2 * cx - lastCtrlX : cx;
          const y1 = hasCtrl ? 2 * cy - lastCtrlY : cy;
          const x = absolute ? params[k] : cx + params[k];
          const y = absolute ? params[k + 1] : cy + params[k + 1];

          updateBBox(bbox, cx, cy);
          updateBBox(bbox, x, y);

          for (const t of quadExtremes(cx, x1, x)) {
            updateBBox(bbox, quadPoint(cx, x1, x, t), cy);
          }
          for (const t of quadExtremes(cy, y1, y)) {
            updateBBox(bbox, cx, quadPoint(cy, y1, y, t));
          }

          cx = x;
          cy = y;
          lastCtrlX = x1;
          lastCtrlY = y1;
          hasCtrl = true;
        }
        break;
      }
      case 'A': {
        for (let k = 0; k < params.length; k += ARC_PARAMS) {
          const rx = Math.abs(params[k]);
          const ry = Math.abs(params[k + 1]);
          const rotation = (params[k + 2] * Math.PI) / 180;
          const largeArcFlag = params[k + 3] !== 0 ? 1 : 0;
          const sweepFlag = params[k + 4] !== 0 ? 1 : 0;
          const x = absolute ? params[k + 5] : cx + params[k + 5];
          const y = absolute ? params[k + 6] : cy + params[k + 6];

          updateBBox(bbox, cx, cy);
          updateBBox(bbox, x, y);

          if (rx > 0 && ry > 0) {
            const center = arcToCenter(cx, cy, rx, ry, rotation, largeArcFlag, sweepFlag, x, y);
            if (center) {
              addArcBounds(
                bbox,
                center.cx,
                center.cy,
                rx,
                ry,
                rotation,
                center.startAngle,
                center.sweep,
              );
            }
          }

          cx = x;
          cy = y;
          hasCtrl = false;
        }
        break;
      }
      case 'Z': {
        cx = subpathStartX;
        cy = subpathStartY;
        break;
      }
    }
  }

  if (!Number.isFinite(bbox.left)) return null;
  return bbox;
}

/* ------------------------------------------------------------------ */
/* translatePathData                                                  */
/* ------------------------------------------------------------------ */

export function translatePathData(d: string, dx: number, dy: number): string {
  if (!d || !d.trim()) return d;

  const result = parsePathData(d);
  if (result.error || result.segments.length === 0) return d;

  const out: string[] = [];
  let sawFirstM = false;

  for (const seg of result.segments) {
    const { cmd, absolute, params } = seg;
    const commandStr = absolute ? cmd : cmd.toLowerCase();
    const p = [...params];

    if (cmd === 'M' || cmd === 'L') {
      // Per SVG spec: if the path starts with 'm', its first coordinate pair
      // is treated as absolute.
      const isInitialM = !sawFirstM && cmd === 'M' && !absolute;
      sawFirstM = sawFirstM || cmd === 'M';

      for (let k = 0; k < p.length; k += 2) {
        const treatAsAbsolute = absolute || (isInitialM && k === 0);
        if (treatAsAbsolute) {
          p[k] += dx;
          p[k + 1] += dy;
        }
      }
    } else if (cmd === 'H') {
      if (absolute) {
        for (let k = 0; k < p.length; k += 1) p[k] += dx;
      }
    } else if (cmd === 'V') {
      if (absolute) {
        for (let k = 0; k < p.length; k += 1) p[k] += dy;
      }
    } else if (cmd === 'C' || cmd === 'S') {
      if (absolute) {
        for (let k = 0; k < p.length; k += 2) {
          p[k] += dx;
          p[k + 1] += dy;
        }
      }
    } else if (cmd === 'Q' || cmd === 'T') {
      if (absolute) {
        for (let k = 0; k < p.length; k += 2) {
          p[k] += dx;
          p[k + 1] += dy;
        }
      }
    } else if (cmd === 'A') {
      if (absolute) {
        // rx ry rotation flag flag x y — only x and y are displaced.
        p[5] += dx;
        p[6] += dy;
      }
    }

    out.push(commandStr + (p.length > 0 ? ' ' : '') + p.map(formatNumber).join(' '));
  }

  return out.join(' ');
}

/* ------------------------------------------------------------------ */
/* scalePathData                                                      */
/* ------------------------------------------------------------------ */

/**
 * Scale path data by (sx, sy) around origin (ox, oy).
 *
 * Rules (SVG path scaling):
 * - Absolute commands: p' = o + (p - o) * s  (x uses sx/ox, y uses sy/oy)
 * - Relative commands: p' = p * s
 * - Initial 'm' first coordinate pair is treated as absolute (SVG spec),
 *   same as translatePathData.
 * - H: absolute scales x around ox; relative multiplies by sx.
 * - V: absolute scales y around oy; relative multiplies by sy.
 * - M/L/C/S/Q/T: scale coordinate pairs (all params are pairs).
 * - A (arc) params: [rx, ry, rotation, largeArc, sweep, x, y]
 *   - rx' = rx * |sx|, ry' = ry * |sy| (radii stay non-negative)
 *   - rotation and largeArc unchanged
 *   - sweep flag inverted when sx * sy < 0 (negative scale = reflection
 *     flips sweep direction)
 *   - endpoint x,y scaled like absolute/relative coordinates
 *
 * LIMITATION: when x-axis-rotation ≠ 0 AND the scale is non-uniform
 * (|sx| ≠ |sy|), the result is an approximation (rx/ry scaled only);
 * an exact transform would require converting the arc to cubics.
 *
 * Returns the original string unchanged for empty/invalid input
 * (same as translatePathData).
 */
export function scalePathData(d: string, sx: number, sy: number, ox: number, oy: number): string {
  if (!d || !d.trim()) return d;

  const result = parsePathData(d);
  if (result.error || result.segments.length === 0) return d;

  const out: string[] = [];
  let sawFirstM = false;
  const flipSweep = sx * sy < 0;

  for (const seg of result.segments) {
    const { cmd, absolute, params } = seg;
    const commandStr = absolute ? cmd : cmd.toLowerCase();
    const p = [...params];

    if (cmd === 'M' || cmd === 'L') {
      // Per SVG spec: if the path starts with 'm', its first coordinate pair
      // is treated as absolute.
      const isInitialM = !sawFirstM && cmd === 'M' && !absolute;
      sawFirstM = sawFirstM || cmd === 'M';

      for (let k = 0; k < p.length; k += 2) {
        const treatAsAbsolute = absolute || (isInitialM && k === 0);
        if (treatAsAbsolute) {
          p[k] = ox + (p[k] - ox) * sx;
          p[k + 1] = oy + (p[k + 1] - oy) * sy;
        } else {
          p[k] *= sx;
          p[k + 1] *= sy;
        }
      }
    } else if (cmd === 'H') {
      for (let k = 0; k < p.length; k += 1) {
        if (absolute) {
          p[k] = ox + (p[k] - ox) * sx;
        } else {
          p[k] *= sx;
        }
      }
    } else if (cmd === 'V') {
      for (let k = 0; k < p.length; k += 1) {
        if (absolute) {
          p[k] = oy + (p[k] - oy) * sy;
        } else {
          p[k] *= sy;
        }
      }
    } else if (cmd === 'C' || cmd === 'S' || cmd === 'Q' || cmd === 'T') {
      for (let k = 0; k < p.length; k += 2) {
        if (absolute) {
          p[k] = ox + (p[k] - ox) * sx;
          p[k + 1] = oy + (p[k + 1] - oy) * sy;
        } else {
          p[k] *= sx;
          p[k + 1] *= sy;
        }
      }
    } else if (cmd === 'A') {
      // rx ry rotation largeArc sweep x y
      p[0] *= Math.abs(sx);
      p[1] *= Math.abs(sy);
      // p[2] rotation unchanged, p[3] largeArc unchanged
      if (flipSweep) {
        p[4] = p[4] === 0 ? 1 : 0;
      }
      if (absolute) {
        p[5] = ox + (p[5] - ox) * sx;
        p[6] = oy + (p[6] - oy) * sy;
      } else {
        p[5] *= sx;
        p[6] *= sy;
      }
    }

    out.push(commandStr + (p.length > 0 ? ' ' : '') + p.map(formatNumber).join(' '));
  }

  return out.join(' ');
}

/* ------------------------------------------------------------------ */
/* validatePathData                                                   */
/* ------------------------------------------------------------------ */

/** Result of validating a path `d` attribute. */
export type PathValidationResult = { ok: true } | { ok: false; index: number; message: string };

/**
 * Validate an SVG path `d` string, returning `ok` or a short Spanish
 * error message with the index of the offending position.
 *
 * Requires a non-empty path that parses with the full SVG grammar and
 * starts with a moveto (M/m).
 */
export function validatePathData(d: string): PathValidationResult {
  if (!d.trim()) {
    return { ok: false, index: 0, message: 'La ruta está vacía' };
  }

  const result = parsePathData(d);
  if (result.error) {
    const e = result.error;
    if (e.code === 'missing-params') {
      return {
        ok: false,
        index: e.index,
        message: `Comando ${e.command} (${e.cmd}): faltan parámetros`,
      };
    }
    if (e.code === 'invalid-number') {
      return {
        ok: false,
        index: e.index,
        message: `Comando ${e.command} (${e.cmd}): número inválido`,
      };
    }
    if (e.code === 'invalid-flag') {
      return {
        ok: false,
        index: e.index,
        message: `Comando ${e.command} (${e.cmd}): flag debe ser 0 o 1`,
      };
    }
    return {
      ok: false,
      index: e.index,
      message: `Carácter inesperado '${d[e.index]}' en la posición ${e.index}`,
    };
  }

  let i = 0;
  while (i < d.length && isWsComma(d[i])) {
    i += 1;
  }
  const first = d[i];
  if (first !== 'M' && first !== 'm') {
    return { ok: false, index: i, message: 'Debe empezar por un moveto (M o m)' };
  }

  return { ok: true };
}
