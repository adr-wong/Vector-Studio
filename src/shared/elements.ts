/**
 * shared/elements.ts — Element type registry.
 *
 * Defines default properties for each supported element type and a factory to
 * build a new element of a given type.
 */

import type { Element, ElementProperties, ElementType } from './model.js';

/** Default property values per element type. */
export const ELEMENT_DEFAULTS: Record<ElementType, ElementProperties> = {
  rect: {
    x: 50,
    y: 50,
    width: 100,
    height: 60,
    rx: 0,
    ry: 0,
    fill: '#4f46e5',
    stroke: '#312e81',
    'stroke-width': 2,
    opacity: 1,
  },
  ellipse: {
    cx: 100,
    cy: 80,
    rx: 50,
    ry: 35,
    fill: '#4f46e5',
    stroke: '#312e81',
    'stroke-width': 2,
    opacity: 1,
  },
  line: {
    x1: 50,
    y1: 50,
    x2: 150,
    y2: 110,
    fill: 'none',
    stroke: '#4f46e5',
    'stroke-width': 2,
    opacity: 1,
  },
  path: {
    d: 'M 50 110 C 50 40 150 40 150 110 Z',
    fill: '#4f46e5',
    stroke: '#312e81',
    'stroke-width': 2,
    opacity: 1,
  },
  polygon: {
    points: '75,50 125,50 150,95 125,140 75,140 50,95',
    fill: '#4f46e5',
    stroke: '#312e81',
    'stroke-width': 2,
    opacity: 1,
  },
  text: {
    x: 50,
    y: 50,
    'font-family': 'sans-serif',
    'font-size': 24,
    content: 'Text',
    fill: '#000000',
    opacity: 1,
  },
  image: {
    x: 50,
    y: 50,
    width: 100,
    height: 60,
    src: '',
    opacity: 1,
  },
  group: {
    fill: 'none',
    stroke: 'none',
    'stroke-width': 1,
    opacity: 1,
  },
} as const;

/**
 * Generate a unique element id.
 */
export function generateElementId(): string {
  return `el_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Build a new element of the given type with default properties.
 */
export function createElement(type: ElementType, id?: string): Element {
  return {
    id: id ?? generateElementId(),
    type,
    visible: true,
    locked: false,
    zIndex: 0,
    properties: { ...ELEMENT_DEFAULTS[type] },
  };
}

/**
 * Merge default properties with overrides, ensuring every key present in the
 * defaults for the type exists on the result (filled in where missing).
 */
export function mergeProperties(
  type: ElementType,
  overrides: ElementProperties,
): ElementProperties {
  const defaults = ELEMENT_DEFAULTS[type];
  const merged: ElementProperties = { ...defaults };
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) {
      (merged as Record<string, unknown>)[key] = value;
    }
  }
  return merged;
}

/**
 * Return the list of element types that the "add element" tool supports.
 */
export const ADDABLE_ELEMENT_TYPES: ElementType[] = [
  'rect',
  'ellipse',
  'line',
  'path',
  'polygon',
  'text',
];
