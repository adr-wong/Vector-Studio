# 07 — Milestones

Global key progress markers, aggregating the per-spec "Progress markers" sections into a sequence. Each milestone is **achieved** only when its exit criteria are met and accepted by the human owner.

## M0 — Specification

- Exit criteria:
  - This spec sheet exists as individual markdown documents.
  - Scope, out-of-scope items, and success criteria approved ([01](01-vision-and-scope.md)).
  - AI-agent participation in requirements recorded ([06](06-ai-development-workflow.md)).

## M1 — Editor Core

- Exit criteria:
  - Create, add, select, move, resize, restyle, group, duplicate, delete all function ([02](02-svg-editor.md)).
  - Undo/redo and zoom/pan work.
  - Import of an SVG file passes without visual regression.

## M2 — Reference Images

- Exit criteria:
  - Reference image import, transform, opacity/dim, lock/hide, and ordering work ([02](02-svg-editor.md)).
  - Images never auto-trace and are excluded from exports by default.

## M3 — Animations

- Exit criteria:
  - All basic animation types addable, editable, removable ([03](03-animations.md)).
  - Preview controls work; exported SVG plays in an external browser.
  - Timing controls verified.
- Evidence: implemented per spec 03 with 391 unit tests + `tsc --noEmit` clean; exported sample validated in Chromium 2026-12-07 (well-formed XML, 9/9 animated elements playing, all 5 types + both combination orders + animated text); combination rule documented in plan/phase-03-animations.md with 8 order tests; human acceptance recorded 2026-12-07 (round 1 H-M3a–h, round 2 R2a–h, order behavior observed and accepted).

## M4 — Library & Shapes

- Exit criteria:
  - Save/list/open/search/rename/duplicate/delete survive restart ([04](04-library.md)).
  - Insert-into-document and animation presets work.
  - Built-in shape presets browsable; save-selection-as-shape round-trips.
  - Library export → import restores items (backup/share scenario).
  - No account mechanism introduced.
- Evidence: implemented per spec 04 with 556 unit tests + `tsc --noEmit` clean; code review 2026-12-08 (0 BLOCKER, all findings fixed and re-validated); browser validation in Chromium 2026-12-08 (real IndexedDB reload persistence, shape round-trip, export/import round-trip with real file downloads, conflict suffixes, preset apply = ONE undo, 100% localhost network, zero JS errors); MCP parity deferred to M6; human acceptance recorded 2026-12-11 (checklist 05: 16/18, approved with observations; findings → tickets 023–026).

## M5 — Export Formats

- Exit criteria:
  - PNG, WebP, JPEG exports match the preview at requested dimensions ([09](09-export-formats.md)).
  - Vector PDF exports print without pixelation (paths verified as vectors).
  - SVG export includes animations; reference images excluded by default across all formats.

## M6 — MCP Server

- Exit criteria:
  - Document, editing, reference-image, animation, library/shapes, and export tools documented and discoverable ([05](05-mcp-server.md)).
  - Functional parity with the UI verified for each tool group.
  - Error paths reject malformed requests without corruption.

## M7 — Agent End-to-End Demo

- Exit criteria:
  - An AI agent builds a complete animated SVG using only MCP tools ([05](05-mcp-server.md)).
  - The result is accepted as equivalent to a UI-produced document.
  - Asset stored in the library as evidence.

## M8 — WASM Vector Module (candidate, optional)

- Exit criteria:
  - Candidate accepted or explicitly deferred ([08](08-wasm-vector-module.md)).
  - Worker execution, ABI lifecycle, and fallback behavior verified.
  - Latency, memory-budget, and leak-check targets met.
  - Offline caching of the versioned binary confirmed.

## M9 — Lifecycle Evidence & Release Readiness

- Exit criteria:
  - Full implementation→review→test cycle with agent participation documented ([06](06-ai-development-workflow.md)).
  - Specs synchronized with final behavior.
  - All success criteria from [01](01-vision-and-scope.md) demonstrated.
  - Explicit confirmation that no out-of-scope feature was added (auto-trace remains tentative per [10](10-auto-trace-tentative.md)).

## Tracking

| Milestone | Status | Evidence |
|-----------|--------|----------|
| M0 | done | Specs approved by human owner (revision rounds complete); baseline committed to git. Phase 0 foundation documents created (plan/stack-addendum.md, plan/folder-layout.md, plan/document-model.md); repository hygiene verified (.gitignore covers TS/WASM/PWA artifacts). |
| M1 | done | Phase 1 editor core implemented per spec 02: document model + scene graph (add/select/move/resize/rotate/restyle/align/distribute/z-order/group/ungroup/duplicate/delete), undo/redo history covering every mutation with one history entry per gesture (ticket 021), zoom/pan (view-only), SVG import (valid loads as editable elements; invalid rejected with clear message), standalone SVG export matching preview, LocalStorage autosave/restore, wire-up "save to library" entry point, property inspector with live preview, canvas renderer with selection indicators. 208 unit tests colocated with source, all passing; strict `tsc --noEmit` clean. Out-of-scope guard honored: no boolean ops, no raster conversion, no accounts. Human acceptance recorded 2026-12-07 (manual checklist H1–H8). Open UX polish deferred: ticket 001 (all UI changes). |
| M2 | done | Reference image import/transform/opacity/lock/hide/ordering implemented per spec 02 (DocumentGraph API, canvas interaction, ReferencePanel UI, app.ts wiring). Excluded from exports by default (SVG verified; raster/PDF Phase 5); preview excludes refs (ticket 008 closed 2026-12-07). No auto-trace (grep clean). 303 unit tests, build PASS. Code review: autosave quota warning + 1MB import cap + locked-ref guards fixed. Human acceptance recorded 2026-12-07 (manual checklist H-M2a–h, all pass). Deferred suggestion from acceptance: dedicated layers panel for refs + SVG objects (future phase, out of M2 scope). |
| M3 | done | Animations implemented per spec 03: animation model on elements/groups (translate, scale, rotate, opacity, color) with timing controls (duration/delay/repeat/easing), per-element animation list (add/edit/remove; static state restored on removal), preview play/stop/restart controls, and SMIL export (native `<animate>`/`<animateTransform>`, no JS/CSS keyframes; no-animation output unchanged). Combination rule for multiple animations documented in plan/phase-03-animations.md (list order = emission order; transform matrices compose in list order) and locked by 8 order tests (4 preview + 4 export). 391 unit tests, `tsc --noEmit` clean. Exported sample `/tmp/opencode/phase3-sample.svg` (real `SvgExporter` output) validated in Chromium via Playwright 2026-12-07: well-formed XML (zero parsererror), 9/9 animated elements changed between sample instants, all 5 types + both combination orders + animated text confirmed playing. Human acceptance recorded 2026-12-07: round 1 opacity end-to-end (checklist H-M3a–h, "tus pruebas pasaron"); round 2 five types (checklist R2a–h, "las pruebas pasan"), which also reported the observed multi-animation order behavior (straight line for [move, rotate]; spiral for [rotate, move]) as accepted — human evidence for the combination rule. |
| M4 | done | Library & Shapes implemented per spec 04: save/list/search/rename/duplicate/delete/open/insert with thumbnail + timestamp, real IndexedDB persistence (`IndexedDbLibraryBackend`), 16 built-in shape presets browsable/insertable, save-selection-as-shape (byte-exact geometry+style round-trip, ONE undo entry), animation presets save/apply (fresh ids, ONE undo), export/import with real downloads (`vector-studio-library.json`, `vector-studio-selection.json`) and conflict auto-suffix (` (2)`, "2 renamed"). 556 unit tests (21 files), `tsc --noEmit` clean. Code review 2026-12-08: 0 BLOCKER, 2 MAJOR + 6 MINOR + 3 NIT + 1 aliasing latent — all fixed and re-verified. Chromium/Playwright 2026-12-08: reload persistence with 3 docs + thumbnails on real IndexedDB, import/export round-trip on clean library, garbage JSON rejected, network audit 155 requests 100% localhost:5174, zero JS/console errors. MCP parity deferred to M6. Human acceptance recorded 2026-12-11 (checklist 05: 16/18, approved with observations; findings → tickets 023–026; 023/024 assigned to Phase 4.5). MCP parity remains deferred to M6. |
| M5 | not started | |
| M6 | not started | |
| M7 | not started | |
| M8 | not started | |
| M9 | not started | |
