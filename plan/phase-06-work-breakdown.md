# Phase 6 — MCP Server: Work Breakdown

**Maps to:** Phase 6 work items · spec 05
**Status:** in progress (2026-12-13) — T1 started
**Prepared:** 2026-12-13

Companion: this file holds the design decisions + task table. Scope/exit contract: [phase-06-mcp-server.md](phase-06-mcp-server.md). Spec: [05 — MCP Server](../specs/05-mcp-server.md). Human approval: phase file approved to start 2026-12-13 (owner: "Comenzar la fase 6. Esta no creo que requiera pruebas humanas").

## Scope & baseline

### What exists (verified 2026-12-13 — reusable, do not rebuild)

| Asset | Location | Relevance to Phase 6 |
|-------|----------|----------------------|
| Document graph (CRUD/undo/SVG import) | `DocumentGraph` (src/host/scene-graph/graph.ts) | THE model every tool mutates; headless (no DOM: `EventTarget` only) |
| Element factory + defaults | `createElement`, `ELEMENT_DEFAULTS` (src/shared/elements.ts) | `vs_element_add` uses the same factory as the UI button |
| Selection | `Selection` (src/host/scene-graph/selection.ts) | Headless; feeds `LibraryService.saveSelectionAsShape` |
| Library service (spec 04 ops) | `LibraryService` (src/host/library/library-service.ts) | Non-UI layer written in Phase 4 *for the MCP server* — wrap, don't rewrite |
| Library store + backends | `LibraryStore`, `LibraryBackend`, `MemoryLibraryBackend` (src/host/persistence/) | Backend is an interface → file backend slots in |
| Persistence facade | `PersistenceAdapter` (src/host/persistence/adapter.ts) | Interface → file adapter slots in; keys/schema from `storage.ts` |
| SVG serializer | `serializeDocumentToSvg(doc, opts)` (src/host/ui/export.ts) | SVG export tool = byte-identical to UI |
| PDF writer | `serializeDocumentToPdf(doc, opts)` (src/host/ui/pdf-export.ts) | Injectable `imageDecoder` → Node/shim decoder for refs |
| Raster pure helpers | `resolveRasterDimensions`, `assertCanvasSize`, `validateJpegBackground`, `shouldFlattenBackground` (src/host/ui/raster-export.ts) | Guards reused verbatim; only the *encoding* is re-implemented for Node |
| Preset catalogs | `SHAPE_PRESETS`, `ANIMATION_PRESETS` (src/shared/) | `vs_library_presets` returns them as-is |

**Verified absences:** no `DOMMatrix`, `getBoundingClientRect`, `document.`/`window.` anywhere in `src/host/scene-graph/` or `src/shared/` — the core is already headless-safe. DOM usage is confined to `src/host/ui/**` (which MCP does not import) and `storage.ts` (which MCP replaces behind the same interface).

### What is built in Phase 6

- `src/mcp/` — MCP server (stdio), session, node storage adapters, one module per tool group, tests.
- 28 tools in six groups: document (3), editing (8), reference images (3), animation (4), library/shapes (9), export (1).
- Parity + adversarial test suites, stdio smoke script (standard MCP client discoverability).

## Technical design decisions

Approved by the human owner 2026-12-13 (three questions, all "recommended" option).

### D1 — Runtime & transport: Node + TypeScript, stdio, MCP SDK **v2**

- `@modelcontextprotocol/server` **v2** (`McpServer` + `serveStdio`), `zod` v4 schemas. v1 (`@modelcontextprotocol/sdk`) is bug-fix-only; the project has no prior MCP dependency, so we start on the current stable line (mcp-builder skill § SDK versions).
- stdio transport: the host launches the server as a subprocess — the standard local-agent setup; no ports, no auth surface.
- Entry: `src/mcp/server.ts` (run with `tsx`), npm script `npm run mcp`.
- Node types come from a dedicated `tsconfig.mcp.json` (precedent: `scripts/tsconfig.json`); the browser `tsconfig.json` **excludes** `src/mcp/**` so node globals never leak into host code.

### D2 — Storage: same model, same keys, same schemas, file-backed (owner decision)

Spec 05 wants tool results "reflected in the same storage the UI uses". The UI's storage is browser-only (LocalStorage + IndexedDB); a Node server cannot reach it. Decision (owner, 2026-12-13): **headless core + file adapters** — not a Playwright/CDP bridge.

- `FileStateStore implements PersistenceAdapter` → `state.json` with **the exact keys and JSON the UI writes**: `vector-studio:document`, `vector-studio:settings` (src/host/persistence/storage.ts:12-13).
- `FileLibraryBackend implements LibraryBackend` → `library.json` holding the same `LibraryItem[]` structures the IndexedDB store holds.
- Data dir: `VECTOR_STUDIO_DATA_DIR` env, default `~/.vector-studio`.
- **Documented deviation (spec-05 wording):** the *medium* differs (file vs browser storage) because Phase 0 fixed a client-only stack; the *data* is schema-identical and interchangeable through the existing library export/import files. Recorded in the phase file's verification notes at closure.
- Autosave semantics mirror the UI: every successful mutation persists the working document under `vector-studio:document`.

### D3 — Tool surface: 28 tools, `vs_` prefix, snake_case

| Group | Tools |
|-------|-------|
| document | `vs_document_create`, `vs_document_get`, `vs_document_list` |
| editing | `vs_element_add`, `vs_element_update`, `vs_element_transform`, `vs_element_group`, `vs_element_ungroup`, `vs_element_duplicate`, `vs_element_delete`, `vs_element_list` |
| reference | `vs_reference_add`, `vs_reference_update`, `vs_reference_remove` |
| animation | `vs_animation_add`, `vs_animation_update`, `vs_animation_remove`, `vs_animation_list` |
| library | `vs_library_save`, `vs_library_list`, `vs_library_get`, `vs_library_search`, `vs_library_delete`, `vs_library_presets`, `vs_library_save_selection_as_shape`, `vs_library_export`, `vs_library_import` |
| export | `vs_export_document` (svg / png / webp / jpeg / pdf) |

- Scope guard: only rows present in the spec-05 function tables. Align/distribute, rename/duplicate/insert library items and ticket-025 "update" stay UI-only (not in spec 05).
- Every tool takes optional `document_id` (defaults to the working document) so multi-handle documents behave per spec ("returns a new document handle").

### D4 — Result envelope: success/error both structured, `changed` always present

```jsonc
// success
{ "ok": true, "changed": true, "data": { … } }
// tool error (isError: true, text = same JSON)
{ "ok": false, "changed": false, "error": { "code": "not-found", "message": "…" } }
```

- Every mutating tool also reports the storage write: `data.persisted` (`false`
  plus `data.persist_error` when the autosave failed) — `changed` says the graph
  mutated, `persisted` says the file mirrors it. A failed autosave is NOT an
  error result: the mutation is real and retrying the tool would duplicate it.

- Validation happens **before** any mutation (zod `strictObject` at registration + semantic checks inside the handler), so malformed input ⇒ `changed: false` and an untouched document.
- `ToolError(code, message)` is the only throw path; the registrar converts it to the error envelope. Codes: `invalid-input`, `not-found`, `unsupported`, `conflict`, `internal`.

### D5 — Export in Node (owner decision: full parity, new deps)

- SVG: `serializeDocumentToSvg` (byte-identical to the UI).
- PDF: `serializeDocumentToPdf` with an injected `imageDecoder` built on `sharp` (JPEG refs keep the built-in SOF path).
- PNG/WebP/JPEG: same pure guards as the UI (`resolveRasterDimensions`, `assertCanvasSize`, `validateJpegBackground`, `shouldFlattenBackground`), serialized with `background: 'none'`, rasterized with **`@resvg/resvg-js`** (SVG → PNG at the exact requested size), encoded with **`sharp`** (WebP/JPEG quality 1–100; JPEG flattened with the configured background).
- New runtime deps: `@modelcontextprotocol/server`, `zod`, `@resvg/resvg-js`, `sharp`. Dev deps: `@modelcontextprotocol/client` (smoke script), `tsx` (run the server). This relaxes Phase 5's "no new npm dependencies" rule, which was scoped to that phase.

### D6 — Parity & error testing strategy

- **Parity:** every mutating tool has a test that runs the *UI operation* (the same `DocumentGraph`/`LibraryService` call the panel makes) and the *MCP tool* on two fresh sessions, then deep-compares the resulting documents (and, for export, byte-compares outputs).
- **Adversarial:** malformed payloads (wrong types, unknown keys), unknown element/animation/library ids, oversized inputs (canvas ≥16384, huge arrays, >1MB reference src) → assert `ok:false`, `changed:false`, and a byte-identical document snapshot before/after.
- **Discoverability:** `scripts/mcp-smoke.ts` spawns the real server over stdio with `@modelcontextprotocol/client`, lists the tools, calls a representative tool per group, and asserts one invalid call is rejected. Evidence for spec-05 marker 1.

## Tasks

| # | Task | Files | Depends | Status |
|---|------|-------|---------|--------|
| **T1** | Phase docs: `phase-06-mcp-server.md` → `in progress`, this work breakdown | `plan/phase-06-mcp-server.md`, this file | — | done (2026-12-13) |
| **T2** | Toolchain: deps, `tsconfig.mcp.json`, npm scripts (`mcp`, `typecheck:mcp`) | `package.json`, `tsconfig.mcp.json` | T1 | pending |
| **T3** | Session + node storage: `VectorStudioSession`, `FileStateStore`, `FileLibraryBackend` | `src/mcp/session.ts`, `src/mcp/node-storage.ts` (+ tests) | T2 | pending |
| **T4** | Document + editing tools (11) + parity tests | `src/mcp/tools/document.ts`, `src/mcp/tools/editing.ts`, `src/mcp/response.ts` (+ tests) | T3 | pending |
| **T5** | Reference + animation tools (7) + parity tests | `src/mcp/tools/reference.ts`, `src/mcp/tools/animation.ts` (+ tests) | T4 | pending |
| **T6** | Library tools (9) + parity tests | `src/mcp/tools/library.ts` (+ tests) | T4 | pending |
| **T7** | Export tool (all 5 formats) + Node raster/PDF decoder | `src/mcp/tools/export.ts`, `src/mcp/raster.ts` (+ tests) | T4 | pending |
| **T8** | Server assembly: `createVectorStudioMcpServer()` + stdio entry + adversarial suite | `src/mcp/server.ts` (+ tests) | T4–T7 | pending |
| **T9** | Verification & closure: smoke script, gates (lint/typecheck/tests), parity + error evidence, spec-05 markers, M6 row, phase Status → done | `scripts/mcp-smoke.ts`, `specs/05-mcp-server.md`, `specs/07-milestones.md`, `plan/phase-06-mcp-server.md` | T8 | pending |

**Gates for every task:** `npm run lint` 0/0 · `npm run typecheck` 0 · `npm run typecheck:mcp` 0 · `npx tsc -p scripts` 0 · `npm test` green (baseline 718 tests / 26 files at phase entry). One commit per task.

## Exit criteria

Inherited verbatim from [phase-06-mcp-server.md](phase-06-mcp-server.md):

- [ ] All spec-05 progress markers checked (the end-to-end agent-demo marker belongs to Phase 7 / M7 — ticked there).
- [ ] Parity demonstrated for every tool group, including export formats.
- [ ] Error paths reject malformed requests without state corruption.
- [ ] Human acceptance recorded; M6 tracking row updated.
