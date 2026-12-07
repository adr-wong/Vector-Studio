/**
 * host/ui/export.ts — Standalone SVG export.
 *
 * Serializes the internal Document to an SVG string matching the preview, then
 * downloads it as a .svg file. Reference images are excluded by default.
 *
 * Strict TypeScript. No `any`.
 */

import type { DocumentGraph } from '../scene-graph/graph.js';
import type { Element } from '../../shared/model.js';
import { getElementBounds } from '../scene-graph/transform.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

export interface ExportOptions {
  filename?: string;
  includeReferenceImages?: boolean;
}

export class SvgExporter {
  private graph: DocumentGraph;

  constructor(graph: DocumentGraph) {
    this.graph = graph;
  }

  /** Serialize the current document to an SVG string. */
  serialize(options: ExportOptions = {}): string {
    const doc = this.graph.getDocument();
    const includeRefs = options.includeReferenceImages ?? false;

    const lines: string[] = [];
    lines.push('<?xml version="1.0" encoding="UTF-8"?>');
    lines.push(
      `<svg xmlns="${SVG_NS}" xmlns:xlink="${XLINK_NS}" width="${doc.width}" height="${doc.height}" viewBox="0 0 ${doc.width} ${doc.height}">`,
    );
    lines.push(`  <title>${escapeXml(doc.metadata.title ?? 'Untitled')}</title>`);
    lines.push(`  <desc>Exported by Vector Studio</desc>`);

    // Background.
    lines.push(`  <rect x="0" y="0" width="${doc.width}" height="${doc.height}" fill="#ffffff"/>`);

    // Elements in z-order.
    for (const element of this.graph.getElementsSortedByZ()) {
      if (!element.visible) continue;
      lines.push(`    ${this.elementToSvgString(element)}`);
    }

    // Reference images (excluded by default per spec).
    if (includeRefs) {
      for (const ref of doc.referenceImages) {
        if (!ref.visible) continue;
        lines.push(
          `    <image x="${ref.x}" y="${ref.y}" width="${ref.width}" height="${ref.height}" href="${escapeXml(ref.src)}" opacity="${ref.opacity}"/>`,
        );
      }
    }

    lines.push('</svg>');
    return lines.join('\n');
  }

  /** Download the serialized SVG as a file. */
  download(options: ExportOptions = {}): string {
    const svg = this.serialize(options);
    const filename = options.filename || `${this.sanitizeFilename(this.graph.getDocument().metadata.title)}.svg`;
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return svg;
  }

  /** Convert one internal Element to an SVG markup string. */
  private elementToSvgString(element: Element): string {
    const p = element.properties;
    const fill = escapeAttr(p.fill ?? 'none');
    const stroke = escapeAttr(p.stroke ?? 'none');
    const strokeWidth = p['stroke-width'] ?? 1;
    const opacity = p.opacity ?? 1;
    const id = escapeAttr(element.id);
    const locked = element.locked ? ' data-locked="true"' : '';
    const vis = element.visible ? '' : ' visibility="hidden"';

    let geom = '';
    let tag: string = element.type;
    let transform = '';

    const rotation = (p.rotation as number | undefined) ?? 0;
    if (rotation) {
      const b = getElementBounds(element);
      transform = ` transform="rotate(${rotation} ${b.centerX} ${b.centerY})"`;
    }

    switch (element.type) {
      case 'rect':
        geom = `x="${p.x ?? 0}" y="${p.y ?? 0}" width="${p.width ?? 0}" height="${p.height ?? 0}"`;
        if (p.rx) geom += ` rx="${p.rx}"`;
        if (p.ry) geom += ` ry="${p.ry}"`;
        break;
      case 'ellipse':
        tag = 'ellipse';
        geom = `cx="${p.cx ?? 0}" cy="${p.cy ?? 0}" rx="${p.rx ?? 0}" ry="${p.ry ?? 0}"`;
        break;
      case 'line':
        geom = `x1="${p.x1 ?? 0}" y1="${p.y1 ?? 0}" x2="${p.x2 ?? 0}" y2="${p.y2 ?? 0}" fill="none"`;
        break;
      case 'path':
        geom = `d="${escapeAttr(p.d ?? '')}"`;
        break;
      case 'polygon':
        geom = `points="${escapeAttr(p.points ?? '')}"`;
        break;
      case 'text':
        tag = 'text';
        geom = `x="${p.x ?? 0}" y="${p.y ?? 0}" font-family="${escapeAttr(p['font-family'] ?? 'sans-serif')}" font-size="${p['font-size'] ?? 24}"`;
        geom += `>${escapeXml(p.content ?? '')}</text>`;
        break;
      case 'image':
        geom = `x="${p.x ?? 0}" y="${p.y ?? 0}" width="${p.width ?? 0}" height="${p.height ?? 0}" href="${escapeAttr(p.src ?? '')}"`;
        break;
      case 'group':
        tag = 'g';
        geom = `transform="translate(${p.x ?? 0},${p.y ?? 0})"`;
        break;
    }

    if (element.type === 'text') {
      return `<text id="${id}"${locked}${vis} ${geom}</text>`;
    }
    return `<${tag} id="${id}"${locked}${vis}${transform} fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" opacity="${opacity}" ${geom}/>`;
  }

  private sanitizeFilename(title: string): string {
    return title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'document';
  }
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(text: string): string {
  return escapeXml(text);
}
