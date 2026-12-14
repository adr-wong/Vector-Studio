# 02 — SVG Editor

## Goal

Provide a single-page editing surface where a user can create a new SVG document, add and modify shapes and text, arrange them, and export the result — with all operations reflected live in a preview.

## Expected behaviors

- Opening the app presents an empty canvas (or the last opened document) plus tool and property panels.
- Every mutation (add, move, resize, restyle, delete) is immediately visible in the preview.
- Undo/redo restores any previous document state without data loss.
- Closing and reopening the application restores the working document and the library.
- Export produces a standalone file whose visual result matches the preview (format behavior in [09 — Export Formats](09-export-formats.md)).
- Reference images are tracing aids: they never auto-trace and never appear in exports by default.

## Functions and expected outcomes

| Function                                                               | Expected outcome                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Create document                                                        | A blank SVG document of a defined canvas size exists and is editable.                                                                                                                                                                                                       |
| Add element (rect, ellipse, line, path/polygon, text)                  | The element appears on the canvas with default properties and is selected.                                                                                                                                                                                                  |
| Select element                                                         | Selection indicators appear; its properties load into the inspector.                                                                                                                                                                                                        |
| Move element                                                           | The element follows the pointer/inputs and lands at the new position.                                                                                                                                                                                                       |
| Resize / rotate element                                                | Geometry updates visibly; proportions behave predictably (aspect lock optional).                                                                                                                                                                                            |
| Edit properties (fill, stroke, opacity, font, coordinates)             | The change applies to the selected element in real time.                                                                                                                                                                                                                    |
| Edit geometry (path `d` / polygon `points`)                            | The path `d` string and the polygon vertices are editable in the property inspector with validation; invalid input is rejected with a short message and leaves the document unchanged.                                                                                      |
| Draw path/polygon by clicking (click-click line/polygon with 45° snap) | Each click adds a vertex with a ghost segment following the pointer; Enter, double-click, or a click on the first vertex closes it into a valid path/polygon; Esc cancels leaving no element; one undo per drawing (the manual editors above remain available as fallback). |
| Edit path nodes on canvas                                              | With a path selected, each node shows a handle (and in/out tangent handles on curved segments); dragging an anchor or tangent handle updates the `d` live, costs one undo per gesture (none if the pointer does not move), and the inspector `d` stays in sync.             |
| Path node/segment context menu                                         | Right-click on a node or a segment opens a categorized menu (convert corner ↔ smooth/symmetric, break/realign tangent, insert point, split segment, close/open path, reverse direction); each operation produces a `d` that passes validation and costs one undo step.      |
| Draw curves by dragging (Figma-style)                                  | Click+drag while drawing stretches a tangent and creates a cubic curve (C/S); dragging an existing straight segment converts it into a curve; Esc during the gesture cancels leaving no element or leftovers.                                                               |
| Draw open polyline                                                     | Clicks can create an OPEN path (no trailing `Z`); closing is an explicit command; the existing closed click-click mode keeps working unchanged.                                                                                                                             |
| Path shape templates                                                   | Common shapes (rounded rect, star, heart, arrow) insert from a menu reusing the preset system, landing as valid editable paths.                                                                                                                                             |
| Align / distribute / reorder (z-order)                                 | Element positions or stacking order update as requested.                                                                                                                                                                                                                    |
| Group / ungroup                                                        | Treated units select, move, and transform together; ungroup restores individuals.                                                                                                                                                                                           |
| Duplicate                                                              | An identical copy appears offset from the original and becomes selected.                                                                                                                                                                                                    |
| Delete                                                                 | The element is removed and remains recoverable via undo.                                                                                                                                                                                                                    |
| Undo / Redo                                                            | Document state steps backward/forward through history.                                                                                                                                                                                                                      |
| Zoom / pan                                                             | View magnifies/shifts without altering document coordinates.                                                                                                                                                                                                                |
| Import SVG (file)                                                      | A valid SVG file loads as editable elements; invalid files are rejected with a clear message.                                                                                                                                                                               |
| Import reference image                                                 | An image file loads onto the canvas as a background reference, with its data embedded in the document; it is not converted to paths and cannot be exported as vector content.                                                                                               |
| Transform reference image (move/scale)                                 | The image repositions/resizes under the drawing without affecting SVG elements.                                                                                                                                                                                             |
| Adjust reference image (opacity/dim)                                   | Visibility changes live so traced lines stand out against the image.                                                                                                                                                                                                        |
| Lock / hide reference image                                            | A locked image cannot be selected or moved; a hidden one is invisible in the canvas.                                                                                                                                                                                        |
| Reference image ordering                                               | The image can sit behind all elements (default) or between layers; it is excluded from exports by default.                                                                                                                                                                  |
| Export                                                                 | Downloads the document in the requested format — see [09 — Export Formats](09-export-formats.md).                                                                                                                                                                           |
| Save to library                                                        | Current document is stored and appears in the library (see [04 — Library & Shapes](04-library.md)).                                                                                                                                                                         |

## Constraints

- Editing capability is deliberately limited to the listed operations; advanced vector editing is out of scope.
- The editor must not require any server-side account or network service to function.

## Progress markers

- [x] Blank document can be created and saved.
- [x] All listed element types can be added and manipulated.
- [x] Property inspector edits apply live to the selection.
- [x] Undo/redo covers every mutation type.
- [x] Import and export round-trip an SVG without visual regression.
- [x] Reference image can be imported, transformed, adjusted, locked, and hidden.
- [x] Reference images are excluded from exports by default.
- [x] UI-produced documents are byte-equivalent in meaning to MCP-produced documents (same document model).
- [x] Path `d` and polygon `points` can be edited from the property inspector with validation.
- [x] Path nodes and curves can be edited directly on the canvas (scope amendment, ticket 050 — approved by the human owner on 2026-12-14; [01 out-of-scope](01-vision-and-scope.md) amended accordingly).
