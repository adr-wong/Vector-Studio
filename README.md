# Vector Studio

**Vector Studio** es un editor de gráficos vectoriales (SVG) que corre como una
aplicación de una sola página en el navegador — sin frameworks, escrita en
TypeScript estricto con Vite. Permite dibujar y editar formas (rect, elipse,
línea, path, polígono, texto, imagen, grupos), deshacer/rehacer por gesto,
animar elementos con SMIL, usar imágenes de referencia, guardar documentos y
formas en una librería local (IndexedDB) y exportar a archivo `.svg`.

**Estado:** Fases 0–6 completadas (M1–M6: editor core, imágenes de referencia,
animaciones, librería y formas, formatos de exportación y servidor MCP). El
roadmap vive en [`plan/`](plan/) y las especificaciones numeradas en
[`specs/`](specs/).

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

El servidor expone **82 herramientas en 8 grupos** (documento, elemento,
selección, imagen de referencia, animación, librería, presets y exportación)
por **stdio**, para que un agente IA cree, edite, anime, exporte y guarde SVGs
con la misma lógica y el mismo modelo que la UI. El inventario, el envelope de
respuestas y el catálogo de errores viven en
[`docs/mcp-api.md`](docs/mcp-api.md).

```bash
npm run mcp        # arranca el servidor por stdio (para configurarlo en un cliente MCP)
npm run mcp:smoke  # auto-verificación: lista las tools, llama una por grupo,
                   # rechaza una inválida y comprueba el persistido en disco
```

Los datos se guardan en `~/.vector-studio/` (`state.json` con las mismas keys
que el LocalStorage de la UI y `library.json` con los mismos ítems que
IndexedDB); se puede cambiar con la variable `VECTOR_STUDIO_DATA_DIR`.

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
