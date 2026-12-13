# Plan — Ajustes de formas: línea, polígono y path

**Maps to:** spec 02 (SVG editor) · tickets **044** (línea), **045** (polígono), **046** (path) — `tickets/044-…`, `tickets/045-…`, `tickets/046-…`
**Status:** `implemented (pending human acceptance) — T-S1…T-S5 done 2026-12-12`
**Date:** 2026-12-12
**Fuente:** petición del humano (2026-12-12, literal):
> «Quiero hacer ajustes a algunas formas. Línea no me hace sentido que se ajuste como rectángulo o elipse dado que solo necesita 2 puntos. Lo otro: herramientas de dibujo para polígono y path, ya que no es intuitivo escribir los puntos manualmente. En path tocaría hacer un estudio de qué método sería el indicado para hacerlo user-friendly.»

### Decisiones humanas (2026-12-12)

| Bloque | Decisión aprobada (literal) |
|---|---|
| **B1** | **Opción 1** — 2 handles de extremo para línea + Shift snap 45°; demás tipos con caja de 8 intacta. |
| **B2** | **(ii)** click-click por vértice + conservar inputs manuales como fallback (la opción (i) drag-radius queda como evolución opcional **T-S8 NO aprobada** ahora). |
| **B3** | **solo MVP M4** en esta ronda — clics con segmentos rectos (M/L/Z) reutilizando el motor de B2. **T-S6 (curvas), T-S7 (edición de nodos) y T-S8 FUERA de alcance actual** (quedan documentados como futuros en este plan). |

**Alcance de la ronda aprobada:** ejecutar **T-S1…T-S5 únicamente** (ver §4/§5).

> Este documento es una **propuesta**. No modifica código, no modifica ningún plan cerrado ni el estado de las fases en `plan/README.md`. Requiere aprobación humana antes de implementar (ver §8: B1 dentro de spec; B2/B3 con filas nuevas de spec → aprobación de alcance).

---

## 1. Contexto: cómo funciona hoy (hechos con archivo:línea)

### 1.1 Selección y resize de la LÍNEA

- **Handles = caja de 8, sin distinguir tipo.** `HANDLE_POSITIONS` (8 posiciones de rectángulo: esquinas + bordes medios) — `src/host/ui/canvas.ts:51-60`. `drawSelectionBox` pinta outline + 8 `<rect>` de 8 px con `data-handle-index` — `canvas.ts:487-527`. Se llama con `getElementBounds(element)` para el elemento primario — `canvas.ts:353` (imágenes de referencia en `:340`). **No hay ninguna rama por tipo de forma**: una línea recibe exactamente la misma caja de tiradores que un rectángulo.
- **Arrastre de handle:** `onPointerDown` detecta `data-handle-index` y guarda `dragStartBounds = getElementBounds(...)` — `canvas.ts:645-694` (línea en `:672-692`). En `onPointerMove` recalcula `newWidth/newHeight/newLeft/newTop` **del bbox** — `canvas.ts:809-825`; para `line` (no es path/polygon) llama `graph.resizeElement(id, newWidth, newHeight)` (`:838`) **y después** `graph.moveElement(id, newLeft−left, newTop−top)` (`:846-848`; la elipse tiene corrección propia en `:839-845`).
- **La semántica de línea es de caja:** rama `line` de `resizeElementProperties` — `src/host/scene-graph/transform.ts:391-396`:
  ```
  p.x2 = x1 + width;  p.y2 = y1 + height;
  ```
  con `width/height` = dimensiones **absolutas del bbox** y clamp mínimo a 1 px (`transform.ts:379-380`). El ancla es **siempre `(x1,y1)`**, y el bbox se calcula con `min/max` que **normaliza la orientación** (`transform.ts:174-184`), de modo que la dirección real de la línea (¿va a la izquierda?, ¿hacia arriba?) se ignora por completo.
- **Verificación empírica** (script temporal `/tmp/opencode/check-line.ts` con las funciones reales de `transform.ts`, reproduciendo la lógica exacta de `canvas.ts:821-848`):

  | Caso | Inicial | Handle arrastrado | Resultado |
  |---|---|---|---|
  | 1 · por defecto (`elements.ts:34-43`) | `(50,50)→(150,110)` | derecha +30 x | `(50,50)→(180,110)` ✅ correcto |
  | 2 · horizontal (`y1 == y2`) | `(50,110)→(150,110)` | derecha +30 x | `(50,110)→(180,111)` ❌ **gana una pendiente de 1 px** (bbox height 0→1 por el clamp) |
  | 3 · vertical (`x1 == x2`) | `(100,50)→(100,110)` | izquierda +10 x | `(110,50)→(111,110)` ❌ **salta 10 px y se vuelve casi horizontal** (la línea se destruye) |
  | 4 · invertida (`x2<x1, y2<y1`) | `(150,110)→(50,50)` | izquierda +10 x | `(160,110)→(250,170)` ❌ **salta abajo-derecha** |
  | 4 · invertida | derecha +10 x | `(150,110)→(260,170)` ❌ salta |

  Solo «funciona» la línea con ambos ejes en orientación positiva y sin dimensiones nulas; los casos 2-4 son los habituales (línea horizontal/vertical es lo primero que dibuja cualquiera).
- **Lo correcto:** la línea necesita **2 handles en sus extremos** `(x1,y1)` y `(x2,y2)`: arrastrar uno mueve **solo ese punto** y el opuesto queda fijo (hoy no se puede hacer: ningún camino del código mueve un extremo aislado — `setElementPosition` mueve los dos (`graph.ts:414-421`), `moveElement` mueve los dos (`transform.ts:284-289`)). Con **Shift = snap a ángulos 0/45/90°** (no existe ninguna infraestructura de snapping en `src/` — grep `snap` solo aparece en tests de alineación).
- **El inspector repite la misma semántica de caja:** Width/Height → `applyCoord` → `graph.resizeElement` — `src/host/ui/panels/property-inspector.ts:332-344`.
- **Tests:** `transform.test.ts` cubre resize de rect/ellipse/path/polygon (`:126-190`) pero **no** resize de línea; `canvas.test.ts:757+` cubre resize por handles con rect. Es decir: cambiar el resize de línea no rompe aserciones existentes (habrá que añadir las nuevas).

### 1.2 Creación del POLÍGONO hoy

- **No hay ninguna herramienta de dibujo en el canvas, para ningún tipo.** `onPointerDown` solo clasifica: handle de resize → elemento → imagen de referencia → espacio vacío (marquee) — `canvas.ts:638-759`. El listener tiene exclusivamente puntero (`:538-552`) y ratón para pan (`:569-581`); **cero listeners de teclado en `canvas.ts`**.
- **Creación = botón + defaults:** el botón del toolbar llama `graph.addElement(type)` y selecciona — `src/host/ui/panels/tool-panel.ts:206-223`; el polígono nace con los puntos por defecto de un hexágono `75,50 125,50 150,95 125,140 75,140 50,95` — `src/shared/elements.ts:51-57` (el path con `M 50 110 C 50 40 150 40 150 110 Z`, `elements.ts:44-50`).
- **Edición = inputs numéricos manuales**, que es exactamente la queja: `PolygonEditor` (`src/host/ui/panels/polygon-editor.ts`) pinta una fila de `input[type=number]` X/Y por vértice (`:100-136`), «Añadir vértice» inserta el **punto medio entre el último y el primero** (`:160-169`), borrar respeta el mínimo de 3 (`:154-158`), y todo commita vía `graph.setElementGeometry({points})` con validación (`:171-174` → `graph.ts:526-545`).
- El X/Y/W/H del inspector mueve/escala el conjunto (`applyCoord` → `setElementPosition` + `resizeElement` → `scaleElementProperties`, `transform.ts:406-412`).

### 1.3 Creación del PATH hoy

- Mismo alta por botón con `d` por defecto (`elements.ts:44-50`).
- **Edición = textarea de `d` en crudo:** `PathEditor` (`src/host/ui/panels/path-editor.ts:32-60`), validación en cada `input` con `validatePathData` (`src/shared/geometry/path-data.ts:918`), commit en blur o Ctrl+Enter (`path-editor.ts:49-60`, `:85-101`). Invalid → mensaje y el documento no cambia (`:86-91`).
- **Infra de geometría disponible:** `parsePathData` → `PathSegment[]` (`params` + `index` del comando) — `path-data.ts:16-25, 90`; `pathBounds` (`:513`), `translatePathData` (`:732`), `scalePathData` (`:824`). **No existe** serializador `d ← segmentos` (las dos transformaciones trabajan sobre la cadena), ni modelo de nodos/tangentes, ni edición por nodo.

### 1.4 Contrato de spec (no romper)

- `specs/02-svg-editor.md:21` — «Add element (rect, ellipse, line, path/polygon, text): the element appears on the canvas **with default properties** and is selected».
- `specs/02-svg-editor.md:24` — «Resize / rotate element: geometry updates visibly; **proportions behave predictably**» → el caso 3/4 de §1.1 (línea que salta o se destruye) es **incumplimiento actual** de esta fila.
- `specs/02-svg-editor.md:26` — «Edit geometry (path `d` / polygon `points`): editable **in the property inspector** with validation» → los editores actuales **satisfacen** la fila; cualquier herramienta de dibujo es **adicional**, no sustitutiva (el fallback del inspector debe seguir ahí).
- `specs/02-svg-editor.md:44` — «Editing capability is deliberately limited to the listed operations; **advanced vector editing is out of scope**».
- `specs/01-vision-and-scope.md:27` — out-of-scope: «Advanced vector editing (boolean operations, **complex path manipulation**, …)».
- Consecuencias en §8: **B1 está dentro de spec** (arregla `:24`); **B2 y B3 añaden filas de operación nuevas** que spec 02 no lista → requieren **aprobación de alcance** y una nota en el spec al implementar; **B3 fase 3 (edición de nodos en canvas) toca directamente `complex path manipulation`** → aprobación de alcance explícita.

### 1.5 Infra que ya existe y se reutiliza (lo que abarata el trabajo)

- **Transacciones = 1 entrada de undo por gesto:** `beginTransaction`/`commitTransaction` coalescan N mutaciones en una entrada — `src/host/scene-graph/graph.ts:240-259`; el canvas ya las usa en cada arrastre (`canvas.ts:676-678` etc., ticket 021).
- **Overlay de borrador con precedente:** el marquee es un borrador de rect en el viewport: estado `canvas.ts:105-111`, pintado en `render()` `:363-375`, «aplicado» en `applyMarquee` `:901-928`. Un `draftPath`/`draftPolygon` sigue exactamente el mismo patrón.
- **Coordenadas de documento:** `screenToDoc` (`canvas.ts:588`) ya compensa zoom/pan → cualquier hit-test de nodo se hace en coords documento.
- **Hit-test hoy es por bbox con tolerancia:** `findHitTarget` — `canvas.ts:613-636` (suficiente para seleccionar, **insuficiente** para elegir vértices: hará falta hit por distancia).
- **Atajos globales con guarda de inputs:** `window.keydown` en `app.ts:324-359` (undo/redo/delete) — precedente del ticket 017 (no interferir con campos de texto).
- **`MutationKind`** (documentación del historial) — `src/shared/model.ts:199-222`; añadir uno nuevo (`'draw-element'`) si se quiere traza en el historial.

---

## 2. Gap — qué no puede hacer hoy el usuario

1. **Línea:** no puede arrastrar un extremo; el manejo es de caja de rectángulo y, en los casos reales (horizontal, vertical, invertida), el resize **deforma o salta** la línea (§1.1 tabla). Sin ángulos de 45°.
2. **Polígono:** solo sabe que puede escribir coordenadas una a una (`polygon-editor.ts`) o aceptar el hexágono por defecto. No hay forma de «dibujarlo».
3. **Path:** solo puede escribir/pegar la cadena `d` (`path-editor.ts:32`) o aceptar el arco por defecto. No hay forma de dibujarlo ni de tocar sus puntos en el canvas.

---

## 3. Mejoras propuestas

### B1 — Línea: resize por extremos (2 opciones)

**Opción 1 (recomendada) — 2 handles de extremo en lugar de la caja de 8.**
- Para `element.type === 'line'`, `drawSelectionBox` (`canvas.ts:487-527`) dibuja **2 tiradores cuadrados en `(x1,y1)` y `(x2,y2)`** (y el outline del bbox se conserva, porque sigue sirviendo para mover el conjunto con el arrastre sobre el cuerpo y para marquee/propiedades). Se elimina la caja de 8 **solo para líneas** (los demás tipos no se tocan → cero regresión en `canvas.test.ts:721-770`).
- Interacción: `pointerdown` sobre un extremo → arrastrar mueve **solo ese punto** vía un setter nuevo en el graph (`setLineEndpoint(id, 'p1'|'p2', x, y)` — una mutación `set-geometry` con transacción abierta, ya existente el patrón en `graph.ts:240-259`); el extremo opuesto no se toca. Cierre de gesto = 1 undo (patrón `endGesture`, `canvas.ts:934-947`).
- **Shift = snap a 0/45/90°**: helper puro nuevo en `src/shared/geometry/` (`snapAngle(origin, point, step = 45)`) con tests colocados — no hay nada parecido hoy (§1.1).
- Sin clamp de 1 px ni normalización de orientación: se escribe el punto tal cual lo marca el puntero.

**Opción 2 (mínima) — conservar la caja de 8, cambiar solo la semántica.**
- Los 8 handles siguen donde están; cada uno se mapea al **extremo más cercano** y al arrastrar se mueve ese extremo (el opuesto fijo). Menos cambios visuales y de código, pero mantiene la confusión visual que señaló el humano («se ajusta como rectángulo») y el handle del borde medio sigue sin estar sobre el punto que controla.

**Recomendación B1:** **Opción 1** — es literalmente lo que pide («solo necesita 2 puntos»), el outline de bbox ya da el marco de referencia, y el costo extra sobre la Opción 2 es una rama de render + un setter. La Opción 2 queda como plan B si el humano quiere el cambio más discreto posible.

### B2 — Polígono: dibujo directo (3 opciones)

- **(i) Drag = radio del polígono con N lados:** arrastrar define radio/rotación; el número de lados se cambia mientras se arrarra (rueda del ratón o teclas ±/contador en el panel); Shift = polígono regular con ángulos redondos. *Pros:* instantáneo para polígonos regulares (hexágono, estrella) y muy satisfactorio. *Contras:* solo sirve para figuras **regulares/convexas**; no cubre el polígono arbitrario ni comparte código con el path; necesita feedback de contador en medio del gesto.
- **(ii) Click-click por vértice + cierre:** cada clic añade un vértice con segmento fantasma al puntero (patrón marquee, `canvas.ts:363-375`); Enter o doble-click cierra; **clic sobre el primer vértice también cierra**; Esc cancela sin dejar nada (el elemento se crea solo al cerrar, dentro de **una** transacción → 1 undo). *Pros:* intuitivo para cualquier forma, cubre también el «a mano» que hoy solo se hace con inputs, y **es el mismo motor que hará falta para el path (B3)** → una sola máquina de estados para las dos herramientas. *Contras:* un polígono regular exige trazarlo a mano (o añadir después el modo (i)).
- **(iii) Mantener los inputs manuales como fallback:** **no es excluyente — se conserva siempre** (`polygon-editor.ts` y la fila `:26` de spec 02 siguen intactos; de hecho sirven de red de seguridad y de test de regresión).

**Recomendación B2:** **(ii) como herramienta principal + (iii) conservado**, con (i) como evolución opcional posterior. Motivo doble: resuelve la queja sin renunciar a nada de lo que ya está aceptado en spec, y el motor «clic por nodo + cierre + Esc» es exactamente el MVP de B3 → el esfuerzo de 045 se amortiza en 046.

### B3 — Path: estudio de métodos user-friendly

> Estudio pedido explícitamente por el humano. Esfuerzos estimados sobre **nuestro** código actual: sin modo de herramienta ni teclado en el canvas (§1.5), sin serializador `d` (§1.3), hit-test por bbox (§1.5), transacciones de gesto ya resueltas (§1.5).

**M1 — Pen tool estilo Illustrator/Figma (clase completa).**
- *Cómo funciona:* clic = nodo de esquina (segmento recto `L`); clic+arrastrar = nodo curvo con tangentes simétricas (`C`/`S`); clic sobre el primer nodo cierra (`Z`); Enter/Esc terminan; Alt rompe la simetría de la tangente; retroceso borra el último nodo; el cursor anuncia el estado.
- *Pros:* estándar de la industria, control total, un solo gesto crea y curva.
- *Contras:* la **curva de aprendizaje más alta** de todos los métodos; para el usuario actual («creator» de gráficos simples, `specs/01-vision-and-scope.md:9`) es el que más frustración produce; exige gestionar cierre, tangentes, comandos implícitos y modifiers; sin edición de nodos acompañante, un error obliga a reescribir el `d` a mano.
- *Esfuerzo:* **L** — modo de herramienta + teclado + preview fantasma + serialización + modelo de tangentes + hit-test de nodos + transacción de sesión completa.
- *Encaje con el usuario actual:* **bajo-medio**.

**M2 — Direct manipulation de nodos/tangentes ya dibujados (edición en canvas).**
- *Cómo funciona:* con el path seleccionado se pintan anclas (cuadrados) y asas de tangente; arrastrar una ancla mueve el punto, arrastrar una asa cambia la curva; doble-click sobre un segmento inserta nodo; Supr borra el nodo seleccionado.
- *Pros:* resuelve «editar sin escribir el `d`»; complementa (no sustituye) el textarea y el inspector; feedback visual inmediato.
- *Contras:* **no crea** paths nuevos por sí solo; hay que decidir el modelo para `S/T` (reflexiones) y, sobre todo, `A` (arcos: mover un nodo obliga a reconstruir radios/flags — es la parte peligrosa); necesita serializador `d ← segmentos`, que hoy no existe.
- *Esfuerzo:* **M-L** — modelo editable + serializador + capa de handles + hit-test por distancia en coords documento + transacciones por gesto.
- *Encaje:* **medio-alto** como complemento; **medio** como vía única de creación.

**M3 — Modos intermedios: recta por defecto + convertir a curva con drag (estilo Figma).**
- *Cómo funciona:* cada clic añade un nodo **recto**; hacer clic+arrastrar desde el nodo recién colocado estira su tangente y el segmento se vuelve **curva**; arrastrar sobre un segmento recto existente lo curva; modifiers mínimos (Alt opcional, fase posterior).
- *Pros:* el flujo por defecto sigue siendo «hago clic en las esquinas» (= curva de aprendizaje mínima, idéntica a B2) y la curva aparece **cuando hace falta**, con el mismo gesto; es la evolución natural y barata del MVP M4.
- *Contras:* sin control fino de simetría ni de romper tangentes hasta una fase posterior; un usuario de Illustrator echará de menos Alt.
- *Esfuerzo:* **M** sobre el MVP (generación de cubics + tangente simétrica arrastrable + persistir la asimetría en `d`).
- *Encaje:* **alto**.

**M4 — Base: creación por clics con segmentos rectos (MVP del estudio).**
- *Cómo funciona:* clic = nodo, segmentos `L`; Enter/doble-click/clic en el primer nodo cierra con `Z`; Esc cancela; el `d` se genera en el momento y se valida con `validatePathData` (`path-data.ts:918`) antes de commitar; **una** entrada de undo por dibujo.
- *Pros:* resuelve literalmente la queja («no es intuitivo escribir los puntos manualmente»); **es el mismo motor que B2** (§3 B2); esfuerzo **S-M**; no toca el modelo de curvas ni el inspector.
- *Contras:* no dibuja curvas todavía — quien necesite curvas sigue con el textarea hasta la fase 2.
- *Encaje:* **alto**.

**M5 — Alternativas menores (valoradas, no recomendadas como vía principal).**
- *(a) Editor de nodos en el inspector* (tabla de anchas X/Y tipo `polygon-editor.ts` con columna tipo recto/curvo): no toca canvas, reutiliza un patrón ya aceptado en spec 02:26, esfuerzo **S**; bueno como fallback, no resuelve «ver y tocar».
- *(b) Botón «suavizar»* (convertir un polígono a curva con tangentes medias): esfuerzo S-M, un clic, control bajo; buen complemento, no sustituto.
- *(c) Solo previsualización del textarea:* no resuelve la queja.

**Recomendación B3 (faseda) — la que pide el humano:**
1. **Fase 1 / MVP → M4**: dibujo de path por clics con segmentos rectos, **reutilizando el motor de B2**. Entrega valor real sin introducir modelo de curvas.
2. **Fase 2 → M3**: clic+arrastrar genera cubics (recta→curva estilo Figma) + asas simétricas editables en el mismo gesto.
3. **Fase 3 → M2** *(requiere aprobación de alcance, §8)*: edición de nodos en canvas (mover/insertar/borrar nodo, romper tangente), empezando restringida a `M/L/C/Q` (los arcos `A` en solo-lectura) para no romper el `d` importado.
- **M1 (pen completo con modifiers) no es el primer hito**: se construye encima de M4+M3 y solo si el humano pide los modifiers. Es el método con peor relación esfuerzo/beneficio para el usuario actual del proyecto.

---

## 4. Recomendación global y orden

> **Nota de ejecución (aprobación humana 2026-12-12):** de este plan se ejecuta **T-S1…T-S5 únicamente** (B1 Opción 1 + B2 (ii) + B3 fase 1 / M4). **T-S6 (curvas), T-S7 (edición de nodos) y T-S8 (evolución (i)) quedan FUERA de esta ronda**: T-S7 además sigue condicionado a aprobación de alcance futura (§8) y T-S8 no está aprobado. El estudio M1-M5 (§3) se conserva como evidencia/histórico.

**B1 → B2 → B3(fases 1-2), con B3 fase 3 condicionada a aprobación de alcance.**

1. **B1 (línea)** primero: es pequeño, autocontenido (graph + rama de render + helper de snapping), es en la práctica un **bug** (§1.1 tabla) y no depende de nada nuevo.
2. **B2 (polígono)** segundo: introduce la máquina de estados de dibujo en el canvas —el riesgo estructural real— pero sobre el caso más simple (polígono cerrado, sin curvas).
3. **B3** entra como estudio ya resuelto: fase 1 = reutilizar el motor de B2 para `M/L/Z`; fase 2 = curvas; fase 3 = edición de nodos con aprobación previa.

---

## 5. Plan de tareas (T-S1…)

> **Nota de ejecución (aprobación humana 2026-12-12):** **solo se ejecutan T-S1, T-S2, T-S3, T-S4 y T-S5.** **T-S6** (curvas), **T-S7** (edición de nodos — además exige aprobación de alcance previa, §8) y **T-S8** (evolución opcional (i), sin aprobar) **quedan fuera de esta ronda** y se documentan aquí como futuros. El orden de ejecución sugerido al final de esta sección se limita en la práctica a T-S1 → T-S2 → T-S3 → T-S4 → T-S5.

| # | Tarea | Gate |
|---|---|---|
| **T-S1** | **B1 · graph + geometría:** setter de extremo `setLineEndpoint(id, 'p1'\|'p2', x, y)` en `graph.ts` (mutación `set-geometry`, valida locked) + helper puro `snapAngle(origin, point, step=45)` en `src/shared/geometry/` con tests colocados; tests de la rama de resize de línea nueva en `transform.test.ts` (horizontal, vertical, invertida, extremo opuesto intacto) | `npm run typecheck` + `npm run lint` + `npm test` |
| **T-S2** | **B1 · canvas:** rama `line` en `drawSelectionBox` (2 handles de extremo, outline del bbox intacto) + `pointerdown`/`pointermove` que mueven un solo extremo (transacción de gesto, 1 undo) + Shift → `snapAngle`; los 7 tipos restantes siguen con la caja de 8 **byte-idéntica**; tests en `canvas.test.ts` | igual que T-S1 + smoke de navegador (§7.4) |
| **T-S3** | **B2 · motor de dibujo en canvas:** estado de modo (`select` vs `draw-polygon`) entrando desde el botón Polygon (`tool-panel.ts:206-223`), draft local + overlay de segmento fantasma (patrón marquee `canvas.ts:363-375`), click por vértice, cierre con Enter / doble-click / clic en el primer vértice, cancelación con Esc; **commit al cerrar** (`addElement` + `setElementGeometry` dentro de **una** transacción → 1 undo); sin elemento a medias ni restos al cancelar | igual que T-S1 |
| **T-S4** | **B2 · teclado y no-regresión:** listener de teclado nuevo (con guarda de inputs, precedente `app.ts:324-359` / ticket 017; Supr en modo dibujo = borrar último borrador, **no** el elemento seleccionado), desactivación del modo al cambiar de herramienta/selección; el botón Polygon **sin** modo sigue insertando el hexágono por defecto (fila spec 02:21 intacta) y `polygon-editor.ts` sin cambios; tests + smoke | igual que T-S1 + smoke |
| **T-S5** | **B3 fase 1 · path por clics (MVP):** reutilizar el motor de T-S3 con geometría `M/L/Z`; generador `d` desde la lista de puntos (con `validatePathData` antes del commit); cierre/cancelación idénticos al polígono; tests de generación y de undo único; el textarea `path-editor.ts` queda intacto | igual que T-S1 + smoke |
| **T-S6** | **B3 fase 2 · curvas estilo Figma:** clic+arrastrar desde un nodo nuevo estira tangente simétrica → `C` (y `S` al continuar), arrastrar un segmento recto existente lo convierte en curva; asas visibles durante el gesto; tests de serialización `d` (symmetric/broken) | igual que T-S1 + smoke |
| **T-S7** | **B3 fase 3 · edición de nodos en canvas** (mover anclas/asas, insertar/borrar nodo; `A` en solo-lectura): modelo editable + serializador `d ← segmentos` + hit-test por distancia en coords documento | **aprobación de alcance previa** (§8) + gates de siempre |
| T-S8 *(opcional)* | B2 evolución (i): modo «drag = radio con N lados» (rueda/teclado durante el arrastre) para polígonos regulares | gates de siempre |

**Orden de ejecución sugerido:** T-S1 → T-S2 → T-S3 → T-S4 → T-S5 → T-S6 → (T-S7 con aprobación) → T-S8 opcional. Cada tarea = 1 commit lógico; al final de cada una: `lint + typecheck + test` en verde (regla de AGENTS.md §3).

---

## 6. Riesgos y mitigaciones

- **Regresión del resize compartido:** la rama de `onPointerMove` (`canvas.ts:837-848`) es común a rect/ellipse/image/group → **ramificar solo para `line`** y dejar el resto byte-idéntico; los tests existentes (`transform.test.ts:126-190`, `canvas.test.ts:721-770`) deben quedar **sin editar sus aserciones**.
- **Handles de línea vs multi-selección:** solo el primario lleva handles (`canvas.ts:484-485, 355`) — mantener esa regla; la caja de 8 de referencias (`data-ref-handle`) no se toca.
- **Sin infraestructura de snapping:** crear `snapAngle` como función pura con tests (patrón `points.ts`); nada de snapping «global» implícito.
- **Transacciones huérfanas en modo dibujo:** un Esc o un pointerup perdido no puede dejar la transacción abierta → reutilizar el cierre idempotente de `endGesture` (`canvas.ts:934-947`) y cancelar la sesión de dibujo en el mismo camino (patrón ya probado con el marquee).
- **Choque con atajos globales** (`app.ts:324-359`: Supr/Borrar borra la selección): en modo dibujo las teclas de sesión (Esc, Enter, Supr) deben consumirse **antes** y con guarda de inputs (precedente ticket 017).
- **Hit-test por bbox insuficiente para nodos** (`canvas.ts:613-636`): para vértices/anclas hará falta hit por **distancia en coords documento** con tolerancia dividida por zoom (`screenToDoc` ya existe).
- **`d` exótico al editar nodos:** paths importados con `A/S/T` → en fase 1/2 no se editan; en fase 3, arcos en solo-lectura (riesgo de romper el `d` con `pathBounds`/`scalePathData`).
- **Espec:** §8 — B1 dentro de spec; B2/B3 añaden operaciones nuevas no listadas → **aprobación humana previa**; fase 3 = `complex path manipulation` (out-of-scope literal en `specs/01:27` / `specs/02:44`).
- **Scope creep** hacia booleans, auto-trace (spec 10) o WASM (spec 08): explícitamente fuera de esta propuesta.
- **MCP futuro (spec 05):** no cambia el modelo de documento (mismos `d`/`points`), pero al añadir modos de dibujo conviene anotar en el ticket 046 que las tools MCP siguen creando por `addElement` y no deben heredar el modo de dibujo del host.

---

## 7. Criterios de aceptación

1. **Línea (044):** con cualquier línea (horizontal, vertical, diagonal, invertida) se arrastra **un extremo** y solo ese se mueve; el opuesto queda exactamente donde estaba; Shift fija el ángulo a 0/45/90°; un arrastre = **una** entrada de undo; mover el cuerpo por el outline y el marquee siguen funcionando.
2. **Polígono (045):** se dibuja un polígono de N vértices con N clics; Enter / doble-click / clic en el primer vértice lo cierra; Esc cancela **sin** dejar elemento ni transacción abierta; el resultado tiene `points` válido (`parsePoints`) y es seleccionable/movable/exportable como cualquier otro; el botón sin modo y el editor de vértices del inspector siguen tal cual.
3. **Path (046, fase 1):** se dibuja un path cerrado por clics sin escribir `d`; el `d` generado pasa `validatePathData`; un dibujo = una entrada de undo; el textarea del inspector lo refleja al terminar.
4. **Gates:** `npm run typecheck` (0), `npm run lint` (0 errors / 0 warnings), `npm test` en verde, y smoke con Playwright: **0 errores de consola, red 100 % localhost** (AGENTS.md §6).
5. **No-regresión:** los tests existentes de resize/selección **no se editan**; los tipos distintos de línea conservan exactamente su comportamiento actual.

---

## 8. Relación con specs, fases y aprobaciones

- **Spec 02 es el contrato:**
  - **B1 (T-S1/T-S2):** *dentro de spec* — arregla «proportions behave predictably» (`specs/02-svg-editor.md:24`); no añade operaciones nuevas. **No requiere aprobación de alcance** (sí, como todo, aprobación humana de la propuesta en sí).
  - **B2 (T-S3/T-S4):** *mejora adicional* — la fila `:21` (alta con defaults) y la fila `:26` (edición en el inspector) **se mantienen intactas**; la herramienta de dibujo es una operación que spec 02 **no lista** → al implementar, añadir la fila correspondiente al spec con **aprobación de alcance**.
  - **B3 fases 1-2 (T-S5/T-S6):** misma situación que B2 (creación de path por puntero, fuera de la lista literal de `:21-26`) → **aprobación de alcance**; no toca «advanced vector editing» todavía.
  - **B3 fase 3 (T-S7):** edición de nodos = *complex path manipulation*, **literalmente out-of-scope** en `specs/02-svg-editor.md:44` y `specs/01-vision-and-scope.md:27` → **requiere aprobación de alcance explícita** (o una enmienda del spec) antes de escribir una línea de código.
- **Spec 04 (librería) / 05 (MCP):** sin cambios de modelo (mismas propiedades `d`/`points`); anotar la no-herencia de modos de dibujo en el ticket 046 (§6).
- **Fases:** nada de esto reabre fases cerradas; se tramita como tickets **044/045/046** con `fase_origen: formas-ajustes` (ver §9). El estado de fase se toca en `plan/README.md` solo cuando el humano apruebe y se ejecuten.
- **Spec 07 (M1/M5):** no hay fila de milestone para herramientas de dibujo; si B2/B3 se aprueban, documentar el avance en el milestone que corresponda al cierre de los tickets (sin editar los planes cerrados: regla de AGENTS.md §5).

---

## 9. Tickets de este plan

| Ticket | Tipo | Prioridad | Bloque |
|---|---|---|---|
| `044` | bug | media-alta | B1 — resize de línea como caja (T-S1/T-S2) |
| `045` | mejora | media | B2 — dibujo directo de polígono (T-S3/T-S4, opcional T-S8) |
| `046` | mejora | media-alta | B3 — estudio §3 + fases 1-2 (T-S5/T-S6), fase 3 (T-S7) previa aprobación |

Campos comunes: `fase_origen: formas-ajustes`, `fecha_creacion: 2026-12-12`, `etiquetas: ui,canvas`, `notas: Plan propuesto: plan/shape-editing-improvements.md (pendiente de aprobación humana)`.

---

## Verification evidence (2026-12-12)

**Commits (`git log --oneline 5894772..e41663e`):**

```
e41663e feat(canvas): dibujo de path por clics M/L/Z (T-S5)
ac57bac feat(canvas): teclado del modo dibujo con guarda de inputs (T-S4)
2b46457 feat(canvas): modo de dibujo click-click para poligonos (T-S3)
4c4d601 feat(canvas): handles de extremo para lineas con snap 45 (T-S2)
dceea44 feat(canvas): setter de extremos de linea y snapAngle 45 (T-S1)
```

**Gates finales:** `tsc --noEmit` 0 errores · `npm run lint` 0 errors / 0 warnings · **843/843 tests en verde (29 archivos)** · Prettier OK.

**Checks por tarea:**

| # | Commit | Evidencia |
|---|---|---|
| **T-S1** | `dceea44` | `setLineEndpoint` + `snapAngle` 45° + semántica de resize de línea corregida (ancla fija, orientación preservada) · +17 tests |
| **T-S2** | `4c4d601` | 2 handles de extremo en canvas + Shift snap · 7 tipos con caja de 8 intacta · smoke 18/18 (p1 fijo, snap 164.256°→180° distancia conservada, 1 undo) |
| **T-S3** | `2b46457` | máquina de estados `draw-polygon` (click-click, segmento fantasma, cierre clic-primero/doble-click, cancel sin restos, 1 undo) · smoke 34/34 |
| **T-S4** | `ac57bac` | teclado Enter/Esc/Supr con guarda de inputs · desactivación en cambio herramienta/selección · Supr borra borrador no la selección · smoke 45/45 |
| **T-S5** | `e41663e` | modo `draw-path` con generador `buildPathData` (`M/L/Z`) + gate `validatePathData` antes del commit · motor compartido con polígono · textarea path-editor intacto · smoke (d exacto medido, undo único, validación rechaza basura) |

**Fuera de alcance (siguen sin ejecutar):** **T-S6** (curvas estilo Figma), **T-S7** (edición de nodos — requiere aprobación de alcance previa, §8) y **T-S8** (drag-radius, sin aprobar).

**Pendiente de revisión:** aceptación humana de los 3 flujos (línea/patrón/path).
