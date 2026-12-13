/**
 * Animation group parity + error tests (contract §6.3, spec 05).
 *
 * Animation ids are host-generated, so parity compares normalized documents
 * (ids renumbered by first appearance) after the same operation on both sides.
 *
 * Strict TypeScript. No `any`.
 */

import { describe, expect, it } from 'vitest';

import type { Animation } from '../../shared/model.js';
import { MemoryLibraryBackend } from '../../host/persistence/library-storage.js';
import { MemoryStateStore } from '../node-storage.js';
import { VectorStudioSession } from '../session.js';
import { expectSameDocument, withHarness } from '../test-harness.js';

const ROTATE: Animation = {
  id: 'anim_host',
  type: 'rotate',
  from: 0,
  to: 360,
  timing: { durationMs: 1500, delayMs: 0, repeat: 3, easing: 'ease-in-out' },
};

async function newSession(): Promise<VectorStudioSession> {
  return VectorStudioSession.create({
    persistence: new MemoryStateStore(),
    libraryBackend: new MemoryLibraryBackend(),
  });
}

/** One animated rect (the rotation is attached the way the UI attaches it). */
function seed(session: VectorStudioSession): string {
  const element = session.graph.addElement('rect');
  session.graph.restyleElement(element.id, { x: 10, y: 10, width: 100, height: 60 });
  const added = session.graph.addAnimation(element.id, structuredClone(ROTATE));
  if (!added) throw new Error('seed failed to attach the animation');
  session.persist();
  return element.id;
}

describe('animation tools — parity with the UI', () => {
  it('vs_animation_add produces the same document as graph.addAnimation', async () => {
    const uiSession = await newSession();
    const uiElement = uiSession.graph.addElement('rect');
    uiSession.graph.addAnimation(uiElement.id, {
      type: 'translate',
      from: { x: 0, y: 0 },
      to: { x: 40, y: 10 },
      timing: { durationMs: 800, delayMs: 100, repeat: 2, easing: 'linear' },
    });
    uiSession.persist();

    const mcpSession = await newSession();
    const mcpElement = mcpSession.graph.addElement('rect');
    mcpSession.persist();
    await withHarness(mcpSession, async (harness) => {
      const envelope = await harness.call<Animation>('vs_animation_add', {
        elementId: mcpElement.id,
        animation: {
          type: 'translate',
          from: { x: 0, y: 0 },
          to: { x: 40, y: 10 },
          timing: { durationMs: 800, delayMs: 100, repeat: 2, easing: 'linear' },
        },
      });
      expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
      expect(envelope.changed).toBe(true);
      expect(envelope.result?.type).toBe('translate');
      expect(envelope.result?.id).toMatch(/^anim_/);
    });

    expectSameDocument(uiSession.document, mcpSession.document);
  });

  it('vs_animation_update produces the same document as graph.updateAnimation', async () => {
    const uiSession = await newSession();
    const uiElement = seed(uiSession);
    const uiAnimation = uiSession.graph.getAnimations(uiElement)[0];
    uiSession.graph.updateAnimation(uiElement, uiAnimation.id, {
      timing: { ...uiAnimation.timing, durationMs: 2500, repeat: 5 },
    });
    uiSession.persist();

    const mcpSession = await newSession();
    const mcpElement = seed(mcpSession);
    const mcpAnimation = mcpSession.graph.getAnimations(mcpElement)[0];
    await withHarness(mcpSession, async (harness) => {
      const envelope = await harness.call<Animation>('vs_animation_update', {
        elementId: mcpElement,
        animationId: mcpAnimation.id,
        patch: { type: 'rotate', timing: { ...mcpAnimation.timing, durationMs: 2500, repeat: 5 } },
      });
      expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
      expect(envelope.changed).toBe(true);
      expect(envelope.result?.timing.durationMs).toBe(2500);
    });

    expectSameDocument(uiSession.document, mcpSession.document);
  });

  it('vs_animation_remove produces the same document as graph.removeAnimation', async () => {
    const uiSession = await newSession();
    const uiElement = seed(uiSession);
    uiSession.graph.removeAnimation(uiElement, uiSession.graph.getAnimations(uiElement)[0].id);
    uiSession.persist();

    const mcpSession = await newSession();
    const mcpElement = seed(mcpSession);
    await withHarness(mcpSession, async (harness) => {
      const animationId = mcpSession.graph.getAnimations(mcpElement)[0].id;
      const envelope = await harness.call('vs_animation_remove', {
        elementId: mcpElement,
        animationId,
      });
      expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
      expect(envelope.changed).toBe(true);
    });

    expectSameDocument(uiSession.document, mcpSession.document);
    expect(mcpSession.graph.getAnimations(mcpElement)).toHaveLength(0);
  });

  it('vs_animation_list mirrors graph.getAnimations', async () => {
    const session = await newSession();
    const elementId = seed(session);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call<{ animations: Animation[]; count: number }>(
        'vs_animation_list',
        { elementId },
      );
      expect(envelope).toMatchObject({ ok: true, changed: false });
      expect(envelope.result?.count).toBe(1);
      expect(envelope.result?.animations).toEqual(
        structuredClone(session.graph.getAnimations(elementId)),
      );
    });
  });

  it('vs_animation_apply_builtin_preset matches LibraryService (ONE undo entry)', async () => {
    const uiSession = await newSession();
    const uiElement = seed(uiSession);
    const uiUndoBefore = uiSession.graph.getHistory().undo;
    expect(uiSession.library.applyBuiltinAnimationPreset('vaiven', uiElement)).toBe(true);
    uiSession.persist();

    const mcpSession = await newSession();
    const mcpElement = seed(mcpSession);
    const mcpUndoBefore = mcpSession.graph.getHistory().undo;
    await withHarness(mcpSession, async (harness) => {
      const envelope = await harness.call<{ applied: number }>(
        'vs_animation_apply_builtin_preset',
        {
          presetId: 'vaiven',
          elementId: mcpElement,
        },
      );
      expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
      expect(envelope.changed).toBe(true);
      expect(envelope.result?.applied).toBeGreaterThan(0);
    });

    expectSameDocument(uiSession.document, mcpSession.document);
    expect(mcpSession.graph.getHistory().undo).toBe(mcpUndoBefore + 1);
    expect(uiSession.graph.getHistory().undo).toBe(uiUndoBefore + 1);
  });
});

describe('animation tools — error paths', () => {
  it('a schema-invalid timing is rejected by the SDK before the handler', async () => {
    const session = await newSession();
    const elementId = seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const response = await harness.client.callTool({
        name: 'vs_animation_add',
        arguments: {
          elementId,
          animation: {
            type: 'rotate',
            from: 0,
            to: 360,
            timing: { durationMs: 0, delayMs: 0, repeat: 1, easing: 'linear' },
          },
        },
      });
      expect(response.isError).toBe(true);
      const block = response.content[0];
      expect(block?.type === 'text' ? block.text : '').toContain('durationMs');
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('a semantically invalid patch is rejected by the host before any mutation', async () => {
    // Schema-valid on its own, but the MERGED animation is not: turning a
    // rotate animation into an opacity one with 0..360 keyframes.
    const session = await newSession();
    const elementId = seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_animation_update', {
        elementId,
        animationId: session.graph.getAnimations(elementId)[0].id,
        patch: { type: 'opacity', from: 0, to: 360 },
      });
      expect(envelope.ok, JSON.stringify(envelope)).toBe(false);
      expect(envelope.changed).toBe(false);
      expect(envelope.error?.code).toBe('invalid_input');
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('unknown element id is not_found', async () => {
    const session = await newSession();
    seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_animation_list', { elementId: 'el_nope' });
      expect(envelope).toMatchObject({ ok: false, changed: false });
      expect(envelope.error?.code).toBe('not_found');
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('unknown animation id is not_found on update and remove', async () => {
    const session = await newSession();
    const elementId = seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const update = await harness.call('vs_animation_update', {
        elementId,
        animationId: 'anim_nope',
        patch: { type: 'rotate', to: 90 },
      });
      expect(update).toMatchObject({ ok: false, changed: false });
      expect(update.error?.code).toBe('not_found');

      const remove = await harness.call('vs_animation_remove', {
        elementId,
        animationId: 'anim_nope',
      });
      expect(remove).toMatchObject({ ok: false, changed: false });
      expect(remove.error?.code).toBe('not_found');
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('an unknown preset id is not_found (contract §7)', async () => {
    const session = await newSession();
    const elementId = seed(session);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_animation_apply_builtin_preset', {
        presetId: 'no-such-preset',
        elementId,
      });
      expect(envelope).toMatchObject({ ok: false, changed: false });
      expect(envelope.error?.code).toBe('not_found');
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('a locked element rejects animation mutations with reason "locked"', async () => {
    const session = await newSession();
    const elementId = seed(session);
    session.graph.setElementLock(elementId, true);
    const before = JSON.stringify(session.document);

    await withHarness(session, async (harness) => {
      const envelope = await harness.call('vs_animation_add', {
        elementId,
        animation: {
          type: 'opacity',
          from: 1,
          to: 0,
          timing: { durationMs: 500, delayMs: 0, repeat: 1, easing: 'linear' },
        },
      });
      expect(envelope).toMatchObject({ ok: true, changed: false, reason: 'locked' });
    });
    expect(JSON.stringify(session.document)).toBe(before);
  });

  it('every animation tool is listed by tools/list', async () => {
    const session = await newSession();
    await withHarness(session, async (harness) => {
      const tools = await harness.listTools();
      for (const name of [
        'vs_animation_list',
        'vs_animation_add',
        'vs_animation_update',
        'vs_animation_remove',
        'vs_animation_apply_builtin_preset',
      ]) {
        expect(tools).toContain(name);
      }
    });
  });
});
