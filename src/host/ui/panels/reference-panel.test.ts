/**
 * src/host/ui/panels/reference-panel.test.ts — Phase 2 work item 3:
 * reference-image import validation/IO helpers and the ReferencePanel UI
 * (list, selection highlight, opacity transaction, lock/hide/order/delete,
 * file-import rejection and success paths).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DocumentGraph } from '../../scene-graph/graph.js';
import { Selection } from '../../scene-graph/selection.js';
import {
  ReferencePanel,
  validateImageFile,
  readFileAsDataUrl,
  loadImageSize,
  fitToCanvas,
  MAX_REFERENCE_IMAGE_BYTES,
} from './reference-panel.js';

const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';

/** jsdom Image stand-in that reports fixed dimensions on the next microtask. */
class SuccessImage {
  naturalWidth = 0;
  naturalHeight = 0;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_value: string) {
    this.naturalWidth = 120;
    this.naturalHeight = 80;
    queueMicrotask(() => this.onload?.());
  }
}

/** jsdom Image stand-in that always fails to decode. */
class FailureImage {
  naturalWidth = 0;
  naturalHeight = 0;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_value: string) {
    queueMicrotask(() => this.onerror?.());
  }
}

/** Simulate the user picking a file in the hidden input. */
function pickFile(input: HTMLInputElement, file: File): void {
  Object.defineProperty(input, 'files', { value: [file], configurable: true, writable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function findButton(root: ParentNode, label: string): HTMLButtonElement {
  const match = Array.from(root.querySelectorAll('button')).find((b) => b.textContent === label);
  if (!match) throw new Error(`Button "${label}" not found`);
  return match;
}

describe('reference import helpers', () => {
  describe('validateImageFile', () => {
    it('rejects non-image MIME types with a clear message', () => {
      const err = validateImageFile({ name: 'doc.pdf', type: 'application/pdf', size: 100 });
      expect(err).not.toBeNull();
      expect(err).toContain('image');
    });

    it('rejects an empty file', () => {
      const err = validateImageFile({ name: 'a.png', type: 'image/png', size: 0 });
      expect(err).not.toBeNull();
      expect(err).toContain('empty');
    });

    it('MAX_REFERENCE_IMAGE_BYTES is 1 MB (base64 + localStorage quota headroom)', () => {
      expect(MAX_REFERENCE_IMAGE_BYTES).toBe(1 * 1024 * 1024);
    });

    it('rejects files larger than 1 MB', () => {
      const err = validateImageFile({
        name: 'big.png',
        type: 'image/png',
        size: MAX_REFERENCE_IMAGE_BYTES + 1,
      });
      expect(err).not.toBeNull();
      expect(err).toContain('1 MB');
    });

    it('accepts common image types (including SVG)', () => {
      expect(validateImageFile({ name: 'a.png', type: 'image/png', size: 1024 })).toBeNull();
      expect(validateImageFile({ name: 'b.jpg', type: 'image/jpeg', size: 1024 })).toBeNull();
      expect(validateImageFile({ name: 'c.svg', type: 'image/svg+xml', size: 10 })).toBeNull();
    });
  });

  describe('readFileAsDataUrl', () => {
    it('produces a data: URL with the blob MIME prefix', async () => {
      const blob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
      const url = await readFileAsDataUrl(blob);
      expect(url.startsWith('data:image/png;base64,')).toBe(true);
    });
  });

  describe('loadImageSize', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('resolves the natural dimensions on successful decode', async () => {
      vi.stubGlobal('Image', SuccessImage);
      await expect(loadImageSize('data:image/png;base64,AAAA')).resolves.toEqual({
        width: 120,
        height: 80,
      });
    });

    it('rejects with a clear message when decoding fails', async () => {
      vi.stubGlobal('Image', FailureImage);
      await expect(loadImageSize('data:image/png;base64,AAAA')).rejects.toThrow(
        'could not be decoded',
      );
    });
  });

  describe('fitToCanvas', () => {
    it('keeps dimensions that already fit inside the canvas', () => {
      expect(fitToCanvas(400, 300, 800, 600)).toEqual({ width: 400, height: 300 });
    });

    it('scales down larger images preserving aspect ratio (never enlarges)', () => {
      expect(fitToCanvas(2000, 1000, 800, 600)).toEqual({ width: 800, height: 400 });
      expect(fitToCanvas(1600, 1600, 800, 600)).toEqual({ width: 600, height: 600 });
    });
  });
});

describe('ReferencePanel', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let container: HTMLDivElement;
  let fileInput: HTMLInputElement;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    selection = new Selection();

    container = document.createElement('div');
    document.body.appendChild(container);
    new ReferencePanel({ container }, graph, selection);

    // Mirror app.ts: forward selection changes onto the graph.
    selection.addEventListener('change', (evt: Event) => {
      const e = evt as CustomEvent;
      graph.dispatchEvent(
        new CustomEvent('selectionchange', {
          detail: { id: e.detail?.id, referenceId: e.detail?.referenceId },
        }),
      );
    });

    const input = container.querySelector('#vs-ref-file');
    expect(input).not.toBeNull();
    fileInput = input as HTMLInputElement;
  });

  afterEach(() => {
    container.remove();
    vi.unstubAllGlobals();
  });

  it('shows an empty state when the document has no reference images', () => {
    expect(container.textContent).toContain('No reference images');
  });

  it('has an import button wired to a hidden image/* file input', () => {
    const btn = container.querySelector('#vs-ref-import');
    expect(btn?.textContent).toBe('Import reference image…');
    expect(fileInput.accept).toBe('image/*');
    expect(fileInput.style.display).toBe('none');
  });

  it('lists a reference image with its dimensions and selects it on click', () => {
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 200, height: 100 });
    expect(container.textContent).toContain('Ref 1 · 200×100');

    const header = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.startsWith('Ref 1'),
    );
    expect(header).toBeDefined();
    header!.click();

    expect(selection.selectedReferenceId).toBe(ref.id);
    const item = container.querySelector(`[data-ref-id="${ref.id}"]`);
    expect(item).not.toBeNull();
    expect(item!.classList.contains('vs-ref-item-selected')).toBe(true);
  });

  it('opacity slider produces exactly one history entry per drag gesture', () => {
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 200, height: 100 });
    const before = graph.getHistory().undo;

    const slider = container.querySelector('input[type="range"]') as HTMLInputElement;
    expect(slider).not.toBeNull();

    for (let i = 1; i <= 10; i++) {
      slider.value = String(i * 10);
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    }
    // Burst alone must not have pushed anything (transaction still open).
    expect(graph.getHistory().undo).toBe(before);
    expect(graph.getReferenceImage(ref.id)!.opacity).toBe(1);

    slider.dispatchEvent(new Event('change', { bubbles: true }));
    expect(graph.getHistory().undo).toBe(before + 1);

    graph.undo();
    expect(graph.getReferenceImage(ref.id)!.opacity).toBe(0.5);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('lock button toggles the locked state', () => {
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 50, height: 50 });
    findButton(container, 'Lock').click();
    expect(graph.getReferenceImage(ref.id)!.locked).toBe(true);
    expect(container.textContent).toContain('Unlock');

    findButton(container, 'Unlock').click();
    expect(graph.getReferenceImage(ref.id)!.locked).toBe(false);
    expect(container.textContent).toContain('Lock');
  });

  it('hide button toggles visibility', () => {
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 50, height: 50 });
    findButton(container, 'Hide').click();
    expect(graph.getReferenceImage(ref.id)!.visible).toBe(false);
    expect(container.textContent).toContain('Show');

    findButton(container, 'Show').click();
    expect(graph.getReferenceImage(ref.id)!.visible).toBe(true);
  });

  it('Behind / Front buttons move the reference below / above all elements', () => {
    graph.addElement('rect'); // z = 0
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 50, height: 50 }); // z = -1
    expect(graph.getReferenceImage(ref.id)!.zIndex).toBe(-1);

    findButton(container, 'Front').click();
    expect(graph.getReferenceImage(ref.id)!.zIndex).toBe(1);

    findButton(container, 'Behind').click();
    expect(graph.getReferenceImage(ref.id)!.zIndex).toBe(-1);
  });

  it('delete removes the reference and clears its selection', () => {
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 50, height: 50 });
    selection.selectReference(ref.id);
    expect(selection.selectedReferenceId).toBe(ref.id);

    findButton(container, 'Delete').click();
    expect(graph.getDocument().referenceImages).toHaveLength(0);
    expect(selection.isEmpty).toBe(true);
    expect(container.textContent).toContain('No reference images');
  });

  it('rejects a non-image file with a clear message; document unchanged', () => {
    const before = graph.getHistory().undo;
    pickFile(fileInput, new File(['x'], 'doc.pdf', { type: 'application/pdf' }));

    const error = container.querySelector('#vs-ref-error')!;
    expect(error.textContent).toContain('Unsupported file type');
    expect(error.style.display).not.toBe('none');
    expect(graph.getDocument().referenceImages).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('rejects an empty file with a clear message; document unchanged', () => {
    const before = graph.getHistory().undo;
    pickFile(fileInput, new File([], 'empty.png', { type: 'image/png' }));

    expect(container.querySelector('#vs-ref-error')!.textContent).toContain('empty');
    expect(graph.getDocument().referenceImages).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('rejects an oversized file with a clear message; document unchanged', () => {
    const before = graph.getHistory().undo;
    const big = new File(['x'], 'big.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: MAX_REFERENCE_IMAGE_BYTES + 1 });
    pickFile(fileInput, big);

    expect(container.querySelector('#vs-ref-error')!.textContent).toContain('too large');
    expect(graph.getDocument().referenceImages).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('rejects a file that cannot be decoded; document unchanged', async () => {
    vi.stubGlobal('Image', FailureImage);
    const before = graph.getHistory().undo;
    pickFile(
      fileInput,
      new File([new Uint8Array([1, 2, 3])], 'corrupt.png', { type: 'image/png' }),
    );

    await vi.waitFor(() => {
      expect(container.querySelector('#vs-ref-error')!.textContent).toContain(
        'could not be decoded',
      );
    });
    expect(graph.getDocument().referenceImages).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('imports a valid image, stores it as a data URL with natural size, and selects it', async () => {
    vi.stubGlobal('Image', SuccessImage);
    const before = graph.getHistory().undo;
    pickFile(fileInput, new File([new Uint8Array([1, 2, 3])], 'photo.png', { type: 'image/png' }));

    await vi.waitFor(() => {
      expect(graph.getDocument().referenceImages).toHaveLength(1);
    });
    const ref = graph.getDocument().referenceImages[0];
    expect(ref.src.startsWith('data:image/png;base64,')).toBe(true);
    expect(ref.width).toBe(120);
    expect(ref.height).toBe(80);
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(selection.selectedReferenceId).toBe(ref.id);
    expect(container.querySelector('#vs-ref-error')!.style.display).toBe('none');
    expect(container.textContent).toContain('Ref 1 · 120×80');
  });

  it('scales down an image larger than the canvas while preserving aspect ratio', async () => {
    vi.stubGlobal(
      'Image',
      class BigImage extends SuccessImage {
        override set src(_value: string) {
          this.naturalWidth = 2400;
          this.naturalHeight = 1200;
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    pickFile(fileInput, new File([new Uint8Array([1])], 'huge.png', { type: 'image/png' }));

    await vi.waitFor(() => {
      expect(graph.getDocument().referenceImages).toHaveLength(1);
    });
    // Canvas 800×600 → scale = min(1, 800/2400, 600/1200) = 0.333… → 800×400.
    const ref = graph.getDocument().referenceImages[0];
    expect(ref.width).toBe(800);
    expect(ref.height).toBe(400);
  });
});
