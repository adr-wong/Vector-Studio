# Justificación del Proyecto — Vector Studio

## 1. Problema / Outcome

### Problema

Hoy, crear y animar gráficos SVG requiere encadenar varias herramientas externas: un editor vectorial para dibujar, otro para animar, y otros más para exportar a PNG/WebP/JPEG/PDF vectorial. Además:

- Ninguna de esas herramientas permite que un **agente de IA** cree o edite SVGs programáticamente con la misma potencia que la interfaz humana.
- La mayoría exige cuenta, conexión o instalación; no hay una opción **offline, sin login**, que cubra el flujo completo (dibujar → animar → reutilizar → exportar).
- Reutilizar assets entre documentos depende de archivos sueltos, sin biblioteca persistente con búsqueda e import/export.

### Outcome (resultado para el usuario)

Una **única aplicación web (PWA)**, que se abre directamente en el editor sin login, con la que el usuario puede:

1. **Crear y editar** SVG (rectángulos, elipses, líneas, paths, texto) con selección, transformación, capas, alineación, grupos y undo/redo.
2. **Animar** elementos básicos (traslado, escala, rotación, opacidad, color) con timing y preview, exportando un SVG que reproduce las animaciones en el navegador.
3. **Trazar manualmente** sobre imágenes de referencia (sin auto-trace).
4. **Reutilizar** assets con una biblioteca local persistente (buscar, duplicar, insertar) y catálogo de formas predefinidas, con export/import de archivos para backup e intercambio.
5. **Exportar** el mismo documento a SVG, PNG, WebP, JPEG y **PDF vectorial** listo para impresión.
6. **Delegar a un agente de IA**, vía **MCP**, la creación/edición de SVGs con resultado **intercambiable** con el hecho desde la interfaz.

**Criterios de éxito** (baseline de aceptación, ver `specs/01-vision-and-scope.md`):

- El usuario produce un SVG animado y lo exporta en todos los formatos **sin ninguna herramienta externa**.
- Un agente, **solo con tools MCP**, produce un SVG equivalente al producido desde la UI.
- Todo el trabajo persiste **localmente** entre sesiones; la app funciona sin cuenta ni servidor.
- Cada hito del desarrollo muestra **evidencia de participación de agentes de IA**.

## 2. Integraciones / Herramientas

### Elementos conocidos necesarios para resolver el problema

| Categoría | Elemento | Para qué |
|---|---|---|
| Lenguaje base | **TypeScript** | Capa host: modelo de documento, UI, serialización SVG, historial |
| Rendimiento | **WebAssembly** (toolchain Rust o C/C++, a decidir en Fase 0) | Operaciones pesadas de vector: booleans de paths, simplificación, offsetting |
| Concurrencia | **Web Worker** | Ejecutar el módulo WASM sin bloquear el hilo principal |
| Persistencia | **IndexedDB / OPFS** | Biblioteca, documento de trabajo y datos de imágenes de referencia, todo local |
| Plataforma PWA | **Service Worker** + caché versionada | Offline tras la primera carga; MIME `application/wasm` |
| Export raster | **Canvas API** del navegador | Codificación PNG / WebP / JPEG |
| Export PDF | Codificador **PDF vectorial** (JS inicialmente, WASM opcional) | PDF listo para impresión sin pixelación |
| Integración IA | **Servidor MCP** (Model Context Protocol) + SDK | 6 grupos de tools: documento, edición, imágenes de referencia, animación, biblioteca/formas, export |
| Toolchain de build | Bundler/dev server + compilador TS (p. ej. Vite — decisión pendiente en `plan/phase-00-foundation.md`) | Compilar, empaquetar y servir la PWA |
| UI framework | A decidir en Fase 0 (React/Vue/vanilla) | Paneles, canvas, inspector de propiedades |
| Testing | Framework de tests (unit + e2e) | Criterios de salida de cada fase |
| Workflow de desarrollo | **Agentes de IA** (requerimientos, diseño, implementación, review, tests, docs) | Desarrollo asistido por IA en todo el ciclo de vida |
| Diagramación | **draw.io** | Diagrama de arquitectura de alto nivel (este entregable) |

### Integraciones externas

**Ninguna.** Explícitamente fuera de alcance: cuentas, autenticación, sync en la nube, colaboración multiusuario y servicios de red. El único intercambio con el exterior son **archivos** (import SVG; export de biblioteca; descargas de exportación).

## 3. Diagrama de arquitectura de alto nivel

**Herramienta:** draw.io → [`arquitectura-alto-nivel.drawio`](arquitectura-alto-nivel.drawio)

**Tipo de diagrama** (según la taxonomía del artículo de referencia): **diagrama de flujo de arquitectura** — nivel medio/alto, muestra todas las piezas componentes del flujo y cómo se comunican entre sí, sin detalles de implementación.

### Descripción de las capas

```
                        ┌─────────────────────────┐
                        │      Agente de IA       │
                        │   (cliente MCP)         │
                        └────────────┬────────────┘
                                     │ tools MCP
┌────────────────────────────────────▼────────────────────────────────────┐
│  Navegador — PWA (sin servidor, sin login)                              │
│                                                                        │
│  ┌──────────────┐      ┌──────────────────────────┐                    │
│  │ Usuario      │─────▶│  UI Editor (TypeScript)  │                    │
│  │ Creator /    │      │  canvas, paneles, undo   │                    │
│  │ Reuser       │      └────────────┬─────────────┘                    │
│  └──────────────┘                   │                                   │
│                                     ▼                                   │
│                        ┌──────────────────────────┐                    │
│                        │  Modelo de documento     │◀──┐                │
│                        │  compartido              │   │                │
│                        └──┬──────────┬─────────┬──┘   │                │
│                           │          │         │      │                │
│              ┌────────────┘          │         └──────┼──────────┐     │
│              ▼                       ▼                │          ▼     │
│  ┌───────────────────┐   ┌──────────────────┐  ┌─────┴─────┐ ┌───────┐ │
│  │ Servidor MCP      │   │ Web Worker       │  │ Persist.  │ │Export.│ │
│  │ (6 grupos tools)  │   │ + módulo WASM    │  │ IndexedDB │ │SVG/   │ │
│  │                   │   │ (booleans, etc.) │  │ / OPFS    │ │PNG/…  │ │
│  └───────────────────┘   └──────────────────┘  └───────────┘ │PDF    │ │
│                                                              └───────┘ │
│  ┌──────────────────────────────────────────────┐                      │
│  │ Service Worker — caché versionada (offline)  │                      │
│  └──────────────────────────────────────────────┘                      │
└────────────────────────────────────────────────────────────────────────┘
```

### Flujos principales

1. **Usuario → UI → Modelo de documento:** toda operación de edición muta un único modelo de documento en memoria.
2. **Servidor MCP → Modelo de documento:** los tools MCP actúan sobre el **mismo** modelo y almacenamiento que la UI → resultados intercambiables.
3. **Modelo → Web Worker (WASM):** operaciones vectoriales pesadas se ejecutan fuera del hilo principal, con fallback JS si el WASM falla.
4. **Modelo → Persistencia (IndexedDB/OPFS):** biblioteca y documento sobreviven a recargas; 100 % local.
5. **Modelo → Exportadores:** SVG (con animaciones), PNG/WebP/JPEG (Canvas), PDF vectorial.
6. **Service Worker:** cachea app shell + WASM para funcionamiento offline.

**Nota de audiencia:** por ser un proyecto con un único entregable de alto nivel, se usa el diagrama de flujo (audiencia técnica general). Si más adelante se necesita validación con negocio o detalle de infraestructura, la taxonomía del artículo sugiere derivarlo a diagrama de personas / de servicios / de infraestructura.
