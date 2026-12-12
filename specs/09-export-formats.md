# 09 — Export Formats

## Goal

Let the user export the current document as SVG (with animations), as raster images (PNG, WebP, JPEG), or as a vector PDF suitable for printing — all from the editor, without external tools.

## Expected behaviors

- The export dialog offers the five formats with appropriate settings per format.
- Raster and PDF exports match the preview of the static base state.
- Animated content exports fully only as SVG; other formats capture the base (non-animating) state.
- Reference images are excluded from every export unless the user explicitly includes them.
- Exports never require an account or network service.

## Functions and expected outcomes

| Function                         | Expected outcome                                                                                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Export SVG                       | A valid, self-contained `.svg` file downloads, renders identically outside the app, and includes animation definitions so it plays when opened in a browser. |
| Export PNG                       | A `.png` file downloads at the chosen pixel dimensions (scale factor or explicit size), matching the preview of the static state.                            |
| Export WebP                      | A `.webp` file downloads with the same dimensions/quality behavior as PNG.                                                                                   |
| Export JPEG                      | A `.jpg` file downloads; transparent areas are flattened to a configurable background color (default white), since JPEG has no alpha.                        |
| Export PDF (vector)              | A `.pdf` downloads in which SVG content remains vector paths — scales to any paper size without pixelation for printing.                                     |
| Set export size / scale          | Raster dimensions update as requested; output reflects the exact chosen size.                                                                                |
| Set raster quality               | PNG/WebP/JPEG quality settings apply to the downloaded file.                                                                                                 |
| Include/exclude reference images | Off by default; when on, the reference image appears in raster/PDF exports (never as vector content in SVG).                                                 |
| Export error handling            | Invalid states (empty document, unsupported content) produce a clear message instead of a corrupt file.                                                      |

## Constraints

- Vector PDF and raster encodings are heavy jobs; when the optional WASM module ([08](08-wasm-vector-module.md)) is absent, a JS/host implementation or a clearly messaged limitation applies.
- Auto-trace is not part of export (see [10 — Auto-Trace (Tentative)](10-auto-trace-tentative.md)).

## Progress markers

- [x] SVG export includes animations and plays in an external browser.
- [x] PNG, WebP, JPEG exports match the preview at requested dimensions.
- [x] JPEG transparency flattening behaves as specified.
- [ ] Vector PDF exports print without pixelation (paths verified as vectors) — structural verification done automatically (6/6 xref offsets resolve, vector stroke operators, zero images with refs OFF); the print judgment is human (T8, checklist `pendiente-pruebas/07-fase5-export.md`, case A5).
- [x] Reference images excluded by default across all formats.
- [x] Empty/invalid export states show clear errors.
