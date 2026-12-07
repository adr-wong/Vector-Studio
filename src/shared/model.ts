/**
 * shared/model.ts — Document model types (single source of truth for host, worker, MCP).
 *
 * Strict TypeScript. No `any`.
 */

export type ElementType =
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'path'
  | 'polygon'
  | 'text'
  | 'image'
  | 'group';

/** Property bag for an element. Keys mirror SVG attribute names where sensible. */
export interface ElementProperties {
  // Common style (applies to most types)
  fill?: string;
  stroke?: string;
  'stroke-width'?: number;
  opacity?: number;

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

export interface Element {
  id: string;
  type: ElementType;
  visible: boolean;
  locked: boolean;
  zIndex: number;
  parentId?: string; // set when element lives inside a group
  properties: ElementProperties;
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
  | 'set-zindex'
  | 'set-geometry'
  | 'import-svg'
  | 'set-reference-image';
