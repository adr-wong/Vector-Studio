/**
 * src/host/ui/pdf-export.test.ts — Hand-rolled vector PDF writer (Phase 5 T3).
 *
 * Structural layer of the "PDF — structural vector proof" recipe
 * (plan/phase-05-verification.md §3) and the spec-09 "Export PDF" row of the
 * function matrix: header/trailer, byte-exact xref offsets, MediaBox = doc
 * size in pt, path→operator mapping (incl. arcs → cubics), ExtGState
 * opacity, Helvetica without embedding, and reference-image XObject
 * presence/absence. Fixtures are built inline (jsdom has no canvas, so the
 * non-JPEG decode path runs through an injected decoder).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { serializeDocumentToPdf } from './pdf-export.js';
import type { DecodedImage } from './pdf-export.js';
import { arcToCenter } from '../../shared/geometry/path-data.js';
import type {
  Document,
  ElementProperties,
  ElementType,
  ReferenceImage,
} from '../../shared/model.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------ */
/* Fixtures & helpers                                                  */
/* ------------------------------------------------------------------ */

type ElementSpec = [ElementType, ElementProperties];

function makeDoc(specs: ElementSpec[], refs: ReferenceImage[] = []): Document {
  return {
    id: 'doc-test',
    width: 400,
    height: 300,
    elements: specs.map(([type, properties], i) => ({
      id: `e${i}`,
      type,
      visible: true,
      locked: false,
      zIndex: i,
      properties,
    })),
    referenceImages: refs,
    metadata: { title: 'PDF Test', created: 0, modified: 0 },
  };
}

function makeRef(src: string, overrides: Partial<ReferenceImage> = {}): ReferenceImage {
  return {
    id: 'ref-1',
    src,
    x: 10,
    y: 20,
    width: 100,
    height: 50,
    opacity: 1,
    visible: true,
    locked: false,
    zIndex: 0,
    ...overrides,
  };
}

/** Minimal JPEG: SOI + SOF0 (giving `width`×`height`) + EOI. */
function jpegDataUrl(width: number, height: number): string {
  const bytes = new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x03,
    0x01,
    0x11,
    0x00,
    0x02,
    0x11,
    0x01,
    0x03,
    0x11,
    0x01,
    0xff,
    0xd9,
  ]);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return `data:image/jpeg;base64,${btoa(binary)}`;
}

/** Bytes → string with 1 char per byte (the writer's latin1 contract). */
function toLatin1(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
  return out;
}

/** The page content stream (the file's first `stream` = object 4). */
function contentStream(s: string): string {
  const marker = 'stream\n';
  const at = s.indexOf(marker);
  if (at < 0) throw new Error('content stream not found');
  const from = at + marker.length;
  const end = s.indexOf('\nendstream', from);
  if (end < 0) throw new Error('endstream not found');
  return s.slice(from, end);
}

interface XrefEntry {
  offset: number;
  free: boolean;
}

/** Parse `startxref` → xref header → entries (each entry's byte offset). */
function parseXref(s: string): { start: number; entries: XrefEntry[] } {
  const at = s.lastIndexOf('startxref');
  if (at < 0) throw new Error('startxref not found');
  const sm = /startxref\s+(\d+)/.exec(s.slice(at));
  if (!sm) throw new Error('startxref value not found');
  const start = Number(sm[1]);
  const hm = /^xref\s+(\d+)\s+(\d+)/.exec(s.slice(start));
  if (!hm) throw new Error('xref header not found');
  const count = Number(hm[2]);
  const tail = s.slice(start + hm[0].length);
  const entryRe = /(\d{10}) (\d{5}) ([nf])/g;
  const entries: XrefEntry[] = [];
  let m: RegExpExecArray | null = entryRe.exec(tail);
  while (m && entries.length < count) {
    entries.push({ offset: Number(m[1]), free: m[3] === 'f' });
    m = entryRe.exec(tail);
  }
  if (entries.length !== count) throw new Error(`expected ${count} xref entries`);
  return { start, entries };
}

/* ------------------------------------------------------------------ */
/* Structure                                                           */
/* ------------------------------------------------------------------ */

describe('serializeDocumentToPdf — file structure', () => {
  it('starts with %PDF- and carries trailer, startxref and %%EOF', async () => {
    const s = toLatin1(await serializeDocumentToPdf(makeDoc([])));
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s).toContain('trailer');
    expect(s).toContain('startxref');
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('every xref entry resolves exactly to "N 0 obj" at its byte offset', async () => {
    const doc = makeDoc([
      ['rect', { x: 1, y: 2, width: 3, height: 4, fill: '#ff0000' }],
      ['text', { x: 5, y: 6, content: 'hi', 'font-size': 12, fill: '#000000' }],
    ]);
    const s = toLatin1(await serializeDocumentToPdf(doc));
    const { start, entries } = parseXref(s);
    expect(s.slice(start, start + 4)).toBe('xref');
    // 5 objetos (Catalog/Pages/Page/Contents/Font) + la entrada libre 0 → 6.
    expect(entries).toHaveLength(6);
    expect(entries[0]).toEqual({ offset: 0, free: true });
    for (let i = 1; i < entries.length; i += 1) {
      const resolved = s.slice(entries[i].offset).startsWith(`${i} 0 obj`);
      expect(resolved).toBe(true);
    }
  });

  it('MediaBox equals the document size in pt (1px = 1pt)', async () => {
    const s = toLatin1(await serializeDocumentToPdf(makeDoc([])));
    expect(s).toContain('/MediaBox [0 0 400 300]');
  });
});

/* ------------------------------------------------------------------ */
/* Units & operator mapping                                            */
/* ------------------------------------------------------------------ */

describe('serializeDocumentToPdf — content stream', () => {
  it('content coordinates are in pt and y is flipped for PDF space', async () => {
    const doc = makeDoc([['rect', { x: 40, y: 50, width: 100, height: 60, fill: '#ff0000' }]]);
    const s = toLatin1(await serializeDocumentToPdf(doc));
    const stream = contentStream(s);
    expect(stream).toContain('1 0 0 -1 0 300 cm');
    expect(stream).toContain('40 50 100 60 re');
    expect(s).toContain('/MediaBox [0 0 400 300]');
  });

  it('maps construction (m/l/c/re) and painting (f/S/B, w, rg/RG) operators', async () => {
    const doc = makeDoc([
      ['rect', { x: 40, y: 50, width: 100, height: 60, fill: '#ff0000' }],
      [
        'rect',
        {
          x: 150,
          y: 50,
          width: 80,
          height: 40,
          fill: 'none',
          stroke: '#0000ff',
          'stroke-width': 3,
        },
      ],
      [
        'rect',
        {
          x: 40,
          y: 130,
          width: 60,
          height: 60,
          fill: '#10b981',
          stroke: '#0f172a',
          'stroke-width': 2,
        },
      ],
      [
        'path',
        {
          d: 'M 200 150 L 260 150 C 260 180 280 180 280 150',
          fill: 'none',
          stroke: '#000000',
          'stroke-width': 1,
        },
      ],
      ['line', { x1: 10, y1: 250, x2: 90, y2: 250, stroke: '#333333', 'stroke-width': 2 }],
      ['polygon', { points: '10,10 50,10 30,40', fill: '#4f46e5' }],
    ]);
    const stream = contentStream(toLatin1(await serializeDocumentToPdf(doc)));
    expect(stream).toMatch(/(^|\s)m(\s|$)/m);
    expect(stream).toMatch(/(^|\s)l(\s|$)/m);
    expect(stream).toMatch(/(^|\s)c(\s|$)/m);
    expect(stream).toMatch(/(^|\s)re(\s|$)/m);
    expect(stream).toMatch(/(^|\s)f(\s|$)/m);
    expect(stream).toMatch(/(^|\s)S(\s|$)/m);
    expect(stream).toMatch(/(^|\s)B(\s|$)/m);
    expect(stream).toMatch(/(^|\s)w(\s|$)/m);
    expect(stream).toMatch(/(^|\s)rg(\s|$)/m);
    expect(stream).toMatch(/(^|\s)RG(\s|$)/m);
  });

  it('converts arc segments (A) into cubic Béziers (c)', async () => {
    const doc = makeDoc([['path', { d: 'M 50 50 A 40 20 0 0 1 130 50 Z', fill: '#4f46e5' }]]);
    const stream = contentStream(toLatin1(await serializeDocumentToPdf(doc)));
    // The path has no explicit C — every `c` comes from the arc conversion.
    expect(stream).toMatch(/(^|\s)c(\s|$)/m);
    expect(stream).toMatch(/(^|\s)h(\s|$)/m);
  });

  it('un arco con rx=0 degrada a una línea recta hasta el endpoint (sin Béziers)', async () => {
    const doc = makeDoc([['path', { d: 'M 50 50 A 0 20 0 0 1 130 50 Z', fill: '#4f46e5' }]]);
    const stream = contentStream(toLatin1(await serializeDocumentToPdf(doc)));
    expect(stream).toContain('130 50 l');
    expect(stream).not.toMatch(/(^|\s)c(\s|$)/m);
    expect(stream).toMatch(/(^|\s)h(\s|$)/m);
  });

  it('un arco con endpoint idéntico se omite: solo moveto + cierre (SVG F.6.5)', async () => {
    const doc = makeDoc([['path', { d: 'M 50 50 A 40 20 0 0 1 50 50 Z', fill: '#4f46e5' }]]);
    const stream = contentStream(toLatin1(await serializeDocumentToPdf(doc)));
    expect(stream).toContain('50 50 m');
    expect(stream).not.toMatch(/(^|\s)c(\s|$)/m); // sin Béziers
    expect(stream).not.toMatch(/(^|\s)l(\s|$)/m); // sin línea degradada
    expect(stream).toMatch(/(^|\s)h(\s|$)/m);
  });

  it('Q se emite como cúbica; T refleja el control cuadrático o cae al punto actual', async () => {
    const doc = makeDoc([
      [
        'path',
        { d: 'M 10 10 Q 20 0 30 10 T 50 10 L 60 20 T 80 20', fill: 'none', stroke: '#000000' },
      ],
    ]);
    const stream = contentStream(toLatin1(await serializeDocumentToPdf(doc)));
    expect(stream).toContain('16.6667 3.3333 23.3333 3.3333 30 10 c'); // Q → cúbica
    expect(stream).toContain('36.6667 16.6667 43.3333 16.6667 50 10 c'); // T: 2·P − Q reflejado
    expect(stream).toContain('60 20 66.6667 20 80 20 c'); // T sin previa: control = punto actual
    expect(stream.match(/(^|\s)c(\s|$)/gm) ?? []).toHaveLength(3);
  });

  it('S refleja el último control cúbico o usa el punto actual sin cúbica previa', async () => {
    const doc = makeDoc([
      [
        'path',
        {
          d: 'M 0 0 C 10 20 20 20 30 0 S 50 -20 60 0 L 70 10 S 80 10 90 10',
          fill: 'none',
          stroke: '#000000',
        },
      ],
    ]);
    const stream = contentStream(toLatin1(await serializeDocumentToPdf(doc)));
    expect(stream).toContain('40 -20 50 -20 60 0 c'); // S: x1 = 2·P − C2 = (40, −20)
    expect(stream).toContain('70 10 80 10 90 10 c'); // S sin cúbica: x1,y1 = punto actual
    expect(stream.match(/(^|\s)c(\s|$)/gm) ?? []).toHaveLength(3); // C + 2×S
  });

  it('emits ExtGState with /ca + /CA and uses gs for opacity < 1', async () => {
    const doc = makeDoc([
      ['rect', { x: 10, y: 10, width: 50, height: 50, fill: '#ff0000', opacity: 0.4 }],
    ]);
    const s = toLatin1(await serializeDocumentToPdf(doc));
    expect(s).toContain('/ExtGState');
    expect(s).toContain('/ca 0.4');
    expect(s).toContain('/CA 0.4');
    expect(contentStream(s)).toMatch(/\/GS\d+ gs/);
  });

  it('wraps a rotated element in q / cm (about its center) / Q', async () => {
    const doc = makeDoc([
      ['rect', { x: 100, y: 100, width: 50, height: 50, fill: '#ff0000', rotation: 45 }],
    ]);
    const stream = contentStream(toLatin1(await serializeDocumentToPdf(doc)));
    // T(125,125)·R(45°)·T(-125,-125): the center (125,125) maps to itself.
    expect(stream).toContain('0.7071 0.7071 -0.7071 0.7071 125 -51.7767 cm');
  });

  it('emits a group translate as q / 1 0 0 1 x y cm / Q', async () => {
    const doc = makeDoc([['group', { x: 30, y: 20, width: 100, height: 60 }]]);
    const stream = contentStream(toLatin1(await serializeDocumentToPdf(doc)));
    expect(stream).toContain('1 0 0 1 30 20 cm');
  });

  it('paints a white background by default; background none omits it', async () => {
    const doc = makeDoc([]);
    const withBg = contentStream(toLatin1(await serializeDocumentToPdf(doc)));
    expect(withBg).toContain('1 1 1 rg');
    expect(withBg).toContain('0 0 400 300 re');

    const withoutBg = contentStream(
      toLatin1(await serializeDocumentToPdf(doc, { background: 'none' })),
    );
    expect(withoutBg).not.toContain('0 0 400 300 re');
    expect(withoutBg).not.toContain('1 1 1 rg');
  });

  it('un elemento invisible no se emite en el content stream', async () => {
    const doc = makeDoc([['rect', { x: 40, y: 50, width: 100, height: 60, fill: '#ff0000' }]]);
    doc.elements[0].visible = false;
    const stream = contentStream(toLatin1(await serializeDocumentToPdf(doc)));
    expect(stream).not.toContain('40 50 100 60 re');
    expect(stream).not.toContain('1 0 0 rg'); // ni su color de relleno
    expect(stream).toContain('1 1 1 rg'); // el fondo de la página sigue
  });

  it('los elementos image no se emiten: solo las referencias generan /Subtype /Image', async () => {
    const doc = makeDoc([
      ['image', { x: 0, y: 0, width: 100, height: 100, src: 'data:image/png;base64,abc' }],
      ['rect', { x: 1, y: 1, width: 5, height: 5, fill: '#000000' }],
    ]);
    const s = toLatin1(await serializeDocumentToPdf(doc, { includeReferenceImages: true }));
    expect(s).not.toContain('/Subtype /Image'); // limitación documentada (checklist C)
    expect(contentStream(s)).toContain('1 1 5 5 re'); // el rect sí se pinta
  });
});

/* ------------------------------------------------------------------ */
/* Text                                                                */
/* ------------------------------------------------------------------ */

describe('serializeDocumentToPdf — text', () => {
  it('emits BT/ET + Helvetica with no font embedding', async () => {
    const doc = makeDoc([
      ['text', { x: 40, y: 80, content: 'Hola (mundo)', 'font-size': 32, fill: '#ff0000' }],
    ]);
    const s = toLatin1(await serializeDocumentToPdf(doc));
    const stream = contentStream(s);
    expect(stream).toContain('BT');
    expect(stream).toContain('ET');
    expect(stream).toContain('/F1 32 Tf');
    expect(stream).toContain('1 0 0 -1 40 80 Tm');
    expect(stream).toContain('(Hola \\(mundo\\)) Tj');
    expect(s).toContain('/BaseFont /Helvetica');
    expect(s).not.toContain('/FontFile');
  });
});

/* ------------------------------------------------------------------ */
/* Reference images                                                    */
/* ------------------------------------------------------------------ */

describe('serializeDocumentToPdf — reference images', () => {
  it('contains zero /Subtype /Image without refs (default OFF)', async () => {
    const noRefs = toLatin1(
      await serializeDocumentToPdf(
        makeDoc([['rect', { x: 1, y: 1, width: 5, height: 5, fill: '#000' }]]),
      ),
    );
    expect(noRefs).not.toContain('/Subtype /Image');

    // Refs present in the document but not opted in → still zero images.
    const withRefs = makeDoc([], [makeRef(jpegDataUrl(48, 32))]);
    const defaultPdf = toLatin1(await serializeDocumentToPdf(withRefs));
    expect(defaultPdf).not.toContain('/Subtype /Image');
  });

  it('embeds a JPEG reference as exactly one DCTDecode image XObject', async () => {
    const doc = makeDoc([], [makeRef(jpegDataUrl(48, 32))]);
    const s = toLatin1(await serializeDocumentToPdf(doc, { includeReferenceImages: true }));
    expect(s.match(/\/Subtype \/Image/g) ?? []).toHaveLength(1);
    expect(s).toContain('/Filter /DCTDecode');
    expect(s).toContain('/Width 48');
    expect(s).toContain('/Height 32');
    const stream = contentStream(s);
    expect(stream).toContain('/Im1 Do');
    expect(stream).toContain('100 0 0 50 10 20 cm');
  });

  it('decodes non-JPEG refs via the injected decoder → FlateDecode + SMask', async () => {
    const doc = makeDoc([], [makeRef('data:image/png;base64,iVBORw0KGgo=')]);
    const s = toLatin1(
      await serializeDocumentToPdf(doc, {
        includeReferenceImages: true,
        imageDecoder: async () => ({
          width: 2,
          height: 2,
          rgb: new Uint8Array(12).fill(10),
          alpha: new Uint8Array([255, 128, 0, 255]),
        }),
      }),
    );
    // Color XObject + alpha SMask XObject.
    expect(s.match(/\/Subtype \/Image/g) ?? []).toHaveLength(2);
    expect(s).toContain('/SMask');
    expect(s).toContain('/DeviceRGB');
    expect(s).toContain('/DeviceGray');
    expect(s).toContain('/Filter /FlateDecode');
  });

  it('sin alfa transparente no hay SMask: una sola imagen XObject', async () => {
    const doc = makeDoc([], [makeRef('data:image/png;base64,iVBORw0KGgo=')]);
    const opaque: DecodedImage = {
      width: 2,
      height: 2,
      rgb: new Uint8Array(12).fill(10),
      alpha: new Uint8Array([255, 255, 255, 255]),
    };
    const withoutAlpha: DecodedImage = { width: 2, height: 2, rgb: new Uint8Array(12).fill(10) };
    for (const image of [opaque, withoutAlpha]) {
      const s = toLatin1(
        await serializeDocumentToPdf(doc, {
          includeReferenceImages: true,
          imageDecoder: async () => image,
        }),
      );
      expect(s.match(/\/Subtype \/Image/g) ?? []).toHaveLength(1);
      expect(s).not.toContain('/SMask');
      expect(s).toContain('/Filter /FlateDecode');
    }
  });

  it('sin CompressionStream el píxel crudo va sin /Filter (fallback de compress)', async () => {
    vi.stubGlobal('CompressionStream', undefined);
    const doc = makeDoc([], [makeRef('data:image/png;base64,iVBORw0KGgo=')]);
    const s = toLatin1(
      await serializeDocumentToPdf(doc, {
        includeReferenceImages: true,
        imageDecoder: async () => ({
          width: 2,
          height: 2,
          rgb: new Uint8Array(12).fill(10),
          alpha: new Uint8Array([255, 128, 0, 255]),
        }),
      }),
    );
    expect(s.match(/\/Subtype \/Image/g) ?? []).toHaveLength(2); // color + SMask
    expect(s).not.toContain('/Filter /FlateDecode'); // sin compresión: bytes crudos
    expect(s).toContain('/DeviceRGB');
    expect(s).toContain('/DeviceGray');
    expect(s).toContain('/SMask');
  });

  it('una referencia invisible se omite y la numeración ImN continúa', async () => {
    const doc = makeDoc(
      [],
      [
        makeRef(jpegDataUrl(48, 32), { visible: false }),
        makeRef(jpegDataUrl(24, 16), { id: 'ref-2' }),
      ],
    );
    const s = toLatin1(await serializeDocumentToPdf(doc, { includeReferenceImages: true }));
    expect(s.match(/\/Subtype \/Image/g) ?? []).toHaveLength(1);
    expect(s).toContain('/Im1 Do'); // la visible ocupa la primera ranura
    expect(s).toContain('/Width 24');
    expect(s).not.toContain('/Width 48');
  });

  it('un JPEG sin marcador SOF legible cae al decoder inyectado (FlateDecode)', async () => {
    const bare = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]); // SOI + EOI, sin SOF
    let binary = '';
    for (const byte of bare) binary += String.fromCharCode(byte);
    const doc = makeDoc([], [makeRef(`data:image/jpeg;base64,${btoa(binary)}`)]);
    const s = toLatin1(
      await serializeDocumentToPdf(doc, {
        includeReferenceImages: true,
        imageDecoder: async () => ({ width: 1, height: 1, rgb: new Uint8Array([1, 2, 3]) }),
      }),
    );
    expect(s).not.toContain('/Filter /DCTDecode');
    expect(s).toContain('/Filter /FlateDecode');
    expect(s).toContain('/Width 1');
  });

  it('un decoder que devuelve un raster vacío lanza un error (sin PDF a medias)', async () => {
    const doc = makeDoc([], [makeRef('data:image/png;base64,iVBORw0KGgo=')]);
    await expect(
      serializeDocumentToPdf(doc, {
        includeReferenceImages: true,
        imageDecoder: async () => ({ width: 0, height: 0, rgb: new Uint8Array(0) }),
      }),
    ).rejects.toThrow('pdf-export: reference image "ref-1" decoded to an empty raster');
  });
});

/* ------------------------------------------------------------------ */
/* arcToCenter (additive export)                                       */
/* ------------------------------------------------------------------ */

describe('arcToCenter — additive export from path-data', () => {
  it('returns the center parameterization of an arc', () => {
    const center = arcToCenter(0, 0, 1, 1, 0, 0, 1, 2, 0);
    expect(center).not.toBeNull();
    expect(center?.cx).toBeCloseTo(1, 6);
    expect(center?.cy).toBeCloseTo(0, 6);
    expect(center?.startAngle).toBeCloseTo(Math.PI, 6);
    expect(center?.endAngle).toBeCloseTo(2 * Math.PI, 6);
    expect(center?.sweep).toBeCloseTo(Math.PI, 6);
  });
});
