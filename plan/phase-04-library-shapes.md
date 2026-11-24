# Phase 4 — Library & Shapes

**Maps to:** M4 · spec 04
**Status:** not started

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

- [ ] All spec-04 progress markers checked.
- [ ] Round-trip: save → restart → search → open → edit verified.
- [ ] Duplicate proven independent of original.
- [ ] Built-in presets and save-as-shape work.
- [ ] Export → import restores items on a clean library.
- [ ] No account/sync mechanisms introduced.
- [ ] Human acceptance recorded; M4 tracking row updated.
