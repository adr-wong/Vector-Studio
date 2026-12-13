/**
 * mcp/tools/schemas.ts — Zod input schemas shared by the tool groups.
 *
 * Conventions (docs/mcp-api.md §2 + plan/phase-06-work-breakdown.md D3):
 * - Argument names are the contract's: `id` for the subject element/reference/
 *   library item, `elementId`/`animationId` for animations, camelCase model
 *   field names inside payloads (`stroke-width`, `durationMs`) so an agent
 *   translates nothing between what it writes and what `vs_document_get`
 *   returns.
 * - `strictObject` everywhere: an unknown key is a validation error BEFORE the
 *   handler runs, so a typo never reaches the graph (spec 05: no mutation on
 *   invalid input).
 * - Defaults are applied in the HANDLER, not with `.default()`, so the schema's
 *   input and output types stay identical.
 *
 * Strict TypeScript. No `any`.
 */

import * as z from 'zod/v4';

import type { Animation, AnimationDraft, Document, Element, ElementType } from '../../shared/model.js';
import { validateAnimation } from '../../shared/animation.js';
import { ToolError } from '../response.js';

/** Element types `vs_element_add` accepts (the UI's addable types). */
export const ELEMENT_TYPES = ['rect', 'ellipse', 'line', 'path', 'polygon', 'text'] as const;

/** Every element type a document may contain (incl. `group` / `image`). */
const DOCUMENT_ELEMENT_TYPES = [
  'rect',
  'ellipse',
  'line',
  'path',
  'polygon',
  'text',
  'image',
  'group',
] as const;

/** Non-empty opaque id (`el_…`, `lib_…`, `ref_…`, `anim_…`). */
export const idField = (label: string): z.ZodString =>
  z.string().min(1).max(200).describe(`${label} id (from the list/get tools).`);

/** Property bag: exactly `ElementProperties` (SVG-attribute keys). */
export const elementProperties = z
  .strictObject({
    fill: z.string().max(500).optional(),
    stroke: z.string().max(500).optional(),
    'stroke-width': z.number().finite().min(0).max(10_000).optional(),
    'stroke-linejoin': z.enum(['miter', 'round', 'bevel']).optional(),
    'stroke-linecap': z.enum(['butt', 'round', 'square']).optional(),
    opacity: z.number().finite().min(0).max(1).optional(),
    x: z.number().finite().optional(),
    y: z.number().finite().optional(),
    width: z.number().finite().min(0).optional(),
    height: z.number().finite().min(0).optional(),
    rx: z.number().finite().min(0).optional(),
    ry: z.number().finite().min(0).optional(),
    cx: z.number().finite().optional(),
    cy: z.number().finite().optional(),
    x1: z.number().finite().optional(),
    y1: z.number().finite().optional(),
    x2: z.number().finite().optional(),
    y2: z.number().finite().optional(),
    d: z.string().max(100_000).optional().describe('Path data (path elements only; validated).'),
    points: z
      .string()
      .max(100_000)
      .optional()
      .describe('Polygon points string (polygon elements only; validated).'),
    rotation: z.number().finite().optional(),
    'font-family': z.string().max(200).optional(),
    'font-size': z.number().finite().min(1).max(2_000).optional(),
    content: z.string().max(10_000).optional(),
    src: z.string().max(10_000_000).optional(),
  })
  .describe('Properties to set (SVG attribute keys). Omitted keys keep their current value.');

/** Document point (`shared/geometry/points.ts` Point). */
export const point = z.strictObject({
  x: z.number().finite(),
  y: z.number().finite(),
});

/** Animation playback timing (`AnimationTiming`). */
export const timing = z
  .strictObject({
    durationMs: z.number().finite().positive().describe('Cycle duration in milliseconds (> 0).'),
    delayMs: z.number().finite().min(0).describe('Start delay in ms (0 = start immediately).'),
    repeat: z
      .union([z.number().int().min(1), z.literal('infinite')])
      .describe('Whole cycles to run: an integer ≥ 1, or "infinite".'),
    easing: z.enum(['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out']),
    alternate: z
      .boolean()
      .optional()
      .describe('Vaivén: run to→back within durationMs (default false).'),
  })
  .describe('Playback timing shared by every animation (contract §3.3).');

/** Add-animation draft: a typed discriminated union on `type` (contract §3.3). */
export const animationDraft = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('translate'), from: point, to: point, timing }),
  z.strictObject({ type: z.literal('scale'), from: point, to: point, timing }),
  z.strictObject({
    type: z.literal('rotate'),
    from: z.number().finite(),
    to: z.number().finite(),
    center: point.optional().describe('Pivot in document coords (default: element bbox centre).'),
    timing,
  }),
  z.strictObject({
    type: z.literal('opacity'),
    from: z.number().finite().min(0).max(1),
    to: z.number().finite().min(0).max(1),
    timing,
  }),
  z.strictObject({
    type: z.literal('color'),
    property: z.enum(['fill', 'stroke']),
    from: z.string().max(500),
    to: z.string().max(500),
    timing,
  }),
]);

/**
 * Patch for an existing animation: the same five shapes with every field
 * except `type` optional — omitted fields keep their value after the merge +
 * re-validation done by `DocumentGraph.updateAnimation`.
 */
export const animationPatch = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('translate'),
    from: point.optional(),
    to: point.optional(),
    timing: timing.optional(),
  }),
  z.strictObject({
    type: z.literal('scale'),
    from: point.optional(),
    to: point.optional(),
    timing: timing.optional(),
  }),
  z.strictObject({
    type: z.literal('rotate'),
    from: z.number().finite().optional(),
    to: z.number().finite().optional(),
    center: point.optional(),
    timing: timing.optional(),
  }),
  z.strictObject({
    type: z.literal('opacity'),
    from: z.number().finite().min(0).max(1).optional(),
    to: z.number().finite().min(0).max(1).optional(),
    timing: timing.optional(),
  }),
  z.strictObject({
    type: z.literal('color'),
    property: z.enum(['fill', 'stroke']).optional(),
    from: z.string().max(500).optional(),
    to: z.string().max(500).optional(),
    timing: timing.optional(),
  }),
]);

/* ------------------------------------------------------------------ */
/* `vs_document_replace` input (contract §4)                           */
/* ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(message: string): never {
  throw new ToolError('invalid_input', message, { subject: { type: 'document' } });
}

/**
 * Validate + normalize the `document` argument of `vs_document_replace`.
 *
 * The host's `setDocument` trusts its caller, so this is the only gate before
 * the working document is replaced wholesale: shape checks here, semantic
 * checks (path data, animation timing) re-run through the host's own
 * validators so a bad payload can never corrupt the document (spec 05).
 */
export function parseDocumentInput(raw: unknown): Document {
  if (!isRecord(raw)) invalid('document must be an object.');
  if (typeof raw.width !== 'number' || !Number.isFinite(raw.width) || raw.width <= 0) {
    invalid('document.width must be a finite number > 0.');
  }
  if (typeof raw.height !== 'number' || !Number.isFinite(raw.height) || raw.height <= 0) {
    invalid('document.height must be a finite number > 0.');
  }
  if (!Array.isArray(raw.elements)) invalid('document.elements must be an array.');
  if (raw.referenceImages !== undefined && !Array.isArray(raw.referenceImages)) {
    invalid('document.referenceImages must be an array when present.');
  }

  const elements = raw.elements.map((entry, index): Element => {
    if (!isRecord(entry)) invalid(`document.elements[${index}] must be an object.`);
    if (typeof entry.id !== 'string' || entry.id === '') {
      invalid(`document.elements[${index}].id must be a non-empty string.`);
    }
    if (
      typeof entry.type !== 'string' ||
      !(DOCUMENT_ELEMENT_TYPES as readonly string[]).includes(entry.type)
    ) {
      invalid(`document.elements[${index}].type must be one of ${DOCUMENT_ELEMENT_TYPES.join(', ')}.`);
    }
    if (typeof entry.visible !== 'boolean') {
      invalid(`document.elements[${index}].visible must be a boolean.`);
    }
    if (typeof entry.locked !== 'boolean') {
      invalid(`document.elements[${index}].locked must be a boolean.`);
    }
    if (typeof entry.zIndex !== 'number' || !Number.isFinite(entry.zIndex)) {
      invalid(`document.elements[${index}].zIndex must be a finite number.`);
    }
    if (!isRecord(entry.properties)) {
      invalid(`document.elements[${index}].properties must be an object.`);
    }

    const animations: Animation[] = [];
    if (entry.animations !== undefined) {
      if (!Array.isArray(entry.animations)) {
        invalid(`document.elements[${index}].animations must be an array.`);
      }
      for (const [animIndex, animation] of entry.animations.entries()) {
        if (!isRecord(animation) || typeof animation.id !== 'string' || animation.id === '') {
          invalid(
            `document.elements[${index}].animations[${animIndex}].id must be a non-empty string.`,
          );
        }
        const problems = validateAnimation(animation as unknown as AnimationDraft);
        if (problems.length > 0) {
          invalid(
            `document.elements[${index}].animations[${animIndex}]: ${problems.join('; ')}`,
          );
        }
        animations.push(animation as unknown as Animation);
      }
    }

    const element: Element = {
      id: entry.id,
      type: entry.type as ElementType,
      visible: entry.visible,
      locked: entry.locked,
      zIndex: entry.zIndex,
      properties: entry.properties as Element['properties'],
      ...(typeof entry.parentId === 'string' ? { parentId: entry.parentId } : {}),
      ...(typeof entry.name === 'string' ? { name: entry.name } : {}),
      ...(animations.length > 0 ? { animations } : {}),
    };
    return element;
  });

  const referenceImages = (raw.referenceImages ?? []).map((entry, index) => {
    if (!isRecord(entry)) invalid(`document.referenceImages[${index}] must be an object.`);
    for (const key of ['id', 'src'] as const) {
      if (typeof entry[key] !== 'string' || entry[key] === '') {
        invalid(`document.referenceImages[${index}].${key} must be a non-empty string.`);
      }
    }
    for (const key of ['x', 'y', 'width', 'height', 'opacity', 'zIndex'] as const) {
      if (typeof entry[key] !== 'number' || !Number.isFinite(entry[key])) {
        invalid(`document.referenceImages[${index}].${key} must be a finite number.`);
      }
    }
    for (const key of ['visible', 'locked'] as const) {
      if (typeof entry[key] !== 'boolean') {
        invalid(`document.referenceImages[${index}].${key} must be a boolean.`);
      }
    }
    return entry as unknown as Document['referenceImages'][number];
  });

  const metadata = isRecord(raw.metadata) ? raw.metadata : {};
  const now = Date.now();
  const title = typeof metadata.title === 'string' && metadata.title !== '' ? metadata.title : 'Untitled';
  const created = typeof metadata.created === 'number' ? metadata.created : now;

  return {
    id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : `doc_replaced_${now}`,
    width: raw.width,
    height: raw.height,
    elements,
    referenceImages,
    metadata: { title, created, modified: typeof metadata.modified === 'number' ? metadata.modified : now },
  };
}
