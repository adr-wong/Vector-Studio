# Document Model — Conceptual Outline

**Maps to:** Phase 0 work item "Define the document model at a conceptual level" · spec 02 functions table
**Status:** proposed (awaiting human approval)

## Purpose

Record the document model at a conceptual level (no code) so the host UI and the MCP server stay in parity. Every UI operation in spec 02 must have a corresponding MCP tool operating on the same model, and vice versa.

## Core concepts

### Document

The top-level editable artifact. Holds:
- Canvas size (width × height, viewBox equivalent).
- The element tree (scene graph) with z-order.
- Document-level metadata (title, created/modified timestamps).
- Reference-image layer (images that are tracing aids only; excluded from exports by default per spec 02).

### Elements

Each element carries an `id`, `type`, `visible` flag, `locked` flag, `z-index`, and a property bag.

Supported element types (from spec 02 "Add element"):

| Type | Conceptual properties |
|------|-----------------------|
| rect | x, y, width, height, rx/ry, fill, stroke, stroke-width, opacity |
| ellipse | cx, cy, rx, ry, fill, stroke, stroke-width, opacity |
| line | x1, y1, x2, y2, stroke, stroke-width, opacity |
| path / polygon | d / points, fill, stroke, stroke-width, opacity |
| text | x, y, font-family, font-size, fill, content, opacity |
| reference-image | src (embedded), x, y, width, height, opacity/dim, lock/hide, z-order (excluded from exports) |
| group | child element ids, transform (move/rotate/scale as a unit) |

### Properties

Editable attributes exposed to the property inspector (spec 02 "Edit properties"):
- Geometry: coordinates, size, radius, points/path data.
- Style: fill, stroke, stroke-width, opacity.
- Text: font-family, font-size, content.
- Visibility / locking: visible, locked.
- Stacking: z-index / reorder.

### Animations

Conceptual animation record (spec 03):
- Target element id.
- Animation type (translate, rotate, scale, opacity, custom).
- Timing: duration, delay, iteration count, direction, easing.
- Keyframes / from→to values.
- Playback state (preview vs. exported SVG).

### History

Undo/redo ledger (spec 02 "Undo / Redo"):
- Ordered stack of document-state mutations.
- Each entry: inverse mutation so state can be stepped backward/forward without data loss.
- Covers every mutation type: add, move, resize, restyle, group, duplicate, delete, reference-image transform/adjust/lock/hide.

## Parity requirements (host ↔ MCP)

- Every spec 02 function (create document, add element, select, move, resize, edit properties, align/distribute/reorder, group/ungroup, duplicate, delete, undo/redo, zoom/pan, import SVG, import reference image, transform/adjust/lock/hide reference image, export, save to library) must be expressible as an MCP tool operating on this same model.
- Documents produced by the UI and by MCP must be byte-equivalent in meaning (same element tree, same properties, same animations, same history-capable model).
- Reference images are never auto-traced and never appear in exports by default, in both UI and MCP.

## What is intentionally out of scope here

- Concrete JSON/TypeScript schema (kept in `src/shared/model.ts` in Phase 1).
- Serialization format beyond "same model in memory".
- Advanced vector editing (boolean operations, path editing beyond add) — out of scope per spec 02 constraints.
- User accounts, sync, or collaboration — out of scope per spec 01.
