# Phase 5 — Export Formats

**Maps to:** M5 · spec 09
**Status:** not started

## Goal

The user exports the current document as SVG (with animations), PNG, WebP, JPEG, or a vector PDF for print — directly from the editor.

## Entry criteria

- Phase 4 accepted (library complete; document model stable).
- Basic SVG export from Phase 1 works; animations from Phase 3 are in place.

## Work items (from [spec 09](../specs/09-export-formats.md))

- Export dialog offering all five formats with per-format settings.
- SVG export includes animation definitions (plays in browser).
- PNG/WebP/JPEG export at chosen pixel dimensions (scale factor or explicit size).
- JPEG transparency flattening to configurable background (default white).
- Vector PDF export with content preserved as vector paths for print.
- Raster/PDF capture the static base state (not an animation frame).
- Reference images excluded from all exports unless explicitly included.
- Error handling: empty/unsupported states produce clear messages, not corrupt files.
- Heavy encodings may use the optional WASM module ([08](../specs/08-wasm-vector-module.md)) when present, otherwise host implementation or clearly messaged limitation.

## AI-agent activities

- Implement exporters against the spec function table.
- Generate verification cases: dimension accuracy, JPEG flattening, PDF vector-path check, reference exclusion.
- Compare each export visually against the preview.

## Deliverables

- All five export formats working with their settings.
- Vector PDF verified as true vectors (scales without pixelation).
- Error-path evidence.

## Exit criteria

- [ ] All spec-09 progress markers checked.
- [ ] Animated SVG plays in an external browser after export.
- [ ] PNG/WebP/JPEG match the preview at requested dimensions.
- [ ] Vector PDF prints without pixelation (paths verified as vectors).
- [ ] Reference images excluded by default across all formats.
- [ ] Human acceptance recorded; M5 tracking row updated.
