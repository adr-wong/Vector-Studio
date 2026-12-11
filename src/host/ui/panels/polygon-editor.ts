/**
 * host/ui/panels/polygon-editor.ts — Polygon vertex editor: per-row coordinate
 * inputs plus add/delete vertex controls.
 *
 * Strict TypeScript. No `any`.
 */

import type { DocumentGraph } from '../../scene-graph/graph.js';
import type { Element } from '../../../shared/model.js';
import { parsePoints, serializePoints } from '../../../shared/geometry/points.js';
import type { Point } from '../../../shared/geometry/points.js';

const INPUT_STYLE = `
  padding: 4px 6px;
  font-size: 12px;
  border: 1px solid #94a3b8;
  border-radius: 6px;
  width: 100%;
`;

const ROW_BTN_STYLE = `
  padding: 4px 6px;
  font-size: 12px;
  border: 1px solid #94a3b8;
  border-radius: 6px;
  background: #ffffff;
  cursor: pointer;
`;

export class PolygonEditor {
  private readonly graph: DocumentGraph;
  private readonly root: HTMLDivElement;
  private readonly rows: HTMLDivElement;
  private readonly addBtn: HTMLButtonElement;

  private elementId: string | null = null;
  private pts: Point[] = [];

  constructor(parent: HTMLElement, graph: DocumentGraph) {
    this.graph = graph;

    this.root = document.createElement('div');
    this.root.id = 'vs-polygon-editor';
    this.root.style.cssText = 'display: none; flex-direction: column; gap: 8px;';

    const label = document.createElement('label');
    label.textContent = 'Vértices';
    label.style.cssText = 'font-size: 12px; color: #475569; font-weight: 600;';
    this.root.appendChild(label);

    this.rows = document.createElement('div');
    this.rows.style.cssText = 'display: flex; flex-direction: column; gap: 6px;';
    this.root.appendChild(this.rows);

    this.addBtn = document.createElement('button');
    this.addBtn.type = 'button';
    this.addBtn.textContent = 'Añadir vértice';
    this.addBtn.style.cssText = `
      padding: 4px 8px;
      font-size: 12px;
      border: 1px solid #94a3b8;
      border-radius: 6px;
      background: #ffffff;
      cursor: pointer;
    `;
    this.addBtn.addEventListener('click', () => this.onAdd());
    this.root.appendChild(this.addBtn);

    parent.appendChild(this.root);
  }

  /** Rebuild the editor from the given element (null hides it). */
  refresh(el: Element | null): void {
    if (!el || el.type !== 'polygon') {
      this.elementId = null;
      this.root.style.display = 'none';
      return;
    }
    // Draft rule: while an input inside this editor holds focus for the same
    // element, keep in-progress row edits. Buttons are NOT inputs, so
    // add/delete clicks still trigger a rebuild.
    const ae = document.activeElement;
    const editingInput = ae instanceof HTMLInputElement || ae instanceof HTMLTextAreaElement;
    if (editingInput && this.root.contains(ae) && el.id === this.elementId) {
      return;
    }
    this.elementId = el.id;
    this.root.style.display = 'flex';
    this.pts = parsePoints(String(el.properties.points ?? '')).points;
    this.rebuildRows();
  }

  private rebuildRows(): void {
    while (this.rows.firstChild) {
      this.rows.removeChild(this.rows.firstChild);
    }
    const locked =
      this.elementId !== null && this.graph.getElement(this.elementId)?.locked === true;

    this.pts.forEach((pt, index) => {
      const row = document.createElement('div');
      row.style.cssText = 'display: flex; gap: 6px; align-items: center;';

      const inputX = document.createElement('input');
      inputX.type = 'number';
      inputX.step = 'any';
      inputX.value = String(pt.x);
      inputX.style.cssText = INPUT_STYLE + 'flex: 1;';

      const inputY = document.createElement('input');
      inputY.type = 'number';
      inputY.step = 'any';
      inputY.value = String(pt.y);
      inputY.style.cssText = INPUT_STYLE + 'flex: 1;';

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.textContent = '✕';
      delBtn.title = 'Eliminar vértice';
      delBtn.style.cssText = ROW_BTN_STYLE;
      delBtn.disabled = locked || this.pts.length <= 3;

      inputX.disabled = locked;
      inputY.disabled = locked;
      inputX.addEventListener('change', () => this.onCoordChange(index, 'x', inputX));
      inputY.addEventListener('change', () => this.onCoordChange(index, 'y', inputY));
      delBtn.addEventListener('click', () => this.onDelete(index));

      row.appendChild(inputX);
      row.appendChild(inputY);
      row.appendChild(delBtn);
      this.rows.appendChild(row);
    });

    this.addBtn.disabled = locked;
  }

  private onCoordChange(index: number, axis: 'x' | 'y', input: HTMLInputElement): void {
    const raw = input.value.trim();
    if (raw === '' || !Number.isFinite(Number(raw))) {
      // Never silently coerce invalid input to 0.
      input.style.borderColor = '#dc2626';
      return;
    }
    input.style.borderColor = '#94a3b8';
    const value = Number(raw);
    this.pts = this.pts.map((p, i) => {
      if (i !== index) return p;
      return axis === 'x' ? { x: value, y: p.y } : { x: p.x, y: value };
    });
    this.commitPoints();
  }

  private onDelete(index: number): void {
    if (this.pts.length <= 3) return; // minimum 3 vertices
    this.pts = this.pts.filter((_, i) => i !== index);
    this.commitPoints();
  }

  private onAdd(): void {
    const first = this.pts[0];
    const last = this.pts[this.pts.length - 1];
    const mid =
      this.pts.length >= 1 && first && last
        ? { x: (last.x + first.x) / 2, y: (last.y + first.y) / 2 }
        : { x: 0, y: 0 };
    this.pts = [...this.pts, mid];
    this.commitPoints();
  }

  private commitPoints(): void {
    if (!this.elementId) return;
    this.graph.setElementGeometry(this.elementId, { points: serializePoints(this.pts) });
  }
}
