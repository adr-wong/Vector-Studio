/**
 * scripts/phase07-compare.ts — paso de comparación UI ↔ agente de la Fase 7 (M7).
 *
 * Reproduce cada escenario de `demo/BRIEF.md` (S1–S4) por DOS caminos y compara
 * los resultados:
 *
 * 1. **Lado UI**: una sesión fresca (`VectorStudioSession` con
 *    `MemoryStateStore`/`MemoryLibraryBackend`, el mismo patrón que los tests
 *    de paridad de Fase 6) sobre la que se ejecutan las MISMAS llamadas host
 *    que haría la UI (`DocumentGraph` + `LibraryService`), siguiendo los pasos
 *    del BRIEF.
 * 2. **Lado MCP**: re-ejecución de la secuencia MUTANTE de cada escenario por
 *    **stdio** contra `tsx src/mcp/server.ts` (mismo patrón/transporte que
 *    `scripts/phase07-demo.ts`, que NO se modifica) con
 *    `VECTOR_STUDIO_DATA_DIR` apuntando a un data-dir TEMPORAL; el documento
 *    final de cada escenario sale de `vs_document_get`. Se elige re-ejecutar
 *    en lugar de leer `evidencias/phase-07/.data/state.json` porque ese
 *    archivo solo conserva el documento final del ÚLTIMO escenario (S4): el
 *    re-run da un final equivalente POR ESCENARIO sobre el transporte real
 *    del agente. Las llamadas de solo lectura del BRIEF se omiten por ser
 *    estado-neutrales — la secuencia mutante es idéntica a la del demo.
 *
 * Comparaciones por escenario:
 *  - **estructural**: `normalizeForParity()` (reutilizado de
 *    `src/mcp/test-harness.ts`, patrón de Fase 6) + deep-compare, con el diff
 *    concreto (primera línea distinta) en el informe;
 *  - **SVG**: texto de `serializeDocumentToSvg` (los MISMOS defaults que
 *    `vs_export_svg`: refs fuera, animaciones dentro, fondo `#ffffff`) vs el
 *    SVG guardado en evidencia (`sN-*.svg`) — byte a byte y, como veredicto,
 *    la forma canónica con los ids renumerados por primera aparición (los ids
 *    son por-corrida por diseño: el diff raw se reporta, no se oculta);
 *  - **visual**: ambos SVG se rasterizan con `@resvg/resvg-js` (el raster que
 *    usa `src/mcp/raster.ts`; `image.pixels` es el RGBA exacto que codifica
 *    `asPng()`) y se comparan píxeles con tolerancia 0 (dimensión + sha256 +
 *    bytes distintos + primer byte distante);
 *  - **S2 (extra)**: el documento animado guardado por la UI vs el guardado
 *    por el agente (`vs_library_save_document`, comparados con `scrubIds()`);
 *  - **S3 (extra)**: la librería de la UI vs `.data/library.json` del agente
 *    con `scrubIds()` (también de test-harness; ordenada por nombre porque
 *    el orden canónico depende de timestamps por-corrida);
 *  - **S4 (extra)**: PNG (`exportRaster` host vs `s4-salida.png`) píxel a
 *    píxel, PDF byte a byte, y el documento persistido por el agente
 *    (`.data/state.json`) vs el de la UI.
 *
 * Salida: `evidencias/phase-07/comparison.md` — una sección por escenario
 * con resultado (✅ idéntico / ❌ diff), los diffs concretos y un resumen
 * global UI ↔ MCPP. Exit 0 SOLO si los 4 escenarios son idénticos; un gap
 * real se anota en el informe (candidato a Fase 6) sin tocar `src/`.
 *
 * Requiere la evidencia de `npm run phase07:demo` (los 4 `sN-*.svg`).
 *
 * Strict TypeScript. No `any`.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';

import { MemoryLibraryBackend } from '../src/host/persistence/library-storage.js';
import { getElementBounds } from '../src/host/scene-graph/transform.js';
import { serializeDocumentToPdf } from '../src/host/ui/pdf-export.js';
import { serializeDocumentToSvg } from '../src/host/ui/export.js';
import { MemoryStateStore } from '../src/mcp/node-storage.js';
import { decodeImageViaSharp, exportRaster } from '../src/mcp/raster.js';
import { VectorStudioSession } from '../src/mcp/session.js';
import { normalizeForParity, scrubIds, type Envelope } from '../src/mcp/test-harness.js';
import { errorMessage } from '../src/shared/errors.js';
import type { LibraryFile, LibraryItem } from '../src/shared/library.js';
import type { Document } from '../src/shared/model.js';

/* ------------------------------------------------------------------ */
/* Constantes                                                          */
/* ------------------------------------------------------------------ */

const REPO_ROOT = process.cwd();
const EVIDENCE_DIR = join(REPO_ROOT, 'evidencias', 'phase-07');
const TMP_DIR = join(EVIDENCE_DIR, '.compare-tmp');
const TMP_DATA_DIR = join(TMP_DIR, '.data');

/** Export con los MISMOS defaults que `vs_export_svg` (el demo los llamó con {}). */
const SVG_EXPORT_OPTIONS = {
  includeReferenceImages: false,
  includeAnimations: true,
  background: '#ffffff',
} as const;

/** Data-URI exacto del prompt de S4 (el host solo acepta `data:image/…`). */
const REFERENCE_SRC =
  'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20width=%22320%22%20height=%22240%22%3E%3Crect%20width=%22320%22%20height=%22240%22%20fill=%22%23e2e8f0%22/%3E%3Ccircle%20cx=%22160%22%20cy=%22120%22%20r=%2280%22%20fill=%22%23cbd5e1%22/%3E%3C/svg%3E';

/** Ids del host (`el_…`, `anim_…`, `lib_…`, `doc_…`, `ref_…`) en texto libre. */
const HOST_ID_PATTERN = /\b(?:el|anim|lib|doc|ref)_[A-Za-z0-9_]+\b/g;

/* ------------------------------------------------------------------ */
/* Narrowing / accessores tipados (sin `any`)                           */
/* ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${label}: se esperaba un objeto`);
  return value;
}

function asString(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new Error(`${label}: se esperaba un string`);
  return value;
}

function asArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label}: se esperaba un array`);
  return value;
}

/** Payload con forma de `Document` (validado en la frontera JSON). */
function asDocument(value: unknown, label: string): Document {
  const record = asRecord(value, label);
  if (
    typeof record.width !== 'number' ||
    typeof record.height !== 'number' ||
    !Array.isArray(record.elements)
  ) {
    throw new Error(`${label}: el payload no tiene forma de Document`);
  }
  return value as Document;
}

/** Ítems de librería validados en la frontera JSON (`.data/library.json`). */
function asLibraryItems(value: unknown, label: string): LibraryItem[] {
  return asArray(value, label).map((raw, index) => {
    const record = asRecord(raw, `${label}[${index}]`);
    if (
      typeof record.id !== 'string' ||
      typeof record.name !== 'string' ||
      typeof record.kind !== 'string'
    ) {
      throw new Error(`${label}[${index}]: ítem de librería inválido`);
    }
    return raw as LibraryItem;
  });
}

function firstOf(ids: string[], context: string): string {
  const id = ids[0];
  if (id === undefined) throw new Error(`${context}: la tool no devolvió elementos`);
  return id;
}

/* ------------------------------------------------------------------ */
/* Cliente MCP por stdio (mismo patrón que phase07-demo.ts)            */
/* ------------------------------------------------------------------ */

type CallArgs = Record<string, unknown>;

async function callTool<R = CallArgs>(
  client: Client,
  tool: string,
  args: CallArgs = {},
  expectedError?: string,
): Promise<Envelope<R>> {
  const response = await client.callTool({ name: tool, arguments: args });
  const block = response.content[0];
  if (!block || block.type !== 'text') {
    throw new Error(`${tool}: respuesta sin bloque de texto JSON`);
  }
  let envelope: Envelope<R>;
  try {
    envelope = JSON.parse(block.text) as Envelope<R>;
  } catch {
    throw new Error(`${tool}: resultado no parseable — ${block.text.slice(0, 240)}`);
  }
  if (typeof envelope.ok !== 'boolean' || typeof envelope.changed !== 'boolean') {
    throw new Error(`${tool}: envelope inválido — ${block.text.slice(0, 240)}`);
  }
  if (!envelope.ok) {
    const code = envelope.error?.code ?? 'unknown';
    if (expectedError !== code) {
      throw new Error(`${tool} falló: ${code} — ${envelope.error?.message ?? '(sin mensaje)'}`);
    }
  } else if (expectedError !== undefined) {
    throw new Error(`${tool}: se esperaba el error "${expectedError}" pero respondió ok`);
  }
  return envelope;
}

function resultRecord(envelope: Envelope<CallArgs>): CallArgs {
  const result = envelope.result;
  if (result === undefined) throw new Error('envelope sin `result`');
  return result;
}

function idOf(envelope: Envelope<CallArgs>, label: string): string {
  return asString(resultRecord(envelope).id, `${label}.id`);
}

function elementIdsOf(envelope: Envelope<CallArgs>): string[] {
  const ids = resultRecord(envelope).elementIds;
  if (!Array.isArray(ids)) throw new Error('la tool no devolvió `elementIds`');
  return ids.map((value, index) => asString(value, `elementIds[${index}]`));
}

/** Ítem de librería devuelto directamente por una tool (`vs_library_save_*`). */
function itemOf(envelope: Envelope<CallArgs>, label: string): LibraryItem {
  const item = asLibraryItems([resultRecord(envelope)], label)[0];
  if (item === undefined) throw new Error(`${label}: la tool no devolvió un ítem`);
  return item;
}

async function finalMcpState(client: Client): Promise<McpOutcome> {
  const docEnvelope = await callTool(client, 'vs_document_get');
  const doc = asDocument(docEnvelope.result, 'vs_document_get');
  const svgEnvelope = await callTool<{ svg: string }>(client, 'vs_export_svg');
  const svg = svgEnvelope.result?.svg;
  if (typeof svg !== 'string') throw new Error('vs_export_svg sin `svg`');
  return { doc, svg };
}

async function connectMcp(dataDir: string): Promise<Client> {
  const transport = new StdioClientTransport({
    command: join(REPO_ROOT, 'node_modules', '.bin', 'tsx'),
    args: ['src/mcp/server.ts'],
    env: { ...getDefaultEnvironment(), VECTOR_STUDIO_DATA_DIR: dataDir },
    cwd: REPO_ROOT,
    stderr: 'pipe',
  });
  transport.stderr?.pipe(process.stderr);

  const client = new Client({ name: 'vector-studio-phase07-compare', version: '1.0.0' });
  try {
    await client.connect(transport);
  } catch (err) {
    throw new Error(`handshake MCP falló (tsx src/mcp/server.ts por stdio): ${errorMessage(err)}`);
  }
  return client;
}

/* ------------------------------------------------------------------ */
/* Lado UI — mismas llamadas host que los paneles                      */
/* ------------------------------------------------------------------ */

/**
 * El lado UI corre en Node (sin DOM): el importador de SVG del host
 * (`svg-import.ts`, vía `LibraryService.insertShapePreset` de S1) necesita
 * `DOMParser` y `SVGElement`. Es el MISMO shim que instala
 * `src/mcp/server.ts` en su entry point Node (allí es privado y `src/` no se
 * toca): en el navegador estos globals existen nativamente.
 */
async function installDomGlobals(): Promise<void> {
  if (typeof globalThis.DOMParser !== 'undefined' && typeof globalThis.SVGElement !== 'undefined') {
    return;
  }
  const { JSDOM } = await import('jsdom');
  const { window } = new JSDOM('<!DOCTYPE html><html><body></body></html>');
  Object.assign(globalThis, { DOMParser: window.DOMParser, SVGElement: window.SVGElement });
}

async function newUiSession(): Promise<VectorStudioSession> {
  return VectorStudioSession.create({
    persistence: new MemoryStateStore(),
    libraryBackend: new MemoryLibraryBackend(),
  });
}

interface UiOutcome {
  readonly doc: Document;
  readonly svg: string;
  /** S3: ítems de la librería al terminar. */
  readonly library?: readonly LibraryItem[];
  /** S3: `saveSelectionAsShape` con selección vacía fue rechazada (null). */
  readonly emptySelectionRefused?: boolean;
  /** S2: ítem del documento animado guardado con `saveCurrentDocument`. */
  readonly savedDocument?: LibraryItem;
  /** S4: PNG/PDF exportados por el host. */
  readonly png?: { readonly bytes: Buffer; readonly width: number; readonly height: number };
  readonly pdf?: Buffer;
}

interface McpOutcome {
  readonly doc: Document;
  readonly svg: string;
  /** S2: ítem devuelto por `vs_library_save_document` (animado). */
  readonly savedDocument?: LibraryItem;
}

function uiOutcome(session: VectorStudioSession, extras: Partial<UiOutcome> = {}): UiOutcome {
  const doc = structuredClone(session.document);
  return {
    ...extras,
    doc,
    svg: serializeDocumentToSvg(doc, SVG_EXPORT_OPTIONS),
  };
}

/** S1 · Formas y organización (pasos del BRIEF con llamadas host). */
async function buildUiS1(): Promise<UiOutcome> {
  const session = await newUiSession();
  const graph = session.graph;
  session.createDocument({ width: 640, height: 480 });

  // Catálogo + 3 presets (la UI los inserta vía LibraryService, como el panel).
  const starId = firstOf(session.library.insertShapePreset('five-point-star'), 'five-point-star');
  const arrowId = firstOf(session.library.insertShapePreset('arrow-right'), 'arrow-right');
  const heartId = firstOf(session.library.insertShapePreset('heart'), 'heart');

  // Agrupar estrella+flecha y desagrupar (geometría absoluta conservada).
  const groupId = graph.groupElements([starId, arrowId]);
  if (groupId === undefined) throw new Error('UI S1: groupElements no devolvió grupo');
  graph.ungroupElement(groupId);

  // Duplicar el corazón y transformar (mismo orden que la secuencia MCP).
  const duplicate = graph.duplicateElement(heartId);
  if (duplicate === undefined) throw new Error('UI S1: duplicateElement no devolvió copia');
  graph.moveElement(duplicate.id, 40, 30);
  graph.rotateElement(starId, 30);
  const arrow = graph.getElement(arrowId);
  if (arrow === undefined) throw new Error(`UI S1: falta el elemento ${arrowId}`);
  const bounds = getElementBounds(arrow);
  graph.scaleElement(arrowId, 1.5, 1.5, bounds.centerX, bounds.centerY);

  // Estilos + nombres de capa.
  graph.restyleElement(duplicate.id, { fill: '#f59e0b', stroke: '#0f172a', 'stroke-width': 3 });
  graph.setElementName(duplicate.id, 'Corazón copia');
  graph.setElementName(starId, 'Estrella');

  return uiOutcome(session);
}

/** S2 · Animación completa (3 animaciones tipadas + edición de timing). */
async function buildUiS2(): Promise<UiOutcome> {
  const session = await newUiSession();
  const graph = session.graph;
  session.createDocument({ width: 640, height: 480 });

  const rect = graph.addElement('rect');
  graph.restyleElement(rect.id, { x: 40, y: 60, width: 160, height: 100, fill: '#2563eb' });
  const ellipse = graph.addElement('ellipse');
  graph.restyleElement(ellipse.id, { cx: 320, cy: 240, rx: 60, ry: 60, fill: '#f43f5e' });
  const text = graph.addElement('text');
  graph.restyleElement(text.id, {
    x: 80,
    y: 360,
    content: 'Fase 7',
    'font-family': 'sans-serif',
    'font-size': 32,
    fill: '#0f172a',
  });

  const translate = graph.addAnimation(rect.id, {
    type: 'translate',
    from: { x: 0, y: 0 },
    to: { x: 200, y: 0 },
    timing: { durationMs: 1500, delayMs: 0, repeat: 3, easing: 'ease-in-out' },
  });
  if (translate === null) throw new Error('UI S2: addAnimation rechazó el translate');
  graph.addAnimation(ellipse.id, {
    type: 'rotate',
    from: 0,
    to: 360,
    timing: { durationMs: 3000, delayMs: 0, repeat: 'infinite', easing: 'linear' },
  });
  graph.addAnimation(text.id, {
    type: 'opacity',
    from: 0,
    to: 1,
    timing: { durationMs: 1000, delayMs: 500, repeat: 1, easing: 'ease-out' },
  });
  graph.updateAnimation(rect.id, translate.id, {
    type: 'translate',
    timing: { durationMs: 2500, delayMs: 0, repeat: 3, easing: 'ease-out' },
  });

  // Guardar el documento animado en la librería y verificarlo con search (BRIEF S2).
  const saved = await session.library.saveCurrentDocument('Animación Fase 7');
  if (!session.library.search('Animación Fase 7').some((item) => item.id === saved.id)) {
    throw new Error('UI S2: search("Animación Fase 7") no encontró el ítem guardado');
  }

  return uiOutcome(session, { savedDocument: saved });
}

/** S3 · Librería end-to-end (guardar, buscar, exportar → re-importar). */
async function buildUiS3(): Promise<UiOutcome> {
  const session = await newUiSession();
  const graph = session.graph;
  session.createDocument({ width: 640, height: 480 });

  const rect = graph.addElement('rect');
  graph.restyleElement(rect.id, { x: 60, y: 60, width: 140, height: 90, fill: '#2563eb' });
  const ellipse = graph.addElement('ellipse');
  graph.restyleElement(ellipse.id, { cx: 320, cy: 240, rx: 70, ry: 70, fill: '#10b981' });
  const text = graph.addElement('text');
  graph.restyleElement(text.id, {
    x: 220,
    y: 380,
    content: 'Demo Fase 7',
    'font-size': 28,
    fill: '#0f172a',
  });

  // Selección vacía ⇒ rechazo (el BRIEF espera state_conflict; el host, null).
  const emptySelectionRefused = (await session.library.saveSelectionAsShape('Icono demo')) === null;

  session.selection.set([rect.id, ellipse.id, text.id]);
  const shapeItem = await session.library.saveSelectionAsShape('Icono demo');
  if (shapeItem === null) {
    throw new Error('UI S3: saveSelectionAsShape con selección devolvió null');
  }
  await session.library.saveCurrentDocument('Demo Fase 7');

  // Verificaciones de lectura del BRIEF (búsqueda case-insensitive + get).
  const found = session.library.search('ICONO');
  if (!found.some((item) => item.id === shapeItem.id)) {
    throw new Error('UI S3: search("ICONO") no encontró el ítem guardado');
  }
  if (session.library.get(shapeItem.id) === undefined) {
    throw new Error(`UI S3: get(${shapeItem.id}) devolvió undefined`);
  }

  // Export → re-import del envelope (choques de nombre ⇒ sufijo " (2)").
  const file = await session.library.exportItems();
  const imported = await session.library.importFile(file);
  if (!imported.ok) throw new Error(`UI S3: importFile rechazó el envelope — ${imported.error}`);

  return uiOutcome(session, {
    library: session.library.list(),
    emptySelectionRefused,
  });
}

/** S4 · Referencia y binarios (trazo sobre la referencia + PNG/PDF). */
async function buildUiS4(): Promise<UiOutcome> {
  const session = await newUiSession();
  const graph = session.graph;
  session.createDocument({ width: 640, height: 480 });

  const reference = graph.addReferenceImage({ src: REFERENCE_SRC, width: 320, height: 240 });
  graph.setReferenceImageLocked(reference.id, true);

  const circle = graph.addElement('ellipse');
  graph.restyleElement(circle.id, {
    cx: 275,
    cy: 195,
    rx: 70,
    ry: 70,
    fill: '#0ea5e9',
    stroke: '#0f172a',
    'stroke-width': 2,
  });
  graph.restyleElement(circle.id, { fill: '#0ea5e9', stroke: '#0f172a', 'stroke-width': 3 });
  graph.moveElement(circle.id, 45, 45);

  const rect = graph.addElement('rect');
  graph.restyleElement(rect.id, {
    x: 210,
    y: 170,
    width: 120,
    height: 80,
    fill: '#f59e0b',
    stroke: '#0f172a',
    'stroke-width': 2,
  });
  graph.moveElement(rect.id, 50, 60);

  const outcome = uiOutcome(session);
  const png = await exportRaster(outcome.doc, { format: 'png', scale: 2 });
  const pdf = await serializeDocumentToPdf(outcome.doc, {
    includeReferenceImages: false,
    background: '#ffffff',
    imageDecoder: decodeImageViaSharp,
  });
  return {
    ...outcome,
    png: { bytes: Buffer.from(png.bytes), width: png.width, height: png.height },
    pdf: Buffer.from(pdf),
  };
}

/* ------------------------------------------------------------------ */
/* Lado MCP — re-ejecución stdio de la secuencia mutante               */
/* ------------------------------------------------------------------ */

async function runMcpS1(client: Client): Promise<McpOutcome> {
  await callTool(client, 'vs_document_create', { width: 640, height: 480 });
  const starId = firstOf(
    elementIdsOf(await callTool(client, 'vs_preset_insert_shape', { presetId: 'five-point-star' })),
    'five-point-star',
  );
  const arrowId = firstOf(
    elementIdsOf(await callTool(client, 'vs_preset_insert_shape', { presetId: 'arrow-right' })),
    'arrow-right',
  );
  const heartId = firstOf(
    elementIdsOf(await callTool(client, 'vs_preset_insert_shape', { presetId: 'heart' })),
    'heart',
  );

  const group = await callTool(client, 'vs_element_group', { ids: [starId, arrowId] });
  const groupId = asString(resultRecord(group).groupId, 'vs_element_group.groupId');
  await callTool(client, 'vs_element_ungroup', { id: groupId });

  const duplicate = await callTool(client, 'vs_element_duplicate', { id: heartId });
  const dupId = idOf(duplicate, 'vs_element_duplicate');

  await callTool(client, 'vs_element_move', { id: dupId, dx: 40, dy: 30 });
  await callTool(client, 'vs_element_rotate', { id: starId, degrees: 30 });
  await callTool(client, 'vs_element_scale', { id: arrowId, sx: 1.5, sy: 1.5 });
  await callTool(client, 'vs_element_update', {
    id: dupId,
    properties: { fill: '#f59e0b', stroke: '#0f172a', 'stroke-width': 3 },
  });
  await callTool(client, 'vs_element_set_name', { id: dupId, name: 'Corazón copia' });
  await callTool(client, 'vs_element_set_name', { id: starId, name: 'Estrella' });

  return finalMcpState(client);
}

async function runMcpS2(client: Client): Promise<McpOutcome> {
  await callTool(client, 'vs_document_create', { width: 640, height: 480 });
  const rectId = idOf(
    await callTool(client, 'vs_element_add', {
      type: 'rect',
      properties: { x: 40, y: 60, width: 160, height: 100, fill: '#2563eb' },
    }),
    'rect',
  );
  const ellipseId = idOf(
    await callTool(client, 'vs_element_add', {
      type: 'ellipse',
      properties: { cx: 320, cy: 240, rx: 60, ry: 60, fill: '#f43f5e' },
    }),
    'ellipse',
  );
  const textId = idOf(
    await callTool(client, 'vs_element_add', {
      type: 'text',
      properties: {
        x: 80,
        y: 360,
        content: 'Fase 7',
        'font-family': 'sans-serif',
        'font-size': 32,
        fill: '#0f172a',
      },
    }),
    'text',
  );

  const translateId = idOf(
    await callTool(client, 'vs_animation_add', {
      elementId: rectId,
      animation: {
        type: 'translate',
        from: { x: 0, y: 0 },
        to: { x: 200, y: 0 },
        timing: { durationMs: 1500, delayMs: 0, repeat: 3, easing: 'ease-in-out' },
      },
    }),
    'translate',
  );
  await callTool(client, 'vs_animation_add', {
    elementId: ellipseId,
    animation: {
      type: 'rotate',
      from: 0,
      to: 360,
      timing: { durationMs: 3000, delayMs: 0, repeat: 'infinite', easing: 'linear' },
    },
  });
  await callTool(client, 'vs_animation_add', {
    elementId: textId,
    animation: {
      type: 'opacity',
      from: 0,
      to: 1,
      timing: { durationMs: 1000, delayMs: 500, repeat: 1, easing: 'ease-out' },
    },
  });
  await callTool(client, 'vs_animation_update', {
    elementId: rectId,
    animationId: translateId,
    patch: {
      type: 'translate',
      timing: { durationMs: 2500, delayMs: 0, repeat: 3, easing: 'ease-out' },
    },
  });

  // Guardar el documento animado en la librería y verificarlo con search (BRIEF S2).
  const savedItem = itemOf(
    await callTool(client, 'vs_library_save_document', { name: 'Animación Fase 7' }),
    'vs_library_save_document',
  );
  const foundItems = asLibraryItems(
    resultRecord(await callTool(client, 'vs_library_search', { query: 'Animación Fase 7' })).items,
    'vs_library_search.items',
  );
  if (!foundItems.some((item) => item.id === savedItem.id)) {
    throw new Error('MCP S2: vs_library_search no encontró el ítem guardado');
  }

  const state = await finalMcpState(client);
  return { ...state, savedDocument: savedItem };
}

async function runMcpS3(client: Client): Promise<McpOutcome> {
  await callTool(client, 'vs_document_create', { width: 640, height: 480 });
  const rectId = idOf(
    await callTool(client, 'vs_element_add', {
      type: 'rect',
      properties: { x: 60, y: 60, width: 140, height: 90, fill: '#2563eb' },
    }),
    'rect',
  );
  const ellipseId = idOf(
    await callTool(client, 'vs_element_add', {
      type: 'ellipse',
      properties: { cx: 320, cy: 240, rx: 70, ry: 70, fill: '#10b981' },
    }),
    'ellipse',
  );
  const textId = idOf(
    await callTool(client, 'vs_element_add', {
      type: 'text',
      properties: { x: 220, y: 380, content: 'Demo Fase 7', 'font-size': 28, fill: '#0f172a' },
    }),
    'text',
  );

  // Selección vacía ⇒ state_conflict documentado (comportamiento del BRIEF).
  await callTool(
    client,
    'vs_library_save_selection_as_shape',
    { name: 'Icono demo' },
    'state_conflict',
  );
  await callTool(client, 'vs_selection_set', { ids: [rectId, ellipseId, textId] });
  await callTool(client, 'vs_library_save_selection_as_shape', { name: 'Icono demo' });
  await callTool(client, 'vs_library_save_document', { name: 'Demo Fase 7' });

  const fileEnvelope = await callTool<LibraryFile>(client, 'vs_library_export', {});
  const file = fileEnvelope.result;
  if (file === undefined) throw new Error('vs_library_export sin `result`');
  await callTool(client, 'vs_library_import', { file });

  return finalMcpState(client);
}

async function runMcpS4(client: Client): Promise<McpOutcome> {
  await callTool(client, 'vs_document_create', { width: 640, height: 480 });
  const reference = await callTool(client, 'vs_reference_add', {
    src: REFERENCE_SRC,
    width: 320,
    height: 240,
  });
  const refId = idOf(reference, 'vs_reference_add');
  await callTool(client, 'vs_reference_set_locked', { id: refId, locked: true });

  const circleId = idOf(
    await callTool(client, 'vs_element_add', {
      type: 'ellipse',
      properties: {
        cx: 275,
        cy: 195,
        rx: 70,
        ry: 70,
        fill: '#0ea5e9',
        stroke: '#0f172a',
        'stroke-width': 2,
      },
    }),
    'circle',
  );
  await callTool(client, 'vs_element_update', {
    id: circleId,
    properties: { fill: '#0ea5e9', stroke: '#0f172a', 'stroke-width': 3 },
  });
  await callTool(client, 'vs_element_move', { id: circleId, dx: 45, dy: 45 });

  const rectId = idOf(
    await callTool(client, 'vs_element_add', {
      type: 'rect',
      properties: {
        x: 210,
        y: 170,
        width: 120,
        height: 80,
        fill: '#f59e0b',
        stroke: '#0f172a',
        'stroke-width': 2,
      },
    }),
    'rect',
  );
  await callTool(client, 'vs_element_move', { id: rectId, dx: 50, dy: 60 });

  return finalMcpState(client);
}

/* ------------------------------------------------------------------ */
/* Comparaciones                                                       */
/* ------------------------------------------------------------------ */

interface Check {
  readonly kind: 'structure' | 'svg' | 'pixels' | 'extra' | 'runtime';
  readonly label: string;
  readonly pass: boolean;
  readonly detail: string;
  /** Diff concreto (texto) cuando el check falla. */
  readonly diff?: string;
}

interface ScenarioResult {
  readonly spec: ScenarioSpec;
  readonly checks: readonly Check[];
}

interface ExtraResult {
  readonly checks: Check[];
}

function clip(text: string, limit = 160): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}…`;
}

/** Primera línea distante entre dos textos, con contexto (para el informe). */
function firstDiffExcerpt(left: string, right: string): string {
  const a = left.split('\n');
  const b = right.split('\n');
  const total = Math.max(a.length, b.length);
  for (let i = 0; i < total; i += 1) {
    const lineA = a[i];
    const lineB = b[i];
    if (lineA !== lineB) {
      const from = Math.max(0, i - 2);
      const leftBlock = a
        .slice(from, i + 3)
        .map((line) => clip(line))
        .join('\n');
      const rightBlock = b
        .slice(from, i + 3)
        .map((line) => clip(line))
        .join('\n');
      return `primera diferencia en la línea ${i + 1} de ${total}\n< UI:\n${leftBlock}\n> MCP:\n${rightBlock}`;
    }
  }
  return `mismo número de líneas (${total}) pero distinto contenido (${left.length} vs ${right.length} bytes)`;
}

/** Renumerar ids del host por primera aparición (mismo criterio que Fase 6). */
function canonicalizeSvgIds(svg: string): string {
  const seen = new Map<string, string>();
  return svg.replace(HOST_ID_PATTERN, (id) => {
    let mapped = seen.get(id);
    if (mapped === undefined) {
      mapped = `id_${seen.size}`;
      seen.set(id, mapped);
    }
    return mapped;
  });
}

function structureCheck(label: string, kind: Check['kind'], ui: Document, mcp: Document): Check {
  const left = JSON.stringify(normalizeForParity(ui), null, 2);
  const right = JSON.stringify(normalizeForParity(mcp), null, 2);
  const pass = left === right;
  const describe = (doc: Document): string =>
    `${doc.width}×${doc.height}, ${doc.elements.length} elementos, ${doc.referenceImages.length} referencias`;
  const check: Check = {
    kind,
    label,
    pass,
    detail: pass
      ? `idéntico — ${describe(ui)} (ambos lados)`
      : `DIFF — UI: ${describe(ui)} · MCP: ${describe(mcp)}`,
  };
  if (pass) return check;
  return { ...check, diff: firstDiffExcerpt(left, right) };
}

function svgCheck(uiSvg: string, evidenceSvg: string, svgFile: string): Check {
  const rawEqual = uiSvg === evidenceSvg;
  const canonicalUi = canonicalizeSvgIds(uiSvg);
  const canonicalEvidence = canonicalizeSvgIds(evidenceSvg);
  const canonicalEqual = canonicalUi === canonicalEvidence;
  const idCount = (uiSvg.match(HOST_ID_PATTERN) ?? []).length;
  const rawNote = rawEqual
    ? 'byte a byte'
    : canonicalEqual
      ? `difiere solo en ${idCount} ids por-corrida (esperado)`
      : 'difiere más allá de los ids';
  const check: Check = {
    kind: 'svg',
    label: `SVG host vs evidencia \`${svgFile}\` (texto)`,
    pass: canonicalEqual,
    detail: `raw: ${rawNote} → canónico (ids renumerados): ${canonicalEqual ? 'idéntico' : 'DIFF'}`,
  };
  if (canonicalEqual) return check;
  return { ...check, diff: firstDiffExcerpt(canonicalUi, canonicalEvidence) };
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

interface Rasterized {
  readonly width: number;
  readonly height: number;
  /** RGBA crudo — exactamente lo que codifica `RenderedImage.asPng()`. */
  readonly pixels: Buffer;
  readonly sha: string;
}

function rasterize(svg: string, width: number): Rasterized {
  const image = new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render();
  const pixels = image.pixels;
  return { width: image.width, height: image.height, pixels, sha: sha256(pixels) };
}

function pixelsCheck(uiSvg: string, evidenceSvg: string, width: number): Check {
  const label = 'Píxeles (render `@resvg/resvg-js`, tolerancia 0)';
  const a = rasterize(uiSvg, width);
  const b = rasterize(evidenceSvg, width);
  if (a.width !== b.width || a.height !== b.height) {
    return {
      kind: 'pixels',
      label,
      pass: false,
      detail: `dimensión ${a.width}×${a.height} (UI) vs ${b.width}×${b.height} (evidencia)`,
    };
  }
  let differing = 0;
  let first = -1;
  const total = Math.min(a.pixels.length, b.pixels.length);
  for (let i = 0; i < total; i += 1) {
    if (a.pixels[i] !== b.pixels[i]) {
      if (first < 0) first = i;
      differing += 1;
    }
  }
  differing += Math.abs(a.pixels.length - b.pixels.length);
  const pass = differing === 0;
  const detail = pass
    ? `${a.width}×${a.height} idénticos — sha256 ${a.sha.slice(0, 16)}…`
    : `${differing} bytes RGBA distintos de ${a.pixels.length}` +
      (first >= 0
        ? `, primero en (x=${Math.floor(first / 4) % a.width}, y=${Math.floor(Math.floor(first / 4) / a.width)}, canal ${first % 4})`
        : '');
  const check: Check = { kind: 'pixels', label, pass, detail };
  if (pass) return check;
  return { ...check, diff: `sha256 UI ${a.sha} · sha256 evidencia ${b.sha}` };
}

function byName(a: LibraryItem, b: LibraryItem): number {
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
  return 0;
}

/** S2: el documento animado guardado por la UI vs el guardado por el agente. */
async function extraChecksS2(
  ui: UiOutcome,
  _evidenceDir: string,
  mcp: McpOutcome,
): Promise<ExtraResult> {
  const label =
    'Documento animado guardado en librería: ítem de la UI vs ítem del agente (`scrubIds`)';
  if (ui.savedDocument === undefined || mcp.savedDocument === undefined) {
    return {
      checks: [
        {
          kind: 'extra',
          label,
          pass: false,
          detail: `falta el ítem guardado — UI: ${ui.savedDocument === undefined ? 'NO' : 'sí'} · MCP: ${mcp.savedDocument === undefined ? 'NO' : 'sí'}`,
        },
      ],
    };
  }
  const left = JSON.stringify(scrubIds(ui.savedDocument), null, 2);
  const right = JSON.stringify(scrubIds(mcp.savedDocument), null, 2);
  const pass = left === right;
  const check: Check = {
    kind: 'extra',
    label,
    pass,
    detail: pass
      ? `ítem idéntico — ${ui.savedDocument.kind} "${ui.savedDocument.name}" (UI ${ui.savedDocument.id} · MCP ${mcp.savedDocument.id}; thumbnail e ids renumerados)`
      : `DIFF — UI: ${ui.savedDocument.kind} "${ui.savedDocument.name}" (${ui.savedDocument.id}) · MCP: ${mcp.savedDocument.kind} "${mcp.savedDocument.name}" (${mcp.savedDocument.id})`,
  };
  return { checks: [pass ? check : { ...check, diff: firstDiffExcerpt(left, right) }] };
}

/** S3: librería de la UI vs la persistida por el agente (`.data/library.json`). */
async function extraChecksS3(ui: UiOutcome, evidenceDir: string): Promise<ExtraResult> {
  const checks: Check[] = [];

  checks.push({
    kind: 'extra',
    label: 'Selección vacía rechazada en ambos lados (UI `null` · MCP `state_conflict`)',
    pass: ui.emptySelectionRefused === true,
    detail:
      ui.emptySelectionRefused === true
        ? 'UI: saveSelectionAsShape devolvió null; MCP: state_conflict aceptado en el re-run'
        : 'el lado UI no rechazó guardar con selección vacía',
  });

  const label = 'Librería de la UI vs `.data/library.json` del agente (`scrubIds`)';
  const libraryPath = join(evidenceDir, '.data', 'library.json');
  if (!existsSync(libraryPath)) {
    checks.push({
      kind: 'extra',
      label,
      pass: false,
      detail: `${libraryPath} ausente — ejecuta npm run phase07:demo`,
    });
    return { checks };
  }
  // S2 también persiste su documento en el data-dir compartido de la corrida:
  // ese ítem se compara en extraChecksS2 (UI ↔ MCP en memoria), así que aquí
  // se excluye para comparar solo los 4 ítems de S3.
  const evidenceItems = asLibraryItems(
    JSON.parse(readFileSync(libraryPath, 'utf8')),
    'library.json',
  )
    .filter((item) => !item.name.startsWith('Animación Fase 7'))
    .sort(byName);
  const uiItems = [...(ui.library ?? [])].sort(byName);
  const left = JSON.stringify(scrubIds(uiItems), null, 2);
  const right = JSON.stringify(scrubIds(evidenceItems), null, 2);
  const pass = left === right;
  const check: Check = {
    kind: 'extra',
    label,
    pass,
    detail: pass
      ? `${uiItems.length} ítems idénticos (2 guardados + 2 re-importados con sufijo " (2)")`
      : `DIFF — UI: ${uiItems.length} ítems · agente: ${evidenceItems.length} ítems`,
  };
  checks.push(pass ? check : { ...check, diff: firstDiffExcerpt(left, right) });
  return { checks };
}

async function decodePng(bytes: Buffer): Promise<{ width: number; height: number; raw: Buffer }> {
  const { data, info } = await sharp(bytes)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, raw: data };
}

/** S4: PNG píxel a píxel, PDF byte a byte y documento persistido vs UI. */
async function extraChecksS4(ui: UiOutcome, evidenceDir: string): Promise<ExtraResult> {
  const checks: Check[] = [];

  // --- PNG: `exportRaster` host vs la evidencia decodificada ------------
  const pngLabel = 'PNG (`exportRaster` host) vs `s4-salida.png` — píxel a píxel';
  const pngPath = join(evidenceDir, 's4-salida.png');
  if (ui.png === undefined || !existsSync(pngPath)) {
    checks.push({
      kind: 'extra',
      label: pngLabel,
      pass: false,
      detail: `${pngPath} ausente — ejecuta npm run phase07:demo`,
    });
  } else {
    const evidenceBytes = readFileSync(pngPath);
    const uiRaw = await decodePng(ui.png.bytes);
    const evidenceRaw = await decodePng(evidenceBytes);
    if (uiRaw.width !== evidenceRaw.width || uiRaw.height !== evidenceRaw.height) {
      checks.push({
        kind: 'extra',
        label: pngLabel,
        pass: false,
        detail: `dimensión ${uiRaw.width}×${uiRaw.height} (UI) vs ${evidenceRaw.width}×${evidenceRaw.height} (evidencia)`,
      });
    } else {
      let differing = 0;
      let first = -1;
      for (let i = 0; i < uiRaw.raw.length; i += 1) {
        if (uiRaw.raw[i] !== evidenceRaw.raw[i]) {
          if (first < 0) first = i;
          differing += 1;
        }
      }
      const bytesEqual = Buffer.compare(ui.png.bytes, evidenceBytes) === 0;
      const pass = differing === 0;
      checks.push({
        kind: 'extra',
        label: pngLabel,
        pass,
        detail: pass
          ? `${uiRaw.width}×${uiRaw.height} idénticos — sha256 ${sha256(uiRaw.raw).slice(0, 16)}… (archivo ${bytesEqual ? 'byte a byte' : 'distinto, mismos píxeles'})`
          : `${differing} bytes RGBA distintos de ${uiRaw.raw.length}` +
            (first >= 0
              ? `, primero en (x=${Math.floor(first / 4) % uiRaw.width}, y=${Math.floor(Math.floor(first / 4) / uiRaw.width)}, canal ${first % 4})`
              : ''),
      });
    }
  }

  // --- PDF: byte a byte -------------------------------------------------
  const pdfLabel = 'PDF (`serializeDocumentToPdf` host) vs `s4-salida.pdf` — byte a byte';
  const pdfPath = join(evidenceDir, 's4-salida.pdf');
  if (ui.pdf === undefined || !existsSync(pdfPath)) {
    checks.push({
      kind: 'extra',
      label: pdfLabel,
      pass: false,
      detail: `${pdfPath} ausente — ejecuta npm run phase07:demo`,
    });
  } else {
    const evidencePdf = readFileSync(pdfPath);
    const equal = Buffer.compare(ui.pdf, evidencePdf) === 0;
    checks.push({
      kind: 'extra',
      label: pdfLabel,
      pass: equal,
      detail: equal
        ? `${ui.pdf.length} bytes idénticos — sha256 ${sha256(ui.pdf).slice(0, 16)}…`
        : `DIFF — UI: ${ui.pdf.length} bytes (sha ${sha256(ui.pdf).slice(0, 16)}…) · evidencia: ${evidencePdf.length} bytes (sha ${sha256(evidencePdf).slice(0, 16)}…)`,
    });
  }

  // --- state.json: documento persistido por el agente vs UI -------------
  const stateLabel = 'Documento persistido por el agente (`.data/state.json`) vs UI';
  const statePath = join(evidenceDir, '.data', 'state.json');
  if (!existsSync(statePath)) {
    checks.push({
      kind: 'extra',
      label: stateLabel,
      pass: false,
      detail: `${statePath} ausente — ejecuta npm run phase07:demo`,
    });
  } else {
    const parsed = asRecord(JSON.parse(readFileSync(statePath, 'utf8')), 'state.json');
    const persisted = asDocument(parsed['vector-studio:document'], 'vector-studio:document');
    checks.push(structureCheck(stateLabel, 'extra', ui.doc, persisted));
  }

  return { checks };
}

/* ------------------------------------------------------------------ */
/* Orquestación por escenario                                          */
/* ------------------------------------------------------------------ */

interface ScenarioSpec {
  readonly id: string;
  readonly title: string;
  readonly svgFile: string;
  readonly buildUi: () => Promise<UiOutcome>;
  readonly runMcp: (client: Client) => Promise<McpOutcome>;
  readonly extras?: (ui: UiOutcome, evidenceDir: string, mcp: McpOutcome) => Promise<ExtraResult>;
}

const SCENARIOS: readonly ScenarioSpec[] = [
  {
    id: 'S1',
    title: 'Formas y organización',
    svgFile: 's1-formas.svg',
    buildUi: buildUiS1,
    runMcp: runMcpS1,
  },
  {
    id: 'S2',
    title: 'Animación completa',
    svgFile: 's2-animado.svg',
    buildUi: buildUiS2,
    runMcp: runMcpS2,
    extras: extraChecksS2,
  },
  {
    id: 'S3',
    title: 'Librería end-to-end',
    svgFile: 's3-libreria.svg',
    buildUi: buildUiS3,
    runMcp: runMcpS3,
    extras: extraChecksS3,
  },
  {
    id: 'S4',
    title: 'Referencia y binarios',
    svgFile: 's4-referencia.svg',
    buildUi: buildUiS4,
    runMcp: runMcpS4,
    extras: extraChecksS4,
  },
];

async function compareScenario(
  spec: ScenarioSpec,
  client: Client,
  evidenceDir: string,
): Promise<ScenarioResult> {
  const ui = await spec.buildUi();
  const mcp = await spec.runMcp(client);
  const evidenceSvg = readFileSync(join(evidenceDir, spec.svgFile), 'utf8');

  const checks: Check[] = [
    structureCheck(
      'Estructura del documento (`normalizeForParity` UI ↔ MCP)',
      'structure',
      ui.doc,
      mcp.doc,
    ),
    svgCheck(ui.svg, evidenceSvg, spec.svgFile),
    pixelsCheck(ui.svg, evidenceSvg, ui.doc.width),
  ];

  if (spec.extras !== undefined) {
    try {
      const extra = await spec.extras(ui, evidenceDir, mcp);
      checks.push(...extra.checks);
    } catch (err) {
      checks.push({
        kind: 'extra',
        label: 'Comparaciones extra',
        pass: false,
        detail: errorMessage(err),
      });
    }
  }

  return { spec, checks };
}

/* ------------------------------------------------------------------ */
/* Informe                                                             */
/* ------------------------------------------------------------------ */

function scenarioPass(result: ScenarioResult): boolean {
  return result.checks.every((check) => check.pass);
}

function markFor(result: ScenarioResult, kind: Check['kind']): string {
  const relevant = result.checks.filter((check) => check.kind === kind);
  if (relevant.length === 0) return '—';
  return relevant.every((check) => check.pass) ? '✅' : '❌';
}

function buildReport(results: ScenarioResult[], ranAt: string): string {
  const lines: string[] = [
    '# Comparación UI ↔ agente — Demo Fase 7 (M7)',
    '',
    `> Generado por \`npm run phase07:compare\` (\`scripts/phase07-compare.ts\`) el ${ranAt}.`,
    '> Regenerable; la evidencia de entrada es la de `npm run phase07:demo`.',
    '',
    '## Enfoque',
    '',
    '- **Lado UI**: sesión fresca (`VectorStudioSession` con `MemoryStateStore`/',
    '  `MemoryLibraryBackend`, patrón de los tests de paridad de Fase 6) sobre la que',
    '  se ejecutan las mismas llamadas host que haría la UI (`DocumentGraph` +',
    '  `LibraryService`), siguiendo los pasos de `demo/BRIEF.md`.',
    '- **Lado MCP**: re-ejecución de la secuencia mutante de cada escenario por **stdio**',
    '  contra `tsx src/mcp/server.ts` con `VECTOR_STUDIO_DATA_DIR` temporal (mismo',
    '  transporte/binario que `scripts/phase07-demo.ts`); el documento final de cada',
    '  escenario sale de `vs_document_get`. Se elige re-ejecutar en lugar de leer',
    '  `.data/state.json` porque ese archivo solo conserva el documento final del',
    '  ÚLTIMO escenario (S4): el re-run da un final equivalente por escenario sobre',
    '  el transporte real del agente. Las llamadas de solo lectura del BRIEF se omiten',
    '  por ser estado-neutrales: la secuencia mutante es idéntica a la del demo.',
    '- **Estructural**: `normalizeForParity()` + deep-compare (reutilizado de',
    '  `src/mcp/test-harness.ts`, patrón de Fase 6).',
    '- **SVG**: texto de `serializeDocumentToSvg` (los mismos defaults que',
    '  `vs_export_svg`) vs el SVG guardado en evidencia: byte a byte y veredicto sobre',
    '  la forma canónica con ids renumerados (los ids son por-corrida: el diff raw se',
    '  reporta, no se oculta).',
    '- **Visual**: ambos SVG rasterizados con `@resvg/resvg-js` (el raster de',
    '  `src/mcp/raster.ts`) y comparación RGBA con tolerancia 0.',
    '- **Extras**: S2 = documento animado guardado en librería (ítem de la UI vs del',
    '  agente, `scrubIds`); S3 = librería UI vs `.data/library.json` (`scrubIds`); S4 = PNG',
    '  píxel a píxel (`exportRaster` vs `s4-salida.png`), PDF byte a byte y',
    '  `.data/state.json` vs UI.',
    '',
    '## Resultados por escenario',
    '',
  ];

  for (const result of results) {
    const passed = result.checks.filter((check) => check.pass).length;
    const allPass = scenarioPass(result);
    lines.push(
      `## ${result.spec.id} · ${result.spec.title} — ${allPass ? '✅ idéntico' : '❌ diff'} (${passed}/${result.checks.length})`,
      '',
    );
    for (const check of result.checks) {
      lines.push(`- ${check.pass ? '[x]' : '[ ]'} ${check.label} — ${check.detail}`);
    }
    lines.push('');
    const withDiff = result.checks.filter((check) => !check.pass && check.diff !== undefined);
    for (const check of withDiff) {
      lines.push(`**Diff — ${check.label}:**`, '', '```text', check.diff ?? '', '```', '');
    }
  }

  lines.push(
    '## Resumen global UI ↔ MCP',
    '',
    '| Escenario | Estructura | SVG (canónico) | Píxeles | Extras | Resultado |',
    '| --- | --- | --- | --- | --- | --- |',
  );
  for (const result of results) {
    const allPass = scenarioPass(result);
    lines.push(
      `| ${result.spec.id} · ${result.spec.title} | ${markFor(result, 'structure')} | ${markFor(result, 'svg')} | ${markFor(result, 'pixels')} | ${markFor(result, 'extra')} | ${allPass ? '✅ idéntico' : '❌ diff'} |`,
    );
  }
  const globalPass = results.length === SCENARIOS.length && results.every(scenarioPass);
  lines.push('', `**GLOBAL: ${globalPass ? '✅ idéntico' : '❌ diff'}**`, '');

  const failures = results.flatMap((result) =>
    result.checks.filter((check) => !check.pass).map((check) => ({ id: result.spec.id, check })),
  );
  if (failures.length === 0) {
    lines.push(
      '## Gaps',
      '',
      'Ninguno: los 4 escenarios son idénticos entre la UI y el agente (MCP).',
      '',
    );
  } else {
    lines.push('## Gaps / divergencias (candidatas a Fase 6)', '');
    for (const failure of failures) {
      lines.push(`- **${failure.id} · ${failure.check.label}** — ${failure.check.detail}`);
    }
    lines.push(
      '',
      '> Una divergencia estructural/visual aquí es un gap real de paridad UI ↔ MCP: no',
      '> se oculta tocando `src/`; se reporta para volver a Fase 6 si rompe la paridad.',
      '',
    );
  }

  return lines.join('\n');
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

async function main(): Promise<void> {
  const missing = SCENARIOS.filter((spec) => !existsSync(join(EVIDENCE_DIR, spec.svgFile)));
  if (missing.length > 0) {
    throw new Error(
      `faltan evidencias de la demo (${missing.map((spec) => spec.svgFile).join(', ')}) — ` +
        'ejecuta npm run phase07:demo primero',
    );
  }

  await installDomGlobals();

  // Corrida limpia: el data-dir temporal refleja ESTA ejecución.
  rmSync(TMP_DIR, { recursive: true, force: true });
  mkdirSync(TMP_DATA_DIR, { recursive: true });

  const client = await connectMcp(TMP_DATA_DIR);
  const results: ScenarioResult[] = [];
  try {
    const { tools } = await client.listTools();
    console.log(`✓ handshake MCP OK — ${tools.length} tools disponibles`);

    for (const spec of SCENARIOS) {
      try {
        const result = await compareScenario(spec, client, EVIDENCE_DIR);
        results.push(result);
        const passed = result.checks.filter((check) => check.pass).length;
        console.log(
          `${scenarioPass(result) ? '✓' : '✗'} ${spec.id} · ${spec.title} — ` +
            `${passed}/${result.checks.length} checks`,
        );
      } catch (err) {
        const result: ScenarioResult = {
          spec,
          checks: [
            {
              kind: 'runtime',
              label: 'Ejecución de la comparación',
              pass: false,
              detail: errorMessage(err),
            },
          ],
        };
        results.push(result);
        console.log(`✗ ${spec.id} · ${spec.title} — error: ${errorMessage(err)}`);
      }
    }
  } finally {
    await client.close();
    rmSync(TMP_DIR, { recursive: true, force: true });
  }

  const report = buildReport(results, new Date().toISOString());
  writeFileSync(join(EVIDENCE_DIR, 'comparison.md'), `${report}\n`, 'utf8');

  const globalPass = results.length === SCENARIOS.length && results.every(scenarioPass);
  console.log('\nInforme: evidencias/phase-07/comparison.md');
  console.log(globalPass ? '✓ GLOBAL: idéntico UI ↔ MCP' : '✗ GLOBAL: diff — revisa comparison.md');
  process.exitCode = globalPass ? 0 : 1;
}

main().catch((err: unknown) => {
  console.error(`\nphase07:compare FALLÓ: ${errorMessage(err)}`);
  process.exitCode = 1;
});
