/**
 * host/ui/panels/reference-panel.ts — Reference image panel: import an image
 * from a file as a tracing aid, and manage its opacity, lock, visibility,
 * z-ordering, and removal.
 *
 * Strict TypeScript. No `any`.
 */

import type { DocumentGraph } from '../../scene-graph/graph.js';
import type { Selection } from '../../scene-graph/selection.js';
import type { ReferenceImage } from '../../../shared/model.js';

/**
 * Maximum accepted file size for a reference image (1 MB).
 *
 * Rationale: the file is stored base64-encoded as a data URL in the document
 * (base64 inflates the payload by ~33%, so 1 MB of image ≈ 1.33 MB of `src`),
 * and the whole document is JSON-serialized to localStorage on every graph
 * change. localStorage quota is typically ~5 MB per origin and is shared with
 * the settings key and any pre-existing keys — and Safari/Firefox enforce it
 * strictly. 1 MB keeps the serialized document comfortably inside that quota
 * so autosave does not fail with QuotaExceededError (which would silently
 * lose data on reload).
 */
export const MAX_REFERENCE_IMAGE_BYTES = 1 * 1024 * 1024;

/** Minimal file shape needed for validation (keeps the helper test-friendly). */
export interface ImageFileLike {
  readonly name: string;
  readonly type: string;
  readonly size: number;
}

/**
 * Validate a picked file before reading it. Returns a user-facing error
 * message, or null when the file is acceptable.
 *
 * Rules: must be an `image/*` MIME type, non-empty, at most
 * MAX_REFERENCE_IMAGE_BYTES (1 MB — see the constant for the quota rationale).
 */
export function validateImageFile(file: ImageFileLike): string | null {
  if (!file.type.startsWith('image/')) {
    return `Unsupported file type "${file.type || 'unknown'}" — please choose an image file (PNG, JPEG, WebP, GIF, SVG).`;
  }
  if (file.size <= 0) {
    return 'The selected file is empty (0 bytes).';
  }
  if (file.size > MAX_REFERENCE_IMAGE_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    const maxMb = MAX_REFERENCE_IMAGE_BYTES / (1024 * 1024);
    return `Image is too large (${mb} MB). The maximum size is ${maxMb} MB.`;
  }
  return null;
}

/** Read a file/blob into a data URL. Rejects when reading fails or is aborted. */
export function readFileAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string' && result.startsWith('data:')) {
        resolve(result);
      } else {
        reject(new Error('Could not read the file as a data URL.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.onabort = () => reject(new Error('Reading the file was cancelled.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Decode a data URL image and resolve its natural dimensions.
 * Rejects when the image cannot be decoded (corrupt / unsupported format).
 */
export function loadImageSize(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
        reject(new Error('Could not determine the image dimensions.'));
        return;
      }
      resolve({ width, height });
    };
    image.onerror = () => {
      reject(
        new Error(
          'The image could not be decoded — it may be corrupt or in an unsupported format.',
        ),
      );
    };
    image.src = dataUrl;
  });
}

/**
 * Scale dimensions down to fit inside the canvas while preserving aspect
 * ratio. Never enlarges; returns the input unchanged when it already fits.
 */
export function fitToCanvas(
  width: number,
  height: number,
  canvasWidth: number,
  canvasHeight: number,
): { width: number; height: number } {
  const scale = Math.min(1, canvasWidth / width, canvasHeight / height);
  if (scale >= 1) return { width, height };
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export interface ReferencePanelOptions {
  container: HTMLElement;
}

export class ReferencePanel {
  private readonly root: HTMLElement;
  private readonly listEl: HTMLElement;
  private readonly errorEl: HTMLElement;
  private readonly fileInput: HTMLInputElement;

  private readonly graph: DocumentGraph;
  private readonly selection: Selection;

  /** Slider whose gesture transaction is open (one history entry per drag). */
  private openTxnFor: HTMLInputElement | null = null;

  constructor(options: ReferencePanelOptions, graph: DocumentGraph, selection: Selection) {
    this.graph = graph;
    this.selection = selection;

    this.root = document.createElement('div');
    this.root.style.cssText = `
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 12px;
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      min-width: 200px;
    `;

    const title = document.createElement('h3');
    title.textContent = 'Reference image';
    title.style.cssText = 'margin: 0 0 4px 0; font-size: 16px; color: #0f172a;';
    this.root.appendChild(title);

    const importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.id = 'vs-ref-import';
    importBtn.textContent = 'Import reference image…';
    importBtn.style.cssText = `
      padding: 7px 10px; font-size: 13px; border: 1px solid #94a3b8;
      border-radius: 6px; background: #ffffff; color: #0f172a; cursor: pointer;
    `;

    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = 'image/*';
    this.fileInput.id = 'vs-ref-file';
    this.fileInput.style.display = 'none';

    importBtn.addEventListener('click', () => this.fileInput.click());
    this.fileInput.addEventListener('change', () => this.onFilePicked());

    this.errorEl = document.createElement('div');
    this.errorEl.id = 'vs-ref-error';
    this.errorEl.style.cssText = 'color: #dc2626; font-size: 12px; display: none;';

    this.listEl = document.createElement('div');
    this.listEl.id = 'vs-ref-list';
    this.listEl.style.cssText = 'display: flex; flex-direction: column; gap: 8px;';

    this.root.appendChild(importBtn);
    this.root.appendChild(this.fileInput);
    this.root.appendChild(this.errorEl);
    this.root.appendChild(this.listEl);
    options.container.appendChild(this.root);

    this.graph.addEventListener('change', () => this.renderList());
    this.graph.addEventListener('selectionchange', () => this.renderList());
    // Close an open slider transaction on pointerdown outside that slider
    // (mirrors PropertyInspector: blur fires after canvas pointerdown).
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (this.openTxnFor && e.target !== this.openTxnFor) {
          this.endInputTxn(this.openTxnFor);
        }
      },
      true,
    );

    this.renderList();
  }

  /** Handle the hidden file input's change event. */
  private onFilePicked(): void {
    const file = this.fileInput.files?.[0];
    this.fileInput.value = '';
    if (!file) return;
    void this.importFile(file);
  }

  /**
   * Validate + read + decode a picked file and add it as a reference image.
   * On any failure the document is left untouched and the message is shown
   * in the panel's inline error element.
   */
  private async importFile(file: File): Promise<void> {
    const validationError = validateImageFile(file);
    if (validationError) {
      this.showError(validationError);
      return;
    }

    let dataUrl: string;
    try {
      dataUrl = await readFileAsDataUrl(file);
    } catch (err) {
      this.showError(err instanceof Error ? err.message : 'Could not read the selected file.');
      return;
    }
    if (!dataUrl.startsWith('data:image/')) {
      this.showError('The selected file does not contain a readable image.');
      return;
    }

    let size: { width: number; height: number };
    try {
      size = await loadImageSize(dataUrl);
    } catch (err) {
      this.showError(err instanceof Error ? err.message : 'The image could not be decoded.');
      return;
    }

    const doc = this.graph.getDocument();
    const fitted = fitToCanvas(size.width, size.height, doc.width, doc.height);
    try {
      const ref = this.graph.addReferenceImage({
        src: dataUrl,
        width: fitted.width,
        height: fitted.height,
      });
      this.selection.selectReference(ref.id);
      this.showError('');
    } catch (err) {
      this.showError(err instanceof Error ? err.message : 'Could not add the reference image.');
    }
  }

  /** Show (or clear, with an empty message) the inline error text. */
  private showError(message: string): void {
    if (message) {
      this.errorEl.textContent = message;
      this.errorEl.style.display = '';
    } else {
      this.errorEl.textContent = '';
      this.errorEl.style.display = 'none';
    }
  }

  private beginInputTxn(input: HTMLInputElement): void {
    if (this.openTxnFor === input) return;
    if (this.openTxnFor) this.graph.commitTransaction();
    this.graph.beginTransaction();
    this.openTxnFor = input;
  }

  private endInputTxn(input: HTMLInputElement): void {
    if (this.openTxnFor !== input) return;
    this.openTxnFor = null;
    this.graph.commitTransaction();
  }

  /** Rebuild the reference list from the current document + selection. */
  private renderList(): void {
    if (this.openTxnFor) {
      // A slider gesture is in progress: never rebuild the DOM under it.
      if (this.openTxnFor.isConnected) return;
      // The slider was detached mid-gesture — close the transaction.
      this.endInputTxn(this.openTxnFor);
    }

    this.listEl.replaceChildren();
    const refs = this.graph.getDocument().referenceImages;
    if (refs.length === 0) {
      const empty = document.createElement('div');
      empty.id = 'vs-ref-empty';
      empty.textContent = 'No reference images yet. Import an image to trace over.';
      empty.style.cssText = 'color: #64748b; font-size: 13px; font-style: italic;';
      this.listEl.appendChild(empty);
      return;
    }

    const selectedId = this.selection.selectedReferenceId;
    refs.forEach((ref, index) => {
      this.listEl.appendChild(this.buildItem(ref, index, selectedId === ref.id));
    });
  }

  /** Build one list item for a reference image. */
  private buildItem(ref: ReferenceImage, index: number, selected: boolean): HTMLElement {
    const item = document.createElement('div');
    item.setAttribute('data-ref-id', ref.id);
    if (selected) item.classList.add('vs-ref-item-selected');
    item.style.cssText = `
      display: flex; flex-direction: column; gap: 6px;
      padding: 8px; border-radius: 6px;
      border: 1px solid ${selected ? '#2563eb' : '#cbd5e1'};
      background: ${selected ? '#eff6ff' : '#ffffff'};
    `;

    const header = document.createElement('button');
    header.type = 'button';
    header.textContent = `Ref ${index + 1} · ${Math.round(ref.width)}×${Math.round(ref.height)}`;
    header.style.cssText =
      'padding: 0; border: none; background: transparent; text-align: left; ' +
      'font-size: 13px; font-weight: 600; color: #0f172a; cursor: pointer;';
    header.addEventListener('click', () => this.selection.selectReference(ref.id));
    item.appendChild(header);

    // Opacity slider (one history entry per drag gesture).
    const opacityRow = document.createElement('div');
    opacityRow.style.cssText = 'display: flex; align-items: center; gap: 6px;';
    const opacityLabel = document.createElement('label');
    opacityLabel.textContent = 'Opacity';
    opacityLabel.style.cssText = 'font-size: 12px; color: #475569; font-weight: 600;';
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '100';
    slider.step = '1';
    slider.value = String(Math.round(ref.opacity * 100));
    slider.style.cssText = 'flex: 1 1 auto; min-width: 0;';
    const opacityValue = document.createElement('span');
    opacityValue.textContent = `${slider.value}%`;
    opacityValue.style.cssText =
      'font-size: 12px; color: #64748b; min-width: 34px; text-align: right;';
    opacityRow.appendChild(opacityLabel);
    opacityRow.appendChild(slider);
    opacityRow.appendChild(opacityValue);
    item.appendChild(opacityRow);

    slider.addEventListener('input', () => {
      this.beginInputTxn(slider);
      this.graph.updateReferenceImage(ref.id, { opacity: Number(slider.value) / 100 });
      opacityValue.textContent = `${slider.value}%`;
    });
    slider.addEventListener('change', () => this.endInputTxn(slider));
    slider.addEventListener('blur', () => this.endInputTxn(slider));

    // Action buttons.
    const buttons = document.createElement('div');
    buttons.style.cssText = 'display: flex; flex-wrap: wrap; gap: 5px;';
    const smallBtn = (label: string, handler: () => void): void => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.style.cssText =
        'padding: 4px 8px; font-size: 12px; border: 1px solid #94a3b8; ' +
        'border-radius: 6px; background: #ffffff; color: #0f172a; cursor: pointer;';
      b.addEventListener('click', handler);
      buttons.appendChild(b);
    };

    smallBtn(ref.locked ? 'Unlock' : 'Lock', () => {
      const current = this.graph.getReferenceImage(ref.id);
      if (!current) return;
      this.graph.setReferenceImageLocked(ref.id, !current.locked);
    });
    smallBtn(ref.visible ? 'Hide' : 'Show', () => {
      const current = this.graph.getReferenceImage(ref.id);
      if (!current) return;
      this.graph.setReferenceImageVisibility(ref.id, !current.visible);
    });
    smallBtn('Behind', () => this.graph.sendReferenceImageBehindElements(ref.id));
    smallBtn('Front', () => this.graph.bringReferenceImageToFront(ref.id));
    smallBtn('Delete', () => {
      this.graph.removeReferenceImage(ref.id);
      if (this.selection.selectedReferenceId === ref.id) this.selection.clear();
    });
    item.appendChild(buttons);

    return item;
  }

  /** Get the underlying root element (for layout). */
  getElement(): HTMLElement {
    return this.root;
  }
}
