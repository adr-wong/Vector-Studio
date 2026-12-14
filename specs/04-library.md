# 04 — Library & Shapes

## Goal

Persist created SVGs, user-made shapes, built-in shape presets, and reusable animation presets (saved by the user or built-in, e.g. the «Vaivén» swing) so users can save, find, and reuse them across sessions and across documents — including exporting them as files for backup and sharing — and so agents can store and retrieve the same assets via MCP.

## Expected behaviors

- Saving an item from the editor adds it to the library without interrupting editing.
- The library survives application restarts (local persistence).
- Opening a library item loads it into the editor as a new document or inserts it into the current document.
- Renaming, duplicating, and deleting library items behave predictably and are undo-safe where applicable.
- A set of built-in preset shapes is available immediately for fast mockups.
- Selecting elements and saving them as a shape adds a reusable shape to the library.
- Libraries (or individual items) can be exported to files and imported elsewhere for backup or team sharing (consistent icon style across workers).
- No account or network storage is required.

## Functions and expected outcomes

| Function                          | Expected outcome                                                                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Save current document to library  | A new library entry appears with a name, thumbnail, and timestamp.                                                                   |
| List library                      | All stored items are shown with name and preview thumbnail.                                                                          |
| Search / filter by name           | Only matching items remain visible.                                                                                                  |
| Open item                         | Its full content loads into the editor for further editing.                                                                          |
| Insert item into current document | Its contents are added to the active document without replacing it.                                                                  |
| Duplicate item                    | An independent copy appears in the library; editing the copy does not affect the original.                                           |
| Rename item                       | The new name is stored and used in search.                                                                                           |
| Delete item                       | The item leaves the library; a confirmation step prevents accidental loss.                                                           |
| Save animation preset             | A reusable animation configuration is stored and can be applied to other elements.                                                   |
| Browse built-in animation presets | A built-in set of animation presets (the «Vaivén» swing: rotate with ida y vuelta) is listed and applicable to the selected element. |
| Browse shape presets              | A built-in set of shapes (stars, arrows, callouts, etc.) is listed and insertable into the document.                                 |
| Save selection as shape           | The current selection is stored as a named shape; inserting it later reproduces the original geometry and styling.                   |
| Export library item(s) to file    | One item, selected items, or the whole library downloads as shareable files.                                                         |
| Import library file               | An exported file loads and merges into (or restores) the library; conflicts (duplicate names) are handled predictably.               |
| Library access via MCP            | An agent can save, list, search, get, delete, export, and import library items with equivalent results.                              |

## Constraints

- Storage is local to the user's environment; file-based export/import for backup and sharing is in scope, cloud sync is not.
- Library items and shapes are ordinary SVG content (plus optional animation presets) — no proprietary binary formats.

## Progress markers

- [x] Save / list / open round-trip works and survives restart.
- [x] Search and rename behave as specified.
- [x] Duplicate creates a genuinely independent copy.
- [x] Insert-into-document works without clobbering existing content.
- [x] Animation presets save and re-apply correctly.
- [x] Built-in animation presets are browsable and applicable (Vaivén, plan T-B2).
- [x] Built-in shape presets are browsable and insertable.
- [x] Save selection as shape round-trips (save → insert reproduces geometry and styling).
- [x] Export → import round-trip restores items on a clean library (backup/share scenario).
- [x] MCP tools reach parity with UI library operations. — Phase 6 closed 2026-12-13: `src/mcp/tools/library.test.ts` + `preset.test.ts` run the identical host call UI-side and MCP-side (see [05 — MCP Server](05-mcp-server.md)); Phase 4 provided the mirrorable LibraryService layer.
