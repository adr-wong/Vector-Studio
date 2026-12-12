/**
 * host/ui/panels/tool-panel.ts — Tool panel: add elements, duplicate, delete, z-order, undo/redo.
 *
 * Strict TypeScript. No `any`.
 */

import type { DocumentGraph } from '../../scene-graph/graph.js';
import type { Selection } from '../../scene-graph/selection.js';
import { ADDABLE_ELEMENT_TYPES } from '../../../shared/elements.js';

const ADD_LABELS: Record<string, string> = {
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  line: 'Line',
  path: 'Path',
  polygon: 'Polygon',
  text: 'Text',
};

export interface ToolPanelOptions {
  container: HTMLElement;
}

const STRIP_STYLE_ID = 'vs-tool-panel-strip-style';

/**
 * Horizontal-strip orientation styles (UI redesign T3, Option A): while the
 * panel is mounted in the shell's `#vs-toolbar` strip above the canvas, lay
 * its sections out as a wrapping horizontal toolbar. The "Organizar" group
 * gets its own full-width row so the 6 align + 2 distribute controls stay
 * clearly reachable (hard requirement of the Phase 4.6 closure), and the
 * empty section dividers render as vertical hairlines (as plain flex items
 * they would collapse to 0 width).
 *
 * Scoped to `#vs-toolbar` so the panel keeps its default vertical layout
 * anywhere else (unit tests, other hosts) — the class API is untouched,
 * these are styles only. `!important` is required because the panel sets
 * its layout inline.
 */
const STRIP_CSS = `
  #vs-toolbar > div {
    flex-direction: row !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    gap: 8px !important;
    padding: 8px 12px !important;
  }
  #vs-toolbar > div > div {
    flex-direction: row !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    gap: 6px !important;
  }
  #vs-toolbar > div > div > div {
    display: flex !important;
    flex-direction: row !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    gap: 6px !important;
  }
  #vs-toolbar .vs-tool-arrange {
    flex-basis: 100% !important;
  }
  #vs-toolbar > div > div:empty {
    border-top: none !important;
    width: 1px !important;
    align-self: stretch !important;
    background: #cbd5e1 !important;
  }
`;

/** Inject the strip stylesheet once (idempotent). */
function ensureStripStyles(): void {
  if (document.getElementById(STRIP_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STRIP_STYLE_ID;
  style.textContent = STRIP_CSS;
  document.head.appendChild(style);
}

export class ToolPanel {
  private readonly container: HTMLElement;
  private readonly root: HTMLElement;

  private graph: DocumentGraph;
  private selection: Selection;

  constructor(options: ToolPanelOptions, graph: DocumentGraph, selection: Selection) {
    this.container = options.container;
    this.graph = graph;
    this.selection = selection;

    ensureStripStyles();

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

    this.build();
    this.container.appendChild(this.root);

    // Reflect selection changes (disable delete when nothing selected).
    this.graph.addEventListener('selectionchange', () => this.updateActions());
    this.graph.addEventListener('change', () => this.updateActions());
    this.updateActions();
  }

  private build(): void {
    // Title.
    const title = document.createElement('h3');
    title.textContent = 'Tools';
    title.style.cssText = 'margin: 0 0 8px 0; font-size: 16px; color: #0f172a;';
    this.root.appendChild(title);

    // Add element section.
    const addSection = document.createElement('div');
    addSection.style.cssText = 'display: flex; flex-direction: column; gap: 6px;';
    const addLabel = document.createElement('div');
    addLabel.textContent = 'Add element';
    addLabel.style.cssText =
      'font-size: 12px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;';
    addSection.appendChild(addLabel);

    const btns = document.createElement('div');
    btns.style.cssText = 'display: grid; grid-template-columns: 1fr 1fr; gap: 6px;';
    for (const type of ADDABLE_ELEMENT_TYPES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = ADD_LABELS[type];
      btn.style.cssText = `
        padding: 8px 10px; font-size: 13px; border: 1px solid #94a3b8;
        border-radius: 6px; background: #ffffff; color: #0f172a; cursor: pointer;
      `;
      btn.addEventListener('click', () => {
        const el = this.graph.addElement(type);
        this.selection.select(el.id);
      });
      btns.appendChild(btn);
    }
    addSection.appendChild(btns);
    this.root.appendChild(addSection);

    // Divider.
    const div = document.createElement('div');
    div.style.cssText = 'border-top: 1px solid #cbd5e1; margin: 8px 0;';
    this.root.appendChild(div);

    // Actions section.
    const actLabel = document.createElement('div');
    actLabel.textContent = 'Actions';
    actLabel.style.cssText =
      'font-size: 12px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;';
    this.root.appendChild(actLabel);

    const actions = document.createElement('div');
    actions.style.cssText = 'display: flex; flex-direction: column; gap: 5px;';
    this.root.appendChild(actions);

    const makeBtn = (label: string, handler: () => void, disabled = false): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.disabled = disabled;
      b.style.cssText = `
        padding: 7px 10px; font-size: 13px; border: 1px solid #94a3b8;
        border-radius: 6px; background: #ffffff; color: #0f172a; cursor: pointer;
        ${disabled ? 'opacity: 0.5; cursor: not-allowed;' : ''}
      `;
      b.addEventListener('click', handler);
      actions.appendChild(b);
      return b;
    };

    this.btnUndo = makeBtn('Undo (Ctrl+Z)', () => this.graph.undo());
    this.btnRedo = makeBtn('Redo (Ctrl+Y)', () => this.graph.redo());
    this.btnDuplicate = makeBtn(
      'Duplicate',
      () => {
        // Duplicate the WHOLE selection (Phase 4.6 A4): one transaction → one
        // undo; the fresh copies become the new selection.
        const ids = this.selection.idsSnapshot;
        if (ids.length === 0) return;
        const copies: string[] = [];
        this.graph.beginTransaction();
        for (const id of ids) {
          const copy = this.graph.duplicateElement(id);
          if (copy) copies.push(copy.id);
        }
        this.graph.commitTransaction();
        if (copies.length > 0) this.selection.set(copies);
      },
      this.selection.isEmpty,
    );
    this.btnDelete = makeBtn(
      'Delete',
      () => {
        // Delete the WHOLE selection (Phase 4.6 A4): one transaction → one undo.
        const ids = this.selection.idsSnapshot;
        if (ids.length === 0) return;
        this.graph.beginTransaction();
        for (const id of ids) {
          this.graph.removeElement(id);
        }
        this.graph.commitTransaction();
        this.selection.clear();
      },
      this.selection.isEmpty,
    );
    this.btnFront = makeBtn(
      'Bring to front',
      () => {
        const id = this.selection.primary;
        if (!id) return;
        this.graph.bringToFront(id);
      },
      this.selection.isEmpty,
    );
    this.btnBack = makeBtn(
      'Send to back',
      () => {
        const id = this.selection.primary;
        if (!id) return;
        this.graph.sendToBack(id);
      },
      this.selection.isEmpty,
    );
    this.btnGroup = makeBtn(
      'Group',
      () => {
        const ids = this.selection.idsSnapshot;
        if (ids.length < 2) return;
        const groupId = this.graph.groupElements(ids);
        if (groupId) this.selection.select(groupId);
      },
      this.selection.isEmpty || this.selection.size < 2,
    );
    const primaryId = this.selection.primary;
    const isGroupSel = primaryId ? this.graph.getElement(primaryId)?.type === 'group' : false;
    this.btnUngroup = makeBtn(
      'Ungroup',
      () => {
        const id = this.selection.primary;
        if (!id) return;
        const target = this.graph.getElement(id);
        if (!target || target.type !== 'group') return;
        this.graph.ungroupElement(id);
      },
      this.selection.isEmpty || !isGroupSel,
    );

    // Arrange section — align / distribute (Phase 4.6 B1 + B2).
    // Re-homed by the UI redesign (plan/ui-redesign.md Option A): it now
    // lives in the horizontal `#vs-toolbar` strip above the canvas, on its
    // own full-width row (see STRIP_CSS).
    const arrangeDivider = document.createElement('div');
    arrangeDivider.style.cssText = 'border-top: 1px solid #cbd5e1; margin: 8px 0;';
    this.root.appendChild(arrangeDivider);

    const arrangeSection = document.createElement('div');
    arrangeSection.classList.add('vs-tool-arrange');
    arrangeSection.style.cssText = 'display: flex; flex-direction: column; gap: 6px;';
    const arrangeLabel = document.createElement('div');
    arrangeLabel.textContent = 'Organizar';
    arrangeLabel.style.cssText =
      'font-size: 12px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;';
    arrangeSection.appendChild(arrangeLabel);

    const makeArrangeBtn = (
      parent: HTMLElement,
      label: string,
      title: string,
      handler: () => void,
    ): void => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title;
      // Disabled until updateActions() sees ≥2 selected elements.
      b.disabled = true;
      b.style.cssText = `
        padding: 6px 8px; font-size: 12px; border: 1px solid #94a3b8;
        border-radius: 6px; background: #ffffff; color: #0f172a;
        opacity: 0.5; cursor: not-allowed;
      `;
      b.addEventListener('click', handler);
      parent.appendChild(b);
      this.arrangeBtns.push(b);
    };

    const alignGrid = 'display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px;';

    // Horizontal align: left / center / right.
    const alignH = document.createElement('div');
    alignH.style.cssText = alignGrid;
    arrangeSection.appendChild(alignH);
    makeArrangeBtn(alignH, 'Izq.', 'Alinear a la izquierda', () => {
      this.graph.alignElements(this.selection.idsSnapshot, 'left');
    });
    makeArrangeBtn(alignH, 'Centro', 'Alinear al centro (horizontal)', () => {
      this.graph.alignElements(this.selection.idsSnapshot, 'center');
    });
    makeArrangeBtn(alignH, 'Der.', 'Alinear a la derecha', () => {
      this.graph.alignElements(this.selection.idsSnapshot, 'right');
    });

    // Vertical align: top / middle / bottom.
    const alignV = document.createElement('div');
    alignV.style.cssText = alignGrid;
    arrangeSection.appendChild(alignV);
    makeArrangeBtn(alignV, 'Arriba', 'Alinear arriba', () => {
      this.graph.alignElements(this.selection.idsSnapshot, 'top');
    });
    makeArrangeBtn(alignV, 'Medio', 'Alinear al medio (vertical)', () => {
      this.graph.alignElements(this.selection.idsSnapshot, 'middle');
    });
    makeArrangeBtn(alignV, 'Abajo', 'Alinear abajo', () => {
      this.graph.alignElements(this.selection.idsSnapshot, 'bottom');
    });

    // Distribute: horizontal + vertical (the graph needs ≥3 elements).
    const distributeBtns = document.createElement('div');
    distributeBtns.style.cssText = 'display: grid; grid-template-columns: 1fr; gap: 6px;';
    arrangeSection.appendChild(distributeBtns);
    makeArrangeBtn(
      distributeBtns,
      'Distribuir horizontal',
      'Distribuir horizontalmente (mín. 3 elementos)',
      () => {
        this.graph.distributeElements([...this.selection.idsSnapshot], 'horizontal');
      },
    );
    makeArrangeBtn(
      distributeBtns,
      'Distribuir vertical',
      'Distribuir verticalmente (mín. 3 elementos)',
      () => {
        this.graph.distributeElements([...this.selection.idsSnapshot], 'vertical');
      },
    );

    this.root.appendChild(arrangeSection);

    // Expose for external wiring (export / import).
    (this.root as HTMLElement & { _panel?: ToolPanel })._panel = this;
  }

  private btnUndo!: HTMLButtonElement;
  private btnRedo!: HTMLButtonElement;
  private btnDuplicate!: HTMLButtonElement;
  private btnDelete!: HTMLButtonElement;
  private btnFront!: HTMLButtonElement;
  private btnBack!: HTMLButtonElement;
  private btnGroup!: HTMLButtonElement;
  private btnUngroup!: HTMLButtonElement;
  /** Arrange section buttons (Phase 4.6 B1): 6 align + 2 distribute. */
  private readonly arrangeBtns: HTMLButtonElement[] = [];

  private updateActions(): void {
    const empty = this.selection.isEmpty;
    const primary = this.selection.primary;
    const el = primary ? this.graph.getElement(primary) : undefined;
    const isGroup = el ? el.type === 'group' : false;
    // Align/distribute need a real multi-selection (0 or 1 elements → off;
    // a reference-only selection has size 0 → off as well).
    const canArrange = this.selection.size >= 2;

    this.btnUndo.disabled = !this.graph.canUndo;
    this.btnRedo.disabled = !this.graph.canRedo;
    this.btnDuplicate.disabled = empty;
    this.btnDelete.disabled = empty;
    this.btnFront.disabled = empty;
    this.btnBack.disabled = empty;
    this.btnGroup.disabled = empty || this.selection.size < 2;
    this.btnUngroup.disabled = empty || !isGroup;
    for (const b of this.arrangeBtns) b.disabled = !canArrange;

    for (const b of [
      this.btnUndo,
      this.btnRedo,
      this.btnDuplicate,
      this.btnDelete,
      this.btnFront,
      this.btnBack,
      this.btnGroup,
      this.btnUngroup,
      ...this.arrangeBtns,
    ]) {
      if (b.disabled) {
        b.style.opacity = '0.5';
        b.style.cursor = 'not-allowed';
      } else {
        b.style.opacity = '1';
        b.style.cursor = 'pointer';
      }
    }
  }

  /** Get the underlying root element (for layout). */
  getElement(): HTMLElement {
    return this.root;
  }
}
