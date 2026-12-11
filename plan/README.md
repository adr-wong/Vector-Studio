# Development Plan — Phases

Phased development plan for Vector Studio. **No code is written in this document set** — it defines what happens in each phase, in order, and when a phase is done.

Each phase is an individual file. Phases run sequentially; a phase starts only after the previous phase's exit criteria are accepted by the human owner.

## Phases

| # | Phase | File | Milestone |
|---|-------|------|-----------|
| 0 | Foundation | [phase-00-foundation.md](phase-00-foundation.md) | M0 close-out |
| 1 | Editor Core | [phase-01-editor-core.md](phase-01-editor-core.md) | M1 |
| 2 | Reference Images | [phase-02-reference-images.md](phase-02-reference-images.md) | M2 |
| 3 | Animations | [phase-03-animations.md](phase-03-animations.md) | M3 |
| 4 | Library & Shapes | [phase-04-library-shapes.md](phase-04-library-shapes.md) | M4 |
| 4.5 | Cleanup & Refactor | [phase-04-5-cleanup-refactor.md](phase-04-5-cleanup-refactor.md) | — (maintenance) |
| 4.6 | Multi-Selection & Align UI | [phase-04-6-selection.md](phase-04-6-selection.md) | — (spec 02 gap, ticket 026) |
| 5 | Export Formats | [phase-05-export-formats.md](phase-05-export-formats.md) | M5 |
| 6 | MCP Server | [phase-06-mcp-server.md](phase-06-mcp-server.md) | M6 |
| 7 | Agent End-to-End Demo | [phase-07-agent-demo.md](phase-07-agent-demo.md) | M7 |
| 8 | WASM Vector Module (optional) | [phase-08-wasm-module.md](phase-08-wasm-module.md) | M8 |
| 9 | Hardening & Release Readiness | [phase-09-hardening-release.md](phase-09-hardening-release.md) | M9 |

## Rules

1. **Sequential gates.** No phase begins until the prior phase's exit criteria are met and accepted.
2. **Spec is the contract.** Work items in each phase trace to a spec document in [`specs/`](../specs/README.md); deviations require a scope change approved against [`01-vision-and-scope.md`](../specs/01-vision-and-scope.md).
3. **AI workflow throughout.** Every phase includes AI-agent activities (per [`06-ai-development-workflow.md`](../specs/06-ai-development-workflow.md)) plus at least one human approval point.
4. **Scope guard.** Out-of-scope items (image auto-trace conversion, advanced vector editing, user accounts) are rejected in every phase review; auto-trace stays tentative per [`10-auto-trace-tentative.md`](../specs/10-auto-trace-tentative.md).
5. **Phase 8 is optional.** The WASM module may be deferred, run in parallel after Phase 6, or dropped — it never blocks Phases 7 or 9.

## Phase lifecycle (same for every phase)

1. **Plan** — human approves the phase file as the work breakdown.
2. **Build** — AI agents implement work items; humans review.
3. **Verify** — exit criteria checked against spec progress markers.
4. **Accept** — human marks the phase done; milestone tracking in [`specs/07-milestones.md`](../specs/07-milestones.md) is updated.
