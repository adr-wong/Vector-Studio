/**
 * host/ui/preview.ts — Preview pane: renders the document as a clean SVG (no selection
 * indicators), staying in sync with the DocumentGraph.
 *
 * Strict TypeScript. No `any`.
 */

import type { DocumentGraph } from '../scene-graph/graph.js';
import type { Element } from '../../shared/model.js';
import { getElementBounds } from '../scene-graph/transform.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface PreviewOptions {
  container: HTMLElement;
}

export class Preview {
  private readonly container: HTMLElement;
  private readonly svg: SVGSVGElement;
  private readonly viewport: SVGGElement;

  private graph: DocumentGraph;

  constructor(options: PreviewOptions, graph: DocumentGraph) {
    this.container = options.container;
    this.graph = graph;

    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('width', '100%');
    this.svg.setAttribute('height', '100%');
    this.svg.style.cssText = 'display: block; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px;';
    this.viewport = document.createElementNS(SVG_NS, 'g');
    this.svg.appendChild(this.viewport);
    this.container.appendChild(this.svg);

    this.graph.addEventListener('change', () => this.render());
    this.render();
  }

  /** Resize the preview to fit the container. */
  setSize(width: number, height: number): void {
    this.svg.setAttribute('width', String(width));
    this.svg.setAttribute('height', String(height));
  }

  private render(): void {
    const doc = this.graph.getDocument();
    while (this.viewport.firstChild) {
      this.viewport.removeChild(this.viewport.firstChild);
    }
    this.svg.setAttribute('viewBox', `0 0 ${doc.width} ${doc.height}`);

    const bg = document.createElementNS(SVG_NS, 'rect');
    bg.setAttribute('x', '0');
    bg.setAttribute('y', '0');
    bg.setAttribute('width', String(doc.width));
    bg.setAttribute('height', String(doc.height));
    bg.setAttribute('fill', '#ffffff');
    this.viewport.appendChild(bg);

    // Ticket 008 / spec 02: reference images (doc.referenceImages) are
    // intentionally excluded from the preview — the preview is the clean,
    // exportable output view; refs are tracing aids that only live on the
    // editing canvas and are excluded from exports by default.
    for (const element of this.graph.getElementsSortedByZ()) {
      if (!element.visible) continue;
      const svgEl = this.elementToSvg(element);
      if (svgEl) this.viewport.appendChild(svgEl);
    }
  }

  private elementToSvg(element: Element): SVGElement | null {
    const tag = element.type === 'path' ? 'path' : element.type === 'polygon' ? 'polygon' : element.type;
    const el = document.createElementNS(SVG_NS, tag);
    const p = element.properties;
    el.setAttribute('data-id', element.id);

    el.setAttribute('fill', String(p.fill ?? 'none'));
    el.setAttribute('stroke', String(p.stroke ?? 'none'));
    el.setAttribute('stroke-width', String(p['stroke-width'] ?? 1));
    el.setAttribute('opacity', String(p.opacity ?? 1));

    const rotation = (p.rotation as number | undefined) ?? 0;
    if (rotation) {
      const b = getElementBounds(element);
      el.setAttribute('transform', `rotate(${rotation} ${b.centerX} ${b.centerY})`);
    }

    switch (element.type) {
      case 'rect':
        el.setAttribute('x', String(p.x ?? 0));
        el.setAttribute('y', String(p.y ?? 0));
        el.setAttribute('width', String(p.width ?? 0));
        el.setAttribute('height', String(p.height ?? 0));
        if (p.rx) el.setAttribute('rx', String(p.rx));
        if (p.ry) el.setAttribute('ry', String(p.ry));
        break;
      case 'ellipse':
        el.setAttribute('cx', String(p.cx ?? 0));
        el.setAttribute('cy', String(p.cy ?? 0));
        el.setAttribute('rx', String(p.rx ?? 0));
        el.setAttribute('ry', String(p.ry ?? 0));
        break;
      case 'line':
        el.setAttribute('x1', String(p.x1 ?? 0));
        el.setAttribute('y1', String(p.y1 ?? 0));
        el.setAttribute('x2', String(p.x2 ?? 0));
        el.setAttribute('y2', String(p.y2 ?? 0));
        el.setAttribute('fill', 'none');
        break;
      case 'path':
        el.setAttribute('d', String(p.d ?? ''));
        break;
      case 'polygon':
        el.setAttribute('points', String(p.points ?? ''));
        break;
      case 'text':
        el.setAttribute('x', String(p.x ?? 0));
        el.setAttribute('y', String(p.y ?? 0));
        el.setAttribute('font-family', String(p['font-family'] ?? 'sans-serif'));
        el.setAttribute('font-size', String(p['font-size'] ?? 24));
        el.textContent = p.content ?? '';
        break;
      case 'image':
        el.setAttribute('x', String(p.x ?? 0));
        el.setAttribute('y', String(p.y ?? 0));
        el.setAttribute('width', String(p.width ?? 0));
        el.setAttribute('height', String(p.height ?? 0));
        el.setAttribute('href', p.src ?? '');
        break;
      case 'group':
        el.setAttribute('transform', `translate(${p.x ?? 0},${p.y ?? 0})`);
        break;
    }
    return el;
  }

  /** Get the preview's root element for layout. */
  getElement(): HTMLElement {
    return this.svg as unknown as HTMLElement;
  }
}
