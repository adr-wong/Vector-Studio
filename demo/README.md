# Demo MCP — Vector Studio + OpenCode

Carpeta de demostración: un **agente de OpenCode** conectado al **servidor MCP
de Vector Studio** (82 herramientas, transporte stdio) que construye SVGs sin
editar archivos ni ejecutar shell.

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
> guarda el documento en la librería como «Saludo» y expórtalo a PNG a 2×.
> Termina listando las herramientas MCP que llamaste.

O en una sola pasada, sin interfaz:

```bash
opencode run "Crea un SVG de 320×200 con un rectángulo rojo y devuélveme el SVG exportado"
```

## Qué está configurado

- **Servidor** (`opencode.json`): `type: local`, `command: npm run mcp`
  (= `tsx src/mcp/server.ts`), `cwd: ..` (raíz del repo) y
  `VECTOR_STUDIO_DATA_DIR=demo/.data`.
- **Agente** (`.opencode/agents/vector-studio-demo.md`): `mode: primary`,
  es el `default_agent` del directorio; permisos con `edit` y `shell` en
  `deny`, así el agente **solo** puede actuar a través del MCP.

## Evidencia de que funciona

1. `opencode mcp list` → `vector-studio connected` (OpenCode hizo el handshake
   MCP y listó las 82 herramientas).
2. Tras una pasada, `demo/.data/state.json` contiene el documento trabajado con
   la key `vector-studio:document` y `demo/.data/library.json` los ítems
   guardados: son escrituras reales del servidor, no del navegador.
3. La respuesta del agente nombra las herramientas llamadas
   (`vs_document_create`, `vs_element_add`, `vs_export_svg`, …).

Los datos de `demo/.data/` son desechables: bórralos cuando quieras empezar de
cero.
