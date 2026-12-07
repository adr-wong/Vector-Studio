/**
 * src/host/ui/preview.test.ts — Ticket 008 / spec 02: the preview pane never
 * renders reference images (clean output view); hidden elements stay excluded
 * and the preview tracks element changes.
 *
 * Strict TypeScript. No `any`.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { DocumentGraph } from '../scene-graph/graph.js';
import { Preview } from './preview.js';

const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';

describe('Preview — reference images excluded (ticket 008)', () => {
  let graph: DocumentGraph;
  let container: HTMLElement;
  let preview: Preview;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument({ width: 400, height: 300, title: 'Preview Doc' });
    container = document.createElement('div');
    document.body.appendChild(container);
    preview = new Preview({ container }, graph);
  });

  function svgMarkup(): string {
    return (preview.getElement() as unknown as Element).outerHTML;
  }

  it('renders a visible reference image NOT at all, while rendering the rect', () => {
    const rect = graph.addElement('rect');
    graph.setElementPosition(rect.id, 10, 10);
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 100, height: 50 });
    expect(ref.visible).toBe(true);

    const markup = svgMarkup();

    expect(markup).toContain(`<rect data-id="${rect.id}"`);
    expect(markup).not.toContain('data:image');
    expect(markup).not.toContain(ref.id);
    expect(markup).not.toContain('<image');
  });

  it('excludes multiple reference images', () => {
    const rect = graph.addElement('rect');
    const a = graph.addReferenceImage({ src: 'data:image/png;base64,AAAA', width: 10, height: 10 });
    const b = graph.addReferenceImage({ src: 'data:image/png;base64,BBBB', width: 20, height: 20 });
    const c = graph.addReferenceImage({ src: 'data:image/png;base64,CCCC', width: 30, height: 30 });

    const markup = svgMarkup();

    expect(markup).toContain(`<rect data-id="${rect.id}"`);
    expect(markup).not.toContain('data:image');
    for (const ref of [a, b, c]) {
      expect(markup).not.toContain(ref.id);
      expect(markup).not.toContain(ref.src);
    }
    expect(markup).not.toContain('<image');
  });

  it('excludes a hidden reference image too (refs never render, visible or not)', () => {
    const ref = graph.addReferenceImage({ src: DATA_URL, width: 10, height: 10 });
    graph.setReferenceImageVisibility(ref.id, false);

    const markup = svgMarkup();
    expect(markup).not.toContain('data:image');
    expect(markup).not.toContain(ref.id);
    expect(markup).not.toContain('<image');
  });

  it('still excludes hidden elements', () => {
    const visible = graph.addElement('rect');
    const hidden = graph.addElement('ellipse');
    graph.setElementVisibility(hidden.id, false);

    const markup = svgMarkup();
    expect(markup).toContain(`<rect data-id="${visible.id}"`);
    expect(markup).not.toContain(hidden.id);
  });

  it('re-renders when elements change (smoke)', () => {
    const first = graph.addElement('rect');
    expect(svgMarkup()).toContain(`<rect data-id="${first.id}"`);

    const second = graph.addElement('ellipse');
    expect(svgMarkup()).toContain(`<ellipse data-id="${second.id}"`);

    graph.removeElement(first.id);
    expect(svgMarkup()).not.toContain(first.id);
    expect(svgMarkup()).toContain(`<ellipse data-id="${second.id}"`);
  });
});
