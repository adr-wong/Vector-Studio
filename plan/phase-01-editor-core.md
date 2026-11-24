# Phase 1 — Editor Core

**Maps to:** M1 · spec 02
**Status:** not started

## Goal

A user can create an SVG from a blank document, manipulate shapes and text, and export a file that renders identically outside the app.

## Entry criteria

- Phase 0 accepted (stack, layout, document model approved).

## Work items (from [spec 02](../specs/02-svg-editor.md))

- Document lifecycle: create, autosave working state, restore on reopen.
- Add elements: rect, ellipse, line, path/polygon, text.
- Selection, move, resize, rotate; property inspector (fill, stroke, opacity, font, coordinates) with live preview.
- Align/distribute/z-order; group/ungroup; duplicate; delete.
- Undo/redo covering every mutation.
- Zoom/pan (view-only, no coordinate changes).
- Import SVG file (reject invalid with clear message); export standalone SVG matching preview.
- "Save to library" entry point wired (full library behavior is Phase 4).

## AI-agent activities

- Implement work items against spec functions/expected-outcome table.
- Derive test cases directly from the spec's function table (happy paths + error paths).
- Review each change against spec 02 before acceptance.

## Deliverables

- Working editor covering all spec-02 functions.
- Test suite mapped to the spec function table.
- Phase review notes (AI review + human approval).

## Exit criteria

- [ ] All spec-02 progress markers checked.
- [ ] Import → edit → export round-trip passes without visual regression.
- [ ] Undo/redo verified for every mutation type.
- [ ] Out-of-scope guard: no boolean ops, no raster conversion, no accounts introduced.
- [ ] Human acceptance recorded; M1 tracking row updated.
