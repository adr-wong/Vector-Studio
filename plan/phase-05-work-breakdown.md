# Phase 5 — Export Formats: Work Breakdown

**Maps to:** Phase 5 work items · spec 09
**Status:** ready for execution (blocked: Phase 4 human acceptance + [if approved] UI redesign T1–T6)
**Prepared:** 2026-12-09

Companion: [phase-05-verification.md](phase-05-verification.md) (verification recipes, function matrix, evidence recording). Scope/exit contract: [phase-05-export-formats.md](phase-05-export-formats.md). Spec: [09 — Export Formats](../specs/09-export-formats.md).

## Scope & baseline

### What exists (verified 2026-12-09 — reusable, do not rebuild)

| Asset | Location | Relevance to Phase 5 |
|-------|----------|----------------------|
| Pure SVG serializer | `serializeDocumentToSvg(doc, { includeReferenceImages?, viewBox? })` (src/host/ui/export.ts:52-55) | Single serialization path for the SVG download **and** as input to raster/PDF |
| `SvgExporter` + `download()` | src/host/ui/export.ts:92-126 | Blob → object URL → anchor click recipe reused by all new formats |
| SMIL animation children | always emitted per element (src/host/ui/export.ts:187-189) | Raster/PDF need the **static base state** → new `includeAnimations` option (T1) |
| Hardcoded white background rect | `fill="#ffffff"` (src/host/ui/export.ts:68) | PNG/WebP alpha and configurable JPEG bg require making it optional (T1) |
| Byte-identity guard | src/host/ui/export.test.ts (36 cases) | Locks the default SVG output byte-for-byte |
| Path parser incl. arcs | `parsePathData` (src/shared/geometry/path-data.ts:89) → `PathSegment[]`/`PathParseResult` (path-data.ts:16-46); private `arcToCenter` (path-data.ts:386) | PDF path `d` → operator mapping, arcs → cubics |
| Path transforms/bounds | `translatePathData` (path-data.ts:707), `scalePathData` (path-data.ts:799), `pathBounds` (path-data.ts:497) | Reusable geometry helpers |
| Rotation / group transforms | `getElementBounds` (src/host/scene-graph/transform.ts:143), rotation emit (export.ts:143-147), group `translate(x,y)` (export.ts:178) | PDF `q/cm/Q` mapping mirrors these |
| Reference images as data URLs | validation `data:` (reference-panel.ts:62,230), 1MB cap (reference-panel.ts:25,48) | Canvas-safe (no taint); source for PDF image XObjects |
| Header export button | `Export SVG`, direct download (app.ts:184-199) | Entry point the dialog replaces or augments (T4) |
| Test/typecheck baselines | 556 tests / 21 files green (re-run 2026-12-09; baseline source plan/phase-04-library-shapes.md:52); `npx tsc --noEmit` 0 | Regression gate floor |

**Verified absences:** no `getContext`, `toBlob`, or `toDataURL` anywhere in `src/` — zero raster/PDF code exists today. jsdom (the Vitest environment, vite.config.ts:16) has **no canvas 2d context** (`getContext` returns null), so raster/PDF *encoding* cannot be unit-tested (see companion §1).

### What is built in Phase 5

- Export dialog offering **all five formats** with per-format settings (new `vs-*` ids only; every existing id untouched — constraint from [ui-redesign.md](ui-redesign.md)).
- Raster pipeline: PNG / WebP / JPEG (new module; browser-only encoding).
- Hand-rolled minimal **vector PDF writer** in TS (new module; **no new npm dependencies**).
- Error handling matrix: clear messages, never a download of a broken file.

### Entry / exit criteria

Inherited verbatim from [phase-05-export-formats.md](phase-05-export-formats.md) (entry criteria lines 10-13: Phase 4 accepted + SVG/animation base from Phases 1+3; exit criteria lines 39-46), extended in [Exit criteria](#exit-criteria) below. Execution starts **after** Phase 4 human acceptance and — if approved — after UI-redesign T1–T6 ([ui-redesign.md](ui-redesign.md) § Execution plan).

## Technical design decisions

### Raster pipeline

1. Serialize with `serializeDocumentToSvg(doc, { includeAnimations: false, includeReferenceImages: <user setting>, background: <see JPEG> })` → static base state, no SMIL children.
2. Build `data:image/svg+xml;charset=utf-8,` + `encodeURIComponent(svg)` URL.
3. `new Image()` → `await img.decode()` (decode failure → error message).
4. Draw to `<canvas>` sized to the **exact requested dimensions**: explicit width×height inputs override; otherwise document size × scale ∈ {1, 2, 3, 4}.
5. `canvas.toBlob(callback, type, quality)` → anchor download (same recipe as export.ts:105-118); `null` blob → error message, no download.

**Guards:** any requested dimension ≥ **16384** → clear error (browser canvas limit); empty document → `vs-export-confirm` disabled + message; image decode failure → message.

**Serializer option (T1):** the background rect at export.ts:68 is hardcoded white — without an option it would destroy PNG/WebP alpha and override the JPEG background. Add `background?: string | 'none'` (default `'#ffffff'`, byte-identical default path). Raster passes `'none'`; PNG/WebP then keep alpha, JPEG is flattened on the canvas (below).

### JPEG flattening

Before `drawImage`, fill the canvas with the configurable color (default `#ffffff`) — JPEG has no alpha (spec 09). PNG/WebP leave the canvas transparent. The dialog exposes a background color input (default `#ffffff`) for JPEG only.

### WebP support detection

Feature-detect: `canvas.toDataURL('image/webp').startsWith('data:image/webp')`. Unsupported browser + WebP selected → clear per-spec message in `vs-export-error`, **no file download** (spec 09 error row). The probe return value is injectable so the unsupported branch is unit-testable in jsdom.

### Vector PDF (hand-rolled, no dependencies)

**Rationale:** no new npm deps (plan/stack-addendum.md:13,18 — vanilla TS + npm; no third-party UI/encoding libs). Spec 09 constraints (specs/09-export-formats.md:31) explicitly permit "a JS/host implementation" when the optional WASM module (spec 08) is absent; WASM stays optional/Phase 8 (stack-addendum.md:26).

Minimal **PDF 1.4** writer:

- Header `%PDF-` + binary comment; objects: Catalog, Pages, Page, Content stream, Font **Helvetica** (standard-14), ExtGState per opacity; **xref table with exact byte offsets**, `trailer`/`startxref`/`%%EOF`.
- Page size = document size in pt (**1px = 1pt**), MediaBox `[0 0 W H]`.
- Content-stream mapping:

  | SVG source | PDF operator |
  |------------|--------------|
  | path `d` (via `parsePathData`) | `m` / `l` / `c` / `re` / `h` |
  | arcs `A` | cubic Béziers — standard center-parameterization → cubic conversion, **reusing `arcToCenter`** (path-data.ts:386, currently module-private → export additively in T3) |
  | fill / stroke | `f` / `S` / `B` |
  | colors | `rg` / `RG` |
  | stroke width | `w` |
  | element `rotation` + group `translate(x,y)` | `q` / `cm` / `Q` |
  | opacity | ExtGState `ca` / `CA` + `gs` |
  | `text` | `BT`/`ET` + `Tj` with standard-14 **Helvetica** (vector text) |

- **Documented limitation:** no font embedding — `font-family` substitutes to Helvetica (appearance may differ). Recorded in checklist section C.
- **Reference images in PDF** (spec 09 row: refs appear in raster/PDF when included): data URL → image XObject — JPEG data URLs pass through as `DCTDecode`; other formats decode via canvas → raw pixels → `FlateDecode` (`CompressionStream`, built-in) + `SMask` for alpha. Refs OFF (default) → no image XObjects at all.
- **Animations:** not represented — base state only (spec 09 line 11).
- **Non-goal:** no paper-size UI (spec only demands "scales without pixelation", specs/09:23).

### Export dialog

- Modal opened from the header, offering **all five formats** with per-format settings.
- **Quick-path decision (documented at T4):** RECOMMENDED — keep the existing direct `Export SVG` button (app.ts:184-199) **and** add `Export…` opening the dialog; this is trivial (one extra button + listener, same construction pattern) and preserves existing flows/checklists. Fallback: single button opening the dialog — required anyway if the UI redesign collapses the header to one `Export` (ui-redesign.md:96). Final call recorded at T4.
- **New ids only:** `vs-export-dialog`; format selector with `data-format="svg|png|webp|jpeg|pdf"`; per-format settings panels —
  - **SVG:** include-references checkbox (default OFF);
  - **raster:** scale buttons 1x/2x/3x/4x + explicit width×height inputs with aspect lock + quality slider (WebP/JPEG) + JPEG background color input (default `#ffffff`);
  - **PDF:** read-only size note (document size in pt).
- `vs-export-confirm`, `vs-export-error`. **All existing `vs-*` ids untouched** (ui-redesign constraint, ui-redesign.md:43).
- **Keyboard/accessibility floor (no library):** Esc closes the dialog; focus moves into the dialog on open.

### Error matrix

Every row → specific message in `vs-export-error`; **never** a download of a broken file.

| Condition | Detection | Behavior |
|-----------|-----------|----------|
| Empty document | no exportable elements | confirm disabled + message |
| WebP unsupported | `toDataURL` probe | per-spec message, no file |
| Canvas too large | any dimension ≥ 16384 | message, no file |
| Image decode failure | `img.decode()` rejection / `onerror` | message, no file |
| Zero/negative explicit dimensions | input validation | message, confirm disabled |
| JPEG background color empty/invalid | color input validation | message, no file (interprets the "JPEG with any bg" matrix row as *invalid configured bg*; a valid bg never errors) |

## Task breakdown (T1–T8)

| ID | Goal | Files (create / modify) | Unit tests | Verification | Depends | Size |
|----|------|--------------------------|------------|--------------|---------|------|
| **T1** | Serializer options for the static base state: `includeAnimations?: boolean` (default `true`) + `background?: string \| 'none'` (default `'#ffffff'`) on `serializeDocumentToSvg` — default output stays **byte-identical** | modify `src/host/ui/export.ts` | add cases in `src/host/ui/export.test.ts` (existing 36 expectations untouched) | `npx tsc --noEmit` + `npx vitest run` (556 baseline green) | — | M |
| **T2** | Raster module: pure parts + support detection — dimension resolution (scale × doc size vs explicit W×H + aspect lock), ≥16384 guard, WebP probe (injectable), JPEG bg validation, `data:image/svg+xml` URL build; browser-only encode (`decode`/`toBlob`) isolated in thin functions | create `src/host/ui/raster-export.ts` | create `src/host/ui/raster-export.test.ts` | `npx tsc --noEmit` + `npx vitest run` | T1 | M |
| **T3** | PDF writer (the big one): objects + xref byte offsets, path→operator mapping (`parsePathData`; `A` → cubics via center parameterization), styles/transforms/opacity, text → Helvetica, ref image XObject, structure assembly | create `src/host/ui/pdf-export.ts`, `src/host/ui/pdf-export.test.ts`; modify `src/shared/geometry/path-data.ts` (additive export of `arcToCenter`) | `pdf-export.test.ts`: structure/xref offsets resolve, operator mapping incl. arcs, MediaBox, ExtGState, ref-free doc has no `/Subtype /Image` | `npx tsc --noEmit` + `npx vitest run` | T1 | L |
| **T4** | Export dialog UI + header wiring (quick-path decision recorded) | create `src/host/ui/panels/export-dialog.ts`; modify `app.ts` (app.ts:184-199) | create `src/host/ui/panels/export-dialog.test.ts` (ids, per-format panels, Esc/focus, defaults) | `npx tsc --noEmit` + `npx vitest run` + manual smoke (`npm run dev`) | T1–T3 | M |
| **T5** | Error paths + guards: every error-matrix row wired to `vs-export-error`; no broken downloads | modify `src/host/ui/raster-export.ts`, `src/host/ui/pdf-export.ts`, `src/host/ui/panels/export-dialog.ts` | extend `raster-export.test.ts`, `export-dialog.test.ts` (error rows) | `npx tsc --noEmit` + `npx vitest run` | T2–T4 | S |
| **T6** | Browser validation suite — Playwright/Chromium evidence for encodings & real downloads (recipes in [companion §3](phase-05-verification.md)); global Playwright 1.64.1 + cached Chromium vs `npm run dev` (localhost:5174, same harness as Phases 3–4) | create `scripts/phase5-export-validation.ts` | — (browser evidence, not Vitest) | run script; zero console errors; 100% localhost network | T5 | M |
| **T7** | Documentation closure: phase-05 Status + `## Verification evidence`, spec-09 markers (5 automatable), M5 row, human checklist, commit | modify `plan/phase-05-export-formats.md`, `specs/09-export-formats.md`, `specs/07-milestones.md` (M5 row, line 89); create `pendiente-pruebas/07-fase5-export.md` (outline: companion §5) | — | docs consistent; `git status` clean apart from intended commit | T6 | S |
| **T8** | Human acceptance + final markers: execute checklist 07, tick the human spec-09 marker (PDF print) + phase-05 exit human checkbox, M5 row → done | modify `plan/phase-05-export-formats.md`, `specs/09-export-formats.md`, `specs/07-milestones.md` | — | acceptance recorded with date | T7 | S (human) |

Suggested agent for T1–T7: `general`. **Hard guard:** no task may change existing SVG export output — the default path stays byte-identical and `src/host/ui/export.test.ts` must stay green **without editing its existing expectations** (T1 only *adds* cases).

## Risks & mitigations

| Risk | Mitigation |
|------|------------|
| jsdom has no canvas 2d context → raster/PDF encoding untestable in Vitest | Unit tests cover pure logic only (SVG preparation, option matrices, PDF structure, path→operator, xref offsets); Playwright/Chromium carries encoding evidence — same strategy as Phase 3 SMIL validation (plan/phase-03-animations.md:77) |
| PDF text: no font embedding → substituted appearance | Documented limitation (design above) + checklist section C; Helvetica always valid |
| Large explicit sizes hit browser canvas caps | ≥16384 guard with message; explicit-size browser cases |
| WebP unsupported (older Safari) | Feature detect + per-spec message; unsupported branch unit-tested via injected probe |
| Dialog vs UI-redesign sequencing | Build against **current** ids/positions; redesign changes containers only, never ids (ui-redesign.md:43); header `Export` label (ui-redesign.md:96) is the integration point if the redesign lands first |
| Animated-SVG-in-browser already proven in Phase 3 | Reuse the Phase 3 recipe (companion §3); don't rebuild it |
| `arcToCenter` is module-private | Additive export in T3 — no behavior change to path parsing (existing 58 path-data cases stay green) |
| Serializer white rect vs raster alpha | Additive `background` option in T1; default `'#ffffff'` keeps byte-identity |
| Scope creep (paper-size UI, WASM, auto-trace) | Non-goals above; WASM = Phase 8 (stack-addendum.md:26); auto-trace excluded by spec 09 line 32 |

## Exit criteria

Mirrors [phase-05-export-formats.md](phase-05-export-formats.md) § Exit criteria, plus Phase-5-specific additions:

- [ ] All spec-09 progress markers checked (the human marker — PDF print — last, via T8).
- [ ] Animated SVG plays in an external browser after export.
- [ ] PNG/WebP/JPEG match the preview at requested dimensions.
- [ ] Vector PDF prints without pixelation (paths verified as vectors).
- [ ] Reference images excluded by default across all formats.
- [ ] Human acceptance recorded; M5 tracking row updated.
- [ ] **No new npm dependencies** (`package.json` unchanged).
- [ ] **Existing SVG export output byte-identical** (existing `export.test.ts` expectations untouched and green).
- [ ] `npx tsc --noEmit` = 0; `npx vitest run` ≥ 556 baseline and green.
- [ ] Verification evidence recorded per [companion §5](phase-05-verification.md).
