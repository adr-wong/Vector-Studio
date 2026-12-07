/**
 * src/host/scene-graph/selection.test.ts — Selection state tests (spec 02: Select element).
 */

import { describe, it, expect } from 'vitest';
import { Selection } from './selection.js';

describe('Selection', () => {
  it('starts empty', () => {
    const s = new Selection();
    expect(s.isEmpty).toBe(true);
    expect(s.size).toBe(0);
    expect(s.primary).toBeUndefined();
  });

  it('selects a single id and sets primary', () => {
    const s = new Selection();
    s.select('a');
    expect(s.has('a')).toBe(true);
    expect(s.size).toBe(1);
    expect(s.primary).toBe('a');
    expect(s.idsSnapshot).toEqual(['a']);
  });

  it('select replaces previous selection', () => {
    const s = new Selection();
    s.select('a');
    s.select('b');
    expect(s.size).toBe(1);
    expect(s.primary).toBe('b');
    expect(s.has('a')).toBe(false);
  });

  it('add supports multi-select', () => {
    const s = new Selection();
    s.select('a');
    s.add('b');
    s.add('c');
    expect(s.size).toBe(3);
    expect(s.primary).toBe('c');
    expect(s.idsSnapshot).toEqual(['a', 'b', 'c']);
  });

  it('add is a no-op for already-selected id', () => {
    const s = new Selection();
    s.select('a');
    s.add('a');
    expect(s.size).toBe(1);
  });

  it('remove removes an id', () => {
    const s = new Selection();
    s.select('a');
    s.add('b');
    s.remove('a');
    expect(s.has('a')).toBe(false);
    expect(s.has('b')).toBe(true);
    expect(s.primary).toBe('b');
  });

  it('toggle adds and removes', () => {
    const s = new Selection();
    s.toggle('a');
    expect(s.has('a')).toBe(true);
    s.toggle('a');
    expect(s.has('a')).toBe(false);
    expect(s.isEmpty).toBe(true);
  });

  it('clear empties selection', () => {
    const s = new Selection();
    s.select('a');
    s.add('b');
    s.clear();
    expect(s.isEmpty).toBe(true);
    expect(s.primary).toBeUndefined();
  });

  it('set replaces selection with multiple ids', () => {
    const s = new Selection();
    s.select('x');
    s.set(['a', 'b', 'c']);
    expect(s.size).toBe(3);
    expect(s.primary).toBe('c');
    expect(s.idsSnapshot).toEqual(['a', 'b', 'c']);
  });
});
