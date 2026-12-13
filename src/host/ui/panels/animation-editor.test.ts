/**
 * src/host/ui/panels/animation-editor.test.ts — "Animaciones" section of the
 * property inspector: add / edit / delete flows (each exactly one history
 * entry), validation errors, visibility (no selection / reference image),
 * locked disable, and the Infinito checkbox → repeat: 'infinite'.
 *
 * jsdom conventions follow property-inspector.test.ts (container attached to
 * the document; selection forwarded onto the graph as app.ts does).
 *
 * «Ida y vuelta» (T-A4): the timing.alternate checkbox — on/off, persistence
 * in the model, and absent ≡ off (the field is omitted when unchecked).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DocumentGraph } from '../../scene-graph/graph.js';
import { Selection } from '../../scene-graph/selection.js';
import { PropertyInspector } from './property-inspector.js';
import type { AnimationDraft } from '../../../shared/model.js';

function opacityDraft(): AnimationDraft {
  return {
    type: 'opacity',
    from: 0,
    to: 1,
    timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'ease' },
  };
}

function translateDraft(): AnimationDraft {
  return {
    type: 'translate',
    from: { x: 5, y: 6 },
    to: { x: 50, y: 60 },
    timing: { durationMs: 700, delayMs: 0, repeat: 1, easing: 'linear' },
  };
}

describe('AnimationEditor — Animaciones section', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let container: HTMLDivElement;
  let rectId: string;

  beforeEach(() => {
    graph = new DocumentGraph();
    graph.createDocument();
    rectId = graph.addElement('rect').id;

    selection = new Selection();

    // The inspector resolves `#vs-prop-empty` via document.getElementById, so
    // the container must be attached to the document.
    container = document.createElement('div');
    document.body.appendChild(container);
    new PropertyInspector({ container }, graph, selection);

    // Mirror app.ts: forward selection changes onto the graph.
    selection.select(rectId);
    graph.dispatchEvent(new CustomEvent('selectionchange'));
  });

  afterEach(() => {
    container.remove();
  });

  function section(): HTMLElement {
    const el = container.querySelector('#vs-animation-editor');
    expect(el).not.toBeNull();
    return el as HTMLElement;
  }

  function control<T extends HTMLElement>(id: string): T {
    const el = container.querySelector(`#${id}`);
    expect(el).not.toBeNull();
    return el as T;
  }

  function rowButton(cls: 'vs-anim-edit' | 'vs-anim-delete'): HTMLButtonElement {
    const el = container.querySelector(`.${cls}`);
    expect(el).not.toBeNull();
    return el as HTMLButtonElement;
  }

  function fillForm(values: {
    from?: string;
    to?: string;
    duration?: string;
    delay?: string;
    repeat?: string;
  }): void {
    control<HTMLInputElement>('vs-anim-from').value = values.from ?? '0';
    control<HTMLInputElement>('vs-anim-to').value = values.to ?? '1';
    control<HTMLInputElement>('vs-anim-duration').value = values.duration ?? '1000';
    control<HTMLInputElement>('vs-anim-delay').value = values.delay ?? '0';
    control<HTMLInputElement>('vs-anim-repeat').value = values.repeat ?? '1';
  }

  function errorsText(): string {
    return control<HTMLElement>('vs-anim-errors').textContent ?? '';
  }

  /** Switch the Tipo select and fire `change` (as a user would). */
  function setType(value: string): void {
    const select = control<HTMLSelectElement>('vs-anim-type');
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /** Fill the timing fields shared by every animation type. */
  function fillTiming(values: { duration?: string; delay?: string; repeat?: string }): void {
    control<HTMLInputElement>('vs-anim-duration').value = values.duration ?? '1000';
    control<HTMLInputElement>('vs-anim-delay').value = values.delay ?? '0';
    control<HTMLInputElement>('vs-anim-repeat').value = values.repeat ?? '1';
  }

  it('Guardar adds one opacity animation: list row with Spanish label, exactly one history entry', () => {
    // Empty state before the first animation.
    expect(control<HTMLElement>('vs-anim-list').textContent).toContain('Sin animaciones');

    const before = graph.getHistory().undo;
    control<HTMLButtonElement>('vs-anim-add').click();
    fillForm({ from: '0', to: '1', duration: '1000', delay: '100', repeat: '3' });
    control<HTMLSelectElement>('vs-anim-easing').value = 'ease-out';
    control<HTMLButtonElement>('vs-anim-save').click();

    const list = graph.getAnimations(rectId);
    expect(list).toHaveLength(1);
    expect(list[0].type).toBe('opacity');
    expect(list[0]).toMatchObject({ from: 0, to: 1 });
    expect(list[0].timing).toEqual({
      durationMs: 1000,
      delayMs: 100,
      repeat: 3,
      easing: 'ease-out',
    });
    expect(graph.getHistory().undo).toBe(before + 1);

    // Form closed; the row shows the label plus Editar/Eliminar.
    expect(control<HTMLElement>('vs-anim-form').style.display).toBe('none');
    const row = container.querySelector('.vs-anim-row');
    expect(row).not.toBeNull();
    expect(row!.querySelector('span')!.textContent).toBe('Opacidad · 1000ms · ×3');
    expect(row!.querySelector('.vs-anim-edit')).not.toBeNull();
    expect(row!.querySelector('.vs-anim-delete')).not.toBeNull();
  });

  it('duration 0 → Spanish error, no animation added, history unchanged', () => {
    const before = graph.getHistory().undo;
    control<HTMLButtonElement>('vs-anim-add').click();
    fillForm({ duration: '0' });
    control<HTMLButtonElement>('vs-anim-save').click();

    expect(errorsText()).toContain('La duración debe ser un número mayor que 0');
    expect(graph.getAnimations(rectId)).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    // The form stays open so the value can be corrected.
    expect(control<HTMLElement>('vs-anim-form').style.display).toBe('flex');
  });

  it('opacity 2 → Spanish error, no animation added, history unchanged', () => {
    const before = graph.getHistory().undo;
    control<HTMLButtonElement>('vs-anim-add').click();
    fillForm({ to: '2' });
    control<HTMLButtonElement>('vs-anim-save').click();

    expect(errorsText()).toContain('La opacidad final debe estar entre 0 y 1');
    expect(graph.getAnimations(rectId)).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('Editar pre-fills the form; Guardar updates via updateAnimation: one history entry, properties untouched', () => {
    const anim = graph.addAnimation(rectId, opacityDraft());
    expect(anim).not.toBeNull();
    const propsBefore = JSON.stringify(graph.getElement(rectId)!.properties);
    const before = graph.getHistory().undo;

    rowButton('vs-anim-edit').click();
    expect(control<HTMLInputElement>('vs-anim-from').value).toBe('0');
    expect(control<HTMLInputElement>('vs-anim-to').value).toBe('1');
    expect(control<HTMLInputElement>('vs-anim-duration').value).toBe('1000');

    control<HTMLInputElement>('vs-anim-to').value = '0.5';
    control<HTMLButtonElement>('vs-anim-save').click();

    const list = graph.getAnimations(rectId);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ to: 0.5 });
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(JSON.stringify(graph.getElement(rectId)!.properties)).toBe(propsBefore);
  });

  it('Eliminar removes the animation: one history entry; undo restores it', () => {
    const anim = graph.addAnimation(rectId, opacityDraft());
    expect(anim).not.toBeNull();
    const before = graph.getHistory().undo;

    rowButton('vs-anim-delete').click();

    expect(graph.getAnimations(rectId)).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before + 1);

    graph.undo();
    expect(graph.getAnimations(rectId).map((a) => a.id)).toContain(anim!.id);
    // The row is back in the UI too.
    expect(container.querySelector('.vs-anim-row')).not.toBeNull();
  });

  it('hidden with no selection and with a reference image selected', () => {
    expect(section().style.display).toBe('flex');

    selection.clear();
    graph.dispatchEvent(new CustomEvent('selectionchange'));
    expect(section().style.display).toBe('none');

    selection.select(rectId);
    graph.dispatchEvent(new CustomEvent('selectionchange'));
    expect(section().style.display).toBe('flex');

    const ref = graph.addReferenceImage({
      src: 'data:image/png;base64,AAAA',
      width: 40,
      height: 40,
    });
    selection.selectReference(ref.id);
    graph.dispatchEvent(new CustomEvent('selectionchange'));
    expect(section().style.display).toBe('none');
  });

  it('locked element → section fully disabled', () => {
    graph.addAnimation(rectId, opacityDraft());
    graph.setElementLock(rectId, true); // dispatches change → inspector refresh

    expect(control<HTMLButtonElement>('vs-anim-add').disabled).toBe(true);
    expect(rowButton('vs-anim-edit').disabled).toBe(true);
    expect(rowButton('vs-anim-delete').disabled).toBe(true);

    // Even a forced click (bypassing the disabled attribute) cannot open the
    // form or touch the document.
    const before = graph.getHistory().undo;
    control<HTMLButtonElement>('vs-anim-add').dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    expect(control<HTMLElement>('vs-anim-form').style.display).toBe('none');
    expect(graph.getHistory().undo).toBe(before);
    expect(graph.getAnimations(rectId)).toHaveLength(1);
  });

  it('Infinito checkbox disables the repeat input and saves repeat: "infinite"', () => {
    control<HTMLButtonElement>('vs-anim-add').click();
    fillForm({});

    const repeatInput = control<HTMLInputElement>('vs-anim-repeat');
    const infinite = control<HTMLInputElement>('vs-anim-infinite');
    expect(repeatInput.disabled).toBe(false);

    infinite.checked = true;
    infinite.dispatchEvent(new Event('change', { bubbles: true }));
    expect(repeatInput.disabled).toBe(true);

    control<HTMLButtonElement>('vs-anim-save').click();

    const list = graph.getAnimations(rectId);
    expect(list).toHaveLength(1);
    expect(list[0].timing.repeat).toBe('infinite');
  });

  /* ------------------------------------------------------------------ */
  /* «Ida y vuelta» (alternate) — plan/animation-improvements.md T-A4   */
  /* ------------------------------------------------------------------ */

  it('«Ida y vuelta» off by default: saving omits timing.alternate and Editar re-opens unchecked', () => {
    control<HTMLButtonElement>('vs-anim-add').click();

    const alternate = control<HTMLInputElement>('vs-anim-alternate');
    const hint = control<HTMLElement>('vs-anim-alternate-hint');
    expect(alternate.type).toBe('checkbox');
    expect(alternate.checked).toBe(false);
    // The cycle-semantics note is hidden while the checkbox is off…
    expect(hint.style.display).toBe('none');
    // …but already documents that durationMs is the FULL cycle when on.
    expect(hint.textContent).toContain('duración = ciclo completo');

    fillForm({});
    control<HTMLButtonElement>('vs-anim-save').click();

    // Absent ≡ off: the field is omitted, so legacy timing objects hold.
    const saved = graph.getAnimations(rectId)[0];
    expect(saved.timing).not.toHaveProperty('alternate');
    expect(saved.timing).toEqual({ durationMs: 1000, delayMs: 0, repeat: 1, easing: 'ease' });

    // Round-trip: Editar re-opens with the checkbox off and the note hidden.
    rowButton('vs-anim-edit').click();
    expect(control<HTMLInputElement>('vs-anim-alternate').checked).toBe(false);
    expect(control<HTMLElement>('vs-anim-alternate-hint').style.display).toBe('none');
  });

  it('checking «Ida y vuelta» persists timing.alternate: true, shows the note and the row label', () => {
    control<HTMLButtonElement>('vs-anim-add').click();
    const alternate = control<HTMLInputElement>('vs-anim-alternate');
    const hint = control<HTMLElement>('vs-anim-alternate-hint');

    alternate.checked = true;
    alternate.dispatchEvent(new Event('change', { bubbles: true }));
    expect(hint.style.display).toBe('block');

    fillForm({ duration: '2000' });
    control<HTMLButtonElement>('vs-anim-save').click();

    const list = graph.getAnimations(rectId);
    expect(list).toHaveLength(1);
    expect(list[0].timing).toEqual({
      durationMs: 2000,
      delayMs: 0,
      repeat: 1,
      easing: 'ease',
      alternate: true,
    });
    expect(container.querySelector('.vs-anim-row span')!.textContent).toBe(
      'Opacidad · 2000ms · ×1 · ida y vuelta',
    );
  });

  it('Editar pre-fills «Ida y vuelta» from timing.alternate; unchecking removes the field', () => {
    const anim = graph.addAnimation(rectId, {
      type: 'opacity',
      from: 0,
      to: 1,
      timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'ease', alternate: true },
    });
    expect(anim).not.toBeNull();

    rowButton('vs-anim-edit').click();
    const alternate = control<HTMLInputElement>('vs-anim-alternate');
    const hint = control<HTMLElement>('vs-anim-alternate-hint');
    expect(alternate.checked).toBe(true);
    expect(hint.style.display).toBe('block');

    alternate.checked = false;
    alternate.dispatchEvent(new Event('change', { bubbles: true }));
    expect(hint.style.display).toBe('none');
    control<HTMLButtonElement>('vs-anim-save').click();

    const list = graph.getAnimations(rectId);
    expect(list).toHaveLength(1);
    expect(list[0].timing).toEqual({ durationMs: 1000, delayMs: 0, repeat: 1, easing: 'ease' });
    expect(list[0].timing).not.toHaveProperty('alternate');
    expect(container.querySelector('.vs-anim-row span')!.textContent).toBe(
      'Opacidad · 1000ms · ×1',
    );
  });

  /* ------------------------------------------------------------------ */
  /* Rotation pivot (center) — plan/animation-improvements.md T-B1       */
  /* ------------------------------------------------------------------ */

  it('rotate pivot fields default to the bbox center, «Centro» resets them, saving omits center (T-B1)', () => {
    control<HTMLButtonElement>('vs-anim-add').click();
    setType('rotate');

    // Default rect (50,50)-(150,110) → bbox center (100, 80): the fields
    // start at the SAME anchor the pipelines use when center is absent.
    const cx = control<HTMLInputElement>('vs-anim-center-x');
    const cy = control<HTMLInputElement>('vs-anim-center-y');
    expect(cx.value).toBe('100');
    expect(cy.value).toBe('80');
    const resetBtn = control<HTMLButtonElement>('vs-anim-center-reset');
    expect(resetBtn.textContent).toBe('Centro');

    // Move the pivot, then reset it with the «Centro» button.
    cx.value = '50';
    cy.value = '50';
    resetBtn.click();
    expect(cx.value).toBe('100');
    expect(cy.value).toBe('80');

    control<HTMLInputElement>('vs-anim-from').value = '0';
    control<HTMLInputElement>('vs-anim-to').value = '90';
    control<HTMLButtonElement>('vs-anim-save').click();

    // Absent ≡ default: at the bbox center the pivot is omitted, so the
    // exact draft of the historical (center-less) flow is preserved.
    expect(graph.getAnimations(rectId)).toEqual([
      {
        id: expect.any(String),
        type: 'rotate',
        from: 0,
        to: 90,
        timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'ease' },
      },
    ]);
  });

  it('a custom pivot is saved, Editar pre-fills it, and «Centro» + Guardar clears it (T-B1)', () => {
    control<HTMLButtonElement>('vs-anim-add').click();
    setType('rotate');
    control<HTMLInputElement>('vs-anim-center-x').value = '50';
    control<HTMLInputElement>('vs-anim-center-y').value = '50';
    control<HTMLButtonElement>('vs-anim-save').click();

    let list = graph.getAnimations(rectId);
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual({
      id: expect.any(String),
      type: 'rotate',
      from: 0,
      to: 90,
      center: { x: 50, y: 50 },
      timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'ease' },
    });

    // Round-trip: Editar re-opens with the saved pivot in the fields…
    rowButton('vs-anim-edit').click();
    expect(control<HTMLInputElement>('vs-anim-center-x').value).toBe('50');
    expect(control<HTMLInputElement>('vs-anim-center-y').value).toBe('50');

    // …and «Centro» + Guardar clears it (the update patch must overwrite
    // the previously stored pivot, not keep it via the spread merge).
    control<HTMLButtonElement>('vs-anim-center-reset').click();
    control<HTMLButtonElement>('vs-anim-save').click();
    list = graph.getAnimations(rectId);
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual({
      id: expect.any(String),
      type: 'rotate',
      from: 0,
      to: 90,
      timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'ease' },
    });
  });

  it('rotate with an empty pivot coordinate → Spanish error, no mutation, no history (T-B1)', () => {
    const before = graph.getHistory().undo;
    control<HTMLButtonElement>('vs-anim-add').click();
    setType('rotate');
    control<HTMLInputElement>('vs-anim-center-x').value = '';
    control<HTMLButtonElement>('vs-anim-save').click();

    expect(errorsText()).toContain('El punto centro de rotación debe tener x e y numéricos');
    expect(graph.getAnimations(rectId)).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(control<HTMLElement>('vs-anim-form').style.display).toBe('flex');
  });

  /* ------------------------------------------------------------------ */
  /* All five animation types                                           */
  /* ------------------------------------------------------------------ */

  it('adds a translate animation (Mover): exact draft, one history entry, row label', () => {
    const before = graph.getHistory().undo;
    control<HTMLButtonElement>('vs-anim-add').click();
    setType('translate');
    control<HTMLInputElement>('vs-anim-from-x').value = '10';
    control<HTMLInputElement>('vs-anim-from-y').value = '20';
    control<HTMLInputElement>('vs-anim-to-x').value = '30';
    control<HTMLInputElement>('vs-anim-to-y').value = '40';
    fillTiming({ duration: '800', delay: '50', repeat: '2' });
    control<HTMLButtonElement>('vs-anim-save').click();

    const list = graph.getAnimations(rectId);
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual({
      id: expect.any(String),
      type: 'translate',
      from: { x: 10, y: 20 },
      to: { x: 30, y: 40 },
      timing: { durationMs: 800, delayMs: 50, repeat: 2, easing: 'ease' },
    });
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(control<HTMLElement>('vs-anim-form').style.display).toBe('none');
    expect(container.querySelector('.vs-anim-row span')!.textContent).toBe(
      'Mover 10,20→30,40 · 800ms · ×2',
    );
  });

  it('adds a scale animation (Escalar): exact draft with scale factors', () => {
    const before = graph.getHistory().undo;
    control<HTMLButtonElement>('vs-anim-add').click();
    setType('scale');
    control<HTMLInputElement>('vs-anim-from-x').value = '1';
    control<HTMLInputElement>('vs-anim-from-y').value = '1';
    control<HTMLInputElement>('vs-anim-to-x').value = '2.5';
    control<HTMLInputElement>('vs-anim-to-y').value = '0.5';
    fillTiming({ duration: '600' });
    control<HTMLButtonElement>('vs-anim-save').click();

    const list = graph.getAnimations(rectId);
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual({
      id: expect.any(String),
      type: 'scale',
      from: { x: 1, y: 1 },
      to: { x: 2.5, y: 0.5 },
      timing: { durationMs: 600, delayMs: 0, repeat: 1, easing: 'ease' },
    });
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(container.querySelector('.vs-anim-row span')!.textContent).toBe(
      'Escalar 1→2.5,0.5 · 600ms · ×1',
    );
  });

  it('adds a rotate animation (Rotar): exact draft in degrees', () => {
    const before = graph.getHistory().undo;
    control<HTMLButtonElement>('vs-anim-add').click();
    setType('rotate');
    control<HTMLInputElement>('vs-anim-from').value = '0';
    control<HTMLInputElement>('vs-anim-to').value = '90';
    fillTiming({ duration: '1200', repeat: '3' });
    control<HTMLButtonElement>('vs-anim-save').click();

    const list = graph.getAnimations(rectId);
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual({
      id: expect.any(String),
      type: 'rotate',
      from: 0,
      to: 90,
      timing: { durationMs: 1200, delayMs: 0, repeat: 3, easing: 'ease' },
    });
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(container.querySelector('.vs-anim-row span')!.textContent).toBe(
      'Rotar 0°→90° · 1200ms · ×3',
    );
  });

  it('adds a color animation (Color): property select + color inputs, exact draft', () => {
    const before = graph.getHistory().undo;
    control<HTMLButtonElement>('vs-anim-add').click();
    setType('color');
    const property = control<HTMLSelectElement>('vs-anim-color-property');
    expect(property.value).toBe('fill');
    expect(Array.from(property.options).map((o) => o.textContent)).toEqual(['Relleno', 'Borde']);
    control<HTMLInputElement>('vs-anim-from').value = '#00ff00';
    control<HTMLInputElement>('vs-anim-to').value = '#ffffff';
    fillTiming({ duration: '500' });
    control<HTMLButtonElement>('vs-anim-save').click();

    const list = graph.getAnimations(rectId);
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual({
      id: expect.any(String),
      type: 'color',
      property: 'fill',
      from: '#00ff00',
      to: '#ffffff',
      timing: { durationMs: 500, delayMs: 0, repeat: 1, easing: 'ease' },
    });
    expect(graph.getHistory().undo).toBe(before + 1);
    expect(container.querySelector('.vs-anim-row span')!.textContent).toBe(
      'Color #00ff00→#ffffff · 500ms · ×1',
    );
  });

  it('color property Borde (stroke) is saved correctly', () => {
    control<HTMLButtonElement>('vs-anim-add').click();
    setType('color');
    const property = control<HTMLSelectElement>('vs-anim-color-property');
    property.value = 'stroke';
    control<HTMLButtonElement>('vs-anim-save').click();

    const list = graph.getAnimations(rectId);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      type: 'color',
      property: 'stroke',
      from: '#ff0000',
      to: '#0000ff',
      timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'ease' },
    });
  });

  it('Editar opens a translate animation pre-filled with the translate layout; Guardar updates it', () => {
    const anim = graph.addAnimation(rectId, translateDraft());
    expect(anim).not.toBeNull();
    const before = graph.getHistory().undo;

    rowButton('vs-anim-edit').click();

    // Pre-filled translate layout: type + 4 delta inputs (step 1) + timing.
    expect(control<HTMLSelectElement>('vs-anim-type').value).toBe('translate');
    expect(control<HTMLInputElement>('vs-anim-from-x').value).toBe('5');
    expect(control<HTMLInputElement>('vs-anim-from-y').value).toBe('6');
    expect(control<HTMLInputElement>('vs-anim-to-x').value).toBe('50');
    expect(control<HTMLInputElement>('vs-anim-to-y').value).toBe('60');
    expect(control<HTMLInputElement>('vs-anim-from-x').step).toBe('1');
    expect(control<HTMLInputElement>('vs-anim-duration').value).toBe('700');
    expect(container.querySelector('#vs-anim-from')).toBeNull();

    control<HTMLInputElement>('vs-anim-to-x').value = '75';
    control<HTMLButtonElement>('vs-anim-save').click();

    const list = graph.getAnimations(rectId);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      type: 'translate',
      from: { x: 5, y: 6 },
      to: { x: 75, y: 60 },
      timing: { durationMs: 700, delayMs: 0, repeat: 1, easing: 'linear' },
    });
    expect(graph.getHistory().undo).toBe(before + 1);
  });

  it('rotate with empty/non-number angle → Spanish error, no mutation, no history', () => {
    const before = graph.getHistory().undo;
    control<HTMLButtonElement>('vs-anim-add').click();
    setType('rotate');

    control<HTMLInputElement>('vs-anim-from').value = ''; // empty → NaN
    control<HTMLButtonElement>('vs-anim-save').click();
    expect(errorsText()).toContain('El ángulo inicial debe ser un número finito');
    expect(graph.getAnimations(rectId)).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(control<HTMLElement>('vs-anim-form').style.display).toBe('flex');

    control<HTMLInputElement>('vs-anim-from').value = '45';
    control<HTMLInputElement>('vs-anim-to').value = 'abc'; // non-number → NaN
    control<HTMLButtonElement>('vs-anim-save').click();
    expect(errorsText()).toContain('El ángulo final debe ser un número finito');
    expect(graph.getAnimations(rectId)).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
  });

  it('scale with duration 0 → Spanish error, no animation added, history unchanged', () => {
    const before = graph.getHistory().undo;
    control<HTMLButtonElement>('vs-anim-add').click();
    setType('scale');
    fillTiming({ duration: '0' });
    control<HTMLButtonElement>('vs-anim-save').click();

    expect(errorsText()).toContain('La duración debe ser un número mayor que 0');
    expect(graph.getAnimations(rectId)).toHaveLength(0);
    expect(graph.getHistory().undo).toBe(before);
    expect(control<HTMLElement>('vs-anim-form').style.display).toBe('flex');
  });

  it('changing Tipo swaps the value fields (per-type defaults, shared timing fields)', () => {
    control<HTMLButtonElement>('vs-anim-add').click();

    // Add mode opens on opacity: scalar 0..1 fields only.
    const opacityFrom = control<HTMLInputElement>('vs-anim-from');
    expect(opacityFrom.type).toBe('number');
    expect(opacityFrom.step).toBe('0.05');
    expect(opacityFrom.value).toBe('1');
    expect(control<HTMLInputElement>('vs-anim-to').value).toBe('0');
    expect(container.querySelector('#vs-anim-from-x')).toBeNull();
    expect(container.querySelector('#vs-anim-color-property')).toBeNull();

    setType('translate');
    expect(container.querySelector('#vs-anim-from')).toBeNull();
    const txFrom = control<HTMLInputElement>('vs-anim-from-x');
    expect(txFrom.step).toBe('1');
    expect(txFrom.value).toBe('0');
    expect(control<HTMLInputElement>('vs-anim-from-y').value).toBe('0');
    expect(control<HTMLInputElement>('vs-anim-to-x').value).toBe('100');
    expect(control<HTMLInputElement>('vs-anim-to-y').value).toBe('0');

    setType('scale');
    const scFrom = control<HTMLInputElement>('vs-anim-from-x');
    expect(scFrom.step).toBe('0.1');
    expect(scFrom.value).toBe('1');
    expect(control<HTMLInputElement>('vs-anim-to-x').value).toBe('2');
    expect(control<HTMLInputElement>('vs-anim-to-y').value).toBe('2');

    setType('rotate');
    expect(container.querySelector('#vs-anim-from-x')).toBeNull();
    const rotFrom = control<HTMLInputElement>('vs-anim-from');
    expect(rotFrom.type).toBe('number');
    expect(rotFrom.step).toBe('5');
    expect(rotFrom.value).toBe('0');
    expect(control<HTMLInputElement>('vs-anim-to').value).toBe('90');

    setType('color');
    expect(rotFrom.isConnected).toBe(false); // rotate fields were replaced
    const colorFrom = control<HTMLInputElement>('vs-anim-from');
    expect(colorFrom.type).toBe('color');
    expect(colorFrom.value).toBe('#ff0000');
    expect(control<HTMLInputElement>('vs-anim-to').value).toBe('#0000ff');
    expect(control<HTMLSelectElement>('vs-anim-color-property').value).toBe('fill');

    setType('opacity');
    expect(container.querySelector('#vs-anim-color-property')).toBeNull();
    const backToOpacity = control<HTMLInputElement>('vs-anim-from');
    expect(backToOpacity.type).toBe('number');
    expect(backToOpacity.step).toBe('0.05');
    expect(backToOpacity.value).toBe('1');
    expect(control<HTMLInputElement>('vs-anim-to').value).toBe('0');

    // Timing fields survive every layout swap untouched.
    expect(control<HTMLInputElement>('vs-anim-duration').value).toBe('1000');
    expect(control<HTMLInputElement>('vs-anim-delay').value).toBe('0');
    expect(control<HTMLSelectElement>('vs-anim-easing').value).toBe('ease');
  });
});
