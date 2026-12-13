# Plan — Panel de capas (Layers) y nombres de elemento

**Maps to:** spec 02 (editor) · spec 04 (librería — solo referencia) · spec 05 (MCP — solo referencia, prep Fase 6) · tickets **022** (panel de capas), **048** (nombres)
**Status:** `done — T-L1…T-L5 implemented 2026-12-13; human acceptance: "Funciona bien" (2026-12-13)`
**Date:** 2026-12-12
**Aprobación humana (2026-12-12) — decisiones:**
- **Reordenar: botones ▲/▼** (sin drag en esta ronda; drag = futuro ticket solo-humano).
- **Lista: única interleaved** — formas e imágenes de referencia en el mismo orden z (refleja el modelo real, §1.3).
- **Renombrado: SOLO desde el panel de capas** (doble-click → input inline). La fila de nombre en el inspector queda FUERA de alcance.
- **Contexto de uso (nota literal del humano; no cambia alcance):** «en visión tengo que el usuario pueda mover la referencia después de haber terminado con una capa para avanzar con la siguiente; un agente tal vez no haga esto debido a límites de visión de la referencia. De todas formas la referencia puede estar/no estar incluida al ser exportada»
**Fuente:** petición del humano (2026-12-12, literal):
> «Necesitaremos para el MCP es algo que sí es calidad para el usuario: otra pestaña **antes de Attributes** que muestre el **orden de capas** de las figuras, de forma que se muestre cuál está 'arriba y visible' y cuál está 'debajo e invisible'. En este caso invisible es puramente semántico y un usuario o agente será capaz de distinguir si una forma está escondida detrás de otra con simple percepción visual (o simulada en el caso de agentes). Será útil para cambiar el orden de las figuras con facilidad, tanto para humanos como agentes. También será útil que al crear una forma haya un **campo opcional en el MCP para darle nombre** a la forma creada, o para **renombrar** una forma ya existente, para que sea más legible al agente. No creo necesario que una persona nombre cada figura antes de crear/insertar, pero la opción de cambiar el nombre en post es buena, y que se haga **desde el panel de capas**. Esta función es **necesaria antes de la Fase 6**.»

> **Corrección de orden (2026-12-12):** la anotación previa en `tickets/022:39-41` y `plan/ui-redesign.md:30,122` decía «cuarta pestaña AL FINAL (`Attributes | References | Library | Layers`)». El humano la sitúa **ANTES de Attributes** → orden nuevo **`Layers | Attributes | References | Library`**. Este plan prevalece sobre esas anotaciones.

> Este documento fue **aprobado por el humano el 2026-12-12** (decisiones en cabecera). No modifica código por sí mismo; ya puede implementarse según §8 y §5.

---

## 1. Contexto: cómo funciona hoy (hechos con archivo:línea)

### 1.1 Dock y pestañas

- **Tipo `DockTab`:** `'attributes' | 'references' | 'library'` — `src/host/persistence/storage.ts:20`. `Settings.dockTab?` es **additivo** (`storage.ts:29`, ausente en saves previos al rediseño) con default `'attributes'` (`storage.ts:39`) y merge por spread (`storage.ts:100`) → añadir un miembro `'layers'` a la unión es retrocompatible por construcción; un save viejo sigue abriendo Attributes.
- **Guarda de runtime:** `app.ts:145-148` — `settings.dockTab === 'references' || settings.dockTab === 'library' ? … : 'attributes'`. Hay que añadir `'layers'` a la guarda; sin ello, la pestaña guardada recaería a Attributes.
- **Barra de pestañas:** `createTabBar<DockTab>` en `app.ts:210-224`, orden actual `attributes | references | library` (`app.ts:212-214`). El helper es genérico (`src/host/ui/tabs.ts:35-72`, `data-tab` por botón) → la 4ª pestaña es solo un entry más en el array.
- **Paneles:** `showDockTab` (`app.ts:180-184`) alterna `display` de tres paneles; los paneles se crean en `layout.ts:254-259` vía `createDockPane` (`layout.ts:130`) y se exportan en el objeto de layout (`layout.ts:282-284`). Hace falta: `layersPane` nuevo (tipo en `layout.ts:30-32` + creación + export).
- **Tests que tocan el contrato:** `src/host/persistence/storage.test.ts:118` (default `'attributes'`) y `:128-134` (persiste `'library'`) — no se rompen si el default no cambia.
- El estilo de las pestañas es solo CSS/aria (`vs-tablist`/`vs-tab`, `tabs.ts:36-57`); meter `Layers` primero no toca ninguna operación de spec 02.

### 1.2 Z-order hoy

- **Representación:** `Document.elements` es un array **en orden de creación**, no visual. El orden visual es **`zIndex` por elemento** (`src/shared/model.ts:151`) — «mayor = frente» — y el grafo expone `getElementsSortedByZ()` (`src/host/scene-graph/graph.ts:109-111`, sort ascendente = atrás→frente). Índice de array NO sirve como posición de capa.
- **API de reordenación existente (solo extremos + setter crudo):**
  - `setElementZIndex(id, z)` — `graph.ts:595-604` (mutación `'set-zindex'`, 1 entrada de undo por llamada vía `snapshotAndApply`).
  - `bringToFront(id)` = max z + 1 — `graph.ts:607-611`.
  - `sendToBack(id)` = min z − 1 — `graph.ts:614-618`.
  - **No existe** mover un paso arriba/abajo, ni drag & drop de capas en ninguna parte de la UI (el propio rediseño lo declaró non-goal: `plan/ui-redesign.md:157` «no drag-and-drop docking»).
- **UI actual:** solo dos botones en la toolbar — `Bring to front` / `Send to back` — `src/host/ui/panels/tool-panel.ts:335-352`. No hay vista de jerarquía (el gap del ticket 022).
- **Grupos:** los hijos llevan `parentId` (`model.ts:152`) y `getGroupChildren(groupId)` existe (`graph.ts:114`) → la jerarquía «contenido de grupos» del ticket 022 es recorrible sin nuevo modelo.
- **Transacciones:** `beginTransaction`/`commitTransaction` (`graph.ts:241-259`) permiten que un gesto de reordenación (p. ej. varios pasos) sea 1 undo si hiciera falta; por defecto cada mutación z ya es 1 undo.

### 1.3 Imágenes de referencia y su apilamiento

- **Comparten espacio conceptual de zIndex con las formas** — comentario explícito del grafo: `graph.ts:955-959` («reference images share a conceptual zIndex space with elements»; el grafo solo almacena el valor).
- **Comportamiento:** referencia nueva nace **detrás de todo** = `min(element z) − 1` (o −1 sin elementos) — `graph.ts:1005`, test `reference-images.test.ts:73-84`. Helpers `sendReferenceImageBehindElements` (`graph.ts:1116-1119`) y `bringReferenceImageToFront` (`:1121-1124`), y **`updateReferenceImage` permite zIndex arbitrario** → una referencia puede quedar **entre** formas (`graph.ts:1037-1074`; test `:408-413`). Accesor ordenado: `getReferenceImagesSortedByZ()` (`graph.ts:1019-1021`).
- **Panel actual de referencias:** lista solo refs, **en orden del array** (no por z) — `reference-panel.ts:291`; patrón de lista + sync que el panel de capas puede copiar: escucha `change` + `selectionchange` (`reference-panel.ts:185-186`), `renderList` con `replaceChildren` (`:290`), click en fila → `selection.selectReference(id)` (`:325`).
- **Spec 02:38** ya garantiza «Reference image ordering … behind all elements (default) or between layers» → el panel de capas debe mostrar refs **interleaved con las formas**, no en una sección separada (el ticket 022 pide secciones, pero el modelo real es un único espacio z compartido; ver B1).

### 1.4 Nombres — no existe en el modelo

- **`Element` no tiene `name` ni `label`:** `id, type, visible, locked, zIndex, parentId?, properties, animations?` — `src/shared/model.ts:146-162`. `ReferenceImage` tampoco (`model.ts:164-175`).
- **Ids opacos:** `el_<ts36>_<rand>` — `src/shared/elements.ts:86-88`. Hoy la UI los muestra crudos en la status bar: `Selected: rect (el_…)` (`app.ts:264`).
- **El inspector no tiene campo de nombre:** `property-inspector.ts:91-112` construye filas con el patrón `addField(label, input)` (`:105-112`) — una fila «Name» ahí sería barata, pero **queda fuera de alcance** (decisión humana 2026-12-12: renombrar solo desde el panel de capas).
- **Los nombres de la librería son otro concepto** (entradas de librería, `spec 04:22-28` «Rename item») — no confundir con nombres de elemento; spec 04 no cambia.
- **Spec 05 (MCP) hoy no prevé nombres de forma:** «Add element … returns its identifier» (`specs/05:30`), «List elements … identifiers and summaries» (`:34`). Preparación de Fase 6 → §3 B3.
- **Precedente de validación compartida:** validadores puros en `src/shared/` (`library.ts:217` valida `zIndex` de items; `path-data.ts:918` valida `d`) → un `validateElementName` puro con tests colocados encaja en el mismo patrón.

### 1.5 Selección (integración panel ↔ canvas)

- `Selection` con `primary` (elemento), `selectedReferenceId`, `has(id)` — `src/host/scene-graph/selection.ts`. El grafo emite `selectionchange` (detalle `{id, referenceId}`) y `change` — ya consumidos en `app.ts:258-269` y en el panel de refs (`reference-panel.ts:185-186`). El patrón de sync es exactamente el del panel de refs: click en fila → `selection.select(id)` / `selectReference(id)`; eventos del grafo → re-render de la lista.

### 1.6 Specs y tickets

- **Spec 02:** `:27` «Align / distribute / reorder (z-order)» — la reordenación ya es operación listada (el panel es otra *vista* de la misma operación → no añade filas). `:25` «Edit properties (fill, stroke, opacity, font, coordinates)» **no incluye nombre** → renombrar es una operación nueva no listada (ver §8).
- **Ticket 022** (leído completo): pide panel unificado con capas de refs + formas SVG por z-index, jerarquía incluyendo grupos, y reordenar «drag & drop **o** botones up/down» sin borrar-y-rehacer; nota actual (`tickets/022:39-41`) lo deja como 4ª pestaña al final → **superseded por este plan** (Layers es la PRIMERA pestaña).
- **Spec 04 / 05:** sin cambios en esta ronda (05 solo se toca en Fase 6, §3 B3).

---

## 2. Gap — qué no puede hacer hoy

1. **No hay vista de orden de capas:** solo Bring to front / Send to back (`tool-panel.ts:335-352`); no se puede ver quién está arriba/abajo ni mover un paso (ticket 022).
2. **No se puede mover un paso arriba/abajo:** la API solo tiene extremos + setter crudo (`graph.ts:595-618`); para un humano es incompleto y para un agente aún peor (no hay «subir una capa»).
3. **Las formas no tienen nombre:** solo id opaco `el_…`; un agente que reciba `List elements` no tiene nombres legibles con los que referenciar formas.
4. **No hay renombrado en ningún sitio** (ni en creación ni después).

---

## 3. Alcance propuesto

### B1 — Pestaña `Layers` como PRIMERA pestaña del dock

- **Orden:** `Layers | Attributes | References | Library` (corrección de §1.6 sobre `tickets/022:39-41` y `plan/ui-redesign.md:30,122`).
- **Contenido:** una lista en **orden visual descendente** (arriba = frente = mayor zIndex), combinando formas **e imágenes de referencia en el mismo espacio z** (§1.3 — el modelo real es interleaved, no dos secciones aisladas; si el humano prefiere las dos secciones del ticket 022, se pueden agrupar visualmente sin perder el orden relativo). Por fila:
  - **indicador de tipo** (texto/icono: `rect`, `ellipse`, `line`, `path`, `polygon`, `text`, `image`, `group`, `ref`);
  - **nombre** (`el.name`) o, si no tiene, **id corto** (`el_…` truncado) / `Ref N` (patrón `reference-panel.ts:321`);
  - **selección sincronizada en ambos sentidos** (§1.5);
  - opcional y barato: badge/atenuado cuando `visible === false` (flag real del modelo, `model.ts:149`) — «invisible» del humano es **semántico** (oculto detrás de otra forma): eso lo resuelve la posición en la lista + la percepción en canvas, **no** se calcula oclusión automática (over-engineering).
- **Grupos:** hijos con `parentId` (`model.ts:152`) mostrados indentados bajo el grupo (recorrido con `getGroupChildren`, `graph.ts:114`) — cumple «contenido de grupos» del ticket 022. Reordenar un grupo mueve el grupo entero (los hijos no se reordenan individualmente en esta ronda).
- **Reordenar — recomendación: botones ▲/▼ (un paso) por fila, sin drag & drop en esta ronda.**
  - **A favor de botones:** (1) la Fase 6/MCP usará la **API**, no el UI — el valor para agentes está en el método del grafo, no en el gesto; (2) un botón = 1 llamada determinista → trivial de testear (vitest) y de accesibilidad; (3) el drag & drop en vanilla TS exige pointer-events + auto-scroll + swap en vivo + tests nuevos y ya fue non-goal del rediseño (`plan/ui-redesign.md:157`); (4) los extremos (`Bring to front`/`Send to back`) ya existen y se conservan.
  - **Drag:** queda como mejora futura opcional (ticket aparte, solo valor humano) — se reutilizará la misma API `moveElementZ`, así que no bloquea nada.
  - **API nueva de apoyo:** `moveElementZ(id, 'up' | 'down')` en el grafo (swap con el vecino por `getElementsSortedByZ` → 1 undo) e equivalente para refs (`moveReferenceImageZ` vía `updateReferenceImage`). El orden por sort es robusto a huecos de zIndex (§6).

### B2 — Nombre de elemento opcional (modelo + panel)

- **Modelo:** `name?: string` en `Element` (`model.ts:146-162`) — **additivo y retrocompatible**: saves viejos sin el campo cargan igual (mismo patrón que `animations?` / `alternate?`, `model.ts:154-161`). `ReferenceImage` queda **sin** nombre en esta ronda (se etiqueta `Ref N`); posible follow-up.
- **Validación:** helper puro `validateElementName` en `src/shared/` (trim; vacío ⇒ borrar el nombre; longitud máxima p. ej. 64; sin caracteres de control) con tests colocados — precedente `library.ts:217`.
- **Grafo:** `setElementName(id, name)` — mutación nueva `'rename-element'` (añadir al union documental `MutationKind`, `model.ts:199-222`; es solo documentación del historial) con `snapshotAndApply` → 1 entrada de undo. **Convención locked:** devolver `false` si `element.locked`, como `restyleElement` (`graph.ts:492-494`).
- **UI de renombrado — desde el panel de capas** (decisión del humano): **doble-click en la fila → input inline**, commit en blur/Enter, Esc cancela. Es el patrón más simple coherente con la UI actual (sin modales; el commit-on-blur ya existe en `path-editor.ts:49-60`). **Sin campo de nombre en la creación** para humanos (el humano lo dijo): el botón de tool-panel sigue creando sin nombre.
- **Inspector (NO aprobado — FUERA de alcance):** la fila `Name` en el inspector (`addField('Name', …)` en `property-inspector.ts:105-112`) queda **fuera de este plan** por decisión humana (2026-12-12): el renombrado es **solo desde el panel de capas** (decisión de arriba). No se añade ninguna fila de nombre en el inspector, ni editable ni de solo lectura.
- **Por qué el modelo importa aunque no se nombre al crear:** el parámetro opcional `name` del MCP (Fase 6) y el tool `rename` se apoyan en esto — sin `name` en el modelo, la Fase 6 no tendría dónde guardarlo.

### B3 — Preparación Fase 6 (SOLO anotado — nada implementado aquí)

La Fase 6 (`plan/phase-06-mcp-server.md`, `specs/05`) deberá añadir, **una vez aprobado e implementado este plan**:

1. **Parámetro opcional `name` en la tool de creación** (`Add element`, `specs/05:30`): si viene, aplicarlo tras `addElement` vía `setElementName` (validado con `validateElementName`); si no, igual que hoy.
2. **Tool `rename` (o campo `name` dentro de `Update element`, `specs/05:31`)** → `setElementName` con la misma validación y errores «not found»/«locked» coherentes con las demás tools.
3. **`List elements` (`specs/05:34`)** debe incluir `name` en el resumen (junto al id) — para que el agente pueda referenciar formas por nombre.
4. **Fila(s) nuevas en spec 05** al implementarse (Add element con `name`, Rename element) y actualización de `plan/phase-06-mcp-server.md` §Editing tools.
5. Opcional en la misma fase: tools de z-order (`move element z` / `bring to front` / `send to back`) apoyadas en `setElementZIndex`/`moveElementZ` — decisión de la Fase 6.

---

## 4. Recomendación global y orden

**Modelo primero, panel después, interacción al final:** sin `name` en el modelo no hay nada que el panel ni el futuro MCP puedan leer; sin la API `moveElementZ` los botones no tienen detrás qué llamar. El dock (pestaña + lista + selección) se monta antes que las interacciones para tener superficie de test temprana.

---

## 5. Plan de tareas (T-L1…)

| # | Tarea | Gate |
|---|---|---|
| **T-L1** | **Modelo + validación:** `name?: string` en `Element` (`model.ts`), `MutationKind` `+ 'rename-element'`, helper puro `validateElementName` en `src/shared/` con tests colocados, `setElementName(id, name)` en `graph.ts` (`snapshotAndApply`, guarda `locked` como `restyleElement:492-494`) + tests colocados en `graph.test.ts` | `npm run typecheck` + `npm run lint` + `npm test` |
| **T-L2** | **Dock + panel + selección:** `DockTab` `+ 'layers'` (`storage.ts:20`) y guarda `app.ts:145-148`; orden de pestañas `Layers | Attributes | References | Library` (`app.ts:212-214`); `layersPane` en `layout.ts`; nuevo `src/host/ui/panels/layers-panel.ts` (lista z-descendente con formas **y** refs interleaved, indicador de tipo, nombre/id corto, hijos de grupo indentados) con sync bidireccional de selección (patrón `reference-panel.ts:185-186,325`); tests colocados + caso `storage.test.ts` para `'layers'` | igual que T-L1 + smoke de navegador (§7.4) |
| **T-L3** | **Reordenación:** `moveElementZ(id, 'up'\|'down')` (swap con vecino vía `getElementsSortedByZ`) + `moveReferenceImageZ` análogo; botones ▲/▼ por fila del panel (1 undo por paso); `Bring to front`/`Send to back` del tool-panel intactos; tests (incl. refs interleaved, extremos, locked) | igual que T-L1 + smoke |
| **T-L4** | **Renombrado (solo panel de capas):** doble-click → input inline en la fila (commit blur/Enter, Esc cancela, 1 undo por rename) — **sin** fila `Name` en el inspector (fuera de alcance, decisión 2026-12-12); tests (validación, undo único, elemento sin nombre ⇒ muestra id corto) | igual que T-L1 + smoke |
| **T-L5** | **Smoke final + gates:** Playwright (§6 AGENTS.md): 0 errores de consola, red 100 % localhost, pestaña Layers primera, sync capas↔canvas, subir/bajar con undo, renombrar persiste en recarga; `lint + typecheck + test` en verde; evidencia en este plan | aceptación humana |

**Orden:** T-L1 → T-L2 → T-L3 → T-L4 → T-L5. Un commit por tarea lógica. **B3 (Fase 6) no es tarea de este plan** — solo la anotación §3.

---

## 6. Riesgos y mitigaciones

- **Retrocompatibilidad del dock:** saves viejos sin `layers` → default `'attributes'` intacto (`storage.ts:39`); si se omite `'layers'` en la guarda de `app.ts:145-148`, la pestaña guardada recaería a Attributes → incluirla y cubrir con test en `storage.test.ts` + smoke con recarga.
- **zIndex con huecos/negativos** (tras `bringToFront` = max+1, refs = min−1): nunca derivar la posición del índice del array; usar siempre sort por `zIndex` (§1.2) y swap con el vecino **por orden**, no ±1 numérico.
- **Rename = una entrada de undo por tecla:** commitar solo en blur/Enter (no en `input`), patrón `path-editor.ts:49-60`; Esc restaura sin mutación.
- **Atajos globales vs campo de texto:** el keydown global de `app.ts:324-359` ya tiene guarda de inputs (precedente ticket 017) — verificar que funciona con el input inline del panel de capas.
- **Grupos:** mover un grupo mueve su zIndex; los hijos (`parentId`) no se reordenan individualmente en v1 — documentado en el panel (indentación) para no prometer más de lo que se hace.
- **Oclusión «invisible» semántica:** NO calcular qué forma tapa a cuál (bbox-overlap = over-engineering y frágil con transparencias/rotaciones); la lista + la percepción visual en canvas cumplen el requisito literal del humano.
- **Spec:** renombrar es operación nueva no listada en spec 02 → fila nueva al implementar con aprobación de alcance (§8); añadir pestaña no cambia operaciones.
- **Scope creep:** sin drag & drop (futuro), sin nombre en `ReferenceImage`, sin nombre en creación, **cero código MCP** (Fase 6), nada de specs 04/05 modificados en esta ronda.

---

## 7. Criterios de aceptación

1. **Dock:** `Layers` es la **primera** pestaña; `Layers | Attributes | References | Library` funcionan, la activa persiste en recarga (incl. desde saves previos que no tienen `'layers'`).
2. **Lista:** muestra formas **e** imágenes de referencia en orden visual (arriba = frente), indicador de tipo, nombre o id corto/`Ref N`, hijos de grupo indentados; click en fila selecciona en canvas y la selección del canvas resalta la fila (ambos sentidos).
3. **Reordenar:** ▲/▼ mueven un paso con 1 undo por paso; Bring to front / Send to back siguen igual; una referencia puede quedarse entre formas (spec 02:38) tras reordenar.
4. **Renombrar:** doble-click en la fila renombra (Enter/blur confirma, Esc cancela), 1 undo, el nombre sobrevive a recarga, un elemento sin nombre muestra id corto; **sin** campo de nombre en el inspector (fuera de alcance).
5. **Retrocompat:** documento guardado sin `name` carga idéntico; `npm test` existente **sin editar sus aserciones**; gates verdes (typecheck 0, lint 0/0, tests en verde) + smoke Playwright con 0 errores de consola y red 100 % localhost.
6. **Fase 6:** §3 B3 documenta exactamente lo que falta; ningún archivo de `src/mcp/` tocado.

---

## 8. Relación con specs, fases y aprobaciones

- **Spec 02 (editor):**
  - **B1 (pestaña + lista + ▲/▼):** *dentro de spec* — la fila `:27` («reorder (z-order)») ya cubre la operación; el panel es otra vista. **No requiere cambio de spec** (sí aprobación humana de la propuesta).
  - **B2 (renombrar):** *operación nueva no listada* — `:25` enumera fill/stroke/opacity/font/coordinates. **Requiere fila nueva en spec 02 al implementar** (p. ej. «Rename element») con **aprobación de alcance**.
- **Spec 04 (librería):** **sin cambios** — los nombres de elemento no son nombres de entrada de librería (`spec 04:22-28` sigue intacto).
- **Spec 05 (MCP):** **sin cambios en esta ronda**; §3 B3 lista las filas que la Fase 6 añadirá. Anotar en el ticket 048 que el parámetro `name`/tool `rename` es **prep Phase 6**.
- **Fases:** nada reabre fases cerradas; `plan/README.md` no se toca hasta aprobación + ejecución. El trabajo se tramita como tickets **022** (capas, ya existente) y **048** (nombres, nuevo) con `fase_origen: capas-nombres`.
- **Spec 07:** sin fila de milestone nueva; documentar el avance al cerrar los tickets (sin editar planes cerrados).
- **Corrección de anotaciones previas:** `tickets/022:39-41` y `plan/ui-redesign.md:30,122` decían Layers *al final* del dock; este plan lo sitúa *primero* (§ cabecera). `plan/ui-redesign.md` es registro histórico → **no se edita**; la corrección vive en las notas de 022 y aquí.

---

## 9. Tickets de este plan

| Ticket | Tipo | Prioridad | Bloque |
|---|---|---|---|
| `022` | mejora (ya existe) | media | B1 — panel de capas (queda abierto; alcance definido aquí, pendiente aprobación) |
| `048` | mejora (nuevo) | media-alta | B2 — nombre de elemento (modelo + panel) + prep Fase 6 (B3) |

Campos comunes de 048: `fase_origen: capas-nombres`, `fecha_creacion: 2026-12-12`, `etiquetas: ui,mcp`, `notas: Plan propuesto: plan/layers-and-naming.md (pendiente aprobación humana)`.

---

## Verification evidence (2026-12-13)

**Commits** (`git log --oneline 7e12cb6..6ed8d22`):

```
6ed8d22 feat(layers): renombrado inline en el panel de capas (T-L4)
68f58c2 feat(layers): moveElementZ/moveReferenceImageZ con botones ▲▼ (T-L3)
c844150 feat(ui): pestana Layers como primera del dock con lista z-order (T-L2)
41fc170 feat(model): nombre de elemento opcional y setElementName (T-L1)
```

**Gates finales:** `tsc` 0 errores · lint 0 errors / 0 warnings · **904/904 tests (31 archivos)** · Prettier OK · smoke Playwright con 0 errores de consola y red 100 % localhost.

**Evidencia por tarea:**

| Tarea | Commit | Evidencia |
|---|---|---|
| **T-L1** | `41fc170` | `name?: string` retroactivo + `validateElementName` + `setElementName` (undo único, guarda locked, vacío borra) + 19 tests |
| **T-L2** | `c844150` | Pestaña Layers **primera** del dock (`DockTab` `+='layers'` retrocompat), lista z-descendente interleaved (formas + refs), hijos indentados, badge hidden, selección bidireccional, smoke 18/18, +14 tests |
| **T-L3** | `68f58c2` | `moveElementZ`/`moveReferenceImageZ` (swap por sort en z combinado, 1 undo, guard locked) + botones ▲/▼ (extremos e hijos de grupo disabled), smoke 19/19 (zIndex antes/después medido), +21 tests |
| **T-L4** | `6ed8d22` | Renombrado inline (doble-click, Enter/blur commit, Esc cancela, solo elementos no refs), smoke con persistencia tras recarga, +7 tests |
| **T-L5** | — (verificación) | E2E 44/44 PASS — flujo completo del humano (crear, mover ref entre capas, reordenar, renombrar, selección bidireccional); criterios §7 7.1–7.6 todos PASS; regresión dock/drawer/Bring-Send OK; 0 bugs |

**Tickets:** **022 y 048 cerrados** (por el orquestador, con `resolucion`/`causa_raiz`/`verificacion`).

**Preparación Fase 6:** APIs `moveElementZ`/`setElementName` listas para el MCP; `src/mcp/` intacto (verificado en T-L5); §3 B3 sigue siendo el alcance pendiente de la Fase 6.

**Revisión pendiente:** aceptación humana del flujo completo en el panel.
