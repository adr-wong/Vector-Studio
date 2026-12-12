# UI Redesign — Tabbed Panels & Workspace Tabs

**Maps to:** ticket 001 (reopen) · tickets 022 (future tab) · spec 02 (layout unspecified)
**Status:** done (pending human acceptance) — T1–T6 implemented 2026-12-12
**Requested:** 2026-12-09 by the human owner (informal)
**Verdict:** VALID change, with conditions — see [Scope validity](#scope-validity).

## Goal

Replace the current simultaneous 3-column layout (canvas + preview + a fixed 300px stack of Tools/Reference/Properties/Library) with a tabbed right dock and Canvas/Preview workspace tabs, so low-resolution screens get the full working area and the user always sees one coherent panel at a time — without changing any editing behavior, any DOM id, or any spec-02 operation.

## Scope validity

This is the analysis the human owner asked for before any code is written.

### Spec contract

- Spec 02 requires (specs/02-svg-editor.md:9-10): "Opening the app presents an empty canvas (or the last opened document) plus tool and property panels" and "Every mutation … is immediately visible in the preview."
- Spec 02 prescribes **no layout** — no column count, no panel positions, no simultaneous visibility. The three-column arrangement is an implementation choice from Phase 1, not a contract.
- A tabbed layout satisfies both requirements:
  - **Panels exist with one active at a time** — the tool, reference, property, and library panels are all present in the dock; the user picks which one is visible.
  - **"Immediately visible in the preview" interpreted explicitly:** `Preview` re-renders on every graph `change` (src/host/ui/preview.ts:168) regardless of whether its container is visible, so the preview content is always current the moment its tab is shown. While the Preview tab is active, updates are visibly immediate as today.
- Out-of-scope items from spec 01 are untouched: no accounts, no advanced editing (specs/02-svg-editor.md:42-45).

**→ NOT a spec deviation; additive UX work.**

### Backlog alignment

- **Ticket 001** ("Diseño plano de la aplicación, fácil perderse", tickets/001): flat design, deferred 2026-12-07 by the human with the condition "se atenderá cuando todos los cambios de UI hayan culminado" (field `estado` still `abierto`, deferral recorded in `notas`). Phase 4 UI (library panel, tab bar, header buttons) is implemented → the condition is met. On approval: ticket 001 goes back into active work ("reopened") and its scope is expanded to cover this plan.
- **Ticket 022** (layers panel, tickets/022): becomes a future tab of the same right dock (`Attributes | References | Library | Layers`). NOT implemented here — it stays a separate future task.

### Timing rationale

- Phase 5 (Export Formats) will add UI anyway (an export dialog/format chooser, plan/phase-05-export-formats.md:17). Redesigning the shell first avoids building that dialog's host layout twice.
- A full-area Preview tab supports Phase 5's acceptance criterion "PNG, WebP, JPEG exports match the preview" (specs/07-milestones.md:46): the preview the human compares against is the one at full working-area size.

### Condition

The Phase 4 human checklist (`pendiente-pruebas/05-fase4-libreria.md`, issued 2026-12-08, plan/phase-04-library-shapes.md:48) must be executed and accepted **BEFORE** this redesign starts, so M4 acceptance evidence stays valid — the checklist references the current layout flows by id.

### Constraint

ALL existing DOM ids (`vs-*`, `data-*`) must be preserved — unit tests, the Phase 4 checklist (12 `vs-` references), and future browser validation depend on them. Only containers and positions change.

## Current layout (facts from `app.ts`)

| Region | Construction | Notes |
|--------|--------------|-------|
| Shell | `div` flex column, `height: 100vh` (app.ts:28-35) | appended to `#app` (app.ts:93) |
| Header | app.ts:37-50 | title · `#vs-status` (app.ts:46) · `Save to library` (`vs-save-to-library`, app.ts:202-223) · `Export SVG` (app.ts:184-199) · `Borrar todo` (app.ts:226-242) |
| Body | flex row, `gap: 12px; padding: 12px` (app.ts:52-55) | three children |
| Left (Canvas) | `flex: 1 1 0; min-width: 300px` + label + container (app.ts:57-66) | `CanvasRenderer` mounts here (app.ts:121-127) |
| Center (Preview) | `flex: 1 1 0; min-width: 300px` + label + container (app.ts:68-77) | `Preview` mounts here (app.ts:129) |
| Right (panels) | **fixed `width: 300px`** (app.ts:80-81) | `toolsContainer` `max-height: 60%` (app.ts:82-83) + `propsContainer` `flex: 1 1 auto` ≈ 40% (app.ts:84-85) |

Panels in the right column:

- **ToolPanel** → `toolsContainer` (app.ts:131): Add element ×6 (Rectangle…Text) + Actions (Undo/Redo/Duplicate/Delete/Bring to front/Send to back/Group/Ungroup) — src/host/ui/panels/tool-panel.ts:57-163.
- **ReferencePanel** → `toolsContainer` (app.ts:132), stacked under Tools.
- **PropertyInspector** (attributes + AnimationEditor) → `propsContainer` (app.ts:133).
- **LibraryPanel** (3 internal tabs: Documents/Shapes/Presets, tab bar at src/host/ui/panels/library-panel.ts:156-178) → appended to `toolsContainer` (app.ts:138), i.e. **buried under Tools + Reference** in the same scrolling 60% box.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Header: Vector Studio · #vs-status · Save to library · Export SVG · Borrar   │
├────────────────────────────────┬───────────────────┬─────────────────────────┤
│ Canvas column (flex, ≥300px)   │ Preview column    │ Right column            │
│                                │ (flex, ≥300px)    │ FIXED 300px             │
│ ┌────────────────────────────┐ │ ┌───────────────┐ │ toolsContainer ≤60%     │
│ │                            │ │ │ ▶ ■ ↺        │ │ ┌─────────────────────┐ │
│ │        SVG canvas          │ │ │               │ │ │ Tools (add ×6, acts)│ │
│ │   (doc size × zoom/pan)    │ │ │  SVG preview  │ │ ├─────────────────────┤ │
│ │                            │ │ │  (100% ×100%) │ │ │ Reference           │ │
│ └────────────────────────────┘ │ │               │ │ ├─────────────────────┤ │
│                                │ └───────────────┘ │ │ Library (3 tabs)    │ │
│                                │                   │ └─────────────────────┘ │
│                                │                   │ propsContainer ≈40%     │
│                                │                   │ ┌─────────────────────┐ │
│                                │                   │ │ Attributes          │ │
│                                │                   │ │ AnimationEditor     │ │
│                                │                   │ └─────────────────────┘ │
└────────────────────────────────┴───────────────────┴─────────────────────────┘
```

**Problems (why this is unintuitive):**

1. Three simultaneous columns need ≥ ~960px+ to breathe; below that the canvas/preview squeeze toward their 300px minimums.
2. The right column splits its height 60/40, so every panel scrolls internally and content gets hidden below the fold.
3. There is no way to see the preview large — it competes with the canvas for half the width at all times.
4. Stacking order buries the library panel under Tools + Reference in one scrolling box.

## Proposed layout

```
┌──────────────────────────────────────────────────────────────────────┐
│ Header: Vector Studio · #vs-status · Save to library · Export · Borrar · [◀ dock] │
├──────────────────────────────────────────────────────────────────────┤
│ Main tabs: [ Canvas | Preview ]                                     │
├───────────────────────────────────────────────────┬──────────────────┤
│ (Canvas tab) toolbar strip: Add element… Actions… │ Right dock       │
│ ┌───────────────────────────────────────────────┐ │ tabs:            │
│ │                                               │ │ [Attributes |    │
│ │                   SVG canvas                  │ │  References |    │
│ │         (full remaining width/height)         │ │  Library]        │
│ │                                               │ │ (one panel       │
│ └───────────────────────────────────────────────┘ │  visible,        │
│                                                   │  collapsible,    │
│                                                   │  full height)    │
└───────────────────────────────────────────────────┴──────────────────┘
  (Preview tab: same area WITHOUT the toolbar strip — full-area SVG preview,
   Preview's own ▶ ■ ↺ controls, fit-to-area on activation)
```

### Workspace tabs (main area)

- `Canvas | Preview` tabs above the main region; only one is rendered visible at a time.
- **Preview tab** = full working-area SVG preview using the existing `Preview` component unchanged (including its own animation toolbar, preview.ts:141-166), fit-to-area on activation.
- **Default tab:** Canvas, persisted in `Settings`.

### Right dock tabs

- Exactly one of `Attributes | References | Library` visible at a time (capas / ticket 022 is a future fourth tab).
- Dock collapsible via a header toggle (persisted), full height — **removes the 60/40 split** (app.ts:82-85).
- Dock width ~320px when expanded.

### Tools relocation — DECISION REQUIRED  (A IS SELECTED)

- **Relocate the "Organizar" controls (required by Phase 4.6):** the temporary
  arrange section (6 align + 2 distribute buttons, `tool-panel.ts`) must be
  re-homed by this redesign — it currently lives in the tool-panel only because
  Phase 4.6 shipped before the redesign. Option A puts it with the other
  canvas-scoped controls in the horizontal toolbar strip (or a clearly
  reachable equivalent). Tracked as an explicit T-task acceptance point; the
  human acceptance of 4.6 (2026-12-12) made this a hard requirement.
- **Option A (RECOMMENDED):** ToolPanel becomes a horizontal toolbar strip at the top of the Canvas tab. Classic editor layout: tools act on the canvas; Add element and Actions stay one click away without consuming the dock, and the dock becomes purely data panels. The Preview tab shows only Preview's own controls. ToolPanel keeps its class API; only orientation styles change.
- **Option B:** Tools becomes the first right-dock tab — the strictest reading of "all panels as tabs". Downside: adding an element hides Attributes and forces constant tab switching; mitigation would be auto-switching the dock to `Attributes` on add/select.
- **The final choice is the human's** (first exit-criteria checkbox).

### Responsive rules

| Viewport | Behavior |
|----------|----------|
| ≥ 1280px | Dock visible, ~320px |
| 960–1279px | Dock visible, narrower (~300px) |
| < 960px | Dock **collapsed by default**; toggle opens it as an overlay drawer over the canvas (does not resize the workspace) |

Main tabs are always available at every width; Canvas and Preview never go below a usable size — this is the low-resolution fix.

### State persistence

- Persisted: active main tab, active dock tab, dock expanded/collapsed.
- Extend `Settings` in src/host/persistence/storage.ts (currently `zoom/panX/panY`, storage.ts:16-20) with backward-compatible defaults — old saved settings keep loading via the existing spread-merge in `loadSettings` (storage.ts:81).
- Note: `saveSettings` is currently called only from the graph `change` listener (app.ts:167-171); tab/dock switches must save directly on toggle (not wait for a document change).

### Explicit non-goals

No framework (vanilla TS per plan/stack-addendum.md:13) · no drag-and-drop docking · no theming system · no mobile-specific layout · no changes to any editing operation · no id or selector renames.

## Technical impact (per file)

| File | Change | Risk |
|------|--------|------|
| `app.ts` | Layout shell refactor: tab bars, right dock, collapse toggle, toolbar move, extended Settings load/save. Composition root only — all panel constructions (app.ts:131-138) unchanged, only their `container` arguments change. `window.__vs` (app.ts:272-283) untouched. | Medium — biggest file, but behavior-neutral |
| `src/host/persistence/storage.ts` | `Settings` + `DEFAULT_SETTINGS` gain tab/dock fields (additive; spread-merge at storage.ts:81 keeps old data loading) + `storage.test.ts` cases | Low |
| `src/host/ui/preview.ts` | Public `fit()`/`refresh()` called on Preview-tab activation. Facts verified: `setSize(w, h)` (preview.ts:183-187) takes explicit pixels and is **never called by app.ts**; the `<svg>` is `width/height: 100%` (preview.ts:132-133), so while its container is `display:none` it lays out at 0×0 and must be re-rendered/resized on activation. | Low |
| `src/host/ui/canvas.ts` | Verify only: the wrapper and `<svg>` are `width/height: 100%` with a document `viewBox` (canvas.ts:100-119), no `ResizeObserver`; pointer math uses `getScreenCTM()` (canvas.ts:494) which is null while hidden — handlers only fire while visible, so call the existing render path on Canvas-tab activation and re-test hit-testing after a tab switch. | Low |
| Panels (`tool-panel`, `reference-panel`, `property-inspector`, `library-panel`) | Ideally **ZERO** changes — they all take a `container` option. If Option A is chosen, `tool-panel` is the only panel at risk: keep its class API, change only orientation styles (its root is `flex-direction: column` + 2-col grid, tool-panel.ts:37-46, 73). | Zero under Option B |
| Tests | jsdom suites construct their own containers → low risk. Do NOT rename ids/selectors (`vs-lib-*`, `vs-save-to-library`, `data-*`). **`app.ts` has no unit tests** (verified: 21 `*.test.ts` files, none for `app.ts`) → browser validation carries the layout regression load. | Low, but browser-critical |

## Execution plan

Atomic tasks, each with agent + verification. **T1–T5 are code tasks and are NOT part of this document's approval** — they start only after the human approves this plan AND accepts Phase 4.

- **T1 — Settings extension** (`storage.ts` + `storage.test.ts`): backward-compatible tab/dock state fields + defaults. *Verify:* `npx tsc --noEmit` + `npx vitest run`.
- **T2 — `app.ts` layout shell:** small tab component (reuse the tab-bar pattern from library-panel.ts:156-178), main tabs `Canvas|Preview`, right dock tabs, collapse toggle — panels moved, behavior identical, all ids preserved. *Verify:* `tsc` + `vitest` + manual smoke (`npm run dev`, click through every tab).
- **T3 — Activation hooks:** `fit()` on Preview-tab show, canvas render/centering path on Canvas-tab show, toolbar relocation per the chosen Option A/B. *Verify:* `tsc` + `vitest` + browser smoke (tab switch → draw → preview updates → ▶ ■ ↺ work).
- **T4 — Responsive breakpoints:** collapsed-by-default dock under 960px (overlay drawer), narrower dock 960–1279px. *Verify:* Playwright at 1366×768 and 1280×720 — screenshots, canvas usable, dock toggle works, no panel hidden.
- **T5 — Full regression:** `tsc` clean, `vitest` ≥ 556 baseline (plan/phase-04-library-shapes.md:52), spot-check of Phase 4 checklist flows **by id** (`pendiente-pruebas/05-fase4-libreria.md`), console-error audit, 100% localhost network.
- **T6 — Documentation:** reopen/annotate ticket 001 (human decision), note ticket 022 as future dock tab, this plan's Status → done + verification evidence, new human UI checklist (`pendiente-pruebas/06-*.md`, numbering decided then), commit.

## Risks & mitigations

| Risk | Mitigation |
|------|------------|
| Preview fit computes 0-size while hidden (`display:none` → 0×0 layout) | Explicit `fit()`/`refresh()` on Preview-tab activation (T3) |
| Canvas hit-testing/centering wrong after tab switch (`getScreenCTM()` null while hidden) | Call the existing render path on activation; browser test draws after switching back (T5) |
| Human checklist 05 references flows by ids | All ids preserved; acceptance order: Phase 4 checklist first |
| Settings migration breaks old saves | Additive fields; existing load path already spread-merges (storage.ts:81, verified) |
| Scope creep toward docking/theming | Non-goals section; ticket 022 stays a separate future task; single-file scope for this document |

## Exit criteria

- [x] Human approves this plan (and picks **Option A** or **Option B** for Tools) . A IS SELECTED
- [x] Phase 4 human acceptance completed first (checklist `pendiente-pruebas/05-fase4-libreria.md`) — completed 2026-12-11 (16/18, M4 done).
- [x] (post-build) All existing DOM ids preserved; 556+ tests green; `npx tsc --noEmit` = 0 — **PASS 2026-12-12**: 0 ids removed (102 HEAD → 117 WT, additive only), 720/720 tests (26 files), `tsc` 0, lint 0/0, Prettier OK
- [x] (post-build) Browser validation at 1366×768 + 1280×720 with screenshots — **PASS 2026-12-12** (Chromium, screenshots in `/tmp/opencode/t5-smoke/`)
- [x] (post-build) Preview full-area tab verified with animation controls (▶ ■ ↺) — **PASS 2026-12-12** (SMIL pause / play / restart)
- [ ] (post-build) Ticket 001 resolved with this work — **OPEN**: redesign implemented, pending human acceptance (ticket 001 stays `abierto`; see `pendiente-pruebas/06-rediseño-ui.md`)
- [x] (post-build) Ticket 022 noted as future dock tab — **DONE 2026-12-12** (note added to `tickets/022` `notas`: fourth tab `Attributes | References | Library | Layers`)

## Verification evidence (2026-12-12)

T1–T5 executed and verified; T6 = this documentation. Summary:

- **Gates:** `tsc --noEmit` 0 · ESLint 0 errors / 0 warnings · Prettier OK · **720/720 tests** (26 files) vs the ≥556 baseline.
- **Ids:** 0 removed — 102 in HEAD → 117 in the working tree (15+ new, additive only).
- **Browser exit criteria (Chromium/Playwright) — all PASS:**
  - 1366×768 and 1280×720 layouts with screenshots (`/tmp/opencode/t5-smoke/`).
  - Preview at full area with ▶ ■ ↺ working (SMIL pause / play / restart).
  - Drawing after switching tabs OK — preview reflects the exact coordinates.
  - Dock: 3 tabs, one panel at a time; collapse 320px ↔ 28px.
  - Toolbar strip "Organizar" functional (align / distribute with undo).
  - Undo/redo via buttons and shortcuts.
  - 0 console errors; network 100% localhost.
  - Tab/dock state persisted across reload.
- **Phase 4 checklist spot-check by id** (`pendiente-pruebas/05-fase4-libreria.md`): PASS on the automatable cases (A1, A2, A5, A6, A7, A11, B12–B16); presence OK on A3, A4, A8, A9, A10; not executed A10, B17, B18 (prior evidence or Firefox).
- **Findings:** 0 redesign bugs; 2 pre-existing/info (HMR ERR_CONNECTION_REFUSED before the server was up; `selection.selectAll()` requires an iterable); 1 cosmetic (`#vs-status` zero size with empty text).
- **Human checklist issued:** `pendiente-pruebas/06-rediseño-ui.md` — ticket 001 stays `abierto` until that acceptance passes.

## Relationship to phases

This is **NOT a numbered phase** — it is an additive UX track between Phase 4 acceptance and Phase 5. No milestone row change required: M4 stays as-is (still pending its human checklist), and M5's entry criterion "Phase 4 accepted" (plan/phase-05-export-formats.md:12) is unaffected.