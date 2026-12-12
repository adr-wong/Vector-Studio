/**
 * src/host/ui/panels/export-dialog.test.ts — Phase 5 T4/T5: export dialog UI.
 *
 * jsdom has no canvas 2d context and no real image decoders, so the
 * browser-only branches run against injected probes/fakes; every error-matrix
 * row that can run in jsdom asserts its Spanish message in `vs-export-error`
 * AND that no download was attempted (`URL.createObjectURL` + anchor click
 * spies).
 *
 * T5 also locks the reference-image plumbing: the shared `vs-export-refs`
 * checkbox is visible for every format and its value reaches the SVG, raster
 * and PDF serializers (`includeReferenceImages`), asserted by reading the
 * actual download payloads (SVG text, the data URL handed to `Image`, PDF
 * bytes).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentGraph } from '../../scene-graph/graph.js';
import { ExportDialog } from './export-dialog.js';

/** Format keys as they appear in the `data-format` radios. */
type TestFormat = 'svg' | 'png' | 'webp' | 'jpeg' | 'pdf';

/** Filenames captured from anchor clicks (one entry per attempted download). */
const downloads: string[] = [];

/** Blobs handed to `URL.createObjectURL`, in order (one per download attempt). */
const objectUrlBlobs: Blob[] = [];

/** SVG data URLs handed to `Image.src`, in order (one per raster export). */
const imageSrcs: string[] = [];

/** Spy on the object-URL creation every download recipe performs first. */
const createObjectURLSpy = vi.fn((obj: Blob | MediaSource): string => {
  if (obj instanceof Blob) objectUrlBlobs.push(obj);
  return 'blob:vs-export-test';
});

// jsdom implements neither; captured at import time and restored per test.
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

/** Minimal 2D context stand-in (jsdom has none); records the call order. */
function makeFakeCtx(): { ctx: CanvasRenderingContext2D; order: string[] } {
  const order: string[] = [];
  const ctx = {
    fillStyle: '',
    fillRect: () => {
      order.push('fillRect');
    },
    drawImage: () => {
      order.push('drawImage');
    },
  } as unknown as CanvasRenderingContext2D;
  return { ctx, order };
}

/**
 * jsdom Image stand-in (jsdom's own has no `decode()`): records the data URL
 * it was handed — so tests can inspect the serialized SVG — and resolves.
 */
class FakeImage {
  set src(value: string) {
    imageSrcs.push(value);
  }
  decode(): Promise<void> {
    return Promise.resolve();
  }
}

/** Minimal JPEG (SOI + SOF0 + EOI) as a `data:` URL — the PDF DCTDecode path. */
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
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:image/jpeg;base64,${btoa(binary)}`;
}

/** The n-th blob passed to `URL.createObjectURL` (one per download attempt). */
function objectUrlBlob(index: number): Blob {
  if (index >= objectUrlBlobs.length) {
    throw new Error(`Falta el blob de la descarga #${index + 1}`);
  }
  return objectUrlBlobs[index];
}

/** Blob → text (jsdom's `Blob` has no `.text()`; FileReader is the portable path). */
function blobToText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('FileReader no pudo leer el blob'));
    reader.readAsText(blob);
  });
}

/** Blob → latin1 string (the PDF writer's byte contract: 1 char = 1 byte). */
async function blobToLatin1(blob: Blob): Promise<string> {
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error('FileReader no pudo leer el blob'));
    reader.readAsArrayBuffer(blob);
  });
  const bytes = new Uint8Array(buffer);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
  return out;
}

/** `data:image/svg+xml…` URL → the serialized SVG text it carries. */
function svgFromDataUrl(dataUrl: string): string {
  const prefix = 'data:image/svg+xml;charset=utf-8,';
  if (!dataUrl.startsWith(prefix)) {
    throw new Error(`URL SVG inesperada: ${dataUrl.slice(0, 48)}`);
  }
  return decodeURIComponent(dataUrl.slice(prefix.length));
}

describe('ExportDialog', () => {
  let graph: DocumentGraph;
  let container: HTMLDivElement;
  let dialog: ExportDialog;
  let opener: HTMLButtonElement;

  /** Query inside the harness container; a missing id fails loudly. */
  function q<T extends Element = HTMLElement>(selector: string): T {
    const el = container.querySelector<T>(selector);
    if (!el) throw new Error(`Falta el elemento "${selector}"`);
    return el;
  }

  /** (Re)mount a dialog in the harness container, replacing any previous one. */
  function mountDialog(webpProbe?: () => boolean): void {
    container.querySelector('#vs-export-dialog')?.remove();
    dialog = new ExportDialog({ graph, container, webpProbe });
  }

  /** Pick a format by clicking its `data-format` radio. */
  function selectFormat(format: TestFormat): void {
    q<HTMLInputElement>(`#vs-export-format-${format}`).click();
  }

  /** Click confirm, wait for `vs-export-error`, and assert zero downloads. */
  async function confirmExpectingError(): Promise<string> {
    q<HTMLButtonElement>('#vs-export-confirm').click();
    await vi.waitFor(() => {
      expect(q('#vs-export-error').style.display).toBe('block');
    });
    expect(downloads).toHaveLength(0);
    expect(createObjectURLSpy).not.toHaveBeenCalled();
    return q('#vs-export-error').textContent ?? '';
  }

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();

    container = document.createElement('div');
    document.body.appendChild(container);

    opener = document.createElement('button');
    opener.type = 'button';
    opener.id = 'vs-test-opener';
    opener.textContent = 'Export…';
    container.appendChild(opener);

    downloads.length = 0;
    objectUrlBlobs.length = 0;
    imageSrcs.length = 0;
    createObjectURLSpy.mockClear();
    URL.createObjectURL = createObjectURLSpy;
    URL.revokeObjectURL = vi.fn();

    // Record the attempt instead of navigating (jsdom cannot download).
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
      const anchor = document.querySelector('a[download]');
      downloads.push(anchor ? (anchor as HTMLAnchorElement).download : '(sin anchor)');
    });

    mountDialog();
  });

  afterEach(() => {
    dialog.close();
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    container.remove();
  });

  describe('estructura, ids y paneles', () => {
    it('expone los ids nuevos vs-export-dialog / vs-export-confirm / vs-export-error', () => {
      const root = q<HTMLDivElement>('#vs-export-dialog');
      expect(root.style.display).toBe('none'); // oculto por defecto
      expect(root.getAttribute('role')).toBe('dialog');
      expect(root.tabIndex).toBe(-1);
      expect(q('#vs-export-confirm')).not.toBeNull();
      expect(q('#vs-export-error').style.display).toBe('none');
    });

    it('ofrece las cinco opciones de formato con data-format', () => {
      const radios = Array.from(container.querySelectorAll('[data-format]'));
      expect(radios).toHaveLength(5);
      expect(radios.map((el) => el.getAttribute('data-format'))).toEqual([
        'svg',
        'png',
        'webp',
        'jpeg',
        'pdf',
      ]);
      expect(q<HTMLInputElement>('#vs-export-format-svg').checked).toBe(true);
    });

    it('muestra el panel de ajustes del formato seleccionado', () => {
      const refsRow = q('#vs-export-refs-row');
      const rasterPanel = q('#vs-export-panel-raster');
      const pdfPanel = q('#vs-export-panel-pdf');

      // Formato inicial: SVG (sin panel propio: la fila de referencias es común).
      expect(refsRow.style.display).not.toBe('none');
      expect(rasterPanel.style.display).toBe('none');
      expect(pdfPanel.style.display).toBe('none');

      // PNG: panel raster, sin calidad (solo WebP/JPEG) ni fondo JPEG.
      selectFormat('png');
      expect(rasterPanel.style.display).not.toBe('none');
      expect(refsRow.style.display).not.toBe('none');
      expect(q('#vs-export-quality-row').style.display).toBe('none');
      expect(q('#vs-export-jpeg-bg-row').style.display).toBe('none');

      // JPEG: calidad + fondo JPEG visibles.
      selectFormat('jpeg');
      expect(q('#vs-export-quality-row').style.display).not.toBe('none');
      expect(q('#vs-export-jpeg-bg-row').style.display).not.toBe('none');
      expect(pdfPanel.style.display).toBe('none');

      // PDF: nota de solo lectura con el tamaño en pt.
      selectFormat('pdf');
      expect(pdfPanel.style.display).not.toBe('none');
      expect(rasterPanel.style.display).toBe('none');
      expect(q('#vs-export-pdf-note').textContent).toContain('800');
      expect(q('#vs-export-pdf-note').textContent).toContain('pt');
    });

    it('defaults: escala 1x, aspecto ON, referencias OFF, fondo JPEG #ffffff, formato SVG', () => {
      expect(q<HTMLInputElement>('#vs-export-format-svg').checked).toBe(true);
      expect(q('#vs-export-scale-1').getAttribute('aria-pressed')).toBe('true');
      expect(q('#vs-export-scale-2').getAttribute('aria-pressed')).toBe('false');
      expect(q('#vs-export-scale-3').getAttribute('aria-pressed')).toBe('false');
      expect(q('#vs-export-scale-4').getAttribute('aria-pressed')).toBe('false');
      expect(q<HTMLInputElement>('#vs-export-aspect-lock').checked).toBe(true);
      expect(q<HTMLInputElement>('#vs-export-refs').checked).toBe(false);
      expect(q<HTMLInputElement>('#vs-export-jpeg-bg').value).toBe('#ffffff');
    });

    it('con la relación de aspecto ON, el ancho refleja el alto y viceversa', () => {
      graph.addElement('rect'); // documento 800×600
      dialog.open(opener);

      const width = q<HTMLInputElement>('#vs-export-width');
      const height = q<HTMLInputElement>('#vs-export-height');

      width.value = '400';
      width.dispatchEvent(new Event('input', { bubbles: true }));
      expect(height.value).toBe('300');

      height.value = '150';
      height.dispatchEvent(new Event('input', { bubbles: true }));
      expect(width.value).toBe('200');
    });

    it('elegir escala limpia los tamaños explícitos y actualiza aria-pressed', () => {
      graph.addElement('rect');
      dialog.open(opener);

      const width = q<HTMLInputElement>('#vs-export-width');
      width.value = '400';

      q<HTMLButtonElement>('#vs-export-scale-3').click();
      expect(q('#vs-export-scale-3').getAttribute('aria-pressed')).toBe('true');
      expect(q('#vs-export-scale-1').getAttribute('aria-pressed')).toBe('false');
      expect(width.value).toBe('');
    });
  });

  describe('teclado y foco', () => {
    it('al abrir mueve el foco al diálogo y Esc lo cierra devolviendo el foco', () => {
      dialog.open(opener);
      expect(dialog.isOpen).toBe(true);

      const root = q<HTMLDivElement>('#vs-export-dialog');
      expect(root.style.display).toBe('flex');
      expect(document.activeElement).toBe(root);

      root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(dialog.isOpen).toBe(false);
      expect(root.style.display).toBe('none');
      expect(document.activeElement).toBe(opener);
    });

    it('el foco vuelve al botón que abrió el diálogo al cerrarlo con Cancelar', () => {
      dialog.open(opener);
      expect(document.activeElement).toBe(q('#vs-export-dialog'));

      q<HTMLButtonElement>('#vs-export-close').click();
      expect(dialog.isOpen).toBe(false);
      expect(document.activeElement).toBe(opener);
    });
  });

  describe('documento vacío', () => {
    it('deshabilita el confirm y muestra el mensaje en vs-export-error', () => {
      dialog.open(opener);

      const confirm = q<HTMLButtonElement>('#vs-export-confirm');
      expect(confirm.disabled).toBe(true);
      expect(q('#vs-export-error').textContent).toContain('vacío');

      confirm.click();
      expect(downloads).toHaveLength(0);
      expect(createObjectURLSpy).not.toHaveBeenCalled();
    });

    it('al añadir un elemento el mensaje desaparece y el botón se habilita', () => {
      dialog.open(opener);
      expect(q<HTMLButtonElement>('#vs-export-confirm').disabled).toBe(true);

      graph.addElement('rect');
      expect(q<HTMLButtonElement>('#vs-export-confirm').disabled).toBe(false);
      expect(q('#vs-export-error').style.display).toBe('none');
    });
  });

  describe('matriz de errores (sin descargas)', () => {
    it('WebP no soportado: mensaje y ninguna descarga', async () => {
      graph.addElement('rect');
      mountDialog(() => false); // sonda inyectable: navegador sin WebP
      dialog.open(opener);
      selectFormat('webp');

      const message = await confirmExpectingError();
      expect(message).toContain('WebP');
    });

    it('dimensiones ≥ 16384: mensaje y ninguna descarga', async () => {
      graph.addElement('rect');
      dialog.open(opener);
      selectFormat('png');
      q<HTMLInputElement>('#vs-export-width').value = '20000'; // aspecto ON → 15000 de alto

      const message = await confirmExpectingError();
      expect(message).toContain('superan el límite');
    });

    it.each(['0', '-5'])(
      'dimensiones explícitas inválidas (%s): mensaje, confirm deshabilitado y ninguna descarga',
      async (value) => {
        graph.addElement('rect');
        dialog.open(opener);
        selectFormat('png');
        const width = q<HTMLInputElement>('#vs-export-width');
        width.value = value;
        width.dispatchEvent(new Event('input', { bubbles: true }));

        // La validación es en tiempo real: el confirm queda deshabilitado.
        expect(q<HTMLButtonElement>('#vs-export-confirm').disabled).toBe(true);

        const message = await confirmExpectingError();
        expect(message).toContain('Dimensiones de exportación inválidas');
      },
    );

    it.each(['Infinity', 'not-a-number'])(
      'dimensiones no finitas (%s): mensaje, confirm deshabilitado y ninguna descarga',
      async (value) => {
        graph.addElement('rect');
        dialog.open(opener);
        selectFormat('png');
        const width = q<HTMLInputElement>('#vs-export-width');
        // `type=number` sanitiza el texto a '' → se lee el valor crudo a mano.
        Object.defineProperty(width, 'value', { configurable: true, get: () => value });
        width.dispatchEvent(new Event('input', { bubbles: true }));

        expect(q<HTMLButtonElement>('#vs-export-confirm').disabled).toBe(true);

        const message = await confirmExpectingError();
        expect(message).toContain('Dimensiones de exportación inválidas');
      },
    );

    it('fondo JPEG vacío: mensaje y ninguna descarga', async () => {
      graph.addElement('rect');
      dialog.open(opener);
      selectFormat('jpeg');
      const bg = q<HTMLInputElement>('#vs-export-jpeg-bg');
      Object.defineProperty(bg, 'value', { configurable: true, get: () => '' });

      const message = await confirmExpectingError();
      expect(message).toContain('fondo de JPEG');
    });

    it('fondo JPEG mal formado: mensaje y ninguna descarga', async () => {
      graph.addElement('rect');
      dialog.open(opener);
      selectFormat('jpeg');
      const bg = q<HTMLInputElement>('#vs-export-jpeg-bg');
      Object.defineProperty(bg, 'value', { configurable: true, get: () => 'not-a-color' });

      const message = await confirmExpectingError();
      expect(message).toContain('no es válido');
    });

    it('fallo al decodificar el SVG: mensaje y ninguna descarga', async () => {
      graph.addElement('rect');
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(makeFakeCtx().ctx);
      dialog.open(opener);
      selectFormat('png');

      // jsdom's Image has no decode() → RasterExportError('decode-failed').
      const message = await confirmExpectingError();
      expect(message).toContain('decodificar');
    });

    it('blob nulo del navegador: mensaje y ninguna descarga', async () => {
      graph.addElement('rect');
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(makeFakeCtx().ctx);
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => {
        cb(null);
      });
      vi.stubGlobal('Image', FakeImage);
      dialog.open(opener);
      selectFormat('png');

      const message = await confirmExpectingError();
      expect(message).toContain('blob vacío');
    });
  });

  describe('imágenes de referencia en todos los formatos (spec 09:26)', () => {
    it('la casilla vive en el área común: OFF por defecto y visible en los cinco formatos', () => {
      const row = q('#vs-export-refs-row');
      const refs = q<HTMLInputElement>('#vs-export-refs');
      expect(refs.checked).toBe(false);
      // Colgada del panel del diálogo, no de ningún panel de formato.
      expect(row.parentElement?.classList.contains('vs-export-dialog-panel')).toBe(true);

      for (const format of ['svg', 'png', 'webp', 'jpeg', 'pdf'] as const) {
        selectFormat(format);
        expect(row.style.display).not.toBe('none');
        expect(refs.closest('#vs-export-refs-row')).toBe(row);
      }
    });

    it('un documento solo con referencias deja de estar vacío al marcar la casilla', () => {
      graph.addReferenceImage({ src: jpegDataUrl(16, 16), width: 80, height: 60 });
      dialog.open(opener);

      const confirm = q<HTMLButtonElement>('#vs-export-confirm');
      const refs = q<HTMLInputElement>('#vs-export-refs');
      expect(confirm.disabled).toBe(true); // OFF por defecto → sin nada exportable
      expect(q('#vs-export-error').textContent).toContain('vacío');

      refs.click(); // ON → la referencia cuenta como exportable
      expect(confirm.disabled).toBe(false);
      expect(q('#vs-export-error').style.display).toBe('none');

      selectFormat('pdf'); // sigue habilitado en un formato distinto de SVG
      expect(confirm.disabled).toBe(false);

      refs.click(); // OFF otra vez → el documento vuelve a estar vacío
      expect(confirm.disabled).toBe(true);
      expect(q('#vs-export-error').textContent).toContain('vacío');
    });

    it('SVG: la casilla incluye o excluye <image> en el archivo descargado', async () => {
      graph.addElement('rect');
      graph.addReferenceImage({ src: jpegDataUrl(16, 16), width: 80, height: 60 });
      dialog.open(opener);

      q<HTMLButtonElement>('#vs-export-confirm').click(); // OFF por defecto
      await vi.waitFor(() => {
        expect(downloads).toHaveLength(1);
      });
      expect(await blobToText(objectUrlBlob(0))).not.toContain('<image');

      dialog.open(opener); // el éxito cierra el diálogo
      q<HTMLInputElement>('#vs-export-refs').click(); // ON
      q<HTMLButtonElement>('#vs-export-confirm').click();
      await vi.waitFor(() => {
        expect(downloads).toHaveLength(2);
      });
      const svg = await blobToText(objectUrlBlob(1));
      expect(svg).toContain('<image');
      expect(svg).toContain('data:image/jpeg;base64,');
    });

    it('raster: la casilla llega al SVG estático (includeReferenceImages)', async () => {
      graph.addElement('rect');
      graph.addReferenceImage({ src: jpegDataUrl(16, 16), width: 80, height: 60 });
      const { ctx } = makeFakeCtx();
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb, type) => {
        cb(new Blob(['png'], { type: type ?? 'image/png' }));
      });
      vi.stubGlobal('Image', FakeImage);

      dialog.open(opener);
      selectFormat('png');
      q<HTMLInputElement>('#vs-export-refs').click(); // ON
      q<HTMLButtonElement>('#vs-export-confirm').click();
      await vi.waitFor(() => {
        expect(downloads).toHaveLength(1);
      });
      expect(imageSrcs).toHaveLength(1);
      expect(svgFromDataUrl(imageSrcs[0])).toContain('<image');

      dialog.open(opener); // el éxito cierra el diálogo
      q<HTMLInputElement>('#vs-export-refs').click(); // OFF
      q<HTMLButtonElement>('#vs-export-confirm').click();
      await vi.waitFor(() => {
        expect(downloads).toHaveLength(2);
      });
      expect(imageSrcs).toHaveLength(2);
      expect(svgFromDataUrl(imageSrcs[1])).not.toContain('<image');
    });

    it('PDF: la casilla incluye o excluye la imagen de referencia (DCTDecode)', async () => {
      graph.addElement('rect');
      graph.addReferenceImage({ src: jpegDataUrl(24, 16), width: 60, height: 40 });
      dialog.open(opener);
      selectFormat('pdf');

      q<HTMLButtonElement>('#vs-export-confirm').click(); // OFF por defecto
      await vi.waitFor(() => {
        expect(downloads).toHaveLength(1);
      });
      expect(await blobToLatin1(objectUrlBlob(0))).not.toContain('/Subtype /Image');

      dialog.open(opener); // el éxito cierra el diálogo
      q<HTMLInputElement>('#vs-export-refs').click(); // ON
      q<HTMLButtonElement>('#vs-export-confirm').click();
      await vi.waitFor(() => {
        expect(downloads).toHaveLength(2);
      });
      const pdf = await blobToLatin1(objectUrlBlob(1));
      expect(pdf).toContain('/Subtype /Image');
      expect(pdf).toContain('/Filter /DCTDecode');
    });
  });

  describe('rutas de éxito', () => {
    it('SVG: descarga .svg con el título del documento y cierra el diálogo', async () => {
      graph.addElement('rect');
      dialog.open(opener);
      q<HTMLButtonElement>('#vs-export-confirm').click();

      await vi.waitFor(() => {
        expect(downloads).toHaveLength(1);
      });
      expect(downloads[0]).toBe('untitled.svg');
      expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
      expect(q('#vs-export-error').style.display).toBe('none');
      expect(dialog.isOpen).toBe(false);
    });

    it('PNG: recorre el pipeline raster y descarga .png con la calidad del slider', async () => {
      graph.addElement('rect');
      const { ctx, order } = makeFakeCtx();
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
      const toBlobCalls: Array<{ type?: string; quality?: number }> = [];
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb, type, quality) => {
        toBlobCalls.push({ type, quality });
        cb(new Blob(['png'], { type: type ?? 'image/png' }));
      });
      vi.stubGlobal('Image', FakeImage);

      dialog.open(opener);
      selectFormat('png');
      q<HTMLButtonElement>('#vs-export-confirm').click();

      await vi.waitFor(() => {
        expect(downloads).toHaveLength(1);
      });
      expect(downloads[0]).toBe('untitled.png');
      expect(toBlobCalls).toEqual([{ type: 'image/png', quality: 0.9 }]);
      expect(order).toEqual(['drawImage']); // PNG conserva el alfa: sin relleno
    });

    it('JPEG: aplana el lienzo con el color configurado antes de dibujar', async () => {
      graph.addElement('rect');
      const { ctx, order } = makeFakeCtx();
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb, type) => {
        cb(new Blob(['jpg'], { type: type ?? 'image/jpeg' }));
      });
      vi.stubGlobal('Image', FakeImage);

      dialog.open(opener);
      selectFormat('jpeg');
      q<HTMLButtonElement>('#vs-export-confirm').click();

      await vi.waitFor(() => {
        expect(downloads).toHaveLength(1);
      });
      expect(downloads[0]).toBe('untitled.jpg');
      expect(ctx.fillStyle).toBe('#ffffff');
      expect(order).toEqual(['fillRect', 'drawImage']);
    });

    it('PDF: descarga .pdf con el serializador vectorial', async () => {
      graph.addElement('rect');
      dialog.open(opener);
      selectFormat('pdf');
      q<HTMLButtonElement>('#vs-export-confirm').click();

      await vi.waitFor(() => {
        expect(downloads).toHaveLength(1);
      });
      expect(downloads[0]).toBe('untitled.pdf');
      expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
      expect(dialog.isOpen).toBe(false);
    });
  });
});
