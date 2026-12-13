/**
 * shared/element-name.ts — Element name validation (layers & naming T-L1).
 *
 * Hand-rolled checks (no dependencies), in the style of validatePathData:
 * a discriminated `ok` result carrying the NORMALIZED value. Pure module:
 * no DOM dependency. Reusable by host, worker, and MCP layers.
 *
 * Strict TypeScript. No `any`.
 */

/** Maximum length of an element name AFTER trimming (plan layers-and-naming). */
export const MAX_ELEMENT_NAME_LENGTH = 64;

/**
 * Detect control characters: C0 (0x00-0x1f), DEL (0x7f) and C1 (0x80-0x9f).
 * `trim()` already removes the whitespace members of C0 (TAB/LF/CR/VT/FF),
 * so anything still matching here is a control character that must never
 * end up stored in a name. Checked by code point so the source stays ASCII.
 */
function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

/**
 * Result of {@link validateElementName}.
 *
 * - `{ ok: true; name }` — valid; `name` is the TRIMMED input, or
 *   `undefined` when the input is blank after trimming ⇒ the caller must
 *   CLEAR (delete) the element's `name` field.
 * - `{ ok: false; message }` — invalid (too long / control characters);
 *   the caller must not mutate anything.
 */
export type ElementNameValidation =
  { ok: true; name: string | undefined } | { ok: false; message: string };

/**
 * Validate and normalize a candidate element name.
 *
 * Rules (plan layers-and-naming B2): trim the edges; blank ⇒ clear the
 * name (`name: undefined`); at most {@link MAX_ELEMENT_NAME_LENGTH}
 * characters after trimming; no control characters anywhere in the value.
 */
export function validateElementName(raw: string): ElementNameValidation {
  const name = raw.trim();
  if (name === '') return { ok: true, name: undefined };
  if (hasControlChars(name)) {
    return { ok: false, message: 'El nombre no puede contener caracteres de control' };
  }
  if (name.length > MAX_ELEMENT_NAME_LENGTH) {
    return {
      ok: false,
      message: `El nombre no puede superar ${MAX_ELEMENT_NAME_LENGTH} caracteres`,
    };
  }
  return { ok: true, name };
}
