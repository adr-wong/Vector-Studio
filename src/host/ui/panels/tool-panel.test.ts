/**
 * src/host/ui/panels/tool-panel.test.ts — Phase 4.6 A4: the panel's Delete and
 * Duplicate actions operate on the WHOLE selection (not only the primary),
 * each as exactly ONE history entry.
 *
 * Strict TypeScript. No `any`.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { DocumentGraph } from '../../scene-graph/graph.js';
import { Selection } from '../../scene-graph/selection.js';
import { ToolPanel } from './tool-panel.js';

/** Find a panel button by its visible label. */
function button(root: HTMLElement, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find((b) => b.textContent === label);
  if (!found) throw new Error(`button "${label}" not found`);
  return found;
}

describe('ToolPanel — whole-selection delete/duplicate (Phase 4.6 A4)', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let root: HTMLElement;
  let rectA: string;
  let rectB: string;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    rectA = graph.addElement('rect').id;
    rectB = graph.addElement('rect').id;

    // Selected BEFORE the panel exists so both action buttons are enabled.
    selection = new Selection();
    selection.set([rectA, rectB]);

    const container = document.createElement('div');
    document.body.appendChild(container);
    root = new ToolPanel({ container }, graph, selection).getElement();
  });

  it('Delete removes EVERY selected element in one undo entry', () => {
    const before = graph.getHistory().undo;

    button(root, 'Delete').click();

    expect(graph.getElementsSortedByZ()).toHaveLength(0);
    expect(selection.isEmpty).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 1);

    graph.undo();
    expect(graph.getElementsSortedByZ()).toHaveLength(2);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('Duplicate copies EVERY selected element in one undo entry and selects the copies', () => {
    const before = graph.getHistory().undo;

    button(root, 'Duplicate').click();

    expect(graph.getElementsSortedByZ()).toHaveLength(4);
    expect(graph.getHistory().undo).toBe(before + 1);

    // The copies (not the originals) are the new selection.
    expect(selection.size).toBe(2);
    const selected = new Set(selection.idsSnapshot);
    expect(selected.has(rectA)).toBe(false);
    expect(selected.has(rectB)).toBe(false);

    graph.undo();
    expect(graph.getElementsSortedByZ()).toHaveLength(2);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('with a single element selected the actions behave exactly as before', () => {
    selection.set([rectA]);
    const before = graph.getHistory().undo;

    button(root, 'Duplicate').click();
    expect(graph.getElementsSortedByZ()).toHaveLength(3);
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(selection.size).toBe(1);
    expect(selection.primary).not.toBe(rectA);

    button(root, 'Delete').click();
    expect(graph.getElementsSortedByZ()).toHaveLength(2);
    expect(selection.isEmpty).toBe(true);
    expect(graph.getHistory().undo).toBe(before + 2);
  });
});
