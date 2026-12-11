/**
 * download.ts — shared file-download helpers (Blob → object URL → anchor).
 *
 * Single implementation of a pattern that used to be duplicated verbatim in
 * `host/ui/export.ts` (SVG) and `host/ui/panels/library-panel.ts` (JSON).
 */

/** Trigger a browser download of `content` as `filename` with `mimeType`. */
export function downloadBlob(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Download `data` as pretty-printed JSON (`application/json`). */
export function downloadJson(data: unknown, filename: string): void {
  downloadBlob(JSON.stringify(data, null, 2), filename, 'application/json');
}

/** Lowercase filename slug: non `[a-z0-9]` runs → `-`, trimmed, `fallback` if empty. */
export function slugify(text: string, fallback: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || fallback;
}
