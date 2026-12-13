/**
 * Tests for the shared CSS colour check (used by the export dialog and the
 * MCP raster pipeline).
 *
 * Strict TypeScript. No `any`.
 */

import { describe, expect, it } from 'vitest';

import { isCssColor } from './color.js';

describe('isCssColor', () => {
  it('accepts hex and functional notations', () => {
    for (const value of [
      '#fff',
      '#ffffff',
      '#ffffffff',
      '#2563eb',
      'rgb(1, 2, 3)',
      'rgba(1,2,3,0.5)',
      'hsl(120, 50%, 50%)',
      'hsla( 120 , 50% , 50% , .5 )',
    ]) {
      expect(isCssColor(value), value).toBe(true);
    }
  });

  it('rejects everything else', () => {
    for (const value of ['', 'nope', '#ff', '#12345', 'red', 'url(x)', 'rgb(1,2', '1']) {
      expect(isCssColor(value), value).toBe(false);
    }
  });
});
