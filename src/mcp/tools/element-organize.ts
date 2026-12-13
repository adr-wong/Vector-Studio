/**
 * mcp/tools/element-organize.ts — contract §5.4: group / ungroup / align /
 * distribute.
 *
 * None of these four is lock-guarded by the host (`groupElements`,
 * `ungroupElement`, `alignElements`, `distributeElements` ignore the lock
 * flag), so a locked member participates exactly as it does in the UI.
 *
 * Strict TypeScript. No `any`.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { MUTATES, guard, mutating } from './define.js';
import { ToolError } from '../response.js';
import type { VectorStudioSession } from '../session.js';
import { idField } from './schemas.js';
import { requireElement } from './element-common.js';

export function registerElementOrganizeTools(
  server: McpServer,
  session: VectorStudioSession,
): void {
  server.registerTool(
    'vs_element_group',
    {
      title: 'Group elements',
      description: `Group the given elements under a NEW group element and return its id plus the children's ids.

Every id must exist (unknown id → not_found, nothing changes). Groups nest: children keep their relative geometry.`,
      inputSchema: z.strictObject({
        ids: z.array(idField('Element')).min(1).max(500).describe('Elements to group.'),
        groupId: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe('Optional client-supplied group id.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        const elements = args.ids.map((id) => requireElement(graph, id));

        return mutating(session, () => {
          const groupId = graph.groupElements(
            elements.map((element) => element.id),
            args.groupId,
          );
          if (!groupId) {
            throw new ToolError('state_conflict', 'Grouping produced no group.', {
              subject: { type: 'element' },
            });
          }
          return { groupId, elementIds: graph.getGroupChildren(groupId).map((child) => child.id) };
        });
      }),
  );

  server.registerTool(
    'vs_element_ungroup',
    {
      title: 'Ungroup',
      description: `Dissolve a group: children keep their geometry, parentId is cleared and the group node disappears (exactly like the UI).

Returns the ids that were inside. A non-group id → invalid_input.`,
      inputSchema: z.strictObject({ id: idField('Group') }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        const group = requireElement(graph, args.id);
        if (group.type !== 'group') {
          throw new ToolError('invalid_input', `Element ${args.id} is not a group.`, {
            subject: { type: 'element', id: args.id },
          });
        }

        return mutating(session, () => {
          const childIds = graph.ungroupElement(args.id);
          return { elementIds: childIds };
        });
      }),
  );

  server.registerTool(
    'vs_element_align',
    {
      title: 'Align elements',
      description: `Align ≥ 2 elements to a common edge or centre (the UI's Align menu).

Every id must exist; fewer than 2 valid elements → state_conflict. Returns whether the document changed.`,
      inputSchema: z.strictObject({
        ids: z.array(idField('Element')).min(1).max(500).describe('Elements to align (≥ 2).'),
        alignment: z
          .enum(['left', 'center', 'right', 'top', 'middle', 'bottom'])
          .describe('Target edge/centre.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        const elements = args.ids.map((id) => requireElement(graph, id));

        return mutating(session, () => {
          const applied = graph.alignElements(
            elements.map((element) => element.id),
            args.alignment,
          );
          if (!applied) {
            throw new ToolError(
              'state_conflict',
              `Aligning needs at least 2 elements (got ${elements.length}).`,
              { subject: { type: 'element' } },
            );
          }
          return { changed: true };
        });
      }),
  );

  server.registerTool(
    'vs_element_distribute',
    {
      title: 'Distribute elements',
      description: `Distribute ≥ 3 elements evenly along an axis (the UI's Distribute menu).

Every id must exist; fewer than 3 valid elements → state_conflict. Returns whether the document changed.`,
      inputSchema: z.strictObject({
        ids: z.array(idField('Element')).min(1).max(500).describe('Elements to distribute (≥ 3).'),
        axis: z.enum(['horizontal', 'vertical']).describe('Distribution axis.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        const elements = args.ids.map((id) => requireElement(graph, id));

        return mutating(session, () => {
          const applied = graph.distributeElements(
            elements.map((element) => element.id),
            args.axis,
          );
          if (!applied) {
            throw new ToolError(
              'state_conflict',
              `Distributing needs at least 3 elements (got ${elements.length}).`,
              { subject: { type: 'element' } },
            );
          }
          return { changed: true };
        });
      }),
  );
}
