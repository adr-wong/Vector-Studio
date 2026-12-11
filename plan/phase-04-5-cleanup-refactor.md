# Phase 4.5 — Cleanup & Refactor (intermediate)

**Maps to:** no spec — maintenance track (tickets 023–026 follow-ups)
**Status:** implemented (2026-12-11) — pending human acceptance (tickets 023/024 re-verify + checklist)
**Requested:** 2026-12-11 by the human owner

## Goal

Organize, clean, and adjust the project BEFORE the UI redesign and Phase 5, without changing product behavior: tooling that actually works (lint, format, typecheck), coherent repository hygiene, consolidated duplicated code, documentation that matches reality, and the two Phase-4 defect fixes (tickets 023 and 024). This is a maintenance track — no spec mapping, no milestone row, and no new product features; execution starts next session.

## Entry criteria

- Phase 4 accepted (2026-12-11) — checklist 05, M4 done (the acceptance findings were filed the same day as tickets 023–026).
- Baseline green (re-verified 2026-12-11): **556 tests / 21 files**, `npx tsc --noEmit` = 0, commits `9ab128d` (Fase 4) + `ea13ac4` (plans). The phase must END in the same state or better.

## Out of scope (explicit)

- **No product features:** ticket 025 (update saved item) and ticket 026 (multi-select + align/distribute) stay in backlog.
- **No UI redesign work** ([ui-redesign.md](ui-redesign.md), separate human approval — T1–T6 do not start from this phase) and **no Phase 5 export work** ([phase-05-work-breakdown.md](phase-05-work-breakdown.md)).
- **No id renames**, no spec/marker changes, no dependency additions — eslint, prettier, and typescript are already in devDependencies (package.json:16-27); only dev-only **config files** are added.

## Work items

### A. Tooling that actually works

Verified 2026-12-11: `npm run lint` is **broken** — package.json:13 runs `eslint . --ext ts` against eslint 8.57 (package.json:20) + @typescript-eslint v6 (package.json:18-19), but **no ESLint config exists anywhere** (no `.eslintrc*`, no `eslint.config*`) → the command dies with "ESLint looked for configuration files…". **No Prettier config either** (no `.prettierrc*`) → `npm run format` would run defaults; `npx prettier --check .` reports **76 files** with style issues under default settings (measured 2026-12-11).

#### A1 — ESLint config

- **What:** legacy `.eslintrc.cjs` (eslint 8.57 expects the legacy config format; flat config is opt-in) with `@typescript-eslint/recommended` + the project's **"no any"** rule (`@typescript-eslint/no-explicit-any: error`, matches app.ts:3 "No `any`"); ignore `dist/`, `node_modules/`, `scripts/__pycache__/`.
- **Files:** create `.eslintrc.cjs`.
- **Verified:** `npm run lint` exits 0 with **0 errors**; warnings policy: aim for 0 warnings too — record the baseline count in this file.
  - **Evidence 2026-12-11:** 0 errors / **0 warnings** after fixes (see below). Also configured `@typescript-eslint/no-unused-vars` with `^_` ignore pattern (intentional discards). Code fixes required: `app.ts` `__vs` and `tool-panel.ts` `_panel` `as any` → typed casts; `prefer-const` in `path-data.ts`; dead `rectAt` helper removed from `graph.test.ts`. **Known limitation:** @typescript-eslint 6.21 officially supports TS `<5.4.0` vs installed TS 5.9.3 — works, may warn; upgrading deps is out of scope for this phase.

#### A2 — Prettier config (measure first)

- **What:** `.prettierrc` matching the CURRENT code style — spot-checked single quotes, semicolons, 2-space indent, trailing commas (src/host/ui/export.ts, app.ts); pick `printWidth` etc. for **MINIMAL churn** — plus `.prettierignore` (dumps, `dist/`, `node_modules/`, `plan/`, `tickets/` as decided).
- **Files:** create `.prettierrc`, `.prettierignore`.
- **Verified:** measure FIRST with `npx prettier --check .` (baseline: 76 files) and report the count; run `npm run format` ONCE as an **isolated final commit** so churn is separable — **or defer the run to a human decision** (Exit criteria) if churn would be too large.
  - **Evidence 2026-12-11:** re-measured with `.prettierrc` (`singleQuote`, `printWidth: 100`): **53 files** churn (default-settings baseline was 56/76 depending on measurement). **Human approved the run:** commit `ab2fb33` (base) → `npm run format` → lint 0/0, `tsc` 0, **556/556 tests green** → isolated commit `ec738ed` (53 files, +901/−648). Format kept.

#### A3 — tsconfig coverage for `scripts/`

- **What:** root include is `["src/**/*.ts", "app.ts", "index.html"]` (tsconfig.json:27) so `scripts/` never typechecks; `npm run tickets` compiles with ad-hoc flags (package.json:12) and Phase 3 verified `export-phase3-sample.ts` only via a throwaway tsconfig mirror outside the repo. Add `scripts/tsconfig.json` (extends `../tsconfig.json`, `noEmit`, covers `scripts/**/*.ts`, excludes `__pycache__`).
- **Files:** create `scripts/tsconfig.json`.
- **Verified:** `npx tsc -p scripts` exits 0; document the command in README (E1). Phase files are historical — **no** retroactive edits to phase-03 evidence.
  - **Evidence 2026-12-11:** `npx tsc -p scripts` = 0 errors (after B3 removed `scripts/tickets.ts`, which had 3 TS6133 errors).

#### A4 — package.json scripts

- **What:** add `"typecheck": "tsc --noEmit"`.
- **Files:** modify `package.json`.
- **Verified:** `npm run build`, `npm run test`, `npm run tickets`, `npm run lint`, `npm run typecheck` all exit 0 after A1–A3.
  - **Evidence 2026-12-11:** all five verified green (556 tests).

### B. Repository hygiene

#### B1 — Local-only artifact inventory

Git state verified with `git check-ignore` 2026-12-11: every item below is IGNORED, none tracked, none untracked-visible. **Nothing is deleted in this phase without explicit human choice** — dispositions are checkboxes:

| Artifact | What it is | Git state | Disposition (recorded 2026-12-11, human decision) |
|----------|-----------|-----------|------------------------------------------|
| `project_dump.txt` (~394 KB), `specs_dump.txt`, `plan_dump.txt` | `dump.sh` output snapshots (2026-12-06) | ignored (`*_dump.txt`) | [x] **deleted** (2026-12-11) — stale, regenerable via `./dump.sh` |
| `dump.sh` | script that concatenates the whole tree into a dump (see B2) | ignored | [x] **kept + fixed** (see B2) |
| `.playwright-mcp/` | Playwright MCP session artifacts | ignored | [x] keep + ignore |
| `reportes/` | local reports directory | ignored | [x] keep + ignore |
| `knowledge/` | human's notes (GENERAL.md points at it) | ignored | [x] keep + ignore |
| `pendiente-pruebas/` | **acceptance evidence** (checklists 01–05, incl. `05-fase4-libreria.md`) | ignored | [ ] track / [ ] keep ignored — **still open (human decision)**, it holds acceptance evidence |
| `dist/` | build output | ignored | [x] keep + ignore |
| `scripts/__pycache__/`, `tickets/__pycache__/` | Python bytecode | ignored (`__pycache__/`) | [x] keep + ignore |
| `orchestrator_output.txt` (~70 KB) | local session log — **master reviewed by another agent** | ignored | [x] **keep** (human override of the "delete" recommendation) |

#### B2 — `dump.sh`

- **What:** read it (54 lines): writes a `tree` map + every non-ignored file's contents into `project_dump.txt`; usage comment still references `./a.sh`.
- **Files:** `dump.sh` (root, gitignored).
- **Decision:** [x] **keep** — human decision 2026-12-11 (it exists so an agent can read the whole project from a single file and save tooling; the human wants agents to actually use it → documented in `GENERAL.md`, E1). Fixed: stale `./a.sh` usage comment and added `-not -name "$(basename "$OUTPUT_FILE")"` so the dump excludes itself. Verified: `./dump.sh . /tmp/opencode/dump-test.txt` → 136 files, 1.1 MB, no self-reference.

#### B3 — Ticket tooling consolidation

- **What:** three tools exist today — `scripts/tickets.ts` (full CLI behind `npm run tickets`, package.json:12), `scripts/tickets.py` (separate Python CLI manager), and `tickets/listar_estados.py` (the simple lister `GENERAL.md` actually points to).
- **Decision:** [x] **`scripts/tickets.py` is the single source of truth** — human decision 2026-12-11: the TypeScript version was created by mistake by another agent and never removed. **Done:** `scripts/tickets.ts` and `tickets/listar_estados.py` deleted; `npm run tickets` → `python3 scripts/tickets.py`; the `tickets/` pointer file now says `USE 'python3 scripts/tickets.py list'`. Roles documented in `GENERAL.md` (agent guide) per the human's request that agents use the ticket system and `dump.sh`.
- **Known divergence to watch:** `tickets.py` has an `etiquetas` field `tickets.ts` lacked — now moot with a single implementation.
- **Note:** `tickets/` itself is gitignored (`.gitignore` "# Tickets") — record the chosen policy in the README either way.

### C. Code organization & safe refactors (behavior-preserving, **one commit each**)

#### C1 — Extract the layout shell from `app.ts`

- **What:** `app.ts` is a 283-line composition root; the shell is built inline at app.ts:27-93. Extract a function (→ `src/host/ui/layout.ts`) returning the constructed shell + named container refs: `header`, `status` (`#vs-status`), `toolsContainer`, `propsContainer`, `canvasContainer`, `previewContainer`. `app.ts` keeps all wiring (panels app.ts:131-138, header buttons app.ts:183-242, keyboard app.ts:245-269, `__vs` app.ts:271-283). **MUST NOT change any DOM id/structure/class order.** Pre-work for UI-redesign T2 (ui-redesign.md:168).
- **Files:** create `src/host/ui/layout.ts`; modify `app.ts`.
- **Verified:** `tsc` + full suite green + Chromium smoke (Phase 4 recipe) proving ids/structure unchanged; `app.ts` has no unit tests → browser smoke carries the regression load.

#### C2 — Consolidate download helpers

- **What:** `SvgExporter.download()` + private `sanitizeFilename()` (export.ts:105-125) vs module-private `downloadJson()` + `slug()` (library-panel.ts:76-100) — same Blob→object-URL→anchor pattern, different names. Move the generic helpers into one place (extend `src/host/ui/export.ts` exports or a tiny `src/host/ui/download.ts`); delete the duplicates from `library-panel.ts`.
- **Files:** modify `src/host/ui/export.ts` (or create `src/host/ui/download.ts`), `src/host/ui/panels/library-panel.ts`.
- **Verified:** `tsc` + suite green; checked: `slug`/`downloadJson` are NOT exported — tests import only `LibraryPanel` (library-panel.test.ts:19), so no test imports break; adapt tests only if they reference moved private helpers.

#### C3 — Dead-code / unused-export audit

- **What:** grep every exported symbol's importers across `src/`; list findings in this file's evidence; remove only **truly unused private** items — exported-but-unused may be API surface: **report, don't remove** without a note. Include the `errorMessage` duplication check (`err instanceof Error ? … : String(err)` at library-panel.ts:85-87 vs app.ts:144,219 — and any others found).
- **Files:** read-only audit + minimal deletions.
- **Verified:** audit report recorded; `tsc` + suite green after any deletion.

#### C4 — folder-layout conformance

- **What:** `src/host/library/` + `src/host/persistence/` naming/structure vs [folder-layout.md](folder-layout.md) (a Phase-0 proposal, Status still "proposed"; `src/host/library/` is already a documented deviation — phase-04 evidence note (c)).
- **Files:** modify `plan/folder-layout.md`.
- **Decision:** update folder-layout.md's tree to match reality and mark it `Status: as-built (updated 2026-12-11)` — chosen over README-delta notes because the tree is the layout's single source of truth and README (E1) links to it.
- **Verified:** tree matches `find src -type d`.
  - **Evidence 2026-12-11:** done — commit `f380a2f`. Tree matches `find src -type d`; root map added; known debt recorded (god `graph.ts`, `library-store`/`library-storage` naming, dead barrels removed, empty `worker/`/`mcp/` placeholders).

#### C5 — graph.ts monolith split (added 2026-12-11, human request: "evitar monolitos")

- **What:** extract the pure module-level SVG-import block (`parseSvgToDocument` + transform-baking helpers, former lines 1266–1717) from `graph.ts` into `src/host/scene-graph/svg-import.ts`. Verified boundary: the class used only `parseSvgToDocument`; no test imported the internal helpers.
- **Verified:** commit `e8f9040` — `graph.ts` 1717 → 1264 lines, `svg-import.ts` 478; `tsc` 0, lint 0/0, 556/556 tests, fresh Chromium load with 0 console errors.

### D. Adjustments — Phase-4 defect fixes (tickets)

#### D1 — ticket 023: thumbnail not displayed

- `tickets/023-bug-miniatura-libreria.md`: investigate stored data URL vs `<img>` rendering — automated evidence says a non-empty `data:image/svg+xml…` URL persists, so the defect is likely a payload malformed for some content or an encoding edge (text/rotated/grouped elements).
- **Fix + regression test:** assert the decoded thumbnail payload parses via `DOMParser` for a representative document **including text/rotated/grouped elements**.
- **Human re-verifies** checklist cases 1–2 (`pendiente-pruebas/05-fase4-libreria.md`).

#### D2 — ticket 024: preset fidelity

- `tickets/024-bug-presets-nativos-fidelidad.md`: insert all 16 presets, compare each vs its grid thumbnail (`vs-lib-presets-grid`), fix mismatched entries in `src/shared/shape-presets.ts`.
- Extend `src/shared/shape-presets.test.ts` with whatever invariant catches the defect (e.g. content within visible bounds / expected element count).

#### D3 — parked tickets (mention only)

- **Ticket 025** (`025-mejora-actualizar-item-guardado.md`): backlog only — **do not implement**.
- **Ticket 026** (`026-mejora-seleccion-multiple-canvas.md`): OUT of this phase. Its root cause note is referenced only: `alignElements`/`distributeElements` on DocumentGraph (graph.ts:715,825) have **no UI callers** — **do NOT fix** here.

### E. Documentation alignment

- **E1 — Root `README.md`** (does not exist today; only `GENERAL.md`, 151 bytes, two pointer lines): what the project is (one paragraph), phase/spec pointer, how to run (`npm run dev`), test (`npm test`), typecheck (`npm run typecheck`), lint (`npm run lint`), `npx tsc -p scripts`, tickets workflow (`python3 tickets/listar_estados.py`), folder map, link to `plan/` + `specs/`.
  - [x] **Decision (human, 2026-12-11): keep BOTH with separate audiences** — `README.md` = for humans (what the product is, capabilities, commands, structure); `GENERAL.md` rewritten as the **agent guide** (structure, tools, practices). Done: README created; GENERAL.md now documents `npm run tickets` / `python3 scripts/tickets.py` and `./dump.sh` so agents actually use them (human request). **Note:** the human renamed `GENERAL.md` → `AGENTS.md` later the same day (convention for AI-agent context files); README link updated.
  - Note: the original E1 text pointed at `tickets/listar_estados.py` — superseded by B3 (`scripts/tickets.py`).
- **E2 — `plan/README.md`:** add the 4.5 row to the phases table **now, as part of planning** (done with this file): between rows 4 and 5 — `| 4.5 | Cleanup & Refactor | [phase-04-5-cleanup-refactor.md](phase-04-5-cleanup-refactor.md) | — (maintenance) |`.
- **E3 — [stack-addendum.md](stack-addendum.md) `Approval` section:** leave as historical record — **no retroactive edits** (note only; its "ESLint + Prettier" stack row is satisfied by A1/A2).

## Suggested task order

Order A → B → C → D → E, agents `general`, **each task ends with `tsc` + `vitest` green**; every C-task is its own commit; A2's format run (if approved) is an isolated commit.

| Order | Tasks | Agent | Verification |
|-------|-------|-------|--------------|
| 1 | A1 lint config → A4 typecheck script | general | `npm run lint` 0 errors; `npm run typecheck` = 0 |
| 2 | A2 prettier config (+ measurement) → A3 `scripts/tsconfig.json` | general | `prettier --check` count reported; `npx tsc -p scripts` = 0 |
| 3 | B1–B3 inventory + human checkboxes (no deletions without approval) | general + human | dispositions recorded in this file |
| 4 | C1 layout extraction → C2 download consolidation → C3 audit → C4 folder-layout as-built | general (one commit each) | `tsc` + full suite after each; Chromium smoke after C1 |
| 5 | D1 (ticket 023) → D2 (ticket 024) | general + human re-verify | regression tests green; checklist re-run |
| 6 | E1 root README → E3 notes | general | docs links resolve; E2 already done |
| 7 | Closure | general + human | full suite + Chromium smoke (Phase 4 recipe: `npm run dev` → localhost:5174, zero console errors, 100% localhost network) |

## Exit criteria

- [x] `npm run lint` passes with a committed config; `npm run typecheck` exists and passes (0 errors / 0 warnings; commits `ab2fb33`+)
- [x] tsconfig covers `scripts/` (`npx tsc -p scripts` documented in README)
- [x] `app.ts` layout extracted; full suite green; no DOM id/structure change (browser smoke evidence: DOM serializado byte-idéntico, 20617 bytes)
- [x] Download/slug helpers consolidated; dead-code audit report produced (commits `4102cc9`, `771e4ce`)
- [x] Ticket 023 fixed + regression test + human re-verified (checklist cases 1–2) — **done `cd84f5f`; human re-verified 2026-12-11: "Ahora en Documentos sí aparece la miniatura" → ticket closed**
- [x] Ticket 024 fixed + tests + all 16 presets visually validated — **done `dc3b0a6`, Chromium 16/16 = 0 discrepancies; human re-verified 2026-12-11: "las 16 formas se insertan bien" → ticket closed**
- [x] Artifact dispositions recorded (human checkboxes, B1–B3) — `pendiente-pruebas/` track-vs-ignore still open for the human
- [x] Root README exists; folder-layout marked as-built; `plan/README.md` has the 4.5 row (E2 was already done at planning time)
- [x] Prettier: config added, churn measured (53 files), format run approved by human and executed as isolated commit `ec738ed` — all green after
- [x] 573 tests green (baseline 556 + 17 new), `tsc` 0, zero new console errors, network 100% localhost
- [ ] Human acceptance recorded; this file's Status → done — **PENDING (human)**

## Relationship to phases

- **Entry:** Phase 4 accepted 2026-12-11 (checklist 05, M4 done).
- **Exit:** unblocks the UI redesign (T1–T6, still `proposed` — the human must pick Option A or B, ui-redesign.md:126-130) and Phase 5 (`ready for execution`, phase-05-work-breakdown.md:4).
- **No spec mapping, no milestone row:** this is the maintenance track — the M-table in [`specs/07-milestones.md`](../specs/07-milestones.md) is **untouched**.

## Risks

| Risk | Mitigation |
|------|------------|
| Prettier churn polluting history | measure first (`prettier --check`, baseline 76 files); isolated commit or defer to human decision |
| Layout extraction breaking canvas/preview sizing | browser smoke after C1; all ids/structure untouched; `app.ts` has no unit tests → browser carries the load |
| Over-scoping cleanup into drive-by fixes | Out-of-scope section + closed task list — no fixes beyond A–E; tickets 025/026 explicitly parked |
