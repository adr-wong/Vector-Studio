/**
 * scripts/phase5-export-validation.ts — Fase 5 T6: suite de validación en navegador.
 *
 * Ejecuta las "Browser evidence recipes" de plan/phase-05-verification.md contra
 * Chromium real (Playwright 1.64.1 global, enlazado en node_modules/) apuntando
 * al dev server en http://localhost:5174. jsdom no tiene contexto 2d: la capa
 * de encoding (PNG/JPEG/WebP), los PDF reales y las descargas solo se prueban
 * aquí (spec 09, capa (b) de la estrategia de verificación).
 *
 * Uso:   npx vite-node scripts/phase5-export-validation.ts   (vite en :5174)
 * Salida: informe PASS/FAIL por receta en stdout + report.md en OUT_DIR
 *         (descargas y capturas guardadas en /tmp/opencode/fase5/).
 * Exit:  0 = todas PASS · 1 = alguna FAIL · 2 = watchdog (ejecución colgada).
 *
 * Documento de prueba determinista (640×480, 6 elementos + 1 referencia):
 *   rect #2563eb · path con arco · elipse opacity .4 · texto · línea ·
 *   rect con animación translate (1000ms, infinite) · ref magenta-verde en
 *   región vacía (460,320,160×130).
 *
 * Strict TypeScript. No `any`.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import type { AnimationDraft, ElementProperties, ElementType } from '../src/shared/model.js';

/* ------------------------------------------------------------------ */
/* Constantes                                                          */
/* ------------------------------------------------------------------ */

const BASE_URL = 'http://localhost:5174';
const OUT_DIR = '/tmp/opencode/fase5';
const DOC = { width: 640, height: 480 };
const REF_BOX = { x: 460, y: 320, width: 160, height: 130 };
/** Centro de la región de referencia (sin formas alrededor). */
const REF_CENTER = { x: REF_BOX.x + REF_BOX.width / 2, y: REF_BOX.y + REF_BOX.height / 2 }; // 540,385
/** Interior del rect #2563eb (40,40,160×100) → sonda de contenido JPEG. */
const RECT_PROBE = { x: 120, y: 90 };
const CORNER = { x: 0, y: 0 };

const NOISE_COUNT = 60;
const EXPECTED_ELEMENTS = 6;

/** Operadores que el content stream del PDF de este documento DEBE contener. */
const REQUIRED_PDF_OPS = ['m', 'l', 'c', 're', 'f', 'S', 'B', 'w', 'rg', 'RG', 'gs'] as const;

/** Ids `vs-*` preexistentes (fases 1–4) que deben seguir en el DOM. */
const PREEXISTING_IDS = [
  'vs-status',
  'vs-save-to-library',
  'vs-lib-panel',
  'vs-lib-tabs',
  'vs-lib-search',
  'vs-lib-list',
  'vs-lib-presets-grid',
  'vs-lib-status',
  'vs-lib-import',
  'vs-lib-export-all',
  'vs-lib-export-selected',
  'vs-lib-file',
  'vs-lib-empty',
  'vs-lib-save-doc',
  'vs-prop-empty',
  'vs-prop-fields',
  'vs-ref-import',
  'vs-ref-list',
  'vs-ref-error',
  'vs-ref-file',
  'vs-path-editor',
  'vs-polygon-editor',
  'vs-animation-editor',
  'vs-anim-list',
  'vs-anim-add',
  'vs-anim-form',
  'vs-anim-type',
  'vs-anim-values',
  'vs-anim-infinite',
  'vs-anim-easing',
  'vs-anim-duration',
  'vs-anim-delay',
  'vs-anim-repeat',
  'vs-anim-save',
  'vs-anim-cancel',
  'vs-anim-errors',
] as const;

const CANONICAL_ORDER = [
  'PNG — dimensiones y alfa',
  'JPEG — aplanao con fondo',
  'WebP — magic bytes y calidad',
  'PDF — estructura vectorial',
  'SVG animado — well-formed y reproducción',
  'Referencias — OFF/ON',
  'Errores — mensaje sin descarga',
  'Auditorías — consola y red',
  'Regresión — botón header e ids',
] as const;

/* ------------------------------------------------------------------ */
/* Tipos propios estrechos (sin `any`)                                  */
/* ------------------------------------------------------------------ */

/** Superficie mínima de `window.__vs.graph` usada desde page.evaluate. */
interface BrowserGraph {
  createDocument(opts: { width: number; height: number; title: string }): unknown;
  addElement(type: ElementType, id?: string): { id: string };
  restyleElement(id: string, styles: ElementProperties): boolean;
  setElementGeometry(id: string, geometry: { d?: string }): boolean;
  addAnimation(elementId: string, draft: AnimationDraft): unknown;
  addReferenceImage(input: {
    src: string;
    x: number;
    y: number;
    width: number;
    height: number;
    opacity: number;
  }): unknown;
  removeElement(id: string): unknown;
  clearDocument(): void;
  getDocument(): {
    width: number;
    height: number;
    elements: readonly unknown[];
    referenceImages: readonly unknown[];
  };
}

interface VsDebug {
  graph: BrowserGraph;
}

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

interface Ihdr {
  width: number;
  height: number;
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
  hasFontFile: boolean;
  mediaBox: string | null;
  hasExtGState: boolean;
  caValue: string | null;
}

interface RecipeResult {
  name: string;
  pass: boolean;
  details: string[];
}

interface Capture {
  bytes: Buffer;
  filename: string;
}

/* ------------------------------------------------------------------ */
/* Estado de la ejecución                                              */
/* ------------------------------------------------------------------ */

const consoleErrors: string[] = [];
const pageErrors: string[] = [];
const httpRequests: string[] = [];
const otherRequests: string[] = [];
const wsUrls: string[] = [];
let favicon404 = 0;
const results: RecipeResult[] = [];

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function expectTrue(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function fmtRgba(p: Rgba): string {
  return `rgba(${p.r},${p.g},${p.b},${p.a})`;
}

function near(p: Rgba, exp: readonly [number, number, number, number], tol: number): boolean {
  return (
    Math.abs(p.r - exp[0]) <= tol &&
    Math.abs(p.g - exp[1]) <= tol &&
    Math.abs(p.b - exp[2]) <= tol &&
    Math.abs(p.a - exp[3]) <= tol
  );
}

/** Firma PNG (8 B) + IHDR: ancho bytes 16-19, alto bytes 20-23 (big-endian). */
function parseIhdr(bytes: Buffer): Ihdr {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i += 1) {
    if (bytes[i] !== sig[i]) throw new Error(`PNG: firma inválida en byte ${i}`);
  }
  if (bytes.toString('latin1', 12, 16) !== 'IHDR') throw new Error('PNG: primer chunk no es IHDR');
  if (bytes.length < 24) throw new Error('PNG: archivo demasiado corto');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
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

  // Content stream del objeto 4.
  const obj4 = text.indexOf('4 0 obj');
  if (obj4 < 0) throw new Error('PDF: falta el objeto 4 (Contents)');
  const streamStart = text.indexOf('stream\n', obj4) + 'stream\n'.length;
  const streamEnd = text.indexOf('\nendstream', streamStart);
  if (streamStart < 'stream\n'.length || streamEnd < 0) {
    throw new Error('PDF: no se pudo aislar el content stream');
  }
  const content = text.slice(streamStart, streamEnd);
  const operators = new Set<string>();
  for (const line of content.split('\n')) {
    const tokens = line.trim().split(/\s+/);
    const last = tokens[tokens.length - 1];
    if (last) operators.add(last);
  }

  const mediaBoxMatch = /\/MediaBox \[([^\]]+)\]/.exec(text);
  const caMatch = /\/Type \/ExtGState\s+\/ca\s+([\d.]+)/.exec(text);

  return {
    headerOk,
    xrefOffset,
    totalObjects,
    resolved,
    badOffsets,
    operators,
    imageSubtypes: (text.match(/\/Subtype \/Image/g) ?? []).length,
    hasHelvetica: text.includes('/BaseFont /Helvetica'),
    hasFontFile: text.includes('/FontFile'),
    mediaBox: mediaBoxMatch ? mediaBoxMatch[1].trim() : null,
    hasExtGState: text.includes('/Type /ExtGState'),
    caValue: caMatch ? caMatch[1] : null,
  };
}

/* ------------------------------------------------------------------ */
/* Interacción con el diálogo                                           */
/* ------------------------------------------------------------------ */

async function openDialog(page: Page): Promise<void> {
  const dialog = page.locator('#vs-export-dialog');
  if (!(await dialog.isVisible())) {
    await page.click('#vs-export-dialog-btn');
    await page.waitForSelector('#vs-export-dialog', { state: 'visible', timeout: 10000 });
  }
}

async function closeDialog(page: Page): Promise<void> {
  const dialog = page.locator('#vs-export-dialog');
  if (await dialog.isVisible()) {
    await page.click('#vs-export-close');
    await page.waitForSelector('#vs-export-dialog', { state: 'hidden', timeout: 10000 });
  }
}

async function chooseFormat(
  page: Page,
  format: 'svg' | 'png' | 'webp' | 'jpeg' | 'pdf',
): Promise<void> {
  await page.check(`#vs-export-format-${format}`);
}

async function chooseScale(page: Page, scale: 1 | 2 | 3 | 4): Promise<void> {
  await page.click(`#vs-export-scale-${scale}`);
}

async function setRefs(page: Page, on: boolean): Promise<void> {
  if (on) await page.check('#vs-export-refs');
  else await page.uncheck('#vs-export-refs');
}

/** Abre (si hace falta), elige formato raster y escala (limpia tamaños). */
async function prepareRaster(
  page: Page,
  format: 'png' | 'webp' | 'jpeg',
  scale: 1 | 2 | 3 | 4,
): Promise<void> {
  await openDialog(page);
  await chooseFormat(page, format);
  await chooseScale(page, scale);
}

async function setQuality(page: Page, value: string): Promise<void> {
  await page.evaluate((v) => {
    const el = document.getElementById('vs-export-quality');
    if (el instanceof HTMLInputElement) {
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }, value);
}

async function setJpegBg(page: Page, value: string): Promise<string> {
  return await page.evaluate((v) => {
    const el = document.getElementById('vs-export-jpeg-bg');
    if (!(el instanceof HTMLInputElement)) return 'missing';
    el.value = v;
    return el.value;
  }, value);
}

/** Confirm → descarga → bytes guardados en OUT_DIR. */
async function capture(page: Page, destName: string): Promise<Capture> {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 20000 }),
    page.click('#vs-export-confirm'),
  ]);
  const tmpPath = await download.path();
  const bytes = readFileSync(tmpPath);
  writeFileSync(join(OUT_DIR, destName), bytes);
  return { bytes, filename: download.suggestedFilename() };
}

/** Ejecuta `action` y devuelve cuántos eventos `download` se emitieron. */
async function countDownloadsDuring(page: Page, action: () => Promise<void>): Promise<number> {
  let count = 0;
  const listener = (): void => {
    count += 1;
  };
  page.on('download', listener);
  try {
    await action();
    await page.waitForTimeout(700);
  } finally {
    page.off('download', listener);
  }
  return count;
}

/** Intento de click en un confirm deshabilitado (dispatch manual). */
function attemptDisabledClick(page: Page): Promise<number> {
  return countDownloadsDuring(page, () =>
    page.evaluate(() => {
      const el = document.getElementById('vs-export-confirm');
      el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }),
  );
}

async function waitForError(page: Page, contains: string): Promise<string> {
  await page.waitForFunction(
    (needle) => {
      const el = document.getElementById('vs-export-error');
      if (!el) return false;
      const visible = window.getComputedStyle(el).display !== 'none';
      return visible && (el.textContent ?? '').includes(needle);
    },
    contains,
    { timeout: 10000 },
  );
  return ((await page.textContent('#vs-export-error')) ?? '').trim();
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(OUT_DIR, name) });
}

/** Decodifica bytes en-page (Image → canvas → getImageData) y sonda puntos. */
async function probePixels(
  page: Page,
  bytes: Buffer,
  mime: string,
  points: ReadonlyArray<{ x: number; y: number }>,
): Promise<Rgba[]> {
  const b64 = bytes.toString('base64');
  return await page.evaluate(
    async (input: { b64: string; mime: string; points: Array<{ x: number; y: number }> }) => {
      const img = new Image();
      img.src = `data:${input.mime};base64,${input.b64}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('sin contexto 2d en la página');
      ctx.drawImage(img, 0, 0);
      return input.points.map((p) => {
        const d = ctx.getImageData(p.x, p.y, 1, 1).data;
        return { r: d[0], g: d[1], b: d[2], a: d[3] };
      });
    },
    { b64, mime, points: [...points] },
  );
}

/* ------------------------------------------------------------------ */
/* Documento de prueba determinista                                     */
/* ------------------------------------------------------------------ */

async function buildTestDocument(
  page: Page,
): Promise<{ width: number; height: number; elements: number; refs: number }> {
  return await page.evaluate(() => {
    const g = (window as unknown as { __vs: VsDebug }).__vs.graph;
    g.createDocument({ width: 640, height: 480, title: 'Fase 5 Validacion' });

    const rect = g.addElement('rect', 'rect-blue');
    g.restyleElement(rect.id, {
      x: 40,
      y: 40,
      width: 160,
      height: 100,
      fill: '#2563eb',
      stroke: '#1e3a8a',
      'stroke-width': 2,
    });

    const path = g.addElement('path', 'path-arc');
    g.setElementGeometry(path.id, { d: 'M 250 70 A 50 50 0 0 1 350 70 L 350 140 L 250 140 Z' });
    g.restyleElement(path.id, { fill: '#7c3aed', stroke: '#4c1d95', 'stroke-width': 3 });

    const ell = g.addElement('ellipse', 'ellipse-fade');
    g.restyleElement(ell.id, {
      cx: 300,
      cy: 200,
      rx: 55,
      ry: 35,
      fill: '#ef4444',
      stroke: 'none',
      opacity: 0.4,
    });

    const txt = g.addElement('text', 'text-label');
    g.restyleElement(txt.id, { x: 40, y: 300, content: 'Vector Studio F5', fill: '#0f172a' });

    const line = g.addElement('line', 'line-deco');
    g.restyleElement(line.id, {
      x1: 440,
      y1: 60,
      x2: 600,
      y2: 130,
      stroke: '#0f172a',
      'stroke-width': 3,
    });

    const anim = g.addElement('rect', 'rect-anim');
    g.restyleElement(anim.id, {
      x: 40,
      y: 360,
      width: 80,
      height: 60,
      fill: '#f59e0b',
      stroke: 'none',
    });
    g.addAnimation(anim.id, {
      type: 'translate',
      from: { x: 0, y: 0 },
      to: { x: 60, y: 0 },
      timing: { durationMs: 1000, delayMs: 0, repeat: 'infinite', easing: 'linear' },
    });

    // Imagen de referencia sólida en una región sin formas.
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 130;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('sin contexto 2d');
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(0, 0, 160, 130);
    g.addReferenceImage({
      src: c.toDataURL('image/png'),
      x: 460,
      y: 320,
      width: 160,
      height: 130,
      opacity: 1,
    });

    const doc = g.getDocument();
    return {
      width: doc.width,
      height: doc.height,
      elements: doc.elements.length,
      refs: doc.referenceImages.length,
    };
  });
}

/** Ruido determinista para desempatar calidades WebP (se retira después). */
async function addNoise(page: Page): Promise<void> {
  await page.evaluate((count) => {
    const g = (window as unknown as { __vs: VsDebug }).__vs.graph;
    for (let i = 0; i < count; i += 1) {
      const el = g.addElement('rect', `noise-${i}`);
      g.restyleElement(el.id, {
        x: 20 + ((i * 37) % 600),
        y: 20 + ((i * 53) % 440),
        width: 12,
        height: 12,
        fill: `hsl(${(i * 47) % 360} 70% 50%)`,
        stroke: 'none',
      });
    }
  }, NOISE_COUNT);
}

async function removeNoise(page: Page): Promise<number> {
  return await page.evaluate((count) => {
    const g = (window as unknown as { __vs: VsDebug }).__vs.graph;
    for (let i = 0; i < count; i += 1) g.removeElement(`noise-${i}`);
    return g.getDocument().elements.length;
  }, NOISE_COUNT);
}

/* ------------------------------------------------------------------ */
/* Recetas                                                             */
/* ------------------------------------------------------------------ */

async function recipePng(page: Page, details: string[]): Promise<void> {
  await openDialog(page);
  const refsDefault = await page.isChecked('#vs-export-refs');
  expectTrue(!refsDefault, 'la casilla de referencias no arranca OFF');
  details.push('checkbox vs-export-refs: OFF por defecto ✓');
  await shot(page, 'dialog-open.png');

  await chooseFormat(page, 'png');
  await setRefs(page, false);

  await chooseScale(page, 2);
  const two = await capture(page, 'png-scale2.png');
  const ihdr2 = parseIhdr(two.bytes);
  expectTrue(
    ihdr2.width === 2 * DOC.width && ihdr2.height === 2 * DOC.height,
    `2x: IHDR ${ihdr2.width}×${ihdr2.height} ≠ ${2 * DOC.width}×${2 * DOC.height}`,
  );
  details.push(`scale 2x → IHDR ${ihdr2.width}×${ihdr2.height} ✓ (${two.filename})`);

  await prepareRaster(page, 'png', 4);
  const four = await capture(page, 'png-scale4.png');
  const ihdr4 = parseIhdr(four.bytes);
  expectTrue(
    ihdr4.width === 4 * DOC.width && ihdr4.height === 4 * DOC.height,
    `4x: IHDR ${ihdr4.width}×${ihdr4.height} ≠ ${4 * DOC.width}×${4 * DOC.height}`,
  );
  details.push(`scale 4x → IHDR ${ihdr4.width}×${ihdr4.height} ✓ (${four.filename})`);

  // Tamaño explícito 800×600 con relación de aspecto OFF.
  await openDialog(page);
  await chooseFormat(page, 'png');
  await page.uncheck('#vs-export-aspect-lock');
  await page.fill('#vs-export-width', '800');
  await page.fill('#vs-export-height', '600');
  const expl = await capture(page, 'png-explicit-800x600.png');
  const ihdrE = parseIhdr(expl.bytes);
  expectTrue(
    ihdrE.width === 800 && ihdrE.height === 600,
    `explícito: IHDR ${ihdrE.width}×${ihdrE.height} ≠ 800×600`,
  );
  details.push(`tamaño explícito 800×600 (aspecto OFF) → IHDR ${ihdrE.width}×${ihdrE.height} ✓`);

  // Alfa: esquina sin contenido = 0; interior del rect = 255.
  await prepareRaster(page, 'png', 1);
  const one = await capture(page, 'png-scale1.png');
  const ihdr1 = parseIhdr(one.bytes);
  expectTrue(
    ihdr1.width === DOC.width && ihdr1.height === DOC.height,
    `1x: IHDR ${ihdr1.width}×${ihdr1.height} ≠ ${DOC.width}×${DOC.height}`,
  );
  const px = await probePixels(page, one.bytes, 'image/png', [CORNER, RECT_PROBE, REF_CENTER]);
  expectTrue(px[0].a === 0, `esquina (0,0) alfa=${px[0].a} ≠ 0`);
  expectTrue(px[1].a === 255, `contenido (120,90) alfa=${px[1].a} ≠ 255`);
  expectTrue(px[2].a === 0, `región ref sin refs (540,385) alfa=${px[2].a} ≠ 0`);
  details.push(
    `1x → IHDR ${ihdr1.width}×${ihdr1.height} ✓ · esquina ${fmtRgba(px[0])} alfa=0 ✓ · ` +
      `rect ${fmtRgba(px[1])} alfa=255 ✓ · región ref ${fmtRgba(px[2])} ✓`,
  );
}

async function recipeJpeg(page: Page, details: string[]): Promise<void> {
  await prepareRaster(page, 'jpeg', 1);

  // Fondo por defecto: el constructor del diálogo pone #ffffff.
  const bgDefault = await page.evaluate(() => {
    const el = document.getElementById('vs-export-jpeg-bg');
    return el instanceof HTMLInputElement ? el.value : 'missing';
  });
  expectTrue(bgDefault === '#ffffff', `fondo JPEG default = "${bgDefault}" ≠ #ffffff`);
  const def = await capture(page, 'jpeg-default-bg.jpg');
  const defPx = await probePixels(page, def.bytes, 'image/jpeg', [CORNER, RECT_PROBE]);
  expectTrue(
    near(defPx[0], [255, 255, 255, 255], 3),
    `JPEG default: esquina ${fmtRgba(defPx[0])} ≠ (255,255,255)`,
  );
  expectTrue(
    near(defPx[1], [37, 99, 235, 255], 14),
    `JPEG default: contenido (120,90) ${fmtRgba(defPx[1])} lejos de #2563eb (37,99,235)`,
  );
  details.push(
    `fondo default ${bgDefault} → esquina ${fmtRgba(defPx[0])} == (255,255,255) ✓ · ` +
      `sonda rect #2563eb (120,90) = ${fmtRgba(defPx[1])} ✓`,
  );

  // Fondo #ff0000.
  await prepareRaster(page, 'jpeg', 1);
  const bgRed = await setJpegBg(page, '#ff0000');
  expectTrue(bgRed === '#ff0000', `el input color no retuvo #ff0000 (readback "${bgRed}")`);
  const red = await capture(page, 'jpeg-red-bg.jpg');
  const redPx = await probePixels(page, red.bytes, 'image/jpeg', [CORNER]);
  expectTrue(
    near(redPx[0], [255, 0, 0, 255], 3),
    `JPEG #ff0000: esquina ${fmtRgba(redPx[0])} ≠ (255,0,0)`,
  );
  details.push(`fondo #ff0000 → esquina ${fmtRgba(redPx[0])} == (255,0,0) ✓ (${red.filename})`);
}

async function recipeWebp(page: Page, details: string[]): Promise<void> {
  const magic = (bytes: Buffer): boolean =>
    bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP';

  await prepareRaster(page, 'webp', 1);
  await setQuality(page, '0.9');
  const hi = await capture(page, 'webp-q09.webp');
  expectTrue(magic(hi.bytes), 'WebP q0.9: magic bytes ≠ RIFF…WEBP');

  await prepareRaster(page, 'webp', 1);
  await setQuality(page, '0.3');
  const lo = await capture(page, 'webp-q03.webp');
  expectTrue(magic(lo.bytes), 'WebP q0.3: magic bytes ≠ RIFF…WEBP');

  let a = hi.bytes.length;
  let b = lo.bytes.length;
  let note = '';
  if (a === b) {
    // Empate → documento más ruido y reintento (la receta no falla por empate).
    await addNoise(page);
    await prepareRaster(page, 'webp', 1);
    await setQuality(page, '0.9');
    const hi2 = await capture(page, 'webp-q09-noisy.webp');
    await prepareRaster(page, 'webp', 1);
    await setQuality(page, '0.3');
    const lo2 = await capture(page, 'webp-q03-noisy.webp');
    a = hi2.bytes.length;
    b = lo2.bytes.length;
    note = ' (reintorno con doc ruidoso)';
    const remaining = await removeNoise(page);
    expectTrue(
      remaining === EXPECTED_ELEMENTS,
      `el ruido no se retiró del todo: quedan ${remaining} elementos`,
    );
  }
  expectTrue(a >= b, `calidad: size(0.9)=${a} < size(0.3)=${b} — monotonicidad violada`);
  details.push(
    `magic RIFF/WEBP ✓ · size q0.9=${a} B ≥ size q0.3=${b} B ✓${note}` +
      (a === b ? ' · EMPATE tolerado (inconcluso)' : ''),
  );
}

async function recipePdf(page: Page, details: string[]): Promise<void> {
  await openDialog(page);
  await chooseFormat(page, 'pdf');
  await setRefs(page, false);

  const cap = await capture(page, 'export.pdf');
  const facts = analyzePdf(cap.bytes);

  expectTrue(facts.headerOk, 'PDF: no empieza por %PDF-');
  expectTrue(
    facts.resolved === facts.totalObjects - 1,
    `PDF: solo ${facts.resolved}/${facts.totalObjects - 1} offsets resuelven ` +
      `(malos: ${facts.badOffsets.join(',') || 'n/d'})`,
  );

  const missing = REQUIRED_PDF_OPS.filter((op) => !facts.operators.has(op));
  expectTrue(missing.length === 0, `PDF: faltan operadores [${missing.join(', ')}]`);

  expectTrue(
    facts.imageSubtypes === 0,
    `PDF: ${facts.imageSubtypes} × /Subtype /Image con refs OFF`,
  );
  expectTrue(facts.hasHelvetica, 'PDF: falta /BaseFont /Helvetica');
  expectTrue(!facts.hasFontFile, 'PDF: contiene /FontFile (embedding no esperado)');
  expectTrue(
    facts.mediaBox === `0 0 ${DOC.width} ${DOC.height}`,
    `PDF: MediaBox [${facts.mediaBox ?? 'nada'}] ≠ [0 0 ${DOC.width} ${DOC.height}]`,
  );
  expectTrue(facts.hasExtGState, 'PDF: falta /ExtGState para opacidad <1');
  expectTrue(facts.caValue !== null, 'PDF: ExtGState sin /ca');
  expectTrue(facts.operators.has('gs'), 'PDF: el content stream no usa gs');

  details.push(
    `%PDF- ✓ · startxref → xref@${facts.xrefOffset} · ` +
      `${facts.resolved}/${facts.totalObjects - 1} offsets resuelven a "N 0 obj" ✓`,
  );
  details.push(
    `operadores: ${REQUIRED_PDF_OPS.join(' ')} ✓ · /Subtype /Image=0 ✓ · ` +
      `/BaseFont /Helvetica ✓ · FontFile=0 ✓`,
  );
  details.push(
    `MediaBox [${facts.mediaBox}] ✓ · ExtGState /ca ${facts.caValue ?? '?'} + gs ✓ · ` +
      `(${cap.filename}, ${cap.bytes.length} B)`,
  );
}

async function recipeAnimatedSvg(page: Page, details: string[]): Promise<void> {
  await openDialog(page);
  await chooseFormat(page, 'svg');
  await setRefs(page, false);

  const cap = await capture(page, 'animated.svg');
  const svg = cap.bytes.toString('utf8');
  const animateNodes = (svg.match(/<animate/g) ?? []).length;
  expectTrue(animateNodes > 0, 'SVG animado: el archivo no contiene nodos <animate…>');

  const svgPage = await page.context().newPage();
  try {
    svgPage.setDefaultTimeout(15000);
    attachCollectors(svgPage);
    await svgPage.goto(`file://${join(OUT_DIR, 'animated.svg')}`, {
      waitUntil: 'load',
      timeout: 20000,
    });
    const rootOk = await svgPage.evaluate(() => document.documentElement.localName === 'svg');
    const parserError = await svgPage.evaluate(
      () => document.querySelector('parsererror') !== null,
    );
    expectTrue(rootOk, 'SVG: la raíz del documento no es <svg>');
    expectTrue(!parserError, 'SVG: document.querySelector("parsererror") no es null');

    const sample = async (): Promise<number> =>
      await svgPage.evaluate(() => {
        const el = document.getElementById('rect-anim');
        if (!el) return -1;
        return el.getBoundingClientRect().x;
      });
    const x1 = await sample();
    await svgPage.waitForTimeout(450);
    const x2 = await sample();
    expectTrue(x1 >= 0 && x2 >= 0, 'SVG: falta el elemento animado rect-anim');
    const delta = Math.abs(x2 - x1);
    expectTrue(delta > 5, `SVG: rect-anim no se movió en 450 ms (x ${x1} → ${x2})`);

    details.push(`parsererror: null ✓ · raíz <svg> ✓ · ${animateNodes} nodos <animate…> ✓`);
    details.push(
      `rect-anim x: ${x1} → ${x2} (${delta.toFixed(1)} px en 450 ms) ✓ (${cap.filename})`,
    );
  } finally {
    await svgPage.close();
  }
}

async function recipeReferences(page: Page, details: string[]): Promise<void> {
  // PNG refs OFF → región de referencia sin píxeles (alfa 0).
  await prepareRaster(page, 'png', 1);
  await setRefs(page, false);
  const off = await capture(page, 'refs-png-off.png');
  const offPx = await probePixels(page, off.bytes, 'image/png', [REF_CENTER]);
  expectTrue(offPx[0].a === 0, `refs OFF: (540,385) alfa=${offPx[0].a} ≠ 0`);
  details.push(`PNG OFF → (540,385) ${fmtRgba(offPx[0])} alfa=0 (sin píxeles de ref) ✓`);

  // PNG refs ON → la región coincide con la referencia (verde sólido).
  await prepareRaster(page, 'png', 1);
  await setRefs(page, true);
  const on = await capture(page, 'refs-png-on.png');
  const onPx = await probePixels(page, on.bytes, 'image/png', [REF_CENTER]);
  expectTrue(
    near(onPx[0], [0, 255, 0, 255], 1),
    `refs ON: (540,385) ${fmtRgba(onPx[0])} ≠ (0,255,0,255)`,
  );
  details.push(`PNG ON → (540,385) ${fmtRgba(onPx[0])} == (0,255,0,255) ✓ (${on.filename})`);

  // SVG ON → <image con href data:.
  await openDialog(page);
  await chooseFormat(page, 'svg');
  await setRefs(page, true);
  const svgOn = await capture(page, 'refs-svg-on.svg');
  const svgOnText = svgOn.bytes.toString('utf8');
  expectTrue(svgOnText.includes('<image'), 'SVG refs ON: no contiene <image');
  expectTrue(svgOnText.includes('href="data:'), 'SVG refs ON: <image sin href data:');
  details.push('SVG ON → contiene <image con href="data:" ✓');

  // SVG OFF → sin <image.
  await openDialog(page);
  await chooseFormat(page, 'svg');
  await setRefs(page, false);
  const svgOff = await capture(page, 'refs-svg-off.svg');
  const svgOffText = svgOff.bytes.toString('utf8');
  expectTrue(!svgOffText.includes('<image'), 'SVG refs OFF: contiene <image');
  details.push('SVG OFF → sin <image ✓ (casilla restaurada a OFF)');
}

async function recipeErrors(page: Page, details: string[]): Promise<void> {
  // (a) Documento vacío → confirm deshabilitado + mensaje + cero descargas.
  await closeDialog(page);
  await page.evaluate(() => {
    (window as unknown as { __vs: VsDebug }).__vs.graph.clearDocument();
  });
  await openDialog(page);
  const disabledEmpty = await page.isDisabled('#vs-export-confirm');
  expectTrue(disabledEmpty, 'vacío: confirm NO está deshabilitado');
  const msgEmpty = await waitForError(page, 'documento está vacío');
  const dlEmpty = await attemptDisabledClick(page);
  expectTrue(dlEmpty === 0, `vacío: se emitieron ${dlEmpty} eventos download`);
  await shot(page, 'error-1-empty-doc.png');
  details.push(
    `vacío → confirm disabled ✓ + "${msgEmpty.slice(0, 60)}…" + 0 downloads ✓ (captura error-1)`,
  );

  // Reconstruir: los casos (b)-(d) necesitan un documento NO vacío (con el
  // doc vacío refreshValidity prioriza el mensaje "documento vacío").
  const rebuilt = await buildTestDocument(page);
  expectTrue(
    rebuilt.elements === EXPECTED_ELEMENTS && rebuilt.refs === 1,
    `rebuild tras vacío: ${rebuilt.elements} elementos, ${rebuilt.refs} refs`,
  );
  details.push(`documento reconstruido (${rebuilt.elements}+1 ref) para los casos (b)-(d) ✓`);

  // (b) Tamaño explícito 0 → mensaje + confirm deshabilitado + cero descargas.
  await openDialog(page);
  await chooseFormat(page, 'png');
  await chooseScale(page, 1);
  await setRefs(page, false);
  await page.uncheck('#vs-export-aspect-lock');
  await page.fill('#vs-export-width', '0');
  const disabledZero = await page.isDisabled('#vs-export-confirm');
  expectTrue(disabledZero, 'tamaño 0: confirm NO está deshabilitado');
  const msgZero = await waitForError(page, 'Dimensiones de exportación inválidas');
  const dlZero = await attemptDisabledClick(page);
  expectTrue(dlZero === 0, `tamaño 0: se emitieron ${dlZero} eventos download`);
  await shot(page, 'error-2-size-zero.png');
  details.push(
    `tamaño 0 → confirm disabled ✓ + "${msgZero.slice(0, 50)}…" + 0 downloads ✓ (captura error-2)`,
  );

  // (c) 20000×20000 → canvas-too-large en el export + cero descargas.
  await page.uncheck('#vs-export-aspect-lock');
  await page.fill('#vs-export-width', '20000');
  await page.fill('#vs-export-height', '20000');
  const enabledHuge = !(await page.isDisabled('#vs-export-confirm'));
  expectTrue(enabledHuge, '20000×20000: confirm inesperadamente deshabilitado');
  const dlHuge = await countDownloadsDuring(page, () => page.click('#vs-export-confirm'));
  expectTrue(dlHuge === 0, `20000×20000: se emitieron ${dlHuge} eventos download`);
  const msgHuge = await waitForError(page, 'superan el límite');
  await shot(page, 'error-3-huge.png');
  details.push(`20000×20000 → "${msgHuge.slice(0, 55)}…" + 0 downloads ✓ (captura error-3)`);

  // (d) Fondo JPEG inválido → mensaje + cero descargas.
  // Nota: input[type=color] en Chromium sanea valores inválidos ('' →
  // '#000000'), así que se cambia el tipo a text para que el valor basura
  // llegue tal cual al guard del diálogo (validateJpegBackground + isCssColor).
  await prepareRaster(page, 'jpeg', 1);
  const bgReadback = await page.evaluate(() => {
    const el = document.getElementById('vs-export-jpeg-bg');
    if (!(el instanceof HTMLInputElement)) return 'missing';
    el.type = 'text';
    el.value = 'zzz-no-es-un-color';
    return el.value;
  });
  expectTrue(bgReadback === 'zzz-no-es-un-color', `readback del bg = "${bgReadback}"`);
  const dlBg = await countDownloadsDuring(page, () => page.click('#vs-export-confirm'));
  expectTrue(dlBg === 0, `fondo JPEG inválido: se emitieron ${dlBg} eventos download`);
  const msgBg = await waitForError(page, 'color de fondo');
  await shot(page, 'error-4-jpeg-bg.png');
  details.push(`fondo JPEG inválido → "${msgBg.slice(0, 55)}…" + 0 downloads ✓ (captura error-4)`);
}

async function recipeRegression(page: Page, details: string[]): Promise<void> {
  await closeDialog(page);

  // Guard del diálogo con documento VACÍO (bug B2; T-V3 decisión #1 = Rama A):
  // el header ya no tiene "Export SVG", solo "Export…" que abre el diálogo,
  // donde el guard vive → mensaje claro en #vs-export-error + cero descargas.
  // El documento con contenido de abajo debe seguir descargando exactamente igual.
  await page.evaluate(() => {
    (window as unknown as { __vs: VsDebug }).__vs.graph.clearDocument();
  });
  const dlEmptyHeader = await countDownloadsDuring(page, async () => {
    await page.click('#vs-export-dialog-btn');
    await page.waitForSelector('#vs-export-dialog', { state: 'visible', timeout: 10000 });
  });
  expectTrue(dlEmptyHeader === 0, `header vacío: se emitieron ${dlEmptyHeader} eventos download`);
  const errEmpty = await waitForError(page, 'documento está vacío');
  await shot(page, 'error-5-header-empty.png');
  details.push(
    `header "Export…" (diálogo) vacío → "${errEmpty.slice(0, 55)}…" en #vs-export-error + 0 downloads ✓`,
  );
  await closeDialog(page);

  const built = await buildTestDocument(page);
  expectTrue(
    built.width === DOC.width &&
      built.height === DOC.height &&
      built.elements === EXPECTED_ELEMENTS &&
      built.refs === 1,
    `rebuild inesperado: ${built.width}×${built.height}, ${built.elements} elementos, ${built.refs} refs`,
  );
  details.push(`documento reconstruido: ${built.width}×${built.height}, ${built.elements}+1 ref ✓`);

  await openDialog(page);
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 20000 }),
    page.click('#vs-export-confirm'),
  ]);
  const tmpPath = await dl.path();
  const bytes = readFileSync(tmpPath);
  writeFileSync(join(OUT_DIR, 'header-export.svg'), bytes);
  const text = bytes.toString('utf8');
  expectTrue(
    dl.suggestedFilename().endsWith('.svg'),
    `header: filename "${dl.suggestedFilename()}"`,
  );
  expectTrue(text.includes('<svg'), 'header: el archivo no contiene <svg');
  details.push(`header "Export…" (diálogo) → ${dl.suggestedFilename()} (${bytes.length} B) ✓`);

  const missing = await page.evaluate(
    (ids) => ids.filter((id) => document.getElementById(id) === null),
    [...PREEXISTING_IDS],
  );
  expectTrue(missing.length === 0, `ids vs-* ausentes: ${missing.join(', ')}`);
  details.push(
    `${PREEXISTING_IDS.length}/${PREEXISTING_IDS.length} ids vs-* preexistentes presentes ✓`,
  );
}

async function recipeAudits(_page: Page, details: string[]): Promise<void> {
  expectTrue(consoleErrors.length === 0, `errores de consola: ${consoleErrors.join(' | ')}`);
  expectTrue(pageErrors.length === 0, `pageerror: ${pageErrors.join(' | ')}`);

  const externalHttp = httpRequests.filter((u) => !u.startsWith(`${BASE_URL}/`) && u !== BASE_URL);
  expectTrue(externalHttp.length === 0, `peticiones no-localhost: ${externalHttp.join(', ')}`);
  const externalWs = wsUrls.filter((u) => !u.startsWith('ws://localhost:5174'));
  expectTrue(externalWs.length === 0, `websockets no-localhost: ${externalWs.join(', ')}`);

  details.push(
    `0 errores de consola (favicon 404 preexistente aceptado: ${favicon404}) · 0 pageerrors ✓`,
  );
  details.push(
    `${httpRequests.length} peticiones HTTP → 100% ${BASE_URL} (externas: 0) · ` +
      `${wsUrls.length} websocket(s) HMR → localhost:5174 · ` +
      `${otherRequests.length} peticiones no-HTTP (data:/blob:)`,
  );
}

/* ------------------------------------------------------------------ */
/* Orquestación                                                        */
/* ------------------------------------------------------------------ */

function attachCollectors(target: Page): void {
  target.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const url = msg.location().url;
    if (url.includes('/favicon.ico') || msg.text().includes('favicon.ico')) {
      favicon404 += 1;
      return;
    }
    consoleErrors.push(`${msg.text()} @ ${url || '(sin url)'}`);
  });
  target.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  target.on('request', (req) => {
    const url = req.url();
    if (url.startsWith('http://') || url.startsWith('https://')) httpRequests.push(url);
    else otherRequests.push(url);
  });
  target.on('websocket', (ws) => {
    wsUrls.push(ws.url());
  });
}

async function runRecipe(name: string, fn: (details: string[]) => Promise<void>): Promise<void> {
  process.stdout.write(`▶ ${name}\n`);
  const details: string[] = [];
  try {
    await fn(details);
    results.push({ name, pass: true, details });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    details.push(`FALLO: ${msg}`);
    results.push({ name, pass: false, details });
  }
}

async function main(): Promise<void> {
  const watchdog = setTimeout(() => {
    console.error('WATCHDOG: la suite superó los 6 minutos — abortando (exit 2).');
    process.exit(2);
  }, 360_000);

  let browser: Browser | undefined;
  try {
    mkdirSync(OUT_DIR, { recursive: true });

    browser = await chromium.launch();
    const context = await browser.newContext({
      acceptDownloads: true,
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.setDefaultNavigationTimeout(20000);
    attachCollectors(page);
    await page.addInitScript(() => {
      window.confirm = (): boolean => true;
    });

    await page.goto(BASE_URL, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(
      () => (window as unknown as { __vs?: unknown }).__vs !== undefined,
      undefined,
      { timeout: 20000 },
    );

    const built = await buildTestDocument(page);
    expectTrue(
      built.width === DOC.width &&
        built.height === DOC.height &&
        built.elements === EXPECTED_ELEMENTS &&
        built.refs === 1,
      `documento de prueba inválido: ${built.width}×${built.height}, ` +
        `${built.elements} elementos, ${built.refs} refs`,
    );
    console.log(
      `Documento listo: ${built.width}×${built.height}, ${built.elements} elementos + ${built.refs} ref`,
    );

    await runRecipe('PNG — dimensiones y alfa', (d) => recipePng(page, d));
    await runRecipe('JPEG — aplanao con fondo', (d) => recipeJpeg(page, d));
    await runRecipe('WebP — magic bytes y calidad', (d) => recipeWebp(page, d));
    await runRecipe('PDF — estructura vectorial', (d) => recipePdf(page, d));
    await runRecipe('SVG animado — well-formed y reproducción', (d) => recipeAnimatedSvg(page, d));
    await runRecipe('Referencias — OFF/ON', (d) => recipeReferences(page, d));
    await runRecipe('Errores — mensaje sin descarga', (d) => recipeErrors(page, d));
    await runRecipe('Regresión — botón header e ids', (d) => recipeRegression(page, d));
    await runRecipe('Auditorías — consola y red', (d) => recipeAudits(page, d));

    // Informe en orden canónico.
    const byName = new Map(results.map((r) => [r.name, r]));
    const lines: string[] = [];
    lines.push('');
    lines.push('============================================================');
    lines.push(' FASE 5 · T6 — Informe de validación en navegador (Chromium)');
    lines.push(` Base: ${BASE_URL} · evidencia: ${OUT_DIR}/`);
    lines.push('============================================================');
    for (const name of CANONICAL_ORDER) {
      const r = byName.get(name);
      if (!r) continue;
      lines.push(`${r.pass ? '[PASS]' : '[FAIL]'} ${name}`);
      for (const d of r.details) lines.push(`        · ${d}`);
    }
    const failed = results.filter((r) => !r.pass).length;
    lines.push('------------------------------------------------------------');
    lines.push(
      `RESULTADO: ${results.length - failed}/${results.length} recetas PASS · ${failed} FAIL`,
    );
    lines.push(
      `Auditorías: consola=${consoleErrors.length} errores (favicon404=${favicon404}) · ` +
        `HTTP=${httpRequests.length} (100% localhost:5174) · WS=${wsUrls.length}`,
    );
    lines.push('');
    for (const line of lines) console.log(line);
    writeFileSync(join(OUT_DIR, 'report.md'), `${lines.join('\n')}\n`, 'utf8');

    process.exitCode = failed > 0 ? 1 : 0;
  } finally {
    clearTimeout(watchdog);
    await browser?.close();
  }
}

main().catch((err: unknown) => {
  console.error('ERROR FATAL:', err instanceof Error ? (err.stack ?? err.message) : err);
  process.exitCode = 1;
});
