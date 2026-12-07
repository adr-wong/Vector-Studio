/**
 * host/ui/panels/path-editor.ts — Path `d` editor: live-validate and commit path data.
 *
 * Strict TypeScript. No `any`.
 */

import type { DocumentGraph } from '../../scene-graph/graph.js';
import type { Element } from '../../../shared/model.js';
import { validatePathData } from '../../../shared/geometry/path-data.js';
import type { PathValidationResult } from '../../../shared/geometry/path-data.js';

export class PathEditor {
  private readonly graph: DocumentGraph;
  private readonly root: HTMLDivElement;
  private readonly textarea: HTMLTextAreaElement;
  private readonly status: HTMLDivElement;

  private elementId: string | null = null;

  constructor(parent: HTMLElement, graph: DocumentGraph) {
    this.graph = graph;

    this.root = document.createElement('div');
    this.root.id = 'vs-path-editor';
    this.root.style.cssText = 'display: none; flex-direction: column; gap: 4px;';

    const label = document.createElement('label');
    label.textContent = 'Path (d)';
    label.style.cssText = 'font-size: 12px; color: #475569; font-weight: 600;';
    this.root.appendChild(label);

    this.textarea = document.createElement('textarea');
    this.textarea.rows = 4;
    this.textarea.spellcheck = false;
    this.textarea.style.cssText = `
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 13px;
      border: 1px solid #94a3b8;
      border-radius: 6px;
      padding: 6px 8px;
    `;
    this.root.appendChild(this.textarea);

    this.status = document.createElement('div');
    this.status.style.cssText = 'font-size: 12px; min-height: 16px;';
    this.root.appendChild(this.status);

    // Live validation only — never mutates the scene.
    this.textarea.addEventListener('input', () => {
      this.showResult(validatePathData(this.textarea.value));
    });
    // Commit on blur (change fires when the value was modified).
    this.textarea.addEventListener('change', () => this.commit());
    // Commit on Ctrl/Cmd + Enter.
    this.textarea.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        this.commit();
      }
    });

    parent.appendChild(this.root);
  }

  /** Rebuild the editor from the given element (null hides it). */
  refresh(el: Element | null): void {
    if (!el || el.type !== 'path') {
      this.elementId = null;
      this.root.style.display = 'none';
      return;
    }
    // Draft rule: while the textarea holds focus for the same element,
    // never overwrite an uncommitted draft.
    if (document.activeElement === this.textarea && el.id === this.elementId) {
      return;
    }
    this.elementId = el.id;
    this.root.style.display = 'flex';
    this.textarea.value = String(el.properties.d ?? '');
    this.textarea.disabled = el.locked;
    this.showResult(validatePathData(this.textarea.value));
  }

  /** Validate the draft and, if valid and the element allows it, commit it. */
  commit(): void {
    const v = validatePathData(this.textarea.value);
    if (!v.ok) {
      // Invalid: show red error, do not mutate the scene, keep the draft.
      this.showResult(v);
      return;
    }
    const id = this.elementId;
    const el = id ? this.graph.getElement(id) : undefined;
    if (!el || el.locked) {
      this.showLocked();
      return;
    }
    // A `false` return just means the value was unchanged — still valid.
    this.graph.setElementGeometry(el.id, { d: this.textarea.value });
    this.showResult({ ok: true });
  }

  private showResult(v: PathValidationResult): void {
    if (v.ok) {
      this.textarea.style.borderColor = '#94a3b8';
      this.status.style.color = '#16a34a';
      this.status.textContent = 'Válido';
    } else {
      this.textarea.style.borderColor = '#dc2626';
      this.status.style.color = '#dc2626';
      this.status.textContent = v.message;
    }
  }

  private showLocked(): void {
    this.textarea.style.borderColor = '#dc2626';
    this.status.style.color = '#dc2626';
    this.status.textContent = 'Elemento bloqueado';
  }
}
