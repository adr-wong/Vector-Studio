# Demo MCP — Vector Studio + OpenCode

Carpeta de demostración: un **agente de OpenCode** conectado al **servidor MCP
de Vector Studio** (82 herramientas, transporte stdio) que construye SVGs sin
usar shell y dejando los resultados listos para **personas** (archivos) y para
**agentes** (datos).

## Requisitos

- Node.js 20+ y npm (con `npm install` ya ejecutado en la raíz del repo).
- OpenCode V2 instalado (`opencode --version`).

## Arranque

```bash
cd demo
opencode mcp list     # debe mostrar: ✓ vector-studio  connected
opencode              # abre la TUI con el agente "vector-studio-demo"
```

En la TUI, prueba con algo como:

> Crea un documento de 640×480, añade un rectángulo azul y un texto «Hola»,
> guárdalo en la librería como «Saludo», escribe el SVG en `output/saludo.svg`,
> ábrelo en el navegador y actualiza `output/INDEX.md`. Termina listando las
> herramientas MCP que llamaste.

O en una sola pasada, sin interfaz:

```bash
opencode run "Crea un SVG de 320×200 con un rectángulo rojo, escríbelo en output/rojo.svg y ábrelo"
```

## Qué está configurado

- **Servidor** (`opencode.json`): `type: local`, `command: npm run mcp`
  (= `tsx src/mcp/server.ts`), `cwd: ..` (raíz del repo) y
  `VECTOR_STUDIO_DATA_DIR=demo/.data`.
- **Agente** (`.opencode/agents/vector-studio-demo.md`): `mode: primary`,
  es el `default_agent` del directorio; permisos con `shell` y `edit` en `deny`
  **con excepciones**: `brave-browser *`, `google-chrome *`,
  `google-chrome-stable *`, `xdg-open *` (abrir el resultado) y `output/**`
  (escribir los archivos). Todo lo demás pasa por el MCP.

## Resultados: para personas y para agentes

| Audiencia               | Dónde mirar                                                                   | Qué hay                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **Persona**             | `output/`                                                                     | Los `*.svg` que el agente escribe (mismo texto que devolvió `vs_export_svg`) y **abre en Brave/Chrome**, + `INDEX.md` con una fila por archivo |
| **Persona** (en la app) | `../` → `npm run dev` → panel de librería → **Import** ← `.data/library.json` | El documento/forma guardado por el agente, visible en el canvas                                                                                |
| **Agente**              | respuesta de cada tool                                                        | `id` (`el_…`, `lib_…`), `filename`, `mimeType`, `changed` en el envelope                                                                       |
| **Agente** (directo)    | `.data/state.json`, `.data/library.json`                                      | Documento de trabajo (key `vector-studio:document`) e ítems con el mismo formato que la UI                                                     |
| **Agente** (binarios)   | respuesta de `vs_export_raster` / `vs_export_pdf`                             | `base64` + `mimeType` + `filename` — no se escriben a disco                                                                                    |

Regla que sigue el agente: los SVG van **tal cual** a `output/` (el payload es el
archivo), **luego los abre en un navegador** (`brave-browser`, o
`google-chrome` si falta — no `xdg-open`, que aquí abre la galería de imágenes)
con el comando en segundo plano, los binarios viajan como `base64` en el
informe, y todo informe cierra con las herramientas llamadas + ids/filenames +
rutas escritas.

## Evidencia de que funciona

1. `opencode mcp list` → `vector-studio connected` (OpenCode hizo el handshake
   MCP y listó las 82 herramientas).
2. Tras una pasada, `demo/.data/state.json` contiene el documento trabajado con
   la key `vector-studio:document` y `demo/.data/library.json` los ítems
   guardados: son escrituras reales del servidor, no del navegador.
3. La respuesta del agente nombra las herramientas llamadas
   (`vs_document_create`, `vs_element_add`, `vs_export_svg`, …), las rutas que
   escribió en `output/` y si abrió el navegador.

`demo/.data/` y `demo/output/` son desechables: bórralos cuando quieras empezar
de cero.
