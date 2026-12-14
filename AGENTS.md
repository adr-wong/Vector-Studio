# GENERAL — Guía para agentes de IA

Este documento es la **guía operativa del repo para agentes**. No es el README
(ese es para humanos: qué es el producto). Aquí: estructura, herramientas y
prácticas que debes seguir al trabajar en este proyecto.

## 1. ANTES DE EMPEZAR — lee los tickets

**Los tickets viven en GitHub Issues** → <https://github.com/adr-wong/Vector-Studio/issues>
(prefijos `[T001]`–`[T049]`; 49 issues: 46 cerrados / 3 abiertos). Son la copia
visible y el entregable del curso; los `.md` de [`tickets/`](tickets/) son la copia
de trabajo local (gitignored). **Sincroniza siempre**: al crear un ticket → `gh issue create`;
al cerrarlo → `gh issue close <n> --comment "<resolución>"`; renombrar/etiquetar → `gh issue edit`.
Consulta rápida: `gh issue list -R adr-wong/Vector-Studio --state all --limit 100`.

```bash
python3 scripts/tickets.py list            # ó: npm run tickets
python3 scripts/tickets.py show 023        # detalle de un ticket
python3 scripts/tickets.py search texto
```

- `scripts/tickets.py` es el flujo local de trabajo con los tickets (la versión
  TypeScript fue eliminada en Fase 4.5). Los tickets viven en `tickets/*.md`
  (gitignored — flujo local).
- **Trabaja sobre tickets abiertos** (`estado: abierto`); ciérralos en el
  archivo `.md` con `resolucion`, `causa_raiz` y `verificacion` cuando estén
  verificados.
- El estado de cada fase está en `plan/README.md`; el trabajo pendiente de la
  fase actual en su archivo `plan/phase-XX-*.md`.

## 2. LEER EL PROYECTO DE UNA VEZ

Si necesitas contexto completo del código sin abrir 100 archivos:

```bash
./dump.sh . /tmp/opencode/project_dump.txt
```

Genera **un solo archivo de texto** con el árbol + el contenido de todos los
archivos no ignorados (~1 MB) — pensado para que un agente lea un solo archivo
y ahorre tooling. Es regenerable; los `*_dump.txt` viejos se borran sin miedo.

## 3. COMANDOS (verde antes de commitear)

| Comando | Qué hace |
|---|---|
| `npm run dev` | Dev server en http://localhost:5173 |
| `npm test` | Suite completa (Vitest + jsdom) |
| `npm run typecheck` | `tsc --noEmit` (src + app.ts) |
| `npm run lint` | ESLint (0 errors / 0 warnings esperado) |
| `npm run format` | Prettier — corrígelo si `--check` falla |
| `npx tsc -p scripts` | Typecheck de `scripts/` |

**Regla:** todo cambio termina con `lint + typecheck + test` en verde; un
commit por cambio lógico (los refactors de comportamiento preservado, uno por
commit).

**Procesos / entorno limpio:** si encuentras un dev server (`vite`) u otro
proceso tuyo-orfanado de una sesión anterior —p. ej. en 5173 o 5174— tienes
**permiso para cerrarlo** (`pkill -f "vite --port <puerto>"` o
`pkill -f vite`). Si tú levantas un proceso para pruebas, **ciérralo al
terminar**: nunca dejes servidores colgados; el entorno se entrega limpio y
ordenado.

## 4. ESTRUCTURA

```
app.ts              # Composition root (wiring; sin tests — smoke test en navegador)
src/shared/         # Modelo del documento + constantes + presets (host/worker/MCP)
src/host/scene-graph/  # DocumentGraph (CRUD/undo/SVG import), selection, transform
src/host/ui/        # canvas, preview, export, layout, download, panels/
src/host/persistence/  # LocalStorage, IndexedDB, library-store/storage
src/host/library/   # Servicio de librería (spec 04)
src/worker/, src/mcp/  # directorios RESERVADOS vacíos (Phase 8 / 6) — no borrar
scripts/            # tickets.py, export-phase3-sample.ts (+ tsconfig propio)
tickets/            # tickets .md, plantilla, README del flujo
plan/               # planes de fase + folder-layout (árbol as-built) + specs link
specs/              # especificaciones 01–10
knowledge/          # notas del humano — SOLO LECTURA (no modificar)
pendiente-pruebas/  # evidencia de aceptación humana — no modificar sin permiso
orchestrator_output.txt  # log master que revisa otro agente — NO BORRAR
```

## 5. PRÁCTICAS Y CONVENCIONES

- **TypeScript estricto, `any` prohibido** (regla ESLint `error`; hay 2 casts
  `as unknown as` tipados permitidos). Los headers de archivo lo dicen.
- **Imports por ruta profunda** (`../../shared/model.js`) — NO hay barrels
  `index.ts` (se eliminaron en Fase 4.5 por tener cero importadores).
- **Tests colocados** junto al archivo (`foo.test.ts`); patrón de include en
  `vite.config.ts` (`src/**/*.test.ts` — `app.ts` queda fuera).
- **No romper el DOM**: ids/estructura de `app.ts`/`layout.ts` son contrato con
  el rediseño de UI — si tocas layout, verifica con smoke test en navegador y
  compara el DOM serializado.
- **Duplicación = deuda**: cuando copies un patrón por segunda vez, extráelo a
  un módulo shared/ui (`download.ts`, `errors.ts` son el precedente).
- **Monolitos**: evita crear archivos grandes; si encuentras uno
  (`graph.ts`), divídelo por bloques puros y de bajo riesgo, un commit cada uno.
- **Formato**: Prettier con `.prettierrc` (singleQuote, printWidth 100);
  `plan/`, `tickets/` y artefactos locales están en `.prettierignore`.
- **Historial de planes**: los `plan/*.md` son registros históricos — no
  edites fases ya cerradas (evidencia retroactiva prohibida); solo agrega
  evidencia de la fase actual en su propio archivo.
- **Sin cambios de producto** en tareas de mantenimiento: fuera de alcance =
  fuera (tickets 025/026 están aparcados a propósito).

## 6. SMOKE TEST EN NAVEGADOR (cuando toques UI/composition root)

1. `npm run dev` → http://localhost:5173
2. Playwright: cargar la página, revisar **0 errores de consola** y red 100%
   localhost.
3. `window.__vs` expone `{ graph, selection, canvas, preview, exporter,
   persistence, library, libraryStore, libraryPanel }` para depurar en consola.

## 7. SKILLS INSTALADOS (solo este proyecto)

Viven en `.agents/skills/` (nivel proyecto, no global; lock en
`skills-lock.json`). **Cárgalos con la herramienta `skill` cuando la tarea
coincida** — no los reinventes:

| Skill | Cuándo usarlo |
|---|---|
| `mcp-builder` | Fase 6 (`src/mcp/`): diseño de tools/servidor MCP (Python FastMCP o Node/TS) |
| `vitest` | Escribir/debujar tests `*.test.ts`: mocking, cobertura, filtros, fixtures |
| `typescript-advanced-types` | Tipos complejos (generics, conditional/mapped types, utility types) — úsalo antes de recurrir a `any` o un cast |

Gestión (sin `-g`: lo instalado aquí es del repo, no del usuario):

```bash
npx skills list       # skills del proyecto
npx skills update     # actualizar a última versión
npx skills remove <nombre>
npx skills add <owner/repo@skill>   # añadir uno nuevo (proyecto)
```

Para buscar skills nuevas: `npx skills find <query>` (ver skill `find-skills`).
