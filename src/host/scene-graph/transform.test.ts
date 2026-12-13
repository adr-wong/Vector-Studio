/**
 * src/host/scene-graph/transform.test.ts — Move / resize / rotate math (spec 02).
 */

import { describe, it, expect } from 'vitest';
import {
  getElementBounds,
  moveElementProperties,
  resizeElementProperties,
  rotateElementProperties,
  scaleElementProperties,
  translatePoint,
  buildTransformMatrix,
  decomposeMatrix,
} from './transform.js';
import { createElement } from '../../shared/elements.js';

describe('transform', () => {
  it('translatePoint shifts a point', () => {
    const p = translatePoint(10, 20, 5, -3);
    expect(p.x).toBe(15);
    expect(p.y).toBe(17);
  });

  it('buildTransformMatrix and decompose round-trip translate', () => {
    const m = buildTransformMatrix({ tx: 10, ty: 20 });
    const d = decomposeMatrix(m);
    expect(d.tx).toBe(10);
    expect(d.ty).toBe(20);
    expect(d.sx).toBe(1);
    expect(d.sy).toBe(1);
    expect(d.rotate).toBe(0);
  });

  it('buildTransformMatrix applies rotation', () => {
    const m = buildTransformMatrix({ rotate: 90 });
    const d = decomposeMatrix(m);
    expect(d.rotate).toBeCloseTo(90, 1);
  });

  it('getElementBounds for rect', () => {
    const el = createElement('rect');
    el.properties.x = 10;
    el.properties.y = 20;
    el.properties.width = 100;
    el.properties.height = 50;
    const b = getElementBounds(el);
    expect(b.left).toBe(10);
    expect(b.top).toBe(20);
    expect(b.width).toBe(100);
    expect(b.height).toBe(50);
    expect(b.centerX).toBe(60);
    expect(b.centerY).toBe(45);
  });

  it('getElementBounds for ellipse', () => {
    const el = createElement('ellipse');
    el.properties.cx = 100;
    el.properties.cy = 100;
    el.properties.rx = 30;
    el.properties.ry = 20;
    const b = getElementBounds(el);
    expect(b.left).toBe(70);
    expect(b.right).toBe(130);
    expect(b.top).toBe(80);
    expect(b.bottom).toBe(120);
  });

  it('getElementBounds for line', () => {
    const el = createElement('line');
    el.properties.x1 = 10;
    el.properties.y1 = 10;
    el.properties.x2 = 40;
    el.properties.y2 = 30;
    const b = getElementBounds(el);
    expect(b.left).toBe(10);
    expect(b.top).toBe(10);
    expect(b.right).toBe(40);
    expect(b.bottom).toBe(30);
  });

  it('getElementBounds for text', () => {
    const el = createElement('text');
    el.properties.x = 10;
    el.properties.y = 40;
    el.properties['font-size'] = 20;
    el.properties.content = 'hi';
    const b = getElementBounds(el);
    expect(b.left).toBe(10);
    expect(b.top).toBe(20);
  });

  it('moveElementProperties shifts rect by dx/dy', () => {
    const el = createElement('rect');
    el.properties.x = 10;
    el.properties.y = 20;
    const next = moveElementProperties(el, 5, 7);
    expect(next.x).toBe(15);
    expect(next.y).toBe(27);
    expect(next.width).toBe(100);
    expect(next.height).toBe(60);
  });

  it('moveElementProperties shifts ellipse center', () => {
    const el = createElement('ellipse');
    el.properties.cx = 100;
    el.properties.cy = 100;
    const next = moveElementProperties(el, 10, -5);
    expect(next.cx).toBe(110);
    expect(next.cy).toBe(95);
  });

  it('moveElementProperties shifts line endpoints', () => {
    const el = createElement('line');
    el.properties.x1 = 0;
    el.properties.y1 = 0;
    el.properties.x2 = 10;
    el.properties.y2 = 10;
    const next = moveElementProperties(el, 3, 4);
    expect(next.x1).toBe(3);
    expect(next.y1).toBe(4);
    expect(next.x2).toBe(13);
    expect(next.y2).toBe(14);
  });

  it('resizeElementProperties sets rect width/height', () => {
    const el = createElement('rect');
    el.properties.width = 100;
    el.properties.height = 60;
    const next = resizeElementProperties(el, 200, 150);
    expect(next.width).toBe(200);
    expect(next.height).toBe(150);
  });

  it('resizeElementProperties clamps to minimum 1', () => {
    const el = createElement('rect');
    el.properties.width = 100;
    el.properties.height = 60;
    const next = resizeElementProperties(el, 0, -5);
    expect(next.width).toBe(1);
    expect(next.height).toBe(1);
  });

  it('resizeElementProperties sets ellipse rx/ry as half width/height', () => {
    const el = createElement('ellipse');
    el.properties.rx = 30;
    el.properties.ry = 20;
    const next = resizeElementProperties(el, 80, 40);
    expect(next.rx).toBe(40);
    expect(next.ry).toBe(20);
  });

  it('resizeElementProperties keeps a horizontal line horizontal (no 1 px slope)', () => {
    const el = createElement('line');
    el.properties.x1 = 50;
    el.properties.y1 = 110;
    el.properties.x2 = 150;
    el.properties.y2 = 110;
    // bbox height is 0 → the 1 px clamp must not tilt the line.
    const next = resizeElementProperties(el, 130, 0);
    expect(next.x1).toBe(50);
    expect(next.y1).toBe(110);
    expect(next.x2).toBe(180);
    expect(next.y2).toBe(110);
  });

  it('resizeElementProperties keeps a vertical line vertical (no sideways jump)', () => {
    const el = createElement('line');
    el.properties.x1 = 100;
    el.properties.y1 = 50;
    el.properties.x2 = 100;
    el.properties.y2 = 110;
    // bbox width is 0 → the 1 px clamp must not push the line sideways.
    const next = resizeElementProperties(el, 0, 70);
    expect(next.x1).toBe(100);
    expect(next.y1).toBe(50);
    expect(next.x2).toBe(100);
    expect(next.y2).toBe(120);
  });

  it('resizeElementProperties preserves the orientation of an inverted line', () => {
    const el = createElement('line');
    el.properties.x1 = 150;
    el.properties.y1 = 110;
    el.properties.x2 = 50;
    el.properties.y2 = 50;
    const next = resizeElementProperties(el, 90, 40);
    expect(next.x1).toBe(150);
    expect(next.y1).toBe(110);
    // Still pointing up-left: x2 < x1 and y2 < y1, with the requested size.
    expect(next.x2).toBe(60);
    expect(next.y2).toBe(70);
    expect(next.x2!).toBeLessThan(next.x1!);
    expect(next.y2!).toBeLessThan(next.y1!);
  });

  it('resizeElementProperties never moves the opposite endpoint (x1,y1)', () => {
    const cases = [
      { x1: 50, y1: 110, x2: 150, y2: 110 }, // horizontal
      { x1: 100, y1: 50, x2: 100, y2: 110 }, // vertical
      { x1: 150, y1: 110, x2: 50, y2: 50 }, // inverted
      { x1: 50, y1: 50, x2: 150, y2: 110 }, // default diagonal
    ];
    for (const c of cases) {
      const el = createElement('line');
      el.properties.x1 = c.x1;
      el.properties.y1 = c.y1;
      el.properties.x2 = c.x2;
      el.properties.y2 = c.y2;
      const next = resizeElementProperties(el, 200, 150);
      expect(next.x1).toBe(c.x1);
      expect(next.y1).toBe(c.y1);
    }
  });

  it('rotateElementProperties stores rotation', () => {
    const el = createElement('rect');
    const next = rotateElementProperties(el, 45);
    expect(next.rotation).toBe(45);
  });

  it('resizeElementProperties scales a path to target size, preserving top-left', () => {
    const el = createElement('path');
    el.properties.d = 'M 10 20 L 110 20 L 110 70 L 10 70 Z';
    const before = getElementBounds(el);
    expect(before.left).toBe(10);
    expect(before.top).toBe(20);
    expect(before.width).toBe(100);
    expect(before.height).toBe(50);

    const next = resizeElementProperties(el, 200, 150);
    const el2 = { ...el, properties: next };
    const after = getElementBounds(el2);
    expect(after.left).toBeCloseTo(10, 5);
    expect(after.top).toBeCloseTo(20, 5);
    expect(after.width).toBeCloseTo(200, 5);
    expect(after.height).toBeCloseTo(150, 5);
  });

  it('resizeElementProperties scales a polygon to target size, preserving top-left', () => {
    const el = createElement('polygon');
    el.properties.points = '10,20 110,20 110,70 10,70';
    const before = getElementBounds(el);
    expect(before.left).toBe(10);
    expect(before.top).toBe(20);
    expect(before.width).toBe(100);
    expect(before.height).toBe(50);

    const next = resizeElementProperties(el, 50, 25);
    const el2 = { ...el, properties: next };
    const after = getElementBounds(el2);
    expect(after.left).toBeCloseTo(10, 5);
    expect(after.top).toBeCloseTo(20, 5);
    expect(after.width).toBeCloseTo(50, 5);
    expect(after.height).toBeCloseTo(25, 5);
  });

  it('scaleElementProperties on path scales around given origin', () => {
    const el = createElement('path');
    el.properties.d = 'M 10 20 L 30 40';
    const next = scaleElementProperties(el, 2, 2, 0, 0);
    expect(next.d).toBe('M 20 40 L 60 80');
  });

  it('scaleElementProperties on path scales around a non-zero origin', () => {
    const el = createElement('path');
    el.properties.d = 'M 10 20 L 30 40';
    // p' = o + (p - o) * s with o=(10,20), s=2 → (10,20) and (50,60)
    const next = scaleElementProperties(el, 2, 2, 10, 20);
    expect(next.d).toBe('M 10 20 L 50 60');
  });
});
