# Phase 6 — MCP Server: Work Breakdown

**Maps to:** Phase 6 work items · spec 05
**Status:** executed (2026-12-13) — T1–T9 done; evidence in [phase-06-mcp-server.md](phase-06-mcp-server.md) § Verification evidence
**Prepared:** 2026-12-13

Companion: this file holds the design decisions + task table. Scope/exit contract: [phase-06-mcp-server.md](phase-06-mcp-server.md). Spec: [05 — MCP Server](../specs/05-mcp-server.md). Human approval: phase file approved to start 2026-12-13 (owner: "Comenzar la fase 6. Esta no creo que requiera pruebas humanas").

## Scope & baseline

### What exists (verified 2026-12-13 — reusable, do not rebuild)

| Asset | Location | Relevance to Phase 6 |
|-------|----------|----------------------|
| **Tool contract (82 tools / 8 groups)** | `docs/mcp-api.md` (commit `fee3005`) | THE specification for names, inputs, outputs, envelope, error catalog and parity matrix — implemented verbatim |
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

- `src/mcp/` — MCP server (stdio), session, node storage adapters, one module per contract group, tests.
- **82 tools in 8 groups** per the contract table in D3.
- Parity + adversarial test suites, an inventory test that locks `tools/list` to the contract, and a stdio smoke script (standard MCP client discoverability).

## Technical design decisions

Approved by the human owner 2026-12-13 (three questions, all "recommended" option).

### D1 — Runtime & transport: Node + TypeScript, stdio, MCP SDK **v2**

- `@modelcontextprotocol/server` **v2** (`McpServer` + `serveStdio`), `zod` v4 schemas. v1 (`@modelcontextprotocol/sdk`) is bug-fix-only; the project has no prior MCP dependency, so we start on the current stable line (mcp-builder skill § SDK versions).
- stdio transport: the host launches the server as a subprocess — the standard local-agent setup; no ports, no auth surface.
- Entry: `src/mcp/server.ts` (run with `tsx`), npm script `npm run mcp`.
- Node types come from a dedicated `tsconfig.mcp.json` (precedent: `scripts/tsconfig.json`); the browser `tsconfig.json` **excludes** `src/mcp/**` so node globals never leak into host code.
- **DOM shim**: `svg-import.ts` needs `DOMParser` + `SVGElement` (used by
  `vs_document_import_svg`, `vs_preset_insert_shape`, `vs_library_insert` of SVG
  content). The stdio entry installs those two globals from jsdom (moved to
  `dependencies`) — host code untouched, no browser needed.

### D2 — Storage: same model, same keys, same schemas, file-backed (owner decision)

Spec 05 wants tool results "reflected in the same storage the UI uses". The UI's storage is browser-only (LocalStorage + IndexedDB); a Node server cannot reach it. Decision (owner, 2026-12-13): **headless core + file adapters** — not a Playwright/CDP bridge.

- `FileStateStore implements PersistenceAdapter` → `state.json` with **the exact keys and JSON the UI writes**: `vector-studio:document`, `vector-studio:settings` (src/host/persistence/storage.ts:12-13).
- `FileLibraryBackend implements LibraryBackend` → `library.json` holding the same `LibraryItem[]` structures the IndexedDB store holds.
- Data dir: `VECTOR_STUDIO_DATA_DIR` env, default `~/.vector-studio`.
- **Documented deviation (spec-05 wording):** the *medium* differs (file vs browser storage) because Phase 0 fixed a client-only stack; the *data* is schema-identical and interchangeable through the existing library export/import files. Recorded in the phase file's verification notes at closure.
- Autosave semantics mirror the UI: every successful mutation persists the working document under `vector-studio:document`.

### D3 — Tool surface: **82 tools / 8 groups, exactly per [`docs/mcp-api.md`](../docs/mcp-api.md)**

The API contract for this phase was already committed (`fee3005`, 2026-12-13):
**82 tools across 8 groups**, with its own parity matrix (§9) and the rule
"the server's `tools/list` must match this document". It is the source of truth
for names, inputs and outputs — this breakdown only fixes HOW they are built.

| Group | Count | Tools |
|-------|-------|-------|
| `document` | 10 | create, get, replace, clear, import_svg, undo, redo, history, begin_transaction, commit_transaction |
| `element` | 28 | add, get, list, bounds, update, move, set_position, resize, scale, rotate, set_opacity, set_font, set_content, set_geometry, set_line_endpoint, set_visibility, set_locked, set_name, set_z_index, bring_to_front, send_to_back, move_z, remove, duplicate, group, ungroup, align, distribute |
| `selection` | 7 | get, set, add, remove, toggle, select_reference, clear |
| `reference` | 11 | list, get, add, update, set_visibility, set_locked, remove, clear, send_behind, bring_front, move_z |
| `animation` | 5 | list, add, update, remove, apply_builtin_preset |
| `library` | 15 | list, search, get, save_document, update_document, open, insert, rename, duplicate, delete, save_selection_as_shape, save_animation_preset, apply_preset, export, import |
| `preset` | 3 | list_shapes, insert_shape, list_animations |
| `export` | 3 | svg, raster, pdf |

- **Single working document** (the contract's model = the UI's model): tools
  take no `document_id`; `vs_document_create`/`replace`/`open` swap the working
  document. The session keeps ONE `DocumentGraph` + autosave.
- Scope guard: only what the contract's parity matrix lists; UI-only concerns
  (panels, dialogs, downloads) stay out (§9 "Explicitly out of scope").
- An inventory test parses the tool names out of `docs/mcp-api.md` and asserts
  `tools/list` matches it exactly (spec-05 marker 1 + §10).

### D4 — Result envelope & error catalog (per contract §2.2 / §7)

```jsonc
// success
{ "ok": true, "changed": true,  "result": { /* tool-specific */ } }
// accepted no-op (locked target the UI would silently skip)
{ "ok": true, "changed": false, "reason": "locked" }
// tool error (isError: true, text = same JSON)
{ "ok": false, "changed": false, "error": { "code": "not_found", "message": "…", "subject": { "type": "element", "id": "el_…" } } }
```

- Codes: `not_found`, `invalid_input`, `unsupported`, `state_conflict`,
  `locked`, `internal` (contract §7).
- Validation runs **before** any mutation (zod `strictObject` at registration +
  semantic checks in the handler) ⇒ malformed input ⇒ `changed: false`.
- **Locked targets are not errors** when the UI would silently skip the
  mutation: `ok: true, changed: false, reason: "locked"` (§7 rule 2).
- **Autosave failure** (and a partial library import) is the case where an
  error carries `changed: true`: the graph/library mutation is real, only the
  storage write failed (`internal`) — reporting `changed: false` would lie
  about state (§1 "always report whether state changed"). `vs_library_import`
  therefore validates the envelope FIRST (invalid ⇒ `invalid_input`, nothing
  imported) and maps anything the store still refuses to `internal`.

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
| **T2** | Toolchain: deps, `tsconfig.mcp.json`, npm scripts (`mcp`, `typecheck:mcp`) | `package.json`, `tsconfig.mcp.json` | T1 | done (2026-12-13) |
| **T3** | Session + node storage: `VectorStudioSession`, `FileStateStore`, `FileLibraryBackend`, envelope/response core | `src/mcp/session.ts`, `src/mcp/node-storage.ts`, `src/mcp/response.ts` (+ tests) | T2 | done (2026-12-13) |
| **T4** | `document` + `element` groups (38 tools) + parity tests | `src/mcp/tools/{document,element}*.ts`, `src/mcp/tools/{schemas,define}.ts`, `src/mcp/test-harness.ts` (+ tests) | T3 | done (2026-12-13) — 72 tests green |
| **T5** | `selection` + `reference` + `animation` groups (23 tools) + parity tests | `src/mcp/tools/{selection,reference,animation}.ts` (+ tests) | T4 | done (2026-12-13) — 34 tests green |
| **T6** | `library` + `preset` groups (18 tools) + parity tests | `src/mcp/tools/{library,preset}.ts` (+ tests) | T4 | done (2026-12-13) — 19 tests; 2 pending on T5 tools |
| **T7** | `export` group (svg/raster/pdf) + Node raster/PDF decoder | `src/mcp/tools/export.ts`, `src/mcp/raster.ts` (+ tests) | T4 | done (2026-12-13) — 10/10 tests (byte-parity SVG/PDF, IHDR/magic-byte raster) |
| **T8** | Server assembly: `createVectorStudioMcpServer()` (all 8 groups) + stdio entry with DOM shim + inventory test | `src/mcp/server.ts`, `src/mcp/inventory.test.ts` | T4–T7 | done (2026-12-13) — inventory locks `tools/list` to the 82-tool contract |
| **T9** | Verification & closure: smoke script, gates (lint/typecheck/tests), parity + error evidence, spec-05 markers, M6 row, phase Status → done | `scripts/mcp-smoke.ts`, `specs/05-mcp-server.md`, `specs/07-milestones.md`, `plan/phase-06-mcp-server.md` | T8 | done (2026-12-13) — smoke 15/15, M6 → done |

**Gates for every task:** `npm run lint` 0/0 · `npm run typecheck` 0 · `npm run typecheck:mcp` 0 · `npx tsc -p scripts` 0 (only the pre-existing `playwright` resolution errors) · `npm test` green (phase-entry baseline 909 tests / 31 files → **1049 / 43** at closure). One commit per task.

## Exit criteria

Inherited verbatim from [phase-06-mcp-server.md](phase-06-mcp-server.md):

- [x] All spec-05 progress markers checked (the end-to-end agent-demo marker belongs to Phase 7 / M7 — ticked there).
- [x] Parity demonstrated for every tool group, including export formats.
- [x] Error paths reject malformed requests without state corruption.
- [x] Human acceptance recorded (owner waived manual testing for this phase, 2026-12-13); M6 tracking row updated → done.
