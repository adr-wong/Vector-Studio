/**
 * src/host/ui/panels/layers-panel.test.ts — T-L2 (plan/layers-and-naming.md §5):
 * z-descending rows, shapes + reference images interleaved, group children
 * indented, row labels (name / short id / Ref N), hidden badge, and the
 * two-way selection sync (panel → canvas and canvas → panel).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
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
