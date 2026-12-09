# Phase 5 — Export Formats: Verification Plan

**Maps to:** Phase 5 · spec 09 · companion of [phase-05-work-breakdown.md](phase-05-work-breakdown.md)
**Status:** ready for execution (blocked: Phase 4 human acceptance + [if approved] UI redesign T1–T6)
**Prepared:** 2026-12-09

Scope/tasks: [phase-05-work-breakdown.md](phase-05-work-breakdown.md). Contract: [spec 09](../specs/09-export-formats.md).

## Strategy

Three layers; each owns what it can actually prove:

- **(a) Vitest unit tests — pure logic.** jsdom is the environment (vite.config.ts:16) and has **no canvas 2d context** (`getContext` returns null) → raster/PDF **encoding cannot be unit-tested**. Unit tests therefore cover: SVG preparation & option matrices (`includeAnimations`, `background`, reference defaults), raster dimension/guard logic, WebP detection (injectable probe), PDF structure (objects, xref byte offsets, trailer), path→operator mapping (incl. arcs → cubics), color/opacity/transform emission.
- **(b) Playwright/Chromium — encodings & real downloads.** Global Playwright 1.64.1 (on PATH) + cached Chromium against `npm run dev` (localhost:5174) — the pattern proven in Phases 3–4 (plan/phase-03-animations.md:77, plan/phase-04-library-shapes.md:61-72). Owns: actual PNG/WebP/JPEG bytes, PDF file structure, real `download` events, console/network audits.
- **(c) Human acceptance checklist** `pendiente-pruebas/07-fase5-export.md` — **issued at T7** (outline in §5; the file is NOT created now), executed by the human. Owns visual match, print/no-pixelation judgment. Numbering: `06-*` is reserved for the UI redesign (ui-redesign.md:172) → Phase 5 = **07**.

### Marker ownership (spec 09 progress markers, specs/09-export-formats.md:34-41)

| Spec-09 progress marker | Layer | Evidence location |
|--------------------------|-------|-------------------|
| SVG export includes animations and plays in an external browser | b (+c spot-check) | §3 "Animated SVG"; phase-05 `## Verification evidence` |
| PNG, WebP, JPEG exports match the preview at requested dimensions | b (exact dimensions) + c (visual) | §3 PNG/WebP/JPEG; checklist A1–A3 |
| JPEG transparency flattening behaves as specified | b (pixel probes) + c (configured bg) | §3 JPEG; checklist A4 |
| Vector PDF exports print without pixelation (paths verified as vectors) | b (structure: vectors, no images) + **c (print)** | §3 PDF; checklist A5 — **human marker, ticked last (T8)** |
| Reference images excluded by default across all formats | a (serializer/dialog defaults) + b (probes) | §3 References; `export.test.ts` defaults |
| Empty/invalid export states show clear errors | a (guards) + b (no-download assertions) | §3 Errors; error-matrix unit tests |

## Spec-09 function matrix

| Function | Unit tests (file + scenario) | Browser check (exact recipe) | Human test # |
|----------|------------------------------|------------------------------|--------------|
| Export SVG | `export.test.ts`: `serializeDocumentToSvg` emits SMIL children by default, none with `includeAnimations:false`; refs default OFF | Download `.svg` → XML parse (`parsererror` null) + Phase 3 sampling recipe (§3) | A1, B1 |
| Export PNG | `raster-export.test.ts`: dimension resolution (scale 1–4, explicit override, aspect lock); `background:'none'` used for raster | Download → parse IHDR → exact W×H (§3); corner alpha = 0 | A1, A2 |
| Export WebP | `raster-export.test.ts`: WebP probe supported/unsupported branches (injected probe); quality propagated | Magic bytes `RIFF….WEBP`; quality size monotonicity (§3) | A1, A3 |
| Export JPEG | `raster-export.test.ts`: bg validation; flatten-before-draw decision (pure) | Decode download → corner == configured bg; shape-color probe (§3) | A1, A4 |
| Export PDF (vector) | `pdf-export.test.ts`: object layout, xref offsets resolve to objects, path operators (`m/l/c/re/h/f/S/B`), arcs → cubics, MediaBox = doc pt, ExtGState, ref-free doc has no `/Subtype /Image` | Structural parse of downloaded bytes (§3 PDF) | A5 (print — human) |
| Set size / scale | `raster-export.test.ts`: matrix of 1x/2x/3x/4x vs explicit W×H, zero/negative rejected | IHDR at each scale + explicit size (§3) | A2 |
| Set raster quality | `raster-export.test.ts`: quality clamp 0–1, passed to `toBlob` | Quality 0.9 vs 0.3 → file-size monotonicity (§3 WebP) | A3 |
| Include/exclude references | `export.test.ts`: serializer default OFF; `export-dialog.test.ts`: checkbox default OFF | OFF → no ref pixels / no `<image`; ON → present (§3 References) | A6 |
| Export error handling | `export-dialog.test.ts` + `raster-export.test.ts`: every error-matrix row (work breakdown § Error matrix) | Message shown + **no `download` event** (§3 Errors) | B2 |

## Browser evidence recipes

All run via Playwright/Chromium against `npm run dev` (localhost:5174). Downloads captured with `page.waitForEvent('download')` and read as bytes.

### PNG — exact dimensions & alpha

1. Open dialog (`Export…`), select `data-format="png"`, click `vs-export-confirm`.
2. Parse downloaded bytes: signature (8 bytes) + IHDR chunk → width = bytes 16-19 (big-endian), height = bytes 20-23. Assert **exactly** the requested values.
3. Cases: scale 2x → `2·docW × 2·docH`; scale 4x → `4·docW × 4·docH`; explicit size (aspect lock off) → e.g. 800×600 exactly.
4. Alpha: load the PNG into an in-page `Image` → canvas → `getImageData`; a corner pixel in a document region with no content must have **alpha = 0** (transparent — proves the background rect was omitted for raster).

### JPEG — flattening

1. Select `data-format="jpeg"`, default bg `#ffffff`, export a document whose background region is empty.
2. In-page: create a blob URL from the downloaded bytes → `Image` → canvas → `getImageData`.
3. Corner/background-region pixel RGB == (255, 255, 255) (default bg).
4. Change bg to `#ff0000` in the dialog → re-export → corner == (255, 0, 0).
5. Content proof: probe a pixel inside a known shape (e.g. rect filled `#2563eb` at a known position) → matches the shape color (content drawn, not a flat fill).

### WebP — magic bytes & quality

1. Export `.webp` → bytes 0-3 = `RIFF`, bytes 8-11 = `WEBP`.
2. Quality: same content-rich document at quality 0.9 vs 0.3 → `size(0.9) ≥ size(0.3)` (loose monotonicity; equal sizes = inconclusive → re-run with a noisier document, do not fail the gate).
3. Support detection: Chromium supports WebP → positive path; unsupported branch covered by unit test with injected probe (jsdom).

### PDF — structural vector proof

1. Bytes start with `%PDF-`.
2. Parse `startxref` → xref table → **every entry's byte offset resolves to its `NNN 0 obj`**.
3. Content stream of the page contains path operators: ` m`, ` l`, ` c`, ` re` as applicable, plus ` f`/` S`/` B` (paint), ` w` (width), ` rg`/` RG` (color).
4. **No `/Subtype /Image`** — run on a document **without** reference images (refs OFF is the default) → proves content is true vectors. (With refs ON, image XObjects are expected and legitimate — asserted separately.)
5. Fonts: only `/BaseFont /Helvetica` (standard-14); no `/FontFile*` (no embedding — known limitation, checklist C).
6. `MediaBox [0 0 W H]` equals the document size in pt (1px = 1pt).
7. Opacity < 1 element → `/ExtGState` with `/ca`/`/CA` present and `gs` used in content.
8. Viewer: attempt `page.goto()` on the downloaded PDF (Chromium PDF viewer); if the headless viewer is unreachable, the **print/no-pixelation judgment is inherently human** → checklist item A5.

### Animated SVG — reuse the Phase 3 recipe

Export SVG with animations → save file → load in Chromium → `querySelector('parsererror')` is null (well-formed) → sample animated elements at two instants ~450 ms apart → elements moved (Phase 3 achieved 9/9, plan/phase-03-animations.md:77). **Reuse, don't rebuild.**

### References — default OFF everywhere

Setup: a reference image on the canvas occupying a region with no shapes.

1. PNG, toggle **OFF** → decoded image: ref-only region has **no ref pixels** (transparent/background only).
2. PNG, toggle **ON** → ref-only region matches the reference pixels (sample its center).
3. SVG export with refs → downloaded file contains `<image` with a `data:` href; with refs OFF → no `<image`.
4. Defaults: checkbox OFF in dialog + serializer default OFF (unit) — OFF across all formats.
5. PDF (refs ON, optional): file contains exactly one `/Subtype /Image` XObject for the reference.

### Errors — message + no download

1. Empty document → dialog opens with `vs-export-confirm` disabled and a message in `vs-export-error`; assert **no `download` event** fires for any click attempt.
2. Explicit size 0 or negative → message, confirm disabled, no download.
3. Huge explicit size (e.g. 20000×20000) → canvas-too-large message, no download.
4. Invalid/empty JPEG bg color → message, no download.
5. WebP-unsupported branch: unit-tested via injected probe (Chromium path is the supported one).

### Visual match (nice-to-have, non-gating)

Screenshot the Preview area and the exported PNG scaled side by side → **human eyeballs in checklist A1**. The automated layer only asserts exact dimensions + an optional coarse color-histogram sanity check — documented as a nice-to-have, not a gate.

## Regression gate

Run before/after the phase work:

- `npx tsc --noEmit` → **0 errors**.
- `npx vitest run` → green; baseline **556 tests / 21 files** (re-verified 2026-12-09; source plan/phase-04-library-shapes.md:52), growing per task.
- Zero **new** console errors during every browser run.
- Network audit **100% localhost** — re-run the Phase 4 method (155 requests all localhost:5174, plan/phase-04-library-shapes.md:72).
- All Phase 4 checklist flows still work **by id** (`pendiente-pruebas/05-fase4-libreria.md`, 12 `vs-` references; ids are frozen per ui-redesign.md:43).
- Existing SVG byte-guards green: `src/host/ui/export.test.ts` expectations untouched.

## Evidence recording

| Result | Lands in |
|--------|----------|
| Unit + typecheck results | `plan/phase-05-export-formats.md` → `## Verification evidence` (mirrors phase-03 lines 72-79 / phase-04 lines 50-81) |
| Browser run results (date, recipes executed, audits) | same `## Verification evidence` section |
| Spec-09 progress markers (5 automatable at T7; PDF-print marker at T8) | `specs/09-export-formats.md` § Progress markers (lines 34-41) |
| M5 tracking row evidence + status → done | `specs/07-milestones.md:89` |
| Human acceptance | `pendiente-pruebas/07-fase5-export.md` — **created at T7 by the closure task, NOT now** |

### Checklist outline (07-fase5-export.md — to be written at T7)

- **A — Alta prioridad:** A1 five formats exported and visually correct vs preview · A2 size/scale (scale buttons + explicit size) · A3 quality slider effect · A4 JPEG background color (incl. default white) · A5 PDF print check (opens, prints/scales without pixelation) · A6 reference images toggle (OFF default, ON visible).
- **B — Media:** B1 regressions (SVG export, preview, animations still play) · B2 error paths (empty doc, invalid size, huge size — message, no file).
- **C — Decisiones conocidas:** font substitution in PDF (Helvetica, no embedding) · WebP browser support (detection + message) · no paper-size UI · WASM deferral (Phase 8).
- **D — Evidencia automática:** summary of unit counts + browser runs + audits.
- **Registro de aceptación:** human sign-off, date, notes.
