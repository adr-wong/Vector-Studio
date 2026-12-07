# Folder / Module Layout — Phase 0

**Maps to:** Phase 0 work item "Define the folder/module layout" · specs 01, 02, 05, 06
**Status:** proposed (awaiting human approval)

## Guiding principles

- **Host layer** owns the running app: scene graph, UI, persistence, preview/export.
- **Worker layer** is a reserved slot for the future optional WASM module (Phase 8). It is empty in Phase 1 but the boundary is defined now so the host never reaches into WASM internals directly.
- **MCP layer** exposes the same document-model operations as the host so UI and MCP stay in parity (spec 02 progress marker: "UI-produced documents are byte-equivalent in meaning to MCP-produced documents").
- **Shared** holds the document-model types and constants imported by host, worker, and MCP so all layers agree on one model.
- No application code exists yet; this is a skeleton proposal only.

## Proposed directory tree under `src/`

```
src/
├── shared/                 # Document model types, constants, enums (host + worker + MCP)
│   ├── model.ts            # Element, Property, Animation, HistoryEntry definitions
│   ├── elements.ts         # Element type registry (rect, ellipse, line, path, text, image, group)
│   ├── constants.ts        # Default canvas size, default property values
│   └── index.ts
├── host/                   # Running application (the editor shell)
│   ├── scene-graph/        # In-memory document tree, selection, z-order, transform math
│   │   ├── index.ts
│   │   ├── graph.ts
│   │   ├── selection.ts
│   │   └── transform.ts
│   ├── ui/                 # Canvas, tool panels, property inspector, preview
│   │   ├── main.ts         # App entry (Vite)
│   │   ├── canvas.ts
│   │   ├── panels/
│   │   ├── preview.ts
│   │   └── export.ts
│   ├── persistence/        # LocalStorage + IndexedDB adapters
│   │   ├── storage.ts      # LocalStorage adapter (settings, last document)
│   │   ├── indexeddb.ts    # IndexedDB adapter (library assets, blobs)
│   │   └── adapter.ts      # Unified persistence facade
│   └── index.ts            # Host bootstrap
├── worker/                 # Reserved for future WASM module (Phase 8, optional)
│   ├── index.ts            # Worker entry / message broker stub
│   ├── fallback.ts         # TS fallback implementation when WASM unavailable
│   └── abi.ts              # WASM ABI surface (defined in Phase 8)
├── mcp/                    # MCP server exposing document-model tools
│   ├── server.ts           # MCP stdio/server transport
│   ├── tools/              # One tool file per function group (document, edit, image, anim, lib, export)
│   │   ├── document.ts
│   │   ├── editing.ts
│   │   ├── reference-image.ts
│   │   ├── animation.ts
│   │   ├── library.ts
│   │   └── export.ts
│   ├── parity.ts           # Runtime checks that MCP tools match host operations
│   └── index.ts
├── app.ts                  # Composition root: wires host + persistence (+ worker when present)
└── index.html              # Vite entry HTML
```

## Cross-layer boundaries

- `shared/model.ts` is the single source of truth for the document model. Host, worker, and MCP all import it; none redefine element/property/animation shapes.
- Host UI calls `host/scene-graph` and `host/persistence` directly.
- MCP tools call into the same scene-graph/persistence logic (direct import in Phase 1; message-broker via `worker/` in Phase 8 if WASM is adopted).
- Worker layer is reachable only through `worker/abi.ts`; host never imports WASM internals directly.

## What is intentionally NOT in this layout

- No `pages/`, `components/`, or framework-specific directories (vanilla TS decision in `stack-addendum.md`).
- No `tests/` at root yet; tests colocate with source (`*.test.ts`) per Vitest convention, decided in Phase 1.
- No `dist/`, `build/`, `target/`, `.vite/` — all covered by `.gitignore`.
