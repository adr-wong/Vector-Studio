/**
 * src/host/ui/raster-export.test.ts — Phase 5 T2: raster export pure logic.
 *
 * jsdom has no canvas 2d context, so the browser-only encoders are exercised
 * with injected probes and fakes; everything else is pure.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CANVAS_MAX_DIMENSION,
  RasterExportError,
  assertCanvasSize,
  assertWebP,
  buildSvgDataUrl,
  canvasToBlob,
  renderSvgToCanvas,
  resolveRasterDimensions,
  shouldFlattenBackground,
  supportsWebP,
  validateJpegBackground,
} from './raster-export.js';
import type {
  CanvasBlobTarget,
  RasterDimensionInput,
  RasterExportErrorCode,
} from './raster-export.js';

/** Assert `run` throws a RasterExportError with `code`; pin `message` exactly when given. */
function expectRasterError(
  run: () => unknown,
  code: RasterExportErrorCode,
  message?: string,
): RasterExportError {
  try {
    run();
  } catch (err) {
    expect(err).toBeInstanceOf(RasterExportError);
    const error = err as RasterExportError;
    expect(error.code).toBe(code);
    if (message === undefined) {
      expect(error.message).not.toBe('');
    } else {
      expect(error.message).toBe(message);
    }
    return error;
  }
  throw new Error(`esperaba RasterExportError(${code}) pero no se lanzó nada`);
}

/** Async twin of {@link expectRasterError}. */
async function expectRasterErrorAsync(
  run: () => Promise<unknown>,
  code: RasterExportErrorCode,
  message?: string,
): Promise<RasterExportError> {
  try {
    await run();
  } catch (err) {
    expect(err).toBeInstanceOf(RasterExportError);
    const error = err as RasterExportError;
    expect(error.code).toBe(code);
    if (message === undefined) {
      expect(error.message).not.toBe('');
    } else {
      expect(error.message).toBe(message);
    }
    return error;
  }
  throw new Error(`esperaba RasterExportError(${code}) pero no se rechazó nada`);
}

describe('resolveRasterDimensions', () => {
  const doc = { docWidth: 200, docHeight: 150 };

  it('usa escala 1x por defecto', () => {
    expect(resolveRasterDimensions(doc)).toEqual({ width: 200, height: 150, source: 'scale' });
  });

  it.each([1, 2, 3, 4] as const)('aplica la matriz de escala %ix', (scale) => {
    const size = resolveRasterDimensions({ ...doc, scale });
    expect(size.width).toBe(scale * 200);
    expect(size.height).toBe(scale * 150);
    expect(size.source).toBe('scale');
  });

  it('el tamaño explícito sobreescribe la escala', () => {
    const size = resolveRasterDimensions({ ...doc, scale: 4, width: 800, height: 600 });
    expect(size).toEqual({ width: 800, height: 600, source: 'explicit' });
  });

  it('sin aspect lock, cada eje explícito sobreescribe solo su escala', () => {
    expect(resolveRasterDimensions({ ...doc, scale: 2, width: 800 })).toEqual({
      width: 800,
      height: 300,
      source: 'explicit',
    });
    expect(resolveRasterDimensions({ ...doc, scale: 2, height: 777 })).toEqual({
      width: 400,
      height: 777,
      source: 'explicit',
    });
  });

  it('con aspect lock, el alto explícito se deriva del ancho × ratio del documento', () => {
    const size = resolveRasterDimensions({ ...doc, scale: 4, width: 800, aspectLock: true });
    expect(size).toEqual({ width: 800, height: 600, source: 'explicit' }); // 800 · 150/200
  });

  it('con aspect lock, el ancho explícito se deriva del alto × ratio inverso', () => {
    const size = resolveRasterDimensions({ ...doc, scale: 4, height: 600, aspectLock: true });
    expect(size).toEqual({ width: 800, height: 600, source: 'explicit' }); // 600 · 200/150
  });

  it('con aspect lock y ambos ejes explícitos, manda el ancho', () => {
    const size = resolveRasterDimensions({ ...doc, width: 800, height: 123, aspectLock: true });
    expect(size).toEqual({ width: 800, height: 600, source: 'explicit' });
  });

  it('con aspect lock sin tamaño explícito, usa la escala', () => {
    const size = resolveRasterDimensions({ ...doc, scale: 2, aspectLock: true });
    expect(size).toEqual({ width: 400, height: 300, source: 'scale' });
  });

  /** [label, input patch, expected width, expected height] of the invalid result. */
  const invalidCases: Array<[string, Partial<RasterDimensionInput>, number, number]> = [
    ['ancho 0', { width: 0 }, 0, 150],
    ['alto 0', { height: 0 }, 200, 0],
    ['ancho negativo', { width: -100 }, -100, 150],
    ['alto negativo', { height: -50 }, 200, -50],
    ['ancho NaN', { width: Number.NaN }, Number.NaN, 150],
    ['alto Infinity', { height: Number.POSITIVE_INFINITY }, 200, Number.POSITIVE_INFINITY],
    ['ancho -Infinity', { width: Number.NEGATIVE_INFINITY }, Number.NEGATIVE_INFINITY, 150],
  ];

  it.each(invalidCases)(
    'rechaza %s con invalid-dimension y el mensaje exacto con sus dimensiones',
    (_label, partial, width, height) => {
      expectRasterError(
        () => resolveRasterDimensions({ ...doc, ...partial }),
        'invalid-dimension',
        `Dimensiones de exportación inválidas: ${width}×${height}. ` +
          'Deben ser números finitos mayores que 0.',
      );
    },
  );

  it('rechaza dimensiones derivadas de un documento inválido', () => {
    expectRasterError(
      () => resolveRasterDimensions({ docWidth: 0, docHeight: 100 }),
      'invalid-dimension',
      'Dimensiones de exportación inválidas: 0×100. Deben ser números finitos mayores que 0.',
    );
  });

  it('acepta 16383 px por lado (límite permitido)', () => {
    const size = resolveRasterDimensions({ ...doc, width: 16383, height: 16383 });
    expect(size.width).toBe(16383);
    expect(size.height).toBe(16383);
  });

  /** [label, input patch, expected width, expected height] of the too-large result. */
  const tooLargeCases: Array<[string, Partial<RasterDimensionInput>, number, number]> = [
    ['ancho 16384', { width: 16384 }, 16384, 150],
    ['alto 16384', { height: 16384 }, 200, 16384],
    ['20000×20000', { width: 20000, height: 20000 }, 20000, 20000],
  ];

  it.each(tooLargeCases)(
    'rechaza %s con canvas-too-large y el mensaje exacto con sus dimensiones',
    (_label, partial, width, height) => {
      expectRasterError(
        () => resolveRasterDimensions({ ...doc, ...partial }),
        'canvas-too-large',
        `Las dimensiones de salida ${width}×${height} superan el límite del lienzo del navegador ` +
          '(máx. 16383 px por lado).',
      );
    },
  );

  it('aplica el guard también en el camino por escala', () => {
    expectRasterError(
      () => resolveRasterDimensions({ docWidth: 8192, docHeight: 8192, scale: 2 }),
      'canvas-too-large',
      'Las dimensiones de salida 16384×16384 superan el límite del lienzo del navegador ' +
        '(máx. 16383 px por lado).',
    );
  });
});

describe('assertCanvasSize', () => {
  it('permite 16383 y rechaza cualquier lado ≥ 16384', () => {
    expect(() => assertCanvasSize(16383, 16383)).not.toThrow();
    expect(() => assertCanvasSize(100, 16383)).not.toThrow();
    expectRasterError(() => assertCanvasSize(CANVAS_MAX_DIMENSION, 10), 'canvas-too-large');
    expectRasterError(() => assertCanvasSize(10, CANVAS_MAX_DIMENSION), 'canvas-too-large');
  });

  it('el mensaje tipado es exacto: dimensiones pedidas + límite 16383', () => {
    expectRasterError(
      () => assertCanvasSize(16384, 10),
      'canvas-too-large',
      'Las dimensiones de salida 16384×10 superan el límite del lienzo del navegador ' +
        '(máx. 16383 px por lado).',
    );
  });
});

describe('supportsWebP / assertWebP', () => {
  it('devuelve true con una sonda inyectada soportada', () => {
    expect(supportsWebP(() => true)).toBe(true);
  });

  it('devuelve false con una sonda inyectada no soportada', () => {
    expect(supportsWebP(() => false)).toBe(false);
  });

  /**
   * Run `run` with `document.createElement('canvas')` faked so the default
   * probe's `toDataURL` is controlled — jsdom's real one logs "Not
   * implemented" noise instead of behaving like a browser.
   */
  function withCanvasToDataURL(toDataURL: () => unknown, run: () => boolean): boolean {
    const original = document.createElement;
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'canvas') {
        return { width: 0, height: 0, toDataURL };
      }
      return original.call(document, tag);
    }) as unknown as typeof document.createElement);
    try {
      return run();
    } finally {
      spy.mockRestore();
    }
  }

  it('la sonda por defecto reconoce un data URL image/webp', () => {
    const supported = withCanvasToDataURL(
      () => 'data:image/webp;base64,00',
      () => supportsWebP(),
    );
    expect(supported).toBe(true);
  });

  it('la sonda por defecto devuelve false si toDataURL lanza', () => {
    const supported = withCanvasToDataURL(
      () => {
        throw new Error('not implemented');
      },
      () => supportsWebP(),
    );
    expect(supported).toBe(false);
  });

  it('la sonda por defecto devuelve false si toDataURL no devuelve string (jsdom)', () => {
    const supported = withCanvasToDataURL(
      () => undefined,
      () => supportsWebP(),
    );
    expect(supported).toBe(false);
  });

  it('assertWebP no lanza cuando el navegador soporta WebP', () => {
    expect(() => assertWebP(() => true)).not.toThrow();
  });

  it('assertWebP lanza webp-unsupported cuando no hay soporte', () => {
    expectRasterError(
      () => assertWebP(() => false),
      'webp-unsupported',
      'Este navegador no soporta el formato WebP; elige PNG o JPEG.',
    );
  });

  it('assertWebP sin sonda usa la por defecto: si toDataURL lanza → webp-unsupported', () => {
    expectRasterError(
      () =>
        withCanvasToDataURL(
          () => {
            throw new Error('not implemented');
          },
          () => {
            assertWebP();
            return true;
          },
        ),
      'webp-unsupported',
      'Este navegador no soporta el formato WebP; elige PNG o JPEG.',
    );
  });
});

describe('validateJpegBackground', () => {
  it('acepta un color no vacío y lo devuelve recortado', () => {
    expect(validateJpegBackground('#ff0000')).toBe('#ff0000');
    expect(validateJpegBackground('  #fff  ')).toBe('#fff');
    expect(validateJpegBackground('red')).toBe('red');
  });

  it('rechaza vacío o solo espacios con invalid-jpeg-background y mensaje exacto', () => {
    const message = 'El color de fondo de JPEG no puede estar vacío.';
    expectRasterError(() => validateJpegBackground(''), 'invalid-jpeg-background', message);
    expectRasterError(() => validateJpegBackground('   '), 'invalid-jpeg-background', message);
  });
});

describe('buildSvgDataUrl', () => {
  const prefix = 'data:image/svg+xml;charset=utf-8,';

  it('usa exactamente el prefijo data:image/svg+xml;charset=utf-8, + el SVG codificado', () => {
    expect(buildSvgDataUrl('<svg/>')).toBe(`${prefix}%3Csvg%2F%3E`);
  });

  it('codifica el SVG con encodeURIComponent (roundtrip sin crudos)', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="#fff" data-x="a b"/></svg>';
    const url = buildSvgDataUrl(svg);
    const encoded = url.slice(prefix.length);
    expect(decodeURIComponent(encoded)).toBe(svg);
    expect(encoded).not.toContain('<');
    expect(encoded).not.toContain('#');
    expect(encoded).not.toContain('"');
  });
});

describe('shouldFlattenBackground', () => {
  it('solo JPEG aplana el fondo (PNG/WebP conservan alfa)', () => {
    expect(shouldFlattenBackground('image/jpeg')).toBe(true);
    expect(shouldFlattenBackground('image/png')).toBe(false);
    expect(shouldFlattenBackground('image/webp')).toBe(false);
  });
});

describe('canvasToBlob', () => {
  interface BlobCall {
    type?: string;
    quality?: number;
  }

  function fakeCanvas(result: Blob | null): { canvas: CanvasBlobTarget; calls: BlobCall[] } {
    const calls: BlobCall[] = [];
    const canvas: CanvasBlobTarget = {
      toBlob(callback, type, quality) {
        calls.push({ type, quality });
        callback(result);
      },
    };
    return { canvas, calls };
  }

  it('propaga el mime y clampa el quality a 0–1', async () => {
    const blob = new Blob(['bytes'], { type: 'image/webp' });
    const cases: Array<[number, number]> = [
      [0.5, 0.5],
      [0, 0],
      [1, 1],
      [0.92, 0.92],
      [-3, 0],
      [2, 1],
    ];
    for (const [input, expected] of cases) {
      const { canvas, calls } = fakeCanvas(blob);
      await expect(canvasToBlob(canvas, 'image/webp', input)).resolves.toBe(blob);
      expect(calls).toHaveLength(1);
      expect(calls[0].type).toBe('image/webp');
      expect(calls[0].quality).toBe(expected);
    }
  });

  it('rechaza blob-unavailable cuando el navegador devuelve null (mensaje exacto)', async () => {
    const { canvas } = fakeCanvas(null);
    await expectRasterErrorAsync(
      () => canvasToBlob(canvas, 'image/png', 1),
      'blob-unavailable',
      'No se pudo generar el archivo: el navegador devolvió un blob vacío.',
    );
  });
});

describe('renderSvgToCanvas', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const noopCtx = (): CanvasRenderingContext2D =>
    ({ drawImage: () => undefined }) as unknown as CanvasRenderingContext2D;

  it('decodifica la imagen y la dibuja al tamaño pedido', async () => {
    class OkImage {
      src = '';
      decode(): Promise<void> {
        return Promise.resolve();
      }
    }
    vi.stubGlobal('Image', OkImage);

    const drawn: unknown[][] = [];
    const ctx = {
      drawImage: (...args: unknown[]) => {
        drawn.push(args);
      },
    } as unknown as CanvasRenderingContext2D;

    const svgUrl = buildSvgDataUrl('<svg/>');
    await renderSvgToCanvas(svgUrl, 400, 300, ctx);

    expect(drawn).toHaveLength(1);
    const [image, dx, dy, dw, dh] = drawn[0];
    expect((image as { src: string }).src).toBe(svgUrl);
    expect(dx).toBe(0);
    expect(dy).toBe(0);
    expect(dw).toBe(400);
    expect(dh).toBe(300);
  });

  it('rechaza decode-failed cuando decode() falla (mensaje exacto)', async () => {
    class FailingImage {
      src = '';
      decode(): Promise<void> {
        return Promise.reject(new Error('boom'));
      }
    }
    vi.stubGlobal('Image', FailingImage);

    await expectRasterErrorAsync(
      () => renderSvgToCanvas('data:image/svg+xml,x', 10, 10, noopCtx()),
      'decode-failed',
      'No se pudo decodificar el SVG para convertirlo en imagen.',
    );
  });

  it('rechaza decode-failed cuando decode() no existe (mismo mensaje exacto)', async () => {
    class NoDecodeImage {
      src = '';
    }
    vi.stubGlobal('Image', NoDecodeImage);

    await expectRasterErrorAsync(
      () => renderSvgToCanvas('data:image/svg+xml,x', 10, 10, noopCtx()),
      'decode-failed',
      'No se pudo decodificar el SVG para convertirlo en imagen.',
    );
  });
});
