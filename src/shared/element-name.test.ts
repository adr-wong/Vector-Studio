/**
 * src/shared/element-name.test.ts — validateElementName: trim, blank ⇒
 * clear, maximum length, control characters (plan layers-and-naming T-L1).
 */

import { describe, it, expect } from 'vitest';
import { validateElementName, MAX_ELEMENT_NAME_LENGTH } from './element-name.js';

// Control characters built by code point so the source file stays plain ASCII.
const BEL = String.fromCharCode(7); // C0 — never trimmed by trim()
const DEL = String.fromCharCode(127); // DEL
const C1 = String.fromCharCode(0x85); // C1 (NEL)
const LF = String.fromCharCode(10); // whitespace at the edges only

describe('validateElementName — normalization', () => {
  it('returns the trimmed name for a padded input', () => {
    const result = validateElementName('  Mi forma  ');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.name).toBe('Mi forma');
  });

  it('keeps inner spaces (only the edges are trimmed)', () => {
    const result = validateElementName('  forma final  ');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.name).toBe('forma final');
  });

  it('blank input maps to undefined (clear the stored name)', () => {
    for (const raw of ['', '   ', '  ' + LF + '  ']) {
      const result = validateElementName(raw);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.name).toBeUndefined();
    }
  });
});

describe('validateElementName — maximum length', () => {
  it(`accepts exactly ${MAX_ELEMENT_NAME_LENGTH} characters`, () => {
    const result = validateElementName('x'.repeat(MAX_ELEMENT_NAME_LENGTH));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.name).toHaveLength(MAX_ELEMENT_NAME_LENGTH);
  });

  it('rejects a name one character over the maximum', () => {
    const result = validateElementName('x'.repeat(MAX_ELEMENT_NAME_LENGTH + 1));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain(String(MAX_ELEMENT_NAME_LENGTH));
  });

  it('measures length AFTER trimming', () => {
    const padded = ' ' + 'x'.repeat(MAX_ELEMENT_NAME_LENGTH) + '  ';
    const result = validateElementName(padded);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.name).toHaveLength(MAX_ELEMENT_NAME_LENGTH);
  });
});

describe('validateElementName — control characters', () => {
  it('rejects C0, DEL and C1 controls anywhere in the value', () => {
    expect(validateElementName('abc' + BEL).ok).toBe(false);
    expect(validateElementName('abc' + DEL).ok).toBe(false);
    expect(validateElementName('abc' + C1).ok).toBe(false);
  });

  it('rejects an interior newline (only edge whitespace is trimmed)', () => {
    expect(validateElementName('linea' + LF + 'salto').ok).toBe(false);
  });

  it('a lone control character is an error, not a clear', () => {
    expect(validateElementName(BEL).ok).toBe(false);
  });
});
