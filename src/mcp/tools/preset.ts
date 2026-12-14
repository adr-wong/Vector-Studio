/**
 * mcp/tools/preset.ts — contract §6.5: the built-in preset catalogs.
 *
 * `SHAPE_PRESETS` and `ANIMATION_PRESETS` are pure data in `shared/` (the
 * library UI's Presets tabs read the same arrays): listing them is read-only,
 * while `vs_preset_insert_shape` mutates the document through the host's
 * `LibraryService.insertShapePreset` inside `mutating(session, …)` (fingerprint
 * + autosave + accurate `changed`).
 *
 * Strict TypeScript. No `any`.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { ANIMATION_PRESETS } from '../../shared/animation-presets.js';
import { SHAPE_PRESETS } from '../../shared/shape-presets.js';
import { MUTATES, READ_ONLY, guard, mutating } from './define.js';
import { ToolError, success } from '../response.js';
import type { VectorStudioSession } from '../session.js';
import { idField } from './schemas.js';

export function registerPresetTools(server: McpServer, session: VectorStudioSession): void {
  server.registerTool(
    'vs_preset_list_shapes',
    {
      title: 'List shape presets',
      description: `List the built-in shape preset catalog (${SHAPE_PRESETS.length} standalone 120×120 SVGs: stars, arrows, bubbles, heart…), optionally filtered by category or a name/id query.

Example: { "category": "stars" } → the star presets; { "query": "arrow" } → name/id matches.`,
      inputSchema: z.strictObject({
        category: z
          .string()
          .max(100)
          .optional()
          .describe('Category filter, case-insensitive (e.g. "stars", "arrows").'),
        query: z
          .string()
          .max(200)
          .optional()
          .describe('Case-insensitive substring matched against preset names and ids.'),
      }),
      annotations: READ_ONLY,
    },
    async (args) =>
      guard(() => {
        const category = args.category?.trim().toLowerCase() ?? '';
        const needle = args.query?.trim().toLowerCase() ?? '';
        const presets = SHAPE_PRESETS.filter(
          (preset) =>
            (category === '' || preset.category.toLowerCase() === category) &&
            (needle === '' ||
              preset.name.toLowerCase().includes(needle) ||
              preset.id.toLowerCase().includes(needle)),
        );
        return success({ presets, count: presets.length });
      }),
  );

  server.registerTool(
    'vs_preset_insert_shape',
    {
      title: 'Insert shape preset',
      description: `Insert a built-in shape preset into the working document (its SVG is parsed by the host, fresh element ids, ONE undo step).

Example: { "presetId": "five-point-star" } → { "elementIds": ["el_…"] }. Unknown preset id → not_found.`,
      inputSchema: z.strictObject({
        presetId: idField('Shape preset').describe(
          'Built-in shape preset id (from vs_preset_list_shapes).',
        ),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const preset = SHAPE_PRESETS.find((entry) => entry.id === args.presetId);
        if (preset === undefined) {
          throw new ToolError('not_found', `Shape preset not found: ${args.presetId}`, {
            subject: { type: 'preset', id: args.presetId },
          });
        }
        return mutating(session, () => ({
          elementIds: session.library.insertShapePreset(preset.id),
        }));
      }),
  );

  server.registerTool(
    'vs_preset_list_animations',
    {
      title: 'List animation presets',
      description: `List the built-in animation preset catalog (currently one entry: "vaiven" — «Vaivén/Péndulo», a rotate swing). Apply a SAVED preset with vs_library_apply_preset, or the built-in one via vs_animation_apply_builtin_preset.`,
      inputSchema: z.strictObject({}),
      annotations: READ_ONLY,
    },
    async () =>
      guard(() => success({ presets: [...ANIMATION_PRESETS], count: ANIMATION_PRESETS.length })),
  );
}
