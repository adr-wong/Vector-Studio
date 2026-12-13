/**
 * shared/animation-presets.ts — Built-in animation preset catalog (spec 04,
 * plan/animation-improvements.md T-B2).
 *
 * The animation counterpart of `shape-presets.ts`: a small catalog of
 * ready-made animations that the library's Presets tab lists and applies to
 * the selected element, so the vaivén / péndulo swing of ticket 043 is one
 * click away instead of hand-configuring the animation editor. («Vaivén» y
 * «Péndulo» nombran el mismo preset del plan T-B2.)
 *
 * Entries are `AnimationDraft`s (no `id` — `DocumentGraph.addAnimation`
 * assigns a fresh one on apply) and are pure data: no DOM access. Every
 * entry passes `validateAnimation` (asserted by `animation-presets.test.ts`).
 *
 * The catalog carries NO rotation `center`: a preset is applied to elements
 * living anywhere in the document, so the pivot falls back to the target's
 * current bbox center (`center` absent ≡ bbox center, T-B1).
 *
 * Strict TypeScript. No `any`.
 */

import type { AnimationDraft } from './model.js';

/** A built-in animation preset: id, display name, category, and its animations. */
export interface AnimationPreset {
  id: string;
  name: string;
  category: string;
  /** Draft animations applied in order; the graph assigns fresh ids. */
  animations: readonly AnimationDraft[];
}

/**
 * Built-in animation preset catalog (spec 04).
 *
 * T-B2 (vaivén): the «Vaivén» preset is a `rotate` swing with
 * `alternate: true` and `repeat: 'infinite'`, so one SMIL node plays a full
 * out-and-back cycle — `durationMs` is the FULL cycle (1s out + 1s back,
 * human decision 2026-12-12), never a half-tramo.
 */
export const ANIMATION_PRESETS: readonly AnimationPreset[] = [
  {
    id: 'vaiven',
    name: 'Vaivén',
    category: 'loops',
    animations: [
      {
        type: 'rotate',
        from: -20,
        to: 20,
        timing: {
          durationMs: 2000, // Full cycle: 1000ms out + 1000ms back (Opción B).
          delayMs: 0,
          repeat: 'infinite',
          easing: 'ease-in-out',
          alternate: true,
        },
      },
    ],
  },
];

/**
 * Unique category names in catalog order.
 *
 * Same pattern as `SHAPE_PRESET_CATEGORIES` (shape-presets.ts): the
 * category browse/filter surface the library UI exposes, asserted by the
 * catalog tests, so it stays exported on purpose.
 */
export const ANIMATION_PRESET_CATEGORIES: readonly string[] = [
  ...new Set(ANIMATION_PRESETS.map((preset) => preset.category)),
];
