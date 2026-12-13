# Phase 6 — MCP Server

**Maps to:** M6 · spec 05
**Status:** done (2026-12-13) — 82 tools / 8 groups implemented and parity-tested; M6 closed. Work breakdown + design decisions: [phase-06-work-breakdown.md](phase-06-work-breakdown.md). Tool contract: [`docs/mcp-api.md`](../docs/mcp-api.md). Owner: this phase needs no manual testing ("Esta no creo que requiera pruebas humanas") — acceptance rests on the automated evidence below.

## Goal

AI agents can create, edit, animate, export, and store SVGs through MCP tools with results equivalent to the UI, acting on the same document model and storage.

## Entry criteria

- Phase 5 accepted (export formats complete; library/shapes and reference images complete).

## Work items (from [spec 05](../specs/05-mcp-server.md))

- Document tools: create, get, export (SVG + other formats per spec 09).
- Editing tools: add/update/transform element, group/ungroup/duplicate/delete, list elements.
- Reference-image tools: add, update, remove (parity with spec 02 functions).
- Animation tools: add/update/remove/list animations.
- Library tools: save, list, get, search, delete, list shape presets, save selection as shape, export/import library files.
- Tool descriptions discoverable by a standard MCP client.
- Input validation; structured success/error responses; clear not-found errors.
- No mutation on invalid input; responses always state whether state changed.
- Parity verification: each tool's result matches the corresponding UI operation.

## AI-agent activities

- Draft tool descriptions/schemas from the spec function tables.
- Build a parity test harness: run each UI operation and its MCP counterpart, compare outcomes.
- Adversarial testing: malformed payloads, unknown identifiers, oversized inputs.

## Deliverables

- Documented, discoverable MCP tool set covering all six tool groups (document, editing, reference images, animation, library/shapes, export).
- Parity evidence (UI vs MCP) per tool group.
- Error-path test results showing no corruption.

## Exit criteria

- [x] All spec-05 progress markers checked — 7/7 of the phase's markers (the 8th, the end-to-end agent demo, belongs to Phase 7 / M7 and is ticked there).
- [x] Parity demonstrated for every tool group, including export formats — 25 document/element + 9 reference + selection/animation/library/preset cases drive the identical host call UI-side and MCP-side and deep-compare normalized documents; export byte-matches the host SVG/PDF writers and raster output by magic bytes + exact IHDR sizes.
- [x] Error paths reject malformed requests without state corruption — schema rejections, unknown ids, invalid geometry/timing/SVG/payloads and locked targets all assert `changed: false` (or `reason: "locked"`) with a byte-identical document snapshot before/after.
- [x] Human acceptance recorded; M6 tracking row updated — owner waived manual testing for this phase (2026-12-13: "Esta no creo que requiera pruebas humanas"); closure confirmed by the owner on 2026-12-13 after reviewing the automated evidence and the demo-agent run ("Entonces la fase 6 puede cerrar para ir a la fase 7"); M6 → done in [specs/07-milestones.md](../specs/07-milestones.md).

## Verification evidence

**Date:** 2026-12-13 · **Tasks:** T1–T9 all done (see [phase-06-work-breakdown.md](phase-06-work-breakdown.md) § Tasks).

- **Gates, all green:** `npx tsc --noEmit` = 0 · `npx tsc -p tsconfig.mcp.json` = 0 · `npm run lint` = 0 errors / 0 warnings · `npm test` = **1049 tests / 43 files** (phase-entry baseline 909 / 31, i.e. +140 tests / +12 files) · `npx prettier --check` clean on every phase-6 file · `npx tsc -p scripts` unchanged (only the pre-existing `playwright` resolution errors of `phase5-export-validation.ts`).
- **Discoverability:** `npm run mcp:smoke` (real stdio subprocess, temp `VECTOR_STUDIO_DATA_DIR`) → **15/15 checks**: `tools/list` == contract (82 tools / 8 groups), one representative call per group, a rejected call (`not_found`, `changed:false`) and a schema violation, plus `state.json` holding `vector-studio:document` with the added element and `library.json` holding the saved item.
- **Contract lock:** `src/mcp/inventory.test.ts` parses the tool tables of `docs/mcp-api.md` (82 names, 8 groups) and fails if `tools/list` differs in either direction; it also asserts every tool ships a title, a >30-char description and annotations.
- **Parity:** every case runs the UI operation (the same host call the panel makes) and the MCP tool on two identically seeded sessions, then compares `normalizeForParity()` output (ids renumbered by first appearance, timestamps zeroed) — documents must be identical.
- **Error paths:** unknown ids → `not_found`; schema violations rejected by the SDK before the handler; invalid path data / non-text targets / bad SVG / malformed replace+import payloads / over-cap raster dimensions → `invalid_input` with an untouched document; empty history and empty selection → `state_conflict`; locked targets → `ok:true, changed:false, reason:"locked"`.
- **Documented deviations** (detail in the work breakdown): (1) storage MEDIUM is a file mirror with the UI's exact keys/schemas instead of browser LocalStorage/IndexedDB — owner decision, data schema-identical and interchangeable through the existing library export/import; (2) Node raster export adds `@resvg/resvg-js` + `sharp` (owner decision) so all five spec-09 formats work headless; (3) the stdio entry installs `DOMParser`/`SVGElement` from jsdom because `svg-import.ts` needs them under plain Node (host untouched, jsdom moved to `dependencies`); (4) the contract's 8 groups split spec 05's six (selection and built-in presets get their own groups); (5) `vs_element_scale` reproduces the host limitation that only path/polygon geometry scales; (6) `isCssColor` extracted to `shared/color.ts` (second copy of the pattern); (7) `vs_library_import` validates the envelope first, so a persistence failure mid-merge reports `internal` with `changed: true`.
- **Human acceptance:** not required for this phase — owner, 2026-12-13: "Esta no creo que requiera pruebas humanas".
