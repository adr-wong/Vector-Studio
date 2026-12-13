/**
 * mcp/tools/export.ts — contract §6.6: SVG / raster / PDF export tools.
 *
 * The tools RETURN the payload (SVG source as text; PNG/WebP/JPEG and PDF as
 * base64 + mimeType + suggested filename) instead of triggering a browser
 * download — the agent decides what to do with it (contract §6.6 "Export
 * rules"; `download.ts` stays a host concern).
 *
 * Export rules mirrored from the UI:
 * - reference images are excluded by default (`includeReferenceImages: false`);
 * - raster exports use the static base state (`includeAnimations: false`) with
 *   `background: "none"`; JPEG flattens onto `jpegBackground` (default
 *   `#ffffff`);
 * - `scale` ∈ 1|2|3|4 (default 1) unless explicit `width`/`height` override
 *   it; each side is capped at 16384 px (`CANVAS_MAX_DIMENSION`) → the host's
 *   guards raise `invalid_input` before any rendering;
 * - WebP/JPEG are always encodable in Node (sharp), so no `unsupported` path.
 *
 * Every tool is read-only: the document is serialized, never mutated.
 *
 * Strict TypeScript. No `any`.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { slugify } from '../../host/ui/download.js';
import { serializeDocumentToSvg } from '../../host/ui/export.js';
import { serializeDocumentToPdf } from '../../host/ui/pdf-export.js';
import type { Document } from '../../shared/model.js';
import { decodeImageViaSharp, exportRaster } from '../raster.js';
import { success } from '../response.js';
import type { VectorStudioSession } from '../session.js';
import { READ_ONLY, guard } from './define.js';

/** Suggested file name: slugified document title (fallback `document`) + ext. */
function defaultFilename(doc: Document, extension: string): string {
  return `${slugify(doc.metadata.title, 'document')}.${extension}`;
}

export function registerExportTools(server: McpServer, session: VectorStudioSession): void {
  server.registerTool(
    'vs_export_svg',
    {
      title: 'Export SVG',
      description: `Serialize the document to standalone SVG source (SMIL animations included by default) and return it as text plus a suggested filename.

The payload is returned directly — no browser download is triggered. Defaults: reference images excluded, animations included, white background (#ffffff).

Example: { "includeReferenceImages": false, "background": "none" }`,
      inputSchema: z.strictObject({
        includeReferenceImages: z
          .boolean()
          .optional()
          .describe('Embed visible reference (tracing) images (default false — spec 09).'),
        includeAnimations: z
          .boolean()
          .optional()
          .describe('Emit SMIL <animate…> children (default true; false = static base state).'),
        background: z
          .string()
          .max(200)
          .optional()
          .describe('Background rect fill; "none" omits the rect (default "#ffffff").'),
        filename: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe('Suggested file name, returned as-is (default: slugified title + ".svg").'),
      }),
      annotations: READ_ONLY,
    },
    async (args) =>
      guard(() => {
        const doc = session.document;
        const svg = serializeDocumentToSvg(doc, {
          includeReferenceImages: args.includeReferenceImages ?? false,
          includeAnimations: args.includeAnimations ?? true,
          background: args.background ?? '#ffffff',
        });
        return success({ svg, filename: args.filename ?? defaultFilename(doc, 'svg') });
      }),
  );

  server.registerTool(
    'vs_export_raster',
    {
      title: 'Export raster image',
      description: `Render the document to PNG / WebP / JPEG and return the image as base64 (mimeType, exact pixel size and a suggested filename come with it).

The payload is returned directly — no browser download is triggered. Defaults: reference images excluded, static base state (no animations), transparent background (JPEG flattens onto jpegBackground), scale 1x, quality 0.92.

Size: scale ∈ {1,2,3,4} or explicit width/height (each side capped at 16383 px → invalid_input). WebP and JPEG are always available server-side.

Example: { "format": "png", "scale": 2 }`,
      inputSchema: z.strictObject({
        format: z
          .enum(['png', 'webp', 'jpeg'])
          .describe('Output format: "png" (lossless, alpha), "webp" or "jpeg" (flattened).'),
        scale: z
          .union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)])
          .optional()
          .describe('Scale factor 1x–4x (default 1); ignored when width/height are given.'),
        width: z
          .number()
          .finite()
          .positive()
          .max(100_000)
          .optional()
          .describe('Explicit output width in px (overrides the scaled width).'),
        height: z
          .number()
          .finite()
          .positive()
          .max(100_000)
          .optional()
          .describe('Explicit output height in px (overrides the scaled height).'),
        quality: z
          .number()
          .finite()
          .min(0)
          .max(1)
          .optional()
          .describe('WebP/JPEG quality 0–1 (default 0.92); ignored for PNG.'),
        jpegBackground: z
          .string()
          .max(200)
          .optional()
          .describe('CSS color the JPEG is flattened onto (default "#ffffff").'),
        includeReferenceImages: z
          .boolean()
          .optional()
          .describe('Embed visible reference (tracing) images (default false — spec 09).'),
      }),
      annotations: READ_ONLY,
    },
    async (args) =>
      guard(async () => {
        const doc = session.document;
        const out = await exportRaster(doc, {
          format: args.format,
          scale: args.scale,
          width: args.width ?? null,
          height: args.height ?? null,
          quality: args.quality,
          jpegBackground: args.jpegBackground,
          includeReferenceImages: args.includeReferenceImages ?? false,
        });
        return success({
          base64: Buffer.from(out.bytes).toString('base64'),
          mimeType: out.mimeType,
          width: out.width,
          height: out.height,
          filename: defaultFilename(doc, args.format),
        });
      }),
  );

  server.registerTool(
    'vs_export_pdf',
    {
      title: 'Export PDF',
      description: `Serialize the document to a vector PDF (page = document size, 1 px = 1 pt) and return it as base64 with mimeType "application/pdf".

The payload is returned directly — no browser download is triggered. Defaults: reference images excluded, white page background. Animations are not represented (static base state).`,
      inputSchema: z.strictObject({
        includeReferenceImages: z
          .boolean()
          .optional()
          .describe(
            'Embed visible reference images as PDF image XObjects (default false — spec 09).',
          ),
        background: z
          .string()
          .max(200)
          .optional()
          .describe('Page background fill; "none" omits it (default "#ffffff").'),
      }),
      annotations: READ_ONLY,
    },
    async (args) =>
      guard(async () => {
        const doc = session.document;
        const bytes = await serializeDocumentToPdf(doc, {
          includeReferenceImages: args.includeReferenceImages ?? false,
          background: args.background ?? '#ffffff',
          imageDecoder: decodeImageViaSharp,
        });
        return success({
          base64: Buffer.from(bytes).toString('base64'),
          mimeType: 'application/pdf',
          filename: defaultFilename(doc, 'pdf'),
        });
      }),
  );
}
