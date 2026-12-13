# Folder / Module Layout — Phase 0

**Maps to:** Phase 0 work item "Define the folder/module layout" · specs 01, 02, 05, 06
**Status:** as-built (updated 2026-12-13, Fase 6 — `src/mcp/` populated: MCP server + tools)

## Guiding principles

- **Host layer** owns the running app: scene graph, UI, persistence, preview/export.
- **Worker layer** is a reserved slot for the future optional WASM module (Phase 8). It is a **placeholder directory with no files yet** so the host never reaches into WASM internals directly.
- **MCP layer** exposes the same document-model operations as the host so UI and MCP stay in parity (spec 02 progress marker: "UI-produced documents are byte-equivalent in meaning to MCP-produced documents"). Built in Phase 6: `mcp/server.ts` (stdio entry + tool registry), `mcp/session.ts` (working document, selection, library, autosave), `mcp/node-storage.ts` (file-backed adapters), `mcp/response.ts` (envelope + error catalog) and `mcp/tools/` (one module per contract group). See `docs/mcp-api.md`.
- **Shared** holds the document-model types and constants imported by host, worker, and MCP so all layers agree on one model.
- Tests colocate with source (`*.test.ts`) per the Vitest convention decided in Phase 1.

## Directory tree under `src/` (as-built)

```
src/
├── shared/                 # Document model types, constants, helpers (host + worker + MCP)
│   ├── model.ts            # Element, Property, Animation, HistoryEntry definitions
│   ├── elements.ts         # Element type registry (rect, ellipse, line, path, polygon, text, image, group)
│   ├── constants.ts        # Default canvas size, document title, duplicate offset
│   ├── animation.ts        # Animation validation/draft helpers
│   ├── library.ts          # Library item/file types, validation, name resolution
│   ├── shape-presets.ts    # Built-in shape presets (Phase 4)
│   ├── errors.ts           # errorMessage() — single caught-failure formatter (Phase 4.5 C3)
│   └── geometry/
│       ├── path-data.ts    # SVG path parsing/serialization/bounds (927 lines)
│       └── points.ts       # points="..." attribute parsing/serialization
├── host/                   # Running application (the editor shell)
│   ├── scene-graph/        # In-memory document tree, selection, z-order, transform math
│   │   ├── graph.ts        # DocumentGraph: CRUD, undo/redo, txns, SVG import (god file, see note)
│   │   ├── selection.ts    # Selection state + change events
│   │   ├── transform.ts    # Move/resize/rotate matrix math (pure functions)
│   │   ├── animations.test.ts, graph.test.ts, reference-images.test.ts, … (colocated tests)
│   ├── ui/                 # Canvas, panels, preview, export
│   │   ├── main.ts         # App entry (Vite)
│   │   ├── layout.ts       # Layout shell construction (header + 3 columns) — Phase 4.5 C1
│   │   ├── canvas.ts       # SVG canvas renderer (zoom/pan/selection)
│   │   ├── preview.ts      # Live SMIL preview
│   │   ├── export.ts       # SvgExporter (serialize/download)
│   │   ├── download.ts     # Shared downloadBlob/downloadJson/slugify — Phase 4.5 C2
│   │   ├── panels/         # tool-panel, property-inspector, reference-panel,
│   │   │                   # library-panel, animation-editor, path-editor, polygon-editor
│   │   └── *.test.ts       # colocated tests
│   ├── library/            # Spec-04 library service (documented deviation from the Phase-0 tree)
│   │   └── library-service.ts
│   ├── persistence/        # LocalStorage + IndexedDB adapters
│   │   ├── storage.ts      # LocalStorage adapter (settings, last document)
│   │   ├── indexeddb.ts    # IndexedDB backend (library assets)
│   │   ├── adapter.ts      # Unified persistence facade
│   │   ├── library-store.ts   # Sync reads over async backend (cache + change events)
│   │   └── library-storage.ts # Backend contract + memory/IDB pickers
│   └── (no index.ts barrel — imports use deep paths by convention)
├── worker/                 # RESERVED for future WASM module (Phase 8, optional) — empty
└── mcp/                    # MCP server (Phase 6) — 82 tools, stdio, parity-tested
    ├── server.ts           # createVectorStudioMcpServer + stdio entry (DOM shim)
    ├── session.ts          # working document + selection + library + autosave
    ├── node-storage.ts     # file-backed PersistenceAdapter / LibraryBackend
    ├── response.ts         # envelope + error catalog (docs/mcp-api.md §2.2/§7)
    ├── raster.ts           # Node raster export (resvg + sharp) + PDF image decoder
    ├── test-harness.ts     # in-memory MCP client + parity normalizers
    ├── tools/              # one module per contract group (+ schemas, define)
    └── *.test.ts           # colocated tests (parity + error paths)
```

## Repository root (as-built)

```
app.ts                  # Composition root (wires persistence + panels + keyboard + __vs)
index.html              # Vite entry HTML (contains #app)
vite.config.ts          # Vite + Vitest config (test.include: src/**/*.test.ts)
tsconfig.json           # Root typecheck (src/** + app.ts; excludes tests)
scripts/                # tsconfig.json (typechecks scripts/*.ts), tickets.py, export-phase3-sample.ts
tickets/                # Ticket .md files + plantilla + README (gitignored — local workflow)
plan/                   # Phase plans (this file lives here)
specs/                  # Numbered specs 01–10
public/                 # Static assets (favicon/PWA icons — currently empty)
```

## Cross-layer boundaries

- `shared/model.ts` is the single source of truth for the document model. Host, worker, and MCP all import it; none redefine element/property/animation shapes.
- Host UI calls `host/scene-graph` and `host/persistence` directly.
- MCP tools call into the same scene-graph/persistence logic (direct import in Phase 6; message-broker via `worker/` in Phase 8 if WASM is adopted).
- Worker layer is reachable only through `worker/abi.ts`; host never imports WASM internals directly.
- Cross-cutting helpers live in `shared/` (`errors.ts`) or `host/ui/` (`download.ts`) — **one implementation, imported by callers** (Phase 4.5 C2/C3); no copy-pasted helpers between panels.

## Known deviations / debt (recorded 2026-12-11)

- **`graph.ts` is a god file** (~1.7k lines: CRUD, undo, z-order, group/align, reference images, animations, SVG import). Splitting it is deferred to a dedicated phase — too risky to do inside Fase 4.5.
- **`library-store.ts` vs `library-storage.ts`** naming is confusable (store = cache/events; storage = backend contract).
- **No `index.ts` barrels** — the Phase-0 tree's barrels were removed in Fase 4.5 C3 (zero importers); deep-path imports are the convention.
- Empty `worker/` directory is an intentional placeholder (Phase 8).

## What is intentionally NOT in this layout

- No `pages/`, `components/`, or framework-specific directories (vanilla TS decision in `stack-addendum.md`).
- No `tests/` at root; tests colocate with source (`*.test.ts`).
- No `dist/`, `build/`, `target/`, `.vite/` — all covered by `.gitignore`.
