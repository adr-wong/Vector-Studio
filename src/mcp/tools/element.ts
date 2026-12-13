/**
 * mcp/tools/element.ts — contract §5.1 (create, read, update) plus the
 * registrar that assembles the whole `element` group (§5.1–§5.4).
 *
 * Strict TypeScript. No `any`.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import type { DocumentGraph } from '../../host/scene-graph/graph.js';
import { MUTATES, READ_ONLY, guard, mutating } from './define.js';
import { ToolError, lockedNoOp, success } from '../response.js';
import type { VectorStudioSession } from '../session.js';
import { ELEMENT_TYPES, elementProperties, idField } from './schemas.js';
import {
  applyProperties,
  assertGeometryProperties,
  boundsOf,
  elementResult,
  requireElement,
} from './element-common.js';
import { registerElementTransformTools } from './element-transform.js';
import { registerElementStateTools } from './element-state.js';
import { registerElementOrganizeTools } from './element-organize.js';

/** Element rows for `vs_element_list` (contract §5.1: id, type, name, bounds). */
function listRow(graph: DocumentGraph, id: string): Record<string, unknown> {
  const element = requireElement(graph, id);
  const bounds = boundsOf(element);
  return {
    id: element.id,
    type: element.type,
    name: element.name ?? null,
    visible: element.visible,
    locked: element.locked,
    zIndex: element.zIndex,
    parentId: element.parentId ?? null,
    bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
    animationCount: element.animations?.length ?? 0,
  };
}

export function registerElementTools(server: McpServer, session: VectorStudioSession): void {
  registerElementCoreTools(server, session);
  registerElementTransformTools(server, session);
  registerElementStateTools(server, session);
  registerElementOrganizeTools(server, session);
}

/** Contract §5.1. */
function registerElementCoreTools(server: McpServer, session: VectorStudioSession): void {
  server.registerTool(
    'vs_element_add',
    {
      title: 'Add element',
      description: `Create a shape/text element at the top of the z-stack and return it.

type is one of rect | ellipse | line | path | polygon | text — the same defaults the UI's Add buttons use; optional properties are applied in the same call (ONE undo entry).

Example: { "type": "rect", "properties": { "x": 40, "y": 40, "width": 200, "height": 120, "fill": "#ef4444" } }`,
      inputSchema: z.strictObject({
        type: z
          .enum(ELEMENT_TYPES)
          .describe('Element type to create (groups come from vs_element_group).'),
        properties: elementProperties
          .optional()
          .describe('Initial properties applied in the same call (ONE undo entry).'),
        id: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe(
            'Optional client-supplied id (must be unused; omit to let the host generate one).',
          ),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        if (args.id !== undefined && graph.getElement(args.id)) {
          throw new ToolError('state_conflict', `Element id already in use: ${args.id}`, {
            subject: { type: 'element', id: args.id },
          });
        }
        assertGeometryProperties(args.type, args.properties);

        return mutating(session, () => {
          const element = graph.addElement(args.type, args.id);
          if (args.properties) applyProperties(graph, element.id, args.properties);
          return elementResult(graph, element.id);
        });
      }),
  );

  server.registerTool(
    'vs_element_get',
    {
      title: 'Get element',
      description: 'Return one element by id (full model: properties, state flags, animations).',
      inputSchema: z.strictObject({ id: idField('Element') }),
      annotations: READ_ONLY,
    },
    async (args) => guard(() => success(elementResult(session.graph, args.id))),
  );

  server.registerTool(
    'vs_element_list',
    {
      title: 'List elements',
      description: `List the document's elements in z-order (back to front) with id, type, name, bounds and animation count.

This is how you discover element ids for every other tool.`,
      inputSchema: z.strictObject({}),
      annotations: READ_ONLY,
    },
    async () =>
      guard(() => {
        const graph = session.graph;
        const elements = graph.getElementsSortedByZ().map((element) => listRow(graph, element.id));
        return success({ elements, count: elements.length });
      }),
  );

  server.registerTool(
    'vs_element_bounds',
    {
      title: 'Element bounds',
      description: `Bounding box of one element, or of several elements (their union), in document coordinates.

Example: { "ids": ["el_a", "el_b"] } → { "x": 10, "y": 10, "width": 300, "height": 120, … }`,
      inputSchema: z.union([
        z.strictObject({ id: idField('Element') }),
        z.strictObject({
          ids: z.array(idField('Element')).min(1).max(500).describe('Elements to measure.'),
        }),
      ]),
      annotations: READ_ONLY,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        const ids = 'ids' in args ? args.ids : [args.id];
        const boxes = ids.map((id) => boundsOf(requireElement(graph, id)));
        const union = {
          x: Math.min(...boxes.map((box) => box.x)),
          y: Math.min(...boxes.map((box) => box.y)),
          right: Math.max(...boxes.map((box) => box.right)),
          bottom: Math.max(...boxes.map((box) => box.bottom)),
        };
        return success({
          x: union.x,
          y: union.y,
          width: union.right - union.x,
          height: union.bottom - union.y,
          centerX: union.x + (union.right - union.x) / 2,
          centerY: union.y + (union.bottom - union.y) / 2,
        });
      }),
  );

  server.registerTool(
    'vs_element_update',
    {
      title: 'Update element',
      description: `Apply property/style changes to one element (the property-inspector path): colors, stroke, geometry, rotation, font, text…

Omitted keys keep their value; "d"/"points" go through the validating geometry path. ONE undo entry. Locked elements are skipped (reason: "locked").

Example: { "id": "el_…", "properties": { "fill": "#ef4444", "stroke-width": 4 } }`,
      inputSchema: z.strictObject({
        id: idField('Element'),
        properties: elementProperties,
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        const element = requireElement(graph, args.id);
        if (element.locked) return lockedNoOp();
        assertGeometryProperties(element.type, args.properties);

        return mutating(session, () => {
          applyProperties(graph, element.id, args.properties);
          return elementResult(graph, element.id);
        });
      }),
  );
}
