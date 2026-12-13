/**
 * host/ui/panels/layers-panel.ts — Layers panel (layers & naming T-L2).
 *
 * First dock tab: the document's visual z-order as a single list in
 * DESCENDING z (top of the list = front of the canvas = highest zIndex),
 * interleaving shapes and reference images because both share the same
 * conceptual z space (plan/layers-and-naming.md §1.3). Group children are
 * indented under their group (they are NOT listed at their own z slot).
 *
 * Per row: type indicator (`rect`, `group`, `ref`, …), the element `name`
 * (T-L1) or a short id / `Ref N` fallback, and a badge when `visible === false`.
 * Selection is synced BOTH ways (pattern of reference-panel.ts): row click →
 * `selection.select` / `selectReference` (canvas highlights via the
 * graph `selectionchange` forward in app.ts), and graph `selectionchange` /
 * `change` → re-render (canvas click highlights the row).
 *
 * T-L3 adds the ▲/▼ reorder buttons per row (disabled at the list extremes
 * and on group children, which are not individually reorderable this round);
 * T-L4 adds the double-click rename: an inline input in the row, committed
 * on Enter/blur via `setElementName` (validation lives in T-L1), Escape
 * cancels with no mutation. Element rows only — `ReferenceImage` has no
 * `name` this round (`Ref N` rows are not renameable).
 *
 * Strict TypeScript. No `any`.
 */

import type { DocumentGraph } from '../../scene-graph/graph.js';
import type { Selection } from '../../scene-graph/selection.js';
import type { Element, ReferenceImage } from '../../../shared/model.js';

/** One rendered row of the layers list (pure data — built by {@link buildLayerRows}). */
export interface LayerRow {
  /** `element` for shapes/groups, `ref` for reference images. */
  kind: 'element' | 'ref';
  /** Element id (kind `element`) or reference image id (kind `ref`). */
  id: string;
  /** Type indicator shown at the row start: `rect`, `ellipse`, …, `group`, `ref`. */
  type: string;
  /** Display label: `element.name`, short id, or `Ref N`. */
  label: string;
  /** Indentation depth: 0 = top level, ≥1 = child of a group. */
  depth: number;
  /** zIndex of the row (descending order in the list). */
  z: number;
  /** `visible` flag — false rows are attenuated and badged. */
  visible: boolean;
  /** Whether this row is the current selection. */
  selected: boolean;
}

/** Ids longer than this are truncated with an ellipsis in the row label. */
export const SHORT_ID_LENGTH = 16;

/** Truncate an opaque `el_…` id for display (never applied to a `name`). */
export function shortId(id: string): string {
  return id.length > SHORT_ID_LENGTH ? `${id.slice(0, SHORT_ID_LENGTH)}…` : id;
}

/** Row label: the element name when present, else its short id. */
export function elementRowLabel(el: Element): string {
  return el.name !== undefined && el.name !== '' ? el.name : shortId(el.id);
}

/**
 * Build the layers rows: elements + reference images merged into one
 * z-DESCENDING list (array sort is stable → equal z keeps input order),
 * with group children nested (depth ≥ 1) directly under their group.
 *
 * Children are excluded from the top-level pass even when the group sorts
 * below them, so a row never appears twice and every child sits under its
 * group regardless of the current z values.
 */
export function buildLayerRows(graph: DocumentGraph, selection: Selection): LayerRow[] {
  const doc = graph.getDocument();
  const byId = new Map<string, Element>(doc.elements.map((el) => [el.id, el]));

  // Children of an existing group are rendered under that group, not at
  // their own z slot (`getGroupChildren` = the plan's traversal).
  const childIds = new Set<string>();
  for (const el of doc.elements) {
    if (el.parentId !== undefined && byId.has(el.parentId)) childIds.add(el.id);
  }

  const selectedRefId = selection.selectedReferenceId;

  const elementRow = (el: Element, depth: number): LayerRow => ({
    kind: 'element',
    id: el.id,
    type: el.type,
    label: elementRowLabel(el),
    depth,
    z: el.zIndex,
    visible: el.visible,
    selected: selection.has(el.id),
  });

  const refRow = (ref: ReferenceImage, index: number): LayerRow => ({
    kind: 'ref',
    id: ref.id,
    type: 'ref',
    // Same numbering pattern as reference-panel.ts: `Ref N` over the array order.
    label: `Ref ${index + 1}`,
    depth: 0,
    z: ref.zIndex,
    visible: ref.visible,
    selected: selectedRefId === ref.id,
  });

  // Top level: parentless elements (or elements whose parent is gone) + refs,
  // front → back (descending zIndex; stable sort keeps input order on ties).
  // Element source = `getElementsSortedByZ` (the plan's API) + refs merged
  // into the SAME list — both share the conceptual z space (§1.3).
  type TopItem =
    { kind: 'element'; el: Element } | { kind: 'ref'; ref: ReferenceImage; index: number };
  const top: TopItem[] = [
    ...graph
      .getElementsSortedByZ()
      .filter((el) => !childIds.has(el.id))
      .map((el): TopItem => ({ kind: 'element', el })),
    ...doc.referenceImages.map((ref, index): TopItem => ({ kind: 'ref', ref, index })),
  ];
  const zOf = (item: TopItem): number =>
    item.kind === 'element' ? item.el.zIndex : item.ref.zIndex;
  top.sort((a, b) => zOf(b) - zOf(a));

  // Children of a group, front → back (same descending rule) — the plan's
  // `getGroupChildren` traversal.
  const childrenOf = (groupId: string): Element[] =>
    graph.getGroupChildren(groupId).sort((a, b) => b.zIndex - a.zIndex);

  const rows: LayerRow[] = [];
  const pushTree = (el: Element, depth: number): void => {
    rows.push(elementRow(el, depth));
    // Recurse for ANY element with children (only groups have them today);
    // leaves return an empty array and stop the walk.
    for (const child of childrenOf(el.id)) pushTree(child, depth + 1);
  };

  for (const item of top) {
    if (item.kind === 'element') {
      pushTree(item.el, 0);
    } else {
      rows.push(refRow(item.ref, item.index));
    }
  }
  return rows;
}

export interface LayersPanelOptions {
  container: HTMLElement;
}

export class LayersPanel {
  private readonly root: HTMLElement;
  private readonly listEl: HTMLElement;

  private readonly graph: DocumentGraph;
  private readonly selection: Selection;

  constructor(options: LayersPanelOptions, graph: DocumentGraph, selection: Selection) {
    this.graph = graph;
    this.selection = selection;

    this.root = document.createElement('div');
    this.root.id = 'vs-layers';
    this.root.style.cssText = `
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 12px;
      min-width: 200px;
    `;

    const title = document.createElement('h3');
    title.textContent = 'Layers';
    title.style.cssText = 'margin: 0 0 4px 0; font-size: 16px; color: var(--vs-text);';
    this.root.appendChild(title);

    this.listEl = document.createElement('div');
    this.listEl.id = 'vs-layers-list';
    this.listEl.style.cssText =
      'display: flex; flex-direction: column; gap: 4px; align-items: stretch;';
    this.root.appendChild(this.listEl);

    options.container.appendChild(this.root);

    // Same sync pattern as reference-panel.ts: rebuild on document and
    // selection changes (the canvas → panel direction of the two-way sync).
    this.graph.addEventListener('change', () => this.render());
    this.graph.addEventListener('selectionchange', () => this.render());

    // T-L4: double-click → inline rename. Delegated on the list so it keeps
    // working across the per-render row rebuilds (the row element a click
    // landed on may already have been replaced by a selection re-render).
    this.listEl.addEventListener('dblclick', (event) => this.onRowDoubleClick(event));

    this.render();
  }

  /**
   * T-L4 entry: resolve the double-clicked row and open the inline editor.
   * Reference rows are NOT renameable this round (`ReferenceImage` has no
   * `name`; plan B2 — they keep their `Ref N` label), and double-clicking a
   * ▲/▼ button only moves the row.
   */
  private onRowDoubleClick(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('[data-layer-move]') !== null) return;
    const rowEl = target.closest<HTMLElement>('.vs-layer-row');
    if (!rowEl) return;
    if (rowEl.dataset.layerKind !== 'element') return;
    const id = rowEl.dataset.layerId;
    if (id === undefined) return;
    this.startRename(id, rowEl);
  }

  /**
   * T-L4: hide the row content and append a focused `<input>` seeded with
   * `element.name` (empty when the element has none — the short id is a
   * display fallback, never a name). Commit (Enter / blur) → `setElementName`
   * with the RAW value (T-L1 validates/normalizes); Escape → no mutation.
   * Either way the row is rebuilt from the model, so the label reflects the
   * outcome immediately (rename, clear, or restore).
   */
  private startRename(id: string, rowEl: HTMLElement): void {
    if (rowEl.querySelector('[data-layer-rename]') !== null) return; // already editing
    const element = this.graph.getElement(id);
    if (!element) return;

    for (const child of Array.from(rowEl.children)) {
      if (child instanceof HTMLElement) child.style.display = 'none';
    }

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'vs-layer-rename';
    input.dataset.layerRename = id;
    input.value = element.name ?? '';
    input.setAttribute('aria-label', 'Layer name');
    input.style.cssText = `
      flex: 1 1 auto;
      min-width: 0;
      padding: 2px 4px;
      border: 1px solid var(--vs-accent);
      border-radius: var(--vs-radius);
      background: var(--vs-surface);
      color: var(--vs-text);
      font: inherit;
    `;

    let done = false;
    const finish = (commit: boolean): void => {
      if (done) return;
      done = true;
      if (commit) this.graph.setElementName(id, input.value);
      this.render(); // label from the model: renamed, cleared, or restored
    };

    // Enter commits, Escape cancels — neither may reach the window-level
    // shortcuts (app.ts / canvas.ts, both with an input guard anyway).
    input.addEventListener('keydown', (event: KeyboardEvent) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        finish(true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      }
    });
    // Commit on blur (path-editor.ts:49-60 pattern) — one rename, one undo.
    input.addEventListener('blur', () => finish(true));
    // Clicks inside the editor must not re-select (and re-render) the row.
    input.addEventListener('click', (event) => event.stopPropagation());

    rowEl.appendChild(input);
    input.focus();
  }

  /** Rebuild the list from the current document + selection. */
  private render(): void {
    const rows = buildLayerRows(this.graph, this.selection);
    this.listEl.replaceChildren();

    if (rows.length === 0) {
      const empty = document.createElement('div');
      empty.id = 'vs-layers-empty';
      empty.textContent = 'No layers yet — draw a shape or import a reference image.';
      empty.style.cssText = 'color: var(--vs-muted); font-size: 13px; font-style: italic;';
      this.listEl.appendChild(empty);
      return;
    }

    for (const [index, row] of rows.entries()) {
      this.listEl.appendChild(this.buildRow(row, index, rows.length));
    }
  }

  /**
   * Build one row (T-L3): the clickable content (a real `<button>` keeps
   * keyboard activation; its click bubbles to the row handler) plus the ▲/▼
   * reorder buttons — ONE deterministic `moveElementZ` /
   * `moveReferenceImageZ` call per button.
   *
   * The row itself is a `<div>` because buttons cannot nest in HTML. The
   * row keeps the T-L2 classes / `data-layer-*` datasets / styles, so the
   * selection tests and the two-way sync are unchanged.
   */
  private buildRow(row: LayerRow, index: number, total: number): HTMLElement {
    const rowEl = document.createElement('div');
    rowEl.className = 'vs-layer-row';
    if (row.selected) rowEl.classList.add('vs-layer-row--selected');
    if (!row.visible) rowEl.classList.add('vs-layer-row--hidden');
    if (row.depth > 0) rowEl.classList.add('vs-layer-row--child');
    rowEl.dataset.layerKind = row.kind;
    rowEl.dataset.layerId = row.id;
    rowEl.dataset.layerZ = String(row.z);
    rowEl.dataset.layerDepth = String(row.depth);
    rowEl.style.cssText = `
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      padding: 6px 8px 6px ${8 + row.depth * 16}px;
      border: 1px solid ${row.selected ? 'var(--vs-accent)' : 'var(--vs-border-strong)'};
      border-radius: var(--vs-radius);
      background: ${row.selected ? 'var(--vs-accent-soft)' : 'var(--vs-surface)'};
      color: var(--vs-text);
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 13px;
      font-weight: 500;
      text-align: left;
      cursor: pointer;
      opacity: ${row.visible ? 1 : 0.55};
    `;

    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'vs-layer-main';
    main.style.cssText = `
      display: flex;
      align-items: center;
      gap: 8px;
      flex: 1 1 auto;
      min-width: 0;
      padding: 0;
      border: none;
      background: transparent;
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
    `;

    const type = document.createElement('span');
    type.className = 'vs-layer-type';
    type.textContent = row.type;
    type.style.cssText = `
      flex: 0 0 auto;
      min-width: 52px;
      font-size: 11px;
      font-weight: 500;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--vs-muted);
    `;

    const label = document.createElement('span');
    label.className = 'vs-layer-name';
    label.textContent = row.label;
    label.style.cssText =
      'flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis;';

    main.appendChild(type);
    main.appendChild(label);

    if (!row.visible) {
      const badge = document.createElement('span');
      badge.className = 'vs-layer-badge';
      badge.textContent = 'hidden';
      badge.style.cssText =
        'flex: 0 0 auto; font-size: 11px; color: var(--vs-muted); font-style: italic;';
      main.appendChild(badge);
    }

    rowEl.appendChild(main);
    rowEl.appendChild(this.buildMoveButton(row, index, total, 'up'));
    rowEl.appendChild(this.buildMoveButton(row, index, total, 'down'));

    // Row click → canvas selection (the panel → canvas direction).
    rowEl.addEventListener('click', () => {
      if (row.kind === 'ref') {
        this.selection.selectReference(row.id);
      } else {
        this.selection.select(row.id);
      }
    });

    return rowEl;
  }

  /**
   * One ▲/▼ button (T-L3). Disabled at the list extremes (first row can't
   * rise, last row can't sink) and on group children — the plan reorders a
   * group as a whole, children are not individually movable this round (§3
   * B1). Uses the existing `.vs-btn` pattern / design tokens.
   */
  private buildMoveButton(
    row: LayerRow,
    index: number,
    total: number,
    direction: 'up' | 'down',
  ): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'vs-btn vs-layer-move';
    button.dataset.layerMove = direction;
    button.textContent = direction === 'up' ? '▲' : '▼';
    button.setAttribute('aria-label', direction === 'up' ? 'Move layer up' : 'Move layer down');
    button.style.cssText = `
      flex: 0 0 auto;
      height: 22px;
      padding: 0 6px;
      border-color: var(--vs-border-strong);
      font-size: 11px;
      line-height: 1;
    `;
    const atExtreme =
      (direction === 'up' && index === 0) || (direction === 'down' && index === total - 1);
    button.disabled = atExtreme || row.depth > 0;

    button.addEventListener('click', (event) => {
      event.stopPropagation(); // a move click does exactly one thing: move
      if (button.disabled) return;
      if (row.kind === 'ref') {
        this.graph.moveReferenceImageZ(row.id, direction);
      } else {
        this.graph.moveElementZ(row.id, direction);
      }
    });

    return button;
  }

  /** Get the underlying root element (for layout). */
  getElement(): HTMLElement {
    return this.root;
  }
}
