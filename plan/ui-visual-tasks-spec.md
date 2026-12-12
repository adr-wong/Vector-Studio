# Spec de implementación — UI Visual Layer (T-V3…T-V8 / tickets 032–037)

Fuente de diseño: **`plan/ui-visual-layer.md`** (brief verbatim del modelo externo — ES el
diseño; transcribir, no reinterpretar). Este archivo solo convierte el brief en pasos
quirúrgicos; no introduce diseño nuevo.

**Estado base verificado** (commit `4070688`, árbol limpio, 2026-12-12):

- T-V1/T-V2 (tickets 030/031) ya aplicados: `body { margin: 0 }`, bloque `:root` con los
  tokens `--vs-*` y `button { font: 500 13px … }` viven en `src/host/ui/layout.ts`
  (`RESPONSIVE_CSS`, ~líneas 43–72). **T-V3 asume esos tokens existentes.**
- Suite en verde: **720 tests / 26 archivos**. Gates de cada tarea:
  `npm run lint` · `npm run typecheck` · `npm test` (≥720, sin borrar tests) ·
  `npm run format` · smoke de navegador con 0 errores de consola. `npx tsc -p scripts` solo
  si se toca `scripts/`.
- Las líneas citadas son las de este commit; si un archivo cambia, localiza por **ancla**
  (texto exacto), no por número.

**Orden de ejecución:** 032 → 033 → 034 → 035 → 036 → 037, secuencial. T-V4 y T-V7
**consumen** las clases `.vs-btn` que define T-V3; no ejecutarlos antes.

**Regla de estilo (heredada, aplica a TODAS las tareas):**

- **(a)** Cero hex/px **nuevos** en `style.cssText` → solo `var(--vs-*)` y clases `.vs-*`.
  El hex/px vive en hojas de estilos inyectadas (`RESPONSIVE_CSS` en `layout.ts`, bloques
  `<style>` locales) — ahí es donde el propio brief pone los suyos. Si un paso necesita un
  valor con px, va a la hoja, no al cssText.
- **(b)** Pestañas: `role="tab"` + `aria-selected`; el estado activo sale de ese atributo
  (CSS vía `[aria-selected="true"]`), nunca de una clase hardcodeada ni de estilos inline.
- **(c)** Conservar TODOS los ids `vs-*`/`data-*` existentes (contrato con smoke test,
  `scripts/phase5-export-validation.ts` y checks de fase); solo aditivos.
- **(d)** Sin framework. Iconos = SVG inline.
- **(e)** Los gates de arriba en verde por tarea.

**Contratos de tests que condicionan esta spec** (verificado leyendo los tests; NO se
editan salvo donde se indica explícitamente):

- `src/host/ui/panels/tool-panel.test.ts` localiza botones por `textContent` EXACTO
  (`'Delete'`, `'Duplicate'`, `'Izq.'`, `'Centro'`, `'Der.'`, `'Arriba'`, `'Medio'`,
  `'Abajo'`, `'Distribuir horizontal'`, `'Distribuir vertical'`) dentro de `root` y comprueba
  `.disabled`. → Los botones de la toolbar deben conservar su etiqueta como texto en el DOM
  (solución: `<span class="vs-sr-only">Etiqueta</span>` + icono + `title`).
- `src/host/ui/panels/library-panel.test.ts` clickea `[data-action="…"]` (open, insert,
  apply, rename, duplicate, export, delete) **dentro de la fila** y comprueba
  `#vs-lib-panel h3` (línea 125) → menú dentro de la fila (oculto vale: `querySelector` y
  `.click()` funcionan con `hidden` en jsdom) y **única edición de test de toda la spec**.
- `src/host/ui/canvas.test.ts` no afirma nada del rect de fondo ni del wrapper → pintar la
  página con clase CSS es seguro.

---

### T-V3 — Variantes de botón `.vs-btn` y jerarquía del header (ticket 032)

**Archivos a tocar:**

- `src/host/ui/layout.ts` → `const RESPONSIVE_CSS` (bloque que empieza ~línea 43).
- `app.ts` → construcción del header (~líneas 273–358: `exportBtn`, `exportDialogBtn`,
  `saveToLibraryBtn`, `clearBtn` y sus `header.appendChild`).
- `src/host/ui/panels/export-dialog.ts` → **solo** el JSDoc de decisión rápida (~líneas
  5–11), para que deje de mentir tras el cambio.
- `scripts/phase5-export-validation.ts` → **solo** `recipeRegression` (~líneas 881–930),
  según la opción elegida en la DECISIÓN PENDIENTE #1 (ver Paso 3).

**NO tocar:** ids `vs-export-dialog-btn`, `vs-save-to-library`, `vs-status`; el
comportamiento de `ExportDialog` (open/close/formatos/guards/`vs-export-*`); el
`EMPTY_DOCUMENT_MESSAGE`; el handler y el guard de vacío del export rápido (se mueven, no
se reescriben); estilos inline de `#vs-dock-toggle` (app.ts ~214–218); botones de
toolbar/tool-panel (T-V4), de librería (T-V7) y de preview; `src/host/ui/export.ts`;
`storage.ts`.

**Spec:**

1. **CSS de variantes (verbatim del brief, plan líneas 53–61).** Añadir al final de
   `RESPONSIVE_CSS`, después del bloque `:root`:

   ```css
   .vs-btn { height: 28px; padding: 0 10px; border: 1px solid transparent; border-radius: var(--vs-radius); background: transparent; color: var(--vs-text); font: 500 13px system-ui, sans-serif; cursor: pointer; }
   .vs-btn:hover:not(:disabled) { background: #f1f5f9; }
   .vs-btn:focus-visible { outline: 2px solid var(--vs-accent); outline-offset: 1px; }
   .vs-btn:disabled { color: #94a3b8; cursor: not-allowed; }
   .vs-btn--outline { border-color: var(--vs-border-strong); background: #fff; }
   .vs-btn--primary { background: var(--vs-accent); color: #fff; }
   .vs-btn--primary:hover:not(:disabled) { background: #1d4ed8; }
   .vs-btn--danger:hover:not(:disabled) { background: #fef2f2; color: var(--vs-danger); }
   header .vs-btn--outline { background: rgba(255,255,255,.08); border-color: rgba(255,255,255,.18); color: #fff; }
   ```

   - Transcripción literal: **no añadir ni quitar reglas** de ese bloque (los hex de ahí
     son del brief y viven en la hoja inyectada, permitido por la regla (a)).
   - **No existe `.vs-btn--ghost` en el brief**: "ghost" = `.vs-btn` base (borde
     transparente, fondo solo en hover). NO crear la clase `--ghost`.
   - La regla `header .vs-btn--outline` resuelve el outline en cabecera oscura. Para
     danger en header oscuro ver Paso 2c (DECISIÓN PENDIENTE #2).

2. **Aplicar variantes en el header (`app.ts`).** En cada uno de los tres botones: borrar
   el bloque `style.cssText` completo (lleva hex y `margin-left: 10px`) y sustituirlo por
   `className`. El `margin-left` no hace falta reponerlo: el `<header>` ya tiene
   `gap: 12px` (layout.ts ~línea 110). Ids, `textContent` y listeners quedan intactos.

   - **2a. `saveToLibraryBtn`** (~317–324, ancla `saveToLibraryBtn.style.cssText`):

     ```ts
     saveToLibraryBtn.className = 'vs-btn vs-btn--outline';
     ```

     (borrar el `style.cssText` con `border: 1px solid #2563eb; … #eff6ff …`; conservar
     `id = 'vs-save-to-library'`, `textContent = 'Save to library'` y el listener).

   - **2b. `exportDialogBtn`** (~306–313, ancla `exportDialogBtn.style.cssText`):

     ```ts
     exportDialogBtn.className = 'vs-btn vs-btn--primary';
     ```

     (es el **único** primario del header; conservar `id = 'vs-export-dialog-btn'`,
     `textContent = 'Export…'` y `addEventListener('click', () => exportDialog.open(exportDialogBtn))`).

   - **2c. `clearBtn`** (~342–348, ancla `clearBtn.style.cssText`):

     ```ts
     clearBtn.className = 'vs-btn vs-btn--danger';
     ```

     (conservar `textContent = 'Borrar todo'`, el `window.confirm` y el handler).
     **Pero** el color base de `.vs-btn` es `var(--vs-text)` (casi negro) → ilegible sobre
     el header `#0f172a`. El brief solo da CSS de header para `--outline`. Elegir antes de
     compilar la **DECISIÓN PENDIENTE #2** y añadir la regla elegida junto al bloque del
     Paso 1:

     - **Opción A (header coherente):**
       ```css
       header .vs-btn--danger { color: rgba(255,255,255,.85); background: rgba(255,255,255,.08); border-color: rgba(255,255,255,.18); }
       header .vs-btn--danger:hover:not(:disabled) { background: rgba(220,38,38,.20); color: #fca5a5; }
       ```
     - **Opción B (literal del brief):**
       ```css
       header .vs-btn--danger { color: rgba(255,255,255,.85); }
       ```
       (el hover global `background: #fef2f2; color: var(--vs-danger)` del Paso 1 actúa
       tal cual → chip claro con texto rojo sobre cabecera oscura).

3. **Consolidar "Export SVG" dentro de "Export…"** — ejecutar SOLO la rama elegida en la
   **DECISIÓN PENDIENTE #1**:

   - **Rama A — un solo botón (cero UI nueva):**
     1. Eliminar de `app.ts` el bloque completo de `exportBtn` (líneas ~273–300: desde
        `const exportBtn = document.createElement('button');` hasta el cierre de su
        `addEventListener`, incluido el comentario "Export button in header.") y la línea
        `header.appendChild(exportBtn);` (~338). **Mover** la lógica de guard vacío no es
        necesaria: el diálogo ya tiene el mismo guard (`refreshValidity` → confirm
        deshabilitado + mensaje en `#vs-export-error`) y SVG es el formato por defecto
        (radio `vs-export-format-svg` viene `checked`).
     2. Actualizar el JSDoc de `export-dialog.ts` (~líneas 5–11): la nota "the direct
        `Export SVG` button … stays exactly as it is" pasa a documentar que el header tiene
        un único botón `Export…` que abre este diálogo (fallback ya no pendiente).
     3. `scripts/phase5-export-validation.ts`, `recipeRegression` (~881–930): los dos
        `page.getByRole('button', { name: 'Export SVG', exact: true })` (líneas 891 y 914)
        dejan de existir. Reemplazar por:
        - caso vacío: `page.click('#vs-export-dialog-btn')` y assert del mensaje en
          `#vs-export-error` (contiene "documento está vacío") + 0 downloads, en lugar del
          assert de `#vs-status`;
        - caso con contenido: click `#vs-export-dialog-btn` → `page.click('#vs-export-confirm')`
          → el resto del assert de download/`<svg` sin cambios.
     4. `PREEXISTING_IDS` no contiene `vs-export-dialog-btn`, pero el id se conserva igual
        (regla (c)) — nada que cambiar ahí.
   - **Rama B — menú desplegable bajo "Export…":**
     1. En `app.ts`, envolver `exportDialogBtn` en un contenedor (único padre con
        `position: relative` para anclar el menú):
        ```ts
        const exportWrap = document.createElement('div');
        exportWrap.style.cssText = 'position: relative; display: flex;'; // sin px/hex ✓
        ```
        `exportWrap.appendChild(exportDialogBtn)` en lugar de `header.appendChild(exportDialogBtn)`.
     2. Crear el menú (CSS compartido: el bloque `.vs-menu*` del Paso 3.3 se añade SIEMPRE
        en `RESPONSIVE_CSS`, porque T-V7 lo reutiliza):
        ```html
        <!-- estructura DOM a crear en TS -->
        <div id="vs-export-menu" class="vs-menu" role="menu" hidden>
          <button type="button" class="vs-menu-item" role="menuitem">Export SVG</button>
          <button type="button" class="vs-menu-item" role="menuitem">Más formatos…</button>
        </div>
        ```
        - `exportDialogBtn` gana `aria-haspopup="menu"` y `aria-expanded="false"/"true"`.
        - Item 1: **mover aquí, sin reescribir**, el listener de `exportBtn` (el guard de
          documento vacío con `EMPTY_DOCUMENT_MESSAGE` en `#vs-status` y el
          `exporter.download(...)` con timeout de status — todo tal cual, `exporter` ya
          está en scope).
        - Item 2: `exportDialog.open(exportDialogBtn)` y cierre del menú.
        - Cerrar el menú con: click fuera (`pointerdown` documental añadido al abrir y
          quitado al cerrar — emparejar para no acumular listeners) y `Escape`.
     3. Bloque CSS a añadir a `RESPONSIVE_CSS` (en ambas ramas, para que T-V7 lo reutilice):

        ```css
        .vs-menu { position: absolute; z-index: 40; min-width: 160px; padding: 4px; display: flex; flex-direction: column; background: var(--vs-surface); border: 1px solid var(--vs-border-strong); border-radius: var(--vs-radius); box-shadow: 0 8px 24px rgba(15, 23, 42, 0.18); }
        .vs-menu[hidden] { display: none; }
        .vs-menu-item { padding: 6px 8px; border: none; background: transparent; color: var(--vs-text); font: 500 13px system-ui, sans-serif; text-align: left; cursor: pointer; border-radius: var(--vs-radius); }
        .vs-menu-item:hover { background: #f1f5f9; }
        .vs-menu-item--danger { color: var(--vs-danger); }
        .vs-menu-item--danger:hover { background: #fef2f2; }
        ```

        (Nota: `.vs-menu[hidden]` es obligatorio — sin él, `display:flex` de la clase
        anula el atributo `hidden`.)
     4. `scripts/phase5-export-validation.ts`: los dos clicks pasan a ser
        `#vs-export-dialog-btn` → click del item `Export SVG` (menú abierto) → mismo assert
        de download. El assert de "vacío" sigue valiendo igual (`#vs-status` conserva el
        mensaje en esta rama — solo hay que abrir el menú antes del click).

**Regla de estilo:** reglas globales (a)–(e); hex de Paso 1/3 solo en la hoja inyectada;
ids `vs-save-to-library`, `vs-export-dialog-btn`, `vs-status` intactos.

**Aceptación** (Playwright sobre `npm run dev`, 1366×768):

- `document.querySelectorAll('header .vs-btn').length === 3` y **exactamente 1** con
  `getComputedStyle(btn).backgroundColor === 'rgb(37, 99, 235)'` (es `#vs-export-dialog-btn`
  con texto "Export…").
- `#vs-save-to-library`: `className` contiene `vs-btn--outline`; background =
  `rgba(255, 255, 255, 0.08)`; `color = rgb(255, 255, 255)`; border-color =
  `rgba(255, 255, 255, 0.18)`.
- Ningún botón del header con background `rgb(255, 255, 255)` (blanco sólido) — antes los
  tenían los 4.
- "Borrar todo": `className` contiene `vs-btn--danger`; en reposo su background NO es
  `rgb(254, 242, 242)` (el bloque rojo actual) y su color de texto NO es `rgb(153, 27, 27)`;
  al hacer hover, el texto pasa a la familia roja (valor según opción #2 elegida).
- Rama A: `getByRole('button', { name: 'Export SVG' })` → 0; exportar desde el diálogo
  descarga `*.svg`. Rama B: click en "Export…" despliega menú con 2 items; "Export SVG"
  descarga igual que antes; con documento vacío: 0 downloads + mensaje en `#vs-status`.
- `npm test` ≥720 verdes (ningún test de app.ts existe; no se edita ningún test en T-V3),
  lint/typecheck/format verdes, smoke 0 errores de consola.

**DECISIONES:** (resueltas 2026-12-12 por el humano)

- **DECISIÓN RESUELTA (2026-12-12):** 1 — se elige **A**. Un solo botón primario "Export…" que abre el diálogo existente (retocar `recipeRegression` de `scripts/phase5-export-validation.ts`).
- **DECISIÓN RESUELTA (2026-12-12):** 2 — se elige **A**. Texto `rgba(255,255,255,.85)` + hover `rgba(220,38,38,.20)` translúcido.

---

### T-V4 — Toolbar de una sola fila con iconos ghost y popover Organizar (ticket 033)

**Archivos a tocar:**

- `src/host/ui/panels/tool-panel.ts` → `STRIP_CSS`/`ensureStripStyles` (~40–79), `build()`
  (~116–353) y el `cssText` del root (~96–105). `updateActions` (~366–404) solo si la
  rama B necesita el toggle de visibilidad.
- `src/host/ui/layout.ts` → `RESPONSIVE_CSS` (reglas nuevas: `#vs-toolbar`, `.vs-sr-only`,
  `.vs-popover`, `.vs-align-wrap`).

**NO tocar:** la lógica de handlers de arrange (align/distribute/group…), la lógica de
`disabled` de `updateActions` (salvo el toggle de visibilidad de la rama B), el
`textContent` de ningún botón (contrato con `tool-panel.test.ts`), el orden de la sección
arrange al final del root, la clase `vs-tool-arrange`, `STRIP_STYLE_ID`, ids/estructura de
`#vs-toolbar`, `preview.ts`, paneles de dock/librería, `app.ts`.

**Spec:**

1. **Strip a una fila (`STRIP_CSS`, tool-panel.ts ~40–70):**
   - Cambiar las tres apariciones de `flex-wrap: wrap !important;` →
     `flex-wrap: nowrap !important;` (root, secciones y subcontenedores).
   - **Borrar** la regla `#vs-toolbar .vs-tool-arrange { flex-basis: 100% !important; }`
     (la arrange ya no tiene fila propia).
   - Cambiar el divisor `background: #cbd5e1 !important;` →
     `background: var(--vs-border-strong) !important;` (los divisores `:empty` ya son
     hairlines verticales de 1px — se conservan tal cual, cumplen el brief).
   - Añadir estilos base del root (inyectados siempre, también para los tests que montan
     fuera de `#vs-toolbar`):

     ```css
     .vs-tool-root { display: flex; flex-direction: row; align-items: center; gap: 8px; padding: 4px 8px; background: transparent; border: none; border-radius: 0; min-width: 200px; flex-wrap: nowrap; }
     ```

2. **Fondo blanco + borde inferior de la tira (`layout.ts`, `RESPONSIVE_CSS`):**

   ```css
   #vs-toolbar { background: var(--vs-surface); border-bottom: 1px solid var(--vs-border); }
   ```

   (Va en la hoja, no en el `cssText` inline de `#vs-toolbar`, por la regla (a): el
   inline actual no define `background`/`border-bottom`, así que no hay conflicto.)

3. **Root del panel (tool-panel.ts ~95–105):** borrar el `cssText` entero (tarjeta gris:
   `#f1f5f9`, borde `#cbd5e1`, radio `8px`, `padding: 12px`) y sustituir por
   `this.root.className = 'vs-tool-root';`.

4. **Eliminar etiquetas de grupo y título:**
   - Borrar el bloque del `h3` "Tools" (~117–121).
   - Borrar `addLabel` "Add element" (~126–130, creación y `appendChild`) — conservar el
     `addSection` wrapper (la estructura de profundidad la usa `STRIP_CSS`).
   - Borrar `actLabel` "Actions" (~156–161).
   - Borrar `arrangeLabel` "Organizar" (~271–274, creación y `appendChild`) — conservar
     `arrangeSection` con su clase `vs-tool-arrange`.

5. **Botones ghost con icono + tooltip + etiqueta accesible.** Definir en `RESPONSIVE_CSS`
   (layout.ts):

   ```css
   .vs-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
   ```

   Envolvente de icono a insertar como primer hijo de CADA botón de la toolbar
   (`insertAdjacentHTML('afterbegin', …)`), con `viewBox 0 0 24 24`, trazo
   `currentColor` (así hereda el color ghost/hover/disabled del botón):

   ```html
   <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><!-- TRAZO DEL ICONO --></svg>
   ```

   Por botón, en este orden: icono → `<span class="vs-sr-only">ETIQUETA EXACTA</span>`;
   y `btn.title = 'ETIQUETA EXACTA'` (tooltip). La ETIQUETA EXACTA es la que el botón
   tiene hoy (es el contrato con los tests, ver contrato arriba):

   | Grupo | Botones → etiqueta exacta |
   |---|---|
   | Añadir (6, de `ADDABLE_ELEMENT_TYPES` + `ADD_LABELS`) | Rectangle, Ellipse, Line, Path, Polygon, Text |
   | Acciones (8, `makeBtn`) | Undo (Ctrl+Z), Redo (Ctrl+Y), Duplicate, Delete, Bring to front, Send to back, Group, Ungroup |
   | Arrange (8, `makeArrangeBtn`) | ver Paso 6/7 según rama |

   - **Añadir** (~134–147): borrar `btn.style.cssText = …`; `btn.className = 'vs-btn'`;
     `btn.title = ADD_LABELS[type]`; insertar icono + sr-only. Handler intacto.
   - **`makeBtn`** (~167–180): borrar `b.style.cssText = …`; `b.className = 'vs-btn'`;
     `b.title = label`; insertar icono + sr-only con `label`. Handler/disabled intactos.
     (No tocar el bucle de `opacity`/`cursor` de `updateActions`.)
   - **Iconos:** qué trazo lleva cada botón → **DECISIÓN PENDIENTE #3**. La tabla anterior
     fija el nombre semántico por botón; el trazo se rellena cuando el humano elija la
     fuente. Requisito mínimo del trazo: `16×16` render, sin relleno, `stroke=currentColor`
     (Lucide cumple: `square`, `circle`, `minus`, `pen-tool`/`spline`, `triangle`/`polygon`,
     `type`, `undo-2`, `redo-2`, `copy`, `trash-2`, `bring-to-front`, `send-to-back`,
     `group`, `ungroup`, `align-horizontal-distribute-center`… si elige esa opción).

6. **"Organizar" — DECISIÓN PENDIENTE #4.** Ejecutar SOLO una rama; ambas conservan los
   8 botones con su `textContent` exacto y su lógica de `disabled` (tests intactos).

   - **Rama A — botón "Align ▾" + popover:**
     1. En `RESPONSIVE_CSS` añadir:

        ```css
        .vs-align-wrap { position: relative; display: flex; }
        .vs-popover { position: absolute; top: 100%; left: 0; margin-top: 4px; z-index: 40; min-width: 208px; padding: 8px; display: flex; flex-direction: column; gap: 6px; background: var(--vs-surface); border: 1px solid var(--vs-border-strong); border-radius: var(--vs-radius); box-shadow: 0 8px 24px rgba(15, 23, 42, 0.18); }
        .vs-popover[hidden] { display: none; }
        ```

     2. En `build()`, donde hoy va `arrangeSection`: crear
        `alignWrap.className = 'vs-align-wrap'` con (i) trigger
        `className = 'vs-btn'`, `textContent = 'Align ▾'` (texto visible literal del
        brief), `title = 'Organizar'`, `aria-haspopup="menu"`, `aria-expanded="false"`;
        (ii) `popover.className = 'vs-popover'`, `popover.hidden = true`.
     3. Mover **sin reescribir** `alignH`, `alignV` y `distributeBtns` (con sus grids
        `alignGrid` y sus `makeArrangeBtn`) dentro de `popover`. `arrangeWrap` (con la
        clase `vs-tool-arrange`) se appendea al root al final, como hoy.
     4. Toggle en el click del trigger: `popover.hidden` ↔ `aria-expanded`
        (`"true"/"false"`). Cerrar con click fuera y `Escape` (listener documental
        añadido al abrir / quitado al cerrar — emparejar, sin fugas).
     5. `makeArrangeBtn` (~276–296): borrar `b.style.cssText = …` y usar
        `b.className = 'vs-btn'`. Conservar `b.textContent = label`, `b.title`, el handler
        y `b.disabled = true` inicial. (En el popover hay espacio: los 8 quedan con texto
        visible, como hoy.)
   - **Rama B — grupo solo con ≥2 seleccionados:**
     1. `alignH`, `alignV`, `distributeBtns` y los 8 `makeArrangeBtn` se quedan donde
        están, dentro de `arrangeSection` (sin popover, sin trigger).
     2. Los 8 botones pasan a **icono + sr-only** igual que el Paso 5 (con sus etiquetas
        exactas en el span; sus `title` en español ya existen y se conservan) — obligatorio
        para que la fila quepa en 1 línea.
     3. `makeArrangeBtn`: borrar `b.style.cssText`, `b.className = 'vs-btn'`.
     4. En `updateActions()` (~366–404), añadir al final:
        `this.arrangeSection.hidden = this.selection.size < 2;`
        (requiere elevar `arrangeSection` a campo privado `private arrangeSection!: HTMLDivElement;`).
        La lógica de `disabled` de los 8 botones **no se toca** (los tests la ejercitan).

7. **Ancho del root:** conservar `min-width: 200px` (ya vive en `.vs-tool-root`).

**Regla de estilo:** reglas globales (a)–(e); ningún `cssText` nuevo con hex/px (iconos y
sr-only van por clase/atributos); `#vs-toolbar`, `vs-tool-arrange`, `STRIP_STYLE_ID`
intactos; `textContent` de botones intacto.

**Aceptación** (Playwright, `npm run dev`):

- @1366×768: `#vs-toolbar` → `getBoundingClientRect().height ≤ 40` **y**
  `scrollWidth ≤ clientWidth` (1 fila, sin scroll horizontal) — medir también con 2
  elementos seleccionados.
- `#vs-toolbar` no contiene texto visible de grupo: no existe nodo con
  `textContent.trim()` ∈ {'Tools', 'Add element', 'Actions', 'Organizar'} fuera de
  `.vs-sr-only` (para 'Organizar': en rama A el trigger visible es "Align ▾").
- Todos los `#vs-toolbar button` tienen `title` no vacío y al menos un hijo `<svg>`.
- Divisores: `#vs-toolbar > div > div:empty` → ≥2 elementos, `width` computado `1px`,
  `background-color` `rgb(203, 213, 225)`.
- Flujo (ambas ramas): clic en el botón accessible-name "Rectangle" → hay 1 rect;
  seleccionar 2 rects → (rama A) "Align ▾" abre popover → clic "Izq." → ambos `x` iguales,
  y un solo paso de undo lo restaura; (rama B) el grupo `Organizar` está visible solo con
  ≥2 seleccionados y oculto con 0/1.
- `npm test` en verde **sin editar** `tool-panel.test.ts` (8 tests), lint/typecheck/format,
  smoke 0 errores de consola.

**DECISIONES:** (resueltas 2026-12-12 por el humano)

- **DECISIÓN RESUELTA (2026-12-12):** 3 — se elige **B**. Paleta Lucide copiada a mano (24×24, stroke 2).
- **DECISIÓN RESUELTA (2026-12-12):** 4 — se elige **A**. Botón `Align ▾` con popover, disabled con <2 seleccionados.

---

### T-V5 — Hoja y canvas: gris de área de trabajo, página con sombra y fit completo (ticket 034)

**Archivos a tocar:**

- `src/host/ui/canvas.ts` → `cssText` del wrapper (~120–132), rect de fondo en `render()`
  (~280–288) y método nuevo `fitToPage` (junto a `setZoom`/`setPan`, ~161–215).
- `src/host/ui/layout.ts` → `RESPONSIVE_CSS` (regla `.vs-page`) y `cssText` de
  `canvasPane` (~143–147) y del `body` row (~129–134) — solo borrando `gap`.
- `app.ts` → líneas ~91–92 (restauración de zoom/pan).

**NO tocar:** `src/host/ui/preview.ts` (el brief no lo menciona); serializadores de export
(`export.ts`, `export-dialog.ts`, `pdf-export.ts` — el rect de página es chrome del canvas
en runtime, **nunca** debe colarse en un SVG exportado); handlers de puntero/zoom
existentes (`zoomBy`, `panBy`, `screenToDoc`); `storage.ts` (el contrato de
`Settings.zoom/panX/panY` y sus tests se mantienen); las clases `vs-canvas-*`; el padding
de 12px del `body` row y `mainTabsHost` (el brief solo habla del área alrededor de la
hoja); ids.

**Spec:**

1. **Wrapper → sangre contra toolbar/dock (canvas.ts ~120–132).** Reemplazar el `cssText`
   entero por:

   ```ts
   this.wrapper.style.cssText = `
     position: relative;
     width: 100%;
     height: 100%;
     box-sizing: border-box;
     overflow: hidden;
     background: var(--vs-canvas-bg);
     border: none;
     border-radius: 0;
     touch-action: none;
   `;
   ```

   (desaparecen `#f8fafc`, `1px solid #cbd5e1` y `border-radius: 8px` → cero hex nuevo,
   solo token.) `.vs-canvas-wrapper` y el resto de `CLASSES` intactos.

2. **Página con borde (canvas.ts, `render()` ~280–288).** Al rect de fondo (`bg`), tras
   crearlo, añadir **aditivamente**:

   ```ts
   bg.classList.add('vs-page');
   bg.setAttribute('vector-effect', 'non-scaling-stroke');
   ```

   (conservar `fill="#ffffff"`, `pointer-events="none"` y el resto de atributos tal cual.)
   Y en `RESPONSIVE_CSS` (layout.ts):

   ```css
   .vs-page { stroke: var(--vs-border-strong); stroke-width: 1; filter: drop-shadow(0 2px 6px rgba(15, 23, 42, 0.12)); }
   ```

   - "su borde" = `--vs-border-strong` (token del brief) — decidido.
   - "sombra suave": los valores exactos **no** los fija el brief → DECISIÓN PENDIENTE #5
     (sustituir la función `drop-shadow(...)` por la opción elegida).
   - `vector-effect: non-scaling-stroke` mantiene el borde en 1px de pantalla aunque se
     haga zoom. El `drop-shadow` sí escala con el zoom (vive en el espacio del usuario):
     limitación aceptada, no "arreglar".

3. **A sangre contra toolbar y dock (layout.ts).** El brief exige que el canvas toque la
   toolbar (arriba) y el dock (derecha); hoy los separan dos gaps:
   - En el `cssText` de `canvasPane` (~143–147): **borrar** la propiedad `gap: 8px;`
     (gap por defecto = 0; no se reemplaza por otro valor → ningún px nuevo).
   - En el `cssText` del `body` row (~129–134): **borrar** la propiedad `gap: 12px;`
     (default 0). Conservar `padding: 12px` y todo lo demás.
   - Con T-V4 aplicado, `#vs-toolbar` ya lleva `border-bottom` → el gris del wrapper
     empieza exactamente bajo él, y el wrapper toca `border-left` del dock (T-V6).

4. **Fit de página completa con margen al abrir.**
   - En `canvas.ts`, añadir el método público (la llamada exacta que pide el ticket):

     ```ts
     /**
      * Fit the whole page into the visible area with a margin (UI visual T-V5).
      * The viewBox already maps the document with preserveAspectRatio="meet"
      * (scale `cover`), so the needed zoom is `fit / cover` and the pan centers
      * the page: pageCenter → viewBoxCenter → screen center.
      */
     fitToPage(margin = 24): void {
       const doc = this.graph.getDocument();
       const rect = this.svg.getBoundingClientRect();
       const cw = rect.width;
       const ch = rect.height;
       if (cw <= 0 || ch <= 0) return; // pane oculto (mainTab preview) → no-op
       const fit = Math.min((cw - 2 * margin) / doc.width, (ch - 2 * margin) / doc.height);
       const cover = Math.min(cw / doc.width, ch / doc.height);
       if (fit <= 0 || cover <= 0) return;
       this.zoom = Math.min(5, Math.max(0.1, fit / cover)); // mismos límites que zoomBy
       this.panX = (doc.width / 2) * (1 - this.zoom);
       this.panY = (doc.height / 2) * (1 - this.zoom);
       this.updateViewportTransform();
     }
     ```

     (`margin = 24` → 24px por lado; múltiplo de 4 según la regla de espaciado del brief.
     Se añade como parámetro por si el humano quiere otro valor.)
   - En `app.ts`, **reemplazar** las líneas ~91–92:

     ```ts
     canvas.setZoom(settings.zoom);
     canvas.setPan(settings.panX, settings.panY);
     ```

     por:

     ```ts
     // T-V5: al abrir, fit de la página completa con margen (el zoom/pan persistido
     // ya no se restaura; Settings.zoom/panX/panY siguen guardándose — contrato de
     // storage.ts intacto).
     canvas.fitToPage(24);
     ```

     (No añadir fit en resize ni en cambios de tab: el brief solo dice "al abrir".)

**Regla de estilo:** reglas globales (a)–(e); tokens `--vs-canvas-bg`, `--vs-border-strong`
del `:root` existente; ids y clases `vs-canvas-*` intactos.

**Aceptación** (Playwright; limpiar `localStorage` antes de cada captura):

- @1366×768 y @1280×720, perfil nuevo:
  - `.vs-canvas-wrapper` → `background-color: rgb(226, 232, 240)` (= `#e2e8f0`),
    `border-radius: 0px`, `border-top-width: 0px`.
  - Existe exactamente 1 rect con clase `.vs-page`; su `stroke-color` computado =
    `rgb(203, 213, 225)` y `filter` ≠ `none`.
  - BoundingBox de `.vs-page` contenido en el del wrapper con **≥16px de margen en los
    cuatro lados** (esperado 24 en el eje que ajusta el fit): la página completa visible,
    centrada, sin flotar pequeña ni cortarse por abajo (capturas 01/04 resueltas).
- Regresión de zoom persistido: con la app abierta, `__vs.canvas.setZoom(0.5);
  __vs.canvas.setPan(40, 40)` + un cambio de documento (para que `persistSettings` guarde)
  + reload → tras recargar, la página vuelve a estar completa con márgenes (el fit
  prevalece sobre el `0.5` guardado).
- Sin scroll vertical: `document.documentElement.scrollHeight <= window.innerHeight`.
- El rect `.vs-page` **no** aparece en un SVG exportado (abrir `export.ts` →
  `serializeDocumentToSvg` no referencia `vs-page`).
- `npm test` ≥720 verdes sin editar tests (`canvas.test.ts` no afirma del rect de fondo),
  lint/typecheck/format, smoke 0 errores de consola.

**DECISIONES:** (resueltas 2026-12-12 por el humano)

- **DECISIÓN RESUELTA (2026-12-12):** 5 — se elige **S1**. `drop-shadow(0 1px 2px rgba(15,23,42,.10))`.

---

### T-V6 — Dock como panel: pestañas texto con subrayado y sin tarjeta tintada (ticket 035)

**Archivos a tocar:**

- `src/host/ui/layout.ts` → `RESPONSIVE_CSS` (dock, `.vs-tablist`, `.vs-tab`,
  `.vs-subtab`, `.vs-section-title`).
- `src/host/ui/tabs.ts` → `BUTTON_CSS` (borrar), `createTabBar` (clases/roles/aria).
- `src/host/ui/panels/property-inspector.ts` → root (~59–69) y bloque del `h3`
  "Properties" (~94–98).
- `src/host/ui/panels/library-panel.ts` → root (~112–123), `h3` "Library" (~125–128),
  tabs (~131–152), estilos de pestañas en `render()` (~262–267), heading de presets
  (~183–186).
- `src/host/ui/panels/reference-panel.ts` → **solo** el `cssText` del root (~139–149).
- `src/host/ui/panels/animation-editor.ts` → **solo** el `h4` "Animaciones" (~135–138).
- `src/host/ui/panels/library-panel.test.ts` → **1 línea de aserción** (Paso 6; es la
  única edición de test de toda la spec).

**NO tocar:** comportamiento de `showDockTab` / `applyDockExpanded` / `activateMainTab`
(app.ts); ids `vs-dock`, `vs-dock-header`, `vs-dock-tabs`, `vs-dock-body`,
`vs-dock-attributes/references/library`, `vs-lib-*`, `vs-prop-*`, `vs-ref-*`,
`vs-animation-editor`; `data-tab` y los labels de las pestañas ('Canvas', 'Preview',
'Attributes', 'References', 'Library', 'Documents', 'Shapes', 'Presets') — contrato de
tests; el `h3` "Reference image" de `reference-panel.ts` y su tamaño (el brief solo
ordena quitar los títulos que repiten la pestaña: "Properties" y "Library"); el
`#vs-dock-toggle` de app.ts (estilos inline existentes); los field labels de
`property-inspector.ts` (tipografía 11px de etiquetas = ticket 031/T-V2, no esta tarea);
filas/botones de la librería (T-V7); `tool-panel.ts` (T-V4).

**Spec:**

1. **Dock = panel propio (`RESPONSIVE_CSS`):**

   ```css
   #vs-dock { background: var(--vs-surface); border-left: 1px solid var(--vs-border); }
   ```

   (Las reglas `@media (max-width: 959px)` existentes ya ponen su propio fondo/borde al
   drawer; conviven sin cambios. El `gap: 12px` del row ya lo quitó T-V5 → el dock toca
   el área de trabajo y su `border-left` queda visible.)

2. **Pestañas como texto con subrayado 2px — `tabs.ts`:**
   - Borrar `const BUTTON_CSS` (~31–35) y `button.style.cssText = BUTTON_CSS` (~65).
   - Contenedor (~42–46): sustituir el `style.cssText` por
     `element.className = 'vs-tablist';` y añadir `element.setAttribute('role', 'tablist');`
     (el `aria-label` de `options.label` se conserva).
   - Botón (~60–65): `button.className = 'vs-tab';` +
     `button.setAttribute('role', 'tab');`.
   - `applyActive` (~51–58): reemplazar las dos líneas de estilo inline por
     `entry.button.setAttribute('aria-selected', String(active));`
     (el resto del handler y el guard `if (current === tab.id) return;` intactos).
   - CSS en `RESPONSIVE_CSS`:

     ```css
     .vs-tablist { display: flex; gap: 8px; align-items: center; }
     .vs-tab { display: inline-flex; align-items: center; height: 28px; padding: 0 8px; border: none; border-bottom: 2px solid transparent; background: transparent; color: var(--vs-muted); font: 500 13px system-ui, sans-serif; cursor: pointer; }
     .vs-tab:hover { color: var(--vs-text); }
     .vs-tab[aria-selected='true'] { color: var(--vs-text); font-weight: 600; border-bottom-color: var(--vs-accent); }
     .vs-tab:focus-visible { outline: 2px solid var(--vs-accent); outline-offset: 1px; }
     ```

   - **Alcance:** `createTabBar` lo usan las DOS barras (main y dock, app.ts ~179–208).
     Por defecto (recomendado por el brief: "las pestañas" en plural + regla (b)) el estilo
     aplica a ambas vía una sola clase. Si el humano elige la DECISIÓN PENDIENTE #6
     (solo dock), la rama B está descrita ahí.

3. **Dock tabs:** nada más en `app.ts` — la barra de dock ya es `createTabBar`; con el
   Paso 2 queda con `role="tablist"` / `role="tab"` / `aria-selected` y estilo subrayado.

4. **Quitar la tarjeta tintada de los paneles** (el "dock dentro de otro"): en los TRES
   `cssText` de root, **borrar** `background: #f1f5f9;`, `border: 1px solid #cbd5e1;` y
   `border-radius: 8px;` (dejar `padding`, `gap`, `min-width` y el resto tal cual):

   - `property-inspector.ts` (~60–69), `library-panel.ts` (~114–123),
     `reference-panel.ts` (~140–149).
   - Resultado: el contenido queda directamente sobre el fondo blanco del dock.

5. **Quitar los títulos que repiten la pestaña:**
   - `property-inspector.ts`: borrar el bloque del `h3` "Properties" (~94–98, creación +
     `appendChild`). Conservar `#vs-prop-empty`, `#vs-prop-fields` y todo lo demás.
   - `library-panel.ts`: borrar el bloque del `h3` "Library" (~125–128).
   - `reference-panel.ts`: **no** tocar su `h3` "Reference image" (no repite la pestaña;
     el brief no lo nombra).

6. **Única edición de test** — `library-panel.test.ts` (~123–125), la aserción del título
   que acaba de desaparecer. Reemplazar:

   ```ts
   it('renders the shell: title, 3 tabs, search, save-doc action, empty state', () => {
     expect(container.querySelector('#vs-lib-panel')).not.toBeNull();
     expect(q('#vs-lib-panel h3').textContent).toBe('Library');
   ```

   por:

   ```ts
   it('renders the shell: 3 tabs, search, save-doc action, empty state', () => {
     expect(container.querySelector('#vs-lib-panel')).not.toBeNull();
     // T-V6: el dock es el panel; ya no se repite el título de la pestaña.
     expect(container.querySelector('#vs-lib-panel h3')).toBeNull();
   ```

   (El resto del test intacto → el número de tests NO cambia: 720.)

7. **Sub-tabs de la biblioteca más discretas (segundo nivel):**
   - `library-panel.ts` creación (~140–143): borrar el `style.cssText` inline; usar
     `button.className = 'vs-subtab';` y `button.setAttribute('role', 'tab');`.
     El contenedor `#vs-lib-tabs` (~133) gana `tabs.setAttribute('role', 'tablist');`
     (su `style.cssText` actual se conserva).
   - `render()` (~262–267): borrar las 3 líneas de `style.background/color/borderColor`
     con hex; sustituirlas por
     `button.setAttribute('aria-selected', String(button.dataset.tab === this.activeTab));`
     (esto además elimina los últimos hex inline de la librería).
   - CSS:

     ```css
     .vs-subtab { padding: 4px 8px; border: none; background: transparent; color: var(--vs-muted); font: 500 11px system-ui, sans-serif; cursor: pointer; }
     .vs-subtab[aria-selected='true'] { color: var(--vs-accent); }
     .vs-subtab:focus-visible { outline: 2px solid var(--vs-accent); outline-offset: 1px; }
     ```

     (11px y sin subrayado → más discreto que las `.vs-tab` principales, que llevan
     subrayado 2px + negrita. Activo solo por color de acento — la regla (b) se cumple:
     el estilo sale de `aria-selected`.)

8. **Headers de sección: 11px, mayúsculas, gris (`--vs-muted`).** Definir una clase
   compartida en `RESPONSIVE_CSS`:

   ```css
   .vs-section-title { margin: 0; font-size: 11px; font-weight: 500; text-transform: uppercase; letter-spacing: 0.05em; color: var(--vs-muted); }
   ```

   Aplicar a los dos encabezados de sección del contenido del dock (textContent sin
   cambios — `text-transform` hace las mayúsculas en CSS, nunca se edita el string):

   - `library-panel.ts` `presetsHeading` (~183–186): borrar el `style.cssText` inline
     (`font-size: 13px; color: #0f172a`) → `presetsHeading.className = 'vs-section-title';`
   - `animation-editor.ts` `title` "Animaciones" (~135–138): borrar el `style.cssText`
     inline → `title.className = 'vs-section-title';`

**Regla de estilo:** reglas globales (a)–(e), en especial (b): TODO estado activo de
pestañas sale de `aria-selected` vía CSS; ids y `data-tab` intactos.

**Aceptación** (Playwright, `npm run dev`):

- `#vs-dock` → `background-color: rgb(255, 255, 255)`; `border-left-width: 1px`;
  `border-left-color: rgb(226, 232, 240)`.
- `#vs-dock-tabs [role="tab"]` → 3; exactamente 1 con `aria-selected="true"`; ese con
  `border-bottom-width: 2px` y `border-bottom-color: rgb(37, 99, 235)` y
  `font-weight: 600`; los otros 2 con `background-color: rgba(0, 0, 0, 0)`,
  `border-bottom-color: transparent`, `color: rgb(100, 116, 139)`.
- Dentro de `#vs-dock` NO existe ningún `h3` con texto 'Properties' ni 'Library';
  `#vs-prop-fields` y `#vs-lib-list` siguen presentes.
- `#vs-lib-panel` → `background-color: rgba(0, 0, 0, 0)` y `border-width: 0px`.
- `#vs-lib-tabs [role="tab"]` → 3, `font-size: 11px`; el activo
  (`aria-selected="true"`) `color: rgb(37, 99, 235)`; los inactivos
  `color: rgb(100, 116, 139)` y `border-bottom-width: 0px` (sin subrayado grueso).
- Pestaña Shapes: el encabezado hermano anterior de `#vs-lib-presets-grid`
  (`.vs-section-title`) → `font-size: 11px`, `text-transform: uppercase`,
  `color: rgb(100, 116, 139)`.
- Comportamiento intacto: cambiar de pestaña del dock deja **exactamente 1** panel visible
  (`display !== 'none'`), el resto `none`; el toggle de colapso sigue funcionando.
- `npm test` en verde (solo la aserción del Paso 6 editada; 720 tests), lint/typecheck/
  format, smoke 0 errores de consola.

**DECISIONES:** (resueltas 2026-12-12 por el humano)

- **DECISIÓN RESUELTA (2026-12-12):** 6 — se elige **A**. Estilo texto+subrayado 2px en AMBAS barras (main y dock), saliendo el activo de `aria-selected`.

---

### T-V7 — Tarjetas de librería: una acción visible y menú ⋯ (ticket 036)

**Archivos a tocar:** `src/host/ui/panels/library-panel.ts` (único archivo de código).
El CSS `.vs-menu*` ya vive en `RESPONSIVE_CSS` desde T-V3 (Paso 3.3) — **no** redefinirlo.

**NO tocar:** `ACTIONS`, `ACTION_LABELS`, `TAB_KIND`, `EMPTY_TEXT`, `runAction`,
`buildPrimaryAction` (el botón "Save current document…" de la pestaña), `renderList`,
`renderPresets`, el checkbox `[data-lib-select]`, el thumbnail `<img>`, `#vs-lib-status`,
`#vs-lib-search`, `#vs-lib-file`, los ids del footer (`vs-lib-import`,
`vs-lib-export-all`, `vs-lib-export-selected`), `updateExportSelected`, `runGuarded`,
ningún test (`library-panel.test.ts` debe pasar **sin edición**).

**Spec:**

1. **Acción visible por tipo de ítem.** Declarar al nivel de módulo (junto a `ACTIONS`):

   ```ts
   /** Acción visible en la tarjeta; el resto va al menú ⋯ (T-V7). */
   const VISIBLE_ACTION: Readonly<Record<LibraryItemKind, ItemAction>> = {
     document: 'insert',   // ← ver DECISIÓN PENDIENTE #7: 'insert' u 'open'
     shape: 'insert',
     'animation-preset': 'apply',
   };
   ```

   El menú = `ACTIONS[item.kind].filter((a) => a !== VISIBLE_ACTION[item.kind])` → para
   `document`: `[open|insert, rename, duplicate, export, delete]` (5, con el primario
   opuesto incluido: ninguna funcionalidad se pierde); para `shape`: `[rename, duplicate,
   export, delete]`; para `animation-preset`: `[rename, duplicate, export, delete]`.
   `Delete` queda **siempre el último** (el orden de `ACTIONS` ya lo garantiza) y en rojo.

2. **cssText de la fila (`buildItem`, ~341–343):** añadir al `style.cssText` existente,
   como única modificación, `position: relative;` (para anclar el menú; sin px/hex nuevo).

3. **Reemplazar el bloque de botones (`buildItem`, ~386–400).** Hoy: `buttons` div con
   los 6/5 botones `SMALL_BTN`/`DANGER_BTN`. Nuevo contenido del div (mantener el div,
   `gap: 4px`, `flex-wrap` puede quedarse):

   - **3a. Botón visible:**

     ```ts
     const visibleAction = VISIBLE_ACTION[item.kind];
     const visible = document.createElement('button');
     visible.type = 'button';
     visible.className = 'vs-btn';
     visible.setAttribute('data-action', visibleAction);
     visible.textContent = ACTION_LABELS[visibleAction];
     visible.addEventListener('click', (event) => {
       event.preventDefault();
       this.runGuarded(() => this.runAction(visibleAction, item), 'Action failed');
     });
     ```

     (Idéntico al handler de hoy; solo cambia la chrome: ghost = `.vs-btn` base, regla
     "Ghost: … las acciones de las tarjetas" del brief.)

   - **3b. Trigger `⋯`:**

     ```ts
     const trigger = document.createElement('button');
     trigger.type = 'button';
     trigger.className = 'vs-btn vs-menu-trigger';
     trigger.setAttribute('aria-haspopup', 'menu');
     trigger.setAttribute('aria-expanded', 'false');
     trigger.title = 'More actions';
     trigger.textContent = '⋯';
     ```

   - **3c. Menú:**

     ```ts
     const menu = document.createElement('div');
     menu.className = 'vs-menu';
     menu.setAttribute('role', 'menu');
     menu.hidden = true;
     for (const action of ACTIONS[item.kind].filter((a) => a !== visibleAction)) {
       const mi = document.createElement('button');
       mi.type = 'button';
       mi.className = action === 'delete' ? 'vs-menu-item vs-menu-item--danger' : 'vs-menu-item';
       mi.setAttribute('role', 'menuitem');
       mi.setAttribute('data-action', action);   // contrato de tests: DENTRO de la fila
       mi.textContent = ACTION_LABELS[action];
       mi.addEventListener('click', (event) => {
         event.preventDefault();
         closeMenu();
         this.runGuarded(() => this.runAction(action, item), 'Action failed');
       });
       menu.appendChild(mi);
     }
     ```

   - **3d. Toggle y cierre** (en la fila):

     ```ts
     let menuOpen = false;
     const closeMenu = (): void => {
       if (!menuOpen) return;
       menuOpen = false;
       menu.hidden = true;
       trigger.setAttribute('aria-expanded', 'false');
       document.removeEventListener('pointerdown', onDocPointer, true);
       document.removeEventListener('keydown', onDocKey, true);
     };
     const onDocPointer = (e: Event): void => {
       if (!menu.contains(e.target as Node) && e.target !== trigger) closeMenu();
     };
     const onDocKey = (e: KeyboardEvent): void => {
       if (e.key === 'Escape') closeMenu();
     };
     trigger.addEventListener('click', (event) => {
       event.preventDefault();
       menuOpen = !menuOpen;
       menu.hidden = !menuOpen;
       trigger.setAttribute('aria-expanded', String(menuOpen));
       if (menuOpen) {
         document.addEventListener('pointerdown', onDocPointer, true);
         document.addEventListener('keydown', onDocKey, true);
       } else {
         closeMenu();
       }
     });
     ```

     (Los listeners se añaden al abrir y se quitan al cerrar → sin fugas aunque la lista
     se re-renderice.)

   - **3e. Orden DOM dentro de la fila:** checkbox, thumbnail, body(meta, **acciones:
     [visible, trigger, menu]**). El menú va **dentro de la fila** (contrato de tests:
     `row.querySelector('[data-action="rename"]')` debe encontrarlo aunque esté `hidden`).

4. **Trigger `⋯` sin px inline:** el CSS de `.vs-menu*` ya está (T-V3 Paso 3.3); añadir
   solo esto a `RESPONSIVE_CSS` (layout.ts):

   ```css
   .vs-menu-trigger { width: 28px; height: 28px; padding: 0; justify-content: center; }
   ```

   (`.vs-btn` ya da alto 28/borde transparente/fondo hover; esta clase solo lo hace
   cuadrado y centrado.)

5. **Footer en ghost (200–242):** en `importBtn`, `exportAllBtn`, `exportSelectedBtn`:
   borrar `style.cssText = SMALL_BTN` (y la asignación del exportSelected) y poner
   `className = 'vs-btn'`. Ids, `textContent` (incluido `Export selected (N)`),
   `disabled` y listeners intactos.
6. **Borrar las constantes que quedan sin uso** (si no, ESLint falla por
   `no-unused-vars`): `SMALL_BTN` (~64–66) y `DANGER_BTN` (~69–71) — tras los Pasos 3 y 5
   ya no tienen referencias. Verificar con `grep -n "SMALL_BTN\|DANGER_BTN"
   src/host/ui/panels/library-panel.ts` → 0 resultados.

**Regla de estilo:** reglas globales (a)–(e); el único cssText nuevo es
`position: relative` (sin px/hex); `data-action` se conserva en TODOS los botones
(visibles y de menú).

**Aceptación** (Playwright, `npm run dev`):

- @1280×720 (dock en 300px), con ≥1 documento guardado en la biblioteca:
  - Cada fila `[data-lib-id]`: **2 botones visibles** (la acción + `⋯`) en **una sola
    línea** — todos con el mismo `boundingBox().y` y `height ≤ 32px`, y el contenedor de
    acciones con `clientHeight ≤ 36px` (captura 07 resuelta: ningún botón partido en
    varias líneas).
  - Cada fila conserva `document.querySelectorAll('[data-action]').length` = 6 (document)
    o 5 (shapes/presets) — los ocultos están en el menú, en el DOM.
- Clic en `⋯` → menú visible (`hidden === false`); sus items en orden:
  [primario opuesto (solo documents), Rename, Duplicate, Export, **Delete**]; Delete es el
  **último hijo** y su `color` computado = `rgb(220, 38, 38)`.
- Footer: `#vs-lib-import`, `#vs-lib-export-all`, `#vs-lib-export-selected` →
  `background-color: rgba(0, 0, 0, 0)` y `border-color: rgba(0, 0, 0, 0)` (ghost);
  `#vs-lib-export-selected` sigue deshabilitado en 0 y con texto `Export selected (0)`.
- Funcionalidad: `npm test` en verde **sin editar** `library-panel.test.ts` (los tests
  clickean `[data-action]` dentro del menú oculto — jsdom lo permite), incluidos rename/
  duplicate/delete/insert/open/apply/export. Lint/typecheck/format, smoke 0 errores de
  consola.

**DECISIONES:** (resueltas 2026-12-12 por el humano)

- **DECISIÓN RESUELTA (2026-12-12):** 7 — se elige **A**. Acción visible = Insert; resto en menú ⋯ (Delete al final, rojo).

---

### T-V8 — Disciplina de color: acento reservado a activo/selección (ticket 037)

**Archivos a tocar:** según DECISIÓN RESUELTA #8 (opción B) — ver las ramas. Por defecto
(rama C): **ningún archivo**.

**NO tocar:** tokens del bloque `:root` (son la fuente única del brief); ningún
`--vs-accent` en reglas ya existentes de `.vs-btn--primary`, foco o pestañas activas (el
brief permite acento en primario/activo/foco/selección); serializers de export; tests
distintos de los que la rama elegida liste explícitamente.

**Spec:**

1. **Auditoría previa (obligatoria en todas las ramas).** Captura con ≥2 formas en el
   canvas y la UI al lado. Verificar por grep los usos de acento tras T-V3…T-V6:
   `grep -rn "#2563eb\|--vs-accent" src/ app.ts` — los usos legítimos del brief son:
   `.vs-btn--primary`, `focus-visible`, `aria-selected="true"` (tabs/subtabs) y el
   primario de la librería. Cualquier otro uso decorativo → quitarlo (reportarlo en el
   ticket; hoy no se conoce ninguno nuevo).
2. **El conflicto índigo ↔ acento.** El brief solo dice "Ojo: las formas del canvas son
   índigo (#4f46e5), muy parecido al acento de la UI, y se confunden" **sin fijar
   solución** → ejecutar SOLO la rama elegida en la **DECISIÓN PENDIENTE #8**:

   - **Rama A — cambiar el color por defecto de las formas (solo defaults):**
     1. `src/shared/elements.ts`: cambiar `fill`/`stroke` por defecto `'#4f46e5'` en las
        líneas 19, 29, 40 (stroke), 46, 53 → al color elegido por el humano.
     2. Actualizar las aserciones que esperan el default (mismo color nuevo):
        `src/shared/elements.test.ts:30`, `src/host/scene-graph/graph.test.ts:590`,
        `src/host/library/library-service.test.ts:567`,
        `src/host/ui/preview.test.ts:455`.
     3. **NO** tocar `src/shared/shape-presets.ts` (presets nativos = contenido, no UI)
        ni `src/host/ui/canvas.ts`.
   - **Rama B — cambio completo (defaults + presets + selección):** rama A completa, más:
     1. `src/shared/shape-presets.ts`: los 6 `fill="#4f46e5"` (líneas 50, 75, 83, 91, 99,
        168) → mismo color nuevo (o el que el humano indique para presets).
     2. `src/host/ui/canvas.ts`: `PRIMARY_SELECTION_COLOR` (línea 63) y
        `SECONDARY_SELECTION_COLOR` (línea 65) → los colores de selección pasan al acento
        (`'#2563eb'` / `'#60a5fa'`), cumpliendo "el azul de acento reservado para activo y
        selección".
     3. Actualizar `src/host/ui/canvas.test.ts:734, 735, 736, 752` (esperan
        `#818cf8`/`#4f46e5` → nuevos valores).
   - **Rama C — mantener y aceptar:** cero cambios de código. Cerrar el ticket con
     `resolucion` = "índigo de formas mantenido; se acepta la similitud con el acento" y
     `verificacion` = la captura del Paso 1 archivada en `pendiente-pruebas/`.
3. **Nota de regla (a) aplicada a esta tarea:** los colores de formas son **contenido del
   documento** (se serializan al SVG exportado) — van como literales en el modelo, nunca
   `var(--vs-*)` (una variable CSS no existe en el archivo exportado). La regla (a) sigue
   rigiendo para el chrome de la UI.

**Regla de estilo:** reglas globales (a)–(e); en esta tarea el hex en `elements.ts` es
modelo, no chrome (Paso 3); ids intactos; si se tocan tests, solo las líneas listadas.

**Aceptación:**

- Rama A: `grep -n "#4f46e5" src/shared/elements.ts` → 0; `npm test` ≥720 verdes con los
  4 tests actualizados; captura: formas nuevas ≠ `rgb(37, 99, 235)` del acento (diferencia
  visual clara entre controles y contenido).
- Rama B: `grep -rn "#4f46e5" src/` → 0 resultados fuera de tests no listados… (debe ser
  0 en todo `src/`); captura: formas, presets y controles con acento (selección) claramente
  separados; `npm test` verde con los tests actualizados.
- Rama C: `git diff --stat` vacío para esta tarea; captura archivada; nota en el ticket.
- En todas: ninguna regla nueva usa `--vs-accent` decorativamente (auditoría Paso 1);
  lint/typecheck/format verdes; smoke 0 errores de consola.

**DECISIONES:** (resueltas 2026-12-12 por el humano)

- **DECISIÓN RESUELTA (2026-12-12):** 8 — se elige **B**. Cambiar defaults de `src/shared/elements.ts` + presets (`shape-presets.ts`) + selección del canvas (`canvas.ts`) al acento.

---

## Decisiones resueltas (2026-12-12)

| # | Tarea | Pregunta | Opciones | Estado |
|---|---|---|---|---|
| 1 | T-V3 | Consolidar "Export SVG" en "Export…" | A: un solo botón → diálogo / B: menú desplegable de 2 items | → RESUELTA: A |
| 2 | T-V3 | Aspecto de "Borrar todo" en header oscuro | A: danger translícido + hover rojo oscuro / B: texto claro + hover literal `#fef2f2` | → RESUELTA: A |
| 3 | T-V4 | Fuente de los iconos SVG | A: SVGs propios / B: paleta Lucide copiada a mano | → RESUELTA: B |
| 4 | T-V4 | "Organizar" | A: botón `Align ▾` + popover / B: grupo solo con ≥2 seleccionados | → RESUELTA: A |
| 5 | T-V5 | Sombra de la página | S1: `0 1px 2px rgba(15,23,42,.10)` / S2: `0 4px 12px rgba(15,23,42,.16)` | → RESUELTA: S1 |
| 6 | T-V6 | Alcance del estilo de pestañas texto+subrayado | A: ambas barras / B: solo dock (main en pill, parámetro `variant`) | → RESUELTA: A |
| 7 | T-V7 | Acción visible de tarjetas de documento | A: Insert / B: Open | → RESUELTA: A |
| 8 | T-V8 | Índigo de formas vs. acento | A: solo defaults de formas / B: A + presets + selección al acento / C: mantener y aceptar | → RESUELTA: B |
