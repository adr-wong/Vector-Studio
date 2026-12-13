/**
 * host/ui/panels/animation-editor.ts — "Animaciones" section of the property
 * inspector: per-element animation list, add/edit form, and delete controls.
 *
 * ALL five animation types (translate, scale, rotate, opacity, color) are
 * enabled per the phase-03 strategy: opacity shipped end-to-end first and the
 * remaining types build on that proven base. The form swaps its per-type value
 * fields when Tipo changes; timing fields (Duración, Delay, Repetir+Infinito,
 * Ida y vuelta, Easing) are shared by every type.
 *
 * Every mutation goes through the DocumentGraph animation API — the editor
 * never touches the document directly, so one Guardar/Eliminar click is
 * exactly one history entry and element `properties` are never modified.
 * Validation is delegated to `validateAnimation` (never duplicated here).
 *
 * Strict TypeScript. No `any`.
 */

import type { DocumentGraph } from '../../scene-graph/graph.js';
import type {
  Animation,
  AnimationDraft,
  AnimationEasing,
  AnimationTiming,
  AnimationType,
  Element,
} from '../../../shared/model.js';
import type { Point } from '../../../shared/geometry/points.js';
import { validateAnimation } from '../../../shared/animation.js';
import { getElementBounds } from '../../scene-graph/transform.js';

const INPUT_STYLE = `
  padding: 4px 6px;
  font-size: 12px;
  border: 1px solid #94a3b8;
  border-radius: 6px;
  width: 100%;
`;

const BTN_STYLE = `
  padding: 4px 6px;
  font-size: 12px;
  border: 1px solid #94a3b8;
  border-radius: 6px;
  background: #ffffff;
  cursor: pointer;
`;

const LABEL_STYLE = 'font-size: 12px; color: #475569; font-weight: 600;';

/** Inline label style shared by the timing checkboxes (Infinito, Ida y vuelta). */
const CHECK_LABEL_STYLE =
  'display: flex; gap: 4px; align-items: center; font-size: 12px; color: #475569; white-space: nowrap;';

/** Short Spanish list-row labels for every animation type. */
const TYPE_LABELS: Record<AnimationType, string> = {
  translate: 'Mover',
  scale: 'Escalar',
  rotate: 'Rotar',
  opacity: 'Opacidad',
  color: 'Color',
};

/**
 * Tipo select options: value = model key, text = Spanish UI label.
 * All five types are now enabled per the phase-03 strategy (opacity was the
 * first end-to-end type; translate/scale/rotate/color build on that base).
 */
const TYPE_OPTIONS: ReadonlyArray<readonly [AnimationType, string]> = [
  ['translate', 'Mover'],
  ['scale', 'Escalar'],
  ['rotate', 'Rotar'],
  ['opacity', 'Opacidad (fundido)'],
  ['color', 'Color'],
];

/** Color animation property options: value = model key, text = Spanish label. */
const COLOR_PROPERTY_OPTIONS: ReadonlyArray<readonly ['fill' | 'stroke', string]> = [
  ['fill', 'Relleno'],
  ['stroke', 'Borde'],
];

/** Easing options: value = model key, text = Spanish UI label. */
const EASING_OPTIONS: ReadonlyArray<readonly [AnimationEasing, string]> = [
  ['linear', 'Lineal'],
  ['ease', 'Suave'],
  ['ease-in', 'Entrada'],
  ['ease-out', 'Salida'],
  ['ease-in-out', 'Entrada/Salida'],
];

/** Form defaults for a brand-new animation. */
const DEFAULT_TIMING: AnimationTiming = {
  durationMs: 1000,
  delayMs: 0,
  repeat: 1,
  easing: 'ease',
};

/** Scale point for a row label: `2` when uniform (sx === sy), else `sx,sy`. */
function formatScale(point: Point): string {
  return point.x === point.y ? String(point.x) : `${point.x},${point.y}`;
}

export class AnimationEditor {
  private readonly graph: DocumentGraph;
  private readonly root: HTMLDivElement;
  private readonly list: HTMLDivElement;
  private readonly addBtn: HTMLButtonElement;
  private readonly form: HTMLDivElement;
  private readonly typeSelect: HTMLSelectElement;
  private readonly valueArea: HTMLDivElement;
  private readonly durationInput: HTMLInputElement;
  private readonly delayInput: HTMLInputElement;
  private readonly repeatInput: HTMLInputElement;
  private readonly infiniteInput: HTMLInputElement;
  private readonly alternateInput: HTMLInputElement;
  private readonly alternateHint: HTMLDivElement;
  private readonly easingSelect: HTMLSelectElement;
  private readonly errors: HTMLDivElement;
  private readonly saveBtn: HTMLButtonElement;
  private readonly cancelBtn: HTMLButtonElement;

  /**
   * Reads the current per-type value area into a complete draft (timing
   * included). Rebuilt by {@link buildValueFields} for the active Tipo;
   * `null` when no layout is active (form never opened).
   */
  private draftReader: (() => AnimationDraft) | null = null;

  private elementId: string | null = null;
  private editingId: string | null = null; // null = "Añadir" mode
  private locked = false;
  /**
   * bbox center of the refreshed element (T-B1): the default rotation
   * pivot shown in the Centro X/Y fields and written back by the «Centro»
   * button. Refreshed with the selection; {0,0} only before the first
   * refresh (the form cannot be opened without one).
   */
  private pivotDefault: Point = { x: 0, y: 0 };

  constructor(parent: HTMLElement, graph: DocumentGraph) {
    this.graph = graph;

    this.root = document.createElement('div');
    this.root.id = 'vs-animation-editor';
    this.root.style.cssText = 'display: none; flex-direction: column; gap: 8px;';

    const title = document.createElement('h4');
    title.textContent = 'Animaciones';
    title.className = 'vs-section-title';
    this.root.appendChild(title);

    this.list = document.createElement('div');
    this.list.id = 'vs-anim-list';
    this.list.style.cssText = 'display: flex; flex-direction: column; gap: 4px;';
    this.root.appendChild(this.list);

    this.addBtn = document.createElement('button');
    this.addBtn.type = 'button';
    this.addBtn.id = 'vs-anim-add';
    this.addBtn.textContent = 'Añadir animación';
    this.addBtn.style.cssText = BTN_STYLE;
    this.addBtn.addEventListener('click', () => this.openForm(null));
    this.root.appendChild(this.addBtn);

    this.form = document.createElement('div');
    this.form.id = 'vs-anim-form';
    this.form.style.cssText = `
      display: none;
      flex-direction: column;
      gap: 6px;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 8px;
      background: #ffffff;
    `;
    this.root.appendChild(this.form);

    this.typeSelect = document.createElement('select');
    this.typeSelect.id = 'vs-anim-type';
    this.typeSelect.style.cssText = INPUT_STYLE;
    // All five animation types are enabled per the phase-03 strategy (opacity
    // shipped end-to-end first; translate/scale/rotate/color build on it).
    for (const [value, text] of TYPE_OPTIONS) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      this.typeSelect.appendChild(option);
    }
    // Swapping Tipo inside the open form swaps the value fields: the new type
    // starts from its own from/to defaults; Guardar then builds a draft of the
    // selected type, which graph.updateAnimation handles.
    this.typeSelect.addEventListener('change', () => {
      this.buildValueFields(this.typeSelect.value, null);
    });
    this.field(this.form, 'Tipo', this.typeSelect);

    // Per-type value fields (translate/scale points, rotate degrees + the
    // T-B1 rotation pivot Centro X/Y, opacity 0..1, color property + colors)
    // live here and are rebuilt on Tipo change.
    this.valueArea = document.createElement('div');
    this.valueArea.id = 'vs-anim-values';
    this.valueArea.style.cssText = 'display: flex; flex-direction: column; gap: 6px;';
    this.form.appendChild(this.valueArea);

    this.durationInput = this.numberInput('vs-anim-duration', '1', '1');
    this.field(this.form, 'Duración (ms)', this.durationInput);

    this.delayInput = this.numberInput('vs-anim-delay', '1', '0');
    this.field(this.form, 'Delay (ms)', this.delayInput);

    // Repetir: number ≥ 1 + "Infinito" checkbox (checking disables the number).
    this.repeatInput = this.numberInput('vs-anim-repeat', '1', '1');
    this.repeatInput.style.cssText = INPUT_STYLE + ' flex: 1;';
    this.infiniteInput = document.createElement('input');
    this.infiniteInput.type = 'checkbox';
    this.infiniteInput.id = 'vs-anim-infinite';
    this.infiniteInput.addEventListener('change', () => {
      this.repeatInput.disabled = this.infiniteInput.checked || this.locked;
    });
    const repeatField = document.createElement('div');
    repeatField.style.cssText = 'display: flex; flex-direction: column; gap: 4px;';
    const repeatLab = document.createElement('label');
    repeatLab.textContent = 'Repetir';
    repeatLab.style.cssText = LABEL_STYLE;
    const repeatRow = document.createElement('div');
    repeatRow.style.cssText = 'display: flex; gap: 8px; align-items: center;';
    const infiniteLabel = document.createElement('label');
    infiniteLabel.style.cssText = CHECK_LABEL_STYLE;
    infiniteLabel.appendChild(this.infiniteInput);
    infiniteLabel.appendChild(document.createTextNode('Infinito'));
    repeatRow.appendChild(this.repeatInput);
    repeatRow.appendChild(infiniteLabel);
    repeatField.appendChild(repeatLab);
    repeatField.appendChild(repeatRow);
    this.form.appendChild(repeatField);

    // «Ida y vuelta» (alternate, plan/animation-improvements.md T-A4): opt-in
    // vaivén A→B→A, same checkbox pattern as Infinito. While it is active,
    // `durationMs` is the FULL cycle (out + return) — the hint below documents
    // that semantics in the UI and is shown only when the box is checked.
    this.alternateInput = document.createElement('input');
    this.alternateInput.type = 'checkbox';
    this.alternateInput.id = 'vs-anim-alternate';
    this.alternateHint = document.createElement('div');
    this.alternateHint.id = 'vs-anim-alternate-hint';
    this.alternateHint.textContent = 'Ida y vuelta: duración = ciclo completo (ida + vuelta)';
    this.alternateHint.style.cssText = 'display: none; font-size: 12px; color: var(--vs-muted);';
    this.alternateInput.addEventListener('change', () => this.syncAlternateHint());
    const alternateLabel = document.createElement('label');
    alternateLabel.style.cssText = CHECK_LABEL_STYLE;
    alternateLabel.appendChild(this.alternateInput);
    alternateLabel.appendChild(document.createTextNode('Ida y vuelta'));
    const alternateField = document.createElement('div');
    alternateField.style.cssText = 'display: flex; flex-direction: column; gap: 4px;';
    alternateField.appendChild(alternateLabel);
    alternateField.appendChild(this.alternateHint);
    this.form.appendChild(alternateField);

    this.easingSelect = document.createElement('select');
    this.easingSelect.id = 'vs-anim-easing';
    this.easingSelect.style.cssText = INPUT_STYLE;
    for (const [value, text] of EASING_OPTIONS) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      this.easingSelect.appendChild(option);
    }
    this.field(this.form, 'Easing', this.easingSelect);

    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display: flex; gap: 6px;';
    this.saveBtn = document.createElement('button');
    this.saveBtn.type = 'button';
    this.saveBtn.id = 'vs-anim-save';
    this.saveBtn.textContent = 'Guardar';
    this.saveBtn.style.cssText = BTN_STYLE;
    this.saveBtn.addEventListener('click', () => this.onSave());
    this.cancelBtn = document.createElement('button');
    this.cancelBtn.type = 'button';
    this.cancelBtn.id = 'vs-anim-cancel';
    this.cancelBtn.textContent = 'Cancelar';
    this.cancelBtn.style.cssText = BTN_STYLE;
    this.cancelBtn.addEventListener('click', () => this.closeForm());
    btnRow.appendChild(this.saveBtn);
    btnRow.appendChild(this.cancelBtn);
    this.form.appendChild(btnRow);

    // Validation errors, rendered in red below the form fields.
    this.errors = document.createElement('div');
    this.errors.id = 'vs-anim-errors';
    this.errors.style.cssText = 'display: flex; flex-direction: column; gap: 2px;';
    this.form.appendChild(this.errors);

    parent.appendChild(this.root);
  }

  /**
   * Rebuild the section from the given element (null hides it: no selection
   * or a selected reference image). An open form for a DIFFERENT element is
   * closed; for the same element an in-progress draft is kept (graph `change`
   * events rebuild the list without wiping the form).
   */
  refresh(el: Element | null): void {
    if (!el) {
      this.elementId = null;
      this.locked = false;
      this.closeForm();
      this.root.style.display = 'none';
      return;
    }
    if (el.id !== this.elementId) {
      this.closeForm(); // draft belonged to the previously selected element
    }
    this.elementId = el.id;
    this.locked = el.locked;
    const bounds = getElementBounds(el);
    this.pivotDefault = { x: bounds.centerX, y: bounds.centerY };
    this.root.style.display = 'flex';
    this.rebuildList();
    this.applyLocked();
  }

  /* ------------------------------------------------------------------ */
  /* List                                                               */
  /* ------------------------------------------------------------------ */

  private rebuildList(): void {
    while (this.list.firstChild) this.list.removeChild(this.list.firstChild);
    const id = this.elementId;
    const animations = id ? this.graph.getAnimations(id) : [];

    if (animations.length === 0) {
      const empty = document.createElement('div');
      empty.textContent = 'Sin animaciones';
      empty.style.cssText = 'color: #64748b; font-size: 12px; font-style: italic;';
      this.list.appendChild(empty);
      return;
    }

    for (const anim of animations) {
      const row = document.createElement('div');
      row.className = 'vs-anim-row';
      row.style.cssText = 'display: flex; gap: 6px; align-items: center;';

      const label = document.createElement('span');
      label.style.cssText = 'flex: 1; font-size: 12px; color: #334155;';
      label.textContent = this.rowLabel(anim);
      row.appendChild(label);

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'vs-anim-edit';
      editBtn.textContent = 'Editar';
      editBtn.style.cssText = BTN_STYLE;
      // All five types have a form now (phase-03 strategy) — only locking
      // gates editing, not the animation type.
      editBtn.disabled = this.locked;
      editBtn.addEventListener('click', () => this.openForm(anim));
      row.appendChild(editBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'vs-anim-delete';
      delBtn.textContent = 'Eliminar';
      delBtn.style.cssText = BTN_STYLE;
      delBtn.disabled = this.locked;
      delBtn.addEventListener('click', () => this.onDelete(anim.id));
      row.appendChild(delBtn);

      this.list.appendChild(row);
    }
  }

  /**
   * One short line per type:
   * `Mover 0,0→100,0 · 1000ms · ×infinito`, `Escalar 1→2 · …`,
   * `Rotar 0°→90° · …`, `Color #ff0000→#0000ff · …`, `Opacidad · …`,
   * plus ` · ida y vuelta` when `timing.alternate` is on (T-A4).
   */
  private rowLabel(anim: Animation): string {
    const repeat = anim.timing.repeat === 'infinite' ? '×infinito' : `×${anim.timing.repeat}`;
    const alternate = anim.timing.alternate === true ? ' · ida y vuelta' : '';
    const tail = `${anim.timing.durationMs}ms · ${repeat}${alternate}`;
    const head = TYPE_LABELS[anim.type];
    switch (anim.type) {
      case 'translate':
        return `${head} ${anim.from.x},${anim.from.y}→${anim.to.x},${anim.to.y} · ${tail}`;
      case 'scale':
        return `${head} ${formatScale(anim.from)}→${formatScale(anim.to)} · ${tail}`;
      case 'rotate':
        return `${head} ${anim.from}°→${anim.to}° · ${tail}`;
      case 'color':
        return `${head} ${anim.from}→${anim.to} · ${tail}`;
      case 'opacity':
        return `${head} · ${tail}`;
    }
  }

  private applyLocked(): void {
    this.addBtn.disabled = this.locked;
    const controls = this.form.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLButtonElement
    >('input, select, button');
    controls.forEach((control) => {
      if (control === this.repeatInput) {
        control.disabled = this.locked || this.infiniteInput.checked;
      } else {
        control.disabled = this.locked;
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Form                                                               */
  /* ------------------------------------------------------------------ */

  /** Show the form: add mode (`anim` null) or pre-filled edit mode for ANY type. */
  private openForm(anim: Animation | null): void {
    if (this.locked) return;
    this.editingId = anim !== null ? anim.id : null;
    // Add mode opens on the opacity fade; edit mode opens on the animation's
    // own type with that type's field layout, pre-filled from its values.
    const type: AnimationType = anim !== null ? anim.type : 'opacity';
    this.typeSelect.value = type;
    this.buildValueFields(type, anim);
    const timing = anim !== null ? anim.timing : DEFAULT_TIMING;
    this.durationInput.value = String(timing.durationMs);
    this.delayInput.value = String(timing.delayMs);
    const infinite = timing.repeat === 'infinite';
    this.infiniteInput.checked = infinite;
    this.repeatInput.value = infinite ? '1' : String(timing.repeat);
    this.repeatInput.disabled = infinite || this.locked;
    this.alternateInput.checked = timing.alternate === true;
    this.syncAlternateHint();
    this.easingSelect.value = timing.easing;
    this.showErrors([]);
    this.form.style.display = 'flex';
  }

  private closeForm(): void {
    this.editingId = null;
    this.form.style.display = 'none';
    this.showErrors([]);
  }

  /** The cycle-semantics note is visible only while «Ida y vuelta» is on. */
  private syncAlternateHint(): void {
    this.alternateHint.style.display = this.alternateInput.checked ? 'block' : 'none';
  }

  private onSave(): void {
    const id = this.elementId;
    if (!id) return;
    if (this.locked) {
      this.showErrors(['Elemento bloqueado']);
      return;
    }
    const draft = this.buildDraft();
    if (!draft) return; // buildDraft already rendered the type error
    const errors = validateAnimation(draft);
    if (errors.length > 0) {
      this.showErrors(errors);
      return;
    }
    const saved =
      this.editingId !== null
        ? this.graph.updateAnimation(id, this.editingId, draft)
        : this.graph.addAnimation(id, draft);
    if (saved === null) {
      // Graph refused (missing/locked/invalid): generic message, no mutation.
      this.showErrors(['No se pudo guardar la animación']);
      return;
    }
    this.closeForm();
    this.rebuildList();
  }

  private onDelete(animId: string): void {
    const id = this.elementId;
    if (!id) return;
    this.graph.removeAnimation(id, animId);
    // The graph dispatches 'change' → inspector refresh → refresh() already
    // rebuilt the list; rebuild again so the result holds regardless of
    // listener ordering.
    this.rebuildList();
  }

  /* ------------------------------------------------------------------ */
  /* Per-type value fields                                              */
  /* ------------------------------------------------------------------ */

  /**
   * Rebuild the value area for `type`. `source` supplies the values when the
   * open form edits an animation of the SAME type (pre-filled edit); any
   * other case — add mode, or a Tipo switch inside the form — starts from
   * that type's from/to defaults. Timing fields are shared and untouched.
   */
  private buildValueFields(type: string, source: Animation | null): void {
    const area = this.valueArea;
    while (area.firstChild) area.removeChild(area.firstChild);
    this.draftReader = null;
    this.showErrors([]);

    switch (type) {
      case 'translate': {
        const from = source !== null && source.type === 'translate' ? source.from : { x: 0, y: 0 };
        const to = source !== null && source.type === 'translate' ? source.to : { x: 100, y: 0 };
        const fromX = this.numberInput('vs-anim-from-x', '1');
        fromX.value = String(from.x);
        const fromY = this.numberInput('vs-anim-from-y', '1');
        fromY.value = String(from.y);
        const toX = this.numberInput('vs-anim-to-x', '1');
        toX.value = String(to.x);
        const toY = this.numberInput('vs-anim-to-y', '1');
        toY.value = String(to.y);
        this.field(area, 'Desde X', fromX);
        this.field(area, 'Desde Y', fromY);
        this.field(area, 'Hasta X', toX);
        this.field(area, 'Hasta Y', toY);
        this.draftReader = () => ({
          type: 'translate',
          from: { x: this.readNumber(fromX), y: this.readNumber(fromY) },
          to: { x: this.readNumber(toX), y: this.readNumber(toY) },
          timing: this.readTiming(),
        });
        break;
      }
      case 'scale': {
        const from = source !== null && source.type === 'scale' ? source.from : { x: 1, y: 1 };
        const to = source !== null && source.type === 'scale' ? source.to : { x: 2, y: 2 };
        const fromX = this.numberInput('vs-anim-from-x', '0.1');
        fromX.value = String(from.x);
        const fromY = this.numberInput('vs-anim-from-y', '0.1');
        fromY.value = String(from.y);
        const toX = this.numberInput('vs-anim-to-x', '0.1');
        toX.value = String(to.x);
        const toY = this.numberInput('vs-anim-to-y', '0.1');
        toY.value = String(to.y);
        this.field(area, 'Desde X', fromX);
        this.field(area, 'Desde Y', fromY);
        this.field(area, 'Hasta X', toX);
        this.field(area, 'Hasta Y', toY);
        this.draftReader = () => ({
          type: 'scale',
          from: { x: this.readNumber(fromX), y: this.readNumber(fromY) },
          to: { x: this.readNumber(toX), y: this.readNumber(toY) },
          timing: this.readTiming(),
        });
        break;
      }
      case 'rotate': {
        const from = source !== null && source.type === 'rotate' ? source.from : 0;
        const to = source !== null && source.type === 'rotate' ? source.to : 90;
        const fromInput = this.numberInput('vs-anim-from', '5');
        fromInput.value = String(from);
        const toInput = this.numberInput('vs-anim-to', '5');
        toInput.value = String(to);
        this.field(area, 'Desde °', fromInput);
        this.field(area, 'Hasta °', toInput);
        // Rotation pivot (T-B1): editable center, default = the element's
        // current bbox center; the «Centro» button resets the fields to it.
        const pivot =
          source !== null && source.type === 'rotate' && source.center !== undefined
            ? source.center
            : this.pivotDefault;
        const centerX = this.numberInput('vs-anim-center-x', '1');
        centerX.value = String(pivot.x);
        const centerY = this.numberInput('vs-anim-center-y', '1');
        centerY.value = String(pivot.y);
        this.field(area, 'Centro X', centerX);
        this.field(area, 'Centro Y', centerY);
        const centerBtn = document.createElement('button');
        centerBtn.type = 'button';
        centerBtn.id = 'vs-anim-center-reset';
        centerBtn.textContent = 'Centro';
        centerBtn.style.cssText = BTN_STYLE;
        centerBtn.addEventListener('click', () => {
          centerX.value = String(this.pivotDefault.x);
          centerY.value = String(this.pivotDefault.y);
        });
        area.appendChild(centerBtn);
        this.draftReader = () => {
          const draft: Extract<AnimationDraft, { type: 'rotate' }> = {
            type: 'rotate',
            from: this.readNumber(fromInput),
            to: this.readNumber(toInput),
            timing: this.readTiming(),
          };
          const x = this.readNumber(centerX);
          const y = this.readNumber(centerY);
          // Absent ≡ default (bbox center): while the fields hold the
          // default the pivot is written as `undefined`, so the default
          // path keeps its exact draft/markup and an update can CLEAR a
          // previously saved pivot (the graph merges patches by spread).
          draft.center =
            x !== this.pivotDefault.x || y !== this.pivotDefault.y ? { x, y } : undefined;
          return draft;
        };
        break;
      }
      case 'opacity': {
        const from = source !== null && source.type === 'opacity' ? source.from : 1;
        const to = source !== null && source.type === 'opacity' ? source.to : 0;
        const fromInput = this.numberInput('vs-anim-from', '0.05', '0', '1');
        fromInput.value = String(from);
        const toInput = this.numberInput('vs-anim-to', '0.05', '0', '1');
        toInput.value = String(to);
        this.field(area, 'Desde', fromInput);
        this.field(area, 'Hasta', toInput);
        this.draftReader = () => ({
          type: 'opacity',
          from: this.readNumber(fromInput),
          to: this.readNumber(toInput),
          timing: this.readTiming(),
        });
        break;
      }
      case 'color': {
        const property = source !== null && source.type === 'color' ? source.property : 'fill';
        const from = source !== null && source.type === 'color' ? source.from : '#ff0000';
        const to = source !== null && source.type === 'color' ? source.to : '#0000ff';
        const propertySelect = document.createElement('select');
        propertySelect.id = 'vs-anim-color-property';
        propertySelect.style.cssText = INPUT_STYLE;
        for (const [value, text] of COLOR_PROPERTY_OPTIONS) {
          const option = document.createElement('option');
          option.value = value;
          option.textContent = text;
          propertySelect.appendChild(option);
        }
        propertySelect.value = property;
        const fromInput = document.createElement('input');
        fromInput.type = 'color';
        fromInput.id = 'vs-anim-from';
        fromInput.style.cssText = INPUT_STYLE;
        fromInput.value = from;
        const toInput = document.createElement('input');
        toInput.type = 'color';
        toInput.id = 'vs-anim-to';
        toInput.style.cssText = INPUT_STYLE;
        toInput.value = to;
        this.field(area, 'Propiedad', propertySelect);
        this.field(area, 'Desde', fromInput);
        this.field(area, 'Hasta', toInput);
        this.draftReader = () => ({
          type: 'color',
          property: propertySelect.value === 'stroke' ? 'stroke' : 'fill',
          from: fromInput.value,
          to: toInput.value,
          timing: this.readTiming(),
        });
        break;
      }
      default:
        // Unreachable for the closed TYPE_OPTIONS set; kept as a guard.
        this.showErrors(['Tipo de animación no válido']);
    }
  }

  /** Read the form into a draft of the currently selected type. */
  private buildDraft(): AnimationDraft | null {
    if (this.draftReader === null) {
      this.showErrors(['Tipo de animación no válido']);
      return null;
    }
    return this.draftReader();
  }

  /**
   * Shared timing fields → `AnimationTiming`. «Ida y vuelta» writes an
   * explicit `alternate: true` only while the checkbox is checked; when it is
   * off the field is OMITTED (absent ≡ off), so legacy documents and the
   * exact-timing assertions stay untouched.
   */
  private readTiming(): AnimationTiming {
    const timing: AnimationTiming = {
      durationMs: this.readNumber(this.durationInput),
      delayMs: this.readNumber(this.delayInput),
      repeat: this.infiniteInput.checked ? 'infinite' : this.readNumber(this.repeatInput),
      easing: this.readEasing(),
    };
    if (this.alternateInput.checked) timing.alternate = true;
    return timing;
  }

  private readNumber(input: HTMLInputElement): number {
    const raw = input.value.trim();
    return raw === '' ? Number.NaN : Number(raw);
  }

  private readEasing(): AnimationEasing {
    const value = this.easingSelect.value;
    return EASING_OPTIONS.find(([key]) => key === value)?.[0] ?? 'linear';
  }

  private showErrors(messages: readonly string[]): void {
    while (this.errors.firstChild) this.errors.removeChild(this.errors.firstChild);
    for (const message of messages) {
      const line = document.createElement('div');
      line.textContent = message;
      line.style.cssText = 'color: #dc2626; font-size: 12px;';
      this.errors.appendChild(line);
    }
  }

  /** Labeled field appended to `parent` (the form or the value area). */
  private field(parent: HTMLElement, labelText: string, control: HTMLElement): void {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display: flex; flex-direction: column; gap: 4px;';
    const lab = document.createElement('label');
    lab.textContent = labelText;
    lab.style.cssText = LABEL_STYLE;
    wrap.appendChild(lab);
    wrap.appendChild(control);
    parent.appendChild(wrap);
  }

  private numberInput(id: string, step: string, min?: string, max?: string): HTMLInputElement {
    const el = document.createElement('input');
    el.type = 'number';
    el.id = id;
    if (min !== undefined) el.min = min;
    if (max !== undefined) el.max = max;
    el.step = step;
    el.style.cssText = INPUT_STYLE;
    return el;
  }
}
