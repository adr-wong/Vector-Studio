# Pendiente del humano — verificaciones manuales al volver

**Propósito:** lista de verificaciones que SOLO el humano puede ejecutar/aceptar.
El orquestador lee `plan/*.md` al inicio de cada sesión → este archivo se revisa
automáticamente. **No marcar nada de aquí sin el humano presente.**

**Última actualización:** 2026-12-11 (sesión Fase 5)

**Acuerdo operativo 2026-12-11:** el humano está ausente; las pruebas de
Playwright (smoke Chromium) ejecutadas por el orquestador se dan por
**fiables de forma provisional** hasta su regreso. La aceptación formal
sigue pendiente.

---

## 1. Fase 4.6 (implementada, gates verdes — falta aceptación)

Pruebas/acciones que el humano debe ejecutar al volver, en este orden:

- [ ] **Caso A8 del checklist** (`pendiente-pruebas/05-fase4-libreria.md:177`)
      — estaba bloqueado por el ticket 026; ya está desbloqueado:
      1. Seleccionar **2+ elementos** en el canvas (shift-click, ctrl-click
         o marquee arrastrando sobre espacio vacío).
      2. Verificar que **ambos** tienen contorno y que el primario (último
         click) se distingue.
      3. "Save to library" con la selección múltiple → el Shape guarda la
         **unión** de los bounds → insertarlo desde la librería → geometría
         correcta.
      4. Botón "Delete" / "Duplicate" con N seleccionados → operan sobre
         TODOS, un solo Ctrl+Z deshace la operación completa.
- [ ] **Align / distribute manual** (spec 02, fila "Align / distribute"):
      con ≥2 seleccionados → sección "Organizar" habilitada; probar los 6
      modos de alinear + 2 de distribuir; **un solo Ctrl+Z** por acción.
      (Los 8 botones están en una ubicación **temporal** del tool-panel —
      el rediseño de UI los reubicará.)
- [ ] Revisar la evidencia: commits `d44a6bb`, `f842bff`, `0699ea3`,
      `bdfe732`, `bd4e19b` + sección Evidence de
      [phase-04-6-selection.md](phase-04-6-selection.md) + screenshot
      `/tmp/opencode/fase46-multiselect.png`.
- [ ] **Cerrar el ticket 026** (`python3 scripts/tickets.py`) con
      `resolucion` / `causa_raiz` / `verificacion`.
- [ ] Marcar **exit criteria** de `phase-04-6-selection.md` y
      `Status → done`.

## 2. Pendientes de sesiones anteriores

- [ ] Aprobar **`plan/ui-redesign.md`** (status: `proposed`) y elegir opción
      A/B — pendiente desde Fase 4.5.
- [ ] Cuando el rediseño se apruebe: añadir nota en `ui-redesign.md` de que
      debe **reubicar los controles "Organizar"** (exigido por la Fase 4.6).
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

- [ ] Ejecutar el checklist `pendiente-pruebas/07-fase5-export.md`
      (casos A1–A6 y B1–B2), **empezando por A5** (impresión del PDF =
      marker humano de spec 09).
- [ ] Si A5 pasa: tick del marker
      `Vector PDF exports print without pixelation (paths verified as vectors)`
      en `specs/09-export-formats.md`.
- [ ] Si todo pasa: exit criterion humano `[x]` en
      `plan/phase-05-export-formats.md` y fila **M5 → `done`** en
      `specs/07-milestones.md`.

Evidencia automática revisable: sección `## Verification evidence` de
[phase-05-export-formats.md](phase-05-export-formats.md) + `/tmp/opencode/fase5/`
(`report.md` + 21 archivos). Las secciones 1–3 de arriba siguen pendientes
tal cual.
