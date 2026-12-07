# Phase 2 — Reference Images

**Maps to:** M2 · spec 02 (reference-image functions)
**Status:** not started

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

- [ ] All spec-02 reference-image progress markers checked.
- [ ] Import, transform, opacity, lock, hide, ordering all verified.
- [ ] Reference images excluded from exports by default.
- [ ] No auto-trace functionality introduced.
- [ ] Human acceptance recorded; M2 tracking row updated.
