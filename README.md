# Vector Studio

**Vector Studio** es un editor de gráficos vectoriales (SVG) que corre como una
aplicación de una sola página en el navegador — sin frameworks, escrita en
TypeScript estricto con Vite. Permite dibujar y editar formas (rect, elipse,
línea, path, polígono, texto, imagen, grupos), deshacer/rehacer por gesto,
animar elementos con SMIL, usar imágenes de referencia, guardar documentos y
formas en una librería local (IndexedDB) y exportar a archivo `.svg`.

**Estado:** Fases 0–7, 4.5, 4.6 y 9 completadas (hitos M0–M7 y M9: editor core,
imágenes de referencia, animaciones, librería y formas, formatos de exportación,
servidor MCP con 82 tools, demo end-to-end de agente y hardening/release). La
Fase 8 (módulo WASM) es opcional y no se ejecutó. El roadmap vive en
[`plan/`](plan/) y las especificaciones numeradas en [`specs/`](specs/).

## Requisitos

- Node.js 18+ y npm.

## Uso

```bash
npm install        # instalar dependencias
npm run dev        # servidor de desarrollo en http://localhost:5173
```

Abrir `http://localhost:5173`, dibujar en el canvas y usar la cabecera
(**Save to library**, **Export SVG**, **Borrar todo**) y los paneles
laterales (herramientas, propiedades, referencia, librería, preview).

## Comandos

| Comando                 | Qué hace                                          |
| ----------------------- | ------------------------------------------------- |
| `npm run dev`           | Servidor de desarrollo (Vite) en el puerto 5173   |
| `npm test`              | Suite completa de tests (Vitest, jsdom)           |
| `npm run build`         | Typecheck + build de producción en `dist/`        |
| `npm run typecheck`     | Solo typecheck (`tsc --noEmit`)                   |
| `npm run typecheck:mcp` | Typecheck de la capa MCP (`src/mcp/`)             |
| `npm run lint`          | ESLint sobre todo el código TypeScript            |
| `npm run format`        | Formatea el repo con Prettier                     |
| `npm run mcp`           | Servidor MCP por stdio (para agentes IA)          |
| `npm run mcp:smoke`     | Auto-verificación del servidor MCP (82 tools)     |
| `npx tsc -p scripts`    | Typecheck de los scripts de utilería (`scripts/`) |
| `npm run tickets`       | CLI de tickets (`python3 scripts/tickets.py`)     |

## Servidor MCP (Fase 6)

Vector Studio incluye un **servidor MCP** (Model Context Protocol): expone el
editor como **82 herramientas en 8 grupos** que un agente IA puede llamar por
**stdio**, operando sobre el **mismo modelo de documento y los mismos servicios
que la UI** (`DocumentGraph`, `Selection`, `LibraryService`, los serializadores
de exportación). Un SVG construido por un agente renderiza y anima igual que uno
hecho a mano en el canvas.

### Qué puede hacer un agente

| Grupo            | Herramientas                                                                                                                                                                                                       | Ejemplos de tarea                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `document` (10)  | create, get, replace, clear, import_svg, undo, redo, history, begin/commit_transaction                                                                                                                             | «Crea un lienzo de 640×480», «importa este SVG», «deshaz el último cambio»                     |
| `element` (28)   | add, get, list, bounds, update, move, set_position, resize, scale, rotate, opacity, font, content, geometry, line endpoints, visibility, lock, name, z-order, remove, duplicate, group, ungroup, align, distribute | «Añade un rect rojo en (40,40)», «agrupa los tres textos», «alinea a la izquierda», «rota 15°» |
| `selection` (7)  | get, set, add, remove, toggle, select_reference, clear                                                                                                                                                             | «Selecciona los dos círculos para guardarlos como forma»                                       |
| `reference` (11) | list, get, add, update, visibility, lock, remove, clear, z-order                                                                                                                                                   | «Pon esta imagen de trazado al 50% de opacidad detrás del arte»                                |
| `animation` (5)  | list, add, update, remove, apply_builtin_preset                                                                                                                                                                    | «Que el logo rote 360° en 2 s, 3 veces»                                                        |
| `library` (15)   | list, search, get, save_document, update_document, open, insert, rename, duplicate, delete, save_selection_as_shape, save_animation_preset, apply_preset, export, import                                           | «Guarda el póster como "Poster"», «reutiliza la forma guardada», «exporta la librería a JSON»  |
| `preset` (3)     | list_shapes, insert_shape, list_animations                                                                                                                                                                         | «Inserta la estrella de 5 puntas del catálogo»                                                 |
| `export` (3)     | svg, raster (png/webp/jpeg), pdf                                                                                                                                                                                   | «Expórtalo a PNG a 2×», «dame el SVG animado», «PDF vectorial para imprimir»                   |

Además: validación de entrada antes de tocar nada (una petición malformada
**nunca** corrompe el documento), respuestas JSON estructuradas con
`ok`/`changed`, errores tipados (`not_found`, `invalid_input`, `state_conflict`,
`locked`…) y un paso de deshacer por llamada. El inventario completo, el formato
de cada respuesta y el catálogo de errores están en
[`docs/mcp-api.md`](docs/mcp-api.md) (spec [05](specs/05-mcp-server.md)).

### Arrancar y verificar

```bash
npm run mcp        # arranca el servidor por stdio (stdout = protocolo MCP)
npm run mcp:smoke  # auto-verificación: lista las 82 tools, llama una por
                   # grupo, rechaza una inválida y comprueba el persistido
```

Requiere **Node.js 20+** (el SDK MCP v2). El servidor imprime en stderr; nada
debe escribirse en stdout.

### Conectar el servidor a un agente

El transporte es **stdio**: el cliente MCP lanza el proceso y habla con él por
sus descriptores estándar. Cualquier cliente MCP lo sirve con el mismo par
`command`/`args`:

```json
{
  "mcpServers": {
    "vector-studio": {
      "command": "npm",
      "args": ["--prefix", "/ruta/completa/a/Vector_Studio", "run", "mcp"],
      "env": { "VECTOR_STUDIO_DATA_DIR": "/ruta/para/los/datos" }
    }
  }
}
```

- **Claude Desktop** — pega ese objeto en `claude_desktop_config.json`
  (macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`;
  Windows: `%APPDATA%\Claude\claude_desktop_config.json`) y reinicia la app.
- **Claude Code** — desde la raíz del repositorio:

  ```bash
  # la ruta de datos por defecto es ~/.vector-studio
  claude mcp add --transport stdio vector-studio -- npm run mcp

  # con un directorio de datos propio (las opciones van ANTES del nombre)
  claude mcp add --transport stdio --env VECTOR_STUDIO_DATA_DIR=/ruta/datos \
    vector-studio -- npm run mcp
  ```

  También sirve `claude mcp add-json vector-studio '<el objeto de arriba>'`
  para fijar la ruta absoluta del repositorio sin depender del directorio de
  trabajo. Verifica con `claude mcp list` (debe mostrar `vector-studio ✓`).

- **Otros clientes** (Cursor, Windsurf, Zed o cualquier cliente con soporte
  MCP stdio): mismo `command`/`args`; el nombre del servidor es libre. Tras
  conectar, `tools/list` debe devolver las 82 herramientas.

Una vez conectado basta pedirle al agente, por ejemplo:

> «Crea un SVG de 640×480 con un título, un rectángulo azul y un texto;
> añade una animación de opacidad infinita; guárdalo en la librería como
> "Banner" y expórtalo a PNG a 2×.»

### Demo

[`demo/`](demo/) trae un agente de OpenCode ya conectado al servidor (permisos:
`shell` y `edit` en deny, con excepciones para el navegador
(`brave-browser`/`google-chrome`) y `output/**`):

```bash
cd demo && opencode        # el agente "vector-studio-demo" sale por defecto
```

Los resultados quedan en dos sitios: `demo/output/` (SVG + `INDEX.md`, para
**personas** — el agente los abre en Brave/Chrome) y
`demo/.data/` (`state.json` + `library.json`, para **agentes**). Detalle en
[`demo/README.md`](demo/README.md).

### Datos

El servidor persiste en `~/.vector-studio/` (cambiable con la variable de
entorno `VECTOR_STUDIO_DATA_DIR`):

- `state.json` — el documento de trabajo con **las mismas keys** que el
  LocalStorage de la UI (`vector-studio:document`, `vector-studio:settings`);
- `library.json` — los ítems de librería con **la misma forma** que los que
  guarda IndexedDB.

> **Nota:** el medio de almacenamiento difiere (archivo vs. almacenamiento del
> navegador), pero los datos son intercambiables: la librería se mueve de un
> lado a otro con **Export/Import** de la librería (mismo formato `vector-studio-library`).
> El documento de trabajo del navegador y el del servidor no se sincronizan en
> vivo; es una desviación registrada de la spec 05.

## Estructura

```
app.ts            # Composition root: cablea paneles, teclado, persistencia
index.html        # Entry HTML (Vite)
src/
  shared/         # Modelo de documento, constantes, presets, helpers compartidos
  host/           # La aplicación en ejecución
    scene-graph/  # Árbol del documento, selección, transformaciones, import SVG
    ui/           # Canvas, preview, export, layout, paneles
    persistence/  # LocalStorage + IndexedDB
    library/      # Servicio de librería (spec 04)
  worker/         # Reservado para el módulo WASM futuro (Phase 8)
  mcp/            # Servidor MCP (Phase 6): session, tools/, raster, server.ts
scripts/          # Utilerías (CLI de tickets, verificación de export)
tickets/          # Archivos de tickets (flujo local de trabajo)
plan/             # Planes de fase (cómo se construye y qué falta)
specs/            # Especificaciones numeradas 01–10
```

El árbol detallado y las convenciones de capas están en
[`plan/folder-layout.md`](plan/folder-layout.md) (as-built).

## Desarrollo

- **Tests** colocados junto al código (`*.test.ts`); `app.ts` se verifica con
  smoke test en navegador (Chromium) porque es el composition root.
- **TypeScript estricto, sin `any`** — ESLint lo hace cumplirse
  (`@typescript-eslint/no-explicit-any: error`).
- **Formato** con Prettier (config en `.prettierrc`); ejecutar
  `npm run format` antes de commitear.
- Cada cambio termina con `npm run lint`, `npm run typecheck` y `npm test`
  en verde.

## Documentación relacionada

- [`plan/README.md`](plan/README.md) — índice de fases y su estado.
- [`specs/README.md`](specs/README.md) — especificaciones del producto.
- [`AGENTS.md`](AGENTS.md) — guía operativa para agentes de IA.
