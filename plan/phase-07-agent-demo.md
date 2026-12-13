# Phase 7 — Agent End-to-End Demo

**Maps to:** M7 · specs 05, 06
**Status:** done (2026-12-13) — live agent run 4/4 scenarios PASS (MCP only, no UI), scripted harness GLOBAL PASS and UI↔MCP comparison GLOBAL identical, zero tool gaps; M7 closed. Demo brief + prompts: [`demo/BRIEF.md`](../demo/BRIEF.md). Evidence package: `evidencias/phase-07/` (gitignored, local).

## Goal

Prove the product promise: an AI agent builds a complete animated SVG using **only** MCP tools, and the result is accepted as equivalent to a UI-produced document.

## Entry criteria

- Phase 6 accepted (MCP tools at parity).

## Work items

- Define the demo task: a representative animated SVG (shapes + animation + library save) achievable with the current tool set.
- Run an AI agent against the MCP server with no UI access.
- Compare agent output to a UI-produced equivalent (visual + structural).
- Store the agent-produced asset in the library as evidence.
- Record the full agent interaction as lifecycle evidence (spec 06 dogfooding).

## AI-agent activities

- The agent performing the demo is itself the core activity.
- A second agent reviews the output against the demo brief and spec parity expectations.

## Deliverables

- Agent-produced animated SVG in the library.
- Evidence package: prompts/tool calls, output file, comparison notes.
- Any tool gaps discovered → logged as fixes (return to Phase 6 if parity breaks).

## Exit criteria

- [x] Agent completed the demo using only MCP tools — live OpenCode agent ran the 4 `demo/BRIEF.md` prompts against the stdio MCP server with no UI access: **4/4 scenarios PASS** (S1 9/9, S2 9/9, S3 9/9, S4 9/9), 45 `vs_*` tool calls in the final attempts; the scripted harness `npm run phase07:demo` also reports **GLOBAL PASS** (9/9 per scenario) with transcripts + SVGs + decoded PNG/PDF.
- [x] Output accepted as equivalent to UI-produced work — `npm run phase07:compare`: **GLOBAL identical** UI ↔ MCP (S1 3/3, S2 4/4, S3 5/5, S4 6/6): structure via `normalizeForParity`, canonical SVG, pixels (`@resvg/resvg-js`, tolerance 0), library, PNG 1280×960 and PDF byte-for-byte — `evidencias/phase-07/comparison.md`. Zero tool gaps (32/32 `vs_*` in the contract; `tools/list` = 82) → Phase 6 not reopened.
- [x] Evidence retained per spec 06 — `evidencias/phase-07/` holds the INDEX, per-scenario transcripts, SVGs, `.data/` state, `comparison.md`, `review.md` and `live/` with the **7 full session traces** exported via `opencode session export`; retries preserved (`s2-run.prev.md`/`s2-run.prev2.md`, `s4-run.truncado.md`).
- [x] Human acceptance recorded; M7 tracking row updated — owner on 2026-12-13: «Si ya podemos cerrar» (after reviewing script PASS, identical comparison, live 4/4, zero tool gaps); M7 → done in [specs/07-milestones.md](../specs/07-milestones.md) and the spec-05 demo marker ticked in [specs/05-mcp-server.md](../specs/05-mcp-server.md).

## Verification evidence

**Date:** 2026-12-13 · **Owner acceptance:** 2026-12-13 («Si ya podemos cerrar»).

- **Gates, all green:** `npx tsc --noEmit` = 0 · `npx tsc -p scripts` = only the 13 pre-existing errors · `npm run lint` = 0 errors / 0 warnings · `npx prettier --check` clean on every phase-7 file · `npm test` intact (no `src/` change).
- **Scripted demo:** `npm run phase07:demo` → **GLOBAL PASS** — S1 9/9, S2 9/9, S3 9/9, S4 9/9, with transcripts + SVGs + decoded PNG/PDF + `.data/` under `evidencias/phase-07/`. The first run's S2 FAIL row was a SMIL-regex bug of the script itself (root cause documented in `evidencias/phase-07/INDEX.md`); fixed, all later runs PASS.
- **Equivalence:** `npm run phase07:compare` → **GLOBAL identical** UI ↔ MCP — S1 3/3, S2 4/4, S3 5/5, S4 6/6 (structure, canonical SVG, pixels at tolerance 0, library, PNG 1280×960, PDF byte-for-byte); gaps: none.
- **Live agent run:** 4 prompts from `demo/BRIEF.md` via `opencode run`, MCP only → **4/4 PASS**; 45 `vs_*` tool calls across the final attempts; **7 session traces** exported to `evidencias/phase-07/live/sessions/`. Re-runs documented: S2 took 3 attempts (1 without library, 2 with 6/9) → prompt corrected → attempt 3 PASS 9/9 (`s2-run.prev.md`/`s2-run.prev2.md` kept); S4 attempt 1 FAIL (report truncated by a ~1 MB base64) → compact-report prompt → PASS (`s4-run.truncado.md` kept).
- **Second-agent review:** `evidencias/phase-07/review.md` — verdict «accept with caveats»; all caveats resolved afterwards (animated document in the library as `lib_…` «Animación Fase 7», session traces exported, S2 FAIL row root cause in `evidencias/phase-07/INDEX.md`, size/`count:3` anomalies explained in `live/INDEX.md`).
- **Deliverables:** agent-produced animated SVG in the library via MCP; complete evidence package in `evidencias/phase-07/` (gitignored, local); tool gaps → none.
