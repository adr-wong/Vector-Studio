/**
 * host/scene-graph/selection.ts — Selection state.
 *
 * Tracks selected element ids plus an optional selected reference-image id.
 * Element selection and reference selection are mutually exclusive: selecting
 * one kind clears the other. Provides add/remove/toggle/clear and a primary
 * (most-recently-selected) element id for the property inspector, plus
 * `selectedReferenceId` for reference-image UI.
 *
 * Extends EventTarget and dispatches a 'change' CustomEvent
 * (detail: { id: primary, referenceId: selectedReferenceId }) only when the
 * selection really changes.
 */

/** Detail payload of the Selection 'change' event. */
export interface SelectionChangeDetail {
  /** Primary (most recently selected) element id, or undefined. */
  id?: string;
  /** Selected reference image id, or undefined (mutually exclusive with `id`). */
  referenceId?: string;
}

export class Selection extends EventTarget {
  private readonly ids = new Set<string>();
  private order: string[] = []; // insertion order, most recent last
  private refId: string | undefined;

  /** Number of selected elements. */
  get size(): number {
    return this.ids.size;
  }

  /** Whether nothing is selected (no elements AND no reference image). */
  get isEmpty(): boolean {
    return this.ids.size === 0 && this.refId === undefined;
  }

  /** The currently selected ids (read-only copy). */
  get idsSnapshot(): readonly string[] {
    return [...this.order];
  }

  /** The primary (most recently selected) element id, or undefined. */
  get primary(): string | undefined {
    return this.order.length > 0 ? this.order[this.order.length - 1] : undefined;
  }

  /** The selected reference image id, or undefined. */
  get selectedReferenceId(): string | undefined {
    return this.refId;
  }

  /** Alias of `selectedReferenceId` (mirrors `primary` for elements). */
  get primaryReference(): string | undefined {
    return this.refId;
  }

  /** Whether the given id is selected. */
  has(id: string): boolean {
    return this.ids.has(id);
  }

  /** Dispatch a 'change' event carrying the current primary + reference ids. */
  private changed(): void {
    this.dispatchEvent(
      new CustomEvent<SelectionChangeDetail>('change', {
        detail: { id: this.primary, referenceId: this.refId },
      }),
    );
  }

  /** Drop the reference selection. Returns true when one was cleared. */
  private clearReference(): boolean {
    if (this.refId === undefined) return false;
    this.refId = undefined;
    return true;
  }

  /** Select only the given element id (clears any reference selection). */
  select(id: string): void {
    const before = new Set(this.ids);
    const refCleared = this.clearReference();
    this.ids.clear();
    this.order = [];
    this.ids.add(id);
    this.order.push(id);
    if (this.ids.size !== before.size || !before.has(id) || refCleared) this.changed();
  }

  /** Select only the given reference image id (clears element selection). */
  selectReference(id: string): void {
    const hadElements = this.ids.size > 0;
    const beforeRef = this.refId;
    this.ids.clear();
    this.order = [];
    this.refId = id;
    if (hadElements || beforeRef !== id) this.changed();
  }

  /** Add id to selection (multi-select). No-op if already selected. */
  add(id: string): void {
    if (this.ids.has(id)) return;
    const beforeSize = this.ids.size;
    const refCleared = this.clearReference();
    this.ids.add(id);
    this.order.push(id);
    if (this.ids.size !== beforeSize || refCleared) this.changed();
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
    let refCleared = false;
    if (this.ids.has(id)) {
      this.ids.delete(id);
      this.order = this.order.filter((i) => i !== id);
    } else {
      refCleared = this.clearReference();
      this.ids.add(id);
      this.order.push(id);
    }
    if (this.ids.size !== beforeSize || refCleared) this.changed();
  }

  /** Replace selection with multiple ids (clears any reference selection). */
  set(ids: readonly string[]): void {
    const before = new Set(this.ids);
    const refCleared = this.clearReference();
    this.ids.clear();
    this.order = [];
    for (const id of ids) {
      this.ids.add(id);
      this.order.push(id);
    }
    const changed =
      this.ids.size !== before.size ||
      [...this.ids].some((i) => !before.has(i)) ||
      refCleared;
    if (changed) this.changed();
  }

  /** Clear all selection (elements AND reference image). */
  clear(): void {
    const hadElements = this.ids.size > 0;
    const refCleared = this.clearReference();
    if (!hadElements && !refCleared) return;
    this.ids.clear();
    this.order = [];
    this.changed();
  }

  /** Select all given ids (used by select-all). */
  selectAll(ids: readonly string[]): void {
    this.set(ids);
  }
}
