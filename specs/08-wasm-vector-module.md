# 08 — WASM Vector Module (Candidate)

> **Status:** Candidate module. The overall project is a mix of TypeScript (host) and WASM; this document specifies the possible use of a client-side WASM module for heavy vector math. The remaining specs stay host-language agnostic.

## Goal

Add a lean WebAssembly module (built from C/C++ or Rust) to the pure-frontend editor for path boolean operations, path simplification/offsetting, and export preparation — without bloating the app or sacrificing offline PWA reliability.

## Scope & responsibilities

### Included in WASM

- Path geometry operations: boolean union, difference, intersection, and XOR on flattened/cubic vector paths.
- Path cleanup & transforms: curve simplification (Douglas–Peucker / curve fitting), stroke-to-path outlining, path offsetting.
- Optional heavy raster encoding/processing: off-thread pixel post-processing or specialized export encoding when the browser's canvas facilities are insufficient.

### Kept in TypeScript (host layer)

- Scene graph state, selection, layer tree, transforms, styling, and undo/redo history stack.
- UI panels, pointer/keyboard interaction, and SVG XML serialization.
- Service Worker caching, IndexedDB/OPFS persistence, and file downloads.

## Expected behaviors

- Heavy path math runs off the main thread; pan/zoom/pointer interaction never blocks during an operation.
- If the WASM binary fails to load or an operation is unsupported, the app gracefully falls back to a JS implementation or disables the specific advanced tool with a clear UI message — the editor never breaks.
- The WASM binary and its glue code are pre-cached by the Service Worker and available fully offline after first load.
- Stale WASM binaries never mismatch the JS ABI: the `.wasm` filename/cache key is versioned alongside the app release.
- WASM results are indistinguishable from what the equivalent JS/host implementation would produce for the same input.

## Memory & boundary contract

| Rule                       | Expected outcome                                                                                                                                                                   |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Single linear memory owner | WASM owns one contiguous linear memory buffer; JS/TS reads/writes typed arrays (`Float32Array`, `Uint8Array`) over allocated offsets — no per-point JS objects cross the boundary. |
| Batching                   | Complete path/shape buffers are sent per operation (e.g., "Apply Boolean", "Export") — never a WASM call per mouse-move event.                                                     |
| Explicit lifecycle         | Every WASM-side allocation pairs with a corresponding free/arena reset from JS (`try`/`finally`), so linear memory does not grow across a long-running session.                    |
| Target memory budget       | Peak WASM heap stays under 32–64 MB for typical vector documents; oversized inputs are rejected or tiled.                                                                          |

## Functions and expected outcomes (minimal ABI)

The exported surface stays small and predictable (example C/WASM-style signatures):

| Function                                                                       | Direction | Expected outcome                                                                     |
| ------------------------------------------------------------------------------ | --------- | ------------------------------------------------------------------------------------ |
| `alloc(size: u32) -> ptr: u32`                                                 | JS → WASM | Reserves bytes in linear memory for input paths/params.                              |
| `free(ptr: u32, size: u32)`                                                    | JS → WASM | Releases the buffer after the result has been copied to JS.                          |
| `reset_scratch()`                                                              | JS → WASM | Clears temporary arena allocations between operations.                               |
| `boolean_op(op: u32, a_ptr, a_len, b_ptr, b_len, out_len_ptr) -> out_ptr: u32` | JS → WASM | Runs the boolean op on encoded path buffers; returns a pointer to the output buffer. |
| `simplify_path(in_ptr, in_len, tolerance: f32, out_len_ptr) -> out_ptr: u32`   | JS → WASM | Simplifies path vertices/segments within the given tolerance.                        |

**Encoding format:** a compact binary layout (command tags + f32 coordinates) — SVG strings are never parsed/serialized inside WASM.

**Error signaling:** a null pointer (`0`) or status code (`0` = OK, non-zero = error code), with diagnostics logged JS-side — WASM never traps silently without the UI recovering state.

## Execution & PWA integration

- **Worker execution:** the module runs inside a dedicated Web Worker so path math never blocks the main thread.
- **Fallback:** failed load or unsupported operation → JS fallback or disabled tool with a clear UI message.
- **Offline caching:** pre-cache `vector_engine.wasm` and its JS glue in the Service Worker install/cache manifest; serve `.wasm` with the `application/wasm` MIME type in production; version the binary/cache key with the app release.

## Performance & verification targets

| Target            | Measurement                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------------------- |
| Cold load         | `.wasm` download + instantiation < 100 ms on standard broadband; instant from Service Worker cache offline.       |
| Operation latency | Standard boolean/simplify on a few hundred path segments completes in < 16–50 ms inside the worker.               |
| Leak check        | 500 repeated boolean/simplify calls + undo/redo cycles leave WASM linear memory and JS heap stable after cleanup. |

## Progress markers

- [ ] Candidate accepted (or explicitly deferred) by the human owner.
- [ ] Binary loads in a worker with correct MIME type and versioned cache key.
- [ ] `alloc`/`free`/`reset_scratch` lifecycle verified leak-free under the 500-call check.
- [ ] Boolean operations reach functional parity with spec expectations.
- [ ] Simplification (and optional offsetting/outlining) works within tolerance.
- [ ] Latency targets met (< 16–50 ms per operation; < 100 ms cold load).
- [ ] Peak heap stays under 32–64 MB; oversized inputs rejected or tiled.
- [ ] Fallback path demonstrated: binary load failure degrades gracefully with a UI message.
- [ ] Fully offline operation verified from Service Worker cache.
