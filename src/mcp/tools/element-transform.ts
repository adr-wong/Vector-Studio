/**
 * mcp/tools/element-transform.ts — contract §5.2: move / set_position / resize /
 * scale / rotate / set_opacity / set_font / set_content / set_geometry /
 * set_line_endpoint.
 *
 * Every tool is lock-guarded (the host silently skips mutations of a locked
 * element → accepted no-op `reason: "locked"`, §7 rule 2) and validates its
 * own payload before touching the graph.
 *
 * Strict TypeScript. No `any`.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { getElementBounds } from '../../host/scene-graph/transform.js';
import { MUTATES, guard } from './define.js';
import { ToolError } from '../response.js';
import type { VectorStudioSession } from '../session.js';
import { elementProperties, idField } from './schemas.js';
import { assertGeometryProperties, runElementMutation } from './element-common.js';

export function registerElementTransformTools(
  server: McpServer,
  session: VectorStudioSession,
): void {
  server.registerTool(
    'vs_element_move',
    {
      title: 'Move element',
      description:
        'Translate an element by (dx, dy) in document units. ONE undo entry. Locked element → `reason: "locked"`.',
      inputSchema: z.strictObject({
        id: idField('Element'),
        dx: z.number().finite().describe('Horizontal delta (negative = left).'),
        dy: z.number().finite().describe('Vertical delta (negative = up).'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        runElementMutation(
          session,
          args.id,
          (_element, graph) => graph.moveElement(args.id, args.dx, args.dy),
          `Element could not be moved: ${args.id}`,
        ),
      ),
  );

  server.registerTool(
    'vs_element_set_position',
    {
      title: 'Set element position',
      description:
        'Absolute top-left position of the element geometry (both axes required). Locked element → `reason: "locked"`.',
      inputSchema: z.strictObject({
        id: idField('Element'),
        x: z.number().finite().describe('Absolute X of the geometry origin.'),
        y: z.number().finite().describe('Absolute Y of the geometry origin.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        runElementMutation(
          session,
          args.id,
          (_element, graph) => graph.setElementPosition(args.id, args.x, args.y),
          `Element could not be repositioned: ${args.id}`,
        ),
      ),
  );

  server.registerTool(
    'vs_element_resize',
    {
      title: 'Resize element',
      description:
        'Set width/height in document units (rect, ellipse, image, group…). Locked element → `reason: "locked"`.',
      inputSchema: z.strictObject({
        id: idField('Element'),
        width: z.number().finite().min(0).describe('New width (≥ 0).'),
        height: z.number().finite().min(0).describe('New height (≥ 0).'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        runElementMutation(
          session,
          args.id,
          (_element, graph) => graph.resizeElement(args.id, args.width, args.height),
          `Element could not be resized: ${args.id}`,
        ),
      ),
  );

  server.registerTool(
    'vs_element_scale',
    {
      title: 'Scale element',
      description: `Scale geometry by factors around an origin (default: the element's bounding-box centre).

Example: { "id": "el_…", "sx": 1.5, "sy": 1.5 }`,
      inputSchema: z.strictObject({
        id: idField('Element'),
        sx: z.number().finite().positive().describe('Horizontal scale factor (> 0).'),
        sy: z.number().finite().positive().describe('Vertical scale factor (> 0).'),
        ox: z.number().finite().optional().describe('Origin X (default: bbox centre).'),
        oy: z.number().finite().optional().describe('Origin Y (default: bbox centre).'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        runElementMutation(
          session,
          args.id,
          (element, graph) => {
            const bounds = getElementBounds(element);
            const ox = args.ox ?? bounds.centerX;
            const oy = args.oy ?? bounds.centerY;
            return graph.scaleElement(args.id, args.sx, args.sy, ox, oy);
          },
          `Element could not be scaled: ${args.id}`,
        ),
      ),
  );

  server.registerTool(
    'vs_element_rotate',
    {
      title: 'Rotate element',
      description:
        'Set the absolute rotation in degrees (clockwise, pivoting on the bbox centre; 0 = upright). Locked element → `reason: "locked"`.',
      inputSchema: z.strictObject({
        id: idField('Element'),
        degrees: z.number().finite().describe('Absolute rotation in degrees.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        runElementMutation(
          session,
          args.id,
          (_element, graph) => graph.rotateElement(args.id, args.degrees),
          `Element could not be rotated: ${args.id}`,
        ),
      ),
  );

  server.registerTool(
    'vs_element_set_opacity',
    {
      title: 'Set element opacity',
      description: 'Set fill/element opacity (0 = invisible, 1 = opaque).',
      inputSchema: z.strictObject({
        id: idField('Element'),
        opacity: z.number().finite().min(0).max(1).describe('Opacity 0–1.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        runElementMutation(
          session,
          args.id,
          (_element, graph) => graph.setElementOpacity(args.id, args.opacity),
          `Element opacity could not be set: ${args.id}`,
        ),
      ),
  );

  server.registerTool(
    'vs_element_set_font',
    {
      title: 'Set text font',
      description:
        'Set font family and/or size on a TEXT element. Non-text target → invalid_input.',
      inputSchema: z.strictObject({
        id: idField('Element'),
        family: z.string().min(1).max(200).optional().describe('font-family, e.g. "sans-serif".'),
        size: z.number().finite().min(1).max(2_000).optional().describe('font-size in px.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        runElementMutation(
          session,
          args.id,
          (element, graph) => {
            if (element.type !== 'text') {
              throw new ToolError('invalid_input', `Element ${args.id} is not a text element.`, {
                subject: { type: 'element', id: args.id },
              });
            }
            return graph.setElementFont(args.id, { family: args.family, size: args.size });
          },
          `Font could not be set on: ${args.id}`,
        ),
      ),
  );

  server.registerTool(
    'vs_element_set_content',
    {
      title: 'Set text content',
      description: 'Replace the text of a TEXT element. Non-text target → invalid_input.',
      inputSchema: z.strictObject({
        id: idField('Element'),
        content: z.string().max(10_000).describe('New text content.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        runElementMutation(
          session,
          args.id,
          (element, graph) => {
            if (element.type !== 'text') {
              throw new ToolError('invalid_input', `Element ${args.id} is not a text element.`, {
                subject: { type: 'element', id: args.id },
              });
            }
            return graph.setElementContent(args.id, args.content);
          },
          `Content could not be set on: ${args.id}`,
        ),
      ),
  );

  server.registerTool(
    'vs_element_set_geometry',
    {
      title: 'Set path/polygon geometry',
      description: `Set path data (d) or polygon points — the validating vertex-editing path.

The value is checked against the element's type BEFORE any mutation (d only on paths, points only on polygons) → invalid_input on mismatch.

Example: { "id": "el_…", "d": "M 10 10 L 90 10 L 90 90 Z" }`,
      inputSchema: z.strictObject({
        id: idField('Element'),
        d: elementProperties.shape.d.optional(),
        points: elementProperties.shape.points.optional(),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        runElementMutation(
          session,
          args.id,
          (element, graph) => {
            assertGeometryProperties(element.type, { d: args.d, points: args.points });
            return graph.setElementGeometry(args.id, { d: args.d, points: args.points });
          },
          `Geometry could not be set on: ${args.id}`,
          'invalid_input',
        ),
      ),
  );

  server.registerTool(
    'vs_element_set_line_endpoint',
    {
      title: 'Move line endpoint',
      description:
        'Move ONE endpoint of a LINE element to an absolute position (the other endpoint stays). Non-line target → invalid_input.',
      inputSchema: z.strictObject({
        id: idField('Element'),
        endpoint: z.enum(['p1', 'p2']).describe('"p1" = start point, "p2" = end point.'),
        x: z.number().finite().describe('Absolute X.'),
        y: z.number().finite().describe('Absolute Y.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        runElementMutation(
          session,
          args.id,
          (element, graph) => {
            if (element.type !== 'line') {
              throw new ToolError('invalid_input', `Element ${args.id} is not a line.`, {
                subject: { type: 'element', id: args.id },
              });
            }
            return graph.setLineEndpoint(args.id, args.endpoint, args.x, args.y);
          },
          `Endpoint could not be moved on: ${args.id}`,
          'invalid_input',
        ),
      ),
  );
}
