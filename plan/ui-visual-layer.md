# UI Visual Layer — tokens, jerarquía y chrome

· Maps to: ticket 001 (expansión) · Status: done (pending human acceptance) — T-V1..T-V8 implemented 2026-12-12 · Date: 2026-12-12 · Fuente: revisión
externa de modelo independiente sobre dump + screenshots.

## Diagnóstico

Funcionalmente el rediseño estructural (T1–T6) está OK: tabs Canvas/Preview, dock colapsable,
Preview a todo el área, nada se pierde a 1280px. Lo que falta es la **capa visual**: todo está
hecho con el mismo componente (fondo blanco, borde 1px, radio 6px, texto 13px bold) — botones de
acción, pestañas, botones destructivos y tarjetas de la biblioteca se ven iguales, así que nada
guída el ojo ("plano" aunque ordenado). El código lo confirma: estilos inline con hex sueltos
(`#cbd5e1`, `#2563eb`, `#0f172a`) repetidos en cada archivo. La paleta base (slate + azul) es
buena, solo falta jerarquía. Se puede arreglar con pocas reglas (ver reglas duras y T-V1…T-V8).

## Notas originales (verbatim)

Evidencia literal de la revisión externa (no resumir):

```
Estás en mejor punto de lo que parece: funcionalmente el rediseño ya cumple lo que se pedía. Las tabs Canvas/Preview funcionan, el dock se colapsa, el Preview ocupa todo el área y no se pierde contenido a 1280px. Lo que falta es una capa visual, y se puede arreglar con pocas reglas.

### El diagnóstico

Todo está hecho con el mismo componente: fondo blanco, borde de 1px, radio de 6px, texto de 13px en negrita. Eso lo usan los botones de acción, las pestañas, los botones destructivos y hasta los de la biblioteca. Cuando todo se ve igual, nada guía el ojo, y por eso lo sientes "plano" aunque esté ordenado. El código lo confirma: son estilos inline con hex sueltos (#cbd5e1, #2563eb, #0f172a) repetidos en cada archivo. La paleta de base (slate + azul) es buena, solo falta jerarquía.

### Primero, un bug que te hace ver amateur

El header queda inset 8px respecto a los bordes, con un marco blanco alrededor. Es el margen por defecto del body. Además, ese margen más height: 100vh hacen que la página tenga scroll vertical (se ve la barra en todas las capturas, y en la 04 el Preview queda cortado abajo). Con body { margin: 0 } el header toca los bordes y el scroll desaparece. Es probablemente el cambio de mayor impacto y le toma una línea.

### Receta en 6 pasos

1. Cuatro variantes de botón, no una. Primario (relleno de acento): una sola acción por zona. En el header, "Export…". Outline: acciones secundarias, como "Save to library". Ghost (sin borde, fondo solo en hover): toda la toolbar y las acciones de las tarjetas. Danger: texto neutro y rojo solo al hacer hover. Ahora "Borrar todo" es el elemento más llamativo del header, y es la acción que menos quieres promover.

2. Los botones del header sobre fondo oscuro no deben ser bloques blancos. Hoy son lo de mayor contraste de toda la pantalla y le roban protagonismo al canvas. Usa fondo translúcido (rgba(255,255,255,.08)) con borde sutil y texto claro, y deja el relleno de acento solo para el primario. "Export SVG" puede ir dentro del menú de "Export…" y así no hay dos botones casi iguales.

3. Toolbar de una sola fila, con grupos. Ahora son 3 filas con etiquetas ("ADD ELEMENT", "ACTIONS", "ORGANIZAR"). Pasa a botones ghost con iconos y tooltip, separados por divisores verticales de 1px, y fondo blanco con borde inferior en lugar de la tarjeta gris redondeada. "Organizar" puede ser un botón Align ▾ que abre un popover, o aparecer solo con 2 o más elementos seleccionados. Los iconos pueden ser SVG inline (por ejemplo de Lucide), así que no rompes tu regla de "sin framework".

4. Que la hoja parezca una hoja. Alrededor, un gris más oscuro (#e2e8f0), y la página blanca con una sombra suave y su borde. Quita el borde redondeado que rodea todo el canvas para que se vea a sangre contra la toolbar y el dock. Y que al abrir haga fit de la página completa con margen, porque ahora en la captura 01 flota pequeña y en las demás se corta por abajo.

5. El dock no necesita ser una tarjeta dentro de otra. Ahora hay botones de pestaña, y debajo una tarjeta tintada con título "Properties" o "Library" que repite el nombre de la pestaña. Haz del dock el propio panel: fondo blanco, borde izquierdo, pestañas como texto con subrayado de 2px en la activa, y contenido con encabezados de sección pequeños (11px, mayúsculas, gris). Las pestañas de la biblioteca (Documents/Shapes/Presets) son un segundo nivel, así que dales un estilo más discreto que las principales.

6. Tarjetas de la biblioteca: una acción principal y el resto en un menú. Cada documento tiene 6 botones (Open, Insert, Rename, Duplicate, Export, Delete) que además se parten en varias líneas a 1280px (captura 07). Deja "Insert" o "Open" visible y el resto en un menú ⋯, con Delete al final en rojo. Los tres botones del pie (Import / Export library / Export selected) pueden ser ghost.

### Tipografía y espacio

Tres tamaños: 11px (etiquetas en mayúsculas, gris), 13px (todo lo demás) y 15px (títulos de panel). Negrita solo en pestañas y títulos. Los botones van en peso 500. Ahora la negrita en todas partes elimina el contraste entre lo importante y lo accesorio. Espaciado solo en múltiplos de 4 (4, 8, 12, 16). Hoy mezclas 6, 10 y 12. El azul de acento reservado para activo y selección. Ojo: las formas del canvas son índigo (#4f46e5), muy parecido al acento de la UI, y se confunden visualmente con los controles.

### Tokens (CSS para inyectar con el patrón injectResponsiveStyles() de layout.ts)

:root { --vs-surface: #ffffff; --vs-panel: #f8fafc; --vs-canvas-bg: #e2e8f0; --vs-border: #e2e8f0; --vs-border-strong: #cbd5e1; --vs-text: #0f172a; --vs-muted: #64748b; --vs-chrome: #0f172a; --vs-accent: #2563eb; --vs-accent-soft: #eff6ff; --vs-danger: #dc2626; --vs-radius: 6px; --vs-radius-lg: 10px; }
body { margin: 0; }
.vs-btn { height: 28px; padding: 0 10px; border: 1px solid transparent; border-radius: var(--vs-radius); background: transparent; color: var(--vs-text); font: 500 13px system-ui, sans-serif; cursor: pointer; }
.vs-btn:hover:not(:disabled) { background: #f1f5f9; }
.vs-btn:focus-visible { outline: 2px solid var(--vs-accent); outline-offset: 1px; }
.vs-btn:disabled { color: #94a3b8; cursor: not-allowed; }
.vs-btn--outline { border-color: var(--vs-border-strong); background: #fff; }
.vs-btn--primary { background: var(--vs-accent); color: #fff; }
.vs-btn--primary:hover:not(:disabled) { background: #1d4ed8; }
.vs-btn--danger:hover:not(:disabled) { background: #fef2f2; color: var(--vs-danger); }
header .vs-btn--outline { background: rgba(255,255,255,.08); border-color: rgba(255,255,255,.18); color: #fff; }

Dos reglas para la instrucción: "no hex ni px sueltos en style.cssText, solo variables y clases .vs-*" y "las pestañas usan role="tab" con aria-selected y el estilo sale de ese atributo".

### Verificación propuesta

Test con alguien que no conoce la app: "dibuja un rectángulo, cámbiale el color y exporta el resultado". Si encuentra el botón de exportar sin dudar, y no se asusta con "Borrar todo", la jerarquía funciona.
```

## Reglas duras derivadas

- **(a)** Sin hex ni px sueltos en `style.cssText` — solo variables CSS (`--vs-*`) y clases
  `.vs-*` (el bloque `:root` de arriba es la fuente única de valores).
- **(b)** Pestañas con `role="tab"` + `aria-selected`; el estado activo sale de ese atributo
  (no de una clase hardcodeada ni de estilos inline).
- **(c)** Conservar TODOS los ids `vs-*`/`data-*` existentes (contrato con smoke test y
  checks de fase; solo aditivos).
- **(d)** Sin framework (iconos SVG inline tipo Lucide OK).
- **(e)** Gates habituales: `tsc --noEmit` 0 · ESLint 0 errores / 0 avisos · vitest ≥720 ·
  Prettier OK. Además smoke test en navegador con 0 errores de consola al tocar UI.

## Desglose en tareas (T-V1…T-V8)

### T-V1 — Bug base: `body { margin: 0 }` (ALTA)

- **Agente:** agente UI.
- **Archivos típicos:** `src/host/ui/layout.ts` (bloque inyectado por
  `injectResponsiveStyles()`).
- **Qué:** reset del margen por defecto del `body` (header inset 8px con marco blanco +
  scroll vertical por `height: 100vh`). 1 línea, mayor impacto del brief.
- **Verificación:** header a sangre contra los bordes; sin scrollbar vertical en 1366×768;
  el Preview ya no queda cortado abajo (captura 04).

### T-V2 — Tokens + tipografía

- **Agente:** agente UI.
- **Archivos típicos:** `src/host/ui/layout.ts` (inyección `injectResponsiveStyles()`);
  consumidores de tipografía (`tabs.ts`, `panels/*.ts`).
- **Qué:** bloque `:root` con los tokens del brief (`--vs-surface/panel/canvas-bg/border/
  border-strong/text/muted/chrome/accent/accent-soft/danger/radius/radius-lg`);
  `body { margin: 0 }` si no va en T-V1; tipografía 11/13/15px, bold solo pestañas/títulos,
  botones peso 500, spacing en múltiplos de 4.
- **Verificación:** tsc/lint/vitest en verde + grep sin hex sueltos nuevos en `cssText`.

### T-V3 — Variantes de botón

- **Agente:** agente UI.
- **Archivos típicos:** `layout.ts` (clases `.vs-btn`, `--outline/--primary/--danger/--ghost`,
  focus-visible, disabled, regla `header .vs-btn--outline` translúcido); `main.ts` (header),
  `panels/export-dialog.ts` / `export.ts` (menú Export).
- **Qué:** aplicar variantes en el header (Export… primario, Save outline, "Borrar todo"
  danger-neutro); consolidar "Export SVG" dentro de "Export…".
- **Verificación:** en navegador, 1 acción primaria por zona; "Borrar todo" deja de ser lo más
  llamativo del header.

### T-V4 — Toolbar en 1 fila

- **Agente:** agente UI.
- **Archivos típicos:** `panels/tool-panel.ts`, `layout.ts`, `tabs.ts`.
- **Qué:** botones ghost con iconos SVG inline + tooltip, divisores verticales 1px, fondo
  blanco con borde inferior (no tarjeta gris redondeada), etiquetas de grupo eliminadas;
  "Organizar" como `Align ▾` (popover) o solo con ≥2 seleccionados.
- **Verificación:** a 1366×768 la toolbar cabe en 1 fila; flujo añadir → alinear OK.

### T-V5 — Hoja y canvas

- **Agente:** agente canvas.
- **Archivos típicos:** `canvas.ts`, `layout.ts`, `preview.ts`.
- **Qué:** fondo del área de trabajo `--vs-canvas-bg` (#e2e8f0), página blanca con sombra +
  borde, quitar radio/redondo del canvas (sangre contra toolbar/dock), fit de página completa
  con margen al abrir (captura 01 flota pequeña, 04 se corta abajo).
- **Verificación:** screenshots 1366×768 y 1280×720 sin cortes ni contenido flotante.

### T-V6 — Dock como panel

- **Agente:** agente UI.
- **Archivos típicos:** `tabs.ts`, `layout.ts`, `panels/property-inspector.ts`,
  `panels/reference-panel.ts`, `panels/library-panel.ts`.
- **Qué:** fondo blanco, borde izquierdo, tabs como texto con subrayado 2px en la activa
  (`role="tab"` / `aria-selected`), sin tarjeta tintada que repite el título de la pestaña,
  headers de sección 11px mayúsculas gris; sub-tabs biblioteca (Documents/Shapes/Presets)
  más discretas que las principales.
- **Verificación:** screenshots + un panel visible a la vez (comportamiento T1–T6 intacto).

### T-V7 — Tarjetas de librería

- **Agente:** agente UI.
- **Archivos típicos:** `panels/library-panel.ts`.
- **Qué:** 6 botones (Open/Insert/Rename/Duplicate/Export/Delete) → 1 visible
  (Insert u Open) + menú `⋯` (Rename/Duplicate/Export y Delete al final en rojo);
  footer Import/Export library/Export selected en ghost.
- **Verificación:** a 1280px ningún botón partido en varias líneas (captura 07).

### T-V8 — Disciplina de color

- **Agente:** agente UI + canvas.
- **Archivos típicos:** tokens en `layout.ts`; color de formas en `src/shared/` o
  `canvas.ts`.
- **Qué:** azul acento reservado a activo/selección; evaluar separar el índigo de las formas
  del canvas (`#4f46e5`) del acento de la UI para que no se confundan con los controles.
- **Verificación:** contraste visual en screenshots (controles ≠ formas).

## Criterio de aceptación humano

Test del modelo externo — a alguien que no conoce la app: **"dibuja un rectángulo, cámbiale el
color y exporta el resultado"** → encuentra el botón de exportar sin dudar y no se asusta con
"Borrar todo". Si eso se cumple, la jerarquía funciona.

## Relación con tickets

| Ticket | Tarea | Título |
|---|---|---|
| 030 | T-V1 | `body { margin: 0 }`: header inset 8px y scroll vertical 100vh |
| 031 | T-V2 | Tokens CSS `:root` y tipografía 11/13/15px |
| 032 | T-V3 | Variantes de botón `.vs-btn` y jerarquía de acciones del header |
| 033 | T-V4 | Toolbar de una sola fila con iconos ghost y popover Organizar |
| 034 | T-V5 | Hoja y canvas: gris de área de trabajo, página con sombra y fit completo |
| 035 | T-V6 | Dock como panel propio: pestañas texto con subrayado y sin tarjeta tintada |
| 036 | T-V7 | Tarjetas de librería: una acción visible y el resto en menú ⋯ |
| 037 | T-V8 | Disciplina de color: acento reservado a activo/selección |

## Verification evidence (2026-12-12)

### Commits (`git log --oneline 0adfbaa^..57e803b`)

```
57e803b feat(ui): paleta de formas y seleccion unificadas al acento (037)
264d71e feat(ui): tarjetas de libreria con menu de puntos (036)
47a6a51 feat(ui): dock como panel con pestanas underline (035)
aa02d15 feat(ui): hoja con sombra, canvas a sangre y fit de pagina (034)
b50f778 feat(ui): toolbar de una fila con iconos y popover Align (033)
f0a2f9c feat(ui): variantes de boton y jerarquia del header (032)
4070688 feat(ui): tokens vs-* y tipografia base de botones (031)
0adfbaa fix(ui): body margin 0 - header a sangre sin scroll vertical (030)
```

### Gates finales

`tsc --noEmit` 0 · ESLint 0 errores / 0 avisos · vitest 720/720 · Prettier OK · working tree limpio.

### Checks por tarea

- **T-V1 / 030** (`0adfbaa`): `body{margin:0}` — header a sangre, sin scroll vertical.
- **T-V2 / 031** (`4070688`): 13 tokens `:root` `--vs-*` + botones peso 500 13px.
- **T-V3 / 032** (`f0a2f9c`): variantes `.vs-btn` — header con 1 primario (Export… → diálogo),
  outline, danger hover rojo; botón directo "Export SVG" eliminado (consolidado en "Export…");
  `recipeRegression` adaptado; **21/21 checks**.
- **T-V4 / 033** (`b50f778`): toolbar 1 fila (37px) con iconos Lucide + `sr-only` + `title`,
  divisores verticales, `Align ▾` como popover flotante (fix overflow-x); **20+ checks**.
- **T-V5 / 034** (`aa02d15`): hoja con fondo `canvas-bg`, `.vs-page` sombra S1, radio 0,
  `fitToPage(24)` al final del arranque → margen 24.00 exacto en 1366 y 1280.
- **T-V6 / 035** (`47a6a51`): dock panel puro; tabs `role=tab` + `aria-selected` subrayado 2px
  en ambas barras, sin títulos repetidos, section titles 11px; **46/46 checks**.
- **T-V7 / 036** (`264d71e`): tarjetas con Insert + menú ⋯ (Delete último en rojo), footer
  ghost, 1 línea de acciones a 1280; **25/25 checks**; incluye la remediación CSS `.vs-menu*`
  que T-V3 omitió (nota en el ticket, ver abajo).
- **T-V8 / 037** (`57e803b`): formas/presets/selección → `#2563eb`/`#60a5fa`,
  **RATIFICADA por humano (8B)**; **13/13 checks**.

### Dependencia T-V3 → T-V7 (resuelta)

Nota verbatim de ticket 036 (`notas`):

> Dependencia incumplida: el CSS .vs-menu* (spec T-V3 Paso 3.3) no se
> anadio en f0a2f9c por quedar bajo la rama no elegida; se aplico como
> remediacion verbatim durante T-V7, autorizada por el orquestador.

### Ratificación

**8B** — el humano ratificó el cambio de color de formas/presets/selección a
`#2563eb`/`#60a5fa` (T-V8 / ticket 037).

Pendiente: aceptación humana vía checklist `pendiente-pruebas/08-capa-visual.md`.
