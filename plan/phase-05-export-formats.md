# Phase 5 — Export Formats

**Maps to:** M5 · spec 09
**Status:** implemented (2026-12-11) — all work items done, gates + Chromium validation green (Playwright evidence provisionally trusted while the human is away, see [pendiente-humano.md](pendiente-humano.md)); **acceptance pending human**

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

- [ ] All spec-09 progress markers checked — 5/6 marked at T7; the PDF-print marker is a human marker (T8).
- [x] Animated SVG plays in an external browser after export.
- [x] PNG/WebP/JPEG match the preview at requested dimensions.
- [ ] Vector PDF prints without pixelation (paths verified as vectors) — vector structure verified automatically (6/6 xref offsets resolve, stroke operators `m l c re f S B w rg RG gs`, zero `/Subtype /Image` with refs OFF); the print/no-pixelation judgment is human (checklist `pendiente-pruebas/07-fase5-export.md`, case A5).
- [x] Reference images excluded by default across all formats.
- [ ] Human acceptance recorded; M5 tracking row updated — pending (checklist `pendiente-pruebas/07-fase5-export.md`).
- [x] **No new npm dependencies** (`package.json` unchanged).
- [x] **Existing SVG export output byte-identical** (existing `export.test.ts` expectations untouched and green).
- [x] `npx tsc --noEmit` = 0; `npx vitest run` ≥ 556 baseline and green — actual: 718 tests / 26 files (phase-entry baseline 602 / 22).
- [x] Verification evidence recorded per [companion §5](phase-05-verification.md) — see section below.

## Verification evidence

**Date:** 2026-12-11 · **Evidence:** `/tmp/opencode/fase5/` (`report.md` + 21 artifacts).

- Tasks: T1 serializer options (`3b1d3f4`) · T2 raster module (`9c068b3`) · T3 PDF writer (`4b3caff`) · T4+T5 export dialog + error paths (`52e4a43`) · T6 browser validation suite (`b4c75e5`) · T7 documentation closure (this change).
- Gates, all green: `npx tsc --noEmit` = 0 errors · `npx tsc -p scripts` = 0 errors · `npm run lint` = 0 errors / 0 warnings · `npx vitest run` = **718 tests / 26 files** (phase-entry baseline 602 / 22) · `package.json` unchanged (zero new dependencies).
- Byte identity: default `serializeDocumentToSvg` output byte-identical (before/after `cmp` identical, 9635 bytes); `src/host/ui/export.test.ts` untouched and green.
- Browser validation: `npx vite-node scripts/phase5-export-validation.ts` → **9/9 recipes PASS**, executed twice (T6 agent + independent orchestrator re-run):
  - PNG IHDR exact: 1280×960 (2x), 2560×1920 (4x), 800×600 explicit; corner alpha 0.
  - JPEG flattening: corner (255, 255, 255) with default bg and (254, 0, 0) with `#ff0000` (±1 compression); content probe (37, 99, 234).
  - WebP: magic `RIFF`/`WEBP`; q0.9 = 6438 B ≥ q0.3 = 4964 B.
  - PDF: `%PDF-`, xref **6/6 offsets resolve**, ops `m l c re f S B w rg RG gs`, `/Subtype /Image` = 0 with refs OFF, `/BaseFont /Helvetica` with no `/FontFile`, `MediaBox [0 0 640 480]`, `/ExtGState /ca 0.4` + `gs`.
  - Animated SVG: `parsererror` = null; animated element moved 28 px in 450 ms.
  - References: OFF → alpha 0, ON → exact pixel, SVG with `<image data:` href.
  - Errors: 4/4 with message and **0 downloads**.
  - Audits: **0 console errors**, **38 requests 100% localhost:5174**; regression: header `Export SVG` button works + **36/36 pre-existing `vs-*` ids** present.
- Documented deviations:
  1. The `vs-export-refs` checkbox moved from the SVG panel to a single row visible in all 5 formats and wired to SVG + raster + PDF (spec 09 line 26 and the verification recipes require it; the plan only foresaw it in the SVG panel).
  2. Dialog quick-path: the direct `Export SVG` button is kept **and** `Export…` added (the plan's RECOMMENDED option).
  3. The "empty JPEG background" row is not inducible from Chromium's `input[type=color]` (it sanitizes `''`) → the browser suite switches the input to `type="text"` for that case; the empty value stays covered by unit tests.
  4. PDF without font embedding → standard-14 Helvetica (limitation already anticipated in the plan).
- Skills-based quality review (2026-12-11, skills `typescript-advanced-types` + `vitest`): zero behavior change — default SVG output remains byte-identical and no pre-existing expectation was edited. Types: `never` exhaustiveness guard in `elementToSvgString`, `as const satisfies` literal-preserving maps, `readonly` on all option surfaces, and a new `src/host/ui/export-types.test.ts` with 9 `expectTypeOf` contract tests (RasterScale, RasterExportErrorCode, ExportFormat, exporter signatures) incl. a negative control; note `tsconfig.json` excludes `*.test.ts` from `tsc --noEmit`, so that file is verified with an explicit `tsc` invocation (exit 0). Tests: +16 tests (718 total) — exact error-message assertions replacing substring checks, error matrix collapsed into one `it.each` table, previously uncovered branches added (aspect-lock OFF, raster-only `refreshValidity`, PDF degenerate arcs rx/ry=0 and identical endpoint, Q/T/S control points, `CompressionStream` fallback, no-SMask fallback, unreadable JPEG SOF → decoder, invisible ref omitted).
- Human acceptance: PENDING — checklist issued at `pendiente-pruebas/07-fase5-export.md`; T8 ticks the PDF-print marker, this file's human exit criterion, and the M5 row → `done`.
