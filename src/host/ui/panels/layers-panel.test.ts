/**
 * src/host/ui/panels/layers-panel.test.ts — T-L2 (plan/layers-and-naming.md §5):
 * z-descending rows, shapes + reference images interleaved, group children
 * indented, row labels (name / short id / Ref N), hidden badge, and the
 * two-way selection sync (panel → canvas and canvas → panel).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DocumentGraph } from '../../scene-graph/graph.js';
import { Selection } from '../../scene-graph/selection.js';
import type { SelectionChangeDetail } from '../../scene-graph/selection.js';
import { LayersPanel, buildLayerRows, shortId, elementRowLabel } from './layers-panel.js';

const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';

let container: HTMLDivElement;
let graph: DocumentGraph;
let selection: Selection;
let panel: LayersPanel;
/** Graph `selectionchange` events seen since the last reset (canvas direction). */
let forwarded: CustomEvent<SelectionChangeDetail>[];

/** Row ids in visual order (top = front of the canvas). */
function rowIds(): string[] {
  return Array.from(container.querySelectorAll('[data-layer-id]')).map(
    (el) => (el as HTMLElement).dataset.layerId ?? '',
  );
}

/** Row depths in visual order. */
function rowDepths(): string[] {
  return Array.from(container.querySelectorAll('[data-layer-id]')).map(
    (el) => (el as HTMLElement).dataset.layerDepth ?? '',
  );
}

function rowFor(id: string): HTMLElement {
  const row = container.querySelector(`[data-layer-id="${id}"]`);
  if (!row) throw new Error(`No layer row for ${id}`);
  return row as HTMLElement;
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);

  graph = new DocumentGraph();
  graph.createDocument();
  selection = new Selection();
  forwarded = [];

  // Same forward as app.ts: selection 'change' → graph 'selectionchange'
  // (this is the wire the canvas and the panel both listen to).
  selection.addEventListener('change', (evt: Event) => {
    const e = evt as CustomEvent<SelectionChangeDetail>;
    const detail = { id: e.detail?.id, referenceId: e.detail?.referenceId };
    forwarded.push(new CustomEvent('selectionchange', { detail }));
    graph.dispatchEvent(new CustomEvent('selectionchange', { detail }));
  });

  panel = new LayersPanel({ container }, graph, selection);
});

afterEach(() => {
  container.remove();
  panel.getElement().remove();
});

describe('layers panel — list content', () => {
  it('shows an empty state when the document has no elements or refs', () => {
    expect(container.querySelector('#vs-layers-empty')).not.toBeNull();
  });

  it('lists rows in DESCENDING zIndex (top of the list = front of the canvas)', () => {
    const a = graph.addElement('rect'); // z = 0
    const b = graph.addElement('ellipse'); // z = 1
    const c = graph.addElement('path'); // z = 2
    graph.setElementZIndex(a.id, 5); // now front

    expect(rowIds()).toEqual([a.id, c.id, b.id]);
    const zs = Array.from(container.querySelectorAll('[data-layer-z]')).map((el) =>
      Number((el as HTMLElement).dataset.layerZ),
    );
    expect(zs).toEqual([...zs].sort((x, y) => y - x)); // monotonically descending
  });

  it('interleaves reference images with shapes in the shared z space (no sections)', () => {
    const back = graph.addElement('rect'); // z = 0
    const front = graph.addElement('ellipse'); // z = 1
    graph.setElementZIndex(front.id, 10);
    graph.setElementZIndex(back.id, 1);
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 40, height: 40 }); // min z − 1
    graph.updateReferenceImage(ref.id, { zIndex: 5 });

    // front shape (10) → ref (5) → back shape (1): ONE interleaved list.
    expect(rowIds()).toEqual([front.id, ref.id, back.id]);
    expect(rowFor(ref.id).dataset.layerKind).toBe('ref');
    expect(rowFor(back.id).dataset.layerKind).toBe('element');
  });

  it('indents group children under their group (depth 1, no duplicate top-level row)', () => {
    const r1 = graph.addElement('rect');
    const r2 = graph.addElement('rect');
    const groupId = graph.groupElements([r1.id, r2.id]);
    expect(groupId).toBeDefined();

    const ids = rowIds();
    expect(ids[0]).toBe(groupId); // group is frontmost (top z + 1)
    expect(new Set(ids).size).toBe(ids.length); // children appear only once
    expect(rowDepths()).toEqual(['0', '1', '1']);
    expect(rowFor(r1.id).classList.contains('vs-layer-row--child')).toBe(true);
    // Children keep their relative z order (front → back) under the group.
    expect(ids[1]).toBe(r2.id);
    expect(ids[2]).toBe(r1.id);
  });

  it('labels rows: name when set, short id otherwise, `Ref N` for refs', () => {
    const named = graph.addElement('rect');
    const unnamed = graph.addElement('ellipse');
    expect(graph.setElementName(named.id, 'Marco exterior')).toBe(true);
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 40, height: 40 });

    expect(rowFor(named.id).querySelector('.vs-layer-name')?.textContent).toBe('Marco exterior');
    expect(rowFor(unnamed.id).querySelector('.vs-layer-name')?.textContent).toBe(
      shortId(unnamed.id),
    );
    expect(rowFor(ref.id).querySelector('.vs-layer-name')?.textContent).toBe('Ref 1');
    expect(elementRowLabel(graph.getElement(named.id)!)).toBe('Marco exterior');
    expect(shortId('el_abcdefghijklmnop_qr')).toContain('…');
  });

  it('shows the type indicator per row', () => {
    const rect = graph.addElement('rect');
    const group = graph.groupElements([rect.id])!;
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });

    expect(rowFor(rect.id).querySelector('.vs-layer-type')?.textContent).toBe('rect');
    expect(rowFor(group).querySelector('.vs-layer-type')?.textContent).toBe('group');
    expect(rowFor(ref.id).querySelector('.vs-layer-type')?.textContent).toBe('ref');
  });

  it('attenuates and badges rows whose visible === false', () => {
    const hidden = graph.addElement('rect');
    graph.setElementVisibility(hidden.id, false);

    const row = rowFor(hidden.id);
    expect(row.classList.contains('vs-layer-row--hidden')).toBe(true);
    expect(row.querySelector('.vs-layer-badge')?.textContent).toBe('hidden');
    expect(row.style.opacity).toBe('0.55');
    // A visible row carries neither.
    const shown = graph.addElement('rect');
    expect(rowFor(shown.id).classList.contains('vs-layer-row--hidden')).toBe(false);
    expect(rowFor(shown.id).querySelector('.vs-layer-badge')).toBeNull();
  });
});

describe('layers panel — two-way selection sync', () => {
  it('row click selects the element in the canvas (panel → canvas)', () => {
    const el = graph.addElement('rect');
    rowFor(el.id).click();

    expect(selection.primary).toBe(el.id);
    expect(forwarded.length).toBe(1);
    expect(forwarded[0].detail.id).toBe(el.id);
  });

  it('row click selects a reference image', () => {
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    rowFor(ref.id).click();

    expect(selection.selectedReferenceId).toBe(ref.id);
    expect(selection.isEmpty).toBe(false);
  });

  it('canvas selection highlights the row (canvas → panel)', () => {
    const el = graph.addElement('rect');
    expect(rowFor(el.id).classList.contains('vs-layer-row--selected')).toBe(false);

    selection.select(el.id); // canvas click path → forward → panel re-render

    const row = rowFor(el.id);
    expect(row.classList.contains('vs-layer-row--selected')).toBe(true);
    expect(row.getAttribute('style')).toContain('var(--vs-accent-soft)');
  });

  it('canvas reference selection highlights the ref row', () => {
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    selection.selectReference(ref.id);

    expect(rowFor(ref.id).classList.contains('vs-layer-row--selected')).toBe(true);
  });

  it('re-renders on document changes (new element shows up without a manual refresh)', () => {
    expect(rowIds()).toHaveLength(0);
    graph.addElement('rect');
    expect(rowIds()).toHaveLength(1);
  });
});

describe('buildLayerRows (pure)', () => {
  it('produces one descending row per element + ref, children nested', () => {
    const a = graph.addElement('rect');
    const b = graph.addElement('rect');
    graph.setElementZIndex(a.id, 3);
    graph.setElementZIndex(b.id, 1);
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    graph.updateReferenceImage(ref.id, { zIndex: 2 });

    const rows = buildLayerRows(graph, selection);
    expect(rows.map((r) => r.id)).toEqual([a.id, ref.id, b.id]);
    expect(rows.map((r) => r.z)).toEqual([3, 2, 1]);
    expect(rows.every((r) => r.depth === 0)).toBe(true);
  });
});

describe('layers panel — ▲/▼ reorder buttons (T-L3)', () => {
  /** The ▲/▼ button of a row. */
  function moveButton(id: string, direction: 'up' | 'down'): HTMLButtonElement {
    const button = rowFor(id).querySelector<HTMLButtonElement>(`[data-layer-move="${direction}"]`);
    if (!button) throw new Error(`No ${direction} button on row ${id}`);
    return button;
  }

  /** zIndex values of the given elements, in the order given. */
  function zs(ids: string[]): number[] {
    return ids.map((id) => graph.getElement(id)!.zIndex);
  }

  it('every row has ▲/▼; first row ▲ and last row ▼ are disabled, the rest enabled', () => {
    const a = graph.addElement('rect'); // z 0 → LAST row
    const b = graph.addElement('rect'); // z 1 → middle
    const c = graph.addElement('rect'); // z 2 → FIRST row

    expect(moveButton(c.id, 'up').disabled).toBe(true); // first row can't rise
    expect(moveButton(c.id, 'down').disabled).toBe(false);
    expect(moveButton(b.id, 'up').disabled).toBe(false);
    expect(moveButton(b.id, 'down').disabled).toBe(false);
    expect(moveButton(a.id, 'up').disabled).toBe(false);
    expect(moveButton(a.id, 'down').disabled).toBe(true); // last row can't sink
  });

  it('▲ moves the row up one position, swaps zIndex, pushes ONE undo', () => {
    const a = graph.addElement('rect');
    const b = graph.addElement('rect');
    const c = graph.addElement('rect');
    const before = graph.getHistory().undo;

    moveButton(b.id, 'up').click();

    expect(rowIds()).toEqual([b.id, c.id, a.id]); // b rose one position
    expect(zs([a.id, b.id, c.id])).toEqual([0, 2, 1]);
    expect(graph.getHistory().undo).toBe(before + 1);
  });

  it('▼ moves the row down one position, swaps zIndex, pushes ONE undo', () => {
    const a = graph.addElement('rect');
    const b = graph.addElement('rect');
    const c = graph.addElement('rect');
    const before = graph.getHistory().undo;

    moveButton(b.id, 'down').click();

    expect(rowIds()).toEqual([c.id, a.id, b.id]); // b sank one position
    expect(zs([a.id, b.id, c.id])).toEqual([1, 0, 2]);
    expect(graph.getHistory().undo).toBe(before + 1);
  });

  it('ref row: ▲ lifts the reference one step between shapes; ▼ disabled at the bottom', () => {
    const back = graph.addElement('rect'); // z 0
    const front = graph.addElement('rect'); // z 1
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 40, height: 40 }); // z −1

    expect(rowIds()).toEqual([front.id, back.id, ref.id]);
    expect(moveButton(ref.id, 'down').disabled).toBe(true); // last row
    expect(moveButton(ref.id, 'up').disabled).toBe(false);

    moveButton(ref.id, 'up').click();

    expect(rowIds()).toEqual([front.id, ref.id, back.id]); // ref interleaved
    expect(graph.getReferenceImage(ref.id)!.zIndex).toBe(0);
    expect(zs([back.id, front.id])).toEqual([-1, 1]);
  });

  it('clicking ▲/▼ moves without changing the selection', () => {
    graph.addElement('rect'); // z 0
    const b = graph.addElement('rect'); // z 1
    graph.addElement('rect'); // z 2

    moveButton(b.id, 'up').click();

    expect(selection.isEmpty).toBe(true);
    expect(forwarded).toHaveLength(0);
    expect(rowFor(b.id).classList.contains('vs-layer-row--selected')).toBe(false);
  });

  it('group children are not individually reorderable (both buttons disabled)', () => {
    const r1 = graph.addElement('rect');
    const r2 = graph.addElement('rect');
    const groupId = graph.groupElements([r1.id, r2.id])!;

    expect(moveButton(r1.id, 'up').disabled).toBe(true);
    expect(moveButton(r1.id, 'down').disabled).toBe(true);
    expect(moveButton(r2.id, 'up').disabled).toBe(true);
    expect(moveButton(r2.id, 'down').disabled).toBe(true);
    // The group itself IS movable (as a whole): first row → ▲ off, ▼ on.
    expect(moveButton(groupId, 'up').disabled).toBe(true);
    expect(moveButton(groupId, 'down').disabled).toBe(false);
  });
});

describe('layers panel — inline rename (T-L4)', () => {
  /** Double-click a row (the listener is delegated on the list). */
  function dblClick(id: string): void {
    rowFor(id).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  }

  /** The inline rename input of a row (throws when the editor is closed). */
  function renameInput(id: string): HTMLInputElement {
    const input = rowFor(id).querySelector<HTMLInputElement>('input.vs-layer-rename');
    if (!input) throw new Error(`No rename input on row ${id}`);
    return input;
  }

  /** Fire a key on the inline input (Enter / Escape). */
  function press(input: HTMLInputElement, key: string): void {
    input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  }

  /** The visible label of a row. */
  function label(id: string): string | null | undefined {
    return rowFor(id).querySelector('.vs-layer-name')?.textContent;
  }

  it('double-click opens the input seeded with the current name (row content hidden)', () => {
    const named = graph.addElement('rect');
    expect(graph.setElementName(named.id, 'Marco exterior')).toBe(true);

    dblClick(named.id);

    const input = renameInput(named.id);
    expect(input.value).toBe('Marco exterior');
    expect(input.closest('.vs-layer-row')?.dataset.layerId).toBe(named.id);
    expect(rowFor(named.id).querySelector('.vs-layer-main')?.getAttribute('style')).toContain(
      'display: none',
    );
  });

  it('double-click on an element WITHOUT a name opens an EMPTY input (never the short id)', () => {
    const unnamed = graph.addElement('ellipse');

    dblClick(unnamed.id);

    expect(renameInput(unnamed.id).value).toBe('');
  });

  it('Enter commits: setElementName called with the raw value, label updates, ONE undo', () => {
    const el = graph.addElement('rect');
    const spy = vi.spyOn(graph, 'setElementName');
    const before = graph.getHistory().undo;

    dblClick(el.id);
    const input = renameInput(el.id);
    input.value = '  Cuadrado nuevo  ';
    press(input, 'Enter');

    // The panel passes the RAW draft; T-L1 validation/trim lives in the graph.
    expect(spy).toHaveBeenCalledWith(el.id, '  Cuadrado nuevo  ');
    expect(graph.getElement(el.id)!.name).toBe('Cuadrado nuevo');
    expect(label(el.id)).toBe('Cuadrado nuevo');
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(rowFor(el.id).querySelector('input.vs-layer-rename')).toBeNull();
  });

  it('blur commits like Enter', () => {
    const el = graph.addElement('rect');
    const spy = vi.spyOn(graph, 'setElementName');
    const before = graph.getHistory().undo;

    dblClick(el.id);
    const input = renameInput(el.id);
    input.value = 'Nombre por blur';
    input.dispatchEvent(new Event('blur'));

    expect(spy).toHaveBeenCalledWith(el.id, 'Nombre por blur');
    expect(graph.getElement(el.id)!.name).toBe('Nombre por blur');
    expect(label(el.id)).toBe('Nombre por blur');
    expect(graph.getHistory().undo).toBe(before + 1);
  });

  it('Escape cancels: label restored, NO mutation, NO undo', () => {
    const el = graph.addElement('rect');
    expect(graph.setElementName(el.id, 'Original')).toBe(true);
    const spy = vi.spyOn(graph, 'setElementName');
    const before = graph.getHistory().undo;

    dblClick(el.id);
    const input = renameInput(el.id);
    input.value = 'borrador';
    press(input, 'Escape');

    expect(spy).not.toHaveBeenCalled();
    expect(graph.getElement(el.id)!.name).toBe('Original');
    expect(label(el.id)).toBe('Original');
    expect(graph.getHistory().undo).toBe(before);
    expect(rowFor(el.id).querySelector('input.vs-layer-rename')).toBeNull();
  });

  it('blank input clears the name: model field deleted, row falls back to the short id', () => {
    const el = graph.addElement('rect');
    expect(graph.setElementName(el.id, 'Temporal')).toBe(true);
    const before = graph.getHistory().undo;

    dblClick(el.id);
    const input = renameInput(el.id);
    expect(input.value).toBe('Temporal'); // seeded with the current name
    input.value = '';
    press(input, 'Enter');

    expect(graph.getElement(el.id)!.name).toBeUndefined();
    expect(label(el.id)).toBe(shortId(el.id));
    expect(graph.getHistory().undo).toBe(before + 1); // clearing is an effective rename
  });

  it('reference rows are NOT renameable (no `name` this round — `Ref N` stays)', () => {
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    const spy = vi.spyOn(graph, 'setElementName');

    dblClick(ref.id);

    expect(container.querySelector('input.vs-layer-rename')).toBeNull();
    expect(label(ref.id)).toBe('Ref 1');
    expect(spy).not.toHaveBeenCalled();
  });
});
