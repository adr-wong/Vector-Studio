/**
 * shared/errors.ts — the one way to turn a caught failure into display text.
 *
 * The `err instanceof Error ? err.message : String(err)` expression used to be
 * copy-pasted across app.ts, library-panel, indexeddb and library-store.
 * Domain-specific fallbacks (e.g. "Invalid SVG file") stay at their call sites.
 */

/** Human-readable message extracted from a thrown/rejected value. */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
