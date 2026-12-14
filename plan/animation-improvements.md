# Plan — Mejoras al sistema de animaciones (vaivén / columpio)

**Maps to:** spec 03 (animations) · spec 04 (preset, solo Opción B) · ticket **043** (`tickets/043-…`) — el ticket 001 no aplica (es UX de diseño de plano, `tickets/001-…`).
**Status:** `done (2026-12-13) — human acceptance recorded (T-A1…T-B2; ticket 043 already closed)`
**Date:** 2026-12-12
**Decisiones humanas (2026-12-12, literales):**
- **Alcance: Opción B** (A: campo `alternate` + checkbox «Ida y vuelta» + SMIL `values` de 2 tramos en ambos pipelines · + pivot de rotación · + preset «Vaivén» en la librería)
- **Semántica de duración: `durationMs` = ciclo COMPLETO** (ida+vuelta; 2s = 1s ida + 1s vuelta)
**Fuente:** caso de uso del humano — «Si quisiera hacer un columpio animado, necesito hacer que el objeto vaya y regrese en la animación pero no veo cómo hacerlo» + evidencia `SVGs_Samples/Rotation attempt.svg` (export de Vector Studio con dos `<animateTransform type="rotate">` apilados).

> Este documento es un plan propuesto. No modifica código, no modifica `plan/phase-03-animations.md` ni ningún plan cerrado.

---

## 1. Contexto: cómo funciona hoy

### 1.1 Modelo (`src/shared/model.ts`)

- `AnimationType` = `translate | scale | rotate | opacity | color` — `src/shared/model.ts:62`.
- `AnimationTiming { durationMs, delayMs, repeat: number|'infinite', easing }` — `src/shared/model.ts:73-78`. **No existe ningún campo de dirección/alternancia ni de puntos intermedios.**
- `Animation` es unión discriminada por `type`, siempre con exactamente un par `from`/`to` (número o `Point`) — `src/shared/model.ts:89-101`. Un solo tramo: no hay keyframes múltiples.
- Las animaciones viven en `Element.animations?` (opcional → compatibilidad con docs viejos) — `src/shared/model.ts:137`.
- `AnimationDraft` / `AnimationPatch` distribuyen sobre la unión — `src/shared/model.ts:117-120` (un campo nuevo en `timing` propaga solo).

### 1.2 Validación (`src/shared/animation.ts`)

- `validateAnimation` — `src/shared/animation.ts:41-103`: tipos conocidos (16-22), invariantes de timing —duración > 0, delay ≥ 0, repeat entero ≥ 1 o `'infinite'`, easing conocido— (54-65), valores por tipo (67-100). Sin nada sobre alternancia.
- Validación de persistencia/librería: `validateAnimationValue` — `src/shared/library.ts:152-190` (misma forma, mensaje distinto).

### 1.3 UI (`src/host/ui/panels/animation-editor.ts`)

- Campos de timing compartidos: Duración (192-193), Delay (195-196), **Repetir + checkbox «Infinito»** (198-223), Easing (225-234).
- Valores por tipo reconstruidos en `buildValueFields` (453-580); `rotate` solo pide «Desde ° / Hasta °» (506-521) — **sin centro/pivot de rotación**.
- Guardar delega en `validateAnimation` y en el graph (`addAnimation`/`updateAnimation`) — 406-431; mutaciones con una sola entrada de historial (11-13).
- Etiqueta de fila: `Rotar 0°→90° · 1000ms · ×infinito` — `rowLabel` 343-359.

### 1.4 Pipeline a SMIL (preview y export — dos implementaciones paralelas)

- **Preview:** `setSmilTiming` escribe `dur`, `begin`, `repeatCount` y, si easing ≠ `linear`, `calcMode="spline" keyTimes="0;1" keySplines="…"` — `src/host/ui/preview.ts:37-50` (mapa de splines 19-24). `makeAnimateTransform` emite `from`/`to` + `additive="sum"` — `preview.ts:62-76`. El listado por elemento está en `appendSmilAnimations` — `preview.ts:333-409`; `rotate` se ancla al **centro del bbox** — `preview.ts:372-385`.
- **Export:** `timingAttributes` (mismos atributos, `keyTimes="0;1"`) — `src/host/ui/export.ts:260-274`; `animationToSvgString` por tipo — `export.ts:289-374`; `rotate` anclado al centro del bbox — `export.ts:332-343`; `scale` = cadena de 3 nodos `T(+c), S, T(−c)` con timing idéntico — `export.ts:345-374` (regla documentada en `plan/phase-03-animations.md:12-34`).
- **No se emite nunca** `values`, `keyPoints` ni ningún atributo de dirección (grep en `src/`: 0 apariciones de `values=`, `keyPoints`, `alternate`).
- El canvas también rota sobre el centro: `src/host/ui/canvas.ts:425`; la propiedad estática `rotation` documenta «around element center» — `src/shared/model.ts:45`.

### 1.5 Qué puede y qué no puede hoy el usuario

**Puede:** mover/escalar/rotar/fundir/colorear de A a B con easing, delay, repeat finito o infinito; varias animaciones por elemento con regla de combinación determinista (`plan/phase-03-animations.md:12-34`, lockeada por tests `preview.test.ts` / `export.test.ts`); preview con play/stop/restart (`preview.ts:145-165`); export SMIL que reproduce en navegador; guardar/aplicar **presets de animación creados por el usuario** (`src/shared/library.ts:47-50`, `src/host/library/library-service.ts:355-398`) — **no hay catálogo de presets incorporados** (a diferencia de los 16 shape presets de `src/shared/shape-presets.ts`).

**No puede:** (a) ida y vuelta / alternancia; (b) keyframes múltiples (siempre 2 puntos); (c) elegir el pivote de la rotación (siempre centro del bbox); (d) preset «Vaivén» precargado; (e) animación vía MCP (`src/mcp/` vacío; M6 «not started» — `specs/07-milestones.md:90`), fila MCP de spec 03 pendiente.

### 1.6 Tests existentes

`src/host/scene-graph/animations.test.ts` (graph API + `describe('validateAnimation')` en :342), `src/host/ui/panels/animation-editor.test.ts` (17 `it`), `src/host/ui/preview.test.ts` (30 `it`, ej. aserciones de `keyTimes`/`keySplines`/`repeatCount` en :141-168), `src/host/ui/export.test.ts` (42 `it`, ej. :214-279, :382-484).

---

## 2. Gap del caso columpio

### 2.1 Qué intentó el humano

`SVGs_Samples/Rotation attempt.svg`: **dos** `<animateTransform type="rotate">` sobre el mismo rect, ambos `additive="sum" dur="2000ms" repeatCount="indefinite" calcMode="spline" keyTimes="0;1" keySplines="0.25,0.1,0.25,1"`:

1. `from="0 …" to="180 …"` `begin="0ms"` → ida.
2. `from="180 …" to="0 …"` `begin="2000ms"` → vuelta.

### 2.2 Por qué falla (analizado y **medido**)

Ejecutado en Chromium 1.64.1 vía Playwright (2026-12-12, muestreando `el.transform.animVal`):

| t (ms) | 300 | 1000 | 1900 | 2100 | 3000 | 4100 | 5000 | 7000 |
|---|---|---|---|---|---|---|---|---|
| ángulo | 40.2° | 147.5° | 179.9° | 180° | 180° | 180° | 180° | 180° |

- **La vuelta nunca ocurre:** a partir de t = 2 s el ángulo queda **congelado en 180°** (±1e-5° de ruido numérico; no hay salto visible en t = 4 s — el síntoma real es «se queda girado»).
- **Causa raíz:** ambas animaciones son `repeatCount="indefinite"` con `dur` igual y `begin` separado exactamente un periodo → entran en paso lockstep y sus valores se **cancelan**: en cada instante `a₁ + a₂ = 180·e + (180 − 180·e) = 180°` constante. El `additive="sum"` de SMIL **suma matrices** (rotaciones compuestas = suma de ángulos sobre el mismo centro), no «reemplaza»; dos nodos independientes no pueden describir «volver».
- `begin` escalonado **no es alternancia**: produce solapamiento (a partir de t = 2 s conviven los dos nodos), no un ciclo ida→vuelta→ida.
- Fragilidad añadida: cualquier cambio de duración de un nodo desincroniza el par y ahí sí aparecerían saltos; y la regla de combinación de fase-03 hace que un tercer anim se sume encima, empeorando el problema.

### 2.3 Primitiva que falta y su representación SMIL correcta

SMIL **no tiene** `animation-direction: alternate` (no existe atributo de dirección/auto-reverse en `<animate>`/`<animateTransform>`; por verificar contra la spec SMIL 2.1/3 antes de implementar). Las alternativas:

| Mecanismo SMIL | ¿Sirve? | Por qué |
|---|---|---|
| **`values="A;B;A"` + `keyTimes="0;0.5;1"` (+ `keySplines` de 2 tramos con `calcMode="spline"`)** | **Sí — elegido** | Un solo nodo, un solo ciclo ida+vuelta, easing aplicado por tramo; encaja con el pipeline actual que **ya** emite `keyTimes`/`keySplines` (`preview.ts:45-49`, `export.ts:264-267`): solo hay que pasar de 2 a 3 puntos. `repeat` pasa a contar ciclos completos ida+vuelta. |
| `keyPoints` + `calcMode` | No | `keyPoints` debe tener la misma longitud que `keyTimes` y solo recalcula el *pacing* sobre los mismos `values`; no permite un ping-pong con 2 valores y 3 tiempos. |
| Dos nodos con `begin` escalonado (el hack) | No | Demostrado arriba: cancelación por `additive="sum"` → congelamiento. |
| CSS `@keyframes`/`animation-direction` | No | Fuera de contrato: la decisión de fase-03 es SMIL nativo sin JS ni CSS (`plan/phase-03-animations.md:8`). |

---

## 3. Opciones de mejora

> **Aprobado (2026-12-12): Opción B** (A + pivot + preset «Vaivén»). Las opciones siguientes se documentan como histórico de la propuesta.

### Opción A (mínima) — «Ida y vuelta» en el modelo

- **Alcance:** campo `alternate?: boolean` en `AnimationTiming` (`model.ts:73-78`); validación (`animation.ts` timing, `library.ts:152-190`); checkbox «Ida y vuelta» en el editor junto a Repetir (`animation-editor.ts:198-223`); generación SMIL en **los dos** pipelines: si `alternate`, emitir `values="A;B;A"` + `keyTimes="0;0.5;1"` (+ `keySplines` con 2 tramos) en lugar de `from`/`to` + `keyTimes="0;1"` (`preview.ts:37-76`, `export.ts:260-274`, `289-374`); etiqueta de fila (`rowLabel`, `animation-editor.ts:343-359`).
- **Decisión de producto a confirmar:** ¿`durationMs` = ciclo **completo** (ida+vuelta, recomendado: `dur` sin tocar) o **por tramo** (dur = 2×)? Recomendado: ciclo completo. → **Resuelta (2026-12-12): ciclo completo** (ida+vuelta; 2s = 1s ida + 1s vuelta).
- **Archivos:** `src/shared/model.ts`, `src/shared/animation.ts`, `src/shared/library.ts`, `src/host/ui/panels/animation-editor.ts` (+ tests), `src/host/ui/preview.ts` (+ tests), `src/host/ui/export.ts` (+ tests).
- **Esfuerzo:** S · **Riesgo:** bajo (ruta por defecto `alternate=false` sin cambios: los tests existentes siguen verdes) · **Spec:** sin cambio de alcance; se lee como extensión natural de «repetition» (`specs/03-animations.md:11`) → **aprueba el humano** por la regla de producto.

### Opción B (media) — A + pivote de rotación + preset «Vaivén»

- **Alcance:** A, más:
  1. **Pivot:** el `rotate` animado gana centro editable (`center?: Point`, por defecto el bbox actual). Toca validación, editor (campos X/Y + botón «centro»), `preview.ts:372-385`, `export.ts:332-343` y la regla de combinación (documentar). **Solo el pivote de la animación**; la `rotation` estática del elemento sigue anclada al centro (`model.ts:45`, `canvas.ts:425`) — documentar la asimetría o unificar (scope creep: evitar).
  2. **Preset «Vaivén/Péndulo»:** dos variantes — (a) preset **de usuario** (ya soportado, `library-service.ts:355-398`, sin tocar spec 04) o (b) preset **incorporado** tipo `shape-presets.ts` → **requiere extender spec 04** (hoy solo «save/apply animation preset» — `specs/04-library.md:30`).
- **Archivos:** los de A + `src/host/scene-graph/` (si el centro entra por el graph) + tests de preview/export centrados en el nuevo ancla + catálogo nuevo (b).
- **Esfuerzo:** M · **Riesgo:** medio (dos pipelines + regla de combinación + posible cambio de spec 04) · **Spec:** A sin cambio; pivot = detalle de implementación de spec 03; preset incorporado = **aprobación de scope** (spec 04).

### Opción C (amplia) — B + keyframes múltiples

- **Alcance:** `from`/`to` → lista de keyframes (`values[] + keyTimes[] + keySplines[]`), migración de documentos existentes, editor con tabla de puntos, presets y MCP futuro sobre el nuevo modelo. Permite vaivén *y* cualquier curva (péndulo con 3+ puntos, rebotes).
- **Esfuerzo:** L · **Riesgo:** alto (model union + validación + UI + 2 pipelines + persistencia + tests) · **Spec:** cambio de modelo; la fila «Set keyframes / from–to values» (`specs/03-animations.md:29`) lo contempla ambiguamente → **aprobación de scope** contra `specs/01-vision-and-scope.md:16` («basic animations»).

---

## 4. Recomendación

> **Aprobado (2026-12-12): Opción B** — la recomendación de este documento (Opción A, luego B1) queda superada por la decisión humana; se ejecuta B completa.

**Opción A**, seguida de la **B1 (pivot)** si el humano valida que el columpio real necesita rotar sobre el punto de suspensión.

Justificación: (1) resuelve literalmente lo pedido —«que el objeto vaya y regrese en bucle»— con el cambio más pequeño posible; (2) reutiliza la maquinaria de `keyTimes`/`keySplines` ya existente y testeada en ambos pipelines, en lugar de inventar una segunda forma de animar; (3) la ruta por defecto no cambia: cero regresión sobre los ~114 `it` de animación existentes y sobre documentos/presets persistidos; (4) deja el pivot como mejora separada y desacoplada (si el columpio se resuelve con `translate` + ida y vuelta, ni siquiera hace falta). Opción C solo si aparece demanda real de más de 2 puntos.

---

## 5. Plan de tareas (Opción A; B/C opcionales)

> **Aprobado (2026-12-12): se ejecuta T-A1…T-A5 + T-B1 + T-B2** (Opción B completa; T-B1/T-B2 dejan de ser opcionales). **Semántica de duración resuelta:** `durationMs` = ciclo COMPLETO (ida+vuelta) — aplicar en T-A1 y documentar en la UI. T-C no se ejecuta.

| # | Tarea | Gate |
|---|---|---|
| T-A1 | Modelo + validación: `alternate?: boolean` en `AnimationTiming` (`model.ts:73-78`), checks en `validateAnimation` (`animation.ts:41-103`) y `validateAnimationValue` (`library.ts:152-190`); tests en `animations.test.ts` (default `false`/`undefined`, true válido, tipo no-booleano rechazado) | `npm run typecheck` + `npm run lint` + `npm test` |
| T-A2 | SMIL en preview: rama `alternate` en `setSmilTiming`/`makeAnimateTransform`/`appendSmilAnimations` (`preview.ts:37-76, 333-409`) — `values` de 3 puntos, `keyTimes="0;0.5;1"`, `keySplines` de 2 tramos; cadena `scale` con los 3 nodos idénticos; tests nuevos en `preview.test.ts` (linear y spline, los 5 tipos) | igual que T-A1 |
| T-A3 | SMIL en export: rama `alternate` en `timingAttributes`/`animationToSvgString` (`export.ts:260-274, 289-374`); tests en `export.test.ts` + assert de markup byte-idéntico cuando `alternate` es falso | igual que T-A1 |
| T-A4 | UI: checkbox «Ida y vuelta» junto a Repetir (`animation-editor.ts:198-223`), lectura en `readTiming` (:592-599), etiqueta de fila (:343-359); tests en `animation-editor.test.ts` | igual que T-A1 |
| T-A5 | Smoke de navegador: `npm run dev` → Playwright, 0 errores de consola, red 100 % localhost; reproducir el caso columpio (rect con rotate 0→180, alternate, infinite) en preview **y** exportado, muestreando el ángulo como en §2.2 y verificando ida/vuelta estable en ≥3 ciclos sin saltos | smoke + evidencia de muestreo adjunta al ticket |
| T-B1 *(opcional)* | Pivot de rotación (Opción B1): campo `center` + UI + preview/export + tests de regla de combinación | igual que T-A1 + revisión humana de la regla documentada |
| T-B2 *(opcional)* | Preset «Vaivén» (decidir usuario vs incorporado ⇒ posible cambio spec 04) | aprobación de scope previa |

---

## 6. Riesgos y mitigaciones

- **Semántica de duración ambigua** (ciclo vs tramo) → ~~decidir con el humano en T-A1~~ **resuelta (2026-12-12): ciclo completo**; documentar en la UI («Ida y vuelta: duración = ciclo completo»).
- **Rotura de expectativas de tests** (`keyTimes="0;1"` hardcodeado en `preview.test.ts:144`, `export.test.ts:246`) → la rama `alternate` es opt-in: los casos sin campo no cambian; los nuevos usan sus propios asserts.
- **`additive="sum"` + varias animaciones**: un `alternate` compuesto con otras rotaciones sigue la regla de fase-03 (`plan/phase-03-animations.md:12-34`) → documentar ejemplo (p. ej. vaivén + giro lento) y lockear con un test de orden.
- **Compatibilidad de persistencia**: docs viejos sin `alternate` → tratar `undefined` como `false` (mismo patrón que `Element.animations?`, `model.ts:130-137`). *Por verificar:* round-trip en librería/IndexedDB con el campo nuevo.
- **Soporte de `values` de 3 puntos en `animateTransform rotate`** → verificar en el smoke de T-A5 (muy probable; es SMIL base).
- **Scope creep** hacia C (keyframes) o hacia unificar la `rotation` estática con el pivot → explícitamente fuera de esta propuesta.

## 7. Criterios de aceptación

1. Con «Ida y vuelta» activo, un `rotate 0→180` (o un `translate`) en bucle **indefinito** produce UN nodo SMIL con `values` de 3 puntos y el objeto **regresa** al punto de partida y repite, sin saltos, en preview y en el SVG exportado (muestreo de ángulo/posición ≥ 3 ciclos, delta contiguo sin discontinuidades).
2. Sin «Ida y vuelta», el markup exportado es **byte-idéntico** al actual (tests existentes en verde sin editar sus asserts).
3. El caso columpio del humano queda reproducible en ≤ 1 min desde la UI (añadir animación → Rotar → marcar «Ida y vuelta» → Reproducir/Exportar).
4. `npm run typecheck`, `npm run lint`, `npm test` en verde; smoke con 0 errores de consola y red solo-localhost.
5. Documentos y presets de librería antiguos cargan y validan sin cambios.

## 8. Relación con specs y fases

- **Spec 03 es el contrato:** timing/repetition en `specs/03-animations.md:11`, combinación múltiple en :20, fila «Set keyframes / from–to values» en :29. La Opción A **no sale** de «basic animations» ni de los out-of-scope (:14: física, scroll, timeline profesional) → **spec-compliant por interpretación**, pero como es un cambio de producto (nuevo campo + nueva UI) requiere **aprobación humana** antes de tocar código.
- **Opción B1 (pivot):** spec 03 no define el ancla de rotación → detalle de implementación; documentar en el plan de fase que corresponda (no editar `phase-03-animations.md`, ya cerrado).
- **Opción B2 con preset incorporado:** extiende spec 04 (`specs/04-library.md:30`) → **aprobación de scope**.
- **Opción C:** cambio de modelo → aprobación de scope contra `specs/01-vision-and-scope.md:16`.
- **MCP (spec 03:35):** `src/mcp/` sigue vacío (M6 «not started», `specs/07-milestones.md:90`); cuando arranque, las tools de animación deberán exponer `alternate` (y `center` si B1) — anotar en el ticket para que no se quede atrás.
- **Estado de fase:** nada de esto reabre fase 03 (cerrada y aceptada 2026-12-07, `plan/phase-03-animations.md:4`); si se aprueba, tramitar como ticket nuevo (043) con la tarea T-A1 como puerta de entrada.

---

## Verification evidence (2026-12-12)

**Status:** `implemented (pending human acceptance) — T-A1…T-B2 done 2026-12-12`. Ticket **043** queda **abierto** hasta la aceptación humana.

### Commits (`git log --oneline f53d338..78949a5`)

```
78949a5 feat(animations): preset builtin Vaiven en la libreria (T-B2)
d87a734 feat(animations): pivot de rotacion para animaciones rotate (T-B1)
7cde386 feat(animations): checkbox Ida y vuelta en el editor (T-A4)
0d261b7 feat(animations): rama alternate en el pipeline de export (T-A3)
e5c8e26 feat(animations): campo alternate y SMIL de ida y vuelta en preview (T-A1/A2)
```

### Gates finales

- `npm run typecheck` → 0 errores
- `npm run lint` → 0 errors / 0 warnings
- `npm test` → **781/781 tests (27 archivos)**
- Prettier → OK

### Checks por tarea

| # | Tarea | Commit | Evidencia |
|---|---|---|---|
| T-A1 | `alternate?: boolean` en `AnimationTiming` + validación (`animation.ts`/`library.ts`) | `e5c8e26` | +3 tests |
| T-A2 | SMIL alternate en preview (`values="A;B;A"`, `keyTimes="0;0.5;1"`, spline duplicado, dur = ciclo completo) | `e5c8e26` | +14 tests |
| T-A3 | Rama alternate en export (espejo byte-equivalente; ruta `false` byte-idéntica) | `0d261b7` | +18 tests |
| T-A4 | Checkbox «Ida y vuelta» + hint «duración = ciclo completo» + sufijo en fila | `7cde386` | +3 tests, smoke 21/21 |
| T-A5 | Validación E2E del caso columpio | — | 28/28: ciclos exactos 2000ms (1000+1000) en preview (4 ciclos) y export (3), sin congelamiento, salto máx 6.91°/frame, preview ≡ export, flujo sin alternate intacto |
| T-B1 | Pivot `center` en animaciones rotate + UI campos X/Y + botón Centro, 3 pipelines | `d87a734` | +10 tests, smoke 16/16 (ancla spread 0.00 en preview y export) |
| T-B2 | Catálogo builtin `ANIMATION_PRESETS` con preset «Vaivén» (rotate −20→20, alternate, infinite, 2000ms) + `applyBuiltinAnimationPreset` + grid en pestaña Presets + extensión de `specs/04-library.md` | `78949a5` | +13 tests, smoke 15/15 (barrido: ±20°, 4 cambios dirección, ciclo exacto) |

### Notas de revisión pendientes (para el humano)

1. **Regla de combinación de pivot:** el `center` aplica **solo a la rotación animada**; la `rotation` estática del elemento sigue intacta (anclada al centro del bbox, `model.ts:45` / `canvas.ts:425`). Revisar la asimetría documentada en Opción B1 (§3) — se evitó el scope creep de unificar.
2. **Extensión de `specs/04-library.md`** hecha bajo la aprobación de Opción B (preset incorporado = aprobación de scope, §3 T-B2 y §8) — revisar que la redacción del spec refleje la decisión.
3. **Deuda de duplicación de helpers SMIL** entre el pipeline DOM (preview) y el de strings (export): las ramas `alternate` están espejadas en `preview.ts` y `export.ts`; anotada para el cierre del ticket 043 (extraer a módulo compartido, patrón `download.ts`/`errors.ts`).
