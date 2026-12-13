/**
 * shared/library.ts — Library item model types and pure helpers (spec 04).
 *
 * Defines the exportable/importable library file envelope, the discriminated
 * union of library item kinds (document / shape / animation-preset), and
 * DOM-free helpers for duplicate-name resolution and runtime validation of
 * untrusted library files (hand-rolled guards — no schema library).
 *
 * Strict TypeScript. No `any`.
 */

import type { Animation, Document, Element } from './model.js';

/** `format` marker written into every exported library file. */
export const LIBRARY_FILE_FORMAT = 'vector-studio-library';

/** Envelope schema version accepted by {@link validateLibraryFile}. */
export const LIBRARY_FILE_VERSION = 1;

/** Discriminator for the three kinds of library entries. */
export type LibraryItemKind = 'document' | 'shape' | 'animation-preset';

/** Fields shared by every library item regardless of kind. */
export interface LibraryItemBase {
  id: string;
  name: string;
  kind: LibraryItemKind;
  createdAt: number;
  updatedAt: number;
  /** Thumbnail as an SVG data URL, e.g. `data:image/svg+xml,...`. */
  thumbnail: string;
}

/** A whole saved document stored in the library. */
export interface LibraryDocumentItem extends LibraryItemBase {
  kind: 'document';
  content: Document;
}

/** A reusable shape snippet: bounding size plus the elements that draw it. */
export interface LibraryShapeItem extends LibraryItemBase {
  kind: 'shape';
  content: { width: number; height: number; elements: Element[] };
}

/** A reusable animation timeline preset. */
export interface LibraryAnimationPresetItem extends LibraryItemBase {
  kind: 'animation-preset';
  content: { animations: Animation[] };
}

/** Discriminated union over {@link LibraryItemBase.kind}. */
export type LibraryItem = LibraryDocumentItem | LibraryShapeItem | LibraryAnimationPresetItem;

/** Exportable/importable envelope for a whole library. */
export interface LibraryFile {
  format: 'vector-studio-library';
  version: 1;
  exportedAt: number;
  items: LibraryItem[];
}

/** Name used when the candidate trims to nothing. */
const UNTITLED_NAME = 'Untitled';

/**
 * Resolve a name that may collide with `existingNames`.
 *
 * Trims the candidate first (an empty/whitespace candidate becomes
 * `'Untitled'`). Returns the trimmed candidate when no case-sensitive match
 * exists; otherwise appends ` (2)`, ` (3)`, ... and returns the first suffix
 * not present in `existingNames`.
 *
 * Pure: no DOM, no mutation.
 */
export function resolveDuplicateName(existingNames: readonly string[], candidate: string): string {
  const trimmed = candidate.trim();
  const base = trimmed === '' ? UNTITLED_NAME : trimmed;
  if (!existingNames.includes(base)) return base;
  let suffix = 2;
  while (existingNames.includes(`${base} (${suffix})`)) {
    suffix += 1;
  }
  return `${base} (${suffix})`;
}

/** Plain-object guard (rejects `null` and arrays). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Finite-number guard (rejects `NaN` and infinities). */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Non-empty-string guard. */
function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** Known element types (mirrors `ElementType` in shared/model.ts). */
const ELEMENT_TYPES: ReadonlySet<string> = new Set<string>([
  'rect',
  'ellipse',
  'line',
  'path',
  'polygon',
  'text',
  'image',
  'group',
]);

/** Known animation types (mirrors `AnimationType` in shared/model.ts). */
const ANIMATION_TYPES: ReadonlySet<string> = new Set<string>([
  'translate',
  'scale',
  'rotate',
  'opacity',
  'color',
]);

/** Allowed easing curves (mirrors `AnimationEasing` in shared/model.ts). */
const ANIMATION_EASINGS: ReadonlySet<string> = new Set<string>([
  'linear',
  'ease',
  'ease-in',
  'ease-out',
  'ease-in-out',
]);

/** `from`/`to` keyframe guard for translate/scale: object with finite x/y. */
function isFinitePoint(value: unknown): boolean {
  return isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y);
}

/**
 * `Array.isArray` narrows `unknown` to `any[]`; re-expose it as `unknown[]`
 * so element access stays `unknown` without asserting `any` anywhere.
 */
function asUnknownArray(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}

/**
 * Deep-validate one animation of an `animations` array.
 *
 * Returns `null` when valid, otherwise a message naming the offending path.
 * Checks id/type, the timing invariants (duration > 0, delay >= 0, repeat
 * finite >= 1 or `'infinite'`, known easing, `alternate` boolean when
 * present) and the per-type keyframes (including the optional `rotate`
 * pivot `center` — absent ≡ bbox center, T-B1).
 */
function validateAnimationValue(value: unknown, at: string): string | null {
  if (!isRecord(value)) return `${at} must be an object`;
  if (typeof value.id !== 'string') return `${at}.id must be a string`;
  if (typeof value.type !== 'string' || !ANIMATION_TYPES.has(value.type)) {
    return `${at}.type must be "translate", "scale", "rotate", "opacity" or "color"`;
  }
  const timing: unknown = value.timing;
  if (!isRecord(timing)) return `${at}.timing must be an object`;
  if (!isFiniteNumber(timing.durationMs) || timing.durationMs <= 0) {
    return `${at}.timing.durationMs must be a finite number > 0`;
  }
  if (!isFiniteNumber(timing.delayMs) || timing.delayMs < 0) {
    return `${at}.timing.delayMs must be a finite number >= 0`;
  }
  if (!(isFiniteNumber(timing.repeat) && timing.repeat >= 1) && timing.repeat !== 'infinite') {
    return `${at}.timing.repeat must be a finite number >= 1 or "infinite"`;
  }
  if (typeof timing.easing !== 'string' || !ANIMATION_EASINGS.has(timing.easing)) {
    return `${at}.timing.easing must be a known easing`;
  }
  if (timing.alternate !== undefined && typeof timing.alternate !== 'boolean') {
    return `${at}.timing.alternate must be a boolean`;
  }
  if (value.type === 'color') {
    if (value.property !== 'fill' && value.property !== 'stroke') {
      return `${at}.property must be "fill" or "stroke"`;
    }
    if (typeof value.from !== 'string') return `${at}.from must be a string`;
    if (typeof value.to !== 'string') return `${at}.to must be a string`;
  } else if (value.type === 'translate' || value.type === 'scale') {
    if (!isFinitePoint(value.from)) {
      return `${at}.from must be an object with finite x and y`;
    }
    if (!isFinitePoint(value.to)) {
      return `${at}.to must be an object with finite x and y`;
    }
  } else if (!isFiniteNumber(value.from) || !isFiniteNumber(value.to)) {
    // rotate / opacity keyframes are plain finite numbers.
    return `${at}.from and ${at}.to must be finite numbers`;
  }
  if (value.type === 'rotate' && value.center !== undefined && !isFinitePoint(value.center)) {
    // Rotation pivot (T-B1): optional; absent ≡ bbox center.
    return `${at}.center must be an object with finite x and y`;
  }
  return null;
}

/**
 * Deep-validate one element of a `content.elements` array.
 *
 * Returns `null` when valid, otherwise a message naming the offending path.
 * `parentId` is optional (string, `undefined` or `null` when present) and
 * `animations` is optional (an array of validated animations).
 */
function validateElementValue(value: unknown, at: string): string | null {
  if (!isRecord(value)) return `${at} must be an object`;
  if (typeof value.id !== 'string') return `${at}.id must be a string`;
  if (typeof value.type !== 'string' || !ELEMENT_TYPES.has(value.type)) {
    return `${at}.type must be "rect", "ellipse", "line", "path", "polygon", "text", "image" or "group"`;
  }
  if (!isRecord(value.properties)) return `${at}.properties must be an object`;
  if (typeof value.visible !== 'boolean') return `${at}.visible must be a boolean`;
  if (typeof value.locked !== 'boolean') return `${at}.locked must be a boolean`;
  if (!isFiniteNumber(value.zIndex)) return `${at}.zIndex must be a finite number`;
  if (
    'parentId' in value &&
    value.parentId !== undefined &&
    value.parentId !== null &&
    typeof value.parentId !== 'string'
  ) {
    return `${at}.parentId must be a string when present`;
  }
  if ('animations' in value && value.animations !== undefined) {
    const animations = asUnknownArray(value.animations);
    if (animations === null) return `${at}.animations must be an array`;
    for (let i = 0; i < animations.length; i += 1) {
      const problem = validateAnimationValue(animations[i], `${at}.animations[${i}]`);
      if (problem !== null) return problem;
    }
  }
  return null;
}

/**
 * Validate one item of the envelope's `items` array.
 *
 * Returns `null` when the item is valid, otherwise a human-readable message
 * naming the first offending path (e.g. `items[2].content.elements`).
 */
function validateLibraryItem(value: unknown, index: number): string | null {
  const at = `items[${index}]`;
  if (!isRecord(value)) return `${at} must be an object`;
  if (!isNonEmptyString(value.id)) return `${at}.id must be a non-empty string`;
  if (!isNonEmptyString(value.name)) {
    return `${at}.name must be a non-empty string`;
  }
  if (value.kind !== 'document' && value.kind !== 'shape' && value.kind !== 'animation-preset') {
    return `${at}.kind must be "document", "shape" or "animation-preset"`;
  }
  if (!isFiniteNumber(value.createdAt)) {
    return `${at}.createdAt must be a finite number`;
  }
  if (!isFiniteNumber(value.updatedAt)) {
    return `${at}.updatedAt must be a finite number`;
  }
  if (typeof value.thumbnail !== 'string') {
    return `${at}.thumbnail must be a string`;
  }
  if (!value.thumbnail.startsWith('data:')) {
    return `${at}.thumbnail must be a non-empty string starting with "data:"`;
  }

  const content: unknown = value.content;
  if (!isRecord(content)) return `${at}.content must be an object`;
  if (value.kind === 'animation-preset') {
    const animations = asUnknownArray(content.animations);
    if (animations === null) {
      return `${at}.content.animations must be an array`;
    }
    for (let i = 0; i < animations.length; i += 1) {
      const problem = validateAnimationValue(animations[i], `${at}.content.animations[${i}]`);
      if (problem !== null) return problem;
    }
  } else {
    // document and shape share the { width, height, elements } envelope shape.
    if (!isFiniteNumber(content.width)) {
      return `${at}.content.width must be a finite number`;
    }
    if (!isFiniteNumber(content.height)) {
      return `${at}.content.height must be a finite number`;
    }
    const elements = asUnknownArray(content.elements);
    if (elements === null) {
      return `${at}.content.elements must be an array`;
    }
    if (value.kind === 'document') {
      const metadata: unknown = content.metadata;
      if (!isRecord(metadata)) return `${at}.content.metadata must be an object`;
      if (typeof metadata.title !== 'string') {
        return `${at}.content.metadata.title must be a string`;
      }
      if (!isFiniteNumber(metadata.created)) {
        return `${at}.content.metadata.created must be a finite number`;
      }
      if (!isFiniteNumber(metadata.modified)) {
        return `${at}.content.metadata.modified must be a finite number`;
      }
      if (asUnknownArray(content.referenceImages) === null) {
        return `${at}.content.referenceImages must be an array`;
      }
      if (typeof content.id !== 'string') {
        return `${at}.content.id must be a string`;
      }
    }
    for (let i = 0; i < elements.length; i += 1) {
      const problem = validateElementValue(elements[i], `${at}.content.elements[${i}]`);
      if (problem !== null) return problem;
    }
  }
  return null;
}

/**
 * Runtime-validate an untrusted value as a {@link LibraryFile}.
 *
 * Hand-rolled checks (project has no schema library): envelope fields
 * (`format`, `version`, `exportedAt`, `items`), then every item's id/name,
 * known kind, timestamps, a `data:` thumbnail, and per-kind `content` shape.
 * Validation goes DEEP so a hand-edited file cannot crash the editor on
 * Open: every item's thumbnail must be a non-empty `data:` string; document
 * content must carry `metadata` (string title, finite created/modified), a
 * `referenceImages` array and a string `id`; `content.elements` entries are
 * element-checked (known type, object properties, boolean flags, finite
 * `zIndex`, optional `parentId`/`animations`); animations are checked down
 * to their timing invariants and per-type keyframes. Returns the first
 * problem found as a human-readable `error` string.
 *
 * The final `as LibraryItem` cast happens only after every property above
 * passed its type guard: the guards prove the union's discriminant, the
 * per-kind content shape, and the nested element/animation structure, and
 * casting preserves the ORIGINAL item object so callers get a faithful
 * round-trip.
 */
export function validateLibraryFile(
  raw: unknown,
): { ok: true; file: LibraryFile } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: 'library file must be an object' };
  }
  if (raw.format !== LIBRARY_FILE_FORMAT) {
    return {
      ok: false,
      error: `format must be "${LIBRARY_FILE_FORMAT}"`,
    };
  }
  if (raw.version !== LIBRARY_FILE_VERSION) {
    return { ok: false, error: `version must be ${LIBRARY_FILE_VERSION}` };
  }
  if (!isFiniteNumber(raw.exportedAt)) {
    return { ok: false, error: 'exportedAt must be a finite number' };
  }
  const items = asUnknownArray(raw.items);
  if (items === null) {
    return { ok: false, error: 'items must be an array' };
  }

  const validated: LibraryItem[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item: unknown = items[i];
    const problem = validateLibraryItem(item, i);
    if (problem !== null) return { ok: false, error: problem };
    // Every required property was guard-checked above and the per-kind
    // `content` shape matches the union — safe to assert the interface here
    // (keeps the original object for a faithful round-trip).
    validated.push(item as LibraryItem);
  }

  return {
    ok: true,
    file: {
      format: LIBRARY_FILE_FORMAT,
      version: LIBRARY_FILE_VERSION,
      exportedAt: raw.exportedAt,
      items: validated,
    },
  };
}
