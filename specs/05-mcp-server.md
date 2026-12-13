# 05 — MCP Server

## Goal

Expose the application's SVG creation, editing, animation, and library capabilities as MCP tools so AI agents can create and edit SVGs programmatically with results equivalent to those produced through the UI.

## Expected behaviors

- An agent connecting to the server can discover a documented set of tools with clear input/output descriptions.
- Every tool validates its input and returns structured success or error information; malformed requests never corrupt existing documents.
- Tool operations target either a working document or a library item, and are reflected in the same storage the UI uses.
- An SVG produced entirely through MCP tools renders and animates identically to one produced through the UI.
- The server is usable without any user-account mechanism.

## Functions and expected outcomes

### Document tools

| Function                        | Expected outcome                                                                                                                                  |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Create document                 | Returns a new document handle/identifier with the requested canvas size.                                                                          |
| Get document                    | Returns the current document content (structure + properties) in a machine-readable form.                                                         |
| Export document (SVG)           | Returns the final SVG source, valid and self-contained, including animation definitions.                                                          |
| Export document (other formats) | Returns PNG/WebP/JPEG/vector-PDF output for the document at the requested size/quality settings, per [09 — Export Formats](09-export-formats.md). |

### Editing tools

| Function                             | Expected outcome                                                                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Add element                          | Creates the requested shape/text with the given properties; returns its identifier.                                                |
| Update element                       | Applies property/geometry changes to the identified element.                                                                       |
| Move / transform element             | Updates position/rotation/scale as specified.                                                                                      |
| Group / ungroup / duplicate / delete | Behaves exactly as the corresponding UI function.                                                                                  |
| List elements                        | Returns identifiers and summaries of the document's elements.                                                                      |
| Add reference image                  | Places an image as a background reference (transformable, lockable, excluded from exports by default); never converts it to paths. |
| Update / remove reference image      | Applies transform/opacity/lock/hide changes or removes the reference.                                                              |

### Animation tools

| Function         | Expected outcome                                                 |
| ---------------- | ---------------------------------------------------------------- |
| Add animation    | Attaches a typed animation with timing parameters to an element. |
| Update animation | Modifies an existing animation's type, values, or timing.        |
| Remove animation | Detaches the animation; element reverts to static state.         |
| List animations  | Returns all animations with their targets and parameters.        |

### Library tools

| Function                | Expected outcome                                                                 |
| ----------------------- | -------------------------------------------------------------------------------- |
| Save to library         | Stores the current document (or a named snapshot) as a library entry.            |
| List library            | Returns entries with names and metadata.                                         |
| Get library item        | Returns the full content of an entry.                                            |
| Search library          | Returns entries matching a query.                                                |
| Delete library item     | Removes the entry.                                                               |
| List shape presets      | Returns the built-in shape preset catalog.                                       |
| Save selection as shape | Stores the provided elements as a reusable shape entry.                          |
| Export library / items  | Returns shareable export file content for selected entries or the whole library. |
| Import library file     | Merges or restores entries from an exported file, reporting name conflicts.      |

## Error-handling expectations

- Unknown element/animation/entry identifiers produce a clear "not found" error.
- Invalid SVG payloads or invalid animation parameters are rejected before any mutation occurs.
- Tool responses always state whether the document/library was modified.

## Progress markers

- [x] Tool inventory documented and discoverable by a standard MCP client — `docs/mcp-api.md` (82 tools / 8 groups) + `npm run mcp:smoke` lists them over real stdio; `src/mcp/inventory.test.ts` fails on any drift between the contract and `tools/list`.
- [x] Document + editing tools reach functional parity with the UI — 25 parity cases run the same `DocumentGraph` call UI-side and MCP-side and deep-compare the normalized documents (`src/mcp/tools/{document,element}.test.ts`).
- [x] Animation tools reach functional parity with the UI — add/update/remove/list/apply-builtin-preset parity + one-undo assertion (`src/mcp/tools/animation.test.ts`).
- [x] Library tools reach functional parity with the UI (including shapes and file export/import) — save/rename/duplicate/delete/open/insert/shape/preset/export→import parity on scrubbed listings (`src/mcp/tools/library.test.ts`), presets (`preset.test.ts`).
- [x] Reference-image tools reach functional parity with the UI — 9 parity cases incl. z-order helpers and locked-reference behaviour (`src/mcp/tools/reference.test.ts`).
- [x] Export tools cover all formats in [09 — Export Formats](09-export-formats.md) with matching output — SVG byte-identical to `serializeDocumentToSvg`, PDF byte-identical to `serializeDocumentToPdf`, PNG/JPEG/WebP verified by magic bytes + exact IHDR dimensions (`src/mcp/tools/export.test.ts`).
- [x] End-to-end agent demo: an AI agent builds a complete animated SVG using only MCP tools. — **Phase 7 / M7** closed 2026-12-13: live agent run 4/4 scenarios PASS (MCP only) + UI↔MCP comparison GLOBAL identical + zero tool gaps; evidence in `evidencias/phase-07/` (INDEX, comparison.md, review.md, live/ with 7 session traces); detail in [plan/phase-07-agent-demo.md](../plan/phase-07-agent-demo.md).
- [x] Error-path tests confirm no corruption on malformed requests — schema rejections, unknown ids, invalid geometry/timing/SVG/payloads and locked targets all assert `changed: false` (or `reason: "locked"`) plus a byte-identical document snapshot before/after.
