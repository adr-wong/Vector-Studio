/**
 * mcp/tools/element-state.ts — contract §5.3: visibility, lock, name, z-order,
 * remove and duplicate.
 *
 * Only `set_name` and `move_z` are lock-guarded by the host (the same tools the
 * UI refuses for a locked element); the rest run regardless of the lock flag —
 * exactly like `DocumentGraph`.
 *
 * Strict TypeScript. No `any`.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { DELETES, MUTATES, guard, mutating } from './define.js';
import { ToolError, lockedNoOp } from '../response.js';
import type { VectorStudioSession } from '../session.js';
import { idField } from './schemas.js';
import { requireElement, runElementMutation, runElementOp } from './element-common.js';

export function registerElementStateTools(server: McpServer, session: VectorStudioSession): void {
  server.registerTool(
    'vs_element_set_visibility',
    {
      title: 'Show/hide element',
      description:
        'Hide or show an element (hidden elements are skipped by the renderer and by every export). Works on locked elements too, like the UI.',
      inputSchema: z.strictObject({
        id: idField('Element'),
        visible: z.boolean().describe('true = shown, false = hidden.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        runElementOp(session, args.id, (element, graph) => {
          graph.setElementVisibility(element.id, args.visible);
        }),
      ),
  );

  server.registerTool(
    'vs_element_set_locked',
    {
      title: 'Lock/unlock element',
      description:
        'Lock an element so accidental edits are rejected (locked targets answer `reason: "locked"`). Always allowed — unlocking a locked element is the way back.',
      inputSchema: z.strictObject({
        id: idField('Element'),
        locked: z.boolean().describe('true = locked, false = unlocked.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        runElementOp(session, args.id, (element, graph) => {
          graph.setElementLock(element.id, args.locked);
        }),
      ),
  );

  server.registerTool(
    'vs_element_set_name',
    {
      title: 'Name element',
      description: `Set the display name shown in the Layers panel ("" or whitespace removes it).

Invalid names (too long / control characters) are rejected by the host before any mutation → invalid_input. Locked element → \`reason: "locked"\`.`,
      inputSchema: z.strictObject({
        id: idField('Element'),
        name: z.string().max(200).describe('Display name; "" clears it.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        runElementMutation(
          session,
          args.id,
          (element, graph) => graph.setElementName(element.id, args.name),
          `Element could not be renamed: ${args.id} (locked or invalid name)`,
          'invalid_input',
        ),
      ),
  );

  server.registerTool(
    'vs_element_set_z_index',
    {
      title: 'Set z-index',
      description: 'Set the stacking order explicitly (higher = closer to the viewer).',
      inputSchema: z.strictObject({
        id: idField('Element'),
        zIndex: z.number().finite().describe('New z-index value.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        runElementOp(session, args.id, (element, graph) => {
          graph.setElementZIndex(element.id, args.zIndex);
        }),
      ),
  );

  server.registerTool(
    'vs_element_bring_to_front',
    {
      title: 'Bring to front',
      description: 'Move the element to the top of the stack.',
      inputSchema: z.strictObject({ id: idField('Element') }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        runElementOp(session, args.id, (element, graph) => {
          graph.bringToFront(element.id);
        }),
      ),
  );

  server.registerTool(
    'vs_element_send_to_back',
    {
      title: 'Send to back',
      description: 'Move the element to the bottom of the stack.',
      inputSchema: z.strictObject({ id: idField('Element') }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        runElementOp(session, args.id, (element, graph) => {
          graph.sendToBack(element.id);
        }),
      ),
  );

  server.registerTool(
    'vs_element_move_z',
    {
      title: 'Move one z-step',
      description: `Move the element one step up or down in the shared stack (elements AND reference images).

Already at the extreme → accepted no-op with \`changed: false\`. Locked element → \`reason: "locked"\`.`,
      inputSchema: z.strictObject({
        id: idField('Element'),
        direction: z.enum(['up', 'down']).describe('"up" = toward the viewer, "down" = away.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        const element = requireElement(graph, args.id);
        if (element.locked) return lockedNoOp();
        return runElementOp(session, args.id, (target, targetGraph) => {
          targetGraph.moveElementZ(target.id, args.direction);
        });
      }),
  );

  server.registerTool(
    'vs_element_remove',
    {
      title: 'Delete element',
      description: `Remove one element from the document (undoable, like the UI's Delete).

Deleting a group removes only the group node: its children are unparented and kept. Returns what was removed.`,
      inputSchema: z.strictObject({ id: idField('Element') }),
      annotations: DELETES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        const element = structuredClone(requireElement(graph, args.id));
        return mutating(session, () => {
          graph.removeElement(args.id);
          if (session.selection.has(args.id)) session.selection.remove(args.id);
          return { removed: true as const, element };
        });
      }),
  );

  server.registerTool(
    'vs_element_duplicate',
    {
      title: 'Duplicate element',
      description:
        'Copy the element (offset like the UI Duplicate), give it a fresh id and place it above the original. Returns the copy.',
      inputSchema: z.strictObject({ id: idField('Element') }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        requireElement(graph, args.id);
        return mutating(session, () => {
          const copy = graph.duplicateElement(args.id);
          if (!copy) {
            throw new ToolError('state_conflict', `Element could not be duplicated: ${args.id}`, {
              subject: { type: 'element', id: args.id },
            });
          }
          return structuredClone(copy);
        });
      }),
  );
}
