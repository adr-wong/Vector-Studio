/**
 * host/persistence/library-store.ts — Library store: synchronous reads over an
 * async persistence backend (spec 04).
 *
 * The store is the single source of truth for the library UI:
 * `init()` loads the backend into an in-memory cache once, after which every
 * read ({@link LibraryStore.list}, {@link LibraryStore.search},
 * {@link LibraryStore.get}, {@link LibraryStore.count},
 * {@link LibraryStore.allNames}) is synchronous. Every mutation awaits
 * persistence through the {@link LibraryBackend} FIRST, then updates the
 * cache and dispatches a `change` CustomEvent whose `detail.items` is the
 * current listing — the same EventTarget + CustomEvent pattern as
 * DocumentGraph.
 *
 * Read results hand back references into the cache: callers must treat them
 * as read-only snapshots. The paths that hand data to the outside world —
 * `add` input, `duplicate`, `exportItems` and `importFile` — always
 * deep-clone with `structuredClone`.
 *
 * Strict TypeScript. No `any`.
 */

import {
  LIBRARY_FILE_FORMAT,
  LIBRARY_FILE_VERSION,
  resolveDuplicateName,
  validateLibraryFile,
} from '../../shared/library.js';
import type { LibraryFile, LibraryItem, LibraryItemKind } from '../../shared/library.js';
import { errorMessage } from '../../shared/errors.js';
import type { LibraryBackend } from './library-storage.js';

/** Name used when a user-supplied name trims to nothing. */
const UNTITLED_NAME = 'Untitled';

/** Detail payload of the store's `change` event. */
export interface LibraryChangeDetail {
  /** Full listing (all kinds, canonical order) at dispatch time. */
  items: LibraryItem[];
}

/**
 * Canonical listing order: newest `updatedAt` first, ties broken by newest
 * `createdAt`, then name ascending (locale-independent, deterministic).
 */
function compareItems(a: LibraryItem, b: LibraryItem): number {
  if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
  if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
  if (a.name < b.name) return -1;
  if (a.name > b.name) return 1;
  return 0;
}

/** Trim a user-supplied name; an empty result becomes `'Untitled'`. */
function normalizeName(name: string): string {
  const trimmed = name.trim();
  return trimmed === '' ? UNTITLED_NAME : trimmed;
}

/**
 * Assemble a {@link LibraryItem} from an uncorrelated kind + content pair.
 *
 * The store's API accepts `kind` and `content` independently (the caller
 * decides the shape), so at assembly time they are not narrowed to a single
 * union member. This is the one place that re-links them: every field was
 * supplied with the right type, and `LibraryItem` is assignable to this
 * input type, so the assertion is a narrowing — no `any` is involved.
 */
function assembleItem(fields: {
  id: string;
  name: string;
  kind: LibraryItemKind;
  createdAt: number;
  updatedAt: number;
  thumbnail: string;
  content: LibraryItem['content'];
}): LibraryItem {
  return fields as LibraryItem;
}

/**
 * Library store (spec 04): synchronous reads, async persist-then-notify
 * mutations, `change` events carrying `detail.items`.
 */
export class LibraryStore extends EventTarget {
  private cache: LibraryItem[] = [];

  constructor(private readonly backend: LibraryBackend) {
    super();
  }

  /**
   * Load `backend.getAll()` into the in-memory cache in canonical listing
   * order. Call once before serving reads; reads are synchronous after this.
   */
  async init(): Promise<void> {
    const items = await this.backend.getAll();
    this.cache = items.slice().sort(compareItems);
  }

  /* ------------------------------------------------------------------ */
  /* Read API (synchronous)                                             */
  /* ------------------------------------------------------------------ */

  /**
   * Listing in canonical order, optionally filtered by `kind`.
   *
   * Spec-04: items appear newest-first. Returns references into the cache —
   * callers must NOT mutate them (only duplicate/import paths deep-clone).
   */
  list(kind?: LibraryItemKind): LibraryItem[] {
    const items =
      kind === undefined ? this.cache.slice() : this.cache.filter((item) => item.kind === kind);
    return items.sort(compareItems);
  }

  /**
   * Case-insensitive substring match on `name` over `list(kind)`.
   *
   * Spec-04: search runs on the CURRENT stored names, so a renamed item is
   * found under its new name only. The query is trimmed; an empty query
   * returns everything of that kind.
   */
  search(query: string, kind?: LibraryItemKind): LibraryItem[] {
    const items = this.list(kind);
    const needle = query.trim().toLowerCase();
    if (needle === '') return items;
    return items.filter((item) => item.name.toLowerCase().includes(needle));
  }

  /** The item with `id`, or undefined (read-only reference). */
  get(id: string): LibraryItem | undefined {
    return this.cache.find((item) => item.id === id);
  }

  /** Number of items, optionally of one `kind`. */
  count(kind?: LibraryItemKind): number {
    if (kind === undefined) return this.cache.length;
    return this.cache.filter((item) => item.kind === kind).length;
  }

  /** Every name in the library (input for duplicate-name resolution). */
  allNames(): string[] {
    return this.cache.map((item) => item.name);
  }

  /* ------------------------------------------------------------------ */
  /* Mutation API (async: persist → cache → 'change')                   */
  /* ------------------------------------------------------------------ */

  /**
   * Add a new item (spec-04: the new item shows up in the listing and is
   * persisted before the call resolves).
   *
   * Trims `name` (empty becomes `'Untitled'`), assigns a fresh id and
   * `createdAt = updatedAt = Date.now()`. The `content` is DEEP-CLONED on
   * the way in: the caller's object never shares references with the store.
   */
  async add(input: {
    kind: LibraryItemKind;
    name: string;
    content: LibraryItem['content'];
    thumbnail: string;
  }): Promise<LibraryItem> {
    const now = Date.now();
    const item = assembleItem({
      id: this.nextId(),
      name: normalizeName(input.name),
      kind: input.kind,
      createdAt: now,
      updatedAt: now,
      thumbnail: input.thumbnail,
      content: structuredClone(input.content),
    });
    await this.backend.put(item);
    this.cache.push(item);
    this.dispatchChange();
    return item;
  }

  /**
   * Rename an item (spec-04: the new name is stored and used in search).
   * Returns null when `id` is unknown.
   *
   * Deliberately does NOT auto-suffix a colliding name: a manual rename
   * respects the user's explicit intent (auto-suffixing belongs to the
   * duplicate/import paths). Trims the name; empty becomes `'Untitled'`;
   * bumps `updatedAt`.
   */
  async rename(id: string, name: string): Promise<LibraryItem | null> {
    const source = this.cache.find((item) => item.id === id);
    if (source === undefined) return null;
    const updated = assembleItem({
      ...source,
      name: normalizeName(name),
      updatedAt: Date.now(),
    });
    await this.backend.put(updated);
    this.replaceCached(updated);
    this.dispatchChange();
    return updated;
  }

  /**
   * Duplicate an item (spec-04: a copy appears with a distinct name such as
   * `Logo (2)`). Returns null when `id` is unknown.
   *
   * DEEP-CLONES `content`, assigns a fresh id, resolves the name against
   * every current name, and stamps fresh `createdAt`/`updatedAt`.
   */
  async duplicate(id: string): Promise<LibraryItem | null> {
    const source = this.cache.find((item) => item.id === id);
    if (source === undefined) return null;
    const now = Date.now();
    const copy = assembleItem({
      ...source,
      id: this.nextId(),
      name: resolveDuplicateName(this.allNames(), source.name),
      createdAt: now,
      updatedAt: now,
      content: structuredClone(source.content),
    });
    await this.backend.put(copy);
    this.cache.push(copy);
    this.dispatchChange();
    return copy;
  }

  /**
   * Remove an item (spec-04: it disappears from the listing). Returns false
   * when `id` is unknown — no persistence, no event.
   */
  async remove(id: string): Promise<boolean> {
    const index = this.cache.findIndex((item) => item.id === id);
    if (index === -1) return false;
    await this.backend.delete(id);
    this.cache.splice(index, 1);
    this.dispatchChange();
    return true;
  }

  /**
   * Overwrite an item's content and thumbnail in place (ticket 025: the
   * "update/overwrite" of a saved document). Keeps `id`, `name`, `kind` and
   * `createdAt`; stamps a fresh `updatedAt`. The `content` is DEEP-CLONED on
   * the way in. Returns null when `id` is unknown.
   */
  async updateContent(
    id: string,
    input: { content: LibraryItem['content']; thumbnail: string },
  ): Promise<LibraryItem | null> {
    const source = this.cache.find((item) => item.id === id);
    if (source === undefined) return null;
    const updated = assembleItem({
      ...source,
      content: structuredClone(input.content),
      thumbnail: input.thumbnail,
      updatedAt: Date.now(),
    });
    await this.backend.put(updated);
    this.replaceCached(updated);
    this.dispatchChange();
    return updated;
  }

  /**
   * Build a {@link LibraryFile} envelope (spec-04: the exported file
   * re-imports into another library).
   *
   * With `ids`, exports ONLY those items in the GIVEN order (unknown ids
   * ignored); otherwise every item in `list()` order. Envelope items are
   * deep clones — mutating the result never touches the store.
   */
  async exportItems(ids?: readonly string[]): Promise<LibraryFile> {
    let items: LibraryItem[];
    if (ids === undefined) {
      items = this.list();
    } else {
      const byId = new Map(this.cache.map((item): [string, LibraryItem] => [item.id, item]));
      items = ids
        .map((id) => byId.get(id))
        .filter((item): item is LibraryItem => item !== undefined);
    }
    return {
      format: LIBRARY_FILE_FORMAT,
      version: LIBRARY_FILE_VERSION,
      exportedAt: Date.now(),
      items: items.map((item) => structuredClone(item)),
    };
  }

  /**
   * Import a validated library file (spec-04: importing a file adds its
   * items; name conflicts get ` (2)`-style suffixes).
   *
   * The raw value is validated FIRST — on failure nothing changes and
   * `{ ok: false, error }` comes back (the store stays EXACTLY as it was).
   * On success EVERY incoming item gets a fresh id (incoming ids are never
   * reused, so collisions are impossible), its name is resolved against all
   * current names INCLUDING names added earlier in the same import (two
   * incoming items with the same name become `X` and `X (2)`), and the
   * file's original `createdAt`/`updatedAt` are preserved (restore
   * semantics). Content and thumbnail are deep-cloned.
   *
   * Persistence is ATOMIC per item, not per file: each item is merged into
   * the cache immediately after its `backend.put` resolves, so cache and
   * storage never diverge. ONE `change` event is dispatched at the end —
   * on success with the whole file, on a mid-loop failure with the partial
   * state — and the failure result reports how many of how many items made
   * it. `renamed` counts items whose name had to change.
   */
  async importFile(
    raw: unknown,
  ): Promise<
    { ok: true; imported: LibraryItem[]; renamed: number } | { ok: false; error: string }
  > {
    const validation = validateLibraryFile(raw);
    if (!validation.ok) return { ok: false, error: validation.error };

    const taken = this.allNames();
    const imported: LibraryItem[] = [];
    let renamed = 0;
    for (const incoming of validation.file.items) {
      const name = resolveDuplicateName(taken, incoming.name);
      if (name !== incoming.name) renamed += 1;
      taken.push(name);
      imported.push(
        assembleItem({
          id: this.nextId(),
          name,
          kind: incoming.kind,
          createdAt: incoming.createdAt,
          updatedAt: incoming.updatedAt,
          thumbnail: incoming.thumbnail,
          content: structuredClone(incoming.content),
        }),
      );
    }

    let persisted = 0;
    try {
      for (const item of imported) {
        await this.backend.put(item);
        // Merge right after the write resolves: a later failure must not
        // leave already-persisted items uncached (or vice versa).
        this.cache.push(item);
        persisted += 1;
      }
    } catch (err) {
      // Partial state is real state: announce it with ONE change event.
      this.dispatchChange();
      const message = errorMessage(err);
      return {
        ok: false,
        error:
          `Import failed after ${persisted} of ${imported.length} items: ${message}. ` +
          `The first ${persisted} items were imported.`,
      };
    }
    this.dispatchChange();
    return { ok: true, imported, renamed };
  }

  /* ------------------------------------------------------------------ */
  /* Internals                                                          */
  /* ------------------------------------------------------------------ */

  /** Fresh id: `lib_<time>_<random>` (spec-04 collision-free in practice). */
  private nextId(): string {
    return `lib_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
  }

  /** Swap the cache entry for `item` (same id) in place. */
  private replaceCached(item: LibraryItem): void {
    const index = this.cache.findIndex((entry) => entry.id === item.id);
    if (index !== -1) this.cache[index] = item;
  }

  /** Notify listeners with the current listing (after persistence). */
  private dispatchChange(): void {
    this.dispatchEvent(
      new CustomEvent<LibraryChangeDetail>('change', {
        detail: { items: this.list() },
      }),
    );
  }
}
