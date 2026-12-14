/**
 * shared/shape-presets.ts — Built-in shape preset catalog for the library (spec 04).
 *
 * Each preset is a complete, standalone `<svg>` markup string (120×120 with
 * `viewBox="0 0 120 120"`) drawn in a consistent icon style: dark slate
 * outline (`#0f172a`, width 5, round joins/caps) over a small harmonized fill
 * palette (accent blue, amber, emerald, rose, white). Pure data — no DOM access.
 *
 * Strict TypeScript. No `any`.
 */

/** A library shape preset: id, display name, category, and standalone SVG markup. */
export interface ShapePreset {
  id: string;
  name: string;
  category: string;
  /** Complete `<svg xmlns=...>` document string, 120×120. */
  svg: string;
}

const SVG_OPEN =
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">';
const SVG_CLOSE = '</svg>';

/** Shared outline style applied to every filled primitive. */
const OUTLINE =
  'stroke="#0f172a" stroke-width="5" stroke-linejoin="round" stroke-linecap="round" opacity="1"';

/** White glyph strokes drawn on top of filled badges. */
const GLYPH =
  'fill="none" stroke="#ffffff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" opacity="1"';

/** Wrap one or more shape primitives in a standalone 120×120 svg document. */
function wrap(inner: string): string {
  return `${SVG_OPEN}${inner}${SVG_CLOSE}`;
}

/**
 * Category id of the editable path templates (ticket 050 D2): geometry
 * authored with M/L/Q/C/Z only — NO `A` arcs, which the advanced path editor
 * treats as read-only — so every node/segment operation (B1 handles and
 * friends) applies to them. `LibraryService.insertShapePreset` selects the
 * freshly inserted elements of THIS category so the canvas paints their node
 * handles immediately.
 */
export const PATH_PRESET_CATEGORY = 'path';

/**
 * Built-in shape preset catalog (spec 04). All geometry sits roughly within
 * the 10..110 region of the 120×120 box so presets render centered with room
 * for their stroke.
 */
export const SHAPE_PRESETS: readonly ShapePreset[] = [
  /* -------------------------------------------------------------- stars */
  {
    id: 'five-point-star',
    name: 'Five-Point Star',
    category: 'stars',
    svg: wrap(
      `<polygon points="60,14 71.2,44.6 103.8,45.8 78.1,65.9 87,97.2 60,79 33,97.2 41.9,65.9 16.3,45.8 48.8,44.6" fill="#2563eb" ${OUTLINE}/>`,
    ),
  },
  {
    id: 'four-point-star',
    name: 'Four-Point Star',
    category: 'stars',
    svg: wrap(
      `<path d="M 60 14 Q 66 50 106 60 Q 66 70 60 106 Q 54 70 14 60 Q 54 50 60 14 Z" fill="#f59e0b" ${OUTLINE}/>`,
    ),
  },
  {
    id: 'six-point-star',
    name: 'Six-Point Star',
    category: 'stars',
    svg: wrap(
      `<polygon points="60,14 73.3,37 99.8,37 86.6,60 99.8,83 73.3,83 60,106 46.7,83 20.2,83 33.4,60 20.2,37 46.7,37" fill="#10b981" ${OUTLINE}/>`,
    ),
  },
  /* ------------------------------------------------------------- arrows */
  {
    id: 'arrow-right',
    name: 'Arrow Right',
    category: 'arrows',
    svg: wrap(
      `<polygon points="14,46 66,46 66,26 106,60 66,94 66,74 14,74" fill="#2563eb" ${OUTLINE}/>`,
    ),
  },
  {
    id: 'arrow-left',
    name: 'Arrow Left',
    category: 'arrows',
    svg: wrap(
      `<polygon points="106,46 54,46 54,26 14,60 54,94 54,74 106,74" fill="#2563eb" ${OUTLINE}/>`,
    ),
  },
  {
    id: 'arrow-up',
    name: 'Arrow Up',
    category: 'arrows',
    svg: wrap(
      `<polygon points="46,106 46,54 26,54 60,14 94,54 74,54 74,106" fill="#2563eb" ${OUTLINE}/>`,
    ),
  },
  {
    id: 'arrow-down',
    name: 'Arrow Down',
    category: 'arrows',
    svg: wrap(
      `<polygon points="46,14 46,66 26,66 60,106 94,66 74,66 74,14" fill="#2563eb" ${OUTLINE}/>`,
    ),
  },
  /* ----------------------------------------------------------- callouts */
  {
    id: 'speech-bubble',
    name: 'Speech Bubble',
    category: 'callouts',
    svg: wrap(
      `<rect x="14" y="18" width="92" height="64" rx="12" fill="#ffffff" ${OUTLINE}/>` +
        `<path d="M 44 82 L 32 106 L 64 82 Z" fill="#ffffff" ${OUTLINE}/>`,
    ),
  },
  {
    id: 'thought-bubble',
    name: 'Thought Bubble',
    category: 'callouts',
    svg: wrap(
      `<circle cx="76" cy="44" r="28" fill="#ffffff" ${OUTLINE}/>` +
        `<circle cx="42" cy="82" r="12" fill="#ffffff" ${OUTLINE}/>` +
        `<circle cx="22" cy="100" r="6" fill="#ffffff" ${OUTLINE}/>`,
    ),
  },
  {
    id: 'ribbon-banner',
    name: 'Ribbon Banner',
    category: 'callouts',
    svg: wrap(
      `<path d="M 14 34 H 106 L 94 58 L 106 82 H 14 L 26 58 Z" fill="#f59e0b" ${OUTLINE}/>`,
    ),
  },
  /* ------------------------------------------------------------ badges */
  {
    id: 'checkmark-badge',
    name: 'Checkmark Badge',
    category: 'badges',
    svg: wrap(
      `<circle cx="60" cy="60" r="46" fill="#10b981" ${OUTLINE}/>` +
        `<path d="M 36 62 L 52 78 L 86 42" ${GLYPH}/>`,
    ),
  },
  {
    id: 'cross-mark',
    name: 'Cross Mark',
    category: 'badges',
    svg: wrap(
      `<circle cx="60" cy="60" r="46" fill="#f43f5e" ${OUTLINE}/>` +
        `<path d="M 40 40 L 80 80 M 80 40 L 40 80" ${GLYPH}/>`,
    ),
  },
  {
    id: 'heart',
    name: 'Heart',
    category: 'badges',
    svg: wrap(
      `<path d="M 60 98 C 36 78 18 62 18 44 C 18 30 28 20 42 20 C 50 20 56 24 60 30 C 64 24 70 20 78 20 C 92 20 102 30 102 44 C 102 62 84 78 60 98 Z" fill="#f43f5e" ${OUTLINE}/>`,
    ),
  },
  {
    id: 'lightning-bolt',
    name: 'Lightning Bolt',
    category: 'badges',
    svg: wrap(`<polygon points="66,14 34,66 56,66 50,106 86,52 62,52" fill="#f59e0b" ${OUTLINE}/>`),
  },
  {
    id: 'pentagon',
    name: 'Pentagon',
    category: 'badges',
    svg: wrap(
      `<polygon points="60,14 103.7,45.8 87,97.2 33,97.2 16.3,45.8" fill="#2563eb" ${OUTLINE}/>`,
    ),
  },
  {
    id: 'hexagon',
    name: 'Hexagon',
    category: 'badges',
    svg: wrap(
      `<polygon points="60,14 99.8,37 99.8,83 60,106 20.2,83 20.2,37" fill="#10b981" ${OUTLINE}/>`,
    ),
  },
  /* -------------------------------------------------------------- paths */
  // D2 (ticket 050): common-shape templates authored as EDITABLE path data —
  // only M/L/Q/C/Z (no `A` arcs), same 10..110 drawing region and icon style
  // as the rest of the catalog. Grid thumbnail and inserted element read the
  // SAME `svg` string (single data path → ticket 024/028 fidelity by
  // construction); they insert as ONE `path` element via `graph.insertSvg`.
  {
    id: 'path-rounded-rect',
    name: 'Rounded Rectangle',
    category: PATH_PRESET_CATEGORY,
    svg: wrap(
      `<path d="M 26 26 L 94 26 Q 106 26 106 38 L 106 82 Q 106 94 94 94 L 26 94 Q 14 94 14 82 L 14 38 Q 14 26 26 26 Z" fill="#2563eb" ${OUTLINE}/>`,
    ),
  },
  {
    id: 'path-star',
    name: 'Star',
    category: PATH_PRESET_CATEGORY,
    svg: wrap(
      `<path d="M 60 14 L 71.2 44.6 L 103.8 45.8 L 78.1 65.9 L 87 97.2 L 60 79 L 33 97.2 L 41.9 65.9 L 16.3 45.8 L 48.8 44.6 Z" fill="#f59e0b" ${OUTLINE}/>`,
    ),
  },
  {
    id: 'path-heart',
    name: 'Heart',
    category: PATH_PRESET_CATEGORY,
    svg: wrap(
      `<path d="M 60 98 C 36 78 18 62 18 44 C 18 30 28 20 42 20 C 50 20 56 24 60 30 C 64 24 70 20 78 20 C 92 20 102 30 102 44 C 102 62 84 78 60 98 Z" fill="#f43f5e" ${OUTLINE}/>`,
    ),
  },
  {
    id: 'path-arrow',
    name: 'Arrow',
    category: PATH_PRESET_CATEGORY,
    svg: wrap(
      `<path d="M 14 46 L 66 46 L 66 26 L 106 60 L 66 94 L 66 74 L 14 74 Z" fill="#2563eb" ${OUTLINE}/>`,
    ),
  },
];

/**
 * Unique category names in catalog order.
 *
 * Part of the public catalog API: the category browse/filter surface that the
 * library UI and the future MCP list tool expose (asserted by the catalog
 * tests in `shape-presets.test.ts`), so it stays exported on purpose.
 */
export const SHAPE_PRESET_CATEGORIES: readonly string[] = [
  ...new Set(SHAPE_PRESETS.map((preset) => preset.category)),
];
