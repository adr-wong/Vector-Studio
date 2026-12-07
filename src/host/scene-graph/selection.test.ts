/**
 * src/host/scene-graph/selection.test.ts — Selection state tests (spec 02: Select element
 * + Phase 2 reference-image selection).
 */

import { describe, it, expect } from 'vitest';
import { Selection } from './selection.js';
import type { SelectionChangeDetail } from './selection.js';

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

describe('Selection — reference images', () => {
  it('selectReference selects the ref and clears element selection', () => {
    const s = new Selection();
    s.select('a');
    s.selectReference('ref1');
    expect(s.selectedReferenceId).toBe('ref1');
    expect(s.primaryReference).toBe('ref1');
    expect(s.size).toBe(0);
    expect(s.primary).toBeUndefined();
    expect(s.isEmpty).toBe(false);
  });

  it('selecting an element clears the reference selection (mutual exclusion)', () => {
    const s = new Selection();
    s.selectReference('ref1');
    s.select('a');
    expect(s.selectedReferenceId).toBeUndefined();
    expect(s.primary).toBe('a');
    expect(s.isEmpty).toBe(false);
  });

  it('add/set/toggle selecting elements also clear the reference selection', () => {
    const s = new Selection();
    s.selectReference('ref1');
    s.add('a');
    expect(s.selectedReferenceId).toBeUndefined();

    s.selectReference('ref1');
    s.set(['b', 'c']);
    expect(s.selectedReferenceId).toBeUndefined();
    expect(s.size).toBe(2);

    s.selectReference('ref1');
    s.toggle('d');
    expect(s.selectedReferenceId).toBeUndefined();
    expect(s.has('d')).toBe(true);
  });

  it('clear() clears both element and reference selection', () => {
    const s = new Selection();
    s.selectReference('ref1');
    expect(s.isEmpty).toBe(false);
    s.clear();
    expect(s.isEmpty).toBe(true);
    expect(s.selectedReferenceId).toBeUndefined();

    s.select('a');
    s.clear();
    expect(s.isEmpty).toBe(true);
    expect(s.primary).toBeUndefined();
  });

  it('re-selecting the same reference does not dispatch change', () => {
    const s = new Selection();
    let count = 0;
    s.addEventListener('change', () => {
      count += 1;
    });
    s.selectReference('ref1');
    expect(count).toBe(1);
    s.selectReference('ref1');
    expect(count).toBe(1);
  });

  it('change event detail carries id and referenceId', () => {
    const s = new Selection();
    const details: SelectionChangeDetail[] = [];
    s.addEventListener('change', (evt: Event) => {
      details.push((evt as CustomEvent<SelectionChangeDetail>).detail);
    });

    s.select('a');
    s.selectReference('ref1');
    s.clear();

    expect(details).toEqual([
      { id: 'a', referenceId: undefined },
      { id: undefined, referenceId: 'ref1' },
      { id: undefined, referenceId: undefined },
    ]);
  });
});
