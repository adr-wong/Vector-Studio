# Demo — Vector Studio MCP desde OpenCode

Este directorio es una **demostración aislada** del servidor MCP de Vector
Studio: un agente de OpenCode que crea, edita, anima y exporta SVGs usando solo
las herramientas MCP. Solo puede escribir en `output/` y lanzar un navegador
(`brave-browser` / `google-chrome`, con `xdg-open` de reserva) para mostrar el
resultado.

## Qué hay aquí

| Archivo                                  | Qué es                                                                                                      |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `opencode.json`                          | Config del proyecto: servidor MCP `vector-studio` (stdio) + agente por defecto                              |
| `.opencode/agents/vector-studio-demo.md` | El agente: prompt de rol + permisos (deny de `shell`/`edit`, con excepciones para el navegador y `output/`) |
| `AGENTS.md`                              | Instrucciones que OpenCode carga para cualquier agente que trabaje aquí                                     |
| `output/`                                | **Resultados para personas**: SVG que el agente escribe (se crea al primer uso)                             |
| `.data/`                                 | **Resultados para máquinas**: `state.json` + `library.json` (se crea al primer uso)                         |

## Cómo usarlo

```bash
cd demo
opencode                      # TUI: ya sale el agente "vector-studio-demo"
opencode run "…"              # una pasada sin interfaz (usa el agente por defecto)
```

El servidor MCP se lanza así (ver `opencode.json`):

```jsonc
{
  "mcp": {
    "servers": {
      "vector-studio": {
        "type": "local",
        "command": ["npm", "run", "mcp"], // npm run mcp = tsx src/mcp/server.ts
        "cwd": "..", // se ejecuta en la raíz del repo
        "environment": { "VECTOR_STUDIO_DATA_DIR": "demo/.data" },
      },
    },
  },
}
```

## Resultados: cómo los ve una persona y cómo los ve un agente

**Persona** — el agente escribe el SVG y **lo abre en un navegador**
(`brave-browser`, o `google-chrome` si falta; nunca `xdg-open` como primera
opción: en este equipo abre la galería de imágenes). Van en segundo plano y no
bloquean:

```bash
ls output/                          # *.svg escritos por el agente + INDEX.md
brave-browser output/<archivo>.svg >/dev/null 2>&1 &
```

También puede importar `.data/library.json` en la aplicación (panel de librería
→ **Import**) y ver el documento o la forma en el canvas.

**Agente** — lee datos:

- el informe de la conversación trae los `id` (`el_…`, `lib_…`), `filename`,
  `mimeType` y `changed` de cada llamada;
- `.data/state.json` (documento de trabajo, key `vector-studio:document`) y
- `.data/library.json` (ítems con el mismo formato que la UI) se leen directo;
- los binarios (PNG/WebP/JPEG/PDF) viajan como `base64` en el `result` de
  `vs_export_raster` / `vs_export_pdf` — no se escriben a disco.

## Cómo comprobarlo

```bash
cd demo
opencode mcp list                          # → ✓ vector-studio  connected
opencode run "Crea un SVG de 320×200 con un rectángulo azul, guárdalo en output/azul.svg y ábrelo"
ls output/                                 # → azul.svg + INDEX.md
ls .data/                                  # → state.json y library.json (persistido real)
```

Ideas de prueba: animar con `vs_animation_add`, guardar en la librería con
`vs_library_save_document`, insertar un preset con `vs_preset_insert_shape`,
exportar a PNG con `vs_export_raster { "format": "png", "scale": 2 }`.

Más detalle: [`../docs/mcp-api.md`](../docs/mcp-api.md) (contrato de las 82
herramientas) y [`../README.md`](../README.md) § Servidor MCP.

## Instrucciones para el agente que trabaje aquí

1. **Descubre** las herramientas del servidor `vector-studio` (82 en 8 grupos;
   contrato en `../docs/mcp-api.md`) antes de usarlas.
2. **Lee antes de escribir**: `vs_document_get` / `vs_element_list` para obtener
   ids reales; nunca inventes `el_…` / `lib_…`.
3. **Una intención, una herramienta**, y verifica el resultado con
   `vs_document_get` o `vs_element_list`.
4. **Envelope**: `ok`, `changed` y `result` (o `error.code`). `reason: "locked"`
   ⇒ desbloquea con `vs_element_set_locked { "locked": false }`. `not_found`
   ⇒ el id no existe. Cada llamada mutante es UN paso de deshacer.
5. **Entrega para personas**: escribe los SVG en `output/` con el texto exacto
   de `vs_export_svg` y **ábrelos en un navegador**, probando en este orden hasta
   el primero que funcione:
   `brave-browser output/<archivo>.svg >/dev/null 2>&1 &` →
   `google-chrome output/<archivo>.svg >/dev/null 2>&1 &` →
   `xdg-open output/<archivo>.svg >/dev/null 2>&1 &`.
   **No uses `xdg-open` el primero**: en este equipo abre la galería de imágenes.
   No esperes a que se cierre; si los tres fallan, reporta la ruta igualmente.
   Mantén `output/INDEX.md` **leyéndolo antes de reescribirlo** y conservando
   las filas previas (añade la tuya). No intentes escribir binarios: van como
   `base64` en el informe.
6. **Entrega para agentes**: reporta siempre ids, `filename`, `mimeType` y
   `changed`; los ítems guardados quedan en `.data/library.json` (mismo formato
   que la UI, importable desde el panel de librería).
7. **Cierre**: informe con las herramientas llamadas, qué cambió, las rutas de
   los archivos escritos y si abriste el navegador. Si el MCP no está
   disponible, dilo; no lo simules.
