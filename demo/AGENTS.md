# Demo — Vector Studio MCP desde OpenCode

Este directorio es una **demostración aislada** del servidor MCP de Vector
Studio: un agente de OpenCode que crea, edita, anima y exporta SVGs usando solo
las herramientas MCP (sin tocar archivos ni shell).

## Qué hay aquí

| Archivo                                  | Qué es                                                                         |
| ---------------------------------------- | ------------------------------------------------------------------------------ |
| `opencode.json`                          | Config del proyecto: servidor MCP `vector-studio` (stdio) + agente por defecto |
| `.opencode/agents/vector-studio-demo.md` | El agente: prompt de rol + permisos (niega `edit` y `shell`)                   |
| `AGENTS.md`                              | Instrucciones que OpenCode carga para cualquier agente que trabaje aquí        |
| `.data/`                                 | Datos del servidor (se crea al primer uso; está en `.gitignore`)               |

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

## Cómo comprobarlo

```bash
cd demo
opencode mcp list                          # → ✓ vector-studio  connected
opencode run "Crea un SVG de 320×200 con un rectángulo azul y expórtalo a SVG; di qué tools llamaste"
ls .data                                   # → state.json y library.json (persistido real)
```

Ideas de prueba: animar con `vs_animation_add`, guardar en la librería con
`vs_library_save_document`, insertar un preset con `vs_preset_insert_shape`,
exportar a PNG con `vs_export_raster { "format": "png", "scale": 2 }`.

Más detalle: [`../docs/mcp-api.md`](../docs/mcp-api.md) (contrato de las 82
herramientas) y [`../README.md`](../README.md) § Servidor MCP.
