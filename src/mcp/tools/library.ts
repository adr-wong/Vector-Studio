/**
 * mcp/tools/library.ts — contract §6.4: the 15 library tools (spec 04).
 *
 * Persistence split (the envelope rules of the tool contract):
 * - Read tools (`list`, `search`, `get`, `export`) answer `success` — nothing
 *   changed.
 * - Library-only mutations (save / update / rename / duplicate / delete /
 *   save-selection / save-preset / import) persist through their own
 *   `LibraryStore` backend, so they return `mutated(...)` directly and NEVER
 *   call `session.persist()` (the working document did not change).
 * - Document mutations (`open`, `insert`, `apply_preset`) wrap the graph
 *   change in `mutating(session, …)`: fingerprint + autosave + accurate
 *   `changed` flag.
 *
 * Error mapping (docs/mcp-api.md §7): unknown ids → `not_found`; a service
 * `null`/`false` for a reason other than "not found" → `state_conflict` with
 * the reason spelled out in the message.
 *
 * Strict TypeScript. No `any`.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { validateLibraryFile } from '../../shared/library.js';
import type { LibraryItem, LibraryItemKind } from '../../shared/library.js';
import type { LibraryService } from '../../host/library/library-service.js';
import { DELETES, MUTATES, READ_ONLY, guard, mutating } from './define.js';
import { ToolError, mutated, success } from '../response.js';
import type { VectorStudioSession } from '../session.js';
import { idField } from './schemas.js';
import { requireElement } from './element-common.js';

/** The three item kinds shared by every `kind` filter (contract §3.5). */
const LIBRARY_KINDS = ['document', 'shape', 'animation-preset'] as const;

/** Resolve a library item or throw the contract's `not_found` (§7). */
function requireLibraryItem(library: LibraryService, id: string): LibraryItem {
  const item = library.get(id);
  if (item === undefined) {
    throw new ToolError('not_found', `Library item not found: ${id}`, {
      subject: { type: 'library', id },
    });
  }
  return item;
}

/** Reject an item whose `kind` cannot serve this operation (§7 `state_conflict`). */
function requireKind(item: LibraryItem, expected: LibraryItemKind, hint: string): void {
  if (item.kind !== expected) {
    throw new ToolError('state_conflict', `Library item ${item.id} is a '${item.kind}'; ${hint}`, {
      subject: { type: 'library', id: item.id },
    });
  }
}

/**
 * Map a service `null`/`false` refusal that is NOT "unknown id" to
 * `state_conflict`: the id resolved a moment ago, so the store refusing the
 * write means the item vanished or changed kind between lookup and write.
 */
function refused(operation: string, id: string): ToolError {
  return new ToolError(
    'state_conflict',
    `Library item could not be ${operation}: ${id} (the store refused the write — the item was removed or changed kind before the call landed).`,
    { subject: { type: 'library', id } },
  );
}

export function registerLibraryTools(server: McpServer, session: VectorStudioSession): void {
  /* ------------------------------------------------------------------ */
  /* Reads                                                               */
  /* ------------------------------------------------------------------ */

  server.registerTool(
    'vs_library_list',
    {
      title: 'List library items',
      description: `List saved library items in canonical order (newest updatedAt first), optionally filtered by kind.

Example: { "kind": "shape" } → only shape items; {} → the whole library.`,
      inputSchema: z.strictObject({
        kind: z
          .enum(LIBRARY_KINDS)
          .optional()
          .describe('Only list items of this kind (omit for every kind).'),
      }),
      annotations: READ_ONLY,
    },
    async (args) =>
      guard(() => {
        const library = session.library;
        return success({
          items: structuredClone(library.list(args.kind)),
          count: library.count(args.kind),
        });
      }),
  );

  server.registerTool(
    'vs_library_search',
    {
      title: 'Search library',
      description: `Case-insensitive substring search over library item NAMES (the query is trimmed; an empty query returns everything of that kind).

Example: { "query": "logo", "kind": "document" } → matching items.`,
      inputSchema: z.strictObject({
        query: z
          .string()
          .max(200)
          .describe('Case-insensitive substring matched against item names (trimmed).'),
        kind: z
          .enum(LIBRARY_KINDS)
          .optional()
          .describe('Restrict the search to one kind (omit for every kind).'),
      }),
      annotations: READ_ONLY,
    },
    async (args) =>
      guard(() => {
        const items = session.library.search(args.query, args.kind);
        return success({ items: structuredClone(items), count: items.length });
      }),
  );

  server.registerTool(
    'vs_library_get',
    {
      title: 'Get library item',
      description: `Return one library item in full: id, name, kind, timestamps, thumbnail (SVG data URL) and its kind-dependent content (a whole Document / shape elements / preset animations).

Example: { "id": "lib_a1b2" }. Unknown id → not_found.`,
      inputSchema: z.strictObject({ id: idField('Library item') }),
      annotations: READ_ONLY,
    },
    async (args) =>
      guard(() => success(structuredClone(requireLibraryItem(session.library, args.id)))),
  );

  /* ------------------------------------------------------------------ */
  /* Library-item mutations (persist through the LibraryStore backend)   */
  /* ------------------------------------------------------------------ */

  server.registerTool(
    'vs_library_save_document',
    {
      title: 'Save document to library',
      description: `Save the CURRENT working document as a new 'document' item — a deep clone, so editing continues uninterrupted. The item gets a fresh id and an SVG thumbnail.

Example: { "name": "Poster" }; omit name to use the working document's title.`,
      inputSchema: z.strictObject({
        name: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe('Item name (default: the working document title).'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(async () => {
        const item = await session.library.saveCurrentDocument(args.name);
        return mutated(structuredClone(item));
      }),
  );

  server.registerTool(
    'vs_library_update_document',
    {
      title: 'Overwrite library document',
      description: `OVERWRITE an existing 'document' item with the CURRENT working document: same id and name, new content, thumbnail and updatedAt. The item's previous content is lost (irreversible); the working document itself is untouched.

Example: { "id": "lib_a1b2" } → save progress again after editing. Unknown id → not_found; a shape/animation-preset item → state_conflict.`,
      inputSchema: z.strictObject({ id: idField('Library item') }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(async () => {
        const library = session.library;
        const existing = requireLibraryItem(library, args.id);
        requireKind(
          existing,
          'document',
          "only 'document' items can be overwritten with the working document.",
        );
        const updated = await library.updateCurrentDocument(args.id);
        if (updated === null) throw refused('overwritten', args.id);
        return mutated(structuredClone(updated));
      }),
  );

  server.registerTool(
    'vs_library_rename',
    {
      title: 'Rename library item',
      description: `Rename an item (persisted; search matches the new name). No auto-suffix on collision — duplicate names are allowed, like the UI's rename.

Example: { "id": "lib_a1b2", "name": "Logo v2" }. Unknown id → not_found.`,
      inputSchema: z.strictObject({
        id: idField('Library item'),
        name: z.string().min(1).max(200).describe('New item name (trimmed; not auto-suffixed).'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(async () => {
        const library = session.library;
        requireLibraryItem(library, args.id);
        const renamed = await library.rename(args.id, args.name);
        if (renamed === null) throw refused('renamed', args.id);
        return mutated(structuredClone(renamed));
      }),
  );

  server.registerTool(
    'vs_library_duplicate',
    {
      title: 'Duplicate library item',
      description: `Copy an item: fresh id, deep-cloned content and a " (2)"-style name resolved against every current name.

Example: { "id": "lib_a1b2" } → the copy (e.g. "Logo (2)"). Unknown id → not_found.`,
      inputSchema: z.strictObject({ id: idField('Library item') }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(async () => {
        const library = session.library;
        requireLibraryItem(library, args.id);
        const copy = await library.duplicate(args.id);
        if (copy === null) throw refused('duplicated', args.id);
        return mutated(structuredClone(copy));
      }),
  );

  server.registerTool(
    'vs_library_delete',
    {
      title: 'Delete library item',
      description: `Remove one library item permanently from the library. The working document is not affected.

Example: { "id": "lib_a1b2" } → { "removed": true }. Unknown id → not_found.`,
      inputSchema: z.strictObject({ id: idField('Library item') }),
      annotations: DELETES,
    },
    async (args) =>
      guard(async () => {
        const library = session.library;
        requireLibraryItem(library, args.id);
        const removed = await library.remove(args.id);
        if (!removed) throw refused('removed', args.id);
        return mutated({ removed: true as const });
      }),
  );

  server.registerTool(
    'vs_library_save_selection_as_shape',
    {
      title: 'Save selection as shape',
      description: `Store the CURRENT selection as a reusable 'shape' item: elements keep their original ids, geometry and styling in z-order, with union-bounds size and an SVG thumbnail.

Example: { "name": "Badge" }. Empty selection → state_conflict (select elements first).`,
      inputSchema: z.strictObject({
        name: z.string().min(1).max(200).describe('Name for the new shape item.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(async () => {
        if (session.selection.isEmpty) {
          throw new ToolError(
            'state_conflict',
            'Cannot save a shape: the selection is empty (select one or more elements first).',
            { subject: { type: 'document' } },
          );
        }
        const item = await session.library.saveSelectionAsShape(args.name);
        if (item === null) {
          throw new ToolError(
            'state_conflict',
            'Could not save the selection as a shape: the selected ids resolve to no document element (the selection is stale).',
            { subject: { type: 'document' } },
          );
        }
        return mutated(structuredClone(item));
      }),
  );

  server.registerTool(
    'vs_library_save_animation_preset',
    {
      title: 'Save animation preset',
      description: `Store the target element's animations as a reusable 'animation-preset' item (thumbnail included).

Example: { "name": "Loop", "elementId": "el_1" } — elementId defaults to the selection's primary. No target or no animations → state_conflict; unknown elementId → not_found.`,
      inputSchema: z.strictObject({
        name: z.string().min(1).max(200).describe('Name for the new preset item.'),
        elementId: idField('Element')
          .optional()
          .describe('Source element (default: the selection primary).'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(async () => {
        if (args.elementId !== undefined) requireElement(session.graph, args.elementId);
        const item = await session.library.saveAnimationPreset(args.name, args.elementId);
        if (item === null) {
          const targetId = args.elementId ?? session.selection.primary;
          if (targetId === undefined) {
            throw new ToolError(
              'state_conflict',
              'No target element: pass elementId or select an element first.',
              { subject: { type: 'element' } },
            );
          }
          throw new ToolError(
            'state_conflict',
            `Element ${targetId} has no animations to save as a preset.`,
            { subject: { type: 'element', id: targetId } },
          );
        }
        return mutated(structuredClone(item));
      }),
  );

  server.registerTool(
    'vs_library_import',
    {
      title: 'Import library file',
      description: `Merge a .library.json envelope into the library: every incoming item gets a fresh id, name clashes get " (2)" suffixes and the original timestamps are preserved. An invalid envelope imports NOTHING.

Example: { "file": { "format": "vector-studio-library", "version": 1, "exportedAt": 0, "items": [ … ] } } → { imported, renamed, items }.`,
      inputSchema: z.strictObject({
        file: z
          .unknown()
          .describe(
            'Parsed .library.json envelope: { format: "vector-studio-library", version: 1, exportedAt, items[] } — the object vs_library_export returns.',
          ),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(async () => {
        // Validate FIRST so an envelope problem is `invalid_input` with
        // nothing imported; anything the store still refuses afterwards is a
        // persistence failure (`internal`) — and it MAY have landed items
        // (the store reports a partial merge), so `changed: true` there.
        const validation = validateLibraryFile(args.file);
        if (!validation.ok) {
          throw new ToolError('invalid_input', validation.error, { subject: { type: 'library' } });
        }

        const result = await session.library.importFile(args.file);
        if (!result.ok) {
          throw new ToolError('internal', result.error, {
            changed: true,
            subject: { type: 'library' },
          });
        }
        return mutated({
          imported: result.imported.length,
          renamed: result.renamed,
          items: structuredClone(result.imported),
        });
      }),
  );

  server.registerTool(
    'vs_library_export',
    {
      title: 'Export library items',
      description: `Build a shareable .library.json envelope — { format, version, exportedAt, items } — from the given ids (exported in that order) or from the whole library when ids are omitted. Read-only: nothing is written.

Example: { "ids": ["lib_a1b2"] } → the file object (feed it back to vs_library_import).`,
      inputSchema: z.strictObject({
        ids: z
          .array(idField('Library item'))
          .max(1000)
          .optional()
          .describe('Items to export, in this order (omit to export the whole library).'),
      }),
      annotations: READ_ONLY,
    },
    async (args) =>
      guard(async () => {
        const library = session.library;
        if (args.ids !== undefined) {
          // §7 rule 3: an unknown id is never silently dropped.
          for (const id of args.ids) requireLibraryItem(library, id);
        }
        return success(await library.exportItems(args.ids));
      }),
  );

  /* ------------------------------------------------------------------ */
  /* Document mutations (autosaved through the host persistence path)    */
  /* ------------------------------------------------------------------ */

  server.registerTool(
    'vs_library_open',
    {
      title: 'Open library document',
      description: `Load a saved 'document' item into the working document: the previous document is replaced, undo history and selection are cleared (same as opening a file in the UI). Autosaved.

Example: { "id": "lib_a1b2" } → the document. Unknown id → not_found; a shape/animation-preset item → state_conflict (use vs_library_insert to copy its elements).`,
      inputSchema: z.strictObject({ id: idField('Library item') }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const library = session.library;
        const item = requireLibraryItem(library, args.id);
        requireKind(
          item,
          'document',
          "only 'document' items can be opened as the working document (use vs_library_insert to copy elements).",
        );

        return mutating(session, () => {
          if (!library.openItem(args.id)) throw refused('opened', args.id);
          // The service already cleared it (stale ids); belt and braces.
          session.selection.clear();
          return structuredClone(session.document);
        });
      }),
  );

  server.registerTool(
    'vs_library_insert',
    {
      title: 'Insert library item',
      description: `Insert a 'document' or 'shape' item's elements into the working document with fresh ids and ONE undo step. Reference images of a saved document are never inserted.

Example: { "id": "lib_logo" } → { "elementIds": ["el_…"] }. Unknown id → not_found; an animation-preset item → state_conflict (apply it with vs_library_apply_preset).`,
      inputSchema: z.strictObject({ id: idField('Library item') }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const library = session.library;
        const item = requireLibraryItem(library, args.id);
        if (item.kind === 'animation-preset') {
          throw new ToolError(
            'state_conflict',
            `Library item ${args.id} is an animation-preset; presets are applied to elements with vs_library_apply_preset, never inserted as elements.`,
            { subject: { type: 'library', id: args.id } },
          );
        }

        return mutating(session, () => ({ elementIds: library.insertItem(args.id) }));
      }),
  );

  server.registerTool(
    'vs_library_apply_preset',
    {
      title: 'Apply animation preset',
      description: `Append EVERY animation of a saved 'animation-preset' item to the target element — non-destructive (existing animations are kept), deep-cloned, ONE undo entry.

Example: { "presetId": "lib_p1", "elementId": "el_1" } — elementId defaults to the selection's primary. Returns how many animations were appended.`,
      inputSchema: z.strictObject({
        presetId: idField('Library preset').describe(
          'Saved animation-preset item id (from vs_library_list / vs_library_search).',
        ),
        elementId: idField('Element')
          .optional()
          .describe('Target element (default: the selection primary).'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const library = session.library;
        const preset = requireLibraryItem(library, args.presetId);
        requireKind(
          preset,
          'animation-preset',
          "only 'animation-preset' items can be applied to an element.",
        );

        const targetId = args.elementId ?? session.selection.primary;
        if (targetId === undefined) {
          throw new ToolError(
            'state_conflict',
            'No target element: pass elementId or select an element first.',
            { subject: { type: 'element' } },
          );
        }
        requireElement(session.graph, targetId);

        return mutating(session, () => {
          const graph = session.graph;
          const before = graph.getElement(targetId)?.animations?.length ?? 0;
          if (!library.applyAnimationPreset(args.presetId, args.elementId)) {
            throw new ToolError(
              'state_conflict',
              `Preset ${args.presetId} could not be applied to element ${targetId}.`,
              { subject: { type: 'element', id: targetId } },
            );
          }
          const after = graph.getElement(targetId)?.animations?.length ?? 0;
          return { applied: after - before };
        });
      }),
  );
}
