# Phase 8 — WASM Vector Module (optional)

**Maps to:** M8 · spec 08
**Status:** not started · **Optional — may be deferred, run after Phase 6, or dropped**

## Goal

Offload heavy vector math (booleans, simplification/offsetting) to a WASM worker without bloating the app or breaking offline reliability.

## Entry criteria

- Phase 1 accepted (editor core exists to receive the tools).
- Candidate explicitly accepted by the human owner ([spec 08](../specs/08-wasm-vector-module.md)).

## Work items (from [spec 08](../specs/08-wasm-vector-module.md))

- Worker-hosted WASM module with the minimal ABI: `alloc`, `free`, `reset_scratch`, `boolean_op`, `simplify_path`.
- Compact binary path encoding; status-code error signaling (no silent traps).
- Memory discipline: paired alloc/free, scratch resets, 32–64 MB peak budget, oversized inputs rejected/tiled.
- Batched invocation (per operation, never per mouse-move).
- Fallback: JS implementation or disabled tool with a clear UI message on load failure.
- PWA integration: pre-cache versioned `.wasm` + glue, correct MIME type, offline verification.
- Wire boolean/simplify tools into the editor UI.
- Optionally accelerate heavy export encodings (vector PDF, raster) when present (see spec 09 constraint).

## AI-agent activities

- Implement ABI and geometry operations; generate the spec's verification cases.
- Run the leak check (500 repeated calls + undo/redo) and latency benchmarks.
- Review fallback and offline behavior against spec 08.

## Deliverables

- WASM tools available in the editor with graceful fallback.
- Performance evidence: < 100 ms cold load, < 16–50 ms operations, stable memory.
- Offline caching verification.

## Exit criteria

- [ ] All spec-08 progress markers checked.
- [ ] Leak check and latency targets met.
- [ ] Fallback demonstrated on simulated binary load failure.
- [ ] Fully offline operation confirmed.
- [ ] Human acceptance recorded; M8 tracking row updated.
