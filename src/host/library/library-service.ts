/**
 * host/library/library-service.ts — Non-UI operation layer for the library
 * (spec 04 function table).
 *
 * `LibraryService` is the single collaborator the library panel needs: every
 * spec-04 operation that touches the {@link LibraryStore}, the
 * {@link DocumentGraph} or the {@link Selection} lives HERE rather than in UI
 * code, so Phase 6 (MCP) can mirror the exact same operation set without a
 * DOM. The `host/library/` directory is a deliberate extension of the
 * Phase-0 folder layout (`scene-graph/` + `persistence/` + `ui/`): it hosts
 * the library operation layer that sits between persistence and UI.
 *
 * Pure module-level helpers — {@link toSvgDataUrl}, {@link documentThumbnail},
 * {@link shapeThumbnail}, {@link animationPresetThumbnail} — are exported for
 * unit testing; {@link toDraft} stays module-private.
 *
 * Strict TypeScript. No `any`.
 */

import type { LibraryFile, LibraryItem, LibraryItemKind } from '../../shared/library.js';
import { ANIMATION_PRESETS } from '../../shared/animation-presets.js';
import { PATH_PRESET_CATEGORY, SHAPE_PRESETS } from '../../shared/shape-presets.js';
import type { Animation, AnimationDraft, Document, Element } from '../../shared/model.js';
import type { LibraryStore } from '../persistence/library-store.js';
import type { DocumentGraph } from '../scene-graph/graph.js';
import type { Selection } from '../scene-graph/selection.js';
import { getElementBounds, moveElementProperties } from '../scene-graph/transform.js';
import { serializeDocumentToSvg } from '../ui/export.js';

/* ======================================================================== */
/* Pure helpers (module-level, unit-testable)                               */
/* ======================================================================== */

/** Wrap serialized SVG markup in a UTF-8 `data:image/svg+xml` data URL. */
export function toSvgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Thumbnail for a whole document: its serialized SVG as a data URL. */
export function documentThumbnail(doc: Document): string {
  return toSvgDataUrl(serializeDocumentToSvg(doc));
}

/** Union bounds of `elements` in document coordinates (shared degenerate guards). */
function unionBoundsOf(elements: readonly Element[]): {
  left: number;
  top: number;
  width: number;
  height: number;
} {
  let minLeft = Infinity;
  let minTop = Infinity;
  let maxRight = -Infinity;
  let maxBottom = -Infinity;
  for (const element of elements) {
    const bounds = getElementBounds(element);
    minLeft = Math.min(minLeft, bounds.left);
    minTop = Math.min(minTop, bounds.top);
    maxRight = Math.max(maxRight, bounds.right);
    maxBottom = Math.max(maxBottom, bounds.bottom);
  }
  const rawWidth = maxRight - minLeft;
  const rawHeight = maxBottom - minTop;
  return {
    // Non-finite (empty selection, NaN geometry) collapses to the origin.
    left: Number.isFinite(minLeft) ? minLeft : 0,
    top: Number.isFinite(minTop) ? minTop : 0,
    // Degenerate guards: a line/point selection has zero area → minimum 1.
    width: Number.isFinite(rawWidth) && rawWidth >= 1 ? rawWidth : 1,
    height: Number.isFinite(rawHeight) && rawHeight >= 1 ? rawHeight : 1,
  };
}

/**
 * Thumbnail for a shape item: the element set serialized into a standalone
 * SVG data URL whose `viewBox` is the union bounds of `content.elements`
 * (width/height floored at 1, non-finite collapsed to 1).
 *
 * The cloned elements are TRANSLATED so the bounds origin maps to (0,0):
 * `serializeDocumentToSvg` hardcodes its white background rect at 0,0 (that
 * behavior must stay untouched for real document exports), so normalizing
 * the geometry is what guarantees the backdrop fully covers the viewBox for
 * shapes living away from the origin.
 */
export function shapeThumbnail(content: {
  width: number;
  height: number;
  elements: readonly Element[];
}): string {
  const bounds = unionBoundsOf(content.elements);
  const elements = content.elements.map((element) => {
    const clone = structuredClone(element);
    clone.properties = moveElementProperties(clone, -bounds.left, -bounds.top);
    return clone;
  });
  const pseudo: Document = {
    id: 'thumb',
    width: bounds.width,
    height: bounds.height,
    elements,
    referenceImages: [],
    metadata: { title: 'shape', created: 0, modified: 0 },
  };
  return toSvgDataUrl(
    serializeDocumentToSvg(pseudo, {
      viewBox: `0 0 ${bounds.width} ${bounds.height}`,
    }),
  );
}

/** Minimal XML text escaping for the inline thumbnail markup below. */
function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Deterministic inline SVG for an animation-preset thumbnail: 120×120 dark
 * slate rounded background with an amber play-triangle inside an amber-ringed
 * circle — same icon family as `shared/shape-presets.ts` (dark `#0f172a`
 * stroke, round joins). No external fonts, no scripts; valid XML (the name
 * becomes the `<title>`, XML-escaped). Returns raw markup — the caller wraps
 * it with {@link toSvgDataUrl} for the store's data-URL thumbnail contract.
 */
export function animationPresetThumbnail(name: string): string {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">' +
    `<title>${escapeXml(name)}</title>` +
    '<rect x="0" y="0" width="120" height="120" rx="16" fill="#0f172a"/>' +
    '<circle cx="60" cy="60" r="34" fill="#1e293b" stroke="#f59e0b" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>' +
    '<path d="M 50 44 L 82 60 L 50 76 Z" fill="#f59e0b" stroke="#0f172a" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>' +
    '</svg>'
  );
}

/**
 * Strip the `id` off an animation to produce the draft accepted by
 * `DocumentGraph.addAnimation`. The `switch (anim.type)` narrows each union
 * member before the rest-destructure, so the draft keeps that member's exact
 * shape without any cast (a plain `Omit<Animation, 'id'>` would collapse the
 * union and drop `color`'s `property`).
 */
function toDraft(anim: Animation): AnimationDraft {
  switch (anim.type) {
    case 'translate': {
      const { id: _drop, ...draft } = anim;
      return draft;
    }
    case 'scale': {
      const { id: _drop, ...draft } = anim;
      return draft;
    }
    case 'rotate': {
      const { id: _drop, ...draft } = anim;
      return draft;
    }
    case 'opacity': {
      const { id: _drop, ...draft } = anim;
      return draft;
    }
    case 'color': {
      const { id: _drop, ...draft } = anim;
      return draft;
    }
  }
}

/**
 * Shared body of the two preset applies (saved preset + built-in catalog,
 * spec 04): resolve nothing — the caller already picked the target — then
 * deep-clone every draft (the document must never alias the source), add it
 * to `targetId` inside ONE transaction so the whole apply collapses into a
 * single undo entry, and return true when at least one animation landed.
 * Unknown/missing target → false without opening a transaction.
 *
 * Each draft is deep-cloned because `toDraft` (and the readonly catalog)
 * only strips/omits the `id`: a shallow copy would leave the LIVE document
 * sharing `timing`/`from`/`to` object references with the source.
 */
function applyDrafts(
  graph: DocumentGraph,
  targetId: string | undefined,
  drafts: readonly AnimationDraft[],
): boolean {
  if (targetId === undefined || graph.getElement(targetId) === undefined) return false;
  let applied = 0;
  graph.beginTransaction();
  for (const draft of drafts) {
    if (graph.addAnimation(targetId, structuredClone(draft)) !== null) {
      applied += 1;
    }
  }
  graph.commitTransaction();
  return applied > 0;
}

/* ======================================================================== */
/* Service                                                                  */
/* ======================================================================== */

/**
 * Non-UI operation layer for spec 04: one collaborator for the library panel
 * (and, later, the MCP server) covering store reads, store mutations, and
 * every graph operation from the spec-04 function table.
 */
export class LibraryService {
  constructor(
    private readonly store: LibraryStore,
    private readonly graph: DocumentGraph,
    private readonly selection: Selection,
  ) {}

  /* ------------------------------------------------------------------ */
  /* Read passthroughs (thin delegations to the store)                   */
  /* ------------------------------------------------------------------ */

  /** Spec-04 table: list library items (canonical order, optional kind filter). */
  list(kind?: LibraryItemKind): LibraryItem[] {
    return this.store.list(kind);
  }

  /** Spec-04 table: search library items by case-insensitive name substring. */
  search(query: string, kind?: LibraryItemKind): LibraryItem[] {
    return this.store.search(query, kind);
  }

  /** Spec-04 table: get one library item by id (undefined when unknown). */
  get(id: string): LibraryItem | undefined {
    return this.store.get(id);
  }

  /** Spec-04 table: count library items (optionally of one kind). */
  count(kind?: LibraryItemKind): number {
    return this.store.count(kind);
  }

  /** Spec-04 table: observe library changes — wraps the store's 'change' event; returns unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.store.addEventListener('change', listener);
    return () => this.store.removeEventListener('change', listener);
  }

  /* ------------------------------------------------------------------ */
  /* Library-item mutation passthroughs (async, plain delegation)        */
  /* ------------------------------------------------------------------ */

  /** Spec-04 table: rename a library item (persisted; null when id unknown). */
  rename(id: string, name: string): Promise<LibraryItem | null> {
    return this.store.rename(id, name);
  }

  /** Spec-04 table: duplicate a library item (fresh id + ` (2)`-style name). */
  duplicate(id: string): Promise<LibraryItem | null> {
    return this.store.duplicate(id);
  }

  /** Spec-04 table: remove a library item (false when id unknown). */
  remove(id: string): Promise<boolean> {
    return this.store.remove(id);
  }

  /** Spec-04 table: export library items as a {@link LibraryFile} envelope (all items when `ids` omitted). */
  exportItems(ids?: readonly string[]): Promise<LibraryFile> {
    return this.store.exportItems(ids);
  }

  /** Spec-04 table: import a library file (validated envelope; `{ok:false,error}` on invalid input). */
  importFile(
    raw: unknown,
  ): Promise<
    { ok: true; imported: LibraryItem[]; renamed: number } | { ok: false; error: string }
  > {
    return this.store.importFile(raw);
  }

  /* ------------------------------------------------------------------ */
  /* Spec-04 graph operations                                            */
  /* ------------------------------------------------------------------ */

  /**
   * Spec-04 table: "save current document" — adds a 'document' item whose
   * content is a deep clone of the graph's document at save time (editing is
   * NOT interrupted), named after `name` or the document title.
   */
  async saveCurrentDocument(name?: string): Promise<LibraryItem> {
    const doc = structuredClone(this.graph.getDocument());
    const thumbnail = documentThumbnail(doc);
    return this.store.add({
      kind: 'document',
      name: name ?? doc.metadata.title,
      content: doc,
      thumbnail,
    });
  }

  /** Spec-04 table: default name offered by "save current document" prompts (the document title). */
  defaultDocumentName(): string {
    return this.graph.getDocument().metadata.title;
  }

  /**
   * Ticket 025 (update/overwrite, NOT a spec-04 row): replace a saved
   * 'document' item with the CURRENT working document — same id and name,
   * new deep-cloned content, a regenerated thumbnail and a fresh
   * `updatedAt`. Returns null for unknown ids or non-document items.
   */
  async updateCurrentDocument(id: string): Promise<LibraryItem | null> {
    const item = this.store.get(id);
    if (item === undefined || item.kind !== 'document') return null;
    const doc = structuredClone(this.graph.getDocument());
    return this.store.updateContent(id, {
      content: doc,
      thumbnail: documentThumbnail(doc),
    });
  }

  /**
   * Spec-04 table: "open library item" — loads a saved document into the
   * graph and returns true; false for unknown ids or non-document items.
   * Opening loads a NEW document context: undo history is cleared (same as
   * opening a file), and the selection is cleared because the old selection
   * ids do not exist in the new document.
   */
  openItem(id: string): boolean {
    const item = this.store.get(id);
    if (item === undefined || item.kind !== 'document') return false;
    this.graph.setDocument(structuredClone(item.content));
    this.selection.clear();
    return true;
  }

  /**
   * Spec-04 table: "insert library item" — adds a document/shape item's
   * elements to the current document and returns the fresh element ids;
   * animation presets (applied to elements, never inserted) and unknown ids
   * insert nothing. Reference images of a saved document are never inserted.
   */
  insertItem(id: string): string[] {
    const item = this.store.get(id);
    if (item === undefined) return [];
    if (item.kind === 'document' || item.kind === 'shape') {
      return this.graph.insertElements(item.content.elements);
    }
    return [];
  }

  /**
   * Spec-04 table: "save selection as shape" — stores the selected elements
   * (a selected group brings its descendants) in z-order as a 'shape' item
   * with union-bounds size and thumbnail; null when the selection is empty.
   * Elements keep their ORIGINAL ids/parentIds and absolute coordinates, so
   * inserting the shape later reproduces the original geometry and styling.
   */
  async saveSelectionAsShape(name: string): Promise<LibraryItem | null> {
    if (this.selection.isEmpty) return null;

    // Selected groups must bring their children: grow the id set with
    // descendants until it stops growing (nested groups included).
    const ids = new Set<string>(this.selection.idsSnapshot);
    let grew = true;
    while (grew) {
      grew = false;
      for (const id of [...ids]) {
        for (const child of this.graph.getGroupChildren(id)) {
          if (!ids.has(child.id)) {
            ids.add(child.id);
            grew = true;
          }
        }
      }
    }

    // Z-order preserved: document order filtered by the id set.
    const elements = this.graph.getElementsSortedByZ().filter((element) => ids.has(element.id));
    if (elements.length === 0) return null;

    const cloned = structuredClone(elements);
    const bounds = unionBoundsOf(cloned);
    // width/height are METADATA for consumers (MCP/UI browsing of the item's
    // size); the thumbnail ignores them and recomputes its bounds from the
    // elements themselves.
    const content = { width: bounds.width, height: bounds.height, elements: cloned };
    return this.store.add({
      kind: 'shape',
      name,
      content,
      thumbnail: shapeThumbnail(content),
    });
  }

  /**
   * Spec-04 table: "save animation preset" — stores the target element's
   * animations (target = `elementId` or the selection's primary) as an
   * 'animation-preset' item; null when there is no target or it has no
   * animations.
   */
  async saveAnimationPreset(name: string, elementId?: string): Promise<LibraryItem | null> {
    const targetId = elementId ?? this.selection.primary;
    if (targetId === undefined) return null;
    const element = this.graph.getElement(targetId);
    if (element === undefined || !element.animations || element.animations.length === 0) {
      return null;
    }
    return this.store.add({
      kind: 'animation-preset',
      name,
      content: { animations: structuredClone(element.animations) },
      thumbnail: toSvgDataUrl(animationPresetThumbnail(name)),
    });
  }

  /**
   * Spec-04 table: "apply animation preset" — appends EVERY preset animation
   * to the target element (`elementId` or the selection's primary) and
   * returns true when at least one was applied; false for an unknown id, a
   * non-preset kind, or a missing target. Non-destructive (existing target
   * animations are kept), and the whole apply is ONE undo entry (see
   * {@link applyDrafts}).
   */
  applyAnimationPreset(presetId: string, elementId?: string): boolean {
    const preset = this.store.get(presetId);
    if (preset === undefined || preset.kind !== 'animation-preset') return false;
    const targetId = elementId ?? this.selection.primary;
    return applyDrafts(this.graph, targetId, preset.content.animations.map(toDraft));
  }

  /**
   * Spec-04 table + plan T-B2: "apply built-in animation preset" — appends
   * EVERY animation of the built-in catalog entry ({@link ANIMATION_PRESETS},
   * `src/shared/animation-presets.ts`) to the target element (`elementId` or
   * the selection's primary). Mirrors {@link applyAnimationPreset}:
   * non-destructive, deep-cloned, ONE undo entry, fresh ids; false for an
   * unknown catalog id or a missing target. The catalog never enters the
   * store — it is code, not a saved item.
   */
  applyBuiltinAnimationPreset(presetId: string, elementId?: string): boolean {
    const preset = ANIMATION_PRESETS.find((entry) => entry.id === presetId);
    if (preset === undefined) return false;
    const targetId = elementId ?? this.selection.primary;
    return applyDrafts(this.graph, targetId, preset.animations);
  }

  /**
   * Spec-04 table: "insert built-in shape preset" — parses the preset SVG into
   * the graph; unknown ids insert nothing. ONE undo step (`insertSvg`).
   *
   * Ticket 050 D2: the `path` templates ({@link PATH_PRESET_CATEGORY}, M/L/Q/C/Z
   * geometry) insert SELECTED so the canvas paints their node handles (B1)
   * right away; every other preset keeps the original behavior — insertion
   * never touches the selection.
   */
  insertShapePreset(presetId: string): string[] {
    const preset = SHAPE_PRESETS.find((entry) => entry.id === presetId);
    if (preset === undefined) return [];
    const ids = this.graph.insertSvg(preset.svg);
    if (preset.category === PATH_PRESET_CATEGORY && ids.length > 0) {
      this.selection.set(ids);
    }
    return ids;
  }
}
