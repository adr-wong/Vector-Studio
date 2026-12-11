# Phase 4 — Library & Shapes

**Maps to:** M4 · spec 04
**Status:** done (2026-12-11)

## Goal

Users save, find, and reuse SVGs, shapes, and animation presets across sessions — including built-in shape presets for fast mockups and file export/import for backup and team sharing.

## Entry criteria

- Phase 3 accepted (animations export correctly; save entry point from Phase 1 exists).

## Work items (from [spec 04](../specs/04-library.md))

- Save current document to library: name, thumbnail, timestamp.
- List, search/filter by name, rename, duplicate (independent copy), delete (with confirmation).
- Open item (loads as document) and insert item into current document (non-destructive).
- Animation presets: save and re-apply to other elements.
- Built-in shape preset catalog (stars, arrows, callouts, etc.) browsable and insertable.
- Save selection as shape; inserting later reproduces original geometry and styling.
- Export library items (selection or whole library) to shareable files.
- Import library file, merging/restoring with predictable duplicate-name handling.
- Persistence across restarts (per Phase 0 storage decision). Cloud sync is not in scope.

## AI-agent activities

- Implement library/shapes operations against the spec function table.
- Test persistence, duplicate-independence, and save-as-shape round-trip.
- Run the backup/share scenario: export → clean import → verify.
- Verify MCP-parity readiness: operations are later mirrored by MCP tools (Phase 6).

## Deliverables

- Working library with all spec-04 operations, including shapes and file export/import.
- Restart-survival verification evidence.
- Animation preset save/re-apply working.
- Backup/share round-trip evidence.

## Exit criteria

- [x] All spec-04 progress markers checked (except MCP parity → Phase 6, see Verification evidence).
- [x] Round-trip: save → restart → search → open → edit verified.
- [x] Duplicate proven independent of original.
- [x] Built-in presets and save-as-shape work.
- [x] Export → import restores items on a clean library.
- [x] No account/sync mechanisms introduced.
- [x] Human acceptance recorded 2026-12-11 (checklist `pendiente-pruebas/05-fase4-libreria.md`: 16/18, approved with observations — tickets 023–026); M4 tracking row updated.

## Verification evidence

- Unit tests: baseline 391 → **556 passing (21 files)**; `npx tsc --noEmit` = 0 errors. New suites: shared/library (types + deep validation), shared/shape-presets (16 presets, DOMParser well-formedness), persistence/library-store (CRUD/search/duplicate-independence/restart-via-JSON-boundary/import-export round-trip/conflict suffixes/partial-import), persistence/indexeddb (availability/fallback/failure path), library/library-service (all spec-04 graph operations, save-as-shape round-trip, preset apply with ONE undo entry, thumbnails), library-panel (15+ UI tests), graph (+11 insert tests), export (+3 serializer tests).
- Code review (2026-12-08): 0 BLOCKER, 2 MAJOR + 6 MINOR + 3 NIT + 1 aliasing latent — ALL fixed and re-verified:
  - async rejection guards (`runGuarded` + app.ts catches);
  - multi-item export UI added — checkboxes + `Export selected (n)`;
  - deep `validateLibraryFile` incl. per-element/animation checks and `data:`-only thumbnails;
  - per-item cache merge on import;
  - preset insert try/catch;
  - structuredClone in applyAnimationPreset;
  - thumbnail backdrop normalization.
- Browser validation (Playwright/Chromium, 2026-12-08, http://localhost:5174):
  - backend = `IndexedDbLibraryBackend` (NOT memory fallback); library NOT in localStorage;
  - save/duplicate/rename/search/header-save flow;
  - RELOAD with 3 documents + thumbnails + timestamps persisting on real IndexedDB and autosaved document restored (undo=0);
  - 16 built-in presets browsable/insertable, search filters them;
  - save-selection-as-shape round-trip byte-exact on insert (geometry+style), insert = exactly ONE undo entry (verified by delta + undo/redo);
  - real file downloads: `vector-studio-library.json` (v1, 4 items) and `vector-studio-selection.json` (2 items);
  - delete-all with confirm → clean library → import restores 2 items → second import auto-suffixes ` (2)` with status "2 renamed";
  - garbage JSON rejected with message and library untouched;
  - animation preset save + apply to another element (fresh animation ids, ONE undo, timing/type preserved);
  - Open loads full content and clears undo context;
  - network audit: 155 requests ALL to localhost:5174, zero external hosts; zero JS/console errors.
  - One bug found in browser (exportAll missing success status) → fixed + unit test + re-verified in browser.
- **Documented deviations:**
  - (a) spec-04 marker "MCP tools reach parity with UI library operations" is Phase 6 work (plan/phase-06 lists it as its own work item) — left unchecked intentionally;
  - (b) Phase-1 promised "save to library" entry point was absent from app.ts — created here (`vs-save-to-library`);
  - (c) `src/host/library/` directory added as a documented extension of the Phase-0 folder layout (operation layer between persistence and UI, mirrors the future MCP `tools/library.ts` surface);
  - (d) name entry uses native `window.prompt` (minimal interruption);
  - (e) inserting a saved document item inserts its ELEMENTS only — reference images are workspace aids and do not travel with library items;
  - (f) Open clears undo history (new-document context), Insert is undoable.
- Human acceptance: PENDING — checklist issued at `pendiente-pruebas/05-fase4-libreria.md` (18 tests + known-decisions notes).

**Human acceptance (2026-12-11):** checklist 05 executed by the human owner — 16/18 cases passed (case 8 pending: multi-select gap → ticket 026; case 17 optional not run). Observations recorded as tickets 023 (thumbnail not displayed — fix assigned to Phase 4.5), 024 (preset fidelity — Phase 4.5), 025 (update saved item — enhancement, backlog), 026 (multi-select — out of Phase 4.5). Phase 4 accepted.
