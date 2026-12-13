/**
 * mcp/tools/element-common.ts — helpers shared by the element tool modules
 * (contract §5).
 *
 * Strict TypeScript. No `any`.
 */

import type { DocumentGraph } from '../../host/scene-graph/graph.js';
import type { BoundingBox } from '../../host/scene-graph/transform.js';
import { getElementBounds } from '../../host/scene-graph/transform.js';
import type { Element, ElementProperties, ElementType } from '../../shared/model.js';
import { parsePoints } from '../../shared/geometry/points.js';
import { validatePathData } from '../../shared/geometry/path-data.js';
import { ToolError, lockedNoOp, type ToolErrorCode, type ToolResult } from '../response.js';
import type { VectorStudioSession } from '../session.js';
import { mutating } from './define.js';

/** Resolve an element or throw the contract's `not_found` (§7: never a silent no-op). */
export function requireElement(graph: DocumentGraph, id: string): Element {
  const element = graph.getElement(id);
  if (!element) {
    throw new ToolError('not_found', `Element not found: ${id}`, {
      subject: { type: 'element', id },
    });
  }
  return element;
}

/** Resolve an element that MUST be a group (`vs_element_ungroup`). */
export function requireGroup(graph: DocumentGraph, id: string): Element {
  const element = requireElement(graph, id);
  if (element.type !== 'group') {
    throw new ToolError('invalid_input', `Element ${id} is not a group (type: ${element.type}).`, {
      subject: { type: 'element', id },
    });
  }
  return element;
}

/**
 * Reject invalid geometry BEFORE any mutation (spec 05: "invalid … payloads
 * are rejected before any mutation occurs"): `d` only on paths, `points` only
 * on polygons, both syntactically valid.
 */
export function assertGeometryProperties(type: ElementType, properties?: ElementProperties): void {
  if (!properties) return;
  if (properties.d !== undefined) {
    if (type !== 'path') {
      throw new ToolError('invalid_input', 'Property "d" only applies to path elements.', {
        subject: { type: 'element' },
      });
    }
    const check = validatePathData(properties.d);
    if (!check.ok) {
      throw new ToolError(
        'invalid_input',
        `Invalid path data at index ${check.index}: ${check.message}`,
        { subject: { type: 'element' } },
      );
    }
  }
  if (properties.points !== undefined) {
    if (type !== 'polygon') {
      throw new ToolError('invalid_input', 'Property "points" only applies to polygon elements.', {
        subject: { type: 'element' },
      });
    }
    if (parsePoints(properties.points).points.length < 1) {
      throw new ToolError('invalid_input', 'Invalid polygon points: expected at least "x,y".', {
        subject: { type: 'element' },
      });
    }
  }
}

/** Split `d`/`points` (validating geometry path) from style properties. */
export function splitProperties(properties: ElementProperties): {
  geometry: { d?: string; points?: string };
  style: ElementProperties;
} {
  const { d, points, ...style } = properties;
  const geometry: { d?: string; points?: string } = {};
  if (d !== undefined) geometry.d = d;
  if (points !== undefined) geometry.points = points;
  return { geometry, style };
}

/** Apply a property bag to an element: geometry through the validating path. */
export function applyProperties(
  graph: DocumentGraph,
  id: string,
  properties: ElementProperties,
): void {
  const { geometry, style } = splitProperties(properties);
  if (geometry.d !== undefined || geometry.points !== undefined) {
    graph.setElementGeometry(id, geometry);
  }
  if (Object.keys(style).length > 0) graph.restyleElement(id, style);
}

/** Fresh copy of an element as it stands in the document (never a live ref). */
export function elementResult(graph: DocumentGraph, id: string): Element {
  return structuredClone(requireElement(graph, id));
}

/**
 * The shared body of an element mutation that the host does NOT lock-guard
 * (visibility, lock flag, z-order, duplicate…): resolve the element
 * (`not_found` when unknown), run `op`, and report `changed` from the document
 * fingerprint — an accepted no-op stays `changed: false`.
 */
export function runElementOp(
  session: VectorStudioSession,
  id: string,
  op: (element: Element, graph: DocumentGraph) => void,
): ToolResult<Element> {
  const graph = session.graph;
  const element = requireElement(graph, id);
  return mutating(session, () => {
    op(element, graph);
    return elementResult(graph, id);
  });
}

/**
 * The shared body of every LOCK-GUARDED element mutation (contract §7 rule 2):
 *
 * 1. resolve the element (`not_found` when unknown — never a silent no-op);
 * 2. a locked target is an accepted no-op → `changed: false, reason: "locked"`
 *    (the host would silently skip it, so this is NOT an error);
 * 3. otherwise run `op` inside the fingerprinted mutation wrapper, mapping a
 *    `false` return (host refused: wrong type, invalid value, z-extreme) to
 *    `state_conflict` and returning the updated element.
 */
export function runElementMutation(
  session: VectorStudioSession,
  id: string,
  op: (element: Element, graph: DocumentGraph) => boolean,
  refusal: string,
  code: ToolErrorCode = 'state_conflict',
): ToolResult<Element> {
  const graph = session.graph;
  const element = requireElement(graph, id);
  if (element.locked) return lockedNoOp();

  return mutating(session, () => {
    if (!op(element, graph)) {
      throw new ToolError(code, refusal, { subject: { type: 'element', id } });
    }
    return elementResult(graph, id);
  });
}

/** `getElementBounds` output as the contract's `boundingBox` payload. */
export function boundsOf(element: Element): BoundingBox {
  return getElementBounds(element);
}
