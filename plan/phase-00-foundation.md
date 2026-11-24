# Phase 0 — Foundation

**Maps to:** M0 close-out · specs 01, 06
**Status:** not started

## Goal

Establish the project skeleton and governance so every later phase has a stable base: repository hygiene, tooling decisions, directory layout, and a runnable (empty) app shell.

## Entry criteria

- Spec sheet (`specs/`) reviewed by the human owner.
- Scope and out-of-scope list accepted ([01-vision-and-scope.md](../specs/01-vision-and-scope.md)).

## Work items

- Confirm repository state: git initialized, `.gitignore` covers TS/WASM/PWA build artifacts.
- Decide and record the concrete stack (TypeScript toolchain, build/dev tooling, PWA mechanism, directory layout) in this plan or an addendum — still no feature code.
- Define the folder/module layout: host layer (scene graph, UI, persistence), worker layer (future WASM), MCP layer.
- Define the document model at a conceptual level (elements, properties, animations, history) — enough to keep UI and MCP in parity later.
- Establish the AI-workflow evidence habit: prompts/decisions retained per phase.

## AI-agent activities

- Draft stack proposal options with trade-offs for human selection.
- Generate the directory layout proposal and document-model outline.
- Review the repository hygiene (gitignore coverage) against the planned stack.

## Deliverables

- Approved stack addendum.
- Agreed folder/module layout.
- Conceptual document-model note (feeds Phases 1 and 4).

## Exit criteria

- [ ] Stack decisions recorded and approved.
- [ ] Directory layout agreed.
- [ ] Document-model concept written and approved (UI and MCP will share it).
- [ ] Repository hygiene verified (gitignore appropriate for TS + WASM + PWA).
- [ ] M0 tracking row updated in [specs/07-milestones.md](../specs/07-milestones.md).
