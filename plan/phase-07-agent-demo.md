# Phase 7 — Agent End-to-End Demo

**Maps to:** M7 · specs 05, 06
**Status:** not started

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

- [ ] Agent completed the demo using only MCP tools.
- [ ] Output accepted as equivalent to UI-produced work.
- [ ] Evidence retained per spec 06.
- [ ] Human acceptance recorded; M7 tracking row updated.
