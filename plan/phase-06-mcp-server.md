# Phase 6 — MCP Server

**Maps to:** M6 · spec 05
**Status:** in progress (2026-12-13) — work breakdown in [phase-06-work-breakdown.md](phase-06-work-breakdown.md); owner approved start ("no requiere pruebas humanas" — verification is automated)

## Goal

AI agents can create, edit, animate, export, and store SVGs through MCP tools with results equivalent to the UI, acting on the same document model and storage.

## Entry criteria

- Phase 5 accepted (export formats complete; library/shapes and reference images complete).

## Work items (from [spec 05](../specs/05-mcp-server.md))

- Document tools: create, get, export (SVG + other formats per spec 09).
- Editing tools: add/update/transform element, group/ungroup/duplicate/delete, list elements.
- Reference-image tools: add, update, remove (parity with spec 02 functions).
- Animation tools: add/update/remove/list animations.
- Library tools: save, list, get, search, delete, list shape presets, save selection as shape, export/import library files.
- Tool descriptions discoverable by a standard MCP client.
- Input validation; structured success/error responses; clear not-found errors.
- No mutation on invalid input; responses always state whether state changed.
- Parity verification: each tool's result matches the corresponding UI operation.

## AI-agent activities

- Draft tool descriptions/schemas from the spec function tables.
- Build a parity test harness: run each UI operation and its MCP counterpart, compare outcomes.
- Adversarial testing: malformed payloads, unknown identifiers, oversized inputs.

## Deliverables

- Documented, discoverable MCP tool set covering all six tool groups (document, editing, reference images, animation, library/shapes, export).
- Parity evidence (UI vs MCP) per tool group.
- Error-path test results showing no corruption.

## Exit criteria

- [ ] All spec-05 progress markers checked.
- [ ] Parity demonstrated for every tool group, including export formats.
- [ ] Error paths reject malformed requests without state corruption.
- [ ] Human acceptance recorded; M6 tracking row updated.
