/**
 * shared/model.ts — Document model types (single source of truth for host, worker, MCP).
 *
 * Strict TypeScript. No `any`.
 */

import type { Point } from './geometry/points.js';

export type ElementType =
  'rect' | 'ellipse' | 'line' | 'path' | 'polygon' | 'text' | 'image' | 'group';

/** Property bag for an element. Keys mirror SVG attribute names where sensible. */
export interface ElementProperties {
  // Common style (applies to most types)
  fill?: string;
  stroke?: string;
  'stroke-width'?: number;
  opacity?: number;
  /** SVG stroke shaping — shape presets rely on `round` (ticket 024). */
  'stroke-linejoin'?: string;
  'stroke-linecap'?: string;

  // rect
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rx?: number;
  ry?: number;

  // ellipse / circle
  cx?: number;
  cy?: number;

  // line
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;

  // path / polygon
  d?: string;
  points?: string;

  // transform (rotation degrees applied around element center)
  rotation?: number;

  // text
  'font-family'?: string;
  'font-size'?: number;
  content?: string;

  // image / reference-image
  src?: string;
}

/* ------------------------------------------------------------------ */
/* Animations (Phase 3)                                               */
/* ------------------------------------------------------------------ */

/** What an animation drives on an element. */
export type AnimationType = 'translate' | 'scale' | 'rotate' | 'opacity' | 'color';

/** Interpolation curve between the `from` and `to` keyframes. */
export type AnimationEasing = 'linear' | 'ease' | 'ease-in' | 'ease-out' | 'ease-in-out';

/**
 * Playback timing shared by every animation.
 * Invariants (enforced by validateAnimation): `durationMs` finite > 0,
 * `delayMs` finite >= 0, `repeat` an integer >= 1 or exactly `'infinite'`,
 * `easing` one of {@link AnimationEasing}, `alternate` a boolean when present.
 */
export interface AnimationTiming {
  durationMs: number;
  delayMs: number;
  repeat: number | 'infinite';
  easing: AnimationEasing;
  /**
   * «Ida y vuelta» (vaivén): when `true`, one cycle goes from→to and back
   * to `from` within `durationMs` — i.e. `durationMs` is the FULL cycle
   * (out+return), decided by the human 2026-12-12. OPTIONAL for backward
   * compatibility: persisted documents without the field must keep loading;
   * treat `undefined` as `false` (same pattern as `Element.animations?`).
   */
  alternate?: boolean;
}

/**
 * An animation definition — a discriminated union on `type`.
 *
 * - `translate`: `from`/`to` are absolute offsets in document units.
 * - `scale`: `from`/`to` are scale factors (sx, sy).
 * - `rotate`: `from`/`to` are angles in degrees; `center` (optional) is the
 *   rotation pivot in document coordinates — absent ≡ the element's current
 *   bbox center (T-B1). The pivot applies ONLY to the animated rotation; the
 *   static `properties.rotation` keeps anchoring at the bbox center.
 * - `opacity`: `from`/`to` are values in 0..1.
 * - `color`: `property` is the painted SVG attribute; `from`/`to` are colors.
 */
export type Animation =
  | { id: string; type: 'translate'; from: Point; to: Point; timing: AnimationTiming }
  | { id: string; type: 'scale'; from: Point; to: Point; timing: AnimationTiming }
  | {
      id: string;
      type: 'rotate';
      from: number;
      to: number;
      /**
       * Rotation pivot in document coordinates (plan/animation-improvements.md
       * T-B1). OPTIONAL for backward compatibility: persisted documents
       * without the field must keep loading; `undefined` ≡ the element's
       * current bbox center (same pattern as `alternate` / `Element.animations?`).
       */
      center?: Point;
      timing: AnimationTiming;
    }
  | { id: string; type: 'opacity'; from: number; to: number; timing: AnimationTiming }
  | {
      id: string;
      type: 'color';
      property: 'fill' | 'stroke';
      from: string;
      to: string;
      timing: AnimationTiming;
    };

/** Omit that distributes over a union (plain `Omit` collapses union keys). */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Partial that distributes over a union (plain `Partial` collapses union keys). */
type DistributivePartial<T> = T extends unknown ? { [K in keyof T]?: T[K] } : never;

/**
 * An animation draft without its `id` (the graph assigns that on add).
 *
 * Distributes over the {@link Animation} union so every member keeps its own
 * keys — a plain `Omit<Animation, 'id'>` would resolve `keyof` to the keys
 * shared by ALL members, dropping `property` and making `color` drafts
 * unrepresentable.
 */
export type AnimationDraft = DistributiveOmit<Animation, 'id'>;

/** Partial patch for `DocumentGraph.updateAnimation`, distributed per member. */
export type AnimationPatch = DistributivePartial<AnimationDraft>;

export interface Element {
  id: string;
  type: ElementType;
  visible: boolean;
  locked: boolean;
  zIndex: number;
  parentId?: string; // set when element lives inside a group
  /**
   * Optional display name (layers & naming plan T-L1) — what the layers
   * panel and the future MCP tools show instead of the opaque `el_…` id.
   * OPTIONAL for backward compatibility: documents persisted before this
   * plan have no `name` field and must keep loading — the same additive
   * pattern as `animations?` / `alternate?`. Absent ≡ unnamed (callers fall
   * back to the id). Normalized by `validateElementName`: trimmed, and a
   * blank value removes the field instead of storing `''`.
   */
  name?: string;
  properties: ElementProperties;
  /**
   * Phase-3 animations attached to this element. OPTIONAL: documents
   * persisted to localStorage in earlier phases have no `animations` field
   * and must keep loading — treat `undefined` as "no animations" (the graph
   * never returns undefined from getAnimations). Animations are purely
   * additive metadata; `properties` alone define the static state.
   */
  animations?: Animation[];
}

export interface ReferenceImage {
  id: string;
  src: string; // embedded data URL
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  visible: boolean;
  locked: boolean;
  zIndex: number;
}

export interface DocumentMetadata {
  title: string;
  created: number; // epoch ms
  modified: number; // epoch ms
}

export interface Document {
  id: string;
  width: number;
  height: number;
  elements: Element[];
  referenceImages: ReferenceImage[];
  metadata: DocumentMetadata;
}

export interface HistoryEntry {
  id: string;
  timestamp: number;
  document: Document; // full snapshot
}

/** Mutation kinds tracked by history (for documentation/debugging). */
export type MutationKind =
  | 'create-document'
  | 'clear-document'
  | 'add-element'
  | 'remove-element'
  | 'move-element'
  | 'resize-element'
  | 'rotate-element'
  | 'restyle-element'
  | 'set-coordinates'
  | 'set-font'
  | 'group-elements'
  | 'ungroup-elements'
  | 'duplicate-element'
  | 'reorder-element'
  | 'set-visibility'
  | 'set-lock'
  | 'rename-element'
  | 'set-zindex'
  | 'set-geometry'
  | 'import-svg'
  | 'set-reference-image'
  | 'add-animation'
  | 'update-animation'
  | 'remove-animation';
