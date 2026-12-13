/**
 * mcp/tools/selection.ts — contract §6.1: the selection tools.
 *
 * Selection is SESSION state, not document state: every tool here reads or
 * writes `session.selection` only, so nothing is fingerprinted or persisted
 * (`changed` is always false — the document/library never changes) and
 * selection is outside undo, exactly like the UI's Selection.
 *
 * Element selection and reference selection are mutually exclusive (the host
 * `Selection` clears one kind when the other is set) — the tools just mirror
 * it. Unknown ids are `not_found` (§7 rule 3): the host's `Selection` would
 * happily hold a stale id, so the document is checked FIRST (same for
 * `vs_selection_set`, which validates every id before replacing anything).
 *
 * Strict TypeScript. No `any`.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { MUTATES, READ_ONLY, guard } from './define.js';
import { ToolError, success } from '../response.js';
import type { VectorStudioSession } from '../session.js';
import { idField } from './schemas.js';
import { requireElement } from './element-common.js';

/** The selection payload of every selection tool (contract §6.1). */
interface SelectionState {
  readonly ids: string[];
  readonly primary: string | null;
  readonly size: number;
  readonly isEmpty: boolean;
  readonly referenceId: string | null;
}

/** Snapshot of the current selection (`null` for absent primary/reference). */
function selectionState(session: VectorStudioSession): SelectionState {
  const selection = session.selection;
  return {
    ids: [...selection.idsSnapshot],
    primary: selection.primary ?? null,
    size: selection.size,
    isEmpty: selection.isEmpty,
    referenceId: selection.selectedReferenceId ?? null,
  };
}

/** Resolve a reference image or throw the contract's `not_found` (§7 rule 3). */
function requireReferenceId(session: VectorStudioSession, id: string): void {
  if (session.graph.getReferenceImage(id) === undefined) {
    throw new ToolError('not_found', `Reference image not found: ${id}`, {
      subject: { type: 'reference', id },
    });
  }
}

export function registerSelectionTools(server: McpServer, session: VectorStudioSession): void {
  server.registerTool(
    'vs_selection_get',
    {
      title: 'Get selection',
      description: `Current selection: element ids in selection order, the primary (most recently selected) id, the selected reference image id and the size flags.

Use this before tools that act on "the current selection" (e.g. vs_library_save_selection_as_shape) or to report what the user has selected.`,
      inputSchema: z.strictObject({}),
      annotations: READ_ONLY,
    },
    async () => guard(() => success(selectionState(session))),
  );

  server.registerTool(
    'vs_selection_set',
    {
      title: 'Set selection',
      description: `Replace the selection with exactly these element ids (also covers select-one and select-all: pass one id, or every id). Clears any selected reference image — element and reference selection are mutually exclusive.

Every id must exist in the document (unknown id → not_found, checked before anything changes). Order is preserved; the LAST id becomes the primary. Example: { "ids": ["el_a", "el_b"] }.`,
      inputSchema: z.strictObject({
        ids: z
          .array(idField('Element'))
          .max(500)
          .describe('Element ids to select, in order ([] clears the selection).'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        for (const id of args.ids) requireElement(session.graph, id);
        session.selection.set(args.ids);
        return success(selectionState(session));
      }),
  );

  server.registerTool(
    'vs_selection_add',
    {
      title: 'Add to selection',
      description: `Add one element to the current selection (multi-select); no-op when already selected. Clears any selected reference image. Use vs_selection_set to replace the selection instead.

Example: { "id": "el_b" } → selection grows by one.`,
      inputSchema: z.strictObject({ id: idField('Element') }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        requireElement(session.graph, args.id);
        session.selection.add(args.id);
        return success(selectionState(session));
      }),
  );

  server.registerTool(
    'vs_selection_remove',
    {
      title: 'Remove from selection',
      description: `Remove one element from the selection (no-op when it was not selected). The element itself is untouched — use vs_element_remove to delete it.

Example: { "id": "el_b" } → selection shrinks by one.`,
      inputSchema: z.strictObject({ id: idField('Element') }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        requireElement(session.graph, args.id);
        session.selection.remove(args.id);
        return success(selectionState(session));
      }),
  );

  server.registerTool(
    'vs_selection_toggle',
    {
      title: 'Toggle selection',
      description: `Toggle one element in/out of the selection (the shift-click behaviour): selected → unselected, unselected → selected. Clears any selected reference image when the element joins the selection.

Example: { "id": "el_b" } → flips whether el_b is selected.`,
      inputSchema: z.strictObject({ id: idField('Element') }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        requireElement(session.graph, args.id);
        session.selection.toggle(args.id);
        return success(selectionState(session));
      }),
  );

  server.registerTool(
    'vs_selection_select_reference',
    {
      title: 'Select reference image',
      description: `Select a reference image instead of an element (clears the element selection — the two kinds are mutually exclusive, like the UI's reference picker).

Example: { "id": "ref_…" } → { …, "referenceId": "ref_…" }. Use vs_selection_clear to deselect.`,
      inputSchema: z.strictObject({ id: idField('Reference') }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        requireReferenceId(session, args.id);
        session.selection.selectReference(args.id);
        return success(selectionState(session));
      }),
  );

  server.registerTool(
    'vs_selection_clear',
    {
      title: 'Clear selection',
      description: `Clear everything: element ids AND the selected reference image. Accepted no-op (changed stays false) when nothing was selected.

Example: {} → { "ids": [], "primary": null, "size": 0, "isEmpty": true, "referenceId": null }.`,
      inputSchema: z.strictObject({}),
      annotations: MUTATES,
    },
    async () =>
      guard(() => {
        session.selection.clear();
        return success(selectionState(session));
      }),
  );
}
