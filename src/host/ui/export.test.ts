/**
 * src/host/ui/export.test.ts — SVG export serialization (spec 02: Export).
 */

import { describe, it, expect } from 'vitest';
import { SvgExporter } from './export.js';
import { DocumentGraph } from '../scene-graph/graph.js';

describe('SvgExporter', () => {
  it('serializes a document with one rect to standalone SVG', () => {
    const g = new DocumentGraph();
    g.createDocument({ width: 200, height: 150, title: 'My Doc' });
    const el = g.addElement('rect');
    g.setElementPosition(el.id, 10, 10);
    g.restyleElement(el.id, { fill: '#ff0000', opacity: 0.8 });

    const exporter = new SvgExporter(g);
    const svg = exporter.serialize();

    expect(svg).toContain('<svg');
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('width="200" height="150"');
    expect(svg).toContain('viewBox="0 0 200 150"');
    expect(svg).toContain('<title>My Doc</title>');
    expect(svg).toContain('id="');
    expect(svg).toContain('fill="#ff0000"');
    expect(svg).toContain('opacity="0.8"');
    expect(svg).toContain('x="10" y="10"');
    expect(svg).toContain('</svg>');
  });

  it('excludes reference images by default', () => {
    const g = new DocumentGraph();
    g.createDocument();
    // Add a reference image directly to the document.
    const doc = g.getDocument();
    doc.referenceImages.push({
      id: 'ref1',
      src: 'data:image/png;base64,abc',
      x: 0, y: 0, width: 100, height: 100,
      opacity: 0.5, visible: true, locked: false, zIndex: 0,
    });

    const exporter = new SvgExporter(g);
    const svg = exporter.serialize();
    expect(svg).not.toContain('ref1');
    expect(svg).not.toContain('data:image/png');
  });

  it('includes reference images only when opted in', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const doc = g.getDocument();
    doc.referenceImages.push({
      id: 'ref1',
      src: 'data:image/png;base64,abc',
      x: 0, y: 0, width: 100, height: 100,
      opacity: 0.5, visible: true, locked: false, zIndex: 0,
    });

    const exporter = new SvgExporter(g);
    const svg = exporter.serialize({ includeReferenceImages: true });
    expect(svg).toContain('<image');
    expect(svg).toContain('data:image/png');
    expect(svg).toContain('opacity="0.5"');
  });

  it('excludes hidden reference images even when includeReferenceImages is true', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const doc = g.getDocument();
    doc.referenceImages.push({
      id: 'ref-hidden',
      src: 'data:image/png;base64,hidden',
      x: 0, y: 0, width: 100, height: 100,
      opacity: 0.5, visible: false, locked: false, zIndex: 0,
    });

    const exporter = new SvgExporter(g);
    const svg = exporter.serialize({ includeReferenceImages: true });
    expect(svg).not.toContain('ref-hidden');
    expect(svg).not.toContain('data:image/png');
    expect(svg).not.toContain('<image');
  });

  it('excludes all reference images by default when multiple are present', () => {
    const g = new DocumentGraph();
    g.createDocument();
    const doc = g.getDocument();
    doc.referenceImages.push(
      {
        id: 'ref-a',
        src: 'data:image/png;base64,aaaa',
        x: 0, y: 0, width: 50, height: 50,
        opacity: 1, visible: true, locked: false, zIndex: 0,
      },
      {
        id: 'ref-b',
        src: 'data:image/jpeg;base64,bbbb',
        x: 10, y: 10, width: 60, height: 60,
        opacity: 0.7, visible: true, locked: false, zIndex: 1,
      },
      {
        id: 'ref-c',
        src: 'data:image/png;base64,cccc',
        x: 20, y: 20, width: 70, height: 70,
        opacity: 0.3, visible: true, locked: false, zIndex: 2,
      },
    );
    const rect = g.addElement('rect');

    const exporter = new SvgExporter(g);
    const svg = exporter.serialize();
    expect(svg).toContain(`id="${rect.id}"`);
    expect(svg).not.toContain('<image');
    expect(svg).not.toContain('data:image');
    for (const id of ['ref-a', 'ref-b', 'ref-c']) {
      expect(svg).not.toContain(id);
    }
  });

  it('download returns the SVG string and creates a blob URL', () => {
    globalThis.URL.createObjectURL = () => 'blob:mock-url';
    globalThis.URL.revokeObjectURL = () => undefined;

    const g = new DocumentGraph();
    g.createDocument({ title: 'Export Test' });
    g.addElement('rect');

    const exporter = new SvgExporter(g);
    const svg = exporter.download({ filename: 'test.svg' });

    expect(typeof svg).toBe('string');
    expect(svg).toContain('<svg');
  });

  it('sanitizes filename', () => {
    globalThis.URL.createObjectURL = () => 'blob:mock-url';
    globalThis.URL.revokeObjectURL = () => undefined;

    const g = new DocumentGraph();
    g.createDocument({ title: 'My Strange/Name!.svg' });
    const exporter = new SvgExporter(g);
    const svg = exporter.download({ filename: undefined as unknown as string });
    expect(typeof svg).toBe('string');
  });
});
