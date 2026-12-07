# Stack Addendum — Phase 0

**Maps to:** Phase 0 work item "Decide and record the concrete stack" · specs 01, 06
**Status:** proposed (awaiting human approval)

## Chosen stack

| Layer | Choice | Rationale |
|-------|--------|-----------|
| Language | TypeScript (strict) | Single language for host UI, document model, and MCP server; catches shape/animation/model errors at compile time. |
| Build tool | Vite | Fast dev server, HMR, optimized production build, simple plugin ecosystem, first-class TypeScript support. |
| Dev server | Vite dev server | Zero-config dev server with HMR; used during development only. |
| UI framework | vanilla TypeScript (no React/Vue/Svelte) | Keeps bundle small, avoids framework lock-in, matches the "single-page editing surface" scope in spec 02. Framework can be revisited in Phase 1 if justified. |
| PWA mechanism | Vite PWA plugin (`vite-plugin-pwa`) + service worker | Workbox-based precaching and runtime caching; offline-first shell; additive — the app works without it. |
| Local persistence | LocalStorage (documents) + IndexedDB (library assets / blobs) | LocalStorage for small structured state (last document, settings); IndexedDB for larger binary/blob assets. Both client-only — no server account required (spec 02 constraint). |
| Testing | Vitest (unit) + Playwright (e2e preview/export) | Vitest mirrors Vite config; Playwright verifies visual behavior of the canvas/preview/export flows. |
| Linting / formatting | ESLint + TypeScript-aware rules + Prettier | Consistent style across host, worker, and MCP code; enforced in CI/pre-commit. |
| Package manager | npm | Matches existing `.gitignore` entries (`npm-debug.log*`) and lockfile convention. |

## Why this stack (trade-offs)

- **vanilla TS vs. a heavy framework:** Frameworks speed up UI scaffolding but add bundle size, concepts, and migration risk. Vector Studio's editing surface is scope-bounded (spec 02: create/add/select/move/resize/restyle/group/duplicate/delete, undo/redo, zoom/pan, import/export). vanilla TS is sufficient now; a framework can be adopted later in Phase 1 only if the human owner approves it as a scope-justified change.
- **Vite vs. webpack/Rollup:** Vite gives faster cold start and HMR with near-zero config. The downside is a smaller (but adequate) plugin ecosystem versus webpack's maturity — acceptable for a single-page editor.
- **LocalStorage/IndexedDB vs. a sync backend:** Keeps the app fully offline and account-free (spec 02 constraint). The trade-off is no cross-device sync; sync is out of scope per spec 01 and can be added later behind an abstraction.
- **Vite PWA plugin vs. hand-written service worker:** The plugin handles precaching, update strategy, and Workbox complexity. Hand-written SW offers finer control but more maintenance; the plugin is the lower-risk default.
- **WASM layer:** Deferred to Phase 8 (optional). The host layer is written in TS so a future WASM worker can slot in behind the same document-model interface without rewriting the UI.

## What is intentionally NOT decided here

- Exact third-party UI component library (none selected; plain DOM/canvas first).
- Specific vector math library (TS native `DOMMatrix`/`DOMPoint` sufficient for Phase 1; revisit if WASM phase needs SIMD).
- Backend language/runtime (MCP server may be TS/Node to share types with host, decided in Phase 6).

## Approval

Human owner sign-off required before Phase 1 begins. Record approval here when given:

- Approved by: __________________
- Date: __________________
