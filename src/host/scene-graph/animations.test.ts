/**
 * src/host/scene-graph/animations.test.ts — DocumentGraph animation CRUD
 * (Phase 3, model + graph only): add/update/remove, validation, history
 * (one entry per effective change), locked/missing targets, legacy documents
 * without an `animations` field, and the "properties are never touched"
 * invariant.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { DocumentGraph } from './graph.js';
import { createElement } from '../../shared/elements.js';
import { validateAnimation } from '../../shared/animation.js';
import type { Animation, AnimationDraft, AnimationTiming, Document } from '../../shared/model.js';

const TIMING: AnimationTiming = {
  durationMs: 500,
  delayMs: 100,
  repeat: 1,
  easing: 'ease-out',
};

function translateDraft(): AnimationDraft {
  return { type: 'translate', from: { x: 0, y: 0 }, to: { x: 40, y: 20 }, timing: { ...TIMING } };
}

function opacityDraft(): AnimationDraft {
  return { type: 'opacity', from: 0, to: 1, timing: { ...TIMING } };
}

function colorDraft(): AnimationDraft {
  return {
    type: 'color',
    property: 'fill',
    from: '#ff0000',
    to: '#0000ff',
    timing: { ...TIMING },
  };
}

function makeGraph(): DocumentGraph {
  const g = new DocumentGraph();
  g.createDocument();
  return g;
}

describe('DocumentGraph — getAnimations', () => {
  let g: DocumentGraph;
  beforeEach(() => {
    g = makeGraph();
  });

  it('returns [] for a missing element (never undefined, never throws)', () => {
    expect(g.getAnimations('nope')).toEqual([]);
  });

  it('returns [] for an element with no animations', () => {
    const el = g.addElement('rect');
    expect(g.getAnimations(el.id)).toEqual([]);
  });

  it('returns a defensive copy (mutating it does not affect the document)', () => {
    const el = g.addElement('rect');
    g.addAnimation(el.id, translateDraft());
    const list = g.getAnimations(el.id);
    list.pop();
    expect(g.getAnimations(el.id)).toHaveLength(1);
  });
});

describe('DocumentGraph — addAnimation', () => {
  let g: DocumentGraph;
  let id: string;
  beforeEach(() => {
    g = makeGraph();
    id = g.addElement('rect').id;
  });

  it('creates an animation with a unique id and lists it in getAnimations', () => {
    const a = g.addAnimation(id, translateDraft());
    const b = g.addAnimation(id, opacityDraft());
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(a!.id).not.toBe(b!.id);
    expect(a!.id.length).toBeGreaterThan(0);
    const list = g.getAnimations(id);
    expect(list).toHaveLength(2);
    expect(list.map((x) => x.id)).toContain(a!.id);
    expect(list.map((x) => x.id)).toContain(b!.id);
    // Values are preserved as given.
    const translate = list.find((x) => x.id === a!.id)!;
    expect(translate.type).toBe('translate');
    expect(translate).toMatchObject({
      from: { x: 0, y: 0 },
      to: { x: 40, y: 20 },
      timing: TIMING,
    });
  });

  it('a color draft keeps its `property` field', () => {
    const anim = g.addAnimation(id, colorDraft());
    expect(anim).not.toBeNull();
    expect(anim!.type).toBe('color');
    expect((anim as Extract<Animation, { type: 'color' }>).property).toBe('fill');
  });

  it('pushes exactly ONE history entry; undo removes it; redo restores it', () => {
    const before = g.getHistory().undo;
    const anim = g.addAnimation(id, translateDraft());
    expect(g.getHistory().undo).toBe(before + 1);
    expect(g.getAnimations(id)).toHaveLength(1);

    g.undo();
    expect(g.getAnimations(id)).toHaveLength(0);

    g.redo();
    expect(g.getAnimations(id)).toHaveLength(1);
    expect(g.getAnimations(id)[0].id).toBe(anim!.id);
  });

  it('rejects invalid drafts: null, NO history entry, animations unchanged', () => {
    const cases: Array<[string, AnimationDraft]> = [
      ['duration 0', { ...translateDraft(), timing: { ...TIMING, durationMs: 0 } }],
      ['delay -1', { ...translateDraft(), timing: { ...TIMING, delayMs: -1 } }],
      ['repeat 0', { ...translateDraft(), timing: { ...TIMING, repeat: 0 } }],
      ['opacity 2', { type: 'opacity', from: 0, to: 2, timing: { ...TIMING } }],
      [
        'unknown type',
        { type: 'fade', from: 0, to: 1, timing: { ...TIMING } } as unknown as AnimationDraft,
      ],
      [
        'empty color',
        { type: 'color', property: 'fill', from: '', to: '#000', timing: { ...TIMING } },
      ],
      ['bad easing', { ...translateDraft(), timing: { ...TIMING, easing: 'bounce' as 'linear' } }],
    ];

    for (const [label, draft] of cases) {
      const before = g.getHistory().undo;
      expect(g.addAnimation(id, draft), label).toBeNull();
      expect(g.getHistory().undo, label).toBe(before);
      expect(g.getAnimations(id), label).toHaveLength(0);
    }
  });

  it('returns null with NO history entry for a missing element', () => {
    const before = g.getHistory().undo;
    expect(g.addAnimation('missing-element', translateDraft())).toBeNull();
    expect(g.getHistory().undo).toBe(before);
  });

  it('returns null with NO history entry for a locked element', () => {
    g.setElementLock(id, true);
    const before = g.getHistory().undo;
    expect(g.addAnimation(id, translateDraft())).toBeNull();
    expect(g.getHistory().undo).toBe(before);
    expect(g.getAnimations(id)).toHaveLength(0);
  });
});

describe('DocumentGraph — updateAnimation', () => {
  let g: DocumentGraph;
  let id: string;
  let anim: Animation;
  beforeEach(() => {
    g = makeGraph();
    id = g.addElement('rect').id;
    anim = g.addAnimation(id, translateDraft())!;
  });

  it('changes values with exactly ONE history entry; undo restores old values', () => {
    const before = g.getHistory().undo;
    const updated = g.updateAnimation(id, anim.id, {
      to: { x: 100, y: 50 },
      timing: { ...TIMING, durationMs: 250, repeat: 'infinite' },
    });
    expect(g.getHistory().undo).toBe(before + 1);
    expect(updated).not.toBeNull();
    expect(updated!.id).toBe(anim.id);
    expect(updated!).toMatchObject({ to: { x: 100, y: 50 } });
    expect((updated as Extract<Animation, { type: 'translate' }>).timing.durationMs).toBe(250);

    g.undo();
    const restored = g.getAnimations(id).find((a) => a.id === anim.id)!;
    expect(restored).toMatchObject({ to: { x: 40, y: 20 } });
    expect((restored as Extract<Animation, { type: 'translate' }>).timing.durationMs).toBe(500);
  });

  it('a no-op update adds NO history entry and returns the existing animation', () => {
    const before = g.getHistory().undo;
    const existing = g.getAnimations(id)[0];
    const result = g.updateAnimation(id, anim.id, { from: { x: 0, y: 0 } });
    expect(result).not.toBeNull();
    expect(result!.id).toBe(existing.id);
    expect(g.getHistory().undo).toBe(before);
    expect(g.getAnimations(id)).toHaveLength(1);
  });

  it('rejects a patch whose merged result is invalid: null, unchanged, NO history entry', () => {
    const before = g.getHistory().undo;
    const result = g.updateAnimation(id, anim.id, {
      timing: { ...TIMING, durationMs: 0 },
    });
    expect(result).toBeNull();
    expect(g.getHistory().undo).toBe(before);
    const unchanged = g.getAnimations(id).find((a) => a.id === anim.id)!;
    expect((unchanged as Extract<Animation, { type: 'translate' }>).timing.durationMs).toBe(500);
  });

  it('unknown animation id → null, NO history entry', () => {
    const before = g.getHistory().undo;
    expect(g.updateAnimation(id, 'anim_missing', { from: { x: 9, y: 9 } })).toBeNull();
    expect(g.getHistory().undo).toBe(before);
  });

  it('missing element → null; locked element → null, NO history entry', () => {
    const before = g.getHistory().undo;
    expect(g.updateAnimation('missing-element', anim.id, { from: { x: 9, y: 9 } })).toBeNull();
    expect(g.getHistory().undo).toBe(before);

    g.setElementLock(id, true);
    const afterLock = g.getHistory().undo;
    expect(g.updateAnimation(id, anim.id, { from: { x: 9, y: 9 } })).toBeNull();
    expect(g.getHistory().undo).toBe(afterLock);
    expect(g.getAnimations(id)[0]).toMatchObject({ from: { x: 0, y: 0 } });
  });
});

describe('DocumentGraph — removeAnimation', () => {
  let g: DocumentGraph;
  let id: string;
  let anim: Animation;
  beforeEach(() => {
    g = makeGraph();
    id = g.addElement('rect').id;
    anim = g.addAnimation(id, translateDraft())!;
    g.addAnimation(id, opacityDraft());
  });

  it('returns true with exactly ONE history entry; undo restores the animation', () => {
    const before = g.getHistory().undo;
    expect(g.removeAnimation(id, anim.id)).toBe(true);
    expect(g.getHistory().undo).toBe(before + 1);
    expect(g.getAnimations(id)).toHaveLength(1);
    expect(g.getAnimations(id).map((a) => a.id)).not.toContain(anim.id);

    g.undo();
    expect(g.getAnimations(id)).toHaveLength(2);
    expect(g.getAnimations(id).map((a) => a.id)).toContain(anim.id);
  });

  it('unknown animation id → false, NO history entry', () => {
    const before = g.getHistory().undo;
    expect(g.removeAnimation(id, 'anim_missing')).toBe(false);
    expect(g.getHistory().undo).toBe(before);
    expect(g.getAnimations(id)).toHaveLength(2);
  });

  it('missing element → false, NO history entry', () => {
    const before = g.getHistory().undo;
    expect(g.removeAnimation('missing-element', anim.id)).toBe(false);
    expect(g.getHistory().undo).toBe(before);
  });

  it('locked element → false, NO history entry', () => {
    g.setElementLock(id, true);
    const before = g.getHistory().undo;
    expect(g.removeAnimation(id, anim.id)).toBe(false);
    expect(g.getHistory().undo).toBe(before);
    expect(g.getAnimations(id)).toHaveLength(2);
  });

  it('removing the last animation leaves getAnimations at []', () => {
    g.removeAnimation(id, anim.id);
    g.removeAnimation(id, g.getAnimations(id)[0].id);
    expect(g.getAnimations(id)).toEqual([]);
  });
});

describe('DocumentGraph — legacy documents (no animations field)', () => {
  function legacyDocument(): Document {
    const now = Date.now();
    return {
      id: 'doc_legacy',
      width: 800,
      height: 600,
      elements: [createElement('rect', 'legacy-rect')],
      referenceImages: [],
      metadata: { title: 'Legacy', created: now, modified: now },
    };
  }

  it('a pre-Phase-3 element has no animations field and getAnimations returns []', () => {
    const g = new DocumentGraph(legacyDocument());
    expect('animations' in g.getElement('legacy-rect')!).toBe(false);
    expect(g.getAnimations('legacy-rect')).toEqual([]);
  });

  it('add works on a legacy document and it round-trips through JSON (localStorage shape)', () => {
    const g = new DocumentGraph(legacyDocument());
    const anim = g.addAnimation('legacy-rect', translateDraft());
    expect(anim).not.toBeNull();
    expect(g.getAnimations('legacy-rect')).toHaveLength(1);

    const restored = JSON.parse(JSON.stringify(g.getDocument())) as Document;
    expect(restored.elements[0].animations).toHaveLength(1);
    const g2 = new DocumentGraph(restored);
    expect(g2.getAnimations('legacy-rect')).toHaveLength(1);
    expect(g2.getAnimations('legacy-rect')[0].id).toBe(anim!.id);
  });
});

describe('DocumentGraph — animations never touch element.properties', () => {
  it('properties are byte-identical before/after add, update, and remove', () => {
    const g = makeGraph();
    const id = g.addElement('rect').id;
    const before = JSON.stringify(g.getElement(id)!.properties);

    const anim = g.addAnimation(id, translateDraft())!;
    expect(JSON.stringify(g.getElement(id)!.properties)).toBe(before);

    g.updateAnimation(id, anim.id, { to: { x: 10, y: 10 } });
    expect(JSON.stringify(g.getElement(id)!.properties)).toBe(before);

    g.removeAnimation(id, anim.id);
    expect(JSON.stringify(g.getElement(id)!.properties)).toBe(before);
  });

  it('failed operations also leave properties untouched', () => {
    const g = makeGraph();
    const id = g.addElement('rect').id;
    const before = JSON.stringify(g.getElement(id)!.properties);

    g.addAnimation(id, { ...translateDraft(), timing: { ...TIMING, durationMs: 0 } });
    g.addAnimation('missing-element', translateDraft());
    g.updateAnimation(id, 'anim_missing', { from: { x: 1, y: 1 } });
    g.removeAnimation(id, 'anim_missing');

    expect(JSON.stringify(g.getElement(id)!.properties)).toBe(before);
  });
});

describe('validateAnimation', () => {
  it('returns [] for every valid animation type', () => {
    const drafts: AnimationDraft[] = [
      { type: 'translate', from: { x: 0, y: 0 }, to: { x: 10, y: 10 }, timing: { ...TIMING } },
      {
        type: 'scale',
        from: { x: 1, y: 1 },
        to: { x: 2, y: 2 },
        timing: { ...TIMING, repeat: 'infinite' },
      },
      { type: 'rotate', from: 0, to: 360, timing: { ...TIMING } },
      { type: 'opacity', from: 0, to: 1, timing: { ...TIMING, delayMs: 0 } },
      { type: 'color', property: 'stroke', from: '#000', to: 'none', timing: { ...TIMING } },
    ];
    for (const draft of drafts) {
      expect(validateAnimation(draft)).toEqual([]);
    }
  });

  it('reports Spanish errors for invalid drafts', () => {
    expect(
      validateAnimation({ ...translateDraft(), timing: { ...TIMING, durationMs: 0 } }),
    ).not.toEqual([]);
    expect(
      validateAnimation({ ...translateDraft(), timing: { ...TIMING, delayMs: -5 } }),
    ).not.toEqual([]);
    expect(
      validateAnimation({ ...translateDraft(), timing: { ...TIMING, repeat: 0 } }),
    ).not.toEqual([]);
    expect(
      validateAnimation({ ...translateDraft(), timing: { ...TIMING, repeat: 1.5 } }),
    ).not.toEqual([]);
    expect(
      validateAnimation({ type: 'opacity', from: 0, to: 1.5, timing: { ...TIMING } }),
    ).not.toEqual([]);
    expect(
      validateAnimation({ type: 'rotate', from: Number.NaN, to: 0, timing: { ...TIMING } }),
    ).not.toEqual([]);
    expect(
      validateAnimation({
        type: 'color',
        property: 'fill',
        from: ' ',
        to: '#000',
        timing: { ...TIMING },
      }),
    ).not.toEqual([]);
    expect(
      validateAnimation({
        type: 'nope',
        from: 0,
        to: 1,
        timing: { ...TIMING },
      } as unknown as AnimationDraft),
    ).toEqual(['Tipo de animación no válido']);
  });

  it('treats a missing/false alternate as the default (backward compatible)', () => {
    expect(validateAnimation({ ...translateDraft(), timing: { ...TIMING } })).toEqual([]);
    expect(
      validateAnimation({ ...translateDraft(), timing: { ...TIMING, alternate: false } }),
    ).toEqual([]);
  });

  it('accepts alternate: true (vaivén)', () => {
    expect(
      validateAnimation({ ...translateDraft(), timing: { ...TIMING, alternate: true } }),
    ).toEqual([]);
  });

  it('rejects a non-boolean alternate', () => {
    expect(
      validateAnimation({
        ...translateDraft(),
        timing: { ...TIMING, alternate: 'true' },
      } as unknown as AnimationDraft),
    ).not.toEqual([]);
    expect(
      validateAnimation({
        ...translateDraft(),
        timing: { ...TIMING, alternate: 1 },
      } as unknown as AnimationDraft),
    ).not.toEqual([]);
    expect(
      validateAnimation({
        ...translateDraft(),
        timing: { ...TIMING, alternate: null },
      } as unknown as AnimationDraft),
    ).not.toEqual([]);
  });

  /* Rotation pivot (center) — plan/animation-improvements.md T-B1        */

  it('treats a missing rotate pivot as the default (bbox center, backward compatible)', () => {
    expect(validateAnimation({ type: 'rotate', from: 0, to: 90, timing: { ...TIMING } })).toEqual(
      [],
    );
  });

  it('accepts a rotate pivot with finite x/y', () => {
    expect(
      validateAnimation({
        type: 'rotate',
        from: 0,
        to: 90,
        center: { x: 50, y: 50 },
        timing: { ...TIMING },
      }),
    ).toEqual([]);
  });

  it('rejects a rotate pivot with non-finite or missing coordinates', () => {
    expect(
      validateAnimation({
        type: 'rotate',
        from: 0,
        to: 90,
        center: { x: Number.NaN, y: 0 },
        timing: { ...TIMING },
      }),
    ).not.toEqual([]);
    expect(
      validateAnimation({
        type: 'rotate',
        from: 0,
        to: 90,
        center: { x: 0 },
        timing: { ...TIMING },
      } as unknown as AnimationDraft),
    ).not.toEqual([]);
    expect(
      validateAnimation({
        type: 'rotate',
        from: 0,
        to: 90,
        center: null,
        timing: { ...TIMING },
      } as unknown as AnimationDraft),
    ).not.toEqual([]);
  });
});
