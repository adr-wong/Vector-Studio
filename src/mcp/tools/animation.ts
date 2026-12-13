/**
 * mcp/tools/animation.ts — contract §6.3: per-element animation tools.
 *
 * Animations are additive element metadata (`Element.animations`), never part
 * of `properties`: attach/patch/remove are document mutations wrapped in
 * `mutating` (fingerprint + autosave + ONE undo entry, the graph's
 * snapshot-per-call rule).
 *
 * Error mapping (§7), in the host's own order:
 * - unknown element / animation / preset id → `not_found`;
 * - no target element for a preset apply → `state_conflict`;
 * - a locked element is skipped by the host → `lockedNoOp()` (rule 2);
 * - invalid drafts are rejected with `invalid_input` BEFORE the host runs,
 *   carrying `validateAnimation`'s message (a defensive `null`/`false` from
 *   the host without a detected problem is also `invalid_input`).
 *
 * Strict TypeScript. No `any`.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import type { DocumentGraph } from '../../host/scene-graph/graph.js';
import type { Animation, AnimationDraft } from '../../shared/model.js';
import { validateAnimation } from '../../shared/animation.js';
import { ANIMATION_PRESETS } from '../../shared/animation-presets.js';
import { DELETES, MUTATES, READ_ONLY, guard, mutating } from './define.js';
import { ToolError, lockedNoOp, success } from '../response.js';
import type { VectorStudioSession } from '../session.js';
import { animationDraft, idField, point, timing } from './schemas.js';
import { requireElement } from './element-common.js';

/**
 * Patch schema for `vs_animation_update`: the same five shapes as
 * `schemas.ts`'s `animationDraft`, but WITHOUT the per-type keyframe range
 * checks. A patch is merged into the stored animation and the MERGED result
 * is validated by `validateAnimation` (contract §6.3: semantic validation
 * runs in the handler, BEFORE the mutation, so it can answer the contract's
 * `invalid_input` envelope) — range checks here would reject at the SDK
 * boundary first and make that path unreachable.
 */
const animationPatch = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('translate'),
    from: point.optional(),
    to: point.optional(),
    timing: timing.optional(),
  }),
  z.strictObject({
    type: z.literal('scale'),
    from: point.optional(),
    to: point.optional(),
    timing: timing.optional(),
  }),
  z.strictObject({
    type: z.literal('rotate'),
    from: z.number().finite().optional(),
    to: z.number().finite().optional(),
    center: point.optional(),
    timing: timing.optional(),
  }),
  z.strictObject({
    type: z.literal('opacity'),
    from: z.number().finite().optional(),
    to: z.number().finite().optional(),
    timing: timing.optional(),
  }),
  z.strictObject({
    type: z.literal('color'),
    property: z.enum(['fill', 'stroke']).optional(),
    from: z.string().max(500).optional(),
    to: z.string().max(500).optional(),
    timing: timing.optional(),
  }),
]);

/** Resolve an attached animation or throw the contract's `not_found` (§7 rule 3). */
function requireAnimation(graph: DocumentGraph, elementId: string, animationId: string): Animation {
  const animation = graph.getAnimations(elementId).find((entry) => entry.id === animationId);
  if (animation === undefined) {
    throw new ToolError('not_found', `Animation not found: ${animationId}`, {
      subject: { type: 'animation', id: animationId },
    });
  }
  return animation;
}

/** Reject an invalid draft BEFORE any mutation (spec 05), host message intact. */
function assertValidDraft(
  draft: AnimationDraft,
  subject: { type: 'animation'; id?: string },
): void {
  const problems = validateAnimation(draft);
  if (problems.length > 0) {
    throw new ToolError('invalid_input', problems.join('; '), { subject });
  }
}

export function registerAnimationTools(server: McpServer, session: VectorStudioSession): void {
  server.registerTool(
    'vs_animation_list',
    {
      title: 'List animations',
      description: `Animations attached to one element (empty list when it has none).

This is how you discover animation ids for vs_animation_update / vs_animation_remove. Unknown element id → not_found.`,
      inputSchema: z.strictObject({ elementId: idField('Element') }),
      annotations: READ_ONLY,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        requireElement(graph, args.elementId);
        const animations = structuredClone(graph.getAnimations(args.elementId));
        return success({ animations, count: animations.length });
      }),
  );

  server.registerTool(
    'vs_animation_add',
    {
      title: 'Add animation',
      description: `Attach a typed animation to an element; the server assigns the id. ONE undo entry.

Validation mirrors validateAnimation (durationMs > 0, delayMs ≥ 0, repeat ≥ 1 or "infinite", known easing, per-type keyframe shapes) and runs BEFORE any mutation → invalid_input. Locked element → reason: "locked".

Example: { "elementId": "el_…", "animation": { "type": "rotate", "from": 0, "to": 360, "timing": { "durationMs": 2000, "delayMs": 0, "repeat": "infinite", "easing": "linear", "alternate": true } } }`,
      inputSchema: z.strictObject({
        elementId: idField('Element'),
        animation: animationDraft.describe(
          'Typed animation draft (no id — the server assigns one).',
        ),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        const element = requireElement(graph, args.elementId);
        if (element.locked) return lockedNoOp();
        assertValidDraft(args.animation, { type: 'animation' });

        return mutating(session, () => {
          const animation = graph.addAnimation(args.elementId, args.animation);
          if (animation === null) {
            throw new ToolError(
              'invalid_input',
              `Animation rejected for element ${args.elementId} (invalid draft).`,
              { subject: { type: 'animation' } },
            );
          }
          return structuredClone(animation);
        });
      }),
  );

  server.registerTool(
    'vs_animation_update',
    {
      title: 'Update animation',
      description: `Patch the type-specific keyframes and/or timing of one attached animation; omitted fields keep their value (the merged result is re-validated before anything is written). ONE undo entry, or changed: false when the patch has no effect.

The patch's "type" must describe the shape you are editing; an unknown element/animation id → not_found, locked element → reason: "locked".

Example: { "elementId": "el_…", "animationId": "anim_…", "patch": { "type": "rotate", "to": 180, "timing": { "durationMs": 1500, "delayMs": 0, "repeat": 3, "easing": "ease-in-out" } } }`,
      inputSchema: z.strictObject({
        elementId: idField('Element'),
        animationId: idField('Animation'),
        patch: animationPatch.describe('Fields to change; omitted keys keep their current value.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        const element = requireElement(graph, args.elementId);
        const existing = requireAnimation(graph, args.elementId, args.animationId);
        if (element.locked) return lockedNoOp();

        // Cross-type spreads produce hybrid shapes the union can't express
        // (same merge the host does) — validate the merged draft, not the types.
        const merged = { ...existing, ...args.patch } as unknown as AnimationDraft;
        assertValidDraft(merged, { type: 'animation', id: args.animationId });

        return mutating(session, () => {
          const updated = graph.updateAnimation(args.elementId, args.animationId, args.patch);
          if (updated === null) {
            throw new ToolError(
              'invalid_input',
              `Animation patch rejected: ${args.animationId} (merged animation is invalid).`,
              { subject: { type: 'animation', id: args.animationId } },
            );
          }
          return structuredClone(updated);
        });
      }),
  );

  server.registerTool(
    'vs_animation_remove',
    {
      title: 'Remove animation',
      description: `Detach one animation from its element — the element returns to its static state (animations are additive metadata, so nothing else changes). ONE undo entry.

Unknown element/animation id → not_found; locked element → reason: "locked".`,
      inputSchema: z.strictObject({
        elementId: idField('Element'),
        animationId: idField('Animation'),
      }),
      annotations: DELETES,
    },
    async (args) =>
      guard(() => {
        const graph = session.graph;
        const element = requireElement(graph, args.elementId);
        requireAnimation(graph, args.elementId, args.animationId);
        if (element.locked) return lockedNoOp();

        return mutating(session, () => {
          const removed = graph.removeAnimation(args.elementId, args.animationId);
          if (!removed) {
            throw new ToolError(
              'state_conflict',
              `Animation could not be removed: ${args.animationId}`,
              { subject: { type: 'animation', id: args.animationId } },
            );
          }
          return { removed: true as const };
        });
      }),
  );

  server.registerTool(
    'vs_animation_apply_builtin_preset',
    {
      title: 'Apply built-in animation preset',
      description: `Append EVERY animation of a built-in catalog preset (e.g. "vaiven" — «Vaivén/Péndulo») to the target element as ONE undo entry. Non-destructive: existing animations are kept and the preset's animations get fresh ids.

Target = elementId, or the selection's primary element when omitted. Unknown preset id → not_found; no target element → state_conflict; a supplied elementId that does not exist → not_found; locked element → reason: "locked". List the catalog with vs_preset_list_animations.

Example: { "presetId": "vaiven", "elementId": "el_…" } → { "applied": 1 }`,
      inputSchema: z.strictObject({
        presetId: idField('Preset').describe(
          'Built-in preset id (from vs_preset_list_animations, e.g. "vaiven").',
        ),
        elementId: idField('Element')
          .optional()
          .describe('Target element (default: the selection’s primary element).'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        if (!ANIMATION_PRESETS.some((preset) => preset.id === args.presetId)) {
          // §7 not_found covers "unknown … preset id" (the catalog lookup is
          // an id lookup, like getElement); state_conflict is for the missing
          // TARGET below ("no target element for an animation apply").
          throw new ToolError(
            'not_found',
            `Built-in animation preset not found: ${args.presetId}`,
            {
              subject: { type: 'preset', id: args.presetId },
            },
          );
        }

        const graph = session.graph;
        if (args.elementId !== undefined) requireElement(graph, args.elementId);

        const targetId = args.elementId ?? session.selection.primary;
        if (targetId === undefined) {
          throw new ToolError(
            'state_conflict',
            'No target element: pass elementId or select an element first.',
            { subject: { type: 'preset', id: args.presetId } },
          );
        }
        const target = graph.getElement(targetId);
        if (target === undefined) {
          throw new ToolError('state_conflict', `Target element not available: ${targetId}`, {
            subject: { type: 'element', id: targetId },
          });
        }
        if (target.locked) return lockedNoOp();

        return mutating(session, () => {
          const before = graph.getAnimations(targetId).length;
          const applied = session.library.applyBuiltinAnimationPreset(args.presetId, targetId);
          if (!applied) {
            throw new ToolError(
              'state_conflict',
              `Built-in animation preset could not be applied: ${args.presetId}`,
              { subject: { type: 'preset', id: args.presetId } },
            );
          }
          return { applied: graph.getAnimations(targetId).length - before };
        });
      }),
  );
}
