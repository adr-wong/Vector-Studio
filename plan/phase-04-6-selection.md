# Phase 4.6 — Multi-Selection & Align/Distribute UI (intermediate)

**Maps to:** spec 02 ([02-svg-editor.md](../specs/02-svg-editor.md)) — function rows *"Align / distribute / reorder"* and multi-element selection; closes **ticket 026** (Phase-4 acceptance finding A8)
**Status:** done (2026-12-12) — human acceptance recorded (case A8 re-run PASS + align/distribute manual test 8/8; ticket 026 closed)
**Requested:** 2026-12-11 by the human owner

## Goal

Let the user select **more than one element** in the canvas and use the
align/distribute operations that already exist in the scene graph. This
closes the spec-02 gap (align/distribute have **zero UI callers** today),
unblocks checklist case A8 (*save selection as shape* with several elements,
i.e. user-created **Shapes**), and lifts the "selection is too basic"
complaint recorded at the 2026-12-11 Phase-4.5 review.

The heavy lifting already exists and is tested:

- `Selection` supports multiple ids (`add`/`toggle`/`set`/`selectAll`) —
  `src/host/scene-graph/selection.ts`.
- `DocumentGraph.alignElements` (graph.ts:705) and `distributeElements`
  (graph.ts:818) — covered by graph.test.ts:400–434.
- `LibraryService.saveSelectionAsShape` (library-service.ts:312) already
  builds union bounds for N elements.

What is missing is **wiring**: `canvas.ts` never reads `shiftKey`/`ctrlKey`
on `pointerdown` (grep: none), and no UI exposes align/distribute.

## Entry criteria

- Phase 4.5 ([phase-04-5-cleanup-refactor.md](phase-04-5-cleanup-refactor.md))
  accepted by the human owner (its two assigned tickets are already
  re-verified and closed — only the phase `Status → done` flag remains).
- Baseline green (2026-12-11): **573 tests / 21 files**, `tsc --noEmit` = 0,
  `npm run lint` 0/0. The phase must END in the same state or better.

## Out of scope (explicit)

- **No UI redesign work** ([ui-redesign.md](ui-redesign.md) T1–T6 — the
  align/distribute controls get a *temporary* home that the redesign will
  later relocate) and **no Phase 5 export work**.
- **No ticket 025** (update saved item) — stays in backlog.
- **No layers panel**, no context menus, no touch/gesture gestures beyond
  what exists.
- **No id renames, no spec edits, no new dependencies.**

## Work items

### A — Canvas multi-select interaction

- **A1 — modifier-click wiring:** in `canvas.ts` `onPointerDown` (canvas.ts:444):
  plain click keeps today's *replace-selection* behavior **byte-for-byte**;
  `shiftKey` → `selection.add(id)` (extend), `ctrlKey`/`metaKey` →
  `selection.toggle(id)`; clicking empty space with modifiers does **not**
  clear the selection (standard editor semantics). Reference images and
  locked-element behavior unchanged (canvas.ts:510-511 notes).
- **A2 — multi indicators:** the renderer must outline **every** selected
  element, with the *primary* (last-selected) visually distinct (it drives
  the property inspector). Inspect the existing indicator code first; keep
  handles/resize on the primary only — resizing a multi-selection is NOT in
  scope (single-element transform only).
- **A3 — marquee (optional, cheapest that works):** rubber-band drag on
  empty space selects everything it touches. **Drop A3 without discussion**
  if it threatens the pointer gesture state machine (canvas.ts already owns
  pan/resize gestures) — A1+A2 alone satisfy the spec row and case A8.
- **A4 — delete/duplicate with N selected:** verify the existing keyboard
  delete (app.ts:245+) and any duplicate action operate on the whole
  selection, not only the primary; fix if trivial, document if not.

### B — Align / distribute UI (spec-02 row)

- **B1:** expose `alignElements`/`distributeElements` as actions (buttons in
  the tool panel's arrange section — temporary location) enabled only when
  **≥2 elements** are selected; one undo entry per action (graph already
  does this — assert it).
- **B2:** align modes to expose: `left`/`center`/`right` (horizontal) and
  `top`/`middle`/`bottom` (vertical); distribute: horizontal + vertical —
  the full graph API, no subset.

### C — Save selection as shape with N elements (checklist A8)

- **C1:** exercise `saveSelectionAsShape` with **multiple** elements
  (union bounds, one undo, round-trip insert) — add/extend the unit test in
  `library-service.test.ts` if the multi path is not already asserted.
- **C2 — human re-run:** checklist case A8 of
  `pendiente-pruebas/05-fase4-libreria.md` (the case that was blocked).

### D — Verification

- Unit tests: modifier-click → selection state (jsdom pointer events with
  `shiftKey`/`ctrlKey`), indicator presence for N selected, align/distribute
  button disabled state, undo = 1 entry.
- `npm run lint` 0/0, `npm run typecheck` = 0, full suite green.
- **Chromium smoke:** shift-click two elements → both outlined → align
  right → both move → one undo restores; zero console errors; 100% localhost.

### E — Documentation / closure

- Close ticket 026 with `resolucion`/`causa_raiz`/`verificacion` after human
  re-verification of case A8.
- This file's evidence + `Status → done` on human acceptance.
- No `specs/07-milestones.md` row change (maintenance-adjacent gap fix; the
  M-table is untouched unless the human asks).

## Suggested task order

| Order | Tasks | Agent | Verification |
|-------|-------|-------|--------------|
| 1 | A1 → A2 (+A4 audit) | general | unit tests + Chromium smoke (shift-click) |
| 2 | A3 marquee — only if A1/A2 are clean | general | smoke; drop on any gesture conflict |
| 3 | B1 + B2 | general | tests + undo assertion + smoke |
| 4 | C1 | general | multi-element save/insert round-trip test |
| 5 | C2 + E | general + **human** | checklist A8 re-run; ticket closed |

Every task ends with `lint + typecheck + tests` green; one commit per work
item.

## Exit criteria

- [x] Shift/ctrl-click multi-select works; single-click behavior unchanged (commits `d44a6bb` + `f842bff`; Chromium smoke)
- [x] All selected elements outlined; primary distinct; resize stays single-element (`d44a6bb`)
- [x] Align (6 modes) + distribute (2 axes) reachable from the UI, ≥2 enabled, 1 undo each (human manual test 2026-12-12: **8/8 buttons PASS**, 1 undo each)
- [x] Save selection as shape with N elements verified (unit + checklist A8 re-run by human) (human re-run 2026-12-12 → PASS; checklist 05 = 17/18)
- [x] `alignElements`/`distributeElements` have UI callers (spec-02 row reachable) (commit `bdfe732`)
- [x] lint 0/0, `tsc` 0, full suite green, Chromium smoke (0 console errors, localhost-only) (lint 0/0 · tsc 0 · 602 tests · smoke OK)
- [x] Ticket 026 closed with human re-verification; this file's Status → done (2026-12-12)

## Relationship to phases

- **Entry:** Phase 4.5 accepted; Phase 4 accepted 2026-12-11 (checklist 05).
- **Exit:** does NOT block Phase 5 or the UI redesign — but the redesign
  should relocate the temporary arrange controls (add a note to
  `ui-redesign.md` when it is approved), and checklist A8 stops being blocked.
- **Spec:** maps to spec 02 progress (align/distribute row); no milestone row
  is created or moved.

## Risks

| Risk | Mitigation |
|------|------------|
| Breaking the core single-select/resize gestures | A1 keeps the plain-click path untouched; unit tests + Chromium smoke after A1; canvas.ts already has 22 tests to extend |
| `canvas.ts` growing further (768 lines — monolith concern) | keep additions to the selection path only; if the gesture code needs restructuring, extract a `selection-input` helper as its own commit rather than inflating the file |
| Marquee fights pan/resize gestures | A3 is optional and droppable; A1+A2+B satisfy the spec |
| Align buttons misplaced before the UI redesign | documented as *temporary location* in B1; redesign relocates them |

## Evidence

Implemented 2026-12-11. Commits on `master` (one per work item / task
order, as planned):

### Commits by work item

| Work item | Commit | Summary |
|-----------|--------|---------|
| **A1 + A2 + A4** | `d44a6bb` | `feat(selection)`: modifier-click wiring (shift = `add`, ctrl/meta = `toggle`, plain click = replace **byte-for-byte** unchanged); multi-selection indicators (outline per selected element — primary `#4f46e5` with handles, secondaries `#818cf8` without handles, resize only on primary); delete/duplicate with N selected = 1 undo (keyboard delete in `app.ts` + Delete/Duplicate buttons in the tool-panel — the A4 audit found all three were operating on the **primary only**). |
| **A3** | `f842bff` | `feat(selection)`: marquee rubber-band on empty space (add/toggle/replace modifiers, "touches" semantics, applied on `pointerup`, no conflict with pan/resize gestures; does not select references or locked elements). A3 was optional and is kept (no gesture conflict found). |
| **C1** | `0699ea3` | `test(library)`: numeric union bounds for N elements + undo semantics (`saveSelectionAsShape` = 0 entries because it does not mutate the document; `insertItem` of the resulting shape = exactly 1 entry). The multi path already worked — only coverage was missing. |
| **B1 + B2** | `bdfe732` | `feat(arrange)`: temporary "Organizar" section in the tool-panel with 8 buttons (Izq./Centro/Der., Arriba/Medio/Abajo, Distribuir horizontal/vertical), enabled only with ≥2 selected, Spanish labels, 1 undo per action (asserted by test). |

### Bug fix in `graph.ts` (found during B1/B2)

Commit `bdfe732` includes a **real bug fix**: `alignElements` anchored
*every* mode on `left`/`top`, so `right`/`center`/`bottom`/`middle` moved
elements incorrectly with unequal sizes. Fix: anchor on
`before.right`/`before.centerX`/`before.bottom`/`before.centerY` per mode.
Regression test added in `graph.test.ts` with rects of unequal sizes.

### Gates (final, 2026-12-11)

- `npm run lint` → 0 errors / 0 warnings.
- `npm run typecheck` (`tsc --noEmit`) → 0.
- Full suite: **602 tests / 22 files green** (phase baseline 573/21 →
  +29 tests).

### Chromium smoke (Playwright, 2026-12-11)

- Shift-click 2 elements → both outlined, primary visually distinct.
- "Organizar" buttons disabled with 0 and 1 selected, enabled with 2.
- Click "Der." → rect moves (right edges aligned = 400); history 3 → 4
  (+1 exact); Ctrl+Z restores.
- Marquee over empty space selects exactly the elements it touches.
- Network: 100% `localhost:5173` (0 external requests).
- Console: **0 JS errors** — the only event is a pre-existing 404 for
  `/favicon.ico` (automatic browser request; `public/` documented as empty
  in [folder-layout.md](folder-layout.md), unrelated to this phase).
- Screenshot: `/tmp/opencode/fase46-multiselect.png`.

### Pending (for human acceptance)

- **C2:** human re-run of checklist case A8 in
  `pendiente-pruebas/05-fase4-libreria.md` (unit coverage done in C1; the
  manual re-run remains).
- **E:** close ticket 026 (`resolucion`/`causa_raiz`/`verificacion`) after
  the A8 re-verification, and flip this file's `Status → done` — both
  pending human acceptance (exit criteria above intentionally left
  unchecked).

### Human acceptance (2026-12-12)

- **Checklist case A8 re-run → PASS.** The human re-ran case A8 of
  `pendiente-pruebas/05-fase4-libreria.md` (the case blocked by ticket 026)
  and reported *"Ahora sí funciona"* → checklist 05 now at **17/18**.
- **Align/distribute manual test → 8/8 buttons PASS.** Izq./Centro/Der.,
  Arriba/Medio/Abajo + Distribuir horizontal/vertical, each action undone
  with a **single** Ctrl+Z. Literal answer: *"Los botones de alinear y
  distribuir funcionan"*.
- **Human suggestion → ticket 029.** *"Distribuir podría tener una opción
  para cambiar entre distribuir con el espacio de la selección y distribuir
  en toda la página"* → filed as ticket 029 (distribute scope: selection vs
  full page), open, priority `baja`.
- **Ticket 026 closed** with `resolucion`/`causa_raiz`/`verificacion`
  (2026-12-12) and this file's `Status → done`.
