/**
 * Export group tests (contract §6.6, spec 09): all five formats through MCP.
 *
 * SVG output is byte-compared with the host serializer (the same call the UI's
 * download makes); raster/PDF payloads are checked by magic bytes and the
 * exact dimensions `resolveRasterDimensions` prescribes.
 *
 * Strict TypeScript. No `any`.
 */

import { describe, expect, it } from 'vitest';

import { serializeDocumentToSvg } from '../../host/ui/export.js';
import { serializeDocumentToPdf } from '../../host/ui/pdf-export.js';
import { MemoryLibraryBackend } from '../../host/persistence/library-storage.js';
import { MemoryStateStore } from '../node-storage.js';
import { VectorStudioSession } from '../session.js';
import { withHarness } from '../test-harness.js';

const REFERENCE_SRC = 'data:image/png;base64,iVBORw0KGgo=';

async function newSession(): Promise<VectorStudioSession> {
  return VectorStudioSession.create({
    persistence: new MemoryStateStore(),
    libraryBackend: new MemoryLibraryBackend(),
  });
}

/** A document with artwork AND a reference image (defaults must exclude it). */
function seed(session: VectorStudioSession): void {
  const graph = session.graph;
  const rect = graph.addElement('rect');
  graph.restyleElement(rect.id, { x: 40, y: 40, width: 300, height: 200, fill: '#2563eb' });
  const text = graph.addElement('text');
  graph.restyleElement(text.id, { x: 60, y: 300, content: 'Export me', 'font-size': 32 });
  graph.addReferenceImage({ src: REFERENCE_SRC, width: 100, height: 80, x: 5, y: 5 });
  session.persist();
}

function base64ToBytes(base64: string): Buffer {
  return Buffer.from(base64, 'base64');
}

describe('vs_export_svg', () => {
  it('default output is byte-identical to the host serializer', async () => {
    const session = await newSession();
    seed(session);
    const expected = serializeDocumentToSvg(session.document, {});

    await withHarness(session, async (harness) => {
      const envelope = await harness.call<{ svg: string; filename: string }>('vs_export_svg');
      expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
      expect(envelope.changed).toBe(false);
      expect(envelope.result?.svg).toBe(expected);
      expect(envelope.result?.filename).toMatch(/\.svg$/);
    });
  });

  it('honours includeReferenceImages / includeAnimations / background', async () => {
    const session = await newSession();
    seed(session);
    session.graph.addAnimation(session.graph.getElementsSortedByZ()[0].id, {
      type: 'opacity',
      from: 1,
      to: 0.2,
      timing: { durationMs: 1000, delayMs: 0, repeat: 'infinite', easing: 'linear' },
    });

    const options = {
      includeReferenceImages: true,
      includeAnimations: false,
      background: '#ff00ff',
    };
    const expected = serializeDocumentToSvg(session.document, options);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call<{ svg: string }>('vs_export_svg', options);
      expect(envelope.result?.svg).toBe(expected);
      expect(envelope.result?.svg).toContain(REFERENCE_SRC);
      expect(envelope.result?.svg).toContain('fill="#ff00ff"');
      expect(envelope.result?.svg).not.toContain('<animate');
    });
  });

  it('excludes reference images by default (spec 09)', async () => {
    const session = await newSession();
    seed(session);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call<{ svg: string }>('vs_export_svg');
      expect(envelope.result?.svg).not.toContain(REFERENCE_SRC);
      expect(envelope.result?.svg).not.toContain('<image');
    });
  });
});

describe('vs_export_raster', () => {
  it('PNG at scale 2 has the exact doubled dimensions and PNG magic', async () => {
    const session = await newSession();
    seed(session);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call<{
        base64: string;
        mimeType: string;
        width: number;
        height: number;
      }>('vs_export_raster', { format: 'png', scale: 2 });
      expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
      expect(envelope.changed).toBe(false);
      expect(envelope.result?.mimeType).toBe('image/png');
      expect(envelope.result?.width).toBe(1600);
      expect(envelope.result?.height).toBe(1200);

      const bytes = base64ToBytes(envelope.result?.base64 ?? '');
      expect(bytes.subarray(0, 8)).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      expect(bytes.readUInt32BE(16)).toBe(1600); // IHDR width
      expect(bytes.readUInt32BE(20)).toBe(1200); // IHDR height
    });
  });

  it('explicit width×height overrides the scale factor', async () => {
    const session = await newSession();
    seed(session);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call<{ base64: string; width: number; height: number }>(
        'vs_export_raster',
        { format: 'png', width: 400, height: 300 },
      );
      expect(envelope.result?.width).toBe(400);
      expect(envelope.result?.height).toBe(300);
      const bytes = base64ToBytes(envelope.result?.base64 ?? '');
      expect(bytes.readUInt32BE(16)).toBe(400);
      expect(bytes.readUInt32BE(20)).toBe(300);
    });
  });

  it('JPEG carries the FFD8 magic and WebP carries RIFF/WEBP', async () => {
    const session = await newSession();
    seed(session);

    await withHarness(session, async (harness) => {
      const jpeg = await harness.call<{ base64: string; mimeType: string }>('vs_export_raster', {
        format: 'jpeg',
        quality: 0.8,
      });
      expect(jpeg.ok, JSON.stringify(jpeg)).toBe(true);
      expect(jpeg.result?.mimeType).toBe('image/jpeg');
      const jpegBytes = base64ToBytes(jpeg.result?.base64 ?? '');
      expect([...jpegBytes.subarray(0, 2)]).toEqual([0xff, 0xd8]);

      const webp = await harness.call<{ base64: string; mimeType: string }>('vs_export_raster', {
        format: 'webp',
        quality: 0.8,
      });
      expect(webp.ok, JSON.stringify(webp)).toBe(true);
      expect(webp.result?.mimeType).toBe('image/webp');
      const webpBytes = base64ToBytes(webp.result?.base64 ?? '');
      expect(webpBytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(webpBytes.subarray(8, 12).toString('ascii')).toBe('WEBP');
    });
  });

  it('rejects a dimension beyond CANVAS_MAX_DIMENSION (invalid_input)', async () => {
    const session = await newSession();
    seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_export_raster', { format: 'png', width: 20000 });
      expect(envelope).toMatchObject({ ok: false, changed: false });
      expect(envelope.error?.code).toBe('invalid_input');
      expect(envelope.error?.message).toMatch(/16384|too large|dimension/i);
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('rejects an invalid JPEG background colour (invalid_input)', async () => {
    const session = await newSession();
    seed(session);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_export_raster', {
        format: 'jpeg',
        jpegBackground: 'not-a-colour',
      });
      expect(envelope).toMatchObject({ ok: false, changed: false });
      expect(envelope.error?.code).toBe('invalid_input');
    });
  });
});

describe('vs_export_pdf', () => {
  it('returns a vector PDF (%PDF magic) matching the host writer', async () => {
    const session = await newSession();
    seed(session);
    const expected = await serializeDocumentToPdf(session.document, {});

    await withHarness(session, async (harness) => {
      const envelope = await harness.call<{ base64: string; mimeType: string; filename: string }>(
        'vs_export_pdf',
      );
      expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
      expect(envelope.changed).toBe(false);
      expect(envelope.result?.mimeType).toBe('application/pdf');
      expect(envelope.result?.filename).toMatch(/\.pdf$/);

      const bytes = base64ToBytes(envelope.result?.base64 ?? '');
      expect(bytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      // Same document, same writer → identical bytes to the host call.
      expect(bytes.equals(Buffer.from(expected))).toBe(true);
      // References excluded by default → no image XObject.
      expect(bytes.toString('latin1')).not.toContain('/Subtype /Image');
    });
  });
});

describe('export tools — discovery', () => {
  it('all three export tools are listed by tools/list', async () => {
    const session = await newSession();
    await withHarness(session, async (harness) => {
      const tools = await harness.listTools();
      expect(tools).toContain('vs_export_svg');
      expect(tools).toContain('vs_export_raster');
      expect(tools).toContain('vs_export_pdf');
    });
  });
});
