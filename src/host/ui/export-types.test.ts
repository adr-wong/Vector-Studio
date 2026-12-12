/**
 * src/host/ui/export-types.test.ts — Phase 5 type contracts (compile-time).
 *
 * Locks the public type surface of the five-format export API (T1–T4):
 * `RasterScale`, `RasterExportErrorCode` (+ `RasterExportError['code']`),
 * `ExportFormat`, the serializer signatures and options of
 * `serializeDocumentToSvg` / `serializeDocumentToPdf` (incl. the
 * `imageDecoder` contract: `PdfImageDecoder` → `DecodedImage`), the
 * `resolveRasterDimensions` input/output pair, and the `Error` nature of
 * `RasterExportError`.
 *
 * `expectTypeOf` assertions are checked by the TypeScript compiler and are
 * no-ops at runtime. **Caveat:** the project `tsconfig.json` excludes every
 * test file (`*.test.ts`) under `src/` from `tsc --noEmit`, so this file is
 * NOT covered by `npm run typecheck`. Verify the contracts explicitly with a
 * run that includes it (strict flags mirror the repo tsconfig):
 *
 * ```sh
 * npx tsc --noEmit --strict --target ES2022 --module ESNext \
 *   --moduleResolution bundler --lib ES2022,DOM,DOM.Iterable \
 *   --noUnusedLocals --noUnusedParameters --noImplicitReturns \
 *   --noFallthroughCasesInSwitch src/host/ui/export-types.test.ts
 * ```
 *
 * Strict TypeScript. No `any`.
 */

import { describe, expect, expectTypeOf, it } from 'vitest';
import type { Document } from '../../shared/model.js';
import { serializeDocumentToSvg } from './export.js';
import { serializeDocumentToPdf } from './pdf-export.js';
import type { DecodedImage, PdfExportOptions, PdfImageDecoder } from './pdf-export.js';
import { RasterExportError, resolveRasterDimensions } from './raster-export.js';
import type {
  RasterDimensionInput,
  RasterDimensions,
  RasterExportErrorCode,
  RasterScale,
} from './raster-export.js';
import type { ExportFormat } from './panels/export-dialog.js';

/** Effective options object of `serializeDocumentToSvg` (defaulted parameter). */
type SvgExportOptions = NonNullable<Parameters<typeof serializeDocumentToSvg>[1]>;

describe('contratos de tipos Fase 5 — raster', () => {
  it('RasterScale es exactamente 1 | 2 | 3 | 4', () => {
    expectTypeOf<RasterScale>().toEqualTypeOf<1 | 2 | 3 | 4>();
  });

  it('RasterExportErrorCode es exactamente el union de 6 códigos', () => {
    expectTypeOf<RasterExportErrorCode>().toEqualTypeOf<
      | 'invalid-dimension'
      | 'canvas-too-large'
      | 'webp-unsupported'
      | 'invalid-jpeg-background'
      | 'decode-failed'
      | 'blob-unavailable'
    >();
    expectTypeOf<RasterExportError['code']>().toEqualTypeOf<RasterExportErrorCode>();
  });

  it('RasterExportError es un Error a nivel de tipo y en runtime', () => {
    expectTypeOf<RasterExportError>().toMatchTypeOf<Error>();
    const error = new RasterExportError('blob-unavailable', 'sin archivo');
    expectTypeOf(error).toMatchTypeOf<Error>();
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('RasterExportError');
  });

  it('resolveRasterDimensions: RasterDimensionInput → RasterDimensions', () => {
    expectTypeOf(resolveRasterDimensions).parameter(0).toEqualTypeOf<RasterDimensionInput>();
    expectTypeOf(resolveRasterDimensions).returns.toEqualTypeOf<RasterDimensions>();
    expectTypeOf<RasterDimensions['source']>().toEqualTypeOf<'scale' | 'explicit'>();
  });
});

describe('contratos de tipos Fase 5 — formatos', () => {
  it("ExportFormat es exactamente 'svg' | 'png' | 'webp' | 'jpeg' | 'pdf'", () => {
    expectTypeOf<ExportFormat>().toEqualTypeOf<'svg' | 'png' | 'webp' | 'jpeg' | 'pdf'>();
  });
});

describe('contratos de tipos Fase 5 — serializadores', () => {
  it('serializeDocumentToPdf retorna Promise<Uint8Array> con options tipados', () => {
    expectTypeOf(serializeDocumentToPdf).returns.toEqualTypeOf<Promise<Uint8Array>>();
    expectTypeOf(serializeDocumentToPdf).parameter(0).toEqualTypeOf<Document>();
    expectTypeOf(serializeDocumentToPdf).parameter(1).toEqualTypeOf<PdfExportOptions | undefined>();
  });

  it("serializeDocumentToPdf options acepta includeReferenceImages? y background?: string | 'none'", () => {
    expectTypeOf<PdfExportOptions['includeReferenceImages']>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<PdfExportOptions['background']>().toEqualTypeOf<string | undefined>();
    // The call site accepts the documented option fields:
    expectTypeOf<PdfExportOptions>().toHaveProperty('includeReferenceImages');
    expectTypeOf<PdfExportOptions>().toHaveProperty('background');
  });

  it('DecodedImage es {width,height,rgb,alpha?} y PdfImageDecoder lo entrega (decodificable)', () => {
    expectTypeOf<DecodedImage>().toEqualTypeOf<{
      width: number;
      height: number;
      rgb: Uint8Array;
      alpha?: Uint8Array;
    }>();
    expectTypeOf<PdfImageDecoder>().toEqualTypeOf<(dataUrl: string) => Promise<DecodedImage>>();
    expectTypeOf<PdfExportOptions>()
      .toHaveProperty('imageDecoder')
      .toEqualTypeOf<PdfImageDecoder | undefined>();
  });

  it('serializeDocumentToSvg acepta includeAnimations/background/includeReferenceImages opcionales', () => {
    expectTypeOf(serializeDocumentToSvg).parameter(0).toEqualTypeOf<Document>();
    expectTypeOf(serializeDocumentToSvg).parameter(1).toEqualTypeOf<SvgExportOptions | undefined>();
    expectTypeOf<SvgExportOptions>()
      .toHaveProperty('includeAnimations')
      .toEqualTypeOf<boolean | undefined>();
    expectTypeOf<SvgExportOptions>()
      .toHaveProperty('background')
      .toEqualTypeOf<string | undefined>();
    expectTypeOf<SvgExportOptions>()
      .toHaveProperty('includeReferenceImages')
      .toEqualTypeOf<boolean | undefined>();
    expectTypeOf<SvgExportOptions>().toHaveProperty('viewBox').toEqualTypeOf<string | undefined>();
  });
});
