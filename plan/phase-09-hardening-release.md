# Phase 9 — Hardening & Release Readiness

**Maps to:** M9 · specs 01, 06, 07
**Status:** done (2026-12-13) — human acceptance recorded; M9 closed

## Goal

Prove every success criterion from the vision spec, synchronize documentation with actual behavior, and assemble the lifecycle evidence for final sign-off.

## Entry criteria

- Phases 1–7 accepted (Phase 8 optional; included if run).
- All product features intended for release are complete.

## Work items

- [x] Run every success criterion in [01-vision-and-scope.md](../specs/01-vision-and-scope.md) as a demonstration — **7/7 demonstrated (C3 accepted by human 2026-12-13)** (record: [`evidencias/phase-09/success-criteria-record.md`](../evidencias/phase-09/success-criteria-record.md)):
  - animated SVG produced from blank and exported without external tools — C1;
  - same document exported as PNG, WebP, JPEG, and a printable vector PDF — C2;
  - reference image placed, adjusted, and manually traced over — **C3 ACEPTADO por el humano 2026-12-13** (trazado manual con polígonos → formas cerradas angulares);
  - mockup built from preset shapes; new shape saved; library exported and imported by a second user — C4;
  - library store → find → place round-trip — C5;
  - MCP-only agent output equivalent to UI output — C6 (reused from Phase 7);
  - AI-agent participation evidence across the lifecycle — C7.
- [x] Full regression pass: editor, reference images, animations, library/shapes, export, MCP (WASM N/A — Phase 8 not executed) — single run 2026-12-13, all green (see *Verification evidence*).
- [x] Documentation sweep: each spec's progress markers match real behavior; update any drift — 6 markers ticked with evidence; remaining `[ ]` markers with documented doubt listed under *Pending human decisions*.
- [x] Out-of-scope audit: confirm no auto-trace conversion, advanced vector editing, or accounts were introduced (auto-trace stays tentative per [spec 10](../specs/10-auto-trace-tentative.md)) — **SIN VIOLACIONES** (details in *Verification evidence*).
- [ ] Performance sanity: re-run applicable targets from spec 08 (if present) and general responsiveness checks — **WAIVED**: Phase 8 (WASM) not executed (optional), spec 08 targets do not apply.
- [x] Assemble lifecycle evidence package (spec 06): phase reviews, agent activities, test results — [`evidencias/phase-09/evidence-package.md`](../evidencias/phase-09/evidence-package.md).

## AI-agent activities

- Agent performs the final spec-vs-behavior audit and documentation sync.
- Agent runs the out-of-scope audit and reports findings.
- Agent compiles the evidence package for human review.

## Deliverables

- Completed success-criteria demonstration record.
- Updated specs with checked progress markers.
- Evidence package (reviews, tests, agent activities).
- Release-readiness recommendation.

## Exit criteria

- [x] All success criteria demonstrated. — 7/7 demonstrated (C1–C7); C3 accepted by the human 2026-12-13: manual trace with polygons produced closed angular shapes (and almost-curved lines); complex lines with curves are a limit of the current tool — node/bezier editing is out of scope (T-S7/T-S8 out of scope in shape-editing).
- [x] All spec progress markers checked or explicitly waived. — documentation sweep done: 6 markers ticked with evidence (`specs/02`, `specs/04`, `specs/06`); at closure 3 more were ticked per the decisions below (`specs/01:51–52`, `specs/06:37`); the only remaining unchecked marker is `specs/06:35`, explicitly listed with its doubt/waiver under *Pending human decisions* below.
- [x] Out-of-scope audit clean (auto-trace remains tentative). — no violations: 0 auto-trace implementation, advanced vector editing absent (single borderline = approved click-click drawing tool, documentary drift only), 0 accounts/auth/cloud/network. Details in *Verification evidence*.
- [x] Evidence package complete. — [`evidencias/phase-09/evidence-package.md`](../evidencias/phase-09/evidence-package.md) indexes phase reviews, agent activities per phase, test results and the success-criteria record (spec 06).
- [x] Human final sign-off; M9 tracking row updated in [specs/07-milestones.md](../specs/07-milestones.md). — signed off 2026-12-13; M9 row set to done in specs/07-milestones.md.

## Verification evidence

**Date:** 2026-12-13 · **Status:** done — human acceptance recorded 2026-12-13.

### Success criteria (work item 1)

- Full record: [`evidencias/phase-09/success-criteria-record.md`](../evidencias/phase-09/success-criteria-record.md) — per-criterion status, commands, evidence files and reproduction gates.
- Machine verification: `npx tsx scripts/phase09-success-criteria.ts` → `evidencias/phase-09/verification.json` — **43/43 checks PASS, 0 FAIL** (exit 0, `generatedAt` 2026-12-13T23:11:51.478Z).
- **C1 DEMOSTRADO** — animated SVG from blank via MCP: `c1-animated-blank.svg` (well-formed, 2 SMIL nodes, self-contained, renders with resvg).
- **C2 DEMOSTRADO** — same document → `c2-doc@2x.png` (1280×960), `c2-doc.webp`, `c2-doc.jpg`, `c2-doc.pdf` (PDF 1.4, vector operators, 0 × `/Subtype /Image`).
- **C3 ACEPTADO (2026-12-13)** — steps 1–2 (place + adjust reference) automated in `c3-reference-partial.json`; step 3 = manual trace by the human, **verified working**: manual tracing with polygons produces closed angular shapes (and almost-curved lines). Complex lines with curves are a limit of the current tool — node/bezier editing is out of scope (T-S7/T-S8 out of scope in shape-editing). Does not invalidate C1/C2.
- **C4 DEMOSTRADO** — `c4-library-user-a.library.json` exported by user A, imported by clean user B: `c4-import-verification.json` → `contentIntact`/`thumbnailIntact` true, 10/10 checks.
- **C5 DEMOSTRADO** — `c5-roundtrip.json`: store → search → place, `matched`/`intact` true, 3/3 checks.
- **C6 REUTILIZADO-DE-FASE-7** — `evidencias/phase-07/comparison.md`: 4/4 scenarios identical UI ↔ MCP (no re-run needed; 6/6 checks on the evidence).
- **C7 DEMOSTRADO** — 10/10 `plan/phase-*.md` files carry §AI-agent activities + rows M0–M9 in `specs/07-milestones.md` (11/11 checks).

### Regression (work item 2)

Single run 2026-12-13, no retries:

| Gate | Result |
| --- | --- |
| `npm run lint` | 0 errors / 0 warnings |
| `npm run typecheck` | 0 errors |
| `npm test` | 43 files / 1049 tests **PASS** in 80.40 s |

WASM portion N/A (Phase 8 not executed).

### Documentation sweep (work item 3)

- 6 markers updated `[ ]`→`[x]` with evidence: `specs/02` (UI≡MCP byte-equivalence), `specs/04` (MCP parity), `specs/06` (spec sheet approved, implement→review→test cycle, agent SVGs via MCP, docs in lockstep).
- Markers deliberately left `[ ]` with documented doubt → *Pending human decisions*.
- `specs/08` untouched (Phase 8 not executed). `npx prettier --check specs/` green.

### Out-of-scope audit (work item 4) — SIN VIOLACIONES

- **Auto-trace:** 0 implementation; only specs/plan references + UI copy "trace over". Spec 10 stays tentative.
- **Advanced vector editing:** no curves/nodes/boolean ops. Single borderline: click-click drawing tool approved in `plan/shape-editing-improvements.md` but with no row in spec 02 → documentary drift (see *Pending human decisions*).
- **Accounts/auth/cloud/red:** 0 — no `fetch`/XHR usage introduced, no auth dependencies. File-based library export/import remains in scope per spec 01.

### Performance sanity (work item 5) — WAIVED

Phase 8 (WASM) not executed (optional phase); spec 08 performance targets do not apply. General responsiveness covered indirectly by the browser smoke checks of earlier phases.

### Evidence package (work item 6)

[`evidencias/phase-09/evidence-package.md`](../evidencias/phase-09/evidence-package.md) — lifecycle index per spec 06 (phase reviews + agent activities + test results + success-criteria record).

## Pending human decisions

Status al cierre (solo el punto 1 queda abierto):

1. **ABIERTO — specs/06:35** "Every milestone records agent activities" — sigue `[ ]`: pendiente de decisión M8 (M8 deferred, puede ejecutarse 2026-12-14; `plan/phase-08-wasm-module.md` exists but the phase was not executed).
2. **RESUELTO — specs/06:37** "Agent review found and prevented at least one spec deviation" — marcado `[x]` con candidato (a): review de la Fase 2 (`plan/phase-02-reference-images.md`).
3. **RESUELTO — specs/01:51 and specs/01:52** ("Out-of-scope items explicitly rejected during reviews" / "Success criteria used as the acceptance baseline") — tickados al cerrar M9 (2026-12-13).
4. **RESUELTO — Spec-02 drift:** `plan/shape-editing-improvements.md:69` required a spec-02 note for the "draw path/polygon by clicking" tool — fila añadida a la tabla de funciones de spec 02.
5. **RESUELTO — Pending human acceptances from recent phases:** las 3 aceptadas 2026-12-13 — `plan/shape-editing-improvements.md` (T-S1…T-S5), `plan/ui-redesign.md` (T1–T6), `plan/animation-improvements.md` (T-A1…T-B2; ticket 043 ya cerrado).
6. **Closed-phase inconsistency (annotated only, not edited):** `plan/phase-00-foundation.md` says "not started" while `specs/07-milestones.md` marks M0 done. Per repo rules a closed phase file is not edited retroactively — anotado, sin acción (ya estaba).
7. **Performance sanity (spec 08):** WAIVED — Phase 8 not executed (optional); targets inapplicable.

## Known finding (reported, fixed same day)

**SVG export dropped `fill`/`stroke`/`opacity` on `<text>` elements.** `src/host/ui/export.ts` lines 224–230 emitted `<text>` without those attributes, while the preview applied them to all elements (`src/host/ui/canvas.ts`:655) and the PDF exporter honors them (`src/host/ui/pdf-export.ts` `emitText`). Evidence: the C1 document text has `fill: #0f172a` (PDF paints it correctly) but the original `c1-animated-blank.svg` rendered black in a browser. It did **not** invalidate C1 (the SVG is valid and self-contained) but broke "raster/PDF exports match the preview" for SVG text. **Resolved 2026-12-13 before delivery:** the `text` branch of `elementToSvgString` now emits the same paint attributes as every other tag; regression test added (`src/host/ui/export.test.ts`); suite 1050/1050, phase-09 script 43/43, regenerated `c1-animated-blank.svg` contains `fill="#0f172a"`. Tracked as ticket 049 (`tickets/049-svg-export-omite-fillstrokeopacity-en-elementos-text.md`), **closed 2026-12-13**. Original report: `evidencias/phase-09/success-criteria-record.md` §"Hallazgo".
