# 07 — Milestones

Global key progress markers, aggregating the per-spec "Progress markers" sections into a sequence. Each milestone is **achieved** only when its exit criteria are met and accepted by the human owner.

## M0 — Specification

- Exit criteria:
  - This spec sheet exists as individual markdown documents.
  - Scope, out-of-scope items, and success criteria approved ([01](01-vision-and-scope.md)).
  - AI-agent participation in requirements recorded ([06](06-ai-development-workflow.md)).

## M1 — Editor Core

- Exit criteria:
  - Create, add, select, move, resize, restyle, group, duplicate, delete all function ([02](02-svg-editor.md)).
  - Undo/redo and zoom/pan work.
  - Import of an SVG file passes without visual regression.

## M2 — Reference Images

- Exit criteria:
  - Reference image import, transform, opacity/dim, lock/hide, and ordering work ([02](02-svg-editor.md)).
  - Images never auto-trace and are excluded from exports by default.

## M3 — Animations

- Exit criteria:
  - All basic animation types addable, editable, removable ([03](03-animations.md)).
  - Preview controls work; exported SVG plays in an external browser.
  - Timing controls verified.

## M4 — Library & Shapes

- Exit criteria:
  - Save/list/open/search/rename/duplicate/delete survive restart ([04](04-library.md)).
  - Insert-into-document and animation presets work.
  - Built-in shape presets browsable; save-selection-as-shape round-trips.
  - Library export → import restores items (backup/share scenario).
  - No account mechanism introduced.

## M5 — Export Formats

- Exit criteria:
  - PNG, WebP, JPEG exports match the preview at requested dimensions ([09](09-export-formats.md)).
  - Vector PDF exports print without pixelation (paths verified as vectors).
  - SVG export includes animations; reference images excluded by default across all formats.

## M6 — MCP Server

- Exit criteria:
  - Document, editing, reference-image, animation, library/shapes, and export tools documented and discoverable ([05](05-mcp-server.md)).
  - Functional parity with the UI verified for each tool group.
  - Error paths reject malformed requests without corruption.

## M7 — Agent End-to-End Demo

- Exit criteria:
  - An AI agent builds a complete animated SVG using only MCP tools ([05](05-mcp-server.md)).
  - The result is accepted as equivalent to a UI-produced document.
  - Asset stored in the library as evidence.

## M8 — WASM Vector Module (candidate, optional)

- Exit criteria:
  - Candidate accepted or explicitly deferred ([08](08-wasm-vector-module.md)).
  - Worker execution, ABI lifecycle, and fallback behavior verified.
  - Latency, memory-budget, and leak-check targets met.
  - Offline caching of the versioned binary confirmed.

## M9 — Lifecycle Evidence & Release Readiness

- Exit criteria:
  - Full implementation→review→test cycle with agent participation documented ([06](06-ai-development-workflow.md)).
  - Specs synchronized with final behavior.
  - All success criteria from [01](01-vision-and-scope.md) demonstrated.
  - Explicit confirmation that no out-of-scope feature was added (auto-trace remains tentative per [10](10-auto-trace-tentative.md)).

## Tracking

| Milestone | Status | Evidence |
|-----------|--------|----------|
| M0 | done | Specs approved by human owner (revision rounds complete); baseline committed to git. |
| M1 | not started | |
| M2 | not started | |
| M3 | not started | |
| M4 | not started | |
| M5 | not started | |
| M6 | not started | |
| M7 | not started | |
| M8 | not started | |
| M9 | not started | |
