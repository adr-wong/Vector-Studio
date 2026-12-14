/**
 * src/host/library/library-service.test.ts — LibraryService unit tests (spec 04).
 *
 * Covers the spec-04 function table through the service layer: save/open/
 * insert for documents, the ticket-025 document overwrite, the save-as-shape
 * round-trip (geometry and styling preserved, ids freshened only on insert),
 * animation-preset save/apply as ONE undo entry, built-in shape presets,
 * built-in animation presets (T-B2), store passthroughs (export/import,
 * subscribe), and the pure thumbnail helpers.
 */

import { describe, it, expect } from 'vitest';
import {
  LibraryService,
  animationPresetThumbnail,
  documentThumbnail,
  shapeThumbnail,
  toSvgDataUrl,
} from './library-service.js';
import { LibraryStore } from '../persistence/library-store.js';
import { MemoryLibraryBackend } from '../persistence/library-storage.js';
import { DocumentGraph } from '../scene-graph/graph.js';
import { Selection } from '../scene-graph/selection.js';
import { SHAPE_PRESETS } from '../../shared/shape-presets.js';
import { ANIMATION_PRESETS } from '../../shared/animation-presets.js';
import type {
  LibraryAnimationPresetItem,
  LibraryDocumentItem,
  LibraryItem,
  LibraryShapeItem,
} from '../../shared/library.js';
import type {
  Animation,
  AnimationDraft,
  AnimationTiming,
  Document,
  Element,
} from '../../shared/model.js';

/* ------------------------------------------------------------------ */
/* Fixtures and helpers                                                */
/* ------------------------------------------------------------------ */

interface Fixture {
  service: LibraryService;
  store: LibraryStore;
  graph: DocumentGraph;
  selection: Selection;
}

/** Fresh store (memory backend, initialized) + blank graph + selection. */
async function createFixture(): Promise<Fixture> {
  const store = new LibraryStore(new MemoryLibraryBackend());
  await store.init();
  const graph = new DocumentGraph();
  const selection = new Selection();
  return {
    service: new LibraryService(store, graph, selection),
    store,
    graph,
    selection,
  };
}

function expectDocumentItem(item: LibraryItem): LibraryDocumentItem {
  if (item.kind !== 'document') {
    throw new Error(`expected a document item, got ${item.kind}`);
  }
  return item;
}

function expectShapeItem(item: LibraryItem | null): LibraryShapeItem {
  if (item === null) throw new Error('expected a shape item, got null');
  if (item.kind !== 'shape') {
    throw new Error(`expected a shape item, got ${item.kind}`);
  }
  return item;
}

function expectPresetItem(item: LibraryItem | null): LibraryAnimationPresetItem {
  if (item === null) throw new Error('expected an animation-preset item, got null');
  if (item.kind !== 'animation-preset') {
    throw new Error(`expected an animation-preset item, got ${item.kind}`);
  }
  return item;
}

function mustGetElement(graph: DocumentGraph, id: string): Element {
  const element = graph.getElement(id);
  if (element === undefined) throw new Error(`element ${id} not found`);
  return element;
}

/** Element minus the volatile per-insert fields (id, zIndex). */
function stripVolatile(element: Element): Record<string, unknown> {
  const { id: _id, zIndex: _zIndex, ...rest } = element;
  return rest;
}

/** Fields the spec requires a preset apply to preserve. */
function animationFacts(animation: Animation): {
  type: Animation['type'];
  timing: AnimationTiming;
  from: Animation['from'];
  to: Animation['to'];
} {
  return {
    type: animation.type,
    timing: animation.timing,
    from: animation.from,
    to: animation.to,
  };
}

const TIMING: AnimationTiming = {
  durationMs: 600,
  delayMs: 0,
  repeat: 2,
  easing: 'ease-in-out',
};

const rotateDraft: AnimationDraft = {
  type: 'rotate',
  from: 0,
  to: 360,
  timing: { ...TIMING },
};

const opacityDraft: AnimationDraft = {
  type: 'opacity',
  from: 0.2,
  to: 1,
  timing: { ...TIMING },
};

/** Decode the payload of an `svg+xml` data URL back to markup. */
function decodeDataUrl(url: string): string {
  return decodeURIComponent(url.slice(url.indexOf(',') + 1));
}

/* ------------------------------------------------------------------ */
/* saveCurrentDocument                                                 */
/* ------------------------------------------------------------------ */

describe('LibraryService — saveCurrentDocument', () => {
  it('adds a document item named after the title with a data-URL thumbnail and fires change', async () => {
    const { service, store, graph } = await createFixture();
    graph.createDocument({ title: 'Poster' });
    graph.addElement('rect');
    graph.addElement('ellipse');

    let changes = 0;
    const unsubscribe = service.subscribe(() => {
      changes += 1;
    });

    const before = store.count();
    const item = await service.saveCurrentDocument();

    expect(item.kind).toBe('document');
    expect(item.name).toBe('Poster');
    expect(item.thumbnail.startsWith('data:image/svg+xml')).toBe(true);
    expect(JSON.stringify(item.content)).toBe(JSON.stringify(graph.getDocument()));
    expect(store.count()).toBe(before + 1);
    expect(changes).toBe(1);
    unsubscribe();
  });

  it('honors a custom name (trimmed by the store)', async () => {
    const { service } = await createFixture();
    const item = await service.saveCurrentDocument('  Custom Name  ');
    expect(item.name).toBe('Custom Name');
  });

  it('stores a deep clone so later graph edits never touch the saved item', async () => {
    const { service, store, graph } = await createFixture();
    graph.createDocument({ title: 'Snapshot' });
    graph.addElement('rect');

    const item = await service.saveCurrentDocument();
    const savedJson = JSON.stringify(item.content);
    expect(store.count()).toBe(1);

    graph.addElement('ellipse');
    expect(graph.getDocument().elements).toHaveLength(2);
    expect(JSON.stringify(item.content)).toBe(savedJson);
  });
});

/* ------------------------------------------------------------------ */
/* updateCurrentDocument (ticket 025)                                  */
/* ------------------------------------------------------------------ */

describe('LibraryService — updateCurrentDocument', () => {
  it('overwrites a saved document with the current working document, keeping id/name and regenerating the thumbnail', async () => {
    const { service, store, graph } = await createFixture();
    graph.createDocument({ title: 'Poster' });
    graph.addElement('rect');
    const saved = await service.saveCurrentDocument();
    const originalJson = JSON.stringify(store.get(saved.id)?.content);

    // Edit the working document, then overwrite the saved item with it.
    graph.addElement('ellipse');
    const updated = await service.updateCurrentDocument(saved.id);

    expect(updated).not.toBeNull();
    expect(updated!.id).toBe(saved.id);
    expect(updated!.name).toBe('Poster');
    expect(updated!.kind).toBe('document');
    expect(updated!.thumbnail.startsWith('data:image/svg+xml')).toBe(true);
    expect(JSON.stringify(updated!.content)).toBe(JSON.stringify(graph.getDocument()));

    // The stored item now carries the edited document (2 elements), the old
    // snapshot is gone, and no duplicate item was created.
    const stored = store.get(saved.id);
    if (stored?.kind !== 'document') throw new Error('expected a document item');
    expect(stored.content.elements).toHaveLength(2);
    expect(JSON.stringify(stored.content)).not.toBe(originalJson);
    expect(store.count()).toBe(1);
  });

  it('stores a deep clone so later graph edits never touch the updated item', async () => {
    const { service, store, graph } = await createFixture();
    graph.createDocument({ title: 'Snapshot' });
    graph.addElement('rect');
    const saved = await service.saveCurrentDocument();

    const updated = await service.updateCurrentDocument(saved.id);
    if (updated === null) throw new Error('expected an updated item');
    const updatedJson = JSON.stringify(updated.content);

    graph.addElement('ellipse');
    expect(JSON.stringify(store.get(saved.id)?.content)).toBe(updatedJson);
  });

  it('returns null for unknown ids and non-document items', async () => {
    const { service, store, graph } = await createFixture();
    graph.createDocument({ title: 'Poster' });
    const shapeItem = await store.add({
      kind: 'shape',
      name: 'Shape',
      content: { width: 10, height: 10, elements: [] },
      thumbnail: 'data:image/svg+xml,x',
    });

    expect(await service.updateCurrentDocument('lib_missing')).toBeNull();
    expect(await service.updateCurrentDocument(shapeItem.id)).toBeNull();
    expect(store.get(shapeItem.id)?.name).toBe('Shape');
  });
});

/* ------------------------------------------------------------------ */
/* openItem                                                            */
/* ------------------------------------------------------------------ */

describe('LibraryService — openItem', () => {
  it('loads a saved document into a fresh graph, clearing selection and undo history', async () => {
    const { service, store, graph, selection } = await createFixture();
    graph.createDocument({ title: 'Alpha' });
    graph.addElement('rect');
    graph.addElement('ellipse');
    const saved = await service.saveCurrentDocument();
    const savedJson = JSON.stringify(saved.content);

    // A second graph "B" with its own history and a stale selection.
    const graphB = new DocumentGraph();
    graphB.createDocument({ title: 'Beta' }); // pushes one undo entry
    const selectionB = new Selection();
    selectionB.select('stale-id');
    const serviceB = new LibraryService(store, graphB, selectionB);

    expect(serviceB.openItem(saved.id)).toBe(true);
    expect(JSON.stringify(graphB.getDocument())).toBe(savedJson); // ids preserved
    expect(selectionB.isEmpty).toBe(true);
    expect(graphB.getHistory().undo).toBe(0); // history cleared, as documented

    // Unknown ids and non-document items are refused (graph/selection untouched).
    expect(serviceB.openItem('lib_missing')).toBe(false);
    const shapeItem = await store.add({
      kind: 'shape',
      name: 'Shape',
      content: { width: 10, height: 10, elements: [] },
      thumbnail: 'data:image/svg+xml,x',
    });
    expect(serviceB.openItem(shapeItem.id)).toBe(false);
    expect(JSON.stringify(graphB.getDocument())).toBe(savedJson);
    expect(selectionB.isEmpty).toBe(true);
    expect(selection.isEmpty).toBe(true); // the other service's selection is untouched
  });

  it('keeps the stored item intact: editing the opened document never reaches the store', async () => {
    const { service, store, graph } = await createFixture();
    graph.createDocument({ title: 'Editable' });
    graph.addElement('rect');
    const saved = await service.saveCurrentDocument();
    const storedSnapshot = JSON.stringify(store.get(saved.id)?.content);

    expect(service.openItem(saved.id)).toBe(true);

    // Mutate the freshly opened document (the store hands back the SAME
    // content object `openItem` cloned from, so this proves the clone).
    const first = graph.getDocument().elements[0];
    graph.addElement('ellipse');
    graph.restyleElement(first.id, { fill: '#ff0000', x: 42 });

    expect(JSON.stringify(graph.getDocument())).not.toBe(storedSnapshot);
    expect(JSON.stringify(store.get(saved.id)?.content)).toBe(storedSnapshot);
    expect(JSON.stringify(saved.content)).toBe(storedSnapshot);
  });
});

/* ------------------------------------------------------------------ */
/* insertItem                                                          */
/* ------------------------------------------------------------------ */

describe('LibraryService — insertItem', () => {
  it('inserts a saved document into a target document as ONE undo step with fresh ids', async () => {
    const { service, store, graph } = await createFixture();
    graph.createDocument({ title: 'Source' });
    graph.addElement('rect');
    graph.addElement('ellipse');
    const saved = await service.saveCurrentDocument();
    const savedIds = expectDocumentItem(saved).content.elements.map((el) => el.id);
    const savedJson = JSON.stringify(saved.content);

    // Target document: 1 element, its own history.
    const target = new DocumentGraph();
    const targetService = new LibraryService(store, target, new Selection());
    target.createDocument({ title: 'Target' });
    target.addElement('rect');
    expect(target.getDocument().elements).toHaveLength(1);
    const historyBefore = target.getHistory().undo;

    const ids = targetService.insertItem(saved.id);

    expect(ids).toHaveLength(2);
    expect(target.getDocument().elements).toHaveLength(3);
    for (const id of ids) expect(savedIds).not.toContain(id);
    expect(JSON.stringify(targetService.get(saved.id)?.content)).toBe(savedJson);
    expect(target.getHistory().undo).toBe(historyBefore + 1); // single history entry
    target.undo();
    expect(target.getDocument().elements).toHaveLength(1); // pre-insert state
  });

  it('round-trips a selection through saveSelectionAsShape into insertItem', async () => {
    const { service, store, graph, selection } = await createFixture();
    graph.createDocument({ title: 'Round Trip' });
    const rect = graph.addElement('rect');
    graph.restyleElement(rect.id, {
      x: 10,
      y: 20,
      width: 60,
      height: 40,
      fill: '#ff0000',
      stroke: '#003366',
      'stroke-width': 3,
    });
    const ellipse = graph.addElement('ellipse');
    graph.restyleElement(ellipse.id, {
      cx: 120,
      cy: 90,
      rx: 30,
      ry: 20,
      fill: '#00cc66',
      stroke: '#111111',
      'stroke-width': 4,
    });
    const originalRect = mustGetElement(graph, rect.id);
    const originalEllipse = mustGetElement(graph, ellipse.id);
    selection.set([rect.id, ellipse.id]);
    const historyBeforeSave = graph.getHistory().undo;

    const item = expectShapeItem(await service.saveSelectionAsShape(' duo '));
    expect(item.name).toBe('duo'); // trimmed by the store
    expect(item.content.elements).toHaveLength(2);
    // Saving only READS the graph (clone + store write) → no undo entry.
    expect(graph.getHistory().undo).toBe(historyBeforeSave);

    // Insert into a brand-new blank document.
    const target = new DocumentGraph();
    const targetService = new LibraryService(store, target, new Selection());
    const historyBeforeInsert = target.getHistory().undo;
    const ids = targetService.insertItem(item.id);

    expect(ids).toHaveLength(2);
    expect(target.getHistory().undo).toBe(historyBeforeInsert + 1); // ONE undo entry
    expect(target.getDocument().elements).toHaveLength(2);
    const insertedRect = mustGetElement(target, ids[0]);
    const insertedEllipse = mustGetElement(target, ids[1]);
    // Full elements deep-equal the originals apart from id/zIndex.
    expect(stripVolatile(insertedRect)).toEqual(stripVolatile(originalRect));
    expect(stripVolatile(insertedEllipse)).toEqual(stripVolatile(originalEllipse));
    // Absolute coordinates preserved — the original geometry reproduces.
    expect(insertedRect.properties).toMatchObject({
      x: 10,
      y: 20,
      width: 60,
      height: 40,
      fill: '#ff0000',
      stroke: '#003366',
      'stroke-width': 3,
    });
    expect(insertedEllipse.properties).toMatchObject({
      cx: 120,
      cy: 90,
      rx: 30,
      ry: 20,
      fill: '#00cc66',
      stroke: '#111111',
      'stroke-width': 4,
    });

    // ONE undo reverts the whole insert (back to the blank target document).
    target.undo();
    expect(target.getDocument().elements).toHaveLength(0);
    expect(target.getHistory().undo).toBe(historyBeforeInsert);
  });

  it('inserts nothing for animation presets and unknown ids', async () => {
    const { service, graph, selection } = await createFixture();
    graph.createDocument({ title: 'Insert Guards' });
    const element = graph.addElement('rect');
    graph.addAnimation(element.id, rotateDraft);
    selection.select(element.id);
    const preset = expectPresetItem(await service.saveAnimationPreset('Spin'));

    expect(service.insertItem(preset.id)).toEqual([]);
    expect(service.insertItem('lib_missing')).toEqual([]);
    expect(graph.getDocument().elements).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ */
/* saveSelectionAsShape                                                */
/* ------------------------------------------------------------------ */

describe('LibraryService — saveSelectionAsShape', () => {
  it('returns null on an empty selection', async () => {
    const { service } = await createFixture();
    expect(await service.saveSelectionAsShape('Empty')).toBeNull();
  });

  it('trims the name, brings a selected group’s children, and preserves ids and z-order', async () => {
    const { service, graph, selection } = await createFixture();
    graph.createDocument({ title: 'Grouped' });
    const rect = graph.addElement('rect');
    const ellipse = graph.addElement('ellipse');
    const groupId = graph.groupElements([rect.id, ellipse.id]);
    if (groupId === undefined) throw new Error('grouping failed');
    selection.select(groupId); // ONLY the group is selected

    const item = expectShapeItem(await service.saveSelectionAsShape('  Duo Group  '));
    expect(item.name).toBe('Duo Group');
    expect(item.content.elements).toHaveLength(3);
    // Original ids kept, ordered by the source document's zIndex (z-order preserved).
    expect(item.content.elements.map((element) => element.id)).toEqual([
      rect.id,
      ellipse.id,
      groupId,
    ]);
    const savedChild = item.content.elements.find((element) => element.id === rect.id);
    if (savedChild === undefined) throw new Error('child missing from shape content');
    // parentId still points at the group's ORIGINAL id — never remapped.
    expect(savedChild.parentId).toBe(groupId);
  });

  it('stores the UNION bounds of N elements and pushes no undo entry (phase 4.6 C1)', async () => {
    const { service, graph, selection } = await createFixture();
    graph.createDocument({ title: 'Multi' });
    const rect = graph.addElement('rect');
    graph.restyleElement(rect.id, { x: 10, y: 20, width: 60, height: 40 }); // (10,20)-(70,60)
    const ellipse = graph.addElement('ellipse');
    graph.restyleElement(ellipse.id, { cx: 120, cy: 90, rx: 30, ry: 20 }); // (90,70)-(150,110)
    const line = graph.addElement('line');
    graph.restyleElement(line.id, { x1: 0, y1: 200, x2: 40, y2: 150 }); // (0,150)-(40,200)
    selection.set([rect.id, ellipse.id, line.id]);
    const historyBefore = graph.getHistory().undo;

    const item = expectShapeItem(await service.saveSelectionAsShape('Triple'));

    // Union of the three boxes: (0,20)-(150,200) → 150×180.
    // (The first element alone would give 60×40 — the union must span all N.)
    expect(item.content.elements).toHaveLength(3);
    expect(item.content.width).toBe(150);
    expect(item.content.height).toBe(180);
    // Saving only READS the graph (clone + store write) → no undo entry.
    expect(graph.getHistory().undo).toBe(historyBefore);
  });
});

/* ------------------------------------------------------------------ */
/* saveAnimationPreset                                                 */
/* ------------------------------------------------------------------ */

describe('LibraryService — saveAnimationPreset', () => {
  it('saves the target element’s animations as a preset item', async () => {
    const { service, graph, selection } = await createFixture();
    graph.createDocument({ title: 'Anim' });
    const element = graph.addElement('rect');
    graph.addAnimation(element.id, rotateDraft);
    graph.addAnimation(element.id, opacityDraft);
    selection.select(element.id);

    const item = expectPresetItem(await service.saveAnimationPreset('Spin Fade'));

    expect(item.name).toBe('Spin Fade');
    expect(item.content.animations).toEqual(graph.getAnimations(element.id));
    expect(item.thumbnail.startsWith('data:image/svg+xml')).toBe(true);
  });

  it('returns null with nothing selected, a missing element, or no animations', async () => {
    const { service, graph, selection } = await createFixture();
    graph.createDocument({ title: 'No Anim' });

    expect(await service.saveAnimationPreset('Nothing')).toBeNull();
    expect(await service.saveAnimationPreset('Ghost', 'el_missing')).toBeNull();

    const element = graph.addElement('rect'); // no animations attached
    selection.select(element.id);
    expect(await service.saveAnimationPreset('Still Nothing')).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* applyAnimationPreset                                                */
/* ------------------------------------------------------------------ */

describe('LibraryService — applyAnimationPreset', () => {
  it('applies every preset animation to the target as ONE undo entry with fresh ids', async () => {
    const { service, graph, selection } = await createFixture();
    graph.createDocument({ title: 'Apply' });
    const source = graph.addElement('rect');
    graph.addAnimation(source.id, rotateDraft);
    graph.addAnimation(source.id, opacityDraft);
    selection.select(source.id);
    const preset = expectPresetItem(await service.saveAnimationPreset('Spin Fade'));

    const target = graph.addElement('ellipse');
    const historyBefore = graph.getHistory().undo;

    expect(service.applyAnimationPreset(preset.id, target.id)).toBe(true);
    const applied = graph.getAnimations(target.id);
    expect(applied).toHaveLength(2);
    expect(graph.getHistory().undo).toBe(historyBefore + 1); // +1, not +2

    const presetIds = preset.content.animations.map((animation) => animation.id);
    for (const animation of applied) expect(presetIds).not.toContain(animation.id);
    expect(applied.map(animationFacts)).toEqual(preset.content.animations.map(animationFacts));

    graph.undo(); // ONE undo removes both
    expect(graph.getAnimations(target.id)).toHaveLength(0);
  });

  it('returns false for unknown ids, non-preset items, and missing targets', async () => {
    const { service, graph, selection } = await createFixture();
    graph.createDocument({ title: 'Failures' });
    const source = graph.addElement('rect');
    graph.addAnimation(source.id, rotateDraft);
    selection.select(source.id);
    const preset = expectPresetItem(await service.saveAnimationPreset('Spin'));
    const docItem = await service.saveCurrentDocument('Doc');
    const target = graph.addElement('ellipse');

    expect(service.applyAnimationPreset('lib_missing', target.id)).toBe(false);
    expect(service.applyAnimationPreset(docItem.id, target.id)).toBe(false);
    expect(service.applyAnimationPreset(preset.id, 'el_missing')).toBe(false);
    selection.clear();
    expect(service.applyAnimationPreset(preset.id)).toBe(false); // nothing selected
    expect(graph.getAnimations(target.id)).toHaveLength(0);
  });

  it('appends to a target that already keeps its own animation (non-destructive)', async () => {
    const { service, graph, selection } = await createFixture();
    graph.createDocument({ title: 'Append' });
    const source = graph.addElement('rect');
    graph.addAnimation(source.id, rotateDraft);
    graph.addAnimation(source.id, opacityDraft);
    selection.select(source.id);
    const preset = expectPresetItem(await service.saveAnimationPreset('Spin Fade'));

    const target = graph.addElement('ellipse');
    graph.addAnimation(target.id, rotateDraft); // target's own animation
    selection.select(target.id);

    expect(service.applyAnimationPreset(preset.id)).toBe(true); // via selection.primary
    expect(graph.getAnimations(target.id)).toHaveLength(3); // 1 own + 2 preset
  });

  it('applies deep-cloned animations: store preset and document never share references', async () => {
    const { service, store, graph, selection } = await createFixture();
    graph.createDocument({ title: 'Aliasing' });
    const source = graph.addElement('rect');
    graph.addAnimation(source.id, rotateDraft);
    selection.select(source.id);
    const preset = expectPresetItem(await service.saveAnimationPreset('Spin'));
    const target = graph.addElement('ellipse');
    expect(service.applyAnimationPreset(preset.id, target.id)).toBe(true);

    // Mutating the STORED preset's timing must not reach the document…
    const stored = store.get(preset.id);
    if (stored?.kind !== 'animation-preset') throw new Error('expected preset item');
    stored.content.animations[0].timing.durationMs = 9999;
    expect(graph.getAnimations(target.id)[0].timing.durationMs).toBe(600);

    // …and mutating the document must not reach the stored preset.
    const applied = graph.getAnimations(target.id)[0];
    applied.timing.durationMs = 1111;
    expect(stored.content.animations[0].timing.durationMs).toBe(9999);
    expect(stored.content.animations[0].timing.durationMs).not.toBe(
      graph.getAnimations(target.id)[0].timing.durationMs,
    );
  });
});

/* ------------------------------------------------------------------ */
/* insertShapePreset                                                   */
/* ------------------------------------------------------------------ */

describe('LibraryService — insertShapePreset', () => {
  it('inserts the first built-in preset parsed from its SVG', async () => {
    const { service, graph } = await createFixture();
    const first = SHAPE_PRESETS[0];

    const ids = service.insertShapePreset(first.id);

    expect(ids.length).toBeGreaterThanOrEqual(1);
    const elements = graph.getDocument().elements;
    expect(elements).toHaveLength(ids.length);
    // The first preset (Five-Point Star) serializes as a <polygon>.
    expect(elements.some((element) => element.type === 'polygon')).toBe(true);
    expect(elements[0].properties.fill).toBe('#2563eb');
  });

  it('inserts a path-based preset as a path element and rejects unknown ids', async () => {
    const { service, graph } = await createFixture();

    service.insertShapePreset('four-point-star');

    const path = graph.getDocument().elements.find((element) => element.type === 'path');
    if (path === undefined) throw new Error('expected a parsed path element');
    expect(path.properties.d).toContain('M 60 14');
    expect(path.properties.fill).toBe('#f59e0b');
    expect(service.insertShapePreset('no-such-preset')).toEqual([]);
  });

  /* D2 (ticket 050): path templates insert as ONE selected path element    */
  /* with the exact `d` of their grid thumbnail and ONE undo entry.         */

  it('inserts a path template as ONE selected path with the exact d and one undo', async () => {
    const { service, graph, selection } = await createFixture();
    const preset = SHAPE_PRESETS.find((entry) => entry.id === 'path-rounded-rect');
    if (preset === undefined) throw new Error('expected the rounded-rect path template');
    // The expected `d` comes from the SAME markup the grid thumbnail shows.
    const doc = new DOMParser().parseFromString(preset.svg, 'image/svg+xml');
    const expectedD = doc.documentElement.querySelector('path')?.getAttribute('d');
    if (expectedD === null || expectedD === undefined) throw new Error('template has no <path d>');
    const historyBefore = graph.getHistory().undo;

    const ids = service.insertShapePreset('path-rounded-rect');

    expect(ids).toHaveLength(1);
    const inserted = graph.getElement(ids[0]);
    expect(inserted?.type).toBe('path');
    expect(inserted?.properties.d).toBe(expectedD);
    // Selected at once so the canvas paints the B1 node handles immediately.
    expect(selection.idsSnapshot).toEqual(ids);
    // ONE undo entry for the whole insert.
    expect(graph.getHistory().undo).toBe(historyBefore + 1);
  });

  it('keeps the original insert behavior for the non-path presets (selection untouched)', async () => {
    const { service, graph, selection } = await createFixture();
    const existing = graph.addElement('rect');
    selection.select(existing.id);

    const ids = service.insertShapePreset('five-point-star');

    expect(ids.length).toBeGreaterThanOrEqual(1);
    expect(selection.idsSnapshot).toEqual([existing.id]);
  });
});

/* ------------------------------------------------------------------ */
/* applyBuiltinAnimationPreset (plan/animation-improvements.md T-B2)   */
/* ------------------------------------------------------------------ */

describe('LibraryService — applyBuiltinAnimationPreset', () => {
  it('applies the built-in Vaivén preset as ONE undo entry with fresh ids and alternate', async () => {
    const { service, graph, selection } = await createFixture();
    graph.createDocument({ title: 'Vaivén' });
    const target = graph.addElement('rect');
    selection.select(target.id);
    const historyBefore = graph.getHistory().undo;

    expect(service.applyBuiltinAnimationPreset('vaiven')).toBe(true);

    const applied = graph.getAnimations(target.id);
    expect(applied).toHaveLength(1);
    expect(graph.getHistory().undo).toBe(historyBefore + 1); // ONE entry, not N
    const animation = applied[0];
    expect(animation.type).toBe('rotate');
    expect(animation.timing.alternate).toBe(true); // vaivén real (T-A1)
    expect(animation.timing.repeat).toBe('infinite');
    expect(animation.timing.durationMs).toBe(2000); // ciclo COMPLETO (1s+1s)
    // Deep-cloned: the document never aliases the readonly catalog entry.
    expect(animation.timing).not.toBe(ANIMATION_PRESETS[0].animations[0].timing);

    graph.undo(); // ONE undo removes the applied animation
    expect(graph.getAnimations(target.id)).toHaveLength(0);
  });

  it('returns false for unknown catalog ids, store item ids, and missing targets', async () => {
    const { service, graph, selection } = await createFixture();
    graph.createDocument({ title: 'Failures' });
    const source = graph.addElement('rect');
    graph.addAnimation(source.id, rotateDraft);
    selection.select(source.id);
    const stored = expectPresetItem(await service.saveAnimationPreset('Spin'));
    const target = graph.addElement('ellipse');

    expect(service.applyBuiltinAnimationPreset('no-such-preset', target.id)).toBe(false);
    // Saved (store) ids are NOT catalog ids: the builtin path never reads the store.
    expect(service.applyBuiltinAnimationPreset(stored.id, target.id)).toBe(false);
    expect(service.applyBuiltinAnimationPreset('vaiven', 'el_missing')).toBe(false);
    selection.clear();
    expect(service.applyBuiltinAnimationPreset('vaiven')).toBe(false); // nothing selected
    expect(graph.getAnimations(target.id)).toHaveLength(0);
  });

  it('appends to a target that already keeps its own animation (non-destructive)', async () => {
    const { service, graph } = await createFixture();
    graph.createDocument({ title: 'Append' });
    const target = graph.addElement('ellipse');
    graph.addAnimation(target.id, rotateDraft); // target's own animation

    expect(service.applyBuiltinAnimationPreset('vaiven', target.id)).toBe(true);

    const applied = graph.getAnimations(target.id);
    expect(applied).toHaveLength(2); // 1 own + 1 preset
    expect(applied[0].timing.alternate).toBeUndefined(); // untouched
  });

  it('round-trips: applied preset → save → export → import validates and re-applies', async () => {
    const a = await createFixture();
    a.graph.createDocument({ title: 'Round trip' });
    const source = a.graph.addElement('rect');
    expect(a.service.applyBuiltinAnimationPreset('vaiven', source.id)).toBe(true);
    a.selection.select(source.id);
    const saved = expectPresetItem(await a.service.saveAnimationPreset('Vaivén'));
    expect(saved.content.animations[0].timing.alternate).toBe(true);

    const file = await a.service.exportItems();
    const b = await createFixture();
    const result = await b.service.importFile(file); // validateLibraryFile round-trip
    expect(result.ok).toBe(true);

    // importFile freshens ids (nextId) → locate the item by kind, not by id.
    const imported = result.ok
      ? result.imported.find((item) => item.kind === 'animation-preset')
      : undefined;
    if (imported === undefined || imported.kind !== 'animation-preset') {
      throw new Error('saved preset did not survive the round-trip');
    }
    const target = b.graph.addElement('ellipse');
    expect(b.service.applyAnimationPreset(imported.id, target.id)).toBe(true);

    const applied = b.graph.getAnimations(target.id);
    expect(applied).toHaveLength(1);
    expect(applied[0].type).toBe('rotate');
    expect(applied[0].timing.alternate).toBe(true);
    expect(applied[0].timing.repeat).toBe('infinite');
  });
});

/* ------------------------------------------------------------------ */
/* export / import passthroughs                                        */
/* ------------------------------------------------------------------ */

describe('LibraryService — export/import passthroughs', () => {
  it('exports from one service and imports into another without renames', async () => {
    const a = await createFixture();
    a.graph.createDocument({ title: 'Doc One' });
    await a.service.saveCurrentDocument();
    await a.service.saveCurrentDocument('Doc Two');
    expect(a.service.count()).toBe(2);

    const file = await a.service.exportItems();
    expect(file.items).toHaveLength(2);

    const b = await createFixture();
    const result = await b.service.importFile(file);
    if (!result.ok) throw new Error(`import failed: ${result.error}`);
    expect(result.renamed).toBe(0);
    expect(b.service.count()).toBe(2);
    expect(
      b.service
        .list()
        .map((item) => item.name)
        .sort(),
    ).toEqual(
      a.service
        .list()
        .map((item) => item.name)
        .sort(),
    );
  });
});

/* ------------------------------------------------------------------ */
/* Thumbnail helpers                                                   */
/* ------------------------------------------------------------------ */

describe('thumbnail helpers', () => {
  it('toSvgDataUrl percent-encodes the SVG payload', () => {
    expect(toSvgDataUrl('<svg/>')).toBe('data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E');
  });

  it('documentThumbnail decodes to SVG carrying the document title', () => {
    const doc: Document = {
      id: 'doc-thumb',
      width: 400,
      height: 300,
      elements: [],
      referenceImages: [],
      metadata: { title: 'Thumb Title', created: 1, modified: 2 },
    };
    const url = documentThumbnail(doc);
    expect(url.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    const payload = decodeDataUrl(url);
    expect(payload).toContain('<svg');
    expect(payload).toContain('<title>Thumb Title</title>');
  });

  it('documentThumbnail payload parses as XML for text/rotated/grouped/line docs (ticket 023)', () => {
    // Representative document: every element family that historically broke
    // serialization — hostile text content, a rotated rect, a group, a line
    // (duplicate `fill` attr, tickets 007/023) and a path.
    const doc: Document = {
      id: 'doc-thumb-complex',
      width: 400,
      height: 300,
      elements: [
        {
          id: 't1',
          type: 'text',
          visible: true,
          locked: false,
          zIndex: 0,
          properties: { x: 20, y: 40, content: 'A <b> & "c" 100%' },
        },
        {
          id: 'r1',
          type: 'rect',
          visible: true,
          locked: false,
          zIndex: 1,
          properties: { x: 10, y: 20, width: 50, height: 40, rotation: 35 },
        },
        {
          id: 'g1',
          type: 'group',
          visible: true,
          locked: false,
          zIndex: 2,
          properties: { x: 5, y: 5 },
        },
        {
          id: 'l1',
          type: 'line',
          visible: true,
          locked: false,
          zIndex: 3,
          properties: { x1: 0, y1: 0, x2: 100, y2: 60 },
        },
        {
          id: 'p1',
          type: 'path',
          visible: true,
          locked: false,
          zIndex: 4,
          properties: { d: 'M 10 10 L 100 50 Z' },
        },
      ],
      referenceImages: [],
      metadata: { title: 'Complex', created: 1, modified: 2 },
    };
    const url = documentThumbnail(doc);
    const payload = decodeDataUrl(url);
    const parsed = new DOMParser().parseFromString(payload, 'image/svg+xml');
    expect(parsed.querySelector('parsererror')).toBeNull();
    expect(parsed.documentElement.tagName).toBe('svg');
    // The `<line>` must carry exactly one `fill` (it was emitted twice and the
    // payload became invalid XML — the thumbnail then fails to render).
    const lineTag = parsed.querySelector('line');
    expect(lineTag).toBeTruthy();
    expect(lineTag?.getAttribute('fill')).toBe('none');
    // Exactly ONE `fill` attribute inside the serialized <line …> tag.
    const lineTagMarkup = payload.match(/<line\b[^>]*>/)?.[0] ?? '';
    expect((lineTagMarkup.match(/\bfill="/g) ?? []).length).toBe(1);
  });

  it('shapeThumbnail normalizes the bounds origin to 0 0 so the backdrop covers the viewBox', () => {
    const rect: Element = {
      id: 'r1',
      type: 'rect',
      visible: true,
      locked: false,
      zIndex: 0,
      properties: { x: 10, y: 20, width: 50, height: 40 },
    };
    const ellipse: Element = {
      id: 'e1',
      type: 'ellipse',
      visible: true,
      locked: false,
      zIndex: 1,
      properties: { cx: 120, cy: 80, rx: 30, ry: 20 },
    };
    const url = shapeThumbnail({ width: 140, height: 80, elements: [rect, ellipse] });
    const payload = decodeDataUrl(url);
    // Union: (10,20)-(150,100) → 140×80, translated to the origin.
    expect(payload).toContain('viewBox="0 0 140 80"');
    // The white backdrop (hardcoded at 0,0 by export.ts) fully covers it.
    expect(payload).toContain('<rect x="0" y="0" width="140" height="80" fill="#ffffff"/>');
    // Geometry moved with the origin: no absolute 10/20 coordinates remain.
    expect(payload).not.toContain('x="10" y="20"');
  });

  it('shapeThumbnail floors degenerate bounds to 1×1', () => {
    const point: Element = {
      id: 'p1',
      type: 'line',
      visible: true,
      locked: false,
      zIndex: 0,
      properties: { x1: 5, y1: 5, x2: 5, y2: 5 },
    };
    const url = shapeThumbnail({ width: 0, height: 0, elements: [point] });
    const payload = decodeDataUrl(url);
    expect(payload).toContain('viewBox="0 0 1 1"');
    expect(payload).toContain('<rect x="0" y="0" width="1" height="1" fill="#ffffff"/>');
  });

  it('shapeThumbnail shows a full white backdrop behind a shape far from the origin', () => {
    const rect: Element = {
      id: 'far',
      type: 'rect',
      visible: true,
      locked: false,
      zIndex: 0,
      properties: { x: 500, y: 300, width: 40, height: 20 },
    };
    const url = shapeThumbnail({ width: 40, height: 20, elements: [rect] });
    const payload = decodeDataUrl(url);
    expect(payload).toContain('viewBox="0 0 40 20"');
    expect(payload).toContain('<rect x="0" y="0" width="40" height="20" fill="#ffffff"/>');
    expect(payload).not.toContain('x="500"'); // normalized, not absolute
  });

  it('animationPresetThumbnail parses as XML without scripts', () => {
    const markup = animationPresetThumbnail('Fade <in> & out');
    expect(markup.startsWith('<svg')).toBe(true);
    expect(markup).not.toContain('<script');
    const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
    expect(parsed.querySelector('parsererror')).toBeNull();
    expect(parsed.documentElement.tagName.toLowerCase()).toBe('svg');
    expect(parsed.querySelector('title')?.textContent).toBe('Fade <in> & out');
  });
});

/* ------------------------------------------------------------------ */
/* subscribe / unsubscribe                                             */
/* ------------------------------------------------------------------ */

describe('LibraryService — subscribe', () => {
  it('notifies the listener on save and stops after unsubscribe', async () => {
    const { service, graph } = await createFixture();
    graph.createDocument({ title: 'Sub' });

    let calls = 0;
    const unsubscribe = service.subscribe(() => {
      calls += 1;
    });

    await service.saveCurrentDocument();
    expect(calls).toBe(1);
    await service.saveCurrentDocument('Second');
    expect(calls).toBe(2);

    unsubscribe();
    await service.saveCurrentDocument('Third');
    expect(calls).toBe(2);
  });
});
