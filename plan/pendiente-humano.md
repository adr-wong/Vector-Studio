# Pendiente del humano — verificaciones manuales al volver

**Propósito:** lista de verificaciones que SOLO el humano puede ejecutar/aceptar.
El orquestador lee `plan/*.md` al inicio de cada sesión → este archivo se revisa
automáticamente. **No marcar nada de aquí sin el humano presente.**

**Última actualización:** 2026-12-13 (cierre de Fase 6)

**Acuerdo operativo 2026-12-11:** el humano está ausente; las pruebas de
Playwright (smoke Chromium) ejecutadas por el orquestador se dan por
**fiables de forma provisional** hasta su regreso. La aceptación formal
sigue pendiente.

---

## 0. Fase 6 (MCP Server) — SIN verificación manual pendiente

El dueño eximió las pruebas manuales de esta fase (2026-12-13: "Esta no creo
que requiera pruebas humanas") y confirmó su cierre el mismo día. Todo lo
verificable se cubrió por automatización: 1049 tests (paridad UI vs MCP por
grupo, rutas de error sin corrupción), gates en verde y `npm run mcp:smoke`
(82 tools por stdio + persistencia). Evidencia en
`plan/phase-06-mcp-server.md` § Verification evidence.

- [x] Nada manual pendiente para la Fase 6.

Si aun así quieres tocarlo tú: `cd demo && opencode` abre el agente de
demostración conectado al MCP (ver `demo/README.md`).

---

## 1. Fase 4.6 (implementada, gates verdes — falta aceptación)

Pruebas/acciones que el humano debe ejecutar al volver, en este orden:

- [x] **Caso A8 del checklist** (`pendiente-pruebas/05-fase4-libreria.md:178`)
      — VERIFICADO 2026-12-12 por el humano en el checklist 05
      (caso 8, `pendiente-pruebas/05-fase4-libreria.md`): "NUEVO: Ahora
      sí funciona como dicta la prueba" — selección múltiple operativa;
      caso A8 SUPERADO. Estaba bloqueado por el ticket 026; ya está
      desbloqueado:
      1. Seleccionar **2+ elementos** en el canvas (shift-click, ctrl-click
         o marquee arrastrando sobre espacio vacío).
      2. Verificar que **ambos** tienen contorno y que el primario (último
         click) se distingue.
      3. "Save to library" con la selección múltiple → el Shape guarda la
         **unión** de los bounds → insertarlo desde la librería → geometría
         correcta.
      4. Botón "Delete" / "Duplicate" con N seleccionados → operan sobre
         TODOS, un solo Ctrl+Z deshace la operación completa.
- [ ] **Validar los 16 presets** (observación del caso 7 del checklist 05,
      2026-12-12) — ticket 028.
- [x] **Align / distribute manual** (spec 02, fila "Align / distribute"):
      con ≥2 seleccionados → sección "Organizar" habilitada; probar los 6
      modos de alinear + 2 de distribuir; **un solo Ctrl+Z** por acción.
      (Los 8 botones están en una ubicación **temporal** del tool-panel —
      el rediseño de UI los reubicará.)
      NOTA 2026-12-12: **8/8 botones PASS** — "Los botones de alinear y
      distribuir funcionan", cada acción con un solo Ctrl+Z.
- [x] Revisar la evidencia: commits `d44a6bb`, `f842bff`, `0699ea3`,
      `bdfe732`, `bd4e19b` + sección Evidence de
      [phase-04-6-selection.md](phase-04-6-selection.md) + screenshot
      `/tmp/opencode/fase46-multiselect.png`.
      NOTA 2026-12-12: aceptado junto con el cierre, a petición del humano.
- [x] **Cerrar el ticket 026** (`python3 scripts/tickets.py`) con
      `resolucion` / `causa_raiz` / `verificacion`. (2026-12-12)
- [x] Marcar **exit criteria** de `phase-04-6-selection.md` y
      `Status → done`. (2026-12-12)
- [x] **Fase 4.6 CERRADA (2026-12-12)** — Status done, 7/7 exit criteria, ticket 026 cerrado; sugerencia → ticket 029.

## 2. Pendientes de sesiones anteriores

- [x] Aprobar **`plan/ui-redesign.md`** (status: `proposed`) y elegir opción
      A/B — pendiente desde Fase 4.5. — APROBADO 2026-12-12, Opción A seleccionada (marcas del humano en el propio archivo).
- [x] Cuando el rediseño se apruebe: añadir nota en `ui-redesign.md` de que
      debe **reubicar los controles "Organizar"** (exigido por la Fase 4.6). — nota añadida 2026-12-12.
- [ ] Ticket **025** (actualizar ítem guardado) — aparcado en backlog.

## 3. Estado de la Fase 4.6 para la sesión siguiente

- Implementación **completa** (5/5 work items, 4 commits + evidencia).
- Gates: lint 0/0 · `tsc` 0 · 602 tests / 22 archivos (baseline 573/21).
- Smoke Chromium OK (0 errores JS; el 404 de `/favicon.ico` es
  preexistente y ajeno — `public/` está documentado vacío).
- **Fase 5 no está bloqueada** por la Fase 4.6 (su propio plan lo dice:
  "does NOT block Phase 5"); su entry criteria es "Phase 4 accepted",
  que ya se cumplió.

## 4. Fase 5 (implementada, gates verdes — falta aceptación)

**Fecha:** 2026-12-11 — T1–T7 completos (commits `3b1d3f4`, `9c068b3`,
`4b3caff`, `52e4a43`, `b4c75e5`), gates en verde (695 tests / 25 archivos,
`tsc` 0, lint 0/0, `package.json` intacto) y validación Chromium **9/9
recetas PASS**. Queda SOLO la aceptación humana:

- [x] Ejecutar el checklist `pendiente-pruebas/07-fase5-export.md`
      (casos A1–A6 y B1–B2), **empezando por A5** (impresión del PDF =
      marker humano de spec 09).
- [x] Si A5 pasa: tick del marker
      `Vector PDF exports print without pixelation (paths verified as vectors)`
      en `specs/09-export-formats.md`.
- [x] Si todo pasa: exit criterion humano `[x]` en
      `plan/phase-05-export-formats.md` y fila **M5 → `done`** en
      `specs/07-milestones.md`.
- [x] **Re-test del caso B2** del checklist 07 (2026-12-12): el humano reportó que la
      exportación con documento vacío descargaba igual (causa raíz: botón directo
      `Export SVG` sin guarda — fix `965d5be`, mensaje + 0 descargas). Repetir las 4
      sub-filas de B2 con el botón directo Y el diálogo → si pasa, marcar B2 `[x]`.
      (2026-12-12, "Ahora sí" — B2 `[x]`.)
- [ ] **Decisión (menor):** un documento con SOLO elementos ocultos (`visible:false`) se
      cuenta como "vacío" (regla existente del diálogo; el botón directo ahora la
      aplica igual). ¿Mensaje "documento vacío" o mensaje distinto para "solo
      elementos ocultos"? Actual: cuenta como vacío.
- [x] **Fase 5 CERRADA (2026-12-12)** — T8 ejecutado; ver plan/phase-05-export-formats.md y specs/07-milestones.md (M5 done).

Evidencia automática revisable: sección `## Verification evidence` de
[phase-05-export-formats.md](phase-05-export-formats.md) + `/tmp/opencode/fase5/`
(`report.md` + 21 archivos). Las secciones 1–3 de arriba siguen pendientes
tal cual.
