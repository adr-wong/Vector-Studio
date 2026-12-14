/**
 * host/ui/panels/tool-panel.ts — Tool panel: add elements, duplicate, delete, z-order, undo/redo.
 *
 * Strict TypeScript. No `any`.
 */

import type { DistributeScope, DocumentGraph } from '../../scene-graph/graph.js';
import type { Selection } from '../../scene-graph/selection.js';
import { ADDABLE_ELEMENT_TYPES } from '../../../shared/elements.js';

const ADD_LABELS: Record<string, string> = {
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  line: 'Line',
  path: 'Path',
  polygon: 'Polygon',
  text: 'Text',
};

/**
 * Icon strokes, copied BY HAND from Lucide (ISC — lucide-static 1.91.0)
 * per DECISIÓN #3 = B (resolved 2026-12-12): 24×24 viewBox, stroke 2,
 * `currentColor` so the glyph inherits the ghost button's
 * hover/disabled colour. Keyed by each button's exact label, so every
 * toolbar button (add / actions / arrange / the `Align ▾` trigger) gets
 * its own glyph.
 */
const ICON_PATHS: Record<string, string> = {
  Rectangle: '<rect width="18" height="18" x="3" y="3" rx="2" />',
  Ellipse: '<circle cx="12" cy="12" r="10" />',
  Line: '<path d="M5 12h14" />',
  Path:
    '<path d="m18 13-.654-4.736a4 4 0 0 0-2.756-3.266l-9.163-2.9a2 2 0 0 0-2.017.493l-.82.819a2 2 0 0 0-.492 2.017l2.9 9.163a4 4 0 0 0 3.266 2.756L13 18" />' +
    '<path d="M18.648 12.352a1.205 1.205 0 0 1 1.704 0l1.296 1.296a1.205 1.205 0 0 1 0 1.704l-6.296 6.296a1.205 1.205 0 0 1-1.704 0l-1.296-1.296a1.205 1.205 0 0 1 0-1.704z" />' +
    '<path d="m3 3 6.586 6.586" /><circle cx="11" cy="11" r="2" />',
  Polygon: '<path d="M13.73 4a2 2 0 0 0-3.46 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />',
  Text: '<path d="M12 4v16" /><path d="M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2" /><path d="M9 20h6" />',
  'Undo (Ctrl+Z)':
    '<path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11" />',
  'Redo (Ctrl+Y)':
    '<path d="m15 14 5-5-5-5" /><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5 5.5 5.5 0 0 0 9.5 20H13" />',
  Duplicate:
    '<rect width="14" height="14" x="8" y="8" rx="2" ry="2" />' +
    '<path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />',
  Delete:
    '<path d="M10 11v6" /><path d="M14 11v6" />' +
    '<path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M3 6h18" />' +
    '<path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />',
  'Bring to front':
    '<rect x="8" y="8" width="8" height="8" rx="2" />' +
    '<path d="M4 10a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2" />' +
    '<path d="M14 20a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2v-4a2 2 0 0 0-2-2" />',
  'Send to back':
    '<rect x="14" y="14" width="8" height="8" rx="2" /><rect x="2" y="2" width="8" height="8" rx="2" />' +
    '<path d="M7 14v1a2 2 0 0 0 2 2h1" /><path d="M14 7h1a2 2 0 0 1 2 2v1" />',
  Group:
    '<path d="M3 7V5c0-1.1.9-2 2-2h2" /><path d="M17 3h2c1.1 0 2 .9 2 2v2" />' +
    '<path d="M21 17v2c0 1.1-.9 2-2 2h-2" /><path d="M7 21H5c-1.1 0-2-.9-2-2v-2" />' +
    '<rect width="7" height="5" x="7" y="7" rx="1" /><rect width="7" height="5" x="10" y="12" rx="1" />',
  Ungroup:
    '<rect x="11" y="14" width="10" height="7" rx="2" /><rect x="3" y="3" width="10" height="7" rx="2" />',
  // T051: the 9 popover icons (trigger + 6 align + 2 distribute) all fill
  // the SAME centered 20×20 box (x/y 2..22) of the 24×24 viewBox, so the
  // optical footprint is uniform. The 16×16 shell below is the toolbar
  // standard and must NOT change.
  'Align ▾': '<path d="M2 2h20" /><path d="M2 12h12" /><path d="M2 22h14" />',
  // T051: each align glyph carries the guide stroke of ITS OWN label
  // (label → stroke): `Izq.` vertical line left + bars anchored left;
  // `Arriba` horizontal line top + bars anchored top; `Der.` vertical line
  // right + bars anchored right; `Abajo` horizontal line bottom + bars
  // anchored bottom; `Centro` vertical line middle (horizontal centering);
  // `Medio` horizontal line middle (vertical centering).
  'Izq.':
    '<rect width="9" height="6" x="6" y="14" rx="2" /><rect width="16" height="6" x="6" y="4" rx="2" />' +
    '<path d="M2 2v20" />',
  Arriba:
    '<rect width="6" height="16" x="4" y="6" rx="2" /><rect width="6" height="9" x="14" y="6" rx="2" />' +
    '<path d="M22 2H2" />',
  'Der.':
    '<rect width="16" height="6" x="2" y="4" rx="2" /><rect width="9" height="6" x="9" y="14" rx="2" />' +
    '<path d="M22 22V2" />',
  Abajo:
    '<rect width="6" height="16" x="4" y="2" rx="2" /><rect width="6" height="9" x="14" y="9" rx="2" />' +
    '<path d="M22 22H2" />',
  Centro:
    '<path d="M12 2v20" /><path d="M8 10H4a2 2 0 0 1-2-2V6c0-1.1.9-2 2-2h4" />' +
    '<path d="M16 10h4a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-4" />' +
    '<path d="M8 20H7a2 2 0 0 1-2-2v-2c0-1.1.9-2 2-2h1" />' +
    '<path d="M16 14h1a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-1" />',
  Medio:
    '<path d="M2 12h20" /><path d="M10 16v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-4" />' +
    '<path d="M10 8V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v4" />' +
    '<path d="M20 16v1a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2v-1" />' +
    '<path d="M14 8V7c0-1.1.9-2 2-2h2a2 2 0 0 1 2 2v1" />',
  'Distribuir horizontal':
    '<rect width="6" height="14" x="2" y="5" rx="2" /><rect width="6" height="10" x="16" y="7" rx="2" />' +
    '<path d="M19 22v-5" /><path d="M19 7V2" /><path d="M5 22v-3" /><path d="M5 5V2" />',
  'Distribuir vertical':
    '<path d="M5 19H2" /><path d="M7 5H2" /><path d="M22 19h-3" /><path d="M22 5h-5" />' +
    '<rect x="5" y="16" width="14" height="6" rx="2" /><rect x="7" y="2" width="10" height="6" rx="2" />',
};

/** The spec's shared icon shell: 16×16 render, no fill, `currentColor`. */
function iconSvg(label: string): string {
  return (
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    `${ICON_PATHS[label]}</svg>`
  );
}

export interface ToolPanelOptions {
  container: HTMLElement;
  /**
   * B2 (T-S3): starts a click-by-click drawing session for the Polygon
   * button instead of inserting the default hexagon. When it is not wired
   * (other hosts, unit tests) the button keeps its original behavior —
   * insert the element with default properties and select it (spec 02:21).
   */
  onStartPolygonDraw?: () => void;
  /**
   * B3 fase 1 (T-S5): starts a click-by-click drawing session for the Path
   * button instead of inserting the default `d`. Same contract as
   * `onStartPolygonDraw`: when it is not wired (other hosts, unit tests) the
   * button keeps its original behavior — insert the element with default
   * properties and select it (spec 02:21). Straight segments only (M/L/Z).
   */
  onStartPathDraw?: () => void;
  /**
   * B2 (T-S4): fired by EVERY add-element button before its own action, so
   * switching tools deactivates an active drawing session first (wired to
   * `canvas.cancelDraw()` in app.ts). Optional: without it (other hosts,
   * unit tests) the panel behaves exactly as before.
   */
  onToolChange?: () => void;
}

const STRIP_STYLE_ID = 'vs-tool-panel-strip-style';

/**
 * Horizontal-strip orientation styles (UI redesign T3, Option A + T-V4
 * ticket 033): while the panel is mounted in the shell's `#vs-toolbar`
 * strip above the canvas, lay its sections out on ONE row
 * (`flex-wrap: nowrap` — no group gets its own row anymore) of ghost
 * buttons, and let the empty section dividers render as vertical
 * hairlines (as plain flex items they would collapse to 0 width).
 *
 * Scoped to `#vs-toolbar` so the panel keeps its default vertical layout
 * anywhere else (unit tests, other hosts) — the class API is untouched,
 * these are styles only. `!important` is required because the panel sets
 * its layout inline. The root's own padding lives in `.vs-tool-root`
 * (below): the old `padding: 8px 12px !important` override existed only
 * to beat the inline card padding that T-V4 deletes, and it would push
 * the strip past the 40px height budget of the T-V4 acceptance.
 *
 * `.vs-tool-root` is deliberately NOT scoped to `#vs-toolbar`: it is the
 * root's base style, injected always so hosts that mount the panel
 * outside the strip (unit tests) get the same one-row base.
 */
const STRIP_CSS = `
  #vs-toolbar > div {
    flex-direction: row !important;
    flex-wrap: nowrap !important;
    align-items: center !important;
    gap: 8px !important;
  }
  #vs-toolbar > div > div {
    flex-direction: row !important;
    flex-wrap: nowrap !important;
    align-items: center !important;
    gap: 6px !important;
  }
  #vs-toolbar > div > div > div {
    display: flex !important;
    flex-direction: row !important;
    flex-wrap: nowrap !important;
    align-items: center !important;
    gap: 6px !important;
  }
  #vs-toolbar > div > div:empty {
    border-top: none !important;
    width: 1px !important;
    align-self: stretch !important;
    background: var(--vs-border-strong) !important;
  }
  .vs-tool-root { display: flex; flex-direction: row; align-items: center; gap: 8px; padding: 4px 8px; background: transparent; border: none; border-radius: 0; min-width: 200px; flex-wrap: nowrap; }
`;

/** Inject the strip stylesheet once (idempotent). */
function ensureStripStyles(): void {
  if (document.getElementById(STRIP_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STRIP_STYLE_ID;
  style.textContent = STRIP_CSS;
  document.head.appendChild(style);
}

export class ToolPanel {
  private readonly container: HTMLElement;
  private readonly root: HTMLElement;

  private graph: DocumentGraph;
  private selection: Selection;
  /** B2 (T-S3): see ToolPanelOptions.onStartPolygonDraw. */
  private readonly onStartPolygonDraw?: () => void;
  /** B3 (T-S5): see ToolPanelOptions.onStartPathDraw. */
  private readonly onStartPathDraw?: () => void;
  /** B2 (T-S4): see ToolPanelOptions.onToolChange. */
  private readonly onToolChange?: () => void;

  constructor(options: ToolPanelOptions, graph: DocumentGraph, selection: Selection) {
    this.container = options.container;
    this.graph = graph;
    this.selection = selection;
    this.onStartPolygonDraw = options.onStartPolygonDraw;
    this.onStartPathDraw = options.onStartPathDraw;
    this.onToolChange = options.onToolChange;

    ensureStripStyles();

    this.root = document.createElement('div');
    // T-V4 (ticket 033): the gray card is gone — the root is the strip
    // itself (one row, transparent, no border/radius); base styles come
    // from `.vs-tool-root` (STRIP_CSS, injected always).
    this.root.className = 'vs-tool-root';

    this.build();
    this.container.appendChild(this.root);

    // Reflect selection changes (disable delete when nothing selected).
    this.graph.addEventListener('selectionchange', () => this.updateActions());
    this.graph.addEventListener('change', () => this.updateActions());
    this.updateActions();
  }

  private build(): void {
    // T-V4: no card title and no group labels ("Tools" / "Add element" /
    // "Actions" / "Organizar" are gone) — the strip reads as one row of
    // ghost icon buttons split by the empty-section hairline dividers.

    // Add element section (the wrapper is kept: STRIP_CSS keys off its depth).
    const addSection = document.createElement('div');
    addSection.style.cssText = 'display: flex; flex-direction: column; gap: 6px;';

    const btns = document.createElement('div');
    btns.style.cssText = 'display: grid; grid-template-columns: 1fr 1fr; gap: 6px;';
    for (const type of ADDABLE_ELEMENT_TYPES) {
      const label = ADD_LABELS[type];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vs-btn';
      btn.title = label;
      // icon → sr-only label (exact text = the test contract with
      // tool-panel.test.ts: `textContent === "Rectangle"` etc.).
      btn.insertAdjacentHTML(
        'afterbegin',
        `${iconSvg(label)}<span class="vs-sr-only">${label}</span>`,
      );
      btn.addEventListener('click', () => {
        // B2 (T-S4): picking any add tool deactivates an active draw session
        // first (the hook runs BEFORE the button's own action).
        this.onToolChange?.();
        // B2 (T-S3): with the hook wired the Polygon button enters the drawing
        // mode instead of inserting anything; without it (spec 02:21) it
        // inserts the default hexagon exactly as before.
        if (type === 'polygon' && this.onStartPolygonDraw) {
          this.onStartPolygonDraw();
          return;
        }
        // B3 (T-S5): with the hook wired the Path button enters the drawing
        // mode instead of inserting anything; without it (spec 02:21) it
        // inserts the default path exactly as before.
        if (type === 'path' && this.onStartPathDraw) {
          this.onStartPathDraw();
          return;
        }
        const el = this.graph.addElement(type);
        this.selection.select(el.id);
      });
      btns.appendChild(btn);
    }
    addSection.appendChild(btns);
    this.root.appendChild(addSection);

    // Divider.
    const div = document.createElement('div');
    div.style.cssText = 'border-top: 1px solid #cbd5e1; margin: 8px 0;';
    this.root.appendChild(div);

    const actions = document.createElement('div');
    actions.style.cssText = 'display: flex; flex-direction: column; gap: 5px;';
    this.root.appendChild(actions);

    const makeBtn = (label: string, handler: () => void, disabled = false): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'vs-btn';
      b.title = label;
      b.disabled = disabled;
      // icon → sr-only label (textContent stays EXACTLY `label`).
      b.insertAdjacentHTML(
        'afterbegin',
        `${iconSvg(label)}<span class="vs-sr-only">${label}</span>`,
      );
      b.addEventListener('click', handler);
      actions.appendChild(b);
      return b;
    };

    this.btnUndo = makeBtn('Undo (Ctrl+Z)', () => this.graph.undo());
    this.btnRedo = makeBtn('Redo (Ctrl+Y)', () => this.graph.redo());
    this.btnDuplicate = makeBtn(
      'Duplicate',
      () => {
        // Duplicate the WHOLE selection (Phase 4.6 A4): one transaction → one
        // undo; the fresh copies become the new selection.
        const ids = this.selection.idsSnapshot;
        if (ids.length === 0) return;
        const copies: string[] = [];
        this.graph.beginTransaction();
        for (const id of ids) {
          const copy = this.graph.duplicateElement(id);
          if (copy) copies.push(copy.id);
        }
        this.graph.commitTransaction();
        if (copies.length > 0) this.selection.set(copies);
      },
      this.selection.isEmpty,
    );
    this.btnDelete = makeBtn(
      'Delete',
      () => {
        // Delete the WHOLE selection (Phase 4.6 A4): one transaction → one undo.
        const ids = this.selection.idsSnapshot;
        if (ids.length === 0) return;
        this.graph.beginTransaction();
        for (const id of ids) {
          this.graph.removeElement(id);
        }
        this.graph.commitTransaction();
        this.selection.clear();
      },
      this.selection.isEmpty,
    );
    this.btnFront = makeBtn(
      'Bring to front',
      () => {
        const id = this.selection.primary;
        if (!id) return;
        this.graph.bringToFront(id);
      },
      this.selection.isEmpty,
    );
    this.btnBack = makeBtn(
      'Send to back',
      () => {
        const id = this.selection.primary;
        if (!id) return;
        this.graph.sendToBack(id);
      },
      this.selection.isEmpty,
    );
    this.btnGroup = makeBtn(
      'Group',
      () => {
        const ids = this.selection.idsSnapshot;
        if (ids.length < 2) return;
        const groupId = this.graph.groupElements(ids);
        if (groupId) this.selection.select(groupId);
      },
      this.selection.isEmpty || this.selection.size < 2,
    );
    const primaryId = this.selection.primary;
    const isGroupSel = primaryId ? this.graph.getElement(primaryId)?.type === 'group' : false;
    this.btnUngroup = makeBtn(
      'Ungroup',
      () => {
        const id = this.selection.primary;
        if (!id) return;
        const target = this.graph.getElement(id);
        if (!target || target.type !== 'group') return;
        this.graph.ungroupElement(id);
      },
      this.selection.isEmpty || !isGroupSel,
    );

    // Arrange — align / distribute (Phase 4.6 B1 + B2): re-homed by the UI
    // redesign into the horizontal `#vs-toolbar` strip, and folded into the
    // `Align ▾` popover by T-V4 (ticket 033, rama A / DECISIÓN #4). The group
    // keeps its own `vs-tool-arrange` wrapper, appended to the root last, as
    // before; only its inner shape changed (no "Organizar" label anymore).
    const arrangeDivider = document.createElement('div');
    arrangeDivider.style.cssText = 'border-top: 1px solid #cbd5e1; margin: 8px 0;';
    this.root.appendChild(arrangeDivider);

    const arrangeWrap = document.createElement('div');
    arrangeWrap.classList.add('vs-tool-arrange');
    arrangeWrap.style.cssText = 'display: flex; flex-direction: column; gap: 6px;';

    // (i) Trigger: visible text is the literal from the brief.
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'vs-btn';
    trigger.textContent = 'Align ▾';
    trigger.title = 'Organizar';
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.insertAdjacentHTML('afterbegin', iconSvg('Align ▾'));
    // DECISIÓN #4 (2026-12-12): the trigger is disabled with <2 selected,
    // exactly like the 8 controls it opens. It joins `arrangeBtns` so the
    // existing `updateActions()` drives it — its disabled/opacity logic is
    // NOT touched (NO tocar).
    trigger.disabled = true;
    this.arrangeBtns.push(trigger);

    // (ii) Popover: the 8 arrange controls move in here untouched (they keep
    // their visible labels — the popover has room for them, unlike the strip).
    const popover = document.createElement('div');
    popover.className = 'vs-popover';
    popover.hidden = true;

    // Outside click / Escape close the popover. The listeners are paired
    // (added on open, removed on close) so a closed popover never leaves a
    // handler behind. `onOutsideClick` ignores the trigger itself: that same
    // click reaches `document` right after it opened the popover.
    const onOutsideClick = (ev: MouseEvent): void => {
      const target = ev.target;
      if (target instanceof Node && !alignWrap.contains(target)) setPopoverOpen(false);
    };
    const onEscape = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') setPopoverOpen(false);
    };
    const setPopoverOpen = (open: boolean): void => {
      popover.hidden = !open;
      trigger.setAttribute('aria-expanded', String(open));
      if (open) {
        document.addEventListener('click', onOutsideClick);
        document.addEventListener('keydown', onEscape);
      } else {
        document.removeEventListener('click', onOutsideClick);
        document.removeEventListener('keydown', onEscape);
      }
    };
    trigger.addEventListener('click', () => setPopoverOpen(popover.hidden));

    const makeArrangeBtn = (
      parent: HTMLElement,
      label: string,
      title: string,
      handler: () => void,
    ): void => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'vs-btn';
      b.textContent = label;
      b.title = title;
      // Disabled until updateActions() sees ≥2 selected elements.
      b.disabled = true;
      // Icon first; the label stays VISIBLE text (textContent contract with
      // tool-panel.test.ts: exactly "Izq." / "Distribuir horizontal" / …).
      b.insertAdjacentHTML('afterbegin', iconSvg(label));
      b.addEventListener('click', handler);
      parent.appendChild(b);
      this.arrangeBtns.push(b);
    };

    const alignGrid = 'display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px;';

    // Horizontal align: left / center / right.
    const alignH = document.createElement('div');
    alignH.style.cssText = alignGrid;
    popover.appendChild(alignH);
    makeArrangeBtn(alignH, 'Izq.', 'Alinear a la izquierda', () => {
      this.graph.alignElements(this.selection.idsSnapshot, 'left');
    });
    makeArrangeBtn(alignH, 'Centro', 'Alinear al centro (horizontal)', () => {
      this.graph.alignElements(this.selection.idsSnapshot, 'center');
    });
    makeArrangeBtn(alignH, 'Der.', 'Alinear a la derecha', () => {
      this.graph.alignElements(this.selection.idsSnapshot, 'right');
    });

    // Vertical align: top / middle / bottom.
    const alignV = document.createElement('div');
    alignV.style.cssText = alignGrid;
    popover.appendChild(alignV);
    makeArrangeBtn(alignV, 'Arriba', 'Alinear arriba', () => {
      this.graph.alignElements(this.selection.idsSnapshot, 'top');
    });
    makeArrangeBtn(alignV, 'Medio', 'Alinear al medio (vertical)', () => {
      this.graph.alignElements(this.selection.idsSnapshot, 'middle');
    });
    makeArrangeBtn(alignV, 'Abajo', 'Alinear abajo', () => {
      this.graph.alignElements(this.selection.idsSnapshot, 'bottom');
    });

    // Distribute: horizontal + vertical (the graph needs ≥3 elements).
    //
    // Distribute scope (ticket T029): selection space (default) vs the whole
    // page. Local popover state — it survives open/close (same DOM node) but
    // is not persisted between sessions; only the two Distribuir buttons read
    // it. The active option is marked with `aria-pressed` + the existing
    // `.vs-btn--outline` variant (no new styles).
    let distributeScope: DistributeScope = 'selection';

    const scopeLabel = document.createElement('div');
    scopeLabel.className = 'vs-section-title';
    scopeLabel.textContent = 'Ámbito';
    popover.appendChild(scopeLabel);

    const scopeRow = document.createElement('div');
    scopeRow.style.cssText = 'display: grid; grid-template-columns: 1fr 1fr; gap: 6px;';
    popover.appendChild(scopeRow);

    const scopeButtons: Array<{ scope: DistributeScope; btn: HTMLButtonElement }> = [];
    const setScope = (next: DistributeScope): void => {
      distributeScope = next;
      for (const entry of scopeButtons) {
        const active = entry.scope === next;
        entry.btn.setAttribute('aria-pressed', String(active));
        entry.btn.classList.toggle('vs-btn--outline', active);
      }
    };
    for (const scope of ['selection', 'page'] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'vs-btn';
      b.textContent = scope === 'selection' ? 'Selección' : 'Página';
      b.title =
        scope === 'selection'
          ? 'Distribuir en el espacio de la selección'
          : 'Distribuir en toda la página';
      b.addEventListener('click', () => setScope(scope));
      scopeButtons.push({ scope, btn: b });
      scopeRow.appendChild(b);
    }
    setScope('selection'); // default: selection scope

    const distributeBtns = document.createElement('div');
    distributeBtns.style.cssText = 'display: grid; grid-template-columns: 1fr; gap: 6px;';
    popover.appendChild(distributeBtns);
    makeArrangeBtn(
      distributeBtns,
      'Distribuir horizontal',
      'Distribuir horizontalmente (mín. 3 elementos)',
      () => {
        this.graph.distributeElements(
          [...this.selection.idsSnapshot],
          'horizontal',
          distributeScope,
        );
      },
    );
    makeArrangeBtn(
      distributeBtns,
      'Distribuir vertical',
      'Distribuir verticalmente (mín. 3 elementos)',
      () => {
        this.graph.distributeElements([...this.selection.idsSnapshot], 'vertical', distributeScope);
      },
    );

    const alignWrap = document.createElement('div');
    alignWrap.className = 'vs-align-wrap';
    alignWrap.appendChild(trigger);
    alignWrap.appendChild(popover);
    arrangeWrap.appendChild(alignWrap);
    this.root.appendChild(arrangeWrap);

    // Expose for external wiring (export / import).
    (this.root as HTMLElement & { _panel?: ToolPanel })._panel = this;
  }

  private btnUndo!: HTMLButtonElement;
  private btnRedo!: HTMLButtonElement;
  private btnDuplicate!: HTMLButtonElement;
  private btnDelete!: HTMLButtonElement;
  private btnFront!: HTMLButtonElement;
  private btnBack!: HTMLButtonElement;
  private btnGroup!: HTMLButtonElement;
  private btnUngroup!: HTMLButtonElement;
  /**
   * Arrange group buttons (Phase 4.6 B1): the `Align ▾` trigger (DECISIÓN
   * #4: disabled with <2 selected) + 6 align + 2 distribute. All of them are
   * enabled only with ≥2 selected elements.
   */
  private readonly arrangeBtns: HTMLButtonElement[] = [];

  private updateActions(): void {
    const empty = this.selection.isEmpty;
    const primary = this.selection.primary;
    const el = primary ? this.graph.getElement(primary) : undefined;
    const isGroup = el ? el.type === 'group' : false;
    // Align/distribute need a real multi-selection (0 or 1 elements → off;
    // a reference-only selection has size 0 → off as well).
    const canArrange = this.selection.size >= 2;

    this.btnUndo.disabled = !this.graph.canUndo;
    this.btnRedo.disabled = !this.graph.canRedo;
    this.btnDuplicate.disabled = empty;
    this.btnDelete.disabled = empty;
    this.btnFront.disabled = empty;
    this.btnBack.disabled = empty;
    this.btnGroup.disabled = empty || this.selection.size < 2;
    this.btnUngroup.disabled = empty || !isGroup;
    for (const b of this.arrangeBtns) b.disabled = !canArrange;

    for (const b of [
      this.btnUndo,
      this.btnRedo,
      this.btnDuplicate,
      this.btnDelete,
      this.btnFront,
      this.btnBack,
      this.btnGroup,
      this.btnUngroup,
      ...this.arrangeBtns,
    ]) {
      if (b.disabled) {
        b.style.opacity = '0.5';
        b.style.cursor = 'not-allowed';
      } else {
        b.style.opacity = '1';
        b.style.cursor = 'pointer';
      }
    }
  }

  /** Get the underlying root element (for layout). */
  getElement(): HTMLElement {
    return this.root;
  }
}
