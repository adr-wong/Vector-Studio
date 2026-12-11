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

- [ ] Tool inventory documented and discoverable by a standard MCP client.
- [ ] Document + editing tools reach functional parity with the UI.
- [ ] Animation tools reach functional parity with the UI.
- [ ] Library tools reach functional parity with the UI (including shapes and file export/import).
- [ ] Reference-image tools reach functional parity with the UI.
- [ ] Export tools cover all formats in [09 — Export Formats](09-export-formats.md) with matching output.
- [ ] End-to-end agent demo: an AI agent builds a complete animated SVG using only MCP tools.
- [ ] Error-path tests confirm no corruption on malformed requests.
