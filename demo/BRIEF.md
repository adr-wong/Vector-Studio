# BRIEF — Demo Fase 7 · Agent End-to-End Demo

**Fase:** 7 ([`../plan/phase-07-agent-demo.md`](../plan/phase-07-agent-demo.md)) ·
**Marco:** [spec 05 — MCP Server](../specs/05-mcp-server.md) · **Marker:** M7

Este brief define los **4 escenarios** que un agente debe completar contra el
servidor MCP de Vector Studio para probar la promesa del producto: un agente
construye SVGs completos —formas, organización, animaciones, librería y
export— **solo con tools MCP**, sin tocar la UI. Un segundo agente revisa la
salida contra este brief y contra la paridad de specs.

## Cómo se ejecuta en vivo

```bash
cd demo
opencode mcp list     # ✓ vector-studio  connected (82 tools en 8 grupos)
opencode run "<prompt del escenario>"
```

Cada escenario traja su prompt listo para pegar en `opencode run "…"`. El agente
por defecto (`vector-studio-demo`) solo puede escribir en `output/` y lanzar un
navegador; todo lo demás pasa por MCP. Contrato de las 82 tools:
[`../docs/mcp-api.md`](../docs/mcp-api.md).

---

## S1 · Formas y organización

**Objetivo:** demostrar que el agente compone y organiza arte como la UI:
presets, agrupar/desagrupar, duplicar, transformar y estilizar.

**Pasos:**

1. `vs_document_create` → documento **640×480** (leer antes con
   `vs_document_get` si ya hay documento de trabajo).
2. `vs_preset_list_shapes` → elegir ids del catálogo (16 presets) y
   `vs_preset_insert_shape` × 3 (p. ej. `five-point-star`, `arrow-right`,
   `heart`).
3. `vs_element_list` → tomar ids reales; `vs_element_group` sobre dos de ellos
   y después `vs_element_ungroup` sobre el grupo.
4. `vs_element_duplicate` del elemento restante.
5. Transformar: `vs_element_move` (translate), `vs_element_rotate` (grados) y
   `vs_element_scale` (factores).
6. Estilos: `vs_element_update` (fill/stroke/stroke-width) +
   `vs_element_set_name` para nombrar capas.
7. `vs_document_get` → verificar; `vs_export_svg` → escribir el **texto exacto**
   en `output/formas.svg`, abrirlo en el navegador y actualizar `output/INDEX.md`.

**Checklist de aceptación:**

- [ ] `vs_document_get` devuelve `width: 640`, `height: 480`.
- [ ] Hay ≥ 4 elementos: 3 presets insertados + 1 duplicado (ids frescos).
- [ ] Existió un grupo (`type: "group"`) y tras `vs_element_ungroup` los hijos
      quedaron sueltos (sin `parentId`), con geometría absoluta conservada.
- [ ] Al menos un elemento con `rotation` ≠ 0 y otro con `width`/`height`
      distintos a los originales (escala).
- [ ] El `fill` de algún elemento difiere del preset original.
- [ ] `output/formas.svg` existe con el texto **byte a byte** de `vs_export_svg`
      y `output/INDEX.md` conserva las filas previas + la nueva.

**Prompt:**

```bash
opencode run "Crea un documento 640×480 con vs_document_create e inserta 3 presets con vs_preset_insert_shape (five-point-star, arrow-right, heart). Con vs_element_list toma los ids: agrupa estrella+flecha con vs_element_group y desagrupa con vs_element_ungroup, duplica el corazón con vs_element_duplicate, transforma con vs_element_move, vs_element_rotate y vs_element_scale, y cambia estilos con vs_element_update + vs_element_set_name. Verifica con vs_document_get, exporta con vs_export_svg y escribe el SVG exacto en output/formas.svg, ábrelo en el navegador y añade tu fila a output/INDEX.md. Cierra informando tools llamadas, ids, changed y rutas."
```

---

## S2 · Animación completa

**Objetivo:** demostrar que el agente anima una escena con varias animaciones
tipadas y timing preciso, y exporta un SVG animado equivalente al de la UI
(spec 03).

**Pasos:**

1. `vs_document_create` (640×480) y `vs_element_add` × 3 (p. ej. `rect`,
   `ellipse`, `text` con `content`).
2. `vs_animation_add` en cada elemento (el servidor asigna el `id`):
   - `rect` → `translate` (`from: {x: 0, y: 0}` → `to: {x: 200, y: 0}`,
     `durationMs: 1500`, `repeat: 3`, `easing: "ease-in-out"`).
   - `ellipse` → `rotate` (`from: 0` → `to: 360`, `durationMs: 3000`,
     `repeat: "infinite"`, `easing: "linear"`).
   - `text` → `opacity` (`from: 0` → `to: 1`, `delayMs: 500`,
     `durationMs: 1000`, `easing: "ease-out"`).
3. `vs_animation_update` sobre una (cambiar `durationMs` a 2500 y
   `easing` a `"ease-out"`) para demostrar edición de timing.
4. `vs_animation_list` por cada elemento → verificar las 3 animaciones.
5. `vs_export_svg` (por defecto incluye animaciones) → escribir el texto exacto
   en `output/animado.svg`, abrirlo en el navegador (debe reproducirse) y
   actualizar `output/INDEX.md`.

**Checklist de aceptación:**

- [ ] `vs_animation_list` devuelve ≥ 3 animaciones de tipos distintos
      (`translate`, `rotate`, `opacity`) repartidas en ≥ 2 elementos.
- [ ] Timing distinto por animación: `delayMs`/`durationMs`/`easing` variados;
      la actualizada con `vs_animation_update` refleja los valores nuevos.
- [ ] `vs_document_get` muestra las animaciones en `element.animations` de
      sus elementos (sin alterar el estado estático base).
- [ ] El documento animado quedó en la librería: `vs_library_save_document` →
      id `lib_…` y `vs_library_search` lo encuentra (mismo formato que la UI).
- [ ] `output/animado.svg` contiene las definiciones de animación (SMIL) y
      reproduce el movimiento al abrirlo en el navegador.
- [ ] El texto de `output/animado.svg` es el exacto de `vs_export_svg` y la
      fila nueva está en `output/INDEX.md`.

**Prompt:**

```bash
opencode run "Crea un documento 640×480 con vs_document_create y añade 3 elementos con vs_element_add (rect, ellipse, text). Con vs_animation_add anima: translate de 200px en el rect (durationMs 1500, repeat 3, ease-in-out), rotate 0→360 en el ellipse (durationMs 3000, repeat infinite, linear) y fade de opacidad 0→1 en el text (delayMs 500, durationMs 1000). Ajusta una animación con vs_animation_update (durationMs 2500, easing ease-out) y verifica con vs_animation_list; y verifica con vs_document_get que cada elemento muestra element.animations. Guarda el documento animado en la librería con vs_library_save_document (name «Animación Fase 7») y verifica que aparece con vs_library_search. Exporta con vs_export_svg y escribe en output/animado.svg exactamente el payload de vs_export_svg, sin añadir saltos de línea ni ningún carácter extra; ábrelo para verlo animar. Lee output/INDEX.md antes de reescribirlo y conserva las filas previas (añade solo la tuya). Cierra informando tools, ids de animación, ids lib_…, changed y rutas."
```

---

## S3 · Librería end-to-end

**Objetivo:** demostrar el ciclo completo de la librería por MCP (spec 04):
guardar documento y selección como forma, buscar/recuperar, y exportar →
importar un archivo `.library.json`.

**Pasos:**

1. `vs_document_create` + `vs_element_add` × 3 para componer un documento
   sencillo.
2. `vs_selection_set` con los ids de los elementos →
   `vs_library_save_selection_as_shape { name }` (selección vacía ⇒
   `state_conflict`).
3. `vs_library_save_document { name }` → guarda el documento de trabajo como
   ítem `kind: "document"`.
4. `vs_library_list`, `vs_library_search { query }` y `vs_library_get { id }`
   → verificar ids `lib_…`, `kind`, `thumbnail` y `content`.
5. `vs_library_export { ids? }` → envelope
   `{ format: "vector-studio-library", version: 1, items[] }`; reimportarlo tal
   cual con `vs_library_import { file }` (los ids entrantes se sustituyen y los
   choques de nombre reciben sufijo ` (2)`).
6. `vs_export_svg` → escribir el documento en `output/libreria.svg`, abrirlo y
   actualizar `output/INDEX.md`.

**Checklist de aceptación:**

- [ ] `vs_library_list` muestra ≥ 2 ítems `lib_…`: uno `kind: "document"` y uno
      `kind: "shape"` con `thumbnail` `data:image/svg+xml,…`.
- [ ] `vs_library_search` encuentra el ítem por subcadena de nombre
      (case-insensitive) y `vs_library_get` devuelve su `content` completo.
- [ ] `vs_library_export` devuelve el envelope con
      `format: "vector-studio-library"` y `version: 1`.
- [ ] `vs_library_import` con ese mismo objeto reporta `imported ≥ 1` (y
      `renamed` por los choques de nombre ` (2)`).
- [ ] `demo/.data/library.json` contiene los ítems con el mismo formato que la
      UI (importables desde el panel de librería → **Import**).
- [ ] `output/libreria.svg` + fila nueva en `output/INDEX.md`.

**Prompt:**

```bash
opencode run "Crea un documento 640×480 con vs_document_create y añade 3 elementos con vs_element_add. Selecciónalos con vs_selection_set, guárdalos con vs_library_save_selection_as_shape (name «Icono demo») y guarda el documento con vs_library_save_document (name «Demo Fase 7»). Verifica con vs_library_list, vs_library_search y vs_library_get (ids lib_…). Exporta la libreria con vs_library_export y reimporta el objeto devuelto con vs_library_import. Exporta el SVG con vs_export_svg, escribe el texto exacto en output/libreria.svg, ábrelo en el navegador y añade tu fila a output/INDEX.md. Cierra informando tools, ids lib_…, imported/renamed, changed y rutas."
```

---

## S4 · Referencia y binarios

**Objetivo:** demostrar las imágenes de referencia (trazado) y la exportación
binaria: el PNG/PDF viajan como `base64` en la respuesta y **no se escriben a
disco**.

**Pasos:**

1. `vs_document_create` (640×480).
2. `vs_reference_add` con `src` **data-URI** (`data:image/…` — el host rechaza
   cualquier otra cosa): un SVG mínimo del propio prompt, o el operador puede
   convertir a data-URI un archivo de [`../SVGs_Samples/`](../SVGs_Samples/)
   (el agente no puede leer archivos: `shell`/`edit` están denegados salvo
   `output/**` y el navegador). `width`/`height` del trazado.
3. `vs_reference_set_locked { locked: true }` y `vs_reference_list` para
   verificar (la referencia va detrás de los elementos, excluida de exports por
   defecto).
4. Trazar sobre la referencia: `vs_element_add` + `vs_element_update` +
   `vs_element_move` siguiendo la silueta de la referencia.
5. `vs_export_raster { format: "png", scale: 2 }` → `{ base64, mimeType,
width, height, filename }` en el informe; `vs_export_pdf` → `{ base64,
mimeType, filename }` en el informe. **No intentar escribirlos a disco.**
6. `vs_export_svg` (sin referencia por defecto) → `output/referencia.svg`,
   abrirlo y actualizar `output/INDEX.md`.

**Checklist de aceptación:**

- [ ] `vs_reference_list` devuelve 1 referencia con `src` empezando por
      `data:image/` y `locked: true`.
- [ ] ≥ 2 elementos trazados encima de la referencia (`vs_element_list`), con
      bounds dentro del área de la referencia.
- [ ] El informe del PNG reporta `mimeType: "image/png"`, `filename`,
      dimensiones **2×** el documento (1280×960 para 640×480 con `scale: 2`),
      la **longitud** de su `base64` y sus primeros 80 caracteres (sin el
      payload entero).
- [ ] El informe del PDF reporta `mimeType: "application/pdf"`, `filename`, la
      **longitud** de su `base64` y sus primeros 80 caracteres.
- [ ] `output/` contiene solo `*.svg` + `INDEX.md`: **ningún** `.png`/`.pdf`
      (los binarios solo se reportan en el informe: longitud + muestra del
      `base64`, no el payload entero).
- [ ] `output/referencia.svg` no incluye la referencia
      (`includeReferenceImages: false` por defecto) y su texto es el exacto de
      `vs_export_svg`.

**Prompt:**

```bash
opencode run "Crea un documento 640×480 con vs_document_create y añade una imagen de referencia con vs_reference_add usando como src este data-URI: data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20width=%22320%22%20height=%22240%22%3E%3Crect%20width=%22320%22%20height=%22240%22%20fill=%22%23e2e8f0%22/%3E%3Ccircle%20cx=%22160%22%20cy=%22120%22%20r=%2280%22%20fill=%22%23cbd5e1%22/%3E%3C/svg%3E (width 320, height 240). Bloquéala con vs_reference_set_locked y verifica con vs_reference_list. Traz encima con vs_element_add + vs_element_update un círculo y un rectángulo que sigan la referencia, moviéndolos con vs_element_move. Exporta con vs_export_raster (format png, scale 2) y vs_export_pdf: reporta de cada uno mimeType, filename, dimensiones (el PNG, 1280×960) y la longitud de su base64 con sus primeros 80 caracteres — no pegues el payload entero en tu informe, no los escribas a disco. Escribe además el SVG de vs_export_svg en output/referencia.svg (sin la referencia), ábrelo y añade tu fila a output/INDEX.md. Cierra informando tools, ids, mimeType/filename/dimensiones de los binarios y rutas."
```

---

## Reglas de la demo

Resumen operativo (detalle y fundamento en
[AGENTS.md](AGENTS.md) § «Instrucciones para el agente que trabaje aquí» —
ese es el documento maestro; aquí no se duplican):

1. **Lee antes de escribir**: `vs_document_get` / `vs_element_list` para obtener
   los ids reales del documento de trabajo.
2. **Nunca inventes ids**: `el_…`, `lib_…` y los ids de animación salen solo de
   las respuestas de las tools.
3. **Una intención, una tool**, y verifica cada mutación con `vs_document_get` o
   `vs_element_list` antes de continuar.
4. **Reporta siempre** en el cierre: tools llamadas, ids, `filename`,
   `mimeType`, `changed` y las rutas escritas.
5. **Entrega en `output/`**: escribe el **texto exacto** que devolvió
   `vs_export_svg` (el payload es el archivo), ábrelo en el navegador y
   mantén `output/INDEX.md` añadiendo tu fila sin borrar las previas.
6. **Binarios solo `base64`**: `vs_export_raster` / `vs_export_pdf` viajan en el
   informe; no se escriben a disco.
7. Si el MCP no está disponible, dilo; no lo simules.

## Criterios de aceptación de la fase (spec 05 · M7)

- [ ] El agente completó la demo **solo con tools MCP** (sin shell/edit fuera de
      las excepciones de `output/**` y el navegador).
- [ ] La salida se acepta como **equivalente a la producida por la UI**
      (comparación visual + estructural de los 4 escenarios).
- [ ] **Evidencia retenida** según spec 06: prompts/llamadas, archivos en
      `output/`, notas de comparación y el activo guardado en la librería.
- [ ] Aceptación humana registrada y fila **M7** actualizada
      (spec 05, marker «End-to-end agent demo»).
- [ ] Gaps de tools detectados → registrados como fixes (volver a Fase 6 si se
      rompe la paridad).
