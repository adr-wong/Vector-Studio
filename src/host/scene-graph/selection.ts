/**
 * host/scene-graph/selection.ts — Selection state.
 *
 * Tracks selected element ids. Provides add/remove/toggle/clear and a primary
 * (most-recently-selected) id for the property inspector.
 *
 * Extends EventTarget and dispatches a 'change' CustomEvent (detail: { id: primary })
 * only when the set of selected ids really changes.
 */

export class Selection extends EventTarget {
  private readonly ids = new Set<string>();
  private order: string[] = []; // insertion order, most recent last

  /** Number of selected elements. */
  get size(): number {
    return this.ids.size;
  }

  /** Whether nothing is selected. */
  get isEmpty(): boolean {
    return this.ids.size === 0;
  }

  /** The currently selected ids (read-only copy). */
  get idsSnapshot(): readonly string[] {
    return [...this.order];
  }

  /** The primary (most recently selected) element id, or undefined. */
  get primary(): string | undefined {
    return this.order.length > 0 ? this.order[this.order.length - 1] : undefined;
  }

  /** Whether the given id is selected. */
  has(id: string): boolean {
    return this.ids.has(id);
  }

  /** Dispatch a 'change' event carrying the current primary id. */
  private changed(): void {
    this.dispatchEvent(new CustomEvent('change', { detail: { id: this.primary } }));
  }

  /** Select only the given id. */
  select(id: string): void {
    const before = new Set(this.ids);
    this.ids.clear();
    this.order = [];
    this.ids.add(id);
    this.order.push(id);
    if (this.ids.size !== before.size || !before.has(id)) this.changed();
  }

  /** Add id to selection (multi-select). No-op if already selected. */
  add(id: string): void {
    if (this.ids.has(id)) return;
    const beforeSize = this.ids.size;
    this.ids.add(id);
    this.order.push(id);
    if (this.ids.size !== beforeSize) this.changed();
  }

  /** Remove id from selection. */
  remove(id: string): void {
    const beforeSize = this.ids.size;
    this.ids.delete(id);
    this.order = this.order.filter((i) => i !== id);
    if (this.ids.size !== beforeSize) this.changed();
  }

  /** Toggle id in selection. */
  toggle(id: string): void {
    const beforeSize = this.ids.size;
    if (this.ids.has(id)) {
      this.ids.delete(id);
      this.order = this.order.filter((i) => i !== id);
    } else {
      this.ids.add(id);
      this.order.push(id);
    }
    if (this.ids.size !== beforeSize) this.changed();
  }

  /** Replace selection with multiple ids. */
  set(ids: readonly string[]): void {
    const before = new Set(this.ids);
    this.ids.clear();
    this.order = [];
    for (const id of ids) {
      this.ids.add(id);
      this.order.push(id);
    }
    const changed =
      this.ids.size !== before.size || [...this.ids].some((i) => !before.has(i));
    if (changed) this.changed();
  }

  /** Clear all selection. */
  clear(): void {
    if (this.ids.size === 0) return;
    this.ids.clear();
    this.order = [];
    this.changed();
  }

  /** Select all given ids (used by select-all). */
  selectAll(ids: readonly string[]): void {
    this.set(ids);
  }
}
