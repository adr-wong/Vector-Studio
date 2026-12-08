# Phase 3 — Animations

**Maps to:** M3 · spec 03
**Status:** done (2026-12-07)

## Design decisions (approved 2026-12-07)

- Export technology: SMIL native SVG (`<animate>`, `<animateTransform>` tags embedded in the element markup). No JavaScript, no CSS keyframes in the exported file.
- UI placement: playback controls (play / stop / restart) live on the Preview pane (center column); the animation list is a new section in the right panel, below the property inspector for the selected element.
- Implementation strategy: build one animation type end-to-end first (opacity fade: add → preview → export → plays in browser), get human validation, then add the remaining types (translate, scale, rotate, color) on top of the proven base.

## Combination rule (multiple animations on one element)

Scope: the rule applies **per element**. Animations are applied in `element.animations` list order — the order in which they were added in the animation list panel.

- **Non-transform animations** (`opacity`, `color`) each target their own attribute (`opacity`, `fill`, `stroke`). They are fully independent of each other and of the transform animations: no interaction, no ordering constraint, nothing is dropped or merged.
- **Transform animations** (`translate`, `rotate`, `scale`) compose as a matrix product **in list order**:

  ```
  base · A₁ · A₂ · … · Aₙ
  ```

  The **last** entry of the list is applied **first** to the point (it is the innermost factor).
- **Emission order = list order**, identically in the editor preview and in the exported SVG (both locked by tests: `src/host/ui/preview.test.ts`, `src/host/ui/export.test.ts`).

Practical examples (human-verified in Chromium 2026-12-07, on a rectangle):

- List `[translate, rotate]` → product `T·R` → the element spins in place while its center translates linearly → **straight-line path while rotating**.
- List `[rotate, translate]` → product `R·T` → the displacement is applied in the inner frame and then rotated → **spiral path** (the direction of movement rotates along with the animated rotation; the exact spiral shape depends on the relation between rotation range, distance and duration — intentionally not analyzed further).

Additional notes:

- The scale recipe internally uses a fixed 3-node chain `T(+c), S, T(−c)`. When scale participates in a multi-animation list, its chain occupies **one list slot** in the order given above (the three nodes stay contiguous and are never split by other animations).
- The rotation compensation applied to translate deltas (`R(−θ)` with `θ` = the STATIC `rotation` property only) does **not** account for an animated rotation in the same list. That is precisely what produces the spiral in `[rotate, translate]` — it is expected behavior, not a bug.

## Goal

Elements can carry basic animations that preview in the editor and play in any standard browser after export.

## Entry criteria

- Phase 2 accepted (reference images complete).

## Work items (from [spec 03](../specs/03-animations.md))

- Animation model attached to elements/groups: translate, scale, rotate, opacity, color transitions.
- Timing controls: duration, delay, repeat (finite/infinite), simple easing.
- Animation list per element: add, edit, remove; static state restored on removal.
- Preview controls: play / stop / restart in the editor.
- Deterministic behavior for multiple animations on one element (document the combination rule).
- Export embeds animations; base state still renders when animation is off.

## AI-agent activities

- Implement animation types incrementally (one end-to-end first, per spec marker).
- Generate browser-verification cases for exported animations.
- Review timing/combination rules against spec 03.

## Deliverables

- All listed animation types working end-to-end (add → preview → export → plays).
- Documented combination rule for multiple animations.
- Exported sample animations validated in an external browser.

## Exit criteria

- [x] All spec-03 progress markers checked.
- [x] Exported animated SVG plays in at least one external browser.
- [x] Removal of animation cleanly restores static state.
- [x] Human acceptance recorded; M3 tracking row updated.

## Verification evidence

- Unit tests: 391 passing across 15 test files (`npx vitest run` PASS; baseline 303 → +88).
- Typecheck: `npx tsc --noEmit` 0 errors.
- Combination rule documented in this plan (section above) and locked by 8 order tests (4 in `src/host/ui/preview.test.ts`, 4 in `src/host/ui/export.test.ts`).
- Browser validation: exported sample `/tmp/opencode/phase3-sample.svg` (real `SvgExporter` output) validated in Chromium via Playwright on 2026-12-07 — well-formed XML (zero parsererror), 9/9 animated elements changed between sample instants, all 5 types + both combination orders + animated text confirmed playing.
- Human acceptance round 1 (opacity end-to-end, checklist H-M3a–h): confirmed "tus pruebas pasaron" 2026-12-07.
- Human acceptance round 2 (5 types, checklist R2a–h): confirmed "las pruebas pasan" 2026-12-07; additionally reported the multi-animation order behavior (straight line for [move, rotate]; spiral for [rotate, move]) as observed, accepted behavior — human evidence for the combination rule.
