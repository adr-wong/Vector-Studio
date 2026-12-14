# AI Development Log — Vector Studio

**Proyecto:** Vector Studio — editor de gráficos vectoriales (SVG) en el navegador,
TypeScript estricto + Vite, sin frameworks. **Fecha de este registro:** 2026-12-14
(última actualización; el registro arrancó el 2026-12-13).
**Alcance:** todo el desarrollo se ejecutó con flujos multiagente de IA (OpenCode)
dirigidos por un humano; este documento es la evidencia de ese flujo (entregable del
curso) y se apoya solo en fuentes verificables del repositorio.

---

## 1. Introducción

### 1.1 El proyecto y quién manda

Vector Studio se construyó de principio a fin con agentes de IA, pero **el humano es
el jefe/director del proyecto**: define el alcance (`specs/01-vision-and-scope.md`),
aprueba cada spec y cada fase, ejecuta (o delega) las pruebas manuales, decide qué
ticket se cierra y qué alcance cambia, y da el «sí» final de cada hito
(`specs/07-milestones.md`). Los agentes proponen, implementan, revisan y documentan;
**nunca marcan un hito ni cierran una fase sin el humano** — esa es la regla del
ciclo de vida en [`plan/README.md`](../plan/README.md) («Sequential gates»,
«Accept — human marks the phase done») y de la spec
[06 — AI Development Workflow](../specs/06-ai-development-workflow.md).

### 1.2 Herramientas

- **OpenCode** (TUI/CLI): orquestación de sesiones, subagentes con roles,
  delegación `task`, export de trazas (`opencode session export`) y conexión MCP.
- **Subagentes** definidos en `~/.config/opencode/agents/` (nivel de máquina):
  `orchestrator` (agente primario), `general`, `quick-edit`, `code-review`, `test`,
  `debug`, `refactor`, `documentation` (más `frontend`/`backend`/`explore`/`plan`
  disponibles en el runtime).
- **Skills de proyecto** en `.agents/skills/` + `skills-lock.json`: `vitest`,
  `typescript-advanced-types`, `mcp-builder` — instalados en el commit `66641c5`
  y documentados en la sección 7 de [`AGENTS.md`](../AGENTS.md).
- **Verificación:** Vitest (`npm test`), `tsc --noEmit`, ESLint, Prettier,
  Playwright/Chromium (smokes de navegador), CLI Python de tickets
  (`python3 scripts/tickets.py`).
- **Servidor MCP** propio (`npm run mcp`) — usado también por los agentes durante
  el desarrollo (dogfooding, spec 06) y en la demo de la Fase 7 (`demo/`).

### 1.3 Modelos LLM usados

Verificado en la base de datos local de OpenCode
(`~/.local/share/opencode/opencode.db`, tabla `session_v2`, sesiones cuyo
`directory` apunta al repo; instantánea del 2026-12-13 18:31 — el conteo crece
con cada sesión): **220 sesiones** (40 principales + 180 de subagente) usaron dos
familias de modelos:

| Modelo                                     | Proveedor  | Sesiones |
| ------------------------------------------ | ---------- | -------: |
| `mimo-v2.6-flash` / `mimo-v2.6-flash-free` | opencode   | 141 + 39 |
| `nvidia/nemotron-3.5-super-vl:free`        | openrouter |       19 |
| `nemotron-3.5-super-vl-free`               | opencode   |        6 |

(15 sesiones no registran modelo). La config global `~/.config/opencode/opencode.json`
declara además modelos vía OpenRouter (`baidu/cobuddy:free`,
`inclusionai/ring-2.6-1t:free`); el modelo concreto de cada sesión lo elige el
runtime de OpenCode.

---

## 2. Roles de agente

| Rol             | Responsabilidad                     | Evidencia concreta                      |
| --------------- | ----------------------------------- | --------------------------------------- |
| `orchestrator`  | Agente primario: delega y verifica  | `orchestrator_output.txt` (1626 líneas) |
| `general`       | Implementación cuando falta el rol  | Fallback en log `:833` y `:1018`        |
| `quick-edit`    | Edición mínima, sin desviaciones    | Fix `repeatCount` (log `:669`)          |
| `code-review`   | Gate de calidad del diff            | `plan/phase-02-reference-images.md:49`  |
| `test`          | Escribe y hace pasar los tests      | Re-delegado a `general` (log `:833`)    |
| `debug`         | Causa raíz + parche mínimo          | Fix B2 → commit `965d5be`               |
| `refactor`      | Refactor sin cambiar comportamiento | Fase 4.5: `1b5ea01`, `e8f9040`          |
| `documentation` | Specs, planes y README al día       | 41 commits `docs(...)`                  |

Detalle de la evidencia: el log maestro es
[`orchestrator_output.txt`](../orchestrator_output.txt) (una sección por
sesión/fase; cierres `501c4da`, `dfe1320`); el fallback a `general` en las Fases
3 y 4 quedó registrado en `:831-833` y `:1018`; `code-review` devolvió
`REQUEST CHANGES` en Fase 2 y la Fase 7 tuvo revisión de un 2.º agente
(`evidencias/phase-07/review.md`); `debug` reprodujo el bug B2 (`:1292`) y la
causa raíz H8 (`:439-468`); `refactor` ejecutó los refactors C1–C5
(`1b5ea01`, `4102cc9`, `771e4ce`, `e8f9040`) y `5565f21`; `documentation` cerró
fases (`2500bbd`, `b187101`, `aa22f30`). Además, en la instantánea anterior hay
**149 sesiones con `general`** y 18 cada una con `orchestrator` y `quick-edit`.

Los skills del proyecto (`vitest`, `typescript-advanced-types`, `mcp-builder`,
instalados en `66641c5`) se cargan en la sesión: la revisión de Fase 5 con
ellos (`09822a1`) añadió 16 tests y 9 type tests, y `mcp-builder` guió la
Fase 6.

---

## 3. Registro cronológico por fase

### Fase 0 — Foundation · M0 (2026-11-24 → 2026-12-06)

- **Agentes/actividades:** redacción asistida de las 10 specs y del plan de fases;
  higiene del repo; sistema de tickets (formato de 13 campos + CLI). El primer CLI
  en TypeScript fue «una mala decisión de delegación» y se rehízo en Python
  (`orchestrator_output.txt:4-6`).
- **Commits:** `b9b4283` (spec sheet + plan + gitignore, baseline M0),
  `50929c9` (directorio local de reportes).
- **Resultado:** M0 → **done** en `specs/07-milestones.md:84` y marker en
  `specs/06-ai-development-workflow.md:34` (cita `b9b4283`). _Observación:_ el
  archivo `plan/phase-00-foundation.md` conserva `Status: not started` (no se tocó
  para este registro).

### Fase 1 — Editor Core · M1 (2026-12-06 → 2026-12-07)

- **Agentes/actividades:** sesiones previas al primer commit cerraron el backlog
  inicial de bugs reportados por el humano: tickets 005, 013, 014, 006/015/016,
  017, 018, 019 y 020 (resize, canvas roto, path/polígono, selección, import SVG)
  — secciones 4–14 del log. Luego implementación del editor core contra spec 02.
- **Hallazgos/correcciones:** ticket 021 (una entrada de historial por gesto) —
  prueba humana **H8 falló** (suelta fuera del lienzo dejaba el gesto colgado) →
  causa raíz en `canvas.ts` (los safety listeners no reseteaban el estado) → fix
  (`endGesture()` completo + guard de `buttons` + stale guard) → re-test H8a-c PASS
  («todo bien»). Además: `npm run lint` era un fallo preexistente (no existía
  config de ESLint) → resuelto en Fase 4.5.
- **Commits:** `ddfad2b` (49 archivos, +17999/−13: todo el código por primera vez).
- **Resultado:** 208 tests verdes; aceptación humana H1–H8;
  `plan/phase-01-editor-core.md` → `done (2026-12-07)`; M1 → done.

### Fase 2 — Reference Images · M2 (2026-12-07)

- **Agentes/actividades:** implementación de import/transform/lock/hide/z-order de
  imágenes de referencia, exclusión de refs del preview y de los exports, tope de
  1 MB, aviso de cuota de autosave; tests derivados de la tabla de funciones.
- **Code review:** `REQUEST CHANGES` → hallazgo bloqueante (aviso de cuota de
  autosave) + nits 1–3 corregidos y re-verificados con 303 tests
  (`orchestrator_output.txt:568`; `plan/phase-02-reference-images.md:49`).
- **Commits:** `88ce6c0` (17 archivos, +2287/−103).
- **Resultado:** 303 tests; ticket 008 cerrado; sin auto-trace (grep limpio);
  aceptación H-M2a–h; la sugerencia del humano del panel de capas se difirió →
  retomada como ticket 022 y cerrada en 2026-12-13 (T-L1…T-L5). M2 → done.

### Fase 3 — Animations · M3 (2026-12-07 → 2026-12-08)

- **Agentes/actividades:** 3 agentes en paralelo por bloques (opacity end-to-end,
  5 tipos de animación, regla de combinación, muestra en navegador externo);
  preview con controles ▶/■/↺ y export SMIL nativo.
- **Hallazgos/correcciones:**
  - El **primer intento de la tarea 7 falló por límite de uso gratuito** antes de
    tocar archivos → baseline verificado intacto y re-delegado limpio
    (`orchestrator_output.txt:766`, `:893`).
  - Error `repeatCount: infinite → indefinite` **introducido en el prompt del
    orquestador**; el agente de preview lo detectó por la spec SMIL, el de export
    lo siguió literal → corregido con `quick-edit` (`:667-669`).
  - El subagente `test` no podía lanzarse («Agent test cannot run as a
    subagent») → re-delegado a `general` (`:831-833`).
- **Commits:** `7c9bd6b` (16 archivos, +3822/−17).
- **Resultado:** 391 tests; regla de combinación con 8 tests de orden; muestra
  validada en Chromium 9/9; aceptación humana rondas H-M3a–h y R2a–h; casos nunca
  probados 9/9 en `pendiente-pruebas/04` y decisión humana de **no** persistir el
  undo/redo (opción A, sin ticket). M3 → done.

### Fase 4 — Library & Shapes · M4 (2026-12-08 → 2026-12-11)

- **Agentes/actividades:** librería completa sobre IndexedDB (guardar/listar/
  buscar/renombrar/duplicar/borrar/abrir), 16 presets de formas,
  guardar-selección-como-forma, export/import con sufijos de conflicto; tareas A→F
  con verificación `tsc`+`vitest` tras cada una.
- **Code review:** **0 BLOCKER, 2 MAJOR + 6 MINOR + 3 NIT + 1 aliasing latent** —
  todo corregido y re-verificado (`plan/phase-04-library-shapes.md:53`,
  `orchestrator_output.txt:985`).
- **Testing:** validación en Chromium/Playwright (67+ aserciones, 155 peticiones
  100% `localhost`, 0 errores JS); **1 bug real encontrado en navegador**
  (`exportAll` sin status final) → fix + test + re-verificación.
- **Nota de proceso:** los subagentes `frontend` y `code-review` no estaban
  disponibles en la sesión → se usó `general` (`orchestrator_output.txt:1018`).
- **Commits:** `9ab128d` (implementación, 22 archivos +5327/−127), `9ef5fea`
  (cierre M4).
- **Resultado:** 556 tests; aceptación humana 16/18 (checklist 05) → 4 hallazgos
  se convirtieron en tickets 023–026; errata 15/18→16/18 corregida con
  `quick-edit` (`:1101-1102`). M4 → done (2026-12-11).

### Fase 4.5 — Cleanup & Refactor (2026-12-11)

- **Agentes/actividades:** mantenimiento entre fases, un commit por tarea de
  comportamiento preservado:
  - **Tooling** `ab2fb33`: arregló ESLint (no existía config = lint rojo
    preexistente) y el typecheck, y dejó **un solo CLI de tickets**
    (`scripts/tickets.ts` y `tickets/listar_estados.py` borrados); `ec738ed`
    aplicó Prettier una vez (churn medido: 53 archivos).
  - **Refactors** `1b5ea01` (shell de `app.ts` → `layout.ts`), `4102cc9`
    (helpers de download → `download.ts`), `771e4ce` (código muerto +
    `errorMessage` consolidado), `f380a2f` (folder-layout as-built), `e8f9040`
    (bloque SVG-import extraído del monolito `graph.ts`).
  - **Fixes** `cd84f5f` (ticket 023: `<line>` emitía `fill` duplicado y rompía la
    miniatura) y `dc3b0a6` (ticket 024: fidelidad de los 16 presets).
  - **Docs** `39ed3bb` (README para humanos + guía de agentes) y `00a3ea4`
    (rename `GENERAL.md` → `AGENTS.md`).
- **Commits:** `1d1858e` (plan), `ab2fb33`, `ec738ed`, `1b5ea01`, `4102cc9`,
  `771e4ce`, `f380a2f`, `e8f9040`, `cd84f5f`, `dc3b0a6`, `39ed3bb`, `00a3ea4`,
  `2500bbd` (cierre).
- **Resultado:** aceptación humana «considero esta fase terminada» (2026-12-11);
  556 tests intactos; `plan/phase-04-5-cleanup-refactor.md` → done.

### Fase 4.6 — Multi-Selection & Align/Distribute UI (2026-12-11 → 2026-12-12)

- **Agentes/actividades:** selección múltiple (modifier-click, indicadores,
  delete/duplicate N, marquee) + UI de align/distribute; plan `a6fb600`.
- **Hallazgos/correcciones:** la auditoría A4 encontró que delete/duplicate solo
  actuaba en el primario → corregido con 1 undo (`d44a6bb`); fix real en
  `alignElements` (anclaba todo en left/top → `right`/`center` mal con tamaños
  desiguales) con test de regresión (`bdfe732`).
- **Commits:** `d44a6bb`, `f842bff` (marquee), `0699ea3` (union bounds + undo),
  `bdfe732` (UI Organizar), `bd4e19b` (evidencia), `b187101` (cierre).
- **Resultado:** 602 tests (+29 sobre baseline 573); smoke Chromium; aceptación
  humana (re-test A8 PASS + align/distribute manual 8/8) → ticket 026 cerrado,
  nuevo ticket 029; `plan/phase-04-6-selection.md` → done (2026-12-12).

### Fase 5 — Export Formats · M5 (2026-12-09 → 2026-12-12)

- **Agentes/actividades:** planes sin código (`ea13ac4`), luego T1–T7:
  `3b1d3f4` (opciones `includeAnimations`/`background`, salida por defecto
  byte-idéntica), `9c068b3` (raster PNG/WebP/JPEG con guard 16384), `4b3caff`
  (escritor PDF vectorial hand-rolled, 0 dependencias nuevas), `52e4a43`
  (diálogo multi-formato + matriz de errores), `b4c75e5` (suite Playwright de 9
  recetas), `cd04cf1` (cierre documental).
- **Revisión con skills del proyecto** (petición humana): `09822a1` aplicó
  `typescript-advanced-types` (exhaustividad `never`, `readonly`, `satisfies`,
  +9 type tests) y `vitest` (+16 tests) → 718 tests/26 archivos; instalación de
  los 3 skills en `66641c5` y norma de procesos en `2afcf7a`.
- **Hallazgos:** `tsconfig.json` excluye `*.test.ts` del `tsc --noEmit` →
  destapados 7 errores de tipos latentes en tests antiguos (documentado, no
  habilitado); bug B2 (el botón directo Export SVG no detectaba documento vacío)
  → repro en Chromium (`orchestrator_output.txt:1292`) → fix `965d5be` → re-test
  humano PASS («Ahora si»).
- **Commits:** los anteriores + `b2ead08`, `965d5be`, `7ff6393`, `dfe1320`.
- **Resultado:** aceptación humana 2026-12-12 (checklist 07: A1–A6, B1; A5 impresión
  PDF aceptado → marker de spec 09), exit 10/10, spec-09 6/6, M5 → done.

### Entre Fases 5 y 6 — Mejoras aprobadas por el humano (2026-12-11 → 2026-12-13)

Trabajo de backlog sin romper las gates, todo con plan aprobado antes de ejecutar:

- **Rediseño de UI (Opción A)** — `0178ca9` (T1–T6): pestañas Canvas|Preview, dock
  con pestañas, responsive; 0 ids DOM eliminados (102→117 aditivos), 720/720 tests;
  checklist `pendiente-pruebas/06`.
- **Capa visual T-V1…T-V8** — tickets 030–037 cerrados: `ea726c3` (plan) +
  `0adfbaa`, `4070688`, `f0a2f9c`, `b50f778`, `aa02d15`, `47a6a51`, `264d71e`,
  `57e803b` + `f53d338` (evidencia). Specs estrictas
  (`plan/ui-visual-tasks-spec.md`) con 8 decisiones humanas resueltas antes de
  ejecutar.
- **Animaciones «ida y vuelta» (Opción B, ticket 043)** — `e5c8e26`, `0d261b7`,
  `7cde386`, `d87a734`, `78949a5`, `e3fd31a`; 781/781 tests; smokes E2E 28/28.
- **Formas T-S1…T-S5 (tickets 044/045/046)** — `dceea44` (extremos de línea +
  snap 45°), `4c4d601`, `2b46457` (dibujo click-click), `ac57bac` (teclado con
  guarda de inputs), `e41663e` (path por clics M/L/Z) + `5894772`/`2731152`;
  843/843 tests. Decisión humana: curvas/nodos/pen quedan para v1.1/2.0 post-9.
- **Capas y nombres T-L1…T-L5 (tickets 022 y 048)** — `b9f29cd`, `7e12cb6`,
  `41fc170` (nombre opcional en el modelo), `c844150` (pestaña Layers primera),
  `68f58c2` (z-order ▲/▼), `6ed8d22` (renombrado inline) + `3b1b4d9`, `646434e`;
  904/904 tests, E2E 44/44. Estas APIs (`setElementName`, `moveElementZ`) son las
  que consume la Fase 6.
- **Ticket 025** (sobrescribir documento guardado) — `0d2752c`.

### Fase 6 — MCP Server · M6 (2026-12-13)

- **Agentes/actividades:** desglose T1–T9 (`13a9b32`), contrato
  [`docs/mcp-api.md`](mcp-api.md) (`fee3005`), SDK MCP v2 + zod + resvg + sharp
  (`a0c21b8`, `a6cad69`), grupos de tools con tests de paridad (`14ea0d8`,
  `cfddecf`), smoke stdio (`f5de00d`), formato (`e58c2d8`).
- **Hallazgos/correcciones:** fix de envelope inválido vs fallo de escritura en
  librería (`debeb01`); extracción de `isCssColor` a `shared/color.ts`
  (`5565f21`, segunda copia del patrón); 7 desviaciones documentadas (espejo de
  archivo en vez de storage del navegador, resvg+sharp en Node, shim jsdom para
  `svg-import.ts`, `vs_element_scale` reproduce la limitación del host, etc.).
- **Commits:** los anteriores + `9ceb2b3` (README del servidor), `501c4da`
  (cierre M6), `e3cc5ae` (confirmación del dueño).
- **Resultado:** **82 tools en 8 grupos**, paridad UI↔MCP verificada caso a caso,
  `npm run mcp:smoke` 15/15, **1049 tests/43 archivos** (baseline 909/31),
  gates 0/0. El dueño eximió la prueba manual («Esta no creo que requiera pruebas
  humanas») y confirmó el cierre. M6 → done.

### Fase 7 — Agent End-to-End Demo · M7 (2026-12-13)

- **Agentes/actividades:** [`demo/BRIEF.md`](../demo/BRIEF.md) define 4 escenarios
  con prompts listos; agente de OpenCode `vector-studio-demo` (permisos deny de
  `shell`/`edit` con excepciones del navegador y `output/`) corrió **solo con tools
  MCP, sin UI**: `demo/AGENTS.md`, `demo/opencode.json`, wiring en `255164d`.
- **Resultados:** vivo **4/4 PASS** (S1–S4, 9/9 cada uno, 45 llamadas `vs_*`,
  7 trazas de sesión); `npm run phase07:demo` → GLOBAL PASS;
  `npm run phase07:compare` → GLOBAL idéntico UI↔MCP (3+4+5+6 = 18
  comprobaciones, píxeles con tolerancia 0, PDF byte a byte); **0 tool gaps** →
  la Fase 6 no se reabre.
- **Reintentos y correcciones:** S2 necesitó **3 intentos** (prompt corregido con
  `vs_document_get` explícito) → 9/9; S4 **falló por un informe truncado a ~1 MB**
  de base64 → prompt de reporte compacto → PASS; el primer run del harness falló
  por un bug de regex SMIL **del propio script** (documentado y corregido);
  revisión de un 2.º agente («accept with caveats») → todas las salvedades
  resueltas (`evidencias/phase-07/review.md`).
- **Commits:** `255164d`, `3e5a85e` (deliverables a personas y agentes),
  `1092f30` (abrir SVGs en Brave/Chrome), `aa22f30` (cierre M7).
- **Resultado:** aceptación humana «Si ya podemos cerrar» (2026-12-13); M7 → done.

### Fase 8 — WASM Vector Module (opcional) · M8 — **no empezada**

`plan/phase-08-wasm-module.md`: `not started · Optional`; M8 sigue `not started`
en `specs/07-milestones.md:92`. Nunca bloquea las fases 7 ni 9.

### Fase 9 — Hardening & Release Readiness · M9 — **done** (2026-12-13)

- **Criterios de éxito 7/7 demostrados** — C3 (trazado manual con polígonos)
  aceptado por el humano 2026-12-13; registro en
  `evidencias/phase-09/success-criteria-record.md` y verificación máquina con
  `scripts/phase09-success-criteria.ts` → `verification.json` (43/43 checks).
- **Regresión completa verde** al cierre (lint 0/0, typecheck 0, 43 archivos);
  performance sanity **WAIVED** porque la Fase 8 (WASM, opcional) no se ejecutó.
- **Documentation sweep + auditoría de alcance:** 6 marcadores `[ ]`→`[x]` con
  evidencia y 3 más al cierre (`specs/01`, `specs/06`); auditoría **SIN
  violaciones** (auto-trace sigue tentative, spec 10).
- **Hallazgo nuevo del ciclo:** ticket 049 — el export SVG omitía
  `fill`/`stroke`/`opacity` en los elementos `<text>` → fix `3cb0b7b` + test de
  regresión en `export.test.ts`, cerrado el mismo día.
- **Commits de cierre:** `335ac6c` (script de criterios), `55cc888` (cierre de
  fase), `213a79a` (muestras SVG usadas como evidencia del repro); paquete de
  evidencia en `evidencias/phase-09/`.
- **Resultado:** aceptación y sign-off humano 2026-12-13 →
  `plan/phase-09-hardening-release.md` → `done (2026-12-13)`; M9 → **done** en
  `specs/07-milestones.md` (el hallazgo queda como ticket 049).
- **Post-cierre (2026-12-13 → 2026-12-14):** T027 (`1eb1b4e`, escala 1x–4x) y
  T029 (`031ccc1`, ámbito de Distribuir) cerrados; **T051 (issue #52) cerrado
  ayer** — iconos del popover Align intercambiados (3 pares) y huella óptica
  estándar 20×20 en los 9 iconos → commit `dd2f5e2`; T050 creado (issue #51,
  post-entrega) y cerrado el 2026-12-14 (ver entrada siguiente). Estado
  verificado el 2026-12-14: **53 tickets (50 cerrados / 3 abiertos)** y
  **1264 tests**.

### Post-cierre — T050 completo y backlog T050–T053 (2026-12-14)

- **T050 · Edición avanzada de path — CERRADO/COMPLETADO (2026-12-14), 11
  commits:** `26b30bf` (A1 modelo de nodos + serializador `d`), `64a1304` (A2
  ops puras de nodo/segmento), `0f5662f` (B1 handles + hit-test), `71a2f16`
  (B2 arrastre con 1 undo), `3513b24` (B3 Delete/Escape), `c4d5c0c` (C1 curvas
  estilo Figma), `a84d379` (C3 polilínea abierta con Shift+Enter), `a56ca9e`
  (D1a menú contextual de clic derecho), `2692d64` (D1b 7 atajos), `55f7374`
  (D2 4 plantillas de path) y `6634fcd` (marker spec 02). Evidencia: checklist
  `FIXES_PENDIENTES.txt`, `src/shared/geometry/path-model.ts`, `path-ops.ts`,
  `src/host/ui/path-context-menu.ts`, smoke Playwright **79/79** en
  `/tmp/opencode/t050-smoke/` (0 errores JS, red 100% localhost) y gates tsc 0
  / lint 0/0 / **1264 tests**. Antes figuraba como «post-entrega».
- **Enmienda de alcance de T050 (`d06e25c`) — aprobada por el humano el
  2026-12-14:** spec 01 acota el out-of-scope («path node editing» queda en
  alcance) y spec 02 añade 5 filas nuevas a la feature table + marker `[x]`;
  el registro se hizo en los propios specs.
- **T052 · Los grupos no propagan transformaciones a los hijos — ABIERTO, fix
  parcial (`1227a17`):** «grupos propagan transformaciones a los hijos»
  aplicado, pero el ticket sigue abierto (3 defectos; el markup inválido
  `<group>` puede quedar pendiente) — sin inventar estado.
- **T053 · Manual de uso faltante — ABIERTO** (nuevo; tarea, prioridad media).

---

## 4. Ciclo completo de desarrollo cubierto

Cada etapa del ciclo del curso tiene evidencia real en el repo:

| Etapa del ciclo | Evidencia en el repo (ruta)                                             |
| --------------- | ----------------------------------------------------------------------- |
| Idea            | `specs/01-vision-and-scope.md` (visión, personas, alcance)              |
| Descubrimiento  | `knowledge/` (solo lectura), `dump.sh` (`AGENTS.md` §2)                 |
| Requerimientos  | `specs/01`…`specs/10` + `specs/README.md` (10 documentos)               |
| Backlog         | `tickets/*.md` (53) + `scripts/tickets.py` + `tickets/README.md`        |
| UX/UI           | `plan/ui-redesign.md`, `ui-visual-layer.md`, `ui-visual-tasks-spec.md`  |
| Arquitectura    | `plan/stack-addendum.md`, `document-model.md`, `folder-layout.md`       |
| Desarrollo      | 50 commits `feat(...)`; árbol `src/host`, `src/shared`, `src/mcp`       |
| Code review     | `plan/phase-02-reference-images.md:49`, `phase-04-library-shapes.md:53` |
| Testing         | `npm test`, `plan/phase-05-verification.md`, `scripts/mcp-smoke.ts`     |
| Deployment      | `npm run build` → `dist/`; MCP vía `npm run mcp`; repo sin remote       |
| Feedback        | Checklists de `pendiente-pruebas/` y `plan/pendiente-humano.md`         |
| Mejoras         | Tickets abiertos 047/052/053; `plan/animation-improvements.md`          |

Notas: en Code review vive además `evidencias/phase-07/review.md`; en Testing
también `scripts/phase5-export-validation.ts`, `scripts/phase07-demo.ts`,
`src/mcp/inventory.test.ts` y los checklists de `pendiente-pruebas/`; en UX/UI
`pendiente-pruebas/06` y `08` con los tickets 001 y 030–037; en Descubrimiento
`plan/ui-visual-layer.md` (dump + screenshots); en Feedback los tickets
027/028/029; en Mejoras `plan/shape-editing-improvements.md`, el ticket 046
(roadmap v1.1/2.0) y `specs/10-auto-trace-tentative.md` (activación diferida).

---

## 5. Métricas verificadas con comandos reales

Todas ejecutadas el 2026-12-14 sobre el repo:

| Métrica         | Comando y resultado                                                        |
| --------------- | -------------------------------------------------------------------------- |
| Commits totales | `git rev-list --count HEAD` → **124**                                      |
| Rango de fechas | `git log --date=short` → 2026-11-24 … 2026-12-14                           |
| Prefijos        | feat 50 · docs 41 · fix 9 · refactor 5 · test 4 · chore 4 · resto 11       |
| Tests           | `npm test` → **1264 / 48** todos verdes                                    |
| Typecheck       | `npm run typecheck` → 0 errores                                            |
| Lint            | `npm run lint` → 0 errores / 0 avisos                                      |
| Typecheck MCP   | `npx tsc -p tsconfig.mcp.json` → 0                                         |
| Specs           | `ls specs/` → **10** (01–10) + README; markers 46/60                       |
| Tickets         | `python3 scripts/tickets.py list` → **53 total: 50 cerrados / 3 abiertos** |
| Issues (GitHub) | `gh issue list -R adr-wong/Vector-Studio --state all` → **50 C / 3 O**     |
| Fases cerradas  | `grep 'Status' plan/phase-*.md` → **10 done** (1–7 + 4.5 + 4.6 + 9)        |
| Hitos           | `specs/07-milestones.md` → **M0–M7 y M9 done**; M8 not started             |
| Tools MCP       | `grep -c '^\| \`vs_' docs/mcp-api.md` → **82 / 8 grupos**                  |
| Smoke MCP       | `npm run mcp:smoke` → **15/15** (tools/list = contrato)                    |
| Paridad demo    | `npm run phase07:compare` → GLOBAL idéntico (18 checks)                    |
| Sesiones IA     | OpenCode `session_v2` → **220** (40 + 180 sub)                             |

Notas: los prefijos suman 105 `feat`/`docs`/`refactor`/`fix` + 8 de
`test`/`chore` + 3 de `style`/`build` y 8 commits sin prefijo convencional (124
en total); los markers 46/60 son el conteo al cierre de la Fase 9; en las 220
sesiones, `general` aparece 149 veces y `orchestrator`/`quick-edit` 18 cada uno.
El enunciado original del entregable indicaba 44 cerrados / 4 abiertos: el
conteo real verificado hoy es **50 / 3 de 53** (los tickets son locales y
gitignored; cambian con el flujo).

---

## 6. Lecciones aprendidas / fallos y recuperaciones

1. **CLI de tickets en el lenguaje equivocado.** El primer entregable en
   TypeScript fue «una mala decisión de delegación sin justificación técnica» →
   se rehízo completo en Python (`orchestrator_output.txt:4-6`) y en Fase 4.5 se
   eliminó la triple herramienta para dejar **una sola** fuente de verdad.
2. **Límites de uso gratuito.** Un intento de implementación (Fase 3, tarea 7)
   falló por cuota **antes de tocar archivos** → se verificó el baseline intacto y
   se re-delegó limpio. Los reintentos nunca dejan trabajo a medias.
3. **Errores en los prompts del orquestador.** El dominio SMIL `infinite` en el
   prompt hizo que un agente emitiera mal el `repeatCount`; el agente de preview lo
   detectó por spec → fix con `quick-edit` (lección: el modelo no corrige al jefe
   por sí solo, hace falta el gate de revisión).
4. **Code review con hallazgos reales.** Fase 2: `REQUEST CHANGES` con hallazgo
   bloqueante corregido. Fase 4: 0 BLOCKER pero 2 MAJOR + 6 MINOR + 3 NIT + 1
   aliasing, **todos** corregidos y re-verificados. Fase 7: 2.º agente con veredicto
   «accept with caveats» → salvedades cerradas una a una.
5. **Subagentes no disponibles.** `test`/`documentation` no podían lanzarse como
   subagente y `frontend`/`code-review` faltaban en sesiones de Fase 3/4 → el
   flujo degradó a `general` sin parar la fase (documentado, no ocultado).
6. **Reintentos de la demo (Fase 7).** S2: 3 intentos hasta que el prompt quedó
   explícito (preservando `s2-run.prev*.md`); S4: informe truncado a ~1 MB por
   base64 → prompt de reporte compacto; harness: bug de regex SMIL propio →
   corregido. **Los fallos se conservan como evidencia**, no se borran.
7. **Bugs heredados sin cobertura.** El botón directo _Export SVG_ nunca tuvo la
   guarda de documento vacío que sí tenía el diálogo → repro en Chromium, fix
   `965d5be` + receta de regresión. Re-test humano posterior PASS.
8. **Pruebas humanas como gate real.** H8 falló en la primera pasada (suelta
   fuera del lienzo) → causa raíz → fix → re-test PASS. Sin ese checklist el bug
   habría quedado en producción.
9. **Herramientas de navegador frágiles.** Falsas alarmas de regresión por ventana
   Playwright obsoleta (`orchestrator_output.txt:1511`), dev server ocupado en 5173
   → validación por chunks en 5174, diálogos nativos con stub → lecciones de
   estabilización de smokes.
10. **Skills como revisor de calidad.** La revisión de Fase 5 con `vitest` y
    `typescript-advanced-types` sumó 16 tests y 9 type tests y destapó 7 errores
    de tipos latentes en tests (excluidos del `tsc`) → deuda documentada en vez de
    silenciada.
11. **Deuda declarada, no escondida.** Helpers SMIL duplicados preview/export,
    `jpegDataUrl` duplicado en 2 test files y la limitación `vs_element_scale`
    quedaron anotados en planes y tickets (p. ej. ticket 046) para el roadmap
    post-Fase 9.
12. **Proceso de specs estrictas.** En la capa visual, «specs sin libertad de
    diseño resolvieron el cuello de botella de decisiones» y marcar decisiones
    pendientes en la spec evitó que el agente decidiera solo
    (`orchestrator_output.txt`, sesión de capa visual).
13. **Higiene de entorno.** Se añadió la norma de cerrar dev servers huérfanos y
    los propios al terminar (`2afcf7a`) — entregas siempre con working tree limpio.

---

## 7. Evidencia y trazabilidad

| Qué demuestra                  | Dónde vive                                                     |
| ------------------------------ | -------------------------------------------------------------- |
| Log del orquestador            | `orchestrator_output.txt` (1626 líneas, solo lectura)          |
| Estado y verificación de fases | `plan/phase-*.md` (`Status` + `Verification evidence`)         |
| Ciclo de vida y reglas         | `plan/README.md` (gates y aceptación)                          |
| Contrato del flujo AI          | `specs/06-ai-development-workflow.md`                          |
| Hitos M0–M9                    | `specs/07-milestones.md` (evidencia por hito)                  |
| Especificaciones               | `specs/01`…`specs/10` + `specs/README.md`                      |
| Backlog de tickets             | `tickets/*.md` + `python3 scripts/tickets.py list`             |
| Prueba humana                  | `pendiente-pruebas/01`…`08` + `plan/pendiente-humano.md`       |
| Contrato de las 82 tools       | `docs/mcp-api.md` + `src/mcp/inventory.test.ts`                |
| Demo de agente                 | `demo/BRIEF.md`, `demo/AGENTS.md`, `demo/opencode.json`        |
| Evidencia de la Fase 7         | `evidencias/phase-07/` (transcripts, SVGs, review)             |
| Evidencia de la Fase 9         | `evidencias/phase-09/` + `scripts/phase09-success-criteria.ts` |
| Guía de roles y skills         | `AGENTS.md` (secciones 3, 5, 7)                                |
| Skills instalados              | `.agents/skills/` + `skills-lock.json`                         |
| Sesiones y modelos             | BD de OpenCode: tabla `session_v2`                             |
| Commits por fase               | `git log --format='%h\|%ad\|%s' --date=short`                  |
| Evidencia de T050 (path)       | `FIXES_PENDIENTES.txt` + smoke `/tmp/opencode/t050-smoke/`     |

Detalle de la Fase 9: `evidencias/phase-09/success-criteria-record.md` (registro
de los 7 criterios de éxito), `evidencias/phase-09/evidence-package.md` (índice
del ciclo de vida, spec 06) y `scripts/phase09-success-criteria.ts` (verificación
máquina → `verification.json`, 43/43 checks PASS).

**Regla de este registro:** es un entregable de solo creación
(`docs/ai-development-log.md`); ninguna otra fuente fue modificada para
producirlo, y toda cifra citada salió de un comando o un archivo del repo.
