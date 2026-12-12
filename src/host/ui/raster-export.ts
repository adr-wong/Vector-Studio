/**
 * host/ui/raster-export.ts — raster export (PNG / WebP / JPEG), Phase 5 T2.
 *
 * Environment split, because jsdom has no canvas 2d context:
 *
 * - **Pure / injectable** (unit-tested): dimension resolution (scale 1x–4x vs
 *   explicit W×H with aspect lock), the ≥16384 canvas guard, the WebP feature
 *   probe (injectable), JPEG background validation, SVG data-URL building and
 *   the JPEG flatten decision.
 * - **Browser-only, isolated in two thin functions**: `renderSvgToCanvas`
 *   (`Image` + `decode()`) and `canvasToBlob` (quality clamp + null-blob
 *   handling). Real encoding is covered by the Playwright suite (T6).
 *
 * Every failure throws/rejects with {@link RasterExportError} carrying a typed
 * `code`, so T4/T5 can show the message in `vs-export-error` and never launch
 * a download of a broken file.
 *
 * Strict TypeScript. No `any`.
 */

/** Error codes for every raster-export failure row (work breakdown § Error matrix). */
export type RasterExportErrorCode =
  | 'invalid-dimension'
  | 'canvas-too-large'
  | 'webp-unsupported'
  | 'invalid-jpeg-background'
  | 'decode-failed'
  | 'blob-unavailable';

/** Typed error thrown (or rejected) by every raster-export guard and encoder. */
export class RasterExportError extends Error {
  readonly code: RasterExportErrorCode;

  constructor(code: RasterExportErrorCode, message: string) {
    super(message);
    this.name = 'RasterExportError';
    this.code = code;
  }
}

/** Discrete scale factors offered by the export dialog (spec 09: 1x–4x). */
export type RasterScale = 1 | 2 | 3 | 4;

/**
 * Canvas dimension limit: any requested side ≥ this value is rejected
 * (browser canvas cap; see work breakdown § Raster pipeline — Guards).
 */
export const CANVAS_MAX_DIMENSION = 16384;

export interface RasterDimensionInput {
  /** Document width in px (the serializer's coordinate space). */
  readonly docWidth: number;
  /** Document height in px. */
  readonly docHeight: number;
  /** Scale factor when no explicit size is given (default `1`). */
  readonly scale?: RasterScale;
  /** Explicit output width; overrides the scaled width. */
  readonly width?: number | null;
  /** Explicit output height; overrides the scaled height. */
  readonly height?: number | null;
  /**
   * Aspect lock: the edited axis drives the other one from the document's
   * aspect ratio (`height = width · docH/docW`, and vice versa). When both
   * are explicit, the width wins.
   */
  readonly aspectLock?: boolean;
}

export interface RasterDimensions {
  width: number;
  height: number;
  /** `'explicit'` when any explicit input took part, else `'scale'`. */
  source: 'scale' | 'explicit';
}

/**
 * Resolve the exact output pixel dimensions of a raster export (pure).
 *
 * Order: aspect-locked explicit axis → other explicit axes override their
 * scaled counterpart → scale matrix 1x–4x. The result must be finite and
 * positive (`invalid-dimension`) and fit the browser canvas
 * (`canvas-too-large`); both failures throw {@link RasterExportError}.
 */
export function resolveRasterDimensions(input: RasterDimensionInput): RasterDimensions {
  const { docWidth, docHeight } = input;
  const scale = input.scale ?? 1;
  const explicitWidth = input.width ?? null;
  const explicitHeight = input.height ?? null;
  const aspectLock = input.aspectLock ?? false;

  let width: number;
  let height: number;

  if (aspectLock && explicitWidth !== null) {
    // Edited width drives the height: h = w · (docH / docW).
    width = explicitWidth;
    height = (explicitWidth * docHeight) / docWidth;
  } else if (aspectLock && explicitHeight !== null) {
    // Edited height drives the width: w = h · (docW / docH).
    height = explicitHeight;
    width = (explicitHeight * docWidth) / docHeight;
  } else {
    width = explicitWidth ?? scale * docWidth;
    height = explicitHeight ?? scale * docHeight;
  }

  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new RasterExportError(
      'invalid-dimension',
      `Dimensiones de exportación inválidas: ${width}×${height}. ` +
        'Deben ser números finitos mayores que 0.',
    );
  }

  assertCanvasSize(width, height);

  return {
    width,
    height,
    source: explicitWidth !== null || explicitHeight !== null ? 'explicit' : 'scale',
  };
}

/**
 * Canvas-size guard: any side ≥ {@link CANVAS_MAX_DIMENSION} throws
 * `canvas-too-large`. Size-only check (positivity/finite is validated by
 * {@link resolveRasterDimensions}).
 */
export function assertCanvasSize(width: number, height: number): void {
  if (width >= CANVAS_MAX_DIMENSION || height >= CANVAS_MAX_DIMENSION) {
    throw new RasterExportError(
      'canvas-too-large',
      `Las dimensiones de salida ${width}×${height} superan el límite del lienzo del navegador ` +
        `(máx. ${CANVAS_MAX_DIMENSION - 1} px por lado).`,
    );
  }
}

/** Injectable feature probe: returns whether `image/webp` encoding works. */
export type WebPProbe = () => boolean;

/**
 * Feature-detect WebP encoding. The default probe renders a 1×1 canvas with
 * `toDataURL('image/webp')`; tests (and unsupported-browser simulations)
 * inject their own probe instead.
 */
export function supportsWebP(probe: WebPProbe = defaultWebPProbe): boolean {
  return probe();
}

/** Throw `webp-unsupported` unless the browser encodes WebP (no download). */
export function assertWebP(probe?: WebPProbe): void {
  if (!supportsWebP(probe)) {
    throw new RasterExportError(
      'webp-unsupported',
      'Este navegador no soporta el formato WebP; elige PNG o JPEG.',
    );
  }
}

function defaultWebPProbe(): boolean {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const dataUrl = canvas.toDataURL('image/webp');
    return typeof dataUrl === 'string' && dataUrl.startsWith('data:image/webp');
  } catch {
    return false;
  }
}

/**
 * Validate the configurable JPEG background color: non-empty (trimmed) is
 * valid; empty/whitespace throws `invalid-jpeg-background`. Returns the
 * trimmed color.
 */
export function validateJpegBackground(color: string): string {
  const trimmed = color.trim();
  if (trimmed === '') {
    throw new RasterExportError(
      'invalid-jpeg-background',
      'El color de fondo de JPEG no puede estar vacío.',
    );
  }
  return trimmed;
}

/**
 * Build the SVG data URL consumed by `Image.decode()`:
 * `data:image/svg+xml;charset=utf-8,` + `encodeURIComponent(svg)`.
 */
export function buildSvgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * JPEG has no alpha channel: the canvas must be flattened with the
 * configured background color before drawing (spec 09). PNG/WebP keep alpha.
 */
export function shouldFlattenBackground(mimeType: string): boolean {
  return mimeType === 'image/jpeg';
}

/**
 * Decode an SVG data URL and draw it at the exact requested size (browser
 * only). A decode failure — including a missing `decode()` implementation —
 * throws `decode-failed`; the caller must not download anything afterwards.
 */
export async function renderSvgToCanvas(
  svgUrl: string,
  width: number,
  height: number,
  ctx: CanvasRenderingContext2D,
): Promise<void> {
  const image = new Image();
  image.src = svgUrl;
  try {
    await image.decode();
  } catch {
    throw new RasterExportError(
      'decode-failed',
      'No se pudo decodificar el SVG para convertirlo en imagen.',
    );
  }
  ctx.drawImage(image, 0, 0, width, height);
}

/** Minimal structural view of a canvas so tests can pass a plain fake. */
export interface CanvasBlobTarget {
  toBlob(callback: (blob: Blob | null) => void, type?: string, quality?: number): void;
}

/**
 * Encode the canvas via `toBlob` (browser only), returning a promise.
 *
 * `quality` is clamped to 0–1 before being propagated; a `null` blob rejects
 * with `blob-unavailable` so the caller never launches a broken download.
 */
export function canvasToBlob(
  canvas: CanvasBlobTarget,
  mimeType: string,
  quality: number,
): Promise<Blob> {
  const clamped = Math.min(1, Math.max(0, quality));
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob === null) {
          reject(
            new RasterExportError(
              'blob-unavailable',
              'No se pudo generar el archivo: el navegador devolvió un blob vacío.',
            ),
          );
          return;
        }
        resolve(blob);
      },
      mimeType,
      clamped,
    );
  });
}
