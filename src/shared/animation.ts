/**
 * shared/animation.ts — Animation draft validation.
 *
 * Hand-rolled checks (no dependencies), in the style of validatePathData:
 * returns an array of short Spanish messages; an empty array means valid.
 *
 * Pure module: no DOM dependency. Reusable by host, worker, and MCP layers.
 *
 * Strict TypeScript. No `any`.
 */

import type { Point } from './geometry/points.js';
import type { AnimationDraft, AnimationEasing, AnimationTiming } from './model.js';

/** Known animation types (anything else is rejected). */
const ANIMATION_TYPES: ReadonlySet<string> = new Set<string>([
  'translate',
  'scale',
  'rotate',
  'opacity',
  'color',
]);

/** Allowed easing curves. */
const EASINGS: ReadonlySet<string> = new Set<AnimationEasing>([
  'linear',
  'ease',
  'ease-in',
  'ease-out',
  'ease-in-out',
]);

/**
 * Validate an animation draft (an `Animation` without its `id`).
 *
 * Returns an array of short Spanish error messages; empty = valid. Checks:
 * known type, timing invariants (duration > 0, delay >= 0, repeat integer
 * >= 1 or 'infinite', known easing, `alternate` boolean when present), and
 * per-type values (opacity in 0..1, non-empty colors + 'fill'|'stroke'
 * property, finite points/angles, `rotate` pivot `center` finite when
 * present — absent ≡ bbox center, T-B1).
 */
export function validateAnimation(input: AnimationDraft): string[] {
  const errors: string[] = [];

  if (!ANIMATION_TYPES.has(String(input.type))) {
    errors.push('Tipo de animación no válido');
    return errors;
  }

  const timing: AnimationTiming | undefined = input.timing;
  if (!timing || typeof timing !== 'object') {
    errors.push('Temporización no válida');
    return errors;
  }
  if (!Number.isFinite(timing.durationMs) || timing.durationMs <= 0) {
    errors.push('La duración debe ser un número mayor que 0');
  }
  if (!Number.isFinite(timing.delayMs) || timing.delayMs < 0) {
    errors.push('El retraso debe ser un número mayor o igual que 0');
  }
  if (timing.repeat !== 'infinite' && (!Number.isInteger(timing.repeat) || timing.repeat < 1)) {
    errors.push('La repetición debe ser un entero mayor o igual que 1 o "infinite"');
  }
  if (!EASINGS.has(String(timing.easing))) {
    errors.push('Easing no válido');
  }
  if (timing.alternate !== undefined && typeof timing.alternate !== 'boolean') {
    errors.push('El campo "alternate" debe ser un booleano');
  }

  switch (input.type) {
    case 'translate':
    case 'scale':
      validatePoint(input.from, 'inicial', errors);
      validatePoint(input.to, 'final', errors);
      break;
    case 'rotate':
      if (!Number.isFinite(input.from)) {
        errors.push('El ángulo inicial debe ser un número finito');
      }
      if (!Number.isFinite(input.to)) {
        errors.push('El ángulo final debe ser un número finito');
      }
      // Pivot (T-B1): optional; absent ≡ bbox center. When present, x/y finite.
      if (input.center !== undefined) {
        validatePoint(input.center, 'centro de rotación', errors);
      }
      break;
    case 'opacity':
      if (!Number.isFinite(input.from) || input.from < 0 || input.from > 1) {
        errors.push('La opacidad inicial debe estar entre 0 y 1');
      }
      if (!Number.isFinite(input.to) || input.to < 0 || input.to > 1) {
        errors.push('La opacidad final debe estar entre 0 y 1');
      }
      break;
    case 'color':
      if (input.property !== 'fill' && input.property !== 'stroke') {
        errors.push('La propiedad debe ser "fill" o "stroke"');
      }
      if (typeof input.from !== 'string' || input.from.trim() === '') {
        errors.push('El color inicial no puede estar vacío');
      }
      if (typeof input.to !== 'string' || input.to.trim() === '') {
        errors.push('El color final no puede estar vacío');
      }
      break;
  }

  return errors;
}

/** Check that a from/to point has finite x and y. */
function validatePoint(value: Point, label: string, errors: string[]): void {
  if (
    !value ||
    typeof value !== 'object' ||
    !Number.isFinite(value.x) ||
    !Number.isFinite(value.y)
  ) {
    errors.push(`El punto ${label} debe tener x e y numéricos`);
  }
}
