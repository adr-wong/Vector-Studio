/**
 * scripts/phase09-success-criteria.ts — Fase 9 (Hardening & Release):
 * demostración ejecutable de los criterios de éxito de
 * specs/01-vision-and-scope.md §"Success criteria (conceptual)".
 *
 * Vía: el servidor MCP REAL por stdio (`tsx src/mcp/server.ts`) — el mismo
 * transporte que usa un host MCP — con `VECTOR_STUDIO_DATA_DIR` apuntando a
 * directorios frescos:
 *   - `evidencias/phase-09/.data-user-a` → "usuario A" (crea, guarda, exporta);
 *   - `evidencias/phase-09/.data-user-b` → "usuario B" (almacenamiento limpio
 *     que importa el archivo de librería de A).
 *
 * No se usa dev server ni navegador: todo es reproducible por script.
 *
 * Cobertura por criterio:
 *   C1  documento en blanco → animación → `vs_export_svg` → SVG validado
 *       (jsdom XML + nodos SMIL + sin referencias externas + render resvg);
 *   C2  mismo documento → PNG / WebP / JPEG (magic + dims vía sharp) y
 *       PDF vectorial (xref resoluble, operadores de trazado, 0 imágenes
 *       embebidas, MediaBox, Helvetica);
 *   C3  solo pasos 1–2 (colocar/ajustar referencia) → el trazado manual es
 *       acción humana → PENDIENTE-HUMANO en el record;
 *   C4  mockup con presets → guardar forma nueva → exportar librería a
 *       archivo → importar en el usuario B limpio → ítem intacto;
 *   C5  round-trip librería: guardar documento → buscar → limpiar →
 *       colocar (insert) → elementos idénticos;
 *   C6  compilación de la evidencia ya existente de la Fase 7 (sin re-ejecutar);
 *   C7  índice de evidencia de participación de agentes AI por milestone
 *       (plan/*.md §"AI-agent activities" + specs/07-milestones.md §Tracking).
 *
 * Artefactos en `evidencias/phase-09/`:
 *   c1-animated-blank.svg · c2-doc@2x.png · c2-doc.webp · c2-doc.jpg ·
 *   c2-doc.pdf · c3-reference-partial.json ·
 *   c4-library-user-a.library.json · c4-import-verification.json ·
 *   c5-roundtrip.json · verification.json
 *
 * Uso:   npx tsx scripts/phase09-success-criteria.ts
 * Exit:  0 = todos los checks en verde · 1 = algún check en rojo.
 *
 * Strict TypeScript. No `any`.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';
import { Resvg } from '@resvg/resvg-js';
import { JSDOM } from 'jsdom';
import sharp from 'sharp';

/* ------------------------------------------------------------------ */
/* Constantes                                                          */
/* ------------------------------------------------------------------ */

const repoRoot = process.cwd();
const OUT_DIR = join(repoRoot, 'evidencias', 'phase-09');
const DATA_A = join(OUT_DIR, '.data-user-a');
const DATA_B = join(OUT_DIR, '.data-user-b');

const DOC = { width: 640, height: 480 };
const MOCKUP = { width: 800, height: 600 };

/** Data-URI de referencia (mismo patrón que la demo de la Fase 7). */
const REFERENCE_SRC =
  'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20width=%22320%22%20height=%22240%22%3E%3Crect%20width=%22320%22%20height=%22240%22%20fill=%22%23e2e8f0%22/%3E%3Ccircle%20cx=%22160%22%20cy=%22120%22%20r=%2280%22%20fill=%22%23cbd5e1%22/%3E%3C/svg%3E';

/** Archivos de plan que deben documentar actividades del agente AI (M0–M9). */
const MILESTONE_PLANS: readonly string[] = [
  'plan/phase-00-foundation.md',
  'plan/phase-01-editor-core.md',
  'plan/phase-02-reference-images.md',
  'plan/phase-03-animations.md',
  'plan/phase-04-library-shapes.md',
  'plan/phase-05-export-formats.md',
  'plan/phase-06-mcp-server.md',
  'plan/phase-07-agent-demo.md',
  'plan/phase-08-wasm-module.md',
  'plan/phase-09-hardening-release.md',
];

/** Evidencia reutilizada de la Fase 7 para C6. */
const PHASE7_EVIDENCE: readonly string[] = [
  'plan/phase-07-agent-demo.md',
  'scripts/phase07-compare.ts',
  'evidencias/phase-07/comparison.md',
  'evidencias/phase-07/INDEX.md',
  'evidencias/phase-07/checklist.md',
];

/** Operadores de trazado que el content stream del PDF DEBE contener. */
const REQUIRED_PDF_OPS: readonly string[] = ['m', 'l', 'c', 're', 'Tj'];
const PAINT_OPS: readonly string[] = ['f', 'S', 'B', 'f*', 'B*', 's', 'b'];

/* ------------------------------------------------------------------ */
/* Tipos propios estrechos (sin `any`)                                  */
/* ------------------------------------------------------------------ */

/** Envelope de toda tool (docs/mcp-api.md §2.2). */
interface Envelope {
  ok: boolean;
  changed: boolean;
  result?: Record<string, unknown>;
  reason?: string;
  error?: { code: string; message: string };
}

type CallToolResult = Awaited<ReturnType<Client['callTool']>>;

interface Check {
  criterion: number;
  label: string;
  pass: boolean;
  detail: string;
}

interface DocElement {
  id: string;
  type: string;
  name?: string;
  properties: Record<string, unknown>;
  animations?: unknown[];
}

interface PdfFacts {
  headerOk: boolean;
  xrefOffset: number;
  totalObjects: number;
  resolved: number;
  badOffsets: number[];
  operators: Set<string>;
  imageSubtypes: number;
  hasHelvetica: boolean;
  mediaBox: string | null;
}

interface SvgFacts {
  wellFormed: boolean;
  rootSvg: boolean;
  error: string | null;
  animateNodes: number;
  externalRefs: number;
  hasScript: boolean;
}

/* ------------------------------------------------------------------ */
/* Estado de la ejecución                                              */
/* ------------------------------------------------------------------ */

const checks: Check[] = [];

function check(criterion: number, label: string, pass: boolean, detail: string): void {
  checks.push({ criterion, label, pass, detail });
  console.log(`  ${pass ? 'PASS' : 'FAIL'} [C${criterion}] ${label} — ${detail}`);
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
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

function recordAt(record: Record<string, unknown>, key: string): Record<string, unknown> {
  return asRecord(record[key], key);
}

function stringAt(record: Record<string, unknown>, key: string): string {
  return asString(record[key], key);
}

function numberAt(record: Record<string, unknown>, key: string): number {
  return asNumber(record[key], key);
}

function requireResult(envelope: Envelope): Record<string, unknown> {
  if (envelope.result === undefined) throw new Error('envelope sin `result`');
  return envelope.result;
}

function elementIdsFrom(envelope: Envelope): string[] {
  return asArray(requireResult(envelope).elementIds, 'elementIds').map((value, i) =>
    asString(value, `elementIds[${i}]`),
  );
}

function resultId(envelope: Envelope, label: string): string {
  return asString(requireResult(envelope).id, `${label}.id`);
}

/** Normaliza elementos a {type, name?, properties} para comparar intactitud. */
function scrubElements(raw: unknown, label: string): Array<Record<string, unknown>> {
  return asArray(raw, label).map((entry, i) => {
    const element = asRecord(entry, `${label}[${i}]`);
    const out: Record<string, unknown> = { type: element.type };
    if (typeof element.name === 'string') out.name = element.name;
    out.properties = element.properties;
    return out;
  });
}

function elementsOf(envelope: Envelope, label: string): DocElement[] {
  return asArray(requireResult(envelope).elements, `${label}.elements`).map((raw, i) => {
    const element = asRecord(raw, `${label}.elements[${i}]`);
    const parsed: DocElement = {
      id: asString(element.id, `${label}.elements[${i}].id`),
      type: asString(element.type, `${label}.elements[${i}].type`),
      properties: recordAt(element, 'properties'),
    };
    if (typeof element.name === 'string') parsed.name = element.name;
    if (Array.isArray(element.animations)) parsed.animations = element.animations;
    return parsed;
  });
}

/* ------------------------------------------------------------------ */
/* Cliente MCP (stdio)                                                 */
/* ------------------------------------------------------------------ */

class Session {
  constructor(
    private readonly client: Client,
    private readonly tag: string,
  ) {}

  async call(tool: string, args: Record<string, unknown> = {}): Promise<Envelope> {
    let response: CallToolResult;
    try {
      response = await this.client.callTool({ name: tool, arguments: args });
    } catch (err) {
      throw new Error(`${this.tag} · ${tool}: fallo del cliente MCP — ${errorMessage(err)}`);
    }
    const block = response.content[0];
    if (!block || block.type !== 'text') {
      throw new Error(`${this.tag} · ${tool}: respuesta sin bloque de texto JSON`);
    }
    let envelope: Envelope;
    try {
      envelope = JSON.parse(block.text) as Envelope;
    } catch {
      throw new Error(
        `${this.tag} · ${tool}: resultado no parseable — ${block.text.slice(0, 200)}`,
      );
    }
    if (typeof envelope.ok !== 'boolean') {
      throw new Error(`${this.tag} · ${tool}: envelope inválido — ${block.text.slice(0, 200)}`);
    }
    if (!envelope.ok) {
      const code = envelope.error?.code ?? 'sin código';
      throw new Error(
        `${this.tag} · ${tool} falló: ${code} — ${envelope.error?.message ?? envelope.reason ?? ''}`,
      );
    }
    return envelope;
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}

async function connect(dataDir: string, tag: string): Promise<Session> {
  const transport = new StdioClientTransport({
    command: join(repoRoot, 'node_modules', '.bin', 'tsx'),
    args: ['src/mcp/server.ts'],
    env: { ...getDefaultEnvironment(), VECTOR_STUDIO_DATA_DIR: dataDir },
    cwd: repoRoot,
    stderr: 'pipe',
  });
  transport.stderr?.pipe(process.stderr);

  const client = new Client({ name: `vector-studio-phase09-${tag}`, version: '1.0.0' });
  try {
    await client.connect(transport);
  } catch (err) {
    throw new Error(`handshake MCP falló (${tag}): ${errorMessage(err)}`);
  }
  return new Session(client, tag);
}

/* ------------------------------------------------------------------ */
/* Analizadores de artefactos                                          */
/* ------------------------------------------------------------------ */

/** Firma PNG (8 B) + IHDR: ancho bytes 16-19, alto 20-23 (big-endian). */
function parseIhdr(bytes: Buffer): { width: number; height: number } {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i += 1) {
    if (bytes[i] !== sig[i]) throw new Error(`PNG: firma inválida en byte ${i}`);
  }
  if (bytes.toString('latin1', 12, 16) !== 'IHDR') throw new Error('PNG: primer chunk no es IHDR');
  if (bytes.length < 24) throw new Error('PNG: archivo demasiado corto');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function isWebp(bytes: Buffer): boolean {
  return bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP';
}

function isJpeg(bytes: Buffer): boolean {
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/** Análisis estructural del PDF (latin1: 1 byte = 1 char → offsets exactos). */
function analyzePdf(bytes: Buffer): PdfFacts {
  const text = bytes.toString('latin1');
  const headerOk = text.startsWith('%PDF-');

  const sxIdx = text.lastIndexOf('startxref');
  if (sxIdx < 0) throw new Error('PDF: falta startxref');
  const sxMatch = /startxref\s+(\d+)/.exec(text.slice(sxIdx));
  if (!sxMatch) throw new Error('PDF: startxref sin número');
  const xrefOffset = Number(sxMatch[1]);

  const head = /^xref\n0 (\d+)\n/.exec(text.slice(xrefOffset));
  if (!head) throw new Error(`PDF: cabecera xref no encontrada en offset ${xrefOffset}`);
  const totalObjects = Number(head[1]);

  let pos = xrefOffset + head[0].length;
  let resolved = 0;
  const badOffsets: number[] = [];
  for (let i = 0; i < totalObjects; i += 1) {
    const line = text.slice(pos, pos + 20);
    pos += 20;
    if (i === 0) continue; // entrada libre (objeto 0)
    const offset = Number.parseInt(line.slice(0, 10), 10);
    if (text.startsWith(`${i} 0 obj`, offset)) resolved += 1;
    else badOffsets.push(i);
  }

  // Content stream: el objeto referenciado por /Contents N 0 R.
  const contentsMatch = /\/Contents (\d+) 0 R/.exec(text);
  if (!contentsMatch) throw new Error('PDF: el Page no referencia /Contents');
  const objN = contentsMatch[1];
  const objIdx = text.indexOf(`${objN} 0 obj`);
  if (objIdx < 0) throw new Error(`PDF: falta el objeto ${objN} (Contents)`);
  let streamStart = text.indexOf('stream\n', objIdx);
  if (streamStart < 0) throw new Error('PDF: objeto Contents sin stream');
  streamStart += 'stream\n'.length;
  const streamEnd = text.indexOf('\nendstream', streamStart);
  if (streamEnd < 0) throw new Error('PDF: no se pudo aislar el content stream');
  const content = text.slice(streamStart, streamEnd);
  const operators = new Set<string>();
  for (const line of content.split('\n')) {
    const tokens = line.trim().split(/\s+/);
    const last = tokens[tokens.length - 1];
    if (last) operators.add(last);
  }

  const mediaBoxMatch = /\/MediaBox \[([^\]]+)\]/.exec(text);

  return {
    headerOk,
    xrefOffset,
    totalObjects,
    resolved,
    badOffsets,
    operators,
    imageSubtypes: (text.match(/\/Subtype \/Image/g) ?? []).length,
    hasHelvetica: text.includes('/BaseFont /Helvetica'),
    mediaBox: mediaBoxMatch ? mediaBoxMatch[1].trim() : null,
  };
}

/** Validez del SVG: parseo XML (jsdom) + SMIL + autocontenido + render. */
function analyzeSvg(svg: string): SvgFacts {
  let error: string | null = null;
  let rootSvg = false;
  let parserError = false;
  try {
    const dom = new JSDOM(svg, { contentType: 'image/svg+xml' });
    const doc = dom.window.document;
    rootSvg = doc.documentElement.localName === 'svg';
    parserError = doc.querySelector('parsererror') !== null;
  } catch (err) {
    error = errorMessage(err);
  }
  return {
    wellFormed: error === null && rootSvg && !parserError,
    rootSvg,
    error,
    animateNodes: (svg.match(/<animate[A-Za-z]*[\s/>]/g) ?? []).length,
    externalRefs: (svg.match(/(?:href|src)\s*=\s*["'](?:https?:)?\/\//g) ?? []).length,
    hasScript: /<script|<link|xml-stylesheet/i.test(svg),
  };
}

/* ------------------------------------------------------------------ */
/* C1 — SVG animado desde documento en blanco                          */
/* ------------------------------------------------------------------ */

async function runC1(session: Session): Promise<void> {
  console.log('\nC1 — SVG animado desde documento en blanco → export sin herramientas externas');

  await session.call('vs_document_create', {
    width: DOC.width,
    height: DOC.height,
    title: 'Fase 9 — Criterios de éxito',
  });

  const rectId = resultId(
    await session.call('vs_element_add', {
      type: 'rect',
      properties: { x: 40, y: 60, width: 200, height: 120, fill: '#2563eb', stroke: '#1e3a8a' },
    }),
    'rect',
  );
  const ellipseId = resultId(
    await session.call('vs_element_add', {
      type: 'ellipse',
      properties: { cx: 420, cy: 240, rx: 80, ry: 60, fill: '#f43f5e' },
    }),
    'ellipse',
  );
  // Texto: además de contenido, garantiza el operador `Tj` en el PDF de C2.
  await session.call('vs_element_add', {
    type: 'text',
    properties: {
      x: 40,
      y: 380,
      content: 'Fase 9',
      'font-family': 'sans-serif',
      'font-size': 36,
      fill: '#0f172a',
    },
  });

  // Línea: además de decoración, garantiza el operador `l` en el PDF de C2.
  await session.call('vs_element_add', {
    type: 'line',
    properties: { x1: 40, y1: 440, x2: 600, y2: 440, stroke: '#0f172a', 'stroke-width': 3 },
  });

  await session.call('vs_animation_add', {
    elementId: rectId,
    animation: {
      type: 'translate',
      from: { x: 0, y: 0 },
      to: { x: 200, y: 0 },
      timing: { durationMs: 1500, delayMs: 0, repeat: 'infinite', easing: 'linear' },
    },
  });
  await session.call('vs_animation_add', {
    elementId: ellipseId,
    animation: {
      type: 'rotate',
      from: 0,
      to: 360,
      timing: { durationMs: 3000, delayMs: 0, repeat: 'infinite', easing: 'linear' },
    },
  });

  const svg = stringAt(requireResult(await session.call('vs_export_svg', {})), 'svg');
  const svgPath = join(OUT_DIR, 'c1-animated-blank.svg');
  writeFileSync(svgPath, svg, 'utf8');

  const facts = analyzeSvg(svg);
  check(
    1,
    'SVG bien formado (jsdom XML, raíz <svg>, sin parsererror)',
    facts.wellFormed,
    facts.wellFormed
      ? `${svg.length} chars, raíz <svg>, sin parsererror → c1-animated-blank.svg`
      : `error=${facts.error ?? 'n/d'} rootSvg=${facts.rootSvg}`,
  );
  check(
    1,
    'Contiene nodos de animación SMIL',
    facts.animateNodes >= 2,
    `${facts.animateNodes} nodos <animate…> (translate + rotate)`,
  );
  check(
    1,
    'Autocontenido (sin refs externas / scripts / stylesheets)',
    facts.externalRefs === 0 && !facts.hasScript,
    `refs externas=${facts.externalRefs}, scripts/links=${facts.hasScript}`,
  );

  // Render de verificación: si resvg lo rasteriza, el archivo es ejecutable.
  try {
    const png = new Resvg(svg).render().asPng();
    const rendered = png.length > 100 && png[0] === 0x89 && png[1] === 0x50;
    check(1, 'Renderiza a PNG (resvg)', rendered, `${png.length} bytes renderizados`);
  } catch (err) {
    check(1, 'Renderiza a PNG (resvg)', false, errorMessage(err));
  }
}

/* ------------------------------------------------------------------ */
/* C2 — Mismo documento → PNG / WebP / JPEG / PDF vectorial            */
/* ------------------------------------------------------------------ */

async function runC2(session: Session): Promise<void> {
  console.log('\nC2 — Mismo documento → PNG, WebP, JPEG y PDF vectorial imprimible');

  // PNG a 2x.
  const pngResult = requireResult(
    await session.call('vs_export_raster', { format: 'png', scale: 2 }),
  );
  const pngBytes = Buffer.from(stringAt(pngResult, 'base64'), 'base64');
  const pngPath = join(OUT_DIR, 'c2-doc@2x.png');
  writeFileSync(pngPath, pngBytes);
  try {
    const ihdr = parseIhdr(pngBytes);
    const meta = await sharp(pngBytes).metadata();
    check(
      2,
      'PNG existe > 0 con dimensiones razonables',
      pngBytes.length > 0 &&
        ihdr.width === 2 * DOC.width &&
        ihdr.height === 2 * DOC.height &&
        meta.format === 'png',
      `${pngBytes.length} B, IHDR ${ihdr.width}×${ihdr.height} (esperado ${2 * DOC.width}×${2 * DOC.height}), sharp=${meta.format}`,
    );
  } catch (err) {
    check(2, 'PNG existe > 0 con dimensiones razonables', false, errorMessage(err));
  }

  // WebP.
  const webpResult = requireResult(
    await session.call('vs_export_raster', { format: 'webp', scale: 1 }),
  );
  const webpBytes = Buffer.from(stringAt(webpResult, 'base64'), 'base64');
  writeFileSync(join(OUT_DIR, 'c2-doc.webp'), webpBytes);
  try {
    const meta = await sharp(webpBytes).metadata();
    check(
      2,
      'WebP existe > 0 (magic RIFF/WEBP + dims)',
      webpBytes.length > 0 &&
        isWebp(webpBytes) &&
        meta.format === 'webp' &&
        meta.width === DOC.width &&
        meta.height === DOC.height,
      `${webpBytes.length} B, RIFF/WEBP ✓, sharp=${meta.format} ${meta.width}×${meta.height}`,
    );
  } catch (err) {
    check(2, 'WebP existe > 0 (magic RIFF/WEBP + dims)', false, errorMessage(err));
  }

  // JPEG.
  const jpegResult = requireResult(
    await session.call('vs_export_raster', { format: 'jpeg', scale: 1 }),
  );
  const jpegBytes = Buffer.from(stringAt(jpegResult, 'base64'), 'base64');
  writeFileSync(join(OUT_DIR, 'c2-doc.jpg'), jpegBytes);
  try {
    const meta = await sharp(jpegBytes).metadata();
    check(
      2,
      'JPEG existe > 0 (SOI FF D8 FF + dims)',
      jpegBytes.length > 0 &&
        isJpeg(jpegBytes) &&
        meta.format === 'jpeg' &&
        meta.width === DOC.width &&
        meta.height === DOC.height,
      `${jpegBytes.length} B, SOI ✓, sharp=${meta.format} ${meta.width}×${meta.height}`,
    );
  } catch (err) {
    check(2, 'JPEG existe > 0 (SOI FF D8 FF + dims)', false, errorMessage(err));
  }

  // PDF vectorial.
  const pdfResult = requireResult(await session.call('vs_export_pdf', {}));
  const pdfBytes = Buffer.from(stringAt(pdfResult, 'base64'), 'base64');
  writeFileSync(join(OUT_DIR, 'c2-doc.pdf'), pdfBytes);
  check(2, 'PDF existe > 0', pdfBytes.length > 0, `${pdfBytes.length} B → c2-doc.pdf`);
  try {
    const facts = analyzePdf(pdfBytes);
    check(
      2,
      'PDF: cabecera + xref con offsets resolubles',
      facts.headerOk && facts.resolved === facts.totalObjects - 1,
      `%PDF- ✓ · xref@${facts.xrefOffset} · ${facts.resolved}/${facts.totalObjects - 1} offsets → "N 0 obj"` +
        (facts.badOffsets.length > 0 ? ` (malos: ${facts.badOffsets.join(',')})` : ''),
    );
    const missing = REQUIRED_PDF_OPS.filter((op) => !facts.operators.has(op));
    const hasPaint = PAINT_OPS.some((op) => facts.operators.has(op));
    check(
      2,
      'PDF: operadores vectoriales de trazado (m/l/c/re) + texto Tj + pintura',
      missing.length === 0 && hasPaint,
      missing.length === 0 && hasPaint
        ? `${REQUIRED_PDF_OPS.join(' ')} + pintura ✓`
        : `faltan [${missing.join(', ')}] paint=${hasPaint}`,
    );
    check(
      2,
      'PDF: vectorial (cero bitmaps embebidos /Subtype /Image)',
      facts.imageSubtypes === 0,
      `${facts.imageSubtypes} × /Subtype /Image con referencias OFF`,
    );
    check(
      2,
      'PDF: MediaBox = tamaño del documento + Helvetica (texto vectorial)',
      facts.mediaBox === `0 0 ${DOC.width} ${DOC.height}` && facts.hasHelvetica,
      `MediaBox [${facts.mediaBox ?? 'nada'}] · Helvetica=${facts.hasHelvetica}`,
    );
  } catch (err) {
    check(2, 'PDF: análisis estructural', false, errorMessage(err));
  }
}

/* ------------------------------------------------------------------ */
/* C3 — Referencia colocada/ajustada (trazado manual → humano)         */
/* ------------------------------------------------------------------ */

async function runC3(session: Session): Promise<void> {
  console.log(
    '\nC3 — Imagen de referencia: colocar + ajustar (automatizado); trazado manual → humano',
  );

  const added = requireResult(
    await session.call('vs_reference_add', {
      src: REFERENCE_SRC,
      x: 40,
      y: 40,
      width: 240,
      height: 180,
      opacity: 0.5,
    }),
  );
  const refId = stringAt(added, 'id');

  const updated = requireResult(
    await session.call('vs_reference_update', {
      id: refId,
      x: 120,
      y: 90,
      width: 300,
      height: 220,
      opacity: 0.35,
    }),
  );

  const listed = requireResult(await session.call('vs_reference_list', {}));
  const refs = asArray(listed.references, 'references').map((raw, i) =>
    asRecord(raw, `references[${i}]`),
  );
  const found = refs.find((ref) => ref.id === refId);
  const geometryOk =
    found !== undefined &&
    numberAt(found, 'x') === 120 &&
    numberAt(found, 'y') === 90 &&
    numberAt(found, 'width') === 300 &&
    numberAt(found, 'height') === 220 &&
    Math.abs(numberAt(found, 'opacity') - 0.35) < 1e-9;

  check(
    3,
    'Paso 1–2 automatizados: referencia colocada y ajustada (x/y/w/h/opacity)',
    geometryOk && numberAt(updated, 'width') === 300,
    geometryOk
      ? `ref ${refId} en (120,90) 300×220 opacity 0.35 verificada en vs_reference_list`
      : `geometría final inesperada en ${refId}`,
  );

  writeFileSync(
    join(OUT_DIR, 'c3-reference-partial.json'),
    `${JSON.stringify(
      {
        criterion: 3,
        status: 'PENDIENTE-HUMANO',
        automated: [
          'Paso 1 — colocar imagen de referencia (vs_reference_add)',
          'Paso 2 — ajustar geometría/opacidad (vs_reference_update)',
        ],
        verified: {
          id: refId,
          x: numberAt(found ?? updated, 'x'),
          y: numberAt(found ?? updated, 'y'),
          width: numberAt(found ?? updated, 'width'),
          height: numberAt(found ?? updated, 'height'),
          opacity: numberAt(found ?? updated, 'opacity'),
          visible: (found ?? updated).visible !== false,
        },
        pending: 'Paso 3 — trazado manual de formas sobre la referencia (acción humana)',
        note: 'El trazado manual sobre la imagen de referencia lo realiza una persona en la UI; ver success-criteria-record.md.',
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
}

/* ------------------------------------------------------------------ */
/* C4 — Mockup con presets → forma nueva → exportar → importar (B)     */
/* ------------------------------------------------------------------ */

interface ShapeItem {
  id: string;
  name: string;
  kind: string;
  thumbnail: string;
  content: { width: number; height: number; elements: unknown[] };
}

function parseShapeItem(record: Record<string, unknown>, label: string): ShapeItem {
  const content = recordAt(record, 'content');
  return {
    id: stringAt(record, 'id'),
    name: stringAt(record, 'name'),
    kind: stringAt(record, 'kind'),
    thumbnail: stringAt(record, 'thumbnail'),
    content: {
      width: numberAt(content, 'width'),
      height: numberAt(content, 'height'),
      elements: asArray(content.elements, `${label}.content.elements`),
    },
  };
}

async function runC4PartA(session: Session): Promise<ShapeItem> {
  await session.call('vs_document_create', {
    width: MOCKUP.width,
    height: MOCKUP.height,
    title: 'Fase 9 Mockup',
  });

  const presets = requireResult(await session.call('vs_preset_list_shapes', {}));
  const presetCount = numberAt(presets, 'count');
  check(4, 'Catálogo de presets de formas disponible', presetCount >= 16, `${presetCount} presets`);

  const mockupIds: string[] = [];
  for (const presetId of ['five-point-star', 'arrow-right', 'heart']) {
    const ids = elementIdsFrom(await session.call('vs_preset_insert_shape', { presetId }));
    mockupIds.push(...ids);
    check(
      4,
      `Mockup: preset "${presetId}" insertado`,
      ids.length > 0,
      `${ids.length} elemento(s): ${ids.join(', ')}`,
    );
  }

  await session.call('vs_selection_set', { ids: mockupIds });
  const shapeRecord = requireResult(
    await session.call('vs_library_save_selection_as_shape', { name: 'Fase 9 Badge' }),
  );
  const shape = parseShapeItem(shapeRecord, 'shape');
  check(
    4,
    'Forma nueva guardada en la librería (save selection as shape)',
    shape.kind === 'shape' && shape.content.elements.length === mockupIds.length,
    `ítem ${shape.id} kind=${shape.kind}, ${shape.content.elements.length} elementos (selección: ${mockupIds.length})`,
  );

  return shape;
}

async function runC5(session: Session): Promise<void> {
  console.log('\nC5 — Round-trip librería: guardar → buscar → colocar en documento nuevo');

  const before = elementsOf(await session.call('vs_document_get', {}), 'before');
  const beforeScrubbed = scrubElements(before, 'before');

  const docRecord = requireResult(
    await session.call('vs_library_save_document', { name: 'Fase 9 Mockup' }),
  );
  const docId = stringAt(docRecord, 'id');

  const searched = requireResult(
    await session.call('vs_library_search', { query: 'Fase 9 Mockup' }),
  );
  const items = asArray(searched.items, 'search.items').map((raw, i) =>
    asRecord(raw, `search.items[${i}]`),
  );
  const found = items.find((item) => item.id === docId);
  check(
    5,
    'Guardar → buscar: el documento aparece en vs_library_search con el mismo id',
    found !== undefined,
    `guardado ${docId}; search devolvió ${items.length} ítem(s), coincide=${found !== undefined}`,
  );

  await session.call('vs_document_clear', {});
  const cleared = elementsOf(await session.call('vs_document_get', {}), 'cleared');
  check(
    5,
    'Documento limpio antes de colocar',
    cleared.length === 0,
    `${cleared.length} elementos`,
  );

  const insertedIds = elementIdsFrom(await session.call('vs_library_insert', { id: docId }));
  const after = elementsOf(await session.call('vs_document_get', {}), 'after');
  const afterScrubbed = scrubElements(after, 'after');

  const intact =
    afterScrubbed.length === beforeScrubbed.length &&
    JSON.stringify(afterScrubbed) === JSON.stringify(beforeScrubbed);
  check(
    5,
    'Colocar: elementos idénticos a los guardados (tipo + nombre + propiedades)',
    intact && insertedIds.length === beforeScrubbed.length,
    `${insertedIds.length} insertados; ${after.length}/${before.length} elementos · intact=${intact}`,
  );

  writeFileSync(
    join(OUT_DIR, 'c5-roundtrip.json'),
    `${JSON.stringify(
      {
        criterion: 5,
        status: 'DEMOSTRADO',
        stored: { libraryItemId: docId, elementCount: beforeScrubbed.length },
        found: { via: 'vs_library_search', query: 'Fase 9 Mockup', matched: found !== undefined },
        placed: {
          via: 'vs_library_insert',
          insertedIds,
          elementCount: afterScrubbed.length,
          intact,
        },
        elements: afterScrubbed,
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
}

async function runC4Export(session: Session): Promise<Record<string, unknown>> {
  const envelope = requireResult(await session.call('vs_library_export', {}));
  const items = asArray(envelope.items, 'export.items');
  const ok =
    envelope.format === 'vector-studio-library' && envelope.version === 1 && items.length >= 2;
  check(
    4,
    'Librería exportada a archivo (.library.json envelope)',
    ok,
    `format=${String(envelope.format)} version=${String(envelope.version)} items=${items.length}`,
  );
  writeFileSync(
    join(OUT_DIR, 'c4-library-user-a.library.json'),
    `${JSON.stringify(envelope, null, 2)}\n`,
    'utf8',
  );
  return envelope;
}

async function runC4PartB(
  envelopeFromDisk: Record<string, unknown>,
  originalShape: ShapeItem,
): Promise<void> {
  console.log('\nC4 (usuario B) — Importar archivo en almacenamiento limpio → ítem intacto');

  const session = await connect(DATA_B, 'user-b');
  try {
    const imported = requireResult(
      await session.call('vs_library_import', { file: envelopeFromDisk }),
    );
    const importedItems = asArray(imported.items, 'import.items').map((raw, i) =>
      asRecord(raw, `import.items[${i}]`),
    );
    const raw = importedItems.find((item) => item.name === originalShape.name);
    check(
      4,
      'Usuario B (almacenamiento fresco): archivo importado',
      numberAt(imported, 'imported') >= 2 && raw !== undefined,
      `imported=${numberAt(imported, 'imported')}, renamed=${numberAt(imported, 'renamed')}, ` +
        `forma "${originalShape.name}" presente=${raw !== undefined}`,
    );
    if (raw === undefined) throw new Error('la forma importada no aparece en el resultado');

    const shape = parseShapeItem(raw, 'imported-shape');
    const contentIntact = JSON.stringify(shape.content) === JSON.stringify(originalShape.content);
    check(
      4,
      'Forma intacta: kind + nombre + thumbnail + content byte a byte',
      shape.kind === originalShape.kind &&
        shape.name === originalShape.name &&
        shape.thumbnail === originalShape.thumbnail &&
        contentIntact,
      `kind=${shape.kind} · name="${shape.name}" · content igual=${contentIntact} · ` +
        `thumbnail igual=${shape.thumbnail === originalShape.thumbnail} · ` +
        `ids de ítem: A=${originalShape.id} → B=${shape.id} (fresh id esperado)`,
    );

    const searched = requireResult(
      await session.call('vs_library_search', { query: originalShape.name }),
    );
    const items = asArray(searched.items, 'search.items');
    check(
      4,
      'Round-trip en B: buscar el ítem importado lo encuentra',
      items.length >= 1,
      `${items.length} resultado(s) para "${originalShape.name}"`,
    );

    await session.call('vs_document_create', { width: 400, height: 300, title: 'Doc usuario B' });
    const insertedIds = elementIdsFrom(await session.call('vs_library_insert', { id: shape.id }));
    const doc = requireResult(await session.call('vs_document_get', {}));
    const placed = scrubElements(doc.elements, 'b-doc');
    const expected = scrubElements(originalShape.content.elements, 'a-shape');
    check(
      4,
      'Colocar en documento nuevo: elementos idénticos a los originales',
      placed.length === expected.length && JSON.stringify(placed) === JSON.stringify(expected),
      `${insertedIds.length} elementos colocados · ${placed.length}/${expected.length} · intact=${JSON.stringify(placed) === JSON.stringify(expected)}`,
    );

    writeFileSync(
      join(OUT_DIR, 'c4-import-verification.json'),
      `${JSON.stringify(
        {
          criterion: 4,
          status: 'DEMOSTRADO',
          userA: { dataDir: '.data-user-a', libraryFile: 'c4-library-user-a.library.json' },
          userB: { dataDir: '.data-user-b', imported: numberAt(imported, 'imported') },
          shape: {
            name: shape.name,
            kind: shape.kind,
            itemIdA: originalShape.id,
            itemIdB: shape.id,
            contentIntact,
            thumbnailIntact: shape.thumbnail === originalShape.thumbnail,
            elementCount: shape.content.elements.length,
          },
          placedInNewDocument: { insertedIds, count: placed.length },
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
  } finally {
    await session.close();
  }
}

/* ------------------------------------------------------------------ */
/* C6 / C7 — Compilación de evidencia (sin ejecución)                  */
/* ------------------------------------------------------------------ */

function runC6(): void {
  console.log('\nC6 — Evidencia reutilizada de la Fase 7 (UI ↔ MCP idéntico)');
  for (const rel of PHASE7_EVIDENCE) {
    const abs = join(repoRoot, rel);
    check(
      6,
      `Evidencia Fase 7 presente: ${rel}`,
      existsSync(abs),
      existsSync(abs) ? 'existe' : 'AUSENTE',
    );
  }
  const comparisonPath = join(repoRoot, 'evidencias/phase-07/comparison.md');
  if (existsSync(comparisonPath)) {
    const text = readFileSync(comparisonPath, 'utf8');
    const identical = (text.match(/✅ idéntico/g) ?? []).length;
    check(
      6,
      'comparison.md: los 4 escenarios S1–S4 con veredicto "idéntico"',
      identical >= 4,
      `${identical} veredictos "✅ idéntico" en la comparación UI ↔ MCP (npm run phase07:compare)`,
    );
  }
}

function runC7(): void {
  console.log('\nC7 — Evidencia de participación de agentes AI en cada milestone');
  for (const rel of MILESTONE_PLANS) {
    const abs = join(repoRoot, rel);
    if (!existsSync(abs)) {
      check(7, `Plan ${rel}`, false, 'AUSENTE');
      continue;
    }
    const text = readFileSync(abs, 'utf8');
    const section = /## AI-agent activities([\s\S]*?)(?=\n## |$)/.exec(text);
    const bullets = section ? (section[1].match(/^\s*-\s+\S/gm) ?? []).length : 0;
    check(
      7,
      `${rel} documenta actividades del agente AI`,
      section !== null && bullets >= 1,
      section !== null
        ? `sección "AI-agent activities" con ${bullets} actividad(es)`
        : 'sin sección',
    );
  }
  const trackingPath = join(repoRoot, 'specs/07-milestones.md');
  if (existsSync(trackingPath)) {
    const text = readFileSync(trackingPath, 'utf8');
    const rows = (text.match(/^\| M\d+\s+\|/gm) ?? []).length;
    check(
      7,
      'specs/07-milestones.md §Tracking con fila de evidencia por milestone',
      rows >= 10,
      `${rows} filas M0–M9 con columna de evidencia`,
    );
  }
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

const CRITERION_STATUS: Record<number, string> = {
  1: 'DEMOSTRADO',
  2: 'DEMOSTRADO',
  3: 'PENDIENTE-HUMANO',
  4: 'DEMOSTRADO',
  5: 'DEMOSTRADO',
  6: 'REUTILIZADO-DE-FASE-7',
  7: 'DEMOSTRADO',
};

async function main(): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });
  // Corrida limpia: los almacenes reflejan ESTA ejecución.
  rmSync(DATA_A, { recursive: true, force: true });
  rmSync(DATA_B, { recursive: true, force: true });
  mkdirSync(DATA_A, { recursive: true });
  mkdirSync(DATA_B, { recursive: true });

  let sessionA: Session | undefined;
  let shape: ShapeItem | undefined;
  let envelope: Record<string, unknown> | undefined;

  try {
    sessionA = await connect(DATA_A, 'user-a');
    console.log('✓ handshake MCP OK (usuario A, stdio)');

    await runC1(sessionA);
    await runC2(sessionA);
    await runC3(sessionA);
    shape = await runC4PartA(sessionA);
    await runC5(sessionA);
    envelope = await runC4Export(sessionA);
  } finally {
    await sessionA?.close();
  }

  if (shape === undefined || envelope === undefined) {
    throw new Error('la fase A no produjo la forma ni el envelope de librería');
  }

  // El usuario B importa DESDE EL ARCHIVO en disco (round-trip real).
  const envelopeFromDisk = asRecord(
    JSON.parse(readFileSync(join(OUT_DIR, 'c4-library-user-a.library.json'), 'utf8')),
    'envelope-from-disk',
  );
  await runC4PartB(envelopeFromDisk, shape);

  runC6();
  runC7();

  // Informe + artefacto máquina.
  const byCriterion = new Map<number, Check[]>();
  for (const entry of checks) {
    const list = byCriterion.get(entry.criterion) ?? [];
    list.push(entry);
    byCriterion.set(entry.criterion, list);
  }

  const lines: string[] = ['', '============================================================'];
  lines.push(' FASE 9 — Success criteria demonstration (specs/01 §Success criteria)');
  lines.push(` Evidencia: ${OUT_DIR}`);
  lines.push('============================================================');
  for (const id of [1, 2, 3, 4, 5, 6, 7]) {
    const list = byCriterion.get(id) ?? [];
    const failed = list.filter((entry) => !entry.pass).length;
    lines.push(
      `C${id} [${CRITERION_STATUS[id]}] — ${list.length - failed}/${list.length} checks OK`,
    );
    for (const entry of list)
      lines.push(`   ${entry.pass ? 'PASS' : 'FAIL'} · ${entry.label} — ${entry.detail}`);
  }
  const failedTotal = checks.filter((entry) => !entry.pass).length;
  lines.push('------------------------------------------------------------');
  lines.push(
    `TOTAL: ${checks.length - failedTotal}/${checks.length} checks PASS · ${failedTotal} FAIL`,
  );
  lines.push('');

  const report = {
    generatedAt: new Date().toISOString(),
    command: 'npx tsx scripts/phase09-success-criteria.ts',
    evidenceDir: 'evidencias/phase-09',
    criteria: [1, 2, 3, 4, 5, 6, 7].map((id) => {
      const list = byCriterion.get(id) ?? [];
      return {
        id,
        status: CRITERION_STATUS[id],
        checksTotal: list.length,
        checksPassed: list.filter((entry) => entry.pass).length,
        checks: list,
      };
    }),
    totalChecks: checks.length,
    totalPassed: checks.length - failedTotal,
  };
  writeFileSync(join(OUT_DIR, 'verification.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  for (const line of lines) console.log(line);
  process.exitCode = failedTotal > 0 ? 1 : 0;
}

main().catch((err: unknown) => {
  console.error(`\nphase09:success-criteria FALLÓ: ${errorMessage(err)}`);
  process.exitCode = 1;
});
