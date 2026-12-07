# Phase 2 — Reference Images

**Maps to:** M2 · spec 02 (reference-image functions)
**Status:** done (2026-12-07)

## Goal

Users can place an image on the canvas as a tracing aid — transform, dim, lock, and hide it — and manually draw SVG paths over it.

## Entry criteria

- Phase 1 accepted (editor core complete).

## Work items (from [spec 02](../specs/02-svg-editor.md))

- Import reference image from a file; invalid/unsupported files rejected with a clear message.
- Transform reference image: move and scale independently of SVG elements.
- Adjust opacity/dim so traced lines stand out.
- Lock (cannot be selected/moved) and hide (invisible on canvas) toggles.
- Z-ordering: default behind all elements, optionally between layers.
- Exclusion from exports by default across all formats.
- Ticket 008: preview must exclude reference images (clean output view).
- Clear separation: image import never converts content to paths (auto-trace remains tentative per [spec 10](../specs/10-auto-trace-tentative.md)).

## AI-agent activities

- Implement reference-image functions against the spec table.
- Test export exclusion (SVG, raster, PDF) and lock/hide behaviors.
- Review that no auto-trace capability creeps in (scope guard).

## Deliverables

- Working reference-image workflow: import → adjust → trace over → export without the image.
- Test evidence for exclusion-from-exports and lock/hide.

## Exit criteria

- [x] All spec-02 reference-image progress markers checked.
- [x] Import, transform, opacity, lock, hide, ordering all verified.
- [x] Reference images excluded from exports by default.
- [x] No auto-trace functionality introduced.
- [x] Human acceptance recorded; M2 tracking row updated.

## Verification evidence

- Unit tests: 303 passing across 13 test files (`npm test` PASS).
- Build: `npm run build` PASS (tsc --noEmit + vite build).
- Ticket 008 (preview excludes reference images): cerrado 2026-12-07.
- Code review REQUEST CHANGES → blocking findings fixed and re-verified (303 tests):
  autosave quota warning on localStorage save failure, 1 MB import cap
  (`MAX_REFERENCE_IMAGE_BYTES`), locked-reference guards (no select/move;
  geometry ignored while locked).
- Human acceptance H-M2a–h recorded 2026-12-07 (all pass). Note deferred suggestion: layers panel (future phase, not M2).

## Deferred / out of scope

- Deferred (user suggestion 2026-12-07): layers panel — hierarchical view of reference images + SVG elements with drag reorder. Not in M2; candidate for later phase.
