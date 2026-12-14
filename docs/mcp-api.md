# Vector Studio MCP — API Reference

**Status:** contract for Phase 6 (`src/mcp/` — not implemented yet).
**Source of truth:** the current host-layer API (parity inventory in [§9](#9-parity-matrix-current-code--tools)).
**Related:** [spec 05 — MCP Server](../specs/05-mcp-server.md), [spec 04 — Library](../specs/04-library.md), [spec 09 — Export Formats](../specs/09-export-formats.md).

This document defines every MCP tool the server exposes. An MCP "tool" is the
MCP equivalent of an endpoint: one named operation with a JSON input schema and
a structured output. **Every operation the application uses today must have a
tool** — the parity matrix (§9) is the checklist that guarantees it; new host
operations land here first, then in code.

---

## 1. Principles

- **Parity with the UI.** Every tool runs through the same host services the
  UI uses (`DocumentGraph`, `Selection`, `LibraryService`, the export
  serializers). An SVG built entirely with tools renders and animates
  identically to one built by hand.
- **Same storage.** Document mutations are autosaved by the host (localStorage)
  and library mutations go through the same `LibraryStore` backend the panel
  uses. There is no separate MCP state and no user-account mechanism.
- **Validate before mutating.** Invalid input is rejected before any mutation;
  a failed call never corrupts the document or the library.
- **Always report whether state changed.** Success responses carry
  `changed: boolean` (spec 05: "responses always state whether the
  document/library was modified").
- **One undo entry per call.** Each mutating tool collapses into a single undo
  step (the graph's snapshot-per-gesture rule), unless the call runs inside an
  open transaction (§3.4).

---

## 2. Conventions

### 2.1 Naming

Tools are named `vs_<group>_<action>`:

| Group       | Scope                                           |
| ----------- | ----------------------------------------------- |
| `document`  | document lifecycle, SVG import, history         |
| `element`   | create/edit/organize artwork elements           |
| `selection` | selection state (drives several other tools)    |
| `reference` | reference (tracing) images                      |
| `animation` | per-element animations                          |
| `library`   | saved documents / shapes / presets (spec 04)    |
| `preset`    | built-in catalogs (`shape-presets`, animations) |
| `export`    | SVG / PNG / WebP / JPEG / PDF output            |

### 2.2 Response envelope

Every tool returns one JSON object:

```json
{ "ok": true, "changed": true, "result": {/* tool-specific */} }
```

```json
{
  "ok": false,
  "changed": false,
  "error": {
    "code": "not_found",
    "message": "Element not found: el_nosuch",
    "subject": { "type": "element", "id": "el_nosuch" }
  }
}
```

- `changed` is `false` for read-only tools and for accepted no-ops (see §3.3).
- `error.code` is one of the catalog in §7; `message` is human-readable and
  stable enough to log.

### 2.3 Identifiers

| Kind              | Producer                          | Notes                                  |
| ----------------- | --------------------------------- | -------------------------------------- |
| Document `id`     | `DocumentGraph.createDocument`    | `doc_…`                                |
| Element `id`      | host (`generateElementId`)        | returned by add/insert tools; opaque   |
| Animation `id`    | `DocumentGraph.addAnimation`      | assigned on add, never client-supplied |
| Reference `id`    | `DocumentGraph.addReferenceImage` | opaque                                 |
| Library item `id` | `LibraryStore.add`                | `lib_<time>_<rand>`                    |

Ids are never reused; unknown ids always produce `not_found` (§7).

### 2.4 Units and geometry

- Coordinates are document pixels; `(0,0)` is the page top-left.
- `rotation` is degrees clockwise; rotation pivots on the element's bounding
  box center unless an animation carries an explicit `center`.
- Colors are CSS strings (`#rrggbb`, `#rgb`, …) — the same values the property
  inspector writes.
- Timestamps are epoch milliseconds.

---

## 3. Shared data model

Full TypeScript definitions live in `src/shared/model.ts` and
`src/shared/library.ts`; this is the agent-facing summary.

### 3.1 Document

```json
{
  "id": "doc_…",
  "width": 800,
  "height": 600,
  "elements": [/* Element[] in z-order */],
  "referenceImages": [/* ReferenceImage[] */],
  "metadata": { "title": "Poster", "created": 1733000000000, "modified": 1733000000000 }
}
```

### 3.2 Element

```json
{
  "id": "el_…",
  "type": "rect | ellipse | line | path | polygon | text | image | group",
  "visible": true,
  "locked": false,
  "zIndex": 0,
  "parentId": "el_…",
  "name": "Hero shape",
  "properties": {
    "x": 0,
    "y": 0,
    "width": 100,
    "height": 50,
    "fill": "#2563eb",
    "stroke": "#0f172a",
    "stroke-width": 2,
    "opacity": 1,
    "rotation": 0
  },
  "animations": [/* Animation[] — optional */]
}
```

`properties` is type-dependent (rect/ellipse geometry, `d` for path, `points`
for polygon, `content`/`font-family`/`font-size` for text, `src` for image) —
`ElementProperties` in `src/shared/model.ts` is the authoritative list.

### 3.3 Animation

A discriminated union on `type`; `from`/`to` shapes differ per type:

| `type`      | `from` / `to`    | Extra fields                                     |
| ----------- | ---------------- | ------------------------------------------------ |
| `translate` | `{x, y}`         | —                                                |
| `scale`     | `{x, y}`         | —                                                |
| `rotate`    | number (degrees) | `center?: {x, y}` (pivot; default = bbox center) |
| `opacity`   | number 0–1       | —                                                |
| `color`     | CSS color string | `property: "fill" \| "stroke"`                   |

Every animation carries `timing`:

```json
{ "durationMs": 2000, "delayMs": 0, "repeat": 3, "easing": "ease-in-out", "alternate": true }
```

`repeat` is a finite number ≥ 1 or `"infinite"`; `easing` ∈ `linear | ease |
ease-in | ease-out | ease-in-out`; `alternate` only matters with
`repeat: "infinite"` (out-and-back cycle).

### 3.4 Reference image

```json
{
  "id": "…",
  "src": "data:image/png;base64,…",
  "x": 10,
  "y": 10,
  "width": 320,
  "height": 240,
  "opacity": 0.5,
  "visible": true,
  "locked": false,
  "zIndex": -1
}
```

`src` MUST be a `data:image/…` URL (host-enforced). Reference images are
workspace tracing aids: excluded from exports by default, never converted to
paths, and never inserted by `vs_library_insert`.

### 3.5 Library item (spec 04)

```json
{
  "id": "lib_…",
  "name": "Logo",
  "kind": "document | shape | animation-preset",
  "createdAt": 0,
  "updatedAt": 0,
  "thumbnail": "data:image/svg+xml,…",
  "content": {}
}
```

`content` shape depends on `kind`: a whole `Document`, `{width, height,
elements}` for shapes, `{animations}` for presets.

---

## 4. Document tools

| Tool                             | Description                                                                                                          | Input → Output                              | Parity source                              |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------ |
| `vs_document_create`             | Create a new working document (replaces current; pushes history).                                                    | `{width?, height?, title?}` → `document`    | `graph.createDocument`                     |
| `vs_document_get`                | Current working document (structure + properties).                                                                   | `{}` → `document`                           | `graph.getDocument`                        |
| `vs_document_replace`            | Replace the document wholesale (open/import/restore; no history).                                                    | `{document}` → `document`                   | `graph.setDocument`                        |
| `vs_document_clear`              | Reset the canvas to an empty document (UI: Reset button).                                                            | `{}` → `document`                           | `graph.clearDocument`                      |
| `vs_document_import_svg`         | Parse SVG markup. `mode:"replace"` swaps the document; `mode:"insert"` adds its elements (fresh ids, one undo step). | `{svg, mode}` → `{document? , elementIds?}` | `graph.importSvg` / `graph.insertSvg`      |
| `vs_document_undo`               | Undo one entry.                                                                                                      | `{}` → `document`                           | `graph.undo`                               |
| `vs_document_redo`               | Redo one entry.                                                                                                      | `{}` → `document`                           | `graph.redo`                               |
| `vs_document_history`            | Undo/redo counters (UI disables buttons from these).                                                                 | `{}` → `{undo: number, redo: number}`       | `graph.getHistory` / `canUndo` / `canRedo` |
| `vs_document_begin_transaction`  | Open a transaction (nestable; the outermost commit pushes ONE undo entry).                                           | `{}` → `{open: true}`                       | `graph.beginTransaction`                   |
| `vs_document_commit_transaction` | Close the current transaction level (silent no-op when none is open).                                                | `{}` → `{open: boolean}`                    | `graph.commitTransaction`                  |

> Transactions exist so an agent can perform a multi-tool gesture (e.g. add +
> align + group) as a single undo step, exactly like the UI's drag gestures.
> Nesting is supported (the graph keeps a depth counter) and only the
> outermost commit pushes the single history entry; committing with no open
> transaction is a silent no-op — both mirror the current `beginTransaction` /
> `commitTransaction` behavior.

---

## 5. Element tools

### 5.1 Create, read, update

| Tool                | Description                                                                                         | Input → Output                         | Parity source                           |
| ------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------- | --------------------------------------- |
| `vs_element_add`    | Create an element of `type` at top z-index; optional initial `properties` applied in the same call. | `{type, properties?, id?}` → `element` | `graph.addElement` (+ `restyleElement`) |
| `vs_element_get`    | One element by id.                                                                                  | `{id}` → `element`                     | `graph.getElement`                      |
| `vs_element_list`   | All elements sorted by z-index (summaries: id, type, name, bounds).                                 | `{}` → `element[]`                     | `graph.getElementsSortedByZ`            |
| `vs_element_bounds` | Bounding box of one or more elements (document coordinates).                                        | `{id}` or `{ids}` → `boundingBox`      | `getElementBounds`                      |
| `vs_element_update` | Apply property/geometry/style changes (fill, stroke, geometry, rotation…).                          | `{id, properties}` → `element`         | `graph.restyleElement`                  |

### 5.2 Transform

| Tool                           | Description                                        | Input → Output                                 | Parity source              |
| ------------------------------ | -------------------------------------------------- | ---------------------------------------------- | -------------------------- |
| `vs_element_move`              | Translate by delta.                                | `{id, dx, dy}` → `element`                     | `graph.moveElement`        |
| `vs_element_set_position`      | Absolute position of the geometry origin.          | `{id, x, y}` → `element`                       | `graph.setElementPosition` |
| `vs_element_resize`            | Set width/height (rect/ellipse/image…).            | `{id, width, height}` → `element`              | `graph.resizeElement`      |
| `vs_element_scale`             | Scale by factors around an optional origin.        | `{id, sx, sy, ox?, oy?}` → `element`           | `graph.scaleElement`       |
| `vs_element_rotate`            | Rotate by degrees around the bbox center.          | `{id, degrees}` → `element`                    | `graph.rotateElement`      |
| `vs_element_set_opacity`       | Set opacity 0–1.                                   | `{id, opacity}` → `element`                    | `graph.setElementOpacity`  |
| `vs_element_set_font`          | Text font family/size.                             | `{id, family?, size?}` → `element`             | `graph.setElementFont`     |
| `vs_element_set_content`       | Text content.                                      | `{id, content}` → `element`                    | `graph.setElementContent`  |
| `vs_element_set_geometry`      | Path `d` and/or polygon `points` (vertex editing). | `{id, d?, points?}` → `element`                | `graph.setElementGeometry` |
| `vs_element_set_line_endpoint` | Move one endpoint of a line.                       | `{id, endpoint: "p1"\|"p2", x, y}` → `element` | `graph.setLineEndpoint`    |

### 5.3 State, naming, z-order

| Tool                        | Description                                        | Input → Output                | Parity source                |
| --------------------------- | -------------------------------------------------- | ----------------------------- | ---------------------------- |
| `vs_element_set_visibility` | Show/hide (hidden elements export as invisible).   | `{id, visible}` → `element`   | `graph.setElementVisibility` |
| `vs_element_set_locked`     | Lock/unlock (locked elements reject mutations).    | `{id, locked}` → `element`    | `graph.setElementLock`       |
| `vs_element_set_name`       | Optional element name (shown in the Layers panel). | `{id, name}` → `element`      | `graph.setElementName`       |
| `vs_element_set_z_index`    | Set z-index explicitly.                            | `{id, zIndex}` → `element`    | `graph.setElementZIndex`     |
| `vs_element_bring_to_front` | Move to top of stack.                              | `{id}` → `element`            | `graph.bringToFront`         |
| `vs_element_send_to_back`   | Move to bottom of stack.                           | `{id}` → `element`            | `graph.sendToBack`           |
| `vs_element_move_z`         | Move one step up/down.                             | `{id, direction}` → `element` | `graph.moveElementZ`         |
| `vs_element_remove`         | Delete the element.                                | `{id}` → `{removed: true}`    | `graph.removeElement`        |
| `vs_element_duplicate`      | Duplicate (fresh id, above the original).          | `{id}` → `element`            | `graph.duplicateElement`     |

### 5.4 Grouping and arrangement

| Tool                    | Description                                                               | Input → Output                            | Parity source              |
| ----------------------- | ------------------------------------------------------------------------- | ----------------------------------------- | -------------------------- |
| `vs_element_group`      | Group elements under a group element (children keep relative geometry).   | `{ids, groupId?}` → `{groupId, childIds}` | `graph.groupElements`      |
| `vs_element_ungroup`    | Dissolve a group (children keep their absolute geometry).                 | `{id}` → `elementIds`                     | `graph.ungroupElement`     |
| `vs_element_align`      | Align ≥ 2 elements: `left \| center \| right \| top \| middle \| bottom`. | `{ids, alignment}` → `{changed}`          | `graph.alignElements`      |
| `vs_element_distribute` | Distribute ≥ 3 elements evenly: `axis: horizontal \| vertical`.           | `{ids, axis}` → `{changed}`               | `graph.distributeElements` |

> Scope note (ticket 029, open): distribution currently spans the selection's
> own extents — the "whole page" scope option does not exist yet, so the MCP
> tool mirrors current UI behavior.

---

## 6. Selection, reference, animation, library, preset and export tools

### 6.1 Selection tools

Element selection and reference-image selection are mutually exclusive
(selecting one kind clears the other) — the tools mirror `Selection`.

| Tool                            | Description                                                  | Input → Output                                      | Parity source                            |
| ------------------------------- | ------------------------------------------------------------ | --------------------------------------------------- | ---------------------------------------- |
| `vs_selection_get`              | Current selection: ids in order, primary, reference id.      | `{}` → `{ids, primary, size, isEmpty, referenceId}` | getters of `Selection`                   |
| `vs_selection_set`              | Replace the selection (also covers select-one / select-all). | `{ids}` → selection state                           | `Selection.set` / `select` / `selectAll` |
| `vs_selection_add`              | Add an id (multi-select).                                    | `{id}` → selection state                            | `Selection.add`                          |
| `vs_selection_remove`           | Remove an id.                                                | `{id}` → selection state                            | `Selection.remove`                       |
| `vs_selection_toggle`           | Toggle an id in/out of the selection.                        | `{id}` → selection state                            | `Selection.toggle`                       |
| `vs_selection_select_reference` | Select a reference image (clears element selection).         | `{id}` → selection state                            | `Selection.selectReference`              |
| `vs_selection_clear`            | Clear everything.                                            | `{}` → selection state                              | `Selection.clear`                        |

### 6.2 Reference-image tools

| Tool                          | Description                                                             | Input → Output                                                        | Parity source                            |
| ----------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------- |
| `vs_reference_list`           | Reference images in z-order.                                            | `{}` → `referenceImage[]`                                             | `graph.getReferenceImagesSortedByZ`      |
| `vs_reference_get`            | One reference image.                                                    | `{id}` → `referenceImage`                                             | `graph.getReferenceImage`                |
| `vs_reference_add`            | Add a tracing image (defaults: centered, opacity 0.5, behind elements). | `{src, width, height, x?, y?, opacity?}` → `referenceImage`           | `graph.addReferenceImage`                |
| `vs_reference_update`         | Patch geometry/opacity/zIndex (geometry ignored while locked).          | `{id, x?, y?, width?, height?, opacity?, zIndex?}` → `referenceImage` | `graph.updateReferenceImage`             |
| `vs_reference_set_visibility` | Show/hide.                                                              | `{id, visible}` → `referenceImage`                                    | `graph.setReferenceImageVisibility`      |
| `vs_reference_set_locked`     | Lock/unlock (locked refs reject geometry changes).                      | `{id, locked}` → `referenceImage`                                     | `graph.setReferenceImageLocked`          |
| `vs_reference_remove`         | Delete one reference.                                                   | `{id}` → `{removed: true}`                                            | `graph.removeReferenceImage`             |
| `vs_reference_clear`          | Delete all references.                                                  | `{}` → `{removed: number}`                                            | `graph.clearReferenceImages`             |
| `vs_reference_send_behind`    | Send behind all elements.                                               | `{id}` → `referenceImage`                                             | `graph.sendReferenceImageBehindElements` |
| `vs_reference_bring_front`    | Bring in front of every element.                                        | `{id}` → `referenceImage`                                             | `graph.bringReferenceImageToFront`       |
| `vs_reference_move_z`         | Move one step up/down in the reference stack.                           | `{id, direction}` → `referenceImage`                                  | `graph.moveReferenceImageZ`              |

### 6.3 Animation tools

| Tool                                | Description                                                                      | Input → Output                                  | Parity source                                |
| ----------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------- |
| `vs_animation_list`                 | Animations attached to an element.                                               | `{elementId}` → `animation[]`                   | `graph.getAnimations`                        |
| `vs_animation_add`                  | Attach a typed animation (server assigns `id`).                                  | `{elementId, animation}` → `animation`          | `graph.addAnimation`                         |
| `vs_animation_update`               | Patch type-specific values/timing of one animation.                              | `{elementId, animationId, patch}` → `animation` | `graph.updateAnimation`                      |
| `vs_animation_remove`               | Detach one animation (element returns to static state).                          | `{elementId, animationId}` → `{removed: true}`  | `graph.removeAnimation`                      |
| `vs_animation_apply_builtin_preset` | Apply a built-in catalog preset (e.g. `vaiven`) to an element as ONE undo entry. | `{presetId, elementId?}` → `{applied: number}`  | `LibraryService.applyBuiltinAnimationPreset` |

Validation mirrors `validateAnimation`: `durationMs > 0`, `delayMs ≥ 0`,
`repeat ≥ 1` or `"infinite"`, known `easing`, per-type keyframe shapes —
rejected with `invalid_input` **before** any mutation.

### 6.4 Library tools (spec 04 + ticket 025)

| Tool                                 | Description                                                                                                                        | Input → Output                                 | Parity source                                                  |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------- |
| `vs_library_list`                    | List items (canonical order: newest `updatedAt` first), optional kind filter.                                                      | `{kind?}` → `item[]` (+ `count`)               | `LibraryService.list` (+ `count`)                              |
| `vs_library_search`                  | Case-insensitive name substring search.                                                                                            | `{query, kind?}` → `item[]`                    | `LibraryService.search`                                        |
| `vs_library_get`                     | Full item by id.                                                                                                                   | `{id}` → `item`                                | `LibraryService.get`                                           |
| `vs_library_save_document`           | Save the CURRENT working document as a new item (name defaults to the document title).                                             | `{name?}` → `item`                             | `LibraryService.saveCurrentDocument` (+ `defaultDocumentName`) |
| `vs_library_update_document`         | **Overwrite** an existing document item with the CURRENT working document (same id/name, new thumbnail + timestamp; irreversible). | `{id}` → `item`                                | `LibraryService.updateCurrentDocument` (ticket 025)            |
| `vs_library_open`                    | Load a saved document into the working document (clears undo history + selection).                                                 | `{id}` → `document`                            | `LibraryService.openItem`                                      |
| `vs_library_insert`                  | Insert a document/shape item's elements into the working document (fresh ids, one undo step; reference images NOT inserted).       | `{id}` → `elementIds`                          | `LibraryService.insertItem` → `graph.insertElements`           |
| `vs_library_rename`                  | Rename an item (no auto-suffix on collision).                                                                                      | `{id, name}` → `item`                          | `LibraryService.rename`                                        |
| `vs_library_duplicate`               | Copy an item (`" (2)"`-style name, fresh id).                                                                                      | `{id}` → `item`                                | `LibraryService.duplicate`                                     |
| `vs_library_delete`                  | Remove an item.                                                                                                                    | `{id}` → `{removed: true}`                     | `LibraryService.remove`                                        |
| `vs_library_save_selection_as_shape` | Store the current selection as a reusable `shape` item (empty selection → `state_conflict`).                                       | `{name}` → `item`                              | `LibraryService.saveSelectionAsShape`                          |
| `vs_library_save_animation_preset`   | Store the target element's animations as a preset item.                                                                            | `{name, elementId?}` → `item`                  | `LibraryService.saveAnimationPreset`                           |
| `vs_library_apply_preset`            | Append a SAVED preset's animations to the target (non-destructive, ONE undo entry).                                                | `{presetId, elementId?}` → `{applied: number}` | `LibraryService.applyAnimationPreset`                          |
| `vs_library_export`                  | Build a shareable `.library.json` envelope (given ids, or the whole library).                                                      | `{ids?}` → `libraryFile`                       | `LibraryService.exportItems`                                   |
| `vs_library_import`                  | Merge a library file; incoming ids are replaced, name clashes get ` (2)` suffixes.                                                 | `{file}` → `{imported, renamed, errors?}`      | `LibraryService.importFile`                                    |

### 6.5 Built-in preset catalogs

| Tool                        | Description                                                          | Input → Output                     | Parity source                                          |
| --------------------------- | -------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------ |
| `vs_preset_list_shapes`     | Built-in shape catalog (20 presets: stars, arrows, bubbles, heart…). | `{category?, query?}` → `preset[]` | `SHAPE_PRESETS` (`src/shared/shape-presets.ts`)        |
| `vs_preset_insert_shape`    | Insert a built-in shape preset into the working document.            | `{presetId}` → `elementIds`        | `LibraryService.insertShapePreset` → `graph.insertSvg` |
| `vs_preset_list_animations` | Built-in animation catalog (currently `vaiven` — «Vaivén/Péndulo»).  | `{}` → `preset[]`                  | `ANIMATION_PRESETS`                                    |

### 6.6 Export tools (spec 09)

All five formats the export dialog offers. Instead of triggering a browser
download, tools RETURN the payload (base64 for binary) — the agent decides
what to do with it.

| Tool               | Description                                                                 | Input → Output                                                                                                                                                 | Parity source                                                  |
| ------------------ | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `vs_export_svg`    | Serialize the document to standalone SVG source (SMIL animations included). | `{includeReferenceImages?, includeAnimations?, background?, filename?}` → `{svg, filename}`                                                                    | `serializeDocumentToSvg` / `SvgExporter`                       |
| `vs_export_raster` | Render PNG / WebP / JPEG at scale 1x–4x or explicit pixel size.             | `{format: "png"\|"webp"\|"jpeg", scale?, width?, height?, quality?, jpegBackground?, includeReferenceImages?}` → `{base64, mimeType, width, height, filename}` | `resolveRasterDimensions`, `renderSvgToCanvas`, `canvasToBlob` |
| `vs_export_pdf`    | Vector PDF (page = document size).                                          | `{includeReferenceImages?, background?}` → `{base64, mimeType, filename}`                                                                                      | `serializeDocumentToPdf`                                       |

Export rules mirrored from the UI:

- **Reference images are excluded by default** (`includeReferenceImages:
false`) — spec 09:26 applies to every format.
- Raster exports use the **static base state** (`includeAnimations: false`)
  and `background: "none"`; JPEG flattens onto `jpegBackground` (validated CSS
  color, default `#ffffff`).
- `scale` ∈ `1|2|3|4`; explicit `width`/`height` override it. Dimensions are
  capped at 16384 px (`CANVAS_MAX_DIMENSION`) → `invalid_input` beyond that.
- WebP requires browser support; unsupported → `unsupported` error (the UI
  shows the same guard).

---

## 7. Error catalog

| `code`           | When                                                                                                                                                   | Current source of the message                                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `not_found`      | Unknown element / animation / reference / library item / preset id.                                                                                    | `getElement` → `undefined`, service `null`/`false` returns, `updateReferenceImage` throw                                                                             |
| `invalid_input`  | Validation failed (schema, geometry, color, animation timing, SVG).                                                                                    | `addReferenceImage` throws, `validateAnimation`, `parseSvgToDocument` → `Invalid SVG: …`, `validateJpegBackground`, `resolveRasterDimensions`, `validateLibraryFile` |
| `unsupported`    | Environment cannot serve the request (e.g. WebP encoding).                                                                                             | `assertWebP`                                                                                                                                                         |
| `state_conflict` | Operation valid in general, impossible in the current state (empty selection for `save_selection_as_shape`, no target element for an animation apply). | service `null`/`false` returns                                                                                                                                       |
| `locked`         | Target element/reference is locked and rejected the mutation.                                                                                          | early-return with `changed: false` (see §2.2)                                                                                                                        |
| `internal`       | Unexpected host failure (storage write failed…).                                                                                                       | backend throws                                                                                                                                                       |

Rules:

1. **No mutation on error** — validation runs first; `changed` is `false`.
2. **Locked targets are not errors** when the current UI would silently skip
   the mutation: respond `ok: true, changed: false, reason: "locked"`.
3. Unknown ids are always `not_found`, never silent no-ops (spec 05).

---

## 8. Request/response examples

### 8.1 Build a red rectangle and rotate it (two calls, two undo entries)

```json
// → vs_element_add
{ "type": "rect", "properties": { "x": 40, "y": 40, "width": 200, "height": 120, "fill": "#ef4444" } }
// ←
{ "ok": true, "changed": true, "result": { "id": "el_9f3a", "type": "rect", "zIndex": 0 } }

// → vs_element_rotate
{ "id": "el_9f3a", "degrees": 15 }
// ←
{ "ok": true, "changed": true, "result": { "id": "el_9f3a", "properties": { "rotation": 15 } } }
```

### 8.2 Save progress in the library (save once, then overwrite)

```json
// → vs_library_save_document        (first time)
{ "name": "Poster" }
// ←  { "ok": true, "changed": true, "result": { "id": "lib_a1b2", "name": "Poster", "kind": "document" } }

// … edit the working document …

// → vs_library_update_document      (save progress again — ticket 025)
{ "id": "lib_a1b2" }
// ←  { "ok": true, "changed": true, "result": { "id": "lib_a1b2", "name": "Poster", "updatedAt": 1733000123456 } }
```

### 8.3 Export at 2x

```json
// → vs_export_raster
{ "format": "png", "scale": 2, "includeReferenceImages": false }
// ←
{
  "ok": true,
  "changed": false,
  "result": { "base64": "iVBORw0KGgo…", "mimeType": "image/png", "width": 1600, "height": 1200, "filename": "poster.png" }
}
```

### 8.4 Error paths

```json
// → vs_element_move  { "id": "el_nosuch", "dx": 10, "dy": 0 }
// ←
{ "ok": false, "changed": false,
  "error": { "code": "not_found", "message": "Element not found: el_nosuch", "subject": { "type": "element", "id": "el_nosuch" } } }

// → vs_animation_add  { "elementId": "el_9f3a", "animation": { "type": "rotate", "from": 0, "to": 360, "timing": { "durationMs": 0, "delayMs": 0, "repeat": 1, "easing": "linear" } } }
// ←
{ "ok": false, "changed": false,
  "error": { "code": "invalid_input", "message": "timing.durationMs must be a finite number > 0" } }
```

---

## 9. Parity matrix (current code → tools)

**Completeness rule:** every public operation below MUST map to a tool in this
document (and, once implemented, to a server tool + parity test). This is the
checklist behind "all current endpoints are present".

### `DocumentGraph` (`src/host/scene-graph/graph.ts`)

| Operation                                                                               | Tool(s)                                                                                               |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `getDocument`                                                                           | `vs_document_get`                                                                                     |
| `createDocument`                                                                        | `vs_document_create`                                                                                  |
| `setDocument`                                                                           | `vs_document_replace` (also used by `vs_library_open`)                                                |
| `clearDocument`                                                                         | `vs_document_clear`                                                                                   |
| `importSvg` / `insertSvg`                                                               | `vs_document_import_svg` (`mode`) / `vs_preset_insert_shape`                                          |
| `undo` / `redo`                                                                         | `vs_document_undo` / `vs_document_redo`                                                               |
| `getHistory`, `canUndo`, `canRedo`                                                      | `vs_document_history`                                                                                 |
| `beginTransaction`, `commitTransaction`                                                 | `vs_document_begin_transaction`, `vs_document_commit_transaction`                                     |
| `getElement`                                                                            | `vs_element_get`                                                                                      |
| `getElementsSortedByZ`                                                                  | `vs_element_list`                                                                                     |
| `getGroupChildren`                                                                      | covered by `vs_element_list` (`parentId`)                                                             |
| `addElement` (+ `restyleElement` for initial props)                                     | `vs_element_add`                                                                                      |
| `insertElements`                                                                        | `vs_library_insert`                                                                                   |
| `removeElement`                                                                         | `vs_element_remove`                                                                                   |
| `duplicateElement`                                                                      | `vs_element_duplicate`                                                                                |
| `moveElement`, `setElementPosition`                                                     | `vs_element_move`, `vs_element_set_position`                                                          |
| `resizeElement`, `scaleElement`, `rotateElement`                                        | `vs_element_resize`, `vs_element_scale`, `vs_element_rotate`                                          |
| `restyleElement`                                                                        | `vs_element_update`                                                                                   |
| `setElementOpacity`                                                                     | `vs_element_set_opacity`                                                                              |
| `setElementFont`                                                                        | `vs_element_set_font`                                                                                 |
| `setElementContent`                                                                     | `vs_element_set_content`                                                                              |
| `setElementGeometry`                                                                    | `vs_element_set_geometry`                                                                             |
| `setLineEndpoint`                                                                       | `vs_element_set_line_endpoint`                                                                        |
| `setElementVisibility`                                                                  | `vs_element_set_visibility`                                                                           |
| `setElementLock`                                                                        | `vs_element_set_locked`                                                                               |
| `setElementName`                                                                        | `vs_element_set_name`                                                                                 |
| `setElementZIndex`, `bringToFront`, `sendToBack`, `moveElementZ`                        | `vs_element_set_z_index`, `vs_element_bring_to_front`, `vs_element_send_to_back`, `vs_element_move_z` |
| `groupElements`, `ungroupElement`                                                       | `vs_element_group`, `vs_element_ungroup`                                                              |
| `alignElements`, `distributeElements`                                                   | `vs_element_align`, `vs_element_distribute`                                                           |
| `addReferenceImage`, `getReferenceImage`, `getReferenceImagesSortedByZ`                 | `vs_reference_add`, `vs_reference_get`, `vs_reference_list`                                           |
| `updateReferenceImage`                                                                  | `vs_reference_update`                                                                                 |
| `setReferenceImageVisibility`, `setReferenceImageLocked`                                | `vs_reference_set_visibility`, `vs_reference_set_locked`                                              |
| `removeReferenceImage`, `clearReferenceImages`                                          | `vs_reference_remove`, `vs_reference_clear`                                                           |
| `sendReferenceImageBehindElements`, `bringReferenceImageToFront`, `moveReferenceImageZ` | `vs_reference_send_behind`, `vs_reference_bring_front`, `vs_reference_move_z`                         |
| `getAnimations`, `addAnimation`, `updateAnimation`, `removeAnimation`                   | `vs_animation_list`, `vs_animation_add`, `vs_animation_update`, `vs_animation_remove`                 |

### `Selection` (`src/host/scene-graph/selection.ts`)

| Operation                                                                                              | Tool                                       |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| getters (`idsSnapshot`, `primary`, `selectedReferenceId`/`primaryReference`, `size`, `isEmpty`, `has`) | `vs_selection_get`                         |
| `select`, `set`, `selectAll`                                                                           | `vs_selection_set`                         |
| `add`, `remove`, `toggle`                                                                              | `vs_selection_add` / `_remove` / `_toggle` |
| `selectReference`                                                                                      | `vs_selection_select_reference`            |
| `clear`                                                                                                | `vs_selection_clear`                       |

### `LibraryService` (`src/host/library/library-service.ts`)

| Operation                                    | Tool                                                      |
| -------------------------------------------- | --------------------------------------------------------- |
| `list`, `count`                              | `vs_library_list` (returns `count`)                       |
| `search`, `get`                              | `vs_library_search`, `vs_library_get`                     |
| `saveCurrentDocument`, `defaultDocumentName` | `vs_library_save_document` (`name` defaults to the title) |
| `updateCurrentDocument` (ticket 025)         | `vs_library_update_document`                              |
| `openItem`                                   | `vs_library_open`                                         |
| `insertItem`                                 | `vs_library_insert`                                       |
| `rename`, `duplicate`, `remove`              | `vs_library_rename` / `_duplicate` / `_delete`            |
| `saveSelectionAsShape`                       | `vs_library_save_selection_as_shape`                      |
| `saveAnimationPreset`                        | `vs_library_save_animation_preset`                        |
| `applyAnimationPreset`                       | `vs_library_apply_preset`                                 |
| `applyBuiltinAnimationPreset`                | `vs_animation_apply_builtin_preset`                       |
| `insertShapePreset`                          | `vs_preset_insert_shape`                                  |
| `exportItems`, `importFile`                  | `vs_library_export`, `vs_library_import`                  |
| `subscribe` (change events)                  | server-side notifications, not a tool                     |

### Export, presets and helpers

| Operation                                                                                              | Tool                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `serializeDocumentToSvg` / `SvgExporter`                                                               | `vs_export_svg`                                                                                                                        |
| `resolveRasterDimensions`, `renderSvgToCanvas`, `canvasToBlob`, `assertWebP`, `validateJpegBackground` | `vs_export_raster`                                                                                                                     |
| `serializeDocumentToPdf`                                                                               | `vs_export_pdf`                                                                                                                        |
| `SHAPE_PRESETS` (16 entries)                                                                           | `vs_preset_list_shapes`                                                                                                                |
| `ANIMATION_PRESETS` (1 entry: `vaiven`)                                                                | `vs_preset_list_animations`                                                                                                            |
| `getElementBounds` (`transform.ts`)                                                                    | `vs_element_bounds`                                                                                                                    |
| `documentThumbnail`, `shapeThumbnail`, `animationPresetThumbnail`, `toSvgDataUrl`                      | generated internally by the `vs_library_save_*` / `vs_library_update_document` tools (the item's `thumbnail` comes back in the result) |
| `saveDocument` / `loadDocument` (autosave, `storage.ts`)                                               | host concern — NOT exposed (the host autosaves every graph change)                                                                     |

### Explicitly out of scope

UI-only concerns stay in the host: panels, layout/tabs, dialogs, toolbar,
mouse/pointer interaction, and browser download triggers (`download.ts` — the
export tools return payloads instead). Persistence adapters (`indexeddb.ts`,
`library-storage.ts`) are reached through the library tools, never directly.

---

## 10. Progress mapping (spec 05)

| Spec-05 marker                                   | Covered by                                            |
| ------------------------------------------------ | ----------------------------------------------------- |
| Tool inventory documented and discoverable       | this document (§4–§6); server `tools/list` must match |
| Document + editing tools at UI parity            | §4, §5 + matrix §9                                    |
| Animation tools at UI parity                     | §6.3                                                  |
| Library tools at UI parity (incl. shapes, files) | §6.4, §6.5                                            |
| Reference-image tools at UI parity               | §6.2                                                  |
| Export tools for all spec-09 formats             | §6.6 (svg/png/webp/jpeg/pdf)                          |
| Error-path tests (no corruption on bad requests) | §7 rules 1–3                                          |
