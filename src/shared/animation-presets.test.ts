/**
 * src/shared/animation-presets.test.ts — Built-in animation preset catalog
 * tests (spec 04, plan/animation-improvements.md T-B2).
 *
 * Structural checks (counts, ids, categories) plus the validation round-trip
 * every catalog entry must survive (`validateAnimation`), and the contract of
 * the «Vaivén» preset: a real vaivén — rotate with `alternate: true`,
 * `repeat: 'infinite'` and a FULL-cycle duration (out+return, decided 2026-12-12).
 */

import { describe, it, expect } from 'vitest';
import { ANIMATION_PRESETS, ANIMATION_PRESET_CATEGORIES } from './animation-presets.js';
import { validateAnimation } from './animation.js';
import type { AnimationDraft, AnimationTiming } from './model.js';

/** Fetch a preset by id, failing loudly instead of with a non-null assertion. */
function mustGet(id: string): (typeof ANIMATION_PRESETS)[number] {
  const preset = ANIMATION_PRESETS.find((entry) => entry.id === id);
  if (preset === undefined) throw new Error(`built-in animation preset "${id}" not found`);
  return preset;
}

/** The single animation of the vaivén preset. */
function vaivenAnimation(): AnimationDraft {
  const animations = mustGet('vaiven').animations;
  if (animations.length !== 1) throw new Error('expected exactly one vaivén animation');
  return animations[0];
}

describe('ANIMATION_PRESETS catalog', () => {
  it('contains at least the built-in Vaivén preset (T-B2)', () => {
    expect(ANIMATION_PRESETS.length).toBeGreaterThanOrEqual(1);
    expect(ANIMATION_PRESETS.map((preset) => preset.id)).toContain('vaiven');
  });

  it('has unique, non-empty ids', () => {
    const ids = ANIMATION_PRESETS.map((preset) => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id.length).toBeGreaterThan(0);
    }
  });

  it('every preset has non-empty name, category and at least one animation', () => {
    for (const preset of ANIMATION_PRESETS) {
      expect(preset.name.length).toBeGreaterThan(0);
      expect(preset.category.length).toBeGreaterThan(0);
      expect(preset.animations.length).toBeGreaterThan(0);
    }
  });

  it('exposes unique categories in catalog order', () => {
    expect(new Set(ANIMATION_PRESET_CATEGORIES).size).toBe(ANIMATION_PRESET_CATEGORIES.length);
    expect([...ANIMATION_PRESET_CATEGORIES]).toEqual([
      ...new Set(ANIMATION_PRESETS.map((preset) => preset.category)),
    ]);
  });

  it('every animation passes validateAnimation (round-trip de validación)', () => {
    for (const preset of ANIMATION_PRESETS) {
      for (const animation of preset.animations) {
        expect(validateAnimation(animation), preset.id).toEqual([]);
      }
    }
  });
});

describe('«Vaivén» built-in preset (T-B2)', () => {
  it('is a rotate vaivén: alternate true, infinite repeat, full-cycle duration', () => {
    const animation = vaivenAnimation();
    expect(animation.type).toBe('rotate');

    const timing: AnimationTiming = animation.timing;
    expect(timing.alternate).toBe(true);
    expect(timing.repeat).toBe('infinite');
    // durationMs = ciclo COMPLETO (ida + vuelta), decided 2026-12-12.
    expect(Number.isFinite(timing.durationMs)).toBe(true);
    expect(timing.durationMs).toBeGreaterThan(0);
    expect(timing.delayMs).toBe(0);
  });

  it('swings both ways (from ≠ to) so the vaivén is measurable', () => {
    const animation = vaivenAnimation();
    if (animation.type !== 'rotate') throw new Error('vaivén must be a rotate animation');
    expect(animation.from).not.toBe(animation.to);
    expect(Number.isFinite(animation.from)).toBe(true);
    expect(Number.isFinite(animation.to)).toBe(true);
    // No fixed pivot: the catalog cannot know the target geometry, so the
    // optional `center` stays absent (≡ bbox center, T-B1).
    expect(animation.center).toBeUndefined();
  });
});
