/**
 * Preset group tests (contract §6.5): the built-in catalogs and shape insert.
 *
 * Strict TypeScript. No `any`.
 */

import { describe, expect, it } from 'vitest';

import { ANIMATION_PRESETS } from '../../shared/animation-presets.js';
import { SHAPE_PRESETS } from '../../shared/shape-presets.js';
import { MemoryLibraryBackend } from '../../host/persistence/library-storage.js';
import { MemoryStateStore } from '../node-storage.js';
import { VectorStudioSession } from '../session.js';
import { expectSameDocument, withHarness } from '../test-harness.js';

async function newSession(): Promise<VectorStudioSession> {
  return VectorStudioSession.create({
    persistence: new MemoryStateStore(),
    libraryBackend: new MemoryLibraryBackend(),
  });
}

describe('preset tools — catalogs', () => {
  it('vs_preset_list_shapes returns the whole built-in catalog', async () => {
    const session = await newSession();
    await withHarness(session, async (harness) => {
      const envelope = await harness.call<{
        presets: { id: string; name: string; category: string }[];
        count: number;
      }>('vs_preset_list_shapes');
      expect(envelope).toMatchObject({ ok: true, changed: false });
      expect(envelope.result?.count).toBe(SHAPE_PRESETS.length);
      expect(envelope.result?.presets.map((preset) => preset.id).sort()).toEqual(
        SHAPE_PRESETS.map((preset) => preset.id).sort(),
      );
    });
  });

  it('vs_preset_list_shapes filters by category and query', async () => {
    const session = await newSession();
    const starCategory = SHAPE_PRESETS.find((preset) => preset.category === 'stars')?.category;
    expect(starCategory).toBeDefined();

    await withHarness(session, async (harness) => {
      const byCategory = await harness.call<{ count: number }>('vs_preset_list_shapes', {
        category: starCategory,
      });
      expect(byCategory.result?.count).toBe(
        SHAPE_PRESETS.filter((preset) => preset.category === starCategory).length,
      );

      const byQuery = await harness.call<{ presets: { name: string }[] }>('vs_preset_list_shapes', {
        query: SHAPE_PRESETS[0].name.slice(0, 4),
      });
      expect(byQuery.result?.presets.length ?? 0).toBeGreaterThan(0);
    });
  });

  it('vs_preset_list_animations returns the built-in animation catalog', async () => {
    const session = await newSession();
    await withHarness(session, async (harness) => {
      const envelope = await harness.call<{ presets: { id: string }[]; count: number }>(
        'vs_preset_list_animations',
      );
      expect(envelope).toMatchObject({ ok: true, changed: false });
      expect(envelope.result?.count).toBe(ANIMATION_PRESETS.length);
      expect(envelope.result?.presets.map((preset) => preset.id).sort()).toEqual(
        ANIMATION_PRESETS.map((preset) => preset.id).sort(),
      );
    });
  });
});

describe('preset tools — insert parity and errors', () => {
  it('vs_preset_insert_shape produces the same document as insertShapePreset', async () => {
    const preset = SHAPE_PRESETS[0];

    const uiSession = await newSession();
    const uiIds = uiSession.library.insertShapePreset(preset.id);
    uiSession.persist();
    expect(uiIds.length).toBeGreaterThan(0);

    const mcpSession = await newSession();
    await withHarness(mcpSession, async (harness) => {
      const envelope = await harness.call<{ elementIds: string[] }>('vs_preset_insert_shape', {
        presetId: preset.id,
      });
      expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
      expect(envelope.changed).toBe(true);
      expect(envelope.result?.elementIds.length).toBe(uiIds.length);
    });

    expectSameDocument(uiSession.document, mcpSession.document);
  });

  it('an unknown preset id is not_found and changes nothing', async () => {
    const session = await newSession();
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_preset_insert_shape', { presetId: 'no-such-preset' });
      expect(envelope).toMatchObject({ ok: false, changed: false });
      expect(envelope.error?.code).toBe('not_found');
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('unknown preset tools are listed by tools/list', async () => {
    const session = await newSession();
    await withHarness(session, async (harness) => {
      const tools = await harness.listTools();
      expect(tools).toContain('vs_preset_list_shapes');
      expect(tools).toContain('vs_preset_insert_shape');
      expect(tools).toContain('vs_preset_list_animations');
    });
  });
});
