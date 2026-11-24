# 10 — Auto-Trace (Tentative)

> **Status:** Tentative candidate — not scheduled, not in active scope. May be taken up only after the base phases of the [development plan](../plan/README.md) are complete, and only if the human owner promotes it to scope.

## Goal (if promoted)

One-click conversion of a placed reference image (bitmap) into editable SVG paths, with tunable parameters, so tracing common shapes does not have to be done entirely by hand.

## Why tentative

- The original brief placed image→SVG conversion out of scope; this document records it as a possible future extension rather than a commitment.
- Quality is highly dependent on input (noise, contrast, colors) and will require a tuning pass — it must not ship as an untunable black box.
- It is a natural fit for the optional WASM geometry pipeline ([08](08-wasm-vector-module.md)), but must not block any core phase.

## Expected behaviors (if promoted)

- From a selected reference image, the user requests auto-trace and receives editable vector paths layered over the original image.
- Tunable parameters (at minimum: detail/tolerance, color mode, smoothing) affect the result and are previewable before committing.
- The traced output is ordinary SVG content: editable, animatable, exportable, and storable in the library like any other elements.
- The original reference image remains untouched and can be hidden or removed after tracing.

## Progress markers (activation gate)

- [ ] Base phases of the development plan accepted by the human owner.
- [ ] Explicit scope promotion recorded in [01 — Vision & Scope](01-vision-and-scope.md).
- [ ] Tuning parameters defined and verified against representative test images.
- [ ] Output proven editable through the normal editor functions.
