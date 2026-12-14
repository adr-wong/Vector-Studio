/**
 * host/ui/panels/export-dialog.ts — Phase 5 T4: modal export dialog offering
 * all five formats (SVG / PNG / WebP / JPEG / PDF) with per-format settings.
 *
 * **Quick-path decision** (plan/phase-05-work-breakdown.md § "Export dialog",
 * recorded here at T4; superseded by T-V3 / ticket 032, decision #1 = Rama A,
 * 2026-12-12): the header now has a SINGLE `Export…` button that opens this
 * dialog — the former direct `Export SVG` button was removed when the header
 * was collapsed. The fallback (one button opening the dialog) is no longer
 * pending: it is the current UI. The dialog carries the empty-document guard
 * (`refreshValidity` → confirm disabled + message in `vs-export-error`) and
 * SVG is the default format (`vs-export-format-svg` comes `checked`).
 *
 * Rules honored here:
 *
 * - **New `vs-*` ids / `data-*` attributes only** — every pre-existing id is
 *   frozen (ui-redesign constraint).
 * - **A broken file is never downloaded**: every failure shows a Spanish
 *   message in `vs-export-error` and returns before any Blob/object URL/anchor
 *   exists (spec 09 error matrix).
 * - **Accessibility floor without libraries**: Esc closes the dialog, focus
 *   moves into the dialog on open and returns to the opener on close.
 *
 * Settings are split into per-format panels: raster carries the 1x–4x scale
 * buttons, explicit width×height inputs with aspect lock (default ON), the
 * quality slider (WebP/JPEG only) and the JPEG background colour input
 * (default `#ffffff`); PDF shows a read-only document-size note. The
 * include-references checkbox (`vs-export-refs`, default OFF) lives in a
 * common row that stays visible for every format — see the deviation note.
 *
 * **Plan deviation (minor; T7 records it as evidence):**
 * plan/phase-05-work-breakdown.md § "Export dialog" only placed the
 * include-references checkbox in the SVG panel. Spec 09
 * (specs/09-export-formats.md:26) requires the reference image to appear in
 * raster/PDF exports when the setting is on, and the verification recipes
 * (plan/phase-05-verification.md § "References — default OFF everywhere")
 * exercise the toggle for PNG and PDF as well. The checkbox therefore moved
 * out of the SVG panel into a shared row visible regardless of the selected
 * format, keeping the same id (`vs-export-refs`) and the same OFF default;
 * the three serializers now all receive `includeReferenceImages`.
 *
 * Strict TypeScript. No `any`.
 */

import type { DocumentGraph } from '../../scene-graph/graph.js';
import type { Document } from '../../../shared/model.js';
import { errorMessage } from '../../../shared/errors.js';
import { isCssColor } from '../../../shared/color.js';
import { downloadBlob, slugify } from '../download.js';
import { serializeDocumentToSvg } from '../export.js';
import { serializeDocumentToPdf } from '../pdf-export.js';
import {
  RasterExportError,
  assertWebP,
  buildSvgDataUrl,
  canvasToBlob,
  renderSvgToCanvas,
  resolveRasterDimensions,
  shouldFlattenBackground,
  validateJpegBackground,
} from '../raster-export.js';
import type { RasterDimensions, RasterScale, WebPProbe } from '../raster-export.js';

/** The five export formats offered by the dialog (spec 09). */
export type ExportFormat = 'svg' | 'png' | 'webp' | 'jpeg' | 'pdf';

/** Display order of the format selector (also the tab order of the radios). */
const FORMATS: readonly ExportFormat[] = ['svg', 'png', 'webp', 'jpeg', 'pdf'];

/** Selector labels: value = format key, text = UI label. */
const FORMAT_LABELS = {
  svg: 'SVG',
  png: 'PNG',
  webp: 'WebP',
  jpeg: 'JPEG',
  pdf: 'PDF',
} as const satisfies Readonly<Record<ExportFormat, string>>;

/** Raster MIME types per raster format key. */
const RASTER_MIME = {
  png: 'image/png',
  webp: 'image/webp',
  jpeg: 'image/jpeg',
} as const satisfies Readonly<Record<'png' | 'webp' | 'jpeg', string>>;

/** Download extensions per raster format key (JPEG ships as `.jpg`). */
const RASTER_EXTENSION = {
  png: 'png',
  webp: 'webp',
  jpeg: 'jpg',
} as const satisfies Readonly<Record<'png' | 'webp' | 'jpeg', string>>;

/** Discrete scale factors offered by the dialog (spec 09: 1x–4x). */
const SCALE_FACTORS: readonly RasterScale[] = [1, 2, 3, 4];

/** Default quality slider value (0–1) for WebP/JPEG. */
const DEFAULT_QUALITY = '0.9';

/**
 * Message shown (with the confirm button disabled) for an empty document.
 * The header (app.ts) no longer has a direct `Export SVG` button — it has a
 * single `Export…` button that opens this dialog — so the message is shown
 * here, in `#vs-export-error`, whenever the dialog's empty-document guard
 * trips.
 */
export const EMPTY_DOCUMENT_MESSAGE = 'El documento está vacío: no hay elementos que exportar.';

/**
 * Message shown (with the confirm button disabled) when an explicit raster
 * size is zero, negative or non-finite — the dialog-level wording of the
 * `invalid-dimension` row of the error matrix.
 */
const INVALID_DIMENSIONS_MESSAGE =
  'Dimensiones de exportación inválidas: deben ser números finitos mayores que 0.';

/** Whether the format runs through the raster pipeline (PNG / WebP / JPEG). */
function isRasterFormat(format: ExportFormat): boolean {
  return format === 'png' || format === 'webp' || format === 'jpeg';
}

/** Parse an explicit dimension input: empty → `null`, else `Number(...)` (NaN fails downstream). */
function parseDimension(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  return Number(trimmed);
}

/** Round a mirrored dimension to at most 2 decimals for the mirrored input. */
function formatRounded(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** Failure → user-facing Spanish text (raster errors keep their typed message). */
function exportErrorMessage(err: unknown): string {
  if (err instanceof RasterExportError) return err.message;
  return `No se pudo exportar: ${errorMessage(err)}`;
}

/**
 * Blob → object URL → anchor download (the export.ts/download.ts recipe, but
 * binary: `downloadBlob` only accepts strings and T4 may not modify
 * download.ts). Same order as `downloadBlob`: create, click, remove, revoke.
 */
function downloadBinary(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export interface ExportDialogOptions {
  /** Document source; read at export time, never mutated by the dialog. */
  readonly graph: DocumentGraph;
  /** Mount point for the modal (default `document.body`). */
  readonly container?: HTMLElement;
  /** Injectable WebP feature probe so tests can simulate either browser. */
  readonly webpProbe?: WebPProbe;
}

const OVERLAY_STYLE = `
  position: fixed; inset: 0; z-index: 1000;
  display: flex; align-items: center; justify-content: center;
  background: rgba(15, 23, 42, 0.45);
`;

const PANEL_STYLE = `
  background: #ffffff; color: #0f172a; border: 1px solid #cbd5e1;
  border-radius: 10px; box-shadow: 0 12px 32px rgba(15, 23, 42, 0.25);
  padding: 14px 16px; min-width: 320px; max-width: 420px;
  display: flex; flex-direction: column; gap: 10px; font-size: 13px;
`;

const INPUT_STYLE = `
  padding: 4px 6px; font-size: 12px; border: 1px solid #94a3b8;
  border-radius: 6px; width: 72px;
`;

const BTN_STYLE = `
  padding: 5px 10px; font-size: 12px; border: 1px solid #94a3b8;
  border-radius: 6px; background: #ffffff; color: #0f172a; cursor: pointer;
`;

const PRIMARY_BTN_STYLE = `
  padding: 5px 12px; font-size: 12px; border: 1px solid #2563eb;
  border-radius: 6px; background: #2563eb; color: #ffffff; cursor: pointer;
`;

const ROW_STYLE = 'display: flex; gap: 8px; align-items: center; flex-wrap: wrap;';

const LABEL_STYLE = 'font-size: 12px; color: #475569; font-weight: 600;';

/**
 * Modal export dialog (Phase 5 T4). Construct once; call {@link ExportDialog.open}
 * from the header `Export…` button. All state is per-instance and read from
 * the DOM controls at export time.
 */
export class ExportDialog {
  private readonly graph: DocumentGraph;
  private readonly webpProbe?: WebPProbe;

  private readonly root: HTMLDivElement;
  private readonly rasterPanel: HTMLDivElement;
  private readonly pdfPanel: HTMLDivElement;
  private readonly qualityRow: HTMLLabelElement;
  private readonly jpegBgRow: HTMLLabelElement;
  private readonly refsInput: HTMLInputElement;
  private readonly scaleButtons = new Map<RasterScale, HTMLButtonElement>();
  private readonly widthInput: HTMLInputElement;
  private readonly heightInput: HTMLInputElement;
  private readonly aspectLockInput: HTMLInputElement;
  private readonly qualityInput: HTMLInputElement;
  private readonly jpegBgInput: HTMLInputElement;
  private readonly pdfNote: HTMLParagraphElement;
  private readonly errorBox: HTMLDivElement;
  private readonly confirmBtn: HTMLButtonElement;

  /** Currently selected format (mirrors the checked `data-format` radio). */
  private format: ExportFormat = 'svg';
  /** Active raster scale (1x–4x); cleared inputs mean "use this scale". */
  private scale: RasterScale = 1;

  private opened = false;
  private running = false;
  private opener: HTMLElement | null = null;
  /** Message currently displayed in `vs-export-error` (null when clean). */
  private currentError: string | null = null;

  constructor(options: ExportDialogOptions) {
    this.graph = options.graph;
    this.webpProbe = options.webpProbe;
    const container = options.container ?? document.body;

    const root = document.createElement('div');
    root.id = 'vs-export-dialog';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'vs-export-dialog-title');
    root.tabIndex = -1;
    root.style.cssText = `${OVERLAY_STYLE} display: none;`;

    const panel = document.createElement('div');
    panel.className = 'vs-export-dialog-panel';
    panel.style.cssText = PANEL_STYLE;

    const title = document.createElement('h2');
    title.id = 'vs-export-dialog-title';
    title.textContent = 'Exportar';
    title.style.cssText = 'margin: 0; font-size: 15px; color: #0f172a;';
    panel.appendChild(title);

    // --- Format selector: five radios, each carrying `data-format`. ---
    const fieldset = document.createElement('fieldset');
    fieldset.style.cssText =
      'border: 1px solid #cbd5e1; border-radius: 8px; margin: 0; padding: 4px 8px 8px;';
    const legend = document.createElement('legend');
    legend.textContent = 'Formato';
    legend.style.cssText = 'font-size: 12px; color: #475569; font-weight: 600;';
    fieldset.appendChild(legend);
    for (const format of FORMATS) {
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.id = `vs-export-format-${format}`;
      radio.name = 'vs-export-format';
      radio.dataset.format = format;
      radio.checked = format === 'svg';
      radio.addEventListener('change', () => {
        if (radio.checked) this.selectFormat(format);
      });
      const label = document.createElement('label');
      label.htmlFor = radio.id;
      label.textContent = FORMAT_LABELS[format];
      label.style.cssText = 'margin-right: 10px; font-size: 13px; cursor: pointer;';
      fieldset.appendChild(radio);
      fieldset.appendChild(label);
    }
    panel.appendChild(fieldset);

    // --- Common row: include-references checkbox (default OFF). Not part of
    // any per-format panel — spec 09:26 and the verification recipes need the
    // setting for every format (see the module JSDoc deviation note). ---
    const refsLabel = document.createElement('label');
    refsLabel.id = 'vs-export-refs-row';
    refsLabel.style.cssText = `${ROW_STYLE} cursor: pointer;`;
    const refsInput = document.createElement('input');
    refsInput.type = 'checkbox';
    refsInput.id = 'vs-export-refs';
    refsInput.checked = false;
    refsInput.addEventListener('change', () => this.refreshValidity());
    refsLabel.appendChild(refsInput);
    refsLabel.appendChild(document.createTextNode(' Incluir imágenes de referencia'));
    panel.appendChild(refsLabel);

    // --- Raster panel: scale, explicit size + aspect lock, quality, JPEG bg. ---
    const rasterPanel = document.createElement('div');
    rasterPanel.id = 'vs-export-panel-raster';
    rasterPanel.style.display = 'none';

    const scaleRow = document.createElement('div');
    scaleRow.style.cssText = ROW_STYLE;
    const scaleLabel = document.createElement('span');
    scaleLabel.textContent = 'Escala:';
    scaleLabel.style.cssText = LABEL_STYLE;
    scaleRow.appendChild(scaleLabel);
    for (const factor of SCALE_FACTORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `vs-export-scale-${factor}`;
      btn.dataset.scale = String(factor);
      btn.textContent = `${factor}x`;
      // Ticket 027: state comes from the `.vs-btn` variants (no inline style —
      // it would beat the stylesheet); `syncScaleButtons` flips outline/primary.
      btn.className = 'vs-btn vs-btn--outline';
      btn.addEventListener('click', () => this.setScale(factor));
      scaleRow.appendChild(btn);
      this.scaleButtons.set(factor, btn);
    }
    this.syncScaleButtons();
    rasterPanel.appendChild(scaleRow);

    const sizeRow = document.createElement('div');
    sizeRow.style.cssText = ROW_STYLE;
    const widthLabel = document.createElement('label');
    widthLabel.style.cssText = 'font-size: 12px; color: #475569;';
    widthLabel.textContent = 'Ancho ';
    const widthInput = document.createElement('input');
    widthInput.type = 'number';
    widthInput.id = 'vs-export-width';
    widthInput.min = '1';
    widthInput.step = '1';
    widthInput.placeholder = 'auto';
    widthInput.style.cssText = INPUT_STYLE;
    widthInput.addEventListener('input', () => {
      this.syncHeightFromWidth();
      this.refreshValidity();
    });
    widthLabel.appendChild(widthInput);
    const heightLabel = document.createElement('label');
    heightLabel.style.cssText = 'font-size: 12px; color: #475569;';
    heightLabel.textContent = 'Alto ';
    const heightInput = document.createElement('input');
    heightInput.type = 'number';
    heightInput.id = 'vs-export-height';
    heightInput.min = '1';
    heightInput.step = '1';
    heightInput.placeholder = 'auto';
    heightInput.style.cssText = INPUT_STYLE;
    heightInput.addEventListener('input', () => {
      this.syncWidthFromHeight();
      this.refreshValidity();
    });
    heightLabel.appendChild(heightInput);
    const aspectLabel = document.createElement('label');
    aspectLabel.style.cssText = 'font-size: 12px; color: #475569; cursor: pointer;';
    const aspectLockInput = document.createElement('input');
    aspectLockInput.type = 'checkbox';
    aspectLockInput.id = 'vs-export-aspect-lock';
    aspectLockInput.checked = true;
    aspectLabel.appendChild(aspectLockInput);
    aspectLabel.appendChild(document.createTextNode(' Relación de aspecto'));
    sizeRow.appendChild(widthLabel);
    sizeRow.appendChild(heightLabel);
    sizeRow.appendChild(aspectLabel);
    rasterPanel.appendChild(sizeRow);

    const qualityRow = document.createElement('label');
    qualityRow.id = 'vs-export-quality-row';
    qualityRow.style.cssText = `${ROW_STYLE} display: none; cursor: pointer;`;
    qualityRow.appendChild(document.createTextNode('Calidad '));
    const qualityInput = document.createElement('input');
    qualityInput.type = 'range';
    qualityInput.id = 'vs-export-quality';
    qualityInput.min = '0';
    qualityInput.max = '1';
    qualityInput.step = '0.05';
    qualityInput.value = DEFAULT_QUALITY;
    qualityInput.style.cssText = 'flex: 1; min-width: 120px;';
    qualityRow.appendChild(qualityInput);
    rasterPanel.appendChild(qualityRow);

    const jpegBgRow = document.createElement('label');
    jpegBgRow.id = 'vs-export-jpeg-bg-row';
    jpegBgRow.style.cssText = `${ROW_STYLE} display: none; cursor: pointer;`;
    jpegBgRow.appendChild(document.createTextNode('Fondo JPEG '));
    const jpegBgInput = document.createElement('input');
    jpegBgInput.type = 'color';
    jpegBgInput.id = 'vs-export-jpeg-bg';
    jpegBgInput.value = '#ffffff';
    jpegBgInput.style.cssText = 'width: 48px; height: 24px; padding: 0; border: none;';
    jpegBgRow.appendChild(jpegBgInput);
    rasterPanel.appendChild(jpegBgRow);
    panel.appendChild(rasterPanel);

    // --- PDF panel: read-only size note (document size in pt, 1px = 1pt). ---
    const pdfPanel = document.createElement('div');
    pdfPanel.id = 'vs-export-panel-pdf';
    pdfPanel.style.display = 'none';
    const pdfNote = document.createElement('p');
    pdfNote.id = 'vs-export-pdf-note';
    pdfNote.style.cssText = 'margin: 0; font-size: 12px; color: #475569;';
    pdfPanel.appendChild(pdfNote);
    panel.appendChild(pdfPanel);

    // --- Error area + actions. ---
    const errorBox = document.createElement('div');
    errorBox.id = 'vs-export-error';
    errorBox.setAttribute('role', 'alert');
    errorBox.style.cssText = `
      display: none; font-size: 12px; color: #b91c1c; background: #fef2f2;
      border: 1px solid #fecaca; border-radius: 6px; padding: 6px 8px;
    `;
    panel.appendChild(errorBox);

    const actions = document.createElement('div');
    actions.style.cssText = 'display: flex; gap: 8px; justify-content: flex-end;';
    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.id = 'vs-export-confirm';
    confirmBtn.textContent = 'Exportar';
    confirmBtn.style.cssText = PRIMARY_BTN_STYLE;
    confirmBtn.addEventListener('click', () => {
      void this.handleConfirm();
    });
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.id = 'vs-export-close';
    closeBtn.textContent = 'Cancelar';
    closeBtn.style.cssText = BTN_STYLE;
    closeBtn.addEventListener('click', () => this.close());
    actions.appendChild(confirmBtn);
    actions.appendChild(closeBtn);
    panel.appendChild(actions);

    root.appendChild(panel);
    container.appendChild(root);

    this.root = root;
    this.rasterPanel = rasterPanel;
    this.pdfPanel = pdfPanel;
    this.qualityRow = qualityRow;
    this.jpegBgRow = jpegBgRow;
    this.refsInput = refsInput;
    this.widthInput = widthInput;
    this.heightInput = heightInput;
    this.aspectLockInput = aspectLockInput;
    this.qualityInput = qualityInput;
    this.jpegBgInput = jpegBgInput;
    this.pdfNote = pdfNote;
    this.errorBox = errorBox;
    this.confirmBtn = confirmBtn;

    // Populate the read-only PDF size note up front (refreshed on open/change).
    this.updatePdfNote();

    // Keep validity/size fresh while the dialog is open.
    this.graph.addEventListener('change', this.onGraphChange);
  }

  /** Whether the dialog is currently visible. */
  get isOpen(): boolean {
    return this.opened;
  }

  /**
   * Show the modal: focus enters the dialog, validity is refreshed (an empty
   * document disables the confirm button and shows its message) and the Esc
   * listener is registered. `opener` receives the focus back on close.
   */
  open(opener?: HTMLElement | null): void {
    if (this.opened) return;
    const candidate =
      opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    this.opener = candidate;
    this.opened = true;
    this.root.style.display = 'flex';
    document.addEventListener('keydown', this.onDocumentKeyDown);
    this.clearError();
    this.updatePdfNote();
    this.refreshValidity();
    this.root.focus();
  }

  /** Hide the modal and return focus to the element that opened it. */
  close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.root.style.display = 'none';
    document.removeEventListener('keydown', this.onDocumentKeyDown);
    const opener = this.opener;
    this.opener = null;
    opener?.focus();
  }

  /** Esc closes the dialog (keyboard floor; focus lives inside while open). */
  private readonly onDocumentKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    this.close();
  };

  /** Document changed while open: size note and empty-state stay current. */
  private readonly onGraphChange = (): void => {
    if (!this.opened) return;
    this.updatePdfNote();
    this.refreshValidity();
  };

  /** Swap the visible settings panel for the selected format. */
  private selectFormat(format: ExportFormat): void {
    this.format = format;
    const raster = isRasterFormat(format);
    this.rasterPanel.style.display = raster ? 'block' : 'none';
    this.pdfPanel.style.display = format === 'pdf' ? 'block' : 'none';
    this.qualityRow.style.display = format === 'webp' || format === 'jpeg' ? 'flex' : 'none';
    this.jpegBgRow.style.display = format === 'jpeg' ? 'flex' : 'none';
    this.refreshValidity();
  }

  /**
   * Ticket 027: visible state of the scale selector — `aria-pressed` plus the
   * `.vs-btn--primary` variant (its background is the reserved accent token
   * `--vs-accent`, per ticket 037's colour discipline) on the active factor;
   * the remaining buttons keep `.vs-btn--outline`.
   */
  private syncScaleButtons(): void {
    for (const [factor, btn] of this.scaleButtons) {
      const active = factor === this.scale;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.classList.toggle('vs-btn--primary', active);
      btn.classList.toggle('vs-btn--outline', !active);
    }
  }

  /** Pick a scale factor; explicit size inputs are cleared so it applies. */
  private setScale(scale: RasterScale): void {
    this.scale = scale;
    this.widthInput.value = '';
    this.heightInput.value = '';
    this.syncScaleButtons();
    this.refreshValidity();
  }

  /** Aspect lock: the width drives the height from the document ratio. */
  private syncHeightFromWidth(): void {
    if (!this.aspectLockInput.checked) return;
    const width = Number(this.widthInput.value);
    if (this.widthInput.value.trim() === '' || !Number.isFinite(width) || width <= 0) return;
    const doc = this.graph.getDocument();
    if (doc.width <= 0) return;
    this.heightInput.value = formatRounded((width * doc.height) / doc.width);
  }

  /** Aspect lock: the height drives the width from the document ratio. */
  private syncWidthFromHeight(): void {
    if (!this.aspectLockInput.checked) return;
    const height = Number(this.heightInput.value);
    if (this.heightInput.value.trim() === '' || !Number.isFinite(height) || height <= 0) return;
    const doc = this.graph.getDocument();
    if (doc.height <= 0) return;
    this.widthInput.value = formatRounded((height * doc.width) / doc.height);
  }

  /** Refresh the read-only PDF size note (document size in pt). */
  private updatePdfNote(): void {
    const doc = this.graph.getDocument();
    this.pdfNote.textContent =
      `Tamaño del documento: ${doc.width} × ${doc.height} pt (1 px = 1 pt). ` +
      'PDF vectorial, sin tamaño de papel fijo.';
  }

  /**
   * Exportable content for the CURRENT format: visible elements always count;
   * visible reference images count when the shared refs checkbox is ON — the
   * setting now feeds the SVG, raster and PDF serializers alike (spec 09:26).
   */
  private exportableCount(): number {
    const doc = this.graph.getDocument();
    let count = doc.elements.filter((element) => element.visible).length;
    if (this.refsInput.checked) {
      count += doc.referenceImages.filter((ref) => ref.visible).length;
    }
    return count;
  }

  /**
   * Resolve the raster output size for the current inputs (scale vs explicit
   * width×height + aspect lock); throws `RasterExportError` on any guard.
   */
  private resolveDimensions(doc: Document): RasterDimensions {
    return resolveRasterDimensions({
      docWidth: doc.width,
      docHeight: doc.height,
      scale: this.scale,
      width: parseDimension(this.widthInput.value),
      height: parseDimension(this.heightInput.value),
      aspectLock: this.aspectLockInput.checked,
    });
  }

  /**
   * Error-matrix row "zero / negative / non-finite explicit dimensions":
   * delegate to the raster guard and report only `invalid-dimension` (confirm
   * disabled + message). `canvas-too-large` is deliberately NOT reported here —
   * that row is a message-only, on-export error (no file), not a disabled
   * confirm. Applies to the raster formats only: the size inputs are hidden
   * for SVG/PDF and must not block those exports.
   */
  private invalidDimensionsMessage(): string | null {
    try {
      this.resolveDimensions(this.graph.getDocument());
      return null;
    } catch (err) {
      if (err instanceof RasterExportError && err.code === 'invalid-dimension') {
        return INVALID_DIMENSIONS_MESSAGE;
      }
      return null;
    }
  }

  /**
   * Empty document → confirm disabled + message; unusable explicit raster
   * sizes → confirm disabled + message; otherwise the confirm button follows
   * the running flag and a stale empty/size message clears itself.
   */
  private refreshValidity(): void {
    const count = this.exportableCount();
    const invalidSize = isRasterFormat(this.format) ? this.invalidDimensionsMessage() : null;
    this.confirmBtn.disabled = count === 0 || invalidSize !== null || this.running;
    if (count === 0) {
      this.showError(EMPTY_DOCUMENT_MESSAGE);
    } else if (invalidSize !== null) {
      this.showError(invalidSize);
    } else if (
      this.currentError === EMPTY_DOCUMENT_MESSAGE ||
      this.currentError === INVALID_DIMENSIONS_MESSAGE
    ) {
      this.clearError();
    }
  }

  private showError(message: string): void {
    this.currentError = message;
    this.errorBox.textContent = message;
    this.errorBox.style.display = 'block';
  }

  private clearError(): void {
    this.currentError = null;
    this.errorBox.textContent = '';
    this.errorBox.style.display = 'none';
  }

  /**
   * Confirm click: run the export for the selected format. Any failure shows
   * its message and skips the download entirely; success closes the dialog.
   */
  private async handleConfirm(): Promise<void> {
    if (this.confirmBtn.disabled || this.running) return;
    this.clearError();
    this.running = true;
    this.confirmBtn.disabled = true;
    try {
      await this.runExport();
      this.close();
    } catch (err) {
      this.showError(exportErrorMessage(err));
    } finally {
      this.running = false;
      this.refreshValidity();
    }
  }

  /** Dispatch to the serializer/encoder of the selected format. */
  private async runExport(): Promise<void> {
    const doc = this.graph.getDocument();
    const format = this.format;
    if (format === 'svg') {
      const svg = serializeDocumentToSvg(doc, {
        includeReferenceImages: this.refsInput.checked,
      });
      const filename = `${slugify(doc.metadata.title, 'document')}.svg`;
      downloadBlob(svg, filename, 'image/svg+xml');
      return;
    }
    if (format === 'pdf') {
      await this.runPdf(doc);
      return;
    }
    await this.runRaster(doc, format);
  }

  /**
   * PNG / WebP / JPEG pipeline: guards first (WebP support, JPEG background,
   * dimensions), then serialize (static, no background) → data URL → canvas →
   * blob → download. Every guard throws before a Blob/object URL exists.
   */
  private async runRaster(doc: Document, format: 'png' | 'webp' | 'jpeg'): Promise<void> {
    const mimeType = RASTER_MIME[format];
    const extension = RASTER_EXTENSION[format];

    if (format === 'webp') {
      assertWebP(this.webpProbe);
    }

    let background = '#ffffff';
    if (format === 'jpeg') {
      background = validateJpegBackground(this.jpegBgInput.value);
      if (!isCssColor(background)) {
        throw new RasterExportError(
          'invalid-jpeg-background',
          `El color de fondo de JPEG "${background}" no es válido: usa un valor como #ffffff.`,
        );
      }
    }

    const size = this.resolveDimensions(doc);

    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Este navegador no ofrece un lienzo 2D: no se pudo preparar la exportación.');
    }

    // Static base state, alpha preserved; JPEG is flattened on the canvas.
    // Reference images follow the shared checkbox (spec 09:26 — raster too).
    const svg = serializeDocumentToSvg(doc, {
      includeAnimations: false,
      background: 'none',
      includeReferenceImages: this.refsInput.checked,
    });
    const svgUrl = buildSvgDataUrl(svg);

    if (shouldFlattenBackground(mimeType)) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, size.width, size.height);
    }
    await renderSvgToCanvas(svgUrl, size.width, size.height, ctx);

    const quality = Number(this.qualityInput.value);
    const blob = await canvasToBlob(canvas, mimeType, quality);
    downloadBinary(blob, `${slugify(doc.metadata.title, 'document')}.${extension}`);
  }

  /**
   * Vector PDF → bytes → Blob → download (white page default; reference
   * images follow the shared checkbox — spec 09:26, PDF included).
   */
  private async runPdf(doc: Document): Promise<void> {
    const bytes = await serializeDocumentToPdf(doc, {
      includeReferenceImages: this.refsInput.checked,
    });
    // `slice()` copy: BlobPart needs `Uint8Array<ArrayBuffer>` (TS 5.9 lib),
    // while the serializer's `Uint8Array` is typed over `ArrayBufferLike`.
    const blob = new Blob([bytes.slice()], { type: 'application/pdf' });
    downloadBinary(blob, `${slugify(doc.metadata.title, 'document')}.pdf`);
  }
}
