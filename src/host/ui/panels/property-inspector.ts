/**
 * host/ui/panels/property-inspector.ts — Property inspector: live-edit fill, stroke,
 * opacity, font, and coordinates of the selected element.
 *
 * Strict TypeScript. No `any`.
 */

import type { DocumentGraph } from '../../scene-graph/graph.js';
import type { Selection } from '../../scene-graph/selection.js';
import { getElementBounds } from '../../scene-graph/transform.js';
import type { ElementProperties } from '../../../shared/model.js';
import { PathEditor } from './path-editor.js';
import { PolygonEditor } from './polygon-editor.js';
import { AnimationEditor } from './animation-editor.js';

export interface PropertyInspectorOptions {
  container: HTMLElement;
}

export class PropertyInspector {
  private readonly container: HTMLElement;
  private readonly root: HTMLElement;

  private graph: DocumentGraph;
  private selection: Selection;

  // Inputs.
  private fillInput: HTMLInputElement;
  private strokeInput: HTMLInputElement;
  private strokeWidthInput: HTMLInputElement;
  private opacityInput: HTMLInputElement;
  private fontFamilyInput: HTMLInputElement;
  private fontSizeInput: HTMLInputElement;
  private contentInput: HTMLInputElement;
  private xInput: HTMLInputElement;
  private yInput: HTMLInputElement;
  private widthInput: HTMLInputElement;
  private heightInput: HTMLInputElement;
  private widthWrap!: HTMLDivElement;
  private heightWrap!: HTMLDivElement;
  private fontFamilyWrap!: HTMLDivElement;
  private fontSizeWrap!: HTMLDivElement;
  private contentWrap!: HTMLDivElement;

  private fieldsEl!: HTMLDivElement;
  private pathEditor!: PathEditor;
  private polygonEditor!: PolygonEditor;
  private animationEditor!: AnimationEditor;

  private updating = false; // guard against feedback loops

  private openTxnFor: HTMLInputElement | null = null;

  constructor(options: PropertyInspectorOptions, graph: DocumentGraph, selection: Selection) {
    this.container = options.container;
    this.graph = graph;
    this.selection = selection;

    this.root = document.createElement('div');
    this.root.style.cssText = `
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 12px;
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      min-width: 240px;
    `;

    this.fillInput = this.colorInput('Fill');
    this.strokeInput = this.colorInput('Stroke');
    this.strokeWidthInput = this.numberInput('Stroke width', 0);
    this.opacityInput = this.rangeInput('Opacity', 0, 1, 0.01);
    this.fontFamilyInput = this.textInput('Font family');
    this.fontSizeInput = this.numberInput('Font size', 1);
    this.contentInput = this.textInput('Text content');
    this.xInput = this.numberInput('X', 0);
    this.yInput = this.numberInput('Y', 0);
    this.widthInput = this.numberInput('Width', 0);
    this.heightInput = this.numberInput('Height', 0);

    this.build();
    this.pathEditor = new PathEditor(this.fieldsEl, this.graph);
    this.polygonEditor = new PolygonEditor(this.fieldsEl, this.graph);
    this.animationEditor = new AnimationEditor(this.fieldsEl, this.graph);
    this.container.appendChild(this.root);

    this.graph.addEventListener('change', () => this.refresh());
    this.graph.addEventListener('selectionchange', () => this.refresh());
    this.refresh();
  }

  private build(): void {
    const title = document.createElement('h3');
    title.textContent = 'Properties';
    title.style.cssText = 'margin: 0 0 10px 0; font-size: 16px; color: #0f172a;';
    this.root.appendChild(title);

    const empty = document.createElement('div');
    empty.textContent = 'Select an element to edit properties.';
    empty.id = 'vs-prop-empty';
    empty.style.cssText = 'color: #64748b; font-size: 13px; font-style: italic;';
    this.root.appendChild(empty);

    const fields = document.createElement('div');
    fields.id = 'vs-prop-fields';
    fields.style.cssText = 'display: flex; flex-direction: column; gap: 8px;';
    fields.style.display = 'none';
    this.root.appendChild(fields);
    this.fieldsEl = fields;

    const addField = (label: string, input: HTMLInputElement): HTMLDivElement => {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'display: flex; flex-direction: column; gap: 4px;';
      const lab = document.createElement('label');
      lab.textContent = label;
      lab.style.cssText = 'font-size: 12px; color: #475569; font-weight: 600;';
      input.style.cssText = `
        padding: 6px 8px; font-size: 13px; border: 1px solid #94a3b8;
        border-radius: 6px; background: #ffffff;
      `;
      wrap.appendChild(lab);
      wrap.appendChild(input);
      fields.appendChild(wrap);
      return wrap;
    };

    addField('Fill', this.fillInput);
    addField('Stroke', this.strokeInput);
    addField('Stroke width', this.strokeWidthInput);
    addField('Opacity', this.opacityInput);
    this.fontFamilyWrap = addField('Font family', this.fontFamilyInput);
    this.fontSizeWrap = addField('Font size', this.fontSizeInput);
    this.contentWrap = addField('Text content', this.contentInput);
    addField('X', this.xInput);
    addField('Y', this.yInput);
    this.widthWrap = addField('Width', this.widthInput);
    this.heightWrap = addField('Height', this.heightInput);

    // Wire inputs -> graph.
    this.fillInput.addEventListener('input', () => {
      this.beginInputTxn(this.fillInput);
      this.apply({ fill: this.fillInput.value });
    });
    this.strokeInput.addEventListener('input', () => {
      this.beginInputTxn(this.strokeInput);
      this.apply({ stroke: this.strokeInput.value });
    });
    this.strokeWidthInput.addEventListener('input', () => {
      this.beginInputTxn(this.strokeWidthInput);
      this.apply({ 'stroke-width': Number(this.strokeWidthInput.value) || 0 });
    });
    this.opacityInput.addEventListener('input', () => {
      this.beginInputTxn(this.opacityInput);
      this.apply({ opacity: Number(this.opacityInput.value) });
    });
    this.fontFamilyInput.addEventListener('input', () => {
      this.beginInputTxn(this.fontFamilyInput);
      this.applyFont({ family: this.fontFamilyInput.value });
    });
    this.fontSizeInput.addEventListener('input', () => {
      this.beginInputTxn(this.fontSizeInput);
      this.applyFont({ size: Number(this.fontSizeInput.value) || undefined });
    });
    this.contentInput.addEventListener('input', () => {
      this.beginInputTxn(this.contentInput);
      this.applyContent(this.contentInput.value);
    });
    this.xInput.addEventListener('input', () => {
      this.beginInputTxn(this.xInput);
      this.applyCoord({ x: Number(this.xInput.value) || 0 });
    });
    this.yInput.addEventListener('input', () => {
      this.beginInputTxn(this.yInput);
      this.applyCoord({ y: Number(this.yInput.value) || 0 });
    });
    this.widthInput.addEventListener('input', () => {
      this.beginInputTxn(this.widthInput);
      this.applyCoord({
        width: Number(this.widthInput.value) || 0,
        height: Number(this.heightInput.value) || 0,
      });
    });
    this.heightInput.addEventListener('input', () => {
      this.beginInputTxn(this.heightInput);
      this.applyCoord({
        width: Number(this.widthInput.value) || 0,
        height: Number(this.heightInput.value) || 0,
      });
    });

    for (const input of [
      this.fillInput,
      this.strokeInput,
      this.strokeWidthInput,
      this.opacityInput,
      this.fontFamilyInput,
      this.fontSizeInput,
      this.contentInput,
      this.xInput,
      this.yInput,
      this.widthInput,
      this.heightInput,
    ]) {
      input.addEventListener('change', () => this.endInputTxn(input));
      input.addEventListener('blur', () => this.endInputTxn(input));
    }

    // Close any open input transaction on pointerdown outside that input. The
    // blur of a focused input fires AFTER canvas pointerdown, which would
    // otherwise merge the inspector edit with the canvas gesture in one entry.
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (this.openTxnFor && e.target !== this.openTxnFor) {
          this.endInputTxn(this.openTxnFor);
        }
      },
      true,
    );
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

  /* ------------------------------------------------------------------ */
  /* Input builders                                                     */
  /* ------------------------------------------------------------------ */

  private colorInput(_label: string): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'color';
    input.style.cssText =
      'padding: 2px; border: none; border-radius: 6px; background: transparent; width: 32px; height: 32px; cursor: pointer;';
    return input;
  }

  private numberInput(_label: string, min: number): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'number';
    input.min = String(min);
    input.step = 'any';
    return input;
  }

  private rangeInput(_label: string, min: number, max: number, step: number): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    return input;
  }

  private textInput(_label: string): HTMLInputElement {
    return document.createElement('input');
  }

  /* ------------------------------------------------------------------ */
  /* Refresh / apply                                                    */
  /* ------------------------------------------------------------------ */

  /** Rebuild the UI from the current selection. */
  private refresh(): void {
    if (this.updating) return;
    const empty = document.getElementById('vs-prop-empty')!;
    const fields = this.fieldsEl;
    const id = this.selection.primary;
    const el = id ? this.graph.getElement(id) : undefined;

    if (!el) {
      empty.style.display = '';
      fields.style.display = 'none';
      this.pathEditor.refresh(null);
      this.polygonEditor.refresh(null);
      this.animationEditor.refresh(null);
      return;
    }
    empty.style.display = 'none';
    fields.style.display = '';

    const p = el.properties;
    this.widthWrap.style.display = '';
    this.heightWrap.style.display = '';
    const isText = el.type === 'text';
    this.fontFamilyWrap.style.display = isText ? '' : 'none';
    this.fontSizeWrap.style.display = isText ? '' : 'none';
    this.contentWrap.style.display = isText ? '' : 'none';
    this.pathEditor.refresh(el.type === 'path' ? el : null);
    this.polygonEditor.refresh(el.type === 'polygon' ? el : null);
    this.animationEditor.refresh(el);
    this.updating = true;
    try {
      this.fillInput.value = p.fill ?? '#000000';
      this.strokeInput.value = p.stroke ?? '#000000';
      this.strokeWidthInput.value = String(p['stroke-width'] ?? 1);
      this.opacityInput.value = String(p.opacity ?? 1);
      this.fontFamilyInput.value = String(p['font-family'] ?? '');
      this.fontSizeInput.value = String(p['font-size'] ?? '');
      this.contentInput.value = String(p.content ?? '');
      const b = getElementBounds(el);
      this.xInput.value = String(b.left);
      this.yInput.value = String(b.top);
      this.widthInput.value = String(b.width);
      this.heightInput.value = String(b.height);
    } finally {
      this.updating = false;
    }
  }

  private apply(styles: ElementProperties): void {
    const id = this.selection.primary;
    if (!id) return;
    this.graph.restyleElement(id, styles);
  }

  private applyFont(font: { family?: string; size?: number }): void {
    const id = this.selection.primary;
    if (!id) return;
    this.graph.setElementFont(id, font);
  }

  private applyContent(content: string): void {
    const id = this.selection.primary;
    if (!id) return;
    this.graph.setElementContent(id, content);
  }

  private applyCoord(partial: { x?: number; y?: number; width?: number; height?: number }): void {
    const id = this.selection.primary;
    if (!id) return;
    const el = this.graph.getElement(id);
    if (!el) return;
    const b = getElementBounds(el);
    const x = partial.x ?? b.left;
    const y = partial.y ?? b.top;
    this.graph.setElementPosition(id, x, y);
    const width = partial.width ?? b.width;
    const height = partial.height ?? b.height;
    this.graph.resizeElement(id, Math.max(width, 1), Math.max(height, 1));
  }
}
