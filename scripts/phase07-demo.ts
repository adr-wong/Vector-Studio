/**
 * scripts/phase07-demo.ts — ejecutor de la demo end-to-end de la Fase 7 (M7).
 *
 * Reproduce los 4 escenarios de `demo/BRIEF.md` (S1 formas/organización,
 * S2 animación, S3 librería, S4 referencia+binarios) contra el servidor MCP
 * REAL por stdio — el mismo transporte que usa un host MCP — con
 * `VECTOR_STUDIO_DATA_DIR` apuntando a `evidencias/phase-07/.data`, de modo
 * que `state.json` / `library.json` quedan como evidencia de la corrida.
 *
 * Por escenario deja en `evidencias/phase-07/`:
 *   - `sN-transcript.json` transcript (JSON array) con tool, args,
 *     ok/changed/ids/filename/mimeType de CADA llamada;
 *   - `sN-<nombre>.svg`     el texto EXACTO devuelto por `vs_export_svg`;
 *   - una fila nueva en `INDEX.md` (las filas previas se conservan);
 *   - `checklist.md`        los checklists del BRIEF evaluados
 *     programáticamente, con `[x]`/`[ ]` y el resumen PASS/FAIL global.
 *
 * Los binarios (PNG/PDF) viajan solo como `base64` en la respuesta: se
 * registran en el transcript con `mimeType` + longitud y se decodifican como
 * evidencia (`s4-salida.png` / `s4-salida.pdf`).
 *
 * Ejecución: `npm run phase07:demo`. Exit code 0 SOLO si los 4 escenarios
 * pasan; un fallo de handshake o de llamada sale con error claro.
 *
 * Strict TypeScript. No `any`.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';

/* ------------------------------------------------------------------ */
/* Contrato mínimo y constantes                                         */
/* ------------------------------------------------------------------ */

/** Envelope de toda tool (docs/mcp-api.md §2.2). */
interface Envelope {
  ok: boolean;
  changed: boolean;
  result?: Record<string, unknown>;
  reason?: string;
  error?: { code: string; message: string };
}

/** Fila del transcript de un escenario (una por llamada tool). */
interface TranscriptEntry {
  step: number;
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  changed: boolean;
  ids: string[];
  filename?: string;
  mimeType?: string;
  base64Length?: number;
  reason?: string;
  /** Presente cuando la llamada FALLABA a propósito (comportamiento documentado). */
  expectedError?: string;
  error?: { code: string; message: string };
  /** Resultado estructural (payloads `svg`/`base64` marcados con su longitud). */
  result?: Record<string, unknown>;
  durationMs: number;
}

/** Un ítem del checklist evaluado. */
interface Check {
  label: string;
  pass: boolean;
  detail: string;
}

/** Directorios de evidencia de la corrida. */
interface EvidenceContext {
  dir: string;
  dataDir: string;
}

interface ScenarioSpec {
  id: string;
  title: string;
  /** Nombre del SVG del escenario (p. ej. `s1-formas.svg`). */
  svgFile: string;
  run: ScenarioRun;
}

type ScenarioRun = (
  recorder: ScenarioRecorder,
  ctx: EvidenceContext,
  svgPath: string,
) => Promise<Check[]>;

interface ScenarioOutcome {
  spec: ScenarioSpec;
  checks: Check[];
  callCount: number;
  pass: boolean;
}

/** Tools que los 4 escenarios necesitan (handshake check antes de correr). */
const NEEDED_TOOLS: readonly string[] = [
  'vs_document_create',
  'vs_document_get',
  'vs_element_add',
  'vs_element_get',
  'vs_element_list',
  'vs_element_group',
  'vs_element_ungroup',
  'vs_element_duplicate',
  'vs_element_move',
  'vs_element_rotate',
  'vs_element_scale',
  'vs_element_update',
  'vs_element_set_name',
  'vs_preset_list_shapes',
  'vs_preset_insert_shape',
  'vs_selection_set',
  'vs_library_save_selection_as_shape',
  'vs_library_save_document',
  'vs_library_list',
  'vs_library_search',
  'vs_library_get',
  'vs_library_export',
  'vs_library_import',
  'vs_animation_add',
  'vs_animation_update',
  'vs_animation_list',
  'vs_reference_add',
  'vs_reference_set_locked',
  'vs_reference_list',
  'vs_export_svg',
  'vs_export_raster',
  'vs_export_pdf',
];

/** Tolerancia de comparación de geometría (px) al agrupar/desagrupar. */
const GEOMETRY_EPSILON = 0.5;
/** Strings más largos que esto se recortan en el transcript. */
const MAX_INLINE_STRING = 4000;

const INDEX_HEADER = [
  '# INDEX — Evidencias demo Fase 7 (M7)',
  '',
  'Filas añadidas por `npm run phase07:demo`; las filas previas se conservan.',
  '',
  '| Escenario | Archivo | Llamadas | Checklist | Fecha (UTC) |',
  '| --- | --- | --- | --- | --- |',
  '',
].join('\n');

/** Data-URI exacto del prompt de S4 (el host solo acepta `data:image/…`). */
const REFERENCE_SRC =
  'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20width=%22320%22%20height=%22240%22%3E%3Crect%20width=%22320%22%20height=%22240%22%20fill=%22%23e2e8f0%22/%3E%3Ccircle%20cx=%22160%22%20cy=%22120%22%20r=%2280%22%20fill=%22%23cbd5e1%22/%3E%3C/svg%3E';

/* ------------------------------------------------------------------ */
/* Narrowing / accessores tipados (sin `any`)                           */
/* ------------------------------------------------------------------ */

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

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

function asNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label}: se esperaba un número`);
  }
  return value;
}

function asArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label}: se esperaba un array`);
  return value;
}

function optString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
}

function optNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function stringAt(record: Record<string, unknown>, key: string): string {
  return asString(record[key], key);
}

function numberAt(record: Record<string, unknown>, key: string): number {
  return asNumber(record[key], key);
}

function recordAt(record: Record<string, unknown>, key: string): Record<string, unknown> {
  return asRecord(record[key], key);
}

function requireResult(envelope: Envelope): Record<string, unknown> {
  if (envelope.result === undefined) throw new Error('envelope sin `result`');
  return envelope.result;
}

function resultId(envelope: Envelope, label: string): string {
  return asString(requireResult(envelope).id, `${label}.id`);
}

function elementIdsFrom(envelope: Envelope): string[] {
  return asArray(requireResult(envelope).elementIds, 'elementIds').map((value, i) =>
    asString(value, `elementIds[${i}]`),
  );
}

function firstOf(ids: string[], context: string): string {
  const first = ids.at(0);
  if (first === undefined) throw new Error(`${context}: la tool no devolvió elementIds`);
  return first;
}

/* ------------------------------------------------------------------ */
/* Transcript: sanitizado de payloads + recolección de ids              */
/* ------------------------------------------------------------------ */

function sanitize(value: unknown): unknown {
  if (typeof value === 'string') {
    if (value.length <= MAX_INLINE_STRING) return value;
    return `<string ${value.length} chars: ${value.slice(0, 160)}…>`;
  }
  if (Array.isArray(value)) return value.map((entry) => sanitize(entry));
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if ((key === 'svg' || key === 'base64') && typeof entry === 'string') {
        out[key] = `<${key}: ${entry.length} chars>`;
      } else {
        out[key] = sanitize(entry);
      }
    }
    return out;
  }
  return value;
}

function sanitizeRecord(record: Record<string, unknown>): Record<string, unknown> {
  const sanitized = sanitize(record);
  return isRecord(sanitized) ? sanitized : record;
}

/** Claves cuyo valor string es un id del sistema (`el_…`, `lib_…`, `doc_…`). */
const ID_KEYS = new Set([
  'id',
  'ids',
  'groupId',
  'elementIds',
  'animationId',
  'elementId',
  'presetId',
  'referenceId',
  'primary',
]);
const ID_PATTERN = /^[a-z][a-z0-9]*_[A-Za-z0-9_-]+$/;

function collectIdsInto(value: unknown, key: string | null, into: Set<string>): void {
  if (typeof value === 'string') {
    if (key !== null && ID_KEYS.has(key) && ID_PATTERN.test(value)) into.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectIdsInto(entry, key, into);
    return;
  }
  if (isRecord(value)) {
    for (const [entryKey, entry] of Object.entries(value)) collectIdsInto(entry, entryKey, into);
  }
}

function collectIds(record: Record<string, unknown>): string[] {
  const into = new Set<string>();
  collectIdsInto(record, null, into);
  return [...into];
}

/* ------------------------------------------------------------------ */
/* Parsers de resultados (fallan con mensaje claro si el shape cambia)  */
/* ------------------------------------------------------------------ */

interface ElementRow {
  id: string;
  type: string;
  parentId: string | null;
  bounds: { x: number; y: number; width: number; height: number };
}

function parseElementRows(envelope: Envelope): ElementRow[] {
  const result = requireResult(envelope);
  return asArray(result.elements, 'vs_element_list.elements').map((raw, i) => {
    const row = asRecord(raw, `elements[${i}]`);
    const bounds = recordAt(row, 'bounds');
    return {
      id: asString(row.id, `elements[${i}].id`),
      type: asString(row.type, `elements[${i}].type`),
      parentId: typeof row.parentId === 'string' ? row.parentId : null,
      bounds: {
        x: numberAt(bounds, 'x'),
        y: numberAt(bounds, 'y'),
        width: numberAt(bounds, 'width'),
        height: numberAt(bounds, 'height'),
      },
    };
  });
}

function requireRow(rows: ElementRow[], id: string): ElementRow {
  const row = rows.find((entry) => entry.id === id);
  if (row === undefined) throw new Error(`el elemento ${id} no aparece en vs_element_list`);
  return row;
}

function maxBoundsDelta(before: ElementRow[], after: ElementRow[]): number {
  let max = 0;
  for (let i = 0; i < before.length; i += 1) {
    const a = before[i];
    const b = after[i];
    if (a === undefined || b === undefined) continue;
    max = Math.max(
      max,
      Math.abs(a.bounds.x - b.bounds.x),
      Math.abs(a.bounds.y - b.bounds.y),
      Math.abs(a.bounds.width - b.bounds.width),
      Math.abs(a.bounds.height - b.bounds.height),
    );
  }
  return max;
}

interface DocElement {
  id: string;
  type: string;
  properties: Record<string, unknown>;
  animations?: unknown[];
}

interface DocSnapshot {
  width: number;
  height: number;
  elements: DocElement[];
}

function parseDocument(envelope: Envelope): DocSnapshot {
  const result = requireResult(envelope);
  return {
    width: numberAt(result, 'width'),
    height: numberAt(result, 'height'),
    elements: asArray(result.elements, 'document.elements').map((raw, i) => {
      const element = asRecord(raw, `document.elements[${i}]`);
      const parsed: DocElement = {
        id: asString(element.id, `document.elements[${i}].id`),
        type: asString(element.type, `document.elements[${i}].type`),
        properties: recordAt(element, 'properties'),
      };
      if (Array.isArray(element.animations)) parsed.animations = element.animations;
      return parsed;
    }),
  };
}

/** Animaciones de un elemento del documento (raíz del elemento o `properties`). */
function animationsOf(element: DocElement): unknown[] {
  if (Array.isArray(element.animations)) return element.animations;
  const inProperties = element.properties.animations;
  return Array.isArray(inProperties) ? inProperties : [];
}

/** Elementos con ≥ 1 animación en el `content` (Document) de un ítem guardado. */
function countAnimatedElements(content: Record<string, unknown> | null): number | null {
  if (content === null) return null;
  const elements = content.elements;
  if (!Array.isArray(elements)) return null;
  return elements.filter(
    (raw) =>
      isRecord(raw) &&
      ((Array.isArray(raw.animations) && raw.animations.length > 0) ||
        (isRecord(raw.properties) &&
          Array.isArray(raw.properties.animations) &&
          raw.properties.animations.length > 0)),
  ).length;
}

interface AnimationView {
  id: string;
  type: string;
  timing: Record<string, unknown>;
}

function parseAnimations(envelope: Envelope): AnimationView[] {
  const result = requireResult(envelope);
  return asArray(result.animations, 'vs_animation_list.animations').map((raw, i) => {
    const anim = asRecord(raw, `animations[${i}]`);
    return {
      id: asString(anim.id, `animations[${i}].id`),
      type: asString(anim.type, `animations[${i}].type`),
      timing: recordAt(anim, 'timing'),
    };
  });
}

interface LibraryItemView {
  id: string;
  name: string;
  kind: string;
  thumbnail: string;
  content: Record<string, unknown> | null;
}

function parseLibraryItem(raw: unknown, label: string): LibraryItemView {
  const item = asRecord(raw, label);
  return {
    id: asString(item.id, `${label}.id`),
    name: asString(item.name, `${label}.name`),
    kind: asString(item.kind, `${label}.kind`),
    thumbnail: typeof item.thumbnail === 'string' ? item.thumbnail : '',
    content: isRecord(item.content) ? item.content : null,
  };
}

function parseLibraryItems(value: unknown, label: string): LibraryItemView[] {
  return asArray(value, label).map((raw, i) => parseLibraryItem(raw, `${label}[${i}]`));
}

interface ReferenceView {
  id: string;
  src: string;
  x: number;
  y: number;
  width: number;
  height: number;
  locked: boolean;
}

function parseReferences(value: unknown): ReferenceView[] {
  return asArray(value, 'references').map((raw, i) => {
    const ref = asRecord(raw, `references[${i}]`);
    return {
      id: asString(ref.id, `references[${i}].id`),
      src: asString(ref.src, `references[${i}].src`),
      x: numberAt(ref, 'x'),
      y: numberAt(ref, 'y'),
      width: numberAt(ref, 'width'),
      height: numberAt(ref, 'height'),
      locked: ref.locked === true,
    };
  });
}

/** Fill inicial de un elemento (para comparar contra el preset original). */
function elementFill(envelope: Envelope): string | undefined {
  return optString(recordAt(requireResult(envelope), 'properties'), 'fill');
}

/* ------------------------------------------------------------------ */
/* Recorder: una llamada → una fila del transcript                      */
/* ------------------------------------------------------------------ */

type CallToolResult = Awaited<ReturnType<Client['callTool']>>;

class ScenarioRecorder {
  readonly entries: TranscriptEntry[] = [];

  constructor(
    private readonly client: Client,
    private readonly scenario: string,
  ) {}

  /**
   * Llama a una tool y registra la fila del transcript. Lanza un error claro
   * cuando la llamada falla (distinto del `expectedError` documentado) o cuando
   * el servidor devuelve un envelope malformado.
   */
  async call(
    tool: string,
    args: Record<string, unknown>,
    expectedError?: string,
  ): Promise<Envelope> {
    const started = Date.now();
    let response: CallToolResult;
    try {
      response = await this.client.callTool({ name: tool, arguments: args });
    } catch (err) {
      throw new Error(`${this.scenario} · ${tool}: fallo del cliente MCP — ${errorMessage(err)}`);
    }

    const block = response.content[0];
    if (!block || block.type !== 'text') {
      throw new Error(`${this.scenario} · ${tool}: respuesta sin bloque de texto JSON`);
    }
    let envelope: Envelope;
    try {
      envelope = JSON.parse(block.text) as Envelope;
    } catch {
      throw new Error(
        `${this.scenario} · ${tool}: resultado no parseable — ${block.text.slice(0, 240)}`,
      );
    }
    if (typeof envelope.ok !== 'boolean' || typeof envelope.changed !== 'boolean') {
      throw new Error(
        `${this.scenario} · ${tool}: envelope inválido — ${block.text.slice(0, 240)}`,
      );
    }

    const result = isRecord(envelope.result) ? envelope.result : undefined;
    const entry: TranscriptEntry = {
      step: this.entries.length + 1,
      tool,
      args: sanitizeRecord(args),
      ok: envelope.ok,
      changed: envelope.changed,
      ids: result === undefined ? [] : collectIds(result),
      durationMs: Date.now() - started,
    };
    if (typeof envelope.reason === 'string') entry.reason = envelope.reason;
    if (!envelope.ok) {
      entry.error = {
        code: envelope.error?.code ?? 'unknown',
        message: envelope.error?.message ?? '',
      };
    }
    if (expectedError !== undefined) entry.expectedError = expectedError;
    if (result !== undefined) {
      entry.result = sanitizeRecord(result);
      const filename = optString(result, 'filename');
      const mimeType = optString(result, 'mimeType');
      const base64 = optString(result, 'base64');
      if (filename !== undefined) entry.filename = filename;
      if (mimeType !== undefined) entry.mimeType = mimeType;
      if (base64 !== undefined) entry.base64Length = base64.length;
    }
    this.entries.push(entry);

    if (!envelope.ok) {
      const code = envelope.error?.code ?? 'sin código';
      if (expectedError !== code) {
        throw new Error(
          `${this.scenario} · ${tool} falló: ${code} — ${envelope.error?.message ?? '(sin mensaje)'}`,
        );
      }
    } else if (expectedError !== undefined) {
      throw new Error(
        `${this.scenario} · ${tool}: se esperaba el error "${expectedError}" pero respondió ok`,
      );
    }
    return envelope;
  }
}

/* ------------------------------------------------------------------ */
/* S1 · Formas y organización                                          */
/* ------------------------------------------------------------------ */

async function runS1(
  rec: ScenarioRecorder,
  _ctx: EvidenceContext,
  svgPath: string,
): Promise<Check[]> {
  // 1 — leer antes si ya hay documento de trabajo; crear 640×480.
  await rec.call('vs_document_get', {});
  await rec.call('vs_document_create', { width: 640, height: 480 });

  // 2 — catálogo +3 presets; los ids salen solo de las respuestas.
  await rec.call('vs_preset_list_shapes', {});
  const starId = firstOf(
    elementIdsFrom(await rec.call('vs_preset_insert_shape', { presetId: 'five-point-star' })),
    'five-point-star',
  );
  const arrowId = firstOf(
    elementIdsFrom(await rec.call('vs_preset_insert_shape', { presetId: 'arrow-right' })),
    'arrow-right',
  );
  const heartId = firstOf(
    elementIdsFrom(await rec.call('vs_preset_insert_shape', { presetId: 'heart' })),
    'heart',
  );

  // 3 — ids reales + estado inicial (bounds y el fill del corazón).
  const beforeRows = parseElementRows(await rec.call('vs_element_list', {}));
  const starBefore = requireRow(beforeRows, starId);
  const arrowBefore = requireRow(beforeRows, arrowId);
  const heartFill0 = elementFill(await rec.call('vs_element_get', { id: heartId }));

  // 4 — agrupar estrella+flecha, verificar el grupo, desagrupar.
  const groupResult = requireResult(await rec.call('vs_element_group', { ids: [starId, arrowId] }));
  const groupId = asString(groupResult.groupId, 'vs_element_group.groupId');
  const groupedRows = parseElementRows(await rec.call('vs_element_list', {}));
  const groupRow = groupedRows.find((row) => row.id === groupId);
  const groupObserved = groupRow !== undefined && groupRow.type === 'group';
  const childrenInGroup = groupedRows.filter((row) => row.parentId === groupId).length;

  await rec.call('vs_element_ungroup', { id: groupId });
  const afterUngroup = parseElementRows(await rec.call('vs_element_list', {}));
  const starAfter = requireRow(afterUngroup, starId);
  const arrowAfter = requireRow(afterUngroup, arrowId);
  const loose = starAfter.parentId === null && arrowAfter.parentId === null;
  const groupDelta = maxBoundsDelta([starBefore, arrowBefore], [starAfter, arrowAfter]);
  const geometryKept = groupDelta <= GEOMETRY_EPSILON;

  // 5 — duplicar el corazón (id fresco).
  const dupResult = requireResult(await rec.call('vs_element_duplicate', { id: heartId }));
  const dupId = asString(dupResult.id, 'vs_element_duplicate.id');

  // 6 — transformar: translate, rotate y scale.
  await rec.call('vs_element_move', { id: dupId, dx: 40, dy: 30 });
  await rec.call('vs_element_rotate', { id: starId, degrees: 30 });
  await rec.call('vs_element_scale', { id: arrowId, sx: 1.5, sy: 1.5 });

  // 7 — estilos + nombres de capa.
  await rec.call('vs_element_update', {
    id: dupId,
    properties: { fill: '#f59e0b', stroke: '#0f172a', 'stroke-width': 3 },
  });
  await rec.call('vs_element_set_name', { id: dupId, name: 'Corazón copia' });
  await rec.call('vs_element_set_name', { id: starId, name: 'Estrella' });

  // 8 — verificar y exportar el texto exacto.
  const doc = parseDocument(await rec.call('vs_document_get', {}));
  const finalRows = parseElementRows(await rec.call('vs_element_list', {}));
  const svg = stringAt(requireResult(await rec.call('vs_export_svg', {})), 'svg');
  writeFileSync(svgPath, svg, 'utf8');
  const svgOnDisk = existsSync(svgPath) ? readFileSync(svgPath, 'utf8') : null;

  const dupFinal = doc.elements.find((element) => element.id === dupId);
  const starFinal = doc.elements.find((element) => element.id === starId);
  const arrowFinal = finalRows.find((row) => row.id === arrowId);
  const dupFill = dupFinal === undefined ? undefined : optString(dupFinal.properties, 'fill');
  const starRotation =
    starFinal === undefined ? undefined : optNumber(starFinal.properties, 'rotation');
  const scaleDelta =
    arrowFinal === undefined ? undefined : maxBoundsDelta([arrowBefore], [arrowFinal]);
  const freshId = ![starId, arrowId, heartId].includes(dupId);
  const svgName = basename(svgPath);

  return [
    {
      label: '`vs_document_get` devuelve `width: 640`, `height: 480`',
      pass: doc.width === 640 && doc.height === 480,
      detail: `documento ${doc.width}×${doc.height}`,
    },
    {
      label: 'Hay ≥ 4 elementos: 3 presets insertados + 1 duplicado (ids frescos)',
      pass: doc.elements.length >= 4 && freshId && dupFinal !== undefined,
      detail: `${doc.elements.length} elementos; duplicado ${dupId} (id fresco: ${freshId ? 'sí' : 'no'}, original ${heartId})`,
    },
    {
      label:
        'Existió un grupo (`type: "group"`) y tras `vs_element_ungroup` los hijos quedaron sueltos (sin `parentId`) con geometría absoluta conservada',
      pass: groupObserved && childrenInGroup >= 2 && loose && geometryKept,
      detail: `grupo ${groupId}: ${groupObserved ? 'observado' : 'NO observado'}; hijos en el grupo: ${childrenInGroup}; parentId tras desagrupar: ${starAfter.parentId ?? 'ninguno'}/${arrowAfter.parentId ?? 'ninguno'}; Δgeom máx ${groupDelta.toFixed(3)}px (ε ${GEOMETRY_EPSILON})`,
    },
    {
      label:
        'Al menos un elemento con `rotation` ≠ 0 y otro con `width`/`height` distintos a los originales (escala)',
      pass: (starRotation ?? 0) !== 0 && (scaleDelta ?? 0) > GEOMETRY_EPSILON,
      detail: `rotation de ${starId}: ${starRotation ?? 'n/d'}; Δ bounds de ${arrowId} tras scale(1.5, 1.5): ${scaleDelta === undefined ? 'n/d' : `${scaleDelta.toFixed(3)}px`}`,
    },
    {
      label: 'El `fill` de algún elemento difiere del preset original',
      pass: heartFill0 !== undefined && dupFill !== undefined && dupFill !== heartFill0,
      detail: `corazón (preset): ${heartFill0 ?? 'n/d'} → duplicado: ${dupFill ?? 'n/d'}`,
    },
    {
      label: `El texto de \`${svgName}\` es byte a byte el de \`vs_export_svg\``,
      pass: svgOnDisk === svg,
      detail:
        svgOnDisk === null
          ? `${svgName} no se pudo leer`
          : `${svgOnDisk.length} bytes en disco == payload exportado`,
    },
  ];
}

/* ------------------------------------------------------------------ */
/* S2 · Animación completa                                             */
/* ------------------------------------------------------------------ */

async function runS2(
  rec: ScenarioRecorder,
  _ctx: EvidenceContext,
  svgPath: string,
): Promise<Check[]> {
  await rec.call('vs_document_create', { width: 640, height: 480 });
  const rectId = resultId(
    await rec.call('vs_element_add', {
      type: 'rect',
      properties: { x: 40, y: 60, width: 160, height: 100, fill: '#2563eb' },
    }),
    'rect',
  );
  const ellipseId = resultId(
    await rec.call('vs_element_add', {
      type: 'ellipse',
      properties: { cx: 320, cy: 240, rx: 60, ry: 60, fill: '#f43f5e' },
    }),
    'ellipse',
  );
  const textId = resultId(
    await rec.call('vs_element_add', {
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

  const translateId = resultId(
    await rec.call('vs_animation_add', {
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
  await rec.call('vs_animation_add', {
    elementId: ellipseId,
    animation: {
      type: 'rotate',
      from: 0,
      to: 360,
      timing: { durationMs: 3000, delayMs: 0, repeat: 'infinite', easing: 'linear' },
    },
  });
  await rec.call('vs_animation_add', {
    elementId: textId,
    animation: {
      type: 'opacity',
      from: 0,
      to: 1,
      timing: { durationMs: 1000, delayMs: 500, repeat: 1, easing: 'ease-out' },
    },
  });

  // Editar el timing de la primera (durationMs 2500 + ease-out).
  await rec.call('vs_animation_update', {
    elementId: rectId,
    animationId: translateId,
    patch: {
      type: 'translate',
      timing: { durationMs: 2500, delayMs: 0, repeat: 3, easing: 'ease-out' },
    },
  });

  const rectAnims = parseAnimations(await rec.call('vs_animation_list', { elementId: rectId }));
  const ellipseAnims = parseAnimations(
    await rec.call('vs_animation_list', { elementId: ellipseId }),
  );
  const textAnims = parseAnimations(await rec.call('vs_animation_list', { elementId: textId }));

  // Guardar el documento animado en la librería y verificarlo con search (BRIEF S2).
  const savedDoc = parseLibraryItem(
    requireResult(await rec.call('vs_library_save_document', { name: 'Animación Fase 7' })),
    'save_document',
  );
  const foundDocs = parseLibraryItems(
    requireResult(await rec.call('vs_library_search', { query: 'Animación Fase 7' })).items,
    'library_search.items',
  );
  const foundDoc = foundDocs.find((item) => item.id === savedDoc.id);
  const savedAnimated = countAnimatedElements(foundDoc?.content ?? null);

  const doc = parseDocument(await rec.call('vs_document_get', {}));
  const svg = stringAt(requireResult(await rec.call('vs_export_svg', {})), 'svg');
  writeFileSync(svgPath, svg, 'utf8');
  const svgOnDisk = existsSync(svgPath) ? readFileSync(svgPath, 'utf8') : null;

  const all = [
    ...rectAnims.map((anim) => ({ ...anim, elementId: rectId })),
    ...ellipseAnims.map((anim) => ({ ...anim, elementId: ellipseId })),
    ...textAnims.map((anim) => ({ ...anim, elementId: textId })),
  ];
  const types = new Set(all.map((anim) => anim.type));
  const animatedElements = new Set(all.map((anim) => anim.elementId)).size;
  const durations = new Set(all.map((anim) => numberAt(anim.timing, 'durationMs')));
  const delays = new Set(all.map((anim) => numberAt(anim.timing, 'delayMs')));
  const easings = new Set(all.map((anim) => stringAt(anim.timing, 'easing')));
  const varied = durations.size >= 2 && delays.size >= 2 && easings.size >= 2;
  const updated = rectAnims.some(
    (anim) =>
      numberAt(anim.timing, 'durationMs') === 2500 &&
      stringAt(anim.timing, 'easing') === 'ease-out',
  );

  const rectEl = doc.elements.find((element) => element.id === rectId);
  const ellipseEl = doc.elements.find((element) => element.id === ellipseId);
  const textEl = doc.elements.find((element) => element.id === textId);
  const withAnims = [rectEl, ellipseEl, textEl].filter(
    (element) => element !== undefined && animationsOf(element).length > 0,
  ).length;
  const animPath =
    rectEl !== undefined && Array.isArray(rectEl.animations)
      ? 'element.animations'
      : rectEl !== undefined && Array.isArray(rectEl.properties.animations)
        ? 'properties.animations'
        : 'NO encontradas';
  const rectProps = rectEl?.properties ?? {};
  const ellipseProps = ellipseEl?.properties ?? {};
  const textProps = textEl?.properties ?? {};
  const staticOk =
    optNumber(rectProps, 'x') === 40 &&
    optNumber(rectProps, 'y') === 60 &&
    optNumber(rectProps, 'width') === 160 &&
    optNumber(rectProps, 'height') === 100 &&
    optString(rectProps, 'fill') === '#2563eb' &&
    optNumber(ellipseProps, 'cx') === 320 &&
    optNumber(ellipseProps, 'cy') === 240 &&
    optString(textProps, 'content') === 'Fase 7';

  const smilCount = (svg.match(/<animate/g) ?? []).length;
  const svgName = basename(svgPath);

  return [
    {
      label:
        '`vs_animation_list` devuelve ≥ 3 animaciones de tipos distintos (`translate`, `rotate`, `opacity`) repartidas en ≥ 2 elementos',
      pass:
        all.length >= 3 &&
        types.has('translate') &&
        types.has('rotate') &&
        types.has('opacity') &&
        animatedElements >= 2,
      detail: `${all.length} animaciones (${[...types].join(', ')}) en ${animatedElements} elementos`,
    },
    {
      label:
        'Timing distinto por animación (`delayMs`/`durationMs`/`easing` variados); la actualizada con `vs_animation_update` refleja los valores nuevos',
      pass: varied && updated,
      detail: `durationMs {${[...durations].join(', ')}}, delayMs {${[...delays].join(', ')}}, easing {${[...easings].join(', ')}}; actualizada: ${updated ? 'durationMs 2500 + ease-out ✓' : 'NO refleja los valores nuevos'}`,
    },
    {
      label:
        '`vs_document_get` muestra las animaciones en sus elementos (sin alterar el estado estático base)',
      pass: withAnims === 3 && staticOk,
      detail: `${withAnims}/3 elementos con animaciones en ${animPath} (el modelo las expone en la raíz del elemento; el BRIEF las nombra properties.animations); estado estático ${staticOk ? 'intacto' : 'ALTERADO'}`,
    },
    {
      label:
        'El documento animado quedó en la librería: `vs_library_save_document` → id `lib_…` y `vs_library_search` lo encuentra (mismo formato que la UI)',
      pass:
        savedDoc.id.startsWith('lib_') &&
        savedDoc.kind === 'document' &&
        foundDoc !== undefined &&
        savedAnimated === 3,
      detail: `guardado ${savedDoc.id} (kind ${savedDoc.kind}); search("Animación Fase 7") → ${foundDocs.length} resultado(s), ítem presente: ${foundDoc === undefined ? 'NO' : 'sí'}; content: ${savedAnimated === null ? 'sin elementos' : `${savedAnimated}/3 elementos con animaciones`}`,
    },
    {
      label: `El texto de \`${svgName}\` contiene las definiciones de animación (SMIL)`,
      pass: smilCount >= 3,
      detail: `${smilCount} nodos <animate…> en el SVG`,
    },
    {
      label: `El texto de \`${svgName}\` es byte a byte el de \`vs_export_svg\``,
      pass: svgOnDisk === svg,
      detail:
        svgOnDisk === null
          ? `${svgName} no se pudo leer`
          : `${svgOnDisk.length} bytes en disco == payload exportado`,
    },
  ];
}

/* ------------------------------------------------------------------ */
/* S3 · Librería end-to-end                                            */
/* ------------------------------------------------------------------ */

async function runS3(
  rec: ScenarioRecorder,
  ctx: EvidenceContext,
  svgPath: string,
): Promise<Check[]> {
  await rec.call('vs_document_create', { width: 640, height: 480 });
  const rectId = resultId(
    await rec.call('vs_element_add', {
      type: 'rect',
      properties: { x: 60, y: 60, width: 140, height: 90, fill: '#2563eb' },
    }),
    'rect',
  );
  const ellipseId = resultId(
    await rec.call('vs_element_add', {
      type: 'ellipse',
      properties: { cx: 320, cy: 240, rx: 70, ry: 70, fill: '#10b981' },
    }),
    'ellipse',
  );
  const textId = resultId(
    await rec.call('vs_element_add', {
      type: 'text',
      properties: { x: 220, y: 380, content: 'Demo Fase 7', 'font-size': 28, fill: '#0f172a' },
    }),
    'text',
  );

  // Selección vacía ⇒ state_conflict (comportamiento documentado en el BRIEF).
  await rec.call('vs_library_save_selection_as_shape', { name: 'Icono demo' }, 'state_conflict');
  await rec.call('vs_selection_set', { ids: [rectId, ellipseId, textId] });
  const shapeItem = parseLibraryItem(
    requireResult(await rec.call('vs_library_save_selection_as_shape', { name: 'Icono demo' })),
    'save_selection_as_shape',
  );
  const docItem = parseLibraryItem(
    requireResult(await rec.call('vs_library_save_document', { name: 'Demo Fase 7' })),
    'save_document',
  );

  const listed = parseLibraryItems(
    requireResult(await rec.call('vs_library_list', {})).items,
    'library_list.items',
  );
  const searched = parseLibraryItems(
    requireResult(await rec.call('vs_library_search', { query: 'ICONO' })).items,
    'library_search.items',
  );
  const fetched = parseLibraryItem(
    requireResult(await rec.call('vs_library_get', { id: shapeItem.id })),
    'library_get',
  );

  const file = asRecord(requireResult(await rec.call('vs_library_export', {})), 'library_export');
  const fileItems = parseLibraryItems(file.items, 'library_export.items');
  const importResult = requireResult(await rec.call('vs_library_import', { file }));
  const imported = numberAt(importResult, 'imported');
  const renamed = numberAt(importResult, 'renamed');
  const importedItems = parseLibraryItems(importResult.items, 'library_import.items');

  const svg = stringAt(requireResult(await rec.call('vs_export_svg', {})), 'svg');
  writeFileSync(svgPath, svg, 'utf8');
  const svgOnDisk = existsSync(svgPath) ? readFileSync(svgPath, 'utf8') : null;

  // .data/library.json — mismo formato que la UI (LibraryItem[]).
  const libraryPath = join(ctx.dataDir, 'library.json');
  let persisted: unknown[] | null = null;
  if (existsSync(libraryPath)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(libraryPath, 'utf8'));
      if (Array.isArray(parsed)) persisted = parsed;
    } catch {
      persisted = null;
    }
  }
  const persistedOk =
    persisted !== null &&
    persisted.length >= 4 &&
    persisted.every(
      (raw) =>
        isRecord(raw) &&
        typeof raw.id === 'string' &&
        raw.id.startsWith('lib_') &&
        typeof raw.name === 'string' &&
        typeof raw.kind === 'string' &&
        typeof raw.thumbnail === 'string' &&
        isRecord(raw.content),
    );

  // S2 ya guardó un documento en el data-dir compartido: localizar por id
  // (el orden de `list` es de inserción y S2 se guardó antes que S3).
  const documentItem = listed.find((item) => item.id === docItem.id);
  const shapeListItem = listed.find((item) => item.id === shapeItem.id);
  const fetchedElements = fetched.content === null ? null : fetched.content.elements;
  const contentOk = Array.isArray(fetchedElements) && fetchedElements.length > 0;
  const renamedWithSuffix = importedItems.filter((item) => item.name.endsWith(' (2)')).length;
  const svgName = basename(svgPath);

  return [
    {
      label:
        '`vs_library_list` muestra ≥ 2 ítems `lib_…`: uno `kind: "document"` y uno `kind: "shape"` con `thumbnail` `data:image/svg+xml,…`',
      pass:
        listed.length >= 2 &&
        listed.every((item) => item.id.startsWith('lib_')) &&
        documentItem !== undefined &&
        documentItem.kind === 'document' &&
        shapeListItem !== undefined &&
        shapeListItem.kind === 'shape' &&
        shapeListItem.thumbnail.startsWith('data:image/svg+xml'),
      detail: `${listed.length} ítems (${listed.map((item) => `${item.kind}:${item.id}`).join(', ')}); guardados: document ${docItem.id}, shape ${shapeItem.id}; thumbnail del shape: ${shapeListItem?.thumbnail.slice(0, 32) ?? 'n/d'}…`,
    },
    {
      label:
        '`vs_library_search` encuentra el ítem por subcadena de nombre (case-insensitive) y `vs_library_get` devuelve su `content` completo',
      pass:
        searched.some((item) => item.id === shapeItem.id) &&
        fetched.id === shapeItem.id &&
        contentOk,
      detail: `search("ICONO") → ${searched.length} resultado(s) con ${shapeItem.id}; content de get: ${contentOk ? `${fetchedElements?.length} elementos` : 'INCOMPLETO'}`,
    },
    {
      label:
        '`vs_library_export` devuelve el envelope con `format: "vector-studio-library"` y `version: 1`',
      pass:
        file.format === 'vector-studio-library' &&
        file.version === 1 &&
        Array.isArray(file.items) &&
        fileItems.length >= 2,
      detail: `format ${String(file.format)}, version ${String(file.version)}, ${fileItems.length} items`,
    },
    {
      label:
        '`vs_library_import` con ese mismo objeto reporta `imported ≥ 1` (y `renamed` por los choques de nombre ` (2)`)',
      pass: imported >= 1 && renamed >= 1 && renamedWithSuffix >= 1,
      detail: `imported ${imported}, renamed ${renamed}, ${renamedWithSuffix} ítems con sufijo " (2)"`,
    },
    {
      label:
        '`.data/library.json` contiene los ítems con el mismo formato que la UI (id `lib_…`, kind, thumbnail, content)',
      pass: persistedOk,
      detail:
        persisted === null
          ? 'library.json ausente o ilegible'
          : `${persisted.length} ítems persistidos con id/kind/thumbnail/content (1 de S2 + 2 de S3 + 3 re-importados con " (2)")`,
    },
    {
      label: `El texto de \`${svgName}\` es byte a byte el de \`vs_export_svg\``,
      pass: svgOnDisk === svg,
      detail:
        svgOnDisk === null
          ? `${svgName} no se pudo leer`
          : `${svgOnDisk.length} bytes en disco == payload exportado`,
    },
  ];
}

/* ------------------------------------------------------------------ */
/* S4 · Referencia y binarios                                          */
/* ------------------------------------------------------------------ */

async function runS4(
  rec: ScenarioRecorder,
  ctx: EvidenceContext,
  svgPath: string,
): Promise<Check[]> {
  await rec.call('vs_document_create', { width: 640, height: 480 });
  const addedRef = requireResult(
    await rec.call('vs_reference_add', { src: REFERENCE_SRC, width: 320, height: 240 }),
  );
  const refId = asString(addedRef.id, 'vs_reference_add.id');
  await rec.call('vs_reference_set_locked', { id: refId, locked: true });
  const references = parseReferences(
    requireResult(await rec.call('vs_reference_list', {})).references,
  );

  // Trazar sobre la referencia: add + update + move.
  const circleId = resultId(
    await rec.call('vs_element_add', {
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
  await rec.call('vs_element_update', {
    id: circleId,
    properties: { fill: '#0ea5e9', stroke: '#0f172a', 'stroke-width': 3 },
  });
  await rec.call('vs_element_move', { id: circleId, dx: 45, dy: 45 });
  const rectId = resultId(
    await rec.call('vs_element_add', {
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
  await rec.call('vs_element_move', { id: rectId, dx: 50, dy: 60 });

  const rows = parseElementRows(await rec.call('vs_element_list', {}));

  // Binarios: solo base64 en la respuesta (+ evidencia decodificada).
  const png = requireResult(await rec.call('vs_export_raster', { format: 'png', scale: 2 }));
  const pdf = requireResult(await rec.call('vs_export_pdf', {}));
  const pngPath = join(ctx.dir, 's4-salida.png');
  const pdfPath = join(ctx.dir, 's4-salida.pdf');
  writeFileSync(pngPath, Buffer.from(asString(png.base64, 'vs_export_raster.base64'), 'base64'));
  writeFileSync(pdfPath, Buffer.from(asString(pdf.base64, 'vs_export_pdf.base64'), 'base64'));

  const svg = stringAt(requireResult(await rec.call('vs_export_svg', {})), 'svg');
  writeFileSync(svgPath, svg, 'utf8');
  const svgOnDisk = existsSync(svgPath) ? readFileSync(svgPath, 'utf8') : null;

  const ref = references[0];
  const area =
    ref === undefined
      ? null
      : { left: ref.x, top: ref.y, right: ref.x + ref.width, bottom: ref.y + ref.height };
  const inside = (row: ElementRow): boolean =>
    area !== null &&
    row.bounds.x >= area.left - GEOMETRY_EPSILON &&
    row.bounds.y >= area.top - GEOMETRY_EPSILON &&
    row.bounds.x + row.bounds.width <= area.right + GEOMETRY_EPSILON &&
    row.bounds.y + row.bounds.height <= area.bottom + GEOMETRY_EPSILON;
  const tracedInside = rows.length >= 2 && rows.every(inside);

  const pngFilename = optString(png, 'filename');
  const pdfFilename = optString(pdf, 'filename');
  const pngOk =
    png.mimeType === 'image/png' &&
    pngFilename !== undefined &&
    pngFilename.endsWith('.png') &&
    numberAt(png, 'width') === 1280 &&
    numberAt(png, 'height') === 960;
  const pdfOk = pdf.mimeType === 'application/pdf' && pdfFilename?.endsWith('.pdf') === true;

  const rasterEntry = rec.entries.find((entry) => entry.tool === 'vs_export_raster');
  const pdfEntry = rec.entries.find((entry) => entry.tool === 'vs_export_pdf');
  const binariesInTranscript =
    rasterEntry?.mimeType === 'image/png' &&
    (rasterEntry.base64Length ?? 0) > 0 &&
    pdfEntry?.mimeType === 'application/pdf' &&
    (pdfEntry.base64Length ?? 0) > 0;
  const dataFiles = existsSync(ctx.dataDir) ? readdirSync(ctx.dataDir) : [];
  const strayBinaries = dataFiles.filter((name) => name.endsWith('.png') || name.endsWith('.pdf'));
  const pngBytes = existsSync(pngPath) ? statSync(pngPath).size : 0;
  const pdfBytes = existsSync(pdfPath) ? statSync(pdfPath).size : 0;

  const hasReferenceInSvg = svg.includes('data:image/') || svg.includes('<image');
  const svgName = basename(svgPath);

  return [
    {
      label:
        '`vs_reference_list` devuelve 1 referencia con `src` empezando por `data:image/` y `locked: true`',
      pass:
        references.length === 1 &&
        ref !== undefined &&
        ref.src.startsWith('data:image/') &&
        ref.locked,
      detail: `${references.length} referencia(s); src ${ref?.src.slice(0, 32) ?? 'n/d'}…; locked: ${String(ref?.locked)}`,
    },
    {
      label:
        '≥ 2 elementos trazados encima de la referencia (`vs_element_list`), con bounds dentro del área de la referencia',
      pass: tracedInside,
      detail: `${rows.length} elementos trazados; área ref ${area === null ? 'n/d' : `[${area.left},${area.top} → ${area.right},${area.bottom}]`}; dentro: ${rows.filter(inside).length}/${rows.length}`,
    },
    {
      label:
        'El PNG reporta `mimeType: "image/png"`, `filename` y dimensiones 2× el documento (1280×960 con `scale: 2`)',
      pass: pngOk,
      detail: `${String(png.mimeType)}, ${pngFilename ?? 'sin filename'}, ${String(numberAt(png, 'width'))}×${String(numberAt(png, 'height'))} (esperado 1280×960), base64 ${asString(png.base64, 'base64').length} chars`,
    },
    {
      label: 'El PDF reporta `mimeType: "application/pdf"` y `filename`',
      pass: pdfOk,
      detail: `${String(pdf.mimeType)}, ${pdfFilename ?? 'sin filename'}, base64 ${asString(pdf.base64, 'base64').length} chars`,
    },
    {
      label:
        'Los binarios viajan solo como `base64` en el informe (mimeType + longitud en el transcript); el servidor no escribe `.png`/`.pdf` (verificado en `.data/`)',
      pass: binariesInTranscript && strayBinaries.length === 0 && pngBytes > 0 && pdfBytes > 0,
      detail: `transcript: mimeType+longitud en ambas respuestas: ${binariesInTranscript ? 'sí' : 'NO'}; .data/ sin binarios: ${strayBinaries.length === 0 ? 'sí' : `NO (${strayBinaries.join(', ')})`}; decodificados como evidencia: s4-salida.png ${pngBytes} B, s4-salida.pdf ${pdfBytes} B`,
    },
    {
      label: `El texto de \`${svgName}\` no incluye la referencia y es byte a byte el de \`vs_export_svg\``,
      pass: !hasReferenceInSvg && svgOnDisk === svg,
      detail: `sin data:image/ ni <image>: ${hasReferenceInSvg ? 'NO (la referencia se coló)' : 'sí'}; byte a byte: ${svgOnDisk === svg ? 'sí' : 'NO'}`,
    },
  ];
}

/* ------------------------------------------------------------------ */
/* Orquestación de escenarios                                          */
/* ------------------------------------------------------------------ */

const SCENARIOS: readonly ScenarioSpec[] = [
  { id: 'S1', title: 'Formas y organización', svgFile: 's1-formas.svg', run: runS1 },
  { id: 'S2', title: 'Animación completa', svgFile: 's2-animado.svg', run: runS2 },
  { id: 'S3', title: 'Librería end-to-end', svgFile: 's3-libreria.svg', run: runS3 },
  { id: 'S4', title: 'Referencia y binarios', svgFile: 's4-referencia.svg', run: runS4 },
];

async function executeScenario(
  client: Client,
  spec: ScenarioSpec,
  ctx: EvidenceContext,
): Promise<ScenarioOutcome> {
  const recorder = new ScenarioRecorder(client, spec.id);
  let checks: Check[] = [];
  let runError: string | undefined;
  try {
    checks = await spec.run(recorder, ctx, join(ctx.dir, spec.svgFile));
  } catch (err) {
    runError = errorMessage(err);
  }

  const unexpected = recorder.entries.filter(
    (entry) => !entry.ok && entry.expectedError === undefined,
  );
  const allChecks: Check[] = [
    {
      label: 'Ejecución del escenario sin excepciones',
      pass: runError === undefined,
      detail: runError ?? `${recorder.entries.length} llamadas ejecutadas sin excepción`,
    },
    {
      label: 'Todas las llamadas respondieron `ok` (o el error documentado)',
      pass: runError === undefined && unexpected.length === 0,
      detail:
        runError !== undefined
          ? `interrumpida: ${runError}`
          : `${recorder.entries.length} llamadas; ${unexpected.length} con error inesperado`,
    },
    ...checks,
  ];

  // Transcript (siempre, aunque el escenario falle a mitad de camino).
  const transcriptPath = join(ctx.dir, `${spec.id.toLowerCase()}-transcript.json`);
  writeFileSync(transcriptPath, `${JSON.stringify(recorder.entries, null, 2)}\n`, 'utf8');

  // Fila en INDEX.md: conserva las filas previas y añade la nueva.
  const briefPass = allChecks.every((check) => check.pass);
  const row = `| ${spec.id} · ${spec.title} | ${spec.svgFile} | ${recorder.entries.length} | ${briefPass ? 'PASS' : 'FAIL'} | ${new Date().toISOString()} |\n`;
  const indexPath = join(ctx.dir, 'INDEX.md');
  const previous = existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : INDEX_HEADER;
  const base = previous === '' || previous.endsWith('\n') ? previous : `${previous}\n`;
  const next = `${base}${row}`;
  writeFileSync(indexPath, next, 'utf8');
  allChecks.push({
    label: '`INDEX.md` conserva las filas previas y añade la nueva',
    pass: next.startsWith(previous) && next.endsWith(row),
    detail: `fila añadida (${recorder.entries.length} llamadas → ${spec.svgFile})`,
  });

  return {
    spec,
    checks: allChecks,
    callCount: recorder.entries.length,
    pass: allChecks.every((check) => check.pass),
  };
}

function writeChecklist(outcomes: ScenarioOutcome[], ctx: EvidenceContext): void {
  const lines: string[] = [
    '# Checklist demo Fase 7 — evaluación programática',
    '',
    '> Generado por `npm run phase07:demo` (`scripts/phase07-demo.ts`).',
    '> Ítems tomados de `demo/BRIEF.md` y evaluados con las respuestas reales',
    '> del servidor MCP (nada simulado). `[x]` = cumplido, `[ ]` = incumplido.',
    '',
  ];
  if (outcomes.length < SCENARIOS.length) {
    lines.push(
      `> **Ejecución parcial:** ${outcomes.length} de ${SCENARIOS.length} escenarios evaluados.`,
      '',
    );
  }
  for (const outcome of outcomes) {
    const passed = outcome.checks.filter((check) => check.pass).length;
    lines.push(
      `## ${outcome.spec.id} · ${outcome.spec.title} — ${outcome.pass ? 'PASS' : 'FAIL'} (${passed}/${outcome.checks.length})`,
      '',
    );
    for (const check of outcome.checks) {
      lines.push(`- [${check.pass ? 'x' : ' '}] ${check.label} — ${check.detail}`);
    }
    lines.push('');
  }

  lines.push(
    '## Resumen global',
    '',
    '| Escenario | Ítems | Aprobados | Resultado |',
    '| --- | --- | --- | --- |',
  );
  for (const outcome of outcomes) {
    const passed = outcome.checks.filter((check) => check.pass).length;
    lines.push(
      `| ${outcome.spec.id} · ${outcome.spec.title} | ${outcome.checks.length} | ${passed} | ${outcome.pass ? 'PASS' : 'FAIL'} |`,
    );
  }
  const allPass = outcomes.length === SCENARIOS.length && outcomes.every((o) => o.pass);
  const global = outcomes.length < SCENARIOS.length ? 'EN CURSO' : allPass ? 'PASS' : 'FAIL';
  lines.push('', `**GLOBAL: ${global}**`, '');

  if (outcomes.length === SCENARIOS.length) {
    const statePath = join(ctx.dataDir, 'state.json');
    const libraryPath = join(ctx.dataDir, 'library.json');
    const stateOk = existsSync(statePath);
    const libraryOk = existsSync(libraryPath);
    lines.push(
      '## Persistencia (evidencia en `.data/`)',
      '',
      `- [${stateOk ? 'x' : ' '}] \`state.json\` — ${stateOk ? `${readFileSync(statePath, 'utf8').length} bytes` : 'ausente'}`,
      `- [${libraryOk ? 'x' : ' '}] \`library.json\` — ${libraryOk ? `${readFileSync(libraryPath, 'utf8').length} bytes` : 'ausente'}`,
      '',
    );
  }

  writeFileSync(join(ctx.dir, 'checklist.md'), lines.join('\n'), 'utf8');
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

async function main(): Promise<void> {
  const repoRoot = process.cwd();
  const dir = join(repoRoot, 'evidencias', 'phase-07');
  const dataDir = join(dir, '.data');
  mkdirSync(dir, { recursive: true });
  // Corrida limpia: la evidencia refleja ESTA ejecución.
  rmSync(dataDir, { recursive: true, force: true });
  mkdirSync(dataDir, { recursive: true });

  const transport = new StdioClientTransport({
    command: join(repoRoot, 'node_modules', '.bin', 'tsx'),
    args: ['src/mcp/server.ts'],
    env: { ...getDefaultEnvironment(), VECTOR_STUDIO_DATA_DIR: dataDir },
    cwd: repoRoot,
    stderr: 'pipe',
  });
  transport.stderr?.pipe(process.stderr);

  const client = new Client({ name: 'vector-studio-phase07-demo', version: '1.0.0' });
  const ctx: EvidenceContext = { dir, dataDir };
  const outcomes: ScenarioOutcome[] = [];

  try {
    try {
      await client.connect(transport);
    } catch (err) {
      throw new Error(
        `handshake MCP falló (tsx src/mcp/server.ts por stdio): ${errorMessage(err)}`,
      );
    }

    const { tools } = await client.listTools();
    const available = new Set(tools.map((tool) => tool.name));
    const missing = NEEDED_TOOLS.filter((name) => !available.has(name));
    if (missing.length > 0) {
      throw new Error(`tools/list no expone las tools necesarias: ${missing.join(', ')}`);
    }
    console.log(`✓ handshake MCP OK — ${tools.length} tools disponibles`);

    for (const spec of SCENARIOS) {
      const outcome = await executeScenario(client, spec, ctx);
      outcomes.push(outcome);
      writeChecklist(outcomes, ctx);
      const passed = outcome.checks.filter((check) => check.pass).length;
      console.log(
        `${outcome.pass ? '✓' : '✗'} ${spec.id} · ${spec.title} — ${outcome.pass ? 'PASS' : 'FAIL'} ` +
          `(${passed}/${outcome.checks.length} ítems, ${outcome.callCount} llamadas) → ${spec.id.toLowerCase()}-transcript.json, ${spec.svgFile}`,
      );
    }
  } finally {
    await client.close();
  }

  const allPass = outcomes.length === SCENARIOS.length && outcomes.every((o) => o.pass);
  console.log(`\nEvidencias en ${dir}:`);
  for (const name of readdirSync(dir).sort()) console.log(`  - ${name}`);
  console.log(
    `\nGLOBAL: ${allPass ? 'PASS' : 'FAIL'} (checklist: evidencias/phase-07/checklist.md)`,
  );
  process.exitCode = allPass ? 0 : 1;
}

main().catch((err: unknown) => {
  console.error(`\nphase07:demo FALLÓ: ${errorMessage(err)}`);
  process.exitCode = 1;
});
