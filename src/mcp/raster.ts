/**
 * mcp/raster.ts — Node-side raster pipeline + PDF image decoder (contract §6.6).
 *
 * The browser pipeline (`host/ui/raster-export.ts` + `canvas.toBlob`) has two
 * browser-only stages; in Node they run through dependencies already in the
 * tree:
 *
 * 1. SVG → pixels: `@resvg/resvg-js` rasterizes the SAME SVG the UI draws
 *    (static base state, `background: "none"`) via `fitTo` at the exact output
 *    width, then stretches to the exact requested size when the aspect differs
 *    (the UI does the same with `ctx.drawImage(svg, 0, 0, width, height)`).
 * 2. pixels → file: `sharp` encodes PNG (alpha kept), WebP (`quality`) and
 *    JPEG (`quality`, flattened onto the validated `jpegBackground` — the
 *    `shouldFlattenBackground` decision, mapped exactly like the UI).
 *
 * The host's PURE guards are reused verbatim — `resolveRasterDimensions`
 * (scale 1x–4x vs explicit W×H), `assertCanvasSize` (any side ≥ 16384 px) and
 * `validateJpegBackground` — so every `invalid_input` the UI can raise is
 * raised here too, BEFORE any rendering.
 *
 * `decodeImageViaSharp` implements the host's `PdfImageDecoder` contract so
 * `vs_export_pdf` can embed non-JPEG reference images in Node (the host's
 * `decodeImageViaCanvas` is browser-only; JPEG data URLs never reach the
 * decoder — the PDF writer reads their SOF marker itself).
 *
 * WebP/JPEG: sharp encodes both natively, so the contract's `unsupported`
 * path (the browser's `assertWebP` feature probe) has no Node counterpart and
 * is unreachable from these tools.
 *
 * Failures: guard/validation errors → `ToolError('invalid_input')`, render/
 * encode failures → `ToolError('internal')` — never a half-baked payload.
 *
 * Strict TypeScript. No `any`.
 */

import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';

import { serializeDocumentToSvg } from '../host/ui/export.js';
import type { DecodedImage } from '../host/ui/pdf-export.js';
import {
  RasterExportError,
  assertCanvasSize,
  resolveRasterDimensions,
  shouldFlattenBackground,
  validateJpegBackground,
  type RasterScale,
} from '../host/ui/raster-export.js';
import { errorMessage } from '../shared/errors.js';
import { isCssColor } from '../shared/color.js';
import type { Document } from '../shared/model.js';
import { ToolError } from './response.js';

/** Raster formats the tool offers (contract §6.6). */
export type RasterFormat = 'png' | 'webp' | 'jpeg';

/** Output MIME per format (the UI's `RASTER_MIME`). */
const RASTER_MIME: Readonly<Record<RasterFormat, string>> = {
  png: 'image/png',
  webp: 'image/webp',
  jpeg: 'image/jpeg',
};

/** Contract default quality (0–1), applied when the caller omits it. */
const DEFAULT_QUALITY = 0.92;

export interface RasterExportOptions {
  readonly format: RasterFormat;
  /** Discrete scale 1x–4x when no explicit size is given (host default `1`). */
  readonly scale?: RasterScale;
  /** Explicit output width; overrides the scaled width. */
  readonly width?: number | null;
  /** Explicit output height; overrides the scaled height. */
  readonly height?: number | null;
  /** WebP/JPEG quality, 0–1 (default 0.92; ignored for PNG). */
  readonly quality?: number;
  /** CSS colour the JPEG is flattened onto (default `#ffffff`). */
  readonly jpegBackground?: string;
  /** Embed visible reference images (contract default `false`). */
  readonly includeReferenceImages?: boolean;
}

export interface RasterExportResult {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
  readonly width: number;
  readonly height: number;
}

/** `invalid_input` carrying the document subject (contract §7). */
function invalidInput(message: string): ToolError {
  return new ToolError('invalid_input', message, { subject: { type: 'document' } });
}

/** `internal` carrying the document subject (contract §7). */
function internalError(message: string): ToolError {
  return new ToolError('internal', message, { subject: { type: 'document' } });
}

/**
 * Translate a host/guard failure into the contract's error catalog:
 * the reachable `RasterExportError` codes (`invalid-dimension`,
 * `canvas-too-large`, `invalid-jpeg-background`) are validation failures →
 * `invalid_input`; `webp-unsupported` would be `unsupported` (unreachable in
 * Node); anything else is unexpected → `internal`. A `ToolError` passes
 * through untouched.
 */
function asToolError(err: unknown): ToolError {
  if (err instanceof ToolError) return err;
  if (err instanceof RasterExportError) {
    switch (err.code) {
      case 'invalid-dimension':
      case 'canvas-too-large':
      case 'invalid-jpeg-background':
        return invalidInput(err.message);
      case 'webp-unsupported':
        return new ToolError('unsupported', err.message, { subject: { type: 'document' } });
      default:
        return internalError(err.message);
    }
  }
  return internalError(errorMessage(err));
}

/**
 * Validate the JPEG background BEFORE rendering (host guard + the shared UI
 * colour check — `shared/color.ts`, extracted so the dialog and this pipeline
 * share one implementation).
 */
function resolveJpegBackground(raw: string | undefined): string {
  let background: string;
  try {
    background = validateJpegBackground(raw ?? '#ffffff');
  } catch (err) {
    throw asToolError(err);
  }
  if (!isCssColor(background)) {
    throw invalidInput(
      `Invalid JPEG background color "${background}": use a value like #ffffff or rgb(255, 255, 255).`,
    );
  }
  return background;
}

/**
 * Exact output pixel size (host guard): `resolveRasterDimensions` resolves
 * scale vs explicit W×H and enforces positivity/finiteness + the canvas cap;
 * the result is then truncated to whole pixels (the browser's
 * `canvas.width = size` assignment truncates the same way) and re-checked
 * against the cap (a fractional 16383.5 rounds up past the limit) and against
 * the 1 px floor. Every failure → `invalid_input`, before any rendering.
 */
function resolveOutputSize(
  doc: Document,
  options: RasterExportOptions,
): { width: number; height: number } {
  try {
    const size = resolveRasterDimensions({
      docWidth: doc.width,
      docHeight: doc.height,
      scale: options.scale,
      width: options.width ?? null,
      height: options.height ?? null,
    });
    const width = Math.trunc(size.width);
    const height = Math.trunc(size.height);
    if (width < 1 || height < 1) {
      throw invalidInput(
        `Output size ${size.width}×${size.height} px is too small: each side must be at least 1 px.`,
      );
    }
    assertCanvasSize(width, height);
    return { width, height };
  } catch (err) {
    throw asToolError(err);
  }
}

/**
 * Contract quality is a 0–1 fraction (default 0.92); sharp's encoder takes an
 * integer 1–100 (its own default is 80). Mapping:
 * `sharpQuality = clamp(Math.round(quality * 100), 1, 100)` — 0.92 → 92,
 * 0 → 1, 1 → 100. The browser passes the same 0–1 fraction to `canvas.toBlob`,
 * which accepts it as-is; only sharp needs the scale change.
 */
function toSharpQuality(quality: number): number {
  return Math.min(100, Math.max(1, Math.round(quality * 100)));
}

/**
 * Serialize the document (static base state, no background rect), rasterize
 * it at the exact resolved dimensions and encode it with sharp.
 *
 * Guards run first (dimensions, canvas cap, JPEG background, quality), so an
 * invalid request never reaches the renderer; a render/encode failure throws
 * `internal` rather than returning partial bytes.
 */
export async function exportRaster(
  doc: Document,
  options: RasterExportOptions,
): Promise<RasterExportResult> {
  const { format } = options;
  const mimeType = RASTER_MIME[format];

  // --- Guards (BEFORE rendering) ---------------------------------------
  const jpegBackground = shouldFlattenBackground(mimeType)
    ? resolveJpegBackground(options.jpegBackground)
    : '#ffffff';
  const { width, height } = resolveOutputSize(doc, options);

  const quality = options.quality ?? DEFAULT_QUALITY;
  if (!Number.isFinite(quality) || quality < 0 || quality > 1) {
    throw invalidInput(`quality must be a number between 0 and 1 (got ${String(quality)}).`);
  }

  // --- Serialize (same options the UI's raster path uses) ---------------
  const svg = serializeDocumentToSvg(doc, {
    includeReferenceImages: options.includeReferenceImages ?? false,
    includeAnimations: false,
    background: 'none',
  });

  // --- Rasterize: SVG → PNG at the exact output width -------------------
  let raster: Buffer;
  let renderedWidth: number;
  let renderedHeight: number;
  try {
    const image = new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render();
    renderedWidth = image.width;
    renderedHeight = image.height;
    raster = image.asPng();
  } catch (err) {
    throw internalError(`SVG rasterization failed: ${errorMessage(err)}`);
  }

  // --- Encode: PNG (alpha) / WebP / JPEG (flattened) --------------------
  try {
    let pipeline = sharp(raster);
    // `fitTo` preserves the SVG's aspect ratio; stretch to the exact
    // requested size when it differs (the browser canvas stretches too).
    if (renderedWidth !== width || renderedHeight !== height) {
      pipeline = pipeline.resize(width, height, { fit: 'fill' });
    }
    if (shouldFlattenBackground(mimeType)) {
      pipeline = pipeline.flatten({ background: jpegBackground });
    }
    if (format === 'png') {
      pipeline = pipeline.png();
    } else if (format === 'webp') {
      pipeline = pipeline.webp({ quality: toSharpQuality(quality) });
    } else {
      pipeline = pipeline.jpeg({ quality: toSharpQuality(quality) });
    }
    const bytes = await pipeline.toBuffer();
    return { bytes, mimeType, width, height };
  } catch (err) {
    throw internalError(`Raster encoding failed (${format}): ${errorMessage(err)}`);
  }
}

/* ------------------------------------------------------------------ */
/* PDF image decoder (PdfImageDecoder contract)                        */
/* ------------------------------------------------------------------ */

/** Extract the payload bytes of a `data:` URL (base64 or percent-encoded). */
function parseDataUrlBytes(src: string): Buffer {
  if (!src.startsWith('data:')) {
    throw invalidInput('Reference image src must be a data: URL.');
  }
  const comma = src.indexOf(',');
  if (comma < 0) {
    throw invalidInput('Reference image data URL is malformed (no payload separator).');
  }
  const header = src.slice(5, comma);
  const payload = src.slice(comma + 1);
  if (header.endsWith(';base64')) {
    return Buffer.from(payload, 'base64');
  }
  try {
    // Percent-encoded payload: one char code per byte → latin1 round-trip.
    return Buffer.from(decodeURIComponent(payload), 'latin1');
  } catch {
    throw invalidInput('Reference image data URL has an invalid percent-encoded payload.');
  }
}

/**
 * Decode any `data:` image URL to raw RGB(+alpha) with sharp — the Node twin
 * of the host's browser-only `decodeImageViaCanvas`, implementing the
 * `PdfImageDecoder` contract from `host/ui/pdf-export.ts`.
 *
 * The raw pipeline always carries alpha (`ensureAlpha`), so channels arrive as
 * 1/2 (greyscale) or 3/4 (colour); they are expanded to RGB + per-pixel alpha,
 * and `alpha` is returned only when some pixel is actually translucent — the
 * same `hasAlpha` rule as the canvas decoder (opaque images embed no SMask).
 *
 * A malformed or undecodable payload is bad input → `invalid_input`.
 */
export async function decodeImageViaSharp(dataUrl: string): Promise<DecodedImage> {
  const bytes = parseDataUrlBytes(dataUrl);

  let raw: { data: Uint8Array; info: { width: number; height: number; channels: number } };
  try {
    raw = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  } catch (err) {
    throw invalidInput(`Reference image could not be decoded: ${errorMessage(err)}`);
  }

  const { data, info } = raw;
  const { width, height, channels } = info;
  if (width <= 0 || height <= 0) {
    throw invalidInput('Reference image decoded to an empty raster.');
  }

  const pixels = width * height;
  const rgb = new Uint8Array(pixels * 3);
  const alpha = new Uint8Array(pixels);
  let hasAlpha = false;
  for (let i = 0; i < pixels; i += 1) {
    const base = i * channels;
    let r: number;
    let g: number;
    let b: number;
    let a = 255;
    if (channels <= 2) {
      r = data[base];
      g = r;
      b = r;
      if (channels === 2) a = data[base + 1];
    } else {
      r = data[base];
      g = data[base + 1];
      b = data[base + 2];
      if (channels === 4) a = data[base + 3];
    }
    rgb[i * 3] = r;
    rgb[i * 3 + 1] = g;
    rgb[i * 3 + 2] = b;
    alpha[i] = a;
    if (a !== 255) hasAlpha = true;
  }
  return { width, height, rgb, alpha: hasAlpha ? alpha : undefined };
}
