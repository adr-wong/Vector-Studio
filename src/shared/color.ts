/**
 * shared/color.ts — CSS colour validation shared by the export dialog (host)
 * and the MCP raster pipeline (src/mcp/raster.ts).
 *
 * Extracted in Phase 6 because the MCP tool needed the same check the dialog
 * performs and the pattern had just been copied a second time (project rule:
 * duplication = debt, extract on the second copy). Pure: no DOM, no state.
 *
 * Strict TypeScript. No `any`.
 */

/** `#rgb` / `#rrggbb` / `#rrggbbaa`. */
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/** `rgb()` / `rgba()` / `hsl()` / `hsla()` notations (whitespace tolerant). */
const FUNCTIONAL_COLOR = /^(?:rgb|rgba|hsl|hsla)\(\s*[^()]+\s*\)$/;

/** Whether `value` parses as a CSS colour the canvas/PDF writers understand. */
export function isCssColor(value: string): boolean {
  return HEX_COLOR.test(value) || FUNCTIONAL_COLOR.test(value);
}
