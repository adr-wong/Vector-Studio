/**
 * mcp/tools/reference.ts — contract §6.2: reference (tracing) image tools.
 *
 * Reference images live in `document.referenceImages` (NOT `Element[]`), so
 * every mutation goes through the graph's reference API, is fingerprinted by
 * `mutating` (autosave + `changed: true`) and pushes ONE undo entry, exactly
 * like the UI's reference panel.
 *
 * Unknown ids are `not_found` (§7 rule 3) even where the host silently
 * ignores them (`removeReferenceImage`, `moveReferenceImageZ`): the id is
 * resolved BEFORE the mutation.
 *
 * Locked references (§7 rule 2): the host skips GEOMETRY patches on a locked
 * reference while opacity/zIndex stay editable (the panel needs them), so a
 * geometry-only patch on a locked target answers `reason: "locked"` with the
 * unchanged reference instead of claiming a change that never happened.
 * Visibility/lock/z-order tools run regardless of the lock flag — like their
 * element counterparts.
 *
 * Strict TypeScript. No `any`.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import type { DocumentGraph } from '../../host/scene-graph/graph.js';
import type { ReferenceImage } from '../../shared/model.js';
import { errorMessage } from '../../shared/errors.js';
import { DELETES, MUTATES, READ_ONLY, guard, mutating } from './define.js';
import { ToolError, lockedNoOp, success } from '../response.js';
import type { VectorStudioSession } from '../session.js';
import { idField } from './schemas.js';

/** Resolve a reference image or throw the contract's `not_found` (§7 rule 3). */
function requireReference(graph: DocumentGraph, id: string): ReferenceImage {
  const reference = graph.getReferenceImage(id);
  if (reference === undefined) {
    throw new ToolError('not_found', `Reference image not found: ${id}`, {
      subject: { type: 'reference', id },
    });
  }
  return reference;
}

/** Fresh copy of a reference image as it stands in the document. */
function referenceResult(graph: DocumentGraph, id: string): ReferenceImage {
  return structuredClone(requireReference(graph, id));
}

/** True when the patch touches the fields the host skips on a locked ref. */
function touchesGeometry(args: {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}): boolean {
  return (
    args.x !== undefined ||
    args.y !== undefined ||
    args.width !== undefined ||
    args.height !== undefined
  );
}

export function registerReferenceTools(server: McpServer, session: VectorStudioSession): void {
  server.registerTool(
    'vs_reference_list',
    {
      title: 'List reference images',
      description: `Reference images in z-order (back to front) — the tracing aids sitting behind/between the artwork.

This is how you discover reference ids for every other vs_reference_* tool.`,
      inputSchema: z.strictObject({}),
      annotations: READ_ONLY,
    },
    async () =>
      guard(() => {
        const references = session.graph
          .getReferenceImagesSortedByZ()
          .map((reference) => structuredClone(reference));
        return success({ references, count: references.length });
      }),
  );

  server.registerTool(
    'vs_reference_get',
    {
      title: 'Get reference image',
      description:
        'Return one reference image by id (src data URL, geometry, opacity, visibility, lock, zIndex).',
      inputSchema: z.strictObject({ id: idField('Reference') }),
      annotations: READ_ONLY,
    },
    async (args) => guard(() => success(referenceResult(session.graph, args.id))),
  );

  server.registerTool(
    'vs_reference_add',
    {
      title: 'Add reference image',
      description: `Add a tracing image from an embedded data URL. Defaults mirror the UI: centred on the canvas, opacity 0.5 (dim so traced lines stand out), visible, unlocked, placed BEHIND every existing element. ONE undo entry.

src MUST be a data:image/… URL — anything else is rejected by the host → invalid_input.

Example: { "src": "data:image/png;base64,…", "width": 320, "height": 240 }`,
      inputSchema: z.strictObject({
        src: z
          .string()
          .max(10_000_000)
          .describe('Embedded image as a data:image/… URL (the host rejects anything else).'),
        width: z.number().finite().positive().describe('Display width in document pixels (> 0).'),
        height: z.number().finite().positive().describe('Display height in document pixels (> 0).'),
        x: z.number().finite().optional().describe('Left edge (default: centred on the canvas).'),
        y: z.number().finite().optional().describe('Top edge (default: centred on the canvas).'),
        opacity: z
          .number()
          .finite()
          .min(0)
          .max(1)
          .optional()
          .describe('0..1 (default 0.5 — dimmed so traced lines stand out).'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        mutating(session, () => {
          let added: ReferenceImage;
          try {
            added = session.graph.addReferenceImage({
              src: args.src,
              width: args.width,
              height: args.height,
              x: args.x,
              y: args.y,
              opacity: args.opacity,
            });
          } catch (err) {
            // The host validates src/geometry and throws plain Errors — map
            // them to the contract's invalid_input keeping the host message.
            throw new ToolError('invalid_input', errorMessage(err), {
              subject: { type: 'reference' },
            });
          }
          return structuredClone(added);
        }),
      ),
  );

  server.registerTool(
    'vs_reference_update',
    {
      title: 'Update reference image',
      description: `Patch geometry / opacity / zIndex of one reference image; omitted fields keep their value. ONE undo entry.

Locked reference: geometry fields (x, y, width, height) are IGNORED — a geometry-only patch on a locked target answers reason: "locked" together with the unchanged reference; opacity and zIndex still apply (like the reference panel). Use vs_reference_send_behind / _bring_front / _move_z for the common z moves.

Example: { "id": "ref_…", "x": 40, "y": 20, "opacity": 0.4 }`,
      inputSchema: z.strictObject({
        id: idField('Reference'),
        x: z.number().finite().optional().describe('New left edge.'),
        y: z.number().finite().optional().describe('New top edge.'),
        width: z.number().finite().positive().optional().describe('New width (> 0).'),
        height: z.number().finite().positive().optional().describe('New height (> 0).'),
        opacity: z
          .number()
          .finite()
          .min(0)
          .max(1)
          .optional()
          .describe('New opacity 0..1 (clamped by the host).'),
        zIndex: z
          .number()
          .finite()
          .optional()
          .describe(
            'Arbitrary z: between element layers (see the z helpers for the common cases).',
          ),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        const reference = requireReference(graph, args.id);
        if (
          reference.locked &&
          touchesGeometry(args) &&
          args.opacity === undefined &&
          args.zIndex === undefined
        ) {
          // Contract §7 rule 2: the host silently skips the geometry while
          // locked — accepted no-op (reason: "locked") that still carries the
          // unchanged reference so the caller can see what was skipped.
          return { ...lockedNoOp(), result: structuredClone(reference) };
        }
        return mutating(session, () => {
          graph.updateReferenceImage(args.id, {
            x: args.x,
            y: args.y,
            width: args.width,
            height: args.height,
            opacity: args.opacity,
            zIndex: args.zIndex,
          });
          return referenceResult(graph, args.id);
        });
      }),
  );

  server.registerTool(
    'vs_reference_set_visibility',
    {
      title: 'Show/hide reference image',
      description:
        'Hide or show a reference image (hidden references are skipped by the canvas and by every export). Works on locked references too, like the UI.',
      inputSchema: z.strictObject({
        id: idField('Reference'),
        visible: z.boolean().describe('true = shown, false = hidden.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        requireReference(graph, args.id);
        return mutating(session, () => {
          graph.setReferenceImageVisibility(args.id, args.visible);
          return referenceResult(graph, args.id);
        });
      }),
  );

  server.registerTool(
    'vs_reference_set_locked',
    {
      title: 'Lock/unlock reference image',
      description:
        'Lock a reference so its geometry is rejected (locked references answer reason: "locked" for geometry edits). Always allowed — unlocking a locked reference is the way back.',
      inputSchema: z.strictObject({
        id: idField('Reference'),
        locked: z.boolean().describe('true = locked, false = unlocked.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        requireReference(graph, args.id);
        return mutating(session, () => {
          graph.setReferenceImageLocked(args.id, args.locked);
          return referenceResult(graph, args.id);
        });
      }),
  );

  server.registerTool(
    'vs_reference_remove',
    {
      title: 'Delete reference image',
      description: `Delete one reference image (undoable, like the UI's Delete). Also drops it from the selection when it was the selected reference.

Unknown id → not_found (never a silent no-op). Returns what was removed.`,
      inputSchema: z.strictObject({ id: idField('Reference') }),
      annotations: DELETES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        requireReference(graph, args.id);
        return mutating(session, () => {
          graph.removeReferenceImage(args.id);
          if (session.selection.selectedReferenceId === args.id) session.selection.clear();
          return { removed: true as const };
        });
      }),
  );

  server.registerTool(
    'vs_reference_clear',
    {
      title: 'Delete all reference images',
      description:
        'Delete EVERY reference image in one undo entry (the UI’s “clear references”). Returns how many were removed; 0 stays changed: false.',
      inputSchema: z.strictObject({}),
      annotations: DELETES,
    },
    async () =>
      guard(() => {
        const graph = session.graph;
        const removed = graph.getReferenceImagesSortedByZ().length;
        return mutating(session, () => {
          graph.clearReferenceImages();
          if (session.selection.selectedReferenceId !== undefined) session.selection.clear();
          return { removed };
        });
      }),
  );

  server.registerTool(
    'vs_reference_send_behind',
    {
      title: 'Send reference behind elements',
      description:
        'Send a reference image behind EVERY element (zIndex = lowest element z − 1) — the usual place for a tracing aid. Works on locked references (z stays editable).',
      inputSchema: z.strictObject({ id: idField('Reference') }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        requireReference(graph, args.id);
        return mutating(session, () => {
          graph.sendReferenceImageBehindElements(args.id);
          return referenceResult(graph, args.id);
        });
      }),
  );

  server.registerTool(
    'vs_reference_bring_front',
    {
      title: 'Bring reference in front',
      description:
        'Bring a reference image in FRONT of every element (zIndex = highest element z + 1). Works on locked references (z stays editable).',
      inputSchema: z.strictObject({ id: idField('Reference') }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        requireReference(graph, args.id);
        return mutating(session, () => {
          graph.bringReferenceImageToFront(args.id);
          return referenceResult(graph, args.id);
        });
      }),
  );

  server.registerTool(
    'vs_reference_move_z',
    {
      title: 'Move reference one z-step',
      description: `Move a reference image one step up or down in the SHARED stack (references and elements share one z space, so it can pass the shape just traced).

Already at the extreme → accepted no-op with changed: false. Works on locked references.`,
      inputSchema: z.strictObject({
        id: idField('Reference'),
        direction: z.enum(['up', 'down']).describe('"up" = toward the viewer, "down" = away.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        requireReference(graph, args.id);
        return mutating(session, () => {
          graph.moveReferenceImageZ(args.id, args.direction);
          return referenceResult(graph, args.id);
        });
      }),
  );
}
